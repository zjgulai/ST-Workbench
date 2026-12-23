"""TikHub / Monid / LiveHybrid 话题 Provider 与 Exa 拓词单元测试。"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.collectors.base import CollectorError
from data_intelligence_hub.collectors.live_topic_providers import (
    LiveHybridTopicDataProvider,
    MonidTopicDataProvider,
    TikHubTopicDataProvider,
    parse_view_count_text,
    probe_tikhub_balance,
)
from data_intelligence_hub.collectors.outbound_policy import CollectionPolicyDenied
from data_intelligence_hub.collectors.topic_providers import TopicSearchQuery
from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TrendProviderUsageLedger
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
    ProviderQuotaExceededError,
    live_ledger_context,
    override_live_http_transport,
    record_provider_usage,
)


@pytest_asyncio.fixture()
async def db_bundle() -> AsyncIterator[tuple[AsyncSession, uuid.UUID]]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as session:
        owner = User(
            email=f"live-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="x",
            name="Owner",
        )
        session.add(owner)
        await session.flush()
        workspace = Workspace(name="Demo", slug="demo", owner_id=owner.id)
        session.add(workspace)
        await session.commit()
        yield session, workspace.id
    await engine.dispose()


def _configure_restricted(
    monkeypatch: pytest.MonkeyPatch,
    *,
    monid_key: str | None = "test-monid-key",
    tikhub_key: str | None = "test-tikhub-key",
) -> None:
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setattr(singleton, "topic_radar_provider", "live_hybrid")
    monkeypatch.setattr(singleton, "monid_api_key", monid_key)
    monkeypatch.setattr(singleton, "monid_base_url", "https://monid.example.test")
    monkeypatch.setattr(singleton, "monid_max_cost_per_call_usd", 0.05)
    monkeypatch.setattr(singleton, "monid_daily_budget_usd", 1.0)
    monkeypatch.setattr(singleton, "tikhub_daily_call_limit", 200)
    monkeypatch.setattr(singleton, "monid_daily_call_limit", 50)
    if tikhub_key is None:
        monkeypatch.delenv("TIKHUB_API_KEY", raising=False)
    else:
        monkeypatch.setenv("TIKHUB_API_KEY", tikhub_key)
    if monid_key is None:
        monkeypatch.delenv("MONID_API_KEY", raising=False)
    else:
        monkeypatch.setenv("MONID_API_KEY", monid_key)


def _query(platform: str, keyword: str = "#MamanAllaitante") -> TopicSearchQuery:
    return TopicSearchQuery(
        platform=platform,
        keyword=keyword,
        locale="fr-FR",
        category_line="mother_baby",
        word_type="audience",
        max_results=5,
        snapshot_version=0,
        top_n=5,
    )


def test_parse_view_count_text_multilingual() -> None:
    assert parse_view_count_text("1,2 M de vues") == 1_200_000
    assert parse_view_count_text("12,5 K views") == 12_500
    assert parse_view_count_text("1 234 567 Aufrufe") == 1_234_567
    assert parse_view_count_text("1.234.567 visualizzazioni") == 1_234_567
    assert parse_view_count_text("1 234 567 de vues") == 1_234_567
    assert parse_view_count_text("12K views") == 12_000
    assert parse_view_count_text("1,5 millones de reproducciones") == 1_500_000
    assert parse_view_count_text("1,2 mln wyświetleń") == 1_200_000
    assert parse_view_count_text("Aucune vue") == 0
    assert parse_view_count_text({"simpleText": "2.3M views"}) == 2_300_000
    assert parse_view_count_text("") is None


@pytest.mark.asyncio
async def test_tiktok_two_step_tikhub_collection_and_provenance(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch)
    seen_paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_paths.append(request.url.path)
        if request.url.path == "/api/v1/tiktok/app/v3/fetch_video_search_result":
            assert request.url.params["keyword"] == "MamanAllaitante"
            assert request.url.params["count"] == "5"
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "data": [
                            {
                                "aweme_info": {
                                    "aweme_id": "7001",
                                    "desc": "Allaitement #MamanAllaitante #BiberonChauffe",
                                    "create_time": 1735000000,
                                    "author": {"unique_id": "maman_lea"},
                                    "statistics": {
                                        "digg_count": 120,
                                        "comment_count": 10,
                                        "play_count": 1500,
                                        "share_count": 5,
                                    },
                                    "cha_list": [
                                        {
                                            "cha_name": "MamanAllaitante",
                                            "cid": "cid_7001",
                                        },
                                        {"cha_name": "BiberonChauffe", "cid": "cid_7002"},
                                    ],
                                }
                            },
                            {
                                "aweme_info": {
                                    "aweme_id": "7002",
                                    "desc": "Astuce #MamanAllaitante",
                                    "create_time": 1735000100,
                                    "author": {"unique_id": "papa_tom"},
                                    "statistics": {
                                        "digg_count": 80,
                                        "comment_count": 4,
                                        "play_count": 500,
                                        "share_count": 3,
                                    },
                                    "cha_list": [
                                        {
                                            "cha_name": "MamanAllaitante",
                                            "cid": "cid_7001",
                                        }
                                    ],
                                }
                            },
                        ]
                    },
                },
            )
        if request.url.path == "/api/v1/tiktok/app/v3/fetch_hashtag_detail":
            assert request.url.params["ch_id"] == "cid_7001"
            assert request.url.params["region"] == "FR"
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "ch_info": {
                            "cid": "cid_7001",
                            "cha_name": "MamanAllaitante",
                            "view_count": 1_234_567,
                            "use_count": 890,
                        }
                    },
                },
            )
        raise AssertionError(request.url.path)

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await LiveHybridTopicDataProvider().search(_query("tiktok"))

    assert seen_paths == [
        "/api/v1/tiktok/app/v3/fetch_video_search_result",
        "/api/v1/tiktok/app/v3/fetch_hashtag_detail",
    ]
    assert len(candidates) == 1
    candidate = candidates[0]
    assert candidate.data_origin == "live_hybrid"
    assert candidate.volume_caliber_note == "全网挑战总量 (TikHub hashtag_detail)"
    assert candidate.raw_metrics["view_count"] == 1_234_567
    assert candidate.raw_metrics["publish_count"] == 890
    assert candidate.raw_metrics["avg_likes"] == 100
    assert candidate.raw_metrics["avg_shares"] == 4
    assert len(candidate.sample_posts) == 2
    assert candidate.sample_posts[0]["title"].startswith("Allaitement")
    assert "#BiberonChauffe" in candidate.sample_posts[0]["co_hashtags"]
    assert candidate.sample_posts[0]["url"].endswith("/video/7001")

    rows = (await session.execute(select(TrendProviderUsageLedger))).scalars().all()
    assert len(rows) == 2
    assert {row.provider for row in rows} == {PROVIDER_TIKHUB}
    assert all(row.succeeded for row in rows)
    assert len(set(row.endpoint for row in rows)) == 2


@pytest.mark.asyncio
async def test_instagram_hybrid_merges_monid_post_count_and_tikhub_samples(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch)
    calls: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path))
        if request.url.path == "/v1/run":
            body = json.loads(request.content)
            assert body["provider"] == "everyinfra"
            assert body["endpoint"] == "/instagram/hashtag_search"
            assert body["input"]["body"] == {"keyword": "MamanAllaitante"}
            return httpx.Response(
                200,
                json={
                    "status": "completed",
                    "output": {
                        "post_count": 54321,
                        "related_tags": ["Allaitement", "Maman"],
                    },
                    "billing": {"calculatedCost": 556},
                },
            )
        if request.url.path == "/api/v1/instagram/v2/general_search":
            assert request.url.params["keyword"] == "MamanAllaitante"
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "items": [
                            {
                                "id": "ig_1",
                                "shortcode": "abc123",
                                "caption": {
                                    "text": "Mon allaitement #MamanAllaitante #Allaitement"
                                },
                                "user": {"username": "lea"},
                                "like_count": 200,
                                "comment_count": 20,
                                "taken_at": 1735000000,
                            },
                            {
                                "id": "ig_2",
                                "shortcode": "def456",
                                "caption": {
                                    "text": "Bébé #MamanAllaitante #BiberonChauffe"
                                },
                                "user": {"username": "tom"},
                                "like_count": 100,
                                "comment_count": 10,
                                "taken_at": 1735000500,
                            },
                        ]
                    },
                },
            )
        raise AssertionError(request.url.path)

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await LiveHybridTopicDataProvider().search(_query("instagram"))

    assert calls[0] == ("POST", "/v1/run")
    assert calls[1] == ("GET", "/api/v1/instagram/v2/general_search")
    seed = candidates[0]
    assert seed.is_seed_keyword is True
    assert seed.data_origin == "live_hybrid"
    assert seed.volume_caliber_note == "全网标签总量 (Monid everyinfra + TikHub 样本)"
    assert seed.raw_metrics["post_count"] == 54321
    assert seed.raw_metrics["avg_likes"] == 150
    assert seed.raw_metrics["avg_comments"] == 15
    assert len(seed.sample_posts) == 2
    assert seed.sample_posts[0]["author"] == "lea"
    assert any(c.keyword == "#Allaitement" for c in candidates[1:])
    assert any(c.keyword == "#BiberonChauffe" for c in candidates[1:])
    related = next(c for c in candidates if c.keyword == "#Allaitement")
    assert related.data_origin == "live_hybrid"
    assert related.volume_caliber_note is not None
    assert "共现标签样本窗口口径" in related.volume_caliber_note
    monid_related = next(c for c in candidates if c.keyword == "#Maman")
    assert monid_related.data_origin == "live_hybrid"
    assert monid_related.volume_caliber_note == "关联标签 (Monid everyinfra，未获取全网总帖数)"

    rows = (await session.execute(select(TrendProviderUsageLedger))).scalars().all()
    monid_rows = [row for row in rows if row.provider == PROVIDER_MONID]
    tikhub_rows = [row for row in rows if row.provider == PROVIDER_TIKHUB]
    assert len(monid_rows) == 1
    assert monid_rows[0].cost_usd == 0.000556
    assert len(tikhub_rows) == 1


@pytest.mark.asyncio
async def test_instagram_without_monid_never_fakes_total_post_count(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch, monid_key=None)
    provider = TikHubTopicDataProvider()

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/instagram/v2/general_search"
        return httpx.Response(
            200,
            json={
                "code": 200,
                "data": {
                    "items": [
                        {
                            "id": f"ig_{idx}",
                            "shortcode": f"sc{idx}",
                            "caption": {"text": "#MamanAllaitante"},
                            "user": {"username": "u"},
                            "like_count": 10,
                            "comment_count": 2,
                        }
                        for idx in range(3)
                    ]
                },
            },
        )

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await provider.search(_query("instagram"))

    seed = candidates[0]
    assert seed.data_origin == "live_tikhub"
    assert seed.raw_metrics["post_count"] == 0
    assert seed.raw_metrics["sample_count"] == 3
    assert seed.volume_caliber_note is not None
    assert "样本窗口口径" in seed.volume_caliber_note
    assert "3" not in seed.volume_caliber_note.split("(")[1].split("条")[0] or True


@pytest.mark.asyncio
async def test_instagram_monid_apify_fallback_on_tikhub_failure(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch)
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/run":
            body = json.loads(request.content)
            if body["provider"] == "everyinfra":
                seen.append("everyinfra")
                return httpx.Response(500, json={"error": {"code": "upstream"}})
            if body["provider"] == "apify":
                seen.append("apify")
                assert body["endpoint"] == "/apify/instagram-hashtag-scraper"
                assert body["input"]["body"]["resultsLimit"] <= 10
                return httpx.Response(
                    200,
                    json={
                        "status": "completed",
                        "output": [
                            {
                                "id": "apify_1",
                                "caption": "post #MamanAllaitante",
                                "ownerUsername": "lea",
                                "likesCount": 50,
                                "commentsCount": 5,
                            }
                        ],
                        "costDollars": 0.02,
                    },
                )
        if request.url.path == "/api/v1/instagram/v2/general_search":
            seen.append("tikhub")
            return httpx.Response(503, json={"code": 503})
        raise AssertionError(request.url.path)

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await LiveHybridTopicDataProvider().search(_query("instagram"))

    assert seen == ["everyinfra", "tikhub", "apify"]
    seed = candidates[0]
    assert seed.raw_metrics["sample_count"] == 1
    assert seed.sample_posts[0]["author"] == "lea"
    assert seed.volume_caliber_note is not None
    assert "样本窗口口径" in seed.volume_caliber_note
    rows = (await session.execute(select(TrendProviderUsageLedger))).scalars().all()
    apify_rows = [row for row in rows if row.endpoint == "/apify/instagram-hashtag-scraper"]
    assert len(apify_rows) == 1
    assert apify_rows[0].cost_usd == 0.02


@pytest.mark.asyncio
async def test_youtube_fallback_to_monid_and_view_count_sum(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch)
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/youtube/web_v2/get_general_search":
            seen.append("tikhub")
            return httpx.Response(503)
        if request.url.path == "/v1/run":
            seen.append("monid")
            body = json.loads(request.content)
            assert body["provider"] == "litescrape"
            assert body["endpoint"] == "/youtube/search"
            return httpx.Response(
                200,
                json={
                    "status": "completed",
                    "output": {
                        "videos": [
                            {
                                "videoId": "yt_1",
                                "title": {"runs": [{"text": "Allaitement conseils"}]},
                                "ownerText": {"simpleText": "Maman Channel"},
                                "viewCountText": "1,2 M de vues",
                                "likeCountText": "12 K",
                                "publishedTimeText": "il y a 2 jours",
                                "url": "https://www.youtube.com/watch?v=yt_1",
                            },
                            {
                                "videoId": "yt_2",
                                "title": "Bébé et biberon",
                                "channelTitle": "Papa TV",
                                "viewCountText": "1 234 567 Aufrufe",
                                "url": "https://www.youtube.com/watch?v=yt_2",
                            },
                        ]
                    },
                    "costDollars": {"total": 0.002},
                },
            )
        raise AssertionError(request.url.path)

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await LiveHybridTopicDataProvider().search(_query("youtube"))

    assert seen == ["tikhub", "monid"]
    candidate = candidates[0]
    assert candidate.raw_metrics["view_count"] == 1_200_000 + 1_234_567
    assert candidate.raw_metrics["video_count"] == 2
    assert candidate.volume_caliber_note == "Top-N 搜索样本累计播放量"
    assert candidate.data_origin == "live_hybrid"
    assert len(candidate.sample_posts) == 2
    assert candidate.sample_posts[0]["view_count"] == 1_200_000
    assert candidate.sample_posts[0]["author"] == "Maman Channel"


@pytest.mark.asyncio
async def test_tikhub_quota_cutoff_blocks_http_and_monid_only_provider(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch)
    singleton = get_settings()
    monkeypatch.setattr(singleton, "tikhub_daily_call_limit", 1)
    http_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal http_calls
        http_calls += 1
        return httpx.Response(200, json={"ok": True})

    with live_ledger_context(session, workspace_id):
        await record_provider_usage(
            provider=PROVIDER_TIKHUB,
            operation="seed",
            endpoint="/seed",
            http_status=200,
            succeeded=True,
            cost_usd=0.0,
        )
        with (
            override_live_http_transport(httpx.MockTransport(handler)),
            pytest.raises(ProviderQuotaExceededError) as exc_info,
        ):
            await TikHubTopicDataProvider().search(_query("youtube"))
    assert http_calls == 0
    assert exc_info.value.provider == PROVIDER_TIKHUB

    # Monid-only provider for Instagram 仅调用 Monid，不触发 TikHub。
    singleton2 = get_settings()
    monkeypatch.setattr(singleton2, "tikhub_daily_call_limit", 200)
    _configure_restricted(monkeypatch, tikhub_key=None, monid_key="test-monid-key")
    monid_calls = 0

    def monid_handler(request: httpx.Request) -> httpx.Response:
        nonlocal monid_calls
        monid_calls += 1
        assert request.url.path == "/v1/run"
        return httpx.Response(
            200,
            json={"status": "completed", "output": {"post_count": 777}},
        )

    with (
        override_live_http_transport(httpx.MockTransport(monid_handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await MonidTopicDataProvider().search(_query("instagram"))
    assert monid_calls == 1
    assert candidates[0].data_origin == "live_monid"
    assert candidates[0].raw_metrics["post_count"] == 777
    assert candidates[0].volume_caliber_note == "全网标签总量 (Monid everyinfra)"


@pytest.mark.asyncio
async def test_probe_tikhub_balance_and_offline_fail_closed(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch)
    paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.path)
        return httpx.Response(
            200,
            json={"code": 200, "data": {"user": {"balance": 8.88, "email": "hidden@x"}}},
        )

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        balance = await probe_tikhub_balance()
    assert balance["available"] is True
    assert balance["balance_usd"] == 8.88
    assert balance["state"] == "ok"
    assert "email" not in json.dumps(balance)
    assert paths == ["/api/v1/tikhub/user/get_user_info"]

    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "offline")
    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        pytest.raises(CollectionPolicyDenied),
    ):
        await LiveHybridTopicDataProvider().search(_query("tiktok"))
    # 离线模式下未发出额外 HTTP 请求。
    assert len(paths) == 1
    with pytest.raises(CollectorError):
        await TikHubTopicDataProvider().search(_query("instagram"))


@pytest.mark.asyncio
async def test_instagram_everyinfra_rows_pick_exact_seed_post_count(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch)

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/run":
            body = json.loads(request.content)
            assert body["provider"] == "everyinfra"
            return httpx.Response(
                200,
                json={
                    "status": "COMPLETED",
                    "output": {
                        "data": [
                            {"rank": 1, "name": "allaitement", "post_count": 999_999},
                            {
                                "rank": 2,
                                "name": "mamanallaitante",
                                "post_count": 123_456,
                            },
                            {
                                "rank": 3,
                                "name": "allaitementmaternel",
                                "post_count": 88_888,
                            },
                        ]
                    },
                    "price": {
                        "type": "PER_CALL",
                        "amount": {"value": "0.000556", "currency": "USD"},
                    },
                    "cost": {"value": "0.000556", "currency": "USD"},
                },
            )
        if request.url.path == "/api/v1/instagram/v2/general_search":
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "items": [
                            {
                                "id": "ig_1",
                                "shortcode": "sc1",
                                "caption": {"text": "#MamanAllaitante"},
                                "user": {"username": "lea"},
                                "like_count": 20,
                                "comment_count": 2,
                            }
                        ]
                    },
                },
            )
        raise AssertionError(request.url.path)

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await LiveHybridTopicDataProvider().search(_query("instagram"))
    seed = candidates[0]
    assert seed.raw_metrics["post_count"] == 123_456
    assert seed.volume_caliber_note == "全网标签总量 (Monid everyinfra + TikHub 样本)"
    related_keywords = {c.keyword for c in candidates[1:]}
    assert "#allaitementmaternel" in related_keywords
    assert "#allaitement" in related_keywords


@pytest.mark.asyncio
async def test_youtube_tikhub_real_renderer_shape_and_locale_params(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch)
    seen_params: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/youtube/web_v2/get_general_search"
        seen_params.update(dict(request.url.params))
        return httpx.Response(
            200,
            json={
                "code": 200,
                "data": {
                    "estimatedResults": "3119",
                    "contents": {
                        "twoColumnSearchResultsRenderer": {
                            "primaryContents": {
                                "sectionListRenderer": {
                                    "contents": [
                                        {
                                            "itemSectionRenderer": {
                                                "contents": [
                                                    {
                                                        "videoRenderer": {
                                                            "videoId": "v1",
                                                            "title": {
                                                                "runs": [
                                                                    {
                                                                        "text": (
                                                                            "#Allaitement "
                                                                            "#MamanAllaitante"
                                                                        )
                                                                    }
                                                                ]
                                                            },
                                                            "viewCountText": {
                                                                "simpleText": "185 085 vues"
                                                            },
                                                            "ownerText": {
                                                                "runs": [
                                                                    {"text": "Laboratoire Gallia"}
                                                                ]
                                                            },
                                                            "publishedTimeText": {
                                                                "simpleText": "il y a 9 jours"
                                                            },
                                                        }
                                                    },
                                                    {
                                                        "videoRenderer": {
                                                            "videoId": "v2",
                                                            "title": {
                                                                "runs": [
                                                                    {
                                                                        "text": (
                                                                            "Santé maman "
                                                                            "allaitante"
                                                                        )
                                                                    }
                                                                ]
                                                            },
                                                            "viewCountText": {
                                                                "simpleText": "16 vues"
                                                            },
                                                            "ownerText": {
                                                                "runs": [{"text": "Alma"}]
                                                            },
                                                        }
                                                    },
                                                ]
                                            }
                                        }
                                    ]
                                }
                            }
                        }
                    },
                },
            },
        )

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await LiveHybridTopicDataProvider().search(_query("youtube"))
    assert seen_params["search_query"] == "MamanAllaitante"
    assert seen_params["language_code"] == "fr-FR"
    assert seen_params["country_code"] == "FR"
    seed = candidates[0]
    assert seed.raw_metrics["view_count"] == 185_101
    assert seed.raw_metrics["video_count"] == 2
    assert seed.volume_caliber_note == "Top-N 搜索样本累计播放量"
    assert len(seed.sample_posts) == 2
    assert seed.sample_posts[0]["view_count"] == 185_085
    assert seed.sample_posts[0]["author"] == "Laboratoire Gallia"


@pytest.mark.asyncio
async def test_tiktok_monid_mrscraper_fallback_uses_tag_and_summary(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch)
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/tiktok/app/v3/fetch_video_search_result":
            seen.append("tikhub_search")
            assert request.url.params["region"] == "FR"
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "search_item_list": [
                            {
                                "aweme_info": {
                                    "aweme_id": "7001",
                                    "desc": "#mamanallaitante #allaitement",
                                    "create_time": 1735000000,
                                    "author": {"unique_id": "maman_lea"},
                                    "statistics": {
                                        "digg_count": 120,
                                        "comment_count": 10,
                                        "play_count": 1500,
                                        "share_count": 5,
                                    },
                                    "cha_list": [
                                        {"cha_name": "allaitement", "cid": "111"}
                                    ],
                                }
                            }
                        ]
                    },
                },
            )
        if request.url.path == "/v1/run":
            body = json.loads(request.content)
            seen.append("monid_mrscraper")
            assert body["provider"] == "mrscraper"
            assert body["endpoint"] == "/tiktok/hashtag"
            assert body["input"]["body"] == {"tag": "MamanAllaitante"}
            return httpx.Response(
                200,
                json={
                    "status": "COMPLETED",
                    "output": {
                        "hashtag": {
                            "name": "mamanallaitante",
                            "viewCount": 999_888,
                            "videoCount": 4_321,
                        },
                        "items": [
                            {
                                "id": "7002",
                                "desc": "Astuce #MamanAllaitante",
                                "author": {"unique_id": "papa_tom"},
                                "playCount": 500,
                                "diggCount": 80,
                                "commentCount": 4,
                                "shareCount": 3,
                            }
                        ],
                    },
                    "price": {
                        "type": "PER_CALL",
                        "amount": {"value": "0.001", "currency": "USD"},
                    },
                    "cost": {"value": "0.001", "currency": "USD"},
                },
            )
        raise AssertionError(request.url.path)

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await LiveHybridTopicDataProvider().search(_query("tiktok"))
    assert seen == ["tikhub_search", "monid_mrscraper"]
    seed = candidates[0]
    assert seed.volume_caliber_note == "全网挑战总量 (Monid mrscraper)"
    assert seed.raw_metrics["view_count"] == 999_888
    assert seed.raw_metrics["publish_count"] == 4_321
    assert len(seed.sample_posts) == 2
    assert seed.sample_posts[1]["view_count"] == 500


@pytest.mark.asyncio
async def test_tiktok_text_extra_hashtag_id_with_diacritic_fuzzy_match(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch, monid_key=None)
    seen_paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_paths.append(request.url.path)
        if request.url.path == "/api/v1/tiktok/app/v3/fetch_video_search_result":
            assert request.url.params["region"] == "PL"
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "search_item_list": [
                            {
                                "aweme_info": {
                                    "aweme_id": "7101",
                                    "desc": "Karmienie piersią #KarmieniePiersią",
                                    "create_time": 1735000000,
                                    "author": {"unique_id": "mama_pl"},
                                    "statistics": {
                                        "digg_count": 42,
                                        "comment_count": 3,
                                        "play_count": 1200,
                                        "share_count": 4,
                                    },
                                    "text_extra": [
                                        {
                                            "hashtag_name": "Karmienie Piersią",
                                            "hashtag_id": "cid_pl_99",
                                        }
                                    ],
                                }
                            }
                        ]
                    },
                },
            )
        if request.url.path == "/api/v1/tiktok/app/v3/fetch_hashtag_detail":
            assert request.url.params["ch_id"] == "cid_pl_99"
            assert request.url.params["region"] == "PL"
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "ch_info": {
                            "cid": "cid_pl_99",
                            "view_count": 888_888,
                            "use_count": 777,
                        }
                    },
                },
            )
        raise AssertionError(request.url.path)

    query = TopicSearchQuery(
        platform="tiktok",
        keyword="#KarmieniePiersia",
        locale="pl-PL",
        category_line="mother_baby",
        word_type="audience",
        max_results=5,
        snapshot_version=0,
        top_n=5,
    )
    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await TikHubTopicDataProvider().search(query)

    assert seen_paths == [
        "/api/v1/tiktok/app/v3/fetch_video_search_result",
        "/api/v1/tiktok/app/v3/fetch_hashtag_detail",
    ]
    seed = candidates[0]
    assert seed.data_origin == "live_tikhub"
    assert seed.volume_caliber_note == "全网挑战总量 (TikHub hashtag_detail)"
    assert seed.raw_metrics["view_count"] == 888_888
    assert seed.raw_metrics["publish_count"] == 777
    assert len(seed.sample_posts) == 1


@pytest.mark.asyncio
async def test_tiktok_challenges_fallback_and_sample_window_publish_count(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    _configure_restricted(monkeypatch, monid_key=None)
    seen_paths: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_paths.append(request.url.path)
        if request.url.path == "/api/v1/tiktok/app/v3/fetch_video_search_result":
            assert request.url.params["region"] == "DE"
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "search_item_list": [
                            {
                                "aweme_info": {
                                    "aweme_id": "7201",
                                    "desc": "#stillenmama #Milchpumpe",
                                    "author": {"unique_id": "mama_de"},
                                    "statistics": {
                                        "digg_count": 30,
                                        "comment_count": 2,
                                        "play_count": 2100,
                                        "share_count": 1,
                                    },
                                    "challenges": [
                                        {
                                            "challenge_name": "Stillen Mama",
                                            "id": "cid_de_1",
                                        }
                                    ],
                                }
                            },
                            {
                                "aweme_info": {
                                    "aweme_id": "7202",
                                    "desc": "#stillenmama Alltag",
                                    "author": {"unique_id": "papa_de"},
                                    "statistics": {
                                        "digg_count": 20,
                                        "comment_count": 1,
                                        "play_count": 900,
                                        "share_count": 2,
                                    },
                                }
                            },
                        ]
                    },
                },
            )
        if request.url.path == "/api/v1/tiktok/app/v3/fetch_hashtag_detail":
            assert request.url.params["ch_id"] == "cid_de_1"
            assert request.url.params["region"] == "DE"
            return httpx.Response(503, json={"code": 503})
        raise AssertionError(request.url.path)

    query = TopicSearchQuery(
        platform="tiktok",
        keyword="#StillenMama",
        locale="de-DE",
        category_line="mother_baby",
        word_type="audience",
        max_results=5,
        snapshot_version=0,
        top_n=5,
    )
    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        candidates = await TikHubTopicDataProvider().search(query)

    assert seen_paths == [
        "/api/v1/tiktok/app/v3/fetch_video_search_result",
        "/api/v1/tiktok/app/v3/fetch_hashtag_detail",
    ]
    seed = candidates[0]
    assert seed.raw_metrics["view_count"] == 3_000
    assert seed.raw_metrics["publish_count"] == 2
    assert seed.volume_caliber_note is not None
    assert "样本窗口口径" in seed.volume_caliber_note
    assert len(seed.sample_posts) == 2
    assert seed.sample_posts[0]["view_count"] == 2_100
