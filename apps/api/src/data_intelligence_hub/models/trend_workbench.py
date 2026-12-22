"""Trend Workbench 的内容简报与身份口播定稿持久化模型。

两张表按 workspace 隔离：

* ``trend_content_briefs``：趋势内容简报、证据等级、审批状态与拒绝/批准记录。
* ``trend_identity_drafts``：基于简报生成的双身份（KOC / 官方）口播稿、
  事实锚点、披露校验与审批清单，带乐观版本号与锁定状态。
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from data_intelligence_hub.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin

# 生产库用 JSONB；单元测试用 SQLite 内存库，JSONB 无法编译，退回 JSON。
_JSON_SCOPE = JSON().with_variant(JSONB(), "postgresql")


class TrendContentBrief(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "trend_content_briefs"
    __table_args__ = (
        Index(
            "ix_trend_content_briefs_workspace_status",
            "workspace_id",
            "status",
        ),
        Index(
            "ix_trend_content_briefs_workspace_profile",
            "workspace_id",
            "profile_id",
        ),
        Index(
            "ix_trend_content_briefs_workspace_item",
            "workspace_id",
            "primary_item_id",
        ),
    )

    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workspaces.id"), nullable=False
    )
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("projects.id"), nullable=True
    )
    profile_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("topic_radar_profiles.id"), nullable=True
    )
    primary_item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("topic_radar_items.id"), nullable=True
    )
    hashtag_ids: Mapped[list[str]] = mapped_column(
        _JSON_SCOPE, default=list, nullable=False
    )
    country_code: Mapped[str] = mapped_column(
        String(20), default="Global", nullable=False
    )
    locale: Mapped[str | None] = mapped_column(String(20), nullable=True)
    applicable_categories: Mapped[list[str]] = mapped_column(
        _JSON_SCOPE, default=list, nullable=False
    )
    marketing_channels: Mapped[list[str]] = mapped_column(
        _JSON_SCOPE, default=list, nullable=False
    )
    voc_record_ids: Mapped[list[str]] = mapped_column(
        _JSON_SCOPE, default=list, nullable=False
    )
    viral_cluster_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    trend_signal_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    hook_three_seconds: Mapped[str | None] = mapped_column(Text, nullable=True)
    identity_division: Mapped[str | None] = mapped_column(Text, nullable=True)
    compliance_redlines: Mapped[list[str]] = mapped_column(
        _JSON_SCOPE, default=list, nullable=False
    )
    recommended_format: Mapped[str | None] = mapped_column(String(120), nullable=True)
    evidence_grade: Mapped[str | None] = mapped_column(String(80), nullable=True)
    counterevidence_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        String(30), default="draft", nullable=False
    )
    rejection_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    approval_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    decided_by: Mapped[str | None] = mapped_column(String(120), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )


class TrendIdentityDraft(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "trend_identity_drafts"
    __table_args__ = (
        Index(
            "ix_trend_identity_drafts_workspace_brief",
            "workspace_id",
            "brief_id",
        ),
        Index(
            "ix_trend_identity_drafts_workspace_status",
            "workspace_id",
            "status",
        ),
    )

    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workspaces.id"), nullable=False
    )
    brief_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("trend_content_briefs.id", ondelete="CASCADE"), nullable=False
    )
    profile_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("topic_radar_profiles.id"), nullable=True
    )
    country_code: Mapped[str] = mapped_column(
        String(20), default="Global", nullable=False
    )
    locale: Mapped[str] = mapped_column(
        String(20), default="Global", nullable=False
    )
    embedded_hashtags: Mapped[list[str]] = mapped_column(
        _JSON_SCOPE, default=list, nullable=False
    )
    koc_script: Mapped[dict[str, Any]] = mapped_column(
        _JSON_SCOPE, default=dict, nullable=False
    )
    official_script: Mapped[dict[str, Any]] = mapped_column(
        _JSON_SCOPE, default=dict, nullable=False
    )
    fact_anchors: Mapped[list[dict[str, Any]]] = mapped_column(
        _JSON_SCOPE, default=list, nullable=False
    )
    disclosure_checks: Mapped[list[dict[str, Any]]] = mapped_column(
        _JSON_SCOPE, default=list, nullable=False
    )
    approval_checklist: Mapped[list[dict[str, Any]]] = mapped_column(
        _JSON_SCOPE, default=list, nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(24), default="pending_signoff", nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    locked_by: Mapped[str | None] = mapped_column(String(120), nullable=True)
    locked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    generation_mode: Mapped[str] = mapped_column(
        String(40), default="deterministic_template", nullable=False
    )
    generation_meta: Mapped[dict[str, Any]] = mapped_column(
        _JSON_SCOPE, default=dict, nullable=False
    )
