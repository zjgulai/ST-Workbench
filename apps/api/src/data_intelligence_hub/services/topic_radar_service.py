"""欧洲多语种社媒话题雷达服务层。

职责：
- 产品档案与原生语种词素管理；
- 探索主题词组合生成；
- 关键词批量检索/探索主题提交：经 quick-collect 真实链路
  （Source -> CollectionTask -> TaskRun -> Collector -> RawRecord）执行采集，
  再把 RawRecord 聚合/去重为话题监测清单；
- 三平台口径映射、热度归一化、多语种安全去重与 Top N 保留；
- 业务筛选状态机（candidate -> monitored / archived）；
- 每日自动更新调度与立即增量刷新；
- 组合筛选与 CSV/JSON 导出。
"""

from __future__ import annotations

import json
import re
import unicodedata
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import Float, String, and_, case, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.models.project import Project
from data_intelligence_hub.models.raw_record import RawRecord
from data_intelligence_hub.models.topic_radar import TopicRadarItem, TopicRadarProfile
from data_intelligence_hub.models.trend_workbench import TrendContentBrief
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.repositories.projects import get_project
from data_intelligence_hub.repositories.raw_records import list_raw_records
from data_intelligence_hub.services.collector_catalog import validate_collector_config
from data_intelligence_hub.services.exceptions import CollectorConfigError
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
    ProviderQuotaExceededError,
    check_provider_quota,
    live_ledger_context,
    provider_key_configured,
    resolve_active_topic_provider,
)
from data_intelligence_hub.services.quick_collect_service import (
    QuickCollectOutcome,
    QuickCollectRequest,
    run_quick_collect,
)
from data_intelligence_hub.services.topic_radar_analytics import (
    MATRIX_MIN_N,
    build_analytics_summary,
    resolve_item_product_line,
    resolve_product_line_value,
)
from data_intelligence_hub.services.topic_radar_analytics import (
    classify_live_verification_state as classify_live_verification_state,
)
from data_intelligence_hub.services.topic_radar_analytics import (
    compute_workspace_topic_counts as compute_workspace_topic_counts,
)
from data_intelligence_hub.services.topic_radar_analytics import (
    is_active_topic_item as is_active_topic_item,
)
from data_intelligence_hub.services.topic_radar_analytics import (
    sanitize_volume_caliber_note as sanitize_volume_caliber_note,
)
from data_intelligence_hub.services.topic_radar_analytics import (
    summarize_workspace_topic_items as summarize_workspace_topic_items,
)
from data_intelligence_hub.services.topic_radar_excel import (
    ImportRowErrorData,
    build_standard_csv,
    build_standard_xlsx,
    clean_example_prefix_text,
    parse_datetime_cell,
    parse_import_file,
)
from data_intelligence_hub.services.topic_radar_metrics import (
    TopicMetricError,
    derive_heat_trend,
    extract_platform_metrics,
    format_hashtag_display,
    normalize_native_text,
    normalize_topic_key,
    resolve_item_hashtag_display,
    split_multi_value,
)
from data_intelligence_hub.services.topic_radar_seo import caliber_for_platform
from data_intelligence_hub.topic_radar_constants import (
    AUTO_COLLECT_PLATFORMS,
    AUTO_UPDATE_INTERVAL_HOURS,
    CATEGORY_LINES,
    COUNTRY_CODES,
    COUNTRY_LOCALE_MAP,
    DATA_ORIGIN_LIVE_HYBRID,
    DATA_ORIGIN_LIVE_MONID,
    DATA_ORIGIN_LIVE_TIKHUB,
    DATA_ORIGIN_MANUAL_IMPORT,
    DATA_ORIGIN_OFFLINE_FIXTURE,
    DATA_ORIGINS,
    DEFAULT_TOP_N,
    HEAT_TRENDS,
    LOCALE_TO_COUNTRY_MAP,
    LOCALIZED_CATEGORY_TERMS,
    MARKETING_CHANNELS,
    MOTHER_BABY_CATEGORY_ALIASES,
    PASSTHROUGH_BUSINESS_LINES,
    PLATFORM_ENDPOINT_TYPES,
    PRODUCT_LINE_PRIORITY_MAP,
    RELEVANCE_LEVELS,
    SOURCE_TYPE_DIRECT_INPUT,
    SOURCE_TYPE_IMPORT,
    SOURCE_TYPE_MANUAL,
    SOURCE_TYPE_PROFILE_EXPLORATION,
    STANDARD_SUBCATEGORIES_V5,
    STAT_CALIBERS,
    SUPPORTED_LOCALES,
    SUPPORTED_PLATFORMS,
    TAG_TYPES,
    TOPIC_STATUSES,
    USAGE_PRIORITIES,
    WORD_TYPES,
    locale_to_country,
    normalize_country_code,
    normalize_locale,
    normalize_platform,
    normalize_product_line,
    normalize_sub_category,
    normalize_tag_type,
    platform_default_stat_caliber,
    platform_to_short_code,
    resolve_product_line_for_category,
    tag_type_to_word_type,
    topic_record_type,
    word_type_to_tag_type,
)

EXPORT_MAX_ROWS = 10_000
DEFAULT_PAGE_LIMIT = 50
MAX_PAGE_LIMIT = 500
RESTRICTED_SCHEDULER_MAX_ITEMS = 8
ALLOWED_SORT_BY = frozenset(
    {
        "default",
        "primary_volume",
        "heat_score",
        "priority",
        "updated_at",
        "trend",
        "source_video_count",
    }
)
ALLOWED_SORT_DIRS = frozenset({"asc", "desc"})
ALLOWED_SORTS = frozenset(
    {
        "default",
        "authenticity_desc",
        "heat_desc",
        "heat_asc",
        "primary_desc",
        "primary_asc",
        "priority_desc",
        "priority_asc",
        "updated_desc",
        "updated_asc",
        "trend_desc",
        "trend_asc",
        "last_collected_desc",
        "source_video_count",
        "source_video_count_desc",
        "source_video_count_asc",
    }
)
_PRIORITY_RANK_MAP: dict[str, int] = {
    "P0必须使用": 0,
    "P1重点推荐": 1,
    "P2灵活选用": 2,
    "P3观察研究": 3,
}
_HASHTAG_SEP_RE = re.compile(r"[\s\-\u2010-\u2015]+")
_HIGH_PRIORITIES = frozenset({"P0必须使用", "P1重点推荐"})
_MC_ACTIONS = frozenset({"retain_monitor", "retain_only", "exclude"})
_DISCOURAGED_PRIORITY = "不建议使用"
_DEFAULT_FALLBACK_PRIORITY = "P1重点推荐"


class TopicRadarError(Exception):
    """话题雷达领域异常基类。"""


class TopicRadarValidationError(TopicRadarError):
    """输入校验失败。"""


class TopicRadarNotFoundError(TopicRadarError):
    """资源不存在或不属于当前工作区。"""


class TopicRadarQuotaExceededError(TopicRadarError):
    """实网引擎当日调用次数或美元预算达到硬熔断上限。"""

    def __init__(
        self,
        provider: str,
        message: str,
        *,
        code: str = "daily_quota_reached",
    ) -> None:
        self.provider = provider
        self.message = message
        self.code = code
        super().__init__(message)

    def to_detail(self) -> dict[str, str]:
        return {
            "code": self.code,
            "provider": self.provider,
            "message": self.message,
        }


def _aware(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _validate_locale(locale: str) -> str:
    try:
        return normalize_locale(locale)
    except ValueError as exc:
        raise TopicRadarValidationError(
            f"locale must be one of {', '.join(SUPPORTED_LOCALES)}"
        ) from exc


def _validate_platform(platform: str) -> str:
    try:
        return normalize_platform(platform)
    except ValueError as exc:
        raise TopicRadarValidationError(
            f"platform must be one of {', '.join(SUPPORTED_PLATFORMS)}"
        ) from exc


def _validate_country_code(country_code: str) -> str:
    try:
        return normalize_country_code(country_code)
    except ValueError as exc:
        raise TopicRadarValidationError(
            f"country_code must be one of {', '.join(COUNTRY_CODES)}"
        ) from exc


def _validate_category_line(category_line: str) -> str:
    if category_line not in CATEGORY_LINES:
        raise TopicRadarValidationError(
            f"category_line must be one of {', '.join(CATEGORY_LINES)}"
        )
    return category_line


def _validate_word_type(word_type: str) -> str:
    if word_type not in WORD_TYPES:
        raise TopicRadarValidationError(
            f"word_type must be one of {', '.join(WORD_TYPES)}"
        )
    return word_type


def _validate_tag_type(tag_type: str) -> str:
    try:
        return normalize_tag_type(tag_type)
    except ValueError as exc:
        raise TopicRadarValidationError(
            f"tag_type must be one of {', '.join(TAG_TYPES)}"
        ) from exc


def _validate_stat_caliber(stat_caliber: str) -> str:
    if stat_caliber not in STAT_CALIBERS:
        raise TopicRadarValidationError(
            f"stat_caliber must be one of {', '.join(STAT_CALIBERS)}"
        )
    return stat_caliber


def _validate_heat_trend(heat_trend: str) -> str:
    if heat_trend not in HEAT_TRENDS:
        raise TopicRadarValidationError(
            f"heat_trend must be one of {', '.join(HEAT_TRENDS)}"
        )
    return heat_trend


def _validate_relevance_level(relevance_level: str) -> str:
    if relevance_level not in RELEVANCE_LEVELS:
        raise TopicRadarValidationError(
            f"relevance_level must be one of {', '.join(RELEVANCE_LEVELS)}"
        )
    return relevance_level


def _validate_usage_priority(usage_priority: str) -> str:
    if usage_priority not in USAGE_PRIORITIES:
        raise TopicRadarValidationError(
            f"usage_priority must be one of {', '.join(USAGE_PRIORITIES)}"
        )
    return usage_priority


def _validate_marketing_channels(channels: list[str]) -> list[str]:
    cleaned: list[str] = []
    for channel in channels:
        term = _clean_term(channel, "marketing_channels")
        if term not in MARKETING_CHANNELS:
            raise TopicRadarValidationError(
                f"marketing_channels must be one of {', '.join(MARKETING_CHANNELS)}"
            )
        if term not in cleaned:
            cleaned.append(term)
    return cleaned


def _validate_status(status: str) -> str:
    if status not in TOPIC_STATUSES:
        raise TopicRadarValidationError(
            f"status must be one of {', '.join(TOPIC_STATUSES)}"
        )
    return status


def _validate_mc_action(mc_action: str | None) -> str | None:
    if mc_action is None:
        return None
    if mc_action not in _MC_ACTIONS:
        raise TopicRadarValidationError(
            "mc_action must be one of retain_monitor, retain_only, exclude"
        )
    return mc_action


def _validate_data_origin(data_origin: str) -> str:
    if data_origin not in DATA_ORIGINS:
        raise TopicRadarValidationError(
            f"data_origin must be one of {', '.join(DATA_ORIGINS)}"
        )
    return data_origin


def _sanitize_sample_posts(raw: Any) -> list[dict[str, Any]]:
    """后端二次去敏并收窄实网样本结构，最多保留 20 条。"""
    if not isinstance(raw, list):
        return []
    cleaned: list[dict[str, Any]] = []

    def text(value: Any, limit: int) -> str:
        if value is None:
            return ""
        normalized = unicodedata.normalize("NFC", str(value))
        normalized = " ".join(normalized.split())
        return normalized[:limit]

    def count(value: Any) -> int:
        if isinstance(value, bool) or value is None:
            return 0
        if isinstance(value, (int, float)):
            return max(0, int(round(float(value))))
        try:
            return max(0, int(float(str(value).strip().replace(",", ""))))
        except ValueError:
            return 0

    for entry in raw[:20]:
        if not isinstance(entry, dict):
            continue
        co_raw = entry.get("co_hashtags")
        co_hashtags: list[str] = []
        if isinstance(co_raw, list):
            for tag in co_raw:
                cleaned_tag = text(tag, 80)
                if cleaned_tag and cleaned_tag not in co_hashtags:
                    co_hashtags.append(cleaned_tag)
                if len(co_hashtags) >= 12:
                    break
        url = text(entry.get("url"), 500)
        if url and not url.startswith(("http://", "https://")):
            url = ""
        published_raw = entry.get("published_at")
        published_at = text(published_raw, 64) if published_raw else None
        cleaned.append(
            {
                "id": text(entry.get("id"), 120),
                "title": text(entry.get("title"), 400),
                "author": text(entry.get("author"), 120),
                "url": url,
                "like_count": count(entry.get("like_count")),
                "comment_count": count(entry.get("comment_count")),
                "view_count": count(entry.get("view_count")),
                "published_at": published_at or None,
                "co_hashtags": co_hashtags,
            }
        )
    return cleaned


def _clean_term(value: str, field_name: str = "term") -> str:
    if not isinstance(value, str):
        raise TopicRadarValidationError(f"{field_name} must be a string")
    try:
        return normalize_native_text(value)
    except ValueError as exc:
        raise TopicRadarValidationError(f"{field_name} must not be blank") from exc


def _clean_keyword(value: str) -> str:
    keyword = _clean_term(value, "keyword")
    try:
        normalize_topic_key(keyword)
    except ValueError as exc:
        raise TopicRadarValidationError(
            "keyword must not contain only '#' characters"
        ) from exc
    return keyword


def _clean_term_list(values: list[str], field_name: str) -> list[str]:
    cleaned: list[str] = []
    for value in values:
        term = _clean_term(value, field_name)
        if term not in cleaned:
            cleaned.append(term)
    return cleaned


def _validate_platforms(
    platforms: list[str], *, allowed: tuple[str, ...] = SUPPORTED_PLATFORMS
) -> list[str]:
    if not platforms:
        raise TopicRadarValidationError("platforms must not be empty")
    cleaned: list[str] = []
    for platform in platforms:
        try:
            canonical = normalize_platform(platform)
        except ValueError as exc:
            raise TopicRadarValidationError(
                f"platform must be one of {', '.join(allowed)}"
            ) from exc
        if canonical not in allowed:
            raise TopicRadarValidationError(
                f"platform must be one of {', '.join(allowed)}"
            )
        if canonical not in cleaned:
            cleaned.append(canonical)
    return cleaned


def compute_item_freshness(
    last_collected_at: datetime | None,
    *,
    now: datetime | None = None,
) -> tuple[str, float | None]:
    """返回 (freshness_status, stale_hours)：fresh / stale / unevaluated。"""
    if last_collected_at is None:
        return "unevaluated", None
    current = _aware(now or datetime.now(UTC))
    collected = _aware(last_collected_at)
    hours = max(0.0, (current - collected).total_seconds() / 3600.0)
    rounded = round(hours, 1)
    if hours <= AUTO_UPDATE_INTERVAL_HOURS:
        return "fresh", rounded
    return "stale", rounded


@dataclass(frozen=True)
class QuerySpec:
    keyword: str
    word_type: str


@dataclass(frozen=True)
class BusinessMeta:
    country_code: str | None = None
    meaning_zh: str | None = None
    tag_type: str | None = None
    stat_caliber: str | None = None
    applicable_categories: tuple[str, ...] = ()
    target_audiences: tuple[str, ...] = ()
    relevance_level: str | None = None
    usage_priority: str | None = None
    marketing_channels: tuple[str, ...] = ()
    owner_name: str | None = None
    status: str | None = None
    product_line: str | None = None
    sub_scenario: str | None = None
    english_ref: str | None = None
    seo_seed_keyword: str | None = None


@dataclass
class UpsertStats:
    created: int = 0
    updated: int = 0
    merged: int = 0
    skipped: int = 0


@dataclass(frozen=True)
class CollectionRunSummary:
    task_run_id: uuid.UUID
    task_id: uuid.UUID
    source_id: uuid.UUID
    platform: str
    keyword: str
    status: str
    records_count: int
    error_message: str | None
    raw_record_ids: tuple[str, ...]


@dataclass(frozen=True)
class SubmissionOutcome:
    runs: tuple[CollectionRunSummary, ...]
    stats: UpsertStats
    retention_archived: int
    top_n: int
    themes_submitted: int | None = None


@dataclass(frozen=True)
class RefreshOutcome:
    item: TopicRadarItem
    run: CollectionRunSummary
    previous_primary_volume: int | None = None
    volume_delta: int | None = None
    deduped: bool = False


def compute_volume_delta(
    previous_volume: int | float | None,
    current_volume: int | float | None,
) -> int | float | None:
    if previous_volume is None or current_volume is None:
        return None
    return current_volume - previous_volume


@dataclass(frozen=True)
class SchedulerItemSummary:
    item_id: uuid.UUID
    platform: str
    locale: str
    keyword: str
    status: str
    heat_delta: float | None
    task_run_id: uuid.UUID | None
    heat_trend: str | None = None
    error: str | None = None


@dataclass(frozen=True)
class SchedulerOutcome:
    processed: int
    succeeded: int
    failed: int
    results: tuple[SchedulerItemSummary, ...]
    refreshed_count: int = 0
    failed_count: int = 0
    remaining_due_count: int = 0
    network_mode: str = "offline"


@dataclass(frozen=True)
class TopicItemFilters:
    locale: str | None = None
    platform: str | None = None
    category_line: str | None = None
    word_type: str | None = None
    status: str | None = None
    q: str | None = None
    profile_id: uuid.UUID | None = None
    country_code: str | None = None
    stat_caliber: str | None = None
    tag_type: str | None = None
    applicable_category: str | None = None
    target_audience: str | None = None
    relevance_level: str | None = None
    usage_priority: str | None = None
    marketing_channel: str | None = None
    heat_trend: str | None = None
    source_type: str | None = None
    freshness_status: str | None = None
    data_origin: str | None = None
    product_line: str | None = None
    scene_tag: str | None = None
    discovery_track: str | None = None
    needs_market_variant: bool | None = None
    reference_market: str | None = None
    source_search_keyword: str | None = None
    sort: str = "default"
    sort_by: str | None = None
    sort_dir: str | None = None
    exclude_rejected: bool = True
    include_rejected: bool = False
    limit: int = DEFAULT_PAGE_LIMIT
    offset: int = 0


@dataclass(frozen=True)
class ExportOutcome:
    content: str | bytes
    media_type: str
    filename: str


@dataclass(frozen=True)
class ImportOutcome:
    total_rows: int
    imported: int
    merged: int
    skipped: int
    errors: tuple[ImportRowErrorData, ...]
    sheet_name: str | None
    format: str


@dataclass
class _UpsertContext:
    workspace_id: uuid.UUID
    platform: str
    locale: str
    category_line: str
    word_type: str
    seed_keyword: str
    profile_id: uuid.UUID | None
    source_type: str
    run_id: uuid.UUID
    run_status: str
    snapshot_version: int
    top_n: int = DEFAULT_TOP_N
    business: BusinessMeta | None = None
    apply_business_attrs: bool = False
    seen_keys: set[str] = field(default_factory=set)
    product_line: str | None = None
    sub_scenario: str | None = None
    english_ref: str | None = None
    seo_seed_keyword: str | None = None


# ---------------------------------------------------------------------------
# Project / profile
# ---------------------------------------------------------------------------


async def ensure_topic_radar_project(
    session: AsyncSession,
    workspace: Workspace,
    requested_project_id: uuid.UUID | None = None,
) -> uuid.UUID:
    """为采集链路解析/创建可追溯的项目。"""
    if requested_project_id is not None:
        project = await get_project(session, workspace.id, requested_project_id)
        if project is None:
            raise TopicRadarValidationError("project_not_found")
        return project.id

    existing = await session.execute(
        select(Project)
        .where(Project.workspace_id == workspace.id)
        .order_by(Project.created_at.asc(), Project.id.asc())
        .limit(1)
    )
    project = existing.scalar_one_or_none()
    if project is not None:
        return project.id

    created = Project(
        workspace_id=workspace.id,
        name="欧洲话题雷达",
        description="Europe multilingual topic radar collections",
        domain="social",
        status="active",
        owner_id=workspace.owner_id,
    )
    session.add(created)
    await session.flush()
    return created.id


async def create_profile(
    session: AsyncSession,
    workspace: Workspace,
    *,
    name: str,
    target_locale: str | None = None,
    country_code: str | None = None,
    category_line: str = "mother_baby",
    sub_category: str | None = None,
    product_name: str,
    audience: list[str],
    pain_points: list[str],
    scenarios: list[str],
    selling_points: list[str],
    product_attributes: list[str] | None = None,
    project_id: uuid.UUID | None = None,
) -> TopicRadarProfile:
    clean_name = _clean_term(name, "name")
    clean_product = _clean_term(product_name, "product_name")
    resolved_country: str | None = None
    if country_code is not None:
        resolved_country = _validate_country_code(country_code)
    if target_locale is None and resolved_country is None:
        raise TopicRadarValidationError(
            "either target_locale or country_code is required"
        )
    if target_locale is None and resolved_country is not None:
        locale = COUNTRY_LOCALE_MAP[resolved_country]
    else:
        assert target_locale is not None
        locale = _validate_locale(target_locale)
    if resolved_country is None:
        resolved_country = locale_to_country(locale)
    category = _validate_category_line(category_line)
    clean_sub_category = (
        _clean_term(sub_category, "sub_category") if sub_category else None
    )
    resolved_project_id: uuid.UUID | None = None
    if project_id is not None:
        resolved_project_id = await ensure_topic_radar_project(
            session, workspace, project_id
        )

    profile = TopicRadarProfile(
        workspace_id=workspace.id,
        project_id=resolved_project_id,
        name=clean_name,
        target_locale=locale,
        country_code=resolved_country,
        category_line=category,
        sub_category=clean_sub_category,
        product_name=clean_product,
        product_attributes=_clean_term_list(
            product_attributes or [], "product_attributes"
        ),
        audience=_clean_term_list(audience, "audience"),
        pain_points=_clean_term_list(pain_points, "pain_points"),
        scenarios=_clean_term_list(scenarios, "scenarios"),
        selling_points=_clean_term_list(selling_points, "selling_points"),
    )
    session.add(profile)
    await session.commit()
    await session.refresh(profile)
    return profile


async def list_profiles(
    session: AsyncSession,
    workspace_id: uuid.UUID,
) -> list[TopicRadarProfile]:
    result = await session.execute(
        select(TopicRadarProfile)
        .where(TopicRadarProfile.workspace_id == workspace_id)
        .order_by(TopicRadarProfile.created_at.asc(), TopicRadarProfile.id.asc())
    )
    return list(result.scalars().all())


async def get_profile(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    profile_id: uuid.UUID,
) -> TopicRadarProfile | None:
    result = await session.execute(
        select(TopicRadarProfile).where(
            TopicRadarProfile.id == profile_id,
            TopicRadarProfile.workspace_id == workspace_id,
        )
    )
    return result.scalar_one_or_none()


# ---------------------------------------------------------------------------
# Exploration themes
# ---------------------------------------------------------------------------


def _theme_key(
    locale: str,
    category_line: str,
    keyword: str,
    word_type: str,
    dimension: str,
    anchor_type: str,
) -> str:
    import hashlib

    raw = "|".join(
        [locale, category_line, keyword, word_type, dimension, anchor_type]
    ).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:16]


def generate_exploration_themes(profile: TopicRadarProfile) -> list[dict[str, Any]]:
    """按词素维度组合原生语言探索主题词（不做任何翻译转换）。"""
    locale = profile.target_locale
    category_line = profile.category_line
    product_name = _clean_term(profile.product_name, "product_name")
    category_word = LOCALIZED_CATEGORY_TERMS.get(locale, {}).get(
        category_line, category_line
    )
    anchors: tuple[tuple[str, str], ...] = (
        ("product", product_name),
        ("category", category_word),
    )

    themes: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    def add_theme(
        *,
        keyword: str,
        word_type: str,
        dimension: str,
        anchor_type: str,
        anchor: str,
        term: str,
    ) -> None:
        cleaned_keyword = _clean_term(keyword, "theme_keyword")
        key = _theme_key(
            locale, category_line, cleaned_keyword, word_type, dimension, anchor_type
        )
        if key in seen_keys:
            return
        seen_keys.add(key)
        themes.append(
            {
                "theme_key": key,
                "keyword": cleaned_keyword,
                "word_type": word_type,
                "dimension": dimension,
                "anchor_type": anchor_type,
                "anchor": anchor,
                "term": term,
                "locale": locale,
                "category_line": category_line,
                "label": f"{anchor} + {term}",
            }
        )

    for anchor_type, anchor in anchors:
        for term in profile.audience:
            clean_term = _clean_term(term, "audience")
            add_theme(
                keyword=f"{anchor} {clean_term}",
                word_type="audience",
                dimension=f"{anchor_type}_audience",
                anchor_type=anchor_type,
                anchor=anchor,
                term=clean_term,
            )
        for term in profile.pain_points:
            clean_term = _clean_term(term, "pain_points")
            add_theme(
                keyword=f"{anchor} {clean_term}",
                word_type="pain_point",
                dimension=f"{anchor_type}_pain_point",
                anchor_type=anchor_type,
                anchor=anchor,
                term=clean_term,
            )
        for term in profile.scenarios:
            clean_term = _clean_term(term, "scenarios")
            add_theme(
                keyword=f"{anchor} {clean_term}",
                word_type="scenario",
                dimension=f"{anchor_type}_scenario",
                anchor_type=anchor_type,
                anchor=anchor,
                term=clean_term,
            )

    for selling_point in profile.selling_points:
        clean_selling = _clean_term(selling_point, "selling_points")
        for scenario in profile.scenarios:
            clean_scenario = _clean_term(scenario, "scenarios")
            add_theme(
                keyword=f"{clean_selling} {clean_scenario}",
                word_type="selling_point",
                dimension="selling_point_scenario",
                anchor_type="selling_point",
                anchor=clean_selling,
                term=clean_scenario,
            )

    for attribute in getattr(profile, "product_attributes", []) or []:
        clean_attr = _clean_term(attribute, "product_attributes")
        add_theme(
            keyword=f"{product_name} {clean_attr}",
            word_type="selling_point",
            dimension="product_attribute",
            anchor_type="product",
            anchor=product_name,
            term=clean_attr,
        )
    return themes


# ---------------------------------------------------------------------------
# Collection + aggregation
# ---------------------------------------------------------------------------


async def _run_collection_query(
    session: AsyncSession,
    workspace: Workspace,
    *,
    project_id: uuid.UUID,
    platform: str,
    keyword: str,
    locale: str,
    category_line: str,
    word_type: str,
    max_results: int,
    snapshot_version: int,
    top_n: int = DEFAULT_TOP_N,
) -> tuple[QuickCollectOutcome, list[RawRecord]]:
    endpoint_type = PLATFORM_ENDPOINT_TYPES[platform]
    settings = get_settings()
    active_provider = resolve_active_topic_provider(settings)
    config: dict[str, Any] = {
        "keyword": keyword,
        "locale": locale,
        "category_line": category_line,
        "word_type": word_type,
        "max_results": max_results,
        "snapshot_version": snapshot_version,
        "top_n": max(1, min(200, int(top_n))),
        "provider": active_provider,
    }
    try:
        validate_collector_config(endpoint_type, {**config, "endpoint_type": endpoint_type})
    except CollectorConfigError as exc:
        raise TopicRadarValidationError("invalid_collector_config") from exc

    request = QuickCollectRequest(
        project_id=project_id,
        endpoint_type=endpoint_type,
        params=config,
        label=f"[topic-radar] {platform}:{keyword}"[:200],
    )
    try:
        with live_ledger_context(session, workspace.id, operation="topic_search"):
            if active_provider != "offline":
                live_providers: list[str] = []
                if active_provider in {"tikhub", "live_hybrid"} and (
                    provider_key_configured(PROVIDER_TIKHUB, settings)
                ):
                    live_providers.append(PROVIDER_TIKHUB)
                if active_provider in {"monid", "live_hybrid"} and (
                    provider_key_configured(PROVIDER_MONID, settings)
                ):
                    live_providers.append(PROVIDER_MONID)
                for provider in live_providers:
                    await check_provider_quota(
                        provider,
                        session=session,
                        settings=settings,
                    )
            outcome = await run_quick_collect(session, request, workspace=workspace)
            if outcome.run.status == "failed":
                quota_failure = next(
                    (
                        log
                        for log in (outcome.run.logs or [])
                        if log.get("error_code") == "daily_quota_reached"
                    ),
                    None,
                )
                if quota_failure is not None:
                    raise TopicRadarQuotaExceededError(
                        str(quota_failure.get("provider") or active_provider),
                        outcome.run.error_message or "daily_quota_reached",
                    )
    except ProviderQuotaExceededError as exc:
        raise TopicRadarQuotaExceededError(
            exc.provider, exc.message, code=exc.code
        ) from exc
    except Exception as exc:  # noqa: BLE001 - 统一映射为领域异常
        raise TopicRadarError(f"collection_failed: {exc}") from exc

    records = await list_raw_records(
        session,
        workspace.id,
        task_run_id=outcome.run.id,
        limit=200,
    )
    return outcome, records


@dataclass(frozen=True)
class _ParsedTopicRecord:
    keyword: str
    normalized_key: str
    category_line: str
    word_type: str
    platform: str
    locale: str
    snapshot_version: int
    raw_metrics: dict[str, Any]
    primary_volume: int
    query_max_results: int
    data_origin: str
    volume_caliber_note: str | None
    sample_posts: list[dict[str, Any]]


def _record_content_to_item_fields(
    record: RawRecord,
    *,
    platform: str,
    locale: str,
) -> _ParsedTopicRecord | None:
    """从 RawRecord 提取聚合话题所需字段与实网溯源信息。"""
    if record.record_type != topic_record_type(platform):
        return None
    content = record.content
    if not isinstance(content, dict):
        return None
    if content.get("platform") != platform:
        return None
    keyword = content.get("keyword")
    if not isinstance(keyword, str) or not keyword.strip():
        return None
    try:
        cleaned_keyword = normalize_native_text(keyword)
        normalized_key = normalize_topic_key(cleaned_keyword)
    except ValueError:
        return None
    content_locale = content.get("locale")
    if not isinstance(content_locale, str):
        content_locale = locale
    category_line = content.get("category_line")
    if not isinstance(category_line, str) or category_line not in CATEGORY_LINES:
        return None
    word_type = content.get("word_type")
    if not isinstance(word_type, str) or word_type not in WORD_TYPES:
        return None
    raw_metrics = content.get("raw_metrics")
    if not isinstance(raw_metrics, dict):
        return None
    snapshot_version = content.get("snapshot_version", 0)
    if not isinstance(snapshot_version, int) or isinstance(snapshot_version, bool):
        snapshot_version = 0
    max_results = content.get("max_results", 8)
    if (
        isinstance(max_results, bool)
        or not isinstance(max_results, int)
        or not 1 <= max_results <= 30
    ):
        max_results = 8
    metric_values = extract_platform_metrics(platform, raw_metrics)
    raw_origin = content.get("data_origin")
    data_origin = (
        raw_origin
        if isinstance(raw_origin, str) and raw_origin in DATA_ORIGINS
        else DATA_ORIGIN_OFFLINE_FIXTURE
    )
    raw_note = content.get("volume_caliber_note")
    volume_caliber_note = (
        _clean_term(raw_note, "volume_caliber_note")[:500]
        if isinstance(raw_note, str) and raw_note.strip()
        else None
    )
    sample_posts = _sanitize_sample_posts(content.get("sample_posts"))
    return _ParsedTopicRecord(
        keyword=cleaned_keyword,
        normalized_key=normalized_key,
        category_line=category_line,
        word_type=word_type,
        platform=platform,
        locale=content_locale,
        snapshot_version=snapshot_version,
        raw_metrics=metric_values.raw_metrics,
        primary_volume=int(metric_values.primary_volume),
        query_max_results=max_results,
        data_origin=data_origin,
        volume_caliber_note=volume_caliber_note,
        sample_posts=sample_posts,
    )


def _apply_business_meta(
    item: TopicRadarItem,
    business: BusinessMeta | None,
    *,
    platform: str,
    locale: str,
    apply_explicit: bool,
    now: datetime,
) -> None:
    """将 15 列业务治理属性写入条目；apply_explicit=False 时仅补空缺默认值。"""
    if business is None:
        if not item.country_code:
            item.country_code = locale_to_country(locale)
        if not item.tag_type:
            item.tag_type = word_type_to_tag_type(item.word_type)
        if not item.stat_caliber:
            item.stat_caliber = platform_default_stat_caliber(platform)
        if not item.heat_trend:
            item.heat_trend = "待观察"
        if not item.relevance_level:
            item.relevance_level = "中"
        if not item.usage_priority:
            item.usage_priority = "P3观察研究"
        return

    if apply_explicit:
        if business.country_code:
            item.country_code = business.country_code
        if business.meaning_zh is not None:
            item.meaning_zh = business.meaning_zh or None
        if business.tag_type:
            item.tag_type = business.tag_type
            if item.word_type == "product" or not item.word_type:
                item.word_type = tag_type_to_word_type(business.tag_type)
        if business.stat_caliber:
            item.stat_caliber = business.stat_caliber
        if business.applicable_categories:
            item.applicable_categories = list(business.applicable_categories)
        if business.target_audiences:
            item.target_audiences = list(business.target_audiences)
        if business.relevance_level:
            item.relevance_level = business.relevance_level
        if business.usage_priority:
            item.usage_priority = business.usage_priority
        if business.marketing_channels:
            item.marketing_channels = list(business.marketing_channels)
        if business.owner_name is not None:
            item.owner_name = business.owner_name or None
        if business.product_line is not None:
            item.product_line = business.product_line or None
        if business.sub_scenario is not None:
            item.sub_scenario = business.sub_scenario or None
        if business.english_ref is not None:
            item.english_ref = business.english_ref or None
        if business.seo_seed_keyword is not None:
            item.seo_seed_keyword = business.seo_seed_keyword or None
        if business.status:
            item.status = business.status
            if business.status == "archived":
                item.next_scheduled_at = None
            elif item.auto_update_enabled and item.next_scheduled_at is None:
                item.next_scheduled_at = now + timedelta(
                    hours=AUTO_UPDATE_INTERVAL_HOURS
                )
    else:
        if not item.country_code and business.country_code:
            item.country_code = business.country_code
        if not item.meaning_zh and business.meaning_zh:
            item.meaning_zh = business.meaning_zh
        if not item.tag_type and business.tag_type:
            item.tag_type = business.tag_type
        if not item.stat_caliber and business.stat_caliber:
            item.stat_caliber = business.stat_caliber
        if not item.applicable_categories and business.applicable_categories:
            item.applicable_categories = list(business.applicable_categories)
        if not item.target_audiences and business.target_audiences:
            item.target_audiences = list(business.target_audiences)
        if business.relevance_level and (
            not item.relevance_level or item.relevance_level == "中"
        ):
            item.relevance_level = business.relevance_level
        if business.usage_priority and (
            not item.usage_priority or item.usage_priority == "P3观察研究"
        ):
            item.usage_priority = business.usage_priority
        if not item.marketing_channels and business.marketing_channels:
            item.marketing_channels = list(business.marketing_channels)
        if not item.owner_name and business.owner_name:
            item.owner_name = business.owner_name
        if not item.product_line and business.product_line:
            item.product_line = business.product_line
        if not item.sub_scenario and business.sub_scenario:
            item.sub_scenario = business.sub_scenario
        if not item.english_ref and business.english_ref:
            item.english_ref = business.english_ref
        if not item.seo_seed_keyword and business.seo_seed_keyword:
            item.seo_seed_keyword = business.seo_seed_keyword

    # 补全永远不能为空的默认字段
    if not item.country_code:
        item.country_code = locale_to_country(locale)
    if not item.tag_type:
        item.tag_type = word_type_to_tag_type(item.word_type)
    if not item.stat_caliber:
        item.stat_caliber = platform_default_stat_caliber(platform)
    if not item.heat_trend:
        item.heat_trend = "待观察"
    if not item.relevance_level:
        item.relevance_level = "中"
    if not item.usage_priority:
        item.usage_priority = "P3观察研究"
    if item.applicable_categories is None:
        item.applicable_categories = []
    if item.target_audiences is None:
        item.target_audiences = []
    if item.marketing_channels is None:
        item.marketing_channels = []


async def _upsert_item_from_record(
    session: AsyncSession,
    *,
    record: RawRecord,
    context: _UpsertContext,
    auto_update_enabled: bool,
    collected_at: datetime,
) -> UpsertStats:
    stats = UpsertStats()
    parsed = _record_content_to_item_fields(
        record, platform=context.platform, locale=context.locale
    )
    if parsed is None:
        stats.skipped = 1
        return stats
    keyword = parsed.keyword
    normalized_key = parsed.normalized_key
    category_line = parsed.category_line
    word_type = parsed.word_type
    platform = parsed.platform
    locale = parsed.locale
    snapshot_version = parsed.snapshot_version
    raw_metrics = parsed.raw_metrics
    query_max_results = parsed.query_max_results
    try:
        metrics = extract_platform_metrics(platform, raw_metrics)
    except TopicMetricError:
        stats.skipped = 1
        return stats

    result = await session.execute(
        select(TopicRadarItem).where(
            TopicRadarItem.workspace_id == context.workspace_id,
            TopicRadarItem.platform == platform,
            TopicRadarItem.locale == locale,
            TopicRadarItem.normalized_key == normalized_key,
        )
    )
    existing = result.scalar_one_or_none()
    scheduled_at = (
        collected_at + timedelta(hours=AUTO_UPDATE_INTERVAL_HOURS)
        if auto_update_enabled
        else None
    )

    if existing is None:
        item = TopicRadarItem(
            workspace_id=context.workspace_id,
            profile_id=context.profile_id,
            platform=platform,
            locale=locale,
            category_line=category_line,
            word_type=word_type,
            keyword=keyword,
            normalized_key=normalized_key,
            seed_keyword=context.seed_keyword,
            source_type=context.source_type,
            status=(
                context.business.status
                if context.apply_business_attrs
                and context.business is not None
                and context.business.status
                else "candidate"
            ),
            auto_update_enabled=auto_update_enabled,
            primary_volume=metrics.primary_volume,
            primary_unit=metrics.primary_unit,
            secondary_volume=metrics.secondary_volume,
            secondary_unit=metrics.secondary_unit,
            heat_score=metrics.heat_score,
            heat_delta=0.0,
            raw_metrics=metrics.raw_metrics,
            last_task_run_id=context.run_id,
            last_raw_record_id=record.id,
            last_collected_at=collected_at,
            next_scheduled_at=scheduled_at,
            last_collection_status=context.run_status,
            collection_revision=snapshot_version,
            query_max_results=query_max_results,
            top_n=context.top_n,
            country_code=locale_to_country(locale),
            tag_type=word_type_to_tag_type(word_type),
            stat_caliber=platform_default_stat_caliber(platform),
            applicable_categories=[],
            target_audiences=[],
            relevance_level="中",
            usage_priority="P3观察研究",
            marketing_channels=[],
            heat_trend="待观察",
            previous_primary_volume=None,
            data_origin=parsed.data_origin,
            volume_caliber_note=parsed.volume_caliber_note,
            sample_posts=parsed.sample_posts,
        )
        _apply_business_meta(
            item,
            context.business,
            platform=platform,
            locale=locale,
            apply_explicit=context.apply_business_attrs,
            now=collected_at,
        )
        session.add(item)
        await session.flush()
        stats.created = 1
        context.seen_keys.add(normalized_key)
        return stats

    seen_before = normalized_key in context.seen_keys
    old_heat = float(existing.heat_score)
    old_primary_volume = int(existing.primary_volume or 0)
    new_heat = float(metrics.heat_score)
    existing.heat_delta = round(new_heat - old_heat, 2)
    is_live_provenance = parsed.data_origin != DATA_ORIGIN_OFFLINE_FIXTURE
    # 实网采集拥有真实样本/口径证据，必须覆盖旧离线种子的声量与口径，
    # 避免旧离线主声量在 data_origin=live_* 后被误当成实网测量值展示。
    if new_heat >= old_heat or is_live_provenance:
        existing.keyword = keyword
        existing.category_line = category_line
        existing.word_type = word_type
        existing.primary_volume = metrics.primary_volume
        existing.primary_unit = metrics.primary_unit
        existing.secondary_volume = metrics.secondary_volume
        existing.secondary_unit = metrics.secondary_unit
        existing.heat_score = metrics.heat_score
        existing.raw_metrics = metrics.raw_metrics
        existing.last_task_run_id = context.run_id
        existing.last_raw_record_id = record.id
        if is_live_provenance:
            existing.stat_caliber = platform_default_stat_caliber(platform)
        if existing.profile_id is None and context.profile_id is not None:
            existing.profile_id = context.profile_id
        if (
            old_primary_volume > 0
            and int(metrics.primary_volume) != old_primary_volume
        ):
            existing.previous_primary_volume = old_primary_volume
            existing.heat_trend = derive_heat_trend(
                old_primary_volume, int(metrics.primary_volume)
            )
    existing.last_collected_at = collected_at
    existing.last_collection_status = context.run_status
    existing.collection_revision = max(
        int(existing.collection_revision), snapshot_version
    )
    existing.query_max_results = max(1, min(30, query_max_results))
    existing.top_n = max(1, min(200, int(context.top_n)))
    existing.data_origin = parsed.data_origin
    existing.volume_caliber_note = parsed.volume_caliber_note
    existing.sample_posts = parsed.sample_posts
    # 已存在词条重提时也必须回写 auto_update 配置（吸收 Quarry 缺陷修复）。
    existing.auto_update_enabled = auto_update_enabled
    if existing.auto_update_enabled and existing.status != "archived":
        existing.next_scheduled_at = (
            collected_at + timedelta(hours=AUTO_UPDATE_INTERVAL_HOURS)
        )
    else:
        existing.next_scheduled_at = None
    _apply_business_meta(
        existing,
        context.business,
        platform=platform,
        locale=locale,
        apply_explicit=context.apply_business_attrs,
        now=collected_at,
    )

    context.seen_keys.add(normalized_key)
    stats.updated = 1
    if seen_before:
        stats.merged = 1
    await session.flush()
    return stats


async def _upsert_manual_items(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    queries: list[QuerySpec],
    platforms: list[str],
    locale: str,
    category_line: str,
    business: BusinessMeta | None,
    top_n: int,
    max_results: int,
    now: datetime,
) -> UpsertStats:
    """沉淀 FB 等手工维护平台记录（不走自动爬虫，强制关闭自动更新）。"""
    stats = UpsertStats()
    for query in queries:
        keyword = _clean_keyword(query.keyword)
        normalized_key = normalize_topic_key(keyword)
        for platform in platforms:
            result = await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == workspace_id,
                    TopicRadarItem.platform == platform,
                    TopicRadarItem.locale == locale,
                    TopicRadarItem.normalized_key == normalized_key,
                )
            )
            existing = result.scalar_one_or_none()
            country = (
                business.country_code
                if business and business.country_code
                else locale_to_country(locale)
            )
            tag_type = (
                business.tag_type
                if business and business.tag_type
                else word_type_to_tag_type(query.word_type)
            )
            stat_caliber = (
                business.stat_caliber
                if business and business.stat_caliber
                else platform_default_stat_caliber(platform)
            )
            if existing is None:
                item = TopicRadarItem(
                    workspace_id=workspace_id,
                    profile_id=None,
                    platform=platform,
                    locale=locale,
                    category_line=category_line,
                    word_type=query.word_type,
                    keyword=keyword,
                    normalized_key=normalized_key,
                    seed_keyword=keyword,
                    source_type=SOURCE_TYPE_MANUAL,
                    status=(
                        business.status
                        if business and business.status
                        else "candidate"
                    ),
                    auto_update_enabled=False,
                    primary_volume=0,
                    primary_unit="manual",
                    secondary_volume=0,
                    secondary_unit="manual",
                    heat_score=0.0,
                    heat_delta=None,
                    raw_metrics={
                        "manual_entry": True,
                        "boundary": "FB 不走自动爬虫出网，仅支持底表手工维护",
                    },
                    last_task_run_id=None,
                    last_raw_record_id=None,
                    last_collected_at=None,
                    next_scheduled_at=None,
                    last_collection_status="manual",
                    collection_revision=0,
                    query_max_results=max_results,
                    top_n=top_n,
                    meaning_zh=business.meaning_zh if business else None,
                    heat_trend="待观察",
                    country_code=country,
                    stat_caliber=stat_caliber,
                    tag_type=tag_type,
                    applicable_categories=list(business.applicable_categories)
                    if business
                    else [],
                    target_audiences=list(business.target_audiences)
                    if business
                    else [],
                    relevance_level=business.relevance_level
                    if business and business.relevance_level
                    else "中",
                    usage_priority=business.usage_priority
                    if business and business.usage_priority
                    else "P3观察研究",
                    marketing_channels=list(business.marketing_channels)
                    if business
                    else [],
                    owner_name=business.owner_name if business else None,
                    previous_primary_volume=None,
                    data_origin=DATA_ORIGIN_MANUAL_IMPORT,
                    volume_caliber_note=None,
                    sample_posts=[],
                )
                session.add(item)
                await session.flush()
                stats.created += 1
            else:
                existing.auto_update_enabled = False
                existing.next_scheduled_at = None
                existing.top_n = max(1, min(200, int(top_n)))
                existing.data_origin = DATA_ORIGIN_MANUAL_IMPORT
                existing.volume_caliber_note = None
                existing.sample_posts = []
                _apply_business_meta(
                    existing,
                    business,
                    platform=platform,
                    locale=locale,
                    apply_explicit=True,
                    now=now,
                )
                existing.auto_update_enabled = False
                existing.next_scheduled_at = None
                stats.updated += 1
                stats.merged += 1
                await session.flush()
    return stats


async def _ingest_raw_records(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    raw_records: list[RawRecord],
    context: _UpsertContext,
    auto_update_enabled: bool,
) -> UpsertStats:
    total = UpsertStats()
    for record in raw_records:
        # content 自带 snapshot_version；调用方 context.snapshot_version 兜底。
        collected_at = (
            datetime.now(UTC)
            if record.collected_at is None
            else _aware(record.collected_at)
        )
        stats = await _upsert_item_from_record(
            session,
            record=record,
            context=context,
            auto_update_enabled=auto_update_enabled,
            collected_at=collected_at,
        )
        total.created += stats.created
        total.updated += stats.updated
        total.merged += stats.merged
        total.skipped += stats.skipped
    return total


async def apply_top_n_retention(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    top_n: int = DEFAULT_TOP_N,
) -> int:
    """按平台/语种分组保留候选池 Top N，超出者归档。

    只影响 ``status == "candidate"`` 的条目；重点监测与已归档不变。
    """
    if top_n < 1:
        raise TopicRadarValidationError("top_n must be >= 1")
    result = await session.execute(
        select(TopicRadarItem).where(
            TopicRadarItem.workspace_id == workspace_id,
            TopicRadarItem.status == "candidate",
        )
    )
    rows = list(result.scalars().all())
    groups: dict[tuple[str, str], list[TopicRadarItem]] = {}
    for row in rows:
        groups.setdefault((row.platform, row.locale), []).append(row)
    archived = 0
    for items in groups.values():
        items.sort(key=lambda item: (-float(item.heat_score), item.normalized_key))
        for item in items[top_n:]:
            item.status = "archived"
            item.next_scheduled_at = None
            archived += 1
    if archived:
        await session.flush()
    return archived


async def _submit_queries(
    session: AsyncSession,
    workspace: Workspace,
    *,
    queries: list[QuerySpec],
    platforms: list[str],
    locale: str,
    category_line: str,
    profile_id: uuid.UUID | None,
    top_n: int,
    auto_update_enabled: bool,
    max_results: int,
    source_type: str,
    themes_submitted: int | None = None,
    business: BusinessMeta | None = None,
    apply_business_attrs: bool = False,
) -> SubmissionOutcome:
    clean_platforms = _validate_platforms(
        platforms, allowed=AUTO_COLLECT_PLATFORMS
    )
    clean_locale = _validate_locale(locale)
    clean_category = _validate_category_line(category_line)
    if not 1 <= top_n <= 200:
        raise TopicRadarValidationError("top_n must be between 1 and 200")
    if not 1 <= max_results <= 30:
        raise TopicRadarValidationError("max_results must be between 1 and 30")
    if not queries:
        raise TopicRadarValidationError("queries must not be empty")

    deduped_queries: list[QuerySpec] = []
    seen_query_keys: set[str] = set()
    for query in queries:
        keyword = _clean_keyword(query.keyword)
        word_type = _validate_word_type(query.word_type)
        key = normalize_topic_key(keyword)
        if key in seen_query_keys:
            continue
        seen_query_keys.add(key)
        deduped_queries.append(QuerySpec(keyword=keyword, word_type=word_type))

    profile: TopicRadarProfile | None = None
    if profile_id is not None:
        profile = await get_profile(session, workspace.id, profile_id)
        if profile is None:
            raise TopicRadarNotFoundError("profile_not_found")

    requested_project_id = profile.project_id if profile is not None else None
    project_id = await ensure_topic_radar_project(
        session, workspace, requested_project_id
    )
    if profile is not None and profile.project_id is None:
        profile.project_id = project_id
        await session.flush()

    runs: list[CollectionRunSummary] = []
    total_stats = UpsertStats()

    for query in deduped_queries:
        for platform in clean_platforms:
            outcome, raw_records = await _run_collection_query(
                session,
                workspace,
                project_id=project_id,
                platform=platform,
                keyword=query.keyword,
                locale=clean_locale,
                category_line=clean_category,
                word_type=query.word_type,
                max_results=max_results,
                snapshot_version=0,
                top_n=top_n,
            )
            context = _UpsertContext(
                workspace_id=workspace.id,
                platform=platform,
                locale=clean_locale,
                category_line=clean_category,
                word_type=query.word_type,
                seed_keyword=query.keyword,
                profile_id=profile_id,
                source_type=source_type,
                run_id=outcome.run.id,
                run_status=outcome.run.status,
                snapshot_version=0,
                top_n=top_n,
                business=business,
                apply_business_attrs=apply_business_attrs,
            )
            stats = await _ingest_raw_records(
                session,
                workspace.id,
                raw_records=raw_records,
                context=context,
                auto_update_enabled=auto_update_enabled,
            )
            total_stats.created += stats.created
            total_stats.updated += stats.updated
            total_stats.merged += stats.merged
            total_stats.skipped += stats.skipped
            runs.append(
                CollectionRunSummary(
                    task_run_id=outcome.run.id,
                    task_id=outcome.task_id,
                    source_id=outcome.source_id,
                    platform=platform,
                    keyword=query.keyword,
                    status=outcome.run.status,
                    records_count=outcome.run.records_count,
                    error_message=outcome.run.error_message,
                    raw_record_ids=tuple(str(record.id) for record in raw_records),
                )
            )

    retention_archived = await apply_top_n_retention(
        session, workspace.id, top_n=top_n
    )
    await session.commit()
    return SubmissionOutcome(
        runs=tuple(runs),
        stats=total_stats,
        retention_archived=retention_archived,
        top_n=top_n,
        themes_submitted=themes_submitted,
    )


async def submit_keyword_batch(
    session: AsyncSession,
    workspace: Workspace,
    *,
    keywords: list[str],
    platforms: list[str],
    locale: str | None = None,
    country_code: str | None = None,
    category_line: str = "mother_baby",
    word_type: str = "product",
    tag_type: str | None = None,
    meaning_zh: str | None = None,
    stat_caliber: str | None = None,
    applicable_categories: list[str] | None = None,
    target_audiences: list[str] | None = None,
    relevance_level: str | None = None,
    usage_priority: str | None = None,
    marketing_channels: list[str] | None = None,
    owner_name: str | None = None,
    status: str | None = None,
    profile_id: uuid.UUID | None = None,
    top_n: int = DEFAULT_TOP_N,
    auto_update_enabled: bool = True,
    max_results: int = 8,
) -> SubmissionOutcome:
    if not keywords:
        raise TopicRadarValidationError("keywords must not be empty")
    if locale is None and country_code is None:
        raise TopicRadarValidationError(
            "either locale or country_code is required"
        )
    resolved_country: str | None = None
    if country_code is not None:
        resolved_country = _validate_country_code(country_code)
    if locale is None and resolved_country is not None:
        resolved_locale = COUNTRY_LOCALE_MAP[resolved_country]
    else:
        assert locale is not None
        resolved_locale = _validate_locale(locale)
    if resolved_country is None:
        resolved_country = locale_to_country(resolved_locale)

    clean_platforms = _validate_platforms(platforms, allowed=SUPPORTED_PLATFORMS)
    clean_word_type = _validate_word_type(word_type)
    clean_tag_type = (
        _validate_tag_type(tag_type)
        if tag_type is not None
        else word_type_to_tag_type(clean_word_type)
    )
    if tag_type is not None:
        clean_word_type = tag_type_to_word_type(clean_tag_type)
    clean_caliber = (
        _validate_stat_caliber(stat_caliber) if stat_caliber else None
    )
    clean_relevance = (
        _validate_relevance_level(relevance_level) if relevance_level else None
    )
    clean_priority = (
        _validate_usage_priority(usage_priority) if usage_priority else None
    )
    clean_status = _validate_status(status) if status else None
    clean_channels = _validate_marketing_channels(marketing_channels or [])
    clean_categories = _clean_term_list(
        applicable_categories or [], "applicable_categories"
    )
    clean_audiences = _clean_term_list(
        target_audiences or [], "target_audiences"
    )
    clean_meaning = (
        (clean_example_prefix_text(meaning_zh).strip() or None)
        if meaning_zh
        else None
    )
    if clean_meaning == "未标注":
        clean_meaning = None
    clean_owner = (owner_name.strip() or None) if owner_name else None
    if clean_owner == "未指派":
        clean_owner = None

    business = BusinessMeta(
        country_code=resolved_country,
        meaning_zh=clean_meaning,
        tag_type=clean_tag_type,
        stat_caliber=clean_caliber,
        applicable_categories=tuple(clean_categories),
        target_audiences=tuple(clean_audiences),
        relevance_level=clean_relevance,
        usage_priority=clean_priority,
        marketing_channels=tuple(clean_channels),
        owner_name=clean_owner,
        status=clean_status,
    )
    queries = [
        QuerySpec(keyword=_clean_keyword(keyword), word_type=clean_word_type)
        for keyword in keywords
    ]
    auto_platforms = [p for p in clean_platforms if p in AUTO_COLLECT_PLATFORMS]
    manual_platforms = [p for p in clean_platforms if p == "facebook"]

    runs: list[CollectionRunSummary] = []
    total_stats = UpsertStats()
    retention_archived = 0

    if auto_platforms:
        auto_outcome = await _submit_queries(
            session,
            workspace,
            queries=queries,
            platforms=auto_platforms,
            locale=resolved_locale,
            category_line=category_line,
            profile_id=profile_id,
            top_n=top_n,
            auto_update_enabled=auto_update_enabled,
            max_results=max_results,
            source_type=SOURCE_TYPE_DIRECT_INPUT,
            business=business,
            apply_business_attrs=True,
        )
        runs.extend(auto_outcome.runs)
        total_stats.created += auto_outcome.stats.created
        total_stats.updated += auto_outcome.stats.updated
        total_stats.merged += auto_outcome.stats.merged
        total_stats.skipped += auto_outcome.stats.skipped
        retention_archived = auto_outcome.retention_archived

    if manual_platforms:
        manual_stats = await _upsert_manual_items(
            session,
            workspace.id,
            queries=queries,
            platforms=manual_platforms,
            locale=resolved_locale,
            category_line=_validate_category_line(category_line),
            business=business,
            top_n=top_n,
            max_results=max_results,
            now=datetime.now(UTC),
        )
        total_stats.created += manual_stats.created
        total_stats.updated += manual_stats.updated
        total_stats.merged += manual_stats.merged
        total_stats.skipped += manual_stats.skipped
        await session.commit()

    return SubmissionOutcome(
        runs=tuple(runs),
        stats=total_stats,
        retention_archived=retention_archived,
        top_n=top_n,
        themes_submitted=None,
    )


async def submit_profile_exploration(
    session: AsyncSession,
    workspace: Workspace,
    *,
    profile_id: uuid.UUID,
    platforms: list[str],
    theme_keys: list[str] | None = None,
    themes: list[tuple[str, str]] | None = None,
    top_n: int = DEFAULT_TOP_N,
    auto_update_enabled: bool = True,
    max_results: int = 8,
) -> SubmissionOutcome:
    """提交产品档案探索主题（可预览勾选）并触发首次跨平台采集。"""
    profile = await get_profile(session, workspace.id, profile_id)
    if profile is None:
        raise TopicRadarNotFoundError("profile_not_found")
    generated = generate_exploration_themes(profile)

    queries: list[QuerySpec] = []
    if themes is not None:
        if not themes:
            raise TopicRadarValidationError("themes must not be empty")
        for keyword, word_type in themes:
            queries.append(
                QuerySpec(
                    keyword=_clean_keyword(keyword),
                    word_type=_validate_word_type(word_type),
                )
            )
    elif theme_keys is not None:
        by_key = {theme["theme_key"]: theme for theme in generated}
        unknown = [key for key in theme_keys if key not in by_key]
        if unknown:
            raise TopicRadarValidationError(
                f"unknown theme_keys: {', '.join(unknown[:5])}"
            )
        for key in theme_keys:
            theme = by_key[key]
            queries.append(
                QuerySpec(keyword=theme["keyword"], word_type=theme["word_type"])
            )
    else:
        for theme in generated:
            queries.append(
                QuerySpec(keyword=theme["keyword"], word_type=theme["word_type"])
            )
    if not queries:
        raise TopicRadarValidationError(
            "profile has no morpheme terms to build exploration themes"
        )

    profile_country = (
        getattr(profile, "country_code", None)
        or locale_to_country(profile.target_locale)
    )
    sub_category = getattr(profile, "sub_category", None)
    business = BusinessMeta(
        country_code=profile_country,
        applicable_categories=(sub_category,) if sub_category else (),
    )
    return await _submit_queries(
        session,
        workspace,
        queries=queries,
        platforms=platforms,
        locale=profile.target_locale,
        category_line=profile.category_line,
        profile_id=profile.id,
        top_n=top_n,
        auto_update_enabled=auto_update_enabled,
        max_results=max_results,
        source_type=SOURCE_TYPE_PROFILE_EXPLORATION,
        themes_submitted=len(queries),
        business=business,
        apply_business_attrs=False,
    )


# ---------------------------------------------------------------------------
# Item queries / state / refresh / scheduler
# ---------------------------------------------------------------------------


async def get_item(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    item_id: uuid.UUID,
) -> TopicRadarItem | None:
    result = await session.execute(
        select(TopicRadarItem).where(
            TopicRadarItem.id == item_id,
            TopicRadarItem.workspace_id == workspace_id,
        )
    )
    return result.scalar_one_or_none()


def _json_array_contains(column: Any, values: set[str]) -> Any:
    patterns: set[str] = set()
    for value in values:
        if not value:
            continue
        patterns.add(f'"{value}"')
        # SQLite 下 SQLAlchemy 默认以 ensure_ascii=True 序列化 JSON，
        # PostgreSQL 则保留原生 UTF-8；双形态匹配保证跨库中文/变音字符筛选一致。
        encoded = json.dumps(value, ensure_ascii=True)[1:-1]
        patterns.add(f'"{encoded}"')
    conditions = [
        cast(column, String).like(
            f"%{_aware_escape_like(pattern)}%", escape="\\"
        )
        for pattern in sorted(patterns)
    ]
    if not conditions:
        return None
    return or_(*conditions)


def _category_filter_variants(value: str) -> set[str]:
    cleaned = value.strip()
    variants = {cleaned}
    if cleaned in MOTHER_BABY_CATEGORY_ALIASES:
        variants.add(MOTHER_BABY_CATEGORY_ALIASES[cleaned])
    for short_name, canonical in MOTHER_BABY_CATEGORY_ALIASES.items():
        if canonical == cleaned:
            variants.add(short_name)
    return variants


def _build_item_statement(
    workspace_id: uuid.UUID,
    filters: TopicItemFilters,
) -> Any:
    statement = select(TopicRadarItem).where(
        TopicRadarItem.workspace_id == workspace_id
    )
    if filters.locale is not None:
        statement = statement.where(
            TopicRadarItem.locale == _validate_locale(filters.locale)
        )
    if filters.platform is not None:
        statement = statement.where(
            TopicRadarItem.platform == _validate_platform(filters.platform)
        )
    if filters.country_code is not None:
        country = _validate_country_code(filters.country_code)
        matching_locales = [
            locale
            for locale, mapped in LOCALE_TO_COUNTRY_MAP.items()
            if mapped == country
        ]
        statement = statement.where(
            or_(
                TopicRadarItem.country_code == country,
                and_(
                    TopicRadarItem.country_code.is_(None),
                    TopicRadarItem.locale.in_(matching_locales),
                ),
            )
        )
    if filters.category_line is not None:
        statement = statement.where(
            TopicRadarItem.category_line == _validate_category_line(
                filters.category_line
            )
        )
    if filters.word_type is not None:
        statement = statement.where(
            TopicRadarItem.word_type == _validate_word_type(filters.word_type)
        )
    if filters.tag_type is not None:
        tag_type = _validate_tag_type(filters.tag_type)
        statement = statement.where(
            or_(
                TopicRadarItem.tag_type == tag_type,
                and_(
                    TopicRadarItem.tag_type.is_(None),
                    TopicRadarItem.word_type == tag_type_to_word_type(tag_type),
                ),
            )
        )
    if filters.stat_caliber is not None:
        statement = statement.where(
            TopicRadarItem.stat_caliber == _validate_stat_caliber(filters.stat_caliber)
        )
    if filters.relevance_level is not None:
        statement = statement.where(
            TopicRadarItem.relevance_level
            == _validate_relevance_level(filters.relevance_level)
        )
    normalized_priority: str | None = None
    if filters.usage_priority is not None:
        normalized_priority = _validate_usage_priority(filters.usage_priority)
        statement = statement.where(
            TopicRadarItem.usage_priority == normalized_priority
        )
    if filters.heat_trend is not None:
        statement = statement.where(
            TopicRadarItem.heat_trend == _validate_heat_trend(filters.heat_trend)
        )
    if filters.applicable_category is not None and filters.applicable_category.strip():
        variants = _category_filter_variants(filters.applicable_category)
        condition = _json_array_contains(
            TopicRadarItem.applicable_categories, variants
        )
        if condition is not None:
            statement = statement.where(condition)
    if filters.target_audience is not None and filters.target_audience.strip():
        condition = _json_array_contains(
            TopicRadarItem.target_audiences, {filters.target_audience.strip()}
        )
        if condition is not None:
            statement = statement.where(condition)
    if filters.marketing_channel is not None and filters.marketing_channel.strip():
        channel = filters.marketing_channel.strip()
        if channel not in MARKETING_CHANNELS:
            raise TopicRadarValidationError(
                f"marketing_channel must be one of {', '.join(MARKETING_CHANNELS)}"
            )
        condition = _json_array_contains(
            TopicRadarItem.marketing_channels, {channel}
        )
        if condition is not None:
            statement = statement.where(condition)
    if filters.source_type is not None:
        statement = statement.where(
            TopicRadarItem.source_type == filters.source_type.strip()
        )
    if filters.scene_tag is not None and filters.scene_tag.strip():
        needle = f"%{_aware_escape_like(filters.scene_tag.strip().lower())}%"
        statement = statement.where(
            func.lower(func.coalesce(TopicRadarItem.scene_tag, "")).like(
                needle, escape="\\"
            )
        )
    if filters.discovery_track is not None and filters.discovery_track.strip():
        statement = statement.where(
            func.lower(TopicRadarItem.discovery_track)
            == filters.discovery_track.strip().lower()
        )
    if filters.needs_market_variant is not None:
        statement = statement.where(
            TopicRadarItem.needs_market_variant.is_(
                bool(filters.needs_market_variant)
            )
        )
    if filters.reference_market is not None and filters.reference_market.strip():
        statement = statement.where(
            func.upper(func.coalesce(TopicRadarItem.reference_market, ""))
            == filters.reference_market.strip().upper()
        )
    if (
        filters.source_search_keyword is not None
        and filters.source_search_keyword.strip()
    ):
        needle = (
            f"%{_aware_escape_like(filters.source_search_keyword.strip().lower())}%"
        )
        statement = statement.where(
            func.lower(func.coalesce(TopicRadarItem.source_search_keyword, "")).like(
                needle, escape="\\"
            )
        )
    if filters.product_line is not None and filters.product_line.strip():
        raw_line = filters.product_line.strip()
        if raw_line in PASSTHROUGH_BUSINESS_LINES:
            statement = statement.where(TopicRadarItem.product_line == raw_line)
        else:
            normalized_line = normalize_product_line(raw_line)
            # product_line 为空的存量行回退按 canonical 品类匹配（覆盖 v5 全部 21 子品类）。
            category_variants = {
                canonical
                for canonical in STANDARD_SUBCATEGORIES_V5
                if resolve_product_line_for_category(canonical) == normalized_line
            }
            if normalized_line == "喂养(P0)":
                category_variants.add("餐具清洗机")
            line_variants = {normalized_line} if normalized_line else set()
            if normalized_line == "家纺与出行(P1)":
                # 直通业务线「家居」聚合归入「家纺与出行(P1)」。
                line_variants.add("家居")
            if normalized_line:
                if category_variants:
                    statement = statement.where(
                        or_(
                            TopicRadarItem.product_line.in_(line_variants),
                            and_(
                                TopicRadarItem.product_line.is_(None),
                                _json_array_contains(
                                    TopicRadarItem.applicable_categories,
                                    category_variants,
                                ),
                            ),
                        )
                    )
                else:
                    statement = statement.where(
                        TopicRadarItem.product_line.in_(line_variants)
                    )
            else:
                statement = statement.where(TopicRadarItem.product_line == raw_line)
    if filters.data_origin is not None:
        requested_origin = filters.data_origin.strip()
        if requested_origin == "live":
            # 前端"实时数据"桶：匹配 live_hybrid / live_tikhub / live_monid。
            statement = statement.where(
                TopicRadarItem.data_origin.like("live\\_%", escape="\\")
            )
        else:
            statement = statement.where(
                TopicRadarItem.data_origin
                == _validate_data_origin(requested_origin)
            )
    if filters.freshness_status is not None:
        freshness = filters.freshness_status.strip().lower()
        cutoff = datetime.now(UTC) - timedelta(hours=AUTO_UPDATE_INTERVAL_HOURS)
        if freshness == "fresh":
            statement = statement.where(
                TopicRadarItem.last_collected_at.is_not(None),
                TopicRadarItem.last_collected_at >= cutoff,
            )
        elif freshness == "stale":
            statement = statement.where(
                TopicRadarItem.last_collected_at.is_not(None),
                TopicRadarItem.last_collected_at < cutoff,
            )
        elif freshness == "unevaluated":
            statement = statement.where(TopicRadarItem.last_collected_at.is_(None))
        else:
            raise TopicRadarValidationError(
                "freshness_status must be one of fresh, stale, unevaluated"
            )
    normalized_status: str | None = None
    if filters.status is not None:
        normalized_status = _validate_status(filters.status)
        statement = statement.where(TopicRadarItem.status == normalized_status)
    if (
        filters.exclude_rejected
        and not filters.include_rejected
        and normalized_priority != _DISCOURAGED_PRIORITY
        and normalized_status != "archived"
    ):
        if normalized_status is None:
            statement = statement.where(TopicRadarItem.status != "archived")
        statement = statement.where(
            or_(
                TopicRadarItem.usage_priority.is_(None),
                TopicRadarItem.usage_priority != _DISCOURAGED_PRIORITY,
            )
        )
    if filters.profile_id is not None:
        statement = statement.where(TopicRadarItem.profile_id == filters.profile_id)
    if filters.q is not None and filters.q.strip():
        needle = f"%{_aware_escape_like(filters.q.strip().lower())}%"
        statement = statement.where(
            or_(
                func.lower(TopicRadarItem.keyword).like(needle, escape="\\"),
                func.lower(TopicRadarItem.normalized_key).like(needle, escape="\\"),
                func.lower(TopicRadarItem.seed_keyword).like(needle, escape="\\"),
                func.lower(func.coalesce(TopicRadarItem.meaning_zh, "")).like(
                    needle, escape="\\"
                ),
                func.lower(func.coalesce(TopicRadarItem.owner_name, "")).like(
                    needle, escape="\\"
                ),
            )
        )
    if filters.sort not in ALLOWED_SORTS:
        raise TopicRadarValidationError(
            f"sort must be one of {', '.join(sorted(ALLOWED_SORTS))}"
        )
    sort_by_key: str | None = None
    if filters.sort_by is not None and filters.sort_by.strip():
        sort_by_key = filters.sort_by.strip()
        if sort_by_key not in ALLOWED_SORT_BY:
            raise TopicRadarValidationError(
                f"sort_by must be one of {', '.join(sorted(ALLOWED_SORT_BY))}"
            )
    sort_dir_key: str | None = None
    if filters.sort_dir is not None and filters.sort_dir.strip():
        sort_dir_key = filters.sort_dir.strip().lower()
        if sort_dir_key not in ALLOWED_SORT_DIRS:
            raise TopicRadarValidationError(
                f"sort_dir must be one of {', '.join(sorted(ALLOWED_SORT_DIRS))}"
            )

    origin_rank = case(
        (TopicRadarItem.data_origin.like("live\\_%", escape="\\"), 0),
        (TopicRadarItem.data_origin == DATA_ORIGIN_MANUAL_IMPORT, 1),
        else_=2,
    )
    priority_rank = _priority_rank_sql_expr()
    effective_delta = func.coalesce(
        TopicRadarItem.heat_delta,
        case(
            (
                TopicRadarItem.previous_primary_volume.is_not(None),
                cast(
                    TopicRadarItem.primary_volume
                    - TopicRadarItem.previous_primary_volume,
                    Float,
                ),
            ),
            else_=0.0,
        ),
    )
    has_known_delta = or_(
        TopicRadarItem.heat_delta.is_not(None),
        TopicRadarItem.previous_primary_volume.is_not(None),
    )
    no_known_delta = and_(
        TopicRadarItem.heat_delta.is_(None),
        TopicRadarItem.previous_primary_volume.is_(None),
    )
    effective_trend_rank = case(
        (
            and_(
                TopicRadarItem.heat_trend == "快速上升",
                or_(no_known_delta, effective_delta > 0),
            ),
            0,
        ),
        (
            and_(
                TopicRadarItem.heat_trend == "稳定上升",
                or_(no_known_delta, effective_delta > 0),
            ),
            1,
        ),
        (
            and_(
                TopicRadarItem.heat_trend.in_(("快速上升", "稳定上升")),
                has_known_delta,
                effective_delta < 0,
            ),
            3,
        ),
        (
            and_(
                TopicRadarItem.heat_trend.in_(("快速上升", "稳定上升")),
                has_known_delta,
                effective_delta == 0,
            ),
            2,
        ),
        (TopicRadarItem.heat_trend == "稳定", 2),
        (TopicRadarItem.heat_trend == "下降", 3),
        else_=4,
    )
    measured_rank = case(
        (
            or_(
                TopicRadarItem.primary_volume > 0,
                TopicRadarItem.last_collected_at.is_not(None),
            ),
            0,
        ),
        else_=1,
    )
    effective_updated_expr = case(
        (
            TopicRadarItem.last_collected_at.is_not(None),
            TopicRadarItem.last_collected_at,
        ),
        (TopicRadarItem.platform == "facebook", TopicRadarItem.updated_at),
        else_=None,
    )

    if sort_by_key is not None and not (
        sort_by_key == "default" and filters.sort != "default"
    ):
        resolved_by = sort_by_key
        resolved_dir = sort_dir_key or "desc"
        if resolved_by == "default":
            statement = statement.order_by(
                origin_rank.asc(),
                priority_rank.asc(),
                measured_rank.asc(),
                TopicRadarItem.primary_volume.desc(),
                TopicRadarItem.heat_score.desc(),
                TopicRadarItem.updated_at.desc(),
                TopicRadarItem.id.asc(),
            )
        elif resolved_by == "primary_volume":
            if resolved_dir == "asc":
                statement = statement.order_by(
                    TopicRadarItem.primary_volume.asc(),
                    origin_rank.asc(),
                    TopicRadarItem.heat_score.asc(),
                    TopicRadarItem.id.asc(),
                )
            else:
                statement = statement.order_by(
                    TopicRadarItem.primary_volume.desc(),
                    origin_rank.asc(),
                    TopicRadarItem.heat_score.desc(),
                    TopicRadarItem.id.asc(),
                )
        elif resolved_by == "heat_score":
            if resolved_dir == "asc":
                statement = statement.order_by(
                    TopicRadarItem.heat_score.asc(), TopicRadarItem.id.asc()
                )
            else:
                statement = statement.order_by(
                    TopicRadarItem.heat_score.desc(),
                    TopicRadarItem.updated_at.desc(),
                    TopicRadarItem.id.asc(),
                )
        elif resolved_by == "priority":
            if resolved_dir == "asc":
                statement = statement.order_by(
                    priority_rank.desc(),
                    origin_rank.asc(),
                    TopicRadarItem.primary_volume.asc(),
                    TopicRadarItem.heat_score.asc(),
                    TopicRadarItem.id.asc(),
                )
            else:
                statement = statement.order_by(
                    priority_rank.asc(),
                    origin_rank.asc(),
                    TopicRadarItem.primary_volume.desc(),
                    TopicRadarItem.heat_score.desc(),
                    TopicRadarItem.id.asc(),
                )
        elif resolved_by == "trend":
            if resolved_dir == "asc":
                statement = statement.order_by(
                    effective_trend_rank.desc(),
                    effective_delta.asc(),
                    TopicRadarItem.primary_volume.asc(),
                    TopicRadarItem.heat_score.asc(),
                    TopicRadarItem.id.desc(),
                )
            else:
                statement = statement.order_by(
                    effective_trend_rank.asc(),
                    effective_delta.desc(),
                    TopicRadarItem.primary_volume.desc(),
                    TopicRadarItem.heat_score.desc(),
                    TopicRadarItem.id.asc(),
                )
        elif resolved_by == "source_video_count":
            if resolved_dir == "asc":
                statement = statement.order_by(
                    TopicRadarItem.source_video_count.asc(),
                    TopicRadarItem.primary_volume.asc(),
                    TopicRadarItem.heat_score.asc(),
                    TopicRadarItem.id.asc(),
                )
            else:
                statement = statement.order_by(
                    TopicRadarItem.source_video_count.desc(),
                    TopicRadarItem.primary_volume.desc(),
                    TopicRadarItem.heat_score.desc(),
                    TopicRadarItem.id.asc(),
                )
        else:  # updated_at
            if resolved_dir == "asc":
                statement = statement.order_by(
                    effective_updated_expr.asc().nullslast(),
                    TopicRadarItem.updated_at.asc(),
                    TopicRadarItem.id.asc(),
                )
            else:
                statement = statement.order_by(
                    effective_updated_expr.desc().nullslast(),
                    TopicRadarItem.updated_at.desc(),
                    TopicRadarItem.id.asc(),
                )
    elif filters.sort in {"default", "authenticity_desc"}:
        statement = statement.order_by(
            origin_rank.asc(),
            priority_rank.asc(),
            measured_rank.asc(),
            TopicRadarItem.primary_volume.desc(),
            TopicRadarItem.heat_score.desc(),
            TopicRadarItem.updated_at.desc(),
            TopicRadarItem.id.asc(),
        )
    elif filters.sort == "primary_desc":
        statement = statement.order_by(
            TopicRadarItem.primary_volume.desc(),
            origin_rank.asc(),
            TopicRadarItem.heat_score.desc(),
            TopicRadarItem.id.asc(),
        )
    elif filters.sort == "primary_asc":
        statement = statement.order_by(
            TopicRadarItem.primary_volume.asc(),
            origin_rank.asc(),
            TopicRadarItem.heat_score.asc(),
            TopicRadarItem.id.asc(),
        )
    elif filters.sort == "heat_desc":
        statement = statement.order_by(
            TopicRadarItem.heat_score.desc(),
            TopicRadarItem.updated_at.desc(),
            TopicRadarItem.id.asc(),
        )
    elif filters.sort == "heat_asc":
        statement = statement.order_by(
            TopicRadarItem.heat_score.asc(), TopicRadarItem.id.asc()
        )
    elif filters.sort == "priority_desc":
        statement = statement.order_by(
            priority_rank.asc(),
            origin_rank.asc(),
            TopicRadarItem.primary_volume.desc(),
            TopicRadarItem.heat_score.desc(),
            TopicRadarItem.id.asc(),
        )
    elif filters.sort == "priority_asc":
        statement = statement.order_by(
            priority_rank.desc(),
            origin_rank.asc(),
            TopicRadarItem.primary_volume.asc(),
            TopicRadarItem.heat_score.asc(),
            TopicRadarItem.id.asc(),
        )
    elif filters.sort == "trend_desc":
        statement = statement.order_by(
            effective_trend_rank.asc(),
            effective_delta.desc(),
            TopicRadarItem.primary_volume.desc(),
            TopicRadarItem.heat_score.desc(),
            TopicRadarItem.id.asc(),
        )
    elif filters.sort == "trend_asc":
        statement = statement.order_by(
            effective_trend_rank.desc(),
            effective_delta.asc(),
            TopicRadarItem.primary_volume.asc(),
            TopicRadarItem.heat_score.asc(),
            TopicRadarItem.id.desc(),
        )
    elif filters.sort == "updated_desc":
        statement = statement.order_by(
            TopicRadarItem.updated_at.desc(), TopicRadarItem.id.asc()
        )
    elif filters.sort == "updated_asc":
        statement = statement.order_by(
            TopicRadarItem.updated_at.asc(), TopicRadarItem.id.asc()
        )
    elif filters.sort in {"source_video_count", "source_video_count_desc"}:
        statement = statement.order_by(
            TopicRadarItem.source_video_count.desc(),
            TopicRadarItem.primary_volume.desc(),
            TopicRadarItem.heat_score.desc(),
            TopicRadarItem.id.asc(),
        )
    elif filters.sort == "source_video_count_asc":
        statement = statement.order_by(
            TopicRadarItem.source_video_count.asc(),
            TopicRadarItem.primary_volume.asc(),
            TopicRadarItem.heat_score.asc(),
            TopicRadarItem.id.asc(),
        )
    else:  # last_collected_desc
        statement = statement.order_by(
            TopicRadarItem.last_collected_at.desc().nullslast(),
            TopicRadarItem.id.asc(),
        )
    return statement


def _priority_rank_sql_expr() -> Any:
    return case(
        (TopicRadarItem.usage_priority == "P0必须使用", 0),
        (TopicRadarItem.usage_priority == "P1重点推荐", 1),
        (TopicRadarItem.usage_priority == "P2灵活选用", 2),
        (TopicRadarItem.usage_priority == "P3观察研究", 3),
        else_=4,
    )


def _aware_escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def list_items(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    filters: TopicItemFilters | None = None,
) -> tuple[list[TopicRadarItem], int]:
    applied = filters or TopicItemFilters()
    if applied.limit < 1 or applied.limit > MAX_PAGE_LIMIT:
        raise TopicRadarValidationError(
            f"limit must be between 1 and {MAX_PAGE_LIMIT}"
        )
    if applied.offset < 0:
        raise TopicRadarValidationError("offset must be >= 0")
    base = _build_item_statement(workspace_id, applied)
    count_stmt = select(func.count()).select_from(base.order_by(None).subquery())
    total = int((await session.execute(count_stmt)).scalar_one())
    result = await session.execute(base.limit(applied.limit).offset(applied.offset))
    return list(result.scalars().all()), total


async def _set_item_status(
    item: TopicRadarItem,
    status: str,
    *,
    now: datetime,
) -> None:
    validated = _validate_status(status)
    item.status = validated
    if validated == "archived" or item.platform == "facebook":
        item.next_scheduled_at = None
    elif item.auto_update_enabled and item.next_scheduled_at is None:
        item.next_scheduled_at = now + timedelta(hours=AUTO_UPDATE_INTERVAL_HOURS)


async def _set_item_auto_update(
    item: TopicRadarItem,
    enabled: bool,
    *,
    now: datetime,
) -> None:
    effective = False if item.platform == "facebook" else enabled
    item.auto_update_enabled = effective
    if not effective or item.status == "archived":
        item.next_scheduled_at = None
    elif item.next_scheduled_at is None:
        item.next_scheduled_at = now + timedelta(hours=AUTO_UPDATE_INTERVAL_HOURS)


def _normalize_optional_meaning(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = _clean_term(value, "meaning_zh")
    return None if cleaned in {"未标注"} else cleaned


def _normalize_optional_owner(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = _clean_term(value, "owner_name")
    return None if cleaned in {"未指派"} else cleaned


def _product_line_priority_for_item(item: TopicRadarItem) -> str:
    line = resolve_item_product_line(item)
    return PRODUCT_LINE_PRIORITY_MAP.get(line, _DEFAULT_FALLBACK_PRIORITY)


async def _apply_mc_action(
    item: TopicRadarItem,
    action: str,
    *,
    explicit_priority: str | None,
    now: datetime,
) -> None:
    if action == "retain_monitor":
        if explicit_priority is not None:
            item.usage_priority = explicit_priority
        elif item.usage_priority not in _HIGH_PRIORITIES:
            item.usage_priority = _product_line_priority_for_item(item)
        await _set_item_status(item, "monitored", now=now)
        await _set_item_auto_update(item, True, now=now)
    elif action == "retain_only":
        if explicit_priority is not None:
            item.usage_priority = explicit_priority
        await _set_item_status(item, "monitored", now=now)
        await _set_item_auto_update(item, False, now=now)
    else:
        item.usage_priority = _DISCOURAGED_PRIORITY
        await _set_item_status(item, "archived", now=now)
        await _set_item_auto_update(item, False, now=now)
    if item.platform == "facebook":
        item.auto_update_enabled = False
        item.next_scheduled_at = None


async def update_item(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    item_id: uuid.UUID,
    *,
    status: str | None = None,
    auto_update_enabled: bool | None = None,
    now: datetime | None = None,
    updates: dict[str, Any] | None = None,
) -> TopicRadarItem:
    item = await get_item(session, workspace_id, item_id)
    if item is None:
        raise TopicRadarNotFoundError("item_not_found")
    current = _aware(now or datetime.now(UTC))
    payload = dict(updates or {})

    status_explicit = status is not None or "status" in payload
    auto_update_explicit = (
        auto_update_enabled is not None or "auto_update_enabled" in payload
    )
    priority_explicit = payload.get("usage_priority") is not None
    clean_mc_action = _validate_mc_action(
        str(payload["mc_action"])
        if payload.get("mc_action") is not None
        else None
    )

    resolved_status = status if status is not None else payload.get("status")
    resolved_auto = (
        auto_update_enabled
        if auto_update_enabled is not None
        else payload.get("auto_update_enabled")
    )
    resolved_priority: str | None = None

    if "top_n" in payload and payload["top_n"] is not None:
        top_n = int(payload["top_n"])
        if not 1 <= top_n <= 200:
            raise TopicRadarValidationError("top_n must be between 1 and 200")
        item.top_n = top_n
    if "meaning_zh" in payload:
        item.meaning_zh = _normalize_optional_meaning(payload["meaning_zh"])
    if "heat_trend" in payload and payload["heat_trend"] is not None:
        item.heat_trend = _validate_heat_trend(str(payload["heat_trend"]))
    if "country_code" in payload and payload["country_code"] is not None:
        item.country_code = _validate_country_code(str(payload["country_code"]))
    if "stat_caliber" in payload and payload["stat_caliber"] is not None:
        item.stat_caliber = _validate_stat_caliber(str(payload["stat_caliber"]))
    if "tag_type" in payload and payload["tag_type"] is not None:
        tag_type = _validate_tag_type(str(payload["tag_type"]))
        item.tag_type = tag_type
        item.word_type = tag_type_to_word_type(tag_type)
    elif "word_type" in payload and payload["word_type"] is not None:
        word_type = _validate_word_type(str(payload["word_type"]))
        item.word_type = word_type
        item.tag_type = word_type_to_tag_type(word_type)
    if "applicable_categories" in payload and payload["applicable_categories"] is not None:
        item.applicable_categories = _clean_term_list(
            list(payload["applicable_categories"]), "applicable_categories"
        )
    if "target_audiences" in payload and payload["target_audiences"] is not None:
        item.target_audiences = _clean_term_list(
            list(payload["target_audiences"]), "target_audiences"
        )
    if "relevance_level" in payload and payload["relevance_level"] is not None:
        item.relevance_level = _validate_relevance_level(
            str(payload["relevance_level"])
        )
    if "usage_priority" in payload and payload["usage_priority"] is not None:
        resolved_priority = _validate_usage_priority(
            str(payload["usage_priority"])
        )
        item.usage_priority = resolved_priority
    if "marketing_channels" in payload and payload["marketing_channels"] is not None:
        item.marketing_channels = _validate_marketing_channels(
            list(payload["marketing_channels"])
        )
    if "owner_name" in payload:
        item.owner_name = _normalize_optional_owner(payload["owner_name"])
    if "product_line" in payload and payload["product_line"] is not None:
        item.product_line = _clean_term(
            str(payload["product_line"]), "product_line"
        )[:40]
    if "sub_scenario" in payload and payload["sub_scenario"] is not None:
        item.sub_scenario = _clean_term(
            str(payload["sub_scenario"]), "sub_scenario"
        )[:120]
    if "english_ref" in payload and payload["english_ref"] is not None:
        item.english_ref = _clean_term(
            str(payload["english_ref"]), "english_ref"
        )[:300]
    if "seo_seed_keyword" in payload and payload["seo_seed_keyword"] is not None:
        item.seo_seed_keyword = _clean_term(
            str(payload["seo_seed_keyword"]), "seo_seed_keyword"
        )[:300]
    if "needs_market_variant" in payload and payload["needs_market_variant"] is not None:
        needs_variant = bool(payload["needs_market_variant"])
        item.needs_market_variant = needs_variant
        merged_raw = dict(item.raw_metrics or {})
        merged_raw["local_validation_status"] = (
            "待当地业务方确认" if needs_variant else "当地业务方已校验转正"
        )
        item.raw_metrics = merged_raw

    if clean_mc_action is not None:
        await _apply_mc_action(
            item,
            clean_mc_action,
            explicit_priority=resolved_priority,
            now=current,
        )
    else:
        if resolved_status is not None:
            await _set_item_status(item, str(resolved_status), now=current)
        if resolved_auto is not None:
            await _set_item_auto_update(item, bool(resolved_auto), now=current)
        elif (
            priority_explicit
            and item.usage_priority in _HIGH_PRIORITIES
            and not auto_update_explicit
            and item.platform != "facebook"
            and item.status != "archived"
        ):
            await _set_item_auto_update(item, True, now=current)

        if resolved_priority == _DISCOURAGED_PRIORITY:
            await _set_item_status(item, "archived", now=current)
            await _set_item_auto_update(item, False, now=current)
            item.usage_priority = _DISCOURAGED_PRIORITY
        if item.status == "archived":
            item.usage_priority = _DISCOURAGED_PRIORITY
            await _set_item_auto_update(item, False, now=current)
        elif (
            item.status == "monitored"
            and item.auto_update_enabled
            and not priority_explicit
            and item.platform != "facebook"
            and item.usage_priority not in _HIGH_PRIORITIES
        ):
            item.usage_priority = _product_line_priority_for_item(item)

    # 补全空缺字段，兼容 Wave 2 存量记录
    if not item.country_code:
        item.country_code = locale_to_country(item.locale)
    if not item.tag_type:
        item.tag_type = word_type_to_tag_type(item.word_type)
    if not item.stat_caliber:
        item.stat_caliber = platform_default_stat_caliber(item.platform)
    if item.applicable_categories is None:
        item.applicable_categories = []
    if item.target_audiences is None:
        item.target_audiences = []
    if item.marketing_channels is None:
        item.marketing_channels = []
    if item.platform == "facebook":
        item.auto_update_enabled = False
        item.next_scheduled_at = None

    if status_explicit and item.status == "archived":
        item.next_scheduled_at = None

    await session.commit()
    await session.refresh(item)
    return item


async def batch_update_status(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    item_ids: list[uuid.UUID],
    status: str,
    *,
    now: datetime | None = None,
) -> list[TopicRadarItem]:
    validated = _validate_status(status)
    if not item_ids:
        raise TopicRadarValidationError("item_ids must not be empty")
    current = _aware(now or datetime.now(UTC))
    result = await session.execute(
        select(TopicRadarItem).where(
            TopicRadarItem.workspace_id == workspace_id,
            TopicRadarItem.id.in_(item_ids),
        )
    )
    items = list(result.scalars().all())
    found = {item.id for item in items}
    missing = [str(item_id) for item_id in item_ids if item_id not in found]
    if missing:
        raise TopicRadarNotFoundError(f"item_not_found: {missing[0]}")
    for item in items:
        await _set_item_status(item, validated, now=current)
    await session.commit()
    for item in items:
        await session.refresh(item)
    return items


async def batch_update_auto_update(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    item_ids: list[uuid.UUID],
    auto_update_enabled: bool,
    *,
    now: datetime | None = None,
) -> list[TopicRadarItem]:
    if not item_ids:
        raise TopicRadarValidationError("item_ids must not be empty")
    current = _aware(now or datetime.now(UTC))
    result = await session.execute(
        select(TopicRadarItem).where(
            TopicRadarItem.workspace_id == workspace_id,
            TopicRadarItem.id.in_(item_ids),
        )
    )
    items = list(result.scalars().all())
    found = {item.id for item in items}
    missing = [str(item_id) for item_id in item_ids if item_id not in found]
    if missing:
        raise TopicRadarNotFoundError(f"item_not_found: {missing[0]}")
    for item in items:
        await _set_item_auto_update(item, auto_update_enabled, now=current)
    await session.commit()
    for item in items:
        await session.refresh(item)
    return items


async def batch_classify_items(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    item_ids: list[uuid.UUID],
    *,
    usage_priority: str | None = None,
    relevance_level: str | None = None,
    marketing_channels: list[str] | None = None,
    owner_name: str | None = None,
    status: str | None = None,
    tag_type: str | None = None,
    applicable_categories: list[str] | None = None,
    target_audiences: list[str] | None = None,
    auto_update_enabled: bool | None = None,
    promote_to_monitored: bool = False,
    mc_action: str | None = None,
    owner_name_set: bool = False,
    now: datetime | None = None,
) -> list[TopicRadarItem]:
    """批量治理：设置优先级/相关性/渠道/负责人并一键转入重点监测。"""
    if not item_ids:
        raise TopicRadarValidationError("item_ids must not be empty")
    clean_mc_action = _validate_mc_action(mc_action)
    clean_priority = (
        _validate_usage_priority(usage_priority) if usage_priority else None
    )
    clean_relevance = (
        _validate_relevance_level(relevance_level) if relevance_level else None
    )
    clean_channels = (
        _validate_marketing_channels(marketing_channels)
        if marketing_channels is not None
        else None
    )
    should_update_owner = owner_name_set or owner_name is not None
    clean_owner = (
        _normalize_optional_owner(owner_name) if owner_name is not None else None
    )
    clean_status = _validate_status(status) if status else None
    clean_tag_type = _validate_tag_type(tag_type) if tag_type else None
    clean_categories = (
        _clean_term_list(applicable_categories, "applicable_categories")
        if applicable_categories is not None
        else None
    )
    clean_audiences = (
        _clean_term_list(target_audiences, "target_audiences")
        if target_audiences is not None
        else None
    )
    current = _aware(now or datetime.now(UTC))
    result = await session.execute(
        select(TopicRadarItem).where(
            TopicRadarItem.workspace_id == workspace_id,
            TopicRadarItem.id.in_(item_ids),
        )
    )
    items = list(result.scalars().all())
    found = {item.id for item in items}
    missing = [str(item_id) for item_id in item_ids if item_id not in found]
    if missing:
        raise TopicRadarNotFoundError(f"item_not_found: {missing[0]}")

    target_status = clean_status or ("monitored" if promote_to_monitored else None)
    for item in items:
        if clean_priority:
            item.usage_priority = clean_priority
        if clean_relevance:
            item.relevance_level = clean_relevance
        if clean_channels is not None:
            item.marketing_channels = list(clean_channels)
        if should_update_owner:
            item.owner_name = clean_owner
        if clean_tag_type:
            item.tag_type = clean_tag_type
            item.word_type = tag_type_to_word_type(clean_tag_type)
        if clean_categories is not None:
            item.applicable_categories = list(clean_categories)
        if clean_audiences is not None:
            item.target_audiences = list(clean_audiences)
        if clean_mc_action is not None:
            await _apply_mc_action(
                item,
                clean_mc_action,
                explicit_priority=clean_priority,
                now=current,
            )
        else:
            if target_status is not None:
                await _set_item_status(item, target_status, now=current)
            if target_status == "archived" or clean_priority == _DISCOURAGED_PRIORITY:
                item.usage_priority = _DISCOURAGED_PRIORITY
                if item.status != "archived":
                    await _set_item_status(item, "archived", now=current)
                await _set_item_auto_update(item, False, now=current)
            else:
                if auto_update_enabled is not None:
                    await _set_item_auto_update(
                        item, auto_update_enabled, now=current
                    )
                elif promote_to_monitored or clean_priority in _HIGH_PRIORITIES:
                    await _set_item_auto_update(item, True, now=current)
                if (
                    item.status == "monitored"
                    and item.auto_update_enabled
                    and clean_priority is None
                    and item.usage_priority not in _HIGH_PRIORITIES
                ):
                    item.usage_priority = _product_line_priority_for_item(item)
        if item.platform == "facebook":
            item.auto_update_enabled = False
            item.next_scheduled_at = None

    await session.commit()
    for item in items:
        await session.refresh(item)
    return items


async def refresh_item(
    session: AsyncSession,
    workspace: Workspace,
    item_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> RefreshOutcome:
    """对单个监测话题立即执行增量刷新并记录热度变化差值。"""
    item = await get_item(session, workspace.id, item_id)
    if item is None:
        raise TopicRadarNotFoundError("item_not_found")
    if item.platform == "facebook":
        raise TopicRadarValidationError(
            "facebook platform does not support auto collection; manual maintenance only"
        )
    current = _aware(now or datetime.now(UTC))
    project_id = await ensure_topic_radar_project(session, workspace, None)
    snapshot_version = max(0, int(item.collection_revision)) + 1
    old_heat = float(item.heat_score)
    previous_primary_volume_raw: int | None = (
        None if item.primary_volume is None else int(item.primary_volume)
    )
    old_primary_volume = int(item.primary_volume or 0)
    keyword = (
        item.keyword
        if resolve_active_topic_provider(get_settings()) != "offline"
        else item.seed_keyword
    )
    seed_keyword = item.seed_keyword or item.keyword
    old_locale = item.locale
    old_category = item.category_line
    old_word_type = item.word_type
    old_auto_update = bool(item.auto_update_enabled)
    old_top_n = int(item.top_n)
    old_profile_id = item.profile_id
    old_source_type = item.source_type

    outcome, raw_records = await _run_collection_query(
        session,
        workspace,
        project_id=project_id,
        platform=item.platform,
        keyword=keyword,
        locale=old_locale,
        category_line=old_category,
        word_type=old_word_type,
        max_results=max(1, min(30, int(item.query_max_results))),
        snapshot_version=snapshot_version,
        top_n=old_top_n,
    )
    context = _UpsertContext(
        workspace_id=workspace.id,
        platform=item.platform,
        locale=old_locale,
        category_line=old_category,
        word_type=old_word_type,
        seed_keyword=seed_keyword,
        profile_id=old_profile_id,
        source_type=old_source_type,
        run_id=outcome.run.id,
        run_status=outcome.run.status,
        snapshot_version=snapshot_version,
        top_n=old_top_n,
    )
    await _ingest_raw_records(
        session,
        workspace.id,
        raw_records=raw_records,
        context=context,
        auto_update_enabled=old_auto_update,
    )
    await session.flush()
    refreshed = await get_item(session, workspace.id, item_id)
    if refreshed is None:
        raise TopicRadarNotFoundError("item_not_found")
    refreshed.last_collected_at = current
    refreshed.last_collection_status = outcome.run.status
    refreshed.collection_revision = max(
        int(refreshed.collection_revision), snapshot_version
    )
    refreshed.heat_delta = round(float(refreshed.heat_score) - old_heat, 2)
    refreshed.previous_primary_volume = old_primary_volume
    refreshed.heat_trend = derive_heat_trend(
        old_primary_volume, int(refreshed.primary_volume)
    )
    if refreshed.auto_update_enabled and refreshed.status != "archived":
        refreshed.next_scheduled_at = current + timedelta(
            hours=AUTO_UPDATE_INTERVAL_HOURS
        )
    else:
        refreshed.next_scheduled_at = None
    await session.commit()
    await session.refresh(refreshed)

    summary = CollectionRunSummary(
        task_run_id=outcome.run.id,
        task_id=outcome.task_id,
        source_id=outcome.source_id,
        platform=refreshed.platform,
        keyword=keyword,
        status=outcome.run.status,
        records_count=outcome.run.records_count,
        error_message=outcome.run.error_message,
        raw_record_ids=tuple(str(record.id) for record in raw_records),
    )
    current_primary_volume_raw: int | None = (
        None if refreshed.primary_volume is None else int(refreshed.primary_volume)
    )
    volume_delta_raw = compute_volume_delta(
        previous_primary_volume_raw,
        current_primary_volume_raw,
    )
    volume_delta: int | None = (
        int(volume_delta_raw) if volume_delta_raw is not None else None
    )
    return RefreshOutcome(
        item=refreshed,
        run=summary,
        previous_primary_volume=previous_primary_volume_raw,
        volume_delta=volume_delta,
        deduped=False,
    )


async def run_due_auto_updates(
    session: AsyncSession,
    workspace: Workspace,
    *,
    now: datetime | None = None,
    force: bool = False,
    limit: int = 100,
    max_items: int | None = None,
) -> SchedulerOutcome:
    """执行到期的每日自动更新（受控分批防 504，实网模式默认上限 8 条/批）。"""
    if not 1 <= limit <= 500:
        raise TopicRadarValidationError("limit must be between 1 and 500")
    if max_items is not None and not 1 <= max_items <= 500:
        raise TopicRadarValidationError("max_items must be between 1 and 500")
    network_mode = get_settings().effective_collection_network_mode
    if max_items is not None:
        effective_limit = max_items
    elif network_mode == "restricted":
        effective_limit = min(limit, RESTRICTED_SCHEDULER_MAX_ITEMS)
    else:
        effective_limit = limit

    current = _aware(now or datetime.now(UTC))
    workspace_id = workspace.id
    conditions = [
        TopicRadarItem.workspace_id == workspace_id,
        TopicRadarItem.auto_update_enabled.is_(True),
        TopicRadarItem.status != "archived",
        TopicRadarItem.platform != "facebook",
        or_(
            TopicRadarItem.usage_priority.is_(None),
            TopicRadarItem.usage_priority != _DISCOURAGED_PRIORITY,
        ),
    ]
    if not force:
        conditions.append(
            or_(
                TopicRadarItem.next_scheduled_at.is_(None),
                TopicRadarItem.next_scheduled_at <= current,
            )
        )
    total_due = int(
        (
            await session.execute(
                select(func.count())
                .select_from(TopicRadarItem)
                .where(*conditions)
            )
        ).scalar_one()
    )
    priority_rank = _priority_rank_sql_expr()
    result = await session.execute(
        select(TopicRadarItem)
        .where(*conditions)
        .order_by(
            priority_rank.asc(),
            TopicRadarItem.last_collected_at.asc().nullsfirst(),
            TopicRadarItem.next_scheduled_at.asc().nullsfirst(),
            TopicRadarItem.id.asc(),
        )
        .limit(effective_limit)
    )
    due_items = list(result.scalars().all())
    remaining_due_count = max(0, total_due - len(due_items))
    summaries: list[SchedulerItemSummary] = []
    succeeded = 0
    failed = 0
    for due in due_items:
        item_id = due.id
        platform = due.platform
        locale = due.locale
        keyword = due.keyword
        try:
            outcome = await refresh_item(
                session, workspace, item_id, now=current
            )
            succeeded += 1
            summaries.append(
                SchedulerItemSummary(
                    item_id=item_id,
                    platform=platform,
                    locale=locale,
                    keyword=keyword,
                    status=outcome.run.status,
                    heat_delta=outcome.item.heat_delta,
                    heat_trend=outcome.item.heat_trend,
                    task_run_id=outcome.run.task_run_id,
                )
            )
        except Exception as exc:  # noqa: BLE001 - 单个话题失败不阻断其余调度
            await session.rollback()
            refreshed_workspace = await session.get(Workspace, workspace_id)
            if refreshed_workspace is not None:
                workspace = refreshed_workspace
            failed_item = await get_item(session, workspace_id, item_id)
            if failed_item is not None:
                failed_item.last_collection_status = "failed"
                failed_item.last_collected_at = current
                failed_item.next_scheduled_at = current + timedelta(
                    hours=AUTO_UPDATE_INTERVAL_HOURS
                )
                await session.commit()
            failed += 1
            summaries.append(
                SchedulerItemSummary(
                    item_id=item_id,
                    platform=platform,
                    locale=locale,
                    keyword=keyword,
                    status="failed",
                    heat_delta=None,
                    task_run_id=None,
                    error=str(exc) or exc.__class__.__name__,
                )
            )
    return SchedulerOutcome(
        processed=len(due_items),
        succeeded=succeeded,
        failed=failed,
        results=tuple(summaries),
        refreshed_count=succeeded,
        failed_count=failed,
        remaining_due_count=remaining_due_count,
        network_mode=network_mode,
    )


# ---------------------------------------------------------------------------
# 15-column standard import / export / analytics
# ---------------------------------------------------------------------------


def _parse_volume_value(raw: Any) -> int | None:
    if raw is None:
        return None
    if isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        return max(0, int(round(float(raw))))
    text = unicodedata.normalize("NFC", str(raw)).strip()
    if not text or text in {"不可获取", "未测", "待首次刷新"}:
        return None
    multiplier = 1
    if text.endswith("万") or text.lower().endswith("w"):
        multiplier = 10_000
        text = text[:-1].strip()
    elif text.lower().endswith("k"):
        multiplier = 1_000
        text = text[:-1].strip()
    cleaned = text.replace(",", "").replace(" ", "")
    try:
        return max(0, int(round(float(cleaned) * multiplier)))
    except ValueError as exc:
        raise ValueError(f"无法解析话题量数值：{raw}") from exc


def _merge_unique_list(existing: list[str] | None, incoming: list[str]) -> list[str]:
    merged = list(existing or [])
    for item in incoming:
        if item not in merged:
            merged.append(item)
    return merged


async def import_items(
    session: AsyncSession,
    workspace: Workspace,
    *,
    content: bytes,
    filename: str,
    clean_example_prefix: bool = True,
    now: datetime | None = None,
) -> ImportOutcome:
    """导入 15 列标准 Excel/CSV 底表，执行 NFC 保真去重合并。"""
    parsed = parse_import_file(content, filename)
    current = _aware(now or datetime.now(UTC))
    errors: list[ImportRowErrorData] = list(parsed.errors)
    imported = 0
    merged = 0
    skipped = 0

    def cell_text(record: dict[str, Any], key: str) -> str:
        value = record.get(key)
        if value is None:
            return ""
        if isinstance(value, str):
            text = unicodedata.normalize("NFC", value).strip()
            return clean_example_prefix_text(text) if clean_example_prefix else text
        text = unicodedata.normalize("NFC", str(value)).strip()
        return clean_example_prefix_text(text) if clean_example_prefix else text

    for row_idx, record in enumerate(parsed.rows, start=2):
        row_errors: list[ImportRowErrorData] = []

        raw_hashtag = cell_text(record, "Hashtag")
        if not raw_hashtag:
            row_errors.append(
                ImportRowErrorData(row=row_idx, field="Hashtag", message="Hashtag 不能为空")
            )
            keyword = ""
            normalized_key = ""
        else:
            try:
                keyword = _clean_keyword(raw_hashtag)
                normalized_key = normalize_topic_key(keyword)
            except Exception as exc:  # noqa: BLE001
                row_errors.append(
                    ImportRowErrorData(row=row_idx, field="Hashtag", message=str(exc))
                )
                keyword = ""
                normalized_key = ""

        raw_country = cell_text(record, "适用国家")
        country: str | None = None
        if not raw_country:
            country = "Global"
        else:
            try:
                country = normalize_country_code(raw_country)
            except ValueError:
                row_errors.append(
                    ImportRowErrorData(
                        row=row_idx,
                        field="适用国家",
                        message=f"非法适用国家：{raw_country}",
                    )
                )

        raw_platform = cell_text(record, "社媒平台")
        platform: str | None = None
        if not raw_platform:
            platform = "instagram"
        else:
            try:
                platform = normalize_platform(raw_platform)
            except ValueError:
                row_errors.append(
                    ImportRowErrorData(
                        row=row_idx,
                        field="社媒平台",
                        message=f"非法社媒平台：{raw_platform}",
                    )
                )

        raw_caliber = cell_text(record, "话题量统计口径")
        stat_caliber: str | None = None
        if not raw_caliber:
            if platform:
                stat_caliber = platform_default_stat_caliber(platform)
        elif raw_caliber not in STAT_CALIBERS:
            row_errors.append(
                ImportRowErrorData(
                    row=row_idx,
                    field="话题量统计口径",
                    message=f"非法话题量统计口径：{raw_caliber}",
                )
            )
        else:
            stat_caliber = raw_caliber

        raw_tag_type = cell_text(record, "标签类型")
        tag_type: str | None = None
        word_type: str = "product"
        if not raw_tag_type:
            tag_type = "产品词"
        else:
            try:
                tag_type = normalize_tag_type(raw_tag_type)
                word_type = tag_type_to_word_type(tag_type)
            except ValueError:
                row_errors.append(
                    ImportRowErrorData(
                        row=row_idx,
                        field="标签类型",
                        message=f"非法标签类型：{raw_tag_type}",
                    )
                )

        raw_heat_trend = cell_text(record, "近期热度趋势")
        heat_trend: str | None = None
        if not raw_heat_trend:
            heat_trend = "待观察"
        elif raw_heat_trend not in HEAT_TRENDS:
            row_errors.append(
                ImportRowErrorData(
                    row=row_idx,
                    field="近期热度趋势",
                    message=f"非法近期热度趋势：{raw_heat_trend}",
                )
            )
        else:
            heat_trend = raw_heat_trend

        raw_relevance = cell_text(record, "品牌/品类相关性")
        relevance_level: str | None = None
        if not raw_relevance:
            relevance_level = "中"
        elif raw_relevance not in RELEVANCE_LEVELS:
            row_errors.append(
                ImportRowErrorData(
                    row=row_idx,
                    field="品牌/品类相关性",
                    message=f"非法品牌/品类相关性：{raw_relevance}",
                )
            )
        else:
            relevance_level = raw_relevance

        raw_priority = cell_text(record, "使用优先级")
        usage_priority: str | None = None
        if not raw_priority:
            usage_priority = "P3观察研究"
        elif raw_priority not in USAGE_PRIORITIES:
            row_errors.append(
                ImportRowErrorData(
                    row=row_idx,
                    field="使用优先级",
                    message=f"非法使用优先级：{raw_priority}",
                )
            )
        else:
            usage_priority = raw_priority

        raw_channels = cell_text(record, "适用营销渠道")
        channels: list[str] = []
        for channel in split_multi_value(raw_channels):
            if channel not in MARKETING_CHANNELS:
                row_errors.append(
                    ImportRowErrorData(
                        row=row_idx,
                        field="适用营销渠道",
                        message=f"非法适用营销渠道：{channel}",
                    )
                )
            elif channel not in channels:
                channels.append(channel)

        categories = split_multi_value(cell_text(record, "适用品类"))
        audiences = split_multi_value(cell_text(record, "目标人群"))

        raw_meaning = cell_text(record, "标签含义")
        meaning_zh = None if raw_meaning in {"", "未标注"} else raw_meaning
        raw_owner = cell_text(record, "负责人")
        owner_name = None if raw_owner in {"", "未指派"} else raw_owner
        raw_product_line = cell_text(record, "所属品线")
        product_line = (
            normalize_product_line(raw_product_line) or None
            if raw_product_line
            else None
        )
        raw_sub_scenario = cell_text(record, "功能/场景细分")
        sub_scenario = (
            None if raw_sub_scenario in {"", "未标注"} else raw_sub_scenario
        )
        raw_english_ref = cell_text(record, "英语翻译参考")
        english_ref = (
            None if raw_english_ref in {"", "未标注"} else raw_english_ref
        )
        raw_seo_seed = cell_text(record, "来源SEO关键词")
        seo_seed_keyword = (
            None if raw_seo_seed in {"", "未标注"} else raw_seo_seed
        )

        volume: int | None = None
        try:
            volume = _parse_volume_value(record.get("话题量"))
        except ValueError as exc:
            row_errors.append(
                ImportRowErrorData(
                    row=row_idx, field="话题量", message=str(exc)
                )
            )

        updated_at = parse_datetime_cell(record.get("数据更新时间"))

        if row_errors:
            errors.extend(row_errors)
            skipped += 1
            continue

        assert country is not None
        assert platform is not None
        assert stat_caliber is not None
        assert tag_type is not None
        assert heat_trend is not None
        assert relevance_level is not None
        assert usage_priority is not None
        locale = COUNTRY_LOCALE_MAP[country]

        existing_result = await session.execute(
            select(TopicRadarItem).where(
                TopicRadarItem.workspace_id == workspace.id,
                TopicRadarItem.platform == platform,
                TopicRadarItem.locale == locale,
                TopicRadarItem.normalized_key == normalized_key,
            )
        )
        existing = existing_result.scalar_one_or_none()

        if existing is None:
            auto_enabled = (
                platform != "facebook" and usage_priority in _HIGH_PRIORITIES
            )
            item = TopicRadarItem(
                workspace_id=workspace.id,
                profile_id=None,
                platform=platform,
                locale=locale,
                category_line="mother_baby",
                word_type=word_type,
                keyword=keyword,
                normalized_key=normalized_key,
                seed_keyword=keyword,
                source_type=SOURCE_TYPE_IMPORT,
                status="candidate",
                auto_update_enabled=auto_enabled,
                primary_volume=volume if volume is not None else 0,
                primary_unit=(
                    "manual"
                    if platform == "facebook"
                    else stat_caliber
                ),
                secondary_volume=0,
                secondary_unit="manual" if platform == "facebook" else "aux",
                heat_score=0.0,
                heat_delta=None,
                raw_metrics={
                    "imported": True,
                    "manual_entry": platform == "facebook",
                    "boundary": (
                        "FB 不走自动爬虫出网，仅支持底表手工维护"
                        if platform == "facebook"
                        else "底表导入记录"
                    ),
                },
                last_task_run_id=None,
                last_raw_record_id=None,
                last_collected_at=updated_at,
                next_scheduled_at=(
                    current + timedelta(hours=AUTO_UPDATE_INTERVAL_HOURS)
                    if auto_enabled
                    else None
                ),
                last_collection_status=(
                    "manual" if platform == "facebook" else "imported"
                ),
                collection_revision=0,
                query_max_results=8,
                top_n=DEFAULT_TOP_N,
                meaning_zh=meaning_zh,
                heat_trend=heat_trend,
                country_code=country,
                stat_caliber=stat_caliber,
                tag_type=tag_type,
                applicable_categories=categories,
                target_audiences=audiences,
                relevance_level=relevance_level,
                usage_priority=usage_priority,
                marketing_channels=channels,
                owner_name=owner_name,
                previous_primary_volume=None,
                data_origin=DATA_ORIGIN_MANUAL_IMPORT,
                volume_caliber_note=None,
                sample_posts=[],
                product_line=product_line,
                sub_scenario=sub_scenario,
                english_ref=english_ref,
                seo_seed_keyword=seo_seed_keyword,
            )
            session.add(item)
            await session.flush()
            imported += 1
        else:
            if meaning_zh:
                existing.meaning_zh = meaning_zh
            if raw_heat_trend:
                existing.heat_trend = heat_trend
            existing.country_code = country
            if raw_caliber or existing.stat_caliber is None:
                existing.stat_caliber = stat_caliber
            if raw_tag_type:
                existing.tag_type = tag_type
                existing.word_type = word_type
            if categories:
                existing.applicable_categories = _merge_unique_list(
                    existing.applicable_categories, categories
                )
            if audiences:
                existing.target_audiences = _merge_unique_list(
                    existing.target_audiences, audiences
                )
            if raw_relevance:
                existing.relevance_level = relevance_level
            if raw_priority:
                existing.usage_priority = usage_priority
            if raw_channels:
                existing.marketing_channels = _merge_unique_list(
                    existing.marketing_channels, channels
                )
            if owner_name:
                existing.owner_name = owner_name
            if product_line:
                existing.product_line = product_line
            if sub_scenario:
                existing.sub_scenario = sub_scenario
            if english_ref:
                existing.english_ref = english_ref
            if seo_seed_keyword:
                existing.seo_seed_keyword = seo_seed_keyword
            if existing.data_origin not in {
                DATA_ORIGIN_LIVE_HYBRID,
                DATA_ORIGIN_LIVE_TIKHUB,
                DATA_ORIGIN_LIVE_MONID,
            }:
                existing.data_origin = DATA_ORIGIN_MANUAL_IMPORT
            if volume is not None:
                if int(existing.primary_volume or 0) > 0 and volume != int(
                    existing.primary_volume
                ):
                    existing.previous_primary_volume = int(existing.primary_volume)
                    existing.heat_trend = derive_heat_trend(
                        int(existing.primary_volume), volume
                    )
                existing.primary_volume = volume
            if updated_at is not None:
                existing.last_collected_at = updated_at
            if platform == "facebook":
                existing.auto_update_enabled = False
                existing.next_scheduled_at = None
            elif (
                existing.usage_priority in _HIGH_PRIORITIES
                and existing.status != "archived"
            ):
                existing.auto_update_enabled = True
                if existing.next_scheduled_at is None:
                    existing.next_scheduled_at = current + timedelta(
                        hours=AUTO_UPDATE_INTERVAL_HOURS
                    )
            await session.flush()
            merged += 1

    await session.commit()
    return ImportOutcome(
        total_rows=len(parsed.rows),
        imported=imported,
        merged=merged,
        skipped=skipped,
        errors=tuple(errors),
        sheet_name=parsed.sheet_name,
        format=parsed.file_format,
    )


def _item_export_row(item: TopicRadarItem) -> dict[str, Any]:
    return {
        "id": str(item.id),
        "profile_id": str(item.profile_id) if item.profile_id else "",
        "platform": item.platform,
        "platform_code": platform_to_short_code(item.platform),
        "locale": item.locale,
        "category_line": item.category_line,
        "word_type": item.word_type,
        "keyword": item.keyword,
        "hashtag": resolve_item_hashtag_display(
            item.keyword, item.seo_seed_keyword, item.seed_keyword
        ),
        "normalized_key": item.normalized_key,
        "seed_keyword": item.seed_keyword,
        "source_type": item.source_type,
        "data_origin": item.data_origin or DATA_ORIGIN_OFFLINE_FIXTURE,
        "volume_caliber_note": item.volume_caliber_note,
        "sample_posts": list(item.sample_posts or []),
        "status": item.status,
        "auto_update_enabled": bool(item.auto_update_enabled),
        "top_n": int(item.top_n),
        "primary_volume": int(item.primary_volume),
        "primary_unit": item.primary_unit,
        "secondary_volume": int(item.secondary_volume),
        "secondary_unit": item.secondary_unit,
        "heat_score": float(item.heat_score),
        "heat_delta": item.heat_delta,
        "meaning_zh": item.meaning_zh,
        "heat_trend": item.heat_trend or "待观察",
        "country_code": item.country_code or locale_to_country(item.locale),
        "stat_caliber": item.stat_caliber
        or platform_default_stat_caliber(item.platform),
        "tag_type": item.tag_type or word_type_to_tag_type(item.word_type),
        "applicable_categories": list(item.applicable_categories or []),
        "target_audiences": list(item.target_audiences or []),
        "relevance_level": item.relevance_level or "中",
        "usage_priority": item.usage_priority or "P3观察研究",
        "marketing_channels": list(item.marketing_channels or []),
        "owner_name": item.owner_name,
        "product_line": item.product_line,
        "sub_scenario": item.sub_scenario,
        "english_ref": item.english_ref,
        "seo_seed_keyword": item.seo_seed_keyword,
        "previous_primary_volume": item.previous_primary_volume,
        "last_collected_at": item.last_collected_at.isoformat()
        if item.last_collected_at
        else "",
        "next_scheduled_at": item.next_scheduled_at.isoformat()
        if item.next_scheduled_at
        else "",
        "last_collection_status": item.last_collection_status or "",
        "collection_revision": int(item.collection_revision),
        "last_task_run_id": str(item.last_task_run_id)
        if item.last_task_run_id
        else "",
        "last_raw_record_id": str(item.last_raw_record_id)
        if item.last_raw_record_id
        else "",
        "raw_metrics": item.raw_metrics,
    }


async def export_items(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    filters: TopicItemFilters,
    *,
    export_format: str,
    include_seo_cols: bool = False,
    now: datetime | None = None,
) -> ExportOutcome:
    fmt = export_format.strip().lower()
    if fmt not in {"xlsx", "csv", "json"}:
        raise TopicRadarValidationError("format must be xlsx, csv or json")
    applied = TopicItemFilters(
        locale=filters.locale,
        platform=filters.platform,
        category_line=filters.category_line,
        word_type=filters.word_type,
        status=filters.status,
        q=filters.q,
        profile_id=filters.profile_id,
        country_code=filters.country_code,
        stat_caliber=filters.stat_caliber,
        tag_type=filters.tag_type,
        applicable_category=filters.applicable_category,
        target_audience=filters.target_audience,
        relevance_level=filters.relevance_level,
        usage_priority=filters.usage_priority,
        marketing_channel=filters.marketing_channel,
        heat_trend=filters.heat_trend,
        source_type=filters.source_type,
        freshness_status=filters.freshness_status,
        data_origin=filters.data_origin,
        product_line=filters.product_line,
        sort=filters.sort,
        sort_by=filters.sort_by,
        sort_dir=filters.sort_dir,
        exclude_rejected=filters.exclude_rejected,
        include_rejected=filters.include_rejected,
        limit=EXPORT_MAX_ROWS,
        offset=0,
    )
    base = _build_item_statement(workspace_id, applied)
    result = await session.execute(base.limit(EXPORT_MAX_ROWS))
    items = list(result.scalars().all())
    stamp = _aware(now or datetime.now(UTC)).strftime("%Y%m%dT%H%M%SZ")
    scope = applied.status or "all"

    if fmt == "xlsx":
        xlsx_content = build_standard_xlsx(items, include_seo_cols=include_seo_cols)
        return ExportOutcome(
            content=xlsx_content,
            media_type=(
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            ),
            filename=f"europe-hashtag-map-{scope}-{stamp}.xlsx",
        )

    if fmt == "csv":
        csv_content = build_standard_csv(items, include_seo_cols=include_seo_cols)
        return ExportOutcome(
            content=csv_content,
            media_type="text/csv; charset=utf-8",
            filename=f"europe-hashtag-map-{scope}-{stamp}.csv",
        )

    rows = [_item_export_row(item) for item in items]
    payload = {
        "schema_version": "topic_radar.export.v1",
        "exported_at": _aware(now or datetime.now(UTC)).isoformat(),
        "count": len(rows),
        "filters": {
            "locale": applied.locale,
            "platform": applied.platform,
            "category_line": applied.category_line,
            "word_type": applied.word_type,
            "status": applied.status,
            "q": applied.q,
            "profile_id": str(applied.profile_id)
            if applied.profile_id
            else None,
            "country_code": applied.country_code,
            "stat_caliber": applied.stat_caliber,
            "tag_type": applied.tag_type,
            "applicable_category": applied.applicable_category,
            "target_audience": applied.target_audience,
            "relevance_level": applied.relevance_level,
            "usage_priority": applied.usage_priority,
            "marketing_channel": applied.marketing_channel,
            "heat_trend": applied.heat_trend,
            "source_type": applied.source_type,
            "data_origin": applied.data_origin,
            "freshness_status": applied.freshness_status,
            "product_line": applied.product_line,
            "sort": applied.sort,
            "sort_by": applied.sort_by,
            "sort_dir": applied.sort_dir,
            "exclude_rejected": applied.exclude_rejected,
            "include_rejected": applied.include_rejected,
        },
        "items": rows,
    }
    json_content = json.dumps(payload, ensure_ascii=False, indent=2)
    return ExportOutcome(
        content=json_content,
        media_type="application/json; charset=utf-8",
        filename=f"topic-radar-{scope}-{stamp}.json",
    )


async def get_analytics_summary(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    min_n: int = MATRIX_MIN_N,
    network_mode: str | None = None,
    product_line: str | None = None,
) -> dict[str, Any]:
    result = await session.execute(
        select(TopicRadarItem).where(TopicRadarItem.workspace_id == workspace_id)
    )
    items = list(result.scalars().all())
    requested_line = product_line.strip() if product_line and product_line.strip() else None
    normalized_line = (
        resolve_product_line_value(requested_line) if requested_line else None
    )
    if requested_line is not None:
        if normalized_line:
            items = [
                item
                for item in items
                if resolve_item_product_line(item) == normalized_line
            ]
        else:
            items = []
    resolved_mode = (
        network_mode
        or getattr(get_settings(), "collection_network_mode", None)
        or "offline"
    )
    return build_analytics_summary(
        items,
        network_mode=str(resolved_mode),
        min_n=min_n,
        product_line=normalized_line or requested_line,
    )


# ---------------------------------------------------------------------------
# SEO 关键词表导入（飞书《欧洲SEO关键词》TSV/CSV/XLSX）
# ---------------------------------------------------------------------------


MAX_LIVE_SEO_BATCH = 10


@dataclass(frozen=True)
class SeoKeywordCommitOutcome:
    items_created: int
    items_updated: int
    items_skipped: int
    runs: tuple[CollectionRunSummary, ...]
    collect_mode: str
    live_batch_capped: bool
    max_live_batch_limit: int = MAX_LIVE_SEO_BATCH


def _clean_seo_optional_text(value: Any, max_length: int) -> str | None:
    """清洗可选 SEO 文本：NFC + 去空白 + 截断，空串归 None。"""
    if value is None:
        return None
    text = unicodedata.normalize("NFC", str(value)).strip()
    if not text or text in {"未标注", "未指派", "-"}:
        return None
    return text[:max_length]


def _clean_seo_country(value: Any) -> str | None:
    text = unicodedata.normalize("NFC", str(value or "")).strip()
    if not text:
        return None
    try:
        return normalize_country_code(text)
    except ValueError:
        return None


def _clean_seo_product_line(value: Any) -> str | None:
    text = unicodedata.normalize("NFC", str(value or "")).strip()
    if not text:
        return None
    return normalize_product_line(text) or None


def _clean_seo_sub_category(value: Any) -> str | None:
    text = unicodedata.normalize("NFC", str(value or "")).strip()
    if not text:
        return None
    return normalize_sub_category(text) or None


def _seo_tag_type(candidate: dict[str, Any]) -> tuple[str | None, str]:
    """解析候选词的 (tag_type, word_type)；未知词类回退产品词。"""
    raw_tag = candidate.get("tag_type")
    raw_word = candidate.get("word_type")
    if raw_tag:
        try:
            tag = _validate_tag_type(str(raw_tag))
            return tag, tag_type_to_word_type(tag)
        except TopicRadarValidationError:
            pass
    if raw_word:
        try:
            word_type = _validate_word_type(str(raw_word))
            return word_type_to_tag_type(word_type), word_type
        except TopicRadarValidationError:
            pass
    return None, "product"


def _seo_display_hashtag(value: Any) -> str:
    formatted = format_hashtag_display(str(value or ""))
    return "" if formatted == "#" else formatted


def _seo_stat_caliber(platform: str, candidate: dict[str, Any]) -> str:
    raw = _clean_seo_optional_text(candidate.get("stat_caliber"), 30)
    if raw and raw in STAT_CALIBERS:
        return raw
    return caliber_for_platform(platform)


async def _upsert_deferred_seo_item(
    session: AsyncSession,
    workspace: Workspace,
    *,
    candidate: dict[str, Any],
    platforms: list[str],
    current: datetime,
    top_n: int,
    max_results: int,
) -> tuple[int, int, int, list[uuid.UUID]]:
    """defer 模式落库：零外部调用，status=candidate / last_collection_status=deferred。"""
    created = 0
    updated = 0
    skipped = 0
    touched_ids: list[uuid.UUID] = []
    hashtag = _seo_display_hashtag(candidate.get("hashtag") or candidate.get("keyword"))
    if not hashtag:
        return 0, 0, 1, touched_ids
    raw_keyword = candidate.get("keyword") or candidate.get("seo_seed_keyword")
    try:
        keyword = _clean_keyword(str(raw_keyword or hashtag))
        normalized_key = normalize_topic_key(keyword)
    except TopicRadarValidationError:
        return 0, 0, 1, touched_ids

    country = _clean_seo_country(candidate.get("country_code"))
    locale_raw = _clean_seo_optional_text(candidate.get("locale"), 20)
    if locale_raw:
        try:
            locale = _validate_locale(locale_raw)
        except TopicRadarValidationError:
            locale = COUNTRY_LOCALE_MAP.get(country or "Global", "Global")
    else:
        locale = COUNTRY_LOCALE_MAP.get(country or "Global", "Global")
    if country is None:
        country = locale_to_country(locale)

    product_line = _clean_seo_product_line(candidate.get("product_line"))
    sub_scenario = _clean_seo_optional_text(candidate.get("sub_scenario"), 120)
    english_ref = _clean_seo_optional_text(candidate.get("english_ref"), 300)
    seo_seed = _clean_seo_optional_text(
        candidate.get("seo_seed_keyword") or raw_keyword, 300
    )
    sub_category = _clean_seo_sub_category(candidate.get("sub_category"))
    applicable_categories = [
        text
        for text in (
            _clean_seo_sub_category(value)
            for value in (candidate.get("applicable_categories") or [])
        )
        if text
    ]
    if not applicable_categories and sub_category:
        applicable_categories = [sub_category]
    tag_type, word_type = _seo_tag_type(candidate)
    if tag_type is None:
        tag_type = word_type_to_tag_type(word_type)
    usage_priority = _clean_seo_optional_text(candidate.get("usage_priority"), 20)
    if usage_priority not in USAGE_PRIORITIES:
        usage_priority = (
            PRODUCT_LINE_PRIORITY_MAP.get(product_line) if product_line else None
        ) or "P2灵活选用"
    meaning_zh = _clean_seo_optional_text(candidate.get("meaning_zh"), 500)

    batch_platforms = _clean_term_list(
        [str(p) for p in (candidate.get("platforms") or [])], "platforms"
    )
    resolved_platforms: list[str] = []
    for platform in batch_platforms or platforms:
        try:
            canonical = _validate_platform(platform)
        except TopicRadarValidationError:
            continue
        if canonical not in resolved_platforms:
            resolved_platforms.append(canonical)
    if not resolved_platforms:
        return 0, 0, 1, touched_ids

    compact_keys: list[str] = [normalized_key]
    for compact_source in (hashtag, format_hashtag_display(keyword)):
        if not compact_source or compact_source == "#":
            continue
        try:
            compact_key = normalize_topic_key(compact_source)
        except ValueError:
            continue
        if compact_key not in compact_keys:
            compact_keys.append(compact_key)

    for platform in resolved_platforms:
        result = await session.execute(
            select(TopicRadarItem).where(
                TopicRadarItem.workspace_id == workspace.id,
                TopicRadarItem.platform == platform,
                TopicRadarItem.locale == locale,
                TopicRadarItem.normalized_key.in_(compact_keys),
            )
        )
        matched_rows = list(result.scalars().all())
        if not matched_rows:
            existing = None
        elif len(matched_rows) == 1:
            existing = matched_rows[0]
        else:
            existing = max(
                matched_rows,
                key=lambda row: (
                    1 if _is_live_origin(row.data_origin) else 0,
                    1 if int(row.primary_volume or 0) > 0 else 0,
                    1 if len(row.sample_posts or []) > 0 else 0,
                    int(row.primary_volume or 0),
                    1 if row.normalized_key == normalized_key else 0,
                ),
            )
        stat_caliber = _seo_stat_caliber(platform, candidate)
        if existing is None:
            item = TopicRadarItem(
                workspace_id=workspace.id,
                profile_id=None,
                platform=platform,
                locale=locale,
                category_line="mother_baby",
                word_type=word_type,
                keyword=keyword,
                normalized_key=normalized_key,
                seed_keyword=keyword,
                source_type=SOURCE_TYPE_IMPORT,
                status="candidate",
                auto_update_enabled=False,
                primary_volume=0,
                primary_unit=stat_caliber,
                secondary_volume=0,
                secondary_unit="aux",
                heat_score=0.0,
                heat_delta=None,
                raw_metrics={"deferred": True},
                last_task_run_id=None,
                last_raw_record_id=None,
                last_collected_at=None,
                next_scheduled_at=None,
                last_collection_status="deferred",
                collection_revision=0,
                query_max_results=max_results,
                top_n=top_n,
                meaning_zh=meaning_zh,
                heat_trend="待观察",
                country_code=country,
                stat_caliber=stat_caliber,
                tag_type=tag_type,
                applicable_categories=applicable_categories,
                target_audiences=[],
                relevance_level="中",
                usage_priority=usage_priority,
                marketing_channels=[],
                owner_name=None,
                previous_primary_volume=None,
                data_origin=DATA_ORIGIN_MANUAL_IMPORT,
                volume_caliber_note=None,
                sample_posts=[],
                product_line=product_line,
                sub_scenario=sub_scenario,
                english_ref=english_ref,
                seo_seed_keyword=seo_seed,
            )
            session.add(item)
            await session.flush()
            if item.id is not None:
                touched_ids.append(item.id)
            created += 1
        else:
            # 只补 SEO 元数据；不覆盖实网状态、声量、调度与已有含义。
            if meaning_zh and (
                not existing.meaning_zh or existing.meaning_zh == "未标注"
            ):
                existing.meaning_zh = meaning_zh
            if product_line:
                existing.product_line = product_line
            if sub_scenario:
                existing.sub_scenario = sub_scenario
            if english_ref:
                existing.english_ref = english_ref
            if seo_seed:
                existing.seo_seed_keyword = seo_seed
            if applicable_categories:
                existing.applicable_categories = _merge_unique_list(
                    existing.applicable_categories, applicable_categories
                )
            if usage_priority and existing.usage_priority in {
                "P3观察研究",
                "P2灵活选用",
            }:
                existing.usage_priority = usage_priority
            if country and not existing.country_code:
                existing.country_code = country
            if existing.stat_caliber is None:
                existing.stat_caliber = stat_caliber
            if (
                existing.status == "candidate"
                and existing.last_collection_status == "deferred"
            ):
                existing.auto_update_enabled = False
                existing.next_scheduled_at = None
            if existing.data_origin not in {
                DATA_ORIGIN_LIVE_HYBRID,
                DATA_ORIGIN_LIVE_TIKHUB,
                DATA_ORIGIN_LIVE_MONID,
            }:
                existing.data_origin = DATA_ORIGIN_MANUAL_IMPORT
            await session.flush()
            if existing.id is not None:
                touched_ids.append(existing.id)
            updated += 1
    return created, updated, skipped, touched_ids


async def commit_seo_keywords(
    session: AsyncSession,
    workspace: Workspace,
    candidates: list[dict[str, Any]],
    platforms: list[str] | None = None,
    *,
    collect_mode: str = "defer",
    top_n: int = DEFAULT_TOP_N,
    auto_update_enabled: bool = True,
    max_results: int = 8,
) -> SeoKeywordCommitOutcome:
    """把 SEO 表候选词条写入词库。

    - ``defer``：零外部调用，仅落库为待观察候选，不自动排程，
      ``auto_update_enabled`` 仅保留调用兼容；
    - ``live_p0_only``：全部候选落库，再仅对本次导入触及的 ``P0必须使用``
      待查询词条跑实时采集（受 ``MAX_LIVE_SEO_BATCH`` 保护），其余保持 deferred；
    - ``live_now``：先落库，再仅对本次导入触及的前 ``MAX_LIVE_SEO_BATCH``
      个待查询词条跑实时采集，其余候选保持 deferred 以保护每日配额。
    """
    if collect_mode not in {"defer", "live_p0_only", "live_now"}:
        raise TopicRadarValidationError(
            "collect_mode must be defer, live_p0_only, or live_now"
        )
    if not candidates:
        raise TopicRadarValidationError("candidates must not be empty")
    if not 1 <= top_n <= 200:
        raise TopicRadarValidationError("top_n must be between 1 and 200")
    if not 1 <= max_results <= 30:
        raise TopicRadarValidationError("max_results must be between 1 and 30")

    batch_platforms = _validate_platforms(
        platforms or list(AUTO_COLLECT_PLATFORMS), allowed=SUPPORTED_PLATFORMS
    )
    workspace_id = workspace.id
    current = _aware(datetime.now(UTC))
    total_created = 0
    total_updated = 0
    total_skipped = 0
    touched_ids: list[uuid.UUID] = []

    for candidate in candidates:
        if not isinstance(candidate, dict):
            total_skipped += 1
            continue
        created, updated, skipped, item_ids = await _upsert_deferred_seo_item(
            session,
            workspace,
            candidate=candidate,
            platforms=batch_platforms,
            current=current,
            top_n=top_n,
            max_results=max_results,
        )
        total_created += created
        total_updated += updated
        total_skipped += skipped
        touched_ids.extend(item_ids)

    await session.commit()

    runs: list[CollectionRunSummary] = []
    live_batch_capped = False
    if collect_mode in {"live_p0_only", "live_now"} and touched_ids:
        unique_touched = list(dict.fromkeys(touched_ids))
        touched_result = await session.execute(
            select(TopicRadarItem).where(
                TopicRadarItem.workspace_id == workspace_id,
                TopicRadarItem.id.in_(unique_touched),
            )
        )
        by_id = {item.id: item for item in touched_result.scalars().all()}
        eligible = [
            by_id[item_id]
            for item_id in unique_touched
            if item_id in by_id
            and by_id[item_id].status == "candidate"
            and by_id[item_id].last_collection_status == "deferred"
            and by_id[item_id].platform != "facebook"
            and (
                collect_mode != "live_p0_only"
                or by_id[item_id].usage_priority == "P0必须使用"
            )
        ]
        if len(eligible) > MAX_LIVE_SEO_BATCH:
            eligible = eligible[:MAX_LIVE_SEO_BATCH]
            live_batch_capped = True
        for item in eligible:
            item_id = item.id
            try:
                outcome = await refresh_item(session, workspace, item_id)
            except Exception:
                await session.rollback()
                failed = await get_item(session, workspace_id, item_id)
                if failed is not None:
                    failed.last_collection_status = "deferred"
                    failed.auto_update_enabled = False
                    failed.next_scheduled_at = None
                    await session.commit()
                raise
            runs.append(outcome.run)

    return SeoKeywordCommitOutcome(
        items_created=total_created,
        items_updated=total_updated,
        items_skipped=total_skipped,
        runs=tuple(runs),
        collect_mode=collect_mode,
        live_batch_capped=live_batch_capped,
        max_live_batch_limit=MAX_LIVE_SEO_BATCH,
    )


def _is_live_origin(origin: str | None) -> bool:
    return str(origin or "").startswith("live_")


def _compaction_item_rank(item: TopicRadarItem) -> tuple[int, int, int, int]:
    is_live = 1 if _is_live_origin(item.data_origin) else 0
    volume = int(item.primary_volume or 0)
    has_volume = 1 if volume > 0 else 0
    has_samples = 1 if len(item.sample_posts or []) > 0 else 0
    return (is_live, has_volume, has_samples, volume)


def _merge_missing_seo_metadata(
    survivor: TopicRadarItem,
    source: TopicRadarItem,
    *,
    fallback_seed_phrase: str | None = None,
) -> None:
    if not (survivor.seo_seed_keyword or "").strip():
        candidate_seed = (source.seo_seed_keyword or "").strip() or (
            fallback_seed_phrase or ""
        ).strip()
        if candidate_seed:
            survivor.seo_seed_keyword = candidate_seed[:300]
    if not (survivor.product_line or "").strip() and (source.product_line or "").strip():
        survivor.product_line = source.product_line
    if not (survivor.sub_scenario or "").strip() and (source.sub_scenario or "").strip():
        survivor.sub_scenario = source.sub_scenario
    if not (survivor.english_ref or "").strip() and (source.english_ref or "").strip():
        survivor.english_ref = source.english_ref
    survivor_meaning = (survivor.meaning_zh or "").strip()
    source_meaning = (source.meaning_zh or "").strip()
    if (
        (not survivor_meaning or survivor_meaning == "未标注")
        and source_meaning
        and source_meaning != "未标注"
    ):
        survivor.meaning_zh = source_meaning


async def _repoint_briefs_from_duplicate(
    session: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    duplicate_id: uuid.UUID,
    survivor_id: uuid.UUID,
) -> int:
    result = await session.execute(
        select(TrendContentBrief).where(
            TrendContentBrief.workspace_id == workspace_id
        )
    )
    duplicate_str = str(duplicate_id)
    survivor_str = str(survivor_id)
    updated_count = 0
    for brief in result.scalars().all():
        changed = False
        if brief.primary_item_id == duplicate_id:
            brief.primary_item_id = survivor_id
            changed = True
        raw_ids = list(brief.hashtag_ids or [])
        if duplicate_str in raw_ids:
            new_ids: list[str] = []
            for entry in raw_ids:
                mapped = survivor_str if entry == duplicate_str else entry
                if mapped not in new_ids:
                    new_ids.append(mapped)
            brief.hashtag_ids = new_ids
            changed = True
        if changed:
            session.add(brief)
            updated_count += 1
    return updated_count


async def compact_spaced_topic_items(
    session: AsyncSession,
    workspace_id: uuid.UUID | None = None,
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """幂等清洗含空格/连字符的 TopicRadarItem.keyword 与 normalized_key。

    - 保留原始短语到 ``seo_seed_keyword``（若原先为空）；
    - 无冲突则原地压缩，不丢声量/样本/来源/状态；
    - 存在冲突时按 ``(is_live, primary_volume > 0, len(sample_posts) > 0, primary_volume)``
      保留高价值行并补齐缺失 SEO 元数据；仅删除零声量非实网重复行（删除前先重绑
      ``TrendContentBrief`` 引用）；若双方均为 ``live_*`` 或低秩行含非零数据则跳过并记录。
    """
    stmt = select(TopicRadarItem).order_by(
        TopicRadarItem.created_at.asc(), TopicRadarItem.id.asc()
    )
    if workspace_id is not None:
        stmt = stmt.where(TopicRadarItem.workspace_id == workspace_id)
    all_rows = list((await session.execute(stmt)).scalars().all())

    by_key: dict[tuple[uuid.UUID, str, str, str], TopicRadarItem] = {
        (row.workspace_id, row.platform, row.locale, row.normalized_key): row
        for row in all_rows
    }
    deleted_ids: set[uuid.UUID] = set()
    compacted = 0
    merged = 0
    skipped = 0
    skipped_conflicts: list[dict[str, Any]] = []
    report_items: list[dict[str, Any]] = []

    for item in all_rows:
        if item.id in deleted_ids:
            continue
        raw_stripped = unicodedata.normalize("NFC", item.keyword or "").strip()
        while raw_stripped.startswith("#"):
            raw_stripped = raw_stripped[1:].strip()
        compact_kw = format_hashtag_display(item.keyword).lstrip("#")
        if raw_stripped == compact_kw:
            continue
        if not compact_kw:
            skipped += 1
            entry = {
                "id": str(item.id),
                "action": "skipped",
                "reason": "empty_compact_keyword",
                "old_keyword": item.keyword,
                "new_keyword": None,
                "platform": item.platform,
                "locale": item.locale,
            }
            skipped_conflicts.append(entry)
            report_items.append(entry)
            continue

        compact_key = normalize_topic_key(compact_kw)
        old_tuple = (item.workspace_id, item.platform, item.locale, item.normalized_key)
        target_tuple = (item.workspace_id, item.platform, item.locale, compact_key)
        conflict = by_key.get(target_tuple)
        if conflict is not None and (
            conflict.id == item.id or conflict.id in deleted_ids
        ):
            conflict = None

        if conflict is None:
            if not dry_run:
                if not (item.seo_seed_keyword or "").strip():
                    item.seo_seed_keyword = raw_stripped[:300]
                item.keyword = compact_kw
                item.normalized_key = compact_key
                session.add(item)
                await session.flush()
            if by_key.get(old_tuple) is item:
                by_key.pop(old_tuple, None)
            by_key[target_tuple] = item
            compacted += 1
            report_items.append(
                {
                    "id": str(item.id),
                    "action": "compacted",
                    "old_keyword": raw_stripped,
                    "new_keyword": compact_kw,
                    "platform": item.platform,
                    "locale": item.locale,
                }
            )
            continue

        # 存在目标键冲突：严禁丢弃任何 live_* 或非零声量/样本数据。
        if _is_live_origin(item.data_origin) and _is_live_origin(conflict.data_origin):
            skipped += 1
            conflict_entry = {
                "id": str(item.id),
                "conflict_id": str(conflict.id),
                "action": "skipped",
                "reason": "both_live_conflict",
                "old_keyword": raw_stripped,
                "new_keyword": compact_kw,
                "platform": item.platform,
                "locale": item.locale,
            }
            skipped_conflicts.append(conflict_entry)
            report_items.append(conflict_entry)
            continue

        item_rank = _compaction_item_rank(item)
        conflict_rank = _compaction_item_rank(conflict)
        if item_rank > conflict_rank:
            survivor, duplicate = item, conflict
        else:
            survivor, duplicate = conflict, item

        duplicate_is_zero_non_live = (
            not _is_live_origin(duplicate.data_origin)
            and int(duplicate.primary_volume or 0) == 0
            and len(duplicate.sample_posts or []) == 0
        )
        if not duplicate_is_zero_non_live:
            skipped += 1
            conflict_entry = {
                "id": str(item.id),
                "conflict_id": str(conflict.id),
                "action": "skipped",
                "reason": "non_zero_duplicate_conflict",
                "old_keyword": raw_stripped,
                "new_keyword": compact_kw,
                "platform": item.platform,
                "locale": item.locale,
            }
            skipped_conflicts.append(conflict_entry)
            report_items.append(conflict_entry)
            continue

        if not dry_run:
            _merge_missing_seo_metadata(
                survivor,
                duplicate,
                fallback_seed_phrase=raw_stripped,
            )
            await _repoint_briefs_from_duplicate(
                session,
                workspace_id=duplicate.workspace_id,
                duplicate_id=duplicate.id,
                survivor_id=survivor.id,
            )
            await session.delete(duplicate)
            await session.flush()
            if survivor.id == item.id:
                if not (survivor.seo_seed_keyword or "").strip():
                    survivor.seo_seed_keyword = raw_stripped[:300]
                survivor.keyword = compact_kw
                survivor.normalized_key = compact_key
            session.add(survivor)
            await session.flush()

        deleted_ids.add(duplicate.id)
        if by_key.get(old_tuple) is item:
            by_key.pop(old_tuple, None)
        by_key[target_tuple] = survivor
        merged += 1
        report_items.append(
            {
                "id": str(item.id),
                "survivor_id": str(survivor.id),
                "deleted_id": str(duplicate.id),
                "action": "merged",
                "old_keyword": raw_stripped,
                "new_keyword": compact_kw,
                "platform": item.platform,
                "locale": item.locale,
            }
        )

    if not dry_run and (compacted > 0 or merged > 0):
        await session.commit()

    return {
        "scanned": len(all_rows),
        "compacted": compacted,
        "merged": merged,
        "skipped": skipped,
        "skipped_conflicts": skipped_conflicts,
        "items": report_items,
    }


def _priority_rank_value(priority: str | None) -> int:
    return _PRIORITY_RANK_MAP.get(str(priority or "").strip(), 4)


def _curation_survivor_rank(item: TopicRadarItem) -> tuple[int, int, int, int, int]:
    is_live = 1 if _is_live_origin(item.data_origin) else 0
    volume = int(item.primary_volume or 0)
    has_volume = 1 if volume > 0 else 0
    sample_count = len(item.sample_posts or [])
    is_monitored = 1 if item.status == "monitored" else 0
    return (is_live, has_volume, volume, sample_count, is_monitored)


def _strip_leading_hashes(value: str | None) -> str:
    text = unicodedata.normalize("NFC", value or "").strip()
    while text.startswith("#"):
        text = text[1:].strip()
    return text


def _merge_sample_posts_lossless(
    survivor_posts: list[dict[str, Any]] | None,
    duplicate_posts: list[dict[str, Any]] | None,
) -> list[dict[str, Any]]:
    merged: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for post in [*(survivor_posts or []), *(duplicate_posts or [])]:
        if not isinstance(post, dict):
            continue
        dedupe_key = str(
            post.get("id") or post.get("url") or post.get("title") or ""
        ).strip()
        if dedupe_key:
            if dedupe_key in seen_keys:
                continue
            seen_keys.add(dedupe_key)
        merged.append(dict(post))
    return merged


def _merge_curation_duplicate_into_survivor(
    survivor: TopicRadarItem,
    duplicate: TopicRadarItem,
    *,
    fallback_seed_phrase: str | None = None,
) -> None:
    _merge_missing_seo_metadata(
        survivor,
        duplicate,
        fallback_seed_phrase=fallback_seed_phrase,
    )
    if duplicate.applicable_categories:
        survivor.applicable_categories = _merge_unique_list(
            survivor.applicable_categories, list(duplicate.applicable_categories)
        )
    if duplicate.target_audiences:
        survivor.target_audiences = _merge_unique_list(
            survivor.target_audiences, list(duplicate.target_audiences)
        )
    if duplicate.marketing_channels:
        survivor.marketing_channels = _merge_unique_list(
            survivor.marketing_channels, list(duplicate.marketing_channels)
        )
    survivor_owner = (survivor.owner_name or "").strip()
    duplicate_owner = (duplicate.owner_name or "").strip()
    if (
        (not survivor_owner or survivor_owner == "未指派")
        and duplicate_owner
        and duplicate_owner != "未指派"
    ):
        survivor.owner_name = duplicate_owner

    if _priority_rank_value(duplicate.usage_priority) < _priority_rank_value(
        survivor.usage_priority
    ):
        survivor.usage_priority = duplicate.usage_priority
    if survivor.status != "monitored" and duplicate.status == "monitored":
        survivor.status = "monitored"
    if survivor.platform != "facebook" and (
        survivor.auto_update_enabled or duplicate.auto_update_enabled
    ):
        survivor.auto_update_enabled = True
    survivor.sample_posts = _merge_sample_posts_lossless(
        survivor.sample_posts, duplicate.sample_posts
    )


def _resolve_curation_pascal_display(
    survivor: TopicRadarItem,
    duplicates: list[TopicRadarItem],
) -> str:
    seed_candidates: list[str | None] = [
        survivor.seo_seed_keyword,
        survivor.seed_keyword,
    ]
    for dup in duplicates:
        seed_candidates.extend([dup.keyword, dup.seo_seed_keyword, dup.seed_keyword])
    display = format_hashtag_display(survivor.keyword)
    stem = display.lstrip("#")
    if stem and stem == stem.lower():
        for seed in seed_candidates:
            resolved = resolve_item_hashtag_display(survivor.keyword, seed, None)
            resolved_stem = resolved.lstrip("#")
            if resolved_stem and resolved_stem != resolved_stem.lower():
                return resolved
    return display


async def compact_and_curate_topic_items(
    session: AsyncSession,
    workspace_id: uuid.UUID | None = None,
    *,
    dry_run: bool = False,
    max_offline_hashtag_len: int = 26,
) -> dict[str, Any]:
    """两阶段幂等治理：PascalCase 全量去重合并 + 归档早期离线超长伪词。

    Phase 1：按 ``(workspace_id, platform, locale, compact_key)`` 归并全部冲突
    （含实网 vs 离线、实网高声量 vs 实网零声量带空格重复），无损保留高价值主行、
    补齐 SEO/业务字段、取更高优先级、合并去重 ``sample_posts`` 并升级为 PascalCase。
    Phase 2：将 ``offline_fixture`` 中展示长度超过 ``max_offline_hashtag_len`` 的
    笛卡尔拼接长句标为 ``不建议使用`` + ``archived`` + 停止自动刷新；绝不触碰
    ``live_*`` 与 ``manual_import``。
    """
    stmt = select(TopicRadarItem).order_by(
        TopicRadarItem.created_at.asc(), TopicRadarItem.id.asc()
    )
    if workspace_id is not None:
        stmt = stmt.where(TopicRadarItem.workspace_id == workspace_id)
    all_rows = list((await session.execute(stmt)).scalars().all())

    groups: dict[tuple[uuid.UUID, str, str, str], list[TopicRadarItem]] = {}
    skipped = 0
    skipped_conflicts: list[dict[str, Any]] = []
    report_items: list[dict[str, Any]] = []

    for row in all_rows:
        desired_display = resolve_item_hashtag_display(
            row.keyword, row.seo_seed_keyword, row.seed_keyword
        )
        desired_kw = desired_display.lstrip("#")
        if not desired_kw:
            skipped += 1
            entry = {
                "id": str(row.id),
                "action": "skipped",
                "reason": "empty_compact_keyword",
                "old_keyword": row.keyword,
                "new_keyword": None,
                "platform": row.platform,
                "locale": row.locale,
            }
            skipped_conflicts.append(entry)
            report_items.append(entry)
            continue
        compact_key = normalize_topic_key(desired_kw)
        group_key = (row.workspace_id, row.platform, row.locale, compact_key)
        groups.setdefault(group_key, []).append(row)

    compacted = 0
    pascal_upgraded = 0
    merged = 0
    archived_long_offline = 0
    survivors: list[tuple[TopicRadarItem, str, list[dict[str, Any]]]] = []

    for (_, _, _, compact_key), group_rows in groups.items():
        if len(group_rows) == 1:
            item = group_rows[0]
            raw_stripped = _strip_leading_hashes(item.keyword)
            has_sep = bool(_HASHTAG_SEP_RE.search(raw_stripped))
            desired_display = resolve_item_hashtag_display(
                item.keyword, item.seo_seed_keyword, item.seed_keyword
            )
            desired_kw = desired_display.lstrip("#")
            if has_sep or item.normalized_key != compact_key:
                if not dry_run:
                    if has_sep and not (item.seo_seed_keyword or "").strip():
                        item.seo_seed_keyword = raw_stripped[:300]
                    item.keyword = desired_kw
                    item.normalized_key = compact_key
                    session.add(item)
                    await session.flush()
                compacted += 1
                report_items.append(
                    {
                        "id": str(item.id),
                        "action": "compacted",
                        "old_keyword": raw_stripped,
                        "new_keyword": desired_kw,
                        "platform": item.platform,
                        "locale": item.locale,
                    }
                )
            elif raw_stripped != desired_kw:
                if not dry_run:
                    item.keyword = desired_kw
                    item.normalized_key = compact_key
                    session.add(item)
                    await session.flush()
                pascal_upgraded += 1
                report_items.append(
                    {
                        "id": str(item.id),
                        "action": "pascal_upgraded",
                        "old_keyword": raw_stripped,
                        "new_keyword": desired_kw,
                        "platform": item.platform,
                        "locale": item.locale,
                    }
                )
            survivors.append((item, desired_display, list(item.sample_posts or [])))
            continue

        indexed = list(enumerate(group_rows))
        indexed.sort(
            key=lambda pair: (_curation_survivor_rank(pair[1]), -pair[0]),
            reverse=True,
        )
        survivor = indexed[0][1]
        duplicates = [pair[1] for pair in indexed[1:]]
        final_display = _resolve_curation_pascal_display(survivor, duplicates)
        final_kw = final_display.lstrip("#")

        fallback_spaced: str | None = None
        for candidate_row in [survivor, *duplicates]:
            raw_cand = _strip_leading_hashes(candidate_row.keyword)
            if _HASHTAG_SEP_RE.search(raw_cand):
                fallback_spaced = raw_cand
                break

        merged_posts = list(survivor.sample_posts or [])
        for duplicate in duplicates:
            merged_posts = _merge_sample_posts_lossless(
                merged_posts, duplicate.sample_posts
            )
            if not dry_run:
                _merge_curation_duplicate_into_survivor(
                    survivor,
                    duplicate,
                    fallback_seed_phrase=fallback_spaced,
                )
                await _repoint_briefs_from_duplicate(
                    session,
                    workspace_id=duplicate.workspace_id,
                    duplicate_id=duplicate.id,
                    survivor_id=survivor.id,
                )
                await session.delete(duplicate)
                await session.flush()
            merged += 1
            report_items.append(
                {
                    "id": str(duplicate.id),
                    "survivor_id": str(survivor.id),
                    "deleted_id": str(duplicate.id),
                    "action": "merged",
                    "old_keyword": _strip_leading_hashes(duplicate.keyword),
                    "new_keyword": final_kw,
                    "platform": survivor.platform,
                    "locale": survivor.locale,
                }
            )

        survivor_raw = _strip_leading_hashes(survivor.keyword)
        if not dry_run:
            if (
                not (survivor.seo_seed_keyword or "").strip()
                and fallback_spaced is not None
            ):
                survivor.seo_seed_keyword = fallback_spaced[:300]
            survivor.keyword = final_kw
            survivor.normalized_key = compact_key
            session.add(survivor)
            await session.flush()
        elif survivor_raw != final_kw:
            pascal_upgraded += 0  # merged conflict already tracked via merged counter

        survivors.append((survivor, final_display, merged_posts))

    # Phase 2: 归档早期离线笛卡尔超长伪词（严禁触碰 live_* 与 manual_import）
    for survivor, final_display, _ in survivors:
        if survivor.data_origin != DATA_ORIGIN_OFFLINE_FIXTURE:
            continue
        if len(final_display) <= max_offline_hashtag_len:
            continue
        already_archived = (
            survivor.usage_priority == _DISCOURAGED_PRIORITY
            and survivor.status == "archived"
            and not bool(survivor.auto_update_enabled)
            and survivor.next_scheduled_at is None
        )
        if already_archived:
            continue
        if not dry_run:
            survivor.usage_priority = _DISCOURAGED_PRIORITY
            survivor.status = "archived"
            survivor.auto_update_enabled = False
            survivor.next_scheduled_at = None
            session.add(survivor)
        archived_long_offline += 1
        report_items.append(
            {
                "id": str(survivor.id),
                "action": "archived_long_offline",
                "old_keyword": final_display,
                "new_keyword": final_display,
                "platform": survivor.platform,
                "locale": survivor.locale,
            }
        )

    if not dry_run and (
        compacted > 0
        or pascal_upgraded > 0
        or merged > 0
        or archived_long_offline > 0
    ):
        await session.commit()

    spaced_remaining = sum(
        1
        for _, final_display, _ in survivors
        if _HASHTAG_SEP_RE.search(final_display.lstrip("#"))
    )
    live_count = sum(
        1 for survivor, _, _ in survivors if _is_live_origin(survivor.data_origin)
    )
    live_sample_posts = sum(
        len(posts)
        for survivor, _, posts in survivors
        if _is_live_origin(survivor.data_origin)
    )
    return {
        "scanned": len(all_rows),
        "compacted": compacted,
        "pascal_upgraded": pascal_upgraded,
        "merged": merged,
        "archived_long_offline": archived_long_offline,
        "skipped": skipped,
        "skipped_conflicts": skipped_conflicts,
        "spaced_remaining": spaced_remaining,
        "live_count": live_count,
        "live_sample_posts": live_sample_posts,
        "items": report_items,
    }
