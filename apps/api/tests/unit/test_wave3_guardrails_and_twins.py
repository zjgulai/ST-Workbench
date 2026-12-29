"""Wave 3 常量护栏、NFC 变音符孪生标签共存、US TK 范围门禁与去重聚合测试。"""

from __future__ import annotations

import io
import unicodedata
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

import pytest
import pytest_asyncio
from openpyxl import Workbook  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services import social_seed_importer as importer
from data_intelligence_hub.services.topic_radar_analytics import (
    _build_product_line_aggregation,
    aggregate_deduped_cross_line_volume,
    build_analytics_summary,
)
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key
from data_intelligence_hub.topic_radar_constants import (
    CORE_FIVE_PRODUCT_LINES,
    DISCOVERY_TRACKS,
    FRENCH_WORKING_MOMS_EXPERT_SEEDS,
    INCREMENT_SOURCES_V5,
    PRODUCT_LINES,
    ensure_compact_hashtag,
    infer_working_moms_related_product_lines,
    is_compact_hashtag,
)


def _make_workbook_bytes(sheets: list[tuple[str, list[list[Any]]]]) -> bytes:
    wb = Workbook()
    first = True
    for title, rows in sheets:
        ws = wb.active if first else wb.create_sheet(title=title)
        ws.title = title
        first = False
        for row in rows:
            ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _make_item(workspace_id: uuid.UUID, **overrides: Any) -> TopicRadarItem:
    keyword = str(overrides.get("keyword", "#tirelait"))
    now = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)
    values: dict[str, Any] = {
        "id": uuid.uuid4(),
        "workspace_id": workspace_id,
        "profile_id": None,
        "platform": "instagram",
        "locale": "fr-FR",
        "category_line": "mother_baby",
        "word_type": "product",
        "keyword": keyword,
        "normalized_key": normalize_topic_key(keyword),
        "seed_keyword": keyword,
        "source_type": "import",
        "status": "candidate",
        "auto_update_enabled": False,
        "primary_volume": 0,
        "primary_unit": "帖子量",
        "secondary_volume": 0,
        "secondary_unit": "aux",
        "heat_score": 0.0,
        "heat_delta": None,
        "raw_metrics": {},
        "last_task_run_id": None,
        "last_raw_record_id": None,
        "last_collected_at": None,
        "next_scheduled_at": None,
        "last_collection_status": "deferred",
        "collection_revision": 0,
        "query_max_results": 8,
        "top_n": 20,
        "product_line": "吸奶器(P0)",
        "sub_scenario": None,
        "english_ref": None,
        "seo_seed_keyword": None,
        "meaning_zh": None,
        "heat_trend": "待观察",
        "country_code": "FR",
        "stat_caliber": "帖子量",
        "tag_type": "产品词",
        "applicable_categories": [],
        "target_audiences": [],
        "relevance_level": "中",
        "usage_priority": "P1重点推荐",
        "marketing_channels": [],
        "owner_name": None,
        "previous_primary_volume": None,
        "data_origin": "manual_import",
        "volume_caliber_note": None,
        "sample_posts": [],
        "scene_tag": None,
        "discovery_track": "business_seed",
        "source_search_keyword": None,
        "source_video_count": 0,
        "reference_market": None,
        "needs_market_variant": False,
        "created_at": now,
        "updated_at": now,
    }
    values.update(overrides)
    return TopicRadarItem(**values)


@pytest_asyncio.fixture
async def db_env() -> AsyncIterator[tuple[async_sessionmaker[AsyncSession], uuid.UUID]]:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with session_factory() as session:
        user = User(
            email=f"wave3-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="not-used",
            name="Wave3 Guardrails",
        )
        session.add(user)
        await session.flush()
        ws = Workspace(
            name="Wave3 WS",
            slug=f"wave3-{uuid.uuid4().hex[:8]}",
            owner_id=user.id,
        )
        session.add(ws)
        await session.commit()
        ws_id = ws.id
    yield session_factory, ws_id
    await engine.dispose()


def test_wave3_constants_and_compact_hashtag_helpers() -> None:
    assert CORE_FIVE_PRODUCT_LINES == PRODUCT_LINES
    assert len(CORE_FIVE_PRODUCT_LINES) == 5
    assert INCREMENT_SOURCES_V5 == (
        "业务原表存量验证",
        "三平台共现新发现",
        "帖子场景推理补充",
        "TK两年爆款聚合",
        "欧站小语种变体",
    )
    assert len(DISCOVERY_TRACKS) == 7
    assert len(FRENCH_WORKING_MOMS_EXPERT_SEEDS) == 12
    assert FRENCH_WORKING_MOMS_EXPERT_SEEDS == (
        "charge mentale",
        "équilibre vie pro vie perso",
        "culpabilité maternelle",
        "tirer son lait au bureau",
        "allaitement et reprise du travail",
        "conservation lait maternel",
        "stockage lait maternel",
        "assistante maternelle",
        "assmat",
        "télétravail et bébé",
        "routine du matin avec bébé",
        "organisation familiale",
    )

    assert is_compact_hashtag("#mamanorganisee") is True
    assert is_compact_hashtag("#mamanorganisée") is True
    assert is_compact_hashtag(unicodedata.normalize("NFD", "#mamanorganisée")) is True
    assert is_compact_hashtag("#") is False
    assert is_compact_hashtag("##tirelait") is False
    assert is_compact_hashtag("tirelait") is False
    assert is_compact_hashtag("#tire lait") is False
    assert is_compact_hashtag("") is False

    # 已合法的紧凑标签必须原样保留大小写与变音符
    assert ensure_compact_hashtag("#mamanorganisee") == "#mamanorganisee"
    assert ensure_compact_hashtag("#mamanorganisée") == "#mamanorganisée"
    nfd_tag = unicodedata.normalize("NFD", "#mamanorganisée")
    assert ensure_compact_hashtag(nfd_tag) == unicodedata.normalize("NFC", "#mamanorganisée")
    assert ensure_compact_hashtag("#TireLait") == "#TireLait"
    # 非紧凑短语则按派生规则压紧
    assert ensure_compact_hashtag("maman organisée") == "#MamanOrganisée"
    assert ensure_compact_hashtag("##tire lait") == "#TireLait"


def test_infer_working_moms_related_product_lines_and_expert_seeds() -> None:
    assert infer_working_moms_related_product_lines("tirer son lait au bureau") == [
        "吸奶器(P0)",
        "喂养(P0)",
        "服纺(P1)",
    ]
    assert infer_working_moms_related_product_lines("routine du matin avec bébé") == [
        "喂养(P0)",
        "家纺与出行(P1)",
    ]
    assert infer_working_moms_related_product_lines("charge mentale et burn-out") == [
        "吸奶器(P0)",
        "婴幼儿(P0)",
    ]
    assert infer_working_moms_related_product_lines("grossesse et congé maternité") == [
        "服纺(P1)",
        "家纺与出行(P1)",
    ]
    # 通用平衡词回退默认 3 条核心品线，且不应把 pumpkin 或 information 误命中小类词
    assert infer_working_moms_related_product_lines("organisation familiale") == [
        "吸奶器(P0)",
        "喂养(P0)",
        "家纺与出行(P1)",
    ]
    assert infer_working_moms_related_product_lines("pumpkin information") == [
        "吸奶器(P0)",
        "喂养(P0)",
        "家纺与出行(P1)",
    ]

    # 多桶命中时去重并按 PRODUCT_LINES 顺序返回
    multi = infer_working_moms_related_product_lines("allaitement de nuit en crèche")
    assert multi == list(PRODUCT_LINES)

    seeds = importer.build_french_working_moms_expert_seeds()
    assert len(seeds) == 12
    assert {s["country_code"] for s in seeds} == {"FR"}
    assert {s["locale"] for s in seeds} == {"fr-FR"}
    assert {s["product_line"] for s in seeds} == {"跨品线"}
    assert {s["scene_tag"] for s in seeds} == {"Working Moms"}
    assert {s["usage_priority"] for s in seeds} == {"P1重点推荐"}
    assert {s["priority_hint"] for s in seeds} == {"P1"}
    for seed in seeds:
        assert seed["target_platforms"] == ["instagram", "youtube", "tiktok"]
        assert is_compact_hashtag(seed["hashtag"])
        assert seed["keyword"] == seed["hashtag"]
        assert seed["raw_metrics"]["is_working_moms_expert_supplement"] is True
        assert seed["raw_metrics"]["increment_source"] == "三平台共现新发现"
        assert seed["raw_metrics"]["local_validation_status"] == "实网共现待业务复核"
        assert seed["raw_metrics"]["related_product_lines"]
        assert set(seed["raw_metrics"]["related_product_lines"]) <= set(PRODUCT_LINES)


@pytest.mark.asyncio
async def test_nfc_diacritic_twin_hashtags_coexist_in_db(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
) -> None:
    session_factory, ws_id = db_env
    twins = [
        ("maman organisée", "#mamanorganisee"),
        ("maman organisée", "#mamanorganisée"),
        ("maman épanouie", "#mamanepanouie"),
        ("maman épanouie", "#mamanépanouie"),
        ("sommeil bébé", "#sommeilbebe"),
        ("sommeil bébé", "#sommeilbébé"),
    ]
    rows = [
        ["品线", "分类", "搜索词", "标签", "量级"],
        *[
            ["跨品线 / 职场妈妈", "人群词", search_kw, tag, "12,000 帖"]
            for search_kw, tag in twins
        ],
    ]
    xlsx = _make_workbook_bytes([("Working Moms", rows)])
    parsed = importer.parse_social_seeds(
        file_content=xlsx,
        filename="Momcozy_法国INS标签词表_按品类.xlsx",
    )
    assert parsed["parsed_count"] == 6
    for cand in parsed["candidates"]:
        assert cand["raw_metrics"]["increment_source"] == "业务原表存量验证"
        assert cand["raw_metrics"]["local_validation_status"] == "法国业务原表已核验"
        assert cand["raw_metrics"]["related_product_lines"]

    async with session_factory() as session:
        ws = await session.get(Workspace, ws_id)
        assert ws is not None
        outcome = await importer.commit_social_seeds(
            session,
            ws,
            candidates=parsed["candidates"],
            platforms=["instagram"],
            collect_mode="defer",
        )
        # 解析候选自带三平台同步泛化（6 组孪生标签 × 3 平台 = 18 行）
        assert outcome.items_created == 18
        assert outcome.items_updated == 0

        stored = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(TopicRadarItem.workspace_id == ws_id)
                )
            )
            .scalars()
            .all()
        )
        assert len(stored) == 18
        ig_items = [item for item in stored if item.platform == "instagram"]
        assert len(ig_items) == 6
        assert {item.keyword for item in ig_items} == {tag for _, tag in twins}
        assert len({item.normalized_key for item in ig_items}) == 6
        assert all(
            item.source_search_keyword in {"maman organisée", "maman épanouie", "sommeil bébé"}
            for item in stored
        )


@pytest.mark.asyncio
async def test_us_tk_scope_gate_parse_and_db_archival(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
) -> None:
    session_factory, ws_id = db_env
    headers = [
        "标签", "推荐产品线", "推荐人群阶段", "含两年回填", "关注优先级",
        "平台累计Posts", "平台累计Views", "回填视频数",
    ]
    data_rows = [
        # 1) 噪音剔除
        ["#pumpkinheadphotoshoot", "吸奶器/哺乳", "产后", "是", "T1", 10, 1000, 1],
        ["#pamelapumpkin", "吸奶器/哺乳", "产后", "是", "T1", 10, 1000, 1],
        ["#babyinapumpkin", "吸奶器/哺乳", "产后", "否", "T2", 10, 1000, 1],
        ["#pumpkinheads", "泛母婴/生活", "家庭", "否", "T3", 10, 1000, 1],
        ["#messageinabottle", "奶瓶喂养/洗杯", "家庭", "否", "T3", 10, 1000, 1],
        ["#bedbug", "睡眠/床品", "家庭", "否", "T3", 10, 1000, 1],
        ["#teenroom", "睡眠/床品", "家庭", "否", "T3", 10, 1000, 1],
        ["#teengiftideas", "睡眠/床品", "家庭", "否", "T3", 10, 1000, 1],
        # 2) 玩具早教全量剔除
        ["#kidscartoon", "玩具早教", "少儿", "否", "T3", 20, 2000, 0],
        # 3) 洗护卫生仅保留尿布 4 词并映射到 家纺与出行(P1) / 尿布桶与换尿布
        ["#diaperpail", "洗护卫生", "新生儿", "是", "T2", 30, 3000, 2],
        ["#diaperchange", "洗护卫生", "新生儿", "否", "T2", 30, 3000, 0],
        ["#babydiaper", "洗护卫生", "新生儿", "否", "T2", 30, 3000, 0],
        ["#babydiapers", "洗护卫生", "新生儿", "否", "T2", 30, 3000, 0],
        ["#babywipes", "洗护卫生", "新生儿", "否", "T2", 30, 3000, 0],
        ["#babyteeth", "洗护卫生", "幼童", "否", "T3", 30, 3000, 0],
        ["#kidsteeth", "洗护卫生", "幼童", "否", "T3", 30, 3000, 0],
        # 4) 泛母婴/生活：保留职场妈妈 / 5核心品线产品词 / 品牌主词，其余剔除
        ["#workingmom", "泛母婴/生活", "通用/待归类", "是", "T1", 100, 9000, 5],
        ["#backtowork", "泛母婴/生活", "家庭/父母", "否", "T2", 100, 9000, 0],
        ["#maternityleave", "泛母婴/生活", "家庭/父母", "否", "T2", 100, 9000, 0],
        ["#maternityleaveover", "泛母婴/生活", "通用/待归类", "否", "T2", 100, 9000, 0],
        ["#nursingpillow", "泛母婴/生活", "哺乳", "是", "T1", 100, 9000, 3],
        ["#babycarrier", "泛母婴/生活", "出行", "否", "T2", 100, 9000, 0],
        ["#momcozybottlewasher", "泛母婴/生活", "喂养", "是", "T1", 100, 9000, 4],
        ["#momcozy", "泛母婴/生活", "家庭", "是", "T1", 100, 9000, 6],
        ["#momcozylife", "泛母婴/生活", "家庭", "是", "T1", 100, 9000, 6],
        ["#reborn", "泛母婴/生活", "家庭", "否", "T3", 100, 9000, 0],
        ["#briolsen", "泛母婴/生活", "家庭", "否", "T3", 100, 9000, 0],
        ["#auntiesoftiktok", "泛母婴/生活", "家庭", "否", "T3", 100, 9000, 0],
        ["#funnybaby", "泛母婴/生活", "家庭", "否", "T3", 100, 9000, 0],
        ["#christmasoutfits", "泛母婴/生活", "家庭", "否", "T3", 100, 9000, 0],
        # 核心品线保留
        ["#breastpump", "吸奶器/哺乳", "产后", "是", "T1", 500, 50000, 12],
    ]
    xlsx = _make_workbook_bytes([("Sheet1", [headers, *data_rows])])
    parsed = importer.parse_social_seeds(
        file_content=xlsx,
        filename="美国母婴TK核心标签维度表.xlsx",
    )
    by_tag = {c["hashtag"]: c for c in parsed["candidates"]}

    excluded_tags = {
        "#pumpkinheadphotoshoot", "#pamelapumpkin", "#babyinapumpkin", "#pumpkinheads",
        "#messageinabottle", "#bedbug", "#teenroom", "#teengiftideas",
        "#kidscartoon",
        "#babywipes", "#babyteeth", "#kidsteeth",
        "#reborn", "#briolsen", "#auntiesoftiktok", "#funnybaby", "#christmasoutfits",
    }
    kept_tags = set(by_tag.keys()) - excluded_tags
    assert len(excluded_tags) == 17
    assert len(kept_tags) == 14

    for tag in excluded_tags:
        cand = by_tag[tag]
        assert cand["raw_metrics"]["out_of_scope_minor_line"] is True, tag
        assert cand["raw_metrics"]["scope_status"] == "out_of_scope_minor_line", tag
        assert cand["usage_priority"] == "不建议使用", tag
        assert cand["needs_market_variant"] is False, tag

    for tag in kept_tags:
        cand = by_tag[tag]
        assert cand["raw_metrics"].get("out_of_scope_minor_line") is not True, tag
        assert cand["raw_metrics"]["local_validation_status"] == "美国跨市场参考（需本土化变体）"
        assert cand["needs_market_variant"] is True, tag

    assert by_tag["#diaperpail"]["product_line"] == "家纺与出行(P1)"
    assert by_tag["#diaperpail"]["sub_category"] == "尿布桶与换尿布"
    assert by_tag["#breastpump"]["raw_metrics"]["increment_source"] == "TK两年爆款聚合"
    for wm_tag in ("#workingmom", "#backtowork", "#maternityleave", "#maternityleaveover"):
        assert by_tag[wm_tag]["scene_tag"] == "Working Moms", wm_tag
        assert by_tag[wm_tag]["raw_metrics"]["related_product_lines"], wm_tag
    assert by_tag["#momcozybottlewasher"]["product_line"] == "喂养(P0)"
    assert by_tag["#babycarrier"]["product_line"] == "家纺与出行(P1)"

    async with session_factory() as session:
        ws = await session.get(Workspace, ws_id)
        assert ws is not None
        await importer.commit_social_seeds(
            session,
            ws,
            candidates=parsed["candidates"],
            platforms=["tiktok"],
            collect_mode="defer",
        )
        rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(TopicRadarItem.workspace_id == ws_id)
                )
            )
            .scalars()
            .all()
        )
        db_by_kw = {row.keyword: row for row in rows}
        for tag in excluded_tags:
            row = db_by_kw[tag]
            assert row.status == "archived", tag
            assert row.usage_priority == "不建议使用", tag
            assert row.auto_update_enabled is False, tag
            assert row.needs_market_variant is False, tag
            assert row.raw_metrics["out_of_scope_minor_line"] is True, tag
        bp_by_plat = {row.platform: row for row in rows if row.keyword == "#breastpump"}
        assert set(bp_by_plat.keys()) == {"instagram", "youtube", "tiktok"}
        assert bp_by_plat["tiktok"].status == "candidate"
        assert bp_by_plat["tiktok"].needs_market_variant is True
        assert bp_by_plat["tiktok"].primary_volume == 50000
        assert bp_by_plat["tiktok"].secondary_volume == 500
        assert bp_by_plat["tiktok"].raw_metrics["volume_caliber_type"] == "us_tk_platform_total"
        for other_plat in ("instagram", "youtube"):
            assert bp_by_plat[other_plat].primary_volume == 0
            assert bp_by_plat[other_plat].secondary_volume == 0
            assert bp_by_plat[other_plat].volume_caliber_note == "未获取本平台声量（见TT行）"
            assert "volume_caliber_type" not in bp_by_plat[other_plat].raw_metrics

        # 模拟历史误复制的 IG 基准量，重导后非实网行必须归零且移除 us_tk_platform_total
        bp_ig = bp_by_plat["instagram"]
        bp_ig.primary_volume = 50000
        bp_ig.secondary_volume = 500
        bp_ig.raw_metrics = {**bp_ig.raw_metrics, "volume_caliber_type": "us_tk_platform_total"}
        await session.commit()
        bp_cand = by_tag["#breastpump"]
        await importer.commit_social_seeds(
            session,
            ws,
            candidates=[bp_cand],
            platforms=["instagram", "youtube", "tiktok"],
            collect_mode="defer",
        )
        await session.refresh(bp_ig)
        assert bp_ig.primary_volume == 0
        assert bp_ig.secondary_volume == 0
        assert bp_ig.volume_caliber_note == "未获取本平台声量（见TT行）"
        assert "volume_caliber_type" not in bp_ig.raw_metrics


def test_aggregate_deduped_cross_line_volume_no_double_count_or_cross_platform_sum() -> None:
    ws_id = uuid.uuid4()
    items = [
        # 同一 (tag, platform, country) 挂在两条品线/场景下，必须只取 max(primary_volume) 计 1 次
        _make_item(
            ws_id,
            keyword="#mamanorganisee",
            platform="instagram",
            country_code="FR",
            product_line="跨品线",
            scene_tag="Working Moms",
            primary_volume=1200,
        ),
        _make_item(
            ws_id,
            keyword="mamanorganisee",
            platform="instagram",
            country_code="FR",
            product_line="吸奶器(P0)",
            scene_tag="职场背奶",
            primary_volume=2500,
        ),
        # NFC 变音符孪生标签必须是独立词条
        _make_item(
            ws_id,
            keyword=unicodedata.normalize("NFD", "#mamanorganisée"),
            platform="instagram",
            country_code="FR",
            primary_volume=900,
        ),
        # 同词不同平台分开独立统计，严禁跨平台混加
        _make_item(
            ws_id,
            keyword="#mamanorganisee",
            platform="tiktok",
            country_code="FR",
            stat_caliber="浏览量",
            primary_volume=80000,
        ),
        _make_item(
            ws_id,
            keyword="#mamanorganisee",
            platform="youtube",
            country_code="FR",
            stat_caliber="视频量",
            primary_volume=45,
        ),
        # 以下 4 条均应排除
        _make_item(
            ws_id,
            keyword="#arch",
            platform="instagram",
            status="archived",
            primary_volume=999,
        ),
        _make_item(
            ws_id,
            keyword="#deny",
            platform="instagram",
            usage_priority="不建议使用",
            primary_volume=999,
        ),
        _make_item(
            ws_id,
            keyword="#minor",
            platform="tiktok",
            raw_metrics={"out_of_scope_minor_line": True},
            primary_volume=999,
        ),
        _make_item(
            ws_id,
            keyword="#empty",
            platform="youtube",
            raw_metrics={"excluded_no_content": True},
            primary_volume=999,
        ),
    ]

    result = aggregate_deduped_cross_line_volume(items)
    assert result["raw_item_count"] == 5
    assert result["excluded_item_count"] == 4
    assert result["deduped_total_unique_tuples"] == 4
    assert result["duplicate_rows_collapsed"] == 1
    assert result["no_cross_line_double_count"] is True
    assert result["by_platform"]["instagram"]["unique_tag_count"] == 2
    assert result["by_platform"]["instagram"]["deduped_primary_volume_sum"] == 3400
    assert result["by_platform"]["tiktok"]["unique_tag_count"] == 1
    assert result["by_platform"]["tiktok"]["deduped_primary_volume_sum"] == 80000
    assert result["by_platform"]["youtube"]["unique_tag_count"] == 1
    assert result["by_platform"]["youtube"]["deduped_primary_volume_sum"] == 45
    assert "严禁跨平台相加" in result["note"]

    summary = build_analytics_summary(items, network_mode="offline", product_line="吸奶器(P0)")
    assert summary["deduped_cross_line_volume"] == result
    agg = _build_product_line_aggregation(items)
    assert agg["counts"] == 4
    assert agg["deduped_cross_line_volume"] == result
