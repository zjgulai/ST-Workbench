"""Wave 3 欧洲多语种 15 列 Hashtag 地图单元测试。

覆盖：
- 15 列标准枚举与向后兼容映射；
- 波兰语 / 德语 / 法语 NFC 保真；
- 15 列 Excel/CSV 导出（含 D/E/F/G/H/K/L 下拉校验）与导入解析；
- 4 大分析聚合数据集（不跨口径混加帖子量与浏览量）。
"""

from __future__ import annotations

import io
import unicodedata
import uuid
from datetime import UTC, datetime

import pytest
from openpyxl import load_workbook  # type: ignore[import-untyped]

from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.services.topic_radar_analytics import build_analytics_summary
from data_intelligence_hub.services.topic_radar_excel import (
    build_standard_csv,
    build_standard_xlsx,
    clean_example_prefix_text,
    parse_import_csv,
    parse_import_xlsx,
)
from data_intelligence_hub.services.topic_radar_metrics import (
    derive_heat_trend,
    format_hashtag_display,
    normalize_topic_key,
    percentile,
    split_multi_value,
)
from data_intelligence_hub.topic_radar_constants import (
    COUNTRY_CODES,
    EXCEL_DROPDOWN_ENUMS,
    HEAT_TRENDS,
    MARKETING_CHANNELS,
    RELEVANCE_LEVELS,
    STANDARD_EXCEL_COLUMNS,
    STANDARD_EXCEL_SHEET_NAME,
    STAT_CALIBERS,
    TAG_TYPES,
    USAGE_PRIORITIES,
    normalize_country_code,
    normalize_locale,
    normalize_platform,
    normalize_tag_type,
)


def _make_item(
    *,
    keyword: str,
    platform: str = "instagram",
    locale: str = "de-DE",
    country_code: str = "DE",
    stat_caliber: str = "帖子量",
    tag_type: str = "产品词",
    priority: str = "P0必须使用",
    primary_volume: int = 1200,
    last_collected_at: datetime | None = None,
    auto_update_enabled: bool = True,
    status: str = "monitored",
    applicable_categories: list[str] | None = None,
    marketing_channels: list[str] | None = None,
    meaning_zh: str | None = None,
    heat_trend: str = "稳定上升",
    owner_name: str | None = None,
) -> TopicRadarItem:
    return TopicRadarItem(
        id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        profile_id=None,
        platform=platform,
        locale=locale,
        category_line="mother_baby",
        word_type="product",
        keyword=keyword,
        normalized_key=normalize_topic_key(keyword),
        seed_keyword=keyword,
        source_type="direct_input",
        status=status,
        auto_update_enabled=auto_update_enabled,
        primary_volume=primary_volume,
        primary_unit="posts",
        secondary_volume=300,
        secondary_unit="interactions",
        heat_score=50.0,
        heat_delta=1.0,
        raw_metrics={"post_count": primary_volume},
        last_collected_at=last_collected_at,
        next_scheduled_at=None,
        last_collection_status="success",
        collection_revision=0,
        query_max_results=8,
        top_n=20,
        meaning_zh=meaning_zh,
        heat_trend=heat_trend,
        country_code=country_code,
        stat_caliber=stat_caliber,
        tag_type=tag_type,
        applicable_categories=applicable_categories or [],
        target_audiences=["哺乳期妈妈"],
        relevance_level="高",
        usage_priority=priority,
        marketing_channels=marketing_channels or [],
        owner_name=owner_name,
        previous_primary_volume=None,
    )


def test_standard_enums_and_normalizers() -> None:
    assert len(STANDARD_EXCEL_COLUMNS) == 15
    assert STANDARD_EXCEL_COLUMNS[0] == "Hashtag"
    assert STANDARD_EXCEL_COLUMNS[-1] == "负责人"
    assert HEAT_TRENDS == ("快速上升", "稳定上升", "稳定", "下降", "待观察")
    assert STAT_CALIBERS == ("帖子量", "视频量", "浏览量", "其他", "不可获取")
    assert len(TAG_TYPES) == 11
    assert RELEVANCE_LEVELS == ("高", "中", "低")
    assert USAGE_PRIORITIES == (
        "P0必须使用",
        "P1重点推荐",
        "P2灵活选用",
        "P3观察研究",
        "不建议使用",
    )
    assert MARKETING_CHANNELS == (
        "红人营销",
        "UGC",
        "官方社媒",
        "Campaign",
        "社媒广告",
        "PR传播",
    )
    assert COUNTRY_CODES == ("UK", "FR", "DE", "IT", "ES", "PL", "Global", "NL")

    # 平台短码与全称互转。
    assert normalize_platform("IG") == "instagram"
    assert normalize_platform("TT") == "tiktok"
    assert normalize_platform("YT") == "youtube"
    assert normalize_platform("FB") == "facebook"
    # 国家与语种映射兼容 NL。
    assert normalize_country_code("gb") == "UK"
    assert normalize_country_code("en-GB") == "UK"
    assert normalize_locale("PL") == "pl-PL"
    assert normalize_locale("de-DE") == "de-DE"
    assert normalize_locale("DE-de") == "DE-de"
    # 旧 word_type 映射到 11 类标签类型。
    assert normalize_tag_type("pain_point") == "用户需求词"
    assert normalize_tag_type("selling_point") == "功能卖点词"


def test_nfc_preserved_for_german_french_polish() -> None:
    german = unicodedata.normalize("NFD", "#Flaschenwärmer")
    french = unicodedata.normalize("NFD", "#MamanAllaitanteÉté")
    polish = "#KarmieniePiersią Łódź żółć"
    assert german != unicodedata.normalize("NFC", german)
    assert normalize_topic_key(german) == "#Flaschenwärmer".lstrip("#").lower()
    assert normalize_topic_key(french) == "mamanallaitanteété"
    assert normalize_topic_key(polish) == "karmieniepiersią łódź żółć"
    assert format_hashtag_display("#MamanAllaitante") == "#MamanAllaitante"
    assert format_hashtag_display("KarmieniePiersią") == "#KarmieniePiersią"


def test_metrics_helpers_heat_trend_and_percentile() -> None:
    assert derive_heat_trend(None, 100) == "待观察"
    assert derive_heat_trend(0, 100) == "待观察"
    assert derive_heat_trend(100, 115) == "快速上升"
    assert derive_heat_trend(100, 104) == "稳定上升"
    assert derive_heat_trend(100, 100) == "稳定"
    assert derive_heat_trend(100, 90) == "下降"
    assert percentile([10, 20, 30, 40], 0.5) == 25.0
    assert percentile([10, 20, 30, 40], 0.75) == 32.5
    assert split_multi_value("吸奶器、暖奶器，推车") == ["吸奶器", "暖奶器", "推车"]
    assert split_multi_value("未标注, UGC | 红人营销") == ["UGC", "红人营销"]
    assert clean_example_prefix_text("【示例】吸奶器") == "吸奶器"


def test_standard_xlsx_export_has_sheet_headers_and_datavalidations() -> None:
    now = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)
    items = [
        _make_item(
            keyword="#Milchpumpe",
            meaning_zh="吸奶器",
            applicable_categories=["吸奶器", "暖奶器"],
            marketing_channels=["红人营销", "UGC"],
            last_collected_at=now,
            owner_name="Mira",
        ),
        _make_item(
            keyword="KarmieniePiersią",
            platform="facebook",
            locale="pl-PL",
            country_code="PL",
            stat_caliber="不可获取",
            priority="P1重点推荐",
            primary_volume=0,
            last_collected_at=None,
            auto_update_enabled=False,
            meaning_zh=None,
            owner_name=None,
        ),
    ]
    raw = build_standard_xlsx(items)
    workbook = load_workbook(io.BytesIO(raw))
    assert STANDARD_EXCEL_SHEET_NAME in workbook.sheetnames
    sheet = workbook[STANDARD_EXCEL_SHEET_NAME]
    headers = [cell.value for cell in sheet[1]]
    assert headers == list(STANDARD_EXCEL_COLUMNS)
    assert sheet.cell(row=2, column=1).value == "#Milchpumpe"
    assert sheet.cell(row=2, column=2).value == "吸奶器"
    assert sheet.cell(row=2, column=9).value == "吸奶器、暖奶器"
    assert sheet.cell(row=2, column=15).value == "Mira"
    # 第二行：空值兜底与不可获取展示，严禁出现 em dash。
    assert sheet.cell(row=3, column=1).value == "#KarmieniePiersią"
    assert sheet.cell(row=3, column=2).value == "未标注"
    assert sheet.cell(row=3, column=3).value == "不可获取"
    assert sheet.cell(row=3, column=6).value == "FB"
    assert sheet.cell(row=3, column=14).value == "待首次刷新"
    assert sheet.cell(row=3, column=15).value == "未指派"

    validations = list(sheet.data_validations.dataValidation)
    assert validations
    sqref_joined = " ".join(str(v.sqref) for v in validations)
    for col in EXCEL_DROPDOWN_ENUMS:
        assert f"{col}2:" in sqref_joined
    formulas = " ".join(str(v.formula1) for v in validations)
    assert "快速上升" in formulas
    assert "P0必须使用" in formulas
    assert "红人营销" not in formulas  # 营销渠道不在下拉校验列中


def test_standard_csv_export_roundtrip_parse() -> None:
    now = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)
    item = _make_item(
        keyword="#Flaschenwärmer",
        meaning_zh="暖奶器",
        applicable_categories=["暖奶器"],
        marketing_channels=["UGC", "社媒广告"],
        last_collected_at=now,
        owner_name="Lena",
    )
    csv_text = build_standard_csv([item])
    parsed = parse_import_csv(csv_text.lstrip("\ufeff").encode("utf-8-sig"))
    assert parsed.file_format == "csv"
    assert len(parsed.rows) == 1
    row = parsed.rows[0]
    assert row["Hashtag"] == "#Flaschenwärmer"
    assert row["标签含义"] == "暖奶器"
    assert row["适用国家"] == "DE"
    assert row["社媒平台"] == "IG"
    assert row["话题量统计口径"] == "帖子量"
    assert row["适用营销渠道"] == "UGC、社媒广告"


def test_parse_import_xlsx_prefers_standard_sheet() -> None:
    workbook = load_workbook(io.BytesIO(build_standard_xlsx([])))
    assert workbook.sheetnames == [STANDARD_EXCEL_SHEET_NAME]
    workbook.create_sheet("说明")
    buffer = io.BytesIO()
    workbook.save(buffer)
    parsed = parse_import_xlsx(buffer.getvalue())
    assert parsed.file_format == "xlsx"
    assert parsed.sheet_name == STANDARD_EXCEL_SHEET_NAME
    assert parsed.rows == []
    assert parsed.errors == []


def test_analytics_never_mixes_calibers_across_platforms() -> None:
    now = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)
    items = [
        _make_item(
            keyword="#Milchpumpe",
            platform="instagram",
            locale="de-DE",
            country_code="DE",
            stat_caliber="帖子量",
            primary_volume=1200,
            last_collected_at=now,
            applicable_categories=["吸奶器"],
            marketing_channels=["红人营销", "UGC"],
            priority="P0必须使用",
            tag_type="产品词",
        ),
        _make_item(
            keyword="#StillenMama",
            platform="instagram",
            locale="de-DE",
            country_code="DE",
            stat_caliber="帖子量",
            primary_volume=1800,
            last_collected_at=now,
            applicable_categories=["吸奶器"],
            marketing_channels=["UGC"],
            priority="P1重点推荐",
            tag_type="人群标签",
        ),
        _make_item(
            keyword="#Laktator",
            platform="tiktok",
            locale="pl-PL",
            country_code="PL",
            stat_caliber="浏览量",
            primary_volume=50_000_000,
            last_collected_at=now,
            applicable_categories=["吸奶器", "暖奶器"],
            marketing_channels=["社媒广告"],
            priority="P2灵活选用",
            tag_type="品类词",
        ),
        _make_item(
            keyword="#FBManualMoms",
            platform="facebook",
            locale="en-GB",
            country_code="UK",
            stat_caliber="不可获取",
            primary_volume=0,
            last_collected_at=None,
            auto_update_enabled=False,
            applicable_categories=["吸奶器"],
            marketing_channels=[],
            priority="P3观察研究",
            tag_type="品牌词",
        ),
    ]
    summary = build_analytics_summary(items, network_mode="offline", min_n=2)
    assert summary["total"] == 4
    assert summary["min_n"] == 2
    assert summary["network_mode"] == "offline"

    # 1. 国家 × 母婴品类覆盖矩阵
    matrix = summary["country_category_matrix"]
    assert matrix["countries"] == ["UK", "FR", "DE", "IT", "ES", "PL", "Global"]
    assert len(matrix["categories"]) == 8
    de_row = next(row for row in matrix["rows"] if row["country_code"] == "DE")
    de_pump = next(
        cell
        for cell in de_row["cells"]
        if cell["applicable_category"] == "吸奶器"
    )
    assert de_pump["total_count"] == 2
    assert de_pump["p0_p1_count"] == 2
    assert de_pump["status"] == "covered"
    pl_row = next(row for row in matrix["rows"] if row["country_code"] == "PL")
    pl_warmer = next(
        cell
        for cell in pl_row["cells"]
        if cell["applicable_category"] == "暖奶器"
    )
    assert pl_warmer["total_count"] == 1
    assert pl_warmer["status"] == "thin"
    fr_row = next(row for row in matrix["rows"] if row["country_code"] == "FR")
    assert all(cell["status"] == "gap" for cell in fr_row["cells"])
    assert matrix["gap_cells"] > 0

    # 2. 平台 × 统计口径分桶：帖子量与浏览量绝不混加。
    breakdown = summary["platform_caliber_breakdown"]
    groups = breakdown["groups"]
    ig_post = next(
        group
        for group in groups
        if group["platform_code"] == "IG" and group["stat_caliber"] == "帖子量"
    )
    tt_view = next(
        group
        for group in groups
        if group["platform_code"] == "TT" and group["stat_caliber"] == "浏览量"
    )
    fb_group = next(group for group in groups if group["platform_code"] == "FB")
    assert ig_post["count"] == 2
    assert ig_post["median"] == 1500.0
    assert ig_post["max"] == 1800.0
    assert tt_view["count"] == 1
    assert tt_view["max"] == 50_000_000.0
    # 每个分组只对应唯一平台，不存在跨平台聚合混算。
    assert len({group["platform_code"] for group in groups}) == 3
    assert len(groups) == 3
    assert fb_group["manual_count"] == 1
    assert fb_group["auto_collect_count"] == 0
    assert fb_group["stat_caliber"] == "不可获取"
    assert fb_group["mean"] is None

    # 3. 11 类标签 × 5 档优先级矩阵
    tag_matrix = summary["tag_type_priority_matrix"]
    assert len(tag_matrix["tag_types"]) == 11
    assert len(tag_matrix["rows"]) == 11
    product_row = next(
        row for row in tag_matrix["rows"] if row["tag_type"] == "产品词"
    )
    assert product_row["by_priority"]["P0必须使用"] == 1
    assert sum(row["total"] for row in tag_matrix["rows"]) == 4

    # 4. 6 大营销渠道储备矩阵
    channel_cov = summary["channel_coverage"]
    assert len(channel_cov["channels"]) == 6
    ugc = next(ch for ch in channel_cov["channels"] if ch["channel"] == "UGC")
    assert ugc["total_count"] == 2
    assert ugc["p0_p1_count"] == 2
    assert "功能卖点词" in ugc["missing_core_tag_types"]
    assert ugc["has_tag_type_imbalance"] is True
    red = next(ch for ch in channel_cov["channels"] if ch["channel"] == "红人营销")
    assert red["p0_p1_count"] == 1


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("#Haarpflege", "haarpflege"),
        ("#KarmieniePiersią", "karmieniepiersią"),
        ("#Mutterliebe ü", "mutterliebe ü"),
    ],
)
def test_normalize_topic_key_variants(raw: str, expected: str) -> None:
    assert normalize_topic_key(raw) == expected
