"""实网外部调用配额、美元成本熔断账本与出站门禁。

所有实网 Provider（TikHub / Exa / Monid）在发起 HTTP 请求前必须：
1. 通过 ``assert_collector_allowed`` 校验服务端出站策略；
2. 查询当日 ``trend_provider_usage_ledger`` 累计调用次数与美元消耗；
3. 超限时立即抛出 ``ProviderQuotaExceededError``（API 映射 HTTP 429）。
"""

from __future__ import annotations

import os
import time
import uuid
import weakref
from collections.abc import AsyncIterator, Iterator, Mapping
from contextlib import asynccontextmanager, contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.collectors.base import CollectorError
from data_intelligence_hub.collectors.outbound_policy import assert_collector_allowed
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.models.topic_radar import TrendProviderUsageLedger

PROVIDER_TIKHUB = "tikhub"
PROVIDER_EXA = "exa"
PROVIDER_MONID = "monid"
LIVE_PROVIDERS: tuple[str, ...] = (PROVIDER_TIKHUB, PROVIDER_EXA, PROVIDER_MONID)

_PROVIDER_COLLECTOR_TYPES: dict[str, str] = {
    PROVIDER_TIKHUB: "tikhub_social",
    PROVIDER_MONID: "tikhub_social",
    PROVIDER_EXA: "exa_search",
}

_PROVIDER_LABELS: dict[str, str] = {
    PROVIDER_TIKHUB: "TikHub",
    PROVIDER_EXA: "Exa",
    PROVIDER_MONID: "Monid",
}

STATE_OK = "ok"
STATE_QUOTA_REACHED = "quota_reached"
STATE_UNCONFIGURED = "unconfigured"
STATE_OFFLINE_BLOCKED = "offline_blocked"

_STATE_LABELS: dict[str, str] = {
    STATE_OK: "正常",
    STATE_QUOTA_REACHED: "已达今日上限",
    STATE_UNCONFIGURED: "未配密钥",
    STATE_OFFLINE_BLOCKED: "离线门禁阻断",
}


class ProviderQuotaExceededError(CollectorError):
    """当日调用次数或美元预算达到熔断上限。"""

    def __init__(
        self,
        provider: str,
        message: str,
        *,
        code: str = "daily_quota_reached",
    ) -> None:
        self.provider = provider
        self.code = code
        self.message = message
        super().__init__(message)

    def to_detail(self) -> dict[str, str]:
        return {
            "code": self.code,
            "provider": self.provider,
            "message": self.message,
        }


@dataclass
class LedgerContext:
    session: AsyncSession | None = None
    workspace_id: uuid.UUID | None = None
    operation: str = "topic_search"


_CURRENT_LEDGER_CONTEXT: ContextVar[LedgerContext | None] = ContextVar(
    "trend_provider_usage_ledger_context", default=None
)


@contextmanager
def live_ledger_context(
    session: AsyncSession | None,
    workspace_id: uuid.UUID | None,
    *,
    operation: str = "topic_search",
) -> Iterator[LedgerContext]:
    ctx = LedgerContext(
        session=session,
        workspace_id=workspace_id,
        operation=operation,
    )
    token = _CURRENT_LEDGER_CONTEXT.set(ctx)
    try:
        yield ctx
    finally:
        _CURRENT_LEDGER_CONTEXT.reset(token)


def get_ledger_context() -> LedgerContext | None:
    return _CURRENT_LEDGER_CONTEXT.get()


@dataclass(frozen=True)
class QuotaCheckResult:
    provider: str
    used_calls: int
    daily_call_limit: int
    cost_usd: float
    daily_budget_usd: float | None = None
    max_cost_per_call_usd: float | None = None


def _env_value(name: str, env: Mapping[str, str] | None = None) -> str:
    if env is not None:
        return str(env.get(name, "") or "").strip()
    return os.environ.get(name, "").strip()


def provider_api_key(
    provider: str,
    settings: Settings | None = None,
    *,
    env: Mapping[str, str] | None = None,
) -> str:
    """读取指定实网引擎密钥；仅返回给 HTTP 客户端构造请求头，不得记录或外泄。"""
    resolved = settings or get_settings()
    if provider == PROVIDER_TIKHUB:
        return _env_value("TIKHUB_API_KEY", env)
    if provider == PROVIDER_EXA:
        return _env_value("EXA_API_KEY", env)
    if provider == PROVIDER_MONID:
        configured = (resolved.monid_api_key or "").strip()
        return configured or _env_value("MONID_API_KEY", env)
    raise ValueError(f"unsupported live provider: {provider}")


def provider_key_configured(
    provider: str,
    settings: Settings | None = None,
    *,
    env: Mapping[str, str] | None = None,
) -> bool:
    try:
        return bool(provider_api_key(provider, settings, env=env))
    except ValueError:
        return False


def provider_daily_limit(provider: str, settings: Settings) -> int:
    if provider == PROVIDER_TIKHUB:
        return int(settings.tikhub_daily_call_limit)
    if provider == PROVIDER_EXA:
        return int(settings.exa_daily_call_limit)
    if provider == PROVIDER_MONID:
        return int(settings.monid_daily_call_limit)
    raise ValueError(f"unsupported live provider: {provider}")


def resolve_active_topic_provider(
    settings: Settings | None = None,
    *,
    env: Mapping[str, str] | None = None,
) -> str:
    """解析当前生效的话题雷达数据 Provider。

    当 ``COLLECTION_NETWORK_MODE == offline``、配置为 ``offline`` 或对应密钥
    未配置时，安全回退 ``offline``。
    """
    resolved = settings or get_settings()
    if resolved.effective_collection_network_mode != "restricted":
        return "offline"
    configured = resolved.effective_topic_radar_provider
    if configured == "offline":
        return "offline"
    if configured == "tikhub":
        if provider_key_configured(PROVIDER_TIKHUB, resolved, env=env):
            return "tikhub"
        if resolved.tikhub_transport_mode in {"auto", "monid_proxy_first"} and (
            provider_key_configured(PROVIDER_MONID, resolved, env=env)
        ):
            return "tikhub"
        return "offline"
    if configured == "monid":
        return (
            "monid"
            if provider_key_configured(PROVIDER_MONID, resolved, env=env)
            else "offline"
        )
    if configured == "live_hybrid":
        has_tikhub = provider_key_configured(PROVIDER_TIKHUB, resolved, env=env)
        has_monid = provider_key_configured(PROVIDER_MONID, resolved, env=env)
        if has_tikhub or has_monid:
            return "live_hybrid"
        return "offline"
    return "offline"


_LEDGER_SESSION_LOCKS_KEY = "_live_quota_ledger_locks"


def _session_db_lock(session: AsyncSession) -> Any:
    import asyncio

    loop = asyncio.get_running_loop()
    info = session.sync_session.info
    locks = info.get(_LEDGER_SESSION_LOCKS_KEY)
    if not isinstance(locks, weakref.WeakKeyDictionary):
        locks = weakref.WeakKeyDictionary()
        info[_LEDGER_SESSION_LOCKS_KEY] = locks
    lock = locks.get(loop)
    if lock is None:
        lock = asyncio.Lock()
        locks[loop] = lock
    return lock


async def get_daily_usage(
    session: AsyncSession,
    provider: str,
    *,
    day: date | None = None,
) -> tuple[int, float]:
    usage_date = day or datetime.now(UTC).date()
    stmt = select(
        func.count(TrendProviderUsageLedger.id),
        func.coalesce(func.sum(TrendProviderUsageLedger.cost_usd), 0.0),
    ).where(
        TrendProviderUsageLedger.provider == provider,
        TrendProviderUsageLedger.usage_date == usage_date,
    )
    async with _session_db_lock(session):
        row = (await session.execute(stmt)).one()
    used = int(row[0] or 0)
    cost = round(float(row[1] or 0.0), 6)
    return used, cost


async def check_provider_quota(
    provider: str,
    *,
    session: AsyncSession | None = None,
    estimated_cost_usd: float = 0.0,
    settings: Settings | None = None,
    day: date | None = None,
) -> QuotaCheckResult:
    """发起实网请求前的出站策略与配额硬熔断校验。"""
    resolved = settings or get_settings()
    collector_type = _PROVIDER_COLLECTOR_TYPES.get(provider)
    if collector_type is None:
        raise ValueError(f"unsupported live provider: {provider}")

    # 服务端出站策略先于配额查询；离线模式会直接抛 CollectionPolicyDenied。
    assert_collector_allowed(collector_type)

    limit = provider_daily_limit(provider, resolved)
    if session is None:
        ctx = get_ledger_context()
        session = ctx.session if ctx is not None else None

    used_calls = 0
    cost_usd = 0.0
    if session is not None:
        used_calls, cost_usd = await get_daily_usage(session, provider, day=day)

    if used_calls >= limit:
        raise ProviderQuotaExceededError(
            provider,
            f"{_PROVIDER_LABELS.get(provider, provider)} 已达今日调用上限（{used_calls}/{limit}）",
        )

    daily_budget: float | None = None
    max_cost: float | None = None
    if provider == PROVIDER_MONID:
        daily_budget = float(resolved.monid_daily_budget_usd)
        max_cost = float(resolved.monid_max_cost_per_call_usd)
        estimated = float(estimated_cost_usd)
        if estimated > max_cost:
            raise ProviderQuotaExceededError(
                PROVIDER_MONID,
                f"Monid 单次预估成本超限（${estimated:.4f} > ${max_cost:.4f}）",
                code="daily_quota_reached",
            )
        effective_estimate = max(0.0, estimated)
        if cost_usd >= daily_budget or (
            effective_estimate > 0
            and cost_usd + effective_estimate > daily_budget
        ):
            raise ProviderQuotaExceededError(
                provider,
                f"Monid 已达今日美元预算上限（${cost_usd:.6f} / ${daily_budget:.2f}）",
            )

    return QuotaCheckResult(
        provider=provider,
        used_calls=used_calls,
        daily_call_limit=limit,
        cost_usd=cost_usd,
        daily_budget_usd=daily_budget,
        max_cost_per_call_usd=max_cost,
    )


async def record_provider_usage(
    *,
    provider: str,
    operation: str,
    endpoint: str,
    http_status: int | None,
    succeeded: bool,
    platform: str | None = None,
    cost_usd: float = 0.0,
    latency_ms: int | None = None,
    error_code: str | None = None,
    usage_date: date | None = None,
    session: AsyncSession | None = None,
    workspace_id: uuid.UUID | None = None,
    commit: bool = True,
) -> TrendProviderUsageLedger | None:
    """将一次实网调用审计流水写入账本；无可用 session 时静默跳过。"""
    ctx = get_ledger_context()
    resolved_session = session if session is not None else (ctx.session if ctx else None)
    resolved_workspace = (
        workspace_id if workspace_id is not None else (ctx.workspace_id if ctx else None)
    )
    if resolved_session is None or resolved_workspace is None:
        return None

    entry = TrendProviderUsageLedger(
        workspace_id=resolved_workspace,
        provider=provider,
        operation=operation,
        platform=platform,
        endpoint=endpoint[:300],
        usage_date=usage_date or datetime.now(UTC).date(),
        http_status=http_status,
        succeeded=succeeded,
        cost_usd=round(max(0.0, float(cost_usd)), 6),
        latency_ms=latency_ms,
        error_code=error_code[:100] if error_code else None,
    )
    async with _session_db_lock(resolved_session):
        resolved_session.add(entry)
        await resolved_session.flush()
        if commit:
            await resolved_session.commit()
    return entry


# ---------------------------------------------------------------------------
# HTTP client factory with explicit proxy config and test transport override
# ---------------------------------------------------------------------------

_TRANSPORT_OVERRIDE: httpx.AsyncBaseTransport | None = None


@contextmanager
def override_live_http_transport(
    transport: httpx.AsyncBaseTransport | None,
) -> Iterator[None]:
    """测试注入 ``httpx.MockTransport``，避免真实外呼。"""
    global _TRANSPORT_OVERRIDE
    previous = _TRANSPORT_OVERRIDE
    _TRANSPORT_OVERRIDE = transport
    try:
        yield
    finally:
        _TRANSPORT_OVERRIDE = previous


def build_live_http_client(
    settings: Settings | None = None,
    *,
    base_url: str = "",
    headers: dict[str, str] | None = None,
    timeout: float = 30.0,
) -> httpx.AsyncClient:
    resolved = settings or get_settings()
    kwargs: dict[str, Any] = {
        "base_url": base_url,
        "headers": headers,
        "timeout": timeout,
        "follow_redirects": False,
        "trust_env": False,
    }
    if _TRANSPORT_OVERRIDE is not None:
        kwargs["transport"] = _TRANSPORT_OVERRIDE
    elif resolved.collection_http_proxy_url:
        kwargs["proxy"] = resolved.collection_http_proxy_url
    return httpx.AsyncClient(**kwargs)


# ---------------------------------------------------------------------------
# Phase 2 engine quota / breaker snapshots
# ---------------------------------------------------------------------------


def _engine_state_label(state: str) -> str:
    return _STATE_LABELS.get(state, "未配密钥")


def build_engine_entry(
    provider: str,
    *,
    network_mode: str,
    key_configured: bool,
    used_calls: int,
    cost_usd: float,
    settings: Settings,
    balance: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    limit = provider_daily_limit(provider, settings)
    daily_budget = (
        float(settings.monid_daily_budget_usd) if provider == PROVIDER_MONID else None
    )
    max_cost = (
        float(settings.monid_max_cost_per_call_usd)
        if provider == PROVIDER_MONID
        else None
    )
    if network_mode == "offline":
        state = STATE_OFFLINE_BLOCKED
    elif not key_configured:
        state = STATE_UNCONFIGURED
    elif used_calls >= limit or (
        daily_budget is not None and cost_usd >= daily_budget
    ):
        state = STATE_QUOTA_REACHED
    else:
        state = STATE_OK

    entry: dict[str, Any] = {
        "provider": provider,
        "label": _PROVIDER_LABELS.get(provider, provider),
        "key_configured": key_configured,
        "used_calls": int(used_calls),
        "daily_call_limit": limit,
        "cost_usd": round(float(cost_usd), 6),
        "daily_budget_usd": daily_budget,
        "max_cost_per_call_usd": max_cost,
        "state": state,
        "state_label": _engine_state_label(state),
    }
    if balance:
        entry["balance_available"] = bool(balance.get("available", False))
        entry["balance_usd"] = balance.get("balance_usd")
        entry["balance_held_usd"] = balance.get("held_usd")
        entry["balance_checked_at"] = balance.get("checked_at")
        entry["probe_state"] = balance.get("state")
    else:
        entry["balance_available"] = False
        entry["balance_usd"] = None
        entry["balance_held_usd"] = None
        entry["balance_checked_at"] = None
        entry["probe_state"] = None
    return entry


def build_phase2_live_engines_sync(
    settings: Settings,
    *,
    env: Mapping[str, str] | None = None,
    usage: Mapping[str, tuple[int, float]] | None = None,
    balances: Mapping[str, Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    network_mode = settings.effective_collection_network_mode
    usage_map = usage or {}
    balance_map = balances or {}
    engines = []
    for provider in LIVE_PROVIDERS:
        used_calls, cost_usd = usage_map.get(provider, (0, 0.0))
        engines.append(
            build_engine_entry(
                provider,
                network_mode=network_mode,
                key_configured=provider_key_configured(
                    provider, settings, env=env
                ),
                used_calls=used_calls,
                cost_usd=cost_usd,
                settings=settings,
                balance=balance_map.get(provider),
            )
        )
    return {
        "active_topic_provider": resolve_active_topic_provider(settings, env=env),
        "configured_topic_provider": settings.effective_topic_radar_provider,
        "network_mode": network_mode,
        "usage_date": datetime.now(UTC).date().isoformat(),
        "engines": engines,
    }


async def build_phase2_live_engines(
    session: AsyncSession,
    *,
    settings: Settings | None = None,
    env: Mapping[str, str] | None = None,
    balances: Mapping[str, Mapping[str, Any]] | None = None,
    day: date | None = None,
) -> dict[str, Any]:
    resolved = settings or get_settings()
    usage: dict[str, tuple[int, float]] = {}
    for provider in LIVE_PROVIDERS:
        usage[provider] = await get_daily_usage(session, provider, day=day)
    return build_phase2_live_engines_sync(
        resolved,
        env=env,
        usage=usage,
        balances=balances,
    )


async def measure_latency_ms(started: float) -> int:
    return max(0, int(round((time.perf_counter() - started) * 1000)))


@asynccontextmanager
async def elapsed_timer() -> AsyncIterator[Any]:
    started = time.perf_counter()
    holder = {"ms": 0}
    try:
        yield holder
    finally:
        holder["ms"] = max(0, int(round((time.perf_counter() - started) * 1000)))
