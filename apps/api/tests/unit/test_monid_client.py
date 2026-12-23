"""Monid 轻量客户端单元测试（MockTransport，全程零真实外呼）。"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.collectors.base import CollectorError
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TrendProviderUsageLedger
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services import monid_client
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    ProviderQuotaExceededError,
    live_ledger_context,
    override_live_http_transport,
    record_provider_usage,
)
from data_intelligence_hub.services.monid_client import (
    fetch_wallet_balance,
    parse_monid_cost_usd,
    run_monid,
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
            email=f"monid-{uuid.uuid4().hex[:8]}@example.com",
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


def _settings(**overrides: object) -> Settings:
    settings = Settings(
        app_env="development",
        collection_network_mode="restricted",
        monid_api_key="test-monid-key",
        monid_base_url="https://monid.example.test",
        monid_daily_call_limit=50,
        monid_max_cost_per_call_usd=0.05,
        monid_daily_budget_usd=1.0,
    )
    for key, value in overrides.items():
        setattr(settings, key, value)
    return settings


def test_parse_monid_cost_usd_variants() -> None:
    assert parse_monid_cost_usd({"billing": {"calculatedCost": 556}}) == 0.000556
    assert parse_monid_cost_usd({"billing": {"calculatedCostUsd": 0.0123}}) == 0.0123
    assert (
        parse_monid_cost_usd({"costDollars": {"total": 0.045}})
        == 0.045
    )
    assert parse_monid_cost_usd({"costMicroDollars": 2500}) == 0.0025
    assert parse_monid_cost_usd({"price": 1000}) == 1000.0
    # 真实 /v1/runs/:id 信封：price 为标价对象，cost 为实际计费（未扣费时为 0）。
    assert (
        parse_monid_cost_usd(
            {
                "price": {
                    "type": "PER_CALL",
                    "amount": {"value": "0.000556", "currency": "USD"},
                },
                "cost": {"value": 0, "currency": "USD"},
            }
        )
        == 0.0
    )
    assert (
        parse_monid_cost_usd(
            {
                "price": {
                    "type": "PER_CALL",
                    "amount": {"value": "0.000556", "currency": "USD"},
                },
                "cost": {"value": "0.000556", "currency": "USD"},
            }
        )
        == 0.000556
    )
    assert (
        parse_monid_cost_usd(
            {
                "price": {
                    "type": "PER_CALL",
                    "amount": {"value": "0.001", "currency": "USD"},
                },
            },
            provider="mrscraper",
            endpoint="/tiktok/hashtag",
        )
        == 0.001
    )
    assert (
        parse_monid_cost_usd(
            {},
            provider="everyinfra",
            endpoint="/instagram/hashtag_search",
        )
        == 0.000556
    )
    assert (
        parse_monid_cost_usd(
            {},
            provider="mrscraper",
            endpoint="/tiktok/hashtag",
        )
        == 0.001
    )


@pytest.mark.asyncio
async def test_run_monid_sync_200_envelope_max_cost_and_ledger(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    settings = _settings(monid_max_cost_per_call_usd=0.05)

    captured: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == "Bearer test-monid-key"
        assert request.url.path == "/v1/run"
        body = json.loads(request.content)
        captured.append(body)
        return httpx.Response(
            200,
            json={
                "runId": "run_sync_1",
                "status": "completed",
                "output": {"post_count": 4321, "related_tags": ["Allaitement"]},
                "billing": {"calculatedCost": 556},
            },
        )

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        result = await run_monid(
            "everyinfra",
            "/instagram/hashtag_search",
            operation="instagram_hashtag_search",
            body={"keyword": "MamanAllaitante"},
            platform="instagram",
            estimated_cost_usd=0.000556,
            settings=settings,
        )

    assert result.ok is True
    assert result.output == {"post_count": 4321, "related_tags": ["Allaitement"]}
    assert result.cost_usd == 0.000556
    assert result.run_id == "run_sync_1"
    assert captured[0]["provider"] == "everyinfra"
    assert captured[0]["endpoint"] == "/instagram/hashtag_search"
    assert captured[0]["maxCost"] == 0.05
    assert captured[0]["input"]["body"] == {"keyword": "MamanAllaitante"}

    rows = (await session.execute(select(TrendProviderUsageLedger))).scalars().all()
    assert len(rows) == 1
    assert rows[0].provider == PROVIDER_MONID
    assert rows[0].succeeded is True
    assert rows[0].cost_usd == 0.000556
    assert rows[0].operation == "instagram_hashtag_search"


@pytest.mark.asyncio
async def test_run_monid_async_202_polling(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setattr(monid_client, "_MONID_POLL_INTERVAL_SECONDS", 0.01)
    settings = _settings()
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(f"{request.method} {request.url.path}")
        if request.method == "POST":
            return httpx.Response(202, json={"runId": "run_async_1", "status": "queued"})
        if request.url.path == "/v1/runs/run_async_1":
            if len(calls) == 2:
                return httpx.Response(200, json={"id": "run_async_1", "status": "running"})
            return httpx.Response(
                200,
                json={
                    "id": "run_async_1",
                    "status": "completed",
                    "output": {"view_count": 99},
                    "price": 0.001,
                },
            )
        raise AssertionError(request.url.path)

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        result = await run_monid(
            "mrscraper",
            "/tiktok/hashtag",
            operation="tiktok_hashtag_fallback",
            body={"hashtag": "MamanAllaitante"},
            platform="tiktok",
            estimated_cost_usd=0.001,
            settings=settings,
            poll_timeout_seconds=2.0,
        )

    assert result.ok is True
    assert result.output == {"view_count": 99}
    assert result.cost_usd == 0.001
    assert calls == [
        "POST /v1/run",
        "GET /v1/runs/run_async_1",
        "GET /v1/runs/run_async_1",
    ]


@pytest.mark.asyncio
async def test_run_monid_quota_cutoff_blocks_http_and_records_failure(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    settings = _settings(monid_daily_call_limit=1)
    network_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal network_calls
        network_calls += 1
        return httpx.Response(500, json={"error": {"code": "upstream_error"}})

    with live_ledger_context(session, workspace_id):
        await record_provider_usage(
            provider=PROVIDER_MONID,
            operation="seed",
            endpoint="/v1/test",
            http_status=200,
            succeeded=True,
            cost_usd=0.0,
        )
        with (
            override_live_http_transport(httpx.MockTransport(handler)),
            pytest.raises(ProviderQuotaExceededError),
        ):
            await run_monid(
                "everyinfra",
                "/instagram/hashtag_search",
                operation="instagram_hashtag_search",
                body={"keyword": "x"},
                settings=settings,
            )
    assert network_calls == 0


@pytest.mark.asyncio
async def test_run_monid_upstream_error_records_failed_ledger(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    settings = _settings()

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"code": "rate_limited"}})

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        result = await run_monid(
            "everyinfra",
            "/instagram/hashtag_search",
            operation="instagram_hashtag_search",
            body={"keyword": "x"},
            settings=settings,
        )
    assert result.ok is False
    assert result.http_status == 429
    assert result.error_code == "rate_limited"
    rows = (await session.execute(select(TrendProviderUsageLedger))).scalars().all()
    assert len(rows) == 1
    assert rows[0].succeeded is False
    assert rows[0].http_status == 429


@pytest.mark.asyncio
async def test_fetch_wallet_balance_and_missing_key(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    settings = _settings()

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/wallet/balance"
        return httpx.Response(
            200,
            json={"data": {"balance": 12.345678, "held": 0.5}},
        )

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        result = await fetch_wallet_balance(settings)
    assert result.ok is True
    assert result.balance_usd == 12.345678
    assert result.held_usd == 0.5

    no_key = _settings(monid_api_key=None)
    monkeypatch.delenv("MONID_API_KEY", raising=False)
    with pytest.raises(CollectorError):
        await fetch_wallet_balance(no_key)


@pytest.mark.asyncio
async def test_fetch_wallet_balance_real_nested_amount_shape(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    settings = _settings()

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/wallet/balance"
        return httpx.Response(
            200,
            json={
                "balance": {"value": 49.58287, "currency": "USD"},
                "held": {"value": 0, "currency": "USD"},
                "topup": {"dashboard": "https://app.monid.ai/wallet"},
            },
        )

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        result = await fetch_wallet_balance(settings)
    assert result.ok is True
    assert result.balance_usd == 49.58287
    assert result.held_usd == 0.0


@pytest.mark.asyncio
async def test_run_monid_completed_with_provider_503_is_failed_and_unbilled(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setattr(monid_client, "_MONID_POLL_INTERVAL_SECONDS", 0.01)
    settings = _settings()
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(f"{request.method} {request.url.path}")
        if request.method == "POST":
            return httpx.Response(202, json={"runId": "run_503", "status": "QUEUED"})
        assert request.url.path == "/v1/runs/run_503"
        if len(calls) == 2:
            return httpx.Response(200, json={"id": "run_503", "status": "RUNNING"})
        return httpx.Response(
            200,
            json={
                "runId": "run_503",
                "status": "COMPLETED",
                "providerResponse": {
                    "httpStatus": 503,
                    "error": {
                        "error": {
                            "code": "unavailable",
                            "message": (
                                "The provider is temporarily unavailable; "
                                "you were not charged."
                            ),
                        }
                    },
                },
                "price": {
                    "type": "PER_CALL",
                    "amount": {"value": "0.000556", "currency": "USD"},
                },
                "cost": {"value": 0, "currency": "USD"},
                "output": None,
            },
        )

    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(session, workspace_id),
    ):
        result = await run_monid(
            "everyinfra",
            "/instagram/hashtag_search",
            operation="instagram_hashtag_search",
            body={"keyword": "MamanAllaitante"},
            platform="instagram",
            estimated_cost_usd=0.000556,
            settings=settings,
            poll_timeout_seconds=2.0,
        )

    assert result.ok is False
    assert result.http_status == 503
    assert result.error_code == "unavailable"
    assert result.cost_usd == 0.0
    rows = (await session.execute(select(TrendProviderUsageLedger))).scalars().all()
    assert len(rows) == 1
    assert rows[0].succeeded is False
    assert rows[0].http_status == 503
    assert rows[0].error_code == "unavailable"
    assert rows[0].cost_usd == 0.0
