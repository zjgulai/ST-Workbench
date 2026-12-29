"""Monid 轻量客户端。

封装：
- ``GET /v1/wallet/balance``：查询钱包美元余额与冻结金额；
- ``POST /v1/run``：执行 Monid Provider 端点，强制注入 ``maxCost`` 单次成本上限；
- ``GET /v1/runs/{runId}``：当 ``/v1/run`` 返回异步 ``runId`` 时在超时预算内轮询。

所有计费请求在发起前都经 ``live_quota_ledger.check_provider_quota`` 做
出站策略与每日调用/美元预算硬熔断；请求结束后无论成功失败均写入
``trend_provider_usage_ledger``，且不向日志或异常泄漏 API Key。
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, cast

import httpx

from data_intelligence_hub.collectors.base import CollectorError
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    build_live_http_client,
    check_provider_quota,
    provider_api_key,
    record_provider_usage,
)

_MONID_TIMEOUT_SECONDS = 60.0
_MONID_POLL_TIMEOUT_SECONDS = 90.0
_MONID_POLL_INTERVAL_SECONDS = 0.5

# Monid 固定价目兜底（仅当上游响应未带可核对成本字段时启用）。
_KNOWN_MONID_ENDPOINT_PRICES_USD: dict[tuple[str, str], float] = {
    ("everyinfra", "/instagram/hashtag_search"): 0.000556,
    ("mrscraper", "/tiktok/hashtag"): 0.001,
    ("litescrape", "/youtube/search"): 0.00015,
}

_SUCCESS_STATUSES = frozenset(
    {"completed", "complete", "succeeded", "success", "done", "ok"}
)
_FAILURE_STATUSES = frozenset(
    {"failed", "failure", "error", "canceled", "cancelled", "timeout", "aborted", "rejected"}
)


@dataclass(frozen=True)
class MonidCallResult:
    ok: bool
    provider: str
    endpoint: str
    http_status: int | None
    output: Any
    cost_usd: float
    run_id: str | None = None
    error_code: str | None = None
    error_message: str | None = None


@dataclass(frozen=True)
class MonidBalanceResult:
    ok: bool
    http_status: int | None
    balance_usd: float | None = None
    held_usd: float | None = None
    error_code: str | None = None


def _monid_base_url(settings: Settings) -> str:
    return (settings.monid_base_url or "https://api.monid.ai").strip().rstrip("/")


def _monid_headers(api_key: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "DataIntelligenceHub-TrendWorkbench/1.0",
    }


def _require_monid_key(settings: Settings) -> str:
    key = provider_api_key(PROVIDER_MONID, settings)
    if not key:
        raise CollectorError("monid_api_key_missing: MONID_API_KEY env var not set")
    return key


def _as_float(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        cleaned = value.strip().replace("$", "").replace(",", "")
        if not cleaned:
            return None
        try:
            return float(cleaned)
        except ValueError:
            return None
    return None


def _as_dict(value: Any) -> dict[str, Any] | None:
    return cast(dict[str, Any], value) if isinstance(value, dict) else None


def _nested_dict(payload: dict[str, Any], *keys: str) -> dict[str, Any] | None:
    current: Any = payload
    for key in keys:
        if not isinstance(current, dict):
            return None
        current = current.get(key)
    return _as_dict(current)


def _as_money_value(value: Any) -> float | None:
    """解析标量或嵌套 ``{"value": ..., "amount": ...}`` 金额对象。"""
    if isinstance(value, dict):
        for key in ("value", "amount", "total"):
            if key not in value:
                continue
            parsed = _as_money_value(value.get(key))
            if parsed is not None:
                return parsed
        return None
    return _as_float(value)


def parse_monid_cost_usd(
    payload: dict[str, Any] | None,
    *,
    provider: str = "",
    endpoint: str = "",
    default: float = 0.0,
) -> float:
    """从 Monid 响应解析实际美元成本。

    真实 ``/v1/runs/:id`` 响应同时包含 ``price``（标价）与 ``cost``（实际计费，
    上游失败未扣费时为 0）。应优先读取实际 ``cost``，避免把未扣费或失败调用
    误记为已扣费。
    """
    data = _as_dict(payload) or {}
    billing = _as_dict(data.get("billing"))
    if billing is not None:
        calculated_micro = _as_float(billing.get("calculatedCost"))
        if calculated_micro is not None:
            return round(max(0.0, calculated_micro / 1_000_000.0), 6)
        calculated_usd = _as_float(billing.get("calculatedCostUsd"))
        if calculated_usd is not None:
            return round(max(0.0, calculated_usd), 6)

    # 实际计费字段优先：可能是标量，也可能是 {value, currency}。
    cost_actual = _as_money_value(data.get("cost"))
    if cost_actual is not None:
        return round(max(0.0, cost_actual), 6)

    for key in ("costDollars", "cost_usd", "costUsd", "totalCostUsd"):
        parsed = _as_money_value(data.get(key))
        if parsed is not None:
            return round(max(0.0, parsed), 6)

    for key in ("costMicroDollars", "cost_micro_dollars"):
        parsed = _as_float(data.get(key))
        if parsed is not None:
            return round(max(0.0, parsed / 1_000_000.0), 6)

    price_amount = _as_money_value(data.get("price"))
    if price_amount is not None:
        # /v1/runs/:id 的 price 可能是标价对象或测试中的标量美元；
        # 若数值极大则按微美元兜底。
        if price_amount > 10_000:
            return round(max(0.0, price_amount / 1_000_000.0), 6)
        return round(max(0.0, price_amount), 6)

    known = _KNOWN_MONID_ENDPOINT_PRICES_USD.get((provider, endpoint))
    if known is not None:
        return known
    return round(max(0.0, float(default)), 6)


def extract_monid_run_id(payload: dict[str, Any]) -> str | None:
    for key in ("runId", "run_id", "id"):
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    data = _as_dict(payload.get("data"))
    if data is not None:
        for key in ("runId", "run_id", "id"):
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return None


def _extract_status(payload: dict[str, Any]) -> str | None:
    for key in ("status", "state"):
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip().lower()
    data = _as_dict(payload.get("data"))
    if data is not None:
        for key in ("status", "state"):
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip().lower()
    return None


def _extract_output(payload: dict[str, Any]) -> Any:
    if "output" in payload:
        return payload.get("output")
    if "result" in payload:
        return payload.get("result")
    data = _as_dict(payload.get("data"))
    if data is not None and "output" in data:
        return data.get("output")
    return None


def _extract_http_status(payload: dict[str, Any], fallback: int | None) -> int | None:
    provider_response = _as_dict(payload.get("providerResponse"))
    if provider_response is not None:
        parsed = provider_response.get("httpStatus") or provider_response.get("status")
        if isinstance(parsed, int) and not isinstance(parsed, bool):
            return parsed
    data = _as_dict(payload.get("data"))
    if data is not None:
        nested = _as_dict(data.get("providerResponse"))
        if nested is not None:
            parsed = nested.get("httpStatus") or nested.get("status")
            if isinstance(parsed, int) and not isinstance(parsed, bool):
                return parsed
    return fallback


def _extract_error_code(payload: dict[str, Any], *, fallback: str) -> str:
    for container in (payload, _as_dict(payload.get("providerResponse"))):
        if not isinstance(container, dict):
            continue
        error = container.get("error")
        if isinstance(error, dict):
            nested = _as_dict(error.get("error"))
            for holder in (nested, error):
                if not isinstance(holder, dict):
                    continue
                code = holder.get("code") or holder.get("type")
                if isinstance(code, str) and code.strip():
                    return code.strip()[:100]
        for key in ("errorCode", "error_code", "code"):
            value = container.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()[:100]
    return fallback


def _provider_response_failure(
    payload: dict[str, Any],
) -> tuple[int | None, str | None, str | None]:
    """识别 Monid 完成状态中包装的上游 ``providerResponse`` 错误。

    返回 ``(http_status, error_code, error_message)``；成功时均为 ``None``。
    """
    provider_response = _as_dict(payload.get("providerResponse"))
    if provider_response is None:
        data = _as_dict(payload.get("data"))
        provider_response = (
            _as_dict(data.get("providerResponse")) if data is not None else None
        )
    if provider_response is None:
        return None, None, None
    raw_status = provider_response.get("httpStatus") or provider_response.get(
        "status"
    )
    http_status = (
        raw_status
        if isinstance(raw_status, int) and not isinstance(raw_status, bool)
        else None
    )
    error_obj = _as_dict(provider_response.get("error"))
    if http_status is not None and http_status >= 400:
        code = _extract_error_code(
            {"providerResponse": provider_response}, fallback=f"provider_http_{http_status}"
        )
        message: str | None = None
        if error_obj is not None:
            nested = _as_dict(error_obj.get("error")) or error_obj
            raw_message = nested.get("message")
            if isinstance(raw_message, str) and raw_message.strip():
                message = raw_message.strip()[:300]
        return http_status, code, message
    if error_obj:
        code = _extract_error_code(
            {"providerResponse": provider_response}, fallback="monid_provider_error"
        )
        return http_status, code, "Monid 上游 Provider 返回错误"
    return None, None, None


async def fetch_wallet_balance(
    settings: Settings | None = None,
    *,
    timeout_seconds: float = 15.0,
) -> MonidBalanceResult:
    """读取 ``GET /v1/wallet/balance``，出站策略与配额校验后落审计流水。"""
    resolved = settings or get_settings()
    api_key = _require_monid_key(resolved)
    await check_provider_quota(PROVIDER_MONID, settings=resolved)
    started = time.perf_counter()
    result: MonidBalanceResult
    try:
        async with build_live_http_client(
            resolved,
            base_url=_monid_base_url(resolved),
            headers=_monid_headers(api_key),
            timeout=timeout_seconds,
        ) as client:
            response = await client.get("/v1/wallet/balance")
    except httpx.HTTPError as exc:
        result = MonidBalanceResult(
            ok=False,
            http_status=None,
            error_code=f"network_error:{exc.__class__.__name__}"[:100],
        )
    else:
        if response.status_code != 200:
            result = MonidBalanceResult(
                ok=False,
                http_status=response.status_code,
                error_code=f"http_{response.status_code}",
            )
        else:
            try:
                payload = response.json()
            except ValueError:
                payload = None
            if not isinstance(payload, dict):
                result = MonidBalanceResult(
                    ok=False,
                    http_status=response.status_code,
                    error_code="invalid_json" if payload is None else "invalid_payload",
                )
            else:
                container = _as_dict(payload.get("data")) or payload
                balance = _as_money_value(
                    container.get("balance")
                    if "balance" in container
                    else payload.get("balance")
                )
                held = _as_money_value(
                    container.get("held")
                    if "held" in container
                    else payload.get("held")
                )
                if balance is None:
                    result = MonidBalanceResult(
                        ok=False,
                        http_status=response.status_code,
                        error_code="balance_missing",
                    )
                else:
                    result = MonidBalanceResult(
                        ok=True,
                        http_status=response.status_code,
                        balance_usd=round(max(0.0, balance), 6),
                        held_usd=(
                            None
                            if held is None
                            else round(max(0.0, held), 6)
                        ),
                    )
    latency_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
    await record_provider_usage(
        provider=PROVIDER_MONID,
        operation="probe_balance",
        platform=None,
        endpoint="/v1/wallet/balance",
        http_status=result.http_status,
        succeeded=result.ok,
        cost_usd=0.0,
        latency_ms=latency_ms,
        error_code=result.error_code,
    )
    return result


async def _poll_run(
    client: httpx.AsyncClient,
    run_id: str,
    *,
    timeout_seconds: float,
) -> tuple[dict[str, Any] | None, int | None, str | None, str | None]:
    """轮询 ``GET /v1/runs/{runId}`` 直至完成或超时。

    返回 ``(payload, http_status, error_code, error_message)``。
    """
    deadline = time.monotonic() + max(1.0, timeout_seconds)
    attempt = 0
    while True:
        try:
            response = await client.get(f"/v1/runs/{run_id}")
        except httpx.HTTPError as exc:
            return (
                None,
                None,
                f"poll_network_error:{exc.__class__.__name__}"[:100],
                "Monid 轮询网络失败",
            )
        if response.status_code != 200:
            return (
                None,
                response.status_code,
                f"poll_http_{response.status_code}",
                f"Monid 轮询返回 HTTP {response.status_code}",
            )
        try:
            payload = response.json()
        except ValueError:
            return None, response.status_code, "poll_invalid_json", "Monid 轮询返回非法 JSON"
        if not isinstance(payload, dict):
            return None, response.status_code, "poll_invalid_payload", "Monid 轮询返回非法结构"
        status = _extract_status(payload)
        if status in _SUCCESS_STATUSES or status in _FAILURE_STATUSES:
            return payload, response.status_code, None, None
        if _extract_output(payload) is not None:
            return payload, response.status_code, None, None
        if time.monotonic() >= deadline:
            return (
                payload,
                response.status_code,
                "monid_poll_timeout",
                "Monid 异步运行在超时预算内未完成",
            )
        attempt += 1
        await asyncio.sleep(min(_MONID_POLL_INTERVAL_SECONDS * attempt, 2.0))


async def run_monid(
    provider: str,
    endpoint: str,
    *,
    operation: str,
    body: dict[str, Any] | None = None,
    query_params: dict[str, Any] | None = None,
    path_params: dict[str, Any] | None = None,
    platform: str | None = None,
    estimated_cost_usd: float = 0.0,
    max_cost_usd: float | None = None,
    timeout_seconds: float = _MONID_TIMEOUT_SECONDS,
    poll_timeout_seconds: float = _MONID_POLL_TIMEOUT_SECONDS,
    settings: Settings | None = None,
) -> MonidCallResult:
    """调用 ``POST /v1/run``（必要时轮询）并写入配额审计流水。"""
    resolved = settings or get_settings()
    api_key = _require_monid_key(resolved)
    # 发起外呼前执行出站策略与日配额/美元预算硬熔断。
    await check_provider_quota(
        PROVIDER_MONID,
        estimated_cost_usd=estimated_cost_usd,
        settings=resolved,
    )

    effective_max_cost = (
        min(float(max_cost_usd), float(resolved.monid_max_cost_per_call_usd))
        if max_cost_usd is not None
        else float(resolved.monid_max_cost_per_call_usd)
    )
    payload: dict[str, Any] = {
        "provider": provider,
        "endpoint": endpoint,
        "input": {
            "body": body or {},
            "queryParams": query_params or {},
            "pathParams": path_params or {},
        },
        "maxCost": effective_max_cost,
    }

    started = time.perf_counter()
    final_http_status: int | None = None
    final_payload: dict[str, Any] | None = None
    result_ok = False
    error_code: str | None = None
    error_message: str | None = None
    run_id: str | None = None
    cost_usd = 0.0
    output: Any = None

    try:
        async with build_live_http_client(
            resolved,
            base_url=_monid_base_url(resolved),
            headers=_monid_headers(api_key),
            timeout=timeout_seconds,
        ) as client:
            try:
                response = await client.post("/v1/run", json=payload)
            except httpx.HTTPError as exc:
                error_code = f"network_error:{exc.__class__.__name__}"[:100]
                error_message = f"Monid 请求失败：{exc.__class__.__name__}"
                lat = max(0, int(round((time.perf_counter() - started) * 1000)))
                await record_provider_usage(
                    provider=PROVIDER_MONID,
                    operation=operation,
                    platform=platform,
                    endpoint=endpoint,
                    http_status=None,
                    succeeded=False,
                    cost_usd=0.0,
                    latency_ms=lat,
                    error_code=error_code,
                )
                return MonidCallResult(
                    ok=False,
                    provider=provider,
                    endpoint=endpoint,
                    http_status=None,
                    output=None,
                    cost_usd=0.0,
                    error_code=error_code,
                    error_message=error_message,
                )

            final_http_status = response.status_code
            try:
                parsed = response.json()
                response_payload = parsed if isinstance(parsed, dict) else {}
            except ValueError:
                response_payload = {}

            if response.status_code in (200, 201, 202):
                final_payload = response_payload
                extracted_run_id = extract_monid_run_id(response_payload)
                run_id = extracted_run_id
                has_sync_output = (
                    response.status_code in (200, 201)
                    and (
                        _extract_output(response_payload) is not None
                        or _extract_status(response_payload) in _SUCCESS_STATUSES
                    )
                )
                if response.status_code == 202 or (extracted_run_id and not has_sync_output):
                    if not extracted_run_id:
                        error_code = "monid_run_id_missing"
                        error_message = "Monid 返回异步状态但缺少 runId"
                    else:
                        polled, poll_status, poll_error, poll_message = await _poll_run(
                            client,
                            extracted_run_id,
                            timeout_seconds=poll_timeout_seconds
                            if poll_timeout_seconds > 0
                            else _MONID_POLL_TIMEOUT_SECONDS,
                        )
                        if polled is not None:
                            final_payload = polled
                        final_http_status = poll_status or final_http_status
                        if poll_error is not None:
                            error_code = poll_error
                            error_message = poll_message
                            final_http_status = poll_status or final_http_status
                        elif polled is not None:
                            status = _extract_status(polled)
                            if status in _FAILURE_STATUSES:
                                error_code = _extract_error_code(
                                    polled, fallback=f"monid_{status}"
                                )
                                error_message = "Monid 异步运行失败"
                            else:
                                (
                                    provider_status,
                                    provider_error_code,
                                    provider_error_message,
                                ) = _provider_response_failure(polled)
                                if provider_error_code is not None:
                                    error_code = provider_error_code
                                    error_message = (
                                        provider_error_message
                                        or "Monid 上游 Provider 返回错误"
                                    )
                                    if provider_status is not None:
                                        final_http_status = provider_status
                                elif status == "completed" and _extract_output(polled) is None:
                                    error_code = "monid_empty_output"
                                    error_message = "Monid 异步运行完成但未返回输出"
                                else:
                                    result_ok = True
                else:
                    status = _extract_status(response_payload)
                    if status in _FAILURE_STATUSES:
                        error_code = _extract_error_code(
                            response_payload, fallback=f"monid_{status}"
                        )
                        error_message = "Monid 运行失败"
                    else:
                        (
                            provider_status,
                            provider_error_code,
                            provider_error_message,
                        ) = _provider_response_failure(response_payload)
                        if provider_error_code is not None:
                            error_code = provider_error_code
                            error_message = (
                                provider_error_message
                                or "Monid 上游 Provider 返回错误"
                            )
                            if provider_status is not None:
                                final_http_status = provider_status
                        else:
                            result_ok = True
            else:
                final_payload = response_payload
                error_code = _extract_error_code(
                    response_payload, fallback=f"http_{response.status_code}"
                )
                error_message = f"Monid 返回 HTTP {response.status_code}"

            if final_payload is not None:
                cost_usd = parse_monid_cost_usd(
                    final_payload,
                    provider=provider,
                    endpoint=endpoint,
                    default=estimated_cost_usd,
                )
                final_http_status = _extract_http_status(
                    final_payload, final_http_status
                )
                if not result_ok and error_code is None:
                    error_code = "monid_call_failed"
                if result_ok:
                    data_for_output = final_payload
                    output = _extract_output(data_for_output)
                    if output is None and final_http_status not in (None, 202):
                        output = data_for_output
                else:
                    output = None
            else:
                output = None
    except CollectorError:
        raise
    except Exception as exc:  # noqa: BLE001 - 不泄漏密钥，记录通用失败码
        error_code = f"monid_client_error:{exc.__class__.__name__}"[:100]
        error_message = "Monid 客户端异常"
        output = None

    latency_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
    await record_provider_usage(
        provider=PROVIDER_MONID,
        operation=operation,
        platform=platform,
        endpoint=endpoint,
        http_status=final_http_status,
        succeeded=result_ok,
        cost_usd=cost_usd,
        latency_ms=latency_ms,
        error_code=error_code,
    )
    return MonidCallResult(
        ok=result_ok,
        provider=provider,
        endpoint=endpoint,
        http_status=final_http_status,
        output=output if result_ok else None,
        cost_usd=cost_usd,
        run_id=run_id,
        error_code=error_code,
        error_message=error_message,
    )


def utc_now_iso() -> str:
    return datetime.now(UTC).isoformat()
