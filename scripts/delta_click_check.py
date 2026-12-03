"""
Playwright E2E delta click-through, visual regression, BU donut clipping, and Messages Hub search audit.
Starts a local uvicorn server in-process and drives headless Edge via frontend Playwright.
Tests Management and KAM (current_quarter) across all pages, verifies clicked delta counts/ACV sums match modals,
and captures verification screenshots into the artifact scratch directory.
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import uvicorn
from backend.main import app
from backend.database import SessionLocal
from backend.models.user import User
from backend.models.snapshot import UploadSnapshot
from backend.config import settings
from backend.services.auth_service import ensure_default_accounts, sign_session_token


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
        screenshot_dir = ROOT_DIR / "tmp_delta_screenshots"
    screenshot_dir.mkdir(parents=True, exist_ok=True)

    with SessionLocal() as db:
        accs = ensure_default_accounts(db)
        mgmt_user = (
            db.query(User)
            .filter(User.role.in_(["management", "admin"]), User.status == "active")
            .order_by(User.role.desc())
            .first()
        ) or accs.get("management") or accs.get("admin")
        if not mgmt_user:
            raise RuntimeError("No management or admin user found")
        if mgmt_user.status != "active":
            mgmt_user = accs.get("admin")
        mgmt_token = sign_session_token(mgmt_user)

        # Pick an active KAM user who owns deals on the active snapshot
        kam_users = db.query(User).filter(User.role == "kam", User.status == "active").all()
        chosen_kam = next((u for u in kam_users if u.owner_name and "kam" in (u.email or "").lower()), None)
        if not chosen_kam and kam_users:
            chosen_kam = next((u for u in kam_users if u.owner_name), kam_users[0])
        if not chosen_kam:
            raise RuntimeError("No active KAM user found in database")
        kam_token = sign_session_token(chosen_kam)

        snap = db.query(UploadSnapshot).filter(UploadSnapshot.is_active_today == True).first()
        if not snap:
            snap = db.query(UploadSnapshot).order_by(UploadSnapshot.snapshot_date.desc()).first()
        if not snap:
            raise RuntimeError("No snapshot found in database")
        snap_id = snap.id

    port = get_free_port()
    server = start_server(port)
    base_url = f"http://127.0.0.1:{port}"
    runner_mjs = ROOT_DIR / "scripts" / "_delta_pw_runner.mjs"

    payload = {
        "baseUrl": base_url,
        "snapshotId": snap_id,
        "screenshotDir": str(screenshot_dir),
        "users": [
            {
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
            },
            {
                "label": f"KAM ({chosen_kam.owner_name or chosen_kam.email})",
                "role": "kam",
                "token": kam_token,
                "user": {
                    "id": chosen_kam.id,
                    "email": chosen_kam.email,
                    "name": chosen_kam.name,
                    "role": "kam",
                    "owner_name": chosen_kam.owner_name,
                },
            },
        ],
    }

    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
        json.dump(payload, tf, indent=2)
        cfg_path = tf.name

    try:
        proc = subprocess.run(
            ["node", str(runner_mjs), cfg_path],
            cwd=str(ROOT_DIR),
            timeout=600,
        )
        return proc.returncode
    finally:
        try:
            os.unlink(cfg_path)
        except OSError:
            pass
        server.should_exit = True


if __name__ == "__main__":
    sys.exit(main())

