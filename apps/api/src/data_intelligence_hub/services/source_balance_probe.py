"""Phase 2 上游余额轻量探针与 5 分钟服务端内存缓存。

仅在 ``COLLECTION_NETWORK_MODE == restricted`` 且对应 Provider 密钥已配置时
发起 TikHub ``get_user_info`` 与 Monid ``/v1/wallet/balance`` 查询；
离线模式直接返回诚实阻断态且不发起任何网络调用，不返回任何密钥或账号隐私。
"""

from __future__ import annotations

import time
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.collectors.base import CollectorError
from data_intelligence_hub.collectors.live_topic_providers import probe_tikhub_balance
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
    ProviderQuotaExceededError,
    build_phase2_live_engines,
    live_ledger_context,
    provider_key_configured,
)
from data_intelligence_hub.services.monid_client import fetch_wallet_balance

BALANCE_CACHE_TTL_SECONDS = 300.0
_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}


def clear_balance_probe_cache() -> None:
    _CACHE.clear()


def _cache_key(provider: str, settings: Settings) -> str:
    base = (
        (settings.monid_base_url or "").strip().rstrip("/")
        if provider == PROVIDER_MONID
        else "tikhub"
    )
    return f"{provider}:{settings.effective_collection_network_mode}:{base}"


def _fresh_cached(key: str) -> dict[str, Any] | None:
    entry = _CACHE.get(key)
    if entry is None:
        return None
    saved_at, value = entry
    if time.monotonic() - saved_at > BALANCE_CACHE_TTL_SECONDS:
        _CACHE.pop(key, None)
        return None
    return dict(value)


def _unavailable(
    state: str,
    *,
    error_code: str | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "available": False,
        "balance_usd": None,
        "held_usd": None,
        "checked_at": datetime.now(UTC).isoformat(),
        "state": state,
    }
    if error_code:
        payload["error_code"] = error_code
    return payload


async def _probe_provider(
    provider: str,
    session: AsyncSession,
    workspace: Workspace,
    settings: Settings,
) -> dict[str, Any]:
    if settings.effective_collection_network_mode != "restricted":
        return _unavailable("offline_blocked")
    if not provider_key_configured(provider, settings):
        return _unavailable("unconfigured")

    key = _cache_key(provider, settings)
    cached = _fresh_cached(key)
    if cached is not None:
        return cached

    try:
        with live_ledger_context(session, workspace.id, operation="probe_balance"):
            if provider == PROVIDER_TIKHUB:
                payload = await probe_tikhub_balance(settings)
            else:
                balance = await fetch_wallet_balance(settings)
                payload = {
                    "available": balance.ok,
                    "balance_usd": balance.balance_usd,
                    "held_usd": balance.held_usd,
                    "checked_at": datetime.now(UTC).isoformat(),
                    "state": "ok"
                    if balance.ok
                    else (
                        "error"
                        if balance.error_code
                        else "unavailable"
                    ),
                }
                if balance.error_code:
                    payload["error_code"] = balance.error_code
    except ProviderQuotaExceededError:
        payload = _unavailable("quota_reached", error_code="daily_quota_reached")
    except CollectorError:
        payload = _unavailable("offline_blocked")

    # 仅缓存公开余额/状态字段，绝不缓存任何密钥或账号标识。
    sanitized = {
        key_name: value
        for key_name, value in payload.items()
        if key_name
        in {
            "available",
            "balance_usd",
            "held_usd",
            "checked_at",
            "state",
            "error_code",
        }
    }
    _CACHE[key] = (time.monotonic(), sanitized)
    return dict(sanitized)


def cached_balances(
    settings: Settings | None = None,
) -> dict[str, dict[str, Any]]:
    """返回当前仍在 5 分钟缓存有效期内的公开余额快照。"""
    resolved = settings or get_settings()
    if resolved.effective_collection_network_mode != "restricted":
        return {}
    out: dict[str, dict[str, Any]] = {}
    for provider in (PROVIDER_TIKHUB, PROVIDER_MONID):
        cached = _fresh_cached(_cache_key(provider, resolved))
        if cached is not None:
            out[provider] = cached
    return out


async def probe_source_balances(
    session: AsyncSession,
    workspace: Workspace,
    *,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """刷新或复用缓存的 TikHub / Exa / Monid 余额快照与三引擎配额账本。"""
    resolved = settings or get_settings()
    checked_at = datetime.now(UTC).isoformat()
    balances: dict[str, dict[str, Any]] = {}
    for provider in (PROVIDER_TIKHUB, PROVIDER_MONID):
        balances[provider] = await _probe_provider(
            provider, session, workspace, resolved
        )
    balances["exa"] = {
        "available": False,
        "balance_usd": None,
        "held_usd": None,
        "checked_at": checked_at,
        "state": "not_supported",
    }
    engines = await build_phase2_live_engines(
        session,
        settings=resolved,
        balances=balances,
    )
    return {
        "network_mode": resolved.effective_collection_network_mode,
        "checked_at": checked_at,
        "cache_ttl_seconds": int(BALANCE_CACHE_TTL_SECONDS),
        "balances": balances,
        "phase2_live_engines": engines,
    }


__all__ = [
    "BALANCE_CACHE_TTL_SECONDS",
    "cached_balances",
    "clear_balance_probe_cache",
    "probe_source_balances",
]
