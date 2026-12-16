"""
Read-only Internal Service Endpoints (/internal/...):
- Mounted outside /api so session/cookie middleware does not intercept service calls.
- Enforces strict loopback origin (127.0.0.1 or ::1) and rejects proxy-forwarded headers.
- Enforces constant-time X-Service-Token verification (fails closed with 503 if unconfigured).
- Never logs raw emails or service tokens; audits only counts and masked emails.
"""
from __future__ import annotations

import hmac
import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session

from backend.config import settings
from backend.database import get_db
from backend.services.customer_contact_service import (
    ContactValidationError,
    CustomerContactService,
)
from backend.services.schema_check import (
    CUSTOMER_CONTACTS_REQUIRED_TABLES,
    raise_db_endpoint_error,
)

log = logging.getLogger(__name__)

router = APIRouter(prefix="/internal", tags=["internal-service"])

_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1"})
_FORWARDED_HEADERS = ("x-forwarded-for", "x-real-ip", "forwarded")


def require_internal_service_access(request: Request) -> str:
    """
    Validate loopback origin, reject proxy-forwarded headers, and verify X-Service-Token.
    Returns the verified client host string on success.
    """
    client_host = request.client.host if request.client else None
    if client_host not in _LOOPBACK_HOSTS:
        log.warning("Rejected internal endpoint request from non-loopback client host")
        raise HTTPException(
            status_code=403,
            detail="Forbidden: internal endpoints are accessible only from localhost.",
        )

    for hdr in _FORWARDED_HEADERS:
        if hdr in request.headers:
            log.warning("Rejected internal endpoint request carrying forwarded header %s", hdr)
            raise HTTPException(
                status_code=403,
                detail="Forbidden: forwarded requests are not permitted on internal endpoints.",
            )

    expected_token = (getattr(settings, "INTERNAL_SERVICE_TOKEN", "") or "").strip()
    if not expected_token:
        log.warning("Internal endpoint called while INTERNAL_SERVICE_TOKEN is not configured")
        raise HTTPException(
            status_code=503,
            detail="Service unavailable: internal service token is not configured.",
        )

    provided_token = (request.headers.get("X-Service-Token") or "").strip()
    if not provided_token or not hmac.compare_digest(
        provided_token.encode("utf-8"),
        expected_token.encode("utf-8"),
    ):
        log.warning("Rejected internal endpoint request with missing or invalid service token")
        raise HTTPException(
            status_code=401,
            detail="Unauthorized: invalid or missing service token.",
        )

    return client_host


@router.get("/contacts")
def get_internal_account_contacts(
    request: Request,
    account_name: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
    client_host: str = Depends(require_internal_service_access),
):
    try:
        return CustomerContactService(db).get_internal_contacts_for_account(
            account_name=account_name,
            ip_address=client_host,
        )
    except ContactValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(
            exc,
            db,
            "/internal/contacts",
            required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES,
        )


@router.get("/contact-accounts")
def get_internal_contact_accounts(
    request: Request,
    db: Session = Depends(get_db),
    client_host: str = Depends(require_internal_service_access),
):
    try:
        return CustomerContactService(db).get_internal_contact_accounts(ip_address=client_host)
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(
            exc,
            db,
            "/internal/contact-accounts",
            required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES,
        )

