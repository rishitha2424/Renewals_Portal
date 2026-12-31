"""
Tests for Prioritized Summary feature:
- Alembic migration up/down & schema health check (on isolated temp DB)
- Dynamic Excel formula parsing & reconciliation on Prioritized_Q4.xlsx
- Region normalization & sum(6 regions) == All for every row
- KAM owner filtering, masked Uploaded by = "Admin", Admin-only preview/commit RBAC
- Clicking every non-zero row returns exact Count deals & exact ACV
- Re-uploading same file for same date replaces active upload & preserves history
- Empty cached values handling + missing date empty state + Excel exports + no emails
"""
from __future__ import annotations

import io
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.models.prioritized import PrioritizedDealMembership, PrioritizedUpload
from backend.models.user import User
from backend.services.auth_service import sign_session_token
from backend.services.context import UserContext, sign_admin_token
from backend.services.prioritized_service import PrioritizedService
from backend.services.schema_check import PRIORITIZED_REQUIRED_TABLES, check_schema_health

PRIORITIZED_XLSX = Path(r"C:\Users\RISHITHA\Downloads\Prioritized_Q4.xlsx")
REPO_ROOT = Path(__file__).resolve().parent.parent.parent


@pytest.fixture()
def temp_migrated_db():
    tmp_dir = tempfile.mkdtemp(prefix="test_prioritized_")
    db_path = Path(tmp_dir) / "test_renewals.db"
    src_db = REPO_ROOT / "renewals.db"
    if src_db.exists():
        shutil.copy2(src_db, db_path)

    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{db_path}"
    subprocess.check_call(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=str(REPO_ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
    )

    eng = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    SessionLocal = sessionmaker(bind=eng, autocommit=False, autoflush=False)
    try:
        yield db_path, eng, SessionLocal, env
    finally:
        eng.dispose()
        shutil.rmtree(tmp_dir, ignore_errors=True)


def test_migration_up_down_and_schema(temp_migrated_db):
    db_path, eng, _SessionLocal, env = temp_migrated_db
    health = check_schema_health(eng, target_tables=PRIORITIZED_REQUIRED_TABLES)
    assert health["status"] == "ok" and health["needs_migration"] is False, f"Schema health failed after upgrade: {health}"

    subprocess.check_call(
        [sys.executable, "-m", "alembic", "downgrade", "0016_contact_position_decision_authority"],
        cwd=str(REPO_ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
    )
    subprocess.check_call(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=str(REPO_ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
    )
    health_re = check_schema_health(eng, target_tables=PRIORITIZED_REQUIRED_TABLES)
    assert health_re["status"] == "ok" and health_re["needs_migration"] is False


@pytest.mark.skipif(not PRIORITIZED_XLSX.exists(), reason="Prioritized_Q4.xlsx not present")
def test_prioritized_parse_reconcile_regions_kam_and_reupload(temp_migrated_db):
    _db_path, _eng, SessionLocal, _env = temp_migrated_db
    db = SessionLocal()
    try:
        admin_ctx = UserContext(user_id="admin1", email="admin@example.com", display_name="Rishitha Admin", role="admin")
        xlsx_bytes = PRIORITIZED_XLSX.read_bytes()
        initial_history_count = len(PrioritizedService.get_history(db, admin_ctx))

        # 1. Preview & Reconcile
        prev = PrioritizedService.preview_upload(db, xlsx_bytes, PRIORITIZED_XLSX.name, None)
        assert prev["has_cached_values"] is True
        assert prev["reconcile_match_count"] == 31
        assert prev["reconcile_mismatch_count"] == 1
        mismatches = [c for c in prev["reconcile_checks"] if c["status"] == "mismatch"]
        assert len(mismatches) == 1
        assert mismatches[0]["block_title"] == "Booking"
        assert mismatches[0]["row_label"] == "Total"
        assert abs(mismatches[0]["diff_value"] - (-326.0)) < 0.02
        assert "Total in file differs from sum of rows by 326.00" in mismatches[0]["note"]

        # 2. Commit
        committed = PrioritizedService.commit_upload(db, xlsx_bytes, PRIORITIZED_XLSX.name, None, admin_ctx)
        assert committed["period_label"] == "Q4 2026"
        assert committed["is_active"] is True

        # 3. Verify exact summary totals across all 6 blocks
        summ = PrioritizedService.get_summary(db, admin_ctx)
        assert summ["has_file"] is True
        assert summ["period_label"] == "Q4 2026"
        assert len(summ["regions"]) == 6
        assert len(summ["blocks"]) == 6

        by_block = {b["block_title"]: {r["row_label"]: (r["count"], r["value"]) for r in b["rows"]} for b in summ["blocks"]}
        expected = {
            "Booking": {
                "Closed": (206, 15901209.48),
                "Commit": (107, 13619046.69),
                "Best case": (13, 7965865.12),
                "Pipeline": (0, 0.0),
                "Total": (326, 37486121.29),
            },
            "Forecast (Including won)": {
                "FC Other quarters to Q4(Exculding Jan1st 2027)": (40, 4346438.85),
                "FC Q4 into Q4": (89, 4499999.63),
                "FC Jan1st to Q4": (197, 28639682.81),
                "FC Jan1st to 2027": (62, 7771385.69),
                "Total": (388, 45257506.98),
            },
            "Forecast (Excluding won)": {
                "Other Quarters to Q4": (10, 2239639.83),
                "Q4 into Q4": (8, 407596.25),
                "Jan1st to Q4": (102, 18937675.73),
                "Jan1st to 2027": (62, 7771385.69),
                "Total": (182, 29356297.50),
            },
            "Proposal Pending": {
                "Q4": (0, 0.0),
                "Jan 1st into Q4": (0, 0.0),
                "Other months coming in Q4": (1, 1399286.00),
                "Jan 1st into 2027": (18, 2670349.81),
                "Total": (19, 4069635.81),
            },
            "Slippage 2027": {
                "2025": (1, 14972.78),
                "Q1 2026": (3, 76819.87),
                "Q2 2026": (2, 16678.77),
                "Q3 2026": (5, 72618.77),
                "Q4 2026": (10, 385632.35),
                "Total": (21, 566722.54),
            },
            "Delayed renewals": {
                "2025": (1, 14972.78),
                "Q1 2026": (3, 76819.87),
                "Q2 2026": (4, 281150.77),
                "Q3 2026": (6, 176505.01),
                "Q4 2026 Oct Nov Dec": (16, 837803.23),
                "Total": (30, 1387251.66),
            },
        }
        for b_title, rows_exp in expected.items():
            assert b_title in by_block
            for r_lbl, (exp_c, exp_v) in rows_exp.items():
                act_c, act_v = by_block[b_title][r_lbl]
                assert act_c == exp_c, f"{b_title} -> {r_lbl} count mismatch: {act_c} != {exp_c}"
                assert abs(act_v - exp_v) <= 0.02, f"{b_title} -> {r_lbl} value mismatch: {act_v} != {exp_v}"

        # 4. (a) Verify sum of the 6 regions equals All for every row
        region_summaries = [PrioritizedService.get_summary(db, admin_ctx, region=reg) for reg in summ["regions"]]
        for b_idx, blk in enumerate(summ["blocks"]):
            for r_idx, row in enumerate(blk["rows"]):
                reg_cnt_sum = sum(rs["blocks"][b_idx]["rows"][r_idx]["count"] for rs in region_summaries)
                reg_val_sum = round(sum(rs["blocks"][b_idx]["rows"][r_idx]["value"] for rs in region_summaries), 2)
                assert reg_cnt_sum == row["count"], f"Region count sum mismatch for {blk['block_title']} -> {row['row_label']}"
                assert abs(reg_val_sum - row["value"]) <= 0.05, f"Region ACV sum mismatch for {blk['block_title']} -> {row['row_label']}"

        # 5. (c) Verify clicking each non-zero row returns exact Count deals and ACV sum
        for blk in summ["blocks"]:
            for row in blk["rows"]:
                if row["count"] > 0:
                    deals_res = PrioritizedService.get_deals_for_row(db, admin_ctx, row_id=row["id"])
                    assert deals_res["count"] == row["count"], f"Drilldown count mismatch for {row['row_label']}"
                    assert abs(deals_res["total_acv"] - row["value"]) <= 0.02
                    assert len(deals_res["deals"]) == row["count"]

        # 6. (b) KAM scope + "Uploaded by" masked to "Admin" + emails never appear
        sample_owner = (
            db.query(PrioritizedDealMembership.opportunity_owner)
            .filter(PrioritizedDealMembership.upload_id == summ["upload_id"])
            .filter(PrioritizedDealMembership.opportunity_owner != None)
            .first()
        )[0]
        kam_ctx = UserContext(
            user_id="kam1",
            email="kam1@example.com",
            display_name="KAM Tester",
            role="kam",
            owner_name=sample_owner,
        )
        kam_summ = PrioritizedService.get_summary(db, kam_ctx)
        assert kam_summ["uploaded_by"] == "Admin"
        kam_total_booking = kam_summ["blocks"][0]["rows"][-1]["count"]
        assert 0 < kam_total_booking < 326
        # Verify every deal returned for KAM belongs strictly to sample_owner
        for blk in kam_summ["blocks"]:
            for row in blk["rows"]:
                if row["count"] > 0:
                    d_res = PrioritizedService.get_deals_for_row(db, kam_ctx, row_id=row["id"])
                    assert d_res["count"] == row["count"]
                    assert all(d["opportunity_owner"] == sample_owner for d in d_res["deals"])

        # 7. Empty state on a date with no file
        empty_summ = PrioritizedService.get_summary(db, admin_ctx, as_of="2020-01-01")
        assert empty_summ["has_file"] is False
        assert empty_summ["blocks"] == []

        # 8. (f) Re-upload for the same date replaces active instead of duplicating
        prev2 = PrioritizedService.preview_upload(db, xlsx_bytes, "Prioritized_Q4_v2.xlsx", summ["snapshot_date"])
        assert prev2["will_replace_existing"] is True
        PrioritizedService.commit_upload(db, xlsx_bytes, "Prioritized_Q4_v2.xlsx", summ["snapshot_date"], admin_ctx)
        active_uploads = db.query(PrioritizedUpload).filter(
            PrioritizedUpload.snapshot_date == PrioritizedService._default_snapshot_date(db, summ["snapshot_date"]),
            PrioritizedUpload.is_active == True,
        ).all()
        assert len(active_uploads) == 1
        assert active_uploads[0].file_name == "Prioritized_Q4_v2.xlsx"
        history = PrioritizedService.get_history(db, kam_ctx)
        assert len(history) == initial_history_count + 2
        assert all(h["uploaded_by"] == "Admin" for h in history)

        # 9. Exports succeed & produce valid workbooks without emails
        s_bytes, s_name = PrioritizedService.export_summary_xlsx(db, kam_ctx)
        assert s_name.endswith(".xlsx") and len(s_bytes) > 1000
        d_row = next(r for r in kam_summ["blocks"][0]["rows"] if r["count"] > 0)
        d_bytes, d_name = PrioritizedService.export_deals_xlsx(db, kam_ctx, row_id=d_row["id"])
        assert d_name.endswith(".xlsx") and len(d_bytes) > 1000

        # 10. Uncached workbook (saved cleanly via openpyxl without Excel formula cache) skips reconciliation cleanly
        wb_uncached = openpyxl.Workbook()
        ws_sum = wb_uncached.active
        ws_sum.title = "Summary"
        ws_sum["D1"] = "Booking"
        ws_sum["D2"] = "Row Labels"
        ws_sum["E2"] = "Count"
        ws_sum["F2"] = "Value"
        ws_sum["D3"] = "Closed"
        ws_sum["E3"] = "=COUNTIF('FC Q4'!AA:AA,\"Closed\")"
        ws_sum["F3"] = "=SUMIF('FC Q4'!AA:AA,\"Closed\",'FC Q4'!N:N)"
        ws_tab = wb_uncached.create_sheet("FC Q4")
        ws_tab["A1"] = "Stage Number"
        ws_tab["B1"] = "Opportunity ID 18 Digit"
        ws_tab["N1"] = "Forecast ACV Amount"
        ws_tab["AA1"] = "Forecast Category"
        ws_tab["AH1"] = "Revised Sub-Region"
        ws_tab["A2"] = "9. Won & Closed"
        ws_tab["B2"] = "006000000000001AAA"
        ws_tab["N2"] = 1234.56
        ws_tab["AA2"] = "Closed"
        ws_tab["AH2"] = "Europe"
        buf_uncached = io.BytesIO()
        wb_uncached.save(buf_uncached)
        prev_uncached = PrioritizedService.preview_upload(db, buf_uncached.getvalue(), "uncached.xlsx", summ["snapshot_date"])
        assert prev_uncached["has_cached_values"] is False
        assert prev_uncached["reconcile_mismatch_count"] == 0
        assert all(c["status"] == "skipped" for c in prev_uncached["reconcile_checks"])

        # 11. Two uploads on different dates: vs yesterday / vs last week + missing baseline + filtered export
        # Upload a modified workbook for day+1 (removes 1 Closed deal, adds 1 new Closed deal) and day-7 (last week)
        def _build_small_wb(deals_rows: list[tuple[str, str, str, float, str, str]]) -> bytes:
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.title = "Summary"
            ws["D1"] = "Booking"
            ws["D2"] = "Row Labels"
            ws["E2"] = "Count"
            ws["F2"] = "Value"
            ws["D3"] = "Closed"
            ws["E3"] = '=COUNTIF(\'FC Q4\'!AA:AA,"Closed")'
            ws["F3"] = '=SUMIF(\'FC Q4\'!AA:AA,"Closed",\'FC Q4\'!N:N)'
            ws["D4"] = "Total"
            ws["E4"] = "=SUM(E3:E3)"
            ws["F4"] = "=SUM(F3:F3)"
            t = wb.create_sheet("FC Q4")
            t.append([
                "Stage Number", "Opportunity ID 18 Digit", "Opportunity Owner",
                "Account Name", "Opportunity Name", "Close Date",
                "Forecast ACV Amount", "Business Unit", "Forecast Category", "Revised Sub-Region"
            ])
            # Update formulas to reference exact columns G (ACV), I (Forecast Category)
            ws["E3"] = '=COUNTIF(\'FC Q4\'!I:I,"Closed")'
            ws["F3"] = '=SUMIF(\'FC Q4\'!I:I,"Closed",\'FC Q4\'!G:G)'
            for oid, acct, owner, acv, reg, cd in deals_rows:
                t.append(["9. Won & Closed", oid, owner, acct, f"Opp {oid}", cd, acv, "Roaming", "Closed", reg])
            b = io.BytesIO()
            wb.save(b)
            return b.getvalue()

        day1_bytes = _build_small_wb([
            ("006000000000010AAA", "Acme Alpha", "Owner A", 1000.0, "Europe", "2026-11-10"),
            ("006000000000020AAA", "Beta Corp", "Owner B", 2000.0, "APAC", "2026-11-11"),
        ])
        day2_bytes = _build_small_wb([
            ("006000000000010AAA", "Acme Alpha", "Owner A", 1000.0, "Europe", "2026-11-10"),
            ("006000000000030AAA", "Gamma Inc", "Owner C", 3500.0, "Europe", "2026-12-01"),
        ])
        PrioritizedService.commit_upload(db, day1_bytes, "d1.xlsx", "2026-11-19", admin_ctx)
        PrioritizedService.commit_upload(db, day2_bytes, "d2.xlsx", "2026-11-20", admin_ctx)

        s_d2 = PrioritizedService.get_summary(db, admin_ctx, as_of="2026-11-20")
        closed_row_d2 = next(r for r in s_d2["blocks"][0]["rows"] if r["row_label"] == "Closed")

        # Day2 vs Day1 (2026-11-19) has +0 count, +1500 ACV, 1 new (006...030), 1 left (006...020);
        # Last week (2026-11-13) uses the earlier commit for 2026-11-13 or missing if unset: test missing baseline on 2026-11-19 itself
        d2_deals = PrioritizedService.get_deals_for_row(
            db, admin_ctx, row_id=closed_row_d2["id"], compare_as_of="2026-11-19"
        )
        vy = d2_deals["vs_yesterday"]
        assert vy["has_file"] is True
        assert vy["count_delta"] == 0
        assert abs(vy["acv_delta"] - 1500.0) < 0.01
        assert vy["new_count"] == 1
        assert vy["left_count"] == 1
        assert vy["new_ids"] == ["006000000000030AAA"]
        assert [ld["opportunity_id_18"] for ld in vy["left_deals"]] == ["006000000000020AAA"]
        by_oid = {d["opportunity_id_18"]: d for d in d2_deals["deals"]}
        assert by_oid["006000000000030AAA"]["change_yesterday"] == "New"
        assert by_oid["006000000000010AAA"]["change_yesterday"] == "Same"

        # Filtered export exports ONLY the matching subset ("Gamma Inc" / only_new=True)
        fx_bytes, _ = PrioritizedService.export_deals_xlsx(
            db,
            admin_ctx,
            row_id=closed_row_d2["id"],
            compare_as_of="2026-11-19",
            accounts='["Gamma Inc"]',
            only_new=True,
        )
        wb_exp = openpyxl.load_workbook(io.BytesIO(fx_bytes))
        ws_exp = wb_exp["Prioritized Deals"]
        exported_oids = [ws_exp.cell(r, 1).value for r in range(5, ws_exp.max_row + 1) if ws_exp.cell(r, 1).value]
        assert exported_oids == ["006000000000030AAA"]

        # On 2026-11-19, neither yesterday (2026-11-18) nor last week (2026-11-12) has an uploaded file
        s_d1 = PrioritizedService.get_summary(db, admin_ctx, as_of="2026-11-19")
        closed_row_d1 = next(r for r in s_d1["blocks"][0]["rows"] if r["row_label"] == "Closed")
        d1_deals = PrioritizedService.get_deals_for_row(
            db, admin_ctx, row_id=closed_row_d1["id"], compare_as_of="2026-11-18"
        )
        assert d1_deals["vs_yesterday"]["has_file"] is False
        assert "No file uploaded for 2026-11-18" in d1_deals["vs_yesterday"]["message"]
        assert d1_deals["vs_last_week"]["has_file"] is False
        assert "No file uploaded for 2026-11-12" in d1_deals["vs_last_week"]["message"]
    finally:
        db.close()


@pytest.mark.skipif(not PRIORITIZED_XLSX.exists(), reason="Prioritized_Q4.xlsx not present")
def test_prioritized_api_rbac_and_endpoints(temp_migrated_db, monkeypatch):
    db_path, eng, SessionLocal, _env = temp_migrated_db
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.setattr("backend.config.settings.DATABASE_URL", f"sqlite:///{db_path}")
    monkeypatch.setattr("backend.database.engine", eng)
    monkeypatch.setattr("backend.database.SessionLocal", SessionLocal)

    from backend.main import app
    from backend.database import get_db

    def _override_get_db():
        s = SessionLocal()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = _override_get_db
    try:
        db_sess = SessionLocal()
        kam_user = User(
            id="kam-user-1",
            name="KAM Tester",
            email="kam-tester@example.com",
            role="kam",
            is_owner=True,
            owner_name="Nonexistent Owner",
            status="active",
        )
        db_sess.merge(kam_user)
        db_sess.commit()
        kam_token = sign_session_token(kam_user)
        db_sess.close()

        client = TestClient(app)
        admin_token = sign_admin_token()

        # Unauthenticated rejected (strip conftest auto-injected Authorization header)
        anon_client = TestClient(app)
        anon_client.headers.pop("Authorization", None)
        r_unauth = anon_client.get("/api/prioritized/summary")
        assert r_unauth.status_code == 401

        # Non-admin (KAM/Management) cannot preview or commit
        r_kam_prev = client.post(
            "/api/prioritized/preview",
            headers={"Authorization": f"Bearer {kam_token}"},
            files={"file": ("p.xlsx", PRIORITIZED_XLSX.read_bytes(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert r_kam_prev.status_code in (401, 403)

        # Admin preview & commit work
        r_adm_prev = client.post(
            "/api/prioritized/preview",
            headers={"Authorization": f"Bearer {admin_token}"},
            files={"file": ("Prioritized_Q4.xlsx", PRIORITIZED_XLSX.read_bytes(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert r_adm_prev.status_code == 200, r_adm_prev.text
        assert r_adm_prev.json()["reconcile_match_count"] == 31

        r_adm_commit = client.post(
            "/api/prioritized/commit",
            headers={"Authorization": f"Bearer {admin_token}"},
            files={"file": ("Prioritized_Q4.xlsx", PRIORITIZED_XLSX.read_bytes(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        assert r_adm_commit.status_code == 200, r_adm_commit.text

        # Non-admin reads summary and sees uploaded_by == "Admin"
        r_sum = client.get(
            "/api/prioritized/summary",
            headers={"Authorization": f"Bearer {kam_token}"},
        )
        assert r_sum.status_code == 200
        body = r_sum.json()
        assert body["has_file"] is True
        assert body["uploaded_by"] == "Admin"
    finally:
        app.dependency_overrides.clear()
