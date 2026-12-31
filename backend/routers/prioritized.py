"""
FastAPI router for Prioritized Summary uploads, reconciliation preview/commit,
scoped summary queries, deal-row drill-down, and Excel exports.
- Preview / Commit: Admin only (`require_admin_context`).
- Summary / History / Deals / Exports: All authenticated portal roles (`require_portal_access`),
  with KAM owner filtering and masked "Uploaded by: Admin" for non-admins.
"""
from __future__ import annotations

import io
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.services.context import (
    UserContext,
    require_admin_context,
    require_portal_access,
)
from backend.services.prioritized_service import (
    PrioritizedService,
    PrioritizedValidationError,
)
from backend.services.schema_check import (
    PRIORITIZED_REQUIRED_TABLES,
    raise_db_endpoint_error,
)

router = APIRouter(prefix="/api/prioritized", tags=["prioritized"])

_MAX_UPLOAD_BYTES = 50 * 1024 * 1024


async def _read_excel_upload(file: UploadFile) -> tuple[bytes, str]:
    fname = (file.filename or "prioritized.xlsx").strip()
    if not fname.lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(status_code=400, detail="Please upload an Excel workbook (.xlsx or .xlsm).")
    content = await file.read()
    if len(content) > _MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="Uploaded file exceeds 50 MB limit.")
    return content, fname


@router.post("/preview")
async def preview_prioritized_upload(
    file: UploadFile = File(...),
    snapshot_date: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    _admin: UserContext = Depends(require_admin_context),
):
    content, fname = await _read_excel_upload(file)
    try:
        return PrioritizedService.preview_upload(
            db,
            file_bytes=content,
            file_name=fname,
            requested_date=snapshot_date,
        )
    except PrioritizedValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise_db_endpoint_error(
            db,
            exc,
            endpoint="/api/prioritized/preview",
            required_tables=PRIORITIZED_REQUIRED_TABLES,
        )


@router.post("/commit")
async def commit_prioritized_upload(
    request: Request,
    file: UploadFile = File(...),
    snapshot_date: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    admin: UserContext = Depends(require_admin_context),
):
    content, fname = await _read_excel_upload(file)
    ip_addr = request.client.host if request.client else None
    try:
        return PrioritizedService.commit_upload(
            db,
            file_bytes=content,
            file_name=fname,
            requested_date=snapshot_date,
            actor=admin,
            ip_address=ip_addr,
        )
    except PrioritizedValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise_db_endpoint_error(
            db,
            exc,
            endpoint="/api/prioritized/commit",
            required_tables=PRIORITIZED_REQUIRED_TABLES,
        )


@router.get("/history")
def list_prioritized_history(
    limit: int = Query(30, ge=1, le=100),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_portal_access),
):
    try:
        items = PrioritizedService.get_history(db, ctx, limit=limit)
        return {"items": items}
    except Exception as exc:
        raise_db_endpoint_error(
            db,
            exc,
            endpoint="/api/prioritized/history",
            required_tables=PRIORITIZED_REQUIRED_TABLES,
        )


@router.get("/summary")
def get_prioritized_summary(
    as_of: Optional[str] = Query(None),
    region: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_portal_access),
):
    try:
        return PrioritizedService.get_summary(db, ctx, as_of=as_of, region=region)
    except PrioritizedValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise_db_endpoint_error(
            db,
            exc,
            endpoint="/api/prioritized/summary",
            required_tables=PRIORITIZED_REQUIRED_TABLES,
        )


@router.get("/deals")
def get_prioritized_deals(
    row_id: str = Query(...),
    as_of: Optional[str] = Query(None),
    region: Optional[str] = Query(None),
    compare_as_of: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_portal_access),
):
    try:
        return PrioritizedService.get_deals_for_row(
            db,
            ctx,
            row_id=row_id,
            as_of=as_of,
            region=region,
            compare_as_of=compare_as_of,
        )
    except PrioritizedValidationError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise_db_endpoint_error(
            db,
            exc,
            endpoint="/api/prioritized/deals",
            required_tables=PRIORITIZED_REQUIRED_TABLES,
        )


@router.get("/export/summary")
def export_prioritized_summary(
    as_of: Optional[str] = Query(None),
    region: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_portal_access),
):
    try:
        xlsx_bytes, filename = PrioritizedService.export_summary_xlsx(
            db,
            ctx,
            as_of=as_of,
            region=region,
        )
    except PrioritizedValidationError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise_db_endpoint_error(
            db,
            exc,
            endpoint="/api/prioritized/export/summary",
            required_tables=PRIORITIZED_REQUIRED_TABLES,
        )

    return StreamingResponse(
        io.BytesIO(xlsx_bytes),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@router.get("/export/deals")
def export_prioritized_deals(
    row_id: str = Query(...),
    as_of: Optional[str] = Query(None),
    region: Optional[str] = Query(None),
    compare_as_of: Optional[str] = Query(None),
    accounts: Optional[str] = Query(None),
    owners: Optional[str] = Query(None),
    stages: Optional[str] = Query(None),
    forecast_categories: Optional[str] = Query(None),
    approval_statuses: Optional[str] = Query(None),
    filter_regions: Optional[str] = Query(None),
    business_units: Optional[str] = Query(None),
    close_months: Optional[str] = Query(None),
    baseline: Optional[str] = Query(None),
    only_new: bool = Query(False),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(require_portal_access),
):
    try:
        xlsx_bytes, filename = PrioritizedService.export_deals_xlsx(
            db,
            ctx,
            row_id=row_id,
            as_of=as_of,
            region=region,
            compare_as_of=compare_as_of,
            accounts=accounts,
            owners=owners,
            stages=stages,
            forecast_categories=forecast_categories,
            approval_statuses=approval_statuses,
            filter_regions=filter_regions,
            business_units=business_units,
            close_months=close_months,
            baseline=baseline,
            only_new=only_new,
        )
    except PrioritizedValidationError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise_db_endpoint_error(
            db,
            exc,
            endpoint="/api/prioritized/export/deals",
            required_tables=PRIORITIZED_REQUIRED_TABLES,
        )

    return StreamingResponse(
        io.BytesIO(xlsx_bytes),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )
