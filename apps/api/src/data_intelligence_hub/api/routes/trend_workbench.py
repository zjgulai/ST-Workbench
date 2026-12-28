"""起势 · 内容趋势观星台 REST API（/api/trend-workbench）。"""

from __future__ import annotations

import json
import uuid
from typing import Annotated, Any, NoReturn

from fastapi import APIRouter, HTTPException, Query, Response, status

from data_intelligence_hub.api.deps import AuthContextDep, SessionDep
from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.schemas.trend_workbench import (
    BriefApproveRequest,
    BriefCreateRequest,
    BriefUpdateRequest,
    DraftCreateRequest,
    DraftLockRequest,
    DraftRegenerateRequest,
    DraftUpdateRequest,
    SourcesTelemetryResponse,
)
from data_intelligence_hub.services.live_quota_ledger import (
    build_phase2_live_engines,
)
from data_intelligence_hub.services.source_balance_probe import (
    cached_balances,
    probe_source_balances,
)
from data_intelligence_hub.services.trend_workbench_service import (
    TrendWorkbenchConflictError,
    TrendWorkbenchNotFoundError,
    TrendWorkbenchValidationError,
    approve_brief,
    create_brief,
    create_draft,
    ensure_evidence_boundary,
    export_brief,
    export_draft,
    get_brief,
    get_draft,
    get_overview,
    list_briefs,
    list_drafts,
    lock_draft,
    regenerate_draft,
    update_brief,
    update_draft,
)
from data_intelligence_hub.services.trend_workbench_sources import (
    SOURCES_EXPORT_FILENAME,
    build_sources_export,
    build_sources_registry,
)
from data_intelligence_hub.services.trend_workbench_telemetry import (
    build_sources_telemetry,
)
from data_intelligence_hub.services.trend_workbench_virals import (
    get_viral_mechanism_detail,
    get_virals_summary,
)
from data_intelligence_hub.services.trend_workbench_voc import (
    get_voc_summary,
    list_voc_records,
)

router = APIRouter(prefix="/api/trend-workbench", tags=["trend-workbench"])


def _raise_domain_error(exc: Exception) -> NoReturn:
    if isinstance(exc, TrendWorkbenchNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc
    if isinstance(exc, TrendWorkbenchValidationError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    if isinstance(exc, TrendWorkbenchConflictError):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail=str(exc)
        ) from exc
    raise exc


def _user_label(context: AuthContextDep) -> str | None:
    user = context.user
    name = getattr(user, "name", None)
    if isinstance(name, str) and name.strip():
        return name.strip()
    email = getattr(user, "email", None)
    if isinstance(email, str) and email.strip():
        return email.strip()
    return None


@router.get("/voc/summary")
async def get_trend_workbench_voc_summary(
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    result = await get_voc_summary(session, context.workspace.id)
    return ensure_evidence_boundary(result)


@router.get("/voc/records")
async def list_trend_workbench_voc_records(
    session: SessionDep,
    context: AuthContextDep,
    frame: Annotated[str | None, Query()] = None,
    platform: Annotated[str | None, Query()] = None,
    angle: Annotated[str | None, Query()] = None,
    product_line: Annotated[str | None, Query()] = None,
    q: Annotated[str | None, Query()] = None,
    page: Annotated[int | None, Query(ge=1)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=200)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict[str, Any]:
    result = await list_voc_records(
        session,
        context.workspace.id,
        frame=frame or None,
        platform=platform or None,
        angle=angle or None,
        product_line=product_line or None,
        q=q or None,
        page=page,
        page_size=page_size,
        limit=limit,
        offset=offset,
    )
    return ensure_evidence_boundary(result)


@router.get("/virals/summary")
async def get_trend_workbench_virals_summary(
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    result = await get_virals_summary(session, context.workspace.id)
    return ensure_evidence_boundary(result)


@router.get("/virals/mechanisms/{cluster_id}")
async def get_trend_workbench_viral_mechanism(
    cluster_id: str,
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    try:
        result = await get_viral_mechanism_detail(
            session, context.workspace.id, cluster_id
        )
    except ValueError as exc:
        if "mechanism_cluster_not_found" in str(exc):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="mechanism_cluster_not_found",
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    return ensure_evidence_boundary(result)


@router.get("/briefs")
async def list_trend_workbench_briefs(
    session: SessionDep,
    context: AuthContextDep,
    status_value: Annotated[str | None, Query(alias="status")] = None,
    profile_id: Annotated[uuid.UUID | None, Query()] = None,
    q: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict[str, Any]:
    try:
        return await list_briefs(
            session,
            context.workspace.id,
            status=status_value or None,
            profile_id=profile_id,
            q=q or None,
            limit=limit,
            offset=offset,
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.post("/briefs", status_code=status.HTTP_201_CREATED)
async def create_trend_workbench_brief(
    payload: BriefCreateRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    try:
        return await create_brief(
            session,
            context.workspace,
            payload.model_dump(exclude_unset=True),
            created_by=context.user.id,
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.get("/briefs/{brief_id}")
async def get_trend_workbench_brief(
    brief_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    try:
        return await get_brief(session, context.workspace.id, brief_id)
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.patch("/briefs/{brief_id}")
async def update_trend_workbench_brief(
    brief_id: uuid.UUID,
    payload: BriefUpdateRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    try:
        return await update_brief(
            session,
            context.workspace.id,
            brief_id,
            updates=payload.model_dump(exclude_unset=True),
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.post("/briefs/{brief_id}/approve")
async def approve_trend_workbench_brief(
    brief_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
    payload: BriefApproveRequest | None = None,
) -> dict[str, Any]:
    request = payload or BriefApproveRequest()
    try:
        return await approve_brief(
            session,
            context.workspace,
            brief_id,
            decided_by=request.decided_by,
            approval_note=request.approval_note,
            generate_draft=request.generate_draft,
            user_name=_user_label(context),
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.get("/briefs/{brief_id}/export")
async def export_trend_workbench_brief(
    brief_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
    format: Annotated[str, Query()] = "md",
) -> Response:
    try:
        content, media_type, filename = await export_brief(
            session, context.workspace.id, brief_id, fmt=format
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"'
        },
    )


@router.get("/drafts")
async def list_trend_workbench_drafts(
    session: SessionDep,
    context: AuthContextDep,
    status_value: Annotated[str | None, Query(alias="status")] = None,
    brief_id: Annotated[uuid.UUID | None, Query()] = None,
    profile_id: Annotated[uuid.UUID | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict[str, Any]:
    try:
        return await list_drafts(
            session,
            context.workspace.id,
            status=status_value or None,
            brief_id=brief_id,
            profile_id=profile_id,
            limit=limit,
            offset=offset,
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.post("/drafts", status_code=status.HTTP_201_CREATED)
async def create_trend_workbench_draft(
    payload: DraftCreateRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    try:
        return await create_draft(
            session,
            context.workspace,
            brief_id=payload.brief_id,
            country_code=payload.country_code,
            locale=payload.locale,
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.get("/drafts/{draft_id}")
async def get_trend_workbench_draft(
    draft_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    try:
        return await get_draft(session, context.workspace.id, draft_id)
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.patch("/drafts/{draft_id}")
async def update_trend_workbench_draft(
    draft_id: uuid.UUID,
    payload: DraftUpdateRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    try:
        return await update_draft(
            session,
            context.workspace.id,
            draft_id,
            updates=payload.model_dump(exclude_unset=True),
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.post("/drafts/{draft_id}/regenerate")
async def regenerate_trend_workbench_draft(
    draft_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
    payload: DraftRegenerateRequest | None = None,
) -> dict[str, Any]:
    request = payload or DraftRegenerateRequest()
    try:
        return await regenerate_draft(
            session,
            context.workspace.id,
            draft_id,
            preserve_checklist=request.preserve_checklist,
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.post("/drafts/{draft_id}/lock")
async def lock_trend_workbench_draft(
    draft_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
    payload: DraftLockRequest | None = None,
) -> dict[str, Any]:
    request = payload or DraftLockRequest()
    try:
        return await lock_draft(
            session,
            context.workspace,
            draft_id,
            approval_checklist=[
                item.model_dump() for item in request.approval_checklist
            ],
            locked_by=request.locked_by,
            user_name=_user_label(context),
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)


@router.get("/drafts/{draft_id}/export")
async def export_trend_workbench_draft(
    draft_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
    format: Annotated[str, Query()] = "md",
) -> Response:
    try:
        content, media_type, filename = await export_draft(
            session, context.workspace.id, draft_id, fmt=format
        )
    except (
        TrendWorkbenchNotFoundError,
        TrendWorkbenchValidationError,
        TrendWorkbenchConflictError,
    ) as exc:
        _raise_domain_error(exc)
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"'
        },
    )


@router.get("/overview")
async def get_trend_workbench_overview(
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    result = await get_overview(session, context.workspace)
    return ensure_evidence_boundary(result)


@router.get("/sources/registry")
async def get_trend_workbench_sources_registry(
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    del context
    settings = get_settings()
    phase2 = await build_phase2_live_engines(
        session,
        settings=settings,
        balances=cached_balances(settings),
    )
    return ensure_evidence_boundary(
        build_sources_registry(settings, phase2_live_engines=phase2)
    )


@router.post("/sources/probe-balances")
async def probe_trend_workbench_source_balances(
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    return await probe_source_balances(
        session,
        context.workspace,
        settings=get_settings(),
    )


@router.get("/sources/telemetry", response_model=SourcesTelemetryResponse)
async def get_trend_workbench_sources_telemetry(
    session: SessionDep,
    context: AuthContextDep,
    window_days: Annotated[int, Query(ge=1, le=30)] = 7,
    events_limit: Annotated[int, Query(ge=1, le=100)] = 30,
) -> SourcesTelemetryResponse:
    result = await build_sources_telemetry(
        session,
        context.workspace.id,
        settings=get_settings(),
        window_days=window_days,
        events_limit=events_limit,
    )
    return SourcesTelemetryResponse.model_validate(result)


@router.get("/sources/export")
async def export_trend_workbench_sources_registry(
    context: AuthContextDep,
) -> Response:
    del context
    payload = build_sources_export()
    return Response(
        content=json.dumps(payload, ensure_ascii=False, indent=2),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="{SOURCES_EXPORT_FILENAME}"'
        },
    )
