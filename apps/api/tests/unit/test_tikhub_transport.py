"""TikHub 传输路由器、非对称解包、并发限流与配额熔断单元测试（全程离线 MockTransport）。"""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
import pytest_asyncio
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.collectors.live_topic_providers import _tikhub_get
from data_intelligence_hub.collectors.outbound_policy import CollectionPolicyDenied
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TrendProviderUsageLedger
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services import monid_client, tikhub_transport
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
    ProviderQuotaExceededError,
    check_provider_quota,
    live_ledger_context,
    override_live_http_transport,
    record_provider_usage,
    resolve_active_topic_provider,
)
from data_intelligence_hub.services.monid_client import run_monid
from data_intelligence_hub.services.tikhub_transport import (
    call_tikhub_endpoint,
    effective_tikhub_transport_state,
    is_direct_402_tripped,
    reset_tikhub_transport_circuit,
    unwrap_tikhub_payload,
)


@pytest.fixture(autouse=True)
def _reset_circuit() -> Any:
    reset_tikhub_transport_circuit()
    yield
    reset_tikhub_transport_circuit()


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
            email=f"transport-{uuid.uuid4().hex[:8]}@example.com",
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


def _make_settings(**overrides: object) -> Settings:
    settings = Settings(
        app_env="development",
        collection_network_mode="restricted",
        topic_radar_provider="live_hybrid",
        monid_api_key="test-monid-key",
        monid_base_url="https://monid.example.test",
        monid_daily_call_limit=50,
        monid_max_cost_per_call_usd=0.05,
        monid_daily_budget_usd=1.0,
        tikhub_daily_call_limit=200,
        tikhub_transport_mode="auto",
        tikhub_monid_proxy_max_cost_usd=0.005,
        tikhub_monid_proxy_concurrency=3,
        tikhub_monid_proxy_poll_timeout_seconds=95.0,
    )
    for key, value in overrides.items():
        setattr(settings, key, value)
    return settings


def test_config_defaults_and_bounds() -> None:
    defaults = Settings(app_env="development")
    assert defaults.monid_max_cost_per_call_usd == 0.05
    assert defaults.tikhub_transport_mode == "auto"
    assert defaults.tikhub_monid_proxy_max_cost_usd == 0.005
    assert defaults.tikhub_monid_proxy_concurrency == 3
    assert defaults.tikhub_monid_proxy_poll_timeout_seconds == 95.0

    with pytest.raises(ValidationError):
        Settings(tikhub_monid_proxy_concurrency=1)
    with pytest.raises(ValidationError):
        Settings(tikhub_monid_proxy_concurrency=5)
    with pytest.raises(ValidationError):
        Settings(tikhub_monid_proxy_max_cost_usd=0.06)
    with pytest.raises(ValidationError):
        Settings(tikhub_monid_proxy_poll_timeout_seconds=89.0)


def test_resolve_active_topic_provider_allows_monid_proxy_for_tikhub() -> None:
    auto_settings = _make_settings(tikhub_transport_mode="auto", topic_radar_provider="tikhub")
    proxy_settings = _make_settings(
        tikhub_transport_mode="monid_proxy_first",
        topic_radar_provider="tikhub",
    )
    direct_settings = _make_settings(
        tikhub_transport_mode="direct_only",
        topic_radar_provider="tikhub",
    )
    env_monid_only = {"MONID_API_KEY": "m"}
    assert resolve_active_topic_provider(auto_settings, env=env_monid_only) == "tikhub"
    assert resolve_active_topic_provider(proxy_settings, env=env_monid_only) == "tikhub"
    assert resolve_active_topic_provider(direct_settings, env=env_monid_only) == "offline"
    assert resolve_active_topic_provider(auto_settings, env={"TIKHUB_API_KEY": "t"}) == "tikhub"


def test_effective_transport_state_helpers() -> None:
    assert effective_tikhub_transport_state(_make_settings(tikhub_transport_mode="auto")) == (
        "auto_direct"
    )
    assert (
        effective_tikhub_transport_state(
            _make_settings(tikhub_transport_mode="auto"),
            has_ledger_402_fallback=True,
        )
        == "auto_fallback_monid"
    )
    assert (
        effective_tikhub_transport_state(_make_settings(tikhub_transport_mode="direct_only"))
        == "direct_only"
    )
    assert (
        effective_tikhub_transport_state(
            _make_settings(tikhub_transport_mode="monid_proxy_first")
        )
        == "monid_proxy_first"
    )


@pytest.mark.asyncio
async def test_auto_402_switches_to_monid_and_latches_circuit(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setenv("TIKHUB_API_KEY", "test-tikhub-key")
    monkeypatch.setenv("MONID_API_KEY", "test-monid-key")
    settings = _make_settings(tikhub_transport_mode="auto", monid_max_cost_per_call_usd=0.05)

    seen_requests: list[tuple[str, str, dict[str, Any] | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.tikhub.io":
            seen_requests.append(("direct", request.url.path, None))
            return httpx.Response(402, json={"detail": "insufficient balance"})
        if request.url.host == "monid.example.test" and request.url.path == "/v1/run":
            body = json.loads(request.content)
            seen_requests.append(("monid", request.url.path, body))
            return httpx.Response(
                200,
                json={
                    "runId": "run_proxy_1",
                    "status": "completed",
                    "output": {"aweme_list": [{"aweme_id": "v1"}], "cursor": 20, "has_more": 1},
                    "cost": {"value": 0.001, "currency": "USD"},
                },
            )
        raise AssertionError(f"unexpected URL: {request.url}")

    with override_live_http_transport(httpx.MockTransport(handler)):
        first = await call_tikhub_endpoint(
            "/api/v1/tiktok/app/v3/fetch_video_search_result",
            query_params={"keyword": "breast pump", "count": 20, "offset": 0, "region": "US"},
            platform="tiktok",
            operation="tiktok_video_search",
            estimated_cost_usd=0.001,
            max_cost_usd=0.05,
            settings=settings,
            session=session,
            workspace_id=workspace_id,
        )
        second = await call_tikhub_endpoint(
            "/api/v1/tiktok/app/v3/fetch_video_search_result",
            query_params={"keyword": "breast pump", "count": 20, "offset": 20, "region": "US"},
            platform="tiktok",
            operation="tiktok_video_search",
            estimated_cost_usd=0.001,
            max_cost_usd=0.05,
            settings=settings,
            session=session,
            workspace_id=workspace_id,
        )

    assert first.ok is True
    assert first.transport_used == "monid_proxy"
    assert first.provider_recorded == PROVIDER_MONID
    assert first.direct_402_fallback is True
    assert first.cost_usd == 0.001
    assert first.cursor == 20
    assert first.has_more is True
    assert first.items == [{"aweme_id": "v1"}]
    assert is_direct_402_tripped() is True
    assert effective_tikhub_transport_state(settings) == "auto_fallback_monid"

    assert second.ok is True
    assert second.transport_used == "monid_proxy"
    assert second.direct_402_fallback is True

    # 第二次调用跳过直连：总共只有 1 次直连 + 2 次 Monid。
    assert [entry[0] for entry in seen_requests] == ["direct", "monid", "monid"]
    for _kind, _path, body in seen_requests[1:]:
        assert body is not None
        assert body["provider"] == "tikhub"
        assert body["maxCost"] == 0.005

    rows = (
        await session.execute(select(TrendProviderUsageLedger))
    ).scalars().all()
    assert len(rows) == 3
    tikhub_rows = [row for row in rows if row.provider == PROVIDER_TIKHUB]
    monid_rows = [row for row in rows if row.provider == PROVIDER_MONID]
    assert len(tikhub_rows) == 1
    assert tikhub_rows[0].http_status == 402
    assert tikhub_rows[0].succeeded is False
    assert tikhub_rows[0].cost_usd == 0.0
    assert len(monid_rows) == 2
    assert all(row.succeeded is True for row in monid_rows)
    assert sum(row.cost_usd for row in monid_rows) == pytest.approx(0.002)


@pytest.mark.asyncio
async def test_monid_proxy_first_and_direct_only_modes(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setenv("TIKHUB_API_KEY", "test-tikhub-key")
    monkeypatch.setenv("MONID_API_KEY", "test-monid-key")

    seen: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.url.host, request.method))
        if request.url.host == "monid.example.test":
            body = json.loads(request.content)
            assert body["maxCost"] == 0.005
            assert body["input"]["body"] == {"industry_id": "12000000000"}
            return httpx.Response(
                200,
                json={
                    "status": "completed",
                    "output": {"hashtag_list": [{"name": "baby"}]},
                    "cost": {"value": 0.001},
                },
            )
        if request.url.host == "api.tikhub.io":
            return httpx.Response(402, json={"error": "no credit"})
        raise AssertionError(request.url)

    proxy_settings = _make_settings(tikhub_transport_mode="monid_proxy_first")
    with override_live_http_transport(httpx.MockTransport(handler)):
        res_proxy = await call_tikhub_endpoint(
            "/api/v1/tiktok/ads/get_trends_hashtag_list",
            method="POST",
            json_body={"industry_id": "12000000000"},
            platform="tiktok",
            operation="tiktok_ads_trends",
            max_cost_usd=0.02,
            settings=proxy_settings,
            session=session,
            workspace_id=workspace_id,
        )
    assert res_proxy.ok is True
    assert res_proxy.transport_used == "monid_proxy"
    assert res_proxy.direct_402_fallback is False
    assert res_proxy.items == [{"name": "baby"}]
    assert seen == [("monid.example.test", "POST")]

    direct_settings = _make_settings(tikhub_transport_mode="direct_only")
    with override_live_http_transport(httpx.MockTransport(handler)):
        res_direct = await call_tikhub_endpoint(
            "/api/v1/tiktok/app/v3/fetch_video_search_result",
            method="GET",
            query_params={"keyword": "stroller"},
            platform="tiktok",
            operation="tiktok_video_search",
            settings=direct_settings,
            session=session,
            workspace_id=workspace_id,
        )
    assert res_direct.ok is False
    assert res_direct.transport_used == "tikhub_direct"
    assert res_direct.http_status == 402
    assert res_direct.direct_402_fallback is False
    assert is_direct_402_tripped() is False
    assert seen == [("monid.example.test", "POST"), ("api.tikhub.io", "GET")]


@pytest.mark.asyncio
async def test_auto_missing_tikhub_key_falls_back_to_monid(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.delenv("TIKHUB_API_KEY", raising=False)
    monkeypatch.setenv("MONID_API_KEY", "test-monid-key")
    settings = _make_settings(tikhub_transport_mode="auto")

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "monid.example.test"
        return httpx.Response(
            200,
            json={
                "status": "completed",
                "output": {
                    "data": {"count": 1, "items": [{"id": "ig1"}]},
                    "pagination_token": "p1",
                },
                "cost": {"value": 0.002},
            },
        )

    with override_live_http_transport(httpx.MockTransport(handler)):
        res = await call_tikhub_endpoint(
            "/api/v1/instagram/v2/general_search",
            query_params={"keyword": "maman"},
            platform="instagram",
            operation="instagram_search",
            settings=settings,
            session=session,
            workspace_id=workspace_id,
        )
    assert res.ok is True
    assert res.transport_used == "monid_proxy"
    assert res.direct_402_fallback is True
    assert res.pagination_token == "p1"
    assert res.has_more is True
    assert is_direct_402_tripped() is True


@pytest.mark.asyncio
async def test_monid_client_max_cost_override(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    settings = _make_settings(monid_max_cost_per_call_usd=0.05)
    captured_costs: list[float] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_costs.append(json.loads(request.content)["maxCost"])
        return httpx.Response(200, json={"status": "completed", "output": {}, "cost": {"value": 0}})

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        await run_monid(
            "tikhub",
            "/api/v1/test",
            operation="tiktok_search",
            max_cost_usd=0.003,
            settings=settings,
        )
        await run_monid(
            "tikhub",
            "/api/v1/test",
            operation="tiktok_search",
            max_cost_usd=0.09,
            settings=settings,
        )
    assert captured_costs == [0.003, 0.05]


def test_unwrap_tikhub_payload_asymmetric_shapes() -> None:
    # TT: search_item_list with aweme_info
    tt_search = unwrap_tikhub_payload(
        {
            "search_item_list": [{"type": 1, "aweme_info": {"aweme_id": "a1"}}],
            "cursor": 20,
            "has_more": 1,
        },
        platform="tiktok",
    )
    assert tt_search["items"] == [{"aweme_id": "a1"}]
    assert tt_search["cursor"] == 20
    assert tt_search["has_more"] is True

    # TT: direct wrapper + entityInfos + data.list + data.aweme_list + hashtag_list
    assert unwrap_tikhub_payload(
        {"code": 200, "data": {"entityInfos": [{"id": "e1"}]}}, platform="tiktok"
    )["items"] == [{"id": "e1"}]
    assert unwrap_tikhub_payload(
        {"data": {"list": [{"id": "l1"}]}}, platform="tiktok"
    )["items"] == [{"id": "l1"}]
    assert unwrap_tikhub_payload(
        {"data": {"aweme_list": [{"aweme_id": "aw2"}]}}, platform="tiktok"
    )["items"] == [{"aweme_id": "aw2"}]
    assert unwrap_tikhub_payload(
        {"hashtag_list": [{"name": "tirelait"}]}, platform="tiktok"
    )["items"] == [{"name": "tirelait"}]

    # YT: nested contents with videoRenderer + get_video_info preserving videoDetails
    yt_search = unwrap_tikhub_payload(
        {
            "contents": {
                "twoColumnSearchResultsRenderer": {
                    "primaryContents": {
                        "sectionListRenderer": {
                            "contents": [
                                {"videoRenderer": {"videoId": "yt1"}},
                                {"videoRenderer": {"videoId": "yt2"}},
                                {"videoRenderer": {"videoId": "yt1"}},
                            ]
                        }
                    }
                }
            }
        },
        platform="youtube",
    )
    assert yt_search["items"] == [{"videoId": "yt1"}, {"videoId": "yt2"}]

    yt_detail = unwrap_tikhub_payload(
        {"code": 200, "data": {"videoDetails": {"videoId": "vid9", "shortDescription": "#bébé"}}},
        platform="youtube",
    )
    assert yt_detail["payload"]["videoDetails"] == {
        "videoId": "vid9",
        "shortDescription": "#bébé",
    }

    # IG wrapped envelope preserves data + pagination_token
    ig = unwrap_tikhub_payload(
        {
            "data": {"count": 2, "items": [{"code": "AbCd"}, {"code": "EfGh"}]},
            "pagination_token": "ig_tok_2",
        },
        platform="instagram",
    )
    assert len(ig["items"]) == 2
    assert ig["pagination_token"] == "ig_tok_2"
    assert ig["has_more"] is True
    assert ig["payload"]["data"]["count"] == 2
    assert ig["payload"]["pagination_token"] == "ig_tok_2"


@pytest.mark.asyncio
async def test_monid_proxy_semaphore_bounds_concurrency(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setattr(monid_client, "_MONID_POLL_INTERVAL_SECONDS", 0.01)
    settings = _make_settings(
        tikhub_transport_mode="monid_proxy_first",
        tikhub_monid_proxy_concurrency=2,
        tikhub_monid_proxy_poll_timeout_seconds=95.0,
    )

    active = 0
    max_active = 0
    seen_poll_timeouts: list[float] = []
    real_run_monid = monid_client.run_monid

    async def fake_run_monid(*args: Any, **kwargs: Any) -> Any:
        nonlocal active, max_active
        active += 1
        max_active = max(max_active, active)
        seen_poll_timeouts.append(float(kwargs["poll_timeout_seconds"]))
        try:
            await asyncio.sleep(0.03)
            return await real_run_monid(*args, **kwargs)
        finally:
            active -= 1

    monkeypatch.setattr(tikhub_transport, "run_monid", fake_run_monid)

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"status": "completed", "output": {"aweme_list": []}})

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        results = await asyncio.gather(
            *[
                call_tikhub_endpoint(
                    "/api/v1/tiktok/app/v3/fetch_video_search_result",
                    query_params={"keyword": f"kw{i}"},
                    platform="tiktok",
                    settings=settings,
                )
                for i in range(6)
            ]
        )
    assert all(r.ok for r in results)
    assert max_active == 2
    assert all(t >= 95.0 for t in seen_poll_timeouts)


@pytest.mark.asyncio
async def test_quota_breakers_all_raise_429_without_outbound_calls(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()

    # offline 模式硬阻断（即便无密钥也抛 CollectionPolicyDenied）
    monkeypatch.setattr(singleton, "collection_network_mode", "offline")
    monkeypatch.delenv("TIKHUB_API_KEY", raising=False)
    monkeypatch.delenv("MONID_API_KEY", raising=False)
    with pytest.raises(CollectionPolicyDenied):
        await call_tikhub_endpoint("/api/v1/test", settings=_make_settings())

    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setenv("TIKHUB_API_KEY", "test-tikhub-key")
    monkeypatch.setenv("MONID_API_KEY", "test-monid-key")

    network_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal network_calls
        network_calls += 1
        return httpx.Response(200, json={})

    # 1. MONID_MAX_COST_PER_CALL_USD 单次预估超限
    max_cost_settings = _make_settings(monid_max_cost_per_call_usd=0.005)
    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        pytest.raises(ProviderQuotaExceededError) as max_cost_exc,
    ):
        await check_provider_quota(
            PROVIDER_MONID,
            estimated_cost_usd=0.01,
            session=session,
            settings=max_cost_settings,
        )
    assert max_cost_exc.value.code == "daily_quota_reached"
    assert "Monid 单次预估成本超限" in max_cost_exc.value.message

    # 2. MONID_DAILY_BUDGET_USD 日美元预算超限
    budget_settings = _make_settings(
        monid_daily_call_limit=50,
        monid_daily_budget_usd=0.005,
        monid_max_cost_per_call_usd=0.005,
    )
    with live_ledger_context(session, workspace_id):
        await record_provider_usage(
            provider=PROVIDER_MONID,
            operation="seed",
            endpoint="/api/v1/test",
            http_status=200,
            succeeded=True,
            cost_usd=0.004,
        )
        with (
            override_live_http_transport(httpx.MockTransport(handler)),
            pytest.raises(ProviderQuotaExceededError) as budget_exc,
        ):
            await call_tikhub_endpoint(
                "/api/v1/test",
                estimated_cost_usd=0.002,
                settings=_make_settings(
                    tikhub_transport_mode="monid_proxy_first",
                    monid_daily_budget_usd=budget_settings.monid_daily_budget_usd,
                    monid_max_cost_per_call_usd=budget_settings.monid_max_cost_per_call_usd,
                ),
            )
    assert budget_exc.value.provider == PROVIDER_MONID
    assert "美元预算上限" in budget_exc.value.message

    # 3. MONID_DAILY_CALL_LIMIT 日调用次数超限
    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        pytest.raises(ProviderQuotaExceededError) as monid_calls_exc,
    ):
        await call_tikhub_endpoint(
            "/api/v1/test",
            estimated_cost_usd=0.001,
            settings=_make_settings(
                tikhub_transport_mode="monid_proxy_first",
                monid_daily_call_limit=1,
            ),
            session=session,
            workspace_id=workspace_id,
        )
    assert monid_calls_exc.value.provider == PROVIDER_MONID
    assert "已达今日调用上限" in monid_calls_exc.value.message

    # 4. TIKHUB_DAILY_CALL_LIMIT 日调用次数超限
    with live_ledger_context(session, workspace_id):
        await record_provider_usage(
            provider=PROVIDER_TIKHUB,
            operation="seed",
            endpoint="/api/v1/test",
            http_status=200,
            succeeded=True,
            cost_usd=0.0,
        )
        with (
            override_live_http_transport(httpx.MockTransport(handler)),
            pytest.raises(ProviderQuotaExceededError) as tikhub_calls_exc,
        ):
            await call_tikhub_endpoint(
                "/api/v1/test",
                settings=_make_settings(
                    tikhub_transport_mode="direct_only",
                    tikhub_daily_call_limit=1,
                ),
            )
    assert tikhub_calls_exc.value.provider == PROVIDER_TIKHUB
    assert "已达今日调用上限" in tikhub_calls_exc.value.message
    assert network_calls == 0


@pytest.mark.asyncio
async def test_live_topic_providers_tikhub_get_delegates_and_skips_probe_balance(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setenv("TIKHUB_API_KEY", "test-tikhub-key")
    monkeypatch.setenv("MONID_API_KEY", "test-monid-key")
    settings = _make_settings(tikhub_transport_mode="monid_proxy_first")
    hosts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        hosts.append(request.url.host)
        if request.url.host == "monid.example.test":
            return httpx.Response(
                200,
                json={"status": "completed", "output": {"aweme_list": [{"aweme_id": "m1"}]}},
            )
        return httpx.Response(200, json={"code": 200, "data": {"user": {"balance": 5.0}}})

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        search_res = await _tikhub_get(
            "/api/v1/tiktok/app/v3/fetch_video_search_result",
            {"keyword": "baby"},
            operation="tiktok_video_search",
            platform="tiktok",
            settings=settings,
        )
        balance_res = await _tikhub_get(
            "/api/v1/tikhub/user/get_user_info",
            {},
            operation="probe_balance",
            platform=None,
            settings=settings,
        )

    assert search_res.ok is True
    assert search_res.data == {"code": 200, "data": {"aweme_list": [{"aweme_id": "m1"}]}}
    assert balance_res.ok is True
    assert hosts == ["monid.example.test", "api.tikhub.io"]
