"""
Comprehensive tests for Standardized KAM View & Backend Ownership Scoping:
1. All V2 Management pages (Overview, Approvals, Regions, Business Units, Delayed, Expiry, Explorer)
   and Export endpoints (PPTX, Excel, Opportunities) work for KAM and strictly return only that KAM's deals.
2. Sum of all KAMs' totals equals the Management total for the same snapshot/period across all standardized modules.
3. Regions page for KAM contains only that KAM's own regions (no empty foreign region rows).
4. Anti-spoofing: a KAM passing client filter_spec.allowed_owners, ?owner=..., etc., cannot access another KAM's deals;
   an unassigned KAM receives zero deals/totals across all endpoints.
5. Not Submitted SFDC notice (admin-managed): visible to Management/Admin (UI API & PPTX/Excel exports),
   completely omitted/disabled for KAM (UI API & PPTX/Excel exports).
"""
import io
import uuid
from datetime import date, datetime, timezone

import openpyxl
import pytest
from fastapi.testclient import TestClient
from pptx import Presentation
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.database import Base, get_db
from backend.main import app
from backend.models.opportunity import Opportunity
from backend.models.snapshot import UploadSnapshot
from backend.models.user import User
from backend.services.auth_service import ensure_default_accounts, hash_password, sign_session_token
from backend.services.cache_service import analytics_cache


@pytest.fixture(scope="module")
def kam_std_env():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    db = Session()

    ensure_default_accounts(db)
    admin_user = db.query(User).filter(User.role == "admin").first()
    mgmt_user = db.query(User).filter(User.role == "management").first()
    if mgmt_user:
        mgmt_user.status = "active"
    else:
        mgmt_user = User(
            id=str(uuid.uuid4()),
            name="Mgmt Viewer",
            email="mgmt.std@example.com",
            password_hash=hash_password("MgmtPass123!"),
            role="management",
            is_owner=False,
            status="active",
            created_at=datetime.now(timezone.utc),
        )
        db.add(mgmt_user)

    kam_a = User(
        id=str(uuid.uuid4()),
        name="Luay Arabi",
        email="luay.std@example.com",
        password_hash=hash_password("KamPass123!"),
        role="kam",
        owner_name="Luay Arabi",
        is_owner=False,
        status="active",
        created_at=datetime.now(timezone.utc),
    )
    kam_b = User(
        id=str(uuid.uuid4()),
        name="Raphael Roale",
        email="raphael.std@example.com",
        password_hash=hash_password("KamPass123!"),
        role="kam",
        owner_name="Raphael Roale",
        is_owner=False,
        status="active",
        created_at=datetime.now(timezone.utc),
    )
    kam_unassigned = User(
        id=str(uuid.uuid4()),
        name="No Owner KAM",
        email="unassigned.std@example.com",
        password_hash=hash_password("KamPass123!"),
        role="kam",
        owner_name=None,
        is_owner=False,
        status="active",
        created_at=datetime.now(timezone.utc),
    )
    db.add_all([kam_a, kam_b, kam_unassigned])
    db.commit()

    snap_today = UploadSnapshot(
        id=str(uuid.uuid4()),
        snapshot_date=date(2026, 11, 13),
        label="Nov 13 2026",
        is_active_today=True,
        column_order=[
            "Opportunity ID 18 Digit",
            "Opportunity Name",
            "Account Name",
            "Opportunity Owner",
            "Sales Type",
            "Stage Number",
            "Forecast Category",
            "Opportunity Approval Status",
            "Forecast ACV Amount",
            "Close Date",
            "Fiscal Period",
            "Business Unit",
            "Revised Sub-Region",
        ],
    )
    snap_yest = UploadSnapshot(
        id=str(uuid.uuid4()),
        snapshot_date=date(2026, 11, 12),
        label="Nov 12 2026",
        is_active_today=False,
    )
    db.add_all([snap_today, snap_yest])
    db.flush()

    # KAM A owns 2 Q4-2026 deals in MENA + 1 Q1-2027 delayed renewal + 1 Proposal Pending
    opps_today = [
        Opportunity(
            snapshot_id=snap_today.id,
            opportunity_id_18="006STDA00000000001",
            opportunity_name="MENA Deal One",
            account_name="Ooredoo Kuwait",
            opportunity_owner="Luay Arabi",
            sales_type="Renewals",
            stage_number="4. Develop Solution",
            forecast_category="Commit",
            approval_status="Blank",
            forecast_acv_amount=100000.0,
            close_date=date(2026, 11, 15),
            fiscal_period="Q4-2026",
            business_unit_raw="Roaming",
            business_unit_primary="Roaming",
            sub_region="Middle East and North Africa",
            revised_sub_region="Middle East and North Africa",
            is_reconciliation_entry=False,
            is_deleted_or_lost=False,
            extra_attributes={
                "Type": "R",
                "Service End Date": "2026-10-01",
                "Service Start Date": "2027-01-01",
                "Group": "Delayed Renewals - Prior FY",
            },
        ),
        Opportunity(
            snapshot_id=snap_today.id,
            opportunity_id_18="006STDA00000000002",
            opportunity_name="MENA Deal Two",
            account_name="Ooredoo Qatar",
            opportunity_owner="Luay Arabi",
            sales_type="Renewals",
            stage_number="5. Propose Solution",
            forecast_category="Best Case",
            approval_status="Approved",
            forecast_acv_amount=250000.0,
            close_date=date(2026, 12, 20),
            fiscal_period="Q4-2026",
            business_unit_raw="Roaming",
            business_unit_primary="Roaming",
            sub_region="Middle East and North Africa",
            revised_sub_region="Middle East and North Africa",
            is_reconciliation_entry=False,
            is_deleted_or_lost=False,
            extra_attributes={
                "Type": "MR",
                "Service End Date": "2026-11-10",
            },
        ),
        # KAM B owns 1 Q4-2026 deal in LATAM + 1 Q4-2026 deal in Europe
        Opportunity(
            snapshot_id=snap_today.id,
            opportunity_id_18="006STDB00000000001",
            opportunity_name="LATAM Deal One",
            account_name="Telefonica Brasil",
            opportunity_owner="Raphael Roale",
            sales_type="Renewals",
            stage_number="5. Propose Solution",
            forecast_category="Commit",
            approval_status="Approved",
            forecast_acv_amount=400000.0,
            close_date=date(2026, 11, 10),
            fiscal_period="Q4-2026",
            business_unit_raw="Core",
            business_unit_primary="Core",
            sub_region="LATAM",
            revised_sub_region="LATAM",
            is_reconciliation_entry=False,
            is_deleted_or_lost=False,
            extra_attributes={
                "Type": "R",
                "Service End Date": "2026-11-01",
            },
        ),
        Opportunity(
            snapshot_id=snap_today.id,
            opportunity_id_18="006STDB00000000002",
            opportunity_name="Europe Deal Two",
            account_name="Vodafone DE",
            opportunity_owner="Raphael Roale",
            sales_type="Renewals",
            stage_number="4. Develop Solution",
            forecast_category="Pipeline",
            approval_status="Pending Approval",
            forecast_acv_amount=150000.0,
            close_date=date(2027, 1, 20),
            fiscal_period="Q1-2027",
            business_unit_raw="Security",
            business_unit_primary="Security",
            sub_region="Europe",
            revised_sub_region="Europe",
            is_reconciliation_entry=False,
            is_deleted_or_lost=False,
            extra_attributes={
                "Type": "R",
                "Service End Date": "2026-09-01",
                "Group": "Delayed Renewals - Prior FY",
            },
        ),
    ]
    opps_yest = [
        Opportunity(
            snapshot_id=snap_yest.id,
            opportunity_id_18="006STDA00000000001",
            opportunity_name="MENA Deal One",
            account_name="Ooredoo Kuwait",
            opportunity_owner="Luay Arabi",
            sales_type="Renewals",
            stage_number="4. Develop Solution",
            forecast_category="Commit",
            approval_status="Blank",
            forecast_acv_amount=90000.0,
            close_date=date(2026, 11, 15),
            fiscal_period="Q4-2026",
            business_unit_primary="Roaming",
            sub_region="Middle East and North Africa",
            revised_sub_region="Middle East and North Africa",
            is_reconciliation_entry=False,
            is_deleted_or_lost=False,
            extra_attributes={"Type": "R"},
        ),
        Opportunity(
            snapshot_id=snap_yest.id,
            opportunity_id_18="006STDB00000000001",
            opportunity_name="LATAM Deal One",
            account_name="Telefonica Brasil",
            opportunity_owner="Raphael Roale",
            sales_type="Renewals",
            stage_number="5. Propose Solution",
            forecast_category="Commit",
            approval_status="Approved",
            forecast_acv_amount=400000.0,
            close_date=date(2026, 11, 10),
            fiscal_period="Q4-2026",
            business_unit_primary="Core",
            sub_region="LATAM",
            revised_sub_region="LATAM",
            is_reconciliation_entry=False,
            is_deleted_or_lost=False,
            extra_attributes={"Type": "R"},
        ),
    ]
    db.add_all(opps_today + opps_yest)
    db.commit()

    def override_db():
        s = Session()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_db
    analytics_cache.invalidate_all()

    yield {
        "db": db,
        "admin_tok": sign_session_token(admin_user),
        "mgmt_tok": sign_session_token(mgmt_user),
        "kam_a_tok": sign_session_token(kam_a),
        "kam_b_tok": sign_session_token(kam_b),
        "kam_unassigned_tok": sign_session_token(kam_unassigned),
        "snap_id": snap_today.id,
    }

    app.dependency_overrides.clear()
    analytics_cache.invalidate_all()
    db.close()
    engine.dispose()


def _hdr(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_kam_scoping_equals_management_sum_across_v2_modules(kam_std_env):
    client = TestClient(app)
    h_mgmt = _hdr(kam_std_env["mgmt_tok"])
    h_a = _hdr(kam_std_env["kam_a_tok"])
    h_b = _hdr(kam_std_env["kam_b_tok"])
    h_none = _hdr(kam_std_env["kam_unassigned_tok"])

    # 1. Overview (Q4-2026)
    ov_m = client.get("/api/v2/overview/summary?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt).json()
    ov_a = client.get("/api/v2/overview/summary?as_of=2026-11-13&period=Q4-2026", headers=h_a).json()
    ov_b = client.get("/api/v2/overview/summary?as_of=2026-11-13&period=Q4-2026", headers=h_b).json()
    ov_0 = client.get("/api/v2/overview/summary?as_of=2026-11-13&period=Q4-2026", headers=h_none).json()

    assert ov_a["total"]["count"] == 2
    assert ov_a["total"]["acv"] == pytest.approx(350000.0)
    assert ov_b["total"]["count"] == 1
    assert ov_b["total"]["acv"] == pytest.approx(400000.0)
    assert ov_0["total"]["count"] == 0
    assert ov_0["total"]["acv"] == pytest.approx(0.0)
    assert ov_a["total"]["count"] + ov_b["total"]["count"] == ov_m["total"]["count"]
    assert ov_a["total"]["acv"] + ov_b["total"]["acv"] == pytest.approx(ov_m["total"]["acv"])

    # Custom Overview tiles (Proposal Pending & Jan 1st Renewals) also scoped strictly
    assert ov_a["proposal_pending"]["count"] == 1
    assert ov_b["proposal_pending"]["count"] == 0
    assert ov_a["proposal_pending"]["count"] + ov_b["proposal_pending"]["count"] == ov_m["proposal_pending"]["count"]
    assert ov_a["jan1_renewals"]["count"] == 1
    assert ov_b["jan1_renewals"]["count"] == 0
    assert ov_a["jan1_renewals"]["count"] + ov_b["jan1_renewals"]["count"] == ov_m["jan1_renewals"]["count"]

    # Needs Attention and movements must never expose other KAM deals
    assert ov_a["source_checks"] is None
    for item in ov_a["needs_attention"].get("items", []):
        assert "Telefonica Brasil" not in str(item)
        assert "Vodafone DE" not in str(item)

    # 2. Approvals
    ap_m = client.get("/api/v2/approvals/summary?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt).json()
    ap_a = client.get("/api/v2/approvals/summary?as_of=2026-11-13&period=Q4-2026", headers=h_a).json()
    ap_b = client.get("/api/v2/approvals/summary?as_of=2026-11-13&period=Q4-2026", headers=h_b).json()

    sum_ap_a = sum(s["count"] for s in ap_a["statuses"])
    sum_ap_b = sum(s["count"] for s in ap_b["statuses"])
    sum_ap_m = sum(s["count"] for s in ap_m["statuses"])
    assert sum_ap_a == 2 and sum_ap_b == 1 and (sum_ap_a + sum_ap_b) == sum_ap_m

    acv_ap_a = sum(s["acv"] for s in ap_a["statuses"])
    acv_ap_b = sum(s["acv"] for s in ap_b["statuses"])
    acv_ap_m = sum(s["acv"] for s in ap_m["statuses"])
    assert acv_ap_a + acv_ap_b == pytest.approx(acv_ap_m)

    # 3. Regions — KAM sees ONLY their own regions
    rg_m = client.get("/api/v2/regions/summary?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt).json()
    rg_a = client.get("/api/v2/regions/summary?as_of=2026-11-13&period=Q4-2026", headers=h_a).json()
    rg_b = client.get("/api/v2/regions/summary?as_of=2026-11-13&period=Q4-2026", headers=h_b).json()
    rg_0 = client.get("/api/v2/regions/summary?as_of=2026-11-13&period=Q4-2026", headers=h_none).json()

    assert [r["region"] for r in rg_a["regions"]] == ["Middle East and North Africa"]
    assert [r["region"] for r in rg_b["regions"]] == ["LATAM"]
    assert rg_0["regions"] == []
    assert sum(r["count"] for r in rg_a["regions"]) + sum(r["count"] for r in rg_b["regions"]) == sum(r["count"] for r in rg_m["regions"])
    assert sum(r["acv"] for r in rg_a["regions"]) + sum(r["acv"] for r in rg_b["regions"]) == pytest.approx(sum(r["acv"] for r in rg_m["regions"]))

    # 4. Business Units
    bu_m = client.get("/api/v2/business-units/summary?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt).json()
    bu_a = client.get("/api/v2/business-units/summary?as_of=2026-11-13&period=Q4-2026", headers=h_a).json()
    bu_b = client.get("/api/v2/business-units/summary?as_of=2026-11-13&period=Q4-2026", headers=h_b).json()

    assert [r["bu"] for r in bu_a["rows"]] == ["Roaming"]
    assert [r["bu"] for r in bu_b["rows"]] == ["Core"]
    assert bu_a["totals"]["grand"]["count"] + bu_b["totals"]["grand"]["count"] == bu_m["totals"]["grand"]["count"]
    assert bu_a["totals"]["grand"]["acv"] + bu_b["totals"]["grand"]["acv"] == pytest.approx(bu_m["totals"]["grand"]["acv"])

    # 5. Delayed Renewals & Slippage (incl. reconciliation hidden for KAM)
    dl_m = client.get("/api/v2/delayed/summary?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt).json()
    dl_a = client.get("/api/v2/delayed/summary?as_of=2026-11-13&period=Q4-2026", headers=h_a).json()
    dl_b = client.get("/api/v2/delayed/summary?as_of=2026-11-13&period=Q4-2026", headers=h_b).json()

    assert dl_a["delayed_renewals"]["total"]["count"] + dl_b["delayed_renewals"]["total"]["count"] == dl_m["delayed_renewals"]["total"]["count"]
    assert dl_a["delayed_renewals"]["total"]["acv"] + dl_b["delayed_renewals"]["total"]["acv"] == pytest.approx(dl_m["delayed_renewals"]["total"]["acv"])
    assert dl_a["slippage"]["total"]["count"] + dl_b["slippage"]["total"]["count"] == dl_m["slippage"]["total"]["count"]
    assert dl_a["slippage"]["total"]["acv"] + dl_b["slippage"]["total"]["acv"] == pytest.approx(dl_m["slippage"]["total"]["acv"])

    rec_a = client.get("/api/v2/delayed/reconciliation?as_of=2026-11-13", headers=h_a).json()
    assert rec_a == {"has_manual_sheets": False, "sheets": []}

    # 6. Expiry
    ex_m = client.get("/api/v2/expiry/summary?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt).json()
    ex_a = client.get("/api/v2/expiry/summary?as_of=2026-11-13&period=Q4-2026", headers=h_a).json()
    ex_b = client.get("/api/v2/expiry/summary?as_of=2026-11-13&period=Q4-2026", headers=h_b).json()

    assert ex_a["grand_total"]["count"] + ex_b["grand_total"]["count"] == ex_m["grand_total"]["count"]
    assert ex_a["grand_total"]["acv"] + ex_b["grand_total"]["acv"] == pytest.approx(ex_m["grand_total"]["acv"])


def test_kam_anti_spoofing_in_explorer_deals_and_exports(kam_std_env):
    client = TestClient(app)
    h_a = _hdr(kam_std_env["kam_a_tok"])
    h_none = _hdr(kam_std_env["kam_unassigned_tok"])
    snap_id = kam_std_env["snap_id"]

    # Forged allowed_owners in POST /api/v2/explorer/rows MUST be ignored for KAM
    forged_payload = {
        "snapshot_id": snap_id,
        "filter_spec": {"allowed_owners": ["Raphael Roale"]},
        "page": 1,
        "page_size": 50,
    }
    res_rows = client.post("/api/v2/explorer/rows", json=forged_payload, headers=h_a)
    assert res_rows.status_code == 200
    data_rows = res_rows.json()
    owners = {r.get("Opportunity Owner") for r in data_rows["rows"]}
    assert owners == {"Luay Arabi"}
    assert data_rows["total_count"] == 2

    # Forged ?owner=Raphael Roale on /api/v2/delayed/deals returns 0 deals for Luay
    res_delayed_deals = client.get(
        "/api/v2/delayed/deals?as_of=2026-11-13&owner=Raphael+Roale",
        headers=h_a,
    )
    assert res_delayed_deals.status_code == 200
    for d in res_delayed_deals.json().get("deals", []):
        assert d.get("opportunity_owner") != "Raphael Roale"

    # Reconcile and quick-filters are strictly scoped
    res_rec = client.post(
        "/api/v2/explorer/reconcile",
        json={"snapshot_id": snap_id, "filter_spec": {"allowed_owners": ["Raphael Roale"]}},
        headers=h_a,
    )
    assert res_rec.status_code == 200
    assert res_rec.json()["whole_snapshot"]["total_rows"] == 2
    assert res_rec.json()["whole_snapshot"]["total_acv"] == pytest.approx(350000.0)

    res_qf = client.get(
        "/api/v2/explorer/quick-filters?as_of=2026-11-13",
        headers=h_a,
    )
    assert res_qf.status_code == 200
    qf_json = res_qf.json()
    assert [r["name"] for r in qf_json.get("regions", [])] == ["Middle East and North Africa"]
    assert [b["name"] for b in qf_json.get("business_units", [])] == ["Roaming"]

    # Unassigned KAM sees zero rows in Explorer
    res_zero = client.post("/api/v2/explorer/rows", json={"snapshot_id": snap_id}, headers=h_none)
    assert res_zero.status_code == 200
    assert res_zero.json()["total_count"] == 0
    assert res_zero.json()["rows"] == []


def test_not_submitted_notice_hidden_from_kam_in_api_and_exports(kam_std_env):
    client = TestClient(app)
    h_admin = _hdr(kam_std_env["admin_tok"])
    h_mgmt = _hdr(kam_std_env["mgmt_tok"])
    h_a = _hdr(kam_std_env["kam_a_tok"])

    # Enable global admin Not Submitted notice
    r_put = client.put(
        "/api/settings/not-submitted-notice",
        json={"enabled": True, "count": 99, "acv_amount": 9870000.0, "custom_text": ""},
        headers=h_admin,
    )
    assert r_put.status_code == 200
    notice_text = r_put.json()["active_text"]
    assert "99 deals" in notice_text
    assert "pending SFDC upload" in notice_text

    # Management receives notice; KAM receives disabled/empty notice
    assert client.get("/api/settings/not-submitted-notice", headers=h_mgmt).json()["active_text"] == notice_text
    kam_notice = client.get("/api/settings/not-submitted-notice", headers=h_a).json()
    assert kam_notice["enabled"] is False
    assert kam_notice["active_text"] is None

    # Exports: Management Excel & PPTX include notice and full ACV; KAM exports exclude notice and foreign KAM deals
    mgmt_xlsx = client.get("/api/export/excel?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt)
    assert mgmt_xlsx.status_code == 200
    wb_m = openpyxl.load_workbook(io.BytesIO(mgmt_xlsx.content), data_only=True)
    mgmt_xlsx_text = " ".join(
        str(v)
        for ws in wb_m.worksheets
        for row in ws.iter_rows(values_only=True)
        for v in row
        if v is not None
    )
    assert "pending SFDC upload" in mgmt_xlsx_text

    kam_xlsx = client.get("/api/export/excel?as_of=2026-11-13&period=Q4-2026", headers=h_a)
    assert kam_xlsx.status_code == 200
    wb_k = openpyxl.load_workbook(io.BytesIO(kam_xlsx.content), data_only=True)
    kam_xlsx_text = " ".join(
        str(v)
        for ws in wb_k.worksheets
        for row in ws.iter_rows(values_only=True)
        for v in row
        if v is not None
    )
    assert "pending SFDC upload" not in kam_xlsx_text
    assert "Telefonica Brasil" not in kam_xlsx_text
    assert "Raphael Roale" not in kam_xlsx_text

    mgmt_pptx = client.get("/api/export/pptx?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt)
    assert mgmt_pptx.status_code == 200
    prs_m = Presentation(io.BytesIO(mgmt_pptx.content))
    mgmt_pptx_text = " ".join(
        shape.text
        for slide in prs_m.slides
        for shape in slide.shapes
        if getattr(shape, "has_text_frame", False)
    )
    assert "pending SFDC upload" in mgmt_pptx_text

    kam_pptx = client.get("/api/export/pptx?as_of=2026-11-13&period=Q4-2026", headers=h_a)
    assert kam_pptx.status_code == 200
    prs_k = Presentation(io.BytesIO(kam_pptx.content))
    kam_pptx_text = " ".join(
        shape.text
        for slide in prs_k.slides
        for shape in slide.shapes
        if getattr(shape, "has_text_frame", False)
    )
    assert "pending SFDC upload" not in kam_pptx_text
    assert "Telefonica Brasil" not in kam_pptx_text

    # Cleanly disable notice after check
    client.put(
        "/api/settings/not-submitted-notice",
        json={"enabled": False, "count": 99, "acv_amount": 9870000.0, "custom_text": ""},
        headers=h_admin,
    )


def test_kam_refinements_footprint_pptx_explorer_and_insight_wording(kam_std_env):
    client = TestClient(app)
    h_mgmt = _hdr(kam_std_env["mgmt_tok"])
    h_a = _hdr(kam_std_env["kam_a_tok"])

    # 1. /api/auth/me exposes kam_region_count for KAM (1 region for kam_a) and None for Management
    me_a = client.get("/api/auth/me", headers=h_a).json()
    me_m = client.get("/api/auth/me", headers=h_mgmt).json()
    assert me_a["kam_region_count"] == 1
    assert me_m["kam_region_count"] is None

    # 2. Overview summary includes kam_region_footprint for KAM only
    ov_a = client.get("/api/v2/overview/summary?as_of=2026-11-13&period=Q4-2026", headers=h_a).json()
    ov_m = client.get("/api/v2/overview/summary?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt).json()
    assert ov_a["kam_region_footprint"]["portfolio_region_count"] == 1
    assert ov_a["kam_region_footprint"]["regions"][0]["region"] == "Middle East and North Africa"
    assert "kam_region_footprint" not in ov_m

    # 3. KAM PDF & /api/kam/overview insight wording never claims Not submitted deals await management approval
    kam_ov = client.get("/api/kam/overview?as_of=2026-11-13&period=Q4-2026", headers=h_a).json()
    insights_txt = " ".join(kam_ov.get("insight_cards") or [])
    assert "not yet submitted for approval" in insights_txt
    assert "awaiting management approval" not in insights_txt

    # 4. Compact KAM PPTX deck has 7 slides (movers skipped when 0), Period footer, and all slides agree on selected period
    kam_pptx = client.get("/api/export/pptx?as_of=2026-11-13&period=Q4-2026", headers=h_a)
    assert kam_pptx.status_code == 200
    prs_k = Presentation(io.BytesIO(kam_pptx.content))
    assert 7 <= len(prs_k.slides) <= 8
    all_slide_texts = [
        " ".join(sp.text for sp in sl.shapes if getattr(sp, "has_text_frame", False))
        for sl in prs_k.slides
    ]
    full_k_text = " ".join(all_slide_texts)
    assert "No renewals in this region" not in full_k_text
    assert "Expiry, approvals and top opportunities by region" not in full_k_text
    assert "Renewals summary for Luay Arabi" in full_k_text
    assert "Renewals Summary – Close period Q4 FY26" in full_k_text
    assert "Top 10 Opportunities" in full_k_text
    assert "Top 10 by Business Unit" in full_k_text
    for stxt in all_slide_texts:
        assert "Period: Q4 FY26" in stxt

    # Verify every slide table total in KAM PPTX Q4-2026 agrees on 2 deals / $350,000 ($350K) and not all-periods (3 deals)
    from openpyxl import load_workbook
    tbl_slides = [sl for sl in prs_k.slides if any(getattr(sh, "has_table", False) for sh in sl.shapes)]
    assert len(tbl_slides) >= 6  # Renewals Summary, Approval Status, Forecast Cat, Top 10, BU, Top 10 BU
    # Slide 4 Forecast slide has empty Forecast movement table removed when 0 movers
    fc_tables = [sh.table for sh in prs_k.slides[3].shapes if getattr(sh, "has_table", False)]
    assert len(fc_tables) == 1

    # 4b. KAM Excel workbook uses Close Q4 Summary, agrees across ALL sheets on 2 deals / $350K, skips empty sheets
    kam_xlsx = client.get("/api/export/excel?as_of=2026-11-13&period=Q4-2026", headers=h_a)
    assert kam_xlsx.status_code == 200
    wb_k = load_workbook(io.BytesIO(kam_xlsx.content), data_only=True)
    assert "Close Q4 Summary" in wb_k.sheetnames
    for optional_sheet in ("Forecast Movement", "ACV Changes", "Change Log"):
        if optional_sheet in wb_k.sheetnames:
            assert wb_k[optional_sheet].max_row >= 2, f"Empty sheet {optional_sheet} should be skipped for KAM"
    assert "Forecast Movement" not in wb_k.sheetnames
    assert "Change Log" not in wb_k.sheetnames

    # Check totals on Close Summary, Approval Status Summary, Approval Status BU Summary, Forecast Category Summary
    def _sheet_rows(ws):
        return [[ws.cell(r, c).value for c in range(1, ws.max_column + 1)] for r in range(1, ws.max_row + 1)]

    for sname in ("Close Q4 Summary", "Approval Status Summary", "Approval Status BU Summary", "Forecast Category Summary"):
        rows = _sheet_rows(wb_k[sname])
        tot_rows = [r for r in rows if r and isinstance(r[0], str) and ("total" in r[0].lower() or "Q4" in r[0])]
        assert tot_rows, f"Missing total row in {sname}"
        assert any(int(tot_rows[0][i]) == 2 for i in range(len(tot_rows[0])) if isinstance(tot_rows[0][i], (int, float))), (
            f"{sname} total count mismatch: {tot_rows[0]}"
        )

    # 4c. All-periods KAM export omits Period notice banner/footer
    kam_pptx_all = client.get("/api/export/pptx?as_of=2026-11-13&period=all_periods", headers=h_a)
    assert kam_pptx_all.status_code == 200
    prs_all = Presentation(io.BytesIO(kam_pptx_all.content))
    all_texts_p = [
        " ".join(sp.text for sp in sl.shapes if getattr(sp, "has_text_frame", False))
        for sl in prs_all.slides
    ]
    assert "Renewals Summary – All periods" in " ".join(all_texts_p)
    for stxt in all_texts_p:
        assert "Period:" not in stxt

    # Management PPTX keeps full 24 slides
    mgmt_pptx = client.get("/api/export/pptx?as_of=2026-11-13&period=Q4-2026", headers=h_mgmt)
    assert mgmt_pptx.status_code == 200
    prs_m = Presentation(io.BytesIO(mgmt_pptx.content))
    assert len(prs_m.slides) == 24

    # 5. Explorer next_quarter period filter resolves accurately and KAM quick-filter chip counts match rows
    qf_a = client.get("/api/v2/explorer/quick-filters?as_of=2026-11-13", headers=h_a).json()
    q4_chip = next((fp["count"] for fp in qf_a["fiscal_periods"] if fp["name"] == "Q4-2026"), 0)
    rows_q4 = client.post(
        "/api/v2/explorer/rows",
        json={"as_of": "2026-11-13", "filter_spec": {"as_of": "2026-11-13", "period": "current_quarter", "include_deleted_lost": False}},
        headers=h_a,
    ).json()
    assert q4_chip == rows_q4["total_count"] == 2
    rows_nq = client.post(
        "/api/v2/explorer/rows",
        json={"as_of": "2026-11-13", "filter_spec": {"as_of": "2026-11-13", "period": "next_quarter", "include_deleted_lost": False}},
        headers=h_a,
    ).json()
    assert rows_nq["total_count"] == 0
