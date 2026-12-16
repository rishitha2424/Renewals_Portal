"""
FastAPI router for Customer Contacts and Excel Upload Management.
- Opportunity contact view: Admin, Management, and KAM (KAM restricted to own deals).
- Global contacts directory: Management & Admin.
- Manual CRUD, Excel template download, preview, commit, and upload history: Admin only.
"""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.services.context import (
    UserContext,
    require_admin_context,
    require_authenticated,
    require_management_or_admin,
)
from backend.services.customer_contact_service import (
    ContactValidationError,
    CustomerContactService,
)
from backend.services.schema_check import (
    CUSTOMER_CONTACTS_REQUIRED_TABLES,
    raise_db_endpoint_error,
)

router = APIRouter(prefix="/api/contacts", tags=["customer-contacts"])


class ContactPayload(BaseModel):
    opportunity_id: Optional[str] = None
    account_name: Optional[str] = None
    contact_name: Optional[str] = ""
    email: str
    phone: Optional[str] = None
    position: Optional[str] = None
    decision_authority: Optional[str] = None


class ContactUpdatePayload(BaseModel):
    opportunity_id: Optional[str] = None
    account_name: Optional[str] = None
    contact_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    position: Optional[str] = None
    decision_authority: Optional[str] = None


def _client_ip(request: Request) -> Optional[str]:
    return request.client.host if request.client else None


@router.get("/template")
def download_contacts_template(
    ctx: UserContext = Depends(require_admin_context),
):
    buf = CustomerContactService.generate_template_xlsx()
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="customer_contacts_template.xlsx"'},
    )


@router.get("/uploads")
def get_contact_upload_history(
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_admin_context),
):
    try:
        return {"items": CustomerContactService(db).list_upload_history(limit=limit)}
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(exc, db, "/api/contacts/uploads", required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES)


@router.post("/upload/preview")
async def preview_contacts_upload(
    file: UploadFile = File(...),
    replace_all: bool = Form(False),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_admin_context),
):
    raw = await file.read()
    try:
        return CustomerContactService(db).preview_excel_upload(raw, replace_all=replace_all)
    except ContactValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(exc, db, "/api/contacts/upload/preview", required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES)


@router.post("/upload/commit")
async def commit_contacts_upload(
    request: Request,
    file: UploadFile = File(...),
    replace_all: bool = Form(False),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_admin_context),
):
    raw = await file.read()
    try:
        return CustomerContactService(db).commit_excel_upload(
            ctx=ctx,
            file_bytes=raw,
            filename=file.filename or "contacts.xlsx",
            replace_all=replace_all,
            ip_address=_client_ip(request),
        )
    except ContactValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(exc, db, "/api/contacts/upload/commit", required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES)


@router.get("/opportunity/{opp_id}")
def get_opportunity_contacts(
    opp_id: str,
    snapshot_id: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_authenticated),
):
    try:
        return CustomerContactService(db).get_contacts_for_opportunity(ctx, opp_id, snapshot_id=snapshot_id)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except ContactValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(exc, db, "/api/contacts/opportunity", required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES)


@router.get("")
def list_contacts(
    search: Optional[str] = Query(None),
    scope: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_management_or_admin),
):
    try:
        return CustomerContactService(db).list_contacts(
            search=search,
            scope=scope,
            page=page,
            page_size=page_size,
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(exc, db, "/api/contacts", required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES)


@router.post("")
def create_contact(
    payload: ContactPayload,
    request: Request,
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_admin_context),
):
    try:
        item, created = CustomerContactService(db).create_or_upsert_contact(
            ctx=ctx,
            opportunity_id=payload.opportunity_id,
            account_name=payload.account_name,
            contact_name=payload.contact_name,
            email=payload.email,
            phone=payload.phone,
            position=payload.position,
            decision_authority=payload.decision_authority,
            ip_address=_client_ip(request),
        )
        return {"item": item, "created": created}
    except ContactValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(exc, db, "/api/contacts", required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES)


@router.put("/{contact_id}")
def update_contact(
    contact_id: str,
    payload: ContactUpdatePayload,
    request: Request,
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_admin_context),
):
    try:
        fields_set = getattr(payload, "model_fields_set", set())
        phone_arg = "" if ("phone" in fields_set and payload.phone is None) else payload.phone
        position_arg = "" if ("position" in fields_set and payload.position is None) else payload.position
        da_arg = "" if ("decision_authority" in fields_set and payload.decision_authority is None) else payload.decision_authority
        item = CustomerContactService(db).update_contact(
            ctx=ctx,
            contact_id=contact_id,
            opportunity_id=payload.opportunity_id,
            account_name=payload.account_name,
            contact_name=payload.contact_name,
            email=payload.email,
            phone=phone_arg,
            position=position_arg,
            decision_authority=da_arg,
            ip_address=_client_ip(request),
        )
        if item is None:
            raise HTTPException(status_code=404, detail="Customer contact not found.")
        return {"item": item}
    except ContactValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(exc, db, "/api/contacts/{contact_id}", required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES)


@router.delete("/{contact_id}")
def delete_contact(
    contact_id: str,
    request: Request,
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_admin_context),
):
    try:
        deleted = CustomerContactService(db).delete_contact(
            ctx=ctx,
            contact_id=contact_id,
            ip_address=_client_ip(request),
        )
        if not deleted:
            raise HTTPException(status_code=404, detail="Customer contact not found.")
        return {"status": "deleted", "id": contact_id}
    except HTTPException:
        raise
    except Exception as exc:
        raise_db_endpoint_error(exc, db, "/api/contacts/{contact_id}", required_tables=CUSTOMER_CONTACTS_REQUIRED_TABLES)

