"""Trend Workbench 采集用量遥测聚合服务。

只读聚合 ``trend_provider_usage_ledger``，严格按 ``workspace_id`` 隔离，
不新增迁移、不发起任何外部请求、不读取或返回任何密钥/令牌/环境变量值。
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.models.topic_radar import TrendProviderUsageLedger
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_EXA,
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
)
from data_intelligence_hub.services.tikhub_transport import (
    effective_tikhub_transport_state,
)

DEFAULT_WINDOW_DAYS = 7
MIN_WINDOW_DAYS = 1
MAX_WINDOW_DAYS = 30
DEFAULT_EVENTS_LIMIT = 30
MIN_EVENTS_LIMIT = 1
MAX_EVENTS_LIMIT = 100

SPARKLINE_BUCKETS = 12
TIMELINE_SLOTS = 28
HEATMAP_ROWS = 7
HEATMAP_COLS = 24

_WEEKDAY_LABELS: tuple[str, ...] = (
    "周一",
    "周二",
    "周三",
    "周四",
    "周五",
    "周六",
    "周日",
)

_CACHED_OR_SKIPPED_ERROR_CODES: frozenset[str] = frozenset(
    {"cached", "cache_hit", "skipped", "deduped", "quota_skipped"}
)


@dataclass(frozen=True)
class _ChannelSpec:
    channel_key: str
    label: str
    provider: str
    platform: str
    match_platforms: tuple[str | None, ...]


_CHANNEL_SPECS: tuple[_ChannelSpec, ...] = (
    _ChannelSpec(
        channel_key="tikhub_instagram",
        label="TikHub · Instagram",
        provider=PROVIDER_TIKHUB,
        platform="instagram",
        match_platforms=("instagram",),
    ),
    _ChannelSpec(
        channel_key="tikhub_tiktok",
        label="TikHub · TikTok",
        provider=PROVIDER_TIKHUB,
        platform="tiktok",
        match_platforms=("tiktok",),
    ),
    _ChannelSpec(
        channel_key="tikhub_youtube",
        label="TikHub · YouTube",
        provider=PROVIDER_TIKHUB,
        platform="youtube",
        match_platforms=("youtube",),
    ),
    _ChannelSpec(
        channel_key="monid_ig_calibrate",
        label="Monid · IG 总量校准",
        provider=PROVIDER_MONID,
        platform="instagram",
        match_platforms=("instagram",),
    ),
    _ChannelSpec(
        channel_key="exa_community",
        label="Exa · 母语社区拓词",
        provider=PROVIDER_EXA,
        platform="web",
        match_platforms=("web", "exa", "", None),
    ),
)

_PROVIDER_SPECS: tuple[tuple[str, str, str], ...] = (
    (PROVIDER_TIKHUB, "TikHub", "--cat-1"),
    (PROVIDER_MONID, "Monid", "--cat-2"),
    (PROVIDER_EXA, "Exa", "--cat-3"),
)

_OPERATION_LABELS: dict[str, str] = {
    "instagram_apify_hashtag_fallback": "Instagram 备用通道补采",
    "tiktok_hashtag_detail": "TikTok 话题详情采集",
    "hashtag_detail": "TikTok 话题详情采集",
    "tiktok_hashtag_posts": "TikTok 话题样本采集",
    "hashtag_posts": "TikTok 话题样本采集",
    "tiktok_video_search": "TikTok 话题视频采集",
    "tiktok_hashtag_fallback": "TikTok 备用通道补采",
    "instagram_hashtag_search": "Instagram 话题声量采集",
    "instagram_hashtag": "Instagram 话题声量采集",
    "instagram_search": "Instagram 话题搜索采集",
    "instagram_general_search": "Instagram 话题搜索采集",
    "youtube_search": "YouTube 关键词视频采集",
    "youtube_video_info": "YouTube 视频详情采集",
    "youtube_hashtag": "YouTube 关键词视频采集",
    "youtube_search_fallback": "YouTube 备用通道补采",
    "tiktok_ads_trends_hashtag_list": "TikTok 趋势标签采集",
    "exa_search": "Exa 语义拓词检索",
    "exa_expand": "Exa 语义拓词检索",
    "monid_hashtag": "多平台话题总量核验",
    "mrscraper": "多平台话题总量核验",
    "probe_balance": "通道余额与状态核验",
    "topic_search": "话题数据采集",
}

_PLATFORM_DISPLAY_LABELS: dict[str, str] = {
    "instagram": "Instagram",
    "tiktok": "TikTok",
    "youtube": "YouTube",
    "web": "网页",
    "exa": "Exa",
    "facebook": "Facebook",
    "reddit": "Reddit",
}

_PROVIDER_DISPLAY_LABELS: dict[str, str] = {
    PROVIDER_TIKHUB: "TikHub",
    PROVIDER_MONID: "Monid",
    PROVIDER_EXA: "Exa",
}

_TRANSPORT_MODE_LABELS: dict[str, str] = {
    "monid_proxy_first": "Monid 代理优先",
    "auto_fallback_monid": "自动降级 Monid 代理",
    "auto_direct": "TikHub 直连优先",
    "direct_only": "仅 TikHub 直连",
}

_MONID_PROXY_OPERATION_PREFIXES: tuple[str, ...] = (
    "tiktok_",
    "instagram_",
    "youtube_",
)

_HTTP_ERROR_CODE_RE = re.compile(r"^http_(\d{3})\b", re.IGNORECASE)

_URL_USERINFO_RE = re.compile(r"://[^/@\s]+@")
_URL_QUERY_OR_FRAGMENT_RE = re.compile(r"(https?://[^\s?#]+)[?#][^\s]*", re.IGNORECASE)
_INLINE_QUERY_SECRET_RE = re.compile(r"\?[^\s#]*")
_BEARER_RE = re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._\-~+/]+=*")
_KV_SECRET_RE = re.compile(
    r"(?i)\b(api[_-]?key|x-api-key|token|access[_-]?token|refresh[_-]?token|"
    r"secret|password|authorization)\s*([:=])\s*[^\s,;\"']+"
)
_SK_TOKEN_RE = re.compile(r"\bsk-[A-Za-z0-9_\-]{8,}")
_WHITESPACE_RE = re.compile(r"\s+")


def _to_utc(value: datetime | None, fallback: datetime) -> datetime:
    if value is None:
        return fallback
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def sanitize_error_code(raw: str | None) -> str | None:
    """移除错误码中可能夹带的 URL 查询串、凭据键值或令牌片段。"""
    if raw is None:
        return None
    text = raw.strip()
    if not text:
        return None
    text = _URL_USERINFO_RE.sub("://[redacted]@", text)
    text = _URL_QUERY_OR_FRAGMENT_RE.sub(r"\1", text)
    text = _INLINE_QUERY_SECRET_RE.sub("", text)
    text = _BEARER_RE.sub("Bearer [redacted]", text)
    text = _KV_SECRET_RE.sub(r"\1\2[redacted]", text)
    text = _SK_TOKEN_RE.sub("[redacted]", text)
    text = _WHITESPACE_RE.sub(" ", text).strip()
    if not text:
        return None
    return text[:100]


def _normalize_platform(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip().lower()
    return cleaned or None


def _is_cached_or_skipped(row: TrendProviderUsageLedger) -> bool:
    if row.http_status == 304:
        return True
    err = (row.error_code or "").strip().lower()
    if err in _CACHED_OR_SKIPPED_ERROR_CODES:
        return True
    op = (row.operation or "").strip().lower()
    return "cache" in op or "skip" in op


def _heatmap_level(calls: int, max_calls: int) -> int:
    if calls <= 0 or max_calls <= 0:
        return 0
    ratio = calls / max_calls
    if ratio <= 0.25:
        return 1
    if ratio <= 0.50:
        return 2
    if ratio <= 0.75:
        return 3
    return 4


def _slot_status(calls: int, succeeded: int, failed: int) -> str:
    if calls <= 0:
        return "idle"
    if failed <= 0:
        return "healthy"
    if failed >= calls or (succeeded / calls) < 0.5:
        return "error"
    return "warning"


def _safe_cost(value: float | None) -> float:
    return max(0.0, float(value or 0.0))


def _build_hero_kpis(
    window_rows: list[TrendProviderUsageLedger],
    *,
    now_utc: datetime,
    settings: Settings,
) -> dict[str, Any]:
    today_date = now_utc.date()
    today_rows = [row for row in window_rows if row.usage_date == today_date]

    today_total_calls = len(today_rows)
    succeeded_count = 0
    failed_count = 0
    cached_or_skipped_count = 0
    today_cost = 0.0

    for row in today_rows:
        today_cost += _safe_cost(row.cost_usd)
        if _is_cached_or_skipped(row):
            cached_or_skipped_count += 1
        elif row.succeeded:
            succeeded_count += 1
        else:
            failed_count += 1

    daily_call_cap = (
        int(settings.tikhub_daily_call_limit)
        + int(settings.exa_daily_call_limit)
        + int(settings.monid_daily_call_limit)
    )
    daily_cost_cap_usd = round(float(settings.monid_daily_budget_usd), 4)
    today_cost_usd = round(today_cost, 6)
    avg_cost_usd = (
        round(today_cost_usd / today_total_calls, 6) if today_total_calls > 0 else 0.0
    )
    quota_usage_pct = (
        round((today_total_calls / daily_call_cap) * 100.0, 1)
        if daily_call_cap > 0
        else 0.0
    )

    current_hour = now_utc.replace(minute=0, second=0, microsecond=0)
    sparkline_start = current_hour - timedelta(hours=SPARKLINE_BUCKETS - 1)
    hourly_sparkline = [0] * SPARKLINE_BUCKETS
    for row in window_rows:
        ts = _to_utc(row.created_at, now_utc)
        offset_hours = int((ts - sparkline_start).total_seconds() // 3600)
        if 0 <= offset_hours < SPARKLINE_BUCKETS:
            hourly_sparkline[offset_hours] += 1

    return {
        "today_total_calls": today_total_calls,
        "succeeded_count": succeeded_count,
        "failed_count": failed_count,
        "cached_or_skipped_count": cached_or_skipped_count,
        "quota_usage_pct": quota_usage_pct,
        "daily_call_cap": daily_call_cap,
        "today_cost_usd": today_cost_usd,
        "daily_cost_cap_usd": daily_cost_cap_usd,
        "avg_cost_usd": avg_cost_usd,
        "hourly_sparkline": hourly_sparkline,
    }


def _build_usage_heatmap(
    window_rows: list[TrendProviderUsageLedger],
    *,
    now_utc: datetime,
) -> list[dict[str, Any]]:
    calls_grid = [[0] * HEATMAP_COLS for _ in range(HEATMAP_ROWS)]
    cost_grid = [[0.0] * HEATMAP_COLS for _ in range(HEATMAP_ROWS)]

    for row in window_rows:
        row_idx = row.usage_date.weekday()
        col_idx = _to_utc(row.created_at, now_utc).hour
        calls_grid[row_idx][col_idx] += 1
        cost_grid[row_idx][col_idx] += _safe_cost(row.cost_usd)

    max_calls = max(
        (calls_grid[r][c] for r in range(HEATMAP_ROWS) for c in range(HEATMAP_COLS)),
        default=0,
    )
    cells: list[dict[str, Any]] = []
    for row_idx in range(HEATMAP_ROWS):
        row_label = _WEEKDAY_LABELS[row_idx]
        for col_idx in range(HEATMAP_COLS):
            calls = calls_grid[row_idx][col_idx]
            cells.append(
                {
                    "row_index": row_idx,
                    "col_index": col_idx,
                    "row_label": row_label,
                    "col_label": f"{col_idx:02d}",
                    "calls": calls,
                    "cost_usd": round(cost_grid[row_idx][col_idx], 6),
                    "level": _heatmap_level(calls, max_calls),
                }
            )
    return cells


def _build_channel_health_timeline(
    window_rows: list[TrendProviderUsageLedger],
    *,
    window_days: int,
    now_utc: datetime,
) -> list[dict[str, Any]]:
    window_start = now_utc - timedelta(days=window_days)
    total_seconds = max(1.0, (now_utc - window_start).total_seconds())
    slot_span = total_seconds / TIMELINE_SLOTS
    label_fmt = "%m-%d" if slot_span >= 86400 else "%m-%d %H:00"
    slot_labels = [
        (window_start + timedelta(seconds=slot_span * idx)).strftime(label_fmt)
        for idx in range(TIMELINE_SLOTS)
    ]

    channels: list[dict[str, Any]] = []
    for spec in _CHANNEL_SPECS:
        slot_calls = [0] * TIMELINE_SLOTS
        slot_succeeded = [0] * TIMELINE_SLOTS
        slot_failed = [0] * TIMELINE_SLOTS
        slot_latencies: list[list[int]] = [[] for _ in range(TIMELINE_SLOTS)]

        for row in window_rows:
            if row.provider.strip().lower() != spec.provider:
                continue
            normalized_platform = _normalize_platform(row.platform)
            if normalized_platform not in spec.match_platforms:
                continue
            ts = _to_utc(row.created_at, now_utc)
            raw_idx = int((ts - window_start).total_seconds() // slot_span)
            idx = max(0, min(TIMELINE_SLOTS - 1, raw_idx))
            slot_calls[idx] += 1
            if row.succeeded:
                slot_succeeded[idx] += 1
            else:
                slot_failed[idx] += 1
            if row.latency_ms is not None:
                slot_latencies[idx].append(max(0, int(row.latency_ms)))

        total_calls = sum(slot_calls)
        total_succeeded = sum(slot_succeeded)
        success_rate_pct = (
            round((total_succeeded / total_calls) * 100.0, 1)
            if total_calls > 0
            else None
        )
        slots: list[dict[str, Any]] = []
        for idx in range(TIMELINE_SLOTS):
            lat_values = slot_latencies[idx]
            avg_latency_ms = (
                int(round(sum(lat_values) / len(lat_values)))
                if lat_values
                else None
            )
            slots.append(
                {
                    "slot_index": idx,
                    "slot_label": slot_labels[idx],
                    "status": _slot_status(
                        slot_calls[idx], slot_succeeded[idx], slot_failed[idx]
                    ),
                    "calls": slot_calls[idx],
                    "succeeded": slot_succeeded[idx],
                    "failed": slot_failed[idx],
                    "avg_latency_ms": avg_latency_ms,
                }
            )

        channels.append(
            {
                "channel_key": spec.channel_key,
                "label": spec.label,
                "provider": spec.provider,
                "platform": spec.platform,
                "success_rate_pct": success_rate_pct,
                "total_calls": total_calls,
                "slots": slots,
            }
        )
    return channels


def _build_provider_distribution(
    window_rows: list[TrendProviderUsageLedger],
) -> list[dict[str, Any]]:
    counts: dict[str, int] = {key: 0 for key, _, _ in _PROVIDER_SPECS}
    costs: dict[str, float] = {key: 0.0 for key, _, _ in _PROVIDER_SPECS}

    for row in window_rows:
        provider_key = row.provider.strip().lower()
        if provider_key not in counts:
            continue
        counts[provider_key] += 1
        costs[provider_key] += _safe_cost(row.cost_usd)

    total_calls = sum(counts.values())
    total_cost = sum(costs.values())
    distribution: list[dict[str, Any]] = []
    for provider_key, label, color_token in _PROVIDER_SPECS:
        calls = counts[provider_key]
        cost_usd = round(costs[provider_key], 6)
        calls_pct = (
            round((calls / total_calls) * 100.0, 1) if total_calls > 0 else 0.0
        )
        cost_pct = (
            round((costs[provider_key] / total_cost) * 100.0, 1)
            if total_cost > 0.0
            else 0.0
        )
        distribution.append(
            {
                "provider": provider_key,
                "label": label,
                "calls": calls,
                "calls_pct": calls_pct,
                "cost_usd": cost_usd,
                "cost_pct": cost_pct,
                "color_token": color_token,
            }
        )
    return distribution


def _format_operation_label(
    operation: str | None,
    platform: str | None,
    provider: str | None,
) -> str:
    """将原始采集操作键映射为不含蛇形命名的中文业务标签。"""
    op_key = (operation or "").strip().lower()
    if op_key in _OPERATION_LABELS:
        return _OPERATION_LABELS[op_key]
    for candidate_key, label in _OPERATION_LABELS.items():
        if candidate_key and candidate_key in op_key:
            return label
    plat_key = _normalize_platform(platform)
    if plat_key and plat_key in _PLATFORM_DISPLAY_LABELS:
        return f"{_PLATFORM_DISPLAY_LABELS[plat_key]} 话题数据采集"
    for key, label in _PLATFORM_DISPLAY_LABELS.items():
        if key in op_key:
            return f"{label} 话题数据采集"
    prov_key = (provider or "").strip().lower()
    if prov_key in _PROVIDER_DISPLAY_LABELS:
        return f"{_PROVIDER_DISPLAY_LABELS[prov_key]} 话题数据采集"
    return "跨平台话题数据采集"


def _format_status_detail(
    *,
    succeeded: bool,
    http_status: int | None,
    error_code: str | None,
) -> str:
    """将 HTTP 状态码与错误码去重并格式化为清晰的中文状态说明。"""
    err_clean = (sanitize_error_code(error_code) or "").strip().lower()
    code: int | None = int(http_status) if http_status is not None else None
    if code is None and err_clean:
        match = _HTTP_ERROR_CODE_RE.match(err_clean)
        if match:
            code = int(match.group(1))

    if code == 304 or err_clean in _CACHED_OR_SKIPPED_ERROR_CODES:
        return f"命中缓存已跳过 ({code})" if code is not None else "命中缓存已跳过"
    if succeeded:
        return f"采集成功 ({code})" if code is not None else "采集成功 (200)"
    if code == 402 or err_clean == "http_402":
        return "上游通道余额不足 (402)"
    if code == 429 or err_clean == "http_429":
        return "通道请求频次受限 (429)"
    if code in (401, 403):
        return f"通道凭据受限 ({code})"
    if code == 404:
        return "目标话题未收录 (404)"
    if code is not None and 500 <= code <= 599:
        return f"上游通道响应异常 ({code})"
    if "timeout" in err_clean:
        return f"上游通道响应异常 ({code})" if code is not None else "上游通道响应超时"
    if code is not None:
        return f"上游通道响应异常 ({code})"
    if "network_error" in err_clean:
        return "上游网络连接异常"
    if "invalid_json" in err_clean:
        return "上游返回格式异常"
    return "采集请求未完成"


def _build_recent_events(
    window_rows: list[TrendProviderUsageLedger],
    *,
    events_limit: int,
    now_utc: datetime,
) -> list[dict[str, Any]]:
    ordered = sorted(
        window_rows,
        key=lambda row: (_to_utc(row.created_at, now_utc), str(row.id)),
        reverse=True,
    )
    events: list[dict[str, Any]] = []
    for row in ordered[:events_limit]:
        platform = _normalize_platform(row.platform)
        operation = sanitize_error_code(row.operation) or row.operation
        error_code = sanitize_error_code(row.error_code)
        succeeded = bool(row.succeeded)
        events.append(
            {
                "id": str(row.id),
                "created_at": _to_utc(row.created_at, now_utc).isoformat(),
                "provider": row.provider,
                "platform": platform,
                "operation": operation,
                "operation_label": _format_operation_label(
                    operation, platform, row.provider
                ),
                "succeeded": succeeded,
                "http_status": row.http_status,
                "status_detail": _format_status_detail(
                    succeeded=succeeded,
                    http_status=row.http_status,
                    error_code=error_code,
                ),
                "latency_ms": row.latency_ms,
                "cost_usd": round(_safe_cost(row.cost_usd), 6),
                "error_code": error_code,
            }
        )
    return events


def _is_monid_tikhub_proxy_row(row: TrendProviderUsageLedger) -> bool:
    provider = (row.provider or "").strip().lower()
    if provider != PROVIDER_MONID:
        return False
    endpoint = (row.endpoint or "").strip()
    operation = (row.operation or "").strip().lower()
    return endpoint.startswith("/api/v1/") or operation.startswith(
        _MONID_PROXY_OPERATION_PREFIXES
    )


def _is_tikhub_402_row(row: TrendProviderUsageLedger) -> bool:
    provider = (row.provider or "").strip().lower()
    if provider != PROVIDER_TIKHUB:
        return False
    if row.http_status == 402:
        return True
    err = (row.error_code or "").strip().lower()
    return err == "http_402" or err.startswith("http_402_")


def _build_tikhub_direct_telemetry(
    window_rows: list[TrendProviderUsageLedger],
) -> dict[str, Any]:
    direct_rows = [
        row
        for row in window_rows
        if (row.provider or "").strip().lower() == PROVIDER_TIKHUB
        and (row.operation or "").strip().lower() != "probe_balance"
    ]
    total_calls = len(direct_rows)
    succeeded_calls = sum(1 for row in direct_rows if row.succeeded)
    failed_calls = total_calls - succeeded_calls
    success_rate_pct = (
        round((succeeded_calls / total_calls) * 100.0, 1)
        if total_calls > 0
        else None
    )
    latencies = [
        max(0, int(row.latency_ms))
        for row in direct_rows
        if row.latency_ms is not None
    ]
    avg_latency_ms = (
        int(round(sum(latencies) / len(latencies))) if latencies else None
    )
    total_cost_usd = round(sum(_safe_cost(row.cost_usd) for row in direct_rows), 6)
    return {
        "total_calls": total_calls,
        "succeeded_calls": succeeded_calls,
        "failed_calls": failed_calls,
        "success_rate_pct": success_rate_pct,
        "avg_latency_ms": avg_latency_ms,
        "total_cost_usd": total_cost_usd,
    }


def _build_monid_tikhub_proxy_telemetry(
    window_rows: list[TrendProviderUsageLedger],
) -> tuple[dict[str, Any], bool]:
    proxy_rows = [row for row in window_rows if _is_monid_tikhub_proxy_row(row)]
    tikhub_402_count = sum(1 for row in window_rows if _is_tikhub_402_row(row))
    total_calls = len(proxy_rows)
    succeeded_calls = sum(1 for row in proxy_rows if row.succeeded)
    failed_calls = total_calls - succeeded_calls
    has_ledger_402_fallback = tikhub_402_count > 0 and total_calls > 0
    direct_402_fallback_count = tikhub_402_count if has_ledger_402_fallback else 0
    latencies = [
        max(0, int(row.latency_ms))
        for row in proxy_rows
        if row.latency_ms is not None
    ]
    avg_latency_ms = (
        int(round(sum(latencies) / len(latencies))) if latencies else None
    )
    costs = [_safe_cost(row.cost_usd) for row in proxy_rows]
    total_cost_usd = round(sum(costs), 6)
    max_cost_per_call_usd = round(max(costs), 6) if costs else 0.0
    return (
        {
            "total_calls": total_calls,
            "succeeded_calls": succeeded_calls,
            "failed_calls": failed_calls,
            "direct_402_fallback_count": direct_402_fallback_count,
            "avg_latency_ms": avg_latency_ms,
            "total_cost_usd": total_cost_usd,
            "max_cost_per_call_usd": max_cost_per_call_usd,
        },
        has_ledger_402_fallback,
    )


async def build_sources_telemetry(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    settings: Settings | None = None,
    window_days: int = DEFAULT_WINDOW_DAYS,
    events_limit: int = DEFAULT_EVENTS_LIMIT,
    now: datetime | None = None,
) -> dict[str, Any]:
    """按工作区汇总窗口期内的采集账本遥测指标。"""
    resolved_settings = settings or get_settings()
    resolved_window = max(MIN_WINDOW_DAYS, min(MAX_WINDOW_DAYS, int(window_days)))
    resolved_limit = max(MIN_EVENTS_LIMIT, min(MAX_EVENTS_LIMIT, int(events_limit)))
    now_utc = _to_utc(now, datetime.now(UTC))
    today_date = now_utc.date()
    window_start_date = today_date - timedelta(days=resolved_window - 1)

    stmt = (
        select(TrendProviderUsageLedger)
        .where(
            TrendProviderUsageLedger.workspace_id == workspace_id,
            TrendProviderUsageLedger.usage_date >= window_start_date,
            TrendProviderUsageLedger.usage_date <= today_date,
        )
        .order_by(
            TrendProviderUsageLedger.created_at.desc(),
            TrendProviderUsageLedger.id.desc(),
        )
    )
    rows = list((await session.execute(stmt)).scalars().all())
    direct_telemetry = _build_tikhub_direct_telemetry(rows)
    proxy_telemetry, has_ledger_402_fallback = _build_monid_tikhub_proxy_telemetry(rows)
    transport_mode = effective_tikhub_transport_state(
        resolved_settings,
        has_ledger_402_fallback=has_ledger_402_fallback,
    )
    transport_label = _TRANSPORT_MODE_LABELS.get(transport_mode, "TikHub 直连优先")

    return {
        "workspace_id": str(workspace_id),
        "window_days": resolved_window,
        "generated_at": now_utc.isoformat(),
        "tikhub_transport_mode": transport_mode,
        "tikhub_transport_label": transport_label,
        "tikhub_direct": direct_telemetry,
        "monid_tikhub_proxy": proxy_telemetry,
        "hero_kpis": _build_hero_kpis(
            rows, now_utc=now_utc, settings=resolved_settings
        ),
        "usage_heatmap": _build_usage_heatmap(rows, now_utc=now_utc),
        "channel_health_timeline": _build_channel_health_timeline(
            rows, window_days=resolved_window, now_utc=now_utc
        ),
        "provider_distribution": _build_provider_distribution(rows),
        "recent_events": _build_recent_events(
            rows, events_limit=resolved_limit, now_utc=now_utc
        ),
    }
