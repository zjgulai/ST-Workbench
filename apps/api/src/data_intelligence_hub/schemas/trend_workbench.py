"""Trend Workbench API 协议模型（选题简报、双身份草稿与聚合视图）。

请求模型承担 FastAPI 入参校验；响应模型描述稳定契约并允许扩展字段透传，
确保工作区水合字段（profile_name、hashtag_keywords、evidence_completeness 等）
在不破坏既有前端契约的前提下自由演进。
"""

from __future__ import annotations

import unicodedata
import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _clean_text(value: str) -> str:
    cleaned = unicodedata.normalize("NFC", value).strip()
    if not cleaned:
        raise ValueError("text must not be blank")
    return cleaned


def _clean_text_list(values: list[str] | None) -> list[str] | None:
    if values is None:
        return None
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in values:
        if not isinstance(raw, str):
            raise ValueError("list items must be strings")
        item = unicodedata.normalize("NFC", raw).strip()
        if not item:
            continue
        key = item.casefold()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(item)
    return cleaned


class ChecklistToggle(BaseModel):
    """人工拍板复选清单单项开关。"""

    id: str = Field(min_length=1, max_length=100)
    checked: bool

    @field_validator("id")
    @classmethod
    def _clean_id(cls, value: str) -> str:
        return _clean_text(value)


class BriefCreateRequest(BaseModel):
    """创建选题简报请求。"""

    profile_id: uuid.UUID | None = None
    primary_item_id: uuid.UUID | None = None
    hashtag_ids: list[str] = Field(default_factory=list)
    country_code: str | None = Field(default=None, max_length=20)
    locale: str | None = Field(default=None, max_length=20)
    applicable_categories: list[str] | None = None
    marketing_channels: list[str] | None = None
    voc_record_ids: list[str] = Field(default_factory=list)
    viral_cluster_id: str | None = Field(default=None, max_length=40)
    title: str = Field(min_length=1, max_length=300)
    trend_signal_summary: str | None = None
    hook_three_seconds: str | None = None
    identity_division: str | None = None
    compliance_redlines: list[str] = Field(default_factory=list)
    recommended_format: str | None = Field(default=None, max_length=120)
    evidence_grade: str | None = Field(default=None, max_length=80)
    counterevidence_note: str | None = None
    status: str = "draft"

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str) -> str:
        return _clean_text(value)

    @field_validator(
        "hashtag_ids",
        "voc_record_ids",
        "compliance_redlines",
        "applicable_categories",
        "marketing_channels",
    )
    @classmethod
    def _clean_lists(cls, value: list[str] | None) -> list[str] | None:
        return _clean_text_list(value)

    @field_validator(
        "country_code",
        "locale",
        "viral_cluster_id",
        "trend_signal_summary",
        "hook_three_seconds",
        "identity_division",
        "recommended_format",
        "evidence_grade",
        "counterevidence_note",
        "status",
    )
    @classmethod
    def _strip_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class BriefUpdateRequest(BaseModel):
    """更新选题简报请求（未提供字段保持不变）。"""

    profile_id: uuid.UUID | None = None
    primary_item_id: uuid.UUID | None = None
    hashtag_ids: list[str] | None = None
    country_code: str | None = Field(default=None, max_length=20)
    locale: str | None = Field(default=None, max_length=20)
    applicable_categories: list[str] | None = None
    marketing_channels: list[str] | None = None
    voc_record_ids: list[str] | None = None
    viral_cluster_id: str | None = Field(default=None, max_length=40)
    title: str | None = Field(default=None, max_length=300)
    trend_signal_summary: str | None = None
    hook_three_seconds: str | None = None
    identity_division: str | None = None
    compliance_redlines: list[str] | None = None
    recommended_format: str | None = Field(default=None, max_length=120)
    evidence_grade: str | None = Field(default=None, max_length=80)
    counterevidence_note: str | None = None
    status: str | None = None
    rejection_reason: str | None = None
    approval_note: str | None = None

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _clean_text(value)

    @field_validator(
        "hashtag_ids",
        "voc_record_ids",
        "compliance_redlines",
        "applicable_categories",
        "marketing_channels",
    )
    @classmethod
    def _clean_lists(cls, value: list[str] | None) -> list[str] | None:
        return _clean_text_list(value)

    @field_validator(
        "country_code",
        "locale",
        "viral_cluster_id",
        "trend_signal_summary",
        "hook_three_seconds",
        "identity_division",
        "recommended_format",
        "evidence_grade",
        "counterevidence_note",
        "status",
        "rejection_reason",
        "approval_note",
    )
    @classmethod
    def _strip_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class BriefApproveRequest(BaseModel):
    """人工拍板选题简报请求。"""

    decided_by: str | None = Field(default=None, max_length=120)
    approval_note: str | None = None
    generate_draft: bool = True

    @field_validator("decided_by", "approval_note")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class DraftCreateRequest(BaseModel):
    """基于选题简报生成双身份草稿请求。"""

    brief_id: uuid.UUID
    country_code: str | None = Field(default=None, max_length=20)
    locale: str | None = Field(default=None, max_length=20)

    @field_validator("country_code", "locale")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class DraftUpdateRequest(BaseModel):
    """编辑双身份草稿请求（仅允许 pending_signoff 状态）。"""

    koc_script: dict[str, str] | None = None
    official_script: dict[str, str] | None = None
    embedded_hashtags: list[str] | None = None
    approval_checklist: list[ChecklistToggle] | None = None

    @field_validator("koc_script", "official_script")
    @classmethod
    def _validate_script(
        cls, value: dict[str, str] | None
    ) -> dict[str, str] | None:
        if value is None:
            return None
        cleaned: dict[str, str] = {}
        for key, segment in value.items():
            if not isinstance(key, str) or not isinstance(segment, str):
                raise ValueError("script segments must be string key/value pairs")
            cleaned[key] = segment
        return cleaned

    @field_validator("embedded_hashtags")
    @classmethod
    def _clean_hashtags(cls, value: list[str] | None) -> list[str] | None:
        return _clean_text_list(value)


class DraftRegenerateRequest(BaseModel):
    """重新生成双身份草稿请求。"""

    preserve_checklist: bool = False


class DraftLockRequest(BaseModel):
    """人工拍板锁稿请求。"""

    approval_checklist: list[ChecklistToggle] = Field(default_factory=list)
    locked_by: str | None = Field(default=None, max_length=120)

    @field_validator("locked_by")
    @classmethod
    def _strip_locked_by(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


# ---------------------------------------------------------------------------
# 响应模型（extra="allow" 透传水合扩展字段，避免裁剪前后端契约字段）
# ---------------------------------------------------------------------------


class EvidenceBoundaryResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    source_state: str = "not_built"
    data_mode: str = "offline_fixture"
    provenance_mode: str | None = None
    sample_n: int | None = None
    min_n: int | None = None
    window: str | None = None
    caveats: list[str] = Field(default_factory=list)
    sample: dict[str, Any] = Field(default_factory=dict)
    freshness: dict[str, Any] = Field(default_factory=dict)
    limitations: list[str] = Field(default_factory=list)


class BriefResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    workspace_id: str
    project_id: str | None = None
    profile_id: str | None = None
    primary_item_id: str | None = None
    hashtag_ids: list[str] = Field(default_factory=list)
    country_code: str = "Global"
    locale: str | None = None
    applicable_categories: list[str] = Field(default_factory=list)
    marketing_channels: list[str] = Field(default_factory=list)
    voc_record_ids: list[str] = Field(default_factory=list)
    viral_cluster_id: str | None = None
    title: str
    trend_signal_summary: str | None = None
    hook_three_seconds: str | None = None
    identity_division: str | None = None
    compliance_redlines: list[str] = Field(default_factory=list)
    recommended_format: str | None = None
    evidence_grade: str | None = None
    counterevidence_note: str | None = None
    status: str = "draft"
    rejection_reason: str | None = None
    approval_note: str | None = None
    decided_by: str | None = None
    decided_at: str | None = None
    created_by: str | None = None
    created_at: str | None = None
    updated_at: str | None = None
    profile_name: str | None = None
    primary_item_keyword: str | None = None
    hashtag_keywords: list[str] = Field(default_factory=list)
    evidence_completeness: dict[str, Any] = Field(default_factory=dict)
    draft_count: int = 0
    latest_draft_id: str | None = None
    draft_ids: list[str] = Field(default_factory=list)


class DraftResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    workspace_id: str
    brief_id: str
    profile_id: str | None = None
    country_code: str = "Global"
    locale: str = "Global"
    embedded_hashtags: list[str] = Field(default_factory=list)
    koc_script: dict[str, Any] = Field(default_factory=dict)
    official_script: dict[str, Any] = Field(default_factory=dict)
    fact_anchors: list[dict[str, Any]] = Field(default_factory=list)
    disclosure_checks: list[dict[str, Any]] = Field(default_factory=list)
    approval_checklist: list[dict[str, Any]] = Field(default_factory=list)
    status: str = "pending_signoff"
    version: int = 1
    locked_by: str | None = None
    locked_at: str | None = None
    generation_mode: str = "deterministic_template"
    generation_meta: dict[str, Any] = Field(default_factory=dict)
    created_at: str | None = None
    updated_at: str | None = None
    brief_title: str | None = None
    brief_status: str | None = None
    profile_name: str | None = None
    profile_summary: dict[str, Any] | None = None
    linked_hashtags: list[dict[str, Any]] = Field(default_factory=list)
    voc_record_ids: list[str] = Field(default_factory=list)
    viral_cluster_id: str | None = None


class BriefListResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    items: list[BriefResponse]
    briefs: list[BriefResponse] | None = None
    total: int
    limit: int
    offset: int
    evidence_boundary: dict[str, Any]


class BriefDetailResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    brief: BriefResponse
    drafts: list[DraftResponse] = Field(default_factory=list)
    evidence_boundary: dict[str, Any]


class BriefApproveResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    brief: BriefResponse
    draft: DraftResponse | None = None
    evidence_boundary: dict[str, Any]


class DraftListResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    items: list[DraftResponse]
    drafts: list[DraftResponse] | None = None
    total: int
    limit: int
    offset: int
    evidence_boundary: dict[str, Any]


class DraftDetailResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    draft: DraftResponse
    evidence_boundary: dict[str, Any]


class OverviewResponse(BaseModel):
    model_config = ConfigDict(extra="allow")

    decision_queue: dict[str, Any]
    metrics: dict[str, Any]
    voc_highlights: list[dict[str, Any]] = Field(default_factory=list)
    viral_low_saturation_mechanisms: list[dict[str, Any]] = Field(
        default_factory=list
    )
    profile_coverage: list[dict[str, Any]] = Field(default_factory=list)
    d10_state: str = "unconfigured"
    evidence_boundary: dict[str, Any]


# ---------------------------------------------------------------------------
# 采集用量遥测响应模型
# ---------------------------------------------------------------------------


class TelemetryHeroKpisResponse(BaseModel):
    today_total_calls: int
    succeeded_count: int
    failed_count: int
    cached_or_skipped_count: int
    quota_usage_pct: float
    daily_call_cap: int
    today_cost_usd: float
    daily_cost_cap_usd: float
    avg_cost_usd: float
    hourly_sparkline: list[int]


class TelemetryHeatmapCellResponse(BaseModel):
    row_index: int = Field(ge=0, le=6)
    col_index: int = Field(ge=0, le=23)
    row_label: str
    col_label: str
    calls: int
    cost_usd: float
    level: Literal[0, 1, 2, 3, 4]


class ChannelHealthSlotResponse(BaseModel):
    slot_index: int = Field(ge=0, le=27)
    slot_label: str
    status: Literal["idle", "healthy", "warning", "error"]
    calls: int
    succeeded: int
    failed: int
    avg_latency_ms: int | None = None


class ChannelHealthRowResponse(BaseModel):
    channel_key: str
    label: str
    provider: str
    platform: str
    success_rate_pct: float | None = None
    total_calls: int
    slots: list[ChannelHealthSlotResponse]


class ProviderDistributionRowResponse(BaseModel):
    provider: str
    label: str
    calls: int
    calls_pct: float
    cost_usd: float
    cost_pct: float
    color_token: Literal["--cat-1", "--cat-2", "--cat-3"]


class TelemetryEventRowResponse(BaseModel):
    id: str
    created_at: str
    provider: str
    platform: str | None = None
    operation: str
    operation_label: str = ""
    succeeded: bool
    http_status: int | None = None
    status_detail: str = ""
    latency_ms: int | None = None
    cost_usd: float
    error_code: str | None = None


class MonidTikhubProxyTelemetryResponse(BaseModel):
    total_calls: int
    succeeded_calls: int
    failed_calls: int
    direct_402_fallback_count: int
    avg_latency_ms: int | None = None
    total_cost_usd: float
    max_cost_per_call_usd: float


class TikhubDirectTelemetryResponse(BaseModel):
    total_calls: int
    succeeded_calls: int
    failed_calls: int
    success_rate_pct: float | None = None
    avg_latency_ms: int | None = None
    total_cost_usd: float


class SourcesTelemetryResponse(BaseModel):
    workspace_id: str
    window_days: int
    generated_at: str
    tikhub_transport_mode: str
    tikhub_transport_label: str
    tikhub_direct: TikhubDirectTelemetryResponse | None = None
    monid_tikhub_proxy: MonidTikhubProxyTelemetryResponse
    hero_kpis: TelemetryHeroKpisResponse
    usage_heatmap: list[TelemetryHeatmapCellResponse]
    channel_health_timeline: list[ChannelHealthRowResponse]
    provider_distribution: list[ProviderDistributionRowResponse]
    recent_events: list[TelemetryEventRowResponse]
