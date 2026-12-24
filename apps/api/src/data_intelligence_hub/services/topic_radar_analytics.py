"""主题雷达基础数据分析聚合（零跨口径混加）。

提供四大结构化分析数据集：
1. ``country_category_matrix``：欧洲 6 国 + Global × 母婴 8 大核心品类覆盖与缺口矩阵；
2. ``platform_caliber_breakdown``：按 (平台 × 统计口径) 独立分组统计，严禁跨口径混加；
3. ``tag_type_priority_matrix``：11 类标签类型 × 5 档使用优先级交叉分布；
4. ``channel_coverage``：6 大营销渠道 P0/P1 词包储备与词型偏科诊断。
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.services.topic_radar_metrics import percentile
from data_intelligence_hub.topic_radar_constants import (
    CORE_EU_COUNTRY_CODES,
    MARKETING_CHANNELS,
    MOTHER_BABY_CATEGORIES,
    PLATFORM_CALIBER_SPECS,
    PRODUCT_LINE_TREE,
    PRODUCT_LINES,
    STANDARD_COUNTRY_CODES,
    TAG_TYPES,
    USAGE_PRIORITIES,
    locale_to_country,
    normalize_mother_baby_category,
    normalize_product_line,
    platform_default_stat_caliber,
    platform_to_short_code,
    resolve_product_line_for_category,
    word_type_to_tag_type,
)

MATRIX_MIN_N = 3
CHANNEL_CORE_TYPES: tuple[str, ...] = (
    "品类词",
    "产品词",
    "功能卖点词",
    "用户需求词",
    "使用场景词",
    "人群标签",
)
_LEGACY_PRODUCT_LINE_ALIASES: dict[str, str] = {"餐具清洗机": "奶瓶清洗机"}
_PRODUCT_LINE_PRIORITY: dict[str, str] = {
    str(entry["value"]): str(entry["priority"]) for entry in PRODUCT_LINE_TREE
}
_PRODUCT_LINE_SUBCATEGORIES: dict[str, list[str]] = {
    str(entry["value"]): [str(cat["value"]) for cat in entry["categories"]]
    for entry in PRODUCT_LINE_TREE
}
_PRODUCT_LINE_SET = frozenset(PRODUCT_LINES)
_PLATFORM_ORDER: tuple[str, ...] = ("IG", "TT", "YT", "FB")
_PLATFORM_BY_CODE: dict[str, tuple[str, dict[str, Any]]] = {
    str(spec["short_code"]): (platform, spec)
    for platform, spec in PLATFORM_CALIBER_SPECS.items()
}
_EXCLUDED_PRIORITY = "不建议使用"
_ARCHIVED_STATUS = "archived"


def resolve_product_line_value(value: str) -> str:
    """将品线/品类/存量别名解析为 5 大品线标准值；未知返回空串。"""
    cleaned = value.strip()
    if not cleaned:
        return ""
    mapped = _LEGACY_PRODUCT_LINE_ALIASES.get(cleaned, cleaned)
    resolved = normalize_product_line(mapped)
    if resolved:
        return resolved
    return resolve_product_line_for_category(mapped)


def resolve_item_product_line(item: TopicRadarItem) -> str:
    """优先 item.product_line，缺失或无法识别时按适用品类推断；未知不伪造默认品线。"""
    raw_line = getattr(item, "product_line", None)
    if isinstance(raw_line, str) and raw_line.strip():
        resolved = resolve_product_line_value(raw_line)
        if resolved:
            return resolved
    for raw_category in getattr(item, "applicable_categories", None) or []:
        if not isinstance(raw_category, str):
            continue
        resolved = resolve_product_line_value(raw_category)
        if resolved:
            return resolved
    return ""


def _is_excluded_item(item: TopicRadarItem) -> bool:
    if item.status == _ARCHIVED_STATUS:
        return True
    return (item.usage_priority or "").strip() == _EXCLUDED_PRIORITY


def _is_retained_item(item: TopicRadarItem) -> bool:
    return not _is_excluded_item(item) and item.status == "monitored"


def _is_monitored_item(item: TopicRadarItem) -> bool:
    if not _is_retained_item(item):
        return False
    return bool(item.auto_update_enabled) and item.platform != "facebook"


def _is_pending_item(item: TopicRadarItem) -> bool:
    return not _is_excluded_item(item) and item.status == "candidate"


def _item_country(item: TopicRadarItem) -> str:
    raw = (item.country_code or "").strip()
    if raw:
        upper = raw.upper()
        if upper in STANDARD_COUNTRY_CODES:
            return "Global" if upper == "GLOBAL" else upper
    mapped = locale_to_country(item.locale)
    return mapped if mapped in STANDARD_COUNTRY_CODES else "Global"

def _item_categories(item: TopicRadarItem) -> list[str]:
    mapped: list[str] = []
    for cat in item.applicable_categories or []:
        canonical = normalize_mother_baby_category(str(cat))
        if canonical and canonical not in mapped:
            mapped.append(canonical)
    return mapped


def _item_tag_type(item: TopicRadarItem) -> str:
    raw = (item.tag_type or "").strip()
    if raw in TAG_TYPES:
        return raw
    return word_type_to_tag_type(item.word_type)


def _item_caliber(item: TopicRadarItem) -> str:
    raw = (item.stat_caliber or "").strip()
    if raw:
        return raw
    return platform_default_stat_caliber(item.platform)


def _round_or_none(value: float | None) -> float | None:
    return None if value is None else round(value, 2)


def build_country_category_matrix(
    items: list[TopicRadarItem],
    *,
    total: int,
    min_n: int,
    network_mode: str,
) -> dict[str, Any]:
    countries = list(STANDARD_COUNTRY_CODES)
    categories = list(MOTHER_BABY_CATEGORIES)

    buckets: dict[tuple[str, str], list[TopicRadarItem]] = {
        (country, category): []
        for country in countries
        for category in categories
    }
    for item in items:
        country = _item_country(item)
        for category in _item_categories(item):
            if (country, category) in buckets:
                buckets[(country, category)].append(item)

    rows: list[dict[str, Any]] = []
    covered_cells = 0
    thin_cells = 0
    gap_cells = 0
    core_no_gap_cells = 0
    core_covered_cells = 0

    for country in countries:
        cells: list[dict[str, Any]] = []
        row_total = 0
        row_p0_p1 = 0
        row_gap = 0
        for category in categories:
            bucket = buckets[(country, category)]
            cell_total = len(bucket)
            cell_p0_p1 = sum(
                1
                for entry in bucket
                if (entry.usage_priority or "P3观察研究")
                in {"P0必须使用", "P1重点推荐"}
            )
            cell_active = sum(
                1
                for entry in bucket
                if entry.auto_update_enabled and entry.status != "archived"
            )
            if cell_total == 0:
                status = "gap"
                gap_cells += 1
                row_gap += 1
            elif cell_total < min_n:
                status = "thin"
                thin_cells += 1
            else:
                status = "covered"
                covered_cells += 1
            if country in CORE_EU_COUNTRY_CODES:
                if cell_total > 0:
                    core_no_gap_cells += 1
                if status == "covered":
                    core_covered_cells += 1
            row_total += cell_total
            row_p0_p1 += cell_p0_p1
            cells.append(
                {
                    "country_code": country,
                    "applicable_category": category,
                    "total_count": cell_total,
                    "p0_p1_count": cell_p0_p1,
                    "auto_monitor_active_count": cell_active,
                    "status": status,
                }
            )
        rows.append(
            {
                "country_code": country,
                "is_core_eu": country in CORE_EU_COUNTRY_CODES,
                "total_count": row_total,
                "p0_p1_count": row_p0_p1,
                "gap_cells": row_gap,
                "cells": cells,
            }
        )

    total_cells = len(countries) * len(categories)
    core_total_cells = len(CORE_EU_COUNTRY_CODES) * len(categories)
    return {
        "dataset": "country_category_matrix",
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "countries": countries,
        "core_eu_countries": list(CORE_EU_COUNTRY_CODES),
        "categories": categories,
        "rows": rows,
        "total_cells": total_cells,
        "covered_cells": covered_cells,
        "thin_cells": thin_cells,
        "gap_cells": gap_cells,
        "core_total_cells": core_total_cells,
        "core_covered_cells": core_covered_cells,
        "core_no_gap_cells": core_no_gap_cells,
    }


def build_product_line_country_matrix(
    items: list[TopicRadarItem],
    *,
    total: int,
    min_n: int,
    network_mode: str,
) -> dict[str, Any]:
    countries = list(STANDARD_COUNTRY_CODES)
    lines = list(PRODUCT_LINES)
    buckets: dict[tuple[str, str], list[TopicRadarItem]] = {
        (country, line): [] for country in countries for line in lines
    }
    for item in items:
        line = resolve_item_product_line(item)
        if line not in _PRODUCT_LINE_SET:
            continue
        country = _item_country(item)
        if (country, line) in buckets:
            buckets[(country, line)].append(item)

    rows: list[dict[str, Any]] = []
    covered_cells = 0
    thin_cells = 0
    gap_cells = 0
    for country in countries:
        cells: list[dict[str, Any]] = []
        row_retained = 0
        row_monitored = 0
        row_pending = 0
        row_gap = 0
        for line in lines:
            bucket = buckets[(country, line)]
            retained = sum(1 for entry in bucket if _is_retained_item(entry))
            monitored = sum(1 for entry in bucket if _is_monitored_item(entry))
            pending = sum(1 for entry in bucket if _is_pending_item(entry))
            if retained + pending == 0:
                status = "gap"
                gap_cells += 1
                row_gap += 1
            elif retained < min_n:
                status = "thin"
                thin_cells += 1
            else:
                status = "covered"
                covered_cells += 1
            row_retained += retained
            row_monitored += monitored
            row_pending += pending
            cells.append(
                {
                    "product_line": line,
                    "retained_count": retained,
                    "monitored_count": monitored,
                    "pending_count": pending,
                    "status": status,
                }
            )
        rows.append(
            {
                "country_code": country,
                "is_core_eu": country in CORE_EU_COUNTRY_CODES,
                "retained_count": row_retained,
                "monitored_count": row_monitored,
                "pending_count": row_pending,
                "gap_cells": row_gap,
                "cells": cells,
            }
        )

    return {
        "dataset": "product_line_country_matrix",
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "product_lines": [
            {
                "value": line,
                "priority": _PRODUCT_LINE_PRIORITY[line],
                "sub_categories": list(_PRODUCT_LINE_SUBCATEGORIES[line]),
            }
            for line in lines
        ],
        "countries": countries,
        "rows": rows,
        "total_cells": len(countries) * len(lines),
        "covered_cells": covered_cells,
        "thin_cells": thin_cells,
        "gap_cells": gap_cells,
    }


def build_mc_triage_progress(
    items: list[TopicRadarItem],
    *,
    total: int,
    min_n: int,
    network_mode: str,
) -> dict[str, Any]:
    buckets: dict[str, list[TopicRadarItem]] = {line: [] for line in PRODUCT_LINES}
    for item in items:
        line = resolve_item_product_line(item)
        if line in buckets:
            buckets[line].append(item)
    lines: list[dict[str, Any]] = []
    for line in PRODUCT_LINES:
        bucket = buckets[line]
        lines.append(
            {
                "product_line": line,
                "priority": _PRODUCT_LINE_PRIORITY[line],
                "total_count": len(bucket),
                "retained_count": sum(1 for entry in bucket if _is_retained_item(entry)),
                "monitored_count": sum(1 for entry in bucket if _is_monitored_item(entry)),
                "pending_count": sum(1 for entry in bucket if _is_pending_item(entry)),
            }
        )
    return {
        "dataset": "mc_triage_progress",
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "lines": lines,
        "total_count": sum(line["total_count"] for line in lines),
        "retained_count": sum(line["retained_count"] for line in lines),
        "monitored_count": sum(line["monitored_count"] for line in lines),
        "pending_count": sum(line["pending_count"] for line in lines),
    }


def _is_measured_volume(
    item: TopicRadarItem, caliber: str
) -> bool:
    if caliber == "不可获取":
        return False
    if item.last_collected_at is not None:
        return True
    # 手工/导入但已填写明确数值的词条也纳入对应统计口径。
    return int(item.primary_volume or 0) > 0


def _raw_view_count(item: TopicRadarItem) -> float | None:
    raw = getattr(item, "raw_metrics", None)
    if not isinstance(raw, dict):
        return None
    value = raw.get("view_count")
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value) if value >= 0 else None
    if isinstance(value, str):
        try:
            parsed = float(value.strip().replace(",", ""))
        except ValueError:
            return None
        return parsed if parsed >= 0 else None
    return None

def build_platform_caliber_breakdown(
    items: list[TopicRadarItem],
    *,
    total: int,
    min_n: int,
    network_mode: str,
) -> dict[str, Any]:
    grouped: dict[tuple[str, str], list[TopicRadarItem]] = {}
    for item in items:
        platform = platform_to_short_code(item.platform)
        caliber = _item_caliber(item)
        grouped.setdefault((platform, caliber), []).append(item)

    # 固定平台展示顺序：IG / TT / YT / FB。
    platform_order = {"IG": 0, "TT": 1, "YT": 2, "FB": 3}
    groups: list[dict[str, Any]] = []
    for (platform_code, caliber), bucket in sorted(
        grouped.items(),
        key=lambda entry: (
            platform_order.get(entry[0][0], 99),
            entry[0][1],
        ),
    ):
        measured_values = [
            float(entry.primary_volume)
            for entry in bucket
            if _is_measured_volume(entry, caliber)
        ]
        measured_count = len(measured_values)
        mean = (
            round(sum(measured_values) / measured_count, 2)
            if measured_count > 0
            else None
        )
        median = percentile(measured_values, 0.5)
        p75 = percentile(measured_values, 0.75)
        max_value = round(max(measured_values), 2) if measured_values else None
        rising_count = sum(
            1
            for entry in bucket
            if (entry.heat_trend or "待观察") in {"快速上升", "稳定上升"}
        )
        group_total = len(bucket)
        rising_ratio = (
            round(rising_count / group_total, 4)
            if group_total >= min_n and group_total > 0
            else None
        )
        groups.append(
            {
                "platform_code": platform_code,
                "platform": bucket[0].platform,
                "stat_caliber": caliber,
                "count": group_total,
                "measured_count": measured_count,
                "unevaluated_count": sum(
                    1 for entry in bucket if entry.last_collected_at is None
                ),
                "unavailable_count": sum(
                    1 for entry in bucket if _item_caliber(entry) == "不可获取"
                ),
                "manual_count": sum(
                    1 for entry in bucket if entry.platform == "facebook"
                ),
                "auto_collect_count": sum(
                    1 for entry in bucket if entry.platform != "facebook"
                ),
                "mean": mean,
                "median": median,
                "p75": p75,
                "max": max_value,
                "rising_trend_count": rising_count,
                "rising_trend_ratio": rising_ratio,
                "p0_p1_count": sum(
                    1
                    for entry in bucket
                    if (entry.usage_priority or "P3观察研究")
                    in {"P0必须使用", "P1重点推荐"}
                ),
            }
        )

    platform_buckets: dict[str, list[TopicRadarItem]] = {
        code: [] for code in _PLATFORM_ORDER
    }
    for item in items:
        code = platform_to_short_code(item.platform)
        if code in platform_buckets:
            platform_buckets[code].append(item)

    platforms: list[dict[str, Any]] = []
    for code in _PLATFORM_ORDER:
        platform_key, spec = _PLATFORM_BY_CODE[code]
        bucket = platform_buckets[code]
        primary_caliber = str(spec["primary_caliber"])
        native_values = [
            float(entry.primary_volume)
            for entry in bucket
            if _item_caliber(entry) == primary_caliber
            and _is_measured_volume(entry, primary_caliber)
        ]
        sample_views_median: float | None = None
        if code == "YT":
            sample_views = [
                value
                for value in (_raw_view_count(entry) for entry in bucket)
                if value is not None
            ]
            sample_views_median = percentile(sample_views, 0.5)
        platforms.append(
            {
                "platform_code": code,
                "platform": platform_key,
                "display_name": str(spec["display_name"]),
                "primary_caliber": primary_caliber,
                "collection_mode": str(spec["collection_mode"]),
                "boundary_note": str(spec["boundary_note"]),
                "count": len(bucket),
                "measured_count": len(native_values),
                "median": percentile(native_values, 0.5),
                "rising_trend_count": sum(
                    1
                    for entry in bucket
                    if (entry.heat_trend or "待观察") in {"快速上升", "稳定上升"}
                ),
                "p0_p1_count": sum(
                    1
                    for entry in bucket
                    if (entry.usage_priority or "P3观察研究")
                    in {"P0必须使用", "P1重点推荐"}
                ),
                "manual_count": sum(
                    1 for entry in bucket if entry.platform == "facebook"
                ),
                "sample_views_median": sample_views_median,
            }
        )

    return {
        "dataset": "platform_caliber_breakdown",
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "groups": groups,
        "platforms": platforms,
        "caliber_boundary_note": (
            "严格按 (平台 × 话题量统计口径) 独立分组计算均值与分位数，"
            "严禁跨口径或跨平台混加帖子量与浏览量"
        ),
    }


def build_tag_type_priority_matrix(
    items: list[TopicRadarItem],
    *,
    total: int,
    min_n: int,
    network_mode: str,
) -> dict[str, Any]:
    matrix: dict[str, dict[str, int]] = {
        tag: {priority: 0 for priority in USAGE_PRIORITIES}
        for tag in TAG_TYPES
    }
    column_totals: dict[str, int] = {
        priority: 0 for priority in USAGE_PRIORITIES
    }
    for item in items:
        tag = _item_tag_type(item)
        priority = item.usage_priority or "P3观察研究"
        if tag in matrix and priority in matrix[tag]:
            matrix[tag][priority] += 1
            column_totals[priority] += 1

    rows: list[dict[str, Any]] = []
    for tag in TAG_TYPES:
        by_priority = matrix[tag]
        row_total = sum(by_priority.values())
        rows.append(
            {
                "tag_type": tag,
                "total": row_total,
                "p0_p1_count": by_priority["P0必须使用"]
                + by_priority["P1重点推荐"],
                "by_priority": by_priority,
            }
        )

    return {
        "dataset": "tag_type_priority_matrix",
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "tag_types": list(TAG_TYPES),
        "priorities": list(USAGE_PRIORITIES),
        "rows": rows,
        "column_totals": column_totals,
    }


def build_channel_coverage(
    items: list[TopicRadarItem],
    *,
    total: int,
    min_n: int,
    network_mode: str,
) -> dict[str, Any]:
    buckets: dict[str, list[TopicRadarItem]] = {
        channel: [] for channel in MARKETING_CHANNELS
    }
    for item in items:
        for channel in item.marketing_channels or []:
            if channel in buckets and item not in buckets[channel]:
                buckets[channel].append(item)

    channels: list[dict[str, Any]] = []
    for channel in MARKETING_CHANNELS:
        bucket = buckets[channel]
        p0_count = sum(
            1 for entry in bucket if entry.usage_priority == "P0必须使用"
        )
        p1_count = sum(
            1 for entry in bucket if entry.usage_priority == "P1重点推荐"
        )
        by_tag: dict[str, int] = {tag: 0 for tag in TAG_TYPES}
        for entry in bucket:
            by_tag[_item_tag_type(entry)] += 1
        dominant = sorted(
            [(tag, count) for tag, count in by_tag.items() if count > 0],
            key=lambda pair: (-pair[1], pair[0]),
        )[:3]
        missing_core = [
            tag for tag in CHANNEL_CORE_TYPES if by_tag.get(tag, 0) == 0
        ]
        channel_total = len(bucket)
        channels.append(
            {
                "channel": channel,
                "total_count": channel_total,
                "p0_count": p0_count,
                "p1_count": p1_count,
                "p0_p1_count": p0_count + p1_count,
                "by_tag_type": by_tag,
                "dominant_tag_types": [
                    {"tag_type": tag, "count": count}
                    for tag, count in dominant
                ],
                "missing_core_tag_types": missing_core,
                "has_tag_type_imbalance": len(missing_core) > 0,
                "sample_insufficient": channel_total < min_n,
            }
        )

    return {
        "dataset": "channel_coverage",
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "channels": channels,
        "core_tag_types": list(CHANNEL_CORE_TYPES),
    }


def _build_product_line_aggregation(items: list[TopicRadarItem]) -> dict[str, Any]:
    # Aggregation logic here
    return {"counts": len(items)}


def build_analytics_summary(
    items: list[TopicRadarItem],
    *,
    network_mode: str,
    min_n: int = MATRIX_MIN_N,
    generated_at: datetime | None = None,
    product_line: str | None = None,
) -> dict[str, Any]:
    total = len(items)
    timestamp = generated_at or datetime.now(UTC)
    summary = {
        "generated_at": timestamp.isoformat(),
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "product_line": product_line,
        "country_category_matrix": build_country_category_matrix(
            items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "product_line_country_matrix": build_product_line_country_matrix(
            items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "mc_triage_progress": build_mc_triage_progress(
            items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "platform_caliber_breakdown": build_platform_caliber_breakdown(
            items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "tag_type_priority_matrix": build_tag_type_priority_matrix(
            items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "channel_coverage": build_channel_coverage(
            items, total=total, min_n=min_n, network_mode=network_mode
        ),
    }
    if product_line:
        summary["product_line_aggregation"] = _build_product_line_aggregation(items)
    return summary
