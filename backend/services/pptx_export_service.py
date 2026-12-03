"""
PptxExportService — fills Mobileum_Renewals_Template.pptx using database and analytics service.
"""
from __future__ import annotations

import io
import os
import re
from datetime import date
from decimal import Decimal
from pathlib import Path
import pandas as pd
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.chart.data import CategoryChartData
from pptx.util import Inches, Pt
from sqlalchemy.orm import Session

from backend.config import settings
from backend.models.snapshot import UploadSnapshot
from backend.services.analytics_service import AnalyticsService, _opps_to_df
from backend.services.context import ADMIN_CONTEXT, UserContext
from backend.services.scopes import ScopeService, FilterSpec
from backend.services.settings_service import SettingsService
from backend.services.v2_overview_service import V2OverviewService

GREEN = RGBColor(0x92, 0xD0, 0x6E)
RED = RGBColor(0xF4, 0xB0, 0x84)
BAND = RGBColor(0xDD, 0xEB, 0xF7)


def setc(cell, text: str, fill="keep"):
    """
    Set text of cell's first paragraph run without wiping font formatting.
    """
    p = cell.text_frame.paragraphs[0]
    if p.runs:
        p.runs[0].text = str(text)
        for r in p.runs[1:]:
            r.text = ""
    else:
        p.add_run().text = str(text)
    if fill != "keep":
        if fill is None:
            cell.fill.background()
        else:
            cell.fill.solid()
            cell.fill.fore_color.rgb = fill


def sfill(v, base=None):
    """Return green if positive, red if negative, else base."""
    try:
        x = float(str(v).replace(",", "").replace("$", "").replace("+", "").strip())
    except Exception:
        return base
    return GREEN if x > 0 else RED if x < 0 else base


def money(v, d=2) -> str:
    if v is None:
        return ""
    try:
        x = float(v)
        return f"{x:,.{d}f}"
    except Exception:
        return str(v)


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


def find(shape_container, prefix: str):
    return [sh for sh in shape_container.shapes if sh.name.startswith(prefix)]


def title(slide) -> str:
    return slide.shapes.title.text_frame.text if slide.shapes.title is not None else ""


def set_text(shape, text: str):
    if shape.text_frame.paragraphs and shape.text_frame.paragraphs[0].runs:
        shape.text_frame.paragraphs[0].runs[0].text = text
        for x in shape.text_frame.paragraphs[0].runs[1:]:
            x.text = ""
    else:
        shape.text_frame.text = text


def set_kpi_card(shape, label: str, value: str):
    """
    Replace existing text in KPI card:
    Paragraph 0: label
    Paragraph 1: one value line
    Clear any extra lines or paragraphs.
    """
    tf = shape.text_frame
    if len(tf.paragraphs) > 0:
        p0 = tf.paragraphs[0]
        if p0.runs:
            p0.runs[0].text = str(label)
            for r in p0.runs[1:]:
                r.text = ""
        else:
            p0.text = str(label)
    if len(tf.paragraphs) > 1:
        p1 = tf.paragraphs[1]
        if p1.runs:
            p1.runs[0].text = str(value)
            for r in p1.runs[1:]:
                r.text = ""
        else:
            p1.text = str(value)
    for p in tf.paragraphs[2:]:
        p.text = ""


def adjust_table_rows(tbl, target_row_count: int):
    """
    Dynamically add or remove rows from a PowerPoint table before the Grand Total row.
    Clones styling of row 2 for added rows.
    """
    import copy
    current_count = len(tbl.rows)
    if current_count < target_row_count:
        template_tr = copy.deepcopy(tbl.rows[2]._tr)
        for tc in template_tr.iter():
            if tc.tag.endswith("}t"):
                tc.text = ""
        while len(tbl.rows) < target_row_count:
            last_idx = len(tbl.rows) - 1
            new_tr = copy.deepcopy(template_tr)
            tbl.rows[last_idx]._tr.addprevious(new_tr)
    elif current_count > target_row_count:
        while len(tbl.rows) > target_row_count:
            remove_idx = len(tbl.rows) - 2
            tbl._tbl.remove(tbl.rows[remove_idx]._tr)


def _add_slide_notice(slide, prs, text: str) -> None:
    """Add a compact, noticeable footer banner on PPTX approval slides."""
    if not text:
        return
    margin_x = Inches(0.5)
    box_h = Inches(0.32)
    top = prs.slide_height - Inches(0.42)
    width = prs.slide_width - Inches(1.0)
    tb = slide.shapes.add_textbox(margin_x, top, width, box_h)
    tb.fill.solid()
    tb.fill.fore_color.rgb = RGBColor(0xFE, 0xF3, 0xC7)
    tb.line.color.rgb = RGBColor(0xF5, 0x9E, 0x0B)
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = Inches(0.1)
    tf.margin_right = Inches(0.1)
    tf.margin_top = Inches(0.03)
    tf.margin_bottom = Inches(0.03)
    p = tf.paragraphs[0]
    run = p.add_run()
    run.text = text
    run.font.size = Pt(10)
    run.font.bold = True
    run.font.color.rgb = RGBColor(0x92, 0x40, 0x0E)


_REF_ORDER_CACHE: dict[tuple[str, int], tuple[dict[str, int], dict[str, int]]] = {}


def _add_kam_period_footer(slide, prs, text: str) -> None:
    """Add a clean compact Period footer line on each KAM slide."""
    if not text:
        return
    margin_x = Inches(0.5)
    box_h = Inches(0.24)
    top = prs.slide_height - Inches(0.28)
    width = prs.slide_width - Inches(1.0)
    tb = slide.shapes.add_textbox(margin_x, top, width, box_h)
    tf = tb.text_frame
    tf.word_wrap = False
    tf.margin_left = Inches(0.0)
    tf.margin_right = Inches(0.0)
    tf.margin_top = Inches(0.0)
    tf.margin_bottom = Inches(0.0)
    p = tf.paragraphs[0]
    run = p.add_run()
    run.text = text
    run.font.name = "Calibri"
    run.font.size = Pt(9)
    run.font.color.rgb = RGBColor(0x64, 0x74, 0x8B)


def _apply_kam_pptx_deck(
    prs: Presentation,
    owner_label: str,
    data_slice: str,
    fmt_date: str,
    opps: list,
    bu_aps: dict,
    comp_data: dict,
    ra_order: dict,
    rb_order: dict,
    is_all_periods: bool = False,
) -> None:
    """Transform the 24-slide management template into the compact 7-8 slide KAM deck."""
    from backend.services.v2_overview_service import _norm_region

    slides_list = list(prs.slides)
    if len(slides_list) < 17:
        return

    # 1. Cover slide
    s_cover = slides_list[0]
    for sp in s_cover.shapes:
        if sp.has_text_frame and "Expiry, approvals and top opportunities by region" in sp.text_frame.text:
            set_text(sp, f"Renewals summary for {owner_label}")
    cov = find(s_cover, "Cover date")
    if cov:
        cov_txt = f"{owner_label} · All periods · as of {fmt_date}" if is_all_periods else f"{owner_label} · Period: {data_slice} · as of {fmt_date}"
        set_text(cov[0], cov_txt)

    # 5. Check movers slide (template index 4)
    movers = comp_data.get("biggest_movers", [])[:10]
    has_movers = len(movers) > 0

    # 6. Top 10 Opportunities across KAM's regions (repurpose Slide 15's 5-column table)
    s_top_opp = slides_list[15]
    if s_top_opp.shapes.title is not None:
        set_text(s_top_opp.shapes.title, "Top 10 Opportunities")
    sub_15 = find(s_top_opp, "Data as of")
    tot_acv = sum(float(o.forecast_acv_amount or 0) for o in opps)
    top10_reg = sorted(
        opps,
        key=lambda o: (
            -float(o.forecast_acv_amount or 0),
            ra_order.get(str(o.opportunity_id_18 or "").strip(), 999999),
        ),
    )[:10]
    if sub_15:
        count_txt = (
            f"Showing top {len(top10_reg)} of {len(opps):,} opportunities (${tot_acv/1e6:,.2f}M total)"
            if len(opps) > 10
            else f"{len(opps):,} opportunities (${tot_acv/1e6:,.2f}M) across regions"
        )
        period_seg = "All periods" if is_all_periods else f"Period: {data_slice}"
        set_text(sub_15[0], f"Data as of {fmt_date}   |   {period_seg}   |   {count_txt}")
    tb_15_list = find(s_top_opp, "Top 10 by BU table")
    if tb_15_list:
        tb15 = tb_15_list[0].table
        setc(tb15.cell(0, 1), "Region", fill="keep")
        target_rows_15 = max(1, len(top10_reg)) + 2
        adjust_table_rows(tb15, target_rows_15)
        if top10_reg:
            for i, o in enumerate(top10_reg):
                reg_lbl = _norm_region(getattr(o, "revised_sub_region", None) or getattr(o, "sub_region", None))
                vals = [
                    i + 1,
                    reg_lbl,
                    o.opportunity_id_18 or "",
                    o.opportunity_name or "",
                    money(o.forecast_acv_amount),
                ]
                for j, v in enumerate(vals):
                    setc(tb15.cell(i + 1, j), str(v))
        else:
            vals = ["–", "No opportunities in selected period", " ", " ", "$0"]
            for j, v in enumerate(vals):
                setc(tb15.cell(1, j), str(v))
        top10_sum = sum(float(o.forecast_acv_amount or 0) for o in top10_reg)
        last_r_15 = len(tb15.rows) - 1
        setc(tb15.cell(last_r_15, 0), "Top 10 Total" if len(opps) > 10 else "Total", fill="keep")
        for c_empty in (1, 2, 3):
            setc(tb15.cell(last_r_15, c_empty), " ", fill="keep")
        setc(tb15.cell(last_r_15, 4), money(top10_sum), fill="keep")

    # 7. Business Unit – Opportunities & Approval Status (template index 14, only BUs KAM has)
    s_bu_aps = slides_list[14]
    sub_14 = find(s_bu_aps, "Data as of")
    if sub_14:
        set_text(
            sub_14[0],
            f"Data as of {fmt_date}   |   Count of opportunities by Business Unit; Blank = no approval status yet",
        )
    tb_14_list = find(s_bu_aps, "BU approval table")
    if tb_14_list:
        tb14 = tb_14_list[0].table
        bu_rows = sorted(
            [r for r in bu_aps.get("as_in_excel_rows", []) if int(r.get("total_count", 0) or 0) > 0],
            key=lambda r: str(r.get("business_unit", "")).lower(),
        )
        bu_total = bu_aps.get("total", {})
        target_rows_14 = max(1, len(bu_rows)) + 2
        adjust_table_rows(tb14, target_rows_14)
        if bu_rows:
            for idx, r in enumerate(bu_rows):
                vals = [
                    r.get("business_unit"),
                    f"{r.get('total_count', 0):,}",
                    str(r.get("approved_count", 0)) if r.get("approved_count", 0) > 0 else "–",
                    str(r.get("approved_2nd_count", 0)) if r.get("approved_2nd_count", 0) > 0 else "–",
                    str(r.get("pending_count", 0)) if r.get("pending_count", 0) > 0 else "–",
                    str(r.get("blank_count", 0)) if r.get("blank_count", 0) > 0 else "–",
                    str(r.get("rejected_count", 0)) if r.get("rejected_count", 0) > 0 else "–",
                ]
                for j, v in enumerate(vals):
                    setc(tb14.cell(idx + 1, j), str(v))
        else:
            for j, v in enumerate(["No business units in period", "0", "–", "–", "–", "–", "–"]):
                setc(tb14.cell(1, j), v)

        last_r_14 = len(tb14.rows) - 1
        tot_vals = [
            "Total",
            f"{bu_total.get('total_count', 0):,}",
            f"{bu_total.get('approved_count', 0):,}",
            f"{bu_total.get('approved_2nd_count', 0):,}",
            f"{bu_total.get('pending_count', 0):,}",
            f"{bu_total.get('blank_count', 0):,}",
            f"{bu_total.get('rejected_count', 0):,}",
        ]
        for j, v in enumerate(tot_vals):
            setc(tb14.cell(last_r_14, j), str(v))

    # 8. Top 10 by Business Unit across KAM's deals (repurpose Slide 16's 5-column table)
    s_top_bu = slides_list[16]
    if s_top_bu.shapes.title is not None:
        set_text(s_top_bu.shapes.title, "Top 10 by Business Unit")
    sub_16 = find(s_top_bu, "Data as of")
    top10_bu = sorted(
        opps,
        key=lambda o: (
            -float(o.forecast_acv_amount or 0),
            rb_order.get(str(o.opportunity_id_18 or "").strip(), 999999),
        ),
    )[:10]
    if sub_16:
        count_txt_bu = (
            f"Showing top {len(top10_bu)} of {len(opps):,} opportunities (${tot_acv/1e6:,.2f}M total)"
            if len(opps) > 10
            else f"{len(opps):,} opportunities (${tot_acv/1e6:,.2f}M) across business units"
        )
        period_seg = "All periods" if is_all_periods else f"Period: {data_slice}"
        set_text(sub_16[0], f"Data as of {fmt_date}   |   {period_seg}   |   {count_txt_bu}")
    tb_16_list = find(s_top_bu, "Top 10 by BU table")
    if tb_16_list:
        tb16 = tb_16_list[0].table
        setc(tb16.cell(0, 1), "Business Unit", fill="keep")
        target_rows_16 = max(1, len(top10_bu)) + 2
        adjust_table_rows(tb16, target_rows_16)
        if top10_bu:
            for i, o in enumerate(top10_bu):
                bu_lbl = (getattr(o, "business_unit_primary", None) or "Unassigned").strip() or "Unassigned"
                vals = [
                    i + 1,
                    bu_lbl,
                    o.opportunity_id_18 or "",
                    o.opportunity_name or "",
                    money(o.forecast_acv_amount),
                ]
                for j, v in enumerate(vals):
                    setc(tb16.cell(i + 1, j), str(v))
        else:
            for j, v in enumerate(["–", "No opportunities in selected period", " ", " ", "$0"]):
                setc(tb16.cell(1, j), v)
        top10_bu_sum = sum(float(o.forecast_acv_amount or 0) for o in top10_bu)
        last_r_16 = len(tb16.rows) - 1
        setc(tb16.cell(last_r_16, 0), "Top 10 Total" if len(opps) > 10 else "Total", fill="keep")
        for c_empty in (1, 2, 3):
            setc(tb16.cell(last_r_16, c_empty), " ", fill="keep")
        setc(tb16.cell(last_r_16, 4), money(top10_bu_sum), fill="keep")

    # Keep only the 7 or 8 KAM slides in exact requested order and drop all unused template slides
    keep_indices = [0, 1, 2, 3]
    if has_movers:
        keep_indices.append(4)
    keep_indices.extend([15, 14, 16])

    sldIdLst = prs.slides._sldIdLst
    all_sldIds = list(sldIdLst)
    keep_set = set(keep_indices)
    for idx, sldId in enumerate(all_sldIds):
        sldIdLst.remove(sldId)
        if idx not in keep_set:
            prs.part.drop_rel(sldId.rId)
    for idx in keep_indices:
        sldIdLst.append(all_sldIds[idx])

    footer_text = f"{owner_label}   |   As of {fmt_date}" if is_all_periods else f"Period: {data_slice}   |   {owner_label}   |   As of {fmt_date}"
    for s in prs.slides:
        _add_kam_period_footer(s, prs, footer_text)


class PptxExportService:
    def __init__(self, db: Session):
        self.db = db
        self.analytics_svc = AnalyticsService(db)

    def generate_pptx(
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
                # Try date lookup
                try:
                    d = date.fromisoformat(compare_to)
                    comp_snap = self.analytics_svc.get_snapshot_by_date(eff_ctx, d)
                except Exception:
                    pass
        if not comp_snap:
            comp_snap = self.analytics_svc._get_adjacent_snapshot(snap, days_back=1)

        # 3. Resolve last week snapshot (7 days back)
        lw_snap = self.analytics_svc._get_adjacent_snapshot(snap, days_back=7)

        template_path = Path(__file__).resolve().parent.parent / "templates" / "Mobileum_Renewals_Template.pptx"
        if not template_path.exists():
            raise FileNotFoundError(f"Template not found at: {template_path}")

        prs = Presentation(str(template_path))
        fmt_date = snap.snapshot_date.strftime("%d-%b-%Y")

        # Resolve unified Scope and FilterSpec (enforces KAM ownership when is_kam)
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
        q_short = parts[0] if len(parts) > 0 else "Q4"
        fy_label = ScopeService.quarter_label(target_fp)

        from backend.services.cache_service import analytics_cache
        exp_key = (
            snap.id,
            comp_snap.id if comp_snap else "",
            analytics_cache.normalize_filter_key(fs),
        )
        cached_exp = analytics_cache.get_export(self.db, "pptx", exp_key)
        if cached_exp is not None:
            raw_bytes, cached_name = cached_exp
            return io.BytesIO(raw_bytes), cached_name

        # Scoped opportunities matching website exactly (lightweight cached projection)
        opps = analytics_cache.query_scoped_lite(self.db, snap.id, res.conditions)

        fs_analytics = self.analytics_svc.get_forecast_summary(
            eff_ctx, snapshot_id=snap.id, compare_to=comp_snap.id if comp_snap else None,
            scope=scope, include_deleted_lost=include_deleted_lost,
        )
        by_cell = fs_analytics.get("by_cell", {})
        by_quarter = fs_analytics.get("by_quarter", {})
        totals = fs_analytics.get("totals", {})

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

        # Load Excel tie-break row order if reference workbook exists
        ra_order: dict[str, int] = {}
        rb_order: dict[str, int] = {}
        excel_summary_path = settings.DATA_DIR / "Renewals Summary 3.xlsx"
        if not excel_summary_path.exists() and snap.source_file_summary:
            excel_summary_path = settings.DATA_DIR / snap.source_file_summary

        if excel_summary_path.exists():
            ref_key = (str(excel_summary_path), excel_summary_path.stat().st_mtime_ns)
            cached_orders = _REF_ORDER_CACHE.get(ref_key)
            if cached_orders is not None:
                ra_order, rb_order = cached_orders
            else:
                try:
                    rA = pd.read_excel(excel_summary_path, sheet_name="Top 10 Region Summary")
                    ra_order = {
                        str(row["Opportunity ID 18 Digit"]).strip(): idx
                        for idx, row in rA.iterrows()
                        if pd.notna(row.get("Opportunity ID 18 Digit"))
                    }
                except Exception:
                    pass
                try:
                    rB = pd.read_excel(excel_summary_path, sheet_name="Top 10 Region BU Summary")
                    rb_order = {
                        str(row["Opportunity ID 18 Digit"]).strip(): idx
                        for idx, row in rB.iterrows()
                        if pd.notna(row.get("Opportunity ID 18 Digit"))
                    }
                except Exception:
                    pass
                _REF_ORDER_CACHE[ref_key] = (ra_order, rb_order)

        for s in prs.slides:
            t = title(s)
            sub = find(s, "Data as of")

            # ---------------------------------------------------------
            # Slide 1: Cover
            # ---------------------------------------------------------
            cov = find(s, "Cover date")
            if cov:
                set_text(cov[0], f"{scope.capitalize()} · {data_slice} · as of {fmt_date}")

            # ---------------------------------------------------------
            # Slide 2: Renewals Summary – Expiry <Quarter>
            # ---------------------------------------------------------
            if t.startswith("Renewals Summary"):
                if s.shapes.title is not None:
                    if is_kam:
                        kam_s2_title = "Renewals Summary – All periods" if is_all_periods else f"Renewals Summary – Close period {data_slice}"
                        set_text(s.shapes.title, kam_s2_title)
                    else:
                        set_text(s.shapes.title, f"Renewals Summary – Expiry {q_short}")
                if sub:
                    set_text(
                        sub[0],
                        f"Data as of {fmt_date}   |   T-Y = Today vs Yesterday,  T-LW = Today vs Last Week",
                    )
                tbl_list = find(s, "Expiry pivot table")
                if tbl_list:
                    tbl = tbl_list[0].table

                    if ov_summary:
                        ov_tot = ov_summary.get("total", {}) or {}
                        ov_cats = ov_summary.get("categories", {}) or {}
                        ov_dy = ov_tot.get("delta_yesterday", {}) or {}
                        ov_dlw = ov_tot.get("delta_lastweek", {}) or {}

                        cat_keys = ["Closed", "Commit", "Best Case", "Pipeline", "Blank"] if is_kam else ["Commit", "Best Case", "Pipeline", "Blank"]
                        if is_kam:
                            setc(tbl.cell(0, 0), "Scope" if is_all_periods else "Close Period")
                        adjust_table_rows(tbl, 3 + len(cat_keys))

                        # Parent row (target_fp or close period label for KAM)
                        parent_vals = [
                            kam_period_label if is_kam else target_fp,
                            " ",
                            money(ov_tot.get("acv", 0)),
                            str(int(ov_tot.get("count", 0))),
                            money(ov_dy.get("acv", 0)),
                            str(int(ov_dy.get("count", 0))),
                            money(ov_dlw.get("acv", 0)),
                            str(int(ov_dlw.get("count", 0))),
                        ]
                        for j, x in enumerate(parent_vals):
                            fill = BAND if j < 4 else sfill(x, BAND)
                            setc(tbl.cell(1, j), str(x), fill)

                        # Child rows
                        r_idx = 2
                        for c_k in cat_keys:
                            c_data = ov_cats.get(c_k, {}) or {}
                            c_dy = c_data.get("delta_yesterday", {}) or {}
                            c_dlw = c_data.get("delta_lastweek", {}) or {}
                            c_label = "Not yet proposed" if c_k == "Blank" else c_k
                            c_vals = [
                                " ",
                                c_label,
                                money(c_data.get("acv", 0)),
                                str(int(c_data.get("count", 0))),
                                money(c_dy.get("acv", 0)),
                                str(int(c_dy.get("count", 0))),
                                money(c_dlw.get("acv", 0)),
                                str(int(c_dlw.get("count", 0))),
                            ]
                            for j, x in enumerate(c_vals):
                                fill = None if j < 4 else sfill(x, None)
                                setc(tbl.cell(r_idx, j), str(x), fill)
                            r_idx += 1

                        # Grand Total row
                        gt_vals = [
                            "Grand Total",
                            " ",
                            money(ov_tot.get("acv", 0)),
                            str(int(ov_tot.get("count", 0))),
                            money(ov_dy.get("acv", 0)),
                            str(int(ov_dy.get("count", 0))),
                            money(ov_dlw.get("acv", 0)),
                            str(int(ov_dlw.get("count", 0))),
                        ]
                        for j, x in enumerate(gt_vals):
                            setc(tbl.cell(r_idx, j), str(x), "keep")

                        # 3 KPI cards
                        cards = find(s, "KPI card")
                        t_acv_m = to_float(ov_tot.get("acv")) / 1e6
                        ty_acv_m = to_float(ov_dy.get("acv")) / 1e6
                        tlw_acv_m = to_float(ov_dlw.get("acv")) / 1e6
                        ty_sign = "+" if ty_acv_m >= 0 else "-"
                        tlw_sign = "+" if tlw_acv_m >= 0 else "-"

                        if len(cards) >= 3:
                            set_kpi_card(
                                cards[0],
                                "Total ACV (Today)",
                                f"${t_acv_m:,.2f}M  |  {to_int(ov_tot.get('count')):,}",
                            )
                            set_kpi_card(
                                cards[1],
                                "vs Yesterday",
                                f"{ty_sign}${abs(ty_acv_m):,.2f}M  |  {to_int(ov_dy.get('count')):+d}",
                            )
                            set_kpi_card(
                                cards[2],
                                "vs Last Week",
                                f"{tlw_sign}${abs(tlw_acv_m):,.2f}M  |  {to_int(ov_dlw.get('count')):+d}",
                            )
                    else:
                        # Determine active quarters and categories dynamically
                        quarters = ScopeService.sort_quarters(list(by_quarter.keys()))
                        if not quarters:
                            quarters = ScopeService.sort_quarters(list({k.split("|")[0] for k in by_cell.keys() if "|" in k}))

                        canonical_cats = ["Closed", "Commit", "Best Case", "Pipeline", "Not yet proposed", "Blank"]

                        q_cats = []
                        for q in quarters:
                            active_cats = []
                            for c in canonical_cats:
                                c_d = by_cell.get(f"{q}|{c}", by_cell.get((q, c), {}))
                                t_c = c_d.get("today", {})
                                y_c = c_d.get("yesterday", {})
                                lw_c = c_d.get("lastweek", {})
                                if (
                                    t_c.get("count", 0) != 0 or t_c.get("acv", 0) != 0
                                    or y_c.get("count", 0) != 0 or y_c.get("acv", 0) != 0
                                    or lw_c.get("count", 0) != 0 or lw_c.get("acv", 0) != 0
                                ):
                                    active_cats.append(c)
                            for k, c_d in by_cell.items():
                                if k.startswith(f"{q}|"):
                                    c_name = k.split("|", 1)[1]
                                    if c_name not in active_cats:
                                        t_c = c_d.get("today", {})
                                        if t_c.get("count", 0) != 0 or t_c.get("acv", 0) != 0:
                                            active_cats.append(c_name)

                            if not active_cats:
                                active_cats = ["Commit"]
                            q_cats.append((q, active_cats))

                        # 1 header row + sum(1 parent + len(cats)) + 1 Grand Total row
                        total_needed_rows = 1 + sum(1 + len(cats) for _, cats in q_cats) + 1
                        adjust_table_rows(tbl, total_needed_rows)

                        row_idx = 1
                        for q, cats in q_cats:
                            q_d = by_quarter.get(q, {})
                            t_q = q_d.get("today", {}) or {}
                            ty_q = q_d.get("delta_vs_yesterday", {}) or {}
                            tlw_q = q_d.get("delta_vs_lastweek", {}) or {}
                            q_row_vals = [
                                q,
                                " ",
                                money(t_q.get("acv", 0)),
                                str(int(t_q.get("count", 0))),
                                money(ty_q.get("acv", 0)),
                                str(int(ty_q.get("count", 0))),
                                money(tlw_q.get("acv", 0)),
                                str(int(tlw_q.get("count", 0))),
                            ]
                            for j, x in enumerate(q_row_vals):
                                fill = BAND if j < 4 else sfill(x, BAND)
                                setc(tbl.cell(row_idx, j), str(x), fill)
                            row_idx += 1

                            for c in cats:
                                c_d = by_cell.get(f"{q}|{c}", by_cell.get((q, c), {})) or {}
                                t_c = c_d.get("today", {}) or {}
                                ty_c = c_d.get("delta_vs_yesterday", {}) or {}
                                tlw_c = c_d.get("delta_vs_lastweek", {}) or {}
                                c_row_vals = [
                                    " ",
                                    c,
                                    money(t_c.get("acv", 0)),
                                    str(int(t_c.get("count", 0))),
                                    money(ty_c.get("acv", 0)),
                                    str(int(ty_c.get("count", 0))),
                                    money(tlw_c.get("acv", 0)),
                                    str(int(tlw_c.get("count", 0))),
                                ]
                                for j, x in enumerate(c_row_vals):
                                    fill = None if j < 4 else sfill(x, None)
                                    setc(tbl.cell(row_idx, j), str(x), fill)
                                row_idx += 1

                        # Grand Total row
                        t_tot = totals.get("today", {}) or {}
                        ty_tot = totals.get("delta_vs_yesterday", {}) or {}
                        tlw_tot = totals.get("delta_vs_lastweek", {}) or {}
                        gt_vals = [
                            "Grand Total",
                            " ",
                            money(to_float(t_tot.get("acv"))),
                            str(to_int(t_tot.get("count"))),
                            money(to_float(ty_tot.get("acv"))),
                            str(to_int(ty_tot.get("count"))),
                            money(to_float(tlw_tot.get("acv"))),
                            str(to_int(tlw_tot.get("count"))),
                        ]
                        for j, x in enumerate(gt_vals):
                            setc(tbl.cell(row_idx, j), str(x), "keep")

                        # 3 KPI cards: clean replacement with label and one value line
                        cards = find(s, "KPI card")
                        t_acv_m = to_float(t_tot.get("acv")) / 1e6
                        ty_acv_m = to_float(ty_tot.get("acv")) / 1e6
                        tlw_acv_m = to_float(tlw_tot.get("acv")) / 1e6
                        ty_sign = "+" if ty_acv_m >= 0 else "-"
                        tlw_sign = "+" if tlw_acv_m >= 0 else "-"

                        if len(cards) >= 3:
                            set_kpi_card(
                                cards[0],
                                "Total ACV (Today)",
                                f"${t_acv_m:,.2f}M  |  {to_int(t_tot.get('count')):,}",
                            )
                            set_kpi_card(
                                cards[1],
                                "vs Yesterday",
                                f"{ty_sign}${abs(ty_acv_m):,.2f}M  |  {to_int(ty_tot.get('count')):+d}",
                            )
                            set_kpi_card(
                                cards[2],
                                "vs Last Week",
                                f"{tlw_sign}${abs(tlw_acv_m):,.2f}M  |  {to_int(tlw_tot.get('count')):+d}",
                            )

            # ---------------------------------------------------------
            # Slide 3: Opportunity Approval Status
            # ---------------------------------------------------------
            elif t.startswith("Opportunity Approval"):
                if sub:
                    set_text(sub[0], f"Data as of {fmt_date}")
                tbl_list = find(s, "Approval status table")
                if tbl_list:
                    tbl = tbl_list[0].table
                    app_map = {r["approval_status"]: r for r in aps.get("rows", [])}
                    order = ["Approved", "Approved - 2nd", "Pending Approval", "Blank", "Rejected"]
                    counts = [app_map.get(k, {}).get("count", 0) for k in order]
                    acvs = [app_map.get(k, {}).get("acv", 0.0) for k in order]
                    tot_cnt = aps.get("total_count", sum(counts))
                    tot_acv = aps.get("total_acv", sum(acvs))

                    # Row 1: counts
                    cnt_row = ["Opportunities", f"{tot_cnt:,}"] + [f"{c:,}" for c in counts]
                    for j, val in enumerate(cnt_row):
                        setc(tbl.cell(1, j), val)

                    # Row 2: acv
                    acv_row = ["ACV (USD)", f"${tot_acv/1e6:,.2f}M"] + [f"${a/1e6:,.2f}M" for a in acvs]
                    for j, val in enumerate(acv_row):
                        setc(tbl.cell(2, j), val)

                # Chart
                charts = find(s, "Approval chart")
                if charts:
                    ch = charts[0].chart
                    cd = CategoryChartData()
                    cd.categories = ["Approved", "Approved - 2nd", "Pending Approval", "Blank", "Rejected"]
                    cd.add_series("Opportunities", counts)
                    ch.replace_data(cd)

                # Today's changes
                chg = aps.get("changes", {})
                kp = find(s, "Key points")
                if kp:
                    ps = kp[0].text_frame.paragraphs
                    new_app = chg.get("newly_approved_count", 0)
                    new_pend = chg.get("newly_pending_count", 0)
                    new_rej = chg.get("newly_rejected_count", 0)
                    if len(ps) >= 4:
                        if ps[1].runs:
                            ps[1].runs[0].text = f"Newly approved:  {new_app}"
                            for r in ps[1].runs[1:]:
                                r.text = ""
                        if ps[2].runs:
                            ps[2].runs[0].text = f"Newly pending approval:  {new_pend}"
                            for r in ps[2].runs[1:]:
                                r.text = ""
                        if ps[3].runs:
                            ps[3].runs[0].text = f"Newly rejected:  {new_rej}"
                            for r in ps[3].runs[1:]:
                                r.text = ""
                if not_submitted_note:
                    _add_slide_notice(s, prs, not_submitted_note)

            # ---------------------------------------------------------
            # Slide 4: Forecast Category: Today vs Yesterday
            # ---------------------------------------------------------
            elif t.startswith("Forecast Category"):
                if sub:
                    set_text(sub[0], f"Data as of {fmt_date}")
                tb_list = find(s, "Forecast category table")
                if tb_list:
                    tb = tb_list[0].table
                    fc_list = comp_data.get("forecast_category", [])
                    fc_map = {item["category"]: item for item in fc_list}
                    categories = ["Closed", "Commit", "Best Case", "Pipeline", "Blank"]

                    # Precompute today's values directly from opps for robustness
                    today_fc_counts = {c: 0 for c in categories}
                    today_fc_acv = {c: 0.0 for c in categories}
                    for op in opps:
                        c_norm = op.forecast_category or "Blank"
                        if c_norm in today_fc_counts:
                            today_fc_counts[c_norm] += 1
                            today_fc_acv[c_norm] += float(op.forecast_acv_amount or 0)

                    tot_today_c = sum(fc_map.get(c, {}).get("to_count") if fc_map.get(c, {}).get("to_count") is not None else today_fc_counts[c] for c in categories)
                    tot_today_a = sum(fc_map.get(c, {}).get("to_acv") if fc_map.get(c, {}).get("to_acv") is not None else today_fc_acv[c] for c in categories)
                    tot_yest_a = sum(to_float(fc_map.get(c, {}).get("from_acv")) for c in categories)
                    tot_cnt_diff = sum(to_int(fc_map.get(c, {}).get("count_diff")) for c in categories)
                    tot_acv_diff = sum(to_float(fc_map.get(c, {}).get("acv_diff")) for c in categories)

                    for i, c in enumerate(categories, 1):
                        item = fc_map.get(c, {})
                        c_label = "(Blank)" if c == "Blank" else c
                        c_cnt = item.get("to_count") if item.get("to_count") is not None else today_fc_counts[c]
                        c_acv = item.get("to_acv") if item.get("to_acv") is not None else today_fc_acv[c]
                        row_vals = [
                            c_label,
                            str(to_int(c_cnt)),
                            money(to_float(c_acv), 0),
                            money(to_float(item.get("from_acv")), 0),
                            f"{to_int(item.get('count_diff')):+d}",
                            f"{to_float(item.get('acv_diff')):+,.0f}",
                        ]
                        for j, x in enumerate(row_vals):
                            fill = sfill(x, None) if j >= 4 else "keep"
                            setc(tb.cell(i, j), str(x), fill)

                    # Total row
                    tot_vals = [
                        "Total",
                        str(int(tot_today_c)),
                        money(tot_today_a, 0),
                        money(tot_yest_a, 0),
                        f"{int(tot_cnt_diff):+d}",
                        f"{tot_acv_diff:+,.0f}",
                    ]
                    for j, x in enumerate(tot_vals):
                        fill = sfill(x, BAND) if j >= 4 else BAND
                        setc(tb.cell(6, j), str(x), fill)

                # Movement table
                mt_list = find(s, "Forecast movement table")
                if mt_list:
                    mt_shape = mt_list[0]
                    movements = comp_data.get("movement", [])
                    if is_kam and len(movements) == 0:
                        sp_el = mt_shape._element
                        if sp_el.getparent() is not None:
                            sp_el.getparent().remove(sp_el)
                    else:
                        mt = mt_shape.table
                        for r_idx in range(1, len(mt.rows)):
                            if r_idx - 1 < len(movements):
                                mv = movements[r_idx - 1]
                                from_c = mv.get("from") or "(Blank)"
                                to_c = mv.get("to") or "(Blank)"
                                mv_text = f"{from_c} → {to_c}"
                                setc(mt.cell(r_idx, 0), mv_text)
                                setc(mt.cell(r_idx, 1), str(int(mv.get("count", 0))))
                            else:
                                setc(mt.cell(r_idx, 0), " ")
                                setc(mt.cell(r_idx, 1), " ")

            # ---------------------------------------------------------
            # Slide 5: Top 10 Forecast ACV Changes vs Yesterday
            # ---------------------------------------------------------
            elif t.startswith("Top 10 Forecast ACV"):
                if sub:
                    set_text(sub[0], f"Data as of {fmt_date}")
                tb_list = find(s, "ACV change table")
                if tb_list:
                    tb = tb_list[0].table
                    movers = comp_data.get("biggest_movers", [])[:10]
                    for i in range(10):
                        if i < len(movers):
                            m = movers[i]
                            vals = [
                                i + 1,
                                m.get("opportunity_name") or "",
                                money(m.get("old_acv", 0), 0),
                                money(m.get("new_acv", 0), 0),
                                m.get("tag", "Increase"),
                            ]
                        else:
                            vals = [i + 1, " ", " ", " ", " "]
                        for j, v in enumerate(vals):
                            setc(tb.cell(i + 1, j), str(v))

            # ---------------------------------------------------------
            # Slide 6..14: Top 10 Opportunities – <Region> (Management only)
            # ---------------------------------------------------------
            elif not is_kam and t.startswith("Top 10 Opportunities –"):
                reg = t.split("–", 1)[1].strip()
                reg_opps = [o for o in opps if o.sub_region == reg]
                reg_acv = sum(float(o.forecast_acv_amount or 0) for o in reg_opps)
                reg_cnt = len(reg_opps)
                if sub:
                    if reg_cnt == 0:
                        set_text(
                            sub[0],
                            f"Data as of {fmt_date}   |   No renewals in this region",
                        )
                    else:
                        set_text(
                            sub[0],
                            f"Data as of {fmt_date}   |   {reg} total: ${reg_acv/1e6:,.2f}M across {reg_cnt:,} opportunities",
                        )
                tb_list = find(s, "Top 10 table")
                if tb_list:
                    tb = tb_list[0].table
                    if reg_cnt == 0:
                        setc(tb.cell(1, 0), " ")
                        setc(tb.cell(1, 1), " ")
                        setc(tb.cell(1, 2), "No renewals in this region")
                        setc(tb.cell(1, 3), " ")
                        for i in range(2, 11):
                            for j in range(4):
                                setc(tb.cell(i, j), " ")
                        setc(tb.cell(11, 3), "$0")
                    else:
                        top10 = sorted(
                            reg_opps,
                            key=lambda o: (
                                -float(o.forecast_acv_amount or 0),
                                ra_order.get(str(o.opportunity_id_18 or "").strip(), 999999),
                            ),
                        )[:10]
                        for i in range(10):
                            if i < len(top10):
                                o = top10[i]
                                vals = [
                                    i + 1,
                                    o.opportunity_id_18 or "",
                                    o.opportunity_name or "",
                                    money(o.forecast_acv_amount),
                                ]
                            else:
                                vals = [i + 1, " ", " ", " "]
                            for j, v in enumerate(vals):
                                setc(tb.cell(i + 1, j), str(v))
                        top10_sum = sum(float(o.forecast_acv_amount or 0) for o in top10)
                        setc(tb.cell(11, 3), money(top10_sum))

            # ---------------------------------------------------------
            # Slide 15: Business Unit – Opportunities & Approval Status (Management only)
            # ---------------------------------------------------------
            elif not is_kam and t.startswith("Business Unit –"):
                if sub:
                    set_text(
                        sub[0],
                        f"Data as of {fmt_date}   |   Count of opportunities by Business Unit; Blank = no approval status yet",
                    )
                tb_list = find(s, "BU approval table")
                if tb_list:
                    tb = tb_list[0].table
                    bu_rows = sorted(
                        bu_aps.get("as_in_excel_rows", []),
                        key=lambda r: str(r.get("business_unit", "")).lower(),
                    )
                    bu_total = bu_aps.get("total", {})
                    for i in range(1, len(tb.rows) - 1):
                        idx = i - 1
                        if idx < len(bu_rows):
                            r = bu_rows[idx]
                            vals = [
                                r.get("business_unit"),
                                f"{r.get('total_count', 0):,}",
                                str(r.get("approved_count", 0)) if r.get("approved_count", 0) > 0 else "–",
                                str(r.get("approved_2nd_count", 0))
                                if r.get("approved_2nd_count", 0) > 0
                                else "–",
                                str(r.get("pending_count", 0)) if r.get("pending_count", 0) > 0 else "–",
                                str(r.get("blank_count", 0)) if r.get("blank_count", 0) > 0 else "–",
                                str(r.get("rejected_count", 0)) if r.get("rejected_count", 0) > 0 else "–",
                            ]
                        else:
                            vals = [" ", " ", " ", " ", " ", " ", " "]
                        for j, v in enumerate(vals):
                            setc(tb.cell(i, j), str(v))

                    # Total row
                    last_r = len(tb.rows) - 1
                    tot_vals = [
                        "Total",
                        f"{bu_total.get('total_count', 0):,}",
                        f"{bu_total.get('approved_count', 0):,}",
                        f"{bu_total.get('approved_2nd_count', 0):,}",
                        f"{bu_total.get('pending_count', 0):,}",
                        f"{bu_total.get('blank_count', 0):,}",
                        f"{bu_total.get('rejected_count', 0):,}",
                    ]
                    for j, v in enumerate(tot_vals):
                        setc(tb.cell(last_r, j), str(v))
                if not_submitted_note:
                    _add_slide_notice(s, prs, not_submitted_note)

            # ---------------------------------------------------------
            # Slide 16..24: Top 10 by Business Unit – <Region> (Management only)
            # ---------------------------------------------------------
            elif not is_kam and t.startswith("Top 10 by Business Unit –"):
                reg = t.split("–", 1)[1].strip()
                reg_opps = [o for o in opps if o.sub_region == reg]

                if not reg_opps:
                    if sub:
                        set_text(
                            sub[0],
                            f"Data as of {fmt_date}   |   No renewals in this region",
                        )
                    tb_list = find(s, "Top 10 by BU table")
                    if tb_list:
                        tb = tb_list[0].table
                        setc(tb.cell(1, 0), " ")
                        setc(tb.cell(1, 1), " ")
                        setc(tb.cell(1, 2), " ")
                        setc(tb.cell(1, 3), "No renewals in this region")
                        setc(tb.cell(1, 4), " ")
                        for i in range(2, 11):
                            for j in range(5):
                                setc(tb.cell(i, j), " ")
                        setc(tb.cell(11, 4), "$0")
                else:
                    # leading BU determined by single highest ACV opportunity in that region
                    bu_max = {}
                    for o in reg_opps:
                        bu = o.business_unit_raw or "Unknown"
                        val = float(o.forecast_acv_amount or 0)
                        if bu not in bu_max or val > bu_max[bu]:
                            bu_max[bu] = val

                    leading_bu = max(bu_max.keys(), key=lambda b: bu_max[b]) if bu_max else "None"
                    bu_opps = [o for o in reg_opps if (o.business_unit_raw or "Unknown") == leading_bu]
                    tot_bu_acv = sum(float(o.forecast_acv_amount or 0) for o in bu_opps)
                    tot_bu_cnt = len(bu_opps)

                    opp_word = "opportunity" if tot_bu_cnt == 1 else "opportunities"
                    if sub:
                        set_text(
                            sub[0],
                            f"Data as of {fmt_date}   |   {reg} – {leading_bu}: ${tot_bu_acv/1e6:,.2f}M across {tot_bu_cnt:,} {opp_word}",
                        )

                    tb_list = find(s, "Top 10 by BU table")
                    if tb_list:
                        tb = tb_list[0].table
                        top10_bu = sorted(
                            bu_opps,
                            key=lambda o: (
                                -float(o.forecast_acv_amount or 0),
                                rb_order.get(str(o.opportunity_id_18 or "").strip(), 999999),
                            ),
                        )[:10]
                        for i in range(10):
                            if i < len(top10_bu):
                                o = top10_bu[i]
                                vals = [
                                    i + 1,
                                    leading_bu,
                                    o.opportunity_id_18 or "",
                                    o.opportunity_name or "",
                                    money(o.forecast_acv_amount),
                                ]
                            else:
                                vals = [i + 1, " ", " ", " ", " "]
                            for j, v in enumerate(vals):
                                setc(tb.cell(i + 1, j), str(v))
                        top10_bu_sum = sum(float(o.forecast_acv_amount or 0) for o in top10_bu)
                        setc(tb.cell(11, 4), money(top10_bu_sum))

        if is_kam:
            owner_label = getattr(eff_ctx, "display_name", None) or getattr(eff_ctx, "owner_name", None) or "KAM"
            _apply_kam_pptx_deck(
                prs=prs,
                owner_label=owner_label,
                data_slice=data_slice,
                fmt_date=fmt_date,
                opps=opps,
                bu_aps=bu_aps,
                comp_data=comp_data,
                ra_order=ra_order,
                rb_order=rb_order,
                is_all_periods=is_all_periods,
            )

        # Final sweep to ensure dynamic labels: replace hardcoded "Expiry Q3", template placeholders, and dates
        replacements = [
            ("Expiry Q3", f"Expiry {q_short}"),
            ("Expiry {quarter}", f"Expiry {q_short}"),
            ("{quarter}", q_short),
            ("05-Oct-2026", fmt_date),
        ]

        def _clean_text_frame(tf):
            for p in tf.paragraphs:
                for src_str, tgt_str in replacements:
                    if src_str in p.text:
                        p.text = p.text.replace(src_str, tgt_str)
                for r in p.runs:
                    for src_str, tgt_str in replacements:
                        if src_str in r.text:
                            r.text = r.text.replace(src_str, tgt_str)

        for s in prs.slides:
            for sp in s.shapes:
                if sp.has_text_frame:
                    _clean_text_frame(sp.text_frame)
                if sp.has_table:
                    for row in sp.table.rows:
                        for cell in row.cells:
                            _clean_text_frame(cell.text_frame)

        output = io.BytesIO()
        prs.save(output)
        raw_bytes = output.getvalue()
        filename = f"Mobileum_Renewals_Daily_Update_{snap.snapshot_date.isoformat()}.pptx"
        analytics_cache.set_export(self.db, "pptx", exp_key, raw_bytes, filename)
        output.seek(0)
        return output, filename
