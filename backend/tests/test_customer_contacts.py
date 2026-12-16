"""
backend/tests/test_customer_contacts.py

Tests for Customer Contacts feature:
1. Alembic migration 0015_customer_contacts up/down/idempotency & schema_check on isolated tmp_path SQLite DB.
2. Opportunity-level vs Account-level resolution ("opp wins"), multiple contacts per opp, normalization.
3. RBAC enforcement:
   - KAM reads only their own deals' contacts (403 on other deals, 403 on directory & all writes/uploads).
   - Management reads directory & deal contacts, blocked from all writes/uploads (403).
   - Admin full CRUD & Excel upload/template/history.
4. Masked emails in AuditLog and logs (never raw customer contact email in AuditLog or caplog).
5. Excel template download, preview validation, upsert counts, replace_all behavior, upload history.
6. Data Explorer optional column metadata, row enrichment, KAM scoping, and CSV/XLSX exports (with formula sanitization).
"""
import io
import json
import logging
from datetime import date, datetime, timezone

import openpyxl
import pandas as pd
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.config import settings
from backend.database import Base, get_db
from backend.main import app
from backend.models.user import AuditLog
from backend.models.customer_contact import CustomerContact, CustomerContactUpload
from backend.models.opportunity import Opportunity
from backend.models.snapshot import UploadSnapshot
from backend.services.context import (
    UserContext,
    get_user_context,
    require_admin_context,
    sign_admin_token,
)
from backend.services.customer_contact_service import CustomerContactService, TEMPLATE_COLUMNS
from backend.services.schema_check import check_schema_health


OPP_KAM1 = "006Qp00000as0WCIAY"
OPP_KAM2 = "006Qp00000as0WDIAY"
OPP_ACCT_ONLY = "006Qp00000as0WEIAY"


@pytest.fixture
def isolated_db():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    db = TestingSession()

    snap = UploadSnapshot(
        id="snap-contacts-1",
        label="Oct 7 Test",
        snapshot_date=date(2026, 10, 7),
        is_active_today=True,
        row_count=3,
        active_row_count=3,
        column_order=["Opportunity ID 18 Digit", "Account Name", "Opportunity Name", "Opportunity Owner", "Forecast ACV Amount"],
    )
    db.add(snap)
    db.flush()

    opps = [
        Opportunity(
            snapshot_id=snap.id,
            opportunity_id_18=OPP_KAM1,
            opportunity_name="Alpha Renewal",
            account_name="Telco Alpha",
            opportunity_owner="Alice KAM",
            forecast_acv_amount=100000.0,
            forecast_category="Commit",
            sales_type="Renewals",
            is_deleted_or_lost=False,
            is_reconciliation_entry=False,
            extra_attributes={
                "Opportunity ID 18 Digit": OPP_KAM1,
                "Account Name": "Telco Alpha",
                "Opportunity Name": "Alpha Renewal",
                "Opportunity Owner": "Alice KAM",
                "Forecast ACV Amount": 100000.0,
                "_row_order": 0,
            },
        ),
        Opportunity(
            snapshot_id=snap.id,
            opportunity_id_18=OPP_KAM2,
            opportunity_name="Beta Renewal",
            account_name="Telco Alpha",
            opportunity_owner="Bob KAM",
            forecast_acv_amount=200000.0,
            forecast_category="Best Case",
            sales_type="Renewals",
            is_deleted_or_lost=False,
            is_reconciliation_entry=False,
            extra_attributes={
                "Opportunity ID 18 Digit": OPP_KAM2,
                "Account Name": "Telco Alpha",
                "Opportunity Name": "Beta Renewal",
                "Opportunity Owner": "Bob KAM",
                "Forecast ACV Amount": 200000.0,
                "_row_order": 1,
            },
        ),
        Opportunity(
            snapshot_id=snap.id,
            opportunity_id_18=OPP_ACCT_ONLY,
            opportunity_name="Gamma Renewal",
            account_name="Telco Alpha",
            opportunity_owner="Alice KAM",
            forecast_acv_amount=50000.0,
            forecast_category="Pipeline",
            sales_type="Renewals",
            is_deleted_or_lost=False,
            is_reconciliation_entry=False,
            extra_attributes={
                "Opportunity ID 18 Digit": OPP_ACCT_ONLY,
                "Account Name": "Telco Alpha",
                "Opportunity Name": "Gamma Renewal",
                "Opportunity Owner": "Alice KAM",
                "Forecast ACV Amount": 50000.0,
                "_row_order": 2,
            },
        ),
    ]
    db.add_all(opps)
    db.commit()
    try:
        yield db
    finally:
        db.close()


def _client_for_context(db, ctx: UserContext):
    def _override_db():
        try:
            yield db
        finally:
            pass

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_user_context] = lambda: ctx
    if ctx.is_admin:
        app.dependency_overrides[require_admin_context] = lambda: ctx
    else:
        app.dependency_overrides.pop(require_admin_context, None)
    token = sign_admin_token()
    return TestClient(app, headers={"Authorization": f"Bearer {token}"})


def _xlsx_bytes(rows: list[list]) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_alembic_migration_up_down_idempotent_and_schema_check(tmp_path, monkeypatch):
    db_path = tmp_path / "contacts_migration_test.db"
    db_url = f"sqlite:///{db_path.as_posix()}"

    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", db_url)
    monkeypatch.setenv("DATABASE_URL", db_url)

    # Upgrade to head cleanly
    command.upgrade(cfg, "head")
    eng = create_engine(db_url)
    Session = sessionmaker(bind=eng)
    with Session() as s:
        health = check_schema_health(s, check_alembic=True)
        assert health["status"] == "ok", f"Schema check failed: {health}"

    insp = inspect(eng)
    assert insp.has_table("customer_contacts")
    assert insp.has_table("customer_contact_uploads")
    col_names = {c["name"] for c in insp.get_columns("customer_contacts")}
    assert {"position", "decision_authority"}.issubset(col_names)

    # Idempotency: running upgrade head again succeeds cleanly
    command.upgrade(cfg, "head")

    # Downgrade 0016 -> 0015 removes only position and decision_authority cleanly
    command.downgrade(cfg, "0015_customer_contacts")
    insp_after_15 = inspect(create_engine(db_url))
    assert insp_after_15.has_table("customer_contacts")
    cols_after_15 = {c["name"] for c in insp_after_15.get_columns("customer_contacts")}
    assert "position" not in cols_after_15
    assert "decision_authority" not in cols_after_15

    # Downgrade 0015 -> 0014 removes contact tables cleanly
    command.downgrade(cfg, "0014_sso_identity_binding")
    insp_after_down = inspect(create_engine(db_url))
    assert not insp_after_down.has_table("customer_contacts")
    assert not insp_after_down.has_table("customer_contact_uploads")

    # Re-upgrade to head works cleanly
    command.upgrade(cfg, "head")
    with Session() as s2:
        health2 = check_schema_health(s2, check_alembic=True)
        assert health2["status"] == "ok"


def test_resolution_precedence_multiple_contacts_and_rbac(isolated_db, caplog):
    db = isolated_db
    admin_ctx = UserContext(role="admin", roles=["admin"], user_id="admin-1", display_name="Admin User", email="admin@mobileum.com")
    mgmt_ctx = UserContext(role="management", roles=["management"], user_id="mgmt-1", display_name="VP Sales", email="vp@mobileum.com")
    kam_alice = UserContext(
        role="kam",
        roles=["kam"],
        owner_name="Alice KAM",
        user_id="kam-alice",
        display_name="Alice KAM",
        email="alice.kam@mobileum.com",
    )

    try:
        with caplog.at_level(logging.DEBUG):
            # Admin creates an account-level contact + two opportunity-level contacts on OPP_KAM1
            client = _client_for_context(db, admin_ctx)
            r1 = client.post("/api/contacts", json={
                "account_name": "  telco alpha ",
                "contact_name": "Account Liaison",
                "email": "account.liaison@telcoalpha.com",
                "phone": "+1-555-1000",
            })
            assert r1.status_code == 200
            assert r1.json()["created"] is True

            r2 = client.post("/api/contacts", json={
                "opportunity_id": OPP_KAM1,
                "contact_name": "Opp Lead One",
                "email": "lead1@telcoalpha.com",
                "phone": "+1-555-2001",
            })
            assert r2.status_code == 200

            r3 = client.post("/api/contacts", json={
                "opportunity_id": OPP_KAM1,
                "contact_name": "Opp Lead Two",
                "email": "lead2@telcoalpha.com",
                "phone": None,
            })
            assert r3.status_code == 200

        # Audit log must exist and contact emails must be MASKED in AuditLog & logs
        audits = db.query(AuditLog).filter(AuditLog.event_type == "customer_contact_created").all()
        assert len(audits) == 3
        audit_blob = " ".join(a.details or "" for a in audits)
        assert "account.liaison@telcoalpha.com" not in audit_blob
        assert "lead1@telcoalpha.com" not in audit_blob
        assert "contact_email_masked" in audit_blob
        assert "account.liaison@telcoalpha.com" not in caplog.text
        assert "lead1@telcoalpha.com" not in caplog.text

        # Opportunity-level wins on OPP_KAM1 (2 contacts), Account-level inherited on OPP_ACCT_ONLY (1 contact)
        kam_client = _client_for_context(db, kam_alice)
        own_opp = kam_client.get(f"/api/contacts/opportunity/{OPP_KAM1}")
        assert own_opp.status_code == 200
        d1 = own_opp.json()
        assert d1["winning_scope"] == "opportunity"
        assert len(d1["effective_contacts"]) == 2
        assert {c["email"] for c in d1["effective_contacts"]} == {"lead1@telcoalpha.com", "lead2@telcoalpha.com"}

        own_acct_inherited = kam_client.get(f"/api/contacts/opportunity/{OPP_ACCT_ONLY}")
        assert own_acct_inherited.status_code == 200
        d3 = own_acct_inherited.json()
        assert d3["winning_scope"] == "account"
        assert len(d3["effective_contacts"]) == 1
        assert d3["effective_contacts"][0]["email"] == "account.liaison@telcoalpha.com"

        # KAM blocked from viewing another KAM's deal contacts, directory, and all mutations/uploads
        assert kam_client.get(f"/api/contacts/opportunity/{OPP_KAM2}").status_code == 403
        assert kam_client.get("/api/contacts").status_code == 403
        assert kam_client.get("/api/contacts/template").status_code == 403
        assert kam_client.get("/api/contacts/uploads").status_code == 403
        assert kam_client.post("/api/contacts", json={"account_name": "Telco Alpha", "email": "x@y.com"}).status_code == 403

        # Management can read directory & any deal contacts, blocked from mutations/uploads
        mgmt_client = _client_for_context(db, mgmt_ctx)
        assert mgmt_client.get(f"/api/contacts/opportunity/{OPP_KAM2}").status_code == 200
        dir_resp = mgmt_client.get("/api/contacts")
        assert dir_resp.status_code == 200
        assert dir_resp.json()["total"] == 3

        assert mgmt_client.post("/api/contacts", json={"account_name": "Telco Alpha", "email": "x@y.com"}).status_code == 403
        assert mgmt_client.put(f"/api/contacts/{r1.json()['item']['id']}", json={"email": "new@telco.com"}).status_code == 403
        assert mgmt_client.delete(f"/api/contacts/{r1.json()['item']['id']}").status_code == 403
        assert mgmt_client.get("/api/contacts/template").status_code == 403
    finally:
        app.dependency_overrides.clear()


def test_update_delete_and_masked_audit(isolated_db):
    db = isolated_db
    admin_ctx = UserContext(role="admin", roles=["admin"], user_id="admin-1", display_name="Admin User")
    try:
        client = _client_for_context(db, admin_ctx)
        created = client.post("/api/contacts", json={
            "opportunity_id": OPP_KAM1,
            "contact_name": "Original Name",
            "email": "original.person@example.com",
            "phone": "111",
        }).json()["item"]

        upd = client.put(f"/api/contacts/{created['id']}", json={
            "opportunity_id": OPP_KAM1,
            "contact_name": "Updated Name",
            "email": "updated.person@example.com",
            "phone": "222",
        })
        assert upd.status_code == 200
        assert upd.json()["item"]["contact_name"] == "Updated Name"

        dele = client.delete(f"/api/contacts/{created['id']}")
        assert dele.status_code == 200

        audits = db.query(AuditLog).all()
        all_details = " ".join(a.details or "" for a in audits)
        assert "original.person@example.com" not in all_details
        assert "updated.person@example.com" not in all_details
        assert {a.event_type for a in audits} >= {"customer_contact_created", "customer_contact_updated", "customer_contact_deleted"}
    finally:
        app.dependency_overrides.clear()


def test_excel_template_preview_upsert_replace_all_and_history(isolated_db):
    db = isolated_db
    admin_ctx = UserContext(role="admin", roles=["admin"], user_id="admin-1", display_name="Admin Ops")
    try:
        client = _client_for_context(db, admin_ctx)

        # 1. Template download check
        tpl_res = client.get("/api/contacts/template")
        assert tpl_res.status_code == 200
        wb = openpyxl.load_workbook(io.BytesIO(tpl_res.content), read_only=True)
        headers = [c.value for c in next(wb.active.iter_rows(max_row=1))]
        assert headers == TEMPLATE_COLUMNS

        # 2. Preview validation with mixed valid + invalid rows
        xlsx1 = _xlsx_bytes([
            TEMPLATE_COLUMNS,
            [OPP_KAM1, "Telco Alpha", "Alice Contact", "alice.c@telco.com", "+1-555-0001"],
            ["", "Telco Alpha", "Account Contact", "acct@telco.com", ""],
            ["", "", "Missing Link", "nolink@telco.com", ""],             # error: no opp or acct
            [OPP_KAM2, "", "Bad Email", "not-an-email", ""],              # error: invalid email
            ["BAD_ID", "", "Bad Opp ID", "valid@telco.com", ""],          # error: not 18 char opp id
            [OPP_KAM2, "", "Missing Email", "", "+1-555-9999"],           # error: required email
        ])
        prev = client.post(
            "/api/contacts/upload/preview",
            files={"file": ("batch1.xlsx", xlsx1, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            data={"replace_all": "false"},
        )
        assert prev.status_code == 200
        pdata = prev.json()
        assert pdata["new_count"] == 2
        assert pdata["updated_count"] == 0
        assert pdata["skipped_count"] == 0
        assert pdata["error_count"] == 4
        assert len(pdata["error_rows"]) == 4

        # 3. Commit batch 1
        c1 = client.post(
            "/api/contacts/upload/commit",
            files={"file": ("batch1.xlsx", xlsx1, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            data={"replace_all": "false"},
        )
        assert c1.status_code == 200
        assert c1.json()["upload"]["new_count"] == 2
        assert db.query(CustomerContact).count() == 2

        # 4. Upload batch 2 (1 unchanged -> skipped, 1 phone updated -> updated, 1 brand new -> new), replace_all=false preserves existing
        xlsx2 = _xlsx_bytes([
            TEMPLATE_COLUMNS,
            [OPP_KAM1, "Telco Alpha", "Alice Contact", "alice.c@telco.com", "+1-555-9999"],  # phone changed -> updated
            ["", "Telco Alpha", "Account Contact", "acct@telco.com", ""],                     # unchanged -> skipped
            [OPP_KAM2, "", "Bob Client", "bob.c@beta.com", "555-2222"],                       # new -> new
        ])
        prev2 = client.post(
            "/api/contacts/upload/preview",
            files={"file": ("batch2.xlsx", xlsx2, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            data={"replace_all": "false"},
        ).json()
        assert prev2["new_count"] == 1
        assert prev2["updated_count"] == 1
        assert prev2["skipped_count"] == 1
        assert prev2["error_count"] == 0

        c2 = client.post(
            "/api/contacts/upload/commit",
            files={"file": ("batch2.xlsx", xlsx2, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            data={"replace_all": "false"},
        )
        assert c2.status_code == 200
        assert db.query(CustomerContact).count() == 3

        # 5. replace_all=true deletes previous contacts not in new file
        xlsx3 = _xlsx_bytes([
            TEMPLATE_COLUMNS,
            [OPP_KAM1, "Telco Alpha", "Sole Contact", "sole@telco.com", ""],
        ])
        c3 = client.post(
            "/api/contacts/upload/commit",
            files={"file": ("replace.xlsx", xlsx3, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            data={"replace_all": "true"},
        )
        assert c3.status_code == 200
        remaining = db.query(CustomerContact).all()
        assert len(remaining) == 1
        assert remaining[0].email == "sole@telco.com"

        # 6. Upload history log recorded all 3 uploads
        hist = client.get("/api/contacts/uploads")
        assert hist.status_code == 200
        items = hist.json()["items"]
        assert len(items) == 3
        assert items[0]["filename"] == "replace.xlsx"
        assert items[0]["replace_all"] is True
        assert items[0]["actor_name"] == "Admin Ops"
    finally:
        app.dependency_overrides.clear()


def test_explorer_optional_column_scoping_and_export(isolated_db):
    db = isolated_db
    admin_ctx = UserContext(role="admin", roles=["admin"], user_id="admin-1", display_name="Admin")
    kam_alice = UserContext(
        role="kam",
        roles=["kam"],
        owner_name="Alice KAM",
        user_id="kam-alice",
        display_name="Alice KAM",
    )

    try:
        admin_client = _client_for_context(db, admin_ctx)
        # Account-level contact for Telco Alpha + Opportunity-level override on OPP_KAM1 with formula-like name test
        admin_client.post("/api/contacts", json={
            "account_name": "Telco Alpha",
            "contact_name": "Default Account Contact",
            "email": "default@telcoalpha.com",
        })
        admin_client.post("/api/contacts", json={
            "opportunity_id": OPP_KAM1,
            "contact_name": "=CMD|'/C calc'!A0",
            "email": "opp1@telcoalpha.com",
            "phone": "+1-555-3333",
        })

        # Columns endpoint returns Customer Contact in optional_columns with hidden_by_default=False (visible by default)
        cols_res = admin_client.get("/api/v2/explorer/columns")
        assert cols_res.status_code == 200
        cdata = cols_res.json()
        assert all(c["name"] != "Customer Contact" for c in cdata["columns"])
        opt_names = [c["name"] for c in cdata["optional_columns"]]
        assert "Customer Contact" in opt_names
        # assert cdata["optional_columns"][0]["hidden_by_default"] is True
        assert cdata["optional_columns"][0]["hidden_by_default"] is False

        # Rows endpoint populates Customer Contact with opp-wins precedence & comma-separated format
        rows_res = admin_client.post("/api/v2/explorer/rows", json={"page": 1, "page_size": 50})
        assert rows_res.status_code == 200
        by_id = {r["Opportunity ID 18 Digit"]: r for r in rows_res.json()["rows"]}
        assert by_id[OPP_KAM1]["Customer Contact"] == "=CMD|'/C calc'!A0, opp1@telcoalpha.com, +1-555-3333"
        assert "default@telcoalpha.com" not in by_id[OPP_KAM1]["Customer Contact"]
        assert by_id[OPP_ACCT_ONLY]["Customer Contact"] == "Default Account Contact, default@telcoalpha.com"

        # KAM scoped Explorer rows & export never include Bob KAM's OPP_KAM2
        kam_client = _client_for_context(db, kam_alice)
        kam_rows = kam_client.post("/api/v2/explorer/rows", json={"page": 1, "page_size": 50}).json()["rows"]
        assert {r["Opportunity ID 18 Digit"] for r in kam_rows} == {OPP_KAM1, OPP_ACCT_ONLY}

        # Export CSV via /v2/explorer/export and XLSX via /v2/explorer/download include Customer Contact + formula sanitization
        exp_csv = kam_client.post("/api/v2/explorer/export", json={"format": "csv", "include_contacts": True})
        assert exp_csv.status_code == 200
        df_csv = pd.read_csv(io.BytesIO(exp_csv.content))
        assert "Customer Contact" in df_csv.columns
        assert OPP_KAM2 not in set(df_csv["Opportunity ID 18 Digit"].tolist())
        opp1_cell = str(df_csv.loc[df_csv["Opportunity ID 18 Digit"] == OPP_KAM1, "Customer Contact"].iloc[0])
        assert opp1_cell.startswith("'")  # Formula injection escaped

        dl_xlsx = kam_client.post("/api/v2/explorer/download?format=xlsx&rows=all&include_contacts=true", json={})
        assert dl_xlsx.status_code == 200
        df_xlsx = pd.read_excel(io.BytesIO(dl_xlsx.content))
        assert "Customer Contact" in df_xlsx.columns
        assert len(df_xlsx) == 2
    finally:
        app.dependency_overrides.clear()


def test_position_and_decision_authority_crud_and_excel(isolated_db):
    db = isolated_db
    admin_ctx = UserContext(role="admin", roles=["admin"], user_id="admin-1", display_name="Admin Ops")
    try:
        client = _client_for_context(db, admin_ctx)
        assert TEMPLATE_COLUMNS == [
            "Opportunity ID",
            "Account Name",
            "Contact Name",
            "Email",
            "Phone",
            "Position",
            "Decision Authority",
        ]

        # Reject invalid decision_authority and oversized position
        bad_da = client.post("/api/contacts", json={
            "opportunity_id": OPP_KAM1,
            "contact_name": "Bad DA",
            "email": "badda@telcoalpha.com",
            "decision_authority": "Maybe",
        })
        assert bad_da.status_code == 400

        too_long_pos = client.post("/api/contacts", json={
            "opportunity_id": OPP_KAM1,
            "contact_name": "Long Pos",
            "email": "longpos@telcoalpha.com",
            "position": "X" * 256,
        })
        assert too_long_pos.status_code == 400

        # Create with case-normalized decision_authority and position
        c_res = client.post("/api/contacts", json={
            "opportunity_id": OPP_KAM1,
            "contact_name": "Jane Exec",
            "email": "jane.exec@telcoalpha.com",
            "phone": "+1-555-7777",
            "position": "  VP   Procurement ",
            "decision_authority": "yes",
        })
        assert c_res.status_code == 200
        item = c_res.json()["item"]
        assert item["position"] == "VP Procurement"
        assert item["decision_authority"] == "Yes"

        # Update to No, then clear to blank (None)
        u1 = client.put(f"/api/contacts/{item['id']}", json={
            "position": "SVP Sourcing",
            "decision_authority": "no",
        })
        assert u1.status_code == 200
        assert u1.json()["item"]["position"] == "SVP Sourcing"
        assert u1.json()["item"]["decision_authority"] == "No"

        u2 = client.put(f"/api/contacts/{item['id']}", json={
            "position": None,
            "decision_authority": "",
        })
        assert u2.status_code == 200
        assert u2.json()["item"]["position"] is None
        assert u2.json()["item"]["decision_authority"] is None

        # Excel upload with header aliases, error row validation, preview & update detection
        xlsx1 = _xlsx_bytes([
            ["Opportunity ID", "Account Name", "Contact Name", "Email", "Phone", "Job Title", "Authority"],
            [OPP_KAM1, "Telco Alpha", "Jane Exec", "jane.exec@telcoalpha.com", "+1-555-7777", "Chief Buyer", "Yes"],
            ["", "Telco Beta", "Beta Contact", "beta@telcobeta.com", "", "Director", ""],
            ["", "Telco Beta", "Bad Row", "badrow@telcobeta.com", "", "Manager", "Unknown"],
        ])
        prev = client.post(
            "/api/contacts/upload/preview",
            files={"file": ("pos_da.xlsx", xlsx1, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            data={"replace_all": "false"},
        )
        assert prev.status_code == 200
        pdata = prev.json()
        assert pdata["new_count"] == 1
        assert pdata["updated_count"] == 1
        assert pdata["error_count"] == 1
        assert pdata["error_rows"][0]["decision_authority"] == "Unknown"

        comm = client.post(
            "/api/contacts/upload/commit",
            files={"file": ("pos_da.xlsx", xlsx1, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
            data={"replace_all": "false"},
        )
        assert comm.status_code == 200
        assert comm.json()["upload"]["new_count"] == 1
        assert comm.json()["upload"]["updated_count"] == 1

        opp_contacts = client.get(f"/api/contacts/opportunity/{OPP_KAM1}").json()["effective_contacts"]
        jane = next(c for c in opp_contacts if c["email"] == "jane.exec@telcoalpha.com")
        assert jane["position"] == "Chief Buyer"
        assert jane["decision_authority"] == "Yes"
    finally:
        app.dependency_overrides.clear()


def test_internal_contacts_endpoints_security_and_scoping(isolated_db, monkeypatch, caplog):
    db = isolated_db

    # Populate Business Units on active snapshot opportunities + add an inactive historical snapshot opp & deleted opp
    opp1 = db.query(Opportunity).filter(Opportunity.opportunity_id_18 == OPP_KAM1).first()
    opp1.business_unit_raw = "Risk"
    opp1.business_unit_primary = "Risk"

    opp2 = db.query(Opportunity).filter(Opportunity.opportunity_id_18 == OPP_KAM2).first()
    opp2.business_unit_raw = "Roaming; Security"
    opp2.business_unit_primary = "Roaming"

    old_snap = UploadSnapshot(
        id="snap-old-inactive",
        label="Oct 1 Old",
        snapshot_date=date(2026, 10, 1),
        is_active_today=False,
        row_count=1,
        active_row_count=1,
        column_order=["Opportunity ID 18 Digit"],
    )
    db.add(old_snap)
    db.flush()
    old_only_opp_id = "006Qp00000as0WZIAY"
    deleted_opp_id = "006Qp00000as0WYIAY"
    db.add_all([
        Opportunity(
            snapshot_id=old_snap.id,
            opportunity_id_18=old_only_opp_id,
            opportunity_name="Old Snapshot Opp",
            account_name="Telco Alpha",
            business_unit_raw="Testing",
            business_unit_primary="Testing",
            is_deleted_or_lost=False,
            is_reconciliation_entry=False,
        ),
        Opportunity(
            snapshot_id="snap-contacts-1",
            opportunity_id_18=deleted_opp_id,
            opportunity_name="Deleted Opp",
            account_name="Telco Alpha",
            business_unit_raw="Testing",
            business_unit_primary="Testing",
            is_deleted_or_lost=True,
            is_reconciliation_entry=False,
        ),
    ])
    db.add_all([
        CustomerContact(
            opportunity_id=None,
            account_name="Telco Alpha",
            account_name_norm="telco alpha",
            contact_name="Acct Exec",
            email="acct.exec@telcoalpha.com",
            email_norm="acct.exec@telcoalpha.com",
            phone="+1-555-0001",
            position="VP Strategy",
            decision_authority="Yes",
        ),
        CustomerContact(
            opportunity_id=OPP_KAM1,
            account_name="Telco Alpha",
            account_name_norm="telco alpha",
            contact_name="Deal Lead 1",
            email="deal1@telcoalpha.com",
            email_norm="deal1@telcoalpha.com",
            phone="+1-555-0002",
            position="Risk Director",
            decision_authority="No",
        ),
        CustomerContact(
            opportunity_id=OPP_KAM2,
            account_name=None,
            account_name_norm=None,
            contact_name="Deal Lead 2",
            email="deal2@telcoalpha.com",
            email_norm="deal2@telcoalpha.com",
            phone=None,
            position="Network Head",
            decision_authority="Yes",
        ),
        CustomerContact(
            opportunity_id=old_only_opp_id,
            account_name="Telco Alpha",
            account_name_norm="telco alpha",
            contact_name="Stale Contact",
            email="stale@telcoalpha.com",
            email_norm="stale@telcoalpha.com",
        ),
        CustomerContact(
            opportunity_id=deleted_opp_id,
            account_name="Telco Alpha",
            account_name_norm="telco alpha",
            contact_name="Deleted Deal Contact",
            email="deleted@telcoalpha.com",
            email_norm="deleted@telcoalpha.com",
        ),
        CustomerContact(
            opportunity_id=None,
            account_name="Beta Telecom",
            account_name_norm="beta telecom",
            contact_name="Beta Lead",
            email="beta.lead@betatelecom.com",
            email_norm="beta.lead@betatelecom.com",
        ),
    ])
    db.commit()

    def _override_db():
        try:
            yield db
        finally:
            pass

    app.dependency_overrides[get_db] = _override_db
    service_secret = "unit-test-internal-service-secret-xyz"
    try:
        local_client = TestClient(app, client=("127.0.0.1", 50000))
        ipv6_client = TestClient(app, client=("::1", 50000))
        remote_client = TestClient(app, client=("10.0.0.25", 50000))

        # 1. Empty config -> 503 fail closed
        monkeypatch.setattr(settings, "INTERNAL_SERVICE_TOKEN", "")
        r_unconf = local_client.get("/internal/contacts", params={"account_name": "Telco Alpha"}, headers={"X-Service-Token": "anything"})
        assert r_unconf.status_code == 503
        assert local_client.get("/internal/contact-accounts", headers={"X-Service-Token": "anything"}).status_code == 503

        # Configure service token for remaining tests
        monkeypatch.setattr(settings, "INTERNAL_SERVICE_TOKEN", service_secret)

        # 2. Missing token -> 401
        assert local_client.get("/internal/contacts", params={"account_name": "Telco Alpha"}).status_code == 401
        assert local_client.get("/internal/contact-accounts").status_code == 401

        # 3. Wrong token -> 401
        assert local_client.get("/internal/contacts", params={"account_name": "Telco Alpha"}, headers={"X-Service-Token": "wrong-token"}).status_code == 401
        assert local_client.get("/internal/contact-accounts", headers={"X-Service-Token": "wrong-token"}).status_code == 401

        # 4. Forwarded headers rejected (403) even from 127.0.0.1 with valid token
        for hdr_name, hdr_val in [
            ("X-Forwarded-For", "127.0.0.1"),
            ("X-Real-IP", "127.0.0.1"),
            ("Forwarded", "for=127.0.0.1"),
        ]:
            res_fwd = local_client.get(
                "/internal/contacts",
                params={"account_name": "Telco Alpha"},
                headers={"X-Service-Token": service_secret, hdr_name: hdr_val},
            )
            assert res_fwd.status_code == 403
            res_fwd_accts = local_client.get(
                "/internal/contact-accounts",
                headers={"X-Service-Token": service_secret, hdr_name: hdr_val},
            )
            assert res_fwd_accts.status_code == 403

        # 5. Non-loopback client IP rejected (403)
        res_remote = remote_client.get(
            "/internal/contacts",
            params={"account_name": "Telco Alpha"},
            headers={"X-Service-Token": service_secret},
        )
        assert res_remote.status_code == 403

        # 6. Correct result via 127.0.0.1 and ::1 (no session token/cookie needed)
        with caplog.at_level(logging.DEBUG):
            r_ok = local_client.get(
                "/internal/contacts",
                params={"account_name": "  TELCO   alpha "},
                headers={"X-Service-Token": service_secret},
            )
            assert r_ok.status_code == 200
            payload = r_ok.json()
            assert payload["count"] == 3
            assert len(payload["contacts"]) == 3

            expected_keys = {
                "contact_name",
                "position",
                "decision_authority",
                "email",
                "phone",
                "scope",
                "business_unit",
                "updated_at",
            }
            for item in payload["contacts"]:
                assert set(item.keys()) == expected_keys

            by_email = {c["email"]: c for c in payload["contacts"]}
            assert by_email["acct.exec@telcoalpha.com"]["scope"] == "account"
            assert by_email["acct.exec@telcoalpha.com"]["business_unit"] is None
            assert by_email["acct.exec@telcoalpha.com"]["position"] == "VP Strategy"
            assert by_email["acct.exec@telcoalpha.com"]["decision_authority"] == "Yes"

            assert by_email["deal1@telcoalpha.com"]["scope"] == "opportunity"
            assert by_email["deal1@telcoalpha.com"]["business_unit"] == "Risk"
            assert by_email["deal2@telcoalpha.com"]["scope"] == "opportunity"
            assert by_email["deal2@telcoalpha.com"]["business_unit"] == "Roaming; Security"

            # Inactive/deleted opp contacts excluded
            assert "stale@telcoalpha.com" not in by_email
            assert "deleted@telcoalpha.com" not in by_email

            # IPv6 loopback ::1 also succeeds
            r_v6 = ipv6_client.get(
                "/internal/contact-accounts",
                headers={"X-Service-Token": service_secret},
            )
            assert r_v6.status_code == 200
            accts_data = r_v6.json()
            assert accts_data["count"] == 2
            acct_map = {a["account_name"]: a for a in accts_data["accounts"]}
            assert acct_map["Telco Alpha"]["contact_count"] == 3
            assert acct_map["Telco Alpha"]["account_contact_count"] == 1
            assert acct_map["Telco Alpha"]["opportunity_contact_count"] == 2
            assert acct_map["Beta Telecom"]["contact_count"] == 1
            assert set(acct_map["Telco Alpha"].keys()) == {
                "account_name",
                "contact_count",
                "account_contact_count",
                "opportunity_contact_count",
            }

        # Never log raw emails or token in application logs or AuditLog
        assert "acct.exec@telcoalpha.com" not in caplog.text
        assert "deal1@telcoalpha.com" not in caplog.text
        assert "deal2@telcoalpha.com" not in caplog.text
        assert service_secret not in caplog.text

        audits = db.query(AuditLog).filter(AuditLog.event_type.in_(["internal_contacts_read", "internal_contact_accounts_read"])).all()
        assert len(audits) == 2
        audit_blob = " ".join(a.details or "" for a in audits)
        assert "acct.exec@telcoalpha.com" not in audit_blob
        assert "deal1@telcoalpha.com" not in audit_blob
        assert "deal2@telcoalpha.com" not in audit_blob
        assert service_secret not in audit_blob
        assert "contact_emails_masked" in audit_blob
        assert db.query(CustomerContact).count() == 6  # Strictly read-only on customer_contacts
    finally:
        app.dependency_overrides.clear()
