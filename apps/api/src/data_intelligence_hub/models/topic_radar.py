"""欧洲多语种话题雷达：产品档案与监测话题模型。

只建两张表：
- ``topic_radar_profiles``：面向欧洲市场的产品档案与原生语种词素。
- ``topic_radar_items``：跨平台采集后聚合的话题/Hashtag 监测清单。

RawRecord、TaskRun、Source 等采集链路继续复用现有表，不复制。
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from data_intelligence_hub.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class TopicRadarProfile(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "topic_radar_profiles"
    __table_args__ = (
        Index(
            "ix_topic_radar_profiles_workspace_locale",
            "workspace_id",
            "target_locale",
        ),
    )

    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workspaces.id"), nullable=False
    )
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id"))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    target_locale: Mapped[str] = mapped_column(String(20), nullable=False)
    category_line: Mapped[str] = mapped_column(String(40), nullable=False)
    product_name: Mapped[str] = mapped_column(String(200), nullable=False)
    country_code: Mapped[str | None] = mapped_column(String(20))
    sub_category: Mapped[str | None] = mapped_column(String(100))
    product_attributes: Mapped[list[str]] = mapped_column(
        JSON, default=list, nullable=False
    )
    audience: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    pain_points: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    scenarios: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    selling_points: Mapped[list[str]] = mapped_column(JSON, nullable=False)


class TopicRadarItem(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "topic_radar_items"
    __table_args__ = (
        UniqueConstraint(
            "workspace_id",
            "platform",
            "locale",
            "normalized_key",
            name="uq_topic_radar_items_key",
        ),
        Index(
            "ix_topic_radar_items_workspace_filters",
            "workspace_id",
            "locale",
            "platform",
            "status",
        ),
        Index(
            "ix_topic_radar_items_auto_update",
            "workspace_id",
            "auto_update_enabled",
            "next_scheduled_at",
        ),
    )

    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workspaces.id"), nullable=False
    )
    profile_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("topic_radar_profiles.id")
    )
    platform: Mapped[str] = mapped_column(String(20), nullable=False)
    locale: Mapped[str] = mapped_column(String(20), nullable=False)
    category_line: Mapped[str] = mapped_column(String(40), nullable=False)
    word_type: Mapped[str] = mapped_column(String(40), nullable=False)

    # 展示用原生词/Hashtag（保留大小写与变音字符）。
    keyword: Mapped[str] = mapped_column(String(300), nullable=False)
    # 规范化去重键：Unicode NFC + 去前导 # + 去首尾空白 + 小写。
    normalized_key: Mapped[str] = mapped_column(String(300), nullable=False)
    seed_keyword: Mapped[str] = mapped_column(String(300), nullable=False)
    source_type: Mapped[str] = mapped_column(String(30), nullable=False)

    status: Mapped[str] = mapped_column(String(20), default="candidate", nullable=False)
    auto_update_enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )

    primary_volume: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    primary_unit: Mapped[str] = mapped_column(String(30), nullable=False)
    secondary_volume: Mapped[int] = mapped_column(
        BigInteger, default=0, nullable=False
    )
    secondary_unit: Mapped[str] = mapped_column(String(30), nullable=False)
    heat_score: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    heat_delta: Mapped[float | None] = mapped_column(Float)
    raw_metrics: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)

    last_task_run_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("task_runs.id")
    )
    last_raw_record_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("raw_records.id")
    )
    last_collected_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    next_scheduled_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )
    last_collection_status: Mapped[str | None] = mapped_column(String(20))
    collection_revision: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    query_max_results: Mapped[int] = mapped_column(Integer, default=8, nullable=False)
    # 最近一次提交该词条时生效的 Top N 保留配置，用于响应与导出的可观测性。
    top_n: Mapped[int] = mapped_column(Integer, default=20, nullable=False)

    # SEO 业务治理字段
    product_line: Mapped[str | None] = mapped_column(String(40))
    sub_scenario: Mapped[str | None] = mapped_column(String(120))
    english_ref: Mapped[str | None] = mapped_column(String(300))
    seo_seed_keyword: Mapped[str | None] = mapped_column(String(300))

    # 15 列《欧洲社媒 Hashtag 地图及使用指南》标准业务治理字段。
    meaning_zh: Mapped[str | None] = mapped_column(String(500))
    heat_trend: Mapped[str] = mapped_column(
        String(20), default="待观察", nullable=False
    )
    country_code: Mapped[str | None] = mapped_column(String(20))
    stat_caliber: Mapped[str | None] = mapped_column(String(30))
    tag_type: Mapped[str | None] = mapped_column(String(40))
    applicable_categories: Mapped[list[str]] = mapped_column(
        JSON, default=list, nullable=False
    )
    target_audiences: Mapped[list[str]] = mapped_column(
        JSON, default=list, nullable=False
    )
    relevance_level: Mapped[str] = mapped_column(
        String(20), default="中", nullable=False
    )
    usage_priority: Mapped[str] = mapped_column(
        String(20), default="P3观察研究", nullable=False
    )
    marketing_channels: Mapped[list[str]] = mapped_column(
        JSON, default=list, nullable=False
    )
    owner_name: Mapped[str | None] = mapped_column(String(100))
    previous_primary_volume: Mapped[int | None] = mapped_column(BigInteger)
    # Phase 2 实网溯源字段：离线种子 / 实网混合 / 单引擎实网 / 手工沉淀。
    data_origin: Mapped[str] = mapped_column(
        String(30),
        default="offline_fixture",
        server_default="offline_fixture",
        nullable=False,
    )
    volume_caliber_note: Mapped[str | None] = mapped_column(String(500))
    sample_posts: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON,
        default=list,
        server_default=text("'[]'"),
        nullable=False,
    )
    # v5 社媒原生扩展字段：场景维度、发现轨道与跨市场参考溯源。
    scene_tag: Mapped[str | None] = mapped_column(String(120))
    discovery_track: Mapped[str] = mapped_column(
        String(40),
        default="business_seed",
        server_default="business_seed",
        nullable=False,
    )
    source_search_keyword: Mapped[str | None] = mapped_column(String(300))
    source_video_count: Mapped[int] = mapped_column(
        Integer,
        default=0,
        server_default=text("0"),
        nullable=False,
    )
    reference_market: Mapped[str | None] = mapped_column(String(20))
    needs_market_variant: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        server_default=text("false"),
        nullable=False,
    )


class TrendProviderUsageLedger(UUIDPrimaryKeyMixin, Base):
    """实网外部调用配额与美元成本审计账本。"""

    __tablename__ = "trend_provider_usage_ledger"
    __table_args__ = (
        Index(
            "ix_trend_provider_usage_ledger_date_provider",
            "usage_date",
            "provider",
        ),
        Index(
            "ix_trend_provider_usage_ledger_workspace_provider_date",
            "workspace_id",
            "provider",
            "usage_date",
        ),
    )

    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workspaces.id"), nullable=False
    )
    provider: Mapped[str] = mapped_column(String(30), nullable=False)
    operation: Mapped[str] = mapped_column(String(80), nullable=False)
    platform: Mapped[str | None] = mapped_column(String(30))
    endpoint: Mapped[str] = mapped_column(String(300), nullable=False)
    usage_date: Mapped[date] = mapped_column(Date, nullable=False)
    http_status: Mapped[int | None] = mapped_column(Integer)
    succeeded: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    cost_usd: Mapped[float] = mapped_column(
        Float, default=0.0, server_default=text("0"), nullable=False
    )
    latency_ms: Mapped[int | None] = mapped_column(Integer)
    error_code: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
