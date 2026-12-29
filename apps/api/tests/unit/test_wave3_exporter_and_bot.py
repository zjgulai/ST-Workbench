"""Wave 3 四-Sheet 业务交付大宽表导出审计与飞书群机器人批量写入单元测试。"""

from __future__ import annotations

import io
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from openpyxl import Workbook, load_workbook  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services.social_bot_mutations import (
    apply_feishu_bot_mutations,
    clear_bot_idempotency_cache,
)
from data_intelligence_hub.services.social_wide_table_exporter import (
    FORBIDDEN_ENGINEERING_JARGON,
    SHEET_1_FR_POOL,
    SHEET_1_HEADERS,
    SHEET_2_BANNER_TEXT,
    SHEET_2_HEADERS,
    SHEET_2_WORKING_MOMS,
    SHEET_3_HEADERS,
    SHEET_3_TK2Y_EU_VARIANTS,
    SHEET_4_EXCLUDED_NO_CONTENT,
    SHEET_4_HEADERS,
    audit_v5_wide_table_xlsx,
    build_v5_wide_table_xlsx,
    export_v5_candidate_pool_xlsx,
)
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key

NOW = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)


def _item(
    workspace_id: uuid.UUID,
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
    source_video_count: int = 0,
    primary_volume: int = 0,
    secondary_volume: int = 0,
    status: str = "candidate",
    auto_update_enabled: bool = False,
    usage_priority: str = "P1重点推荐",
    target_audiences: list[str] | None = None,
    applicable_categories: list[str] | None = None,
    sample_posts: list[dict[str, Any]] | None = None,
    raw_metrics: dict[str, Any] | None = None,
    volume_caliber_note: str | None = None,
    reference_market: str | None = None,
    needs_market_variant: bool = False,
    data_origin: str = "live_monid",
) -> TopicRadarItem:
    return TopicRadarItem(
        id=uuid.uuid4(),
        workspace_id=workspace_id,
        profile_id=None,
        platform=platform,
        locale=locale,
        category_line="mother_baby",
        word_type="product",
        keyword=keyword,
        normalized_key=normalize_topic_key(keyword),
        seed_keyword=keyword,
        source_type="import",
        status=status,
        auto_update_enabled=auto_update_enabled,
        primary_volume=primary_volume,
        primary_unit="posts",
        secondary_volume=secondary_volume,
        secondary_unit="aux",
        heat_score=50.0,
        heat_delta=None,
        raw_metrics=dict(raw_metrics or {}),
        collection_revision=0,
        query_max_results=8,
        top_n=20,
        product_line=product_line,
        sub_scenario=sub_scenario,
        english_ref=None,
        seo_seed_keyword=None,
        meaning_zh=None,
        heat_trend="待观察",
        country_code=country_code,
        stat_caliber=(
            "帖子量"
            if platform == "instagram"
            else ("浏览量" if platform == "tiktok" else "视频量")
        ),
        tag_type="产品词",
        applicable_categories=list(applicable_categories or []),
        target_audiences=list(target_audiences or []),
        relevance_level="高",
        usage_priority=usage_priority,
        marketing_channels=[],
        owner_name=None,
        data_origin=data_origin,
        volume_caliber_note=volume_caliber_note,
        sample_posts=list(sample_posts or []),
        scene_tag=scene_tag,
        discovery_track=discovery_track,
        source_search_keyword=source_search_keyword or keyword,
        source_video_count=source_video_count,
        reference_market=reference_market,
        needs_market_variant=needs_market_variant,
    )


@pytest_asyncio.fixture
async def db_session() -> AsyncIterator[tuple[AsyncSession, Workspace]]:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    async with session_factory() as session:
        user = User(
            id=uuid.uuid4(),
            email="bot-test@example.com",
            password_hash="x",
            name="Bot Tester",
            status="active",
        )
        session.add(user)
        await session.flush()
        workspace = Workspace(
            id=uuid.uuid4(),
            name="Wave 3 Test WS",
            slug=f"w3-{uuid.uuid4().hex[:8]}",
            owner_id=user.id,
        )
        session.add(workspace)
        await session.commit()
        clear_bot_idempotency_cache()
        yield session, workspace
        clear_bot_idempotency_cache()
    await engine.dispose()


def _sample_dataset(ws_id: uuid.UUID) -> list[TopicRadarItem]:
    return [
        # FR NFC twin pair 1 + IG dead link + formula injection + jargon in note
        _item(
            ws_id,
            keyword="#mamanorganisee",
            platform="instagram",
            country_code="FR",
            product_line="跨品线",
            scene_tag="Working Moms",
            source_search_keyword="=SUM(A1:A2)",
            primary_volume=12000,
            secondary_volume=450,
            source_video_count=9,
            volume_caliber_note="business_seed 保留 authoritative_seed_retained 声量",
            sample_posts=[
                {"url": "https://www.instagram.com/p/1234567890/", "view_count": 5000},
                {"url": "https://instagram.com/p/98765/?igsh=foo", "view_count": 3000},
                {"url": "https://www.instagram.com/p/DC1abcXYZ99/", "view_count": 8000},
            ],
            raw_metrics={
                "increment_source": "业务原表存量验证",
                "local_validation_status": "法国业务原表已核验",
                "related_product_lines": ["吸奶器(P0)", "喂养(P0)"],
                "supplemental_keywords": ["routine du matin", "organisation famille"],
                "volume_caliber_type": "authoritative_seed_retained",
                "avg_engagement": 450,
            },
        ),
        _item(
            ws_id,
            keyword="#mamanorganisée",
            platform="instagram",
            country_code="",
            locale="fr-FR",
            product_line="跨品线",
            scene_tag="Working Moms",
            source_search_keyword="+maman organisee",
            primary_volume=8500,
            source_video_count=5,
            raw_metrics={
                "increment_source": "三平台共现新发现",
                "local_validation_status": "实网共现待业务复核",
                "related_product_lines": ["家纺与出行(P1)"],
            },
        ),
        # FR NFC twin pair 2 & 3
        _item(ws_id, keyword="#mamanepanouie", platform="tiktok", primary_volume=3000),
        _item(ws_id, keyword="#mamanépanouie", platform="tiktok", primary_volume=2500),
        _item(ws_id, keyword="#sommeilbebe", platform="youtube", product_line="婴幼儿(P0)"),
        _item(ws_id, keyword="#sommeilbébé", platform="youtube", product_line="婴幼儿(P0)"),
        # FR expert supplement + formula trigger in search keyword + spaced input double-guard
        _item(
            ws_id,
            keyword="charge mentale",
            platform="instagram",
            country_code="FR",
            product_line="跨品线",
            scene_tag="Working Moms",
            source_search_keyword="@charge_mentale",
            discovery_track="ig_post_expansion",
            raw_metrics={
                "is_working_moms_expert_supplement": True,
                "increment_source": "三平台共现新发现",
                "local_validation_status": "实网共现待业务复核",
                "related_product_lines": ["婴幼儿(P0)", "吸奶器(P0)"],
                "volume_caliber_type": "sample_window_cooccurrence",
            },
        ),
        # FR inferred Working Moms + formula '-'
        _item(
            ws_id,
            keyword="#tirerlaitbureau",
            platform="youtube",
            country_code="FR",
            product_line="吸奶器(P0)",
            source_search_keyword="-tire lait bureau",
            discovery_track="yt_video_expansion",
            raw_metrics={
                "inferred_scenes": ["Working Moms", "夜间育儿"],
                "scene_evidence_counts": {"Working Moms": 4, "夜间育儿": 2},
                "increment_source": "帖子场景推理补充",
                "volume_caliber_type": "sample_window_cooccurrence",
            },
        ),
        # FR target_audiences only Working Moms
        _item(
            ws_id,
            keyword="#repriseboulot",
            platform="tiktok",
            country_code="FR",
            product_line="喂养(P0)",
            target_audiences=["职场妈妈"],
            source_search_keyword="\treprise",
        ),
        # EU Working Moms native variants (UK/DE/IT/ES/PL)
        _item(
            ws_id,
            keyword="#WorkingMum",
            platform="tiktok",
            locale="en-GB",
            country_code="UK",
            product_line="跨品线",
            scene_tag="Working Moms",
            discovery_track="cross_market_variant",
            source_search_keyword="working mum",
            source_video_count=12,
            primary_volume=92000,
            raw_metrics={
                "increment_source": "欧站小语种变体",
                "local_validation_status": "待当地业务方校验",
                "volume_caliber_type": "tt_sample_cumulative_plays",
                "related_product_lines": ["吸奶器(P0)"],
            },
        ),
        _item(
            ws_id,
            keyword="#BerufstätigeMama",
            platform="tiktok",
            locale="de-DE",
            country_code="DE",
            product_line="跨品线",
            scene_tag="Working Moms",
            discovery_track="cross_market_variant",
            source_search_keyword="berufstätige Mama",
            source_video_count=8,
            primary_volume=41000,
            raw_metrics={"local_validation_status": "待当地业务方校验"},
        ),
        _item(
            ws_id,
            keyword="#MammaLavoratrice",
            platform="tiktok",
            locale="it-IT",
            country_code="IT",
            product_line="跨品线",
            scene_tag="Working Moms",
            discovery_track="cross_market_variant",
            source_search_keyword="mamma lavoratrice",
            source_video_count=6,
            primary_volume=28000,
        ),
        _item(
            ws_id,
            keyword="#MamáTrabajadora",
            platform="tiktok",
            locale="es-ES",
            country_code="ES",
            product_line="跨品线",
            scene_tag="Working Moms",
            discovery_track="cross_market_variant",
            source_search_keyword="mamá trabajadora",
            source_video_count=7,
            primary_volume=35000,
        ),
        _item(
            ws_id,
            keyword="#PracującaMama",
            platform="tiktok",
            locale="pl-PL",
            country_code="PL",
            product_line="跨品线",
            scene_tag="Working Moms",
            discovery_track="cross_market_variant",
            source_search_keyword="pracująca mama",
            source_video_count=5,
            primary_volume=19000,
        ),
        # US TK 2-year evergreen retained core line row
        _item(
            ws_id,
            keyword="#WearableBreastPump",
            platform="tiktok",
            locale="en-US",
            country_code="US",
            product_line="吸奶器(P0)",
            discovery_track="tk_category_2y_top_videos",
            reference_market="US",
            source_search_keyword="wearable breast pump",
            source_video_count=15,
            primary_volume=9_500_000,
            secondary_volume=12000,
            raw_metrics={
                "increment_source": "TK两年爆款聚合",
                "local_validation_status": "美国跨市场参考（需本土化变体）",
                "volume_caliber_type": "us_tk_platform_total",
                "us_tk_benchmark": {
                    "backfill_video_count": 15,
                    "platform_total_views": 9_500_000,
                    "platform_total_posts": 12000,
                    "ad_ecology_label": "高商业化",
                    "recommended_product_line": "吸奶器(P0)",
                },
            },
        ),
        # EU core line cross_market_variant matching US benchmark tag
        _item(
            ws_id,
            keyword="#WearableBreastPump",
            platform="tiktok",
            locale="de-DE",
            country_code="DE",
            product_line="吸奶器(P0)",
            discovery_track="cross_market_variant",
            source_search_keyword="elektrische Milchpumpe",
            source_video_count=11,
            primary_volume=150_000,
            raw_metrics={
                "increment_source": "欧站小语种变体",
                "local_validation_status": "待当地业务方校验",
                "volume_caliber_type": "tt_sample_cumulative_plays",
            },
        ),
        # Minor-line noise items that MUST be excluded from Sheets 1, 2, 3
        _item(
            ws_id,
            keyword="#kidscartoon",
            platform="tiktok",
            locale="en-US",
            country_code="US",
            product_line="玩具早教",
            discovery_track="tk_category_2y_top_videos",
            status="archived",
            usage_priority="不建议使用",
            raw_metrics={"out_of_scope_minor_line": True},
        ),
        _item(
            ws_id,
            keyword="#reborn",
            platform="tiktok",
            locale="en-US",
            country_code="US",
            product_line="泛母婴/生活",
            discovery_track="tk_category_2y_top_videos",
            status="archived",
            usage_priority="不建议使用",
            raw_metrics={"out_of_scope_minor_line": False},
        ),
        _item(
            ws_id,
            keyword="#EarlyToyUS",
            platform="tiktok",
            locale="en-US",
            country_code="US",
            product_line="喂养(P0)",
            discovery_track="tk_category_2y_top_videos",
            raw_metrics={
                "us_tk_benchmark": {"recommended_product_line": "玩具早教 / 益智"},
            },
        ),
        _item(
            ws_id,
            keyword="#MinorFRNoise",
            platform="instagram",
            country_code="FR",
            product_line="吸奶器(P0)",
            raw_metrics={"out_of_scope_minor_line": True},
        ),
        # Excluded zero-content items -> Sheet 4 only
        _item(
            ws_id,
            keyword="#LaktatorKwantowyZx99q",
            platform="tiktok",
            locale="pl-PL",
            country_code="PL",
            product_line="吸奶器(P0)",
            discovery_track="cross_market_variant",
            source_search_keyword="laktator kwantowy zx99q",
            status="archived",
            auto_update_enabled=False,
            usage_priority="不建议使用",
            raw_metrics={
                "excluded_no_content": True,
                "excluded_reason": "cross_market_variant 检索返回0条有效母婴内容",
                "excluded_at": "2026-12-29T12:00:00+00:00",
                "excluded_track": "eu_variants",
                "local_validation_status": "无有效内容已自动排除",
            },
        ),
        _item(
            ws_id,
            keyword="#StillbhBüroklammerXz88q",
            platform="tiktok",
            locale="de-DE",
            country_code="DE",
            product_line="服纺(P1)",
            discovery_track="cross_market_variant",
            source_search_keyword="stillbh büroklammer xz88q",
            status="archived",
            auto_update_enabled=False,
            usage_priority="不建议使用",
            raw_metrics={
                "excluded_no_content": True,
                "excluded_reason": "检索返回0条有效母婴内容",
                "excluded_at": "2026-12-29T12:01:00+00:00",
                "excluded_track": "fr_3platform",
                "local_validation_status": "无有效内容已自动排除",
            },
        ),
    ]


def test_build_and_audit_4_sheet_wide_table_xlsx() -> None:
    ws_id = uuid.uuid4()
    xlsx_bytes = build_v5_wide_table_xlsx(_sample_dataset(ws_id), exported_at=NOW)
    report = audit_v5_wide_table_xlsx(xlsx_bytes)

    assert report["file_size_bytes"] == len(xlsx_bytes)
    assert list(report["sheets"].keys()) == [
        SHEET_1_FR_POOL,
        SHEET_2_WORKING_MOMS,
        SHEET_3_TK2Y_EU_VARIANTS,
        SHEET_4_EXCLUDED_NO_CONTENT,
    ]
    assert report["sheets"][SHEET_1_FR_POOL]["headers"] == list(SHEET_1_HEADERS)
    assert report["sheets"][SHEET_1_FR_POOL]["cols"] == 19
    assert report["sheets"][SHEET_1_FR_POOL]["rows"] == 9
    assert report["sheets"][SHEET_2_WORKING_MOMS]["headers"] == list(SHEET_2_HEADERS)
    assert report["sheets"][SHEET_3_TK2Y_EU_VARIANTS]["headers"] == list(SHEET_3_HEADERS)
    assert report["sheets"][SHEET_3_TK2Y_EU_VARIANTS]["cols"] == 17
    assert report["sheets"][SHEET_4_EXCLUDED_NO_CONTENT]["headers"] == list(SHEET_4_HEADERS)
    assert report["sheets"][SHEET_4_EXCLUDED_NO_CONTENT]["cols"] == 10

    assert report["spaced_hashtag_count"] == 0
    assert report["broken_numeric_ig_links"] == 0
    assert report["minor_line_leak_count"] == 0
    assert report["excluded_sheet_rows"] == 2
    assert report["engineering_jargon_hits"] == []
    assert report["engineering_jargon_hit_count"] == 0
    assert report["working_moms_countries"] == ["DE", "ES", "FR", "IT", "PL", "UK"]

    twin_pairs = report["nfc_twin_pairs_found"]
    assert ["#mamanorganisee", "#mamanorganisée"] in twin_pairs
    assert ["#mamanepanouie", "#mamanépanouie"] in twin_pairs
    assert ["#sommeilbebe", "#sommeilbébé"] in twin_pairs

    wb = load_workbook(io.BytesIO(xlsx_bytes), data_only=True)
    try:
        ws1 = wb[SHEET_1_FR_POOL]
        ws2 = wb[SHEET_2_WORKING_MOMS]
        ws3 = wb[SHEET_3_TK2Y_EU_VARIANTS]
        ws4 = wb[SHEET_4_EXCLUDED_NO_CONTENT]

        assert ws1.freeze_panes == "A2"
        assert ws2.freeze_panes == "A3"
        assert ws3.freeze_panes == "A2"
        assert ws4.freeze_panes == "A2"
        assert ws1.auto_filter.ref is not None
        assert ws2.auto_filter.ref.startswith("A2:")
        assert ws2.cell(row=1, column=1).value == SHEET_2_BANNER_TEXT

        # Verify formula-injection guard prefixed dangerous starts while keeping # intact.
        s1_by_tag = {
            ws1.cell(row=r, column=1).value: [ws1.cell(row=r, column=c).value for c in range(1, 20)]
            for r in range(2, ws1.max_row + 1)
        }
        assert "#mamanorganisee" in s1_by_tag
        assert "#mamanorganisée" in s1_by_tag
        assert s1_by_tag["#mamanorganisee"][2] == "'=SUM(A1:A2)"
        assert s1_by_tag["#mamanorganisée"][2] == "'+maman organisee"
        assert s1_by_tag["#ChargeMentale"][2] == "'@charge_mentale"
        assert s1_by_tag["#tirerlaitbureau"][2] == "'-tire lait bureau"
        assert s1_by_tag["#repriseboulot"][2] == "'\treprise"
        assert s1_by_tag["#mamanorganisee"][15] == "https://www.instagram.com/p/DC1abcXYZ99/"
        assert "变音双拼独立共存" in s1_by_tag["#mamanorganisee"][17]
        assert "#mamanorganisée" in s1_by_tag["#mamanorganisee"][17]
        assert "变音双拼独立共存" in s1_by_tag["#mamanorganisée"][17]
        assert "#mamanorganisee" in s1_by_tag["#mamanorganisée"][17]
        assert s1_by_tag["#repriseboulot"][17] == "单一拼写"

        # Sheet 3 has 7 valid rows (1 US + 1 DE pump + 5 EU Working Moms variants), zero minor-line.
        assert ws3.max_row == 8
        # Sheet 4 source track & statuses are pure Chinese.
        s4_tracks = {ws4.cell(row=r, column=6).value for r in range(2, ws4.max_row + 1)}
        assert s4_tracks == {"欧站小语种变体", "三平台共现扩词"}
        assert ws4.cell(row=2, column=8).value == "无有效内容已自动排除"
        assert ws4.cell(row=2, column=9).value == "已关闭（零后续额度消耗）"
    finally:
        wb.close()


def test_audit_detects_spaced_tag_dead_link_minor_line_and_jargon() -> None:
    wb = Workbook()
    ws1 = wb.active
    ws1.title = SHEET_1_FR_POOL
    ws1.append(list(SHEET_1_HEADERS))
    ws1.append(["spaced tag", "business_seed", "", "FR", "IG"])
    ws2 = wb.create_sheet(title=SHEET_2_WORKING_MOMS)
    ws2.append([SHEET_2_BANNER_TEXT])
    ws2.append(list(SHEET_2_HEADERS))
    ws2.append(["#WorkingMum", "", "", "", "UK", "TT"])
    ws3 = wb.create_sheet(title=SHEET_3_TK2Y_EU_VARIANTS)
    ws3.append(list(SHEET_3_HEADERS))
    ws3.append([
        "#kidscartoon", "TK两年爆款聚合", "玩具早教", "", "", "", "", "", "", "",
        "", "", "", "", "", "https://www.instagram.com/p/123456/", "",
    ])
    ws4 = wb.create_sheet(title=SHEET_4_EXCLUDED_NO_CONTENT)
    ws4.append(list(SHEET_4_HEADERS))
    buf = io.BytesIO()
    wb.save(buf)

    report = audit_v5_wide_table_xlsx(buf.getvalue())
    assert report["spaced_hashtag_count"] == 1
    assert report["broken_numeric_ig_links"] == 1
    assert report["minor_line_leak_count"] >= 2
    jargon_hits = report["engineering_jargon_hits"]
    assert any(hit["token"] in FORBIDDEN_ENGINEERING_JARGON for hit in jargon_hits)


@pytest.mark.asyncio
async def test_export_v5_candidate_pool_xlsx_writes_file(
    db_session: tuple[AsyncSession, Workspace], tmp_path: Path
) -> None:
    session, workspace = db_session
    for item in _sample_dataset(workspace.id):
        session.add(item)
    await session.commit()

    out = tmp_path / "deliverables" / "candidate_pool.xlsx"
    xlsx_bytes, stats = await export_v5_candidate_pool_xlsx(session, workspace.id, output_path=out)
    assert out.exists()
    assert out.read_bytes() == xlsx_bytes
    assert stats["output_path"] == str(out)
    assert stats["source_item_count"] == 22
    assert audit_v5_wide_table_xlsx(out)["engineering_jargon_hits"] == []


@pytest.mark.asyncio
async def test_feishu_bot_mutations_all_actions_validation_and_idempotency(
    db_session: tuple[AsyncSession, Workspace],
) -> None:
    session, workspace = db_session

    batch: list[dict[str, Any]] = [
        # 1. Valid add: French Working Moms cross-line
        {
            "action": "add",
            "hashtag": "#tirersonlaitaubureau",
            "product_line": "跨品线",
            "scene_tag": "Working Moms",
            "country_code": "FR",
            "platforms": ["instagram", "tiktok"],
            "source_search_keyword": "tirer son lait au bureau",
        },
        # 2. Valid add: DE core line variant
        {
            "action": "add",
            "hashtag": "#ElektrischeMilchpumpe",
            "product_line": "吸奶器(P0)",
            "country_code": "DE",
            "platform": "tiktok",
            "source_search_keyword": "elektrische Milchpumpe",
        },
        # 3. Invalid spaced hashtag (must fail without aborting batch)
        {"action": "add", "hashtag": "#bad spaced", "product_line": "吸奶器(P0)"},
        # 4. Invalid minor line
        {"action": "add", "hashtag": "#ToyTag", "product_line": "玩具早教"},
        # 5. Invalid cross-line without Working Moms
        {"action": "add", "hashtag": "#RandomCross", "product_line": "跨品线"},
        # 6. Update priority
        {
            "action": "update_priority",
            "hashtag": "#ElektrischeMilchpumpe",
            "country_code": "DE",
            "usage_priority": "P0必须使用",
        },
        # 7. Approve local variant
        {
            "action": "approve_local_variant",
            "hashtag": "#ElektrischeMilchpumpe",
            "country_code": "DE",
        },
        # 8. Assign scene tag Working Moms
        {
            "action": "assign_scene_tag",
            "hashtag": "#ElektrischeMilchpumpe",
            "country_code": "DE",
            "scene_tag": "Working Moms",
        },
        # 9. Exclude
        {
            "action": "exclude",
            "hashtag": "#tirersonlaitaubureau",
            "platform": "tiktok",
            "country_code": "FR",
        },
        # 10. Unknown action & missing hashtag
        {"action": "delete_everything", "hashtag": "#tirersonlaitaubureau"},
        {"action": "update_priority", "hashtag": "#NonExistentTag", "usage_priority": "P1重点推荐"},
    ]

    result = await apply_feishu_bot_mutations(
        session,
        workspace,
        batch,
        idempotency_key="feishu-batch-001",
        requested_by="alice_fr",
        source_channel="feishu_group_ops",
        now=NOW,
    )
    assert result["deduped"] is False
    assert result["total"] == 11
    assert result["succeeded"] == 6
    assert result["failed"] == 5

    receipts_by_idx = {r["index"]: r for r in result["receipts"]}
    assert receipts_by_idx[2]["error_code"] == "invalid_compact_hashtag"
    assert receipts_by_idx[3]["error_code"] == "invalid_product_line"
    assert receipts_by_idx[4]["error_code"] == "invalid_product_line"
    assert receipts_by_idx[9]["error_code"] == "unsupported_action"
    assert receipts_by_idx[10]["error_code"] == "item_not_found"

    ws_id = workspace.id
    session.expire_all()
    workspace = (
        await session.execute(select(Workspace).where(Workspace.id == ws_id))
    ).scalar_one()
    stmt = select(TopicRadarItem).where(TopicRadarItem.workspace_id == ws_id)
    items = list((await session.execute(stmt)).scalars().all())
    assert len(items) == 3
    by_key = {(it.keyword, it.platform): it for it in items}

    fr_ig = by_key[("#tirersonlaitaubureau", "instagram")]
    assert fr_ig.raw_metrics["local_validation_status"] == "群机器人已录入"
    assert fr_ig.raw_metrics["increment_source"] == "业务原表存量验证"
    assert "吸奶器(P0)" in fr_ig.raw_metrics["related_product_lines"]
    assert len(fr_ig.raw_metrics["bot_mutation_audit"]) == 1

    fr_tt = by_key[("#tirersonlaitaubureau", "tiktok")]
    assert fr_tt.status == "archived"
    assert fr_tt.auto_update_enabled is False
    assert fr_tt.next_scheduled_at is None
    assert fr_tt.usage_priority == "不建议使用"
    assert fr_tt.raw_metrics["local_validation_status"] == "业务方群机器人已排除"

    de_tt = by_key[("#ElektrischeMilchpumpe", "tiktok")]
    assert de_tt.status == "monitored"
    assert de_tt.needs_market_variant is False
    assert de_tt.usage_priority == "P0必须使用"
    assert de_tt.scene_tag == "Working Moms"
    assert de_tt.raw_metrics["local_validation_status"] == "当地业务方已校验转正"
    assert de_tt.raw_metrics["increment_source"] == "欧站小语种变体"
    assert "吸奶器(P0)" in de_tt.raw_metrics["related_product_lines"]
    assert len(de_tt.raw_metrics["bot_mutation_audit"]) == 4

    # Replay 1: in-memory cache hit
    replay_mem = await apply_feishu_bot_mutations(
        session,
        workspace,
        batch,
        idempotency_key="feishu-batch-001",
        requested_by="alice_fr",
        source_channel="feishu_group_ops",
        now=NOW,
    )
    assert replay_mem["deduped"] is True
    assert replay_mem["succeeded"] == 6

    # Replay 2: clear process cache -> DB audit log idempotency prevents duplicate mutations
    clear_bot_idempotency_cache()
    replay_db = await apply_feishu_bot_mutations(
        session,
        workspace,
        batch,
        idempotency_key="feishu-batch-001",
        requested_by="alice_fr",
        source_channel="feishu_group_ops",
        now=NOW,
    )
    assert replay_db["deduped"] is True

    de_tt_id = de_tt.id
    session.expire_all()
    de_tt_after = (
        await session.execute(
            select(TopicRadarItem).where(TopicRadarItem.id == de_tt_id)
        )
    ).scalar_one()
    assert len(de_tt_after.raw_metrics["bot_mutation_audit"]) == 4


def test_sheet3_us_tk_tiktok_only_and_cross_line_scope_guard() -> None:
    ws_id = uuid.uuid4()
    bench = {
        "backfill_video_count": 20,
        "platform_total_views": 5_474_807,
        "platform_total_posts": 1200,
        "ad_ecology_label": "高商业化",
        "recommended_product_line": "喂养(P0)",
    }
    items = [
        # Legacy US seed mapped to country_code="UK" + reference_market="US" across IG/YT/TT.
        _item(
            ws_id, keyword="#babybottles", platform="instagram", locale="en-GB",
            country_code="UK", product_line="喂养(P0)", reference_market="US",
            raw_metrics={"us_tk_benchmark": bench},
        ),
        _item(
            ws_id, keyword="#babybottles", platform="youtube", locale="en-GB",
            country_code="UK", product_line="喂养(P0)", reference_market="US",
            raw_metrics={"us_tk_benchmark": bench},
        ),
        _item(
            ws_id, keyword="#babybottles", platform="tiktok", locale="en-GB",
            country_code="UK", product_line="喂养(P0)", reference_market="US",
            primary_volume=5_474_807, secondary_volume=1200, source_video_count=20,
            raw_metrics={"us_tk_benchmark": bench},
        ),
        # Working Moms cross-line US seed -> enters Sheet 2 and Sheet 3 (TT only on Sheet 3).
        _item(
            ws_id, keyword="#workingmom", platform="tiktok", locale="en-GB",
            country_code="UK", product_line="跨品线", scene_tag="Working Moms",
            reference_market="US", primary_volume=9_000_000,
            raw_metrics={"us_tk_benchmark": bench},
        ),
        _item(
            ws_id, keyword="#backtowork", platform="instagram", locale="en-GB",
            country_code="UK", product_line="跨品线", scene_tag="Working Moms",
            reference_market="US", primary_volume=0,
            raw_metrics={"us_tk_benchmark": bench},
        ),
        # Non-Working-Moms cross-line row -> MUST stay excluded from Sheet 3.
        _item(
            ws_id, keyword="#momcozy", platform="tiktok", locale="en-GB",
            country_code="UK", product_line="跨品线", scene_tag="家庭/父母",
            reference_market="US", primary_volume=80_000_000,
            raw_metrics={"us_tk_benchmark": bench},
        ),
    ]
    xlsx_bytes = build_v5_wide_table_xlsx(items, exported_at=NOW)
    report = audit_v5_wide_table_xlsx(xlsx_bytes)
    assert report["spaced_hashtag_count"] == 0
    assert report["engineering_jargon_hit_count"] == 0

    wb = load_workbook(io.BytesIO(xlsx_bytes), data_only=True)
    try:
        ws2 = wb[SHEET_2_WORKING_MOMS]
        ws3 = wb[SHEET_3_TK2Y_EU_VARIANTS]
        s2_tags = [ws2.cell(row=r, column=1).value for r in range(3, ws2.max_row + 1)]
        s3_tags = [ws3.cell(row=r, column=1).value for r in range(2, ws3.max_row + 1)]
        s3_notes = [ws3.cell(row=r, column=17).value for r in range(2, ws3.max_row + 1)]
        assert set(s2_tags) == {"#workingmom", "#backtowork"}
        assert s3_tags.count("#babybottles") == 1
        assert s3_tags == ["#babybottles", "#workingmom"]
        assert all("仅收录TT主行" in str(n) for n in s3_notes)
    finally:
        wb.close()
