"""Expose per-item top_n configuration on topic radar items.

Revision ID: 202612220072
Revises: 202611010071
Create Date: 2026-12-22

说明：

- 复用 Yew 的条目级 ``top_n`` 可观测性：条目响应与导出均可直接看到
  最近一次提交该词条时生效的 Top N 保留配置；
- 既有数据回填默认值 ``20``，与 ``DEFAULT_TOP_N`` 保持一致。
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "202612220072"
down_revision: str | None = "202611010071"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "topic_radar_items",
        sa.Column(
            "top_n",
            sa.Integer(),
            nullable=False,
            server_default="20",
        ),
    )


def downgrade() -> None:
    op.drop_column("topic_radar_items", "top_n")
