import time
import uuid
import pytest
from datetime import datetime, timezone
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives import serialization
from authlib.jose import JsonWebKey, jwt

from backend.main import app
from backend.database import Base, get_db
from backend.models.user import User, SSOAccessRequest, AuditLog
from backend.config import settings
from backend.services.auth_service import hash_password, sign_session_token
from backend.services.sso_service import SSOService

# Fixed mock identifiers for testing
MOCK_TENANT_ID = "11111111-2222-3333-4444-555555555555"
MOCK_CLIENT_ID = "66666666-7777-8888-9999-000000000000"
MOCK_CLIENT_SECRET = "mock_azure_client_secret_xyz123"
MOCK_KEY_ID = "mock-ms-key-001"

# Generate mock RSA key pair for testing
_RSA_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_PUB_PEM = _RSA_KEY.public_key().public_bytes(
    serialization.Encoding.PEM,
    serialization.PublicFormat.SubjectPublicKeyInfo,
)
_PRIV_PEM = _RSA_KEY.private_bytes(
    serialization.Encoding.PEM,
    serialization.PrivateFormat.PKCS8,
    serialization.NoEncryption(),
)
_JWK_DICT = JsonWebKey.import_key(_PUB_PEM).as_dict()
_JWK_DICT["kid"] = MOCK_KEY_ID
_JWK_DICT["use"] = "sig"
_JWK_DICT["alg"] = "RS256"

MOCK_JWKS = {"keys": [_JWK_DICT]}

# Untrusted key for bad signature testing
_BAD_RSA_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_BAD_PRIV_PEM = _BAD_RSA_KEY.private_bytes(
    serialization.Encoding.PEM,
    serialization.PrivateFormat.PKCS8,
    serialization.NoEncryption(),
)


def create_mock_jwt(
    claims: dict,
    kid: str = MOCK_KEY_ID,
    priv_key_pem: bytes = _PRIV_PEM,
) -> str:
    """Helper to mint a mock signed JWT token."""
    header = {"alg": "RS256", "kid": kid}
    return jwt.encode(header, claims, priv_key_pem).decode("utf-8")


@pytest.fixture(scope="module")
def sso_test_env():
    """Setup in-memory SQLite database and configure SSO mock environment."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    db = Session()

    # Save original settings
    orig_sso_enabled = settings.SSO_ENABLED
    orig_tenant_id = settings.AZURE_TENANT_ID
    orig_client_id = settings.AZURE_CLIENT_ID
    orig_client_secret = settings.AZURE_CLIENT_SECRET
    orig_redirect = settings.SSO_REDIRECT_URI
    orig_local_login = settings.SSO_LOCAL_LOGIN_ENABLED
    orig_pass_for_users = settings.SSO_PASSWORD_LOGIN_FOR_USERS
    orig_owner_email = settings.OWNER_EMAIL

    # Set mock SSO configuration
    settings.SSO_ENABLED = True
    settings.AZURE_TENANT_ID = MOCK_TENANT_ID
    settings.AZURE_CLIENT_ID = MOCK_CLIENT_ID
    settings.AZURE_CLIENT_SECRET = MOCK_CLIENT_SECRET
    settings.SSO_REDIRECT_URI = "http://testserver/api/auth/sso/callback"
    settings.SSO_LOCAL_LOGIN_ENABLED = True
    settings.SSO_PASSWORD_LOGIN_FOR_USERS = False
    settings.OWNER_EMAIL = "admin.owner@example.com"
    settings.ADMIN_PASSWORD = "OwnerBreakGlassPassword123!"

    # Seed owner account
    owner_user = User(
        name="Admin Owner",
        email="admin.owner@example.com",
        password_hash=hash_password("OwnerBreakGlassPassword123!"),
        role="admin",
        is_owner=True,
        status="active",
        created_at=datetime.now(timezone.utc),
    )
    db.add(owner_user)

    # Seed existing active KAM user
    kam_user = User(
        name="Luay Arabi",
        email="luay.arabi@mobileum.com",
        password_hash=hash_password("KamUserPassword123!"),
        role="kam",
        owner_name="Luay Arabi",
        is_owner=False,
        status="active",
        created_at=datetime.now(timezone.utc),
    )
    db.add(kam_user)

    # Seed disabled user
    disabled_user = User(
        name="Disabled User",
        email="disabled.user@mobileum.com",
        password_hash=hash_password("DisabledPassword123!"),
        role="kam",
        is_owner=False,
        status="disabled",
        created_at=datetime.now(timezone.utc),
    )
    db.add(disabled_user)

    db.commit()
    db.refresh(owner_user)
    db.refresh(kam_user)
    db.refresh(disabled_user)

    def override_get_db():
        yield db

    app.dependency_overrides[get_db] = override_get_db

    yield {
        "db": db,
        "owner": owner_user,
        "kam": kam_user,
        "disabled": disabled_user,
    }

    # Teardown
    app.dependency_overrides.clear()
    settings.SSO_ENABLED = orig_sso_enabled
    settings.AZURE_TENANT_ID = orig_tenant_id
    settings.AZURE_CLIENT_ID = orig_client_id
    settings.AZURE_CLIENT_SECRET = orig_client_secret
    settings.SSO_REDIRECT_URI = orig_redirect
    settings.SSO_LOCAL_LOGIN_ENABLED = orig_local_login
    settings.SSO_PASSWORD_LOGIN_FOR_USERS = orig_pass_for_users
    settings.OWNER_EMAIL = orig_owner_email


def test_auth_url_generation_pkce_and_cookies(sso_test_env):
    """
    1. GET /api/auth/sso/login initiates authorization code flow with PKCE S256.
    2. URL parameters include client_id, response_type=code, code_challenge, state, nonce.
    3. Response sets HttpOnly sso_state, sso_nonce, and sso_verifier cookies.
    """
    client = TestClient(app)
    resp = client.get("/api/auth/sso/login", follow_redirects=False)
    assert resp.status_code == 302

    redirect_url = resp.headers["location"]
    assert "https://login.microsoftonline.com/" in redirect_url
    assert f"client_id={MOCK_CLIENT_ID}" in redirect_url
    assert "response_type=code" in redirect_url
    assert "code_challenge=" in redirect_url
    assert "code_challenge_method=S256" in redirect_url
    assert "state=" in redirect_url
    assert "nonce=" in redirect_url

    # Check cookies
    cookies = resp.cookies
    assert "sso_state" in cookies
    assert "sso_nonce" in cookies
    assert "sso_verifier" in cookies


def test_valid_id_token_logs_in_existing_user(sso_test_env, monkeypatch):
    """
    1. Valid ID token logs in an existing active user.
    2. Session cookie auth_token is set.
    3. User's role is preserved ('kam').
    4. last_sso_login and sso_provider are updated.
    5. SSO cookies are cleared.
    """
    client = TestClient(app)
    db = sso_test_env["db"]

    # 1. Start login flow to capture state cookies
    init_resp = client.get("/api/auth/sso/login", follow_redirects=False)
    state = init_resp.cookies["sso_state"]
    nonce = init_resp.cookies["sso_nonce"]
    verifier = init_resp.cookies["sso_verifier"]

    # 2. Mock token payload
    now = int(time.time())
    payload = {
        "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
        "aud": MOCK_CLIENT_ID,
        "tid": MOCK_TENANT_ID,
        "sub": "mock-sub-luay-12345",
        "email": "luay.arabi@mobileum.com",
        "name": "Luay Arabi",
        "nonce": nonce,
        "iat": now - 10,
        "exp": now + 3600,
    }
    id_token = create_mock_jwt(payload)

    # Monkeypatch token exchange and jwks fetch
    monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)
    monkeypatch.setattr(
        SSOService,
        "exchange_code",
        lambda code, code_verifier, **kw: {"id_token": id_token, "access_token": "mock-at"},
    )

    client.cookies.set("sso_state", state)
    client.cookies.set("sso_nonce", nonce)
    client.cookies.set("sso_verifier", verifier)

    callback_resp = client.get(
        f"/api/auth/sso/callback?code=mock_auth_code_123&state={state}",
        follow_redirects=False,
    )

    assert callback_resp.status_code == 302
    assert callback_resp.headers["location"] == "/kam/overview"
    assert "auth_token" in callback_resp.cookies

    # Verify database update
    kam = db.query(User).filter(User.email == "luay.arabi@mobileum.com").first()
    assert kam.role == "kam"
    assert kam.last_sso_login is not None
    assert kam.sso_provider == "entra_id"


def test_unknown_email_redirects_no_access_and_records_request(sso_test_env, monkeypatch):
    """
    1. Unknown corporate email redirects to /login?error=no_access&email=...
    2. No auth_token session cookie is set.
    3. An SSOAccessRequest row is created with attempt_count=1.
    4. Second attempt increments attempt_count and updates last_attempt_at.
    """
    client = TestClient(app)
    db = sso_test_env["db"]
    unknown_email = "new.employee@mobileum.com"

    monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)

    # First attempt
    init_resp = client.get("/api/auth/sso/login", follow_redirects=False)
    state = init_resp.cookies["sso_state"]
    nonce = init_resp.cookies["sso_nonce"]
    verifier = init_resp.cookies["sso_verifier"]

    now = int(time.time())
    payload = {
        "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
        "aud": MOCK_CLIENT_ID,
        "tid": MOCK_TENANT_ID,
        "sub": "mock-sub-unknown-1",
        "email": unknown_email,
        "name": "New Employee",
        "nonce": nonce,
        "iat": now - 10,
        "exp": now + 3600,
    }
    id_token = create_mock_jwt(payload)
    monkeypatch.setattr(
        SSOService,
        "exchange_code",
        lambda code, code_verifier, **kw: {"id_token": id_token, "access_token": "mock-at"},
    )

    client.cookies.set("sso_state", state)
    client.cookies.set("sso_nonce", nonce)
    client.cookies.set("sso_verifier", verifier)

    resp1 = client.get(
        f"/api/auth/sso/callback?code=mock_code_1&state={state}",
        follow_redirects=False,
    )
    assert resp1.status_code == 302
    assert "error=no_access" in resp1.headers["location"]
    assert "auth_token" not in resp1.cookies

    req_row = db.query(SSOAccessRequest).filter(SSOAccessRequest.email == unknown_email).first()
    assert req_row is not None
    assert req_row.attempt_count == 1
    assert req_row.count == 1
    assert req_row.first_seen is not None
    assert req_row.last_seen is not None

    # Second attempt
    init_resp2 = client.get("/api/auth/sso/login", follow_redirects=False)
    state2 = init_resp2.cookies["sso_state"]
    nonce2 = init_resp2.cookies["sso_nonce"]
    verifier2 = init_resp2.cookies["sso_verifier"]

    payload["nonce"] = nonce2
    id_token2 = create_mock_jwt(payload)
    monkeypatch.setattr(
        SSOService,
        "exchange_code",
        lambda code, code_verifier, **kw: {"id_token": id_token2, "access_token": "mock-at"},
    )

    client.cookies.set("sso_state", state2)
    client.cookies.set("sso_nonce", nonce2)
    client.cookies.set("sso_verifier", verifier2)

    resp2 = client.get(
        f"/api/auth/sso/callback?code=mock_code_2&state={state2}",
        follow_redirects=False,
    )
    assert resp2.status_code == 302

    db.refresh(req_row)
    assert req_row.attempt_count == 2
    assert req_row.count == 2


def test_disabled_user_redirects_account_disabled(sso_test_env, monkeypatch):
    """Disabled user authenticating via SSO is rejected with /login?error=account_disabled."""
    client = TestClient(app)
    monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)

    init_resp = client.get("/api/auth/sso/login", follow_redirects=False)
    state = init_resp.cookies["sso_state"]
    nonce = init_resp.cookies["sso_nonce"]
    verifier = init_resp.cookies["sso_verifier"]

    now = int(time.time())
    payload = {
        "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
        "aud": MOCK_CLIENT_ID,
        "tid": MOCK_TENANT_ID,
        "sub": "mock-sub-disabled",
        "email": "disabled.user@mobileum.com",
        "name": "Disabled User",
        "nonce": nonce,
        "iat": now - 10,
        "exp": now + 3600,
    }
    id_token = create_mock_jwt(payload)
    monkeypatch.setattr(
        SSOService,
        "exchange_code",
        lambda code, code_verifier, **kw: {"id_token": id_token, "access_token": "mock-at"},
    )

    client.cookies.set("sso_state", state)
    client.cookies.set("sso_nonce", nonce)
    client.cookies.set("sso_verifier", verifier)

    resp = client.get(
        f"/api/auth/sso/callback?code=mock_code_dis&state={state}",
        follow_redirects=False,
    )
    assert resp.status_code == 302
    assert resp.headers["location"] == "/login?error=account_disabled"
    assert "auth_token" not in resp.cookies


def test_tenant_id_mismatch_rejected(sso_test_env, monkeypatch):
    """Token with wrong tenant ID (tid != AZURE_TENANT_ID) rejected with /login?error=tenant_mismatch."""
    client = TestClient(app)
    monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)

    init_resp = client.get("/api/auth/sso/login", follow_redirects=False)
    state = init_resp.cookies["sso_state"]
    nonce = init_resp.cookies["sso_nonce"]
    verifier = init_resp.cookies["sso_verifier"]

    now = int(time.time())
    payload = {
        "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
        "aud": MOCK_CLIENT_ID,
        "tid": "wrong-tenant-id-00000000",
        "sub": "mock-sub-1",
        "email": "luay.arabi@mobileum.com",
        "nonce": nonce,
        "iat": now - 10,
        "exp": now + 3600,
    }
    id_token = create_mock_jwt(payload)
    monkeypatch.setattr(
        SSOService,
        "exchange_code",
        lambda code, code_verifier, **kw: {"id_token": id_token, "access_token": "mock-at"},
    )

    client.cookies.set("sso_state", state)
    client.cookies.set("sso_nonce", nonce)
    client.cookies.set("sso_verifier", verifier)

    resp = client.get(
        f"/api/auth/sso/callback?code=mock_code_tid&state={state}",
        follow_redirects=False,
    )
    assert resp.status_code == 302
    assert resp.headers["location"] == "/login?error=tenant_mismatch"
    assert "auth_token" not in resp.cookies


def test_wrong_audience_rejected(sso_test_env, monkeypatch):
    """Token with wrong audience (aud != AZURE_CLIENT_ID) rejected with /login?error=sso_token_invalid."""
    client = TestClient(app)
    monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)

    init_resp = client.get("/api/auth/sso/login", follow_redirects=False)
    state = init_resp.cookies["sso_state"]
    nonce = init_resp.cookies["sso_nonce"]
    verifier = init_resp.cookies["sso_verifier"]

    now = int(time.time())
    payload = {
        "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
        "aud": "wrong-client-aud-99999",
        "tid": MOCK_TENANT_ID,
        "sub": "mock-sub-1",
        "email": "luay.arabi@mobileum.com",
        "nonce": nonce,
        "iat": now - 10,
        "exp": now + 3600,
    }
    id_token = create_mock_jwt(payload)
    monkeypatch.setattr(
        SSOService,
        "exchange_code",
        lambda code, code_verifier, **kw: {"id_token": id_token, "access_token": "mock-at"},
    )

    client.cookies.set("sso_state", state)
    client.cookies.set("sso_nonce", nonce)
    client.cookies.set("sso_verifier", verifier)

    resp = client.get(
        f"/api/auth/sso/callback?code=mock_code_aud&state={state}",
        follow_redirects=False,
    )
    assert resp.status_code == 302
    assert resp.headers["location"] == "/login?error=sso_token_invalid"


def test_expired_token_rejected(sso_test_env, monkeypatch):
    """Token with expired timestamp rejected."""
    client = TestClient(app)
    monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)

    init_resp = client.get("/api/auth/sso/login", follow_redirects=False)
    state = init_resp.cookies["sso_state"]
    nonce = init_resp.cookies["sso_nonce"]
    verifier = init_resp.cookies["sso_verifier"]

    now = int(time.time())
    payload = {
        "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
        "aud": MOCK_CLIENT_ID,
        "tid": MOCK_TENANT_ID,
        "sub": "mock-sub-1",
        "email": "luay.arabi@mobileum.com",
        "nonce": nonce,
        "iat": now - 3600,
        "exp": now - 60,  # Expired 1 minute ago
    }
    id_token = create_mock_jwt(payload)
    monkeypatch.setattr(
        SSOService,
        "exchange_code",
        lambda code, code_verifier, **kw: {"id_token": id_token, "access_token": "mock-at"},
    )

    client.cookies.set("sso_state", state)
    client.cookies.set("sso_nonce", nonce)
    client.cookies.set("sso_verifier", verifier)

    resp = client.get(
        f"/api/auth/sso/callback?code=mock_code_exp&state={state}",
        follow_redirects=False,
    )
    assert resp.status_code == 302
    assert resp.headers["location"] == "/login?error=sso_token_invalid"


def test_bad_signature_rejected(sso_test_env, monkeypatch):
    """Token signed with untrusted key rejected."""
    client = TestClient(app)
    monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)

    init_resp = client.get("/api/auth/sso/login", follow_redirects=False)
    state = init_resp.cookies["sso_state"]
    nonce = init_resp.cookies["sso_nonce"]
    verifier = init_resp.cookies["sso_verifier"]

    now = int(time.time())
    payload = {
        "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
        "aud": MOCK_CLIENT_ID,
        "tid": MOCK_TENANT_ID,
        "sub": "mock-sub-1",
        "email": "luay.arabi@mobileum.com",
        "nonce": nonce,
        "iat": now - 10,
        "exp": now + 3600,
    }
    # Sign with untrusted key
    id_token = create_mock_jwt(payload, kid=MOCK_KEY_ID, priv_key_pem=_BAD_PRIV_PEM)
    monkeypatch.setattr(
        SSOService,
        "exchange_code",
        lambda code, code_verifier, **kw: {"id_token": id_token, "access_token": "mock-at"},
    )

    client.cookies.set("sso_state", state)
    client.cookies.set("sso_nonce", nonce)
    client.cookies.set("sso_verifier", verifier)

    resp = client.get(
        f"/api/auth/sso/callback?code=mock_code_bad_sig&state={state}",
        follow_redirects=False,
    )
    assert resp.status_code == 302
    assert resp.headers["location"] == "/login?error=sso_token_invalid"


def test_missing_or_replayed_state_rejected(sso_test_env):
    """Missing or replayed state cookie rejected with /login?error=sso_state_invalid."""
    client = TestClient(app)
    # No sso_state cookie passed
    resp = client.get("/api/auth/sso/callback?code=mock_code&state=forged_state", follow_redirects=False)
    assert resp.status_code == 302
    assert resp.headers["location"] == "/login?error=sso_state_invalid"


def test_owner_break_glass_works_and_user_password_rejected_when_restricted(sso_test_env):
    """
    When SSO_ENABLED=True and SSO_PASSWORD_LOGIN_FOR_USERS=False:
    1. Owner password login succeeds with 200 and issues session cookie.
    2. Non-owner password login fails with 403 Forbidden.
    """
    client = TestClient(app)

    # 1. Owner break-glass password login
    owner_resp = client.post(
        "/api/auth/login",
        json={"email": "admin.owner@example.com", "password": "OwnerBreakGlassPassword123!"},
    )
    assert owner_resp.status_code == 200
    assert "auth_token" in owner_resp.cookies
    assert owner_resp.json()["user"]["is_owner"] is True

    # 2. Non-owner attempting password login
    user_resp = client.post(
        "/api/auth/login",
        json={"email": "luay.arabi@mobileum.com", "password": "KamUserPassword123!"},
    )
    assert user_resp.status_code == 403
    assert "Password authentication is restricted" in user_resp.json()["detail"]


def test_admin_access_request_approve_and_dismiss(sso_test_env):
    """
    1. Admin approves access request: creates user with specified role and KAM owner, deletes request.
    2. Admin dismisses access request: deletes request.
    3. Audit logs written for both actions.
    """
    client = TestClient(app)
    db = sso_test_env["db"]
    owner = sso_test_env["owner"]

    # Authenticate as owner admin
    admin_session_token = sign_session_token(owner)
    client.cookies.set("auth_token", admin_session_token)

    # Create request 1 to approve
    req1 = SSOAccessRequest(
        id=str(uuid.uuid4()),
        email="approved.kam@mobileum.com",
        name="Approved KAM",
        tenant_id=MOCK_TENANT_ID,
        status="pending",
        attempt_count=1,
    )
    db.add(req1)

    # Create request 2 to dismiss
    req2 = SSOAccessRequest(
        id=str(uuid.uuid4()),
        email="dismissed.user@mobileum.com",
        name="Dismissed User",
        tenant_id=MOCK_TENANT_ID,
        status="pending",
        attempt_count=1,
    )
    db.add(req2)
    db.commit()

    # 1. Approve req1
    approve_resp = client.post(
        f"/api/admin/sso/access-requests/{req1.id}/approve",
        json={"role": "kam", "kam_portfolio_name": "Approved KAM Portfolio"},
    )
    assert approve_resp.status_code == 200
    data = approve_resp.json()
    assert data["status"] == "success"
    assert data["user"]["role"] == "kam"
    assert data["user"]["owner_name"] == "Approved KAM Portfolio"

    # Verify user created in DB
    created_user = db.query(User).filter(User.email == "approved.kam@mobileum.com").first()
    assert created_user is not None
    assert created_user.role == "kam"
    assert created_user.owner_name == "Approved KAM Portfolio"
    assert created_user.kam_portfolio_name == "Approved KAM Portfolio"
    assert created_user.status == "active"

    # Verify req1 deleted
    assert db.query(SSOAccessRequest).filter(SSOAccessRequest.id == req1.id).first() is None

    # 2. Dismiss req2
    dismiss_resp = client.post(f"/api/admin/sso/access-requests/{req2.id}/dismiss")
    assert dismiss_resp.status_code == 200
    assert dismiss_resp.json()["status"] == "success"

    # Verify req2 deleted
    assert db.query(SSOAccessRequest).filter(SSOAccessRequest.id == req2.id).first() is None

    # 3. Verify audit log entries
    approve_audit = (
        db.query(AuditLog)
        .filter(AuditLog.event_type == "sso_access_request_approved")
        .order_by(AuditLog.created_at.desc())
        .first()
    )
    assert approve_audit is not None
    assert "approved.kam@mobileum.com" in str(approve_audit.details)

    dismiss_audit = (
        db.query(AuditLog)
        .filter(AuditLog.event_type == "sso_access_request_dismissed")
        .order_by(AuditLog.created_at.desc())
        .first()
    )
    assert dismiss_audit is not None
    assert "dismissed.user@mobileum.com" in str(dismiss_audit.details)


def test_sso_subpath_base_url_honours_redirect_uri_and_redirects(sso_test_env, monkeypatch):
    """
    When APP_BASE_URL includes /renewals and SSO_REDIRECT_URI is unset:
    1. effective_sso_redirect_uri resolves to https://<host>/renewals/api/auth/sso/callback
    2. /api/auth/sso/login embeds that redirect_uri in the Microsoft authorize URL
    3. Error redirects go to /renewals/login?error=...
    4. Success redirects go to /renewals/kam/overview (KAM) and /renewals/ (admin/mgmt)
    """
    import urllib.parse

    client = TestClient(app)
    orig_app_base = settings.APP_BASE_URL
    orig_sso_redirect = settings.SSO_REDIRECT_URI
    try:
        settings.APP_BASE_URL = "https://portal.example.com/renewals"
        settings.SSO_REDIRECT_URI = ""

        assert settings.effective_sso_redirect_uri == "https://portal.example.com/renewals/api/auth/sso/callback"
        assert settings.app_base_path == "/renewals/"

        init_resp = client.get("/api/auth/sso/login", follow_redirects=False)
        assert init_resp.status_code == 302
        parsed_auth = urllib.parse.urlparse(init_resp.headers["location"])
        qs = urllib.parse.parse_qs(parsed_auth.query)
        assert qs["redirect_uri"] == ["https://portal.example.com/renewals/api/auth/sso/callback"]

        # Error redirect must stay under /renewals/login
        err_resp = client.get("/api/auth/sso/callback?error=access_denied", follow_redirects=False)
        assert err_resp.status_code == 302
        assert err_resp.headers["location"] == "/renewals/login?error=sso_cancelled"

        # Success redirect for KAM and admin must honour /renewals/
        monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)
        for email, expected_target, subj in [
            ("luay.arabi@mobileum.com", "/renewals/kam/overview", "mock-sub-luay-12345"),
            ("admin.owner@example.com", "/renewals/", "sub-admin.owner@example.com"),
        ]:
            login_resp = client.get("/api/auth/sso/login", follow_redirects=False)
            state = login_resp.cookies["sso_state"]
            nonce = login_resp.cookies["sso_nonce"]
            verifier = login_resp.cookies["sso_verifier"]
            now = int(time.time())
            id_token = create_mock_jwt({
                "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
                "aud": MOCK_CLIENT_ID,
                "tid": MOCK_TENANT_ID,
                "sub": subj,
                "email": email,
                "nonce": nonce,
                "iat": now - 10,
                "exp": now + 3600,
            })
            monkeypatch.setattr(
                SSOService,
                "exchange_code",
                lambda code, code_verifier, tok=id_token, **kw: {"id_token": tok, "access_token": "mock-at"},
            )
            client.cookies.set("sso_state", state)
            client.cookies.set("sso_nonce", nonce)
            client.cookies.set("sso_verifier", verifier)
            cb = client.get(f"/api/auth/sso/callback?code=ok&state={state}", follow_redirects=False)
            assert cb.status_code == 302
            assert cb.headers["location"] == expected_target
    finally:
        settings.APP_BASE_URL = orig_app_base
        settings.SSO_REDIRECT_URI = orig_sso_redirect


def test_azure_redirect_uri_alias_precedence_and_derivation():
    """
    Config alias checks:
    1. AZURE_REDIRECT_URI acts as fallback alias when SSO_REDIRECT_URI is empty.
    2. SSO_REDIRECT_URI wins when both are set.
    3. When neither is set, derives from APP_BASE_URL + /api/auth/sso/callback (preserving /renewals subpath).
    """
    orig_app_base = settings.APP_BASE_URL
    orig_sso_redirect = settings.SSO_REDIRECT_URI
    orig_azure_redirect = settings.AZURE_REDIRECT_URI
    try:
        settings.APP_BASE_URL = "https://portal.example.com/renewals"
        settings.SSO_REDIRECT_URI = ""
        settings.AZURE_REDIRECT_URI = "https://alias.example.com/renewals/api/auth/sso/callback"
        assert settings.effective_sso_redirect_uri == "https://alias.example.com/renewals/api/auth/sso/callback"
        assert settings.app_base_path == "/renewals/"
        assert settings.get_sso_url_readout()["redirect_uri_source"] == "AZURE_REDIRECT_URI"

        settings.SSO_REDIRECT_URI = "https://explicit.example.com/renewals/api/auth/sso/callback"
        assert settings.effective_sso_redirect_uri == "https://explicit.example.com/renewals/api/auth/sso/callback"
        assert settings.get_sso_url_readout()["redirect_uri_source"] == "SSO_REDIRECT_URI"

        settings.SSO_REDIRECT_URI = ""
        settings.AZURE_REDIRECT_URI = ""
        assert settings.effective_sso_redirect_uri == "https://portal.example.com/renewals/api/auth/sso/callback"
        assert settings.get_sso_url_readout()["redirect_uri_source"] == "APP_BASE_URL"
    finally:
        settings.APP_BASE_URL = orig_app_base
        settings.SSO_REDIRECT_URI = orig_sso_redirect
        settings.AZURE_REDIRECT_URI = orig_azure_redirect


def test_admin_diagnostics_url_readout_and_secret_redaction(sso_test_env):
    """Admin diagnostics returns computed URLs/OIDC metadata and masks secrets/IDs."""
    client = TestClient(app)
    owner = sso_test_env["owner"]
    orig_app_base = settings.APP_BASE_URL
    orig_sso_redirect = settings.SSO_REDIRECT_URI
    orig_azure_redirect = settings.AZURE_REDIRECT_URI
    try:
        settings.APP_BASE_URL = "https://app.example.com/renewals"
        settings.SSO_REDIRECT_URI = ""
        settings.AZURE_REDIRECT_URI = ""

        admin_tok = sign_session_token(owner)
        client.cookies.set("auth_token", admin_tok)
        resp = client.get("/api/admin/sso/diagnostics")
        assert resp.status_code == 200
        data = resp.json()

        raw_json = resp.text
        assert MOCK_CLIENT_SECRET not in raw_json
        assert MOCK_TENANT_ID not in raw_json
        assert MOCK_CLIENT_ID not in raw_json

        assert data["sso_enabled"] is True
        assert data["client_secret_configured"] is True
        assert isinstance(data["allowed_domains"], list)

        urls = data["urls"]
        assert urls["redirect_uri"] == "https://app.example.com/renewals/api/auth/sso/callback"
        assert urls["login_start_url"] == "https://app.example.com/renewals/api/auth/sso/login"
        assert urls["app_logout_route"] == "https://app.example.com/renewals/api/auth/logout"
        assert urls["post_logout_redirect_uri"] == "https://app.example.com/renewals/login"
        assert urls["front_channel_logout_uri"] == "not required"
        assert urls["claims_read"] == ["email", "preferred_username", "upn", "name", "oid", "tid"]
        assert urls["oid_fallback_claim"] == "sub"
        assert "PKCE S256" in urls["client_type"]
        assert urls["permissions_needed"] == ["openid", "profile", "email"]
        assert urls["graph_api_calls"] is False
    finally:
        settings.APP_BASE_URL = orig_app_base
        settings.SSO_REDIRECT_URI = orig_sso_redirect
        settings.AZURE_REDIRECT_URI = orig_azure_redirect


def test_oid_binding_same_oid_mismatch_and_admin_reset(sso_test_env, monkeypatch):
    """
    Entra oid/tid binding lifecycle:
    1. First SSO login binds sso_subject (oid) and sso_tenant_id (tid) and masks audit log IDs.
    2. Subsequent SSO login with matching oid succeeds.
    3. Login with different oid denies login, writes masked sso_oid_mismatch audit entry, redirects to no_access.
    4. Admin sees sso_linked + masked IDs on /api/admin/users and can reset the Microsoft link.
    5. After admin reset, next SSO login binds the new oid cleanly.
    """
    client = TestClient(app)
    db = sso_test_env["db"]
    owner = sso_test_env["owner"]

    bound_user = User(
        name="OID Bound User",
        email="oid.bound@mobileum.com",
        password_hash=hash_password("TempPass123!"),
        role="management",
        is_owner=False,
        status="active",
        created_at=datetime.now(timezone.utc),
    )
    db.add(bound_user)
    db.commit()
    db.refresh(bound_user)

    monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)

    def _do_sso_callback(oid_val: str):
        init_r = client.get("/api/auth/sso/login", follow_redirects=False)
        state = init_r.cookies["sso_state"]
        nonce = init_r.cookies["sso_nonce"]
        verifier = init_r.cookies["sso_verifier"]
        now = int(time.time())
        id_tok = create_mock_jwt({
            "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
            "aud": MOCK_CLIENT_ID,
            "tid": MOCK_TENANT_ID,
            "oid": oid_val,
            "sub": f"sub-{oid_val}",
            "email": "oid.bound@mobileum.com",
            "name": "OID Bound User",
            "nonce": nonce,
            "iat": now - 10,
            "exp": now + 3600,
        })
        monkeypatch.setattr(
            SSOService,
            "exchange_code",
            lambda code, code_verifier, tok=id_tok, **kw: {"id_token": tok, "access_token": "mock-at"},
        )
        client.cookies.clear()
        client.cookies.set("sso_state", state)
        client.cookies.set("sso_nonce", nonce)
        client.cookies.set("sso_verifier", verifier)
        return client.get(f"/api/auth/sso/callback?code=ok&state={state}", follow_redirects=False)

    # 1. First login links oid + tid
    first_oid = "aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb"
    resp1 = _do_sso_callback(first_oid)
    assert resp1.status_code == 302
    assert resp1.headers["location"] == "/"
    assert "auth_token" in resp1.cookies

    db.refresh(bound_user)
    assert bound_user.sso_subject == first_oid
    assert bound_user.sso_tenant_id == MOCK_TENANT_ID

    link_audit = (
        db.query(AuditLog)
        .filter(AuditLog.event_type == "sso_identity_linked", AuditLog.user_id == bound_user.id)
        .first()
    )
    assert link_audit is not None
    assert first_oid not in str(link_audit.details)
    assert MOCK_TENANT_ID not in str(link_audit.details)

    # 2. Matching oid succeeds again
    resp2 = _do_sso_callback(first_oid)
    assert resp2.status_code == 302
    assert resp2.headers["location"] == "/"
    assert "auth_token" in resp2.cookies

    # 3. Different oid with same email is denied without leaking email or full OIDs
    attacker_oid = "cccccccc-9999-8888-7777-dddddddddddd"
    resp3 = _do_sso_callback(attacker_oid)
    assert resp3.status_code == 302
    assert resp3.headers["location"] == "/login?error=no_access"
    assert "auth_token" not in resp3.cookies

    mismatch_audit = (
        db.query(AuditLog)
        .filter(AuditLog.event_type == "sso_oid_mismatch", AuditLog.user_id == bound_user.id)
        .first()
    )
    assert mismatch_audit is not None
    assert first_oid not in str(mismatch_audit.details)
    assert attacker_oid not in str(mismatch_audit.details)

    # 4. Admin users listing exposes masked linked status, and admin reset clears binding
    admin_tok = sign_session_token(owner)
    client.cookies.clear()
    client.cookies.set("auth_token", admin_tok)
    users_resp = client.get("/api/admin/users")
    assert users_resp.status_code == 200
    assert first_oid not in users_resp.text
    assert MOCK_TENANT_ID not in users_resp.text

    listed = next(u for u in users_resp.json()["users"] if u["id"] == bound_user.id)
    assert listed["sso_linked"] is True
    assert listed["sso_provider"] == "entra_id"
    assert listed["sso_subject_masked"].startswith("aaaa")
    assert listed["sso_tenant_masked"].startswith("1111")

    reset_resp = client.post(f"/api/admin/users/{bound_user.id}/reset-sso-link")
    assert reset_resp.status_code == 200
    assert reset_resp.json()["sso_linked"] is False

    db.refresh(bound_user)
    assert bound_user.sso_subject is None
    assert bound_user.sso_tenant_id is None
    assert bound_user.sso_provider is None

    reset_audit = (
        db.query(AuditLog)
        .filter(AuditLog.event_type == "sso_link_reset", AuditLog.user_id == bound_user.id)
        .first()
    )
    assert reset_audit is not None
    assert first_oid not in str(reset_audit.details)

    # 5. Next SSO login binds cleanly to new oid
    new_oid = "eeeeeeee-4444-5555-6666-ffffffffffff"
    resp4 = _do_sso_callback(new_oid)
    assert resp4.status_code == 302
    assert "auth_token" in resp4.cookies
    db.refresh(bound_user)
    assert bound_user.sso_subject == new_oid


def test_mode_password_login_and_logout_offers_microsoft_signout(sso_test_env):
    """
    In test mode (SSO_ENABLED=True & SSO_PASSWORD_LOGIN_FOR_USERS=True):
    1. Public SSO config reports test_mode=True and password login enabled.
    2. Standard non-owner users can sign in with email+password.
    3. Logout clears session cookie and returns microsoft_signout_url.
    """
    client = TestClient(app)
    orig_pass_for_users = settings.SSO_PASSWORD_LOGIN_FOR_USERS
    orig_app_base = settings.APP_BASE_URL
    try:
        settings.SSO_PASSWORD_LOGIN_FOR_USERS = True
        settings.APP_BASE_URL = "https://portal.example.com/renewals"

        cfg_resp = client.get("/api/auth/sso/config")
        assert cfg_resp.status_code == 200
        cfg = cfg_resp.json()
        assert cfg["sso_enabled"] is True
        assert cfg["sso_password_login_for_users"] is True
        assert cfg["test_mode"] is True
        assert MOCK_CLIENT_SECRET not in cfg_resp.text

        login_resp = client.post(
            "/api/auth/login",
            json={"email": "luay.arabi@mobileum.com", "password": "KamUserPassword123!"},
        )
        assert login_resp.status_code == 200
        assert "auth_token" in login_resp.cookies

        client.cookies.set("auth_token", login_resp.cookies["auth_token"])
        logout_resp = client.post("/api/auth/logout")
        assert logout_resp.status_code == 200
        out_data = logout_resp.json()
        assert out_data["status"] == "logged_out"
        assert out_data["microsoft_signout_url"].startswith(
            f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/oauth2/v2.0/logout"
        )
        assert "https%3A%2F%2Fportal.example.com%2Frenewals%2Flogin" in out_data["microsoft_signout_url"]
        assert MOCK_CLIENT_SECRET not in logout_resp.text
    finally:
        settings.SSO_PASSWORD_LOGIN_FOR_USERS = orig_pass_for_users
        settings.APP_BASE_URL = orig_app_base


def test_oidc_error_cases_and_no_secret_leak(sso_test_env, monkeypatch):
    """Expired token, wrong audience, nonce mismatch, and callback exchange failure are safely rejected."""
    client = TestClient(app)
    db = sso_test_env["db"]
    monkeypatch.setattr(SSOService, "fetch_jwks", lambda tenant_id=None: MOCK_JWKS)

    now = int(time.time())
    scenarios = [
        (
            "wrong_audience",
            lambda nonce: create_mock_jwt({
                "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
                "aud": "99999999-9999-9999-9999-999999999999",
                "tid": MOCK_TENANT_ID,
                "sub": "sub-luay",
                "email": "luay.arabi@mobileum.com",
                "nonce": nonce,
                "iat": now - 10,
                "exp": now + 3600,
            }),
            "/login?error=sso_token_invalid",
        ),
        (
            "expired_token",
            lambda nonce: create_mock_jwt({
                "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
                "aud": MOCK_CLIENT_ID,
                "tid": MOCK_TENANT_ID,
                "sub": "sub-luay",
                "email": "luay.arabi@mobileum.com",
                "nonce": nonce,
                "iat": now - 7200,
                "exp": now - 3600,
            }),
            "/login?error=sso_token_invalid",
        ),
        (
            "nonce_mismatch",
            lambda _nonce: create_mock_jwt({
                "iss": f"https://login.microsoftonline.com/{MOCK_TENANT_ID}/v2.0",
                "aud": MOCK_CLIENT_ID,
                "tid": MOCK_TENANT_ID,
                "sub": "sub-luay",
                "email": "luay.arabi@mobileum.com",
                "nonce": "wrong-nonce-value",
                "iat": now - 10,
                "exp": now + 3600,
            }),
            "/login?error=sso_token_invalid",
        ),
    ]

    for _, build_tok, expected_loc in scenarios:
        init_r = client.get("/api/auth/sso/login", follow_redirects=False)
        state = init_r.cookies["sso_state"]
        nonce = init_r.cookies["sso_nonce"]
        verifier = init_r.cookies["sso_verifier"]
        id_tok = build_tok(nonce)
        monkeypatch.setattr(
            SSOService,
            "exchange_code",
            lambda code, code_verifier, tok=id_tok, **kw: {"id_token": tok, "access_token": "mock-at"},
        )
        client.cookies.clear()
        client.cookies.set("sso_state", state)
        client.cookies.set("sso_nonce", nonce)
        client.cookies.set("sso_verifier", verifier)
        cb = client.get(f"/api/auth/sso/callback?code=bad&state={state}", follow_redirects=False)
        assert cb.status_code == 302
        assert cb.headers["location"] == expected_loc
        assert "auth_token" not in cb.cookies

    # Callback exchange failure
    init_r = client.get("/api/auth/sso/login", follow_redirects=False)
    state = init_r.cookies["sso_state"]
    nonce = init_r.cookies["sso_nonce"]
    verifier = init_r.cookies["sso_verifier"]

    def _raise_exchange(*args, **kwargs):
        raise ValueError("Simulated upstream exchange error")

    monkeypatch.setattr(SSOService, "exchange_code", _raise_exchange)
    client.cookies.clear()
    client.cookies.set("sso_state", state)
    client.cookies.set("sso_nonce", nonce)
    client.cookies.set("sso_verifier", verifier)
    ex_resp = client.get(f"/api/auth/sso/callback?code=err&state={state}", follow_redirects=False)
    assert ex_resp.status_code == 302
    assert ex_resp.headers["location"] == "/login?error=sso_token_invalid"
    assert "auth_token" not in ex_resp.cookies

    # Ensure AZURE_CLIENT_SECRET never appears in any AuditLog row
    all_audits = db.query(AuditLog).all()
    for a in all_audits:
        assert MOCK_CLIENT_SECRET not in str(a.details or "")


def test_alembic_migration_0014_sso_identity_binding_and_schema_health():
    """Verify migration 0014 adds sso_subject + sso_tenant_id idempotently and schema_check passes."""
    import os
    import tempfile
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import inspect
    from backend.services.schema_check import check_schema_health

    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tf:
        db_path = tf.name
    eng = None
    try:
        url = f"sqlite:///{db_path}"
        cfg = Config("alembic.ini")
        cfg.set_main_option("sqlalchemy.url", url)
        command.upgrade(cfg, "0013_comments_messages_history_and_email_events")
        command.upgrade(cfg, "head")

        eng = create_engine(url, connect_args={"check_same_thread": False})
        insp = inspect(eng)
        user_cols = {c["name"] for c in insp.get_columns("users")}
        assert {"sso_subject", "sso_tenant_id"} <= user_cols

        health = check_schema_health(eng, check_alembic=True)
        assert health["needs_migration"] is False

        # Verify downgrade step works cleanly and removes sso_tenant_id
        command.downgrade(cfg, "0013_comments_messages_history_and_email_events")
        insp2 = inspect(eng)
        user_cols_after_down = {c["name"] for c in insp2.get_columns("users")}
        assert "sso_tenant_id" not in user_cols_after_down

        # Upgrade back to head
        command.upgrade(cfg, "head")
    finally:
        if eng is not None:
            eng.dispose()
        if os.path.exists(db_path):
            os.remove(db_path)


def test_sso_only_invitation_and_resend_has_no_password_link(sso_test_env, caplog):
    """
    When SSO_ENABLED=True and SSO_PASSWORD_LOGIN_FOR_USERS=False:
    1. Creating a user sends an invitation mail titled "You have been given access to Mobileum Horizon".
    2. Body includes user's name and role, "Sign in with Microsoft", "Open Mobileum Horizon" button to /renewals/login,
       and states that no separate password is needed — with NO set-password link.
    3. Resending invitation (/invite-link) uses the same SSO-only logic (no token/invite link).
    4. Email delivery logging works without logging email addresses or tokens in application logs.
    """
    import logging
    from backend.models.user import EmailOutbox, UserToken

    client = TestClient(app)
    db = sso_test_env["db"]
    owner = sso_test_env["owner"]

    orig_sso = settings.SSO_ENABLED
    orig_pw_users = settings.SSO_PASSWORD_LOGIN_FOR_USERS
    orig_app_base = settings.APP_BASE_URL
    orig_testing = settings.TESTING
    try:
        settings.SSO_ENABLED = True
        settings.SSO_PASSWORD_LOGIN_FOR_USERS = False
        settings.APP_BASE_URL = "https://portal.example.com/renewals"
        settings.TESTING = True

        admin_tok = sign_session_token(owner)
        client.cookies.clear()
        client.cookies.set("auth_token", admin_tok)

        target_email = "sso.invite.only@mobileum.com"
        caplog.set_level(logging.INFO)
        create_resp = client.post(
            "/api/admin/users",
            json={
                "name": "Elena Vance",
                "email": target_email,
                "role": "kam",
                "owner_name": "Elena Vance",
            },
        )
        assert create_resp.status_code == 200
        cdata = create_resp.json()
        assert cdata["sso_only"] is True
        assert cdata["invite_url"] is None
        created_uid = cdata["user_id"]

        created_user = db.query(User).filter(User.id == created_uid).first()
        assert created_user is not None
        assert created_user.must_change_password is False
        assert db.query(UserToken).filter(UserToken.user_id == created_uid).count() == 0

        invite_mail = (
            db.query(EmailOutbox)
            .filter(EmailOutbox.recipient_email == target_email, EmailOutbox.template_type == "invite")
            .order_by(EmailOutbox.created_at.desc())
            .first()
        )
        assert invite_mail is not None
        assert invite_mail.subject == "You have been given access to Mobileum Horizon"
        assert invite_mail.recipient_role == "kam"
        assert invite_mail.recipient_user_id == created_uid
        assert "Elena Vance" in invite_mail.body_html
        assert "Account Owner (KAM)" in invite_mail.body_html
        assert "Sign in with Microsoft" in invite_mail.body_html
        assert "Open Mobileum Horizon" in invite_mail.body_html
        assert "https://portal.example.com/renewals/login" in invite_mail.body_html
        assert "No separate password is needed" in invite_mail.body_html
        assert "/invite/" not in invite_mail.body_html
        assert "/set-password/" not in invite_mail.body_html
        assert "Prefer a password?" not in invite_mail.body_html

        # Resend invitation via /invite-link follows the exact same SSO-only rule
        resend_resp = client.post(f"/api/admin/users/{created_uid}/invite-link")
        assert resend_resp.status_code == 200
        rdata = resend_resp.json()
        assert rdata["sso_only"] is True
        assert rdata["invite_url"] is None
        assert rdata["invite_link"] is None
        assert rdata["token"] is None

        all_invites = (
            db.query(EmailOutbox)
            .filter(EmailOutbox.recipient_email == target_email, EmailOutbox.template_type == "invite")
            .all()
        )
        assert len(all_invites) == 2
        assert target_email not in caplog.text
    finally:
        settings.SSO_ENABLED = orig_sso
        settings.SSO_PASSWORD_LOGIN_FOR_USERS = orig_pw_users
        settings.APP_BASE_URL = orig_app_base
        settings.TESTING = orig_testing


def test_test_mode_and_sso_disabled_invitations_include_optional_link(sso_test_env):
    """
    When SSO_PASSWORD_LOGIN_FOR_USERS=True (test mode) OR SSO_ENABLED=False:
    1. Subject is "You have been given access to Mobileum Horizon".
    2. Microsoft sign-in instruction appears first ONLY when SSO_ENABLED=True.
    3. Both include "Open Mobileum Horizon" (/renewals/login) and smaller optional "Prefer a password? Set one here"
       with a single-use 72-hour invite link.
    """
    from backend.models.user import EmailOutbox

    client = TestClient(app)
    db = sso_test_env["db"]
    owner = sso_test_env["owner"]

    orig_sso = settings.SSO_ENABLED
    orig_pw_users = settings.SSO_PASSWORD_LOGIN_FOR_USERS
    orig_app_base = settings.APP_BASE_URL
    orig_testing = settings.TESTING
    try:
        settings.APP_BASE_URL = "https://portal.example.com/renewals"
        settings.TESTING = True

        admin_tok = sign_session_token(owner)
        client.cookies.clear()
        client.cookies.set("auth_token", admin_tok)

        # Case A: Test Mode (SSO enabled + user password login allowed)
        settings.SSO_ENABLED = True
        settings.SSO_PASSWORD_LOGIN_FOR_USERS = True
        r_test = client.post(
            "/api/admin/users",
            json={"name": "Test Mode User", "email": "test.mode.invite@mobileum.com", "role": "management"},
        )
        assert r_test.status_code == 200
        d_test = r_test.json()
        assert d_test["sso_only"] is False
        assert d_test["invite_url"].startswith("https://portal.example.com/renewals/invite/")

        mail_a = (
            db.query(EmailOutbox)
            .filter(EmailOutbox.recipient_email == "test.mode.invite@mobileum.com", EmailOutbox.template_type == "invite")
            .order_by(EmailOutbox.created_at.desc())
            .first()
        )
        assert mail_a is not None
        assert mail_a.subject == "You have been given access to Mobileum Horizon"
        assert mail_a.recipient_role == "management"
        assert "Management" in mail_a.body_html
        assert "Sign in with Microsoft" in mail_a.body_html
        assert "Open Mobileum Horizon" in mail_a.body_html
        assert "Prefer a password?" in mail_a.body_html
        assert "Set one here" in mail_a.body_html
        assert "72 hours" in mail_a.body_html
        assert d_test["invite_url"] in mail_a.body_html
        assert mail_a.body_html.index("Sign in with Microsoft") < mail_a.body_html.index("Prefer a password?")

        # Case B: SSO Disabled (local login only)
        settings.SSO_ENABLED = False
        settings.SSO_PASSWORD_LOGIN_FOR_USERS = False
        r_local = client.post(
            "/api/admin/users",
            json={"name": "Local Mode User", "email": "local.mode.invite@mobileum.com", "role": "admin"},
        )
        assert r_local.status_code == 200
        d_local = r_local.json()
        assert d_local["invite_url"].startswith("https://portal.example.com/renewals/invite/")

        mail_b = (
            db.query(EmailOutbox)
            .filter(EmailOutbox.recipient_email == "local.mode.invite@mobileum.com", EmailOutbox.template_type == "invite")
            .order_by(EmailOutbox.created_at.desc())
            .first()
        )
        assert mail_b is not None
        assert mail_b.subject == "You have been given access to Mobileum Horizon"
        assert "Administrator" in mail_b.body_html
        assert "Sign in with Microsoft" not in mail_b.body_html
        assert "Open Mobileum Horizon" in mail_b.body_html
        assert "Prefer a password?" in mail_b.body_html
        assert "Set one here" in mail_b.body_html
        assert d_local["invite_url"] in mail_b.body_html
    finally:
        settings.SSO_ENABLED = orig_sso
        settings.SSO_PASSWORD_LOGIN_FOR_USERS = orig_pw_users
        settings.APP_BASE_URL = orig_app_base
        settings.TESTING = orig_testing


def test_sso_only_blocks_user_reset_and_prevents_enumeration_while_owner_works(sso_test_env):
    """
    In SSO-only mode (SSO_ENABLED=True, SSO_PASSWORD_LOGIN_FOR_USERS=False):
    1. /api/auth/forgot-password returns identical generic response for standard user and unknown email,
       and sends NO reset email to the standard user.
    2. /api/admin/users/{id}/reset-link rejects non-owner users cleanly.
    3. Pre-existing tokens for non-owner users are rejected on /invite/verify & /reset-password with the SAME
       generic error as nonexistent tokens (no user enumeration).
    4. Owner break-glass reset & login continue working cleanly.
    """
    from backend.models.user import EmailOutbox
    from backend.services.auth_service import create_user_token

    client = TestClient(app)
    db = sso_test_env["db"]
    owner = sso_test_env["owner"]

    orig_sso = settings.SSO_ENABLED
    orig_pw_users = settings.SSO_PASSWORD_LOGIN_FOR_USERS
    orig_app_base = settings.APP_BASE_URL
    orig_testing = settings.TESTING
    try:
        settings.SSO_ENABLED = True
        settings.SSO_PASSWORD_LOGIN_FOR_USERS = False
        settings.APP_BASE_URL = "https://portal.example.com/renewals"
        settings.TESTING = True

        std_email = "luay.arabi@mobileum.com"
        kam = db.query(User).filter(User.email == std_email).first()
        # Mint an unused reset token beforehand to ensure SSO-only blocks even pre-existing tokens
        raw_kam_tok, _ = create_user_token(db, kam, token_type="reset")

        before_kam_resets = (
            db.query(EmailOutbox)
            .filter(EmailOutbox.recipient_email == std_email, EmailOutbox.template_type == "reset")
            .count()
        )
        r_unknown = client.post("/api/auth/forgot-password", json={"email": "nonexistent.user@mobileum.com"})
        r_std = client.post("/api/auth/forgot-password", json={"email": std_email})
        assert r_unknown.status_code == 200
        assert r_std.status_code == 200
        assert r_unknown.json() == r_std.json()

        after_kam_resets = (
            db.query(EmailOutbox)
            .filter(EmailOutbox.recipient_email == std_email, EmailOutbox.template_type == "reset")
            .count()
        )
        assert after_kam_resets == before_kam_resets

        # Non-owner token verify/reset returns identical generic error as nonexistent token
        r_verify_bogus = client.get("/api/auth/invite/verify?token=totally_invalid_token_xyz")
        r_verify_kam = client.get(f"/api/auth/invite/verify?token={raw_kam_tok}")
        assert r_verify_bogus.status_code == 400
        assert r_verify_kam.status_code == 400
        assert r_verify_bogus.json() == r_verify_kam.json()

        r_reset_bogus = client.post(
            "/api/auth/reset-password",
            json={"token": "totally_invalid_token_xyz", "password": "NewPassword123!", "confirm_password": "NewPassword123!"},
        )
        r_reset_kam = client.post(
            "/api/auth/reset-password",
            json={"token": raw_kam_tok, "password": "NewPassword123!", "confirm_password": "NewPassword123!"},
        )
        assert r_reset_bogus.status_code == 400
        assert r_reset_kam.status_code == 400
        assert r_reset_bogus.json() == r_reset_kam.json()

        # Admin reset-link rejects non-owner user in SSO-only mode
        admin_tok = sign_session_token(owner)
        client.cookies.clear()
        client.cookies.set("auth_token", admin_tok)
        r_admin_reset_kam = client.post(f"/api/admin/users/{kam.id}/reset-link")
        assert r_admin_reset_kam.status_code == 400

        # Owner break-glass reset works seamlessly
        before_owner_resets = (
            db.query(EmailOutbox)
            .filter(EmailOutbox.recipient_email == owner.email, EmailOutbox.template_type == "reset")
            .count()
        )
        client.cookies.clear()
        r_owner_forgot = client.post("/api/auth/forgot-password", json={"email": owner.email})
        assert r_owner_forgot.status_code == 200
        assert r_owner_forgot.json() == r_unknown.json()

        after_owner_resets = (
            db.query(EmailOutbox)
            .filter(EmailOutbox.recipient_email == owner.email, EmailOutbox.template_type == "reset")
            .count()
        )
        assert after_owner_resets == before_owner_resets + 1

        owner_mail = (
            db.query(EmailOutbox)
            .filter(EmailOutbox.recipient_email == owner.email, EmailOutbox.template_type == "reset")
            .order_by(EmailOutbox.created_at.desc())
            .first()
        )
        assert owner_mail.subject == "Reset your Mobileum Horizon password"
        assert "https://portal.example.com/renewals/reset-password/" in owner_mail.body_html

        client.cookies.set("auth_token", admin_tok)
        r_admin_reset_owner = client.post(f"/api/admin/users/{owner.id}/reset-link")
        assert r_admin_reset_owner.status_code == 200
        owner_tok = r_admin_reset_owner.json()["token"]

        r_owner_verify = client.get(f"/api/auth/verify-reset-token?token={owner_tok}")
        assert r_owner_verify.status_code == 200
        assert r_owner_verify.json()["valid"] is True
    finally:
        settings.SSO_ENABLED = orig_sso
        settings.SSO_PASSWORD_LOGIN_FOR_USERS = orig_pw_users
        settings.APP_BASE_URL = orig_app_base
        settings.TESTING = orig_testing


