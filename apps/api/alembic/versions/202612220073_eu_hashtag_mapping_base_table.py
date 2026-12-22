"""Extend topic radar tables for 15-column EU Hashtag map base table.

Revision ID: 202612220073
Revises: 202612220072
Create Date: 2026-12-22

说明：
- 为 ``topic_radar_items`` 增量补齐《欧洲社媒 Hashtag 地图及使用指南》15 列业务治理字段：
  ``meaning_zh`` / ``heat_trend`` / ``country_code`` / ``stat_caliber`` / ``tag_type`` /
  ``applicable_categories`` / ``target_audiences`` / ``relevance_level`` /
  ``usage_priority`` / ``marketing_channels`` / ``owner_name`` / ``previous_primary_volume``。
- 为 ``topic_radar_profiles`` 增量补齐国家、细分品类与产品属性字段。
- 所有新增字段设置安全默认值或允许可空，旧版调用方 100% 向后兼容。
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "202612220073"
down_revision: str | None = "202612220072"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # 1. 扩展 topic_radar_items（15 列标准底表业务治理字段）
    op.add_column(
        "topic_radar_items",
        sa.Column("meaning_zh", sa.String(length=500), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "heat_trend",
            sa.String(length=20),
            nullable=False,
            server_default="待观察",
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("country_code", sa.String(length=20), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("stat_caliber", sa.String(length=30), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("tag_type", sa.String(length=40), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "applicable_categories",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[]'"),
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "target_audiences",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[]'"),
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "relevance_level",
            sa.String(length=20),
            nullable=False,
            server_default="中",
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "usage_priority",
            sa.String(length=20),
            nullable=False,
            server_default="P3观察研究",
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "marketing_channels",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[]'"),
        ),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("owner_name", sa.String(length=100), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("previous_primary_volume", sa.BigInteger(), nullable=True),
    )

    # 2. 安全回填存量行的 country_code / tag_type / stat_caliber
    op.execute(
        sa.text(
            """
            UPDATE topic_radar_items
            SET country_code = CASE
                WHEN locale IN ('de-DE', 'DE-de') THEN 'DE'
                WHEN locale IN ('fr-FR', 'FR-fr') THEN 'FR'
                WHEN locale IN ('en-GB', 'UK-en') THEN 'UK'
                WHEN locale IN ('it-IT', 'IT-it') THEN 'IT'
                WHEN locale IN ('es-ES', 'ES-es') THEN 'ES'
                WHEN locale IN ('pl-PL', 'PL-pl') THEN 'PL'
                WHEN locale IN ('nl-NL', 'NL-nl') THEN 'NL'
                ELSE 'Global'
            END
            WHERE country_code IS NULL
            """
        )
    )
    op.execute(
        sa.text(
            """
            UPDATE topic_radar_items
            SET tag_type = CASE
                WHEN word_type = 'product' THEN '产品词'
                WHEN word_type = 'category' THEN '品类词'
                WHEN word_type = 'audience' THEN '人群标签'
                WHEN word_type = 'pain_point' THEN '用户需求词'
                WHEN word_type = 'scenario' THEN '使用场景词'
                WHEN word_type = 'selling_point' THEN '功能卖点词'
                ELSE '产品词'
            END
            WHERE tag_type IS NULL
            """
        )
    )
    op.execute(
        sa.text(
            """
            UPDATE topic_radar_items
            SET stat_caliber = CASE
                WHEN platform = 'instagram' THEN '帖子量'
                WHEN platform IN ('youtube', 'tiktok') THEN '浏览量'
                ELSE '其他'
            END
            WHERE stat_caliber IS NULL
            """
        )
    )

    op.create_index(
        "ix_topic_radar_items_country_priority",
        "topic_radar_items",
        ["workspace_id", "country_code", "usage_priority"],
    )
    op.create_index(
        "ix_topic_radar_items_tag_type",
        "topic_radar_items",
        ["workspace_id", "tag_type"],
    )

    # 3. 扩展 topic_radar_profiles（国家、细分品类、产品属性）
    op.add_column(
        "topic_radar_profiles",
        sa.Column("country_code", sa.String(length=20), nullable=True),
    )
    op.add_column(
        "topic_radar_profiles",
        sa.Column("sub_category", sa.String(length=100), nullable=True),
    )
    op.add_column(
        "topic_radar_profiles",
        sa.Column(
            "product_attributes",
            sa.JSON(),
            nullable=False,
            server_default=sa.text("'[]'"),
        ),
    )
    op.execute(
        sa.text(
            """
            UPDATE topic_radar_profiles
            SET country_code = CASE
                WHEN target_locale IN ('de-DE', 'DE-de') THEN 'DE'
                WHEN target_locale IN ('fr-FR', 'FR-fr') THEN 'FR'
                WHEN target_locale IN ('en-GB', 'UK-en') THEN 'UK'
                WHEN target_locale IN ('it-IT', 'IT-it') THEN 'IT'
                WHEN target_locale IN ('es-ES', 'ES-es') THEN 'ES'
                WHEN target_locale IN ('pl-PL', 'PL-pl') THEN 'PL'
                WHEN target_locale IN ('nl-NL', 'NL-nl') THEN 'NL'
                ELSE 'Global'
            END
            WHERE country_code IS NULL
            """
        )
    )


def downgrade() -> None:
    op.drop_column("topic_radar_profiles", "product_attributes")
    op.drop_column("topic_radar_profiles", "sub_category")
    op.drop_column("topic_radar_profiles", "country_code")

    op.drop_index(
        "ix_topic_radar_items_tag_type", table_name="topic_radar_items"
    )
    op.drop_index(
        "ix_topic_radar_items_country_priority", table_name="topic_radar_items"
    )

    op.drop_column("topic_radar_items", "previous_primary_volume")
    op.drop_column("topic_radar_items", "owner_name")
    op.drop_column("topic_radar_items", "marketing_channels")
    op.drop_column("topic_radar_items", "usage_priority")
    op.drop_column("topic_radar_items", "relevance_level")
    op.drop_column("topic_radar_items", "target_audiences")
    op.drop_column("topic_radar_items", "applicable_categories")
    op.drop_column("topic_radar_items", "tag_type")
    op.drop_column("topic_radar_items", "stat_caliber")
    op.drop_column("topic_radar_items", "country_code")
    op.drop_column("topic_radar_items", "heat_trend")
    op.drop_column("topic_radar_items", "meaning_zh")
