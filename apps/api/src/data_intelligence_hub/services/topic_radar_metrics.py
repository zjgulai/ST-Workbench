"""话题去重规范化与三平台声量口径/热度归一化。

去重红线：Unicode NFC 规范化后仅去掉前导 ``#``、首尾空白并把 ASCII 及
各语种字母转小写。绝不剥离变音符（ä ö ü ß é è ê ñ ç 等必须原样保留）。
"""

from __future__ import annotations

import math
import re
import unicodedata
from dataclasses import dataclass
from typing import Any

from data_intelligence_hub.topic_radar_constants import (
    HEAT_SCORE_PRIMARY_WEIGHT,
    HEAT_SCORE_SECONDARY_WEIGHT,
    PLATFORM_METRIC_SPECS,
)

_WHITESPACE_RE = re.compile(r"\s+")


class TopicMetricError(ValueError):
    """平台指标缺失或非法。"""


@dataclass(frozen=True)
class PlatformMetricValues:
    primary_volume: int
    primary_unit: str
    secondary_volume: int
    secondary_unit: str
    heat_score: float
    raw_metrics: dict[str, Any]


def normalize_native_text(value: str) -> str:
    """NFC 规范化并去首尾空白；保留原始大小写与变音字符。"""
    if not isinstance(value, str):
        raise ValueError("term must be a string")
    normalized = unicodedata.normalize("NFC", value).strip()
    if not normalized:
        raise ValueError("term must not be blank")
    return normalized


def normalize_topic_key(value: str) -> str:
    """多语种安全去重键。

    规则：
    1. Unicode NFC 规范化；
    2. 去首尾空白；
    3. 去掉所有前导 ``#``；
    4. 合并内部连续空白为单个空格；
    5. 转小写（``str.lower``，不用 casefold，避免 ß -> ss 丢字符）。

    保留 ä ö ü ß é è ê ñ ç 等原生字符。
    """
    if not isinstance(value, str):
        raise ValueError("term must be a string")
    normalized = unicodedata.normalize("NFC", value).strip()
    while normalized.startswith("#"):
        normalized = normalized[1:].strip()
    normalized = _WHITESPACE_RE.sub(" ", normalized).strip()
    if not normalized:
        raise ValueError("term must not be blank")
    return normalized.lower()


def platform_metric_spec(platform: str) -> dict[str, Any]:
    spec = PLATFORM_METRIC_SPECS.get(platform)
    if spec is None:
        raise TopicMetricError(f"unsupported platform: {platform}")
    return spec


def compute_heat_score(
    platform: str,
    primary_volume: int,
    secondary_volume: int,
) -> float:
    """跨平台可解释的热度归一化评分（0 ~ 100）。

    每个平台各自用主/辅声量口径的对数尺度归一化到 [0, 1]：

    ``log_norm(v, ref) = min(1, log10(1 + v) / log10(1 + ref))``

    ``heat_score = (0.7 * log_norm(primary, primary_ref)
                   + 0.3 * log_norm(secondary, secondary_ref)) * 100``

    其中 ``ref`` 是平台级参考量级（见 PLATFORM_METRIC_SPECS），
    因此同一分数在不同平台之间具有大致可比的热度含义。
    """
    spec = platform_metric_spec(platform)
    references = spec["normalization_reference"]
    primary_ref = max(1, int(references["primary"]))
    secondary_ref = max(1, int(references["secondary"]))

    primary = max(0, int(primary_volume))
    secondary = max(0, int(secondary_volume))

    primary_norm = min(1.0, math.log10(1 + primary) / math.log10(1 + primary_ref))
    secondary_norm = min(
        1.0, math.log10(1 + secondary) / math.log10(1 + secondary_ref)
    )
    score = (
        HEAT_SCORE_PRIMARY_WEIGHT * primary_norm
        + HEAT_SCORE_SECONDARY_WEIGHT * secondary_norm
    ) * 100.0
    return round(min(100.0, max(0.0, score)), 2)


def _require_non_negative_int(raw: dict[str, Any], field: str) -> int:
    value = raw.get(field)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TopicMetricError(f"raw_metrics.{field} must be a number")
    if isinstance(value, float) and not value.is_integer():
        raise TopicMetricError(f"raw_metrics.{field} must be an integer")
    integer = int(value)
    if integer < 0:
        raise TopicMetricError(f"raw_metrics.{field} must be non-negative")
    return integer


def extract_platform_metrics(
    platform: str,
    raw_metrics: dict[str, Any],
) -> PlatformMetricValues:
    """按平台口径从原始指标字典提取主/辅声量与 heat_score。

    校验 ``raw_metrics`` 必含字段，缺字段直接拒绝，不静默填 0。
    """
    if not isinstance(raw_metrics, dict):
        raise TopicMetricError("raw_metrics must be an object")
    spec = platform_metric_spec(platform)
    for field in spec["raw_fields"]:
        if field not in raw_metrics:
            raise TopicMetricError(f"raw_metrics missing required field: {field}")

    primary_field = str(spec["primary"]["field"])
    secondary_field = str(spec["secondary"]["field"])
    primary_unit = str(spec["primary"]["unit"])
    secondary_unit = str(spec["secondary"]["unit"])

    primary_volume = _require_non_negative_int(raw_metrics, primary_field)
    if platform == "instagram" and secondary_field not in raw_metrics:
        # Instagram 辅声量口径为平均互动量 = avg_likes + avg_comments。
        avg_likes = _require_non_negative_int(raw_metrics, "avg_likes")
        avg_comments = _require_non_negative_int(raw_metrics, "avg_comments")
        secondary_volume = avg_likes + avg_comments
    else:
        secondary_volume = _require_non_negative_int(raw_metrics, secondary_field)

    heat_score = compute_heat_score(platform, primary_volume, secondary_volume)
    return PlatformMetricValues(
        primary_volume=primary_volume,
        primary_unit=primary_unit,
        secondary_volume=secondary_volume,
        secondary_unit=secondary_unit,
        heat_score=heat_score,
        raw_metrics=dict(raw_metrics),
    )
