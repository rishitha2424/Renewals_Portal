"""
Targeted tests for Admin-managed Not Submitted SFDC pending-update notice:
- Role-based access control (Admin-only edit & logs; any authenticated viewer can read)
- Standardized wording formatting & custom placeholder interpolation
- Audit change log creation (enabled / updated / disabled)
- PPTX Slide 3 & Slide 15 + Excel Sheet 2 & Sheet 3 integration + export cache invalidation
"""
import io
import uuid
from datetime import date, datetime, timezone
import openpyxl
import pytest
from pptx import Presentation
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.main import app
from backend.database import Base, get_db
from backend.models.user import User
from backend.models.snapshot import UploadSnapshot
from backend.models.opportunity import Opportunity
from backend.services.auth_service import sign_session_token, hash_password
from backend.services.cache_service import analytics_cache


@pytest.fixture(scope="module")
def notice_test_env():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    db = Session()

    admin_user = User(
        id=str(uuid.uuid4()),
        name="Portal Admin",
        email="portal.admin@example.com",
        password_hash=hash_password("AdminPass123!"),
        role="admin",
        is_owner=True,
        status="active",
        created_at=datetime.now(timezone.utc),
    )
    mgmt_user = User(
        id=str(uuid.uuid4()),
        name="Exec Viewer",
        email="exec.viewer@example.com",
        password_hash=hash_password("ExecPass123!"),
        role="management",
        is_owner=False,
        status="active",
        created_at=datetime.now(timezone.utc),
    )
    kam_user = User(
        id=str(uuid.uuid4()),
        name="KAM User",
        email="kam.user@example.com",
        password_hash=hash_password("KamPass123!"),
        role="kam",
        owner_name="KAM User",
        is_owner=False,
        status="active",
        created_at=datetime.now(timezone.utc),
    )
    db.add_all([admin_user, mgmt_user, kam_user])

    snap = UploadSnapshot(
        id=str(uuid.uuid4()),
        snapshot_date=date(2025, 11, 15),
        label="2025-11-15",
        is_active_today=True,
    )
    db.add(snap)
    db.flush()

    db.add_all([
        Opportunity(
            snapshot_id=snap.id,
            opportunity_id_18="006TestOpp00000001",
            opportunity_name="Alpha Renewal",
            account_name="Telco One",
            sales_type="Renewals",
            forecast_category="Commit",
            approval_status="Blank",
            forecast_acv_amount=1200000.0,
            sub_region="North America",
            business_unit_primary="Core",
            opportunity_owner="KAM User",
            close_date=date(2025, 11, 20),
            is_deleted_or_lost=False,
            is_reconciliation_entry=False,
        ),
        Opportunity(
            snapshot_id=snap.id,
            opportunity_id_18="006TestOpp00000002",
            opportunity_name="Beta Renewal",
            account_name="Telco Two",
            sales_type="Renewals",
            forecast_category="Best Case",
            approval_status="Approved",
            forecast_acv_amount=800000.0,
            sub_region="Europe",
            business_unit_primary="Roaming",
            opportunity_owner="KAM User",
            close_date=date(2025, 11, 25),
            is_deleted_or_lost=False,
            is_reconciliation_entry=False,
        ),
    ])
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
        "admin": admin_user,
        "mgmt": mgmt_user,
        "kam": kam_user,
        "snap": snap,
    }

    app.dependency_overrides.clear()
    analytics_cache.invalidate_all()
    db.close()
    engine.dispose()


def test_notice_rbac_standard_formatting_and_audit_logs(notice_test_env):
    client = TestClient(app)
    client.headers.pop("Authorization", None)
    admin_tok = sign_session_token(notice_test_env["admin"])
    mgmt_tok = sign_session_token(notice_test_env["mgmt"])
    kam_tok = sign_session_token(notice_test_env["kam"])

    # Anonymous blocked
    assert client.get("/api/settings/not-submitted-notice").status_code == 401
    assert client.put(
        "/api/settings/not-submitted-notice",
        json={"enabled": True, "count": 5, "acv_amount": 100000},
    ).status_code == 401
    assert client.get("/api/settings/not-submitted-notice/logs").status_code == 401

    # Non-admin users can read, CANNOT edit or view admin notice logs
    for tok in (mgmt_tok, kam_tok):
        client.cookies.clear()
        client.cookies.set("auth_token", tok)
        r_get = client.get("/api/settings/not-submitted-notice")
        assert r_get.status_code == 200
        assert r_get.json()["enabled"] is False
        assert r_get.json()["active_text"] is None

        r_put = client.put(
            "/api/settings/not-submitted-notice",
            json={"enabled": True, "count": 9, "acv_amount": 500000},
        )
        assert r_put.status_code == 403
        assert client.get("/api/settings/not-submitted-notice/logs").status_code == 403

    # Admin enables notice with structured count + ACV amount
    client.cookies.clear()
    client.cookies.set("auth_token", admin_tok)
    r_enable = client.put(
        "/api/settings/not-submitted-notice",
        json={"enabled": True, "count": 14, "acv_amount": 2450000.0, "custom_text": ""},
    )
    assert r_enable.status_code == 200
    d1 = r_enable.json()
    assert d1["enabled"] is True
    assert d1["count"] == 14
    assert d1["acv_amount"] == 2450000.0
    assert d1["website_count"] == 1
    assert d1["website_acv"] == 1200000.0
    assert d1["active_text"] == (
        "* Note: $2.45M (14 deals) out of $1.20M (1 deal) have already been shared with customers and are pending SFDC upload."
    )

    # Management viewer now sees active_text; KAM sees disabled/empty (portfolio-wide numbers hidden for KAM)
    client.cookies.clear()
    client.cookies.set("auth_token", sign_session_token(notice_test_env["mgmt"]))
    assert client.get("/api/settings/not-submitted-notice").json()["active_text"] == d1["active_text"]

    client.cookies.clear()
    client.cookies.set("auth_token", kam_tok)
    kam_notice = client.get("/api/settings/not-submitted-notice").json()
    assert kam_notice["enabled"] is False
    assert kam_notice["active_text"] is None

    # Admin updates with custom line (auto-prefixes * if missing and replaces placeholders)
    client.cookies.clear()
    client.cookies.set("auth_token", admin_tok)
    r_custom = client.put(
        "/api/settings/not-submitted-notice",
        json={
            "enabled": True,
            "count": 1,
            "acv_amount": 450000.0,
            "custom_text": "Actual Not Submitted offline: {deals} totaling {amount} (SFDC sync pending).",
        },
    )
    assert r_custom.status_code == 200
    assert r_custom.json()["active_text"] == "* Actual Not Submitted offline: 1 deal totaling $450.00K (SFDC sync pending)."

    # Admin disables notice -> active_text becomes None cleanly
    r_disable = client.put(
        "/api/settings/not-submitted-notice",
        json={"enabled": False, "count": 1, "acv_amount": 450000.0, "custom_text": ""},
    )
    assert r_disable.status_code == 200
    assert r_disable.json()["enabled"] is False
    assert r_disable.json()["active_text"] is None

    # Audit log captures enabled -> updated -> disabled sequence cleanly
    r_logs = client.get("/api/settings/not-submitted-notice/logs")
    assert r_logs.status_code == 200
    logs = r_logs.json()["logs"]
    assert len(logs) >= 3
    actions = [entry["action"] for entry in logs[:3]]
    assert actions == ["disabled", "updated", "enabled"]
    assert logs[0]["actor_email"] == "portal.admin@example.com"


def test_notice_renders_in_pptx_and_excel_exports_and_clears_when_disabled(notice_test_env):
    client = TestClient(app)
    client.headers.pop("Authorization", None)
    admin_tok = sign_session_token(notice_test_env["admin"])
    snap_id = notice_test_env["snap"].id
    client.cookies.clear()
    client.cookies.set("auth_token", admin_tok)

    # 1. Enable notice
    r_enable = client.put(
        "/api/settings/not-submitted-notice",
        json={"enabled": True, "count": 18, "acv_amount": 3250000.0, "custom_text": ""},
    )
    assert r_enable.status_code == 200
    expected_note = r_enable.json()["active_text"]
    assert expected_note.startswith("*")

    # 2. Verify Excel Sheet 2 & Sheet 3 contain the notice
    r_xl = client.get(f"/api/export/excel?snapshot_id={snap_id}&scope=renewals&period=current_quarter")
    assert r_xl.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(r_xl.content))
    ws2 = wb["Approval Status Summary"]
    ws3 = wb["Approval Status BU Summary"]
    ws2_texts = [str(cell.value) for row in ws2.iter_rows() for cell in row if cell.value is not None]
    ws3_texts = [str(cell.value) for row in ws3.iter_rows() for cell in row if cell.value is not None]
    assert expected_note in ws2_texts
    assert expected_note in ws3_texts

    # 3. Verify PPTX Slide 3 (Opportunity Approval Status) & Slide 15 (Business Unit – ...) contain the notice
    r_ppt = client.get(f"/api/export/pptx?snapshot_id={snap_id}&scope=renewals&period=current_quarter")
    assert r_ppt.status_code == 200
    prs = Presentation(io.BytesIO(r_ppt.content))
    slide_texts_approval = []
    slide_texts_bu = []
    for slide in prs.slides:
        all_t = "\n".join(sh.text_frame.text for sh in slide.shapes if sh.has_text_frame)
        if "Opportunity Approval" in all_t:
            slide_texts_approval.append(all_t)
        if "Business Unit –" in all_t or "Business Unit -" in all_t:
            slide_texts_bu.append(all_t)
    assert any(expected_note in txt for txt in slide_texts_approval)
    assert any(expected_note in txt for txt in slide_texts_bu)

    # 4. Disable notice and confirm export cache invalidated cleanly (no notice in subsequent exports)
    r_disable = client.put(
        "/api/settings/not-submitted-notice",
        json={"enabled": False, "count": 18, "acv_amount": 3250000.0, "custom_text": ""},
    )
    assert r_disable.status_code == 200

    r_xl2 = client.get(f"/api/export/excel?snapshot_id={snap_id}&scope=renewals&period=current_quarter")
    assert r_xl2.status_code == 200
    wb2 = openpyxl.load_workbook(io.BytesIO(r_xl2.content))
    ws2_texts2 = [str(cell.value) for row in wb2["Approval Status Summary"].iter_rows() for cell in row if cell.value is not None]
    assert expected_note not in ws2_texts2

    r_ppt2 = client.get(f"/api/export/pptx?snapshot_id={snap_id}&scope=renewals&period=current_quarter")
    assert r_ppt2.status_code == 200
    prs2 = Presentation(io.BytesIO(r_ppt2.content))
    all_prs2_text = "\n".join(
        sh.text_frame.text for sl in prs2.slides for sh in sl.shapes if sh.has_text_frame
    )
    assert expected_note not in all_prs2_text
