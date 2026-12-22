"""欧洲多语种社媒话题雷达的领域常量。

这里是平台、语种、品类线、词类维度与统计口径的唯一事实源。
一期不做机器翻译：所有词条按原生语言原样接收与存储。
"""

from __future__ import annotations

from typing import Any, Final

SUPPORTED_LOCALES: Final[tuple[str, ...]] = (
    "DE-de",
    "FR-fr",
    "ES-es",
    "IT-it",
    "NL-nl",
    "UK-en",
)

LOCALE_LABELS: Final[dict[str, str]] = {
    "DE-de": "德国 · 德语",
    "FR-fr": "法国 · 法语",
    "ES-es": "西班牙 · 西班牙语",
    "IT-it": "意大利 · 意大利语",
    "NL-nl": "荷兰 · 荷兰语",
    "UK-en": "英国 · 英语",
}

# 6 大品类线。
CATEGORY_LINES: Final[tuple[str, ...]] = (
    "beauty",
    "fashion",
    "home",
    "electronics",
    "health",
    "food",
)

CATEGORY_LINE_LABELS: Final[dict[str, str]] = {
    "beauty": "美妆个护",
    "fashion": "服饰鞋包",
    "home": "家居生活",
    "electronics": "3C 电子",
    "health": "健康保健",
    "food": "食品饮料",
}

# 词类维度：产品 / 品类 / 人群 / 用户痛点 / 使用场景 / 功能卖点。
WORD_TYPES: Final[tuple[str, ...]] = (
    "product",
    "category",
    "audience",
    "pain_point",
    "scenario",
    "selling_point",
)

WORD_TYPE_LABELS: Final[dict[str, str]] = {
    "product": "产品",
    "category": "品类",
    "audience": "人群",
    "pain_point": "用户痛点",
    "scenario": "使用场景",
    "selling_point": "功能卖点",
}

SUPPORTED_PLATFORMS: Final[tuple[str, ...]] = (
    "instagram",
    "youtube",
    "tiktok",
)

PLATFORM_LABELS: Final[dict[str, str]] = {
    "instagram": "Instagram",
    "youtube": "YouTube",
    "tiktok": "TikTok",
}

PLATFORM_ENDPOINT_TYPES: Final[dict[str, str]] = {
    "instagram": "instagram_topic_search",
    "youtube": "youtube_topic_search",
    "tiktok": "tiktok_topic_search",
}

PLATFORM_COLLECTOR_TYPES: Final[dict[str, str]] = dict(PLATFORM_ENDPOINT_TYPES)

TOPIC_STATUSES: Final[tuple[str, ...]] = (
    "candidate",
    "monitored",
    "archived",
)

TOPIC_STATUS_LABELS: Final[dict[str, str]] = {
    "candidate": "候选待筛",
    "monitored": "重点监测",
    "archived": "已忽略归档",
}

SOURCE_TYPE_PROFILE_EXPLORATION: Final[str] = "profile_exploration"
SOURCE_TYPE_DIRECT_INPUT: Final[str] = "direct_input"
SOURCE_TYPES: Final[tuple[str, ...]] = (
    SOURCE_TYPE_PROFILE_EXPLORATION,
    SOURCE_TYPE_DIRECT_INPUT,
)

DEFAULT_TOP_N: Final[int] = 20
AUTO_UPDATE_INTERVAL_HOURS: Final[int] = 24

# 三平台话题量统计口径对照。
# primary / secondary 是平台主、辅声量口径；raw_fields 是 raw_metrics 必含字段。
PLATFORM_METRIC_SPECS: Final[dict[str, dict[str, Any]]] = {
    "instagram": {
        "primary": {
            "field": "post_count",
            "unit": "posts",
            "label": "关联帖子总量",
        },
        "secondary": {
            "field": "avg_engagement",
            "unit": "interactions",
            "label": "近期样本平均互动量",
        },
        "raw_fields": (
            "post_count",
            "avg_likes",
            "avg_comments",
            "recent_7d_posts",
        ),
        "normalization_reference": {
            "primary": 10_000_000,
            "secondary": 100_000,
        },
    },
    "youtube": {
        "primary": {
            "field": "view_count",
            "unit": "views",
            "label": "关联视频播放总量",
        },
        "secondary": {
            "field": "video_count",
            "unit": "videos",
            "label": "关联视频发布总量",
        },
        "raw_fields": (
            "view_count",
            "video_count",
            "avg_likes",
            "avg_comments",
        ),
        "normalization_reference": {
            "primary": 1_000_000_000,
            "secondary": 200_000,
        },
    },
    "tiktok": {
        "primary": {
            "field": "view_count",
            "unit": "views",
            "label": "话题/标签累计播放量",
        },
        "secondary": {
            "field": "publish_count",
            "unit": "videos",
            "label": "关联作品发布总量",
        },
        "raw_fields": (
            "view_count",
            "publish_count",
            "avg_likes",
            "avg_shares",
        ),
        "normalization_reference": {
            "primary": 5_000_000_000,
            "secondary": 500_000,
        },
    },
}

# 原生语言的品类锚点词（仅用于探索主题组合，不做翻译转换）。
LOCALIZED_CATEGORY_TERMS: Final[dict[str, dict[str, str]]] = {
    "DE-de": {
        "beauty": "Schönheit",
        "fashion": "Mode",
        "home": "Zuhause",
        "electronics": "Elektronik",
        "health": "Gesundheit",
        "food": "Ernährung",
    },
    "FR-fr": {
        "beauty": "Beauté",
        "fashion": "Mode",
        "home": "Maison",
        "electronics": "Électronique",
        "health": "Santé",
        "food": "Alimentation",
    },
    "ES-es": {
        "beauty": "Belleza",
        "fashion": "Moda",
        "home": "Hogar",
        "electronics": "Electrónica",
        "health": "Salud",
        "food": "Alimentación",
    },
    "IT-it": {
        "beauty": "Bellezza",
        "fashion": "Moda",
        "home": "Casa",
        "electronics": "Elettronica",
        "health": "Salute",
        "food": "Alimentazione",
    },
    "NL-nl": {
        "beauty": "Schoonheid",
        "fashion": "Mode",
        "home": "Wonen",
        "electronics": "Elektronica",
        "health": "Gezondheid",
        "food": "Voeding",
    },
    "UK-en": {
        "beauty": "Beauty",
        "fashion": "Fashion",
        "home": "Home",
        "electronics": "Electronics",
        "health": "Health",
        "food": "Food",
    },
}

HEAT_SCORE_PRIMARY_WEIGHT: Final[float] = 0.7
HEAT_SCORE_SECONDARY_WEIGHT: Final[float] = 0.3


def topic_record_type(platform: str) -> str:
    """RawRecord 的 record_type，按平台区分便于追溯。"""
    return f"topic_radar_{platform}"


def is_supported_locale(value: str) -> bool:
    return value in SUPPORTED_LOCALES


def is_supported_platform(value: str) -> bool:
    return value in SUPPORTED_PLATFORMS


def is_supported_category_line(value: str) -> bool:
    return value in CATEGORY_LINES


def is_supported_word_type(value: str) -> bool:
    return value in WORD_TYPES


def is_supported_status(value: str) -> bool:
    return value in TOPIC_STATUSES
