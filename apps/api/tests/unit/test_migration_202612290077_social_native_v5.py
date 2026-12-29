from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any, Protocol, cast

import pytest
import sqlalchemy as sa

from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.topic_radar_constants import (
    DISCOVERY_TRACKS,
    FRENCH_16_SHEET_FALLBACK_MAP,
    LEGACY_076_PRODUCT_LINES_MAP,
    PASSTHROUGH_BUSINESS_LINES,
    PRODUCT_LINE_SUBCATEGORIES,
    PRODUCT_LINE_TREE,
    PRODUCT_LINE_TREE_V5,
    PRODUCT_LINES,
    PRODUCT_LINES_MAP,
    SCENE_TAGS,
    SOCIAL_WORD_CATEGORY_MAP,
    STANDARD_SUBCATEGORIES_V5,
    V5_ADDED_SUBCATEGORIES,
    normalize_product_line,
    normalize_scene_tag,
    normalize_seo_word_type,
    normalize_social_word_category,
    split_product_line_and_category,
)

MIGRATION_PATH = (
    Path(__file__).parents[2]
    / "alembic"
    / "versions"
    / "202612290077_social_native_v5_scenes_and_tracks.py"
)


class RecordingOp:
    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[object, ...], dict[str, object]]] = []

    def add_column(self, *args: object, **kwargs: object) -> None:
        self.calls.append(("add_column", args, kwargs))

    def drop_column(self, *args: object, **kwargs: object) -> None:
        self.calls.append(("drop_column", args, kwargs))


class MigrationModule(Protocol):
    revision: str
    down_revision: str | None
    op: object

    def upgrade(self) -> None: ...

    def downgrade(self) -> None: ...


def _load_migration() -> MigrationModule:
    spec = importlib.util.spec_from_file_location("social_native_v5", MIGRATION_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return cast(MigrationModule, module)


def test_revision_077_chains_linearly_from_076() -> None:
    module = _load_migration()
    assert module.revision == "202612290077"
    assert module.down_revision == "202612240076"


def test_upgrade_adds_exact_six_v5_columns_matching_model() -> None:
    module = _load_migration()
    recorder = RecordingOp()
    module.op = recorder

    module.upgrade()

    assert [name for name, _, _ in recorder.calls] == ["add_column"] * 6
    assert [args[0] for _, args, _ in recorder.calls] == ["topic_radar_items"] * 6

    added = {
        cast(sa.Column[Any], args[1]).name: cast(sa.Column[Any], args[1])
        for _, args, _ in recorder.calls
    }
    expected_names = [
        "scene_tag",
        "discovery_track",
        "source_search_keyword",
        "source_video_count",
        "reference_market",
        "needs_market_variant",
    ]
    assert list(added.keys()) == expected_names

    assert isinstance(added["scene_tag"].type, sa.String)
    assert added["scene_tag"].type.length == 120
    assert added["scene_tag"].nullable is True
    assert added["scene_tag"].server_default is None

    assert isinstance(added["discovery_track"].type, sa.String)
    assert added["discovery_track"].type.length == 40
    assert added["discovery_track"].nullable is False
    assert isinstance(added["discovery_track"].server_default, sa.DefaultClause)
    assert added["discovery_track"].server_default.arg == "business_seed"

    assert isinstance(added["source_search_keyword"].type, sa.String)
    assert added["source_search_keyword"].type.length == 300
    assert added["source_search_keyword"].nullable is True
    assert added["source_search_keyword"].server_default is None

    assert isinstance(added["source_video_count"].type, sa.Integer)
    assert added["source_video_count"].nullable is False
    assert isinstance(added["source_video_count"].server_default, sa.DefaultClause)
    assert str(added["source_video_count"].server_default.arg) == "0"

    assert isinstance(added["reference_market"].type, sa.String)
    assert added["reference_market"].type.length == 20
    assert added["reference_market"].nullable is True
    assert added["reference_market"].server_default is None

    assert isinstance(added["needs_market_variant"].type, sa.Boolean)
    assert added["needs_market_variant"].nullable is False
    assert isinstance(added["needs_market_variant"].server_default, sa.DefaultClause)
    assert str(added["needs_market_variant"].server_default.arg) == "false"

    table_cols = TopicRadarItem.__table__.c
    for col_name, col in added.items():
        model_col = table_cols[col_name]
        assert model_col.nullable == col.nullable
        assert type(model_col.type) is type(col.type)


def test_downgrade_drops_six_columns_in_reverse_order() -> None:
    module = _load_migration()
    recorder = RecordingOp()
    module.op = recorder

    module.downgrade()

    assert [name for name, _, _ in recorder.calls] == ["drop_column"] * 6
    assert [args[0] for _, args, _ in recorder.calls] == ["topic_radar_items"] * 6
    assert [args[1] for _, args, _ in recorder.calls] == [
        "needs_market_variant",
        "reference_market",
        "source_video_count",
        "source_search_keyword",
        "discovery_track",
        "scene_tag",
    ]


def test_v5_product_lines_and_subcategories_preserve_baseline() -> None:
    assert len(PRODUCT_LINES) == 5
    assert len(PRODUCT_LINE_SUBCATEGORIES) == 15
    assert len(V5_ADDED_SUBCATEGORIES) == 6
    assert len(STANDARD_SUBCATEGORIES_V5) == 21
    assert set(PRODUCT_LINE_SUBCATEGORIES) < set(STANDARD_SUBCATEGORIES_V5)
    assert set(V5_ADDED_SUBCATEGORIES) < set(STANDARD_SUBCATEGORIES_V5)

    baseline_tree_cats = [
        cat["value"] for line in PRODUCT_LINE_TREE for cat in line["categories"]
    ]
    assert len(baseline_tree_cats) == 15

    v5_tree_cats = [
        cat["value"] for line in PRODUCT_LINE_TREE_V5 for cat in line["categories"]
    ]
    assert len(v5_tree_cats) == 21
    assert set(v5_tree_cats) == set(STANDARD_SUBCATEGORIES_V5)
    assert [line["value"] for line in PRODUCT_LINE_TREE_V5] == list(PRODUCT_LINES)

    assert len(LEGACY_076_PRODUCT_LINES_MAP) == 38
    assert LEGACY_076_PRODUCT_LINES_MAP.items() <= PRODUCT_LINES_MAP.items()
    assert normalize_product_line("家居") == "家纺与出行(P1)"
    assert normalize_product_line("出行") == "家纺与出行(P1)"
    assert PASSTHROUGH_BUSINESS_LINES == ("家居", "跨品线")


def test_v5_scene_tags_discovery_tracks_and_french_sheets() -> None:
    assert len(SCENE_TAGS) == 13
    assert normalize_scene_tag("Working Moms人群") == "Working Moms"
    assert normalize_scene_tag("职场妈妈") == "Working Moms"
    assert normalize_scene_tag("unknown-scene") is None

    assert DISCOVERY_TRACKS == (
        "business_seed",
        "tk_category_2y_top_videos",
        "ig_post_expansion",
        "yt_video_expansion",
        "tt_keyword_expansion",
        "cross_market_variant",
        "offline_seed",
    )

    canonical_16 = {
        "吸奶器",
        "暖奶器",
        "奶瓶清洗机",
        "冻奶壶与储奶",
        "婴儿监视器",
        "白噪音",
        "吸鼻器",
        "体温贴与体温计",
        "哺乳内衣",
        "家纺与孕产织物",
        "推车",
        "婴儿背带",
        "摇椅与安抚椅",
        "餐椅",
        "尿布桶与换尿布",
        "Working Moms",
    }
    assert canonical_16 <= set(FRENCH_16_SHEET_FALLBACK_MAP.keys())


@pytest.mark.parametrize(
    ("raw_value", "sheet_name", "expected"),
    [
        ("家居 / 尿布桶", None, ("家居", "家纺与出行(P1)", "尿布桶与换尿布", None)),
        ("家居 / 摇椅", None, ("家居", "家纺与出行(P1)", "摇椅与安抚椅", None)),
        ("跨品线 / 职场妈妈", None, ("跨品线", "", "", "Working Moms")),
        ("", "Working Moms", ("跨品线", "", "", "Working Moms")),
        ("", "Working Moms人群", ("跨品线", "", "", "Working Moms")),
        ("吸奶器", None, ("吸奶器(P0)", "吸奶器(P0)", "吸奶器", None)),
        ("喂养 / 母乳储存", None, ("喂养(P0)", "喂养(P0)", "冻奶壶与储奶", None)),
        ("喂养 / 餐椅", None, ("喂养(P0)", "喂养(P0)", "餐椅", None)),
        ("婴幼儿 / 体温贴", None, ("婴幼儿(P0)", "婴幼儿(P0)", "体温贴与体温计", None)),
        ("服纺 / 家纺", None, ("服纺(P1)", "服纺(P1)", "家纺与孕产织物", None)),
        ("出行 / 推车", None, ("家纺与出行(P1)", "家纺与出行(P1)", "婴儿推车", None)),
        ("出行 / 背带", None, ("家纺与出行(P1)", "家纺与出行(P1)", "婴儿背带", None)),
    ],
)
def test_split_product_line_and_category(
    raw_value: str,
    sheet_name: str | None,
    expected: tuple[str, str, str, str | None],
) -> None:
    assert split_product_line_and_category(raw_value, sheet_name) == expected


def test_normalize_social_word_category_and_seo_word_type() -> None:
    assert SOCIAL_WORD_CATEGORY_MAP["关联品类词"] == ("品类词", "category")
    assert SOCIAL_WORD_CATEGORY_MAP["内容词"] == ("热点趋势词", "scenario")
    assert normalize_social_word_category("关联品类词") == (
        "关联品类词",
        "品类词",
        "category",
    )
    assert normalize_social_word_category("内容词") == (
        "内容词",
        "热点趋势词",
        "scenario",
    )
    assert normalize_seo_word_type("关联品类词") == "品类词"
    assert normalize_seo_word_type("内容词") == "热点趋势词"
