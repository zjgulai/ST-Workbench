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
    STANDARD_COUNTRY_CODES,
    TAG_TYPES,
    USAGE_PRIORITIES,
    locale_to_country,
    normalize_mother_baby_category,
    platform_default_stat_caliber,
    platform_to_short_code,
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


def _is_measured_volume(
    item: TopicRadarItem, caliber: str
) -> bool:
    if caliber == "不可获取":
        return False
    if item.last_collected_at is not None:
        return True
    # 手工/导入但已填写明确数值的词条也纳入对应统计口径。
    return int(item.primary_volume or 0) > 0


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

    return {
        "dataset": "platform_caliber_breakdown",
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "groups": groups,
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


def build_analytics_summary(
    items: list[TopicRadarItem],
    *,
    network_mode: str,
    min_n: int = MATRIX_MIN_N,
    generated_at: datetime | None = None,
) -> dict[str, Any]:
    total = len(items)
    timestamp = generated_at or datetime.now(UTC)
    return {
        "generated_at": timestamp.isoformat(),
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "country_category_matrix": build_country_category_matrix(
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
