"""主题雷达基础数据分析聚合（零跨口径混加）。

提供四大结构化分析数据集：
1. ``country_category_matrix``：欧洲 6 国 + Global × 母婴 8 大核心品类覆盖与缺口矩阵；
2. ``platform_caliber_breakdown``：按 (平台 × 统计口径) 独立分组统计，严禁跨口径混加；
3. ``tag_type_priority_matrix``：11 类标签类型 × 5 档使用优先级交叉分布；
4. ``channel_coverage``：6 大营销渠道 P0/P1 词包储备与词型偏科诊断。
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.services.topic_radar_metrics import percentile
from data_intelligence_hub.topic_radar_constants import (
    CORE_EU_COUNTRY_CODES,
    DISCOVERY_TRACKS,
    MARKETING_CHANNELS,
    MOTHER_BABY_CATEGORIES,
    PLATFORM_CALIBER_SPECS,
    PRODUCT_LINE_TREE,
    PRODUCT_LINE_TREE_V5,
    PRODUCT_LINES,
    STANDARD_COUNTRY_CODES,
    STANDARD_SUBCATEGORIES_V5,
    TAG_TYPES,
    USAGE_PRIORITIES,
    locale_to_country,
    normalize_mother_baby_category,
    normalize_product_line,
    normalize_sub_category,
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

# 顺序敏感：先匹配服纺/家纺与出行/喂养/婴幼儿，再匹配吸奶器，避免
# "吸奶器内衣 / 哺乳内衣 / 哺乳枕 / coussin d'allaitement" 误归入吸奶器(P0)。
_PRODUCT_LINE_KEYWORD_ALIASES: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "服纺(P1)",
        (
            "哺乳内衣",
            "吸奶器内衣",
            "托腹带",
            "护腰带",
            "瑜伽球",
            "孕晚期托腹",
            "孕晚期承托",
            "孕期瑜伽",
            "无缝哺乳内衣",
            "nursing bra",
            "maternity bra",
            "pumping bra",
            "hands-free bra",
            "belly band",
            "pregnancy belt",
            "maternity belt",
            "support band",
            "support belt",
            "pelvic belt",
            "si belt",
            "birthing ball",
            "yoga ball",
            "labourprep",
            "still-bh",
            "stillbh",
            "abpump-bh",
            "abpumpbh",
            "bauchband",
            "schwangerschaftsgürtel",
            "gymnastikball",
            "soutien-gorge d'allaitement",
            "brassière",
            "brassiere",
            "bandeau de grossesse",
            "ballon de grossesse",
            "sujetador lactancia",
            "faja embarazo",
            "pelota parto",
            "reggiseno allattamento",
            "fascia gravidanza",
            "biustonosz do karmienia",
            "pas ciążowy",
            "pasciążowy",
            "pasciazowy",
            "piłka do porodu",
            "家纺与孕产织物",
            "家纺",
            "孕产织物",
            "gigoteuse",
            "lange",
        ),
    ),
    (
        "家纺与出行(P1)",
        (
            "婴儿背带",
            "孕妇枕",
            "哺乳枕",
            "哺乳孕妇枕",
            "哺乳承托",
            "婴儿推车",
            "折叠推车",
            "旅行推车",
            "推车选购",
            "推车日常",
            "人体工学背带",
            "尿布桶与换尿布",
            "尿布桶",
            "换尿布",
            "poubelle à couches",
            "poubelle a couches",
            "table à langer",
            "table a langer",
            "摇椅与安抚椅",
            "摇椅",
            "安抚椅",
            "transat bébé",
            "transat bebe",
            "transat",
            "baby carrier",
            "carrier",
            "pregnancy pillow",
            "nursing pillow",
            "maternity pillow",
            "compact stroller",
            "travel stroller",
            "stroller",
            "pram",
            "pushchair",
            "babytrage",
            "tragetuch",
            "kinderwagen",
            "stillkissen",
            "schwangerschaftskissen",
            "porte-bébé",
            "portebebe",
            "poussette",
            "coussin allaitement",
            "coussin d'allaitement",
            "portabebés",
            "portabebes",
            "cochecito",
            "cojín lactancia",
            "cojin lactancia",
            "marsupio",
            "passeggino",
            "cuscino allattamento",
            "nosidło",
            "nosidlo",
            "wózek",
            "wozek",
            "rogal do karmienia",
            "rogaldokarmienia",
            "poduszka ciążowa",
        ),
    ),
    (
        "喂养(P0)",
        (
            "奶瓶清洗机",
            "餐具清洗机",
            "奶瓶清洗",
            "奶瓶消毒机",
            "蒸汽奶瓶消毒",
            "蒸汽消毒",
            "暖奶器",
            "温奶器",
            "便携温奶器",
            "温奶器技巧",
            "奶瓶",
            "bottle washer",
            "bottle sterilizer",
            "bottle steriliser",
            "sterilizer",
            "steriliser",
            "bottle warmer",
            "flaschenwärmer",
            "flaschenwaermer",
            "flaschenreiniger",
            "sterilisator",
            "nachthunger",
            "chauffe-biberon",
            "chauffe biberon",
            "biberon",
            "stérilisateur",
            "sterilisateur",
            "lava biberones",
            "lavabiberones",
            "calientabiberones",
            "esterilizador",
            "scaldabiberon",
            "sterilizzatore",
            "lavabiberon",
            "podgrzewacz",
            "sterylizator",
            "myjka do butelek",
            "冻奶壶与储奶",
            "冻奶壶",
            "储奶",
            "母乳储存",
            "conservation lait",
            "餐椅",
            "chaise haute",
        ),
    ),
    (
        "婴幼儿(P0)",
        (
            "婴儿监视器",
            "监视器测评",
            "白噪音机",
            "白噪音安抚",
            "白噪音",
            "助眠安抚",
            "吸鼻器",
            "婴儿鼻部护理",
            "家庭看护",
            "智能看护",
            "体温贴与体温计",
            "体温贴",
            "体温计",
            "thermomètre",
            "thermometre",
            "baby monitor",
            "white noise",
            "whitenoise",
            "sound machine",
            "nasal aspirator",
            "blocked nose",
            "babyphone",
            "weißes rauschen",
            "weisses rauschen",
            "nasensauger",
            "écoute-bébé",
            "bruit blanc",
            "mouche-bébé",
            "vigilabebés",
            "vigilabebes",
            "ruido blanco",
            "aspirador nasal",
            "rumore bianco",
            "aspiratore nasale",
            "biały szum",
            "bialyszum",
            "aspirator do nosa",
        ),
    ),
    (
        "吸奶器(P0)",
        (
            "吸奶器",
            "乳房按摩仪",
            "乳房按摩",
            "哺乳期按摩",
            "哺乳期人群",
            "母乳喂养",
            "外出哺乳",
            "免手持吸奶",
            "可穿戴吸奶",
            "静音电动吸奶",
            "吸奶",
            "泌乳",
            "哺乳",
            "breast pump",
            "breastpump",
            "wearable pump",
            "breastfeeding",
            "lactation",
            "milk supply",
            "breast massager",
            "stillmassage",
            "milchpumpe",
            "stillmama",
            "milchstau",
            "brustmassage",
            "abpumpen",
            "nachtstillen",
            "wochenbett",
            "stillzeit",
            "stillen",
            "tire-lait",
            "tirelait",
            "maman allaitante",
            "mamanallaitante",
            "allaitement",
            "tétée",
            "sacaleches",
            "lactancia",
            "tiralatte",
            "allattamento",
            "laktator",
            "karmienie piersią",
            "karmieniepiersią",
        ),
    ),
)

_CALIBER_VENDOR_RE = re.compile(
    r"\b(?:tikhub|apify|monid|mrscraper|everyinfra|litescrape|"
    r"hashtag_detail|hashtag_search|instagram_hashtag|tiktok_hashtag|"
    r"youtube_search)\b",
    re.IGNORECASE,
)
_SNAKE_CASE_TOKEN_RE = re.compile(r"\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b", re.IGNORECASE)
_SAMPLE_COUNT_RE = re.compile(r"(\d+)\s*条")
_EMPTY_PARENS_RE = re.compile(r"[\(（]\s*[\)）]")
_PLATFORM_DEFAULT_CALIBER_NOTES: dict[str, str] = {
    "instagram": "Instagram 话题帖子量口径",
    "tiktok": "TikTok 官方话题总量口径",
    "youtube": "YouTube 样本视频量口径",
    "facebook": "Facebook 人工维护口径",
}


def sanitize_volume_caliber_note(
    note: str | None,
    platform: str | None = None,
) -> str | None:
    """清洗历史声量口径说明，移除内部采集渠道名与下划线标识符。"""
    if note is None:
        return None
    cleaned = note.strip()
    if not cleaned:
        return None
    lowered = cleaned.lower()
    norm_platform = (platform or "").strip().lower()
    count_match = _SAMPLE_COUNT_RE.search(cleaned)
    sample_count = count_match.group(1) if count_match else None

    if "hashtag_detail" in lowered:
        return "TikTok 官方话题总量口径"
    if "mrscraper" in lowered:
        return "多平台官方话题总量口径"
    if "everyinfra" in lowered:
        if "关联" in cleaned:
            return "关联话题口径（未获取平台总帖数）"
        if "tikhub" in lowered or "样本" in cleaned:
            return "Instagram 官方话题总帖数口径（含近期样本）"
        return "Instagram 官方话题总帖数口径"
    if "共现" in cleaned and sample_count is not None:
        return f"共现话题样本窗口口径（{sample_count} 条，未获取平台总帖数）"
    if (
        _CALIBER_VENDOR_RE.search(cleaned)
        or _SNAKE_CASE_TOKEN_RE.search(cleaned)
    ):
        if sample_count is not None:
            if "挑战" in cleaned or norm_platform == "tiktok":
                return f"近期搜索样本窗口口径（{sample_count} 条，未获取官方话题总量）"
            return f"近期搜索样本窗口口径（{sample_count} 条，未获取平台总帖数）"
        scrubbed = _CALIBER_VENDOR_RE.sub("", cleaned)
        scrubbed = _SNAKE_CASE_TOKEN_RE.sub("", scrubbed)
        scrubbed = _EMPTY_PARENS_RE.sub("", scrubbed)
        scrubbed = re.sub(r"\s{2,}", " ", scrubbed).strip(" ()（）·,，;；+-")
        has_cjk = any("\u4e00" <= ch <= "\u9fff" for ch in scrubbed)
        if (
            not scrubbed
            or not has_cjk
            or _CALIBER_VENDOR_RE.search(scrubbed)
            or _SNAKE_CASE_TOKEN_RE.search(scrubbed)
        ):
            return _PLATFORM_DEFAULT_CALIBER_NOTES.get(
                norm_platform, "平台话题声量口径"
            )
        return scrubbed
    return cleaned


_BOUNDARY_REQUIRED_ALIASES = frozenset({"lange"})


def _resolve_product_line_from_text(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        return ""
    direct = resolve_product_line_value(cleaned)
    if direct:
        return direct
    lowered = cleaned.casefold()
    compact = re.sub(r"[\s_\-\u2010-\u2015#]+", "", lowered)
    for line, aliases in _PRODUCT_LINE_KEYWORD_ALIASES:
        for alias in aliases:
            alias_lower = alias.casefold()
            if alias_lower in _BOUNDARY_REQUIRED_ALIASES:
                # 防止 "table à langer" / "sac à langer" 被误判为服纺 "lange"。
                if re.search(
                    rf"(?<![a-zà-ÿœæ]){re.escape(alias_lower)}s?(?![a-zà-ÿœæ])",
                    lowered,
                ):
                    return line
                continue
            if alias_lower in lowered:
                return line
            alias_compact = re.sub(r"[\s_\-\u2010-\u2015#]+", "", alias_lower)
            if alias_compact and alias_compact in compact:
                return line
    return ""


def resolve_product_line_value(value: str) -> str:
    """将品线/品类/存量别名解析为 5 大品线标准值；未知或跨品线返回空串。"""
    cleaned = value.strip()
    if not cleaned or cleaned == "跨品线":
        return ""
    if cleaned == "家居":
        return "家纺与出行(P1)"
    mapped = _LEGACY_PRODUCT_LINE_ALIASES.get(cleaned, cleaned)
    resolved = normalize_product_line(mapped)
    if resolved:
        return resolved
    return resolve_product_line_for_category(mapped)


def resolve_item_product_line(item: TopicRadarItem) -> str:
    """优先 item.product_line，其次适用品类/细分场景/多语种别名；未知或跨品线不伪造默认品线。"""
    raw_line = getattr(item, "product_line", None)
    if isinstance(raw_line, str) and raw_line.strip():
        if raw_line.strip() == "跨品线":
            return ""
        resolved = resolve_product_line_value(raw_line)
        if resolved:
            return resolved
    for raw_category in getattr(item, "applicable_categories", None) or []:
        if not isinstance(raw_category, str):
            continue
        resolved = _resolve_product_line_from_text(raw_category)
        if resolved:
            return resolved
    for attr in (
        "sub_scenario",
        "meaning_zh",
        "english_ref",
        "seo_seed_keyword",
        "seed_keyword",
        "keyword",
    ):
        raw_val = getattr(item, attr, None)
        if isinstance(raw_val, str) and raw_val.strip():
            resolved = _resolve_product_line_from_text(raw_val)
            if resolved:
                return resolved
    return ""


def is_active_topic_item(item: TopicRadarItem) -> bool:
    """唯一活跃词口径：未归档且优先级不是「不建议使用」。"""
    return (
        item.status != _ARCHIVED_STATUS
        and (item.usage_priority or "").strip() != _EXCLUDED_PRIORITY
    )


def classify_live_verification_state(item: TopicRadarItem) -> str:
    """三态实网核验分类：live_with_volume / live_sample_only / pending_live。"""
    origin = str(getattr(item, "data_origin", "") or "")
    raw_metrics = getattr(item, "raw_metrics", None)
    raw_origin = (
        str(raw_metrics.get("data_origin", ""))
        if isinstance(raw_metrics, dict)
        else ""
    )
    is_live = origin.startswith("live_") or raw_origin.startswith("live")
    if is_live:
        if int(getattr(item, "primary_volume", 0) or 0) > 0:
            return "live_with_volume"
        return "live_sample_only"
    return "pending_live"


def _is_excluded_item(item: TopicRadarItem) -> bool:
    return not is_active_topic_item(item)


def _is_retained_item(item: TopicRadarItem) -> bool:
    return is_active_topic_item(item) and item.status == "monitored"


def _is_monitored_item(item: TopicRadarItem) -> bool:
    if not _is_retained_item(item):
        return False
    return bool(item.auto_update_enabled) and item.platform != "facebook"


def _is_pending_item(item: TopicRadarItem) -> bool:
    return is_active_topic_item(item) and item.status != "monitored"


def summarize_workspace_topic_items(
    items: Sequence[TopicRadarItem],
    *,
    min_n: int = MATRIX_MIN_N,
) -> dict[str, int]:
    """工作区话题雷达唯一权威计数字典（所有页面与接口共享）。"""
    active_items = [item for item in items if is_active_topic_item(item)]
    active_total = len(active_items)
    archived_rejected_count = len(items) - active_total
    retained_count = sum(1 for item in active_items if item.status == "monitored")
    pending_candidate_count = sum(
        1 for item in active_items if item.status != "monitored"
    )
    monitored_count = sum(
        1
        for item in active_items
        if item.status == "monitored"
        and bool(item.auto_update_enabled)
        and item.platform != "facebook"
    )
    live_with_volume_count = 0
    live_sample_only_count = 0
    pending_live_count = 0
    for item in active_items:
        state = classify_live_verification_state(item)
        if state == "live_with_volume":
            live_with_volume_count += 1
        elif state == "live_sample_only":
            live_sample_only_count += 1
        else:
            pending_live_count += 1
    matrix = build_product_line_country_matrix(
        active_items,
        total=active_total,
        min_n=min_n,
        network_mode="offline",
    )
    return {
        "active_total": active_total,
        "retained_count": retained_count,
        "pending_candidate_count": pending_candidate_count,
        "monitored_count": monitored_count,
        "archived_rejected_count": archived_rejected_count,
        "workspace_raw_total": active_total + archived_rejected_count,
        "live_with_volume_count": live_with_volume_count,
        "live_sample_only_count": live_sample_only_count,
        "pending_live_count": pending_live_count,
        "gap_cell_count": int(matrix["gap_cells"]),
    }


async def compute_workspace_topic_counts(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    min_n: int = MATRIX_MIN_N,
) -> dict[str, int]:
    """查询工作区全部话题并按单一权威口径汇总计数。"""
    result = await session.execute(
        select(TopicRadarItem).where(TopicRadarItem.workspace_id == workspace_id)
    )
    return summarize_workspace_topic_items(list(result.scalars().all()), min_n=min_n)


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
        if not is_active_topic_item(item):
            continue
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
            if retained == 0:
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
        if not is_active_topic_item(item):
            continue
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

def _round_int_or_none(value: float | None) -> int | None:
    return None if value is None else int(round(value))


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
        median = _round_int_or_none(percentile(measured_values, 0.5))
        p75 = _round_int_or_none(percentile(measured_values, 0.75))
        max_value = _round_int_or_none(max(measured_values)) if measured_values else None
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
        sample_views_median: int | None = None
        if code == "YT":
            sample_views = [
                value
                for value in (_raw_view_count(entry) for entry in bucket)
                if value is not None
            ]
            sample_views_median = _round_int_or_none(percentile(sample_views, 0.5))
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
                "median": _round_int_or_none(percentile(native_values, 0.5)),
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


def _is_excluded_from_dedup(item: TopicRadarItem) -> bool:
    if not is_active_topic_item(item):
        return True
    raw = getattr(item, "raw_metrics", None)
    if isinstance(raw, dict):
        if raw.get("out_of_scope_minor_line") is True:
            return True
        if raw.get("excluded_no_content") is True:
            return True
    return False


def aggregate_deduped_cross_line_volume(
    items: Sequence[TopicRadarItem],
) -> dict[str, Any]:
    """跨品线/跨场景去重声量聚合（按标签×平台×国家取最高主声量，严禁跨平台混加）。"""
    eligible_count = 0
    excluded_count = 0
    deduped: dict[tuple[str, str, str], int] = {}

    for item in items:
        if _is_excluded_from_dedup(item):
            excluded_count += 1
            continue
        eligible_count += 1
        norm_kw = (
            unicodedata.normalize("NFC", str(getattr(item, "keyword", "") or ""))
            .lstrip("#")
            .strip()
            .lower()
        )
        platform = str(getattr(item, "platform", "") or "").strip().lower()
        country = _item_country(item)
        volume = max(0, int(getattr(item, "primary_volume", 0) or 0))
        triple = (norm_kw, platform, country)
        if triple not in deduped or volume > deduped[triple]:
            deduped[triple] = volume

    by_platform: dict[str, dict[str, Any]] = {}
    for plat in ("instagram", "tiktok", "youtube"):
        plat_vols = [vol for (_kw, p, _country), vol in deduped.items() if p == plat]
        by_platform[plat] = {
            "platform": plat,
            "stat_caliber": platform_default_stat_caliber(plat),
            "unique_tag_count": len(plat_vols),
            "deduped_primary_volume_sum": sum(plat_vols),
        }

    unique_count = len(deduped)
    return {
        "deduped_total_unique_tuples": unique_count,
        "raw_item_count": eligible_count,
        "excluded_item_count": excluded_count,
        "duplicate_rows_collapsed": eligible_count - unique_count,
        "by_platform": by_platform,
        "no_cross_line_double_count": True,
        "note": (
            "同一标签跨品线或跨场景复用时，仅按（标签、平台、国家）去重保留最高主声量，"
            "不重复累加；各平台统计口径不同，严禁跨平台相加。"
        ),
    }


def _build_product_line_aggregation(items: list[TopicRadarItem]) -> dict[str, Any]:
    deduped = aggregate_deduped_cross_line_volume(items)
    return {
        "counts": deduped["deduped_total_unique_tuples"],
        "raw_counts": len(items),
        "deduped_cross_line_volume": deduped,
    }


def _build_v5_breakdowns(
    items: list[TopicRadarItem],
) -> tuple[dict[str, int], dict[str, int], dict[str, int]]:
    by_discovery_track: dict[str, int] = {track: 0 for track in DISCOVERY_TRACKS}
    by_scene_tag: dict[str, int] = {"Working Moms": 0}
    by_sub_category_v5: dict[str, int] = {
        category: 0 for category in STANDARD_SUBCATEGORIES_V5
    }
    valid_v5_set = frozenset(STANDARD_SUBCATEGORIES_V5)

    for item in items:
        track = (getattr(item, "discovery_track", None) or "business_seed").strip()
        if not track:
            track = "business_seed"
        by_discovery_track[track] = by_discovery_track.get(track, 0) + 1

        raw_scene = getattr(item, "scene_tag", None)
        if isinstance(raw_scene, str):
            scene = raw_scene.strip()
            if scene:
                by_scene_tag[scene] = by_scene_tag.get(scene, 0) + 1

        matched_subs: set[str] = set()
        for raw_cat in getattr(item, "applicable_categories", None) or []:
            if not isinstance(raw_cat, str):
                continue
            canonical = normalize_sub_category(raw_cat, getattr(item, "product_line", None))
            if canonical in valid_v5_set:
                matched_subs.add(canonical)
        if not matched_subs:
            raw_sub = getattr(item, "sub_scenario", None)
            if isinstance(raw_sub, str) and raw_sub.strip():
                canonical = normalize_sub_category(
                    raw_sub, getattr(item, "product_line", None)
                )
                if canonical in valid_v5_set:
                    matched_subs.add(canonical)
        for sub in matched_subs:
            by_sub_category_v5[sub] += 1

    return by_discovery_track, by_scene_tag, by_sub_category_v5


def _item_has_working_moms(item: TopicRadarItem) -> bool:
    raw_scene = getattr(item, "scene_tag", None)
    if isinstance(raw_scene, str) and raw_scene.strip().lower() == "working moms":
        return True
    raw_metrics = getattr(item, "raw_metrics", None)
    if isinstance(raw_metrics, dict):
        inferred = raw_metrics.get("inferred_scenes")
        if isinstance(inferred, list) and any(
            str(s).strip().lower() == "working moms" for s in inferred
        ):
            return True
    audiences = getattr(item, "target_audiences", None) or []
    return any(str(a).strip() == "职场妈妈" for a in audiences)


def _build_overview_v5_summary(
    active_items: list[TopicRadarItem],
    *,
    now: datetime,
) -> dict[str, Any]:
    markets = list(STANDARD_COUNTRY_CODES)
    sub_categories_v5 = [
        str(cat["value"])
        for line in PRODUCT_LINE_TREE_V5
        for cat in line["categories"]
    ]
    valid_subs = frozenset(sub_categories_v5)
    buckets: dict[tuple[str, str], list[TopicRadarItem]] = {
        (country, sub): [] for country in markets for sub in sub_categories_v5
    }

    working_moms_active_count = 0
    p0_count = 0
    p1_count = 0
    fresh_24h_count = 0
    manual_count = 0
    fb_manual_count = 0
    sample_post_count = 0
    live_lines: set[str] = set()
    latest_dt: datetime | None = None

    for item in active_items:
        if _item_has_working_moms(item):
            working_moms_active_count += 1
        priority = (item.usage_priority or "").strip()
        if priority == "P0必须使用":
            p0_count += 1
        elif priority == "P1重点推荐":
            p1_count += 1
        if item.platform == "facebook":
            fb_manual_count += 1
        origin = str(item.data_origin or "")
        if origin == "manual_import" or (
            not origin.startswith("live_")
            and (item.source_type or "") in {"manual", "import"}
        ):
            manual_count += 1
        sample_post_count += len(item.sample_posts or [])
        if classify_live_verification_state(item) != "pending_live":
            line = resolve_item_product_line(item)
            if line in _PRODUCT_LINE_SET:
                live_lines.add(line)

        collected_at = getattr(item, "last_collected_at", None)
        if collected_at is not None:
            aware = (
                collected_at
                if collected_at.tzinfo is not None
                else collected_at.replace(tzinfo=UTC)
            )
            if (now - aware).total_seconds() <= 86400:
                fresh_24h_count += 1
            if latest_dt is None or aware > latest_dt:
                latest_dt = aware

        country = _item_country(item)
        matched_subs: set[str] = set()
        for raw_cat in getattr(item, "applicable_categories", None) or []:
            if not isinstance(raw_cat, str):
                continue
            canonical = normalize_sub_category(raw_cat, getattr(item, "product_line", None))
            if canonical in valid_subs:
                matched_subs.add(canonical)
        if not matched_subs:
            raw_sub = getattr(item, "sub_scenario", None)
            if isinstance(raw_sub, str) and raw_sub.strip():
                canonical = normalize_sub_category(raw_sub, getattr(item, "product_line", None))
                if canonical in valid_subs:
                    matched_subs.add(canonical)
        for sub in matched_subs:
            if (country, sub) in buckets:
                buckets[(country, sub)].append(item)

    heatmap_cells: list[dict[str, Any]] = []
    for country in markets:
        for sub in sub_categories_v5:
            bucket = buckets[(country, sub)]
            heat_vals = [
                float(entry.heat_score)
                for entry in bucket
                if float(getattr(entry, "heat_score", 0.0) or 0.0) > 0
            ]
            avg_heat = round(sum(heat_vals) / len(heat_vals), 2) if heat_vals else None
            heatmap_cells.append(
                {
                    "country_code": country,
                    "sub_category": sub,
                    "active_count": len(bucket),
                    "retained_count": sum(1 for entry in bucket if _is_retained_item(entry)),
                    "monitored_count": sum(1 for entry in bucket if _is_monitored_item(entry)),
                    "avg_heat_score": avg_heat,
                    "heat_sample_count": len(heat_vals),
                    "live_count": sum(
                        1
                        for entry in bucket
                        if classify_live_verification_state(entry) != "pending_live"
                    ),
                }
            )

    return {
        "markets": markets,
        "sub_categories_v5": sub_categories_v5,
        "working_moms_active_count": working_moms_active_count,
        "p0_count": p0_count,
        "p1_count": p1_count,
        "fresh_24h_count": fresh_24h_count,
        "manual_count": manual_count,
        "fb_manual_count": fb_manual_count,
        "sample_post_count": sample_post_count,
        "live_line_coverage": len(live_lines),
        "latest_collected_at": latest_dt.isoformat() if latest_dt is not None else None,
        "heatmap_cells": heatmap_cells,
    }


def build_analytics_summary(
    items: list[TopicRadarItem],
    *,
    network_mode: str,
    min_n: int = MATRIX_MIN_N,
    generated_at: datetime | None = None,
    product_line: str | None = None,
) -> dict[str, Any]:
    counts = summarize_workspace_topic_items(items, min_n=min_n)
    active_items = [item for item in items if is_active_topic_item(item)]
    total = counts["active_total"]
    timestamp = generated_at or datetime.now(UTC)
    by_discovery_track, by_scene_tag, by_sub_category_v5 = _build_v5_breakdowns(
        active_items
    )
    summary = {
        "generated_at": timestamp.isoformat(),
        "total": total,
        "min_n": min_n,
        "network_mode": network_mode,
        "product_line": product_line,
        "topic_counts": counts,
        "country_category_matrix": build_country_category_matrix(
            active_items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "product_line_country_matrix": build_product_line_country_matrix(
            active_items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "mc_triage_progress": build_mc_triage_progress(
            active_items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "platform_caliber_breakdown": build_platform_caliber_breakdown(
            active_items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "tag_type_priority_matrix": build_tag_type_priority_matrix(
            active_items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "channel_coverage": build_channel_coverage(
            active_items, total=total, min_n=min_n, network_mode=network_mode
        ),
        "by_discovery_track": by_discovery_track,
        "by_scene_tag": by_scene_tag,
        "by_sub_category_v5": by_sub_category_v5,
        "deduped_cross_line_volume": aggregate_deduped_cross_line_volume(items),
        "overview_v5_summary": _build_overview_v5_summary(active_items, now=timestamp),
    }
    if product_line:
        summary["product_line_aggregation"] = _build_product_line_aggregation(
            active_items
        )
    return summary
