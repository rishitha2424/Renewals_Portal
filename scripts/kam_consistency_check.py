#!/usr/bin/env python3
"""
KAM Portfolio Consistency & Accuracy Audit Script.
Audits EVERY KAM owner across current_quarter, next_quarter, and FY2026
without modifying renewals.db or .env:
- Compares Overview, Approvals, Regions, Business Units, Delayed/Slippage, Expiry,
  Executive Summary, Data Explorer rows & quick-filter chips, KAM PDF, KAM PPT, and Excel.
- Checks sum(all KAMs) == Management total for each period.
- Reports every mismatch classified as GENUINE BUG vs VALID DEFINITION DIFFERENCE.
"""
import io
import logging
import os
import sqlite3
import sys
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path

import openpyxl
from fastapi.testclient import TestClient
from pptx import Presentation
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

for noisy in ("httpx", "httpcore", "uvicorn", "alembic", "backend.main"):
    logging.getLogger(noisy).setLevel(logging.ERROR)

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from backend.database import get_db
from backend.main import app
from backend.models.opportunity import Opportunity
from backend.models.snapshot import UploadSnapshot
from backend.models.user import User
from backend.services.auth_service import ensure_default_accounts, hash_password, sign_session_token
from backend.services.cache_service import analytics_cache
from backend.services.scopes import FilterSpec, ScopeService


def _money_to_float(val) -> float:
    if val is None:
        return 0.0
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).replace("$", "").replace(",", "").replace("–", "0").strip()
    if s.upper().endswith("M"):
        try:
            return float(s[:-1]) * 1_000_000.0
        except ValueError:
            return 0.0
    if s.upper().endswith("K"):
        try:
            return float(s[:-1]) * 1_000.0
        except ValueError:
            return 0.0
    try:
        return float(s)
    except ValueError:
        return 0.0


def _audit_pptx_slides(prs: Presentation, owner_name: str, period_param: str, ov_cnt: int, ov_acv: float) -> list[str]:
    bugs: list[str] = []
    prefix = f"[{period_param}][{owner_name}] PPTX"

    def _find_tbl(slide, name_prefix: str):
        for sh in slide.shapes:
            if sh.name.startswith(name_prefix) and sh.has_table:
                return sh.table
        return None

    for idx, sl in enumerate(prs.slides, 1):
        t_txt = sl.shapes.title.text.strip() if sl.shapes.title and sl.shapes.title.has_text_frame else ""
        full_txt = "\n".join(sh.text for sh in sl.shapes if getattr(sh, "has_text_frame", False))
        if "No renewals in this region" in full_txt:
            bugs.append(f"{prefix} Slide {idx} contains 'No renewals in this region'")
        if idx == 1 and "Expiry, approvals and top opportunities by region" in full_txt:
            bugs.append(f"{prefix} Cover still shows old regional subtitle")

        if t_txt.startswith("Renewals Summary"):
            if "Expiry" in t_txt:
                bugs.append(f"{prefix} Slide {idx} title still mentions Expiry: {t_txt}")
            tbl = _find_tbl(sl, "Expiry pivot table")
            if tbl is None:
                bugs.append(f"{prefix} Slide {idx} missing summary table")
            else:
                h0 = tbl.cell(0, 0).text.strip()
                if "Expiry" in h0:
                    bugs.append(f"{prefix} Slide {idx} header A1 still says '{h0}'")
                p_acv = _money_to_float(tbl.cell(1, 2).text)
                p_cnt = int(_money_to_float(tbl.cell(1, 3).text))
                cat_cnt_sum = 0
                cat_acv_sum = 0.0
                for r_i in range(2, len(tbl.rows) - 1):
                    cat_acv_sum += _money_to_float(tbl.cell(r_i, 2).text)
                    cat_cnt_sum += int(_money_to_float(tbl.cell(r_i, 3).text))
                gt_acv = _money_to_float(tbl.cell(len(tbl.rows) - 1, 2).text)
                gt_cnt = int(_money_to_float(tbl.cell(len(tbl.rows) - 1, 3).text))
                for part, c_val, a_val in [
                    ("ParentRow", p_cnt, p_acv),
                    ("CategorySum", cat_cnt_sum, cat_acv_sum),
                    ("GrandTotal", gt_cnt, gt_acv),
                ]:
                    if c_val != ov_cnt or abs(a_val - ov_acv) > 2.0:
                        bugs.append(f"{prefix} Slide {idx} ({part}: {c_val} / ${a_val:,.2f}) != Overview ({ov_cnt} / ${ov_acv:,.2f})")

        elif t_txt.startswith("Opportunity Approval"):
            tbl = _find_tbl(sl, "Approval status table")
            if tbl is not None:
                tot_c = int(_money_to_float(tbl.cell(1, 1).text))
                tot_a = _money_to_float(tbl.cell(2, 1).text)
                sum_c = sum(int(_money_to_float(tbl.cell(1, col).text)) for col in range(2, 7))
                sum_a = sum(_money_to_float(tbl.cell(2, col).text) for col in range(2, 7))
                if tot_c != ov_cnt or sum_c != ov_cnt:
                    bugs.append(f"{prefix} Slide {idx} Approval counts (Total={tot_c}, Sum={sum_c}) != Overview ({ov_cnt})")
                if abs(tot_a - ov_acv) > 25000.0 or abs(sum_a - ov_acv) > 50000.0:
                    bugs.append(f"{prefix} Slide {idx} Approval ACV (Total=${tot_a:,.0f}, Sum=${sum_a:,.0f}) != Overview (${ov_acv:,.0f})")

        elif t_txt.startswith("Forecast Category"):
            tbl = _find_tbl(sl, "Forecast category table")
            if tbl is not None:
                cat_c = sum(int(_money_to_float(tbl.cell(r_i, 1).text)) for r_i in range(1, len(tbl.rows) - 1))
                cat_a = sum(_money_to_float(tbl.cell(r_i, 2).text) for r_i in range(1, len(tbl.rows) - 1))
                tot_c = int(_money_to_float(tbl.cell(len(tbl.rows) - 1, 1).text))
                tot_a = _money_to_float(tbl.cell(len(tbl.rows) - 1, 2).text)
                if tot_c != ov_cnt or cat_c != ov_cnt:
                    bugs.append(f"{prefix} Slide {idx} Forecast counts (Total={tot_c}, Sum={cat_c}) != Overview ({ov_cnt})")
                if abs(tot_a - ov_acv) > 5.0 or abs(cat_a - ov_acv) > 5.0:
                    bugs.append(f"{prefix} Slide {idx} Forecast ACV (Total=${tot_a:,.0f}, Sum=${cat_a:,.0f}) != Overview (${ov_acv:,.0f})")
            mt = _find_tbl(sl, "Forecast movement table")
            if mt is not None:
                has_mv_data = any(mt.cell(r_i, 0).text.strip() for r_i in range(1, len(mt.rows)))
                if not has_mv_data:
                    bugs.append(f"{prefix} Slide {idx} kept an empty Forecast movement table")

        elif t_txt.startswith("Business Unit"):
            tbl = _find_tbl(sl, "BU approval table")
            if tbl is not None:
                last_r = len(tbl.rows) - 1
                tot_c = int(_money_to_float(tbl.cell(last_r, 1).text))
                sum_c = sum(int(_money_to_float(tbl.cell(r_i, 1).text)) for r_i in range(1, last_r))
                if tot_c != ov_cnt or sum_c != ov_cnt:
                    bugs.append(f"{prefix} Slide {idx} BU Approval counts (Total={tot_c}, Sum={sum_c}) != Overview ({ov_cnt})")

        elif t_txt in ("Top 10 Opportunities", "Top 10 by Business Unit"):
            tbl = _find_tbl(sl, "Top 10 by BU table")
            if tbl is not None:
                last_r = len(tbl.rows) - 1
                tot_a = _money_to_float(tbl.cell(last_r, 4).text)
                data_cnt = sum(1 for r_i in range(1, last_r) if tbl.cell(r_i, 2).text.strip())
                if ov_cnt <= 10:
                    if data_cnt != ov_cnt or abs(tot_a - ov_acv) > 5.0:
                        bugs.append(f"{prefix} Slide {idx} ({t_txt}: {data_cnt} / ${tot_a:,.2f}) != Overview ({ov_cnt} / ${ov_acv:,.2f})")
                else:
                    if data_cnt != 10 or tot_a > ov_acv + 5.0 or tot_a <= 0:
                        bugs.append(f"{prefix} Slide {idx} ({t_txt}: rows={data_cnt}, tot=${tot_a:,.2f}) invalid Top-10 subset for {ov_cnt} deals / ${ov_acv:,.2f}")
    return bugs


def _audit_excel_workbook(wb, owner_name: str, period_param: str, ov_cnt: int, ov_acv: float) -> list[str]:
    bugs: list[str] = []
    prefix = f"[{period_param}][{owner_name}] Excel"

    # Sheet 1: Close Period Summary
    ws1 = wb.worksheets[0]
    if "Expiry" in ws1.title:
        bugs.append(f"{prefix} Sheet 1 title still mentions Expiry: '{ws1.title}'")
    if "Expiry" in str(ws1.cell(1, 1).value or ""):
        bugs.append(f"{prefix} Sheet 1 A1 still says '{ws1.cell(1, 1).value}'")
    p_acv = _money_to_float(ws1.cell(2, 3).value)
    p_cnt = int(_money_to_float(ws1.cell(2, 4).value))
    cat_cnt_sum, cat_acv_sum = 0, 0.0
    gt_cnt, gt_acv = None, None
    for row in ws1.iter_rows(min_row=3, values_only=True):
        if not row:
            continue
        lbl0 = str(row[0] or "").strip()
        if lbl0 == "Grand Total":
            gt_acv = _money_to_float(row[2])
            gt_cnt = int(_money_to_float(row[3]))
            break
        elif not lbl0 and row[1] is not None:
            cat_acv_sum += _money_to_float(row[2])
            cat_cnt_sum += int(_money_to_float(row[3]))
    for part, c_val, a_val in [("Parent", p_cnt, p_acv), ("CategorySum", cat_cnt_sum, cat_acv_sum), ("GrandTotal", gt_cnt or 0, gt_acv or 0.0)]:
        if c_val != ov_cnt or abs(a_val - ov_acv) > 1.0:
            bugs.append(f"{prefix} Sheet 1 ({part}: {c_val} / ${a_val:,.2f}) != Overview ({ov_cnt} / ${ov_acv:,.2f})")

    # Sheet 2: Approval Status Summary
    if "Approval Status Summary" in wb.sheetnames:
        ws2 = wb["Approval Status Summary"]
        s2_c, s2_a, gt2_c, gt2_a = 0, 0.0, 0, 0.0
        for row in ws2.iter_rows(min_row=2, values_only=True):
            if not row or row[0] is None:
                continue
            if str(row[0]).strip() == "Grand Total":
                gt2_c = int(_money_to_float(row[1]))
                gt2_a = _money_to_float(row[2])
            else:
                s2_c += int(_money_to_float(row[1]))
                s2_a += _money_to_float(row[2])
        if s2_c != ov_cnt or gt2_c != ov_cnt or abs(s2_a - ov_acv) > 1.0 or abs(gt2_a - ov_acv) > 1.0:
            bugs.append(f"{prefix} Sheet 2 (Sum={s2_c}/${s2_a:,.2f}, GT={gt2_c}/${gt2_a:,.2f}) != Overview ({ov_cnt}/${ov_acv:,.2f})")
    else:
        bugs.append(f"{prefix} missing Approval Status Summary sheet")

    # Sheet 3: Approval Status BU Summary
    if "Approval Status BU Summary" in wb.sheetnames:
        ws3 = wb["Approval Status BU Summary"]
        s3_c, gt3_c = 0, 0
        for row in ws3.iter_rows(min_row=2, values_only=True):
            if not row or row[0] is None:
                continue
            if str(row[0]).strip() == "Total":
                gt3_c = int(_money_to_float(row[1]))
            else:
                s3_c += int(_money_to_float(row[1]))
        if s3_c != ov_cnt or gt3_c != ov_cnt:
            bugs.append(f"{prefix} Sheet 3 BU Approval (Sum={s3_c}, Total={gt3_c}) != Overview ({ov_cnt})")
    else:
        bugs.append(f"{prefix} missing Approval Status BU Summary sheet")

    # Sheet 4: Forecast Category Summary
    if "Forecast Category Summary" in wb.sheetnames:
        ws4 = wb["Forecast Category Summary"]
        s4_c, s4_a, gt4_c, gt4_a = 0, 0.0, 0, 0.0
        for row in ws4.iter_rows(min_row=2, values_only=True):
            if not row or row[0] is None:
                continue
            if str(row[0]).strip() == "Total":
                gt4_c = int(_money_to_float(row[1]))
                gt4_a = _money_to_float(row[2])
            else:
                s4_c += int(_money_to_float(row[1]))
                s4_a += _money_to_float(row[2])
        if s4_c != ov_cnt or gt4_c != ov_cnt or abs(s4_a - ov_acv) > 1.0 or abs(gt4_a - ov_acv) > 1.0:
            bugs.append(f"{prefix} Sheet 4 Forecast Summary (Sum={s4_c}/${s4_a:,.2f}, GT={gt4_c}/${gt4_a:,.2f}) != Overview ({ov_cnt}/${ov_acv:,.2f})")
    else:
        bugs.append(f"{prefix} missing Forecast Category Summary sheet")

    # Optional sheets must NEVER be empty if created
    for opt_sheet in ("Forecast Movement", "ACV Changes", "Change Log", "Top 10 Region Summary", "Top 10 Region BU Summary"):
        if opt_sheet in wb.sheetnames:
            ws_opt = wb[opt_sheet]
            data_rows = sum(1 for r in ws_opt.iter_rows(min_row=2, values_only=True) if r and any(v is not None and str(v).strip() for v in r))
            if data_rows == 0:
                bugs.append(f"{prefix} sheet '{opt_sheet}' was created empty with 0 data rows")

    # Sheet 10: All Opportunities
    if "All Opportunities" in wb.sheetnames:
        ws10 = wb["All Opportunities"]
        s10_rows = [r for r in ws10.iter_rows(min_row=2, values_only=True) if r and r[0] is not None]
        s10_c = len(s10_rows)
        s10_a = sum(_money_to_float(r[7]) for r in s10_rows)
        if s10_c != ov_cnt or abs(s10_a - ov_acv) > 1.0:
            bugs.append(f"{prefix} Sheet 10 All Opportunities ({s10_c}/${s10_a:,.2f}) != Overview ({ov_cnt}/${ov_acv:,.2f})")
    else:
        bugs.append(f"{prefix} missing All Opportunities sheet")

    return bugs


def run_kam_audit(audit_all_exports: bool = True) -> int:
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_db = Path(tmpdir) / "audit_tmp.db"
        src = sqlite3.connect("file:renewals.db?mode=ro", uri=True)
        dst = sqlite3.connect(str(tmp_db))
        src.backup(dst)
        src.close()
        dst.close()

        engine = create_engine(f"sqlite:///{tmp_db}", connect_args={"check_same_thread": False})
        Session = sessionmaker(bind=engine, autocommit=False, autoflush=False)

        def override_db():
            s = Session()
            try:
                yield s
            finally:
                s.close()

        app.dependency_overrides[get_db] = override_db
        analytics_cache.invalidate_all()

        db = Session()
        try:
            accs = ensure_default_accounts(db)
            mgmt = accs.get("management") or db.query(User).filter(User.role == "management").first()
            if mgmt:
                mgmt.status = "active"
            else:
                mgmt = User(
                    id=str(uuid.uuid4()),
                    name="Audit Mgmt",
                    email="audit.mgmt@local.test",
                    password_hash=hash_password("AuditMgmt123!"),
                    role="management",
                    status="active",
                    created_at=datetime.now(timezone.utc),
                )
                db.add(mgmt)
            db.commit()
            db.refresh(mgmt)
            mgmt_tok = sign_session_token(mgmt)

            snap = (
                db.query(UploadSnapshot)
                .filter(UploadSnapshot.is_active_today == True)
                .order_by(UploadSnapshot.snapshot_date.desc())
                .first()
            )
            assert snap is not None, "No active snapshot found"

            existing_kam_owners = {
                u.owner_name
                for u in db.query(User).filter(User.role == "kam", User.owner_name != None).all()
            }

            all_owners = [
                row[0]
                for row in db.query(Opportunity.opportunity_owner)
                .filter(
                    Opportunity.snapshot_id == snap.id,
                    Opportunity.opportunity_owner != None,
                    Opportunity.opportunity_owner != "",
                )
                .distinct()
                .order_by(Opportunity.opportunity_owner.asc())
                .all()
            ]

            kam_users: list[tuple[str, str, bool]] = []
            for idx, ow in enumerate(all_owners):
                u = (
                    db.query(User)
                    .filter(User.role == "kam", User.owner_name == ow)
                    .first()
                )
                is_registered = u is not None
                if u:
                    u.status = "active"
                else:
                    u = User(
                        id=str(uuid.uuid4()),
                        name=ow,
                        email=f"audit.kam.{idx}@local.test",
                        password_hash=hash_password("AuditKam123!"),
                        role="kam",
                        owner_name=ow,
                        status="active",
                        created_at=datetime.now(timezone.utc),
                    )
                    db.add(u)
                db.commit()
                db.refresh(u)
                kam_users.append((ow, sign_session_token(u), is_registered or ow in existing_kam_owners))

            snap_id = snap.id
            snap_date = snap.snapshot_date
            q_curr = ScopeService.quarter_of(snap_date)
            q_next = ScopeService.resolve(FilterSpec(period="next_quarter"), snapshot=snap, as_of_date=snap_date, db=db).resolved_quarter
            fy_label = f"FY{snap_date.year}"

            client = TestClient(app)
            periods = [
                ("current_quarter", q_curr),
                ("next_quarter", q_next),
                (fy_label, fy_label),
            ]

            print(f"Auditing snapshot {snap_id} ({snap_date}) across {len(kam_users)} KAM owners...", flush=True)

            genuine_bugs: list[str] = []
            valid_diffs: list[str] = []

            # Fetch period-invariant endpoints once per owner (Expiry & Quick Filters)
            owner_invariant: dict[str, dict] = {}
            for owner_name, tok, _ in kam_users:
                hdr = {"Authorization": f"Bearer {tok}"}
                ex_fisc = client.get(f"/api/v2/expiry/summary?as_of={snap_id}&period_type=fiscal", headers=hdr).json()
                ex_srv = client.get(f"/api/v2/expiry/summary?as_of={snap_id}&period_type=service_expiry", headers=hdr).json()
                qf_res = client.get(f"/api/v2/explorer/quick-filters?as_of={snap_id}", headers=hdr).json()
                owner_invariant[owner_name] = {
                    "ex_fisc": ex_fisc,
                    "ex_srv": ex_srv,
                    "qf_res": qf_res,
                }
                ex_srv_cnt = ex_srv.get("grand_total", {}).get("count", 0)
                ex_fisc_cnt = ex_fisc.get("grand_total", {}).get("count", 0)
                if ex_srv_cnt != ex_fisc_cnt:
                    valid_diffs.append(
                        f"[{owner_name}] Expiry (service end date={ex_srv_cnt}) vs Fiscal close-date ({ex_fisc_cnt}) — different date axis"
                    )

            print("Period-invariant checks (Expiry + Explorer Quick Filters) done.", flush=True)

            export_owners = {ow for ow, _, reg in kam_users if reg}
            for ow, _, _ in kam_users[:4]:
                export_owners.add(ow)

            for period_param, resolved_period in periods:
                print(f"\n=== Period: {period_param} ({resolved_period}) ===", flush=True)
                h_mgmt = {"Authorization": f"Bearer {mgmt_tok}"}
                mgmt_ov = client.get(f"/api/v2/overview/summary?as_of={snap_id}&period={period_param}", headers=h_mgmt).json()
                mgmt_cnt = mgmt_ov["total"]["count"]
                mgmt_acv = mgmt_ov["total"]["acv"]

                sum_kam_cnt = 0
                sum_kam_acv = 0.0

                for i_ow, (owner_name, tok, _) in enumerate(kam_users, 1):
                    hdr = {"Authorization": f"Bearer {tok}"}

                    ov = client.get(f"/api/v2/overview/summary?as_of={snap_id}&period={period_param}", headers=hdr).json()
                    ov_cnt = ov["total"]["count"]
                    ov_acv = ov["total"]["acv"]
                    sum_kam_cnt += ov_cnt
                    sum_kam_acv += ov_acv

                    app_d = client.get(f"/api/v2/approvals/summary?as_of={snap_id}&period={period_param}", headers=hdr).json()
                    app_cnt, app_acv = app_d["total"]["count"], app_d["total"]["acv"]

                    reg_d = client.get(f"/api/v2/regions/summary?as_of={snap_id}&period={period_param}", headers=hdr).json()
                    reg_cnt, reg_acv = reg_d["total"]["count"], reg_d["total"]["acv"]

                    bu_d = client.get(f"/api/v2/business-units/summary?as_of={snap_id}&period={period_param}", headers=hdr).json()
                    bu_tot = bu_d.get("total") or bu_d["totals"]["grand"]
                    bu_cnt, bu_acv = bu_tot["count"], bu_tot["acv"]

                    dl_d = client.get(f"/api/v2/delayed/summary?as_of={snap_id}&period={period_param}", headers=hdr).json()
                    dl_q_acv = dl_d.get("quarter_total_acv", 0.0)

                    # Expiry fiscal quarter slice
                    ex_fisc = owner_invariant[owner_name]["ex_fisc"]
                    exp_yr = resolved_period.split("-")[1] if "-" in resolved_period else (resolved_period[2:] if resolved_period.startswith("FY") else str(snap_date.year))
                    fy_grid = (ex_fisc.get("grids") or {}).get(exp_yr, {})
                    if not period_param.startswith("FY"):
                        q_row = next((r for r in fy_grid.get("rows", []) if r.get("quarter") == resolved_period), None)
                        ex_q_cnt = q_row["total"]["count"] if q_row else 0
                        ex_q_acv = q_row["total"]["acv"] if q_row else 0.0
                    else:
                        ex_q_cnt = fy_grid.get("totals", {}).get("grand", {}).get("count", 0)
                        ex_q_acv = fy_grid.get("totals", {}).get("grand", {}).get("acv", 0.0)

                    # Explorer rows
                    exp_res = client.post(
                        "/api/v2/explorer/rows",
                        json={
                            "as_of": snap_id,
                            "filter_spec": {
                                "as_of": snap_id,
                                "sales_types": ["Renewals"],
                                "period": period_param,
                                "include_deleted_lost": False,
                            },
                            "page": 1,
                            "page_size": 500,
                        },
                        headers=hdr,
                    ).json()
                    exp_cnt = exp_res.get("total_count", 0)
                    exp_acv = exp_res.get("total_acv", 0.0)

                    # Quick filter chips count check
                    qf_res = owner_invariant[owner_name]["qf_res"]
                    qf_period_cnt = sum(
                        fp["count"]
                        for fp in qf_res.get("fiscal_periods", [])
                        if (fp["name"] == resolved_period if not resolved_period.startswith("FY") else fp["name"].endswith(f"-{snap_date.year}"))
                    )

                    # KAM Overview / PDF (tables + totals + wording)
                    kam_ov = client.get(f"/api/kam/overview?as_of={snap_id}&period={period_param}", headers=hdr).json()
                    kpdf_cnt = kam_ov["total"]["count"]
                    kpdf_acv = kam_ov["total"]["acv"]

                    # Verify PDF Page 3 tables (Forecast Category + Approval Status + Business Unit) sum to kpdf_cnt / kpdf_acv
                    fc_pdf = kam_ov.get("forecast_categories") or {}
                    fc_pdf_c = sum(v.get("count", 0) for v in fc_pdf.values())
                    fc_pdf_a = sum(float(v.get("acv") or 0.0) for v in fc_pdf.values())
                    if fc_pdf_c != ov_cnt or abs(fc_pdf_a - ov_acv) > 1.0:
                        genuine_bugs.append(
                            f"[{period_param}][{owner_name}] PDF Forecast table ({fc_pdf_c}/${fc_pdf_a:,.2f}) != Overview ({ov_cnt}/${ov_acv:,.2f})"
                        )
                    ap_pdf = kam_ov.get("approval_statuses") or {}
                    ap_pdf_c = sum(v.get("count", 0) for v in ap_pdf.values())
                    ap_pdf_a = sum(float(v.get("acv") or 0.0) for v in ap_pdf.values())
                    if ap_pdf_c != ov_cnt or abs(ap_pdf_a - ov_acv) > 1.0:
                        genuine_bugs.append(
                            f"[{period_param}][{owner_name}] PDF Approval table ({ap_pdf_c}/${ap_pdf_a:,.2f}) != Overview ({ov_cnt}/${ov_acv:,.2f})"
                        )
                    bu_pdf = (kam_ov.get("charts") or {}).get("business_units") or []
                    bu_pdf_c = sum(v.get("count", 0) for v in bu_pdf)
                    bu_pdf_a = sum(float(v.get("acv") or 0.0) for v in bu_pdf)
                    if bu_pdf_c != ov_cnt or abs(bu_pdf_a - ov_acv) > 1.0:
                        genuine_bugs.append(
                            f"[{period_param}][{owner_name}] PDF Business Unit table ({bu_pdf_c}/${bu_pdf_a:,.2f}) != Overview ({ov_cnt}/${ov_acv:,.2f})"
                        )

                    not_sub_commit = sum(
                        1
                        for d in kam_ov.get("deals", [])
                        if d.get("forecast_category") == "Commit"
                        and str(d.get("approval_status") or "").strip().lower() in ("not submitted", "blank", "")
                        and str(d.get("stage_number") or "").strip().lower() not in ("9. won & closed", "closed")
                    )
                    pend_commit = sum(
                        1
                        for d in kam_ov.get("deals", [])
                        if d.get("forecast_category") == "Commit"
                        and "pending" in str(d.get("approval_status") or "").strip().lower()
                    )
                    for ins in kam_ov.get("insight_cards", []):
                        if "awaiting management approval" in ins and pend_commit == 0 and not_sub_commit > 0:
                            genuine_bugs.append(
                                f"[{period_param}][{owner_name}] PDF/Overview insight wrong wording ('awaiting management approval' for Not submitted): {ins}"
                            )

                    checks = [
                        ("Approvals", app_cnt, app_acv),
                        ("Regions", reg_cnt, reg_acv),
                        ("BusinessUnits", bu_cnt, bu_acv),
                        ("ExpiryFiscal", ex_q_cnt, ex_q_acv),
                        ("ExplorerRows", exp_cnt, exp_acv),
                        ("KamOverview/PDF", kpdf_cnt, kpdf_acv),
                    ]

                    if audit_all_exports or owner_name in export_owners:
                        r_pptx = client.get(f"/api/export/pptx?as_of={snap_id}&period={period_param}", headers=hdr)
                        assert r_pptx.status_code == 200
                        prs = Presentation(io.BytesIO(r_pptx.content))
                        genuine_bugs.extend(_audit_pptx_slides(prs, owner_name, period_param, ov_cnt, ov_acv))

                        r_pdf = client.get(f"/api/kam/report/pdf?as_of={snap_id}&period={period_param}", headers=hdr)
                        assert r_pdf.status_code == 200 and r_pdf.content.startswith(b"%PDF")

                        r_xlsx = client.get(f"/api/export/excel?as_of={snap_id}&period={period_param}", headers=hdr)
                        assert r_xlsx.status_code == 200
                        wb = openpyxl.load_workbook(io.BytesIO(r_xlsx.content), data_only=True)
                        genuine_bugs.extend(_audit_excel_workbook(wb, owner_name, period_param, ov_cnt, ov_acv))

                    for lbl, c, a in checks:
                        if c != ov_cnt or abs(a - ov_acv) > 1.0:
                            genuine_bugs.append(
                                f"[{period_param}][{owner_name}] {lbl} ({c} deals / ${a:,.2f}) != Overview ({ov_cnt} deals / ${ov_acv:,.2f})"
                            )

                    if abs(dl_q_acv - ov_acv) > 1.0 and not period_param.startswith("FY"):
                        genuine_bugs.append(
                            f"[{period_param}][{owner_name}] Delayed quarter_total_acv (${dl_q_acv:,.2f}) != Overview (${ov_acv:,.2f})"
                        )

                    if qf_period_cnt != exp_cnt:
                        genuine_bugs.append(
                            f"[{period_param}][{owner_name}] Explorer Quick-Filter period chip ({qf_period_cnt}) != Explorer rows ({exp_cnt})"
                        )

                    j1_cnt = (ov.get("jan1_renewals") or {}).get("count", 0)
                    if j1_cnt > 0 and j1_cnt != ov_cnt:
                        valid_diffs.append(
                            f"[{period_param}][{owner_name}] Jan 1st Renewals ({j1_cnt} deals starting Jan 1) != period deals ({ov_cnt})"
                        )

                    if i_ow % 15 == 0 or i_ow == len(kam_users):
                        print(f"  ... checked {i_ow}/{len(kam_users)} owners", flush=True)

                print(f"  Management Total: {mgmt_cnt} deals | ${mgmt_acv:,.2f}", flush=True)
                print(f"  Sum of {len(kam_users)} KAMs:  {sum_kam_cnt} deals | ${sum_kam_acv:,.2f}", flush=True)
                if sum_kam_cnt != mgmt_cnt or abs(sum_kam_acv - mgmt_acv) > 1.0:
                    genuine_bugs.append(
                        f"[{period_param}] Sum of all KAMs ({sum_kam_cnt} / ${sum_kam_acv:,.2f}) != Management ({mgmt_cnt} / ${mgmt_acv:,.2f})"
                    )

            print("\n=== AUDIT SUMMARY ===", flush=True)
            print(f"Genuine bugs / discrepancies found: {len(genuine_bugs)}", flush=True)
            for b in genuine_bugs[:50]:
                print("  BUG:", b, flush=True)
            if len(genuine_bugs) > 50:
                print(f"  ... ({len(genuine_bugs) - 50} more)", flush=True)
            print(f"\nValid definition differences logged: {len(valid_diffs)}", flush=True)
            for d in valid_diffs[:10]:
                print("  DEF:", d, flush=True)

            return 1 if genuine_bugs else 0
        finally:
            db.close()
            app.dependency_overrides.clear()
            analytics_cache.invalidate_all()
            engine.dispose()


if __name__ == "__main__":
    audit_all = False if "--fast-exports" in sys.argv else True
    sys.exit(run_kam_audit(audit_all_exports=audit_all))
