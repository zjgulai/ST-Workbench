"""TikHub 第一类传输路由器（直连 / Monid 代理统一入口 + 402 自动熔断降级）。

设计约束：
- 所有外呼先经 ``live_quota_ledger`` 执行 ``assert_collector_allowed("tikhub_social")``
  与每日调用/美元预算/单次成本硬熔断；
- Monid 代理调用受进程内 ``asyncio.Semaphore(2..4)`` 并发限流，单次 ``maxCost`` 硬顶
  ``0.005`` USD，异步轮询超时至少 ``90.0`` 秒；
- ``auto`` 模式直连遇 HTTP 402（或缺失 TikHub Key 但存在 Monid Key）时，锁定本周期熔断
  开关 ``_DIRECT_402_TRIPPED = True`` 并无缝切换至 Monid 代理；直连 402 尝试（``$0.0``）
  与后续 Monid 代理执行双双写入 ``trend_provider_usage_ledger``。
"""

from __future__ import annotations

import asyncio
import time
import uuid
import weakref
from collections.abc import Iterator
from contextlib import nullcontext
from dataclasses import dataclass
from typing import Any, Literal

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.collectors.outbound_policy import assert_collector_allowed
from data_intelligence_hub.collectors.tikhub_social import TIKHUB_BASE_URL
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
    build_live_http_client,
    check_provider_quota,
    live_ledger_context,
    provider_api_key,
    provider_key_configured,
    record_provider_usage,
)
from data_intelligence_hub.services.monid_client import run_monid

_TIKHUB_TIMEOUT_SECONDS = 30.0
_TIKHUB_USER_AGENT = "DataIntelligenceHub-TrendWorkbench/1.0"
_TRANSIENT_RETRY_BACKOFF_SECONDS = 2.0
_TRANSIENT_RETRY_STATUS_CODES = frozenset({502, 503, 504})
_MONID_PROXY_HARD_MAX_COST_USD = 0.005
_MIN_PROXY_CONCURRENCY = 2
_MAX_PROXY_CONCURRENCY = 4
_MIN_PROXY_POLL_TIMEOUT_SECONDS = 90.0

_DIRECT_402_TRIPPED: bool = False
_LOOP_SEMAPHORES: weakref.WeakKeyDictionary[
    asyncio.AbstractEventLoop, dict[int, asyncio.Semaphore]
] = weakref.WeakKeyDictionary()


@dataclass(frozen=True)
class TikHubTransportResult:
    ok: bool
    transport_used: Literal["tikhub_direct", "monid_proxy"]
    provider_recorded: str
    http_status: int | None
    payload: dict[str, Any] | None
    items: list[dict[str, Any]]
    pagination_token: str | None
    cursor: int | None
    has_more: bool
    cost_usd: float
    latency_ms: int
    direct_402_fallback: bool = False
    error_code: str | None = None
    error_message: str | None = None


def reset_tikhub_transport_circuit() -> None:
    """重置本进程 402 直连熔断开关（主要用于单测或新采集周期）。"""
    global _DIRECT_402_TRIPPED
    _DIRECT_402_TRIPPED = False


def is_direct_402_tripped() -> bool:
    """返回本进程是否已触发 TikHub 直连 402 熔断。"""
    return _DIRECT_402_TRIPPED


def effective_tikhub_transport_state(
    settings: Settings | None = None,
    *,
    has_ledger_402_fallback: bool = False,
) -> str:
    """返回当前生效的 TikHub 传输态枚举。"""
    resolved = settings or get_settings()
    mode = (resolved.tikhub_transport_mode or "auto").strip().lower()
    if mode == "monid_proxy_first":
        return "monid_proxy_first"
    if mode == "direct_only":
        return "direct_only"
    if _DIRECT_402_TRIPPED or has_ledger_402_fallback:
        return "auto_fallback_monid"
    return "auto_direct"


def _clamp_proxy_concurrency(settings: Settings) -> int:
    return max(
        _MIN_PROXY_CONCURRENCY,
        min(_MAX_PROXY_CONCURRENCY, int(settings.tikhub_monid_proxy_concurrency)),
    )


def _get_proxy_semaphore(limit: int) -> asyncio.Semaphore:
    clamped = max(_MIN_PROXY_CONCURRENCY, min(_MAX_PROXY_CONCURRENCY, int(limit)))
    loop = asyncio.get_running_loop()
    bucket = _LOOP_SEMAPHORES.get(loop)
    if bucket is None:
        bucket = {}
        _LOOP_SEMAPHORES[loop] = bucket
    semaphore = bucket.get(clamped)
    if semaphore is None:
        semaphore = asyncio.Semaphore(clamped)
        bucket[clamped] = semaphore
    return semaphore


def _effective_proxy_max_cost(requested_max_cost_usd: float, settings: Settings) -> float:
    return min(
        float(requested_max_cost_usd),
        float(settings.tikhub_monid_proxy_max_cost_usd),
        float(settings.monid_max_cost_per_call_usd),
        _MONID_PROXY_HARD_MAX_COST_USD,
    )


def _tikhub_headers(api_key: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
        "User-Agent": _TIKHUB_USER_AGENT,
    }


def _clean_query_params(params: dict[str, Any] | None) -> dict[str, Any]:
    if not params:
        return {}
    return {key: value for key, value in params.items() if value is not None}


def _as_dict(value: Any) -> dict[str, Any] | None:
    return value if isinstance(value, dict) else None


def _as_int(value: Any) -> int | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        try:
            return int(stripped)
        except ValueError:
            return None
    return None


def _as_str(value: Any) -> str | None:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped or None
    return None


def _as_bool(value: Any) -> bool | None:
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    return None


def _unwrap_tiktok_entries(raw_items: list[Any]) -> list[dict[str, Any]]:
    normalized: list[dict[str, Any]] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        aweme_info = _as_dict(item.get("aweme_info"))
        normalized.append(aweme_info if aweme_info is not None else item)
    return normalized


def _iter_video_renderers(node: Any) -> Iterator[dict[str, Any]]:
    if isinstance(node, dict):
        renderer = _as_dict(node.get("videoRenderer"))
        if renderer is not None:
            yield renderer
        for key, value in node.items():
            if key == "videoRenderer":
                continue
            if isinstance(value, (dict, list)):
                yield from _iter_video_renderers(value)
    elif isinstance(node, list):
        for item in node:
            if isinstance(item, (dict, list)):
                yield from _iter_video_renderers(item)


def _extract_youtube_items(root: dict[str, Any], inner: dict[str, Any]) -> list[dict[str, Any]]:
    seen_ids: set[str] = set()
    items: list[dict[str, Any]] = []

    def _append(candidate: dict[str, Any]) -> None:
        raw_id = candidate.get("videoId") or candidate.get("video_id") or candidate.get("id")
        marker = _as_str(raw_id) if raw_id is not None else None
        if marker is not None:
            if marker in seen_ids:
                return
            seen_ids.add(marker)
        items.append(candidate)

    for source in (inner.get("contents"), root.get("contents"), inner, root):
        if source is None:
            continue
        found = list(_iter_video_renderers(source))
        if found:
            for renderer in found:
                _append(renderer)
            return items

    for container in (inner, root):
        for key in ("videos", "items"):
            raw_list = container.get(key)
            if isinstance(raw_list, list) and raw_list:
                for entry in raw_list:
                    if isinstance(entry, dict):
                        _append(entry)
                if items:
                    return items
    return items


def _extract_tiktok_items(root: dict[str, Any], inner: dict[str, Any]) -> list[dict[str, Any]]:
    nested_data = _as_dict(inner.get("data"))
    containers: list[dict[str, Any]] = [inner]
    if nested_data is not None:
        containers.append(nested_data)
    if root is not inner:
        containers.append(root)

    for container in containers:
        for key in (
            "aweme_list",
            "search_item_list",
            "hashtag_list",
            "entityInfos",
            "list",
            "items",
            "item_list",
            "video_list",
            "result_list",
        ):
            raw_list = container.get(key)
            if isinstance(raw_list, list) and raw_list:
                return _unwrap_tiktok_entries(raw_list)
        raw_data = container.get("data")
        if isinstance(raw_data, list) and raw_data:
            return _unwrap_tiktok_entries(raw_data)
    return []


def _extract_instagram_items(root: dict[str, Any], inner: dict[str, Any]) -> list[dict[str, Any]]:
    nested_data = _as_dict(inner.get("data"))
    containers: list[dict[str, Any]] = [inner]
    if nested_data is not None:
        containers.append(nested_data)
    if root is not inner:
        containers.append(root)

    for container in containers:
        for key in ("items", "media", "posts", "list"):
            raw_list = container.get(key)
            if isinstance(raw_list, list) and raw_list:
                return [entry for entry in raw_list if isinstance(entry, dict)]
        edges = container.get("edges")
        if isinstance(edges, list) and edges:
            unwrapped: list[dict[str, Any]] = []
            for edge in edges:
                if not isinstance(edge, dict):
                    continue
                node = _as_dict(edge.get("node"))
                unwrapped.append(node if node is not None else edge)
            if unwrapped:
                return unwrapped
    return []


def _first_present_int(containers: list[dict[str, Any]], keys: tuple[str, ...]) -> int | None:
    for container in containers:
        for key in keys:
            parsed = _as_int(container.get(key))
            if parsed is not None:
                return parsed
    return None


def _first_present_str(containers: list[dict[str, Any]], keys: tuple[str, ...]) -> str | None:
    for container in containers:
        for key in keys:
            parsed = _as_str(container.get(key))
            if parsed is not None:
                return parsed
    return None


def _first_present_bool(containers: list[dict[str, Any]], keys: tuple[str, ...]) -> bool | None:
    for container in containers:
        for key in keys:
            parsed = _as_bool(container.get(key))
            if parsed is not None:
                return parsed
    return None


def _detect_platform(root: dict[str, Any], inner: dict[str, Any], platform: str | None) -> str:
    if platform:
        cleaned = platform.strip().lower()
        if cleaned in {"tt", "tiktok"}:
            return "tiktok"
        if cleaned in {"yt", "youtube"}:
            return "youtube"
        if cleaned in {"ig", "instagram"}:
            return "instagram"
    nested = _as_dict(inner.get("data")) or {}
    if (
        "videoDetails" in inner
        or "videoDetails" in root
        or "contents" in inner
        or "contents" in root
    ):
        return "youtube"
    if any(
        key in container
        for container in (inner, nested, root)
        for key in ("aweme_list", "search_item_list", "hashtag_list", "entityInfos")
    ):
        return "tiktok"
    if (
        "pagination_token" in root
        or "pagination_token" in inner
        or ("data" in root and isinstance(root.get("data"), dict) and "items" in root["data"])
    ):
        return "instagram"
    return "generic"


def unwrap_tikhub_payload(
    raw_output: Any,
    *,
    platform: str | None = None,
) -> dict[str, Any]:
    """统一归一化 TikHub 直连与 Monid 代理的非对称响应结构。

    支持：
    - TikTok 解包：``aweme_list`` / ``search_item_list`` / ``hashtag_list`` /
      ``entityInfos`` / ``data.list`` / ``data.aweme_list``；
    - YouTube 解包：递归提取 ``contents`` 中 ``videoRenderer``，并保留 ``videoDetails``；
    - Instagram 包装：``{"data": {"count": ..., "items": [...]}, "pagination_token": ...}``。
    """
    if isinstance(raw_output, list):
        items = [entry for entry in raw_output if isinstance(entry, dict)]
        return {
            "payload": {"items": items},
            "items": items,
            "pagination_token": None,
            "cursor": None,
            "has_more": False,
        }
    if not isinstance(raw_output, dict):
        return {
            "payload": {},
            "items": [],
            "pagination_token": None,
            "cursor": None,
            "has_more": False,
        }

    root: dict[str, Any] = raw_output
    outer_data = _as_dict(root.get("data"))
    inner: dict[str, Any] = outer_data if outer_data is not None else root
    nested_data = _as_dict(inner.get("data"))
    detected = _detect_platform(root, inner, platform)

    meta_containers = [root]
    if inner is not root:
        meta_containers.insert(0, inner)
    if nested_data is not None:
        meta_containers.insert(0, nested_data)

    pagination_token = _first_present_str(
        meta_containers,
        (
            "pagination_token",
            "next_page_token",
            "continuation_token",
            "continuation",
            "page_token",
            "next_max_id",
        ),
    )
    cursor = _first_present_int(
        meta_containers,
        ("cursor", "next_cursor", "max_cursor", "offset"),
    )
    explicit_has_more = _first_present_bool(meta_containers, ("has_more", "hasMore"))

    if detected == "tiktok":
        items = _extract_tiktok_items(root, inner)
        payload = dict(inner)
        if nested_data is not None and "data" not in payload:
            payload["data"] = nested_data
    elif detected == "youtube":
        items = _extract_youtube_items(root, inner)
        payload = dict(inner)
        video_details = _as_dict(inner.get("videoDetails")) or _as_dict(root.get("videoDetails"))
        if video_details is not None:
            payload["videoDetails"] = video_details
    elif detected == "instagram":
        items = _extract_instagram_items(root, inner)
        if outer_data is not None and nested_data is not None and "items" in nested_data:
            payload = dict(inner)
        elif outer_data is not None:
            payload = dict(root)
        else:
            payload = {
                "data": dict(root),
                "pagination_token": pagination_token,
            }
        if pagination_token is not None and "pagination_token" not in payload:
            payload["pagination_token"] = pagination_token
    else:
        items = (
            _extract_instagram_items(root, inner)
            or _extract_tiktok_items(root, inner)
            or _extract_youtube_items(root, inner)
        )
        payload = dict(inner)

    has_more = (
        explicit_has_more
        if explicit_has_more is not None
        else bool(pagination_token)
    )
    return {
        "payload": payload,
        "items": items,
        "pagination_token": pagination_token,
        "cursor": cursor,
        "has_more": has_more,
    }


def _empty_failure(
    *,
    transport_used: Literal["tikhub_direct", "monid_proxy"],
    provider_recorded: str,
    http_status: int | None = None,
    latency_ms: int = 0,
    direct_402_fallback: bool = False,
    error_code: str,
    error_message: str,
) -> TikHubTransportResult:
    return TikHubTransportResult(
        ok=False,
        transport_used=transport_used,
        provider_recorded=provider_recorded,
        http_status=http_status,
        payload=None,
        items=[],
        pagination_token=None,
        cursor=None,
        has_more=False,
        cost_usd=0.0,
        latency_ms=latency_ms,
        direct_402_fallback=direct_402_fallback,
        error_code=error_code,
        error_message=error_message,
    )


async def _call_via_monid_proxy(
    endpoint: str,
    *,
    query_params: dict[str, Any] | None,
    json_body: dict[str, Any] | None,
    platform: str | None,
    operation: str,
    estimated_cost_usd: float,
    max_cost_usd: float,
    settings: Settings,
    direct_402_fallback: bool,
    extra_latency_ms: int = 0,
) -> TikHubTransportResult:
    if not provider_key_configured(PROVIDER_MONID, settings):
        return _empty_failure(
            transport_used="monid_proxy",
            provider_recorded=PROVIDER_MONID,
            latency_ms=extra_latency_ms,
            direct_402_fallback=direct_402_fallback,
            error_code="monid_api_key_missing",
            error_message="未配置 MONID_API_KEY，无法通过 Monid 代理调用 TikHub",
        )
    effective_max_cost = _effective_proxy_max_cost(max_cost_usd, settings)
    poll_timeout = max(
        _MIN_PROXY_POLL_TIMEOUT_SECONDS,
        float(settings.tikhub_monid_proxy_poll_timeout_seconds),
    )
    semaphore = _get_proxy_semaphore(_clamp_proxy_concurrency(settings))
    async with semaphore:
        started = time.perf_counter()
        monid_result = await run_monid(
            "tikhub",
            endpoint,
            operation=operation,
            query_params=_clean_query_params(query_params) or None,
            body=json_body or None,
            platform=platform,
            estimated_cost_usd=estimated_cost_usd,
            max_cost_usd=effective_max_cost,
            poll_timeout_seconds=poll_timeout,
            settings=settings,
        )
        latency_ms = extra_latency_ms + max(
            0, int(round((time.perf_counter() - started) * 1000))
        )

    if not monid_result.ok:
        return TikHubTransportResult(
            ok=False,
            transport_used="monid_proxy",
            provider_recorded=PROVIDER_MONID,
            http_status=monid_result.http_status,
            payload=None,
            items=[],
            pagination_token=None,
            cursor=None,
            has_more=False,
            cost_usd=monid_result.cost_usd,
            latency_ms=latency_ms,
            direct_402_fallback=direct_402_fallback,
            error_code=monid_result.error_code,
            error_message=monid_result.error_message,
        )

    normalized = unwrap_tikhub_payload(monid_result.output, platform=platform)
    return TikHubTransportResult(
        ok=True,
        transport_used="monid_proxy",
        provider_recorded=PROVIDER_MONID,
        http_status=monid_result.http_status or 200,
        payload=normalized["payload"],
        items=normalized["items"],
        pagination_token=normalized["pagination_token"],
        cursor=normalized["cursor"],
        has_more=normalized["has_more"],
        cost_usd=monid_result.cost_usd,
        latency_ms=latency_ms,
        direct_402_fallback=direct_402_fallback,
        error_code=None,
        error_message=None,
    )


async def _call_direct_tikhub(
    endpoint: str,
    *,
    method: Literal["GET", "POST"],
    query_params: dict[str, Any] | None,
    json_body: dict[str, Any] | None,
    platform: str | None,
    operation: str,
    estimated_cost_usd: float = 0.0,
    settings: Settings,
) -> TikHubTransportResult:
    api_key = provider_api_key(PROVIDER_TIKHUB, settings)
    if not api_key:
        return _empty_failure(
            transport_used="tikhub_direct",
            provider_recorded=PROVIDER_TIKHUB,
            error_code="tikhub_api_key_missing",
            error_message="未配置 TIKHUB_API_KEY",
        )
    await check_provider_quota(PROVIDER_TIKHUB, settings=settings)

    started = time.perf_counter()
    http_status: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    parsed_payload: Any = None
    cleaned_params = _clean_query_params(query_params)

    for attempt in range(2):
        http_status = None
        error_code = None
        error_message = None
        parsed_payload = None
        should_retry = False
        try:
            async with build_live_http_client(
                settings,
                base_url=TIKHUB_BASE_URL,
                headers=_tikhub_headers(api_key),
                timeout=_TIKHUB_TIMEOUT_SECONDS,
            ) as client:
                if method == "POST":
                    response = await client.post(
                        endpoint,
                        params=cleaned_params or None,
                        json=json_body or {},
                    )
                else:
                    response = await client.get(
                        endpoint,
                        params=cleaned_params or None,
                    )
            http_status = response.status_code
            if response.status_code != 200:
                error_code = f"http_{response.status_code}"
                error_message = f"TikHub 直连返回 HTTP {response.status_code}"
                should_retry = response.status_code in _TRANSIENT_RETRY_STATUS_CODES
            else:
                try:
                    parsed = response.json()
                except ValueError:
                    parsed = None
                if isinstance(parsed, dict):
                    parsed_payload = parsed
                else:
                    error_code = "invalid_json"
                    error_message = "TikHub 直连返回非法 JSON"
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            error_code = f"network_error:{exc.__class__.__name__}"[:100]
            error_message = f"TikHub 直连网络异常：{exc.__class__.__name__}"
            should_retry = True
        except httpx.HTTPError as exc:
            error_code = f"network_error:{exc.__class__.__name__}"[:100]
            error_message = f"TikHub 直连网络异常：{exc.__class__.__name__}"

        if parsed_payload is not None or not should_retry or attempt == 1:
            break
        if _TRANSIENT_RETRY_BACKOFF_SECONDS > 0:
            await asyncio.sleep(_TRANSIENT_RETRY_BACKOFF_SECONDS)

    latency_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
    succeeded = parsed_payload is not None
    actual_cost = (
        round(max(0.0, float(estimated_cost_usd)), 6)
        if (succeeded and operation != "probe_balance")
        else 0.0
    )
    await record_provider_usage(
        provider=PROVIDER_TIKHUB,
        operation=operation,
        platform=platform,
        endpoint=endpoint,
        http_status=http_status,
        succeeded=succeeded,
        cost_usd=actual_cost,
        latency_ms=latency_ms,
        error_code=error_code,
    )
    if not succeeded:
        return _empty_failure(
            transport_used="tikhub_direct",
            provider_recorded=PROVIDER_TIKHUB,
            http_status=http_status,
            latency_ms=latency_ms,
            error_code=error_code or "tikhub_direct_failed",
            error_message=error_message or "TikHub 直连调用失败",
        )

    normalized = unwrap_tikhub_payload(parsed_payload, platform=platform)
    return TikHubTransportResult(
        ok=True,
        transport_used="tikhub_direct",
        provider_recorded=PROVIDER_TIKHUB,
        http_status=http_status,
        payload=normalized["payload"],
        items=normalized["items"],
        pagination_token=normalized["pagination_token"],
        cursor=normalized["cursor"],
        has_more=normalized["has_more"],
        cost_usd=actual_cost,
        latency_ms=latency_ms,
        direct_402_fallback=False,
        error_code=None,
        error_message=None,
    )


async def call_tikhub_endpoint(
    endpoint: str,
    *,
    method: Literal["GET", "POST"] = "GET",
    query_params: dict[str, Any] | None = None,
    json_body: dict[str, Any] | None = None,
    platform: str | None = None,
    operation: str = "topic_search",
    estimated_cost_usd: float = 0.002,
    max_cost_usd: float = 0.005,
    settings: Settings | None = None,
    session: AsyncSession | None = None,
    workspace_id: uuid.UUID | None = None,
) -> TikHubTransportResult:
    """统一执行 TikHub 端点调用，按 ``tikhub_transport_mode`` 路由直连或 Monid 代理。"""
    global _DIRECT_402_TRIPPED
    resolved = settings or get_settings()
    mode = (resolved.tikhub_transport_mode or "auto").strip().lower()
    ctx = (
        live_ledger_context(session, workspace_id, operation=operation)
        if (session is not None and workspace_id is not None)
        else nullcontext()
    )
    with ctx:
        # 所有外呼均先过服务端出站策略门禁（offline 立即阻断）。
        assert_collector_allowed("tikhub_social")

        if mode == "monid_proxy_first":
            return await _call_via_monid_proxy(
                endpoint,
                query_params=query_params,
                json_body=json_body,
                platform=platform,
                operation=operation,
                estimated_cost_usd=estimated_cost_usd,
                max_cost_usd=max_cost_usd,
                settings=resolved,
                direct_402_fallback=False,
            )

        if mode == "direct_only":
            return await _call_direct_tikhub(
                endpoint,
                method=method,
                query_params=query_params,
                json_body=json_body,
                platform=platform,
                operation=operation,
                estimated_cost_usd=estimated_cost_usd,
                settings=resolved,
            )

        # auto 模式：优先直连，遇 402 或缺直连密钥且有 Monid 密钥时熔断并切换至代理。
        has_tikhub = provider_key_configured(PROVIDER_TIKHUB, resolved)
        has_monid = provider_key_configured(PROVIDER_MONID, resolved)

        if _DIRECT_402_TRIPPED and has_monid:
            return await _call_via_monid_proxy(
                endpoint,
                query_params=query_params,
                json_body=json_body,
                platform=platform,
                operation=operation,
                estimated_cost_usd=estimated_cost_usd,
                max_cost_usd=max_cost_usd,
                settings=resolved,
                direct_402_fallback=True,
            )

        if not has_tikhub:
            if has_monid:
                _DIRECT_402_TRIPPED = True
                return await _call_via_monid_proxy(
                    endpoint,
                    query_params=query_params,
                    json_body=json_body,
                    platform=platform,
                    operation=operation,
                    estimated_cost_usd=estimated_cost_usd,
                    max_cost_usd=max_cost_usd,
                    settings=resolved,
                    direct_402_fallback=True,
                )
            return _empty_failure(
                transport_used="tikhub_direct",
                provider_recorded=PROVIDER_TIKHUB,
                error_code="tikhub_api_key_missing",
                error_message="未配置 TIKHUB_API_KEY 或 MONID_API_KEY",
            )

        direct_result = await _call_direct_tikhub(
            endpoint,
            method=method,
            query_params=query_params,
            json_body=json_body,
            platform=platform,
            operation=operation,
            estimated_cost_usd=estimated_cost_usd,
            settings=resolved,
        )
        if direct_result.http_status == 402:
            _DIRECT_402_TRIPPED = True
            if has_monid:
                return await _call_via_monid_proxy(
                    endpoint,
                    query_params=query_params,
                    json_body=json_body,
                    platform=platform,
                    operation=operation,
                    estimated_cost_usd=estimated_cost_usd,
                    max_cost_usd=max_cost_usd,
                    settings=resolved,
                    direct_402_fallback=True,
                    extra_latency_ms=direct_result.latency_ms,
                )
        return direct_result


__all__ = [
    "TikHubTransportResult",
    "call_tikhub_endpoint",
    "effective_tikhub_transport_state",
    "is_direct_402_tripped",
    "reset_tikhub_transport_circuit",
    "unwrap_tikhub_payload",
]
