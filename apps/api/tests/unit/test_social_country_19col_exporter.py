"""ST-Workbench v5.0 分国 19 列业务交付总表导出器、审计器与 CLI 单元测试。"""

from __future__ import annotations

import gzip
import importlib.util
import io
import json
import sys
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from openpyxl import Workbook, load_workbook  # type: ignore[import-untyped]
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services.social_country_19col_exporter import (
    ALL_WORKBOOK_SHEETS,
    SHEET_00_OVERVIEW,
    SHEET_DE,
    SHEET_ES,
    SHEET_FR,
    SHEET_GLOBAL,
    SHEET_IT,
    SHEET_PL,
    SHEET_UK,
    SHEET_US_REF,
    SHEET_WORKING_MOMS,
    STANDARD_19_COLUMNS,
    audit_v5_country_19col_xlsx,
    build_v5_country_19col_xlsx,
    export_v5_country_19col_xlsx,
    is_native_language_tag,
    resolve_country_sheet,
)
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key

NOW = datetime(2026, 12, 29, 15, 30, tzinfo=UTC)
EXPECTED_19_HEADERS = (
    "Hashtag",
    "标签含义",
    "话题量",
    "近期热度趋势",
    "适用国家",
    "社媒平台",
    "话题量统计口径",
    "标签类型",
    "适用品类",
    "目标人群",
    "品牌/品类相关性",
    "使用优先级",
    "适用营销渠道",
    "数据更新时间",
    "负责人",
    "所属品线",
    "功能/场景细分",
    "英语翻译参考",
    "来源SEO关键词",
)


def _item(
    ws_id: uuid.UUID,
    *,
    keyword: str,
    platform: str = "instagram",
    locale: str = "fr-FR",
    country_code: str | None = "FR",
    product_line: str | None = "吸奶器(P0)",
    sub_scenario: str | None = "吸奶器",
    scene_tag: str | None = None,
    discovery_track: str = "business_seed",
    source_search_keyword: str | None = None,
    seed_keyword: str | None = None,
    seo_seed_keyword: str | None = None,
    english_ref: str | None = None,
    meaning_zh: str | None = None,
    source_video_count: int = 0,
    primary_volume: int = 0,
    secondary_volume: int = 0,
    status: str = "candidate",
    auto_update_enabled: bool = False,
    usage_priority: str = "P1重点推荐",
    relevance_level: str = "",
    heat_trend: str = "待观察",
    stat_caliber: str | None = None,
    tag_type: str | None = "产品词",
    applicable_categories: list[str] | None = None,
    target_audiences: list[str] | None = None,
    marketing_channels: list[str] | None = None,
    owner_name: str | None = None,
    last_collected_at: datetime | None = NOW,
    raw_metrics: dict[str, Any] | None = None,
    reference_market: str | None = None,
    needs_market_variant: bool = False,
    data_origin: str = "live_tikhub",
) -> TopicRadarItem:
    return TopicRadarItem(
        id=uuid.uuid4(),
        workspace_id=ws_id,
        profile_id=None,
        platform=platform,
        locale=locale,
        category_line="mother_baby",
        word_type="product",
        keyword=keyword,
        normalized_key=normalize_topic_key(keyword),
        seed_keyword=seed_keyword if seed_keyword is not None else keyword,
        source_type="import",
        status=status,
        auto_update_enabled=auto_update_enabled,
        primary_volume=primary_volume,
        primary_unit="posts",
        secondary_volume=secondary_volume,
        secondary_unit="aux",
        heat_score=60.0,
        heat_delta=None,
        raw_metrics=dict(raw_metrics or {}),
        last_collected_at=last_collected_at,
        collection_revision=0,
        query_max_results=8,
        top_n=20,
        product_line=product_line,
        sub_scenario=sub_scenario,
        english_ref=english_ref,
        seo_seed_keyword=seo_seed_keyword,
        meaning_zh=meaning_zh,
        heat_trend=heat_trend,
        country_code=country_code,
        stat_caliber=stat_caliber,
        tag_type=tag_type,
        applicable_categories=list(applicable_categories or []),
        target_audiences=list(target_audiences or []),
        relevance_level=relevance_level,
        usage_priority=usage_priority,
        marketing_channels=list(marketing_channels or []),
        owner_name=owner_name,
        data_origin=data_origin,
        sample_posts=[],
        scene_tag=scene_tag,
        discovery_track=discovery_track,
        source_search_keyword=source_search_keyword,
        source_video_count=source_video_count,
        reference_market=reference_market,
        needs_market_variant=needs_market_variant,
    )


def _sample_items(ws_id: uuid.UUID) -> list[TopicRadarItem]:
    items = [
        # FR Tier 1 monitored core (with NFC twin pair + jargon/dash cleaning)
        _item(
            ws_id,
            keyword="#mamanorganisee",
            platform="instagram",
            country_code="FR",
            product_line="跨品线",
            scene_tag="Working Moms",
            status="monitored",
            auto_update_enabled=True,
            usage_priority="P0必须使用",
            primary_volume=12000,
            meaning_zh="【示例】法国职场妈妈 — 收纳与日常规划 tt_keyword_expansion",
            source_search_keyword="=SUM(A1:A2)",
            owner_name="—",
            heat_trend="稳定上升",
            target_audiences=["职场妈妈", "Working Moms", "新手妈妈"],
            raw_metrics={"inferred_scenes": ["Working Moms", "夜间育儿"]},
        ),
        _item(
            ws_id,
            keyword="#mamanorganisée",
            platform="instagram",
            country_code="",
            locale="fr-FR",
            product_line="跨品线",
            scene_tag="Working Moms",
            status="monitored",
            auto_update_enabled=True,
            usage_priority="P0必须使用",
            primary_volume=8500,
            source_search_keyword="+maman organisee",
            owner_name="未标注",
            meaning_zh="未标注",
            raw_metrics={"volume_caliber_type": "authoritative_seed_retained"},
        ),
        # FR Tier 1 unmonitored business seeds (to reach >= 10 native FR rows)
        *[
            _item(
                ws_id,
                keyword=kw,
                platform="instagram",
                country_code="FR",
                status="candidate",
                discovery_track="business_seed",
                primary_volume=5000 - idx * 200,
                usage_priority="P1重点推荐",
                source_search_keyword=kw.lstrip("#"),
            )
            for idx, kw in enumerate(
                (
                    "#tirelait",
                    "#allaitement",
                    "#bebe",
                    "#grossesse",
                    "#poussette",
                    "#biberon",
                    "#babyphone",
                    "#mouchebebe",
                )
            )
        ],
        # FR Tier 2 native co-occurrence tag
        _item(
            ws_id,
            keyword="#mamanallaitante",
            platform="instagram",
            country_code="FR",
            status="candidate",
            discovery_track="ig_post_expansion",
            source_search_keyword="tire-lait électrique",
            source_video_count=18,
            primary_volume=0,
            usage_priority="P2常规补充",
            raw_metrics={"volume_caliber_type": "sample_window_cooccurrence"},
        ),
        # FR Tier 2 native co-occurrence tag without source_search_keyword
        _item(
            ws_id,
            keyword="#sommeilbebe",
            platform="youtube",
            country_code="FR",
            status="candidate",
            discovery_track="yt_video_expansion",
            source_search_keyword=None,
            seed_keyword="",
            source_video_count=9,
            primary_volume=4200,
            usage_priority="P2常规补充",
            raw_metrics={"volume_caliber_type": "sample_window_cooccurrence"},
        ),
        # FR Tier 3 English generic tags inheriting P0! Must rank BELOW native Tier 1 & 2.
        _item(
            ws_id,
            keyword="#newborn",
            platform="tiktok",
            country_code="FR",
            status="candidate",
            discovery_track="tt_keyword_expansion",
            primary_volume=148_000_000,
            source_video_count=35,
            usage_priority="P0必须使用",
            raw_metrics={"volume_caliber_type": "tt_sample_cumulative_plays"},
        ),
        _item(
            ws_id,
            keyword="#baby",
            platform="tiktok",
            country_code="FR",
            status="candidate",
            discovery_track="tt_keyword_expansion",
            primary_volume=77_000_000,
            source_video_count=20,
            usage_priority="P0必须使用",
            raw_metrics={"volume_caliber_type": "tt_sample_cumulative_plays"},
        ),
        _item(
            ws_id,
            keyword="#sinusrelief",
            platform="tiktok",
            country_code="FR",
            status="candidate",
            discovery_track="tt_keyword_expansion",
            primary_volume=64_000_000,
            source_video_count=12,
            usage_priority="P0必须使用",
            raw_metrics={"volume_caliber_type": "pending_platform_verify"},
        ),
        # FR cross_market_variant needing local verification
        _item(
            ws_id,
            keyword="#chambrebeberêve",
            platform="instagram",
            country_code="FR",
            status="candidate",
            discovery_track="cross_market_variant",
            needs_market_variant=True,
            source_search_keyword="nursery decor",
            reference_market="US",
            primary_volume=0,
            source_video_count=0,
            usage_priority="P1重点推荐",
        ),
        # UK (GB normalization) & english_ref fallback
        _item(
            ws_id,
            keyword="#wearablepump",
            platform="tiktok",
            country_code="GB",
            locale="en-GB",
            source_search_keyword="wearable breast pump",
            primary_volume=250_000,
            last_collected_at=None,
            status="monitored",
            auto_update_enabled=True,
        ),
        # DE native + FB manual reference
        _item(
            ws_id,
            keyword="#milchpumpe",
            platform="facebook",
            country_code="DE",
            locale="de-DE",
            primary_volume=3300,
            stat_caliber="手工维护",
            product_line="吸奶器(P0)",
        ),
        # IT, ES, PL, NL (-> Global), US
        _item(
            ws_id,
            keyword="#tiralatte",
            platform="instagram",
            country_code="IT",
            locale="it-IT",
            primary_volume=0,
            source_video_count=7,
        ),
        _item(
            ws_id,
            keyword="#sacaleches",
            platform="youtube",
            country_code="ES",
            locale="es-ES",
            primary_volume=9100,
        ),
        _item(
            ws_id,
            keyword="#laktator",
            platform="facebook",
            country_code="PL",
            locale="pl-PL",
            primary_volume=1200,
            stat_caliber="帖子量",
        ),
        _item(
            ws_id,
            keyword="#borstkolf",
            platform="instagram",
            country_code="NL",
            locale="nl-NL",
            primary_volume=500,
            product_line="",
            sub_scenario="",
        ),
        _item(
            ws_id,
            keyword="#breastpump",
            platform="tiktok",
            country_code="US",
            locale="en-US",
            discovery_track="tk_category_2y_top_videos",
            primary_volume=9_000_000,
            source_video_count=42,
            raw_metrics={"us_tk_benchmark": {"backfill_video_count": 42}},
        ),
        # Formula injection edge cases
        _item(
            ws_id,
            keyword="formula test",
            platform="instagram",
            country_code="DE",
            locale="de-DE",
            source_search_keyword="@badformula",
            english_ref="-minusref",
            seo_seed_keyword="\ttabseed",
            meaning_zh="\rcr_meaning",
            owner_name="--",
            heat_trend="N/A",
            raw_metrics={"volume_caliber_type": "tt_sample_cumulative_plays"},
            primary_volume=0,
        ),
        # Filtered out items (MUST NOT appear in deliverable)
        _item(
            ws_id,
            keyword="#archivedtag",
            country_code="FR",
            status="archived",
            primary_volume=100,
        ),
        _item(
            ws_id,
            keyword="#rejectedtag",
            country_code="FR",
            usage_priority="不建议使用",
            primary_volume=100,
        ),
        _item(
            ws_id,
            keyword="#emptyexcluded",
            country_code="DE",
            raw_metrics={"excluded_no_content": True},
        ),
        _item(
            ws_id,
            keyword="#minorline",
            country_code="UK",
            raw_metrics={"out_of_scope_minor_line": True},
        ),
        _item(
            ws_id,
            keyword="#kitty",
            country_code="FR",
            raw_metrics={"out_of_scope_cross_domain_noise": True},
        ),
        _item(
            ws_id,
            keyword="#meow",
            country_code="US",
            raw_metrics={"cross_domain_viral_noise": True},
        ),
    ]
    return items


def _read_sheet_rows(xlsx_bytes: bytes, sheet_name: str) -> list[list[Any]]:
    wb = load_workbook(io.BytesIO(xlsx_bytes), data_only=True)
    try:
        ws = wb[sheet_name]
        return [[cell.value for cell in row] for row in ws.iter_rows()]
    finally:
        wb.close()


def test_headers_sheets_and_working_moms_layout() -> None:
    assert STANDARD_19_COLUMNS == EXPECTED_19_HEADERS
    assert len(ALL_WORKBOOK_SHEETS) == 10
    ws_id = uuid.uuid4()
    xlsx_bytes = build_v5_country_19col_xlsx(_sample_items(ws_id), exported_at=NOW)
    audit = audit_v5_country_19col_xlsx(xlsx_bytes)

    assert audit["sheet_names"] == list(ALL_WORKBOOK_SHEETS)
    assert audit["expected_sheet_order_match"] is True
    assert audit["header_19col_match"] is True
    assert audit["freeze_panes_ok"] is True
    assert audit["auto_filter_ok"] is True
    assert audit["working_moms_no_merged_banner"] is True
    assert audit["country_sheets_total_rows"] == 24
    assert audit["spaced_hashtag_count"] == 0
    assert audit["cross_domain_noise_count"] == 0
    assert audit["engineering_jargon_hit_count"] == 0
    assert audit["dash_placeholder_count"] == 0
    assert audit["fr_top10_all_native_core"] is True

    wb = load_workbook(io.BytesIO(xlsx_bytes), data_only=True)
    try:
        ws_wm = wb[SHEET_WORKING_MOMS]
        row1 = [ws_wm.cell(row=1, column=c).value for c in range(1, 20)]
        assert tuple(row1) == EXPECTED_19_HEADERS
        assert ws_wm.freeze_panes == "A2"
        assert str(ws_wm.auto_filter.ref).startswith("A1:S")
        assert len(ws_wm.merged_cells.ranges) == 0
    finally:
        wb.close()


def test_country_routing_and_global_preserves_nl() -> None:
    ws_id = uuid.uuid4()
    assert resolve_country_sheet(_item(ws_id, keyword="#a", country_code="GB")) == (SHEET_UK, "UK")
    assert resolve_country_sheet(
        _item(ws_id, keyword="#a", country_code=None, locale="en-US")
    ) == (SHEET_US_REF, "US")
    assert resolve_country_sheet(_item(ws_id, keyword="#a", country_code="NL")) == (
        SHEET_GLOBAL,
        "NL",
    )
    assert resolve_country_sheet(_item(ws_id, keyword="#a", country_code="IT")) == (SHEET_IT, "IT")
    assert resolve_country_sheet(_item(ws_id, keyword="#a", country_code="ES")) == (SHEET_ES, "ES")
    assert resolve_country_sheet(_item(ws_id, keyword="#a", country_code="PL")) == (SHEET_PL, "PL")

    xlsx_bytes = build_v5_country_19col_xlsx(_sample_items(ws_id), exported_at=NOW)
    global_rows = _read_sheet_rows(xlsx_bytes, SHEET_GLOBAL)
    assert len(global_rows) == 2
    assert global_rows[1][0] == "#borstkolf"
    assert global_rows[1][4] == "NL"
    assert global_rows[1][15] == "跨品线通用"
    assert global_rows[1][8] == "跨品线通用"


def test_fr_three_tier_native_first_sorting() -> None:
    ws_id = uuid.uuid4()
    xlsx_bytes = build_v5_country_19col_xlsx(_sample_items(ws_id), exported_at=NOW)
    fr_rows = _read_sheet_rows(xlsx_bytes, SHEET_FR)[1:]
    tags = [row[0] for row in fr_rows]

    assert "#mamanorganisee" in tags
    assert "#mamanorganisée" in tags
    assert tags.index("#mamanorganisee") < 2
    assert tags.index("#mamanorganisée") < 2

    # Native co-occurrence Tier 2 must outrank P0 English generic expansion tags
    assert tags.index("#mamanallaitante") < tags.index("#newborn")
    assert tags.index("#sommeilbebe") < tags.index("#newborn")
    assert tags.index("#newborn") < tags.index("#baby") < tags.index("#sinusrelief")
    assert tags.index("#sinusrelief") < tags.index("#chambrebeberêve")

    assert is_native_language_tag("#newborn", "FR") is False
    assert is_native_language_tag("#maternity", "FR") is False
    assert is_native_language_tag("#maternité", "FR") is True
    assert is_native_language_tag("#maternite", "FR") is True
    assert is_native_language_tag("#babyphone", "DE") is True
    assert is_native_language_tag("#sinusrelief", "FR") is False


def test_three_state_calibers_meaning_and_formula_guard() -> None:
    ws_id = uuid.uuid4()
    xlsx_bytes = build_v5_country_19col_xlsx(_sample_items(ws_id), exported_at=NOW)
    fr_by_tag = {row[0]: row for row in _read_sheet_rows(xlsx_bytes, SHEET_FR)[1:]}
    de_by_tag = {row[0]: row for row in _read_sheet_rows(xlsx_bytes, SHEET_DE)[1:]}
    it_by_tag = {row[0]: row for row in _read_sheet_rows(xlsx_bytes, SHEET_IT)[1:]}
    es_by_tag = {row[0]: row for row in _read_sheet_rows(xlsx_bytes, SHEET_ES)[1:]}
    pl_by_tag = {row[0]: row for row in _read_sheet_rows(xlsx_bytes, SHEET_PL)[1:]}
    us_by_tag = {row[0]: row for row in _read_sheet_rows(xlsx_bytes, SHEET_US_REF)[1:]}

    # 3-state caliber pairing
    assert (fr_by_tag["#mamanallaitante"][2], fr_by_tag["#mamanallaitante"][6]) == (
        18,
        "样本窗口共现（仅样本参考）",
    )
    assert (fr_by_tag["#newborn"][2], fr_by_tag["#newborn"][6]) == (
        148_000_000,
        "样本累计播放量",
    )
    assert (fr_by_tag["#sinusrelief"][2], fr_by_tag["#sinusrelief"][6]) == (
        "待更新",
        "待本平台采集",
    )
    assert (de_by_tag["#FormulaTest"][2], de_by_tag["#FormulaTest"][6]) == (
        "待更新",
        "待本平台采集",
    )
    assert (fr_by_tag["#mamanorganisee"][2], fr_by_tag["#mamanorganisee"][6]) == (12000, "帖子量")
    assert (es_by_tag["#sacaleches"][2], es_by_tag["#sacaleches"][6]) == (9100, "视频量")
    assert (de_by_tag["#milchpumpe"][2], de_by_tag["#milchpumpe"][6]) == (3300, "手工维护参考量")
    assert (pl_by_tag["#laktator"][2], pl_by_tag["#laktator"][6]) == (1200, "帖子量")
    assert (it_by_tag["#tiralatte"][2], it_by_tag["#tiralatte"][6]) == (
        7,
        "样本窗口共现（仅样本参考）",
    )

    # Meaning synthesis & scrubbing
    assert "【示例】" not in fr_by_tag["#mamanorganisee"][1]
    assert "—" not in fr_by_tag["#mamanorganisee"][1]
    assert "tt_keyword_expansion" not in fr_by_tag["#mamanorganisee"][1]
    assert fr_by_tag["#mamanorganisee"][9] == "职场妈妈 (Working Moms)、新手妈妈"
    assert fr_by_tag["#mamanorganisee"][14] == "未指派"
    assert fr_by_tag["#mamanorganisée"][14] == "未指派"
    assert "三平台母婴内容共现挖掘" in fr_by_tag["#sommeilbebe"][1]
    assert "待当地业务校验" in fr_by_tag["#chambrebeberêve"][1]
    assert "跨市场母婴参考词" in fr_by_tag["#chambrebeberêve"][1]
    assert "回填 42 条视频" in us_by_tag["#breastpump"][1]

    # Formula injection guard (keeping # intact)
    assert fr_by_tag["#mamanorganisee"][0] == "#mamanorganisee"
    assert str(fr_by_tag["#mamanorganisee"][18]).startswith("'=SUM")
    assert str(fr_by_tag["#mamanorganisée"][18]).startswith("'+maman")
    assert str(de_by_tag["#FormulaTest"][17]).startswith("'-minusref")
    assert str(de_by_tag["#FormulaTest"][18]).startswith("'\ttabseed")
    assert str(de_by_tag["#FormulaTest"][1]).startswith("'\r")
    assert de_by_tag["#FormulaTest"][14] == "未指派"
    assert de_by_tag["#FormulaTest"][3] == "待观察"


def test_overview_contains_zero_dashes_and_exact_sum() -> None:
    ws_id = uuid.uuid4()
    xlsx_bytes = build_v5_country_19col_xlsx(_sample_items(ws_id), exported_at=NOW)
    overview_rows = _read_sheet_rows(xlsx_bytes, SHEET_00_OVERVIEW)
    flat_text = "\n".join(str(c) for r in overview_rows for c in r if c is not None)
    assert "—" not in flat_text
    assert "–" not in flat_text
    assert "8 个分国工作表合计" in flat_text
    assert "职场妈妈 (Working Moms)" in flat_text
    assert "严禁跨平台" in flat_text

    # Confirm dirty workbook fails audit detectors
    wb = Workbook()
    ws = wb.active
    ws.title = SHEET_00_OVERVIEW
    ws["A1"] = "坏词 — offline_fixture"
    ws["A2"] = "N/A"
    ws_fr = wb.create_sheet(SHEET_FR)
    ws_fr.append(list(STANDARD_19_COLUMNS))
    ws_fr.append(["#bad tag", "tt_keyword_expansion", *([""] * 17)])
    ws_fr.append(["#kitty", "宠物噪音", *([""] * 17)])
    buf = io.BytesIO()
    wb.save(buf)
    dirty_audit = audit_v5_country_19col_xlsx(buf.getvalue())
    assert dirty_audit["expected_sheet_order_match"] is False
    assert dirty_audit["engineering_jargon_hit_count"] >= 2
    assert dirty_audit["dash_placeholder_count"] >= 2
    assert dirty_audit["spaced_hashtag_count"] == 1
    assert dirty_audit["cross_domain_noise_count"] == 1


@pytest_asyncio.fixture
async def db_session() -> AsyncIterator[tuple[AsyncSession, Workspace]]:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as session:
        user = User(
            id=uuid.uuid4(),
            email="exp19@example.com",
            password_hash="x",
            name="Exporter",
            status="active",
        )
        session.add(user)
        await session.flush()
        ws = Workspace(
            id=uuid.uuid4(),
            name="Exp19 WS",
            slug=f"exp19-{uuid.uuid4().hex[:8]}",
            owner_id=user.id,
        )
        session.add(ws)
        await session.commit()
        yield session, ws
    await engine.dispose()


@pytest.mark.asyncio
async def test_export_v5_country_19col_xlsx_db(
    db_session: tuple[AsyncSession, Workspace], tmp_path: Path
) -> None:
    session, ws = db_session
    session.add_all(_sample_items(ws.id))
    await session.commit()

    out_path = tmp_path / "country_19col.xlsx"
    xlsx_bytes, stats = await export_v5_country_19col_xlsx(
        session, ws.id, output_path=out_path
    )
    assert out_path.exists()
    assert out_path.read_bytes() == xlsx_bytes
    assert stats["source_item_count"] == 30
    assert stats["country_sheets_total_rows"] == 24
    assert stats["expected_sheet_order_match"] is True
    assert stats["header_19col_match"] is True
    assert stats["fr_top10_all_native_core"] is True
    assert SHEET_FR in stats["previews"]
    assert SHEET_UK in stats["previews"]
    assert SHEET_DE in stats["previews"]


def test_cli_from_jsonl_gz_and_audit_only(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    script_path = (
        Path(__file__).resolve().parents[4]
        / "scripts"
        / "export_v5_country_19col_deliverable.py"
    )
    spec = importlib.util.spec_from_file_location("export_cli", script_path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["export_cli"] = module
    spec.loader.exec_module(module)

    gz_path = tmp_path / "snapshot.jsonl.gz"
    records = [
        {
            "platform": "instagram",
            "locale": "fr-FR",
            "country_code": "FR",
            "keyword": "#allaitement",
            "seed_keyword": "allaitement",
            "primary_volume": 1000,
            "product_line": "吸奶器(P0)",
            "status": "monitored",
            "auto_update_enabled": True,
            "last_collected_at": NOW.isoformat(),
        },
        {
            "platform": "tiktok",
            "locale": "fr-FR",
            "country_code": "FR",
            "keyword": "#newborn",
            "discovery_track": "tt_keyword_expansion",
            "primary_volume": 148_000_000,
            "usage_priority": "P0必须使用",
            "raw_metrics": {"volume_caliber_type": "tt_sample_cumulative_plays"},
        },
        {
            "platform": "instagram",
            "locale": "fr-FR",
            "country_code": "FR",
            "keyword": "#empty",
            "raw_metrics": {"excluded_no_content": True},
        },
    ]
    with gzip.open(gz_path, "wt", encoding="utf-8") as fh:
        for rec in records:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")

    out_xlsx = tmp_path / "cli_out.xlsx"
    rc = module.main(
        ["--from-jsonl-gz", str(gz_path), "--output", str(out_xlsx), "--preview-count", "2"]
    )
    assert rc == 0
    assert out_xlsx.exists()
    out_text = capsys.readouterr().out
    assert '"country_sheets_total_rows": 2' in out_text
    assert "预览: FR_法国" in out_text
    assert "1. #allaitement" in out_text

    rc_audit = module.main(["--audit-only", str(out_xlsx), "--preview-count", "1"])
    assert rc_audit == 0
    audit_text = capsys.readouterr().out
    assert '"header_19col_match": true' in audit_text
    assert '"fr_top10_all_native_core": false' in audit_text
