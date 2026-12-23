"""Exa ``POST /search`` 轻量客户端（collector 层内部助手）。

不注册到 ``COLLECTOR_REGISTRY``（严格保持 90 采集器与 4/4/29/53 分区不变），
仅由 ``services/exa_topic_expand.py`` 在完成出站策略与每日配额校验后调用。
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

import httpx

from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_EXA,
    build_live_http_client,
    provider_api_key,
)

EXA_BASE_URL = "https://api.exa.ai"
EXA_TIMEOUT_SECONDS = 45.0


@dataclass(frozen=True)
class ExaSearchHTTPResult:
    http_status: int | None
    data: dict[str, Any] | None
    error_code: str | None
    latency_ms: int


async def fetch_exa_search(
    payload: dict[str, Any],
    *,
    settings: Settings | None = None,
    timeout_seconds: float = EXA_TIMEOUT_SECONDS,
) -> ExaSearchHTTPResult:
    """执行一次 Exa ``/search`` 请求并返回原始响应信封（不打印/不回显密钥）。"""
    resolved = settings or get_settings()
    api_key = provider_api_key(PROVIDER_EXA, resolved)
    if not api_key:
        return ExaSearchHTTPResult(
            http_status=None,
            data=None,
            error_code="exa_api_key_missing",
            latency_ms=0,
        )
    started = time.perf_counter()
    http_status: int | None = None
    data: dict[str, Any] | None = None
    error_code: str | None = None
    try:
        async with build_live_http_client(
            resolved,
            base_url=EXA_BASE_URL,
            headers={
                "x-api-key": api_key,
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
            timeout=timeout_seconds,
        ) as client:
            response = await client.post("/search", json=payload)
        http_status = response.status_code
        if response.status_code != 200:
            error_code = f"http_{response.status_code}"
        else:
            try:
                parsed = response.json()
            except ValueError:
                parsed = None
            if isinstance(parsed, dict):
                data = parsed
            else:
                error_code = "invalid_json"
    except httpx.HTTPError as exc:
        error_code = f"network_error:{exc.__class__.__name__}"[:100]
    latency_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
    return ExaSearchHTTPResult(
        http_status=http_status,
        data=data,
        error_code=error_code,
        latency_ms=latency_ms,
    )


__all__ = [
    "EXA_BASE_URL",
    "EXA_TIMEOUT_SECONDS",
    "ExaSearchHTTPResult",
    "fetch_exa_search",
]
