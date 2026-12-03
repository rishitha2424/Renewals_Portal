"""
ExcelExportService — builds a formatted multi-sheet Excel workbook using openpyxl.
"""
from __future__ import annotations

import io
import re
from datetime import date
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from sqlalchemy.orm import Session

from backend.models.change_log import ChangeLog
from backend.services.analytics_service import AnalyticsService, _opps_to_df
from backend.services.context import ADMIN_CONTEXT, UserContext
from backend.services.v2_overview_service import V2OverviewService
from backend.services.scopes import ScopeService, FilterSpec
from backend.services.settings_service import SettingsService

NAVY_FILL = PatternFill(start_color="12284C", end_color="12284C", fill_type="solid")
BAND_FILL = PatternFill(start_color="DDEBF7", end_color="DDEBF7", fill_type="solid")
GREEN_FILL = PatternFill(start_color="C6EFCE", end_color="C6EFCE", fill_type="solid")
GREEN_FONT = Font(name="Calibri", size=11, color="006100", bold=True)
RED_FILL = PatternFill(start_color="FFC7CE", end_color="FFC7CE", fill_type="solid")
RED_FONT = Font(name="Calibri", size=11, color="9C0006", bold=True)

WHITE_BOLD_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
BOLD_FONT = Font(name="Calibri", size=11, bold=True)
REGULAR_FONT = Font(name="Calibri", size=11)

THIN_BORDER = Border(
    left=Side(style="thin", color="E2E8F0"),
    right=Side(style="thin", color="E2E8F0"),
    top=Side(style="thin", color="E2E8F0"),
    bottom=Side(style="thin", color="E2E8F0"),
)


def style_header_row(ws, cols_count: int):
    for col in range(1, cols_count + 1):
        cell = ws.cell(1, col)
        cell.fill = NAVY_FILL
        cell.font = WHITE_BOLD_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.row_dimensions[1].height = 28
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(cols_count)}1"


def autofit_columns(ws, min_width: int = 12, max_width: int = 45):
    for col in ws.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        for cell in col:
            val_str = str(cell.value or "")
            max_len = max(max_len, len(val_str))
        ws.column_dimensions[col_letter].width = max(min(max_len + 3, max_width), min_width)


def to_int(v) -> int:
    if v is None:
        return 0
    try:
        return int(float(str(v).replace(",", "")))
    except Exception:
        return 0


def to_float(v) -> float:
    if v is None:
        return 0.0
    try:
        return float(str(v).replace(",", ""))
    except Exception:
        return 0.0


def _append_notice_row(ws, ncols: int, note_text: str) -> None:
    """Append a highlighted notice banner row below an approval summary table."""
    ws.append([])
    ws.append([note_text])
    nr = ws.max_row
    ws.merge_cells(start_row=nr, start_column=1, end_row=nr, end_column=ncols)
    for c in range(1, ncols + 1):
        cell = ws.cell(nr, c)
        cell.fill = PatternFill(start_color="FEF3C7", end_color="FEF3C7", fill_type="solid")
        cell.font = Font(name="Calibri", size=11, bold=True, color="92400E")
        cell.border = THIN_BORDER
    ws.cell(nr, 1).alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.row_dimensions[nr].height = 24


class ExcelExportService:
    def __init__(self, db: Session):
        self.db = db
        self.analytics_svc = AnalyticsService(db)

    def generate_excel(
        self,
        snapshot_id: str | None = None,
        compare_to: str | None = None,
        scope: str = "renewals",
        include_deleted_lost: bool = False,
        types: list[str] | None = None,
        period: str = "current_quarter",
        regions: list[str] | None = None,
        business_units: list[str] | None = None,
        forecast_categories: list[str] | None = None,
        approval_statuses: list[str] | None = None,
        user_context: UserContext | None = None,
    ) -> tuple[io.BytesIO, str]:
        eff_ctx = user_context or ADMIN_CONTEXT
        is_kam = bool(getattr(eff_ctx, "is_kam", False))
        # 1. Resolve active snapshot
        snap = self.analytics_svc._resolve_snapshot(eff_ctx, snapshot_id)
        if not snap:
            raise ValueError("No active or specified snapshot found in database.")

        # 2. Resolve comparison snapshot (yesterday by default)
        comp_snap = None
        if compare_to:
            comp_snap = self.analytics_svc.get_snapshot_by_id(eff_ctx, compare_to)
            if not comp_snap:
                try:
                    d = date.fromisoformat(compare_to)
                    comp_snap = self.analytics_svc.get_snapshot_by_date(eff_ctx, d)
                except Exception:
                    pass
        if not comp_snap:
            comp_snap = self.analytics_svc._get_adjacent_snapshot(snap, days_back=1)

        wb = openpyxl.Workbook()
        wb.remove(wb.active)  # remove default sheet

        # 3. Resolve unified Scope and FilterSpec (enforces KAM ownership when is_kam)
        eff_sales_types = ["Renewals"] if scope == "renewals" else ["all"]
        fs = FilterSpec(
            sales_types=eff_sales_types,
            period=period or "current_quarter",
            include_deleted_lost=include_deleted_lost,
            types=types,
            regions=regions,
            business_units=business_units,
            forecast_categories=forecast_categories,
            approval_statuses=approval_statuses,
            allowed_owners=list(eff_ctx.all_owner_names) if is_kam else None,
            user_context=eff_ctx,
        )
        res = ScopeService.resolve(fs, snapshot=snap, as_of_date=snap.snapshot_date, db=self.db)
        target_fp = res.resolved_quarter or ScopeService.quarter_of(snap.snapshot_date)
        data_slice = res.data_slice or ScopeService.quarter_label(target_fp)
        is_all_periods = is_kam and (fs.period or "").strip().lower() in ("all", "all_open", "all_open_deals", "all_periods", "all open deals", "all periods")
        is_fy_period = is_kam and bool(re.match(r"^FY\d{4}$", (fs.period or "").strip(), re.IGNORECASE))
        kam_period_label = "All periods" if is_all_periods else ((fs.period or "").strip().upper() if is_fy_period else target_fp)
        parts = target_fp.split("-")
        q_short = parts[0] if len(parts) > 0 else "Q"
        fy_label = ScopeService.quarter_label(target_fp)

        from backend.services.cache_service import analytics_cache
        exp_key = (
            snap.id,
            comp_snap.id if comp_snap else "",
            analytics_cache.normalize_filter_key(fs),
        )
        cached_exp = analytics_cache.get_export(self.db, "excel", exp_key)
        if cached_exp is not None:
            raw_bytes, cached_name = cached_exp
            return io.BytesIO(raw_bytes), cached_name

        # Scoped opportunities matching website exactly (lightweight cached projection)
        opps = analytics_cache.query_scoped_lite(self.db, snap.id, res.conditions)
        df_scoped = _opps_to_df(opps)

        fs_analytics = self.analytics_svc.get_forecast_summary(
            eff_ctx, snapshot_id=snap.id, compare_to=comp_snap.id if comp_snap else None,
            scope=scope, include_deleted_lost=include_deleted_lost,
        )

        ov_svc = V2OverviewService(self.db)
        ov_summary = ov_svc.get_summary(
            eff_ctx,
            as_of=snap.snapshot_date.isoformat(),
            filter_spec=fs,
        )

        approval_scope = target_fp if scope == "renewals" else scope
        kam_fs = fs if is_kam else None
        aps = self.analytics_svc.get_approval_status(
            eff_ctx, snapshot_id=snap.id, compare_to=comp_snap.id if comp_snap else None,
            scope=approval_scope, include_deleted_lost=include_deleted_lost, filter_spec=kam_fs,
        )
        bu_aps = self.analytics_svc.get_approval_by_bu(
            eff_ctx, snapshot_id=snap.id, mode="as_in_excel",
            scope=approval_scope, include_deleted_lost=include_deleted_lost, filter_spec=kam_fs,
        )
        blank_row = next(
            (r for r in aps.get("rows", []) if str(r.get("approval_status", "")).strip().lower() in ("blank", "not submitted")),
            {},
        )
        if is_kam:
            not_submitted_note = None
        else:
            notice_cfg = SettingsService.get_not_submitted_notice(
                self.db,
                website_count=int(blank_row.get("count", 0) or 0),
                website_acv=float(blank_row.get("acv", 0.0) or 0.0),
            )
            not_submitted_note = notice_cfg.get("active_text") if notice_cfg.get("enabled") else None
        comp_data = {}
        if comp_snap:
            comp_scope = target_fp if scope == "renewals" else scope
            comp_data = self.analytics_svc.get_comparison(
                eff_ctx, comp_snap.snapshot_date, snap.snapshot_date,
                scope=comp_scope, include_deleted_lost=include_deleted_lost, filter_spec=kam_fs,
            )

        # -------------------------------------------------------------
        # Sheet 1: Expiry <Quarter> Summary (or Close Period Summary for KAM)
        # -------------------------------------------------------------
        if is_kam:
            ws1_title = (
                "Close Period Summary"
                if is_all_periods
                else (f"Close {fs.period.upper()} Summary"[:31] if is_fy_period else f"Close {q_short} Summary")
            )
            col1_hdr = "Scope" if is_all_periods else "Close Period"
        else:
            ws1_title = f"Expiry {q_short} Summary"
            col1_hdr = "Service Expiry Period"
        ws1 = wb.create_sheet(title=ws1_title)
        headers1 = [
            col1_hdr,
            "Forecast Category",
            "Today Amount",
            "Today Count",
            "T-Y Amount",
            "T-Y Count",
            "T-LW Amount",
            "T-LW Count",
        ]
        ws1.append(headers1)
        style_header_row(ws1, len(headers1))

        if ov_summary:
            ov_tot = ov_summary.get("total", {})
            ov_cats = ov_summary.get("categories", {})
            ov_dy = ov_tot.get("delta_yesterday", {}) or {}
            ov_dlw = ov_tot.get("delta_lastweek", {}) or {}

            cat_keys = ["Closed", "Commit", "Best Case", "Pipeline", "Blank"] if is_kam else ["Commit", "Best Case", "Pipeline", "Blank"]

            r_idx = 2
            # Parent row
            ws1.append([
                kam_period_label if is_kam else target_fp,
                "",
                ov_tot.get("acv", 0),
                int(ov_tot.get("count", 0)),
                ov_dy.get("acv", 0),
                int(ov_dy.get("count", 0)),
                ov_dlw.get("acv", 0),
                int(ov_dlw.get("count", 0)),
            ])
            for c in range(1, 9):
                cell = ws1.cell(r_idx, c)
                cell.fill = BAND_FILL
                cell.font = BOLD_FONT
                cell.border = THIN_BORDER
            ws1.cell(r_idx, 3).number_format = "$#,##0.00"
            ws1.cell(r_idx, 4).number_format = "#,##0"
            ws1.cell(r_idx, 5).number_format = "$#,##0.00"
            ws1.cell(r_idx, 6).number_format = "#,##0"
            ws1.cell(r_idx, 7).number_format = "$#,##0.00"
            ws1.cell(r_idx, 8).number_format = "#,##0"

            for c, v in [
                (5, ov_dy.get("acv", 0)),
                (6, ov_dy.get("count", 0)),
                (7, ov_dlw.get("acv", 0)),
                (8, ov_dlw.get("count", 0)),
            ]:
                if v > 0:
                    ws1.cell(r_idx, c).fill = GREEN_FILL
                    ws1.cell(r_idx, c).font = GREEN_FONT
                elif v < 0:
                    ws1.cell(r_idx, c).fill = RED_FILL
                    ws1.cell(r_idx, c).font = RED_FONT
            r_idx += 1

            for c_k in cat_keys:
                c_data = ov_cats.get(c_k, {})
                c_dy = c_data.get("delta_yesterday", {}) or {}
                c_dlw = c_data.get("delta_lastweek", {}) or {}
                c_label = "Not yet proposed" if c_k == "Blank" else c_k

                ws1.append([
                    "",
                    c_label,
                    c_data.get("acv", 0),
                    int(c_data.get("count", 0)),
                    c_dy.get("acv", 0),
                    int(c_dy.get("count", 0)),
                    c_dlw.get("acv", 0),
                    int(c_dlw.get("count", 0)),
                ])
                for c in range(1, 9):
                    ws1.cell(r_idx, c).border = THIN_BORDER
                    ws1.cell(r_idx, c).font = REGULAR_FONT
                ws1.cell(r_idx, 3).number_format = "$#,##0.00"
                ws1.cell(r_idx, 4).number_format = "#,##0"
                ws1.cell(r_idx, 5).number_format = "$#,##0.00"
                ws1.cell(r_idx, 6).number_format = "#,##0"
                ws1.cell(r_idx, 7).number_format = "$#,##0.00"
                ws1.cell(r_idx, 8).number_format = "#,##0"

                for c, v in [
                    (5, c_dy.get("acv", 0)),
                    (6, c_dy.get("count", 0)),
                    (7, c_dlw.get("acv", 0)),
                    (8, c_dlw.get("count", 0)),
                ]:
                    if v > 0:
                        ws1.cell(r_idx, c).fill = GREEN_FILL
                        ws1.cell(r_idx, c).font = GREEN_FONT
                    elif v < 0:
                        ws1.cell(r_idx, c).fill = RED_FILL
                        ws1.cell(r_idx, c).font = RED_FONT
                r_idx += 1

            # Grand Total row
            ws1.append([
                "Grand Total",
                "",
                ov_tot.get("acv", 0),
                int(ov_tot.get("count", 0)),
                ov_dy.get("acv", 0),
                int(ov_dy.get("count", 0)),
                ov_dlw.get("acv", 0),
                int(ov_dlw.get("count", 0)),
            ])
            for c in range(1, 9):
                cell = ws1.cell(r_idx, c)
                cell.fill = NAVY_FILL
                cell.font = WHITE_BOLD_FONT
                cell.border = THIN_BORDER
            ws1.cell(r_idx, 3).number_format = "$#,##0.00"
            ws1.cell(r_idx, 4).number_format = "#,##0"
            ws1.cell(r_idx, 5).number_format = "$#,##0.00"
            ws1.cell(r_idx, 6).number_format = "#,##0"
            ws1.cell(r_idx, 7).number_format = "$#,##0.00"
            ws1.cell(r_idx, 8).number_format = "#,##0"
            if is_kam and not is_all_periods:
                r_idx += 2
                ws1.cell(r_idx, 1, f"Period: {data_slice} | To view other periods, change Period in the top bar.")
            autofit_columns(ws1)
        else:
            by_cell = fs_analytics.get("by_cell", {})
            by_quarter = fs_analytics.get("by_quarter", {})
            totals = fs_analytics.get("totals", {})

            quarters = ScopeService.sort_quarters(list(by_quarter.keys()))
            if not quarters:
                quarters = ScopeService.sort_quarters(list({k.split("|")[0] for k in by_cell.keys() if "|" in k}))

            canonical_cat_order = ["Closed", "Commit", "Best Case", "Pipeline", "Not yet proposed", "Blank"]
            q_cats = []
            for q in quarters:
                present_cats = []
                for k, c_d in by_cell.items():
                    if k.startswith(f"{q}|"):
                        cat_name = k.split("|", 1)[1]
                        t_c = c_d.get("today", {})
                        if t_c.get("count", 0) != 0 or t_c.get("acv", 0) != 0:
                            present_cats.append(cat_name)
                sorted_cats = sorted(set(present_cats), key=lambda c: canonical_cat_order.index(c) if c in canonical_cat_order else 999)
                if not sorted_cats:
                    sorted_cats = ["Commit"]
                q_cats.append((q, sorted_cats))

            r_idx = 2
            for q, cats in q_cats:
                q_d = by_quarter.get(q, {})
                t_q = q_d.get("today", {})
                ty_q = q_d.get("delta_vs_yesterday", {}) or {}
                tlw_q = q_d.get("delta_vs_lastweek", {}) or {}

                ws1.append([
                    q,
                    "",
                    t_q.get("acv", 0),
                    int(t_q.get("count", 0)),
                    ty_q.get("acv", 0),
                    int(ty_q.get("count", 0)),
                    tlw_q.get("acv", 0),
                    int(tlw_q.get("count", 0)),
                ])
                for c in range(1, 9):
                    cell = ws1.cell(r_idx, c)
                    cell.fill = BAND_FILL
                    cell.font = BOLD_FONT
                    cell.border = THIN_BORDER
                ws1.cell(r_idx, 3).number_format = "$#,##0.00"
                ws1.cell(r_idx, 4).number_format = "#,##0"
                ws1.cell(r_idx, 5).number_format = "$#,##0.00"
                ws1.cell(r_idx, 6).number_format = "#,##0"
                ws1.cell(r_idx, 7).number_format = "$#,##0.00"
                ws1.cell(r_idx, 8).number_format = "#,##0"

                for c, v in [
                    (5, ty_q.get("acv", 0)),
                    (6, ty_q.get("count", 0)),
                    (7, tlw_q.get("acv", 0)),
                    (8, tlw_q.get("count", 0)),
                ]:
                    if v > 0:
                        ws1.cell(r_idx, c).fill = GREEN_FILL
                        ws1.cell(r_idx, c).font = GREEN_FONT
                    elif v < 0:
                        ws1.cell(r_idx, c).fill = RED_FILL
                        ws1.cell(r_idx, c).font = RED_FONT
                r_idx += 1

                for cat in cats:
                    c_d = by_cell.get(f"{q}|{cat}", by_cell.get((q, cat), {}))
                    t_c = c_d.get("today", {})
                    ty_c = c_d.get("delta_vs_yesterday", {}) or {}
                    tlw_c = c_d.get("delta_vs_lastweek", {}) or {}
                    ws1.append([
                        "",
                        cat,
                        t_c.get("acv", 0),
                        int(t_c.get("count", 0)),
                        ty_c.get("acv", 0),
                        int(ty_c.get("count", 0)),
                        tlw_c.get("acv", 0),
                        int(tlw_c.get("count", 0)),
                    ])
                    for c in range(1, 9):
                        ws1.cell(r_idx, c).border = THIN_BORDER
                        ws1.cell(r_idx, c).font = REGULAR_FONT
                    ws1.cell(r_idx, 3).number_format = "$#,##0.00"
                    ws1.cell(r_idx, 4).number_format = "#,##0"
                    ws1.cell(r_idx, 5).number_format = "$#,##0.00"
                    ws1.cell(r_idx, 6).number_format = "#,##0"
                    ws1.cell(r_idx, 7).number_format = "$#,##0.00"
                    ws1.cell(r_idx, 8).number_format = "#,##0"

                    for c, v in [
                        (5, ty_c.get("acv", 0)),
                        (6, ty_c.get("count", 0)),
                        (7, tlw_c.get("acv", 0)),
                        (8, tlw_c.get("count", 0)),
                    ]:
                        if v > 0:
                            ws1.cell(r_idx, c).fill = GREEN_FILL
                            ws1.cell(r_idx, c).font = GREEN_FONT
                        elif v < 0:
                            ws1.cell(r_idx, c).fill = RED_FILL
                            ws1.cell(r_idx, c).font = RED_FONT
                    r_idx += 1

            # Grand Total row
            t_tot = totals.get("today", {}) or {}
            ty_tot = totals.get("delta_vs_yesterday", {}) or {}
            tlw_tot = totals.get("delta_vs_lastweek", {}) or {}
            ws1.append([
                "Grand Total",
                "",
                to_float(t_tot.get("acv")),
                to_int(t_tot.get("count")),
                to_float(ty_tot.get("acv")),
                to_int(ty_tot.get("count")),
                to_float(tlw_tot.get("acv")),
                to_int(tlw_tot.get("count")),
            ])
            for c in range(1, 9):
                cell = ws1.cell(r_idx, c)
                cell.fill = NAVY_FILL
                cell.font = WHITE_BOLD_FONT
                cell.border = THIN_BORDER
            ws1.cell(r_idx, 3).number_format = "$#,##0.00"
            ws1.cell(r_idx, 4).number_format = "#,##0"
            ws1.cell(r_idx, 5).number_format = "$#,##0.00"
            ws1.cell(r_idx, 6).number_format = "#,##0"
            ws1.cell(r_idx, 7).number_format = "$#,##0.00"
            ws1.cell(r_idx, 8).number_format = "#,##0"
            if is_kam and not is_all_periods:
                r_idx += 2
                ws1.cell(r_idx, 1, f"Period: {data_slice} | To view other periods, change Period in the top bar.")
            autofit_columns(ws1)

        # -------------------------------------------------------------
        # Sheet 2: Approval Status Summary
        # -------------------------------------------------------------
        ws2 = wb.create_sheet(title="Approval Status Summary")
        headers2 = ["Opportunity Approval Status", "Count", "ACV", "% Count", "% ACV"]
        ws2.append(headers2)
        style_header_row(ws2, len(headers2))

        app_rows = aps.get("rows", [])
        for r in app_rows:
            ws2.append([
                r["approval_status"],
                r["count"],
                r["acv"],
                r["pct_count"] / 100,
                r["pct_acv"] / 100,
            ])
            r_num = ws2.max_row
            ws2.cell(r_num, 2).number_format = "#,##0"
            ws2.cell(r_num, 3).number_format = "$#,##0.00"
            ws2.cell(r_num, 4).number_format = "0.0%"
            ws2.cell(r_num, 5).number_format = "0.0%"
            for c in range(1, 6):
                ws2.cell(r_num, c).border = THIN_BORDER

        # Grand Total row
        ws2.append(["Grand Total", aps.get("total_count", 0), aps.get("total_acv", 0), 1.0, 1.0])
        gt_row = ws2.max_row
        for c in range(1, 6):
            ws2.cell(gt_row, c).fill = NAVY_FILL
            ws2.cell(gt_row, c).font = WHITE_BOLD_FONT
            ws2.cell(gt_row, c).border = THIN_BORDER
        ws2.cell(gt_row, 2).number_format = "#,##0"
        ws2.cell(gt_row, 3).number_format = "$#,##0.00"
        ws2.cell(gt_row, 4).number_format = "0.0%"
        ws2.cell(gt_row, 5).number_format = "0.0%"
        autofit_columns(ws2)
        if not_submitted_note:
            _append_notice_row(ws2, 5, not_submitted_note)

        # -------------------------------------------------------------
        # Sheet 3: Approval Status BU Summary
        # -------------------------------------------------------------
        ws3 = wb.create_sheet(title="Approval Status BU Summary")
        headers3 = [
            "Business Unit",
            "Total Opportunities",
            "Approved",
            "Approved - 2nd",
            "Pending-Approval",
            "Blank",
            "Rejected",
        ]
        ws3.append(headers3)
        style_header_row(ws3, len(headers3))

        bu_excel_rows = [
            r for r in bu_aps.get("as_in_excel_rows", [])
            if not is_kam or int(r.get("total_count", 0) or 0) > 0
        ]
        for r in bu_excel_rows:
            ws3.append([
                r.get("business_unit"),
                r.get("total_count", 0),
                r.get("approved_count", 0) or "-",
                r.get("approved_2nd_count", 0) or "-",
                r.get("pending_count", 0) or "-",
                r.get("blank_count", 0) or "-",
                r.get("rejected_count", 0) or "-",
            ])
            rn = ws3.max_row
            ws3.cell(rn, 2).number_format = "#,##0"
            for c in range(1, 8):
                ws3.cell(rn, c).border = THIN_BORDER

        tot_bu = bu_aps.get("total", {})
        ws3.append([
            "Total",
            tot_bu.get("total_count", 0),
            tot_bu.get("approved_count", 0),
            tot_bu.get("approved_2nd_count", 0),
            tot_bu.get("pending_count", 0),
            tot_bu.get("blank_count", 0),
            tot_bu.get("rejected_count", 0),
        ])
        rn = ws3.max_row
        for c in range(1, 8):
            ws3.cell(rn, c).fill = NAVY_FILL
            ws3.cell(rn, c).font = WHITE_BOLD_FONT
            ws3.cell(rn, c).border = THIN_BORDER
            if c > 1:
                ws3.cell(rn, c).number_format = "#,##0"
        autofit_columns(ws3)
        if not_submitted_note:
            _append_notice_row(ws3, 7, not_submitted_note)

        # -------------------------------------------------------------
        # Sheet 4: Forecast Category Summary
        # -------------------------------------------------------------
        ws4 = wb.create_sheet(title="Forecast Category Summary")
        headers4 = [
            "Forecast Category",
            "Today Count",
            "Today ACV",
            "Yesterday Count",
            "Yesterday ACV",
            "Count Diff",
            "ACV Diff",
        ]
        ws4.append(headers4)
        style_header_row(ws4, len(headers4))

        fc_list = comp_data.get("forecast_category", [])
        for fc in fc_list:
            c_label = "(Blank)" if fc.get("category") == "Blank" else fc.get("category")
            ws4.append([
                c_label,
                fc.get("to_count", 0),
                fc.get("to_acv", 0),
                fc.get("from_count", 0),
                fc.get("from_acv", 0),
                fc.get("count_diff", 0),
                fc.get("acv_diff", 0),
            ])
            rn = ws4.max_row
            ws4.cell(rn, 2).number_format = "#,##0"
            ws4.cell(rn, 3).number_format = "$#,##0.00"
            ws4.cell(rn, 4).number_format = "#,##0"
            ws4.cell(rn, 5).number_format = "$#,##0.00"
            ws4.cell(rn, 6).number_format = "#,##0"
            ws4.cell(rn, 7).number_format = "$#,##0.00"
            for c in range(1, 8):
                ws4.cell(rn, c).border = THIN_BORDER

            if fc.get("count_diff", 0) > 0:
                ws4.cell(rn, 6).fill = GREEN_FILL
                ws4.cell(rn, 6).font = GREEN_FONT
            elif fc.get("count_diff", 0) < 0:
                ws4.cell(rn, 6).fill = RED_FILL
                ws4.cell(rn, 6).font = RED_FONT

            if fc.get("acv_diff", 0) > 0:
                ws4.cell(rn, 7).fill = GREEN_FILL
                ws4.cell(rn, 7).font = GREEN_FONT
            elif fc.get("acv_diff", 0) < 0:
                ws4.cell(rn, 7).fill = RED_FILL
                ws4.cell(rn, 7).font = RED_FONT

        # Total row
        tot_to_cnt = sum(fc.get("to_count", 0) for fc in fc_list)
        tot_to_acv = sum(fc.get("to_acv", 0) for fc in fc_list)
        tot_fr_cnt = sum(fc.get("from_count", 0) for fc in fc_list)
        tot_fr_acv = sum(fc.get("from_acv", 0) for fc in fc_list)
        tot_c_diff = sum(fc.get("count_diff", 0) for fc in fc_list)
        tot_a_diff = sum(fc.get("acv_diff", 0) for fc in fc_list)
        ws4.append(["Total", tot_to_cnt, tot_to_acv, tot_fr_cnt, tot_fr_acv, tot_c_diff, tot_a_diff])
        rn = ws4.max_row
        for c in range(1, 8):
            ws4.cell(rn, c).fill = NAVY_FILL
            ws4.cell(rn, c).font = WHITE_BOLD_FONT
            ws4.cell(rn, c).border = THIN_BORDER
        ws4.cell(rn, 2).number_format = "#,##0"
        ws4.cell(rn, 3).number_format = "$#,##0.00"
        ws4.cell(rn, 4).number_format = "#,##0"
        ws4.cell(rn, 5).number_format = "$#,##0.00"
        ws4.cell(rn, 6).number_format = "#,##0"
        ws4.cell(rn, 7).number_format = "$#,##0.00"
        autofit_columns(ws4)

        # -------------------------------------------------------------
        # Sheet 5: Forecast Movement (skip empty sheet for KAM)
        # -------------------------------------------------------------
        movements_rows = comp_data.get("movement", [])
        if not is_kam or len(movements_rows) > 0:
            ws5 = wb.create_sheet(title="Forecast Movement")
            headers5 = ["Movement", "Count", "ACV Total"]
            ws5.append(headers5)
            style_header_row(ws5, len(headers5))

            for m in movements_rows:
                from_c = m.get("from") or "(Blank)"
                to_c = m.get("to") or "(Blank)"
                ws5.append([f"{from_c} → {to_c}", m.get("count", 0), m.get("acv", 0)])
                rn = ws5.max_row
                ws5.cell(rn, 2).number_format = "#,##0"
                ws5.cell(rn, 3).number_format = "$#,##0.00"
                for c in range(1, 4):
                    ws5.cell(rn, c).border = THIN_BORDER
            autofit_columns(ws5)

        # -------------------------------------------------------------
        # Sheet 6: ACV Changes (skip empty sheet for KAM)
        # -------------------------------------------------------------
        movers_rows = comp_data.get("all_acv_movers") or comp_data.get("biggest_movers", [])
        if not is_kam or len(movers_rows) > 0:
            ws6 = wb.create_sheet(title="ACV Changes")
            headers6 = [
                "Opportunity ID 18 Digit",
                "Opportunity Name",
                "Old ACV",
                "New ACV",
                "ACV Diff",
                "Change Type",
            ]
            ws6.append(headers6)
            style_header_row(ws6, len(headers6))

            for bm in movers_rows:
                ws6.append([
                    bm.get("opportunity_id_18"),
                    bm.get("opportunity_name"),
                    bm.get("old_acv", 0),
                    bm.get("new_acv", 0),
                    bm.get("acv_diff", 0),
                    bm.get("tag"),
                ])
                rn = ws6.max_row
                ws6.cell(rn, 3).number_format = "$#,##0.00"
                ws6.cell(rn, 4).number_format = "$#,##0.00"
                ws6.cell(rn, 5).number_format = "$#,##0.00"
                for c in range(1, 7):
                    ws6.cell(rn, c).border = THIN_BORDER
                if bm.get("acv_diff", 0) > 0:
                    ws6.cell(rn, 5).fill = GREEN_FILL
                    ws6.cell(rn, 5).font = GREEN_FONT
                elif bm.get("acv_diff", 0) < 0:
                    ws6.cell(rn, 5).fill = RED_FILL
                    ws6.cell(rn, 5).font = RED_FONT
            autofit_columns(ws6)

        # -------------------------------------------------------------
        # Sheet 7: Top 10 Region Summary (skip empty sheet for KAM)
        # -------------------------------------------------------------
        regions = sorted(list(set(o.sub_region for o in opps if o.sub_region)))
        if not is_kam or len(opps) > 0:
            ws7 = wb.create_sheet(title="Top 10 Region Summary")
            headers7 = [
                "Sub-Region",
                "Rank",
                "Opportunity ID 18 Digit",
                "Opportunity Name",
                "Forecast ACV Amount",
            ]
            ws7.append(headers7)
            style_header_row(ws7, len(headers7))

            listed_ws7 = 0
            for reg in regions:
                reg_opps = sorted(
                    [o for o in opps if o.sub_region == reg],
                    key=lambda o: float(o.forecast_acv_amount or 0),
                    reverse=True,
                )[:10]
                for rank, o in enumerate(reg_opps, 1):
                    listed_ws7 += 1
                    ws7.append([
                        reg,
                        rank,
                        o.opportunity_id_18,
                        o.opportunity_name,
                        float(o.forecast_acv_amount or 0),
                    ])
                    rn = ws7.max_row
                    ws7.cell(rn, 2).number_format = "#,##0"
                    ws7.cell(rn, 5).number_format = "$#,##0.00"
                    for c in range(1, 6):
                        ws7.cell(rn, c).border = THIN_BORDER
            if is_kam and len(opps) > listed_ws7:
                ws7.cell(ws7.max_row + 2, 1, f"Note: Lists top 10 opportunities by ACV per sub-region ({listed_ws7} shown out of {len(opps)} in scope).")
            autofit_columns(ws7)

        # -------------------------------------------------------------
        # Sheet 8: Top 10 Region BU Summary (skip empty sheet for KAM)
        # -------------------------------------------------------------
        if not is_kam or len(opps) > 0:
            ws8 = wb.create_sheet(title="Top 10 Region BU Summary")
            headers8 = [
                "Sub-Region",
                "Business Unit",
                "Rank",
                "Opportunity ID 18 Digit",
                "Opportunity Name",
                "Forecast ACV Amount",
            ]
            ws8.append(headers8)
            style_header_row(ws8, len(headers8))

            for reg in regions:
                reg_opps = [o for o in opps if o.sub_region == reg]
                bu_max = {}
                for o in reg_opps:
                    bu = o.business_unit_raw or "Unknown"
                    val = float(o.forecast_acv_amount or 0)
                    if bu not in bu_max or val > bu_max[bu]:
                        bu_max[bu] = val
                leading_bu = max(bu_max.keys(), key=lambda b: bu_max[b]) if bu_max else "None"
                bu_opps = sorted(
                    [o for o in reg_opps if (o.business_unit_raw or "Unknown") == leading_bu],
                    key=lambda o: float(o.forecast_acv_amount or 0),
                    reverse=True,
                )[:10]
                for rank, o in enumerate(bu_opps, 1):
                    ws8.append([
                        reg,
                        leading_bu,
                        rank,
                        o.opportunity_id_18,
                        o.opportunity_name,
                        float(o.forecast_acv_amount or 0),
                    ])
                    rn = ws8.max_row
                    ws8.cell(rn, 3).number_format = "#,##0"
                    ws8.cell(rn, 6).number_format = "$#,##0.00"
                    for c in range(1, 7):
                        ws8.cell(rn, c).border = THIN_BORDER
            if is_kam:
                ws8.cell(ws8.max_row + 2, 1, "Note: Lists top 10 opportunities by ACV in the leading Business Unit per sub-region.")
            autofit_columns(ws8)

        # -------------------------------------------------------------
        # Sheet 9: Change Log (skip empty sheet for KAM)
        # -------------------------------------------------------------
        cls = []
        if comp_snap:
            cl_q = self.db.query(ChangeLog).filter(
                ChangeLog.snapshot_from_id == comp_snap.id,
                ChangeLog.snapshot_to_id == snap.id,
            )
            if is_kam:
                owned_ids = {o.opportunity_id_18 for o in opps if getattr(o, "opportunity_id_18", None)}
                comp_opps = analytics_cache.query_scoped_lite(self.db, comp_snap.id, res.conditions)
                owned_ids.update(o.opportunity_id_18 for o in comp_opps if getattr(o, "opportunity_id_18", None))
                cls = cl_q.filter(ChangeLog.opportunity_id_18.in_(list(owned_ids))).all() if owned_ids else []
            else:
                cls = cl_q.all()
        if not is_kam or len(cls) > 0:
            ws9 = wb.create_sheet(title="Change Log")
            headers9 = [
                "Opportunity ID 18 Digit",
                "Opportunity Name",
                "Changed Column",
                "Old Value",
                "New Value",
                "Opportunity Status",
                "Change Type",
            ]
            ws9.append(headers9)
            style_header_row(ws9, len(headers9))

            for cl in cls:
                ws9.append([
                    cl.opportunity_id_18,
                    cl.opportunity_name,
                    cl.changed_column,
                    cl.old_value,
                    cl.new_value,
                    cl.opportunity_status,
                    cl.change_type,
                ])
                rn = ws9.max_row
                for c in range(1, 8):
                    ws9.cell(rn, c).border = THIN_BORDER
            autofit_columns(ws9)

        # -------------------------------------------------------------
        # Sheet 10: All Opportunities
        # -------------------------------------------------------------
        ws10 = wb.create_sheet(title="All Opportunities")
        headers10 = [
            "Opportunity ID 18 Digit",
            "Opportunity Name",
            "Account Name",
            "Sub-Region",
            "Country / Territory",
            "Business Unit",
            "Forecast Category",
            "Forecast ACV Amount",
            "Close Date",
            "Probability %",
            "Approval Status",
            "Service Expiry Period",
            "Closing Year",
            "Renewal Category",
            "Opportunity Owner",
        ]
        ws10.append(headers10)
        style_header_row(ws10, len(headers10))

        for o in opps:
            ws10.append([
                o.opportunity_id_18,
                o.opportunity_name,
                o.account_name,
                o.sub_region,
                o.country_territory,
                o.business_unit_raw,
                o.forecast_category,
                float(o.forecast_acv_amount or 0),
                o.close_date.isoformat() if o.close_date else "",
                o.probability_pct,
                o.approval_status,
                o.service_expiry_period,
                o.closing_year,
                o.renewal_category,
                o.opportunity_owner,
            ])
            rn = ws10.max_row
            ws10.cell(rn, 8).number_format = "$#,##0.00"
            if o.probability_pct is not None:
                ws10.cell(rn, 10).number_format = "0.0%"
            for c in range(1, 16):
                ws10.cell(rn, c).border = THIN_BORDER
        autofit_columns(ws10)

        # -------------------------------------------------------------
        # Sheets 11 & 12: Slippage & Needs review
        # -------------------------------------------------------------
        try:
            from backend.services.v2_delayed_service import V2DelayedService
            del_svc = V2DelayedService(self.db)

            # Slippage sheet
            slip_res = del_svc.get_deals(as_of=snap.id, kind="slippage", filter_spec=fs)
            slip_deals = slip_res.get("deals", [])
            if slip_deals:
                ws_slip = wb.create_sheet(title="Slippage")
                headers_slip = [
                    "Opportunity ID 18 Digit",
                    "Account Name",
                    "Opportunity Name",
                    "Forecast ACV Amount",
                    "Forecast Category",
                    "Service Expiry Date",
                    "Close Date",
                    "Region",
                    "Owner",
                ]
                ws_slip.append(headers_slip)
                style_header_row(ws_slip, len(headers_slip))

                for d in slip_deals:
                    ws_slip.append([
                        d.get("opportunity_id_18", ""),
                        d.get("account_name", ""),
                        d.get("opportunity_name", ""),
                        float(d.get("forecast_acv_amount") or 0.0),
                        d.get("forecast_category", ""),
                        d.get("service_expiry_date", ""),
                        d.get("close_date", ""),
                        d.get("region", ""),
                        d.get("owner") or d.get("opportunity_owner", ""),
                    ])
                    rn = ws_slip.max_row
                    ws_slip.cell(rn, 4).number_format = "$#,##0.00"
                    for c in range(1, 10):
                        ws_slip.cell(rn, c).border = THIN_BORDER
                if is_kam:
                    ws_slip.cell(ws_slip.max_row + 2, 1, "Note: Slippage shows open renewals whose service started in prior/current year with close date in next year.")
                autofit_columns(ws_slip)

            # Needs review sheet
            nr_res = del_svc.get_deals(as_of=snap.id, kind="needs_review", filter_spec=fs)
            nr_deals = nr_res.get("deals", [])
            if nr_deals:
                ws11 = wb.create_sheet(title="Needs review")
                headers11 = [
                    "Review Type",
                    "Opportunity ID 18 Digit",
                    "Account Name",
                    "Opportunity Name",
                    "Forecast ACV Amount",
                    "Forecast Category",
                    "Service Expiry Date",
                    "Close Date",
                    "Group",
                    "Why It Is Here",
                ]
                ws11.append(headers11)
                style_header_row(ws11, len(headers11))

                type_labels = {
                    "missing_service_dates": "Missing service dates",
                    "far_ahead": "Close date more than a year ahead",
                    "other_types": "Other types (not counted)",
                    "negative_acv": "Negative or zero ACV",
                    "expired_no_group": "Service expired before quarter but no delayed Group",
                    "type_1": "Negative or zero ACV",
                    "type_2": "Service expired before quarter but no delayed Group",
                    "type_3": "Close date more than a year ahead",
                }

                for d in nr_deals:
                    t_lbl = type_labels.get(d.get("review_type", ""), d.get("review_type", "Review"))
                    ws11.append([
                        t_lbl,
                        d.get("opportunity_id_18", ""),
                        d.get("account_name", ""),
                        d.get("opportunity_name", ""),
                        float(d.get("forecast_acv_amount") or 0.0),
                        d.get("forecast_category", ""),
                        d.get("service_expiry_date", ""),
                        d.get("close_date", ""),
                        d.get("group", ""),
                        d.get("why_it_is_here", ""),
                    ])
                    rn = ws11.max_row
                    ws11.cell(rn, 5).number_format = "$#,##0.00"
                    for c in range(1, 11):
                        ws11.cell(rn, c).border = THIN_BORDER
                if is_kam:
                    ws11.cell(ws11.max_row + 2, 1, "Note: Needs review lists open deals flagged for missing service dates, distant close dates, or negative ACV.")
                autofit_columns(ws11)
        except Exception as exc:
            import logging
            logging.getLogger(__name__).warning("Could not append Slippage / Needs review sheet: %s", exc)

        if is_kam and not is_all_periods:
            owner_label = getattr(eff_ctx, "display_name", None) or getattr(eff_ctx, "owner_name", None) or "KAM"
            for ws_item in wb.worksheets:
                ws_item.oddFooter.left.text = f"Period: {data_slice} | {owner_label}"

        output = io.BytesIO()
        wb.save(output)
        raw_bytes = output.getvalue()
        filename = f"Mobileum_Renewals_Daily_Update_{snap.snapshot_date.isoformat()}.xlsx"
        analytics_cache.set_export(self.db, "excel", exp_key, raw_bytes, filename)
        output.seek(0)
        return output, filename
