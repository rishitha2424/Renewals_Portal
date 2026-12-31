"""
Prioritized Summary Service — dynamic Excel formula parser, reconciliation,
persistence, region/KAM-scoped aggregation, deal drill-down, and Excel export.

Zero hard-coded quarter, year, month, region, row label, or sheet names:
everything is parsed dynamically from the uploaded workbook's Summary sheet
and referenced tabs, using existing region normalization and open-stage settings.
"""
from __future__ import annotations

import hashlib
import io
import logging
import re
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

import openpyxl
from openpyxl.styles import Alignment
from openpyxl.utils import column_index_from_string, get_column_letter
from sqlalchemy.orm import Session

from backend.models.opportunity import Opportunity
from backend.models.prioritized import (
    PrioritizedDealMembership,
    PrioritizedSummaryRow,
    PrioritizedUpload,
)
from backend.models.snapshot import UploadSnapshot
from backend.services.audit_service import log_audit_event
from backend.services.context import UserContext
from backend.services.excel_export_service import (
    BAND_FILL,
    BOLD_FONT,
    NAVY_FILL,
    REGULAR_FONT,
    THIN_BORDER,
    WHITE_BOLD_FONT,
    autofit_columns,
    style_header_row,
)
from backend.services.settings_service import SettingsService
from backend.services.snapshot_resolver import parse_as_of_date, resolve_snapshot
from backend.services.v2_overview_service import CANONICAL_REGIONS, _norm_region
from backend.utils.excel_parser import RENEWALS_COLUMN_MAP, parse_excel_date

log = logging.getLogger(__name__)

# Excel sheet reference patterns (handles single-quoted 'Tab Name'!A:A or unquoted Tab!A:A)
_TAB_REF_PATTERN = r"(?:'([^']+)'|([A-Za-z0-9_.-]+))!"
_COUNTIF_RE = re.compile(
    rf"COUNTIF\(\s*{_TAB_REF_PATTERN}\$?([A-Za-z]+):\$?[A-Za-z]+\s*,\s*\"([^\"]*)\"\s*\)",
    re.IGNORECASE,
)
_COUNTIFS_TERM_RE = re.compile(
    rf"COUNTIFS\(\s*{_TAB_REF_PATTERN}\$?([A-Za-z]+):\$?[A-Za-z]+\s*,\s*\"([^\"]*)\"\s*\)",
    re.IGNORECASE,
)
_SUMIF_RE = re.compile(
    rf"SUMIF\(\s*{_TAB_REF_PATTERN}\$?([A-Za-z]+):\$?[A-Za-z]+\s*,\s*\"([^\"]*)\"\s*,\s*(?:(?:'[^']+'|[A-Za-z0-9_.-]+)!)?\$?([A-Za-z]+):\$?[A-Za-z]+\s*\)",
    re.IGNORECASE,
)
_SUMIFS_TERM_RE = re.compile(
    rf"SUMIFS\(\s*{_TAB_REF_PATTERN}\$?([A-Za-z]+):\$?[A-Za-z]+\s*,\s*(?:(?:'[^']+'|[A-Za-z0-9_.-]+)!)?\$?([A-Za-z]+):\$?[A-Za-z]+\s*,\s*\"([^\"]*)\"\s*\)",
    re.IGNORECASE,
)
_COUNTA_RE = re.compile(
    rf"COUNTA\(\s*{_TAB_REF_PATTERN}\$?([A-Za-z]+):\$?[A-Za-z]+\s*\)",
    re.IGNORECASE,
)
_SUM_TAB_RE = re.compile(
    rf"SUM\(\s*{_TAB_REF_PATTERN}\$?([A-Za-z]+):\$?[A-Za-z]+\s*\)",
    re.IGNORECASE,
)
_SUM_LOCAL_RE = re.compile(
    r"^\s*=\s*SUM\(\s*\$?[A-Za-z]+\$?\d+\s*:\s*\$?[A-Za-z]+\$?\d+\s*\)\s*$",
    re.IGNORECASE,
)
_QUARTER_YEAR_RE = re.compile(r"\b(Q[1-4])\s*[-/]?\s*(20\d{2})\b", re.IGNORECASE)
_Q_ONLY_RE = re.compile(r"\b(Q[1-4])\b", re.IGNORECASE)
_YEAR_RE = re.compile(r"\b(20\d{2})\b")

# Map normalized tab headers to PrioritizedDealMembership fields
_EXTRA_HEADER_MAP: dict[str, str] = {
    "opportunity id 18 digit": "opportunity_id_18",
    "opportunity id": "opportunity_id_18",
    "opp id": "opportunity_id_18",
    "opportunity name": "opportunity_name",
    "account name": "account_name",
    "opportunity owner": "opportunity_owner",
    "stage number": "stage_number",
    "stage": "stage_number",
    "forecast category": "forecast_category",
    "forecast acv amount": "forecast_acv_amount",
    "close date": "close_date",
    "revised sub-region": "revised_sub_region",
    "revised sub region": "revised_sub_region",
    "sub-region": "sub_region",
    "business unit": "business_unit_raw",
    "opportunity approval status": "approval_status",
    "approval status": "approval_status",
    "service start date": "service_start_date",
    "service end date": "service_end_date",
}


class PrioritizedValidationError(ValueError):
    """Raised when uploaded workbook lacks expected structure or contains invalid input."""


def _style_table_header(ws, row_idx: int, cols_count: int) -> None:
    """Style a table header row using shared NAVY_FILL and WHITE_BOLD_FONT."""
    if row_idx == 1:
        style_header_row(ws, cols_count)
        return
    for col in range(1, cols_count + 1):
        cell = ws.cell(row_idx, col)
        cell.fill = NAVY_FILL
        cell.font = WHITE_BOLD_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = THIN_BORDER
    ws.row_dimensions[row_idx].height = 24


def _slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", (text or "").strip().lower()).strip("_")
    return s or "block"


def _to_float(val: Any) -> float:
    if val is None or val == "":
        return 0.0
    if isinstance(val, (int, float)):
        return float(val)
    try:
        cleaned = str(val).replace("$", "").replace(",", "").strip()
        return float(cleaned) if cleaned else 0.0
    except (ValueError, TypeError):
        return 0.0


def _to_int_or_none(val: Any) -> Optional[int]:
    if val is None or val == "":
        return None
    if isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return int(round(val))
    try:
        cleaned = str(val).replace(",", "").strip()
        if not cleaned or cleaned.startswith("="):
            return None
        return int(round(float(cleaned)))
    except (ValueError, TypeError):
        return None


def _to_float_or_none(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    if isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return float(val)
    try:
        cleaned = str(val).replace("$", "").replace(",", "").strip()
        if not cleaned or cleaned.startswith("="):
            return None
        return float(cleaned)
    except (ValueError, TypeError):
        return None


def _extract_period_label(texts: list[str], extra_texts: Optional[list[str]] = None) -> str:
    """Derive period label dynamically from Excel Summary titles/labels & tab names (never hardcoded)."""
    from collections import Counter

    all_texts = [t for t in texts if t]
    weighted = all_texts + [t for t in (extra_texts or []) if t]
    q_counts: Counter[str] = Counter()
    qy_counts: Counter[str] = Counter()
    y_counts: Counter[str] = Counter()

    for txt in weighted:
        for m in _Q_ONLY_RE.finditer(txt):
            q_counts[m.group(1).upper()] += 1
        for m in _QUARTER_YEAR_RE.finditer(txt):
            qy_counts[f"{m.group(1).upper()} {m.group(2)}"] += 1
        for m in _YEAR_RE.finditer(txt):
            y_counts[m.group(1)] += 1

    if q_counts:
        top_q = q_counts.most_common(1)[0][0]
        # Prefer a Quarter + Year co-occurrence matching top_q
        matching_qy = [(qy, cnt) for qy, cnt in qy_counts.items() if qy.startswith(top_q + " ")]
        if matching_qy:
            matching_qy.sort(key=lambda x: (-x[1], x[0]))
            return matching_qy[0][0]
        if y_counts:
            # Exclude years used only in future/prior block headers when co-occurring year exists in all_texts
            return f"{top_q} {y_counts.most_common(1)[0][0]}"
        return top_q
    if y_counts:
        return y_counts.most_common(1)[0][0]
    return ""


def _resolve_header_attr(header_text: Any) -> Optional[str]:
    if header_text is None:
        return None
    key = " ".join(str(header_text).strip().lower().split())
    if not key:
        return None
    if key in _EXTRA_HEADER_MAP:
        return _EXTRA_HEADER_MAP[key]
    mapped = RENEWALS_COLUMN_MAP.get(key)
    if mapped:
        return mapped
    return None


def _header_to_membership_field(header_text: str) -> str:
    attr = _resolve_header_attr(header_text)
    if attr == "business_unit_raw":
        return "business_unit"
    if attr in ("revised_sub_region", "sub_region"):
        return "revised_sub_region_raw"
    return attr or ""


def _find_summary_sheet(wb: openpyxl.Workbook) -> str:
    for name in wb.sheetnames:
        if name.strip().lower() == "summary":
            return name
    # Fallback: find first sheet containing adjacent Count + Value headers
    for name in wb.sheetnames:
        ws = wb[name]
        for r in range(1, min(ws.max_row, 30) + 1):
            for c in range(2, min(ws.max_column, 30)):
                v1 = ws.cell(r, c).value
                v2 = ws.cell(r, c + 1).value
                if (
                    isinstance(v1, str) and v1.strip().lower() == "count"
                    and isinstance(v2, str) and v2.strip().lower() == "value"
                ):
                    return name
    raise PrioritizedValidationError("Could not locate a Summary sheet with Count and Value columns in workbook.")


def _parse_row_formula(
    count_formula_raw: Any,
    value_formula_raw: Any,
    tab_col_headers: dict[str, dict[str, str]],
) -> tuple[Optional[str], dict[str, Any]]:
    """
    Parse Excel Summary row formulas dynamically without hardcoding labels or tabs.
    Returns (source_tab, criteria_dict).
    """
    cf = str(count_formula_raw).strip() if count_formula_raw is not None else ""
    vf = str(value_formula_raw).strip() if value_formula_raw is not None else ""

    # 1. Local cell-range SUM -> Total row
    if _SUM_LOCAL_RE.match(cf) or (not cf.startswith("=") and _SUM_LOCAL_RE.match(vf)):
        return None, {"type": "block_total"}

    # 2. Multi-clause COUNTIFS expression (e.g. stage prefixes)
    if cf.startswith("=") and "COUNTIFS(" in cf.upper():
        clauses = _COUNTIFS_TERM_RE.findall(cf)
        if clauses:
            tabs = {(t_q or t_u).strip() for t_q, t_u, _col, _pat in clauses}
            source_tab = next(iter(tabs))
            headers = tab_col_headers.get(source_tab, {})
            cols = {col.upper() for _tq, _tu, col, _pat in clauses}
            patterns = [pat for _tq, _tu, _col, pat in clauses]
            if len(cols) == 1:
                col_letter = next(iter(cols))
                col_header = headers.get(col_letter, col_letter)
                field_name = _header_to_membership_field(col_header)
                if all(p.endswith("*") for p in patterns):
                    prefixes = [p[:-1] for p in patterns]
                    return source_tab, {
                        "type": "prefixes",
                        "column_header": col_header,
                        "field": field_name,
                        "col_letter": col_letter,
                        "prefixes": prefixes,
                    }
                return source_tab, {
                    "type": "in_patterns",
                    "column_header": col_header,
                    "field": field_name,
                    "col_letter": col_letter,
                    "patterns": patterns,
                }

    # 3. Single COUNTIF
    m_cif = _COUNTIF_RE.search(cf)
    if m_cif:
        source_tab = (m_cif.group(1) or m_cif.group(2)).strip()
        col_letter = m_cif.group(3).upper()
        match_val = m_cif.group(4)
        col_header = tab_col_headers.get(source_tab, {}).get(col_letter, col_letter)
        field_name = _header_to_membership_field(col_header)
        return source_tab, {
            "type": "equals",
            "column_header": col_header,
            "field": field_name,
            "col_letter": col_letter,
            "value": match_val,
        }

    # 4. Single COUNTA / SUM referencing a whole tab
    m_ca = _COUNTA_RE.search(cf)
    if m_ca:
        source_tab = (m_ca.group(1) or m_ca.group(2)).strip()
        return source_tab, {"type": "all"}

    m_sv = _SUM_TAB_RE.search(vf)
    if m_sv:
        source_tab = (m_sv.group(1) or m_sv.group(2)).strip()
        return source_tab, {"type": "all"}

    # Fallback: check value formula if count formula was empty or numeric literal
    if vf.startswith("=") and "SUMIFS(" in vf.upper():
        clauses = _SUMIFS_TERM_RE.findall(vf)
        if clauses:
            source_tab = (clauses[0][0] or clauses[0][1]).strip()
            col_letter = clauses[0][2].upper()
            patterns = [pat for _tq, _tu, _col, pat in clauses]
            col_header = tab_col_headers.get(source_tab, {}).get(col_letter, col_letter)
            field_name = _header_to_membership_field(col_header)
            if all(p.endswith("*") for p in patterns):
                return source_tab, {
                    "type": "prefixes",
                    "column_header": col_header,
                    "field": field_name,
                    "col_letter": col_letter,
                    "prefixes": [p[:-1] for p in patterns],
                }

    m_sif = _SUMIF_RE.search(vf)
    if m_sif:
        source_tab = (m_sif.group(1) or m_sif.group(2)).strip()
        col_letter = m_sif.group(3).upper()
        match_val = m_sif.group(4)
        col_header = tab_col_headers.get(source_tab, {}).get(col_letter, col_letter)
        field_name = _header_to_membership_field(col_header)
        return source_tab, {
            "type": "equals",
            "column_header": col_header,
            "field": field_name,
            "col_letter": col_letter,
            "value": match_val,
        }

    # Literal zero or empty row without sheet reference
    return None, {"type": "empty"}


def _matches_criteria(membership: PrioritizedDealMembership | dict[str, Any], criteria: Optional[dict[str, Any]]) -> bool:
    if not criteria:
        return True
    ctype = criteria.get("type", "all")
    if ctype == "all":
        return True
    if ctype in ("empty", "block_total"):
        return False

    field = criteria.get("field") or ""
    if isinstance(membership, dict):
        raw_val = membership.get(field)
    else:
        raw_val = getattr(membership, field, None)
    val_str = str(raw_val or "").strip()

    if ctype == "equals":
        target = str(criteria.get("value") or "").strip()
        return val_str.lower() == target.lower()

    if ctype == "prefixes":
        prefixes = criteria.get("prefixes") or []
        val_lower = val_str.lower()
        return any(val_lower.startswith(str(p).lower()) for p in prefixes)

    if ctype == "in_patterns":
        patterns = criteria.get("patterns") or []
        for pat in patterns:
            regex_str = "^" + re.escape(str(pat)).replace(r"\*", ".*") + "$"
            if re.match(regex_str, val_str, re.IGNORECASE):
                return True
        return False

    return True


def _resolve_stage_criteria_source(
    db: Session,
    criteria: dict[str, Any],
    tab_rows: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Derive whether a Stage Number prefix filter aligns with portal open-stage settings
    (`SettingsService.get_excluded_stages`) or comes purely from the Excel formula criteria.
    """
    if criteria.get("field") != "stage_number" or not tab_rows:
        return criteria
    excluded = {s.strip().lower() for s in SettingsService.get_excluded_stages(db) if s and s.strip()}
    formula_matched = {
        str(r.get("stage_number") or "").strip().lower()
        for r in tab_rows
        if _matches_criteria(r, criteria)
    }
    formula_unmatched = {
        str(r.get("stage_number") or "").strip().lower()
        for r in tab_rows
        if not _matches_criteria(r, criteria)
    }
    # Check if every excluded stage that appears in the sheet is excluded AND nothing else is excluded
    matches_settings = bool(formula_matched) and all(
        any(ex in st or st in ex for ex in excluded) for st in formula_unmatched if st
    ) and not any(
        any(ex in st or st in ex for ex in excluded) for st in formula_matched if st
    )
    enriched = dict(criteria)
    enriched["criteria_source"] = "open_stage_settings" if matches_settings else "formula_criteria"
    return enriched


def _read_tab_headers_and_rows(ws_f, ws_v=None) -> tuple[dict[str, str], list[dict[str, Any]]]:
    """Read row-1 headers and normalize every deal row on a referenced Excel tab."""
    col_letter_to_header: dict[str, str] = {}
    col_idx_to_attr: dict[int, str] = {}

    max_col = ws_f.max_column or 0
    for c_idx in range(1, max_col + 1):
        hdr = ws_f.cell(1, c_idx).value
        if hdr is None:
            continue
        hdr_str = " ".join(str(hdr).strip().split())
        if not hdr_str:
            continue
        col_letter = get_column_letter(c_idx).upper()
        col_letter_to_header[col_letter] = hdr_str
        attr = _resolve_header_attr(hdr_str)
        if attr:
            col_idx_to_attr[c_idx] = attr

    rows: list[dict[str, Any]] = []
    # Find primary ID column index if present (fallback to checking any populated deal fields)
    id_cols = [c for c, a in col_idx_to_attr.items() if a == "opportunity_id_18"]

    v_iter = ws_v.iter_rows(min_row=2, values_only=True) if ws_v is not None else None
    for r_idx, row_vals in enumerate(ws_f.iter_rows(min_row=2, values_only=True), start=2):
        v_row_vals = next(v_iter, None) if v_iter is not None else None
        if not row_vals or all(v is None or str(v).strip() == "" for v in row_vals):
            continue

        extracted: dict[str, Any] = {}
        for c_idx, attr in col_idx_to_attr.items():
            raw_v = row_vals[c_idx - 1] if c_idx - 1 < len(row_vals) else None
            if (
                isinstance(raw_v, str)
                and raw_v.startswith("=")
                and v_row_vals is not None
                and c_idx - 1 < len(v_row_vals)
                and v_row_vals[c_idx - 1] is not None
            ):
                raw_v = v_row_vals[c_idx - 1]
            extracted[attr] = raw_v

        opp_id = str(extracted.get("opportunity_id_18") or "").strip() if id_cols else ""
        # Skip trailing Excel summary/blank footer lines if Opp ID is empty or label is "Total"
        if id_cols and (not opp_id or opp_id.lower() in ("total", "grand total", "nan", "none")):
            continue
        if not opp_id:
            # Fallback if a tab lacks ID header: check stage_number or account_name non-empty
            if not str(extracted.get("stage_number") or "").strip():
                continue

        raw_sub_reg = str(extracted.get("revised_sub_region") or "").strip() or None
        norm_reg = _norm_region(raw_sub_reg)
        rows.append({
            "row_num": r_idx,
            "opportunity_id_18": opp_id,
            "opportunity_name": str(extracted.get("opportunity_name") or "").strip() or None,
            "account_name": str(extracted.get("account_name") or "").strip() or None,
            "opportunity_owner": str(extracted.get("opportunity_owner") or "").strip() or None,
            "stage_number": str(extracted.get("stage_number") or "").strip() or None,
            "forecast_category": str(extracted.get("forecast_category") or "").strip() or None,
            "forecast_acv_amount": _to_float(extracted.get("forecast_acv_amount")),
            "close_date": parse_excel_date(extracted.get("close_date")),
            "region": norm_reg,
            "revised_sub_region_raw": raw_sub_reg,
            "business_unit": str(extracted.get("business_unit_raw") or "").strip() or None,
            "approval_status": str(extracted.get("approval_status") or "").strip() or None,
            "service_start_date": parse_excel_date(extracted.get("service_start_date")),
            "service_end_date": parse_excel_date(extracted.get("service_end_date")),
        })

    return col_letter_to_header, rows


def _sort_regions_dynamically(regions: set[str]) -> list[str]:
    order_map = {r: idx for idx, r in enumerate(CANONICAL_REGIONS)}
    return sorted(
        (r for r in regions if r and r.strip()),
        key=lambda r: (order_map.get(r, 999), r.lower()),
    )


def _kam_owner_set(ctx: Optional[UserContext]) -> Optional[set[str]]:
    if ctx is None or not ctx.is_kam:
        return None
    return {name.strip().lower() for name in (ctx.all_owner_names or []) if name and name.strip()}


def _is_deal_allowed_for_ctx(opp_owner: Optional[str], kam_owners: Optional[set[str]]) -> bool:
    if kam_owners is None:
        return True
    if not kam_owners:
        return False
    return (opp_owner or "").strip().lower() in kam_owners


class PrioritizedService:
    @staticmethod
    def _default_snapshot_date(db: Session, requested_date: Optional[str] = None) -> date:
        if requested_date:
            s = requested_date.strip()
            try:
                return date.fromisoformat(s[:10])
            except ValueError:
                snap = db.query(UploadSnapshot).filter(UploadSnapshot.id == s).first()
                if snap:
                    return snap.snapshot_date
                raise PrioritizedValidationError(f"Invalid snapshot date: {requested_date}")

        active_snap = (
            db.query(UploadSnapshot)
            .filter(UploadSnapshot.is_active_today == True)
            .order_by(UploadSnapshot.snapshot_date.desc())
            .first()
        )
        if active_snap:
            return active_snap.snapshot_date

        latest_snap = db.query(UploadSnapshot).order_by(UploadSnapshot.snapshot_date.desc()).first()
        if latest_snap:
            return latest_snap.snapshot_date

        latest_pri = (
            db.query(PrioritizedUpload)
            .filter(PrioritizedUpload.is_active == True)
            .order_by(PrioritizedUpload.snapshot_date.desc())
            .first()
        )
        if latest_pri:
            return latest_pri.snapshot_date

        return date.today()

    @staticmethod
    def parse_workbook(
        db: Session,
        file_bytes: bytes,
        file_name: str,
        snapshot_date: date,
    ) -> dict[str, Any]:
        """
        Parse the uploaded Prioritized Excel workbook dynamically (formulas + optional cached values),
        load referenced-tab memberships, recompute counts/ACV, and reconcile against cached values.
        """
        if not file_bytes:
            raise PrioritizedValidationError("Uploaded file is empty.")

        try:
            wb_f = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=False)
            wb_v = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
        except Exception as exc:
            raise PrioritizedValidationError(f"Could not read Excel workbook: {exc}") from exc

        summary_sheet_name = _find_summary_sheet(wb_f)
        ws_f = wb_f[summary_sheet_name]
        ws_v = wb_v[summary_sheet_name]

        # 1. Discover all (label_col, count_col, value_col) header blocks dynamically on Summary
        header_anchors: list[tuple[int, int, int, int]] = []  # (header_row, label_col, count_col, value_col)
        max_r = ws_f.max_row or 1
        max_c = ws_f.max_column or 1

        for r in range(1, max_r + 1):
            for c in range(2, max_c):
                v_cnt = ws_f.cell(r, c).value
                v_val = ws_f.cell(r, c + 1).value
                if (
                    isinstance(v_cnt, str) and v_cnt.strip().lower() == "count"
                    and isinstance(v_val, str) and v_val.strip().lower() == "value"
                ):
                    header_anchors.append((r, c - 1, c, c + 1))

        if not header_anchors:
            raise PrioritizedValidationError(
                f"No Summary blocks with 'Count' and 'Value' headers found on sheet '{summary_sheet_name}'."
            )

        # Group header anchors by header row so side-by-side blocks share row metadata
        anchors_by_row: dict[int, list[tuple[int, int, int, int]]] = defaultdict(list)
        for anchor in header_anchors:
            anchors_by_row[anchor[0]].append(anchor)

        # Extract raw block definitions and discover every referenced tab first
        raw_blocks: list[dict[str, Any]] = []
        referenced_tabs_order: list[str] = []
        referenced_tabs_seen: set[str] = set()

        def _register_tabs_from_formula(formula_val: Any) -> None:
            if not isinstance(formula_val, str) or not formula_val.startswith("="):
                return
            for m in re.finditer(_TAB_REF_PATTERN, formula_val):
                tname = (m.group(1) or m.group(2)).strip()
                if tname and tname != summary_sheet_name and tname not in referenced_tabs_seen:
                    referenced_tabs_seen.add(tname)
                    referenced_tabs_order.append(tname)

        header_row_set = {a[0] for a in header_anchors}
        # First map which header rows occupy which columns to prevent over-scanning
        sorted_header_rows = sorted(anchors_by_row.keys())

        block_counter = 0
        for h_row in sorted_header_rows:
            row_anchors = sorted(anchors_by_row[h_row], key=lambda x: x[1])
            side_group = f"row_{h_row}" if len(row_anchors) > 1 else None

            for idx_in_row, (r_start, label_col, count_col, value_col) in enumerate(row_anchors):
                raw_hdr_label = ws_f.cell(r_start, label_col).value
                hdr_str = str(raw_hdr_label).strip() if raw_hdr_label is not None else ""
                block_title = hdr_str
                if not block_title or block_title.lower() in ("row labels", "label", "labels", "category"):
                    # Look 1-2 rows above in label_col for block title (e.g. Booking above Row Labels)
                    for back in range(1, 3):
                        if r_start - back >= 1:
                            above_val = ws_f.cell(r_start - back, label_col).value
                            if above_val is not None and str(above_val).strip():
                                block_title = str(above_val).strip()
                                break
                if not block_title:
                    block_title = f"Section {block_counter + 1}"

                # Next header row in same label column bounds this block
                next_same_col_hdr = next(
                    (hr for hr, lc, _cc, _vc in header_anchors if hr > r_start and lc == label_col),
                    max_r + 1,
                )

                raw_rows: list[dict[str, Any]] = []
                row_ord = 0
                for rr in range(r_start + 1, next_same_col_hdr):
                    lbl_val = ws_f.cell(rr, label_col).value
                    cnt_f = ws_f.cell(rr, count_col).value
                    val_f = ws_f.cell(rr, value_col).value
                    cnt_cached = ws_v.cell(rr, count_col).value
                    val_cached = ws_v.cell(rr, value_col).value

                    lbl_str = str(lbl_val).strip() if lbl_val is not None else ""
                    if not lbl_str and cnt_f is None and val_f is None:
                        break
                    if not lbl_str:
                        continue

                    _register_tabs_from_formula(cnt_f)
                    _register_tabs_from_formula(val_f)

                    raw_rows.append({
                        "excel_row": rr,
                        "count_col_letter": get_column_letter(count_col),
                        "value_col_letter": get_column_letter(value_col),
                        "row_label": lbl_str,
                        "row_order": row_ord,
                        "count_formula": cnt_f,
                        "value_formula": val_f,
                        "cached_count": _to_int_or_none(cnt_cached),
                        "cached_value": _to_float_or_none(val_cached),
                    })
                    row_ord += 1
                    if lbl_str.lower() == "total":
                        break

                block_key = f"{block_counter}_{_slugify(block_title)}"
                raw_blocks.append({
                    "block_key": block_key,
                    "block_title": block_title,
                    "block_order": block_counter,
                    "side_group": side_group,
                    "rows": raw_rows,
                })
                block_counter += 1

        # 2. Read headers & deal rows strictly from the referenced tabs
        tab_col_headers: dict[str, dict[str, str]] = {}
        tab_deal_rows: dict[str, list[dict[str, Any]]] = {}
        all_memberships: list[dict[str, Any]] = []
        distinct_regions: set[str] = set()

        sheet_lookup = {name.strip(): name for name in wb_f.sheetnames}
        for ref_tab in referenced_tabs_order:
            actual_sheet = ref_tab if ref_tab in wb_f.sheetnames else sheet_lookup.get(ref_tab)
            if not actual_sheet:
                raise PrioritizedValidationError(
                    f"Summary references sheet '{ref_tab}', which was not found in the workbook."
                )
            ws_val_tab = wb_v[actual_sheet] if actual_sheet in wb_v.sheetnames else None
            col_hdrs, deal_rows = _read_tab_headers_and_rows(wb_f[actual_sheet], ws_val_tab)
            tab_col_headers[ref_tab] = col_hdrs
            tab_deal_rows[ref_tab] = deal_rows
            for dr in deal_rows:
                dr_copy = dict(dr)
                dr_copy["tab_name"] = ref_tab
                all_memberships.append(dr_copy)
                if dr_copy.get("region"):
                    distinct_regions.add(dr_copy["region"])

        # 3. Parse formulas, recompute counts/ACV, and build reconciliation checks
        parsed_rows: list[dict[str, Any]] = []
        reconcile_checks: list[dict[str, Any]] = []
        any_cached_present = False

        for blk in raw_blocks:
            block_non_total_rows: list[dict[str, Any]] = []
            pending_total_rows: list[dict[str, Any]] = []

            for r_info in blk["rows"]:
                source_tab, criteria = _parse_row_formula(
                    r_info["count_formula"],
                    r_info["value_formula"],
                    tab_col_headers,
                )
                is_total = (
                    criteria.get("type") == "block_total"
                    or r_info["row_label"].strip().lower() == "total"
                )
                if is_total:
                    criteria = {"type": "block_total"}
                    source_tab = None

                if source_tab and source_tab in tab_deal_rows:
                    criteria = _resolve_stage_criteria_source(db, criteria, tab_deal_rows[source_tab])

                c_cached = r_info["cached_count"]
                v_cached = r_info["cached_value"]
                has_formula = (
                    (isinstance(r_info["count_formula"], str) and r_info["count_formula"].startswith("="))
                    or (isinstance(r_info["value_formula"], str) and r_info["value_formula"].startswith("="))
                )
                if has_formula and (c_cached is not None or v_cached is not None):
                    any_cached_present = True

                if not is_total:
                    if source_tab and source_tab in tab_deal_rows:
                        matched = [m for m in tab_deal_rows[source_tab] if _matches_criteria(m, criteria)]
                        recomp_count = len(matched)
                        recomp_value = round(sum(m["forecast_acv_amount"] for m in matched), 2)
                    else:
                        recomp_count = 0
                        recomp_value = 0.0

                    row_obj = {
                        "block_key": blk["block_key"],
                        "block_title": blk["block_title"],
                        "block_order": blk["block_order"],
                        "side_group": blk["side_group"],
                        "row_label": r_info["row_label"],
                        "row_order": r_info["row_order"],
                        "is_total": False,
                        "source_tab": source_tab,
                        "criteria_json": criteria,
                        "cached_count": c_cached,
                        "cached_value": v_cached,
                        "recomputed_count": recomp_count,
                        "recomputed_value": recomp_value,
                        "excel_row": r_info["excel_row"],
                        "count_cell": f"{r_info['count_col_letter']}{r_info['excel_row']}",
                        "value_cell": f"{r_info['value_col_letter']}{r_info['excel_row']}",
                        "value_formula": str(r_info["value_formula"] or ""),
                    }
                    block_non_total_rows.append(row_obj)
                    parsed_rows.append(row_obj)
                else:
                    pending_total_rows.append(r_info)

            # Recompute Total rows dynamically as exact sum of non-total rows in the same block
            tot_cnt = sum(r["recomputed_count"] for r in block_non_total_rows)
            tot_val = round(sum(r["recomputed_value"] for r in block_non_total_rows), 2)
            for t_info in pending_total_rows:
                parsed_rows.append({
                    "block_key": blk["block_key"],
                    "block_title": blk["block_title"],
                    "block_order": blk["block_order"],
                    "side_group": blk["side_group"],
                    "row_label": t_info["row_label"],
                    "row_order": t_info["row_order"],
                    "is_total": True,
                    "source_tab": None,
                    "criteria_json": {"type": "block_total"},
                    "cached_count": t_info["cached_count"],
                    "cached_value": t_info["cached_value"],
                    "recomputed_count": tot_cnt,
                    "recomputed_value": tot_val,
                    "excel_row": t_info["excel_row"],
                    "count_cell": f"{t_info['count_col_letter']}{t_info['excel_row']}",
                    "value_cell": f"{t_info['value_col_letter']}{t_info['excel_row']}",
                    "value_formula": str(t_info["value_formula"] or ""),
                })

        # Build reconciliation report (skip compare cleanly if cached values missing)
        match_count = 0
        mismatch_count = 0
        for pr in parsed_rows:
            c_exp = pr["cached_count"]
            v_exp = pr["cached_value"]
            if not any_cached_present or (c_exp is None and v_exp is None):
                status = "skipped"
                note = "No cached Excel value present; comparison skipped."
                diff_cnt = 0
                diff_val = 0.0
            else:
                exp_c_num = 0 if c_exp is None else c_exp
                exp_v_num = 0.0 if v_exp is None else round(v_exp, 2)
                diff_cnt = pr["recomputed_count"] - exp_c_num
                diff_val = round(pr["recomputed_value"] - exp_v_num, 2)
                if diff_cnt == 0 and abs(diff_val) <= 0.015:
                    status = "match"
                    match_count += 1
                    note = ""
                else:
                    status = "mismatch"
                    mismatch_count += 1
                    if pr["is_total"] and pr["value_formula"]:
                        # Old verbose formula note commented out per generic plain warning rule:
                        # note = (
                        #     f"Excel cell {pr['value_cell']} formula ({pr['value_formula']}) yields "
                        #     f"{exp_v_num:,.2f} vs sum of rows {pr['recomputed_value']:,.2f} (diff {diff_val:+,.2f})."
                        # )
                        note = (
                            f"Total in file differs from sum of rows by {abs(diff_val):,.2f} "
                            f"(file value {exp_v_num:,.2f} vs sum of rows {pr['recomputed_value']:,.2f})."
                        )
                    else:
                        note = (
                            f"Count diff {diff_cnt:+d}, Value diff {diff_val:+,.2f}."
                        )

            reconcile_checks.append({
                "block_title": pr["block_title"],
                "row_label": pr["row_label"],
                "is_total": pr["is_total"],
                "source_tab": pr["source_tab"],
                "cached_count": c_exp,
                "cached_value": v_exp,
                "recomputed_count": pr["recomputed_count"],
                "recomputed_value": pr["recomputed_value"],
                "diff_count": diff_cnt,
                "diff_value": diff_val,
                "status": status,
                "note": note,
            })

        title_and_label_texts = [b["block_title"] for b in raw_blocks] + [
            r["row_label"] for r in parsed_rows
        ]
        period_label = _extract_period_label(title_and_label_texts, referenced_tabs_order)
        file_hash = hashlib.sha256(file_bytes).hexdigest()

        existing_active = (
            db.query(PrioritizedUpload)
            .filter(PrioritizedUpload.snapshot_date == snapshot_date, PrioritizedUpload.is_active == True)
            .first()
        )

        return {
            "snapshot_date": snapshot_date.isoformat(),
            "file_name": file_name,
            "file_hash": file_hash,
            "period_label": period_label,
            "referenced_tabs": referenced_tabs_order,
            "total_membership_rows": len(all_memberships),
            "summary_row_count": len(parsed_rows),
            "regions": _sort_regions_dynamically(distinct_regions),
            "has_cached_values": any_cached_present,
            "reconcile_match_count": match_count,
            "reconcile_mismatch_count": mismatch_count,
            "reconcile_checks": reconcile_checks,
            "will_replace_existing": existing_active is not None,
            "existing_file_name": existing_active.file_name if existing_active else None,
            "parsed_rows": parsed_rows,
            "memberships": all_memberships,
        }

    @staticmethod
    def preview_upload(
        db: Session,
        file_bytes: bytes,
        file_name: str,
        requested_date: Optional[str] = None,
    ) -> dict[str, Any]:
        target_date = PrioritizedService._default_snapshot_date(db, requested_date)
        parsed = PrioritizedService.parse_workbook(db, file_bytes, file_name, target_date)
        # Return JSON-safe preview without dumping raw deal membership list
        return {
            "snapshot_date": parsed["snapshot_date"],
            "file_name": parsed["file_name"],
            "period_label": parsed["period_label"],
            "referenced_tabs": parsed["referenced_tabs"],
            "total_membership_rows": parsed["total_membership_rows"],
            "summary_row_count": parsed["summary_row_count"],
            "regions": parsed["regions"],
            "has_cached_values": parsed["has_cached_values"],
            "reconcile_match_count": parsed["reconcile_match_count"],
            "reconcile_mismatch_count": parsed["reconcile_mismatch_count"],
            "reconcile_checks": parsed["reconcile_checks"],
            "will_replace_existing": parsed["will_replace_existing"],
            "existing_file_name": parsed["existing_file_name"],
        }

    @staticmethod
    def commit_upload(
        db: Session,
        file_bytes: bytes,
        file_name: str,
        requested_date: Optional[str],
        actor: UserContext,
        ip_address: Optional[str] = None,
    ) -> dict[str, Any]:
        target_date = PrioritizedService._default_snapshot_date(db, requested_date)
        parsed = PrioritizedService.parse_workbook(db, file_bytes, file_name, target_date)

        # Deactivate previous active upload(s) for the exact same snapshot_date (kept in history)
        db.query(PrioritizedUpload).filter(
            PrioritizedUpload.snapshot_date == target_date,
            PrioritizedUpload.is_active == True,
        ).update({"is_active": False}, synchronize_session=False)

        actor_display = (actor.display_name or "Admin").strip()
        if "@" in actor_display:
            actor_display = "Admin"

        upload = PrioritizedUpload(
            snapshot_date=target_date,
            file_name=file_name,
            file_hash=parsed["file_hash"],
            period_label=parsed["period_label"],
            row_count=parsed["total_membership_rows"],
            summary_row_count=parsed["summary_row_count"],
            has_cached_values=parsed["has_cached_values"],
            reconcile_match_count=parsed["reconcile_match_count"],
            reconcile_mismatch_count=parsed["reconcile_mismatch_count"],
            reconcile_details_json=parsed["reconcile_checks"],
            uploaded_by=actor_display,
            uploaded_at=datetime.now(timezone.utc),
            is_active=True,
        )
        db.add(upload)
        db.flush()

        for pr in parsed["parsed_rows"]:
            db.add(PrioritizedSummaryRow(
                upload_id=upload.id,
                block_key=pr["block_key"],
                block_title=pr["block_title"],
                block_order=pr["block_order"],
                side_group=pr["side_group"],
                row_label=pr["row_label"],
                row_order=pr["row_order"],
                is_total=pr["is_total"],
                source_tab=pr["source_tab"],
                criteria_json=pr["criteria_json"],
                cached_count=pr["cached_count"],
                cached_value=pr["cached_value"],
                recomputed_count=pr["recomputed_count"],
                recomputed_value=pr["recomputed_value"],
            ))

        for m in parsed["memberships"]:
            db.add(PrioritizedDealMembership(
                upload_id=upload.id,
                tab_name=m["tab_name"],
                row_num=m["row_num"],
                opportunity_id_18=m["opportunity_id_18"],
                opportunity_name=m["opportunity_name"],
                account_name=m["account_name"],
                opportunity_owner=m["opportunity_owner"],
                stage_number=m["stage_number"],
                forecast_category=m["forecast_category"],
                forecast_acv_amount=m["forecast_acv_amount"],
                close_date=m["close_date"],
                region=m["region"],
                revised_sub_region_raw=m["revised_sub_region_raw"],
                business_unit=m["business_unit"],
                approval_status=m["approval_status"],
                service_start_date=m["service_start_date"],
                service_end_date=m["service_end_date"],
            ))

        log_audit_event(
            db,
            event_type="prioritized_file_uploaded",
            user_id=actor.user_id,
            user_email=None,
            ip_address=ip_address,
            details={
                "actor_name": actor_display,
                "upload_id": upload.id,
                "snapshot_date": target_date.isoformat(),
                "file_name": file_name,
                "period_label": parsed["period_label"],
                "row_count": parsed["total_membership_rows"],
                "summary_row_count": parsed["summary_row_count"],
                "reconcile_match_count": parsed["reconcile_match_count"],
                "reconcile_mismatch_count": parsed["reconcile_mismatch_count"],
                "replaced_existing": parsed["will_replace_existing"],
            },
        )
        db.commit()
        db.refresh(upload)

        return PrioritizedService.serialize_upload(upload, is_admin=True)

    @staticmethod
    def serialize_upload(upload: PrioritizedUpload, *, is_admin: bool) -> dict[str, Any]:
        # "Uploaded by" shows "Admin" to non-admins; never expose emails
        raw_actor = (upload.uploaded_by or "Admin").strip()
        uploaded_by = raw_actor if (is_admin and "@" not in raw_actor) else "Admin"
        return {
            "id": upload.id,
            "snapshot_date": upload.snapshot_date.isoformat(),
            "file_name": upload.file_name,
            "period_label": upload.period_label,
            "row_count": upload.row_count,
            "summary_row_count": upload.summary_row_count,
            "has_cached_values": upload.has_cached_values,
            "reconcile_match_count": upload.reconcile_match_count,
            "reconcile_mismatch_count": upload.reconcile_mismatch_count,
            "uploaded_by": uploaded_by,
            "uploaded_at": upload.uploaded_at.isoformat() if upload.uploaded_at else None,
            "is_active": bool(upload.is_active),
        }

    @staticmethod
    def get_history(db: Session, ctx: UserContext, limit: int = 30) -> list[dict[str, Any]]:
        uploads = (
            db.query(PrioritizedUpload)
            .order_by(
                PrioritizedUpload.snapshot_date.desc(),
                PrioritizedUpload.is_active.desc(),
                PrioritizedUpload.uploaded_at.desc(),
            )
            .limit(max(1, min(limit, 100)))
            .all()
        )
        return [PrioritizedService.serialize_upload(u, is_admin=ctx.is_admin) for u in uploads]

    @staticmethod
    def _resolve_active_upload(
        db: Session,
        as_of: Optional[str] = None,
    ) -> tuple[Optional[date], Optional[PrioritizedUpload]]:
        target_date: Optional[date] = None
        if as_of and as_of.strip():
            s = as_of.strip()
            try:
                target_date = date.fromisoformat(s[:10])
            except ValueError:
                snap = db.query(UploadSnapshot).filter(UploadSnapshot.id == s).first()
                if snap:
                    target_date = snap.snapshot_date
                else:
                    return None, None
        else:
            active_snap = (
                db.query(UploadSnapshot)
                .filter(UploadSnapshot.is_active_today == True)
                .order_by(UploadSnapshot.snapshot_date.desc())
                .first()
            )
            if active_snap:
                target_date = active_snap.snapshot_date
            else:
                latest_snap = db.query(UploadSnapshot).order_by(UploadSnapshot.snapshot_date.desc()).first()
                if latest_snap:
                    target_date = latest_snap.snapshot_date

        if target_date is not None:
            upload = (
                db.query(PrioritizedUpload)
                .filter(
                    PrioritizedUpload.snapshot_date == target_date,
                    PrioritizedUpload.is_active == True,
                )
                .order_by(PrioritizedUpload.uploaded_at.desc())
                .first()
            )
            return target_date, upload

        # No UploadSnapshot exists yet (e.g. clean DB): check if an active PrioritizedUpload exists
        upload = (
            db.query(PrioritizedUpload)
            .filter(PrioritizedUpload.is_active == True)
            .order_by(PrioritizedUpload.snapshot_date.desc(), PrioritizedUpload.uploaded_at.desc())
            .first()
        )
        return (upload.snapshot_date if upload else None), upload

    @staticmethod
    def _normalize_region_filter(region: Optional[str]) -> Optional[str]:
        if not region:
            return None
        r = region.strip()
        if not r or r.lower() in ("all", "all regions"):
            return None
        return _norm_region(r)

    @staticmethod
    def get_summary(
        db: Session,
        ctx: UserContext,
        as_of: Optional[str] = None,
        region: Optional[str] = None,
    ) -> dict[str, Any]:
        target_date, upload = PrioritizedService._resolve_active_upload(db, as_of=as_of)
        if not upload:
            return {
                "has_file": False,
                "snapshot_date": target_date.isoformat() if target_date else None,
                "period_label": "",
                "file_name": None,
                "uploaded_by": None,
                "uploaded_at": None,
                "selected_region": "All",
                "regions": [],
                "blocks": [],
                "note": "No Prioritized file has been uploaded for the selected data date.",
            }

        rows = (
            db.query(PrioritizedSummaryRow)
            .filter(PrioritizedSummaryRow.upload_id == upload.id)
            .order_by(PrioritizedSummaryRow.block_order.asc(), PrioritizedSummaryRow.row_order.asc())
            .all()
        )
        memberships = (
            db.query(PrioritizedDealMembership)
            .filter(PrioritizedDealMembership.upload_id == upload.id)
            .all()
        )

        kam_owners = _kam_owner_set(ctx)
        norm_region_filter = PrioritizedService._normalize_region_filter(region)

        # Regions available in the file (normalized via _norm_region; scoped by KAM if KAM user)
        available_regions: set[str] = set()
        scoped_memberships_by_tab: dict[str, list[PrioritizedDealMembership]] = defaultdict(list)

        for m in memberships:
            if not _is_deal_allowed_for_ctx(m.opportunity_owner, kam_owners):
                continue
            if m.region:
                available_regions.add(m.region)
            if norm_region_filter and (m.region or "").strip().lower() != norm_region_filter.lower():
                continue
            scoped_memberships_by_tab[m.tab_name].append(m)

        # Organize blocks in parsed order and recompute filtered counts & values
        blocks_by_key: dict[str, dict[str, Any]] = {}
        ordered_block_keys: list[str] = []

        for sr in rows:
            if sr.block_key not in blocks_by_key:
                blocks_by_key[sr.block_key] = {
                    "block_key": sr.block_key,
                    "block_title": sr.block_title,
                    "block_order": sr.block_order,
                    "side_group": sr.side_group,
                    "rows": [],
                    "_non_total_totals": [0, 0.0],
                }
                ordered_block_keys.append(sr.block_key)

        for sr in rows:
            blk = blocks_by_key[sr.block_key]
            if not sr.is_total:
                if sr.source_tab:
                    tab_items = scoped_memberships_by_tab.get(sr.source_tab, [])
                    matched = [m for m in tab_items if _matches_criteria(m, sr.criteria_json)]
                    cnt = len(matched)
                    val = round(sum(float(m.forecast_acv_amount or 0.0) for m in matched), 2)
                else:
                    cnt = 0
                    val = 0.0

                blk["_non_total_totals"][0] += cnt
                blk["_non_total_totals"][1] = round(blk["_non_total_totals"][1] + val, 2)
                blk["rows"].append({
                    "id": sr.id,
                    "row_label": sr.row_label,
                    "row_order": sr.row_order,
                    "is_total": False,
                    "count": cnt,
                    "value": val,
                    "source_tab": sr.source_tab,
                })
            else:
                blk["rows"].append({
                    "id": sr.id,
                    "row_label": sr.row_label,
                    "row_order": sr.row_order,
                    "is_total": True,
                    "count": blk["_non_total_totals"][0],
                    "value": round(blk["_non_total_totals"][1], 2),
                    "source_tab": None,
                })

        blocks_out = []
        for k in ordered_block_keys:
            blk = blocks_by_key[k]
            blk.pop("_non_total_totals", None)
            blocks_out.append(blk)

        upload_meta = PrioritizedService.serialize_upload(upload, is_admin=ctx.is_admin)
        return {
            "has_file": True,
            "upload_id": upload.id,
            "snapshot_date": upload.snapshot_date.isoformat(),
            "period_label": upload.period_label,
            "file_name": upload.file_name,
            "uploaded_by": upload_meta["uploaded_by"],
            "uploaded_at": upload_meta["uploaded_at"],
            "selected_region": norm_region_filter or "All",
            "regions": _sort_regions_dynamically(available_regions),
            "blocks": blocks_out,
            "note": (
                "Summary figures are shown as per the uploaded Prioritized file and may differ "
                "from the portal's Delayed/Slippage logic."
            ),
        }

    @staticmethod
    def _serialize_membership(d: PrioritizedDealMembership, active_opp_ids: set[str]) -> dict[str, Any]:
        return {
            "opportunity_id": d.opportunity_id_18,
            "opportunity_id_18": d.opportunity_id_18,
            "opportunity_name": d.opportunity_name or d.opportunity_id_18,
            "account_name": d.account_name or "",
            "forecast_acv": round(float(d.forecast_acv_amount or 0.0), 2),
            "forecast_acv_amount": round(float(d.forecast_acv_amount or 0.0), 2),
            "stage": d.stage_number or "",
            "stage_number": d.stage_number or "",
            "opportunity_owner": d.opportunity_owner or "",
            "close_date": d.close_date.isoformat() if d.close_date else None,
            "forecast_category": d.forecast_category or "",
            "approval_status": d.approval_status or "",
            "business_unit": d.business_unit or "",
            "region": d.region or "",
            "revised_sub_region": d.revised_sub_region_raw or "",
            "service_start_date": d.service_start_date.isoformat() if d.service_start_date else None,
            "service_end_date": d.service_end_date.isoformat() if d.service_end_date else None,
            "tab_name": d.tab_name,
            "in_active_snapshot": d.opportunity_id_18 in active_opp_ids,
        }

    @staticmethod
    def _collect_row_memberships(
        db: Session,
        sr: PrioritizedSummaryRow,
        kam_owners: Optional[set[str]],
        norm_region_filter: Optional[str],
    ) -> list[PrioritizedDealMembership]:
        if sr.is_total:
            target_rows = (
                db.query(PrioritizedSummaryRow)
                .filter(
                    PrioritizedSummaryRow.upload_id == sr.upload_id,
                    PrioritizedSummaryRow.block_key == sr.block_key,
                    PrioritizedSummaryRow.is_total == False,
                )
                .order_by(PrioritizedSummaryRow.row_order.asc())
                .all()
            )
        else:
            target_rows = [sr]

        needed_tabs = sorted({r.source_tab for r in target_rows if r.source_tab})
        matched_deals: list[PrioritizedDealMembership] = []
        if needed_tabs:
            memberships = (
                db.query(PrioritizedDealMembership)
                .filter(
                    PrioritizedDealMembership.upload_id == sr.upload_id,
                    PrioritizedDealMembership.tab_name.in_(needed_tabs),
                )
                .order_by(PrioritizedDealMembership.tab_name.asc(), PrioritizedDealMembership.row_num.asc())
                .all()
            )
            by_tab: dict[str, list[PrioritizedDealMembership]] = defaultdict(list)
            for m in memberships:
                if not _is_deal_allowed_for_ctx(m.opportunity_owner, kam_owners):
                    continue
                if norm_region_filter and (m.region or "").strip().lower() != norm_region_filter.lower():
                    continue
                by_tab[m.tab_name].append(m)

            seen_membership_ids: set[str] = set()
            for tr in target_rows:
                if not tr.source_tab:
                    continue
                for m in by_tab.get(tr.source_tab, []):
                    if _matches_criteria(m, tr.criteria_json):
                        if m.id not in seen_membership_ids:
                            seen_membership_ids.add(m.id)
                            matched_deals.append(m)

        matched_deals.sort(key=lambda d: (-float(d.forecast_acv_amount or 0.0), d.opportunity_id_18 or ""))
        return matched_deals

    @staticmethod
    def _find_matching_summary_row(
        db: Session,
        upload_id: str,
        ref_row: PrioritizedSummaryRow,
    ) -> Optional[PrioritizedSummaryRow]:
        rows = (
            db.query(PrioritizedSummaryRow)
            .filter(PrioritizedSummaryRow.upload_id == upload_id)
            .all()
        )
        ref_b = (ref_row.block_title or "").strip().lower()
        ref_l = (ref_row.row_label or "").strip().lower()
        for cand in rows:
            if (cand.block_title or "").strip().lower() == ref_b and (cand.row_label or "").strip().lower() == ref_l:
                return cand
        for cand in rows:
            if (cand.block_key or "").strip().lower() == (ref_row.block_key or "").strip().lower() and (cand.row_label or "").strip().lower() == ref_l:
                return cand
        return None

    @staticmethod
    def _resolve_baseline_dates(
        db: Session,
        upload_date: date,
        target_snap: Optional[UploadSnapshot],
        compare_as_of: Optional[str] = None,
    ) -> tuple[date, date]:
        # Yesterday baseline: prefer explicit topbar "Compare to" value -> snapshot yesterday_date -> date - 1
        y_date: Optional[date] = None
        if compare_as_of and compare_as_of.strip():
            parsed = parse_as_of_date(compare_as_of)
            if parsed is not None:
                y_date = parsed
            else:
                comp_snap = resolve_snapshot(
                    db,
                    as_of=compare_as_of,
                    lte_on_date=False,
                    fallback_to_active=False,
                    fallback_to_latest=False,
                )
                if comp_snap:
                    y_date = comp_snap.snapshot_date
        if y_date is None and target_snap and getattr(target_snap, "yesterday_date", None):
            y_date = target_snap.yesterday_date
        if y_date is None:
            y_date = upload_date - timedelta(days=1)

        # Last week baseline: data date minus 7 days (matching v2_overview_service._lastweek_snap)
        lw_date = upload_date - timedelta(days=7)
        return y_date, lw_date

    @staticmethod
    def _compute_baseline_diff(
        db: Session,
        baseline_date: date,
        ref_row: PrioritizedSummaryRow,
        current_deals: list[PrioritizedDealMembership],
        kam_owners: Optional[set[str]],
        norm_region_filter: Optional[str],
        active_opp_ids: set[str],
    ) -> tuple[dict[str, Any], set[str]]:
        base_upload = (
            db.query(PrioritizedUpload)
            .filter(
                PrioritizedUpload.snapshot_date == baseline_date,
                PrioritizedUpload.is_active == True,
            )
            .order_by(PrioritizedUpload.uploaded_at.desc())
            .first()
        )
        if not base_upload:
            return {
                "has_file": False,
                "baseline_date": baseline_date.isoformat(),
                "message": f"No file uploaded for {baseline_date.isoformat()}",
                "baseline_count": None,
                "baseline_acv": None,
                "count_delta": None,
                "acv_delta": None,
                "new_count": 0,
                "left_count": 0,
                "new_ids": [],
                "left_deals": [],
            }, set()

        base_row = PrioritizedService._find_matching_summary_row(db, base_upload.id, ref_row)
        base_deals = (
            PrioritizedService._collect_row_memberships(db, base_row, kam_owners, norm_region_filter)
            if base_row
            else []
        )

        cur_ids = {d.opportunity_id_18 for d in current_deals if d.opportunity_id_18}
        base_ids = {d.opportunity_id_18 for d in base_deals if d.opportunity_id_18}
        new_ids = cur_ids - base_ids
        left_ids = base_ids - cur_ids

        cur_cnt = len(current_deals)
        cur_acv = round(sum(float(d.forecast_acv_amount or 0.0) for d in current_deals), 2)
        base_cnt = len(base_deals)
        base_acv = round(sum(float(d.forecast_acv_amount or 0.0) for d in base_deals), 2)

        left_deals_out = [
            PrioritizedService._serialize_membership(d, active_opp_ids)
            for d in base_deals
            if d.opportunity_id_18 in left_ids
        ]

        return {
            "has_file": True,
            "baseline_date": baseline_date.isoformat(),
            "baseline_upload_id": base_upload.id,
            "baseline_count": base_cnt,
            "baseline_acv": base_acv,
            "count_delta": cur_cnt - base_cnt,
            "acv_delta": round(cur_acv - base_acv, 2),
            "new_count": sum(1 for d in current_deals if d.opportunity_id_18 in new_ids),
            "left_count": len(left_deals_out),
            "new_ids": sorted(new_ids),
            "left_deals": left_deals_out,
        }, base_ids

    @staticmethod
    def _parse_csv_filter(val: Optional[str]) -> list[str]:
        if not val:
            return []
        s = str(val).strip()
        if s.startswith("["):
            try:
                import json
                arr = json.loads(s)
                if isinstance(arr, list):
                    return [str(x).strip() for x in arr if str(x).strip()]
            except Exception:
                pass
        return [part.strip() for part in s.split(",") if part.strip()]

    @staticmethod
    def _filter_deals_list(
        deals: list[dict[str, Any]],
        *,
        accounts: Optional[list[str]] = None,
        owners: Optional[list[str]] = None,
        stages: Optional[list[str]] = None,
        forecast_categories: Optional[list[str]] = None,
        approval_statuses: Optional[list[str]] = None,
        filter_regions: Optional[list[str]] = None,
        business_units: Optional[list[str]] = None,
        close_months: Optional[list[str]] = None,
        baseline: Optional[str] = None,
        only_new: bool = False,
    ) -> list[dict[str, Any]]:
        def _fc_label(v: str) -> str:
            low = (v or "").strip().lower()
            if low in ("", "blank", "(blank)", "none", "unassigned", "null", "nan", "not yet proposed"):
                return "Not yet proposed"
            if low == "closed":
                return "Closed"
            if low in ("commit", "committed"):
                return "Commit"
            if low in ("best case", "bestcase"):
                return "Best Case"
            if low == "pipeline":
                return "Pipeline"
            return (v or "").strip()

        def _appr_label(v: str) -> str:
            low = (v or "").strip().lower()
            if low in ("", "blank", "(blank)", "none", "unassigned", "draft", "null", "nan", "not submitted", "not-submitted"):
                return "Not submitted"
            if low in ("approved - 2nd", "approved 2nd", "approved 2"):
                return "Approved - 2nd"
            if low in ("approved", "approve"):
                return "Approved"
            if low in ("pending approval", "pending-approval", "pending"):
                return "Pending Approval"
            if low == "rejected":
                return "Rejected"
            return (v or "").strip()

        acct_set = {x.lower() for x in (accounts or [])}
        own_set = {x.lower() for x in (owners or [])}
        stg_set = {x.lower() for x in (stages or [])}
        fc_set = {x.lower() for x in (forecast_categories or [])}
        appr_set = {x.lower() for x in (approval_statuses or [])}
        reg_set = {x.lower() for x in (filter_regions or [])}
        bu_set = {x.lower() for x in (business_units or [])}
        mo_set = {x.lower() for x in (close_months or [])}

        out = []
        for d in deals:
            if acct_set and (d.get("account_name") or "").strip().lower() not in acct_set:
                continue
            if own_set and (d.get("opportunity_owner") or "").strip().lower() not in own_set:
                continue
            if stg_set and (d.get("stage") or "").strip().lower() not in stg_set:
                continue
            if fc_set:
                raw_fc = (d.get("forecast_category") or "").strip().lower()
                lbl_fc = _fc_label(d.get("forecast_category") or "").lower()
                if raw_fc not in fc_set and lbl_fc not in fc_set:
                    continue
            if appr_set:
                raw_ap = (d.get("approval_status") or "").strip().lower()
                lbl_ap = _appr_label(d.get("approval_status") or "").lower()
                if raw_ap not in appr_set and lbl_ap not in appr_set:
                    continue
            if reg_set and (d.get("region") or "").strip().lower() not in reg_set:
                continue
            if bu_set and (d.get("business_unit") or "").strip().lower() not in bu_set:
                continue
            if mo_set:
                cd = (d.get("close_date") or "")[:7]
                ym = cd if len(cd) == 7 else "unscheduled"
                if ym.lower() not in mo_set:
                    continue
            if only_new:
                chg_key = "change_last_week" if baseline == "last_week" else "change_yesterday"
                if d.get(chg_key) != "New":
                    continue
            out.append(d)
        return out

    @staticmethod
    def get_deals_for_row(
        db: Session,
        ctx: UserContext,
        row_id: str,
        as_of: Optional[str] = None,
        region: Optional[str] = None,
        compare_as_of: Optional[str] = None,
    ) -> dict[str, Any]:
        sr = db.query(PrioritizedSummaryRow).filter(PrioritizedSummaryRow.id == row_id).first()
        if not sr:
            raise PrioritizedValidationError("Summary row not found.")

        upload = db.query(PrioritizedUpload).filter(PrioritizedUpload.id == sr.upload_id).first()
        if not upload:
            raise PrioritizedValidationError("Associated Prioritized upload not found.")

        # Resolve portal snapshot for in_active_snapshot checks and baseline fallback dates
        target_snap = (
            db.query(UploadSnapshot)
            .filter(UploadSnapshot.snapshot_date == upload.snapshot_date, UploadSnapshot.is_active_today == True)
            .first()
        )
        if not target_snap:
            target_snap = (
                db.query(UploadSnapshot)
                .filter(UploadSnapshot.snapshot_date == upload.snapshot_date)
                .order_by(UploadSnapshot.uploaded_at.desc())
                .first()
            )
        if not target_snap:
            target_snap = (
                db.query(UploadSnapshot)
                .filter(UploadSnapshot.is_active_today == True)
                .order_by(UploadSnapshot.snapshot_date.desc())
                .first()
            )

        active_opp_ids: set[str] = set()
        if target_snap:
            active_opp_ids = {
                row[0]
                for row in db.query(Opportunity.opportunity_id_18)
                .filter(Opportunity.snapshot_id == target_snap.id)
                .all()
                if row[0]
            }

        kam_owners = _kam_owner_set(ctx)
        norm_region_filter = PrioritizedService._normalize_region_filter(region)
        matched_deals = PrioritizedService._collect_row_memberships(db, sr, kam_owners, norm_region_filter)

        y_date, lw_date = PrioritizedService._resolve_baseline_dates(
            db, upload.snapshot_date, target_snap, compare_as_of=compare_as_of
        )
        vs_yesterday, y_base_ids = PrioritizedService._compute_baseline_diff(
            db, y_date, sr, matched_deals, kam_owners, norm_region_filter, active_opp_ids
        )
        vs_last_week, lw_base_ids = PrioritizedService._compute_baseline_diff(
            db, lw_date, sr, matched_deals, kam_owners, norm_region_filter, active_opp_ids
        )

        total_acv = round(sum(float(d.forecast_acv_amount or 0.0) for d in matched_deals), 2)
        deals_out: list[dict[str, Any]] = []
        for d in matched_deals:
            item = PrioritizedService._serialize_membership(d, active_opp_ids)
            item["change_yesterday"] = (
                ("Same" if d.opportunity_id_18 in y_base_ids else "New")
                if vs_yesterday["has_file"]
                else None
            )
            item["change_last_week"] = (
                ("Same" if d.opportunity_id_18 in lw_base_ids else "New")
                if vs_last_week["has_file"]
                else None
            )
            deals_out.append(item)

        return {
            "row_id": sr.id,
            "block_title": sr.block_title,
            "row_label": sr.row_label,
            "is_total": bool(sr.is_total),
            "snapshot_date": upload.snapshot_date.isoformat(),
            "period_label": upload.period_label,
            "selected_region": norm_region_filter or "All",
            "count": len(deals_out),
            "acv": total_acv,
            "total_acv": total_acv,
            "vs_yesterday": vs_yesterday,
            "vs_last_week": vs_last_week,
            "deals": deals_out,
        }

    @staticmethod
    def export_summary_xlsx(
        db: Session,
        ctx: UserContext,
        as_of: Optional[str] = None,
        region: Optional[str] = None,
    ) -> tuple[bytes, str]:
        data = PrioritizedService.get_summary(db, ctx, as_of=as_of, region=region)
        if not data.get("has_file"):
            raise PrioritizedValidationError("No Prioritized file available to export for the selected date.")

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Prioritized Summary"
        ws.views.sheetView[0].showGridLines = True

        # Title & filter context banner (no emails anywhere)
        ws.cell(1, 1, f"Prioritized Summary {data.get('period_label') or ''}".strip()).font = BOLD_FONT
        ws.cell(2, 1, f"Snapshot Date: {data['snapshot_date']} | Region: {data['selected_region']}").font = REGULAR_FONT
        ws.cell(3, 1, f"Uploaded By: {data['uploaded_by']} | File: {data['file_name']}").font = REGULAR_FONT

        row_cursor = 5
        for blk in data["blocks"]:
            ws.cell(row_cursor, 1, blk["block_title"]).font = BOLD_FONT
            row_cursor += 1
            headers = ["Category / Bucket", "Count", "Value (USD)"]
            for c_idx, h_text in enumerate(headers, start=1):
                ws.cell(row_cursor, c_idx, h_text)
            _style_table_header(ws, row_cursor, len(headers))
            row_cursor += 1

            for item in blk["rows"]:
                c1 = ws.cell(row_cursor, 1, item["row_label"])
                c2 = ws.cell(row_cursor, 2, int(item["count"]))
                c3 = ws.cell(row_cursor, 3, float(item["value"]))
                c2.number_format = "#,##0"
                c3.number_format = "$#,##0.00"
                font = BOLD_FONT if item["is_total"] else REGULAR_FONT
                for cell in (c1, c2, c3):
                    cell.font = font
                    cell.border = THIN_BORDER
                    if item["is_total"]:
                        cell.fill = BAND_FILL
                row_cursor += 1
            row_cursor += 1

        ws.cell(row_cursor, 1, data["note"]).font = REGULAR_FONT
        autofit_columns(ws)

        buf = io.BytesIO()
        wb.save(buf)
        reg_slug = _slugify(data["selected_region"])
        fname = f"prioritized_summary_{data['snapshot_date']}_{reg_slug}.xlsx"
        return buf.getvalue(), fname

    @staticmethod
    def export_deals_xlsx(
        db: Session,
        ctx: UserContext,
        row_id: str,
        as_of: Optional[str] = None,
        region: Optional[str] = None,
        compare_as_of: Optional[str] = None,
        accounts: Optional[str] = None,
        owners: Optional[str] = None,
        stages: Optional[str] = None,
        forecast_categories: Optional[str] = None,
        approval_statuses: Optional[str] = None,
        filter_regions: Optional[str] = None,
        business_units: Optional[str] = None,
        close_months: Optional[str] = None,
        baseline: Optional[str] = None,
        only_new: bool = False,
    ) -> tuple[bytes, str]:
        data = PrioritizedService.get_deals_for_row(
            db,
            ctx,
            row_id=row_id,
            as_of=as_of,
            region=region,
            compare_as_of=compare_as_of,
        )
        deals_filtered = PrioritizedService._filter_deals_list(
            data["deals"],
            accounts=PrioritizedService._parse_csv_filter(accounts),
            owners=PrioritizedService._parse_csv_filter(owners),
            stages=PrioritizedService._parse_csv_filter(stages),
            forecast_categories=PrioritizedService._parse_csv_filter(forecast_categories),
            approval_statuses=PrioritizedService._parse_csv_filter(approval_statuses),
            filter_regions=PrioritizedService._parse_csv_filter(filter_regions),
            business_units=PrioritizedService._parse_csv_filter(business_units),
            close_months=PrioritizedService._parse_csv_filter(close_months),
            baseline=baseline,
            only_new=only_new,
        )
        filtered_acv = round(sum(float(d["forecast_acv"] or 0.0) for d in deals_filtered), 2)

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Prioritized Deals"
        ws.views.sheetView[0].showGridLines = True

        ws.cell(1, 1, f"{data['block_title']} — {data['row_label']}").font = BOLD_FONT
        ws.cell(
            2,
            1,
            f"Data as of: {data['snapshot_date']} | Region: {data['selected_region']} | Deals: {len(deals_filtered)} | ACV: ${filtered_acv:,.2f}",
        ).font = REGULAR_FONT

        chg_key = "change_last_week" if baseline == "last_week" else "change_yesterday"
        headers = [
            "Opportunity ID",
            "Opportunity Name",
            "Account Name",
            "Owner",
            "Forecast ACV (USD)",
            "Stage",
            "Forecast Category",
            "Approval Status",
            "Close Date",
            "Business Unit",
            "Region",
            "Change",
            "In Current Snapshot",
        ]
        hdr_row = 4
        for c_idx, h_text in enumerate(headers, start=1):
            ws.cell(hdr_row, c_idx, h_text)
        _style_table_header(ws, hdr_row, len(headers))

        for offset, d in enumerate(deals_filtered, start=1):
            rr = hdr_row + offset
            vals = [
                d["opportunity_id"],
                d["opportunity_name"],
                d["account_name"],
                d["opportunity_owner"],
                float(d["forecast_acv"]),
                d["stage"],
                d["forecast_category"],
                d["approval_status"],
                d["close_date"] or "",
                d["business_unit"],
                d["region"],
                d.get(chg_key) or "—",
                "Yes" if d["in_active_snapshot"] else "No",
            ]
            for c_idx, v in enumerate(vals, start=1):
                cell = ws.cell(rr, c_idx, v)
                cell.font = REGULAR_FONT
                cell.border = THIN_BORDER
                if c_idx == 5:
                    cell.number_format = "$#,##0.00"

        autofit_columns(ws)
        buf = io.BytesIO()
        wb.save(buf)
        row_slug = _slugify(f"{data['block_title']}_{data['row_label']}")[:48]
        fname = f"prioritized_deals_{row_slug}_{data['snapshot_date']}.xlsx"
        return buf.getvalue(), fname
