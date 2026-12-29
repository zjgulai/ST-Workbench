"""Trend Workbench 采集用量遥测聚合与路由测试。"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncGenerator, AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TrendProviderUsageLedger
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.services.tikhub_transport import (
    reset_tikhub_transport_circuit,
)
from data_intelligence_hub.services.trend_workbench_telemetry import (
    build_sources_telemetry,
    sanitize_error_code,
)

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


def _make_settings() -> Settings:
    return Settings(
        app_env="development",
        tikhub_daily_call_limit=200,
        exa_daily_call_limit=100,
        monid_daily_call_limit=50,
        monid_daily_budget_usd=1.0,
    )


@pytest_asyncio.fixture()
async def session_ctx() -> AsyncIterator[
    tuple[AsyncSession, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID]
]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async with session_factory() as session:
        user_a = User(
            email=f"tel-a-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="x",
            name="User A",
        )
        user_b = User(
            email=f"tel-b-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="x",
            name="User B",
        )
        session.add_all([user_a, user_b])
        await session.flush()

        ws_a = Workspace(
            name="WS A",
            slug=DEMO_WORKSPACE_SLUG,
            owner_id=user_a.id,
        )
        ws_b = Workspace(
            name="WS B",
            slug=f"ws-b-{uuid.uuid4().hex[:6]}",
            owner_id=user_b.id,
        )
        session.add_all([ws_a, ws_b])
        await session.flush()

        session.add_all(
            [
                WorkspaceMember(workspace_id=ws_a.id, user_id=user_a.id, role="owner"),
                WorkspaceMember(workspace_id=ws_b.id, user_id=user_b.id, role="owner"),
            ]
        )
        await session.commit()
        yield session, ws_a.id, ws_b.id, user_a.id, user_b.id

    await engine.dispose()


def _entry(
    workspace_id: uuid.UUID,
    *,
    provider: str,
    platform: str | None,
    operation: str = "topic_search",
    endpoint: str = "/api/test",
    succeeded: bool = True,
    http_status: int | None = 200,
    cost_usd: float = 0.0,
    latency_ms: int | None = 120,
    error_code: str | None = None,
    created_at: datetime,
) -> TrendProviderUsageLedger:
    return TrendProviderUsageLedger(
        workspace_id=workspace_id,
        provider=provider,
        platform=platform,
        operation=operation,
        endpoint=endpoint,
        usage_date=created_at.astimezone(UTC).date(),
        http_status=http_status,
        succeeded=succeeded,
        cost_usd=cost_usd,
        latency_ms=latency_ms,
        error_code=error_code,
        created_at=created_at,
    )


def test_sanitize_error_code_strips_queries_credentials_and_tokens() -> None:
    assert sanitize_error_code(None) is None
    assert sanitize_error_code("   ") is None
    raw = (
        "https://user:pass@api.example.com/v1/search?api_key=SECRET123&token=XYZ "
        "Bearer abc.def.ghi api_key=MY_KEY sk-1234567890abcdef"
    )
    cleaned = sanitize_error_code(raw)
    assert cleaned is not None
    for secret in ("SECRET123", "XYZ", "abc.def.ghi", "MY_KEY", "sk-1234567890abcdef", "pass@"):
        assert secret not in cleaned
    assert "api.example.com/v1/search" in cleaned
    assert "Bearer [redacted]" in cleaned


@pytest.mark.asyncio
async def test_sources_telemetry_empty_ledger_defaults(
    session_ctx: tuple[AsyncSession, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID],
) -> None:
    session, ws_a, _, _, _ = session_ctx
    now = datetime(2026, 12, 24, 15, 30, tzinfo=UTC)
    payload = await build_sources_telemetry(
        session, ws_a, settings=_make_settings(), window_days=7, events_limit=30, now=now
    )

    assert payload["workspace_id"] == str(ws_a)
    assert payload["window_days"] == 7
    assert payload["generated_at"] == now.isoformat()
    assert payload["tikhub_transport_mode"] in {
        "monid_proxy_first",
        "auto_fallback_monid",
        "auto_direct",
        "direct_only",
    }
    assert payload["tikhub_transport_label"]
    assert payload["monid_tikhub_proxy"] == {
        "total_calls": 0,
        "succeeded_calls": 0,
        "failed_calls": 0,
        "direct_402_fallback_count": 0,
        "avg_latency_ms": None,
        "total_cost_usd": 0.0,
        "max_cost_per_call_usd": 0.0,
    }

    kpis = payload["hero_kpis"]
    assert kpis["today_total_calls"] == 0
    assert kpis["succeeded_count"] == 0
    assert kpis["failed_count"] == 0
    assert kpis["cached_or_skipped_count"] == 0
    assert kpis["quota_usage_pct"] == 0.0
    assert kpis["daily_call_cap"] == 350
    assert kpis["today_cost_usd"] == 0.0
    assert kpis["daily_cost_cap_usd"] == 1.0
    assert kpis["avg_cost_usd"] == 0.0
    assert kpis["hourly_sparkline"] == [0] * 12

    heatmap = payload["usage_heatmap"]
    assert len(heatmap) == 168
    assert all(
        cell["calls"] == 0 and cell["cost_usd"] == 0.0 and cell["level"] == 0
        for cell in heatmap
    )
    assert {cell["row_index"] for cell in heatmap} == set(range(7))
    assert {cell["col_index"] for cell in heatmap} == set(range(24))
    assert {cell["col_label"] for cell in heatmap} == {f"{h:02d}" for h in range(24)}

    channels = payload["channel_health_timeline"]
    assert [c["channel_key"] for c in channels] == [
        "tikhub_instagram",
        "tikhub_tiktok",
        "tikhub_youtube",
        "monid_ig_calibrate",
        "exa_community",
    ]
    for ch in channels:
        assert ch["success_rate_pct"] is None
        assert ch["total_calls"] == 0
        assert len(ch["slots"]) == 28
        assert all(
            slot["status"] == "idle" and slot["avg_latency_ms"] is None
            for slot in ch["slots"]
        )

    dist = payload["provider_distribution"]
    assert [(d["provider"], d["color_token"]) for d in dist] == [
        ("tikhub", "--cat-1"),
        ("monid", "--cat-2"),
        ("exa", "--cat-3"),
    ]
    assert all(
        d["calls"] == 0
        and d["calls_pct"] == 0.0
        and d["cost_usd"] == 0.0
        and d["cost_pct"] == 0.0
        for d in dist
    )
    assert payload["recent_events"] == []


@pytest.mark.asyncio
async def test_sources_telemetry_aggregates_and_isolates_workspace(
    session_ctx: tuple[AsyncSession, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID],
) -> None:
    session, ws_a, ws_b, _, _ = session_ctx
    now = datetime(2026, 12, 24, 15, 30, tzinfo=UTC)

    rows = [
        # Same hour slot (2026-12-24 14:xx) in ws_a: TikHub IG healthy
        _entry(
            ws_a,
            provider="tikhub",
            platform="instagram",
            latency_ms=100,
            created_at=now - timedelta(hours=1, minutes=10),
        ),
        _entry(
            ws_a,
            provider="tikhub",
            platform="instagram",
            latency_ms=200,
            created_at=now - timedelta(hours=1, minutes=5),
        ),
        # TikHub TT warning (1 success, 1 fail in same slot)
        _entry(
            ws_a,
            provider="tikhub",
            platform="tiktok",
            latency_ms=150,
            created_at=now - timedelta(hours=2, minutes=10),
        ),
        _entry(
            ws_a,
            provider="tikhub",
            platform="tiktok",
            succeeded=False,
            http_status=500,
            latency_ms=450,
            error_code="http_500?token=TOP_SECRET_123",
            created_at=now - timedelta(hours=2, minutes=5),
        ),
        # TikHub YT cached/skipped
        _entry(
            ws_a,
            provider="tikhub",
            platform="youtube",
            http_status=304,
            latency_ms=10,
            error_code="cache_hit",
            created_at=now - timedelta(hours=3),
        ),
        # Monid IG calibration (with cost)
        _entry(
            ws_a,
            provider="monid",
            platform="instagram",
            cost_usd=0.002,
            latency_ms=800,
            created_at=now - timedelta(minutes=20),
        ),
        # Monid balance probe (platform None -> counts in KPIs & distribution, NOT IG channel)
        _entry(
            ws_a,
            provider="monid",
            platform=None,
            operation="probe_balance",
            cost_usd=0.0,
            latency_ms=90,
            created_at=now - timedelta(minutes=15),
        ),
        # Exa community: both platform=None (real exa_topic_expand shape) and platform="web"
        _entry(
            ws_a,
            provider="exa",
            platform=None,
            operation="exa_expand",
            cost_usd=0.003,
            latency_ms=500,
            created_at=now - timedelta(days=1, hours=2),
        ),
        _entry(
            ws_a,
            provider="exa",
            platform="web",
            operation="exa_expand",
            succeeded=False,
            http_status=401,
            cost_usd=0.001,
            latency_ms=300,
            error_code="Bearer SUPER_SECRET_TOKEN",
            created_at=now - timedelta(minutes=5),
        ),
        # Out-of-window row (10 days ago)
        _entry(
            ws_a,
            provider="tikhub",
            platform="instagram",
            cost_usd=0.5,
            created_at=now - timedelta(days=10),
        ),
        # Other workspace row (MUST be isolated out)
        _entry(
            ws_b,
            provider="monid",
            platform="instagram",
            cost_usd=0.99,
            error_code="OTHER_WS_LEAK",
            created_at=now - timedelta(minutes=2),
        ),
    ]
    session.add_all(rows)
    await session.commit()

    payload = await build_sources_telemetry(
        session, ws_a, settings=_make_settings(), window_days=7, events_limit=5, now=now
    )

    kpis = payload["hero_kpis"]
    # Today (2026-12-24) rows in ws_a = 8 (excludes yesterday's Exa, 10d ago row, ws_b row)
    assert kpis["today_total_calls"] == 8
    assert kpis["succeeded_count"] == 5
    assert kpis["failed_count"] == 2
    assert kpis["cached_or_skipped_count"] == 1
    assert kpis["quota_usage_pct"] == round((8 / 350) * 100.0, 1)
    assert kpis["today_cost_usd"] == pytest.approx(0.003)
    assert kpis["avg_cost_usd"] == pytest.approx(round(0.003 / 8, 6))
    assert len(kpis["hourly_sparkline"]) == 12
    assert sum(kpis["hourly_sparkline"]) == 8

    # Heatmap Thursday (weekday=3): hour 15 has 3 calls (max -> level 4), hour 14 has 2 (level 3)
    thursday_14 = next(
        c for c in payload["usage_heatmap"] if c["row_index"] == 3 and c["col_index"] == 14
    )
    thursday_15 = next(
        c for c in payload["usage_heatmap"] if c["row_index"] == 3 and c["col_index"] == 15
    )
    assert thursday_14["calls"] == 2
    assert thursday_14["level"] == 3
    assert thursday_14["row_label"] == "周四"
    assert thursday_14["col_label"] == "14"
    assert thursday_15["calls"] == 3
    assert thursday_15["level"] == 4

    channels = {c["channel_key"]: c for c in payload["channel_health_timeline"]}
    assert channels["tikhub_instagram"]["total_calls"] == 2
    assert channels["tikhub_instagram"]["success_rate_pct"] == 100.0
    ig_active = [s for s in channels["tikhub_instagram"]["slots"] if s["calls"] > 0]
    assert ig_active[0]["status"] == "healthy"
    assert ig_active[0]["avg_latency_ms"] == 150

    assert channels["tikhub_tiktok"]["total_calls"] == 2
    assert channels["tikhub_tiktok"]["success_rate_pct"] == 50.0
    tt_active = [s for s in channels["tikhub_tiktok"]["slots"] if s["calls"] > 0]
    assert tt_active[0]["status"] == "warning"

    assert channels["monid_ig_calibrate"]["total_calls"] == 1
    assert channels["monid_ig_calibrate"]["success_rate_pct"] == 100.0

    assert channels["exa_community"]["total_calls"] == 2
    assert channels["exa_community"]["success_rate_pct"] == 50.0
    exa_statuses = {s["status"] for s in channels["exa_community"]["slots"] if s["calls"] > 0}
    assert exa_statuses == {"healthy", "error"}

    dist = {d["provider"]: d for d in payload["provider_distribution"]}
    assert dist["tikhub"]["calls"] == 5
    assert dist["monid"]["calls"] == 2
    assert dist["exa"]["calls"] == 2
    assert dist["tikhub"]["calls_pct"] == pytest.approx(55.6)
    assert dist["monid"]["cost_usd"] == pytest.approx(0.002)
    assert dist["exa"]["cost_usd"] == pytest.approx(0.004)
    assert dist["exa"]["cost_pct"] == pytest.approx(66.7)

    events = payload["recent_events"]
    assert len(events) == 5
    serialized = json.dumps(payload, ensure_ascii=False)
    for forbidden in ("TOP_SECRET_123", "SUPER_SECRET_TOKEN", "OTHER_WS_LEAK"):
        assert forbidden not in serialized


@pytest.mark.asyncio
async def test_sources_telemetry_route_auth_validation_and_isolation(
    session_ctx: tuple[AsyncSession, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, ws_a, ws_b, user_a, user_b = session_ctx
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    now = datetime.now(UTC)
    session.add_all(
        [
            _entry(ws_a, provider="tikhub", platform="instagram", latency_ms=111, created_at=now),
            _entry(
                ws_b,
                provider="exa",
                platform="web",
                cost_usd=0.05,
                latency_ms=222,
                created_at=now,
            ),
        ]
    )
    await session.commit()

    async def override_session() -> AsyncGenerator[AsyncSession, None]:
        yield session

    app.dependency_overrides[get_session] = override_session
    try:
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            unauth = await client.get("/api/trend-workbench/sources/telemetry")
            assert unauth.status_code == 401

            client.cookies.set("access_token", create_access_token(user_a))
            invalid = await client.get(
                "/api/trend-workbench/sources/telemetry",
                params={"window_days": 31},
            )
            assert invalid.status_code == 422

            invalid_limit = await client.get(
                "/api/trend-workbench/sources/telemetry",
                params={"events_limit": 0},
            )
            assert invalid_limit.status_code == 422

            resp_a = await client.get(
                "/api/trend-workbench/sources/telemetry",
                params={"window_days": 7, "events_limit": 10},
            )
            assert resp_a.status_code == 200, resp_a.text
            body_a = resp_a.json()
            assert body_a["workspace_id"] == str(ws_a)
            assert body_a["hero_kpis"]["today_total_calls"] == 1
            assert len(body_a["recent_events"]) == 1
            assert body_a["recent_events"][0]["provider"] == "tikhub"

            client.cookies.set("access_token", create_access_token(user_b))
            client.cookies.set("active_workspace", str(ws_b))
            resp_b = await client.get("/api/trend-workbench/sources/telemetry")
            assert resp_b.status_code == 200, resp_b.text
            body_b = resp_b.json()
            assert body_b["workspace_id"] == str(ws_b)
            assert body_b["hero_kpis"]["today_total_calls"] == 1
            assert body_b["recent_events"][0]["provider"] == "exa"
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_sources_telemetry_copy_hygiene(
    session_ctx: tuple[AsyncSession, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID],
) -> None:
    session, ws_a, _, _, _ = session_ctx
    now = datetime.now(UTC)
    reset_tikhub_transport_circuit()
    for mode in ("auto", "direct_only", "monid_proxy_first"):
        settings = Settings(app_env="development", tikhub_transport_mode=mode)
        payload = await build_sources_telemetry(
            session, ws_a, settings=settings, window_days=7, events_limit=10, now=now
        )
        for text in _iter_strings(payload):
            for token in FORBIDDEN_COPY_TOKENS:
                assert token not in text, f"forbidden copy token {token!r} in {text!r}"

    # Also verify auto_fallback_monid label stays clean.
    session.add_all(
        [
            _entry(
                ws_a,
                provider="tikhub",
                platform="tiktok",
                operation="tiktok_video_search",
                endpoint="/api/v1/tiktok/app/v3/fetch_video_search_result",
                succeeded=False,
                http_status=402,
                cost_usd=0.0,
                latency_ms=210,
                error_code="http_402",
                created_at=now - timedelta(minutes=2),
            ),
            _entry(
                ws_a,
                provider="monid",
                platform="tiktok",
                operation="tiktok_video_search",
                endpoint="/api/v1/tiktok/app/v3/fetch_video_search_result",
                succeeded=True,
                http_status=200,
                cost_usd=0.001,
                latency_ms=28000,
                created_at=now - timedelta(minutes=1),
            ),
        ]
    )
    await session.commit()
    fallback_payload = await build_sources_telemetry(
        session,
        ws_a,
        settings=Settings(app_env="development", tikhub_transport_mode="auto"),
        window_days=7,
        events_limit=10,
        now=now,
    )
    assert fallback_payload["tikhub_transport_mode"] == "auto_fallback_monid"
    assert fallback_payload["tikhub_transport_label"] == "自动降级 Monid 代理"
    for text in _iter_strings(fallback_payload):
        for token in FORBIDDEN_COPY_TOKENS:
            assert token not in text, f"forbidden copy token {token!r} in {text!r}"


@pytest.mark.asyncio
async def test_sources_telemetry_monid_tikhub_proxy_stats_and_402_detection(
    session_ctx: tuple[AsyncSession, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID],
) -> None:
    session, ws_a, ws_b, _, _ = session_ctx
    now = datetime(2026, 12, 29, 10, 0, tzinfo=UTC)
    reset_tikhub_transport_circuit()

    session.add_all(
        [
            # Direct TikHub HTTP 402 trigger ($0.0)
            _entry(
                ws_a,
                provider="tikhub",
                platform="tiktok",
                operation="tiktok_video_search",
                endpoint="/api/v1/tiktok/app/v3/fetch_video_search_result",
                succeeded=False,
                http_status=402,
                cost_usd=0.0,
                latency_ms=150,
                error_code="http_402",
                created_at=now - timedelta(minutes=10),
            ),
            # Monid-proxied TikHub row matched via /api/v1/ endpoint
            _entry(
                ws_a,
                provider="monid",
                platform="tiktok",
                operation="custom_proxy_call",
                endpoint="/api/v1/tiktok/app/v3/fetch_video_search_result",
                succeeded=True,
                http_status=200,
                cost_usd=0.001,
                latency_ms=24000,
                created_at=now - timedelta(minutes=9),
            ),
            # Monid-proxied TikHub row matched via instagram_ operation prefix
            _entry(
                ws_a,
                provider="monid",
                platform="instagram",
                operation="instagram_general_search",
                endpoint="/v1/run",
                succeeded=True,
                http_status=200,
                cost_usd=0.002,
                latency_ms=36000,
                created_at=now - timedelta(minutes=8),
            ),
            # Monid-proxied TikHub failed row matched via youtube_ operation prefix
            _entry(
                ws_a,
                provider="monid",
                platform="youtube",
                operation="youtube_video_info",
                endpoint="/v1/run",
                succeeded=False,
                http_status=504,
                cost_usd=0.0,
                latency_ms=90000,
                error_code="timeout",
                created_at=now - timedelta(minutes=7),
            ),
            # Non-proxy Monid row (MUST be excluded from monid_tikhub_proxy)
            _entry(
                ws_a,
                provider="monid",
                platform=None,
                operation="probe_balance",
                endpoint="/v1/wallet",
                succeeded=True,
                http_status=200,
                cost_usd=0.005,
                latency_ms=100,
                created_at=now - timedelta(minutes=6),
            ),
            # Other workspace proxy row (MUST be isolated out)
            _entry(
                ws_b,
                provider="monid",
                platform="tiktok",
                operation="tiktok_video_search",
                endpoint="/api/v1/tiktok/app/v3/fetch_video_search_result",
                succeeded=True,
                http_status=200,
                cost_usd=0.004,
                latency_ms=1000,
                created_at=now - timedelta(minutes=5),
            ),
        ]
    )
    await session.commit()

    auto_settings = Settings(app_env="development", tikhub_transport_mode="auto")
    payload = await build_sources_telemetry(
        session, ws_a, settings=auto_settings, window_days=7, events_limit=20, now=now
    )
    assert payload["tikhub_transport_mode"] == "auto_fallback_monid"
    assert payload["tikhub_transport_label"] == "自动降级 Monid 代理"
    proxy = payload["monid_tikhub_proxy"]
    assert proxy == {
        "total_calls": 3,
        "succeeded_calls": 2,
        "failed_calls": 1,
        "direct_402_fallback_count": 1,
        "avg_latency_ms": 50000,
        "total_cost_usd": 0.003,
        "max_cost_per_call_usd": 0.002,
    }

    # Explicit monid_proxy_first overrides fallback label cleanly.
    proxy_first_settings = Settings(
        app_env="development", tikhub_transport_mode="monid_proxy_first"
    )
    proxy_first_payload = await build_sources_telemetry(
        session,
        ws_a,
        settings=proxy_first_settings,
        window_days=7,
        events_limit=20,
        now=now,
    )
    assert proxy_first_payload["tikhub_transport_mode"] == "monid_proxy_first"
    assert proxy_first_payload["tikhub_transport_label"] == "Monid 代理优先"
