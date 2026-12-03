"""
Explorer Router — /v2/explorer/... and /api/v2/explorer/...
Endpoints:
- GET /v2/explorer/columns?as_of=
- POST /v2/explorer/rows
- POST /v2/explorer/export
- GET /v2/explorer/reconcile?as_of=
- GET /v2/explorer/quick-filters?as_of=
"""
from typing import Optional, Any, Dict, List
from fastapi import APIRouter, Depends, Query, HTTPException, Response
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.services.context import UserContext, get_user_context, require_portal_access
from backend.services.scopes import FilterSpec
from backend.services.explorer_service import (
    ExplorerService,
    ExplorerRowsRequest,
    ExplorerExportRequest,
)

router = APIRouter(
    prefix="/api/v2/explorer",
    tags=["v2-explorer"],
    dependencies=[Depends(require_portal_access)],
)


def _enforce_kam_filter_spec(
    filter_spec: Optional[FilterSpec],
    ctx: Optional[UserContext],
    default_sales_types: Optional[List[str]] = None,
    default_period: str = "all_periods",
) -> Optional[FilterSpec]:
    if ctx and getattr(ctx, "is_kam", False):
        fs = (
            filter_spec.model_copy()
            if filter_spec
            else FilterSpec(
                sales_types=default_sales_types if default_sales_types is not None else ["all"],
                period=default_period,
            )
        )
        fs.user_context = ctx
        fs.allowed_owners = list(ctx.all_owner_names)
        return fs
    return filter_spec


@router.get("/columns")
def get_explorer_columns(
    as_of: Optional[str] = Query(None),
    include_optional: bool = Query(False),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    svc = ExplorerService(db)
    snap = svc.resolve_snapshot(as_of)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot found for requested as_of date.")
    columns = svc.get_columns_meta(snap, user_context=ctx, include_optional=include_optional)
    optional_columns = svc.get_optional_columns_meta(start_pos=len(columns) + 1)
    return {
        "snapshot_id": snap.id,
        "snapshot_date": snap.snapshot_date.isoformat(),
        "total_columns": len(columns),
        "columns": columns,
        "optional_columns": optional_columns,
    }


@router.get("/rows")
def get_explorer_rows_get(
    as_of: Optional[str] = Query(None),
    sort: Optional[str] = Query(None),
    sort_dir: Optional[str] = Query("asc"),
    page: int = Query(1),
    page_size: int = Query(50),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    svc = ExplorerService(db)
    snap = svc.resolve_snapshot(as_of)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot found.")
    eff_fs = _enforce_kam_filter_spec(None, ctx)
    rows, total_count, total_acv = svc.query_rows(
        snap=snap,
        filter_spec=eff_fs,
        filters=[],
        or_filters=[],
        sort=sort,
        sort_dir=sort_dir,
        page=page,
        page_size=page_size,
    )
    return {
        "snapshot_id": snap.id,
        "total_rows": total_count,
        "total_acv": total_acv,
        "page": page,
        "page_size": page_size,
        "rows": rows,
    }


@router.post("/rows")
def get_explorer_rows(
    payload: ExplorerRowsRequest,
    as_of: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    svc = ExplorerService(db)
    resolved_as_of = as_of or (payload.filter_spec.as_of if payload.filter_spec else None)
    snap = svc.resolve_snapshot(resolved_as_of)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot found.")

    eff_fs = _enforce_kam_filter_spec(payload.filter_spec, ctx)
    rows, total_count, total_acv = svc.query_rows(
        snap=snap,
        filter_spec=eff_fs,
        filters=payload.filters,
        or_filters=payload.or_filters,
        sort=payload.sort,
        sort_dir=payload.sort_dir,
        page=payload.page,
        page_size=payload.page_size,
    )

    other_types_excluded = svc.get_other_types_excluded(snap, eff_fs)

    return {
        "snapshot_id": snap.id,
        "snapshot_date": snap.snapshot_date.isoformat(),
        "page": payload.page,
        "page_size": payload.page_size,
        "total_count": total_count,
        "total_acv": total_acv,
        "rows": rows,
        "other_types_excluded": other_types_excluded,
    }


@router.post("/export")
def export_explorer_data(
    payload: ExplorerExportRequest,
    as_of: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    svc = ExplorerService(db)
    resolved_as_of = as_of or (payload.filter_spec.as_of if payload.filter_spec else None)
    snap = svc.resolve_snapshot(resolved_as_of)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot found.")

    eff_fs = _enforce_kam_filter_spec(payload.filter_spec, ctx)
    try:
        buf, filename, media_type = svc.export_data(
            snap=snap,
            filter_spec=eff_fs,
            filters=payload.filters,
            or_filters=payload.or_filters,
            sort=payload.sort,
            sort_dir=payload.sort_dir,
            export_format=payload.format,
            row_cap=10000,
            include_contacts=payload.include_contacts,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    return StreamingResponse(
        buf,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@router.post("/download")
def download_explorer_data(
    payload: ExplorerRowsRequest,
    as_of: Optional[str] = Query(None),
    format: str = Query("xlsx"),
    rows: str = Query("all"),
    include_contacts: Optional[bool] = Query(None),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    """
    Unified Data Explorer download endpoint:
    - Format: 'xlsx' or 'csv'
    - Rows: 'all' (all snapshot rows) or 'filtered' (only rows matching current filters)
    Preserves exact 172 columns, original row order, and appends added custom columns.
    """
    from backend.services.full_excel_export_service import FullExcelExportService
    from sqlalchemy import and_
    from backend.models.opportunity import Opportunity

    svc = ExplorerService(db)
    resolved_as_of = as_of or (payload.filter_spec.as_of if payload.filter_spec else None)
    snap = svc.resolve_snapshot(resolved_as_of)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot found.")

    eff_fs = _enforce_kam_filter_spec(payload.filter_spec, ctx)
    opp_ids = None
    if (rows or "").strip().lower() == "filtered":
        conditions = [Opportunity.snapshot_id == snap.id]
        more_conds = svc.build_conditions(eff_fs, payload.filters, payload.or_filters)
        conditions.extend(more_conds)
        matching = db.query(Opportunity.opportunity_id_18).filter(and_(*conditions)).all()
        opp_ids = [m[0] for m in matching if m[0]]

    export_svc = FullExcelExportService(db)
    buf, filename, media_type = export_svc.generate_export(
        snapshot_id=snap.id,
        opp_ids=opp_ids,
        export_format=format,
        user_context=ctx,
        include_contacts=include_contacts,
    )
    return StreamingResponse(
        buf,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@router.get("/download")
def download_explorer_data_get(
    as_of: Optional[str] = Query(None),
    format: str = Query("xlsx"),
    rows: str = Query("all"),
    include_contacts: Optional[bool] = Query(None),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    from backend.services.full_excel_export_service import FullExcelExportService

    svc = ExplorerService(db)
    snap = svc.resolve_snapshot(as_of)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot found.")

    export_svc = FullExcelExportService(db)
    buf, filename, media_type = export_svc.generate_export(
        snapshot_id=snap.id,
        opp_ids=None,
        export_format=format,
        user_context=ctx,
        include_contacts=include_contacts,
    )
    return StreamingResponse(
        buf,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@router.get("/reconcile")
def reconcile_explorer_get(
    as_of: Optional[str] = Query(None),
    sales_types: Optional[List[str]] = Query(None),
    period: Optional[str] = Query(None),
    include_deleted_lost: bool = Query(False),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    svc = ExplorerService(db)
    snap = svc.resolve_snapshot(as_of)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot found.")
    filter_spec = None
    if sales_types or period or not include_deleted_lost:
        filter_spec = FilterSpec(
            sales_types=sales_types or [],
            period=period or "all_periods",
            include_deleted_lost=include_deleted_lost,
        )
    filter_spec = _enforce_kam_filter_spec(filter_spec, ctx)
    return svc.reconcile_snapshot(snap, filter_spec=filter_spec, user_context=ctx)


@router.post("/reconcile")
def reconcile_explorer_post(
    payload: Optional[ExplorerRowsRequest] = None,
    as_of: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    svc = ExplorerService(db)
    resolved_as_of = as_of or (payload.filter_spec.as_of if payload and payload.filter_spec else None)
    snap = svc.resolve_snapshot(resolved_as_of)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot found.")
    eff_fs = _enforce_kam_filter_spec(payload.filter_spec if payload else None, ctx)
    return svc.reconcile_snapshot(
        snap,
        filter_spec=eff_fs,
        filters=payload.filters if payload else None,
        or_filters=payload.or_filters if payload else None,
        user_context=ctx,
    )


@router.get("/quick-filters")
def get_quick_filters(
    as_of: Optional[str] = Query(None),
    include_deleted_lost: bool = Query(False),
    db: Session = Depends(get_db),
    ctx: UserContext = Depends(get_user_context),
):
    svc = ExplorerService(db)
    snap = svc.resolve_snapshot(as_of)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot found.")
    return svc.get_quick_filter_options(snap, user_context=ctx, include_deleted_lost=include_deleted_lost)
