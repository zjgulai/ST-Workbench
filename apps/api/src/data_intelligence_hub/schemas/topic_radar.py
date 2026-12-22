"""欧洲多语种话题雷达 API 协议模型。"""

from __future__ import annotations

import unicodedata
import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from data_intelligence_hub.topic_radar_constants import (
    CATEGORY_LINES,
    SUPPORTED_LOCALES,
    SUPPORTED_PLATFORMS,
    TOPIC_STATUSES,
    WORD_TYPES,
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


def _validate_platforms(values: list[str]) -> list[str]:
    if not values:
        raise ValueError("platforms must not be empty")
    cleaned: list[str] = []
    for item in values:
        if not isinstance(item, str) or item not in SUPPORTED_PLATFORMS:
            raise ValueError(
                f"platform must be one of {', '.join(SUPPORTED_PLATFORMS)}"
            )
        if item not in cleaned:
            cleaned.append(item)
    return cleaned


def _validate_locale(value: str) -> str:
    if value not in SUPPORTED_LOCALES:
        raise ValueError(f"locale must be one of {', '.join(SUPPORTED_LOCALES)}")
    return value


def _validate_category_line(value: str) -> str:
    if value not in CATEGORY_LINES:
        raise ValueError(f"category_line must be one of {', '.join(CATEGORY_LINES)}")
    return value


def _validate_word_type(value: str) -> str:
    if value not in WORD_TYPES:
        raise ValueError(f"word_type must be one of {', '.join(WORD_TYPES)}")
    return value


def _validate_status(value: str) -> str:
    if value not in TOPIC_STATUSES:
        raise ValueError(f"status must be one of {', '.join(TOPIC_STATUSES)}")
    return value


class ProfileCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    target_locale: str = Field(min_length=2, max_length=20)
    category_line: str = Field(min_length=2, max_length=40)
    product_name: str = Field(min_length=1, max_length=200)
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
    def _check_locale(cls, value: str) -> str:
        return _validate_locale(value)

    @field_validator("category_line")
    @classmethod
    def _check_category(cls, value: str) -> str:
        return _validate_category_line(value)

    @field_validator("audience", "pain_points", "scenarios", "selling_points")
    @classmethod
    def _check_terms(cls, value: list[str], info: Any) -> list[str]:
        return _validate_term_list(value, str(info.field_name))


class ProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    project_id: uuid.UUID | None
    name: str
    target_locale: str
    category_line: str
    product_name: str
    audience: list[str]
    pain_points: list[str]
    scenarios: list[str]
    selling_points: list[str]
    created_at: datetime
    updated_at: datetime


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
        return _validate_platforms(value)

    @field_validator("theme_keys")
    @classmethod
    def _check_theme_keys(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        cleaned = [item.strip() for item in value if isinstance(item, str) and item.strip()]
        if not cleaned:
            raise ValueError("theme_keys must not be empty")
        return cleaned


class KeywordBatchRequest(BaseModel):
    keywords: list[str] = Field(min_length=1)
    platforms: list[str] = Field(min_length=1)
    locale: str = Field(min_length=2, max_length=20)
    category_line: str = Field(min_length=2, max_length=40)
    word_type: str = "product"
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
    def _check_locale(cls, value: str) -> str:
        return _validate_locale(value)

    @field_validator("category_line")
    @classmethod
    def _check_category(cls, value: str) -> str:
        return _validate_category_line(value)

    @field_validator("word_type")
    @classmethod
    def _check_word_type(cls, value: str) -> str:
        return _validate_word_type(value)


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
    locale: str
    category_line: str
    word_type: str
    keyword: str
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
    created_at: datetime
    updated_at: datetime


class TopicRadarItemListResponse(BaseModel):
    items: list[TopicRadarItemResponse]
    total: int
    limit: int
    offset: int


class ItemUpdateRequest(BaseModel):
    status: str | None = None
    auto_update_enabled: bool | None = None

    @field_validator("status")
    @classmethod
    def _check_status(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_status(value)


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


class RefreshItemResponse(BaseModel):
    item: TopicRadarItemResponse
    run: CollectionRunResponse


class SchedulerRunRequest(BaseModel):
    force: bool = False
    now: datetime | None = None
    limit: int = Field(default=100, ge=1, le=500)


class SchedulerItemResult(BaseModel):
    item_id: uuid.UUID
    platform: str
    locale: str
    keyword: str
    status: str
    heat_delta: float | None
    task_run_id: uuid.UUID | None
    error: str | None = None


class SchedulerRunResponse(BaseModel):
    processed: int
    succeeded: int
    failed: int
    results: list[SchedulerItemResult]
