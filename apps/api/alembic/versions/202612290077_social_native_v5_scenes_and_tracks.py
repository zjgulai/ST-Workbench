"""Add social native v5 scene and discovery track columns to topic radar.

Revision ID: 202612290077
Revises: 202612240076
Create Date: 2026-12-29

说明：
- 为 ``topic_radar_items`` 增加 6 个向后兼容的 v5 社媒原生扩展列：
  ``scene_tag``、``discovery_track``、``source_search_keyword``、
  ``source_video_count``、``reference_market``、``needs_market_variant``。
- 所有非空列均设置与模型一致、同时兼容 PostgreSQL 与 SQLite 的 ``server_default``：
  ``discovery_track='business_seed'``、``source_video_count=0``、
  ``needs_market_variant=false``。
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "202612290077"
down_revision: str | None = "202612240076"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "topic_radar_items",
        sa.Column("scene_tag", sa.String(length=120), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "discovery_track",
            sa.String(length=40),
            server_default="business_seed",
            nullable=False,
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("source_search_keyword", sa.String(length=300), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "source_video_count",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("reference_market", sa.String(length=20), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "needs_market_variant",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("topic_radar_items", "needs_market_variant")
    op.drop_column("topic_radar_items", "reference_market")
    op.drop_column("topic_radar_items", "source_video_count")
    op.drop_column("topic_radar_items", "source_search_keyword")
    op.drop_column("topic_radar_items", "discovery_track")
    op.drop_column("topic_radar_items", "scene_tag")
