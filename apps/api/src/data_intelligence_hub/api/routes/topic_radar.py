"""欧洲多语种社媒话题雷达与 15 列 Hashtag 地图 REST API。"""

from __future__ import annotations

import asyncio
import base64
import binascii
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Annotated, Any, NoReturn
from urllib.parse import quote

from fastapi import (
    APIRouter,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from starlette.datastructures import UploadFile as StarletteUploadFile

from data_intelligence_hub.api.deps import AuthContextDep, SessionDep
from data_intelligence_hub.collectors.outbound_policy import CollectionPolicyDenied
from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.schemas.topic_radar import (
    AnalyticsSummaryResponse,
    BatchAutoUpdateRequest,
    BatchClassifyRequest,
    BatchClassifyResponse,
    BatchStatusRequest,
    BotMutationBatchRequest,
    BotMutationBatchResponse,
    CollectionRunResponse,
    EuVariantsExpandRequest,
    EuVariantsExpandResponse,
    ExaExpandRequest,
    ExaExpandResponse,
    ExplorationThemesResponse,
    ImportResponse,
    ImportRowError,
    ItemUpdateRequest,
    KeywordBatchRequest,
    KeywordCooccurrenceExpandRequest,
    KeywordCooccurrenceExpandResponse,
    ProfileCreateRequest,
    ProfileExploreRequest,
    ProfileResponse,
    RefreshItemResponse,
    SchedulerItemResult,
    SchedulerRunRequest,
    SchedulerRunResponse,
    SeoKeywordCommitRequest,
    SeoKeywordCommitResponse,
    SeoKeywordParseResponse,
    SocialSeedCommitRequest,
    SocialSeedCommitResponse,
    SocialSeedParseResponse,
    SubmissionResponse,
    Tk2yTopVideosExpandRequest,
    Tk2yTopVideosExpandResponse,
    TopicRadarItemListResponse,
    TopicRadarItemResponse,
)
from data_intelligence_hub.services.exa_topic_expand import (
    ExaExpandUnavailableError,
    ExaExpandUpstreamError,
    exa_expand_disabled_message,
    expand_profile_with_exa,
)
from data_intelligence_hub.services.live_quota_ledger import (
    ProviderQuotaExceededError,
    resolve_active_topic_provider,
)
from data_intelligence_hub.services.social_bot_mutations import (
    apply_feishu_bot_mutations,
)
from data_intelligence_hub.services.social_expansion_engine import (
    expand_keyword_cooccurrence,
    expand_tk_2y_top_videos,
)
from data_intelligence_hub.services.social_seed_importer import (
    commit_social_seeds,
    estimate_social_seed_quota,
    parse_social_seeds,
)
from data_intelligence_hub.services.social_variant_verifier import (
    expand_eu_locale_variants,
)
from data_intelligence_hub.services.social_wide_table_exporter import (
    export_v5_candidate_pool_xlsx,
)
from data_intelligence_hub.services.topic_radar_metrics import (
    resolve_item_hashtag_display,
)
from data_intelligence_hub.services.topic_radar_seo import (
    estimate_seo_parse_quota,
    parse_seo_keywords,
)
from data_intelligence_hub.services.topic_radar_service import (
    CollectionRunSummary,
    SubmissionOutcome,
    TopicItemFilters,
    TopicRadarError,
    TopicRadarNotFoundError,
    TopicRadarQuotaExceededError,
    TopicRadarValidationError,
    batch_classify_items,
    batch_update_auto_update,
    batch_update_status,
    classify_live_verification_state,
    commit_seo_keywords,
    compute_item_freshness,
    compute_workspace_topic_counts,
    create_profile,
    export_items,
    generate_exploration_themes,
    get_analytics_summary,
    get_profile,
    import_items,
    list_items,
    list_profiles,
    refresh_item,
    run_due_auto_updates,
    sanitize_volume_caliber_note,
    submit_keyword_batch,
    submit_profile_exploration,
    update_item,
)
from data_intelligence_hub.topic_radar_constants import (
    APPLICABLE_CATEGORY_OPTIONS,
    AUTO_COLLECT_PLATFORMS,
    AUTO_UPDATE_INTERVAL_HOURS,
    CATEGORY_LINE_LABELS,
    CATEGORY_LINES,
    CORE_EU_COUNTRY_CODES,
    COUNTRY_CODES,
    COUNTRY_LABELS,
    COUNTRY_LOCALE_MAP,
    DATA_ORIGIN_LABELS,
    DATA_ORIGINS,
    DEFAULT_TOP_N,
    HEAT_TRENDS,
    LOCALE_LABELS,
    MARKETING_CHANNELS,
    PLATFORM_CALIBER_SPECS,
    PLATFORM_LABELS,
    PLATFORM_METRIC_SPECS,
    PLATFORM_SHORT_CODES,
    PRODUCT_LINE_SUBCATEGORIES,
    PRODUCT_LINE_TREE,
    PRODUCT_LINES,
    RELEVANCE_LEVELS,
    SEO_EXTENSION_COLUMNS,
    SOURCE_TYPE_IMPORT,
    SOURCE_TYPE_MANUAL,
    STANDARD_EXCEL_COLUMNS,
    STANDARD_EXCEL_SHEET_NAME,
    STAT_CALIBERS,
    SUPPORTED_LOCALES,
    SUPPORTED_PLATFORMS,
    TAG_TYPES,
    TARGET_AUDIENCE_OPTIONS,
    TOPIC_STATUS_LABELS,
    TOPIC_STATUSES,
    USAGE_PRIORITIES,
    WORD_TYPE_LABELS,
    WORD_TYPES,
    locale_to_country,
    platform_default_stat_caliber,
    platform_to_short_code,
    word_type_to_tag_type,
)

router = APIRouter(prefix="/api/topic-radar", tags=["topic-radar"])


def _raise_domain_error(exc: Exception) -> NoReturn:
    if isinstance(exc, CollectionPolicyDenied):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": exc.code, "message": exc.reason},
        ) from exc
    if isinstance(exc, (TopicRadarQuotaExceededError, ProviderQuotaExceededError)):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=exc.to_detail(),
        ) from exc
    if isinstance(exc, ExaExpandUnavailableError):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": exc.code, "message": exc.message},
        ) from exc
    if isinstance(exc, ExaExpandUpstreamError):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": exc.code, "message": exc.message},
        ) from exc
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
    payload = TopicRadarItemResponse.model_validate(item).model_dump()
    freshness_status, stale_hours = compute_item_freshness(item.last_collected_at)
    payload.update(
        {
            "platform_code": platform_to_short_code(item.platform),
            "hashtag_display": resolve_item_hashtag_display(
                item.keyword, item.seo_seed_keyword, item.seed_keyword
            ),
            "country_code": item.country_code or locale_to_country(item.locale),
            "tag_type": item.tag_type or word_type_to_tag_type(item.word_type),
            "stat_caliber": item.stat_caliber
            or platform_default_stat_caliber(item.platform),
            "freshness_status": freshness_status,
            "stale_hours": stale_hours,
            "manual_maintenance": (
                item.platform == "facebook"
                or item.source_type in {SOURCE_TYPE_MANUAL, SOURCE_TYPE_IMPORT}
            ),
            "live_verification_state": classify_live_verification_state(item),
            "volume_caliber_note": sanitize_volume_caliber_note(
                item.volume_caliber_note, item.platform
            ),
            "scene_tag": getattr(item, "scene_tag", None),
            "discovery_track": getattr(item, "discovery_track", None) or "business_seed",
            "source_search_keyword": getattr(item, "source_search_keyword", None),
            "source_video_count": int(getattr(item, "source_video_count", 0) or 0),
            "reference_market": getattr(item, "reference_market", None),
            "needs_market_variant": bool(getattr(item, "needs_market_variant", False)),
        }
    )
    return TopicRadarItemResponse.model_validate(payload)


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
    country_code: str | None = None,
    stat_caliber: str | None = None,
    tag_type: str | None = None,
    applicable_category: str | None = None,
    target_audience: str | None = None,
    relevance_level: str | None = None,
    usage_priority: str | None = None,
    marketing_channel: str | None = None,
    heat_trend: str | None = None,
    source_type: str | None = None,
    freshness_status: str | None = None,
    data_origin: str | None = None,
    product_line: str | None = None,
    scene_tag: str | None = None,
    discovery_track: str | None = None,
    needs_market_variant: bool | None = None,
    reference_market: str | None = None,
    source_search_keyword: str | None = None,
    sort_by: str | None = None,
    sort_dir: str | None = None,
    exclude_rejected: bool = True,
    include_rejected: bool = False,
) -> TopicItemFilters:
    return TopicItemFilters(
        locale=locale or None,
        platform=platform or None,
        category_line=category_line or None,
        word_type=word_type or None,
        status=status_value or None,
        q=q or None,
        profile_id=profile_id,
        country_code=country_code or None,
        stat_caliber=stat_caliber or None,
        tag_type=tag_type or None,
        applicable_category=applicable_category or None,
        target_audience=target_audience or None,
        relevance_level=relevance_level or None,
        usage_priority=usage_priority or None,
        marketing_channel=marketing_channel or None,
        heat_trend=heat_trend or None,
        source_type=source_type or None,
        freshness_status=freshness_status or None,
        data_origin=data_origin or None,
        product_line=product_line or None,
        scene_tag=scene_tag or None,
        discovery_track=discovery_track or None,
        needs_market_variant=needs_market_variant,
        reference_market=reference_market or None,
        source_search_keyword=source_search_keyword or None,
        sort=sort,
        sort_by=sort_by or None,
        sort_dir=sort_dir or None,
        exclude_rejected=exclude_rejected,
        include_rejected=include_rejected,
        limit=limit,
        offset=offset,
    )


@router.get("/meta")
async def get_topic_radar_meta(context: AuthContextDep) -> dict[str, Any]:
    del context
    settings = get_settings()
    exa_enabled, exa_hint = exa_expand_disabled_message(settings)
    return {
        "locales": [
            {"value": locale, "label": LOCALE_LABELS[locale]}
            for locale in SUPPORTED_LOCALES
        ],
        "country_codes": [
            {
                "value": code,
                "label": COUNTRY_LABELS[code],
                "locale": COUNTRY_LOCALE_MAP[code],
                "is_core_eu": code in CORE_EU_COUNTRY_CODES,
            }
            for code in COUNTRY_CODES
        ],
        "country_locale_map": COUNTRY_LOCALE_MAP,
        "platforms": [
            {
                "value": platform,
                "label": PLATFORM_LABELS[platform],
                "short_code": PLATFORM_SHORT_CODES[platform],
                "auto_collect": platform in AUTO_COLLECT_PLATFORMS,
            }
            for platform in SUPPORTED_PLATFORMS
        ],
        "platform_short_codes": PLATFORM_SHORT_CODES,
        "platform_caliber_specs": PLATFORM_CALIBER_SPECS,
        "category_lines": [
            {"value": category, "label": CATEGORY_LINE_LABELS[category]}
            for category in CATEGORY_LINES
        ],
        "word_types": [
            {"value": word_type, "label": WORD_TYPE_LABELS[word_type]}
            for word_type in WORD_TYPES
        ],
        "tag_types": [{"value": tag, "label": tag} for tag in TAG_TYPES],
        "stat_calibers": [{"value": c, "label": c} for c in STAT_CALIBERS],
        "heat_trends": [{"value": t, "label": t} for t in HEAT_TRENDS],
        "relevance_levels": [{"value": r, "label": r} for r in RELEVANCE_LEVELS],
        "usage_priorities": [{"value": p, "label": p} for p in USAGE_PRIORITIES],
        "marketing_channels": [
            {"value": ch, "label": ch} for ch in MARKETING_CHANNELS
        ],
        "applicable_categories": [
            {"value": c, "label": c} for c in APPLICABLE_CATEGORY_OPTIONS
        ],
        "target_audiences": [
            {"value": a, "label": a} for a in TARGET_AUDIENCE_OPTIONS
        ],
        "statuses": [
            {"value": status_value, "label": TOPIC_STATUS_LABELS[status_value]}
            for status_value in TOPIC_STATUSES
        ],
        "metric_specs": PLATFORM_METRIC_SPECS,
        "standard_excel_columns": list(STANDARD_EXCEL_COLUMNS),
        "excel_sheet_name": STANDARD_EXCEL_SHEET_NAME,
        "product_lines": [
            {
                "value": entry["value"],
                "label": entry["label"],
                "priority": entry["priority"],
                "sub_categories": [
                    str(category["value"])
                    for category in entry.get("categories", [])
                ],
            }
            for entry in PRODUCT_LINE_TREE
        ],
        "product_line_tree": PRODUCT_LINE_TREE,
        "product_line_values": list(PRODUCT_LINES),
        "sub_categories": list(PRODUCT_LINE_SUBCATEGORIES),
        "seo_extension_columns": list(SEO_EXTENSION_COLUMNS),
        "network_mode": settings.collection_network_mode,
        "effective_network_mode": settings.effective_collection_network_mode,
        "active_topic_provider": resolve_active_topic_provider(settings),
        "configured_topic_provider": settings.effective_topic_radar_provider,
        "exa_expand_enabled": exa_enabled,
        "exa_expand_hint": exa_hint,
        "data_origins": [
            {"value": origin, "label": DATA_ORIGIN_LABELS[origin]}
            for origin in DATA_ORIGINS
        ],
        "default_top_n": DEFAULT_TOP_N,
        "auto_update_interval_hours": AUTO_UPDATE_INTERVAL_HOURS,
        "scheduler_enabled": bool(settings.scheduler_enabled),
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
            country_code=payload.country_code,
            category_line=payload.category_line,
            sub_category=payload.sub_category,
            product_name=payload.product_name,
            audience=payload.audience,
            pain_points=payload.pain_points,
            scenarios=payload.scenarios,
            selling_points=payload.selling_points,
            product_attributes=payload.product_attributes,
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


@router.post(
    "/profiles/{profile_id}/exa-expand",
    response_model=ExaExpandResponse,
)
async def expand_topic_radar_profile_with_exa(
    profile_id: uuid.UUID,
    payload: ExaExpandRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> ExaExpandResponse:
    profile = await get_profile(session, context.workspace.id, profile_id)
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="profile_not_found"
        )
    try:
        outcome = await expand_profile_with_exa(
            session,
            context.workspace,
            profile,
            num_results=payload.num_results,
            auto_collect=payload.auto_collect,
            selected_keywords=payload.selected_keywords,
            platforms=payload.platforms,
            top_n=payload.top_n,
            max_results=payload.max_results,
            word_type=payload.word_type,
        )
    except (
        TopicRadarError,
        ProviderQuotaExceededError,
        ExaExpandUnavailableError,
        ExaExpandUpstreamError,
    ) as exc:
        _raise_domain_error(exc)
    await session.commit()
    submission_payload = (
        _submission_response(outcome.submission).model_dump()
        if outcome.submission is not None
        else None
    )
    return ExaExpandResponse.model_validate(
        {
            "profile_id": outcome.profile_id,
            "locale": outcome.locale,
            "country_code": outcome.country_code,
            "query": outcome.query,
            "num_results_requested": outcome.num_results_requested,
            "results_count": outcome.results_count,
            "cost_usd": outcome.cost_usd,
            "candidates": outcome.candidates,
            "sources": outcome.sources,
            "auto_collect": outcome.auto_collect,
            "submitted_keywords": outcome.submitted_keywords,
            "submission": submission_payload,
        }
    )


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
            country_code=payload.country_code,
            category_line=payload.category_line,
            word_type=payload.word_type,
            tag_type=payload.tag_type,
            meaning_zh=payload.meaning_zh,
            stat_caliber=payload.stat_caliber,
            applicable_categories=payload.applicable_categories,
            target_audiences=payload.target_audiences,
            relevance_level=payload.relevance_level,
            usage_priority=payload.usage_priority,
            marketing_channels=payload.marketing_channels,
            owner_name=payload.owner_name,
            status=payload.status,
            profile_id=payload.profile_id,
            top_n=payload.top_n,
            auto_update_enabled=payload.auto_update_enabled,
            max_results=payload.max_results,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return _submission_response(outcome)


@router.post(
    "/items/import",
    response_model=ImportResponse,
    status_code=status.HTTP_200_OK,
)
async def import_topic_radar_items(
    session: SessionDep,
    context: AuthContextDep,
    file: Annotated[UploadFile, File()],
    clean_example_prefix: Annotated[bool, Form()] = True,
) -> ImportResponse:
    content = await file.read()
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="上传文件内容为空",
        )
    try:
        outcome = await import_items(
            session,
            context.workspace,
            content=content,
            filename=file.filename or "import.xlsx",
            clean_example_prefix=clean_example_prefix,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return ImportResponse(
        total_rows=outcome.total_rows,
        imported=outcome.imported,
        merged=outcome.merged,
        skipped=outcome.skipped,
        errors=[
            ImportRowError(row=e.row, field=e.field, message=e.message)
            for e in outcome.errors
        ],
        sheet_name=outcome.sheet_name,
        format=outcome.format,
    )


async def _query_topic_items(
    session: SessionDep,
    workspace_id: uuid.UUID,
    *,
    locale: str | None,
    platform: str | None,
    category_line: str | None,
    word_type: str | None,
    status_value: str | None,
    q: str | None,
    profile_id: uuid.UUID | None,
    country_code: str | None,
    stat_caliber: str | None,
    tag_type: str | None,
    applicable_category: str | None,
    target_audience: str | None,
    relevance_level: str | None,
    usage_priority: str | None,
    marketing_channel: str | None,
    heat_trend: str | None,
    source_type: str | None,
    freshness_status: str | None,
    data_origin: str | None,
    product_line: str | None,
    scene_tag: str | None,
    discovery_track: str | None,
    needs_market_variant: bool | None,
    reference_market: str | None,
    source_search_keyword: str | None,
    sort: str,
    sort_by: str | None,
    sort_dir: str | None,
    exclude_rejected: bool,
    include_rejected: bool,
    limit: int,
    offset: int,
    page: int | None,
    page_size: int | None,
) -> TopicRadarItemListResponse:
    resolved_limit = page_size if page_size is not None else limit
    resolved_offset = (page - 1) * resolved_limit if page is not None else offset
    filters = _parse_filters(
        locale=locale,
        platform=platform,
        category_line=category_line,
        word_type=word_type,
        status_value=status_value,
        q=q,
        profile_id=profile_id,
        country_code=country_code,
        stat_caliber=stat_caliber,
        tag_type=tag_type,
        applicable_category=applicable_category,
        target_audience=target_audience,
        relevance_level=relevance_level,
        usage_priority=usage_priority,
        marketing_channel=marketing_channel,
        heat_trend=heat_trend,
        source_type=source_type,
        freshness_status=freshness_status,
        data_origin=data_origin,
        product_line=product_line,
        scene_tag=scene_tag,
        discovery_track=discovery_track,
        needs_market_variant=needs_market_variant,
        reference_market=reference_market,
        source_search_keyword=source_search_keyword,
        sort=sort,
        sort_by=sort_by,
        sort_dir=sort_dir,
        exclude_rejected=exclude_rejected,
        include_rejected=include_rejected,
        limit=resolved_limit,
        offset=resolved_offset,
    )
    try:
        items, total = await list_items(session, workspace_id, filters)
        topic_counts = await compute_workspace_topic_counts(session, workspace_id)
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return TopicRadarItemListResponse(
        items=[_item_response(item) for item in items],
        total=total,
        limit=resolved_limit,
        offset=resolved_offset,
        topic_counts=topic_counts,
    )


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
    country_code: Annotated[str | None, Query()] = None,
    stat_caliber: Annotated[str | None, Query()] = None,
    tag_type: Annotated[str | None, Query()] = None,
    applicable_category: Annotated[str | None, Query()] = None,
    target_audience: Annotated[str | None, Query()] = None,
    relevance_level: Annotated[str | None, Query()] = None,
    usage_priority: Annotated[str | None, Query()] = None,
    marketing_channel: Annotated[str | None, Query()] = None,
    heat_trend: Annotated[str | None, Query()] = None,
    source_type: Annotated[str | None, Query()] = None,
    freshness_status: Annotated[str | None, Query()] = None,
    data_origin: Annotated[str | None, Query()] = None,
    product_line: Annotated[str | None, Query()] = None,
    scene_tag: Annotated[str | None, Query()] = None,
    discovery_track: Annotated[str | None, Query()] = None,
    needs_market_variant: Annotated[bool | None, Query()] = None,
    reference_market: Annotated[str | None, Query()] = None,
    source_search_keyword: Annotated[str | None, Query()] = None,
    sort: Annotated[str, Query()] = "default",
    sort_by: Annotated[str | None, Query()] = None,
    sort_dir: Annotated[str | None, Query()] = None,
    exclude_rejected: Annotated[bool, Query()] = True,
    include_rejected: Annotated[bool, Query()] = False,
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    page: Annotated[int | None, Query(ge=1)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=500)] = None,
) -> TopicRadarItemListResponse:
    return await _query_topic_items(
        session,
        context.workspace.id,
        locale=locale,
        platform=platform,
        category_line=category_line,
        word_type=word_type,
        status_value=status_value,
        q=q,
        profile_id=profile_id,
        country_code=country_code,
        stat_caliber=stat_caliber,
        tag_type=tag_type,
        applicable_category=applicable_category,
        target_audience=target_audience,
        relevance_level=relevance_level,
        usage_priority=usage_priority,
        marketing_channel=marketing_channel,
        heat_trend=heat_trend,
        source_type=source_type,
        freshness_status=freshness_status,
        data_origin=data_origin,
        product_line=product_line,
        scene_tag=scene_tag,
        discovery_track=discovery_track,
        needs_market_variant=needs_market_variant,
        reference_market=reference_market,
        source_search_keyword=source_search_keyword,
        sort=sort,
        sort_by=sort_by,
        sort_dir=sort_dir,
        exclude_rejected=exclude_rejected,
        include_rejected=include_rejected,
        limit=limit,
        offset=offset,
        page=page,
        page_size=page_size,
    )


@router.get("/candidates", response_model=TopicRadarItemListResponse)
async def list_topic_radar_candidates(
    session: SessionDep,
    context: AuthContextDep,
    locale: Annotated[str | None, Query()] = None,
    platform: Annotated[str | None, Query()] = None,
    category_line: Annotated[str | None, Query()] = None,
    word_type: Annotated[str | None, Query()] = None,
    status_value: Annotated[str | None, Query(alias="status")] = "candidate",
    q: Annotated[str | None, Query()] = None,
    profile_id: Annotated[uuid.UUID | None, Query()] = None,
    country_code: Annotated[str | None, Query()] = None,
    stat_caliber: Annotated[str | None, Query()] = None,
    tag_type: Annotated[str | None, Query()] = None,
    applicable_category: Annotated[str | None, Query()] = None,
    target_audience: Annotated[str | None, Query()] = None,
    relevance_level: Annotated[str | None, Query()] = None,
    usage_priority: Annotated[str | None, Query()] = None,
    marketing_channel: Annotated[str | None, Query()] = None,
    heat_trend: Annotated[str | None, Query()] = None,
    source_type: Annotated[str | None, Query()] = None,
    freshness_status: Annotated[str | None, Query()] = None,
    data_origin: Annotated[str | None, Query()] = None,
    product_line: Annotated[str | None, Query()] = None,
    scene_tag: Annotated[str | None, Query()] = None,
    discovery_track: Annotated[str | None, Query()] = None,
    needs_market_variant: Annotated[bool | None, Query()] = None,
    reference_market: Annotated[str | None, Query()] = None,
    source_search_keyword: Annotated[str | None, Query()] = None,
    sort: Annotated[str, Query()] = "default",
    sort_by: Annotated[str | None, Query()] = None,
    sort_dir: Annotated[str | None, Query()] = None,
    exclude_rejected: Annotated[bool, Query()] = True,
    include_rejected: Annotated[bool, Query()] = False,
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    page: Annotated[int | None, Query(ge=1)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=500)] = None,
) -> TopicRadarItemListResponse:
    return await _query_topic_items(
        session,
        context.workspace.id,
        locale=locale,
        platform=platform,
        category_line=category_line,
        word_type=word_type,
        status_value=status_value,
        q=q,
        profile_id=profile_id,
        country_code=country_code,
        stat_caliber=stat_caliber,
        tag_type=tag_type,
        applicable_category=applicable_category,
        target_audience=target_audience,
        relevance_level=relevance_level,
        usage_priority=usage_priority,
        marketing_channel=marketing_channel,
        heat_trend=heat_trend,
        source_type=source_type,
        freshness_status=freshness_status,
        data_origin=data_origin,
        product_line=product_line,
        scene_tag=scene_tag,
        discovery_track=discovery_track,
        needs_market_variant=needs_market_variant,
        reference_market=reference_market,
        source_search_keyword=source_search_keyword,
        sort=sort,
        sort_by=sort_by,
        sort_dir=sort_dir,
        exclude_rejected=exclude_rejected,
        include_rejected=include_rejected,
        limit=limit,
        offset=offset,
        page=page,
        page_size=page_size,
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
    country_code: Annotated[str | None, Query()] = None,
    stat_caliber: Annotated[str | None, Query()] = None,
    tag_type: Annotated[str | None, Query()] = None,
    applicable_category: Annotated[str | None, Query()] = None,
    target_audience: Annotated[str | None, Query()] = None,
    relevance_level: Annotated[str | None, Query()] = None,
    usage_priority: Annotated[str | None, Query()] = None,
    marketing_channel: Annotated[str | None, Query()] = None,
    heat_trend: Annotated[str | None, Query()] = None,
    source_type: Annotated[str | None, Query()] = None,
    freshness_status: Annotated[str | None, Query()] = None,
    data_origin: Annotated[str | None, Query()] = None,
    product_line: Annotated[str | None, Query()] = None,
    include_seo_cols: Annotated[bool, Query()] = False,
    sort: Annotated[str, Query()] = "default",
    sort_by: Annotated[str | None, Query()] = None,
    sort_dir: Annotated[str | None, Query()] = None,
    exclude_rejected: Annotated[bool, Query()] = True,
    include_rejected: Annotated[bool, Query()] = False,
) -> Response:
    filters = _parse_filters(
        locale=locale,
        platform=platform,
        category_line=category_line,
        word_type=word_type,
        status_value=status_value,
        q=q,
        profile_id=profile_id,
        country_code=country_code,
        stat_caliber=stat_caliber,
        tag_type=tag_type,
        applicable_category=applicable_category,
        target_audience=target_audience,
        relevance_level=relevance_level,
        usage_priority=usage_priority,
        marketing_channel=marketing_channel,
        heat_trend=heat_trend,
        source_type=source_type,
        freshness_status=freshness_status,
        data_origin=data_origin,
        product_line=product_line,
        sort=sort,
        sort_by=sort_by,
        sort_dir=sort_dir,
        exclude_rejected=exclude_rejected,
        include_rejected=include_rejected,
        limit=50,
        offset=0,
    )
    try:
        outcome = await export_items(
            session,
            context.workspace.id,
            filters,
            export_format=format,
            include_seo_cols=include_seo_cols,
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
            session, context.workspace.id, item_id,
            updates=payload.model_dump(exclude_unset=True),
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return _item_response(item)


@router.post(
    "/items/batch-classify",
    response_model=BatchClassifyResponse,
)
async def batch_classify_topic_radar_items(
    payload: BatchClassifyRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> BatchClassifyResponse:
    try:
        items = await batch_classify_items(
            session,
            context.workspace.id,
            payload.item_ids,
            usage_priority=payload.usage_priority,
            relevance_level=payload.relevance_level,
            marketing_channels=payload.marketing_channels,
            owner_name=payload.owner_name,
            status=payload.status,
            tag_type=payload.tag_type,
            applicable_categories=payload.applicable_categories,
            target_audiences=payload.target_audiences,
            auto_update_enabled=payload.auto_update_enabled,
            promote_to_monitored=payload.promote_to_monitored,
            mc_action=payload.mc_action,
            owner_name_set="owner_name" in payload.model_fields_set,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return BatchClassifyResponse(
        updated_count=len(items),
        items=[_item_response(item) for item in items],
    )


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


REFRESH_DEDUPE_TTL_SECONDS = 8.0


@dataclass
class _InFlightRefresh:
    event: asyncio.Event = field(default_factory=asyncio.Event)
    response: RefreshItemResponse | None = None
    error: BaseException | None = None


_refresh_inflight: dict[tuple[uuid.UUID, uuid.UUID], _InFlightRefresh] = {}
_refresh_recent_cache: dict[
    tuple[uuid.UUID, uuid.UUID], tuple[float, RefreshItemResponse]
] = {}
_refresh_idem_cache: dict[
    tuple[uuid.UUID, uuid.UUID, str], tuple[float, RefreshItemResponse]
] = {}


def reset_refresh_dedupe_state() -> None:
    """清空单条刷新进程内合并锁与短时去重缓存（供测试隔离使用）。"""
    _refresh_inflight.clear()
    _refresh_recent_cache.clear()
    _refresh_idem_cache.clear()


def _normalize_idempotency_key(raw: str | None) -> str | None:
    if raw is None:
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    return cleaned[:128]


def _prune_refresh_caches(now_mono: float) -> None:
    expired_items = [
        item_key
        for item_key, (expires_at, _) in _refresh_recent_cache.items()
        if expires_at <= now_mono
    ]
    for item_key in expired_items:
        _refresh_recent_cache.pop(item_key, None)
    expired_idems = [
        idem_cache_key
        for idem_cache_key, (expires_at, _) in _refresh_idem_cache.items()
        if expires_at <= now_mono
    ]
    for idem_cache_key in expired_idems:
        _refresh_idem_cache.pop(idem_cache_key, None)


def _cached_refresh_response(
    item_key: tuple[uuid.UUID, uuid.UUID],
    idem_key: str | None,
    now_mono: float,
) -> RefreshItemResponse | None:
    _prune_refresh_caches(now_mono)
    if idem_key is not None:
        idem_entry = _refresh_idem_cache.get((item_key[0], item_key[1], idem_key))
        if idem_entry is not None and idem_entry[0] > now_mono:
            return idem_entry[1].model_copy(update={"deduped": True})
    entry = _refresh_recent_cache.get(item_key)
    if entry is not None and entry[0] > now_mono:
        return entry[1].model_copy(update={"deduped": True})
    return None


@router.post(
    "/items/{item_id}/refresh",
    response_model=RefreshItemResponse,
)
async def refresh_topic_radar_item(
    item_id: uuid.UUID,
    session: SessionDep,
    context: AuthContextDep,
    x_idempotency_key: Annotated[str | None, Header(alias="X-Idempotency-Key")] = None,
) -> RefreshItemResponse:
    workspace_id = context.workspace.id
    item_key = (workspace_id, item_id)
    idem_key = _normalize_idempotency_key(x_idempotency_key)
    now_mono = time.monotonic()

    cached = _cached_refresh_response(item_key, idem_key, now_mono)
    if cached is not None:
        return cached

    existing_flight = _refresh_inflight.get(item_key)
    if existing_flight is not None:
        await existing_flight.event.wait()
        if existing_flight.error is not None:
            if isinstance(existing_flight.error, TopicRadarError):
                _raise_domain_error(existing_flight.error)
            raise existing_flight.error
        if existing_flight.response is not None:
            return existing_flight.response.model_copy(update={"deduped": True})

    flight = _InFlightRefresh()
    _refresh_inflight[item_key] = flight
    try:
        outcome = await refresh_item(session, context.workspace, item_id)
        response = RefreshItemResponse(
            item=_item_response(outcome.item),
            run=_run_response(outcome.run),
            previous_primary_volume=outcome.previous_primary_volume,
            volume_delta=outcome.volume_delta,
            deduped=False,
        )
    except BaseException as exc:
        flight.error = exc
        if isinstance(exc, TopicRadarError):
            _raise_domain_error(exc)
        raise
    else:
        expires_at = time.monotonic() + REFRESH_DEDUPE_TTL_SECONDS
        _refresh_recent_cache[item_key] = (expires_at, response)
        if idem_key is not None:
            _refresh_idem_cache[(workspace_id, item_id, idem_key)] = (
                expires_at,
                response,
            )
        flight.response = response
        return response
    finally:
        _refresh_inflight.pop(item_key, None)
        flight.event.set()


@router.post("/scheduler/run", response_model=SchedulerRunResponse)
async def run_topic_radar_scheduler(
    session: SessionDep,
    context: AuthContextDep,
    payload: SchedulerRunRequest | None = None,
    max_items: Annotated[int | None, Query(ge=1, le=500)] = None,
) -> SchedulerRunResponse:
    request = payload or SchedulerRunRequest()
    now: datetime | None = request.now
    resolved_max_items = (
        max_items if max_items is not None else request.max_items
    )
    try:
        outcome = await run_due_auto_updates(
            session,
            context.workspace,
            now=now,
            force=request.force,
            limit=request.limit,
            max_items=resolved_max_items,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return SchedulerRunResponse(
        processed=outcome.processed,
        succeeded=outcome.succeeded,
        failed=outcome.failed,
        refreshed_count=outcome.refreshed_count,
        failed_count=outcome.failed_count,
        remaining_due_count=outcome.remaining_due_count,
        network_mode=outcome.network_mode,
        results=[
            SchedulerItemResult(
                item_id=item.item_id,
                platform=item.platform,
                locale=item.locale,
                keyword=item.keyword,
                status=item.status,
                heat_delta=item.heat_delta,
                heat_trend=item.heat_trend,
                task_run_id=item.task_run_id,
                error=item.error,
            )
            for item in outcome.results
        ],
    )


@router.get("/analytics", response_model=AnalyticsSummaryResponse)
@router.get("/analytics/summary", response_model=AnalyticsSummaryResponse)
async def get_topic_radar_analytics_summary(
    session: SessionDep,
    context: AuthContextDep,
    min_n: Annotated[int, Query(ge=1, le=100)] = 3,
    product_line: Annotated[str | None, Query()] = None,
) -> AnalyticsSummaryResponse:
    summary = await get_analytics_summary(
        session, context.workspace.id, min_n=min_n, product_line=product_line
    )
    return AnalyticsSummaryResponse.model_validate(summary)

@router.post("/seo-keywords/parse", response_model=SeoKeywordParseResponse)
async def parse_seo_keywords_route(
    request: Request,
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    content_type = request.headers.get("content-type", "").lower()
    raw_text: str | None = None
    file_content: bytes | None = None
    filename: str | None = None
    default_platforms: list[str] | None = None
    if content_type.startswith("multipart/form-data") or content_type.startswith(
        "application/x-www-form-urlencoded"
    ):
        form = await request.form()
        raw_value = form.get("raw_text")
        raw_text = raw_value if isinstance(raw_value, str) else None
        file_value = form.get("file")
        if isinstance(file_value, (StarletteUploadFile, UploadFile)):
            file_content = await file_value.read()
            filename = file_value.filename
        platform_values = [
            value
            for value in form.getlist("default_platforms")
            if isinstance(value, str)
        ]
        if platform_values:
            default_platforms = platform_values
    else:
        try:
            payload = await request.json()
        except (ValueError, binascii.Error) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="请求 JSON 无法解析",
            ) from exc
        if not isinstance(payload, dict):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="请求体必须为 JSON 对象",
            )
        value = payload.get("raw_text")
        raw_text = value if isinstance(value, str) else None
        filename_value = payload.get("filename")
        filename = filename_value if isinstance(filename_value, str) else None
        platforms_value = payload.get("default_platforms")
        if isinstance(platforms_value, list):
            default_platforms = [str(item) for item in platforms_value]
        file_base64 = payload.get("file_base64")
        if file_base64 is not None:
            if not isinstance(file_base64, str) or not file_base64.strip():
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="file_base64 必须为非空字符串",
                )
            try:
                file_content = base64.b64decode(file_base64, validate=True)
            except (binascii.Error, ValueError) as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="file_base64 不是合法 Base64",
                ) from exc
            if not file_content:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="上传文件内容为空",
                )
    if not (raw_text and raw_text.strip()) and not file_content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="raw_text 或文件内容不能为空",
        )
    parsed = parse_seo_keywords(
        raw_text=raw_text,
        file_content=file_content,
        filename=filename,
        default_platforms=default_platforms,
    )
    parsed["quota_estimate"] = await estimate_seo_parse_quota(
        session,
        context.workspace.id,
        parsed["candidates"],
        settings=get_settings(),
    )
    return parsed

@router.post("/seo-keywords/commit", response_model=SeoKeywordCommitResponse)
async def commit_seo_keywords_route(
    payload: SeoKeywordCommitRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> SeoKeywordCommitResponse:
    try:
        outcome = await commit_seo_keywords(
            session,
            context.workspace,
            candidates=[c.model_dump() for c in payload.candidates],
            platforms=payload.platforms,
            collect_mode=payload.collect_mode,
            top_n=payload.top_n,
            auto_update_enabled=payload.auto_update_enabled,
            max_results=payload.max_results,
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    return SeoKeywordCommitResponse(
        items_created=outcome.items_created,
        items_updated=outcome.items_updated,
        items_skipped=outcome.items_skipped,
        runs=[_run_response(run) for run in outcome.runs],
        collect_mode=outcome.collect_mode,
        live_batch_capped=outcome.live_batch_capped,
        max_live_batch_limit=outcome.max_live_batch_limit,
    )


@router.post("/social-seeds/parse", response_model=SocialSeedParseResponse)
async def parse_social_seeds_route(
    request: Request,
    session: SessionDep,
    context: AuthContextDep,
) -> dict[str, Any]:
    content_type = request.headers.get("content-type", "").lower()
    raw_text: str | None = None
    file_content: bytes | None = None
    filename: str | None = None
    source_market: str | None = None
    target_markets: list[str] | None = None
    default_platforms: list[str] | None = None
    if content_type.startswith("multipart/form-data") or content_type.startswith(
        "application/x-www-form-urlencoded"
    ):
        form = await request.form()
        raw_value = form.get("raw_text")
        raw_text = raw_value if isinstance(raw_value, str) else None
        market_value = form.get("source_market")
        source_market = (
            market_value
            if isinstance(market_value, str) and market_value.strip()
            else None
        )
        target_values = [
            value
            for value in form.getlist("target_markets")
            if isinstance(value, str) and value.strip()
        ]
        if target_values:
            target_markets = target_values
        file_value = form.get("file")
        if isinstance(file_value, (StarletteUploadFile, UploadFile)):
            file_content = await file_value.read()
            filename = file_value.filename
        platform_values = [
            value
            for value in form.getlist("default_platforms")
            if isinstance(value, str) and value.strip()
        ]
        if platform_values:
            default_platforms = platform_values
    else:
        try:
            payload = await request.json()
        except (ValueError, binascii.Error) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="请求 JSON 无法解析",
            ) from exc
        if not isinstance(payload, dict):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="请求体必须为 JSON 对象",
            )
        value = payload.get("raw_text")
        raw_text = value if isinstance(value, str) else None
        filename_value = payload.get("filename")
        filename = filename_value if isinstance(filename_value, str) else None
        market_value = payload.get("source_market")
        source_market = (
            market_value
            if isinstance(market_value, str) and market_value.strip()
            else None
        )
        targets_value = payload.get("target_markets")
        if isinstance(targets_value, list):
            target_markets = [str(item) for item in targets_value if str(item).strip()]
        elif isinstance(targets_value, str) and targets_value.strip():
            target_markets = [targets_value]
        platforms_value = payload.get("default_platforms")
        if isinstance(platforms_value, list):
            default_platforms = [str(item) for item in platforms_value]
        file_base64 = payload.get("file_base64")
        if file_base64 is not None:
            if not isinstance(file_base64, str) or not file_base64.strip():
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="file_base64 必须为非空字符串",
                )
            try:
                file_content = base64.b64decode(file_base64, validate=True)
            except (binascii.Error, ValueError) as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="file_base64 不是合法 Base64",
                ) from exc
            if not file_content:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="上传文件内容为空",
                )
    if not (raw_text and raw_text.strip()) and not file_content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="raw_text 或文件内容不能为空",
        )
    parsed = parse_social_seeds(
        raw_text=raw_text,
        file_content=file_content,
        filename=filename,
        source_market=source_market,
        target_markets=target_markets,
        default_platforms=default_platforms,
    )
    parsed["quota_estimate"] = await estimate_social_seed_quota(
        session,
        context.workspace.id,
        parsed["candidates"],
        settings=get_settings(),
    )
    return parsed


@router.post("/social-seeds/commit", response_model=SocialSeedCommitResponse)
async def commit_social_seeds_route(
    payload: SocialSeedCommitRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> SocialSeedCommitResponse:
    try:
        outcome = await commit_social_seeds(
            session,
            context.workspace,
            candidates=[c.model_dump() for c in payload.candidates],
            platforms=payload.platforms,
            collect_mode=payload.collect_mode,
            top_n=payload.top_n,
            auto_update_enabled=payload.auto_update_enabled,
            max_results=payload.max_results,
        )
    except (TopicRadarError, CollectionPolicyDenied) as exc:
        _raise_domain_error(exc)
    return SocialSeedCommitResponse(
        items_created=outcome.items_created,
        items_updated=outcome.items_updated,
        items_skipped=outcome.items_skipped,
        runs=[_run_response(run) for run in outcome.runs],
        collect_mode=outcome.collect_mode,
        live_batch_capped=outcome.live_batch_capped,
        max_live_batch_limit=outcome.max_live_batch_limit,
    )


@router.post(
    "/expand/tk-2y-top-videos",
    response_model=Tk2yTopVideosExpandResponse,
)
async def expand_tk_2y_top_videos_route(
    payload: Tk2yTopVideosExpandRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> Tk2yTopVideosExpandResponse:
    try:
        result = await expand_tk_2y_top_videos(
            session,
            context.workspace.id,
            payload.keywords,
            region=payload.region,
            target_country=payload.target_country,
            product_line=payload.product_line,
            sub_category=payload.sub_category,
            scene_tag=payload.scene_tag,
            window_months=payload.window_months,
            max_pages=payload.max_pages,
            include_90d_trends=payload.include_90d_trends,
            dry_run=payload.dry_run,
            settings=get_settings(),
        )
    except (
        TopicRadarError,
        ProviderQuotaExceededError,
        CollectionPolicyDenied,
    ) as exc:
        _raise_domain_error(exc)
    return Tk2yTopVideosExpandResponse.model_validate(result)


@router.post(
    "/expand/keyword-cooccurrence",
    response_model=KeywordCooccurrenceExpandResponse,
)
async def expand_keyword_cooccurrence_route(
    payload: KeywordCooccurrenceExpandRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> KeywordCooccurrenceExpandResponse:
    try:
        result = await expand_keyword_cooccurrence(
            session,
            context.workspace.id,
            items=[item.model_dump() for item in payload.items]
            if payload.items
            else None,
            product_line=payload.product_line,
            country_code=payload.country_code or payload.country,
            priority=payload.priority,
            scene_tag=payload.scene_tag,
            target_platforms=payload.target_platforms,
            enrich_yt_details=payload.enrich_yt_details,
            enrich_yt_p0_top_n=payload.enrich_yt_p0_top_n,
            max_batch_size=payload.max_batch_size,
            dry_run=payload.dry_run,
            settings=get_settings(),
        )
    except (
        TopicRadarError,
        ProviderQuotaExceededError,
        CollectionPolicyDenied,
    ) as exc:
        _raise_domain_error(exc)
    return KeywordCooccurrenceExpandResponse.model_validate(result)


@router.post(
    "/expand/eu-variants",
    response_model=EuVariantsExpandResponse,
)
async def expand_eu_locale_variants_route(
    payload: EuVariantsExpandRequest,
    session: SessionDep,
    context: AuthContextDep,
) -> EuVariantsExpandResponse:
    try:
        result = await expand_eu_locale_variants(
            session,
            context.workspace.id,
            variants=[item.model_dump() for item in payload.variants]
            if payload.variants is not None
            else None,
            countries=payload.countries,
            product_lines=payload.product_lines,
            include_working_moms=payload.include_working_moms,
            max_calls=payload.max_calls,
            dry_run=payload.dry_run,
            settings=get_settings(),
        )
    except (
        TopicRadarError,
        ProviderQuotaExceededError,
        CollectionPolicyDenied,
    ) as exc:
        _raise_domain_error(exc)
    return EuVariantsExpandResponse.model_validate(result)


@router.get("/export/v5-candidate-pool.xlsx")
async def export_v5_candidate_pool_xlsx_route(
    session: SessionDep,
    context: AuthContextDep,
) -> Response:
    try:
        xlsx_bytes, _stats = await export_v5_candidate_pool_xlsx(
            session, context.workspace.id
        )
    except TopicRadarError as exc:
        _raise_domain_error(exc)
    utf8_filename = quote("欧洲母婴Hashtag候选池大宽表_v5_wave3.xlsx")
    return Response(
        content=xlsx_bytes,
        media_type=(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        ),
        headers={
            "Content-Disposition": (
                f'attachment; filename="v5-candidate-pool.xlsx"; '
                f"filename*=UTF-8''{utf8_filename}"
            )
        },
    )


@router.post(
    "/bot/mutations",
    response_model=BotMutationBatchResponse,
)
async def apply_bot_mutations_route(
    payload: BotMutationBatchRequest,
    session: SessionDep,
    context: AuthContextDep,
    x_idempotency_key: Annotated[str | None, Header(alias="X-Idempotency-Key")] = None,
) -> BotMutationBatchResponse:
    idem_key = _normalize_idempotency_key(payload.idempotency_key or x_idempotency_key)
    try:
        result = await apply_feishu_bot_mutations(
            session,
            context.workspace,
            [item.model_dump(exclude_unset=True) for item in payload.mutations],
            idempotency_key=idem_key,
            requested_by=payload.requested_by,
            source_channel=payload.source_channel,
        )
    except (
        TopicRadarError,
        ProviderQuotaExceededError,
        CollectionPolicyDenied,
    ) as exc:
        _raise_domain_error(exc)
    return BotMutationBatchResponse.model_validate(result)
