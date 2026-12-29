"""欧洲多语种话题雷达与 15 列 Hashtag 地图 API 协议模型。"""

from __future__ import annotations

import unicodedata
import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from data_intelligence_hub.topic_radar_constants import (
    AUTO_COLLECT_PLATFORMS,
    CATEGORY_LINES,
    COUNTRY_CODES,
    COUNTRY_LOCALE_MAP,
    HEAT_TRENDS,
    LOCALE_TO_COUNTRY_MAP,
    MARKETING_CHANNELS,
    RELEVANCE_LEVELS,
    STAT_CALIBERS,
    SUPPORTED_LOCALES,
    SUPPORTED_PLATFORMS,
    TAG_TYPES,
    TOPIC_STATUSES,
    USAGE_PRIORITIES,
    WORD_TYPES,
    country_to_locale,
    normalize_country_code,
    normalize_locale,
    normalize_platform,
    normalize_tag_type,
    resolve_product_line_for_category,
)


def _clean_native_term(value: str) -> str:
    normalized = unicodedata.normalize("NFC", value).strip()
    if not normalized:
        raise ValueError("term must not be blank")
    return normalized


def _validate_term_list(values: list[str], field_name: str) -> list[str]:
    if not isinstance(values, list):
        raise ValueError(f"{field_name} must be a list")
    cleaned: list[str] = []
    for item in values:
        if not isinstance(item, str):
            raise ValueError(f"{field_name} must contain strings")
        term = _clean_native_term(item)
        cleaned.append(term)
    return cleaned


def _validate_keywords(values: list[str]) -> list[str]:
    if not values:
        raise ValueError("keywords must not be empty")
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in values:
        if not isinstance(item, str):
            raise ValueError("keywords must contain strings")
        term = _clean_native_term(item)
        if term.strip("#").strip() == "":
            raise ValueError("keyword must not contain only '#' characters")
        key = term.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(term)
    return cleaned


def _validate_platforms(
    values: list[str], *, allowed: tuple[str, ...] = SUPPORTED_PLATFORMS
) -> list[str]:
    if not values:
        raise ValueError("platforms must not be empty")
    cleaned: list[str] = []
    for item in values:
        if not isinstance(item, str):
            raise ValueError(
                f"platform must be one of {', '.join(allowed)}"
            )
        try:
            canonical = normalize_platform(item)
        except ValueError as exc:
            raise ValueError(
                f"platform must be one of {', '.join(allowed)}"
            ) from exc
        if canonical not in allowed:
            raise ValueError(
                f"platform must be one of {', '.join(allowed)}"
            )
        if canonical not in cleaned:
            cleaned.append(canonical)
    return cleaned


def _validate_locale(value: str) -> str:
    try:
        return normalize_locale(value)
    except ValueError as exc:
        raise ValueError(f"locale must be one of {', '.join(SUPPORTED_LOCALES)}") from exc


def _validate_country_code(value: str) -> str:
    try:
        return normalize_country_code(value)
    except ValueError as exc:
        raise ValueError(
            f"country_code must be one of {', '.join(COUNTRY_CODES)}"
        ) from exc


def _validate_category_line(value: str) -> str:
    if value not in CATEGORY_LINES:
        raise ValueError(f"category_line must be one of {', '.join(CATEGORY_LINES)}")
    return value


def _validate_word_type(value: str) -> str:
    if value not in WORD_TYPES:
        raise ValueError(f"word_type must be one of {', '.join(WORD_TYPES)}")
    return value


def _validate_tag_type(value: str) -> str:
    try:
        return normalize_tag_type(value)
    except ValueError as exc:
        raise ValueError(f"tag_type must be one of {', '.join(TAG_TYPES)}") from exc


def _validate_status(value: str) -> str:
    if value not in TOPIC_STATUSES:
        raise ValueError(f"status must be one of {', '.join(TOPIC_STATUSES)}")
    return value


def _validate_stat_caliber(value: str) -> str:
    if value not in STAT_CALIBERS:
        raise ValueError(f"stat_caliber must be one of {', '.join(STAT_CALIBERS)}")
    return value


def _validate_heat_trend(value: str) -> str:
    if value not in HEAT_TRENDS:
        raise ValueError(f"heat_trend must be one of {', '.join(HEAT_TRENDS)}")
    return value


def _validate_relevance_level(value: str) -> str:
    if value not in RELEVANCE_LEVELS:
        raise ValueError(
            f"relevance_level must be one of {', '.join(RELEVANCE_LEVELS)}"
        )
    return value


def _validate_usage_priority(value: str) -> str:
    if value not in USAGE_PRIORITIES:
        raise ValueError(
            f"usage_priority must be one of {', '.join(USAGE_PRIORITIES)}"
        )
    return value


def _validate_marketing_channels(values: list[str]) -> list[str]:
    if not isinstance(values, list):
        raise ValueError("marketing_channels must be a list")
    cleaned: list[str] = []
    for item in values:
        if not isinstance(item, str):
            raise ValueError("marketing_channels must contain strings")
        term = _clean_native_term(item)
        if term not in MARKETING_CHANNELS:
            raise ValueError(
                f"marketing_channels must be one of {', '.join(MARKETING_CHANNELS)}"
            )
        if term not in cleaned:
            cleaned.append(term)
    return cleaned


class ProfileCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    target_locale: str | None = Field(default=None, min_length=2, max_length=20)
    country_code: str | None = Field(default=None, min_length=2, max_length=20)
    category_line: str = Field(min_length=2, max_length=40)
    sub_category: str | None = Field(default=None, max_length=100)
    product_name: str = Field(min_length=1, max_length=200)
    product_attributes: list[str] = Field(default_factory=list)
    audience: list[str] = Field(default_factory=list)
    pain_points: list[str] = Field(default_factory=list)
    scenarios: list[str] = Field(default_factory=list)
    selling_points: list[str] = Field(default_factory=list)
    project_id: uuid.UUID | None = None

    @field_validator("name", "product_name")
    @classmethod
    def _clean_text(cls, value: str) -> str:
        return _clean_native_term(value)

    @field_validator("target_locale")
    @classmethod
    def _check_locale(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_locale(value)

    @field_validator("country_code")
    @classmethod
    def _check_country_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_country_code(value)

    @field_validator("category_line")
    @classmethod
    def _check_category(cls, value: str) -> str:
        return _validate_category_line(value)

    @field_validator("sub_category")
    @classmethod
    def _check_sub_category(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _clean_native_term(value)

    @field_validator(
        "audience",
        "pain_points",
        "scenarios",
        "selling_points",
        "product_attributes",
    )
    @classmethod
    def _check_terms(cls, value: list[str], info: Any) -> list[str]:
        return _validate_term_list(value, str(info.field_name))

    @model_validator(mode="after")
    def _resolve_locale_and_country(self) -> ProfileCreateRequest:
        if self.target_locale is None and self.country_code is None:
            raise ValueError("either target_locale or country_code is required")
        if self.target_locale is None and self.country_code is not None:
            self.target_locale = country_to_locale(self.country_code)
        if self.country_code is None and self.target_locale is not None:
            self.country_code = LOCALE_TO_COUNTRY_MAP.get(
                self.target_locale, "Global"
            )
        return self


class ProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    project_id: uuid.UUID | None
    name: str
    target_locale: str
    country_code: str | None = None
    category_line: str
    sub_category: str | None = None
    product_name: str
    product_attributes: list[str] = Field(default_factory=list)
    audience: list[str]
    pain_points: list[str]
    scenarios: list[str]
    selling_points: list[str]
    created_at: datetime
    updated_at: datetime
    product_line: str | None = None

    @model_validator(mode="after")
    def _derive_product_line(self) -> ProfileResponse:
        if self.sub_category:
            category = self.sub_category.strip()
            if category == "餐具清洗机":
                category = "奶瓶清洗机"
            resolved = resolve_product_line_for_category(category)
            self.product_line = resolved or None
        return self


class ExplorationThemeResponse(BaseModel):
    theme_key: str
    keyword: str
    word_type: str
    dimension: str
    anchor_type: str
    anchor: str
    term: str
    locale: str
    category_line: str
    label: str


class ExplorationThemesResponse(BaseModel):
    profile_id: uuid.UUID
    locale: str
    category_line: str
    themes: list[ExplorationThemeResponse]


class ThemeSelection(BaseModel):
    keyword: str = Field(min_length=1, max_length=300)
    word_type: str = "product"
    dimension: str | None = None
    theme_key: str | None = None
    product_line: str | None = None
    sub_scenario: str | None = Field(default=None, max_length=120)
    english_ref: str | None = Field(default=None, max_length=300)
    seo_seed_keyword: str | None = Field(default=None, max_length=300)

    @field_validator("keyword")
    @classmethod
    def _clean_keyword(cls, value: str) -> str:
        term = _clean_native_term(value)
        if term.strip("#").strip() == "":
            raise ValueError("keyword must not contain only '#' characters")
        return term

    @field_validator("word_type")
    @classmethod
    def _check_word_type(cls, value: str) -> str:
        return _validate_word_type(value)


class ProfileExploreRequest(BaseModel):
    platforms: list[str] = Field(min_length=1)
    theme_keys: list[str] | None = None
    themes: list[ThemeSelection] | None = None
    top_n: int = Field(default=20, ge=1, le=200)
    auto_update_enabled: bool = True
    max_results: int = Field(default=8, ge=1, le=30)

    @field_validator("platforms")
    @classmethod
    def _check_platforms(cls, value: list[str]) -> list[str]:
        return _validate_platforms(value, allowed=AUTO_COLLECT_PLATFORMS)

    @field_validator("theme_keys")
    @classmethod
    def _check_theme_keys(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        cleaned = [
            item.strip() for item in value if isinstance(item, str) and item.strip()
        ]
        if not cleaned:
            raise ValueError("theme_keys must not be empty")
        return cleaned


class KeywordBatchRequest(BaseModel):
    keywords: list[str] = Field(min_length=1)
    platforms: list[str] = Field(min_length=1)
    locale: str | None = Field(default=None, min_length=2, max_length=20)
    country_code: str | None = Field(default=None, min_length=2, max_length=20)
    category_line: str = Field(default="mother_baby", min_length=2, max_length=40)
    word_type: str = "product"
    tag_type: str | None = None
    meaning_zh: str | None = Field(default=None, max_length=500)
    stat_caliber: str | None = None
    applicable_categories: list[str] = Field(default_factory=list)
    target_audiences: list[str] = Field(default_factory=list)
    relevance_level: str | None = None
    usage_priority: str | None = None
    marketing_channels: list[str] = Field(default_factory=list)
    owner_name: str | None = Field(default=None, max_length=100)
    product_line: str | None = Field(default=None, max_length=40)
    sub_scenario: str | None = Field(default=None, max_length=120)
    english_ref: str | None = Field(default=None, max_length=300)
    seo_seed_keyword: str | None = Field(default=None, max_length=300)
    status: str | None = None
    profile_id: uuid.UUID | None = None
    top_n: int = Field(default=20, ge=1, le=200)
    auto_update_enabled: bool = True
    max_results: int = Field(default=8, ge=1, le=30)

    @field_validator("keywords")
    @classmethod
    def _check_keywords(cls, value: list[str]) -> list[str]:
        return _validate_keywords(value)

    @field_validator("platforms")
    @classmethod
    def _check_platforms(cls, value: list[str]) -> list[str]:
        return _validate_platforms(value)

    @field_validator("locale")
    @classmethod
    def _check_locale(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_locale(value)

    @field_validator("country_code")
    @classmethod
    def _check_country_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_country_code(value)

    @field_validator("category_line")
    @classmethod
    def _check_category(cls, value: str) -> str:
        return _validate_category_line(value)

    @field_validator("word_type")
    @classmethod
    def _check_word_type(cls, value: str) -> str:
        return _validate_word_type(value)

    @field_validator("tag_type")
    @classmethod
    def _check_tag_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_tag_type(value)

    @field_validator("meaning_zh", "owner_name")
    @classmethod
    def _clean_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _clean_native_term(value)
        return None if cleaned in {"未标注", "未指派"} else cleaned

    @field_validator("stat_caliber")
    @classmethod
    def _check_caliber(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_stat_caliber(value)

    @field_validator("relevance_level")
    @classmethod
    def _check_relevance(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_relevance_level(value)

    @field_validator("usage_priority")
    @classmethod
    def _check_priority(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_usage_priority(value)

    @field_validator("status")
    @classmethod
    def _check_status(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_status(value)

    @field_validator("applicable_categories", "target_audiences")
    @classmethod
    def _check_text_lists(cls, value: list[str], info: Any) -> list[str]:
        return _validate_term_list(value, str(info.field_name))

    @field_validator("marketing_channels")
    @classmethod
    def _check_channels(cls, value: list[str]) -> list[str]:
        return _validate_marketing_channels(value)

    @model_validator(mode="after")
    def _resolve_locale_and_country(self) -> KeywordBatchRequest:
        if self.locale is None and self.country_code is None:
            raise ValueError("either locale or country_code is required")
        if self.locale is None and self.country_code is not None:
            self.locale = COUNTRY_LOCALE_MAP[self.country_code]
        if self.country_code is None and self.locale is not None:
            self.country_code = LOCALE_TO_COUNTRY_MAP.get(self.locale, "Global")
        return self


class CollectionRunResponse(BaseModel):
    task_run_id: uuid.UUID
    task_id: uuid.UUID
    source_id: uuid.UUID
    platform: str
    keyword: str
    status: str
    records_count: int
    error_message: str | None
    raw_record_ids: list[str] = Field(default_factory=list)


class SubmissionResponse(BaseModel):
    runs: list[CollectionRunResponse]
    items_created: int
    items_updated: int
    items_merged: int
    items_skipped: int
    retention_archived: int
    top_n: int
    themes_submitted: int | None = None


class TopicRadarItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    profile_id: uuid.UUID | None
    platform: str
    platform_code: str | None = None
    locale: str
    category_line: str
    word_type: str
    keyword: str
    hashtag_display: str | None = None
    normalized_key: str
    seed_keyword: str
    source_type: str
    status: str
    auto_update_enabled: bool
    top_n: int
    primary_volume: int
    primary_unit: str
    secondary_volume: int
    secondary_unit: str
    heat_score: float
    heat_delta: float | None
    raw_metrics: dict[str, Any]
    last_task_run_id: uuid.UUID | None
    last_raw_record_id: uuid.UUID | None
    last_collected_at: datetime | None
    next_scheduled_at: datetime | None
    last_collection_status: str | None
    collection_revision: int
    query_max_results: int
    # 15 列标准业务治理字段
    meaning_zh: str | None = None
    heat_trend: str = "待观察"
    country_code: str | None = None
    stat_caliber: str | None = None
    tag_type: str | None = None
    applicable_categories: list[str] = Field(default_factory=list)
    target_audiences: list[str] = Field(default_factory=list)
    relevance_level: str = "中"
    usage_priority: str = "P3观察研究"
    marketing_channels: list[str] = Field(default_factory=list)
    owner_name: str | None = None
    previous_primary_volume: int | None = None
    # SEO 业务治理字段
    product_line: str | None = None
    sub_scenario: str | None = None
    english_ref: str | None = None
    seo_seed_keyword: str | None = None
    # v5 社媒原生业务治理与发现溯源字段
    scene_tag: str | None = None
    discovery_track: str = "business_seed"
    source_search_keyword: str | None = None
    source_video_count: int = 0
    reference_market: str | None = None
    needs_market_variant: bool = False
    # 派生观测字段
    freshness_status: str | None = None
    stale_hours: float | None = None
    manual_maintenance: bool = False
    data_origin: str = "offline_fixture"
    live_verification_state: str | None = None
    volume_caliber_note: str | None = None
    sample_posts: list[dict[str, Any]] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class TopicRadarItemListResponse(BaseModel):
    items: list[TopicRadarItemResponse]
    total: int
    limit: int
    offset: int
    topic_counts: dict[str, int] | None = None


class ExaExpandRequest(BaseModel):
    num_results: int = Field(default=5, ge=1, le=8)
    auto_collect: bool = False
    selected_keywords: list[str] | None = None
    platforms: list[str] | None = None
    top_n: int = Field(default=20, ge=1, le=200)
    max_results: int = Field(default=8, ge=1, le=30)
    word_type: str = "product"

    @field_validator("selected_keywords")
    @classmethod
    def _check_selected_keywords(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        cleaned: list[str] = []
        seen: set[str] = set()
        for item in value:
            if not isinstance(item, str):
                raise ValueError("selected_keywords must contain strings")
            term = _clean_native_term(item)
            if term.strip("#").strip() == "":
                raise ValueError("keyword must not contain only '#' characters")
            key = term.lower()
            if key not in seen:
                seen.add(key)
                cleaned.append(term)
        if not cleaned:
            raise ValueError("selected_keywords must not be empty when provided")
        return cleaned

    @field_validator("platforms")
    @classmethod
    def _check_platforms(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _validate_platforms(value, allowed=AUTO_COLLECT_PLATFORMS)

    @field_validator("word_type")
    @classmethod
    def _check_word_type(cls, value: str) -> str:
        return _validate_word_type(value)


class ExaExpandEvidence(BaseModel):
    title: str
    url: str
    domain: str
    snippet: str


class ExaExpandCandidate(BaseModel):
    keyword: str
    kind: str
    normalized_key: str
    occurrences: int = 1
    word_type: str = "product"
    evidence: list[ExaExpandEvidence] = Field(default_factory=list)


class ExaExpandResponse(BaseModel):
    profile_id: uuid.UUID
    locale: str
    country_code: str
    query: str
    num_results_requested: int
    results_count: int
    cost_usd: float = 0.0
    candidates: list[ExaExpandCandidate] = Field(default_factory=list)
    sources: list[ExaExpandEvidence] = Field(default_factory=list)
    auto_collect: bool = False
    submitted_keywords: list[str] = Field(default_factory=list)
    submission: SubmissionResponse | None = None


class ItemUpdateRequest(BaseModel):
    status: str | None = None
    auto_update_enabled: bool | None = None
    top_n: int | None = Field(default=None, ge=1, le=200)
    meaning_zh: str | None = Field(default=None, max_length=500)
    heat_trend: str | None = None
    country_code: str | None = None
    stat_caliber: str | None = None
    tag_type: str | None = None
    word_type: str | None = None
    applicable_categories: list[str] | None = None
    target_audiences: list[str] | None = None
    relevance_level: str | None = None
    usage_priority: str | None = None
    marketing_channels: list[str] | None = None
    owner_name: str | None = Field(default=None, max_length=100)
    product_line: str | None = Field(default=None, max_length=40)
    sub_scenario: str | None = Field(default=None, max_length=120)
    english_ref: str | None = Field(default=None, max_length=300)
    seo_seed_keyword: str | None = Field(default=None, max_length=300)
    needs_market_variant: bool | None = None
    mc_action: Literal["retain_monitor", "retain_only", "exclude"] | None = None

    @field_validator("status")
    @classmethod
    def _check_status(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_status(value)

    @field_validator("meaning_zh", "owner_name")
    @classmethod
    def _clean_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _clean_native_term(value)
        return None if cleaned in {"未标注", "未指派"} else cleaned

    @field_validator("heat_trend")
    @classmethod
    def _check_heat_trend(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_heat_trend(value)

    @field_validator("country_code")
    @classmethod
    def _check_country_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_country_code(value)

    @field_validator("stat_caliber")
    @classmethod
    def _check_stat_caliber(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_stat_caliber(value)

    @field_validator("tag_type")
    @classmethod
    def _check_tag_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_tag_type(value)

    @field_validator("word_type")
    @classmethod
    def _check_word_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_word_type(value)

    @field_validator("relevance_level")
    @classmethod
    def _check_relevance(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_relevance_level(value)

    @field_validator("usage_priority")
    @classmethod
    def _check_priority(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_usage_priority(value)

    @field_validator("applicable_categories", "target_audiences")
    @classmethod
    def _check_text_lists(
        cls, value: list[str] | None, info: Any
    ) -> list[str] | None:
        if value is None:
            return None
        return _validate_term_list(value, str(info.field_name))

    @field_validator("marketing_channels")
    @classmethod
    def _check_channels(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _validate_marketing_channels(value)


class BatchStatusRequest(BaseModel):
    item_ids: list[uuid.UUID] = Field(min_length=1)
    status: str

    @field_validator("status")
    @classmethod
    def _check_status(cls, value: str) -> str:
        return _validate_status(value)


class BatchAutoUpdateRequest(BaseModel):
    item_ids: list[uuid.UUID] = Field(min_length=1)
    auto_update_enabled: bool


class BatchClassifyRequest(BaseModel):
    item_ids: list[uuid.UUID] = Field(min_length=1)
    usage_priority: str | None = None
    relevance_level: str | None = None
    marketing_channels: list[str] | None = None
    owner_name: str | None = Field(default=None, max_length=100)
    status: str | None = None
    tag_type: str | None = None
    applicable_categories: list[str] | None = None
    target_audiences: list[str] | None = None
    auto_update_enabled: bool | None = None
    promote_to_monitored: bool = False
    product_line: str | None = Field(default=None, max_length=40)
    sub_scenario: str | None = Field(default=None, max_length=120)
    english_ref: str | None = Field(default=None, max_length=300)
    seo_seed_keyword: str | None = Field(default=None, max_length=300)
    needs_market_variant: bool | None = None
    mc_action: Literal["retain_monitor", "retain_only", "exclude"] | None = None

    @field_validator("usage_priority")
    @classmethod
    def _check_priority(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_usage_priority(value)

    @field_validator("relevance_level")
    @classmethod
    def _check_relevance(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_relevance_level(value)

    @field_validator("owner_name")
    @classmethod
    def _clean_owner(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = _clean_native_term(value)
        return None if cleaned == "未指派" else cleaned

    @field_validator("status")
    @classmethod
    def _check_status(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_status(value)

    @field_validator("tag_type")
    @classmethod
    def _check_tag_type(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_tag_type(value)

    @field_validator("applicable_categories", "target_audiences")
    @classmethod
    def _check_text_lists(
        cls, value: list[str] | None, info: Any
    ) -> list[str] | None:
        if value is None:
            return None
        return _validate_term_list(value, str(info.field_name))

    @field_validator("marketing_channels")
    @classmethod
    def _check_channels(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _validate_marketing_channels(value)


class BatchClassifyResponse(BaseModel):
    updated_count: int
    items: list[TopicRadarItemResponse]


class ImportRowError(BaseModel):
    row: int
    field: str
    message: str


class ImportResponse(BaseModel):
    total_rows: int
    imported: int
    merged: int
    skipped: int
    errors: list[ImportRowError] = Field(default_factory=list)
    sheet_name: str | None = None
    format: str


class RefreshItemResponse(BaseModel):
    item: TopicRadarItemResponse
    run: CollectionRunResponse
    previous_primary_volume: int | float | None = None
    volume_delta: int | float | None = None
    deduped: bool = False


class SchedulerRunRequest(BaseModel):
    force: bool = False
    now: datetime | None = None
    limit: int = Field(default=100, ge=1, le=500)
    max_items: int | None = Field(default=None, ge=1, le=500)


class SchedulerItemResult(BaseModel):
    item_id: uuid.UUID
    platform: str
    locale: str
    keyword: str
    status: str
    heat_delta: float | None
    heat_trend: str | None = None
    task_run_id: uuid.UUID | None
    error: str | None = None


class SchedulerRunResponse(BaseModel):
    processed: int
    succeeded: int
    failed: int
    refreshed_count: int = 0
    failed_count: int = 0
    remaining_due_count: int = 0
    network_mode: str = "offline"
    results: list[SchedulerItemResult]


class AnalyticsSummaryResponse(BaseModel):
    generated_at: str
    total: int
    min_n: int
    network_mode: str
    product_line: str | None = None
    topic_counts: dict[str, int] | None = None
    product_line_aggregation: dict[str, Any] | None = None
    country_category_matrix: dict[str, Any]
    product_line_country_matrix: dict[str, Any] = Field(default_factory=dict)
    mc_triage_progress: dict[str, Any] = Field(default_factory=dict)
    platform_caliber_breakdown: dict[str, Any]
    tag_type_priority_matrix: dict[str, Any]
    channel_coverage: dict[str, Any]
    by_discovery_track: dict[str, int] = Field(default_factory=dict)
    by_scene_tag: dict[str, int] = Field(default_factory=dict)
    by_sub_category_v5: dict[str, int] = Field(default_factory=dict)
    overview_v5_summary: dict[str, Any] | None = None
    deduped_cross_line_volume: dict[str, Any] | None = None


class SeoKeywordCandidate(BaseModel):
    hashtag: str = ""
    keyword: str = ""
    seo_seed_keyword: str = ""
    country_code: str | None = None
    locale: str | None = None
    product_line: str | None = None
    sub_category: str | None = None
    sub_scenario: str | None = None
    word_type: str | None = None
    tag_type: str | None = None
    english_ref: str | None = None
    meaning_zh: str | None = None
    usage_priority: str | None = None
    applicable_categories: list[str] = Field(default_factory=list)
    platforms: list[str] = Field(default_factory=lambda: list(AUTO_COLLECT_PLATFORMS))
    duplicate_hint: str | None = None


class SeoKeywordParseRequest(BaseModel):
    raw_text: str = ""
    file_base64: str | None = None
    filename: str | None = None
    default_platforms: list[str] = Field(default_factory=lambda: list(AUTO_COLLECT_PLATFORMS))

    @field_validator("default_platforms")
    @classmethod
    def _check_default_platforms(cls, value: list[str]) -> list[str]:
        if not value:
            return list(AUTO_COLLECT_PLATFORMS)
        return _validate_platforms(value)


class SeoQuotaEstimate(BaseModel):
    total_platform_pairs: int = 0
    p0_platform_pairs: int = 0
    existing_in_workspace_count: int = 0
    remaining_daily_calls: int = 0
    network_mode: str = "offline"


class SeoKeywordParseResponse(BaseModel):
    candidates: list[SeoKeywordCandidate] = Field(default_factory=list)
    total_rows: int = 0
    parsed_count: int = 0
    skipped_count: int = 0
    warnings: list[str] = Field(default_factory=list)
    detected_headers: list[str] = Field(default_factory=list)
    source_format: str = "text"
    quota_estimate: SeoQuotaEstimate | None = None


class SeoKeywordCommitCandidate(BaseModel):
    hashtag: str = ""
    keyword: str = ""
    meaning_zh: str | None = None
    country_code: str | None = None
    locale: str | None = None
    product_line: str | None = None
    sub_category: str | None = None
    sub_scenario: str | None = None
    english_ref: str | None = None
    seo_seed_keyword: str | None = None
    tag_type: str | None = None
    word_type: str | None = None
    usage_priority: str | None = None
    applicable_categories: list[str] = Field(default_factory=list)
    platforms: list[str] = Field(default_factory=lambda: list(AUTO_COLLECT_PLATFORMS))


class SeoKeywordCommitRequest(BaseModel):
    candidates: list[SeoKeywordCommitCandidate] = Field(min_length=1)
    platforms: list[str] = Field(default_factory=lambda: list(AUTO_COLLECT_PLATFORMS))
    collect_mode: Literal["defer", "live_p0_only", "live_now"] = "defer"
    top_n: int = Field(default=20, ge=1, le=200)
    auto_update_enabled: bool = True
    max_results: int = Field(default=8, ge=1, le=30)

    @field_validator("platforms")
    @classmethod
    def _check_platforms(cls, value: list[str]) -> list[str]:
        if not value:
            return list(AUTO_COLLECT_PLATFORMS)
        return _validate_platforms(value)


class SeoKeywordCommitResponse(BaseModel):
    items_created: int = 0
    items_updated: int = 0
    items_skipped: int = 0
    runs: list[CollectionRunResponse] = Field(default_factory=list)
    collect_mode: str = "defer"
    live_batch_capped: bool = False
    max_live_batch_limit: int = 0


class SocialSeedSheetSummary(BaseModel):
    sheet_name: str
    detected_header_row: int | None = None
    detected_headers: list[str] = Field(default_factory=list)
    total_rows: int = 0
    parsed_count: int = 0
    skipped_count: int = 0
    skipped: bool = False
    skip_reason: str | None = None


class SocialSeedCandidate(BaseModel):
    source_dataset: str = ""
    source_sheet: str = ""
    source_market: str = "FR"
    target_markets: list[str] = Field(default_factory=list)
    source_platform: str | None = None
    target_platforms: list[str] = Field(default_factory=lambda: list(AUTO_COLLECT_PLATFORMS))
    platforms: list[str] = Field(default_factory=lambda: list(AUTO_COLLECT_PLATFORMS))
    raw_product_line: str = ""
    product_line: str | None = None
    canonical_product_line: str | None = None
    sub_category: str | None = None
    sub_scenario: str | None = None
    scene_tag: str | None = None
    word_category: str | None = None
    tag_type: str | None = None
    word_type: str | None = None
    search_keyword: str = ""
    source_search_keyword: str | None = None
    keyword: str = ""
    hashtag: str = ""
    native_language: str = "fr"
    needs_market_variant: bool = False
    reference_market: str | None = None
    discovery_track: str = "business_seed"
    collection_strategy: str = "three_platform_keyword_cooccurrence"
    priority_hint: str = "P2"
    usage_priority: str | None = None
    source_video_count: int = 0
    country_code: str | None = None
    locale: str | None = None
    meaning_zh: str | None = None
    english_ref: str | None = None
    applicable_categories: list[str] = Field(default_factory=list)
    primary_volume: int | None = None
    secondary_volume: int | None = None
    volume_caliber_note: str | None = None
    raw_metrics: dict[str, Any] | None = None


class SocialSeedParseRequest(BaseModel):
    raw_text: str = ""
    file_base64: str | None = None
    filename: str | None = None
    source_market: str | None = None
    source_platform: str | None = None
    target_markets: list[str] | None = None
    default_platforms: list[str] = Field(default_factory=lambda: list(AUTO_COLLECT_PLATFORMS))

    @field_validator("default_platforms")
    @classmethod
    def _check_social_default_platforms(cls, value: list[str]) -> list[str]:
        if not value:
            return list(AUTO_COLLECT_PLATFORMS)
        return _validate_platforms(value)


class SocialSeedQuotaEstimate(BaseModel):
    total_platform_pairs: int = 0
    p0_platform_pairs: int = 0
    existing_in_workspace_count: int = 0
    remaining_daily_calls: int = 0
    network_mode: str = "offline"


class SocialSeedParseResponse(BaseModel):
    candidates: list[SocialSeedCandidate] = Field(default_factory=list)
    sheet_summaries: list[SocialSeedSheetSummary] = Field(default_factory=list)
    total_rows: int = 0
    parsed_count: int = 0
    skipped_count: int = 0
    warnings: list[str] = Field(default_factory=list)
    detected_headers: list[str] = Field(default_factory=list)
    source_format: str = "text"
    default_platforms: list[str] = Field(default_factory=lambda: list(AUTO_COLLECT_PLATFORMS))
    quota_estimate: SocialSeedQuotaEstimate | None = None


class SocialSeedCommitCandidate(BaseModel):
    hashtag: str = ""
    keyword: str = ""
    search_keyword: str | None = None
    source_search_keyword: str | None = None
    source_video_count: int = 0
    source_market: str | None = None
    target_markets: list[str] = Field(default_factory=list)
    reference_market: str | None = None
    needs_market_variant: bool = False
    scene_tag: str | None = None
    discovery_track: str = "business_seed"
    meaning_zh: str | None = None
    country_code: str | None = None
    locale: str | None = None
    product_line: str | None = None
    sub_category: str | None = None
    sub_scenario: str | None = None
    english_ref: str | None = None
    word_category: str | None = None
    tag_type: str | None = None
    word_type: str | None = None
    priority_hint: str | None = None
    usage_priority: str | None = None
    applicable_categories: list[str] = Field(default_factory=list)
    source_platform: str | None = None
    target_platforms: list[str] = Field(default_factory=list)
    platforms: list[str] = Field(default_factory=list)
    primary_volume: int | None = None
    secondary_volume: int | None = None
    volume_caliber_note: str | None = None
    raw_metrics: dict[str, Any] | None = None


class SocialSeedCommitRequest(BaseModel):
    candidates: list[SocialSeedCommitCandidate] = Field(min_length=1)
    platforms: list[str] = Field(default_factory=lambda: list(AUTO_COLLECT_PLATFORMS))
    collect_mode: Literal["defer", "live_p0_only", "live_now"] = "defer"
    top_n: int = Field(default=20, ge=1, le=200)
    auto_update_enabled: bool = True
    max_results: int = Field(default=8, ge=1, le=30)

    @field_validator("platforms")
    @classmethod
    def _check_social_commit_platforms(cls, value: list[str]) -> list[str]:
        if not value:
            return list(AUTO_COLLECT_PLATFORMS)
        return _validate_platforms(value)


class SocialSeedCommitResponse(BaseModel):
    items_created: int = 0
    items_updated: int = 0
    items_skipped: int = 0
    runs: list[CollectionRunResponse] = Field(default_factory=list)
    collect_mode: str = "defer"
    live_batch_capped: bool = False
    max_live_batch_limit: int = 0


class Tk2yTopVideosExpandRequest(BaseModel):
    keywords: list[str] = Field(min_length=1)
    region: str = "US"
    target_country: str | None = None
    product_line: str | None = None
    sub_category: str | None = None
    scene_tag: str | None = None
    window_months: int = Field(default=24, ge=1, le=60)
    max_pages: int = Field(default=1, ge=1, le=5)
    include_90d_trends: bool = False
    dry_run: bool = False

    @field_validator("keywords")
    @classmethod
    def _check_expand_keywords(cls, value: list[str]) -> list[str]:
        return _validate_keywords(value)


class Tk2yTopVideosExpandResponse(BaseModel):
    dry_run: bool = False
    estimated_calls: int = 0
    estimated_cost_usd: float = 0.0
    actual_calls: int = 0
    actual_cost_usd: float = 0.0
    remaining_daily_calls: int = 0
    remaining_daily_budget_usd: float = 0.0
    transport_mode: str = "auto"
    total_videos_fetched: int = 0
    in_window_video_count: int = 0
    median_play_count: float | None = None
    items_created: int = 0
    items_updated: int = 0
    candidates: list[dict[str, Any]] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class KeywordCooccurrenceSeedInput(BaseModel):
    search_keyword: str = Field(min_length=1, max_length=300)
    target_market: str = "FR"
    target_platforms: list[str] = Field(
        default_factory=lambda: ["instagram", "youtube", "tiktok"]
    )
    product_line: str | None = None
    sub_category: str | None = None
    scene_tag: str | None = None
    priority_hint: str = "P1"
    usage_priority: str | None = None

    @field_validator("search_keyword")
    @classmethod
    def _clean_search_keyword(cls, value: str) -> str:
        return _clean_native_term(value)

    @field_validator("target_platforms")
    @classmethod
    def _check_seed_platforms(cls, value: list[str]) -> list[str]:
        if not value:
            return ["instagram", "youtube", "tiktok"]
        return _validate_platforms(value, allowed=AUTO_COLLECT_PLATFORMS)


class KeywordCooccurrenceExpandRequest(BaseModel):
    items: list[KeywordCooccurrenceSeedInput] = Field(default_factory=list)
    product_line: str | None = None
    country: str | None = None
    country_code: str | None = None
    priority: str | None = None
    scene_tag: str | None = None
    target_platforms: list[str] = Field(
        default_factory=lambda: ["instagram", "youtube", "tiktok"]
    )
    enrich_yt_details: bool = False
    enrich_yt_p0_top_n: int = Field(default=3, ge=0, le=3)
    max_batch_size: int = Field(default=10, ge=1, le=50)
    dry_run: bool = False

    @field_validator("target_platforms")
    @classmethod
    def _check_expand_platforms(cls, value: list[str]) -> list[str]:
        if not value:
            return ["instagram", "youtube", "tiktok"]
        return _validate_platforms(value, allowed=AUTO_COLLECT_PLATFORMS)


class KeywordCooccurrenceExpandResponse(BaseModel):
    dry_run: bool = False
    estimated_calls: int = 0
    estimated_cost_usd: float = 0.0
    actual_calls: int = 0
    actual_cost_usd: float = 0.0
    remaining_daily_calls: int = 0
    remaining_daily_budget_usd: float = 0.0
    transport_mode: str = "auto"
    seeds_processed: int = 0
    items_created: int = 0
    items_updated: int = 0
    candidates: list[dict[str, Any]] = Field(default_factory=list)
    isolated_variant_candidates: list[dict[str, Any]] = Field(default_factory=list)
    per_platform_stats: dict[str, Any] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)


class EuVariantSeedInput(BaseModel):
    country_code: str = Field(min_length=2, max_length=10)
    native_phrase: str = Field(min_length=1, max_length=300)
    product_line: str | None = Field(default=None, max_length=80)
    sub_category: str | None = Field(default=None, max_length=100)
    scene_tag: str | None = Field(default=None, max_length=120)

    @field_validator("native_phrase")
    @classmethod
    def _clean_native_phrase(cls, value: str) -> str:
        return _clean_native_term(value)

    @field_validator("country_code")
    @classmethod
    def _clean_variant_country(cls, value: str) -> str:
        return _validate_country_code(value)


class EuVariantsExpandRequest(BaseModel):
    variants: list[EuVariantSeedInput] | None = None
    countries: list[str] | None = None
    product_lines: list[str] | None = None
    include_working_moms: bool = True
    max_calls: int = Field(default=40, ge=0, le=100)
    dry_run: bool = False

    @field_validator("countries")
    @classmethod
    def _clean_variant_countries(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return [_validate_country_code(item) for item in value]


class EuVariantsExpandResponse(BaseModel):
    dry_run: bool = False
    variants_planned: int = 0
    variants_processed: int = 0
    estimated_calls: int = 0
    estimated_cost_usd: float = 0.0
    actual_calls: int = 0
    actual_cost_usd: float = 0.0
    remaining_daily_calls: int = 0
    remaining_daily_budget_usd: float = 0.0
    transport_mode: str = "auto"
    items_created: int = 0
    items_updated: int = 0
    items_excluded: int = 0
    verified_items: list[dict[str, Any]] = Field(default_factory=list)
    excluded_items: list[dict[str, Any]] = Field(default_factory=list)
    failed_items: list[dict[str, Any]] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class BotMutationInstruction(BaseModel):
    model_config = ConfigDict(extra="allow")

    action: str = Field(min_length=1, max_length=64)
    hashtag: str = Field(max_length=300)
    country_code: str | None = Field(default=None, max_length=20)
    locale: str | None = Field(default=None, max_length=20)
    platform: str | list[str] | None = None
    platforms: list[str] | None = None
    product_line: str | None = Field(default=None, max_length=80)
    sub_category: str | None = Field(default=None, max_length=100)
    scene_tag: str | None = Field(default=None, max_length=120)
    usage_priority: str | None = Field(default=None, max_length=60)
    source_search_keyword: str | None = Field(default=None, max_length=300)
    meaning_zh: str | None = Field(default=None, max_length=500)
    increment_source: str | None = Field(default=None, max_length=80)
    reason: str | None = Field(default=None, max_length=300)


class BotMutationBatchRequest(BaseModel):
    mutations: list[BotMutationInstruction] = Field(min_length=1, max_length=200)
    idempotency_key: str | None = Field(default=None, max_length=128)
    requested_by: str = Field(default="feishu_bot", min_length=1, max_length=120)
    source_channel: str = Field(default="feishu_bot", min_length=1, max_length=64)


class BotMutationReceipt(BaseModel):
    model_config = ConfigDict(extra="allow")

    index: int
    ok: bool
    action: str
    hashtag: str
    error_code: str | None = None
    message: str | None = None
    item_ids: list[str] = Field(default_factory=list)
    applied_at: str | None = None


class BotMutationBatchResponse(BaseModel):
    idempotency_key: str | None = None
    requested_by: str
    source_channel: str
    deduped: bool = False
    total: int
    succeeded: int
    failed: int
    receipts: list[BotMutationReceipt] = Field(default_factory=list)
