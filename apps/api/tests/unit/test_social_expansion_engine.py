"""社媒原生 v5 双轨扩词引擎（social_expansion_engine）离线单元测试。"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.config import Settings
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.services import social_expansion_engine as engine
from data_intelligence_hub.services.tikhub_transport import TikHubTransportResult


def _mock_settings(**overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "collection_network_mode": "restricted",
        "tikhub_transport_mode": "monid_proxy_first",
        "monid_daily_call_limit": 50,
        "monid_daily_budget_usd": 0.50,
        "monid_max_cost_per_call_usd": 0.005,
        "tikhub_monid_proxy_max_cost_usd": 0.005,
        "tikhub_daily_call_limit": 50,
    }
    values.update(overrides)
    return Settings(**values)


def _ok_result(
    items: list[dict[str, Any]],
    *,
    payload: dict[str, Any] | None = None,
    cost_usd: float = 0.001,
    transport_used: str = "monid_proxy",
) -> TikHubTransportResult:
    return TikHubTransportResult(
        ok=True,
        transport_used=transport_used,  # type: ignore[arg-type]
        provider_recorded="monid" if transport_used == "monid_proxy" else "tikhub",
        http_status=200,
        payload=payload if payload is not None else {"items": items},
        items=items,
        pagination_token=None,
        cursor=None,
        has_more=False,
        cost_usd=cost_usd,
        latency_ms=100,
    )


@pytest_asyncio.fixture
async def db_env() -> AsyncIterator[tuple[async_sessionmaker[AsyncSession], uuid.UUID]]:
    sql_engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with sql_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(sql_engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        user = User(
            email=f"exp-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="not-used",
            name="Exp Owner",
        )
        session.add(user)
        await session.flush()
        ws = Workspace(
            name="Expansion Test WS",
            slug=f"exp-{uuid.uuid4().hex[:8]}",
            owner_id=user.id,
        )
        session.add(ws)
        await session.flush()
        session.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role="owner"))
        await session.commit()
        ws_id = ws.id
    yield factory, ws_id
    await sql_engine.dispose()


def test_guardrail_a_tiktok_3_source_union_diacritics_and_stopwords() -> None:
    video = {
        "cha_list": [{"cha_name": "fyp"}, {"cha_name": "Bébé"}, {"cha_name": "PourToi"}],
        "text_extra": [
            {"hashtag_name": "TireLait"},
            {"hashtag_name": "fürdich"},
            {"hashtag_name": "furdich"},
            {"hashtag_name": "Allaitement"},
        ],
        "desc": (
            "Routine #bebe #PumpingMom #FürDich #ExplorePage #viral #Grossesse "
            "#sacalanger #Maternité #poussette #xyzbca #parati #perte #fy #foryoupage #tiktok"
        ),
    }
    tags = engine.extract_tiktok_hashtags(video)
    lowered = {t.lower() for t in tags}
    assert "#bébé" in lowered
    assert "#bebe" in lowered
    assert "#tirelait" in lowered
    assert "#allaitement" in lowered
    assert "#pumpingmom" in lowered
    assert "#maternité" in lowered
    assert "#grossesse" in lowered
    # 停用词必须全部过滤
    for stop in engine.DEFAULT_HASHTAG_STOPWORDS:
        assert f"#{stop}" not in lowered
    # 首次出现的展示大小写应保留
    assert "#Bébé" in tags
    assert "#TireLait" in tags
    assert "#PumpingMom" in tags
    # 无重复小写键（如 #PumpingMom 不重复）
    assert len(lowered) == len(tags)


def test_guardrail_c_instagram_dead_link_guard() -> None:
    assert (
        engine.build_safe_instagram_permalink("DLMpyhvt4ZK")
        == "https://www.instagram.com/p/DLMpyhvt4ZK/"
    )
    assert engine.build_safe_instagram_permalink(None) is None
    assert engine.build_safe_instagram_permalink("") is None
    assert engine.build_safe_instagram_permalink("   ") is None
    assert engine.build_safe_instagram_permalink("3949833759749627433") is None
    assert engine.build_safe_instagram_permalink(3949833759749627433) is None


def test_guardrail_d1_clean_multilingual_view_count() -> None:
    assert engine.clean_multilingual_view_count("854\u202f318\u00a0vues") == 854318
    assert engine.clean_multilingual_view_count("8\u202f705\u00a0vues") == 8705
    assert engine.clean_multilingual_view_count("1,2 Mio. Aufrufe") == 1_200_000
    assert engine.clean_multilingual_view_count("1.234.567 Aufrufe") == 1_234_567
    assert engine.clean_multilingual_view_count("1'234'567 vues") == 1_234_567
    assert engine.clean_multilingual_view_count("12,5K views") == 12_500
    assert engine.clean_multilingual_view_count("3,4 mln wyświetleń") == 3_400_000
    assert engine.clean_multilingual_view_count("45 tys. wyświetleń") == 45_000
    assert engine.clean_multilingual_view_count("25 Tsd. Aufrufe") == 25_000
    assert engine.clean_multilingual_view_count("12 mil visualizaciones") == 12_000
    assert engine.clean_multilingual_view_count("2,5 mille vues") == 2_500
    assert engine.clean_multilingual_view_count("987 vistas") == 987
    assert engine.clean_multilingual_view_count("432 visualizzazioni") == 432
    assert engine.clean_multilingual_view_count("Aucune vue") == 0
    assert engine.clean_multilingual_view_count("no views") == 0
    assert engine.clean_multilingual_view_count({"simpleText": "194\u202f787\u00a0vues"}) == 194787
    assert engine.clean_multilingual_view_count(None) is None
    assert engine.clean_multilingual_view_count(True) is None


def test_guardrail_b_classify_tiktok_market_purity() -> None:
    fr_native = {"region": "FR", "desc": "Mon sac à langer parfait #grossesse"}
    be_native = {"region": "BE", "desc": "Baby unboxing"}
    fr_text_no_region = {"region": "", "desc": "Routine avec bébé et biberon"}
    us_leak = {
        "region": "US",
        "desc": "The perfect diaper bag #minabaie #evenflo #diaperbag",
    }
    assert engine.classify_tiktok_market_purity(fr_native, "FR") == (True, None)
    assert engine.classify_tiktok_market_purity(be_native, "FR") == (True, None)
    assert engine.classify_tiktok_market_purity(fr_text_no_region, "FR") == (True, None)
    assert engine.classify_tiktok_market_purity(us_leak, "FR") == (False, "US")

    de_native = {"region": "DE", "desc": "Meine Wickeltasche Checkliste"}
    de_leak = {"region": "US", "desc": "Best diaper bag ever #diaperbag"}
    assert engine.classify_tiktok_market_purity(de_native, "DE") == (True, None)
    assert engine.classify_tiktok_market_purity(de_leak, "DE") == (False, "US")

    uk_native = {"region": "GB", "desc": "Best wearable breast pump"}
    assert engine.classify_tiktok_market_purity(uk_native, "UK") == (True, None)


@pytest.mark.asyncio
async def test_track_a_24m_window_3source_union_stopwords_and_dry_run(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    factory, ws_id = db_env
    settings = _mock_settings()
    fixed_now = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)
    old_ts = int((fixed_now - timedelta(days=900)).timestamp())
    in_window_1 = int((fixed_now - timedelta(days=120)).timestamp())
    in_window_2 = int((fixed_now - timedelta(days=400)).timestamp())
    in_window_3 = int((fixed_now - timedelta(days=30)).timestamp())

    calls: list[tuple[str, str, dict[str, Any] | None, dict[str, Any] | None]] = []

    async def fake_call(
        endpoint: str,
        *,
        method: str = "GET",
        query_params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        **_kwargs: Any,
    ) -> TikHubTransportResult:
        calls.append((method, endpoint, query_params, json_body))
        if endpoint == engine.ENDPOINT_TIKTOK_TRENDS_HASHTAG:
            return _ok_result(
                [
                    {
                        "hashtag_name": "TrendBaby90d",
                        "publish_cnt": 5000,
                        "video_views": 900000,
                    },
                    {"hashtag_name": "fyp", "publish_cnt": 99999, "video_views": 999999},
                ],
                cost_usd=0.001,
            )
        return _ok_result(
            [
                {
                    "aweme_id": "old_vid",
                    "create_time": old_ts,
                    "desc": "Old #TooOldTag #PumpingMom",
                    "statistics": {"play_count": 9_999_999, "digg_count": 50000},
                    "author": {"unique_id": "old_user"},
                },
                {
                    "aweme_id": "v1",
                    "create_time": in_window_1,
                    "desc": "Pump test #PumpingMom #fyp #viral",
                    "cha_list": [{"cha_name": "WearablePump"}],
                    "text_extra": [{"hashtag_name": "BreastMilk"}],
                    "statistics": {"play_count": 100_000, "digg_count": 5000, "comment_count": 80},
                    "author": {"unique_id": "mom1"},
                },
                {
                    "aweme_id": "v2",
                    "create_time": in_window_2,
                    "desc": "Check #pumpingmom #Postpartum",
                    "statistics": {
                        "play_count": 300_000,
                        "digg_count": 12000,
                        "comment_count": 200,
                    },
                    "author": {"unique_id": "mom2"},
                },
                {
                    "aweme_id": "v3",
                    "create_time": in_window_3,
                    "desc": "Love #pumpingmom #NewMom",
                    "statistics": {
                        "play_count": 500_000,
                        "digg_count": 25000,
                        "comment_count": 400,
                    },
                    "author": {"unique_id": "mom3"},
                },
            ],
            cost_usd=0.001,
        )

    monkeypatch.setattr(engine, "call_tikhub_endpoint", fake_call)

    async with factory() as session:
        dry = await engine.expand_tk_2y_top_videos(
            session,
            ws_id,
            keywords=["breast pump"],
            region="US",
            window_months=24,
            max_pages=1,
            include_90d_trends=True,
            dry_run=True,
            settings=settings,
            now=fixed_now,
        )
        assert calls == []
        assert dry["dry_run"] is True
        assert dry["estimated_calls"] == 2
        assert dry["estimated_cost_usd"] == 0.002
        assert dry["actual_calls"] == 0
        assert dry["actual_cost_usd"] == 0.0
        assert dry["remaining_daily_calls"] == 50
        assert dry["remaining_daily_budget_usd"] == 0.50
        assert dry["transport_mode"] == "monid_proxy_first"

        live = await engine.expand_tk_2y_top_videos(
            session,
            ws_id,
            keywords=["breast pump"],
            region="US",
            product_line="吸奶器(P0)",
            sub_category="吸奶器",
            window_months=24,
            max_pages=1,
            include_90d_trends=True,
            dry_run=False,
            settings=settings,
            now=fixed_now,
        )

        assert len(calls) == 2
        assert calls[0][0] == "GET"
        assert calls[0][1] == engine.ENDPOINT_TIKTOK_VIDEO_SEARCH
        assert calls[0][2] is not None and calls[0][2]["sort_type"] == 1
        assert calls[0][2]["publish_time"] == 0
        assert calls[1][0] == "POST"
        assert calls[1][1] == engine.ENDPOINT_TIKTOK_TRENDS_HASHTAG
        assert calls[1][3] is not None and calls[1][3]["industry_id"] == "12000000000"

        assert live["total_videos_fetched"] == 4
        assert live["in_window_video_count"] == 3
        assert live["median_play_count"] == 300_000.0
        assert live["actual_calls"] == 2
        assert live["actual_cost_usd"] == 0.002

        by_key = {c["normalized_key"]: c for c in live["candidates"]}
        assert "toooldtag" not in by_key
        assert "fyp" not in by_key
        assert "viral" not in by_key
        assert "wearablepump" in by_key
        assert "breastmilk" in by_key
        assert "trendbaby90d" in by_key

        pump_cand = by_key["pumpingmom"]
        assert pump_cand["source_video_count"] == 3
        assert pump_cand["cumulative_play_count"] == 900_000
        assert pump_cand["median_play_count"] == 300_000
        assert pump_cand["reference_market"] == "US"
        assert pump_cand["needs_market_variant"] is True
        assert [p["id"] for p in pump_cand["sample_posts"]] == ["v3", "v2", "v1"]

        row = (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == ws_id,
                    TopicRadarItem.normalized_key == "pumpingmom",
                )
            )
        ).scalar_one()
        assert row.discovery_track == "tk_category_2y_top_videos"
        assert row.source_search_keyword == "breast pump"
        assert row.reference_market == "US"
        assert row.needs_market_variant is True
        assert row.primary_volume == 900_000


@pytest.mark.asyncio
async def test_track_b_tt_isolation_ig_dead_link_and_yt_p0_detail_cap(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    factory, ws_id = db_env
    settings = _mock_settings()
    calls: list[tuple[str, dict[str, Any] | None]] = []

    async def fake_call(
        endpoint: str,
        *,
        query_params: dict[str, Any] | None = None,
        **_kwargs: Any,
    ) -> TikHubTransportResult:
        calls.append((endpoint, query_params))
        if endpoint == engine.ENDPOINT_INSTAGRAM_GENERAL_SEARCH:
            return _ok_result(
                [
                    {
                        "id": "3949833759749627433",
                        "code": None,
                        "like_count": 8600,
                        "comment_count": 120,
                        "caption": {
                            "text": "Super #sacalanger #fyp",
                            "hashtags": ["sacalanger", "maternité"],
                        },
                        "user": {"username": "fr_creator_1"},
                    },
                    {
                        "id": "3660484389260199498",
                        "code": "DLMpyhvt4ZK",
                        "like_count": 600,
                        "comment_count": 15,
                        "caption": {"text": "Zoom #sacalanger", "hashtags": ["sacalanger"]},
                        "user": {"username": "fr_creator_2"},
                    },
                ],
                cost_usd=0.002,
            )
        if endpoint == engine.ENDPOINT_TIKTOK_VIDEO_SEARCH:
            return _ok_result(
                [
                    {
                        "aweme_id": "tt_fr_1",
                        "region": "FR",
                        "desc": "Mon sac à langer parfait #sacalanger #grossesse",
                        "statistics": {"play_count": 80_000, "digg_count": 2000},
                        "author": {"unique_id": "maman_fr1"},
                    },
                    {
                        "aweme_id": "tt_fr_2",
                        "region": "BE",
                        "desc": "Indispensable #sacalanger #bébé",
                        "statistics": {"play_count": 50_000, "digg_count": 900},
                        "author": {"unique_id": "maman_be"},
                    },
                    {
                        "aweme_id": "tt_us_1",
                        "region": "US",
                        "desc": "Packing my bag #diaperbag #minabaie #lvcarryall",
                        "statistics": {"play_count": 2_000_000, "digg_count": 90000},
                        "author": {"unique_id": "us_mom1"},
                    },
                    {
                        "aweme_id": "tt_us_2",
                        "region": "US",
                        "desc": "Love this #diaperbag #minabaie",
                        "statistics": {"play_count": 1_500_000, "digg_count": 60000},
                        "author": {"unique_id": "us_mom2"},
                    },
                ],
                cost_usd=0.001,
            )
        if endpoint == engine.ENDPOINT_YOUTUBE_GENERAL_SEARCH:
            return _ok_result(
                [
                    {
                        "videoId": f"vid{i}",
                        "title": {"runs": [{"text": f"Guide sac à langer {i} #LMDM"}]},
                        "viewCountText": {"simpleText": f"{i * 10}\u202f000\u00a0vues"},
                        "publishedTimeText": {"simpleText": "il y a 1 an"},
                        "descriptionSnippet": {"runs": [{"text": "Extrait..."}]},
                    }
                    for i in range(1, 6)
                ],
                cost_usd=0.001,
            )
        if endpoint == engine.ENDPOINT_YOUTUBE_VIDEO_INFO:
            vid = (query_params or {}).get("video_id")
            return _ok_result(
                [],
                payload={
                    "videoDetails": {
                        "videoId": vid,
                        "shortDescription": "Description complète #PuéricultureFR #ListeNaissance",
                        "viewCount": "95000",
                    }
                },
                cost_usd=0.001,
            )
        raise AssertionError(f"unexpected endpoint: {endpoint}")

    monkeypatch.setattr(engine, "call_tikhub_endpoint", fake_call)

    async with factory() as session:
        # 1) dry_run=True 验证 P0 含 YT 详情封顶 3 次的精准估算且 0 实网调用
        dry = await engine.expand_keyword_cooccurrence(
            session,
            ws_id,
            items=[
                {
                    "search_keyword": "sac à langer",
                    "target_market": "FR",
                    "priority_hint": "P0",
                    "target_platforms": ["instagram", "youtube", "tiktok"],
                },
                {
                    "search_keyword": "chambre bébé",
                    "target_market": "FR",
                    "priority_hint": "P1",
                    "target_platforms": ["youtube"],
                },
            ],
            enrich_yt_details=True,
            enrich_yt_p0_top_n=3,
            dry_run=True,
            settings=settings,
        )
        assert calls == []
        # Seed1: IG(0.002)+TT(0.001)+YT(0.001)+detail(3*0.001)=6 ($0.007)
        # Seed2(P1): YT(0.001)+detail(0)=1 ($0.001) -> total 7 calls, $0.008
        assert dry["estimated_calls"] == 7
        assert dry["estimated_cost_usd"] == 0.008
        assert dry["actual_calls"] == 0

        # 2) P0 实跑：YT 详情严格只打浏览量最高的 3 条 (vid5, vid4, vid3)
        res = await engine.expand_keyword_cooccurrence(
            session,
            ws_id,
            items=[
                {
                    "search_keyword": "sac à langer",
                    "target_market": "FR",
                    "product_line": "家居",
                    "sub_category": "尿布桶与换尿布",
                    "priority_hint": "P0",
                    "target_platforms": ["instagram", "youtube", "tiktok"],
                }
            ],
            enrich_yt_details=True,
            enrich_yt_p0_top_n=3,
            dry_run=False,
            settings=settings,
        )

        # 绝不调用 IG v3
        assert all("/instagram/v3/" not in ep for ep, _ in calls)
        yt_detail_calls = [
            qp["video_id"]
            for ep, qp in calls
            if ep == engine.ENDPOINT_YOUTUBE_VIDEO_INFO and qp is not None
        ]
        assert yt_detail_calls == ["vid5", "vid4", "vid3"]
        assert res["per_platform_stats"]["youtube"]["detail_calls"] == 3
        assert res["per_platform_stats"]["instagram"]["code_missing_count"] == 1

        # TT 软地区纯度隔离：原生 FR 词排第一，#diaperbag / #minabaie / #lvcarryall 被隔离
        tt_native = [c for c in res["candidates"] if c["platform"] == "tiktok"]
        assert tt_native[0]["normalized_key"] == "sacalanger"
        assert tt_native[0]["native_video_count"] == 2
        assert tt_native[0]["needs_market_variant"] is False
        isolated_keys = {c["normalized_key"] for c in res["isolated_variant_candidates"]}
        assert {"diaperbag", "minabaie", "lvcarryall"} <= isolated_keys
        for iso in res["isolated_variant_candidates"]:
            assert iso["needs_market_variant"] is True
            assert iso["reference_market"] == "US"
            assert iso["discovery_track"] == "cross_market_variant"

        # IG 死链守卫：code=None 的样本 url 必须为 None，绝不能是数字 id URL
        ig_sac = next(
            c
            for c in res["candidates"]
            if c["platform"] == "instagram" and c["normalized_key"] == "sacalanger"
        )
        urls_by_id = {p["id"]: p["url"] for p in ig_sac["sample_posts"]}
        assert urls_by_id["3949833759749627433"] is None
        assert urls_by_id["3660484389260199498"] == "https://www.instagram.com/p/DLMpyhvt4ZK/"

        # YT P0 详情补全提取出完整描述中的 Hashtag
        yt_keys = {c["normalized_key"] for c in res["candidates"] if c["platform"] == "youtube"}
        assert "puériculturefr" in yt_keys
        assert "listenaissance" in yt_keys

        # 3) 非 P0 种子即使 enrich_yt_details=True 也必须发起 0 次 YT 详情请求
        calls.clear()
        res_p1 = await engine.expand_keyword_cooccurrence(
            session,
            ws_id,
            items=[
                {
                    "search_keyword": "chambre bébé",
                    "target_market": "FR",
                    "priority_hint": "P1",
                    "target_platforms": ["youtube"],
                }
            ],
            enrich_yt_details=True,
            enrich_yt_p0_top_n=3,
            dry_run=False,
            settings=settings,
        )
        assert [ep for ep, _ in calls] == [engine.ENDPOINT_YOUTUBE_GENERAL_SEARCH]
        assert res_p1["per_platform_stats"]["youtube"]["detail_calls"] == 0


@pytest.mark.asyncio
async def test_idempotent_upsert_preserves_mc_manual_decisions(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    factory, ws_id = db_env
    settings = _mock_settings()

    async with factory() as session:
        curated = TopicRadarItem(
            workspace_id=ws_id,
            profile_id=None,
            platform="tiktok",
            locale="fr-FR",
            category_line="mother_baby",
            word_type="product",
            keyword="#sacalanger",
            normalized_key="sacalanger",
            seed_keyword="sac à langer",
            source_type="import",
            status="monitored",
            auto_update_enabled=True,
            primary_volume=100,
            primary_unit="views",
            secondary_volume=1,
            secondary_unit="videos",
            heat_score=10.0,
            raw_metrics={"manual_note": "keep-me"},
            collection_revision=0,
            query_max_results=20,
            top_n=20,
            country_code="FR",
            usage_priority="P0必须使用",
            owner_name="Alice MC",
            discovery_track="business_seed",
            source_video_count=1,
            needs_market_variant=False,
        )
        session.add(curated)
        await session.commit()
        curated_id = curated.id

    async def fake_tt(*_args: Any, **_kwargs: Any) -> TikHubTransportResult:
        return _ok_result(
            [
                {
                    "aweme_id": "new_vid",
                    "region": "FR",
                    "desc": "Nouveau sac à langer #sacalanger",
                    "statistics": {"play_count": 250_000, "digg_count": 8000},
                    "author": {"unique_id": "maman_alice"},
                }
            ],
            cost_usd=0.001,
        )

    monkeypatch.setattr(engine, "call_tikhub_endpoint", fake_tt)

    async with factory() as session:
        res = await engine.expand_keyword_cooccurrence(
            session,
            ws_id,
            items=[
                {
                    "search_keyword": "sac à langer",
                    "target_market": "FR",
                    "priority_hint": "P2",
                    "target_platforms": ["tiktok"],
                }
            ],
            settings=settings,
        )
        assert res["items_created"] == 0
        assert res["items_updated"] == 1

        refreshed = await session.get(TopicRadarItem, curated_id)
        assert refreshed is not None
        # MC 人工决策字段必须 100% 保留不被覆盖
        assert refreshed.status == "monitored"
        assert refreshed.usage_priority == "P0必须使用"
        assert refreshed.auto_update_enabled is True
        assert refreshed.owner_name == "Alice MC"
        # 采集字段正常刷新
        assert refreshed.primary_volume == 250_000
        assert refreshed.previous_primary_volume == 100
        assert refreshed.source_video_count == 1
        assert refreshed.raw_metrics["manual_note"] == "keep-me"
        assert refreshed.discovery_track == "tt_keyword_expansion"
