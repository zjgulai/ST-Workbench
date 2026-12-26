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
_HASHTAG_COMPACT_STRIP_RE = re.compile(r"[\s\-\u2010-\u2015]+")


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


def _pascal_token(token: str) -> str:
    """将单个词元转为首字母大写，保留内部大写缩写与德语 ß。"""
    first = token[0]
    head = first if first == "ß" else first.upper()
    return head + token[1:]


def format_hashtag_display(keyword: str) -> str:
    """将原生关键词格式化为紧凑单前导 # 的展示 Hashtag（多词 PascalCase，保留变音符与 ß）。"""
    if not isinstance(keyword, str):
        return "#"
    text = unicodedata.normalize("NFC", keyword).strip()
    while text.startswith("#"):
        text = text[1:].strip()
    tokens = [token for token in _HASHTAG_COMPACT_STRIP_RE.split(text) if token]
    if not tokens:
        return "#"
    if len(tokens) == 1:
        return f"#{tokens[0]}"
    return f"#{''.join(_pascal_token(token) for token in tokens)}"


def resolve_item_hashtag_display(
    keyword: str,
    seo_seed_keyword: str | None = None,
    seed_keyword: str | None = None,
) -> str:
    """为话题条目解析 PascalCase 展示 Hashtag；若存量词干全小写，优先从带分隔符种子还原。"""
    base = format_hashtag_display(keyword)
    stem = base.lstrip("#")
    if stem and stem == stem.lower():
        stem_lower = stem.lower()
        for seed in (seo_seed_keyword, seed_keyword):
            if not isinstance(seed, str):
                continue
            cleaned_seed = unicodedata.normalize("NFC", seed).strip()
            while cleaned_seed.startswith("#"):
                cleaned_seed = cleaned_seed[1:].strip()
            if not cleaned_seed or not _HASHTAG_COMPACT_STRIP_RE.search(cleaned_seed):
                continue
            candidate = format_hashtag_display(cleaned_seed)
            candidate_stem = candidate.lstrip("#")
            if candidate_stem and candidate_stem.lower() == stem_lower:
                return candidate
    return base


def split_multi_value(raw: object) -> list[str]:
    """多值单元格解析：支持中英文逗号、顿号、分号与竖线分隔，NFC 保真去重。"""
    if raw is None:
        return []
    if isinstance(raw, list):
        items = [str(item) for item in raw]
    else:
        text = str(raw).strip()
        if not text:
            return []
        normalized = text.replace("，", ",").replace("、", ",").replace("；", ";")
        normalized = normalized.replace("|", ",").replace(";", ",")
        items = normalized.split(",")
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in items:
        text = unicodedata.normalize("NFC", str(item)).strip()
        if not text or text in {"未标注", "未指派", "待首次刷新", "未测"}:
            continue
        key = text.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(text)
    return cleaned


def derive_heat_trend(
    previous_primary_volume: int | None,
    current_primary_volume: int | None,
) -> str:
    """依据刷新前后主声量变化自动推算 5 态近期热度趋势。

    首次采集或缺少历史基线（previous == 0 或 None）返回 ``待观察``；
    后续刷新按环比变化区间映射：快速上升 / 稳定上升 / 稳定 / 下降。
    """
    if (
        previous_primary_volume is None
        or current_primary_volume is None
        or previous_primary_volume <= 0
    ):
        return "待观察"
    if current_primary_volume == previous_primary_volume:
        return "稳定"
    delta = current_primary_volume - previous_primary_volume
    ratio = delta / previous_primary_volume
    if ratio >= 0.12:
        return "快速上升"
    if ratio >= 0.02:
        return "稳定上升"
    if ratio > -0.02:
        return "稳定"
    return "下降"


def percentile(values: list[float], p: float) -> float | None:
    """线性插值分位数（p 取 0~1，如 0.75 表示 P75）。"""
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return round(ordered[0], 2)
    index = (len(ordered) - 1) * p
    lower = int(math.floor(index))
    upper = int(math.ceil(index))
    if lower == upper:
        return round(ordered[lower], 2)
    weight = index - lower
    value = ordered[lower] * (1 - weight) + ordered[upper] * weight
    return round(value, 2)
