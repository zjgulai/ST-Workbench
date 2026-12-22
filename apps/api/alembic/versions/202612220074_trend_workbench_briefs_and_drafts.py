"""Create trend workbench content briefs and identity drafts tables.

Revision ID: 202612220074
Revises: 202612220073
Create Date: 2026-12-22

说明：

- ``trend_content_briefs``：按 workspace 隔离的趋势内容简报，记录趋势信号、
  前三秒钩子、身份分工、合规红线、证据等级与审批流转。
- ``trend_identity_drafts``：基于简报生成的双身份口播稿（KOC / 官方）、
  事实锚点、披露校验、审批清单，带版本号与锁定状态。
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "202612220074"
down_revision: str | None = "202612220073"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "trend_content_briefs",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=True),
        sa.Column("profile_id", sa.Uuid(), nullable=True),
        sa.Column("primary_item_id", sa.Uuid(), nullable=True),
        sa.Column("hashtag_ids", sa.JSON(), nullable=False),
        sa.Column(
            "country_code",
            sa.String(length=20),
            nullable=False,
            server_default="Global",
        ),
        sa.Column("locale", sa.String(length=20), nullable=True),
        sa.Column("applicable_categories", sa.JSON(), nullable=False),
        sa.Column("marketing_channels", sa.JSON(), nullable=False),
        sa.Column("voc_record_ids", sa.JSON(), nullable=False),
        sa.Column("viral_cluster_id", sa.String(length=40), nullable=True),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("trend_signal_summary", sa.Text(), nullable=True),
        sa.Column("hook_three_seconds", sa.Text(), nullable=True),
        sa.Column("identity_division", sa.Text(), nullable=True),
        sa.Column("compliance_redlines", sa.JSON(), nullable=False),
        sa.Column("recommended_format", sa.String(length=120), nullable=True),
        sa.Column("evidence_grade", sa.String(length=80), nullable=True),
        sa.Column("counterevidence_note", sa.Text(), nullable=True),
        sa.Column(
            "status",
            sa.String(length=30),
            nullable=False,
            server_default="draft",
        ),
        sa.Column("rejection_reason", sa.Text(), nullable=True),
        sa.Column("approval_note", sa.Text(), nullable=True),
        sa.Column("decided_by", sa.String(length=120), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"]),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"]),
        sa.ForeignKeyConstraint(["profile_id"], ["topic_radar_profiles.id"]),
        sa.ForeignKeyConstraint(["primary_item_id"], ["topic_radar_items.id"]),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_trend_content_briefs_workspace_status",
        "trend_content_briefs",
        ["workspace_id", "status"],
    )
    op.create_index(
        "ix_trend_content_briefs_workspace_profile",
        "trend_content_briefs",
        ["workspace_id", "profile_id"],
    )
    op.create_index(
        "ix_trend_content_briefs_workspace_item",
        "trend_content_briefs",
        ["workspace_id", "primary_item_id"],
    )

    op.create_table(
        "trend_identity_drafts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("brief_id", sa.Uuid(), nullable=False),
        sa.Column("profile_id", sa.Uuid(), nullable=True),
        sa.Column(
            "country_code",
            sa.String(length=20),
            nullable=False,
            server_default="Global",
        ),
        sa.Column(
            "locale",
            sa.String(length=20),
            nullable=False,
            server_default="Global",
        ),
        sa.Column("embedded_hashtags", sa.JSON(), nullable=False),
        sa.Column("koc_script", sa.JSON(), nullable=False),
        sa.Column("official_script", sa.JSON(), nullable=False),
        sa.Column("fact_anchors", sa.JSON(), nullable=False),
        sa.Column("disclosure_checks", sa.JSON(), nullable=False),
        sa.Column("approval_checklist", sa.JSON(), nullable=False),
        sa.Column(
            "status",
            sa.String(length=24),
            nullable=False,
            server_default="pending_signoff",
        ),
        sa.Column(
            "version",
            sa.Integer(),
            nullable=False,
            server_default="1",
        ),
        sa.Column("locked_by", sa.String(length=120), nullable=True),
        sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "generation_mode",
            sa.String(length=40),
            nullable=False,
            server_default="deterministic_template",
        ),
        sa.Column("generation_meta", sa.JSON(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"]),
        sa.ForeignKeyConstraint(
            ["brief_id"], ["trend_content_briefs.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["profile_id"], ["topic_radar_profiles.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_trend_identity_drafts_workspace_brief",
        "trend_identity_drafts",
        ["workspace_id", "brief_id"],
    )
    op.create_index(
        "ix_trend_identity_drafts_workspace_status",
        "trend_identity_drafts",
        ["workspace_id", "status"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_trend_identity_drafts_workspace_status",
        table_name="trend_identity_drafts",
    )
    op.drop_index(
        "ix_trend_identity_drafts_workspace_brief",
        table_name="trend_identity_drafts",
    )
    op.drop_table("trend_identity_drafts")

    op.drop_index(
        "ix_trend_content_briefs_workspace_item",
        table_name="trend_content_briefs",
    )
    op.drop_index(
        "ix_trend_content_briefs_workspace_profile",
        table_name="trend_content_briefs",
    )
    op.drop_index(
        "ix_trend_content_briefs_workspace_status",
        table_name="trend_content_briefs",
    )
    op.drop_table("trend_content_briefs")
