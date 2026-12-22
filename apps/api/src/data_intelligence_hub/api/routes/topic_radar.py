"""欧洲多语种社媒话题雷达 REST API。"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, NoReturn

from fastapi import APIRouter, HTTPException, Query, Response, status

from data_intelligence_hub.api.deps import AuthContextDep, SessionDep
from data_intelligence_hub.schemas.topic_radar import (
    BatchAutoUpdateRequest,
    BatchStatusRequest,
    CollectionRunResponse,
    ExplorationThemesResponse,
    ItemUpdateRequest,
    KeywordBatchRequest,
    ProfileCreateRequest,
    ProfileExploreRequest,
    ProfileResponse,
    RefreshItemResponse,
    SchedulerItemResult,
    SchedulerRunRequest,
    SchedulerRunResponse,
    SubmissionResponse,
    TopicRadarItemListResponse,
    TopicRadarItemResponse,
)
from data_intelligence_hub.services.topic_radar_service import (
    CollectionRunSummary,
    SubmissionOutcome,
    TopicItemFilters,
    TopicRadarError,
    TopicRadarNotFoundError,
    TopicRadarValidationError,
    batch_update_auto_update,
    batch_update_status,
    create_profile,
    export_items,
    generate_exploration_themes,
    get_profile,
    list_items,
    list_profiles,
    refresh_item,
    run_due_auto_updates,
    submit_keyword_batch,
    submit_profile_exploration,
    update_item,
)
from data_intelligence_hub.topic_radar_constants import (
    AUTO_UPDATE_INTERVAL_HOURS,
    CATEGORY_LINE_LABELS,
    CATEGORY_LINES,
    DEFAULT_TOP_N,
    LOCALE_LABELS,
    PLATFORM_LABELS,
    PLATFORM_METRIC_SPECS,
    SUPPORTED_LOCALES,
    SUPPORTED_PLATFORMS,
    TOPIC_STATUS_LABELS,
    TOPIC_STATUSES,
    WORD_TYPE_LABELS,
    WORD_TYPES,
)

router = APIRouter(prefix="/api/topic-radar", tags=["topic-radar"])


def _raise_domain_error(exc: Exception) -> NoReturn:
    if isinstance(exc, TopicRadarValidationError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    if isinstance(exc, TopicRadarNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)
        ) from exc
    if isinstance(exc, TopicRadarError):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)
        ) from exc
    raise exc


def _run_response(run: CollectionRunSummary) -> CollectionRunResponse:
    return CollectionRunResponse(
        task_run_id=run.task_run_id,
        task_id=run.task_id,
        source_id=run.source_id,
        platform=run.platform,
        keyword=run.keyword,
        status=run.status,
        records_count=run.records_count,
        error_message=run.error_message,
        raw_record_ids=list(run.raw_record_ids),
    )


def _submission_response(outcome: SubmissionOutcome) -> SubmissionResponse:
    return SubmissionResponse(
        runs=[_run_response(run) for run in outcome.runs],
        items_created=outcome.stats.created,
        items_updated=outcome.stats.updated,
        items_merged=outcome.stats.merged,
        items_skipped=outcome.stats.skipped,
        retention_archived=outcome.retention_archived,
        top_n=outcome.top_n,
        themes_submitted=outcome.themes_submitted,
    )


def _item_response(item: Any) -> TopicRadarItemResponse:
    return TopicRadarItemResponse.model_validate(item)


def _parse_filters(
    *,
    locale: str | None,
    platform: str | None,
    category_line: str | None,
    word_type: str | None,
    status_value: str | None,
    q: str | None,
    profile_id: uuid.UUID | None,
    sort: str,
    limit: int,
    offset: int,
) -> TopicItemFilters:
    return TopicItemFilters(
        locale=locale or None,
        platform=platform or None,
        category_line=category_line or None,
        word_type=word_type or None,
        status=status_value or None,
        q=q or None,
        profile_id=profile_id,
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.get("/meta")
async def get_topic_radar_meta(context: AuthContextDep) -> dict[str, Any]:
    del context
    return {
        "locales": [
            {"value": locale, "label": LOCALE_LABELS[locale]}
            for locale in SUPPORTED_LOCALES
        ],
        "platforms": [
            {"value": platform, "label": PLATFORM_LABELS[platform]}
            for platform in SUPPORTED_PLATFORMS
        ],
        "category_lines": [
            {"value": category, "label": CATEGORY_LINE_LABELS[category]}
            for category in CATEGORY_LINES
        ],
        "word_types": [
            {"value": word_type, "label": WORD_TYPE_LABELS[word_type]}
            for word_type in WORD_TYPES
        ],
        "statuses": [
            {"value": status_value, "label": TOPIC_STATUS_LABELS[status_value]}
            for status_value in TOPIC_STATUSES
        ],
        "metric_specs": PLATFORM_METRIC_SPECS,
        "default_top_n": DEFAULT_TOP_N,
        "auto_update_interval_hours": AUTO_UPDATE_INTERVAL_HOURS,
    }


@router.post(
    "/profiles",
    response_model=ProfileResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_topic_radar_profile(
    payload: ProfileCreateRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> ProfileResponse:
    try:
        profile = await create_profile(
            session,
            context.workspace,
            name=payload.name,
            target_locale=payload.target_locale,
            category_line=payload.category_line,
            product_name=payload.product_name,
            audience=payload.audience,
            pain_points=payload.pain_points,
            scenarios=payload.scenarios,
            selling_points=payload.selling_points,
            project_id=payload.project_id,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return ProfileResponse.model_validate(profile)


@router.get("/profiles", response_model=list[ProfileResponse])
async def list_topic_radar_profiles(
    session: SessionDep,
    context: AuthContextDep,
) -> list[ProfileResponse]:
    profiles = await list_profiles(session, context.workspace.id)
    return [ProfileResponse.model_validate(profile) for profile in profiles]


@router.get("/profiles/{profile_id}", response_model=ProfileResponse)
async def get_topic_radar_profile(
    profile_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
) -> ProfileResponse:
    profile = await get_profile(session, context.workspace.id, profile_id)
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="profile_not_found"
        )
    return ProfileResponse.model_validate(profile)


@router.get(
    "/profiles/{profile_id}/themes",
    response_model=ExplorationThemesResponse,
)
async def preview_topic_radar_themes(
    profile_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
) -> ExplorationThemesResponse:
    profile = await get_profile(session, context.workspace.id, profile_id)
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="profile_not_found"
        )
    themes = generate_exploration_themes(profile)
    return ExplorationThemesResponse.model_validate(
        {
            "profile_id": profile.id,
            "locale": profile.target_locale,
            "category_line": profile.category_line,
            "themes": themes,
        }
    )


@router.post(
    "/profiles/{profile_id}/explore",
    response_model=SubmissionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def submit_topic_radar_exploration(
    profile_id: uuid.UUID,
    payload: ProfileExploreRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> SubmissionResponse:
    themes = (
        [(theme.keyword, theme.word_type) for theme in payload.themes]
        if payload.themes is not None
        else None
    )
    try:
        outcome = await submit_profile_exploration(
            session,
            context.workspace,
            profile_id=profile_id,
            platforms=payload.platforms,
            theme_keys=payload.theme_keys,
            themes=themes,
            top_n=payload.top_n,
            auto_update_enabled=payload.auto_update_enabled,
            max_results=payload.max_results,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return _submission_response(outcome)


@router.post(
    "/keywords/batch",
    response_model=SubmissionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def submit_topic_radar_keywords(
    payload: KeywordBatchRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> SubmissionResponse:
    try:
        outcome = await submit_keyword_batch(
            session,
            context.workspace,
            keywords=payload.keywords,
            platforms=payload.platforms,
            locale=payload.locale,
            category_line=payload.category_line,
            word_type=payload.word_type,
            profile_id=payload.profile_id,
            top_n=payload.top_n,
            auto_update_enabled=payload.auto_update_enabled,
            max_results=payload.max_results,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return _submission_response(outcome)


@router.get("/items", response_model=TopicRadarItemListResponse)
async def list_topic_radar_items(
    session: SessionDep,
    context: AuthContextDep,
    locale: Annotated[str | None, Query()] = None,
    platform: Annotated[str | None, Query()] = None,
    category_line: Annotated[str | None, Query()] = None,
    word_type: Annotated[str | None, Query()] = None,
    status_value: Annotated[str | None, Query(alias="status")] = None,
    q: Annotated[str | None, Query()] = None,
    profile_id: Annotated[uuid.UUID | None, Query()] = None,
    sort: Annotated[str, Query()] = "heat_desc",
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TopicRadarItemListResponse:
    filters = _parse_filters(
        locale=locale,
        platform=platform,
        category_line=category_line,
        word_type=word_type,
        status_value=status_value,
        q=q,
        profile_id=profile_id,
        sort=sort,
        limit=limit,
        offset=offset,
    )
    try:
        items, total = await list_items(session, context.workspace.id, filters)
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return TopicRadarItemListResponse(
        items=[_item_response(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/items/export")
async def export_topic_radar_items(
    session: SessionDep,
    context: AuthContextDep,
    format: Annotated[str, Query()] = "csv",
    locale: Annotated[str | None, Query()] = None,
    platform: Annotated[str | None, Query()] = None,
    category_line: Annotated[str | None, Query()] = None,
    word_type: Annotated[str | None, Query()] = None,
    status_value: Annotated[str | None, Query(alias="status")] = None,
    q: Annotated[str | None, Query()] = None,
    profile_id: Annotated[uuid.UUID | None, Query()] = None,
    sort: Annotated[str, Query()] = "heat_desc",
) -> Response:
    filters = _parse_filters(
        locale=locale,
        platform=platform,
        category_line=category_line,
        word_type=word_type,
        status_value=status_value,
        q=q,
        profile_id=profile_id,
        sort=sort,
        limit=50,
        offset=0,
    )
    try:
        outcome = await export_items(
            session, context.workspace.id, filters, export_format=format
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return Response(
        content=outcome.content,
        media_type=outcome.media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{outcome.filename}"'
        },
    )


@router.patch("/items/{item_id}", response_model=TopicRadarItemResponse)
async def update_topic_radar_item(
    item_id: uuid.UUID,
    payload: ItemUpdateRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> TopicRadarItemResponse:
    try:
        item = await update_item(
            session,
            context.workspace.id,
            item_id,
            status=payload.status,
            auto_update_enabled=payload.auto_update_enabled,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return _item_response(item)


@router.post("/items/status", response_model=list[TopicRadarItemResponse])
async def batch_update_topic_radar_status(
    payload: BatchStatusRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> list[TopicRadarItemResponse]:
    try:
        items = await batch_update_status(
            session,
            context.workspace.id,
            payload.item_ids,
            payload.status,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return [_item_response(item) for item in items]


@router.post("/items/auto-update", response_model=list[TopicRadarItemResponse])
async def batch_update_topic_radar_auto_update(
    payload: BatchAutoUpdateRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> list[TopicRadarItemResponse]:
    try:
        items = await batch_update_auto_update(
            session,
            context.workspace.id,
            payload.item_ids,
            payload.auto_update_enabled,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return [_item_response(item) for item in items]


@router.post(
    "/items/{item_id}/refresh",
    response_model=RefreshItemResponse,
)
async def refresh_topic_radar_item(
    item_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
) -> RefreshItemResponse:
    try:
        outcome = await refresh_item(session, context.workspace, item_id)
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return RefreshItemResponse(
        item=_item_response(outcome.item),
        run=_run_response(outcome.run),
    )


@router.post("/scheduler/run", response_model=SchedulerRunResponse)
async def run_topic_radar_scheduler(
    session: SessionDep,
    context: AuthContextDep,
    payload: SchedulerRunRequest | None = None,
) -> SchedulerRunResponse:
    request = payload or SchedulerRunRequest()
    now: datetime | None = request.now
    try:
        outcome = await run_due_auto_updates(
            session,
            context.workspace,
            now=now,
            force=request.force,
            limit=request.limit,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return SchedulerRunResponse(
        processed=outcome.processed,
        succeeded=outcome.succeeded,
        failed=outcome.failed,
        results=[
            SchedulerItemResult(
                item_id=item.item_id,
                platform=item.platform,
                locale=item.locale,
                keyword=item.keyword,
                status=item.status,
                heat_delta=item.heat_delta,
                task_run_id=item.task_run_id,
                error=item.error,
            )
            for item in outcome.results
        ],
    )
