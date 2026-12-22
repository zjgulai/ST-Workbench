"""Create Europe multilingual topic radar tables.

Revision ID: 202611010071
Revises: 202610310070
Create Date: 2026-12-21

说明：

- ``topic_radar_profiles``：欧洲产品档案与原生语种词素维度。
- ``topic_radar_items``：跨 IG / YouTube / TikTok 聚合去重后的话题清单，
  含三平台主/辅声量口径、热度评分、每日更新调度与 Run/RawRecord 溯源。
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "202611010071"
down_revision: str | None = "202610310070"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "topic_radar_profiles",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("target_locale", sa.String(length=20), nullable=False),
        sa.Column("category_line", sa.String(length=40), nullable=False),
        sa.Column("product_name", sa.String(length=200), nullable=False),
        sa.Column("audience", sa.JSON(), nullable=False),
        sa.Column("pain_points", sa.JSON(), nullable=False),
        sa.Column("scenarios", sa.JSON(), nullable=False),
        sa.Column("selling_points", sa.JSON(), nullable=False),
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
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_topic_radar_profiles_workspace_locale",
        "topic_radar_profiles",
        ["workspace_id", "target_locale"],
    )

    op.create_table(
        "topic_radar_items",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("profile_id", sa.Uuid(), nullable=True),
        sa.Column("platform", sa.String(length=20), nullable=False),
        sa.Column("locale", sa.String(length=20), nullable=False),
        sa.Column("category_line", sa.String(length=40), nullable=False),
        sa.Column("word_type", sa.String(length=40), nullable=False),
        sa.Column("keyword", sa.String(length=300), nullable=False),
        sa.Column("normalized_key", sa.String(length=300), nullable=False),
        sa.Column("seed_keyword", sa.String(length=300), nullable=False),
        sa.Column("source_type", sa.String(length=30), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("auto_update_enabled", sa.Boolean(), nullable=False),
        sa.Column("primary_volume", sa.BigInteger(), nullable=False),
        sa.Column("primary_unit", sa.String(length=30), nullable=False),
        sa.Column("secondary_volume", sa.BigInteger(), nullable=False),
        sa.Column("secondary_unit", sa.String(length=30), nullable=False),
        sa.Column("heat_score", sa.Float(), nullable=False),
        sa.Column("heat_delta", sa.Float(), nullable=True),
        sa.Column("raw_metrics", sa.JSON(), nullable=False),
        sa.Column("last_task_run_id", sa.Uuid(), nullable=True),
        sa.Column("last_raw_record_id", sa.Uuid(), nullable=True),
        sa.Column("last_collected_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("next_scheduled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_collection_status", sa.String(length=20), nullable=True),
        sa.Column("collection_revision", sa.Integer(), nullable=False),
        sa.Column("query_max_results", sa.Integer(), nullable=False),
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
        sa.ForeignKeyConstraint(["profile_id"], ["topic_radar_profiles.id"]),
        sa.ForeignKeyConstraint(["last_task_run_id"], ["task_runs.id"]),
        sa.ForeignKeyConstraint(["last_raw_record_id"], ["raw_records.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "workspace_id",
            "platform",
            "locale",
            "normalized_key",
            name="uq_topic_radar_items_key",
        ),
    )
    op.create_index(
        "ix_topic_radar_items_workspace_filters",
        "topic_radar_items",
        ["workspace_id", "locale", "platform", "status"],
    )
    op.create_index(
        "ix_topic_radar_items_auto_update",
        "topic_radar_items",
        ["workspace_id", "auto_update_enabled", "next_scheduled_at"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_topic_radar_items_auto_update", table_name="topic_radar_items"
    )
    op.drop_index(
        "ix_topic_radar_items_workspace_filters", table_name="topic_radar_items"
    )
    op.drop_table("topic_radar_items")
    op.drop_index(
        "ix_topic_radar_profiles_workspace_locale",
        table_name="topic_radar_profiles",
    )
    op.drop_table("topic_radar_profiles")
