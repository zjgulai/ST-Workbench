"""Phase 2 配额成本熔断账本与 Provider 解析单元测试。"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.collectors.outbound_policy import CollectionPolicyDenied
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_EXA,
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
    ProviderQuotaExceededError,
    build_phase2_live_engines,
    check_provider_quota,
    get_daily_usage,
    live_ledger_context,
    provider_api_key,
    provider_key_configured,
    record_provider_usage,
    resolve_active_topic_provider,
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
            email=f"ledger-{uuid.uuid4().hex[:8]}@example.com",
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


def _restricted_settings(**overrides: object) -> Settings:
    settings = Settings(
        app_env="development",
        collection_network_mode="restricted",
        topic_radar_provider="live_hybrid",
        monid_api_key=None,
        tikhub_daily_call_limit=200,
        exa_daily_call_limit=100,
        monid_daily_call_limit=50,
        monid_max_cost_per_call_usd=0.05,
        monid_daily_budget_usd=1.0,
    )
    for key, value in overrides.items():
        setattr(settings, key, value)
    return settings


def test_resolve_active_topic_provider_falls_back_safely(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    offline = Settings(collection_network_mode="offline", topic_radar_provider="live_hybrid")
    monkeypatch.setenv("TIKHUB_API_KEY", "fake-tikhub")
    assert resolve_active_topic_provider(offline, env={"TIKHUB_API_KEY": "x"}) == "offline"

    restricted_offline = Settings(
        collection_network_mode="restricted", topic_radar_provider="offline"
    )
    assert (
        resolve_active_topic_provider(restricted_offline, env={"TIKHUB_API_KEY": "x"})
        == "offline"
    )

    restricted_tikhub = Settings(
        collection_network_mode="restricted", topic_radar_provider="tikhub"
    )
    assert resolve_active_topic_provider(restricted_tikhub, env={}) == "offline"
    assert (
        resolve_active_topic_provider(restricted_tikhub, env={"TIKHUB_API_KEY": "x"})
        == "tikhub"
    )

    restricted_monid = Settings(
        collection_network_mode="restricted", topic_radar_provider="monid"
    )
    assert (
        resolve_active_topic_provider(restricted_monid, env={"MONID_API_KEY": "m"})
        == "monid"
    )
    restricted_hybrid = Settings(
        collection_network_mode="restricted", topic_radar_provider="live_hybrid"
    )
    assert (
        resolve_active_topic_provider(restricted_hybrid, env={"MONID_API_KEY": "m"})
        == "live_hybrid"
    )
    assert (
        provider_api_key(PROVIDER_EXA, restricted_hybrid, env={"EXA_API_KEY": "e"})
        == "e"
    )
    assert provider_key_configured(PROVIDER_TIKHUB, restricted_hybrid, env={}) is False


@pytest.mark.asyncio
async def test_quota_check_offline_policy_blocks_before_ledger(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "offline")
    with pytest.raises(CollectionPolicyDenied):
        await check_provider_quota(PROVIDER_TIKHUB, settings=_restricted_settings())


@pytest.mark.asyncio
async def test_daily_call_limit_and_monid_budget_cutoff(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")

    settings = _restricted_settings(
        tikhub_daily_call_limit=2,
        monid_daily_call_limit=10,
        monid_daily_budget_usd=0.001,
        monid_max_cost_per_call_usd=0.05,
    )
    with live_ledger_context(session, workspace_id):
        await record_provider_usage(
            provider=PROVIDER_TIKHUB,
            operation="test",
            endpoint="/api/v1/test",
            http_status=200,
            succeeded=True,
            cost_usd=0.0,
        )
        await record_provider_usage(
            provider=PROVIDER_TIKHUB,
            operation="test",
            endpoint="/api/v1/test",
            http_status=200,
            succeeded=True,
            cost_usd=0.0,
        )
        used, cost = await get_daily_usage(session, PROVIDER_TIKHUB)
        assert used == 2
        assert cost == 0.0
        with pytest.raises(ProviderQuotaExceededError) as exc_info:
            await check_provider_quota(PROVIDER_TIKHUB, session=session, settings=settings)
        assert exc_info.value.provider == PROVIDER_TIKHUB
        assert exc_info.value.code == "daily_quota_reached"
        assert exc_info.value.to_detail()["code"] == "daily_quota_reached"

        await record_provider_usage(
            provider=PROVIDER_MONID,
            operation="test",
            endpoint="/instagram/hashtag_search",
            http_status=200,
            succeeded=True,
            cost_usd=0.001,
        )
        with pytest.raises(ProviderQuotaExceededError) as budget_exc:
            await check_provider_quota(
                PROVIDER_MONID,
                estimated_cost_usd=0.001,
                session=session,
                settings=settings,
            )
        assert budget_exc.value.provider == PROVIDER_MONID
        assert "美元预算上限" in budget_exc.value.message

        # 单次预估成本超过 max_cost_per_call_usd 时立即硬熔断。
        clamps_settings = _restricted_settings(
            monid_daily_budget_usd=0.06,
            monid_max_cost_per_call_usd=0.05,
        )
        with pytest.raises(ProviderQuotaExceededError) as max_cost_exc:
            await check_provider_quota(
                PROVIDER_MONID,
                estimated_cost_usd=999.0,
                session=session,
                settings=clamps_settings,
            )
        assert max_cost_exc.value.provider == PROVIDER_MONID
        assert max_cost_exc.value.code == "daily_quota_reached"
        assert "单次预估成本超限" in max_cost_exc.value.message


@pytest.mark.asyncio
async def test_phase2_live_engines_snapshot_states(
    db_bundle: tuple[AsyncSession, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace_id = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "offline")
    offline = _restricted_settings(collection_network_mode="offline")
    snapshot = await build_phase2_live_engines(session, settings=offline)
    assert snapshot["active_topic_provider"] == "offline"
    engines = {entry["provider"]: entry for entry in snapshot["engines"]}
    assert set(engines) == {PROVIDER_TIKHUB, PROVIDER_EXA, PROVIDER_MONID}
    assert engines[PROVIDER_TIKHUB]["state"] == "offline_blocked"
    assert engines[PROVIDER_TIKHUB]["state_label"] == "离线门禁阻断"

    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    restricted = _restricted_settings(monid_daily_budget_usd=0.01)
    with live_ledger_context(session, workspace_id):
        for _ in range(2):
            await record_provider_usage(
                provider=PROVIDER_EXA,
                operation="exa_expand",
                endpoint="/search",
                http_status=200,
                succeeded=True,
                cost_usd=0.01,
                workspace_id=workspace_id,
            )
    snapshot2 = await build_phase2_live_engines(
        session,
        settings=restricted,
        env={"TIKHUB_API_KEY": "x", "EXA_API_KEY": "y", "MONID_API_KEY": "z"},
        balances={"tikhub": {"available": True, "balance_usd": 12.5, "held_usd": 0.0,
                             "checked_at": "2026-12-23T00:00:00+00:00", "state": "ok"}},
    )
    engines2 = {entry["provider"]: entry for entry in snapshot2["engines"]}
    assert snapshot2["active_topic_provider"] == "live_hybrid"
    assert engines2[PROVIDER_TIKHUB]["key_configured"] is True
    assert engines2[PROVIDER_TIKHUB]["balance_usd"] == 12.5
    assert engines2[PROVIDER_MONID]["daily_budget_usd"] == 0.01
    assert engines2[PROVIDER_MONID]["max_cost_per_call_usd"] == 0.05
    assert engines2[PROVIDER_EXA]["used_calls"] == 2
    assert engines2[PROVIDER_EXA]["cost_usd"] == 0.02
    assert engines2[PROVIDER_EXA]["state"] == "ok"
