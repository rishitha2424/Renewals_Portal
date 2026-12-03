"""
Playwright E2E check for KAM region clicks (single-region and multi-region KAM users)
AND Polish UI visual/layout assertions across 1920x1080 and 1366x768.

Uses a temporary SQLite copy of renewals.db in a temp directory so renewals.db is NEVER modified.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import uvicorn
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

import backend.database as db_mod
from backend.main import app
from backend.models.user import User
from backend.models.opportunity import Opportunity
from backend.models.snapshot import UploadSnapshot
from backend.services.auth_service import ensure_default_accounts, hash_password, sign_session_token
from backend.services.cache_service import analytics_cache
from backend.services.v2_overview_service import _norm_region


def get_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def start_server(port: int) -> uvicorn.Server:
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    deadline = time.time() + 20.0
    while not server.started and time.time() < deadline:
        time.sleep(0.1)
    if not server.started:
        raise RuntimeError("Local uvicorn server did not start within 20s")
    return server


def main() -> int:
    if len(sys.argv) > 1:
        screenshot_dir = Path(sys.argv[1])
    else:
        screenshot_dir = ROOT_DIR / "tmp_region_screenshots"
    screenshot_dir.mkdir(parents=True, exist_ok=True)

    source_db = ROOT_DIR / "renewals.db"
    if not source_db.exists():
        raise RuntimeError(f"Database not found: {source_db}")

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_db = Path(tmpdir) / "renewals_check.db"
        shutil.copy2(source_db, tmp_db)

        tmp_engine = create_engine(
            f"sqlite:///{tmp_db}",
            echo=False,
            pool_pre_ping=True,
            connect_args={"check_same_thread": False, "timeout": 10.0},
        )
        TmpSession = sessionmaker(autocommit=False, autoflush=False, bind=tmp_engine)

        def override_get_db():
            db = TmpSession()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[db_mod.get_db] = override_get_db
        orig_session_local = db_mod.SessionLocal
        db_mod.SessionLocal = TmpSession

        try:
            with TmpSession() as db:
                accs = ensure_default_accounts(db)
                mgmt_user = (
                    db.query(User)
                    .filter(User.role.in_(["management", "admin"]), User.status == "active")
                    .order_by(User.role.desc())
                    .first()
                ) or accs.get("management") or accs.get("admin")
                if not mgmt_user or mgmt_user.status != "active":
                    mgmt_user = accs.get("admin")
                mgmt_token = sign_session_token(mgmt_user)

                snap = db.query(UploadSnapshot).filter(UploadSnapshot.is_active_today == True).first()
                if not snap:
                    snap = db.query(UploadSnapshot).order_by(UploadSnapshot.snapshot_date.desc()).first()
                if not snap:
                    raise RuntimeError("No snapshot found in DB")
                snap_id = snap.id

                # 1) Real single-region KAM in DB
                kam_users = db.query(User).filter(User.role == "kam", User.status == "active").all()
                single_kam = next((u for u in kam_users if u.owner_name), None)
                if not single_kam:
                    raise RuntimeError("No active KAM user with owner_name found in DB")

                # Discover distinct canonical sub_regions on active snapshot
                opps = (
                    db.query(Opportunity)
                    .filter(
                        Opportunity.snapshot_id == snap_id,
                        Opportunity.sales_type == "Renewals",
                        Opportunity.is_deleted_or_lost == False,
                    )
                    .all()
                )
                # Ensure synthetic multi-region KAMs on tmp_db (never touches renewals.db)
                # Pick distinct deals from different sub_regions to test 2 multi-region KAM users
                by_region: dict[str, list[Opportunity]] = {}
                for o in opps:
                    reg = _norm_region(getattr(o, "revised_sub_region", None) or o.sub_region)
                    if not reg or reg in ("Other", "Other / Unmapped") or (o.opportunity_owner or "").strip() == (single_kam.owner_name or "").strip():
                        continue
                    by_region.setdefault(reg, []).append(o)

                reg_names = sorted(by_region.keys(), key=lambda r: -len(by_region[r]))
                multi_kams = []
                if len(reg_names) >= 2:
                    # Synthetic Multi-Region KAM 1 across top 2 non-empty regions
                    m1_owner = "Synthetic MultiKAM One"
                    for reg in reg_names[:2]:
                        for o in by_region[reg][:2]:
                            o.opportunity_owner = m1_owner
                    m1_user = User(
                        id=str(uuid.uuid4()),
                        email="multi1.kam@check.local",
                        name=m1_owner,
                        owner_name=m1_owner,
                        role="kam",
                        status="active",
                        password_hash=hash_password("TempCheck123!"),
                    )
                    db.add(m1_user)
                    db.commit()
                    db.refresh(m1_user)
                    multi_kams.append((m1_user, reg_names[:2]))

                if len(reg_names) >= 3:
                    # Synthetic Multi-Region KAM 2 across 3 regions (or overlapping different subset)
                    m2_owner = "Synthetic MultiKAM Two"
                    chosen_regs = reg_names[1:4] if len(reg_names) >= 4 else reg_names[:3]
                    for reg in chosen_regs:
                        pool = [o for o in by_region[reg] if (o.opportunity_owner or "") != "Synthetic MultiKAM One"]
                        if not pool:
                            pool = by_region[reg]
                        for o in pool[:2]:
                            o.opportunity_owner = m2_owner
                    m2_user = User(
                        id=str(uuid.uuid4()),
                        email="multi2.kam@check.local",
                        name=m2_owner,
                        owner_name=m2_owner,
                        role="kam",
                        status="active",
                        password_hash=hash_password("TempCheck123!"),
                    )
                    db.add(m2_user)
                    db.commit()
                    db.refresh(m2_user)
                    multi_kams.append((m2_user, chosen_regs))

                # Clear cached responses in tmp_db & in-memory cache so reassigned owners reflect live
                for tbl in ("analytics_cache",):
                    try:
                        db.execute(text(f"DELETE FROM {tbl}"))
                        db.commit()
                    except Exception:
                        db.rollback()
                analytics_cache.invalidate_snapshots()

                kam_payloads = [
                    {
                        "label": f"KAM Single-Region ({single_kam.owner_name})",
                        "kind": "single",
                        "role": "kam",
                        "token": sign_session_token(single_kam),
                        "user": {
                            "id": single_kam.id,
                            "email": single_kam.email,
                            "name": single_kam.name,
                            "role": "kam",
                            "owner_name": single_kam.owner_name,
                        },
                    }
                ]
                for idx, (mu, expected_regs) in enumerate(multi_kams, start=1):
                    kam_payloads.append({
                        "label": f"KAM Multi-Region {idx} ({mu.owner_name})",
                        "kind": "multi",
                        "expectedRegions": expected_regs,
                        "role": "kam",
                        "token": sign_session_token(mu),
                        "user": {
                            "id": mu.id,
                            "email": mu.email,
                            "name": mu.name,
                            "role": "kam",
                            "owner_name": mu.owner_name,
                        },
                    })

                mgmt_payload = {
                    "label": f"Management ({mgmt_user.role})",
                    "role": mgmt_user.role,
                    "token": mgmt_token,
                    "user": {
                        "id": mgmt_user.id,
                        "email": mgmt_user.email,
                        "name": mgmt_user.name,
                        "role": mgmt_user.role,
                        "owner_name": mgmt_user.owner_name,
                    },
                }

            port = get_free_port()
            server = start_server(port)
            base_url = f"http://127.0.0.1:{port}"
            runner_mjs = ROOT_DIR / "scripts" / "_region_pw_runner.mjs"

            cfg_file = Path(tmpdir) / "cfg.json"
            cfg_file.write_text(
                json.dumps(
                    {
                        "baseUrl": base_url,
                        "snapshotId": snap_id,
                        "screenshotDir": str(screenshot_dir),
                        "mgmt": mgmt_payload,
                        "kams": kam_payloads,
                    }
                ),
                encoding="utf-8",
            )
            proc = subprocess.run(
                ["node", str(runner_mjs), str(cfg_file)],
                cwd=str(ROOT_DIR),
                timeout=300,
            )
            server.should_exit = True
            return proc.returncode
        finally:
            app.dependency_overrides.pop(db_mod.get_db, None)
            db_mod.SessionLocal = orig_session_local
            tmp_engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())

