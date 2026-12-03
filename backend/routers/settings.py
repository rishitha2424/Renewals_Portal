import json
from fastapi import APIRouter, Depends, Body, Request
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import Any
from pydantic import BaseModel, Field

from backend.database import get_db
from backend.services.settings_service import SettingsService
from backend.services.audit_service import log_audit_event
from backend.services.context import UserContext, get_user_context, require_admin_context, require_authenticated
from backend.models.opportunity import Opportunity
from backend.models.snapshot import UploadSnapshot
from backend.models.user import AuditLog

router = APIRouter(prefix="/api/settings", tags=["Settings"])


class SettingUpdatePayload(BaseModel):
    key: str
    value: str
    description: str | None = None


class NotSubmittedNoticeUpdatePayload(BaseModel):
    enabled: bool
    count: int = Field(default=0, ge=0)
    acv_amount: float = Field(default=0.0, ge=0.0)
    custom_text: str = Field(default="", max_length=400)


@router.get("")
def get_all_settings(
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    # Detect available groups and available deal types from active snapshot's opportunities
    available_groups: list[str] = []
    available_types: list[str] = []
    active_snap = db.query(UploadSnapshot).filter(UploadSnapshot.is_active_today == True).first()
    if not active_snap:
        active_snap = db.query(UploadSnapshot).order_by(UploadSnapshot.snapshot_date.desc()).first()

    if active_snap:
        opps_q = db.query(Opportunity).filter(Opportunity.snapshot_id == active_snap.id)
        if SettingsService.get_exclude_reconciliation_entry(db):
            opps_q = opps_q.filter(func.coalesce(Opportunity.is_reconciliation_entry, False) == False)
        opps = opps_q.all()
        groups_set: set[str] = set()
        types_set: set[str] = set()
        for o in opps:
            if o.extra_attributes and isinstance(o.extra_attributes, dict):
                g = o.extra_attributes.get("Group") or o.extra_attributes.get("group")
                if g and str(g).strip() and str(g).strip().lower() not in ("nan", "none"):
                    groups_set.add(str(g).strip())
                t = o.extra_attributes.get("Type") or o.extra_attributes.get("type")
                if t and str(t).strip() and str(t).strip().lower() not in ("nan", "none"):
                    code = str(t).split("-")[0].strip().upper()
                    if code:
                        types_set.add(code)
            elif o.sales_type:
                code = str(o.sales_type).split("-")[0].strip().upper()
                if code:
                    types_set.add(code)
        available_groups = sorted(list(groups_set))
        available_types = sorted(list(types_set))

    return SettingsService.get_all_settings(
        db, available_groups=available_groups, available_types=available_types
    )


@router.put("", dependencies=[Depends(require_admin_context)])
def update_setting(
    request: Request,
    payload: SettingUpdatePayload = Body(...),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_admin_context),
):
    if payload.key == "not_submitted_notice":
        parsed = json.loads(payload.value) if payload.value and payload.value.strip().startswith("{") else {}
        client_ip = request.client.host if request.client else None
        res = SettingsService.set_not_submitted_notice(
            db,
            enabled=bool(parsed.get("enabled", False)),
            count=int(parsed.get("count", 0) or 0),
            acv_amount=float(parsed.get("acv_amount", 0.0) or 0.0),
            custom_text=str(parsed.get("custom_text") or ""),
            actor_id=ctx.user_id,
            actor_email=ctx.email,
            ip_address=client_ip,
        )
        return {"key": "not_submitted_notice", "value": json.dumps(res), "updated_at": res.get("updated_at")}

    updated = SettingsService.set_setting(
        db, key=payload.key, value=payload.value, description=payload.description
    )
    log_audit_event(
        db,
        "system_setting_updated",
        user_id=ctx.user_id,
        user_email=ctx.email,
        ip_address=request.client.host if request.client else None,
        details={"key": updated.key},
    )
    return {"key": updated.key, "value": updated.value, "updated_at": updated.updated_at.isoformat()}


@router.get("/not-submitted-notice")
def get_not_submitted_notice(
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_authenticated),
):
    """Return the active Not Submitted SFDC pending-update notice for management/admin users (hidden from KAM)."""
    if ctx and ctx.is_kam:
        return {
            "enabled": False,
            "count": 0,
            "acv_amount": 0.0,
            "website_count": 0,
            "website_acv": 0.0,
            "custom_text": "",
            "formatted_text": "",
            "active_text": None,
            "updated_at": None,
            "updated_by": None,
        }
    return SettingsService.get_not_submitted_notice(db)


@router.put("/not-submitted-notice", dependencies=[Depends(require_admin_context)])
def update_not_submitted_notice(
    request: Request,
    payload: NotSubmittedNoticeUpdatePayload = Body(...),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_admin_context),
):
    """Admin-only: enable/disable or update the daily Not Submitted count, ACV amount, and text (audit-logged)."""
    client_ip = request.client.host if request.client else None
    return SettingsService.set_not_submitted_notice(
        db,
        enabled=payload.enabled,
        count=payload.count,
        acv_amount=payload.acv_amount,
        custom_text=payload.custom_text,
        actor_id=ctx.user_id,
        actor_email=ctx.email,
        ip_address=client_ip,
    )


@router.get("/not-submitted-notice/logs", dependencies=[Depends(require_admin_context)])
def get_not_submitted_notice_logs(
    limit: int = 50,
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_admin_context),
):
    """Admin-only: return audit history of Not Submitted notice changes."""
    safe_limit = max(1, min(limit, 200))
    rows = (
        db.query(AuditLog)
        .filter(AuditLog.event_type == "not_submitted_notice_updated")
        .order_by(AuditLog.created_at.desc())
        .limit(safe_limit)
        .all()
    )
    logs_out = []
    for r in rows:
        parsed_details: dict[str, Any] = {}
        if r.details:
            try:
                parsed_details = json.loads(r.details)
            except Exception:
                parsed_details = {}
        logs_out.append({
            "id": r.id,
            "timestamp": r.created_at.isoformat() if r.created_at else None,
            "actor_email": r.user_email or "admin",
            "action": parsed_details.get("action", "updated"),
            "previous": parsed_details.get("previous"),
            "current": parsed_details.get("current"),
            "formatted_text": parsed_details.get("formatted_text"),
        })
    return {"logs": logs_out}
