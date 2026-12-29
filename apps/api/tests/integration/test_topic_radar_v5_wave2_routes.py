"""v5.0 Wave 2 Topic Radar 扩词路由、筛选排序、分析别名与遥测联调测试。"""

from __future__ import annotations

import uuid
from collections.abc import AsyncGenerator, AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.api.routes import topic_radar as topic_radar_route
from data_intelligence_hub.collectors.outbound_policy import CollectionPolicyDenied
from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import (
    TopicRadarItem,
    TrendProviderUsageLedger,
)
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.services import social_expansion_engine as engine_mod
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    ProviderQuotaExceededError,
)
from data_intelligence_hub.services.tikhub_transport import (
    TikHubTransportResult,
    reset_tikhub_transport_circuit,
)
from data_intelligence_hub.topic_radar_constants import STANDARD_SUBCATEGORIES_V5

FORBIDDEN_COPY_TOKENS = (
    "\u2014",
    "\u2713",
    "\u2717",
    "\u26a0",
    "\u25cf",
    "\u25b2",
    "\u25d0",
    "\u25a0",
    "\u25cb",
    "\u2192",
    "大盘",
    "离线",
    "话题雷达",
    "实网",
    "驾驶舱",
)


def _iter_strings(node: Any) -> Iterator[str]:
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for value in node.values():
            yield from _iter_strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from _iter_strings(value)


@pytest_asyncio.fixture()
async def route_env(
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncIterator[tuple[AsyncSession, AsyncClient, uuid.UUID, uuid.UUID]]:
    reset_tikhub_transport_circuit()
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async with session_factory() as session:
        user = User(
            email=f"v5-wave2-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="x",
            name="Wave2 Tester",
        )
        session.add(user)
        await session.flush()
        workspace = Workspace(
            name="Wave2 WS",
            slug=DEMO_WORKSPACE_SLUG,
            owner_id=user.id,
        )
        session.add(workspace)
        await session.flush()
        session.add(
            WorkspaceMember(
                workspace_id=workspace.id, user_id=user.id, role="owner"
            )
        )
        await session.commit()

        settings = get_settings()
        monkeypatch.setattr(settings, "demo_mode", False)
        monkeypatch.setattr(settings, "collection_network_mode", "restricted")
        monkeypatch.setattr(settings, "tikhub_transport_mode", "auto")

        async def override_session() -> AsyncGenerator[AsyncSession, None]:
            yield session

        app.dependency_overrides[get_session] = override_session
        try:
            transport = ASGITransport(app=app)
            async with AsyncClient(
                transport=transport, base_url="http://test"
            ) as client:
                client.cookies.set("access_token", create_access_token(user.id))
                yield session, client, workspace.id, user.id
        finally:
            app.dependency_overrides.clear()

    await engine.dispose()
    reset_tikhub_transport_circuit()


def _make_item(
    workspace_id: uuid.UUID,
    *,
    keyword: str,
    platform: str = "tiktok",
    locale: str = "fr-FR",
    country_code: str = "FR",
    status: str = "candidate",
    product_line: str | None = "吸奶器(P0)",
    applicable_categories: list[str] | None = None,
    sub_scenario: str | None = None,
    scene_tag: str | None = None,
    discovery_track: str = "business_seed",
    source_search_keyword: str | None = None,
    source_video_count: int = 0,
    reference_market: str | None = None,
    needs_market_variant: bool = False,
) -> TopicRadarItem:
    return TopicRadarItem(
        workspace_id=workspace_id,
        platform=platform,
        locale=locale,
        country_code=country_code,
        category_line="mother_baby",
        word_type="product",
        keyword=keyword,
        normalized_key=keyword.lstrip("#").lower(),
        seed_keyword=source_search_keyword or keyword,
        source_type="manual",
        status=status,
        auto_update_enabled=False,
        primary_volume=100,
        primary_unit="posts",
        secondary_volume=0,
        secondary_unit="views",
        heat_score=10.0,
        raw_metrics={},
        product_line=product_line,
        applicable_categories=applicable_categories or [],
        sub_scenario=sub_scenario,
        scene_tag=scene_tag,
        discovery_track=discovery_track,
        source_search_keyword=source_search_keyword,
        source_video_count=source_video_count,
        reference_market=reference_market,
        needs_market_variant=needs_market_variant,
    )


@pytest.mark.asyncio
async def test_social_seeds_benchmark_fields_round_trip(
    route_env: tuple[AsyncSession, AsyncClient, uuid.UUID, uuid.UUID],
) -> None:
    session, client, workspace_id, _ = route_env

    # FR CSV with 量级 and 标签 round-trips primary_volume / caliber note / raw_metrics
    fr_csv = (
        "品线,分类,搜索词,标签,量级\n"
        '喂养 / 暖奶器,产品词,chauffe biberon,#chauffebiberon,"342,620 帖（第三方）"\n'
    )
    parse_resp = await client.post(
        "/api/topic-radar/social-seeds/parse",
        json={"raw_text": fr_csv, "filename": "fr_seed.csv", "source_market": "FR"},
    )
    assert parse_resp.status_code == 200, parse_resp.text
    parsed = parse_resp.json()
    assert parsed["parsed_count"] == 1
    fr_cand = parsed["candidates"][0]
    assert fr_cand["primary_volume"] == 342620
    assert fr_cand["volume_caliber_note"]
    assert fr_cand["raw_metrics"]["source_magnitude_raw"]

    commit_resp = await client.post(
        "/api/topic-radar/social-seeds/commit",
        json={
            "candidates": [
                {**fr_cand, "target_platforms": ["instagram"], "platforms": ["instagram"]}
            ],
            "platforms": ["instagram"],
            "collect_mode": "defer",
        },
    )
    assert commit_resp.status_code == 200, commit_resp.text
    assert commit_resp.json()["items_created"] == 1

    # US TK 20-col benchmark round-trip
    us_csv = (
        "标签,推荐产品线,推荐人群阶段,关注优先级,含两年回填,母婴主榜曾上榜,"
        "平台累计Views,平台累计Posts,回填视频数,库内唯一视频数,广告占比%\n"
        "breastpump,吸奶器/哺乳,哺乳期,T1,是,是,1500000000,250000,180,175,12.5\n"
    )
    us_parse = await client.post(
        "/api/topic-radar/social-seeds/parse",
        json={"raw_text": us_csv, "filename": "us_tk.csv", "source_market": "US"},
    )
    assert us_parse.status_code == 200, us_parse.text
    us_cand = us_parse.json()["candidates"][0]
    assert us_cand["primary_volume"] == 1500000000
    assert us_cand["secondary_volume"] == 250000
    assert us_cand["source_video_count"] == 180
    assert us_cand["needs_market_variant"] is True
    assert us_cand["reference_market"] == "US"
    assert "us_tk_benchmark" in us_cand["raw_metrics"]

    us_commit = await client.post(
        "/api/topic-radar/social-seeds/commit",
        json={
            "candidates": [
                {**us_cand, "target_platforms": ["tiktok"], "platforms": ["tiktok"]}
            ],
            "platforms": ["tiktok"],
            "collect_mode": "defer",
        },
    )
    assert us_commit.status_code == 200, us_commit.text
    assert us_commit.json()["items_created"] >= 1

    rows = list(
        (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == workspace_id
                )
            )
        )
        .scalars()
        .all()
    )
    fr_row = next(r for r in rows if r.platform == "instagram")
    assert fr_row.primary_volume == 342620
    assert fr_row.raw_metrics.get("source_magnitude_raw")

    us_row = next(r for r in rows if r.platform == "tiktok")
    assert us_row.primary_volume == 1500000000
    assert us_row.secondary_volume == 250000
    assert us_row.source_video_count == 180
    assert us_row.needs_market_variant is True
    assert us_row.reference_market == "US"


@pytest.mark.asyncio
async def test_expand_tk_2y_top_videos_dry_run_live_and_errors(
    route_env: tuple[AsyncSession, AsyncClient, uuid.UUID, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, client, _, _ = route_env

    # Dry-run: 0 outbound calls
    dry_resp = await client.post(
        "/api/topic-radar/expand/tk-2y-top-videos",
        json={
            "keywords": ["breast pump"],
            "region": "US",
            "product_line": "吸奶器(P0)",
            "sub_category": "吸奶器",
            "window_months": 24,
            "max_pages": 2,
            "include_90d_trends": True,
            "dry_run": True,
        },
    )
    assert dry_resp.status_code == 200, dry_resp.text
    dry = dry_resp.json()
    assert dry["dry_run"] is True
    assert dry["actual_calls"] == 0
    assert dry["estimated_calls"] == 3
    assert dry["estimated_cost_usd"] > 0

    # Mocked live execution
    recent_ts = int((datetime.now(UTC) - timedelta(days=30)).timestamp())

    async def fake_call(*args: Any, **kwargs: Any) -> TikHubTransportResult:
        del args, kwargs
        return TikHubTransportResult(
            ok=True,
            transport_used="monid_proxy",
            provider_recorded="monid",
            http_status=200,
            payload={"aweme_list": []},
            items=[
                {
                    "aweme_id": "v1",
                    "desc": "Hands free pump review #BreastPump #MomLife #fyp",
                    "create_time": recent_ts,
                    "region": "US",
                    "author": {"unique_id": "mama_us"},
                    "statistics": {"play_count": 50000, "digg_count": 1200},
                    "cha_list": [{"cha_name": "breastpump"}],
                    "text_extra": [],
                }
            ],
            pagination_token=None,
            cursor=None,
            has_more=False,
            cost_usd=0.001,
            latency_ms=250,
        )

    monkeypatch.setattr(engine_mod, "call_tikhub_endpoint", fake_call)
    live_resp = await client.post(
        "/api/topic-radar/expand/tk-2y-top-videos",
        json={
            "keywords": ["breast pump"],
            "region": "US",
            "product_line": "吸奶器(P0)",
            "sub_category": "吸奶器",
            "window_months": 24,
            "max_pages": 1,
            "dry_run": False,
        },
    )
    assert live_resp.status_code == 200, live_resp.text
    live = live_resp.json()
    assert live["dry_run"] is False
    assert live["actual_calls"] == 1
    assert live["in_window_video_count"] == 1
    assert live["items_created"] >= 2
    assert live["median_play_count"] == 50000

    # Quota exceeded -> HTTP 429 with daily_quota_reached
    async def raise_quota(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise ProviderQuotaExceededError(
            PROVIDER_MONID,
            "Monid 当日预算已耗尽",
            code="daily_quota_reached",
        )

    monkeypatch.setattr(topic_radar_route, "expand_tk_2y_top_videos", raise_quota)
    quota_resp = await client.post(
        "/api/topic-radar/expand/tk-2y-top-videos",
        json={"keywords": ["breast pump"], "dry_run": False},
    )
    assert quota_resp.status_code == 429
    assert quota_resp.json()["detail"]["code"] == "daily_quota_reached"

    # Policy denied -> HTTP 403
    async def raise_policy(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise CollectionPolicyDenied(
            "offline mode denies outbound calls", code="offline_mode_blocked"
        )

    monkeypatch.setattr(topic_radar_route, "expand_tk_2y_top_videos", raise_policy)
    policy_resp = await client.post(
        "/api/topic-radar/expand/tk-2y-top-videos",
        json={"keywords": ["breast pump"], "dry_run": False},
    )
    assert policy_resp.status_code == 403


@pytest.mark.asyncio
async def test_expand_keyword_cooccurrence_dry_run_live_and_errors(
    route_env: tuple[AsyncSession, AsyncClient, uuid.UUID, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, client, _, _ = route_env

    dry_resp = await client.post(
        "/api/topic-radar/expand/keyword-cooccurrence",
        json={
            "items": [
                {
                    "search_keyword": "tire-lait mains libres",
                    "target_market": "FR",
                    "product_line": "吸奶器(P0)",
                    "sub_category": "吸奶器",
                    "priority_hint": "P0",
                }
            ],
            "target_platforms": ["instagram", "youtube", "tiktok"],
            "enrich_yt_details": True,
            "enrich_yt_p0_top_n": 3,
            "dry_run": True,
        },
    )
    assert dry_resp.status_code == 200, dry_resp.text
    dry = dry_resp.json()
    assert dry["dry_run"] is True
    assert dry["actual_calls"] == 0
    assert dry["estimated_calls"] == 6  # IG + YT + TT + up to 3 P0 YT details
    assert dry["seeds_processed"] == 1

    async def fake_call(
        endpoint: str, *args: Any, **kwargs: Any
    ) -> TikHubTransportResult:
        del args, kwargs
        items: list[dict[str, Any]]
        if "instagram" in endpoint:
            items = [
                {
                    "id": "123456",
                    "code": None,
                    "caption": {"text": "Avis #TireLaitFR #Allaitement"},
                    "like_count": 42,
                    "comment_count": 5,
                }
            ]
        elif "tiktok" in endpoint:
            items = [
                {
                    "aweme_id": "t1",
                    "desc": "Mon sac à langer #SacALanger",
                    "region": "FR",
                    "statistics": {"play_count": 9000},
                    "cha_list": [],
                    "text_extra": [],
                },
                {
                    "aweme_id": "t2",
                    "desc": "Best diaper bag #diaperbag",
                    "region": "US",
                    "statistics": {"play_count": 12000},
                    "cha_list": [],
                    "text_extra": [],
                },
            ]
        else:
            items = [
                {
                    "videoId": "yt1",
                    "title": "Test #TireLaitMainsLibres",
                    "viewCountText": "1\u202f234 vues",
                    "descriptionSnippet": "Guide complet #Allaitement",
                }
            ]
        return TikHubTransportResult(
            ok=True,
            transport_used="monid_proxy",
            provider_recorded="monid",
            http_status=200,
            payload={},
            items=items,
            pagination_token=None,
            cursor=None,
            has_more=False,
            cost_usd=0.001,
            latency_ms=200,
        )

    monkeypatch.setattr(engine_mod, "call_tikhub_endpoint", fake_call)
    live_resp = await client.post(
        "/api/topic-radar/expand/keyword-cooccurrence",
        json={
            "items": [
                {
                    "search_keyword": "tire-lait mains libres",
                    "target_market": "FR",
                    "product_line": "吸奶器(P0)",
                    "sub_category": "吸奶器",
                    "priority_hint": "P1",
                }
            ],
            "target_platforms": ["instagram", "youtube", "tiktok"],
            "enrich_yt_details": False,
            "dry_run": False,
        },
    )
    assert live_resp.status_code == 200, live_resp.text
    live = live_resp.json()
    assert live["dry_run"] is False
    assert live["seeds_processed"] == 1
    assert live["items_created"] >= 3
    assert any(
        c["normalized_key"] == "diaperbag"
        for c in live["isolated_variant_candidates"]
    )
    assert "instagram" in live["per_platform_stats"]
    assert "tiktok" in live["per_platform_stats"]
    assert "youtube" in live["per_platform_stats"]

    async def raise_quota(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise ProviderQuotaExceededError(
            PROVIDER_MONID,
            "Monid 每日次数已满",
            code="daily_quota_reached",
        )

    monkeypatch.setattr(
        topic_radar_route, "expand_keyword_cooccurrence", raise_quota
    )
    quota_resp = await client.post(
        "/api/topic-radar/expand/keyword-cooccurrence",
        json={"items": [{"search_keyword": "chambre bébé"}], "dry_run": False},
    )
    assert quota_resp.status_code == 429
    assert quota_resp.json()["detail"]["code"] == "daily_quota_reached"

    async def raise_policy(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise CollectionPolicyDenied("policy denied", code="blocked")

    monkeypatch.setattr(
        topic_radar_route, "expand_keyword_cooccurrence", raise_policy
    )
    policy_resp = await client.post(
        "/api/topic-radar/expand/keyword-cooccurrence",
        json={"items": [{"search_keyword": "chambre bébé"}], "dry_run": False},
    )
    assert policy_resp.status_code == 403


@pytest.mark.asyncio
async def test_items_candidates_filters_sort_and_analytics_v5(
    route_env: tuple[AsyncSession, AsyncClient, uuid.UUID, uuid.UUID],
) -> None:
    session, client, workspace_id, _ = route_env
    session.add_all(
        [
            _make_item(
                workspace_id,
                keyword="#WorkingMomFR",
                status="candidate",
                product_line="跨品线",
                scene_tag="Working Moms",
                discovery_track="ig_post_expansion",
                source_search_keyword="tire-lait mains libres",
                source_video_count=12,
                needs_market_variant=False,
            ),
            _make_item(
                workspace_id,
                keyword="#DiaperBagLeak",
                status="candidate",
                product_line="家纺与出行(P1)",
                applicable_categories=["尿布桶与换尿布"],
                scene_tag="居家安抚",
                discovery_track="cross_market_variant",
                source_search_keyword="sac à langer",
                source_video_count=5,
                reference_market="US",
                needs_market_variant=True,
            ),
            _make_item(
                workspace_id,
                keyword="#BreastPump2Y",
                status="monitored",
                product_line="吸奶器(P0)",
                applicable_categories=["吸奶器"],
                discovery_track="tk_category_2y_top_videos",
                source_search_keyword="breast pump",
                source_video_count=20,
                reference_market="US",
                needs_market_variant=True,
            ),
        ]
    )
    await session.commit()

    # GET /items v5 filters + source_video_count sorting
    by_scene = await client.get(
        "/api/topic-radar/items", params={"scene_tag": "working moms"}
    )
    assert by_scene.status_code == 200
    assert [i["keyword"] for i in by_scene.json()["items"]] == ["#WorkingMomFR"]

    by_track = await client.get(
        "/api/topic-radar/items",
        params={"discovery_track": "tk_category_2y_top_videos"},
    )
    assert [i["keyword"] for i in by_track.json()["items"]] == ["#BreastPump2Y"]

    by_variant = await client.get(
        "/api/topic-radar/items",
        params={"needs_market_variant": "true", "reference_market": "us"},
    )
    assert {i["keyword"] for i in by_variant.json()["items"]} == {
        "#DiaperBagLeak",
        "#BreastPump2Y",
    }

    by_seed = await client.get(
        "/api/topic-radar/items", params={"source_search_keyword": "sac à langer"}
    )
    assert [i["keyword"] for i in by_seed.json()["items"]] == ["#DiaperBagLeak"]

    sorted_desc = await client.get(
        "/api/topic-radar/items", params={"sort": "source_video_count"}
    )
    assert [i["source_video_count"] for i in sorted_desc.json()["items"]] == [
        20,
        12,
        5,
    ]

    sorted_asc = await client.get(
        "/api/topic-radar/items",
        params={"sort_by": "source_video_count", "sort_dir": "asc"},
    )
    assert [i["source_video_count"] for i in sorted_asc.json()["items"]] == [
        5,
        12,
        20,
    ]

    # GET /candidates defaults status="candidate" (excludes #BreastPump2Y)
    cands_resp = await client.get(
        "/api/topic-radar/candidates",
        params={"sort_by": "source_video_count", "sort_dir": "desc"},
    )
    assert cands_resp.status_code == 200
    assert [i["keyword"] for i in cands_resp.json()["items"]] == [
        "#WorkingMomFR",
        "#DiaperBagLeak",
    ]

    # GET /analytics alias equals GET /analytics/summary with v5 breakdowns
    a_resp = await client.get("/api/topic-radar/analytics")
    s_resp = await client.get("/api/topic-radar/analytics/summary")
    assert a_resp.status_code == 200 and s_resp.status_code == 200
    analytics = a_resp.json()
    summary = s_resp.json()
    assert analytics["by_discovery_track"] == summary["by_discovery_track"]
    assert analytics["by_scene_tag"] == summary["by_scene_tag"]
    assert analytics["by_sub_category_v5"] == summary["by_sub_category_v5"]

    assert analytics["by_discovery_track"]["ig_post_expansion"] == 1
    assert analytics["by_discovery_track"]["cross_market_variant"] == 1
    assert analytics["by_discovery_track"]["tk_category_2y_top_videos"] == 1
    assert analytics["by_scene_tag"]["Working Moms"] == 1
    assert analytics["by_scene_tag"]["居家安抚"] == 1
    assert len(analytics["by_sub_category_v5"]) == 21
    assert set(analytics["by_sub_category_v5"].keys()) == set(
        STANDARD_SUBCATEGORIES_V5
    )
    assert analytics["by_sub_category_v5"]["尿布桶与换尿布"] == 1
    assert analytics["by_sub_category_v5"]["吸奶器"] == 1


@pytest.mark.asyncio
async def test_sources_telemetry_route_proxy_stats_and_copy_hygiene(
    route_env: tuple[AsyncSession, AsyncClient, uuid.UUID, uuid.UUID],
) -> None:
    session, client, workspace_id, _ = route_env
    now = datetime.now(UTC)
    session.add_all(
        [
            TrendProviderUsageLedger(
                workspace_id=workspace_id,
                provider="tikhub",
                platform="tiktok",
                operation="tiktok_video_search",
                endpoint="/api/v1/tiktok/app/v3/fetch_video_search_result",
                usage_date=now.date(),
                http_status=402,
                succeeded=False,
                cost_usd=0.0,
                latency_ms=120,
                error_code="http_402",
                created_at=now - timedelta(minutes=2),
            ),
            TrendProviderUsageLedger(
                workspace_id=workspace_id,
                provider="monid",
                platform="tiktok",
                operation="tiktok_video_search",
                endpoint="/api/v1/tiktok/app/v3/fetch_video_search_result",
                usage_date=now.date(),
                http_status=200,
                succeeded=True,
                cost_usd=0.001,
                latency_ms=26000,
                created_at=now - timedelta(minutes=1),
            ),
        ]
    )
    await session.commit()

    resp = await client.get("/api/trend-workbench/sources/telemetry")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["tikhub_transport_mode"] == "auto_fallback_monid"
    assert body["tikhub_transport_label"] == "自动降级 Monid 代理"
    assert body["monid_tikhub_proxy"] == {
        "total_calls": 1,
        "succeeded_calls": 1,
        "failed_calls": 0,
        "direct_402_fallback_count": 1,
        "avg_latency_ms": 26000,
        "total_cost_usd": 0.001,
        "max_cost_per_call_usd": 0.001,
    }
    for text in _iter_strings(body):
        for token in FORBIDDEN_COPY_TOKENS:
            assert token not in text, f"forbidden copy token {token!r} in {text!r}"
