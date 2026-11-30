import io
import zipfile
from datetime import date
import pytest


@pytest.fixture(scope="module")
def client_and_db(tmp_path_factory):
    import pathlib
    import shutil
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from backend.database import get_db
    from backend.main import app
    from backend.models.snapshot import UploadSnapshot
    from backend.services.context import sign_admin_token

    root_db = pathlib.Path("renewals.db")
    if root_db.exists() and tmp_path_factory:
        db_path = tmp_path_factory.mktemp("db") / "test_redesign.db"
        shutil.copy(root_db, db_path)
        engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
        Session = sessionmaker(bind=engine)
        s = Session()
        s.query(UploadSnapshot).update({"is_active_today": False})
        s.query(UploadSnapshot).filter(UploadSnapshot.snapshot_date == date(2026, 10, 7)).update({"is_active_today": True})
        s.commit()
        s.close()
    else:
        from backend.tests.test_db_helper import get_test_engine_and_session
        engine, Session = get_test_engine_and_session("test_redesign", tmp_path_factory)

    def override_db():
        db = Session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_db
    token = sign_admin_token()
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
        yield client, headers

    app.dependency_overrides.clear()
    engine.dispose()


def test_overview_regional_breakdown_includes_approval_acv_totals(client_and_db):
    client, headers = client_and_db
    ov_res = client.get("/api/v2/overview/summary", headers=headers)
    assert ov_res.status_code == 200
    ov_total = ov_res.json()["total"]

    res = client.get("/api/v2/overview/regional-breakdown", headers=headers)
    assert res.status_code == 200
    data = res.json()
    rows = data.get("proposal_confirmation", [])
    totals = data.get("proposal_confirmation_totals", {})
    assert "approved_acv" in totals
    assert "pending_acv" in totals
    assert "blank_acv" in totals
    assert abs(totals["total_acv"] - sum(r["total_acv"] for r in rows)) < 0.05
    assert abs(totals["total_acv"] - ov_total["acv"]) < 0.05
    total_row_deals = sum(r["approved_count"] + r["pending_count"] + r["blank_count"] for r in rows)
    assert total_row_deals == (totals["approved_count"] + totals["pending_count"] + totals["blank_count"])
    assert total_row_deals == ov_total["count"]
    assert abs(totals["approved_acv"] - sum(r["approved_acv"] for r in rows)) < 0.05
    assert abs(totals["pending_acv"] - sum(r["pending_acv"] for r in rows)) < 0.05
    assert abs(totals["blank_acv"] - sum(r["blank_acv"] for r in rows)) < 0.05

    reg_res = client.get("/api/v2/regions/summary", headers=headers)
    assert reg_res.status_code == 200
    reg_data = reg_res.json()
    reg_rows = reg_data.get("regions", [])
    reg_total = reg_data.get("total", {})
    assert abs(sum(r["acv"] for r in reg_rows) - reg_total["acv"]) < 0.05
    assert abs(reg_total["acv"] - ov_total["acv"]) < 0.05


def test_delayed_by_period_and_slippage_region_and_quarters(client_and_db):
    client, headers = client_and_db
    res = client.get("/api/v2/delayed/summary", headers=headers)
    assert res.status_code == 200
    d = res.json()

    del_tot = d["delayed_renewals"]["total"]
    by_period = d.get("by_period", [])
    assert sum(p["count"] for p in by_period) == del_tot["count"]
    assert abs(sum(p["acv"] for p in by_period) - del_tot["acv"]) < 0.05
    if by_period:
        first_p = by_period[0]
        drill = client.get(f"/api/v2/delayed/deals?kind=delayed_total&start_period={first_p['period']}", headers=headers)
        assert drill.status_code == 200
        assert drill.json()["count"] == first_p["count"]
        assert abs(drill.json()["acv"] - first_p["acv"]) < 0.05

    slip = d["slippage"]
    slip_tot = slip["total"]
    slip_regions = slip.get("by_region", [])
    assert sum(r["count"] for r in slip_regions) == slip_tot["count"]
    assert abs(sum(r["acv"] for r in slip_regions) - slip_tot["acv"]) < 0.05

    for sf in slip.get("slipped_from", []):
        qs = sf.get("quarters", [])
        assert all((q["count"] > 0 or q["acv"] != 0) for q in qs)
        if qs:
            assert sum(q["count"] for q in qs) == sf["count"]
            assert abs(sum(q["acv"] for q in qs) - sf["acv"]) < 0.05
            q0 = qs[0]
            qd = client.get(
                f"/api/v2/delayed/deals?kind=slipped_from_year&start_year={sf['start_year']}&start_quarter={q0['quarter']}",
                headers=headers,
            )
            assert qd.status_code == 200
            assert qd.json()["count"] == q0["count"]


def test_all_four_export_menu_endpoints(client_and_db):
    client, headers = client_and_db
    for fmt, scope in [("pptx", "renewals"), ("pptx", "full"), ("xlsx", "renewals"), ("xlsx", "full")]:
        endpoint = "/api/export/pptx" if fmt == "pptx" else "/api/export/excel"
        r = client.get(f"{endpoint}?scope={scope}", headers=headers)
        assert r.status_code == 200, f"{fmt}/{scope} failed: {r.text}"
        assert len(r.content) > 1000
        with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
            names = zf.namelist()
            if fmt == "pptx":
                assert any(n.startswith("ppt/slides/slide") for n in names)
            else:
                assert any(n.startswith("xl/worksheets/sheet") for n in names)

