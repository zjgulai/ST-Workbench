"""社媒原生业务种子导入器、v5 路由、品线过滤与分析归类单元测试。"""

from __future__ import annotations

import base64
import csv
import io
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from openpyxl import Workbook  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.api.routes import topic_radar as topic_radar_routes
from data_intelligence_hub.collectors.outbound_policy import CollectionPolicyDenied
from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.schemas.topic_radar import (
    SocialSeedCommitResponse,
    SocialSeedParseResponse,
)
from data_intelligence_hub.services import social_seed_importer as importer
from data_intelligence_hub.services import topic_radar_service as svc
from data_intelligence_hub.services.topic_radar_analytics import (
    resolve_item_product_line,
)
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key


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


def _french_rows(
    *,
    header_row: int,
    data_rows: list[list[str]],
    banner: str = "Momcozy 法国 Instagram 标签词表（含关键词与标签填写说明）",
) -> list[list[str]]:
    rows: list[list[str]] = []
    for idx in range(1, header_row):
        if idx == 1:
            rows.append([banner])
        elif idx == 2:
            rows.append(["说明：请在下方按分类维护搜索词与标签，不要改动表头列名"])
        else:
            rows.append([""])
    rows.append(["品线", "分类", "搜索词", "标签", "备注"])
    rows.extend(data_rows)
    return rows


def _make_item(workspace_id: uuid.UUID, **overrides: Any) -> TopicRadarItem:
    keyword = str(overrides.get("keyword", "tire lait portable"))
    now = datetime(2026, 12, 29, 8, 0, tzinfo=UTC)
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
        "raw_metrics": {"deferred": True},
        "last_task_run_id": None,
        "last_raw_record_id": None,
        "last_collected_at": None,
        "next_scheduled_at": None,
        "last_collection_status": "deferred",
        "collection_revision": 0,
        "query_max_results": 8,
        "top_n": 20,
        "product_line": None,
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
        "usage_priority": "P2灵活选用",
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
async def route_env(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[SimpleNamespace]:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(
        engine, class_=AsyncSession, expire_on_commit=False
    )
    async with session_factory() as session:
        user = User(
            email=f"social-seed-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="not-used-in-test",
            name="Social Seed Owner",
        )
        session.add(user)
        await session.flush()
        workspace = Workspace(
            name="Social Seed Test WS",
            slug=f"social-seed-{uuid.uuid4().hex[:8]}",
            owner_id=user.id,
        )
        session.add(workspace)
        await session.flush()
        session.add(
            WorkspaceMember(
                workspace_id=workspace.id,
                user_id=user.id,
                role="owner",
            )
        )
        await session.commit()
        workspace_id = workspace.id
        user_id = user.id

    async def override_session() -> AsyncIterator[AsyncSession]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_session] = override_session
    monkeypatch.setattr(
        "data_intelligence_hub.api.deps.get_settings",
        lambda: SimpleNamespace(effective_demo_mode=False),
    )
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        client.cookies.set("access_token", create_access_token(user_id))
        yield SimpleNamespace(
            client=client,
            session_factory=session_factory,
            workspace_id=workspace_id,
            user_id=user_id,
        )
    app.dependency_overrides.pop(get_session, None)
    await engine.dispose()


def test_dynamic_header_row_7_and_row_3_skip_banners_and_comments() -> None:
    xlsx = _make_workbook_bytes(
        [
            (
                "吸奶器",
                _french_rows(
                    header_row=7,
                    data_rows=[["吸奶器", "产品词", "tire-lait mains libres", "#tirelait", ""]],
                ),
            ),
            (
                "暖奶器",
                _french_rows(
                    header_row=3,
                    data_rows=[["喂养 / 暖奶器", "功能词", "chauffe-biberon nomade", "", ""]],
                ),
            ),
            ("空白页", [[""], ["  "]]),
            ("仅说明页", [["这是导出说明，不包含任何词表字段"], ["请勿修改格式"]]),
        ]
    )
    parsed = importer.parse_social_seeds(
        file_content=xlsx,
        filename="Momcozy_法国INS标签词表_按品类.xlsx",
    )
    SocialSeedParseResponse.model_validate(parsed)

    by_sheet = {s["sheet_name"]: s for s in parsed["sheet_summaries"]}
    assert by_sheet["吸奶器"]["detected_header_row"] == 7
    assert by_sheet["吸奶器"]["parsed_count"] == 1
    assert by_sheet["暖奶器"]["detected_header_row"] == 3
    assert by_sheet["暖奶器"]["parsed_count"] == 1
    assert by_sheet["空白页"]["skipped"] is True
    assert by_sheet["空白页"]["skip_reason"] == "empty_sheet"
    assert by_sheet["仅说明页"]["skipped"] is True
    assert by_sheet["仅说明页"]["skip_reason"] == "no_header_row"
    assert parsed["parsed_count"] == 2
    assert parsed["default_platforms"] == ["instagram", "youtube", "tiktok"]


def test_french_16_sheets_splitting_home_and_three_platform_default() -> None:
    sheet_specs = [
        ("吸奶器", "吸奶器", "tire-lait portable", "吸奶器(P0)", "吸奶器(P0)", "吸奶器"),
        ("暖奶器", "喂养 / 暖奶器", "chauffe-biberon", "喂养(P0)", "喂养(P0)", "暖奶器"),
        (
            "奶瓶清洗机", "喂养 / 奶瓶清洗机", "stérilisateur biberon",
            "喂养(P0)", "喂养(P0)", "奶瓶清洗机",
        ),
        (
            "冻奶壶与储奶", "喂养 / 母乳储存", "conservation lait maternel",
            "喂养(P0)", "喂养(P0)", "冻奶壶与储奶",
        ),
        (
            "监视器", "婴幼儿 / 监视器", "écoute-bébé vidéo",
            "婴幼儿(P0)", "婴幼儿(P0)", "婴儿监视器",
        ),
        ("白噪音", "婴幼儿 / 白噪音", "bruit blanc bébé", "婴幼儿(P0)", "婴幼儿(P0)", "白噪音机"),
        (
            "吸鼻器", "婴幼儿 / 吸鼻器", "mouche-bébé électrique",
            "婴幼儿(P0)", "婴幼儿(P0)", "吸鼻器",
        ),
        (
            "体温贴与体温计", "婴幼儿 / 体温贴", "thermomètre bébé",
            "婴幼儿(P0)", "婴幼儿(P0)", "体温贴与体温计",
        ),
        (
            "哺乳内衣", "服纺 / 哺乳内衣", "soutien-gorge d'allaitement",
            "服纺(P1)", "服纺(P1)", "哺乳内衣",
        ),
        (
            "家纺与孕产织物", "服纺 / 家纺", "gigoteuse bébé",
            "服纺(P1)", "服纺(P1)", "家纺与孕产织物",
        ),
        (
            "推车", "出行 / 推车", "poussette compacte",
            "家纺与出行(P1)", "家纺与出行(P1)", "婴儿推车",
        ),
        (
            "婴儿背带", "出行 / 背带", "porte-bébé physiologique",
            "家纺与出行(P1)", "家纺与出行(P1)", "婴儿背带",
        ),
        (
            "摇椅与安抚椅", "家居 / 摇椅", "transat bébé",
            "家居", "家纺与出行(P1)", "摇椅与安抚椅",
        ),
        ("餐椅", "喂养 / 餐椅", "chaise haute bébé", "喂养(P0)", "喂养(P0)", "餐椅"),
        (
            "尿布桶与换尿布", "家居 / 尿布桶", "poubelle à couches",
            "家居", "家纺与出行(P1)", "尿布桶与换尿布",
        ),
        ("Working Moms人群", "跨品线 / 职场妈妈", "Working Moms", "跨品线", None, None),
    ]
    sheets = [
        (
            sheet_name,
            _french_rows(
                header_row=3 if sheet_name == "暖奶器" else 7,
                data_rows=[[raw_line, "品类词", kw, "", ""]],
            ),
        )
        for sheet_name, raw_line, kw, _, _, _ in sheet_specs
    ]
    xlsx = _make_workbook_bytes(sheets)
    parsed = importer.parse_social_seeds(
        file_content=xlsx,
        filename="法国 Instagram 标签词.xlsx",
    )
    assert parsed["parsed_count"] == 16
    by_sheet = {c["source_sheet"]: c for c in parsed["candidates"]}
    for sheet_name, raw_line, kw, exp_line, exp_canonical, exp_sub in sheet_specs:
        cand = by_sheet[sheet_name]
        assert cand["raw_product_line"] == raw_line
        assert cand["product_line"] == exp_line
        assert cand["canonical_product_line"] == exp_canonical
        assert cand["sub_category"] == exp_sub
        assert cand["keyword"] == kw
        assert cand["target_platforms"] == ["instagram", "youtube", "tiktok"]
        assert cand["source_market"] == "FR"

    diaper = by_sheet["尿布桶与换尿布"]
    assert diaper["product_line"] == "家居"
    assert diaper["canonical_product_line"] == "家纺与出行(P1)"
    assert diaper["sub_category"] == "尿布桶与换尿布"
    assert diaper["applicable_categories"] == ["尿布桶与换尿布"]

    wm = by_sheet["Working Moms人群"]
    assert wm["product_line"] == "跨品线"
    assert wm["scene_tag"] == "Working Moms"
    assert wm["native_language"] == "en"
    assert wm["needs_market_variant"] is True
    assert wm["keyword"] == "Working Moms"
    assert wm["hashtag"] == "#WorkingMoms"

    # 验证分析聚合：家居 -> 家纺与出行(P1)，跨品线 -> ""（即使词含 breastfeeding）
    ws_id = uuid.uuid4()
    home_item = _make_item(ws_id, product_line="家居", keyword="poubelle")
    assert resolve_item_product_line(home_item) == "家纺与出行(P1)"
    assert (
        resolve_item_product_line(
            _make_item(ws_id, product_line="跨品线", keyword="breastfeeding at work")
        )
        == ""
    )


def test_social_word_category_mappings_all_types() -> None:
    cases = [
        ("关联品类词", "品类词", "category"),
        ("内容词", "热点趋势词", "scenario"),
        ("场景词", "使用场景词", "scenario"),
        ("人群词", "人群标签", "audience"),
        ("品牌词", "品牌词", "product"),
        ("产品词", "产品词", "product"),
        ("功能词", "功能卖点词", "selling_point"),
        ("品类词", "品类词", "category"),
        ("痛点词", "用户需求词", "pain_point"),
        ("需求词", "用户需求词", "pain_point"),
        ("竞品词", "竞品词", "category"),
    ]
    lines = ["品线\t分类\t搜索词"]
    for idx, (raw_cat, _, _) in enumerate(cases):
        lines.append(f"吸奶器\t{raw_cat}\tmaman bébé {idx}")
    parsed = importer.parse_social_seeds(
        raw_text="\n".join(lines),
        filename="法国INS词表.tsv",
    )
    assert parsed["parsed_count"] == len(cases)
    for cand, (raw_cat, exp_tag, exp_word) in zip(parsed["candidates"], cases, strict=True):
        assert cand["word_category"] == raw_cat
        assert cand["tag_type"] == exp_tag
        assert cand["word_type"] == exp_word


def test_working_moms_non_native_english_zero_translation() -> None:
    raw_terms = [
        "Working Moms",
        "mompreneur",
        "working mum",
        "breastfeeding at work",
        "allaitement au travail",
    ]
    xlsx = _make_workbook_bytes(
        [
            (
                "Working Moms",
                _french_rows(
                    header_row=7,
                    data_rows=[["跨品线 / 职场妈妈", "人群词", t, "", ""] for t in raw_terms],
                ),
            )
        ]
    )
    parsed = importer.parse_social_seeds(
        file_content=xlsx,
        filename="Momcozy_法国INS标签词表_按品类.xlsx",
    )
    by_kw = {c["search_keyword"]: c for c in parsed["candidates"]}
    for en_term in ("Working Moms", "mompreneur", "working mum", "breastfeeding at work"):
        cand = by_kw[en_term]
        assert cand["scene_tag"] == "Working Moms"
        assert cand["native_language"] == "en"
        assert cand["needs_market_variant"] is True
        assert cand["keyword"] == en_term
        assert cand["source_search_keyword"] == en_term
    fr_cand = by_kw["allaitement au travail"]
    assert fr_cand["native_language"] == "fr"
    assert fr_cand["needs_market_variant"] is False
    assert fr_cand["scene_tag"] == "Working Moms"
    assert fr_cand["keyword"] == "allaitement au travail"


def test_us_tk_20_column_dimension_sheet_row_1() -> None:
    headers = [
        "标签", "推荐产品线", "推荐人群阶段", "含两年回填", "关注优先级",
        "母婴主榜曾上榜", "视频数", "列8", "列9", "列10",
        "列11", "列12", "列13", "列14", "列15",
        "列16", "列17", "列18", "列19", "列20",
    ]
    row1 = [
        "#breastpump", "吸奶器/哺乳, 泛母婴/生活", "产后妈妈", "是", "T1",
        "是", "1234", *([""] * 13),
    ]
    row2 = [
        "#workingmom", "泛母婴/生活", "职场阶段", "否", "T2",
        "否", "56", *([""] * 13),
    ]
    xlsx = _make_workbook_bytes([("Sheet1", [headers, row1, row2])])
    parsed = importer.parse_social_seeds(
        file_content=xlsx,
        filename="美国母婴TK核心标签维度表.xlsx",
    )
    assert parsed["sheet_summaries"][0]["detected_header_row"] == 1
    assert parsed["parsed_count"] == 2

    c1, c2 = parsed["candidates"]
    assert c1["source_market"] == "US"
    assert c1["reference_market"] == "US"
    assert c1["target_markets"] == ["UK", "FR", "DE", "IT", "ES", "PL"]
    assert c1["needs_market_variant"] is True
    assert c1["discovery_track"] == "tk_category_2y_top_videos"
    assert c1["product_line"] == "吸奶器(P0)"
    assert c1["sub_category"] == "吸奶器"
    assert c1["source_video_count"] == 1234
    assert c1["usage_priority"] == "P0必须使用"
    assert c1["target_platforms"] == ["instagram", "youtube", "tiktok"]
    assert c1["keyword"] == "#breastpump"

    assert c2["reference_market"] == "US"
    assert c2["needs_market_variant"] is True
    assert c2["discovery_track"] == "cross_market_variant"
    assert c2["product_line"] == "跨品线"
    assert c2["scene_tag"] == "Working Moms"
    assert c2["usage_priority"] == "P1重点推荐"
    assert c2["source_video_count"] == 56


def test_unified_v5_csv_roundtrip_utf8_sig_and_gb18030() -> None:
    headers = [
        "source_dataset", "source_sheet", "source_market", "target_markets",
        "target_platforms", "raw_product_line", "product_line", "sub_category",
        "scene_tag", "word_category", "search_keyword", "native_language",
        "needs_market_variant", "collection_strategy", "priority_hint",
    ]
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    writer.writerow([
        "Momcozy_法国INS标签词表_按品类.xlsx", "尿布桶与换尿布", "FR", "FR",
        "instagram|youtube|tiktok", "家居 / 尿布桶", "家居", "尿布桶与换尿布",
        "", "关联品类词", "poubelle à couches", "fr",
        "false", "three_platform_keyword_cooccurrence", "P1",
    ])
    writer.writerow([
        "美国母婴TK核心标签维度表.xlsx", "Sheet1", "US", "UK|FR|DE|IT|ES|PL",
        "instagram|youtube|tiktok", "睡眠/床品", "家纺与出行(P1)", "家纺与孕产织物",
        "夜间育儿", "核心标签", "babysleep", "en",
        "true", "tk_category_2y_top_videos", "P0",
    ])
    csv_bytes = buf.getvalue().encode("utf-8-sig")
    parsed = importer.parse_social_seeds(
        file_content=csv_bytes,
        filename="social_seeds_unified_v5.csv",
    )
    assert parsed["source_format"] == "csv"
    assert parsed["parsed_count"] == 2
    fr_row, us_row = parsed["candidates"]
    assert fr_row["product_line"] == "家居"
    assert fr_row["canonical_product_line"] == "家纺与出行(P1)"
    assert fr_row["sub_category"] == "尿布桶与换尿布"
    assert fr_row["tag_type"] == "品类词"
    assert us_row["reference_market"] == "US"
    assert us_row["needs_market_variant"] is True
    assert us_row["discovery_track"] == "tk_category_2y_top_videos"
    assert us_row["scene_tag"] == "夜间育儿"
    assert us_row["target_markets"] == ["UK", "FR", "DE", "IT", "ES", "PL"]

    # 验证 GB18030 解码路径（不含法语重音符）
    gb_text = "品线,分类,搜索词\n家居 / 摇椅,场景词,baby bouncer\n"
    gb_parsed = importer.parse_social_seeds(
        file_content=gb_text.encode("gb18030"),
        filename="法国种子.csv",
    )
    assert gb_parsed["parsed_count"] == 1
    assert gb_parsed["candidates"][0]["product_line"] == "家居"
    assert gb_parsed["candidates"][0]["sub_category"] == "摇椅与安抚椅"


def test_analytics_new_v5_subcategory_keywords_and_lange_boundary() -> None:
    ws_id = uuid.uuid4()
    cases = [
        ("conservation lait maternel", "喂养(P0)"),
        ("冻奶壶", "喂养(P0)"),
        ("chaise haute", "喂养(P0)"),
        ("餐椅", "喂养(P0)"),
        ("thermomètre bébé", "婴幼儿(P0)"),
        ("体温贴", "婴幼儿(P0)"),
        ("poubelle à couches", "家纺与出行(P1)"),
        ("table à langer", "家纺与出行(P1)"),
        ("尿布桶", "家纺与出行(P1)"),
        ("transat bébé", "家纺与出行(P1)"),
        ("摇椅", "家纺与出行(P1)"),
        ("gigoteuse", "服纺(P1)"),
        ("lange bébé", "服纺(P1)"),
        ("孕产织物", "服纺(P1)"),
    ]
    for phrase, expected_line in cases:
        item = _make_item(ws_id, product_line=None, applicable_categories=[], keyword=phrase)
        assert resolve_item_product_line(item) == expected_line, f"mismatch for {phrase}"


@pytest.mark.asyncio
async def test_commit_defer_preserves_v5_fields_and_product_line_filters(
    route_env: SimpleNamespace,
) -> None:
    async with route_env.session_factory() as session:
        workspace = await session.get(Workspace, route_env.workspace_id)
        assert workspace is not None
        outcome = await importer.commit_social_seeds(
            session,
            workspace,
            candidates=[
                {
                    "keyword": "poubelle à couches",
                    "product_line": "家居",
                    "sub_category": "尿布桶与换尿布",
                    "word_category": "关联品类词",
                    "source_market": "FR",
                    "discovery_track": "business_seed",
                    "source_search_keyword": "poubelle à couches",
                },
                {
                    "keyword": "Working Moms",
                    "product_line": "跨品线",
                    "scene_tag": "Working Moms",
                    "word_category": "人群词",
                    "source_market": "FR",
                    "reference_market": "US",
                    "needs_market_variant": True,
                    "discovery_track": "tk_category_2y_top_videos",
                    "source_video_count": 42,
                    "target_platforms": ["tiktok"],
                },
            ],
            collect_mode="defer",
        )
        assert outcome.items_created == 4  # 3 platforms for FR + 1 for tiktok
        assert outcome.runs == ()

        # 再次以默认 business_seed 更新同市场同平台词条时不得覆盖已有的 tk_category_2y_top_videos
        re_outcome = await importer.commit_social_seeds(
            session,
            workspace,
            candidates=[
                {
                    "keyword": "Working Moms",
                    "product_line": "跨品线",
                    "source_market": "FR",
                    "discovery_track": "business_seed",
                    "target_platforms": ["tiktok"],
                }
            ],
            collect_mode="defer",
        )
        assert re_outcome.items_created == 0
        assert re_outcome.items_updated == 1
        rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == route_env.workspace_id
                    )
                )
            )
            .scalars()
            .all()
        )
        wm = next(r for r in rows if r.keyword == "Working Moms")
        assert wm.product_line == "跨品线"
        assert wm.scene_tag == "Working Moms"
        assert wm.discovery_track == "tk_category_2y_top_videos"
        assert wm.source_video_count == 42
        assert wm.reference_market == "US"
        assert wm.needs_market_variant is True
        assert wm.data_origin == "manual_import"
        assert wm.last_collection_status == "deferred"
        assert wm.auto_update_enabled is False

        home_rows, home_total = await svc.list_items(
            session,
            route_env.workspace_id,
            svc.TopicItemFilters(product_line="家居"),
        )
        assert home_total == 3
        assert {r.product_line for r in home_rows} == {"家居"}
        assert home_rows[0].applicable_categories == ["尿布桶与换尿布"]

        matrix_rows, matrix_total = await svc.list_items(
            session,
            route_env.workspace_id,
            svc.TopicItemFilters(product_line="家纺与出行(P1)"),
        )
        assert matrix_total == 3
        assert {r.product_line for r in matrix_rows} == {"家居"}

        cross_rows, cross_total = await svc.list_items(
            session,
            route_env.workspace_id,
            svc.TopicItemFilters(product_line="跨品线"),
        )
        assert cross_total == 1
        assert cross_rows[0].scene_tag == "Working Moms"


@pytest.mark.asyncio
async def test_commit_live_mode_enforces_outbound_policy_gate(
    route_env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[str] = []
    refreshed: list[uuid.UUID] = []

    def deny_collector(collector_type: str) -> None:
        calls.append(collector_type)
        raise CollectionPolicyDenied("当前执行环境为离线模式")

    async def fake_refresh(
        session: AsyncSession, workspace: Workspace, item_id: uuid.UUID
    ) -> Any:
        refreshed.append(item_id)
        return SimpleNamespace(
            run=svc.CollectionRunSummary(
                task_run_id=uuid.uuid4(),
                task_id=uuid.uuid4(),
                source_id=uuid.uuid4(),
                platform="instagram",
                keyword="tire lait",
                status="success",
                records_count=1,
                error_message=None,
                raw_record_ids=("r1",),
            )
        )

    monkeypatch.setattr(importer, "assert_collector_allowed", deny_collector)
    monkeypatch.setattr(svc, "refresh_item", fake_refresh)

    async with route_env.session_factory() as session:
        workspace = await session.get(Workspace, route_env.workspace_id)
        assert workspace is not None
        with pytest.raises(CollectionPolicyDenied):
            await importer.commit_social_seeds(
                session,
                workspace,
                candidates=[{"keyword": "tire lait", "target_platforms": ["instagram"]}],
                collect_mode="live_now",
            )
    assert calls == ["tikhub_social"]
    assert refreshed == []

    # 放行后 live_p0_only 仅刷新 P0 词条，且先调用门禁。
    allow_calls: list[str] = []
    monkeypatch.setattr(
        importer, "assert_collector_allowed", lambda ct: allow_calls.append(ct)
    )
    async with route_env.session_factory() as session:
        workspace = await session.get(Workspace, route_env.workspace_id)
        assert workspace is not None
        outcome = await importer.commit_social_seeds(
            session,
            workspace,
            candidates=[
                {
                    "keyword": "tire lait p0",
                    "priority_hint": "P0",
                    "target_platforms": ["instagram"],
                },
                {
                    "keyword": "tire lait p2",
                    "priority_hint": "P2",
                    "target_platforms": ["instagram"],
                },
            ],
            collect_mode="live_p0_only",
        )
    assert allow_calls == ["tikhub_social"]
    assert len(refreshed) == 1
    assert len(outcome.runs) == 1
    assert outcome.items_created == 2


@pytest.mark.asyncio
async def test_routes_social_seeds_parse_commit_and_seo_regression(
    route_env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    client: AsyncClient = route_env.client
    xlsx = _make_workbook_bytes(
        [
            (
                "尿布桶与换尿布",
                _french_rows(
                    header_row=7,
                    data_rows=[["家居 / 尿布桶", "关联品类词", "poubelle à couches", "", ""]],
                ),
            )
        ]
    )

    # JSON base64 解析
    resp_json = await client.post(
        "/api/topic-radar/social-seeds/parse",
        json={
            "file_base64": base64.b64encode(xlsx).decode("ascii"),
            "filename": "法国 Instagram 标签词.xlsx",
            "source_market": "FR",
        },
    )
    assert resp_json.status_code == 200, resp_json.text
    parsed_json = SocialSeedParseResponse.model_validate(resp_json.json())
    assert parsed_json.parsed_count == 1
    assert parsed_json.candidates[0].product_line == "家居"
    assert parsed_json.candidates[0].canonical_product_line == "家纺与出行(P1)"
    assert parsed_json.candidates[0].target_platforms == ["instagram", "youtube", "tiktok"]
    assert parsed_json.quota_estimate is not None
    assert parsed_json.quota_estimate.total_platform_pairs == 3

    # Multipart 上传解析
    resp_mp = await client.post(
        "/api/topic-radar/social-seeds/parse",
        files={
            "file": (
                "法国 Instagram 标签词.xlsx",
                xlsx,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
        data={"source_market": "FR"},
    )
    assert resp_mp.status_code == 200, resp_mp.text
    parsed_mp = SocialSeedParseResponse.model_validate(resp_mp.json())
    assert parsed_mp.parsed_count == 1

    # Commit defer 模式
    resp_commit = await client.post(
        "/api/topic-radar/social-seeds/commit",
        json={
            "candidates": [c.model_dump() for c in parsed_mp.candidates],
            "collect_mode": "defer",
        },
    )
    assert resp_commit.status_code == 200, resp_commit.text
    committed = SocialSeedCommitResponse.model_validate(resp_commit.json())
    assert committed.items_created == 3
    assert committed.collect_mode == "defer"

    # Commit live_now 在策略拒绝时返回 403
    monkeypatch.setattr(
        importer,
        "assert_collector_allowed",
        lambda _ct: (_ for _ in ()).throw(CollectionPolicyDenied("离线模式禁止实网")),
    )
    resp_denied = await client.post(
        "/api/topic-radar/social-seeds/commit",
        json={
            "candidates": [{"keyword": "poubelle à couches", "target_platforms": ["instagram"]}],
            "collect_mode": "live_now",
        },
    )
    assert resp_denied.status_code == 403, resp_denied.text
    assert resp_denied.json()["detail"]["code"] == "collection_policy_denied"

    # 列表端点返回 6 个 v5 字段
    resp_list = await client.get(
        "/api/topic-radar/items", params={"product_line": "家纺与出行(P1)"}
    )
    assert resp_list.status_code == 200, resp_list.text
    items = resp_list.json()["items"]
    assert len(items) == 3
    assert items[0]["product_line"] == "家居"
    assert items[0]["discovery_track"] == "business_seed"
    assert items[0]["source_video_count"] == 0
    assert items[0]["needs_market_variant"] is False

    # 回归验证：旧 /seo-keywords/parse 依然可用
    seo_resp = await client.post(
        "/api/topic-radar/seo-keywords/parse",
        json={
            "raw_text": (
                "国家\t品线\t品类\t词类\t功能/场景细分\t英语翻译参考\t本地语SEO词\n"
                "UK\t吸奶器(P0)\t吸奶器\t品类词\t可穿戴\thands free pump\twearable breast pump"
            )
        },
    )
    assert seo_resp.status_code == 200, seo_resp.text
    assert seo_resp.json()["parsed_count"] == 1


def test_item_response_backward_compatible_without_v5_attrs() -> None:
    now = datetime(2026, 12, 29, 8, 0, tzinfo=UTC)
    legacy_fake = SimpleNamespace(
        id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        profile_id=None,
        platform="instagram",
        locale="fr-FR",
        category_line="mother_baby",
        word_type="product",
        keyword="tire lait",
        normalized_key="tire lait",
        seed_keyword="tire lait",
        source_type="import",
        status="candidate",
        auto_update_enabled=False,
        top_n=20,
        primary_volume=0,
        primary_unit="帖子量",
        secondary_volume=0,
        secondary_unit="aux",
        heat_score=0.0,
        heat_delta=None,
        raw_metrics={},
        last_task_run_id=None,
        last_raw_record_id=None,
        last_collected_at=None,
        next_scheduled_at=None,
        last_collection_status="deferred",
        collection_revision=0,
        query_max_results=8,
        meaning_zh=None,
        heat_trend="待观察",
        country_code="FR",
        stat_caliber="帖子量",
        tag_type="产品词",
        applicable_categories=[],
        target_audiences=[],
        relevance_level="中",
        usage_priority="P2灵活选用",
        marketing_channels=[],
        owner_name=None,
        previous_primary_volume=None,
        product_line="吸奶器(P0)",
        sub_scenario=None,
        english_ref=None,
        seo_seed_keyword=None,
        data_origin="manual_import",
        volume_caliber_note=None,
        sample_posts=[],
        created_at=now,
        updated_at=now,
    )
    resp = topic_radar_routes._item_response(legacy_fake)
    assert resp.scene_tag is None
    assert resp.discovery_track == "business_seed"
    assert resp.source_search_keyword is None
    assert resp.source_video_count == 0
    assert resp.reference_market is None
    assert resp.needs_market_variant is False


@pytest.mark.asyncio
async def test_fr_magnitude_and_tag_and_us_tk_20_col_benchmark_fidelity(
    route_env: SimpleNamespace,
) -> None:
    # 1) 法国 INS 词表：保留 标签、解析多种 量级 形态并保存 source_magnitude_raw
    fr_xlsx = _make_workbook_bytes(
        [
            (
                "暖奶器",
                [
                    ["说明"],
                    ["词库说明"],
                    ["品线", "分类", "搜索词", "标签", "量级"],
                    ["喂养 / 暖奶器", "品类词", "biberon", "#biberon", "342,620 帖（第三方）"],
                    [
                        "喂养 / 暖奶器",
                        "品类词",
                        "chauffe-biberon",
                        "#chauffebiberon",
                        "≥1 帖（原生样本）",
                    ],
                    [
                        "喂养 / 暖奶器",
                        "品类词",
                        "stérilisateur",
                        "#sterilisateur",
                        "~200K（原表历史参考）",
                    ],
                ],
            )
        ]
    )
    fr_parsed = importer.parse_social_seeds(
        file_content=fr_xlsx,
        filename="Momcozy_法国INS标签词表_按品类.xlsx",
    )
    assert fr_parsed["parsed_count"] == 3
    by_kw = {c["search_keyword"]: c for c in fr_parsed["candidates"]}
    assert by_kw["biberon"]["hashtag"] == "#biberon"
    assert by_kw["biberon"]["source_search_keyword"] == "biberon"
    assert by_kw["biberon"]["primary_volume"] == 342_620
    assert by_kw["biberon"]["raw_metrics"]["source_magnitude_raw"] == "342,620 帖（第三方）"
    assert "342,620" in (by_kw["biberon"]["volume_caliber_note"] or "")

    assert by_kw["chauffe-biberon"]["hashtag"] == "#chauffebiberon"
    assert by_kw["chauffe-biberon"]["primary_volume"] == 1
    assert by_kw["stérilisateur"]["hashtag"] == "#sterilisateur"
    assert by_kw["stérilisateur"]["primary_volume"] == 200_000

    # 2) 美国 TK 20 列全量基准指标保真解析
    us_headers = [
        "标签", "是否有存量视频", "库内唯一视频数", "首末采集日", "含两年回填",
        "回填视频数", "广告占比%", "平均bgm时长秒", "商业音乐占比%", "原声占比%",
        "进过每日池", "池内首末日", "平台累计Posts", "平台累计Views", "母婴主榜曾上榜",
        "关注状态", "关注优先级", "推荐产品线", "推荐人群阶段", "广告生态判定",
    ]
    us_row = [
        "#momcozylife", "是", 1363, "2026-09-15 ~ 2026-12-26", "是",
        12, 14.7, 50.2, 90.01, 87.31,
        "是", "2026-09-14 ~ 2026-11-04", 232676, 236750643, "是",
        "未关注", "T1", "吸奶器/哺乳", "家庭/父母", "混合种草区",
    ]
    us_xlsx = _make_workbook_bytes([("Sheet1", [us_headers, us_row])])
    us_parsed = importer.parse_social_seeds(
        file_content=us_xlsx,
        filename="美国母婴TK核心标签维度表.xlsx",
    )
    assert us_parsed["parsed_count"] == 1
    cand = us_parsed["candidates"][0]
    assert cand["primary_volume"] == 236_750_643
    assert cand["secondary_volume"] == 232_676
    assert cand["source_video_count"] == 12
    assert cand["reference_market"] == "US"
    assert cand["needs_market_variant"] is True
    bench = cand["raw_metrics"]["us_tk_benchmark"]
    assert bench["unique_video_count"] == 1363
    assert bench["ad_ratio_pct"] == 14.7
    assert bench["avg_bgm_seconds"] == 50.2
    assert bench["commercial_music_pct"] == 90.01
    assert bench["original_audio_pct"] == 87.31
    assert bench["watch_status"] == "未关注"
    assert bench["ad_ecology_label"] == "混合种草区"
    assert "236,750,643 Views" in (cand["volume_caliber_note"] or "")

    # 3) commit_social_seeds 落库透传 + MC 人工决策幂等保护
    async with route_env.session_factory() as session:
        workspace = await session.get(Workspace, route_env.workspace_id)
        assert workspace is not None
        await importer.commit_social_seeds(
            session,
            workspace,
            candidates=[by_kw["biberon"], cand],
            platforms=["tiktok"],
            collect_mode="defer",
        )
        rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == route_env.workspace_id
                    )
                )
            )
            .scalars()
            .all()
        )
        by_norm_plat = {(r.normalized_key, r.platform): r for r in rows}
        bib = by_norm_plat[("biberon", "instagram")]
        assert bib.primary_volume == 342_620
        assert bib.raw_metrics["source_platform"] == "instagram"
        assert bib.raw_metrics["source_magnitude_raw"] == "342,620 帖（第三方）"
        assert bib.raw_metrics["volume_caliber_type"] == "authoritative_seed_retained"
        assert bib.volume_caliber_note is not None
        for derived_plat in ("youtube", "tiktok"):
            bib_other = by_norm_plat[("biberon", derived_plat)]
            assert bib_other.primary_volume == 0
            assert bib_other.secondary_volume == 0
            assert bib_other.volume_caliber_note == "未获取本平台声量，待实网采集"
            assert bib_other.raw_metrics["source_platform"] == "instagram"
            assert bib_other.raw_metrics["volume_caliber_type"] == "pending_platform_verify"
            assert "source_magnitude_raw" not in bib_other.raw_metrics

        mom = by_norm_plat[("momcozylife", "tiktok")]
        assert mom.primary_volume == 236_750_643
        assert mom.secondary_volume == 232_676
        assert mom.source_video_count == 12
        assert mom.reference_market == "US"
        assert mom.needs_market_variant is True
        assert mom.raw_metrics["us_tk_benchmark"]["ad_ecology_label"] == "混合种草区"
        assert mom.raw_metrics["volume_caliber_type"] == "us_tk_platform_total"
        for other_plat in ("instagram", "youtube"):
            mom_other = by_norm_plat[("momcozylife", other_plat)]
            assert mom_other.primary_volume == 0
            assert mom_other.secondary_volume == 0
            assert mom_other.volume_caliber_note == "未获取本平台声量（见TT行）"
            assert "volume_caliber_type" not in mom_other.raw_metrics

        # 模拟 MC 人工治理决策
        bib.status = "monitored"
        bib.usage_priority = "P0必须使用"
        bib.auto_update_enabled = True
        bib.owner_name = "Bob MC"
        await session.commit()

        # 再次导入同名种子不得覆盖 MC 人工决策
        await importer.commit_social_seeds(
            session,
            workspace,
            candidates=[
                {
                    **by_kw["biberon"],
                    "priority_hint": "P2",
                    "usage_priority": "P2灵活选用",
                    "primary_volume": 500_000,
                }
            ],
            platforms=["tiktok"],
            collect_mode="defer",
        )
        refreshed = await session.get(TopicRadarItem, bib.id)
        assert refreshed is not None
        assert refreshed.status == "monitored"
        assert refreshed.usage_priority == "P0必须使用"
        assert refreshed.auto_update_enabled is True
        assert refreshed.owner_name == "Bob MC"
        assert refreshed.primary_volume == 500_000
        assert refreshed.previous_primary_volume == 342_620
