#!/usr/bin/env python3
"""
Click-through accuracy audit script:
Verifies that every clickable KPI, table cell, chart slice/bar, movement row,
and delta (vs yesterday / vs last week) across Overview, Business Units, Approvals,
Regions, Delayed, and Expiry returns a drawer count and ACV (or delta ACV sum)
that EXACTLY matches the displayed number across current_quarter, next_quarter,
and FY2026 for Management plus two KAM users.
"""
import os
import sys
from typing import Any, Optional

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from fastapi.testclient import TestClient
from backend.main import app
from backend.database import SessionLocal
from backend.models.snapshot import UploadSnapshot
from backend.models.user import User
from backend.config import settings
from backend.services.auth_service import ensure_default_accounts, sign_session_token


ACV_TOLERANCE = 0.05  # cent rounding tolerance


def make_client_for_user(user: Optional[User] = None, default_admin: bool = False) -> TestClient:
    c = TestClient(app)
    if default_admin or user is None:
        with SessionLocal() as db:
            accs = ensure_default_accounts(db)
            admin_user = accs.get("admin")
            email = admin_user.email if admin_user else (settings.OWNER_EMAIL or "admin")
        resp = c.post("/api/auth/login", json={"email": email, "password": settings.ADMIN_PASSWORD})
        assert resp.status_code == 200, f"Admin login failed: {resp.status_code} {resp.text}"
        tok = resp.cookies.get("auth_token") or resp.json().get("token")
    else:
        tok = sign_session_token(user)
    if tok:
        c.cookies.set("auth_token", tok)
        c.headers["Authorization"] = f"Bearer {tok}"
    return c


def check_match(
    failures: list[str],
    ctx_label: str,
    exp_count: Optional[int],
    exp_acv: Optional[float],
    resp_data: dict,
    is_delta: bool = False,
):
    deals = resp_data if isinstance(resp_data, list) else (resp_data.get("deals") or [])
    if isinstance(resp_data, list):
        act_count = len(deals)
        act_acv = round(sum(float(d.get("forecast_acv_amount") or d.get("acv") or 0.0) for d in deals), 2)
        act_delta_acv = None
    else:
        act_count = resp_data.get("count", len(deals))
        act_acv = round(float(resp_data.get("acv") or 0.0), 2)
        act_delta_acv = round(sum(float(d.get("delta_acv_change") or 0.0) for d in deals), 2) if deals else 0.0

    if not is_delta:
        if exp_count is not None and len(deals) != exp_count:
            failures.append(f"{ctx_label}: displayed count={exp_count}, drawer deals={len(deals)} (resp count={act_count})")
        if exp_acv is not None and abs(act_acv - float(exp_acv)) > ACV_TOLERANCE:
            failures.append(f"{ctx_label}: displayed acv={exp_acv:,.2f}, drawer acv={act_acv:,.2f}")
        row_sum = round(sum(float(d.get("forecast_acv_amount") or d.get("acv") or 0.0) for d in deals), 2)
        if exp_acv is not None and deals and abs(row_sum - float(exp_acv)) > ACV_TOLERANCE:
            failures.append(f"{ctx_label}: displayed acv={exp_acv:,.2f}, sum(deals.acv)={row_sum:,.2f}")
    else:
        if resp_data.get("no_baseline"):
            return
        if exp_count is not None and act_count != exp_count:
            failures.append(f"{ctx_label}: delta displayed count={exp_count}, drawer net count={act_count}")
        if exp_acv is not None and abs(act_acv - float(exp_acv)) > ACV_TOLERANCE:
            failures.append(f"{ctx_label}: delta displayed acv={exp_acv:,.2f}, drawer net acv={act_acv:,.2f}")
        if exp_acv is not None and act_delta_acv is not None and abs(act_delta_acv - float(exp_acv)) > ACV_TOLERANCE:
            failures.append(f"{ctx_label}: delta displayed acv={exp_acv:,.2f}, sum(delta_acv_change)={act_delta_acv:,.2f}")
        # Verify delta rows carry Change type / Old -> New when non-empty
        missing_meta = [
            d.get("opportunity_id_18")
            for d in deals
            if d.get("change_type") is None or d.get("delta_acv_change") is None
        ]
        if missing_meta:
            failures.append(f"{ctx_label}: {len(missing_meta)} delta deals missing change_type or delta_acv_change (e.g. {missing_meta[:3]})")


def audit_user_period(
    client: TestClient,
    user_label: str,
    snap_id: str,
    period: str,
    failures: list[str],
    checked: list[int],
    def_diffs: list[str],
):
    prefix = f"[{user_label} | {period}]"

    # 0. Filter options (verify combined BUs present for management)
    if user_label == "Management" and period == "current_quarter":
        f_resp = client.get(f"/api/v2/filters/options?as_of={snap_id}")
        assert f_resp.status_code == 200
        bu_keys = {b["key"] for b in f_resp.json().get("business_units", [])}
        for req_bu in ("Roaming", "Roaming; Security", "Risk; Roaming"):
            if req_bu not in bu_keys:
                failures.append(f"{prefix} Filter options missing combined BU '{req_bu}': got {sorted(bu_keys)}")
        checked[0] += 1

    # 1. Overview
    ov = client.get(f"/api/v2/overview/summary?as_of={snap_id}&period={period}").json()
    tot = ov["total"]
    d_ov = client.get("/api/v2/overview/deals", params={"as_of": snap_id, "period": period}).json()
    check_match(failures, f"{prefix} Overview Total", tot["count"], tot["acv"], d_ov)
    checked[0] += 1

    for dk, d_obj in [("delta_yesterday", tot.get("delta_yesterday")), ("delta_lastweek", tot.get("delta_lastweek"))]:
        if d_obj is not None:
            r = client.get("/api/v2/overview/deals", params={"as_of": snap_id, "period": period, "kind": dk}).json()
            check_match(failures, f"{prefix} Overview Total {dk}", d_obj["count"], d_obj["acv"], r, is_delta=True)
            checked[0] += 1

    for cat, c_obj in (ov.get("categories") or {}).items():
        r = client.get("/api/v2/overview/deals", params={"as_of": snap_id, "period": period, "category": cat}).json()
        check_match(failures, f"{prefix} Overview Cat {cat}", c_obj["count"], c_obj["acv"], r)
        checked[0] += 1
        for dk, d_obj in [("delta_yesterday", c_obj.get("delta_yesterday")), ("delta_lastweek", c_obj.get("delta_lastweek"))]:
            if d_obj is not None:
                dr = client.get("/api/v2/overview/deals", params={"as_of": snap_id, "period": period, "category": cat, "kind": dk}).json()
                check_match(failures, f"{prefix} Overview Cat {cat} {dk}", d_obj["count"], d_obj["acv"], dr, is_delta=True)
                checked[0] += 1

    for tile_key, tile_kind in [("proposal_pending", "proposal_pending"), ("jan1_renewals", "jan1_renewals")]:
        t_obj = ov.get(tile_key)
        if t_obj and t_obj.get("count") is not None:
            r = client.get("/api/v2/overview/deals", params={"as_of": snap_id, "period": period, "kind": tile_kind}).json()
            check_match(failures, f"{prefix} Overview {tile_key}", t_obj["count"], t_obj["acv"], r)
            checked[0] += 1
            for comp, fld in [("yesterday", "delta_yesterday"), ("last_week", "delta_lastweek")]:
                d_obj = t_obj.get(fld)
                if d_obj is not None:
                    dr = client.get("/api/v2/overview/deals", params={"as_of": snap_id, "period": period, "kind": tile_kind, "compare": comp}).json()
                    check_match(failures, f"{prefix} Overview {tile_key} {fld}", d_obj["count"], d_obj["acv"], dr, is_delta=True)
                    checked[0] += 1

    # 2. Business Units
    bu_sum = client.get(f"/api/v2/business-units/summary?as_of={snap_id}&period={period}").json()
    for row in bu_sum.get("rows") or []:
        bname = row["bu"]
        r = client.get("/api/v2/business-units/deals", params={"as_of": snap_id, "period": period, "bu": bname}).json()
        check_match(failures, f"{prefix} BU '{bname}' Total", row["count"], row["acv"], r)
        checked[0] += 1
        for dk, fld in [("delta_yesterday", "delta_yesterday"), ("delta_lastweek", "delta_lastweek")]:
            d_obj = row.get(fld)
            if d_obj is not None:
                dr = client.get("/api/v2/business-units/deals", params={"as_of": snap_id, "period": period, "bu": bname, "kind": dk}).json()
                check_match(failures, f"{prefix} BU '{bname}' {dk}", d_obj["count"], d_obj["acv"], dr, is_delta=True)
                checked[0] += 1
        for cat, cell in (row.get("cells") or {}).items():
            cr = client.get("/api/v2/business-units/deals", params={"as_of": snap_id, "period": period, "bu": bname, "category": cat}).json()
            check_match(failures, f"{prefix} BU '{bname}' x {cat}", cell["count"], cell["acv"], cr)
            checked[0] += 1
            for dk, fld in [("delta_yesterday", "delta_yesterday"), ("delta_lastweek", "delta_lastweek")]:
                d_obj = cell.get(fld)
                if d_obj is not None:
                    cdr = client.get("/api/v2/business-units/deals", params={"as_of": snap_id, "period": period, "bu": bname, "category": cat, "kind": dk}).json()
                    check_match(failures, f"{prefix} BU '{bname}' x {cat} {dk}", d_obj["count"], d_obj["acv"], cdr, is_delta=True)
                    checked[0] += 1

    # 3. Approvals (slices + movements + KPI deltas)
    ap = client.get(f"/api/v2/approvals/distribution?as_of={snap_id}&period={period}").json()
    for st_obj in ap.get("statuses") or []:
        st_name = st_obj["status"]
        r = client.get("/api/v2/approvals/deals", params={"as_of": snap_id, "period": period, "status": st_name}).json()
        check_match(failures, f"{prefix} Approvals status '{st_name}'", st_obj["count"], st_obj["acv"], r)
        checked[0] += 1
        for dk, fld in [("delta_yesterday", "delta_yesterday"), ("delta_lastweek", "delta_lastweek")]:
            d_obj = st_obj.get(fld)
            if d_obj is not None:
                dr = client.get("/api/v2/approvals/deals", params={"as_of": snap_id, "period": period, "status": st_name, "kind": dk}).json()
                check_match(failures, f"{prefix} Approvals status '{st_name}' {dk}", d_obj["count"], d_obj["acv"], dr, is_delta=True)
                checked[0] += 1
    for m_key, comp_param in [("movements_yesterday", "yesterday"), ("movements_lastweek", "last_week")]:
        moves = [m for m in (ap.get(m_key) or []) if m.get("from_status") != m.get("to_status")]
        for m in moves:
            ids_str = ",".join(m.get("deal_ids") or []) or "__NONE__"
            mr = client.get(
                "/api/v2/approvals/deals",
                params={"as_of": snap_id, "period": period, "deal_ids": ids_str, "kind": "approval_movement", "compare": comp_param},
            ).json()
            check_match(failures, f"{prefix} Approvals move {m_key} ({m.get('from_status')}->{m.get('to_status')})", m["count"], m["acv"], mr)
            checked[0] += 1
        for grp_name, pred in [
            ("newly_approved", lambda x: x.get("to_status") == "Approved"),
            ("newly_pending", lambda x: x.get("to_status") == "Pending Approval"),
            ("other", lambda x: x.get("to_status") not in ("Approved", "Pending Approval")),
        ]:
            grp_moves = [m for m in moves if pred(m)]
            exp_c = sum(m["count"] for m in grp_moves)
            exp_a = round(sum(m["acv"] for m in grp_moves), 2)
            ids_str = ",".join([oid for m in grp_moves for oid in (m.get("deal_ids") or [])]) or "__NONE__"
            gr = client.get(
                "/api/v2/approvals/deals",
                params={"as_of": snap_id, "period": period, "deal_ids": ids_str, "kind": "approval_movement", "compare": comp_param},
            ).json()
            check_match(failures, f"{prefix} Approvals group {grp_name} ({comp_param})", exp_c, exp_a, gr)
            checked[0] += 1

    # 4. Regions
    rg = client.get(f"/api/v2/regions/summary?as_of={snap_id}&period={period}").json()
    for reg in rg.get("regions") or []:
        rname = reg["region"]
        rr = client.get("/api/v2/regions/deals", params={"as_of": snap_id, "period": period, "region": rname}).json()
        check_match(failures, f"{prefix} Region '{rname}' Total", reg["count"], reg["acv"], rr)
        checked[0] += 1
        for dk, fld in [("delta_yesterday", "delta_yesterday"), ("delta_lastweek", "delta_lastweek")]:
            d_obj = reg.get(fld)
            if d_obj is not None:
                dr = client.get("/api/v2/regions/deals", params={"as_of": snap_id, "period": period, "region": rname, "kind": dk}).json()
                check_match(failures, f"{prefix} Region '{rname}' {dk}", d_obj["count"], d_obj["acv"], dr, is_delta=True)
                checked[0] += 1
        for cat, cell in (reg.get("cells") or {}).items():
            cr = client.get("/api/v2/regions/deals", params={"as_of": snap_id, "period": period, "region": rname, "category": cat}).json()
            check_match(failures, f"{prefix} Region '{rname}' x {cat}", cell["count"], cell["acv"], cr)
            checked[0] += 1
            for dk, fld in [("delta_yesterday", "delta_yesterday"), ("delta_lastweek", "delta_lastweek")]:
                d_obj = cell.get(fld)
                if d_obj is not None:
                    cdr = client.get("/api/v2/regions/deals", params={"as_of": snap_id, "period": period, "region": rname, "category": cat, "kind": dk}).json()
                    check_match(failures, f"{prefix} Region '{rname}' x {cat} {dk}", d_obj["count"], d_obj["acv"], cdr, is_delta=True)
                    checked[0] += 1

    # 5. Delayed, Slippage & Lost
    dl = client.get(f"/api/v2/delayed/summary?as_of={snap_id}&period={period}").json()
    is_fut = dl.get("is_future")
    if not is_fut:
        del_sec = dl.get("delayed_renewals") or {}
        for sub_k, api_k in [("total", "delayed_total"), ("overdue", "overdue"), ("ahead", "ahead")]:
            b = del_sec.get(sub_k) or {}
            br = client.get("/api/v2/delayed/deals", params={"as_of": snap_id, "period": period, "kind": api_k}).json()
            check_match(failures, f"{prefix} Delayed {sub_k}", b.get("count"), b.get("acv"), br)
            checked[0] += 1
            for comp_p, fld in [("yesterday", "delayed_vs_yesterday"), ("last_week", "delayed_vs_lastweek")]:
                d_obj = b.get(fld)
                if d_obj is not None:
                    dr = client.get("/api/v2/delayed/deals", params={"as_of": snap_id, "period": period, "kind": f"{api_k}_delta", "compare": comp_p}).json()
                    check_match(failures, f"{prefix} Delayed {sub_k} {fld}", d_obj["count"], d_obj["acv"], dr, is_delta=True)
                    checked[0] += 1

        slip_tot = (dl.get("slippage") or {}).get("total") or {}
        sr = client.get("/api/v2/delayed/deals", params={"as_of": snap_id, "period": period, "kind": "slippage"}).json()
        check_match(failures, f"{prefix} Slippage total", slip_tot.get("count"), slip_tot.get("acv"), sr)
        checked[0] += 1
        for comp_p, fld in [("yesterday", "delayed_vs_yesterday"), ("last_week", "delayed_vs_lastweek")]:
            d_obj = slip_tot.get(fld)
            if d_obj is not None:
                dr = client.get("/api/v2/delayed/deals", params={"as_of": snap_id, "period": period, "kind": "slippage_delta", "compare": comp_p}).json()
                check_match(failures, f"{prefix} Slippage {fld}", d_obj["count"], d_obj["acv"], dr, is_delta=True)
                checked[0] += 1

        lost_obj = dl.get("lost") or {}
        lr = client.get("/api/v2/delayed/deals", params={"as_of": snap_id, "period": period, "kind": "lost"}).json()
        check_match(failures, f"{prefix} Lost total", lost_obj.get("count"), lost_obj.get("acv"), lr)
        checked[0] += 1
        for comp_p, fld in [("yesterday", "delayed_vs_yesterday"), ("last_week", "delayed_vs_lastweek")]:
            d_obj = lost_obj.get(fld)
            if d_obj is not None:
                dr = client.get("/api/v2/delayed/deals", params={"as_of": snap_id, "period": period, "kind": "lost_delta", "compare": comp_p}).json()
                check_match(failures, f"{prefix} Lost {fld}", d_obj["count"], d_obj["acv"], dr, is_delta=True)
                checked[0] += 1

    # 6. Expiry (fiscal & service_expiry)
    for p_mode in ("fiscal", "service_expiry"):
        ex = client.get(f"/api/v2/expiry/summary?as_of={snap_id}&period={period}&period_type={p_mode}").json()
        for fy_lbl, grid in (ex.get("grids") or {}).items():
            deltas_fy = (ex.get("deltas") or {}).get(fy_lbl) or {}
            for row in grid.get("rows") or []:
                q_key = row["quarter"]
                rr = client.get("/api/v2/expiry/deals", params={"as_of": snap_id, "period_type": p_mode, "quarter": q_key}).json()
                check_match(failures, f"{prefix} Expiry({p_mode}) {q_key} Total", row["total"]["count"], row["total"]["acv"], rr)
                checked[0] += 1
                for dk, d_grp in [("delta_yesterday", "yesterday"), ("delta_lastweek", "lastweek")]:
                    d_obj = ((deltas_fy.get(d_grp) or {}).get("quarters") or {}).get(q_key)
                    if d_obj and (d_obj.get("count") or d_obj.get("acv")):
                        dr = client.get("/api/v2/expiry/deals", params={"as_of": snap_id, "period_type": p_mode, "quarter": q_key, "kind": dk}).json()
                        check_match(failures, f"{prefix} Expiry({p_mode}) {q_key} {dk}", d_obj["count"], d_obj["acv"], dr, is_delta=True)
                        checked[0] += 1
                for cat, cell in (row.get("cells") or {}).items():
                    cr = client.get("/api/v2/expiry/deals", params={"as_of": snap_id, "period_type": p_mode, "quarter": q_key, "category": cat}).json()
                    check_match(failures, f"{prefix} Expiry({p_mode}) {q_key} x {cat}", cell["count"], cell["acv"], cr)
                    checked[0] += 1
                    for dk, d_grp in [("delta_yesterday", "yesterday"), ("delta_lastweek", "lastweek")]:
                        d_obj = (((deltas_fy.get(d_grp) or {}).get("matrix") or {}).get(q_key) or {}).get(cat)
                        if d_obj and (d_obj.get("count") or d_obj.get("acv")):
                            cdr = client.get("/api/v2/expiry/deals", params={"as_of": snap_id, "period_type": p_mode, "quarter": q_key, "category": cat, "kind": dk}).json()
                            check_match(failures, f"{prefix} Expiry({p_mode}) {q_key} x {cat} {dk}", d_obj["count"], d_obj["acv"], cdr, is_delta=True)
                            checked[0] += 1

    # Record intentional cross-module definition notes once
    if user_label == "Management" and period == "current_quarter":
        def_diffs.append("Approvals coverage 'by_bu' uses business_unit_primary (matching /v2/approvals/deals?business_unit=...), whereas Business Units page uses exact business_unit_raw groups.")
        def_diffs.append("Expiry 'service_expiry' groups across full two-year grid by contract service end date (not top-bar close period).")


def main():
    db = SessionLocal()
    try:
        snap = db.query(UploadSnapshot).filter(UploadSnapshot.is_active_today == True).first()
        if not snap:
            snap = db.query(UploadSnapshot).order_by(UploadSnapshot.snapshot_date.desc()).first()
        assert snap is not None, "No snapshot in DB"
        snap_id = snap.id

        kam_users = (
            db.query(User)
            .filter(User.role == "kam", User.status == "active")
            .order_by(User.name.asc())
            .all()
        )
        # Prefer Luay Arabi + one more active KAM (e.g. Daniel Cunnie or next active KAM)
        chosen_kams: list[User] = []
        for pref in ("Luay", "Daniel"):
            match = next((u for u in kam_users if pref.lower() in (u.name or "").lower()), None)
            if match and match not in chosen_kams:
                chosen_kams.append(match)
        for u in kam_users:
            if len(chosen_kams) >= 2:
                break
            if u not in chosen_kams:
                chosen_kams.append(u)
    finally:
        db.close()

    clients: list[tuple[str, TestClient]] = [("Management", make_client_for_user(default_admin=True))]
    for ku in chosen_kams:
        clients.append((f"KAM:{ku.name}", make_client_for_user(user=ku)))

    periods = ["current_quarter", "next_quarter", "FY2026"]
    failures: list[str] = []
    checked = [0]
    def_diffs: list[str] = []

    print(f"Click-through check against snapshot {snap_id} for {[name for name, _ in clients]}")
    for label, client in clients:
        for p in periods:
            audit_user_period(client, label, snap_id, p, failures, checked, def_diffs)

    print(f"\nChecked {checked[0]} clickable KPIs, table cells, slices, movements, and deltas.")
    if def_diffs:
        print("\nIntentional definition differences (noted):")
        for d in def_diffs:
            print(f"  - {d}")
    if failures:
        print(f"\nFAILURES ({len(failures)}):")
        for f in failures[:60]:
            print(f"  FAIL: {f}")
        sys.exit(1)
    print("\nALL CLICK-THROUGH CHECKS PASSED!")


if __name__ == "__main__":
    main()
