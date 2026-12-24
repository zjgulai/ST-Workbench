"""Add SEO mapping and product lines to topic radar.

Revision ID: 202612240076
Revises: 202612230075
Create Date: 2026-12-24

说明：
- 为 ``topic_radar_items`` 扩展 4 个 SEO 业务治理字段：
  ``product_line``、``sub_scenario``、``english_ref``、``seo_seed_keyword``。
- 升级逻辑：仅根据 ``applicable_categories`` 的规范别名映射，为已知品类回填
  对应品线；未知、空、非数组或无法解析的分类保持 NULL，不做默认品线兜底，
  避免把未识别数据静默计入 ``吸奶器(P0)`` 从而污染五品线统计。
- 新增列均为可空且不设置 server_default，与模型的可空语义一致。
"""

from __future__ import annotations

import json
from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "202612240076"
down_revision: str | None = "202612230075"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# category（含短名与带前缀别名）-> 品线标准值。
# 与 topic_radar_constants.PRODUCT_LINES_MAP 保持同一事实源；迁移内固化副本，
# 避免未来业务常量变化反向改写历史迁移行为。
_CATEGORY_TO_PRODUCT_LINE: dict[str, str] = {
    "吸奶器": "吸奶器(P0)",
    "吸奶器-吸奶器": "吸奶器(P0)",
    "乳房按摩仪": "吸奶器(P0)",
    "吸奶器-乳房按摩": "吸奶器(P0)",
    "乳房按摩": "吸奶器(P0)",
    "奶瓶清洗机": "喂养(P0)",
    "喂养-奶瓶清洗机": "喂养(P0)",
    "清洗机": "喂养(P0)",
    "奶瓶消毒机": "喂养(P0)",
    "喂养-奶瓶消毒机": "喂养(P0)",
    "消毒机": "喂养(P0)",
    "暖奶器": "喂养(P0)",
    "喂养-暖奶器": "喂养(P0)",
    "婴儿监视器": "婴幼儿(P0)",
    "婴幼儿-婴儿监视器": "婴幼儿(P0)",
    "监视器": "婴幼儿(P0)",
    "白噪音机": "婴幼儿(P0)",
    "婴幼儿-白噪音": "婴幼儿(P0)",
    "白噪音": "婴幼儿(P0)",
    "吸鼻器": "婴幼儿(P0)",
    "婴幼儿-吸鼻器": "婴幼儿(P0)",
    "哺乳内衣": "服纺(P1)",
    "服纺-哺乳内衣": "服纺(P1)",
    "吸奶器内衣": "服纺(P1)",
    "服纺-吸奶器内衣": "服纺(P1)",
    "托腹带": "服纺(P1)",
    "服纺-托腹带": "服纺(P1)",
    "瑜伽球": "服纺(P1)",
    "服纺-瑜伽球": "服纺(P1)",
    "婴儿背带": "家纺与出行(P1)",
    "家纺-婴儿背带": "家纺与出行(P1)",
    "家纺与出行-婴儿背带": "家纺与出行(P1)",
    "背带": "家纺与出行(P1)",
    "孕妇枕": "家纺与出行(P1)",
    "家纺与出行-孕妇枕": "家纺与出行(P1)",
    "婴儿推车": "家纺与出行(P1)",
    "家纺与出行-婴儿推车": "家纺与出行(P1)",
    "推车": "家纺与出行(P1)",
}


def _resolve_product_line(categories_raw: object) -> str | None:
    """从 applicable_categories 的 JSON 存量值解析已知品线；无法确认时返回 None。"""
    if isinstance(categories_raw, (list, tuple)):
        categories = list(categories_raw)
    elif isinstance(categories_raw, str):
        text = categories_raw.strip()
        if not text or text in {"[]", "null", "NULL"}:
            return None
        try:
            parsed = json.loads(text)
        except (TypeError, ValueError, json.JSONDecodeError):
            return None
        if not isinstance(parsed, list):
            return None
        categories = parsed
    else:
        return None
    for entry in categories:
        if not isinstance(entry, str):
            continue
        line = _CATEGORY_TO_PRODUCT_LINE.get(entry.strip())
        if line is not None:
            return line
    return None


def upgrade() -> None:
    op.add_column(
        "topic_radar_items",
        sa.Column("product_line", sa.String(length=40), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("sub_scenario", sa.String(length=120), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("english_ref", sa.String(length=300), nullable=True),
    )
    op.add_column(
        "topic_radar_items",
        sa.Column("seo_seed_keyword", sa.String(length=300), nullable=True),
    )

    conn = op.get_bind()
    rows = conn.execute(
        sa.text("SELECT id, applicable_categories FROM topic_radar_items")
    ).fetchall()
    for row_id, categories_raw in rows:
        product_line = _resolve_product_line(categories_raw)
        if product_line is None:
            # 未识别/空品类保持 NULL，不制造默认品线归属。
            continue
        conn.execute(
            sa.text(
                "UPDATE topic_radar_items SET product_line = :line WHERE id = :row_id"
            ).bindparams(line=product_line, row_id=row_id)
        )


def downgrade() -> None:
    op.drop_column("topic_radar_items", "seo_seed_keyword")
    op.drop_column("topic_radar_items", "english_ref")
    op.drop_column("topic_radar_items", "sub_scenario")
    op.drop_column("topic_radar_items", "product_line")
