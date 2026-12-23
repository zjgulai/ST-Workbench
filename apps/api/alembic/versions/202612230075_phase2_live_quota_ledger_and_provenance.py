"""Add live provider quota ledger and topic radar provenance columns.

Revision ID: 202612230075
Revises: 202612220074
Create Date: 2026-12-23

说明：

- ``trend_provider_usage_ledger``：记录每次实网外部调用（TikHub / Exa / Monid）
  的操作、平台、端点、UTC 日期、HTTP 状态、成本、延迟与错误码，作为日配额与
  美元预算硬熔断的唯一持久账本。
- ``topic_radar_items`` 扩展三个带安全默认值的实网溯源字段：
  ``data_origin``（默认 ``offline_fixture``）、``volume_caliber_note``、
  ``sample_posts``（默认空数组），保证存量数据 100% 向后兼容。
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "202612230075"
down_revision: str | None = "202612220074"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "trend_provider_usage_ledger",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("provider", sa.String(length=30), nullable=False),
        sa.Column("operation", sa.String(length=80), nullable=False),
        sa.Column("platform", sa.String(length=30), nullable=True),
        sa.Column("endpoint", sa.String(length=300), nullable=False),
        sa.Column("usage_date", sa.Date(), nullable=False),
        sa.Column("http_status", sa.Integer(), nullable=True),
        sa.Column(
            "succeeded",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "cost_usd",
            sa.Float(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column("latency_ms", sa.Integer(), nullable=True),
        sa.Column("error_code", sa.String(length=100), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["workspace_id"], ["workspaces.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_trend_provider_usage_ledger_date_provider",
        "trend_provider_usage_ledger",
        ["usage_date", "provider"],
    )
    op.create_index(
        "ix_trend_provider_usage_ledger_workspace_provider_date",
        "trend_provider_usage_ledger",
        ["workspace_id", "provider", "usage_date"],
    )

    op.add_column(
        "topic_radar_items",
        sa.Column(
            "data_origin",
            sa.String(length=30),
            nullable=False,
            server_default="offline_fixture",
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "volume_caliber_note",
            sa.String(length=500),
            nullable=True,
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "sample_posts",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[]'"),
        ),
    )


def downgrade() -> None:
    op.drop_column("topic_radar_items", "sample_posts")
    op.drop_column("topic_radar_items", "volume_caliber_note")
    op.drop_column("topic_radar_items", "data_origin")

    op.drop_index(
        "ix_trend_provider_usage_ledger_workspace_provider_date",
        table_name="trend_provider_usage_ledger",
    )
    op.drop_index(
        "ix_trend_provider_usage_ledger_date_provider",
        table_name="trend_provider_usage_ledger",
    )
    op.drop_table("trend_provider_usage_ledger")
