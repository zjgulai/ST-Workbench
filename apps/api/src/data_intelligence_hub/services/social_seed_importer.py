"""社媒原生业务种子词库导入与跨平台泛化服务。

定位说明：
- 替代旧的“以 SEO 关键词为中心”的导入口径，面向社媒原生业务种子词库与跨平台
  （Instagram / YouTube / TikTok）同步泛化；
- 旧 ``/api/topic-radar/seo-keywords/*`` 路由与服务保持原样向后兼容。

核心能力：
1. 多 Sheet ``.xlsx``（遍历全部非空 Sheet，跳过空白或仅含说明的 Sheet）、``.csv``
   （``utf-8-sig`` / ``utf-8`` / ``gb18030``）、TSV/粘贴文本解析；
2. 动态表头探测（扫描每个 Sheet 前 15 行，兼容法国表 Row 7 / 暖奶器 Row 3、
   美国 TK 20 列维度表 Row 1 与统一 v5 CSV Row 1 表头）；
3. 双段品线/品类拆分（调用 ``split_product_line_and_category``），完整保留
   ``家居``、``跨品线`` 等直通业务线与 ``scene_tag``；
4. 分类映射到标准社媒 ``tag_type`` / ``word_type``（``normalize_social_word_category``）；
5. 三平台默认同步泛化（``["instagram", "youtube", "tiktok"]``），即使文件名或表名
   只写了单一平台（如 ``法国 Instagram 标签词``、``INS``、``TK``）；
6. 非母语词条与跨市场变体识别（严格红线：绝不对 ``hashtag`` 或 ``keyword`` 做机器翻译）；
7. 落库前配额估算与 ``commit_social_seeds`` 幂等 upsert（实网模式强制先过
   ``assert_collector_allowed("tikhub_social")`` 门禁）。

零外部网络调用：解析阶段完全在本地内存完成，``defer`` 提交不触发任何采集请求。
"""

from __future__ import annotations

import csv
import io
import re
import unicodedata
import uuid
from dataclasses import dataclass
from datetime import date
from typing import Any, Final

from openpyxl import load_workbook  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.collectors.outbound_policy import assert_collector_allowed
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    PROVIDER_TIKHUB,
    get_daily_usage,
)
from data_intelligence_hub.services.topic_radar_metrics import (
    format_hashtag_display,
    normalize_topic_key,
)
from data_intelligence_hub.topic_radar_constants import (
    AUTO_COLLECT_PLATFORMS,
    CORE_EU_COUNTRY_CODES,
    COUNTRY_CODES,
    COUNTRY_LOCALE_MAP,
    DATA_ORIGIN_LIVE_HYBRID,
    DATA_ORIGIN_LIVE_MONID,
    DATA_ORIGIN_LIVE_TIKHUB,
    DATA_ORIGIN_MANUAL_IMPORT,
    DEFAULT_TOP_N,
    DISCOVERY_TRACKS,
    FRENCH_WORKING_MOMS_EXPERT_SEEDS,
    PASSTHROUGH_BUSINESS_LINES,
    PRODUCT_LINE_PRIORITY_MAP,
    SOURCE_TYPE_IMPORT,
    STAT_CALIBERS,
    SUPPORTED_PLATFORMS,
    USAGE_PRIORITIES,
    derive_compact_hashtag,
    ensure_compact_hashtag,
    infer_working_moms_related_product_lines,
    locale_to_country,
    normalize_country_code,
    normalize_locale,
    normalize_platform,
    normalize_product_line,
    normalize_scene_tag,
    normalize_social_word_category,
    normalize_sub_category,
    normalize_tag_type,
    platform_default_stat_caliber,
    split_product_line_and_category,
    tag_type_to_word_type,
    word_type_to_tag_type,
)

MAX_LIVE_SOCIAL_SEED_BATCH = 10
HEADER_SCAN_LIMIT = 15

# 表头别名 -> 规范内部列名（兼容法国 16 Sheet、美国 TK 20 列、统一 v5 CSV 与通用粘贴文本）。
_SOCIAL_HEADER_ALIASES: dict[str, str] = {
    # 统一 v5 CSV 标准列
    "source_dataset": "source_dataset",
    "source_sheet": "source_sheet",
    "source_market": "source_market",
    "target_markets": "target_markets",
    "target_platforms": "target_platforms",
    "raw_product_line": "raw_product_line",
    "product_line": "product_line",
    "sub_category": "sub_category",
    "scene_tag": "scene_tag",
    "word_category": "word_category",
    "search_keyword": "search_keyword",
    "native_language": "native_language",
    "needs_market_variant": "needs_market_variant",
    "collection_strategy": "collection_strategy",
    "priority_hint": "priority_hint",
    "discovery_track": "discovery_track",
    "source_search_keyword": "source_search_keyword",
    "source_video_count": "source_video_count",
    "reference_market": "reference_market",
    # 品线 / 推荐产品线
    "品线": "raw_product_line",
    "产品线": "raw_product_line",
    "所属品线": "raw_product_line",
    "业务品线": "raw_product_line",
    "品线/品类": "raw_product_line",
    "推荐产品线": "recommended_product_line",
    # 品类 / 细分品类
    "品类": "sub_category",
    "子品类": "sub_category",
    "细分品类": "sub_category",
    "品类细分": "sub_category",
    "category": "sub_category",
    # 词分类
    "分类": "word_category",
    "词分类": "word_category",
    "词类": "word_category",
    "词型": "word_category",
    "标签分类": "word_category",
    "标签类型": "word_category",
    "word_type": "word_category",
    "tag_type": "word_category",
    # 搜索关键词 / 标签 / Hashtag
    "搜索关键词": "search_keyword",
    "搜索词": "search_keyword",
    "核心搜索词": "search_keyword",
    "关键词": "search_keyword",
    "keyword": "search_keyword",
    "keywords": "search_keyword",
    "searchkeyword": "search_keyword",
    "标签": "tag_or_keyword",
    "话题标签": "tag_or_keyword",
    "核心标签": "tag_or_keyword",
    "hashtag": "hashtag",
    "hashtags": "hashtag",
    "tag": "tag_or_keyword",
    # 场景 / 人群阶段
    "场景": "scene_tag",
    "场景标签": "scene_tag",
    "使用场景": "scene_tag",
    "推荐人群阶段": "recommended_audience_stage",
    "人群阶段": "recommended_audience_stage",
    "人群": "recommended_audience_stage",
    "功能/场景细分": "sub_scenario",
    "功能场景细分": "sub_scenario",
    "sub_scenario": "sub_scenario",
    # 市场 / 语言 / 平台
    "市场": "source_market",
    "来源市场": "source_market",
    "国家": "source_market",
    "适用国家": "source_market",
    "国家/地区": "source_market",
    "country": "source_market",
    "country_code": "source_market",
    "参考市场": "reference_market",
    "目标市场": "target_markets",
    "平台": "target_platforms",
    "目标平台": "target_platforms",
    "社媒平台": "target_platforms",
    "platforms": "target_platforms",
    "语种": "native_language",
    "语言": "native_language",
    "原生语种": "native_language",
    "需要市场变体": "needs_market_variant",
    "需市场变体": "needs_market_variant",
    # 策略 / 优先级 / 计数 / 含义
    "含两年回填": "has_2y_backfill",
    "两年回填": "has_2y_backfill",
    "关注优先级": "attention_priority",
    "母婴主榜曾上榜": "ever_ranked_main",
    "优先级": "priority_hint",
    "使用优先级": "priority_hint",
    "usage_priority": "priority_hint",
    "发现轨道": "discovery_track",
    "采集策略": "collection_strategy",
    "来源搜索词": "source_search_keyword",
    "视频数": "source_video_count",
    "视频数量": "source_video_count",
    "关联视频数": "source_video_count",
    "作品数": "source_video_count",
    "2年视频数": "source_video_count",
    "两年视频数": "source_video_count",
    "样本视频数": "source_video_count",
    "含义": "meaning_zh",
    "标签含义": "meaning_zh",
    "中文含义": "meaning_zh",
    "释义": "meaning_zh",
    "meaning_zh": "meaning_zh",
    "英语参考": "english_ref",
    "英语翻译参考": "english_ref",
    "英文参考": "english_ref",
    "english_ref": "english_ref",
    "备注": "notes",
    "说明": "notes",
    # FR INS 量级与 US TK 20 列全量基准指标
    "量级": "source_magnitude",
    "是否有存量视频": "has_existing_videos",
    "平台累计Views": "platform_total_views",
    "平台累计views": "platform_total_views",
    "平台累计Posts": "platform_total_posts",
    "平台累计posts": "platform_total_posts",
    "回填视频数": "backfill_video_count",
    "库内唯一视频数": "unique_video_count",
    "首末采集日": "collect_date_range",
    "广告占比%": "ad_ratio_pct",
    "平均bgm时长秒": "avg_bgm_seconds",
    "商业音乐占比%": "commercial_music_pct",
    "原声占比%": "original_audio_pct",
    "进过每日池": "entered_daily_pool",
    "池内首末日": "pool_date_range",
    "关注状态": "watch_status",
    "广告生态判定": "ad_ecology_label",
}

_CORE_KEYWORD_FIELDS = frozenset({"search_keyword", "tag_or_keyword", "hashtag"})
_CORE_SEED_FIELDS = _CORE_KEYWORD_FIELDS | frozenset(
    {"raw_product_line", "product_line", "recommended_product_line", "word_category"}
)
_EXACT_SINGLE_HEADER_TOKENS = frozenset(
    {
        "搜索关键词",
        "搜索词",
        "关键词",
        "keyword",
        "hashtag",
        "标签",
        "search_keyword",
    }
)

_MARKET_NAME_MAP: dict[str, str] = {
    "法国": "FR",
    "法國": "FR",
    "france": "FR",
    "french": "FR",
    "fr": "FR",
    "美国": "US",
    "美國": "US",
    "us": "US",
    "usa": "US",
    "united states": "US",
    "英国": "UK",
    "英國": "UK",
    "uk": "UK",
    "gb": "UK",
    "united kingdom": "UK",
    "德国": "DE",
    "德國": "DE",
    "de": "DE",
    "deutschland": "DE",
    "germany": "DE",
    "意大利": "IT",
    "義大利": "IT",
    "it": "IT",
    "italy": "IT",
    "西班牙": "ES",
    "es": "ES",
    "spain": "ES",
    "波兰": "PL",
    "波蘭": "PL",
    "pl": "PL",
    "poland": "PL",
    "荷兰": "NL",
    "nl": "NL",
    "netherlands": "NL",
    "全球": "Global",
    "global": "Global",
}

_MARKET_ZH_PATTERNS: tuple[tuple[str, str], ...] = (
    ("法国", "FR"),
    ("法國", "FR"),
    ("美国", "US"),
    ("美國", "US"),
    ("英国", "UK"),
    ("英國", "UK"),
    ("德国", "DE"),
    ("德國", "DE"),
    ("意大利", "IT"),
    ("義大利", "IT"),
    ("西班牙", "ES"),
    ("波兰", "PL"),
    ("波蘭", "PL"),
    ("荷兰", "NL"),
)

_MARKET_ASCII_RE = re.compile(
    r"(?<![a-z])(france|french|usa|us|uk|gb|germany|de|italy|it|spain|es|poland|pl|netherlands|nl|fr)(?![a-z])",
    re.IGNORECASE,
)

_MARKET_DEFAULT_LANG: dict[str, str] = {
    "FR": "fr",
    "US": "en",
    "UK": "en",
    "DE": "de",
    "IT": "it",
    "ES": "es",
    "PL": "pl",
    "NL": "nl",
    "Global": "en",
}

_MARKET_DEFAULT_LOCALE: dict[str, str] = {
    **COUNTRY_LOCALE_MAP,
    "US": "en-US",
}

# 美国 TK 推荐产品线映射（与 Task 1 统一规范对齐）。
_US_TK_PRODUCT_LINE_MAP: tuple[tuple[tuple[str, ...], tuple[str, str, str]], ...] = (
    (("吸奶器/哺乳", "吸奶器", "哺乳"), ("吸奶器(P0)", "吸奶器(P0)", "吸奶器")),
    (("奶瓶喂养/洗杯", "奶瓶喂养", "洗杯", "奶瓶清洗机"), ("喂养(P0)", "喂养(P0)", "奶瓶清洗机")),
    (("睡眠/床品", "床品"), ("家纺与出行(P1)", "家纺与出行(P1)", "家纺与孕产织物")),
    (("孕产",), ("服纺(P1)", "服纺(P1)", "家纺与孕产织物")),
    (("泛母婴/生活", "洗护卫生", "玩具早教"), ("跨品线", "", "")),
)

_US_TK_CORE_LINE_TOKENS: Final[tuple[str, ...]] = (
    "吸奶器/哺乳",
    "吸奶器",
    "哺乳",
    "奶瓶喂养/洗杯",
    "奶瓶喂养",
    "洗杯",
    "奶瓶清洗机",
    "睡眠/床品",
    "床品",
    "孕产",
)

_US_TK_NOISE_TAGS: Final[frozenset[str]] = frozenset(
    {
        "pumpkinheadphotoshoot",
        "pamelapumpkin",
        "babyinapumpkin",
        "pumpkinheads",
        "messageinabottle",
        "bedbug",
        "teenroom",
        "teengiftideas",
    }
)

_US_TK_DIAPER_KEEP_TAGS: Final[frozenset[str]] = frozenset(
    {"diaperpail", "diaperchange", "babydiaper", "babydiapers"}
)

_US_TK_WORKING_MOMS_TAGS: Final[frozenset[str]] = frozenset(
    {
        "workingmom",
        "workingmoms",
        "workingmum",
        "workingmums",
        "workingmama",
        "workingparent",
        "workingparents",
        "backtowork",
        "returntowork",
        "maternityleave",
        "maternityleaveover",
        "postpartumreturn",
        "pumpingatwork",
        "breastfeedingatwork",
        "mompreneur",
    }
)

_US_TK_BRAND_MAIN_TAGS: Final[frozenset[str]] = frozenset(
    {
        "momcozy",
        "momcozylife",
        "momcozyofficial",
        "momcozybaby",
        "momcozyus",
        "momcozyuk",
        "momcozyfr",
        "momcozyde",
        "momcozyes",
        "momcozyit",
        "momcozypl",
    }
)

_US_TK_EXPLICIT_CORE_PRODUCT_TAGS: tuple[tuple[tuple[str, ...], tuple[str, str, str]], ...] = (
    (
        ("breastpump", "wearablepump", "handsfreepump", "breastmassager", "pumping"),
        ("吸奶器(P0)", "吸奶器(P0)", "吸奶器"),
    ),
    (
        (
            "momcozybottlewasher",
            "bottlewasher",
            "bottlesterilizer",
            "bottlesteriliser",
            "bottlewarmer",
            "highchair",
            "milkstorage",
            "breastmilkstorage",
            "milkfreezer",
        ),
        ("喂养(P0)", "喂养(P0)", "奶瓶清洗机"),
    ),
    (
        (
            "babymonitor",
            "whitenoise",
            "soundmachine",
            "nasalaspirator",
            "babythermometer",
            "earthermometer",
        ),
        ("婴幼儿(P0)", "婴幼儿(P0)", "婴儿监视器"),
    ),
    (
        (
            "nursingbra",
            "pumpingbra",
            "maternitybra",
            "bellyband",
            "maternitybelt",
            "pregnancybelt",
            "birthingball",
            "sleepsack",
            "swaddle",
        ),
        ("服纺(P1)", "服纺(P1)", "哺乳内衣"),
    ),
    (
        (
            "nursingpillow",
            "pregnancypillow",
            "maternitypillow",
            "babycarrier",
            "travelstroller",
            "stroller",
            "babybouncer",
            "bouncer",
            "diaperpail",
            "diaperchange",
            "babydiaper",
            "babydiapers",
        ),
        ("家纺与出行(P1)", "家纺与出行(P1)", "婴儿背带"),
    ),
)

_COMPACT_TAG_STRIP_RE = re.compile(r"[\s#_\-\u2010-\u2015.,!?;:'\"()\[\]{}/\\]+")


def _compact_us_tk_tag(value: str) -> str:
    return _COMPACT_TAG_STRIP_RE.sub("", _nfc(value).lower())


def classify_us_tk_scope_gate(
    tag_or_keyword: str,
    raw_product_line: str = "",
) -> dict[str, Any]:
    """US TK 830 行范围门禁：剔除噪音、玩具早教、非尿布洗护及泛娱乐标签。"""
    compact_tag = _compact_us_tk_tag(tag_or_keyword)
    if compact_tag in _US_TK_NOISE_TAGS or "pumpkin" in compact_tag:
        return {
            "scope_status": "out_of_scope_minor_line",
            "out_of_scope_minor_line": True,
            "reason": "noise_tag",
            "override_product_line": None,
            "override_canonical_line": None,
            "override_sub_category": None,
            "override_scene_tag": None,
        }

    parts = [
        part.strip()
        for part in re.split(r"[,，、;]+", _nfc(raw_product_line))
        if part.strip()
    ]
    has_core_line = any(
        any(token in part for token in _US_TK_CORE_LINE_TOKENS) for part in parts
    )
    if has_core_line:
        return {
            "scope_status": "in_scope",
            "out_of_scope_minor_line": False,
            "reason": "core_line",
            "override_product_line": None,
            "override_canonical_line": None,
            "override_sub_category": None,
            "override_scene_tag": None,
        }

    has_toy_edu = any("玩具早教" in part for part in parts)
    if has_toy_edu:
        return {
            "scope_status": "out_of_scope_minor_line",
            "out_of_scope_minor_line": True,
            "reason": "toy_edu_out_of_scope",
            "override_product_line": None,
            "override_canonical_line": None,
            "override_sub_category": None,
            "override_scene_tag": None,
        }

    has_hygiene = any("洗护卫生" in part for part in parts)
    if has_hygiene:
        if compact_tag in _US_TK_DIAPER_KEEP_TAGS:
            return {
                "scope_status": "in_scope",
                "out_of_scope_minor_line": False,
                "reason": "diaper_mapped_home_travel",
                "override_product_line": "家纺与出行(P1)",
                "override_canonical_line": "家纺与出行(P1)",
                "override_sub_category": "尿布桶与换尿布",
                "override_scene_tag": None,
            }
        return {
            "scope_status": "out_of_scope_minor_line",
            "out_of_scope_minor_line": True,
            "reason": "hygiene_non_diaper_out_of_scope",
            "override_product_line": None,
            "override_canonical_line": None,
            "override_sub_category": None,
            "override_scene_tag": None,
        }

    # 泛母婴/生活（或未标注品线的 US TK 行）：仅保留职场妈妈、5 大核心品线产品词与主品牌词。
    if compact_tag in _US_TK_WORKING_MOMS_TAGS or any(
        token in compact_tag for token in ("workingmom", "workingmum", "maternityleave")
    ):
        return {
            "scope_status": "in_scope",
            "out_of_scope_minor_line": False,
            "reason": "working_moms_explicit",
            "override_product_line": "跨品线",
            "override_canonical_line": "",
            "override_sub_category": "",
            "override_scene_tag": "Working Moms",
        }

    for tokens, (line, canonical, sub_cat) in _US_TK_EXPLICIT_CORE_PRODUCT_TAGS:
        if any(token in compact_tag for token in tokens):
            resolved_sub = (
                "尿布桶与换尿布"
                if compact_tag in _US_TK_DIAPER_KEEP_TAGS
                else (
                    "奶瓶清洗机"
                    if "bottlewasher" in compact_tag
                    else (
                        "婴儿背带"
                        if "babycarrier" in compact_tag
                        else (
                            "孕妇枕"
                            if "pillow" in compact_tag
                            else sub_cat
                        )
                    )
                )
            )
            return {
                "scope_status": "in_scope",
                "out_of_scope_minor_line": False,
                "reason": "explicit_core_product_tag",
                "override_product_line": line,
                "override_canonical_line": canonical,
                "override_sub_category": resolved_sub,
                "override_scene_tag": None,
            }

    if compact_tag in _US_TK_BRAND_MAIN_TAGS:
        return {
            "scope_status": "in_scope",
            "out_of_scope_minor_line": False,
            "reason": "brand_main_tag",
            "override_product_line": None,
            "override_canonical_line": None,
            "override_sub_category": None,
            "override_scene_tag": None,
        }

    return {
        "scope_status": "out_of_scope_minor_line",
        "out_of_scope_minor_line": True,
        "reason": "generic_life_out_of_scope",
        "override_product_line": None,
        "override_canonical_line": None,
        "override_sub_category": None,
        "override_scene_tag": None,
    }


def build_french_working_moms_expert_seeds() -> list[dict[str, Any]]:
    """返回 12 条法国职场妈妈专家补充种子候选（供实网共现扩词与复核）。"""
    seeds: list[dict[str, Any]] = []
    for term in FRENCH_WORKING_MOMS_EXPERT_SEEDS:
        compact = derive_compact_hashtag(term)
        seeds.append(
            {
                "country_code": "FR",
                "locale": "fr-FR",
                "product_line": "跨品线",
                "scene_tag": "Working Moms",
                "hashtag": compact,
                "search_keyword": term,
                "source_search_keyword": term,
                "keyword": compact,
                "target_platforms": ["instagram", "youtube", "tiktok"],
                "usage_priority": "P1重点推荐",
                "priority_hint": "P1",
                "raw_metrics": {
                    "is_working_moms_expert_supplement": True,
                    "increment_source": "三平台共现新发现",
                    "local_validation_status": "实网共现待业务复核",
                    "related_product_lines": infer_working_moms_related_product_lines(term),
                },
            }
        )
    return seeds

_FRENCH_DIACRITIC_RE = re.compile(r"[àâäæçéèêëîïôœùûüÿ]", re.IGNORECASE)
_SPANISH_DIACRITIC_RE = re.compile(r"[ñáéíóúü¿¡]", re.IGNORECASE)
_CAMEL_BOUNDARY_RE = re.compile(r"([a-z])([A-Z])")
_TOKEN_SPLIT_RE = re.compile(r"[\s#_\-/'\"(),.;:!?\[\]{}+]+")

_ENGLISH_MARKERS = frozenset(
    {
        "working",
        "mom",
        "moms",
        "mum",
        "mums",
        "mompreneur",
        "momlife",
        "motherhood",
        "breastfeeding",
        "breastpump",
        "breast",
        "pump",
        "pumping",
        "milk",
        "baby",
        "babies",
        "newborn",
        "postpartum",
        "toddler",
        "infant",
        "stroller",
        "carrier",
        "nursery",
        "sleep",
        "bottle",
        "warmer",
        "sterilizer",
        "steriliser",
        "monitor",
        "white",
        "noise",
        "handsfree",
        "hands",
        "free",
        "wearable",
        "nursing",
        "maternity",
        "pregnancy",
        "pregnant",
        "life",
        "tips",
        "hacks",
        "hack",
        "musthave",
        "must",
        "have",
        "essentials",
        "routine",
        "work",
        "back",
        "daycare",
        "mama",
        "parenting",
        "parent",
        "parents",
        "family",
        "feeding",
        "diaper",
        "bouncer",
        "chair",
        "thermometer",
        "nasal",
        "aspirator",
        "bra",
        "pillow",
        "review",
        "unboxing",
        "haul",
        "guide",
        "gear",
        "kids",
        "formula",
        "weaning",
        "nap",
        "bedtime",
        "night",
        "travel",
        "bag",
        "prep",
        "hospital",
        "at",
        "the",
        "for",
        "with",
        "and",
    }
)

_FRENCH_MARKERS = frozenset(
    {
        "bebe",
        "bébé",
        "bebes",
        "bébés",
        "maman",
        "mamans",
        "allaitement",
        "allaiter",
        "allaitante",
        "tire",
        "tirelait",
        "lait",
        "biberon",
        "biberons",
        "chauffe",
        "poussette",
        "porte",
        "grossesse",
        "naissance",
        "maternite",
        "maternité",
        "couche",
        "couches",
        "table",
        "langer",
        "chaise",
        "haute",
        "transat",
        "bruit",
        "blanc",
        "mouche",
        "thermometre",
        "thermomètre",
        "gigoteuse",
        "lange",
        "langes",
        "soutien",
        "gorge",
        "femme",
        "travail",
        "maison",
        "nuit",
        "sommeil",
        "jeune",
        "futur",
        "future",
        "nouveau",
        "puericulture",
        "puériculture",
        "conseil",
        "conseils",
        "astuce",
        "astuces",
        "avis",
        "pour",
        "avec",
        "dans",
        "sans",
        "des",
        "les",
        "une",
        "sur",
        "mon",
        "ma",
        "mes",
        "vie",
        "pratique",
        "sac",
        "soin",
        "douceur",
        "confort",
        "repas",
        "diversification",
        "enfant",
        "enfants",
        "fille",
        "garcon",
        "garçon",
        "papa",
        "famille",
        "accouchement",
        "enceinte",
        "chambre",
        "lit",
        "berceau",
        "eveil",
        "éveil",
        "doudou",
        "tetine",
        "tétine",
        "tetee",
        "tétée",
        "sevrage",
        "bain",
        "jouet",
        "balancelle",
        "poubelle",
        "sterilisateur",
        "stérilisateur",
        "ecoute",
        "écoute",
        "surveillance",
        "veilleuse",
        "nez",
        "congelation",
        "congélation",
        "conservation",
        "stockage",
        "poche",
        "poches",
        "vaisselle",
        "nettoyage",
        "lave",
        "lavage",
        "coussin",
        "echarpe",
        "écharpe",
        "physiologique",
        "bandeau",
        "ceinture",
        "brassiere",
        "brassière",
        "sortie",
        "promenade",
        "voyage",
        "voiture",
        "siege",
        "siège",
        "au",
        "du",
        "de",
        "la",
        "le",
        "et",
        "en",
        "chez",
        "comment",
        "meilleur",
        "meilleure",
        "comparatif",
        "france",
        "francais",
        "français",
    }
)

_EXPLICIT_EN_PHRASES = (
    "working mom",
    "working moms",
    "working mum",
    "working mums",
    "workingmom",
    "workingmoms",
    "workingmum",
    "mompreneur",
    "breastfeeding at work",
    "back to work",
)

_SPANISH_MARKERS = frozenset(
    {
        "lactancia",
        "sacaleches",
        "bebe",
        "bebé",
        "embarazo",
        "maternidad",
        "mamas",
        "mamás",
        "biberon",
        "biberón",
        "crianza",
        "pañales",
    }
)

_TRUTHY_VALUES = frozenset({"true", "1", "yes", "y", "是", "对", "需要"})
_PRIORITY_HINT_MAP = {
    "P0": "P0必须使用",
    "P1": "P1重点推荐",
    "P2": "P2灵活选用",
    "P3": "P3观察研究",
}


@dataclass(frozen=True)
class SocialSeedCommitOutcome:
    items_created: int
    items_updated: int
    items_skipped: int
    runs: tuple[Any, ...]
    collect_mode: str
    live_batch_capped: bool
    max_live_batch_limit: int = MAX_LIVE_SOCIAL_SEED_BATCH


def _nfc(value: Any) -> str:
    if value is None:
        return ""
    return unicodedata.normalize("NFC", str(value)).strip()


def _normalize_social_header(value: Any) -> str:
    text = _nfc(value)
    if not text:
        return ""
    compact = re.sub(r"[\s\u3000\n\r]+", "", text)
    compact_lower = compact.lower()
    if compact in _SOCIAL_HEADER_ALIASES:
        return _SOCIAL_HEADER_ALIASES[compact]
    if compact_lower in _SOCIAL_HEADER_ALIASES:
        return _SOCIAL_HEADER_ALIASES[compact_lower]
    return ""


def _detect_header_row(
    rows: list[list[str]],
    *,
    max_scan: int = HEADER_SCAN_LIMIT,
) -> tuple[int | None, dict[int, str], list[str]]:
    """在前 15 行内动态探测真实表头行，跳过顶部标题横幅与说明注释行。"""
    best_idx: int | None = None
    best_score = -1
    best_map: dict[int, str] = {}
    best_headers: list[str] = []

    scan_end = min(len(rows), max_scan)
    for idx in range(scan_end):
        row = rows[idx]
        if not row or all(not _nfc(cell) for cell in row):
            continue
        non_empty = [_nfc(cell) for cell in row if _nfc(cell)]
        field_map: dict[int, str] = {}
        seen_fields: set[str] = set()
        long_cells = 0
        for col_idx, cell in enumerate(row):
            cleaned = _nfc(cell)
            if not cleaned:
                continue
            if len(cleaned) > 30:
                long_cells += 1
            mapped = _normalize_social_header(cleaned)
            if mapped:
                field_map[col_idx] = mapped
                seen_fields.add(mapped)

        if not seen_fields:
            continue
        if len(seen_fields) == 1:
            only_cell = non_empty[0].lower() if len(non_empty) == 1 else ""
            if only_cell not in _EXACT_SINGLE_HEADER_TOKENS or len(only_cell) > 20:
                continue
        elif not (seen_fields & _CORE_SEED_FIELDS):
            continue

        score = len(seen_fields) * 10
        if seen_fields & _CORE_KEYWORD_FIELDS:
            score += 5
        if seen_fields & {
            "raw_product_line",
            "product_line",
            "recommended_product_line",
            "word_category",
        }:
            score += 3
        if len(non_empty) >= 3:
            score += 2
        score -= long_cells * 4

        if score > best_score:
            best_score = score
            best_idx = idx
            best_map = field_map
            best_headers = [_nfc(cell) for cell in row]

    return best_idx, best_map, best_headers


def _normalize_market_code(raw: str | None) -> str | None:
    if not raw:
        return None
    cleaned = _nfc(raw)
    if not cleaned:
        return None
    lowered = cleaned.lower()
    if lowered in _MARKET_NAME_MAP:
        return _MARKET_NAME_MAP[lowered]
    upper = cleaned.upper()
    if upper == "US":
        return "US"
    try:
        return normalize_country_code(cleaned)
    except ValueError:
        return None


def _detect_market(
    *,
    explicit_market: str | None = None,
    row_market: str | None = None,
    filename: str | None = None,
    sheet_name: str | None = None,
    target_markets: list[str] | None = None,
) -> str:
    for candidate in (explicit_market, row_market):
        normalized = _normalize_market_code(candidate)
        if normalized:
            return normalized
    for hint in (sheet_name, filename):
        if not hint:
            continue
        text = _nfc(hint)
        for zh_token, code in _MARKET_ZH_PATTERNS:
            if zh_token in text:
                return code
        ascii_match = _MARKET_ASCII_RE.search(text)
        if ascii_match:
            token = ascii_match.group(1).lower()
            mapped = _MARKET_NAME_MAP.get(token)
            if mapped:
                return mapped
    if target_markets and len(target_markets) == 1:
        single = _normalize_market_code(target_markets[0])
        if single:
            return single
    return "FR"


def _parse_market_list(raw: Any) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, list):
        items = [str(item) for item in raw]
    else:
        text = _nfc(raw)
        if not text:
            return []
        items = re.split(r"[|,，、;\s]+", text)
    markets: list[str] = []
    for item in items:
        code = _normalize_market_code(item)
        if code and code not in markets:
            markets.append(code)
    return markets


def _normalize_platform_list(platforms: list[str] | str | None) -> list[str]:
    """三平台默认同步泛化：缺省一律返回 instagram / youtube / tiktok。"""
    if not platforms:
        return list(AUTO_COLLECT_PLATFORMS)
    raw_items = (
        re.split(r"[|,，、;\s]+", _nfc(platforms))
        if isinstance(platforms, str)
        else [str(item) for item in platforms]
    )
    cleaned: list[str] = []
    for item in raw_items:
        token = _nfc(item)
        if not token:
            continue
        try:
            canonical = normalize_platform(token)
        except ValueError:
            continue
        if canonical not in cleaned:
            cleaned.append(canonical)
    return cleaned or list(AUTO_COLLECT_PLATFORMS)


def _tokenize_phrase(text: str) -> list[str]:
    expanded = _CAMEL_BOUNDARY_RE.sub(r"\1 \2", text)
    return [tok.lower() for tok in _TOKEN_SPLIT_RE.split(expanded) if tok]


def _detect_language_and_variant(
    keyword: str,
    *,
    source_market: str,
    target_markets: list[str],
    explicit_language: str | None = None,
    explicit_variant: str | None = None,
    explicit_reference_market: str | None = None,
) -> tuple[str, bool, str | None]:
    """识别原生语种与市场变体需求；绝不改写或翻译词条文本。"""
    cleaned = _nfc(keyword)
    lowered = cleaned.lower()
    tokens = _tokenize_phrase(cleaned)

    native_language = _nfc(explicit_language).lower() if explicit_language else ""
    if not native_language:
        if source_market == "FR":
            has_fr_diacritic = bool(_FRENCH_DIACRITIC_RE.search(cleaned))
            fr_hits = sum(1 for tok in tokens if tok in _FRENCH_MARKERS)
            en_hits = sum(1 for tok in tokens if tok in _ENGLISH_MARKERS)
            is_explicit_en = any(phrase in lowered for phrase in _EXPLICIT_EN_PHRASES)
            if is_explicit_en and not has_fr_diacritic:
                native_language = "en"
            elif has_fr_diacritic or (fr_hits > 0 and fr_hits >= en_hits):
                native_language = "fr"
            elif en_hits > 0 and fr_hits == 0:
                native_language = "en"
            elif cleaned.isascii() and re.search(r"[a-zA-Z]{2,}", cleaned) and fr_hits == 0:
                # 无任何法语特征词与变音符的纯英文短语在法国市场视为外来英文词。
                native_language = "en" if len(tokens) >= 2 and en_hits > 0 else "fr"
            else:
                native_language = "fr"
        elif source_market == "US":
            if _SPANISH_DIACRITIC_RE.search(cleaned) or any(
                tok in _SPANISH_MARKERS for tok in tokens
            ):
                native_language = "es"
            else:
                native_language = "en"
        else:
            native_language = _MARKET_DEFAULT_LANG.get(source_market, "en")

    reference_market = _normalize_market_code(explicit_reference_market)
    targets_eu = any(market in CORE_EU_COUNTRY_CODES for market in target_markets)
    if (source_market == "US" or reference_market == "US") and targets_eu:
        reference_market = "US"

    needs_variant = _nfc(explicit_variant).lower() in _TRUTHY_VALUES
    if source_market == "FR" and native_language == "en":
        needs_variant = True
    if reference_market == "US" and targets_eu:
        needs_variant = True

    return native_language, needs_variant, reference_market


def _infer_scene_tag(
    *,
    explicit_scene: str | None = None,
    inferred_from_line: str | None = None,
    sheet_name: str | None = None,
    raw_product_line: str | None = None,
    keyword: str = "",
) -> str | None:
    compact_kw = _compact_us_tk_tag(keyword)
    if compact_kw and (
        compact_kw in _US_TK_WORKING_MOMS_TAGS
        or any(
            token in compact_kw
            for token in (
                "workingmom",
                "workingmum",
                "backtowork",
                "returntowork",
                "maternityleave",
                "pumpingatwork",
                "breastfeedingatwork",
                "allaitementautravail",
                "mompreneur",
            )
        )
    ):
        return "Working Moms"
    if explicit_scene:
        normalized = normalize_scene_tag(explicit_scene)
        if normalized:
            return normalized
    if inferred_from_line:
        normalized = normalize_scene_tag(inferred_from_line)
        if normalized:
            return normalized
    combined_check = " ".join(
        part for part in (sheet_name, raw_product_line, keyword) if part
    ).lower()
    if any(
        marker in combined_check
        for marker in (
            "working mom",
            "working moms",
            "working mum",
            "working mums",
            "workingmom",
            "workingmum",
            "职场妈妈",
            "mompreneur",
            "back to work",
            "backtowork",
            "return to work",
            "returntowork",
            "maternity leave",
            "maternityleave",
            "maternityleaveover",
            "pumping at work",
            "pumpingatwork",
            "breastfeeding at work",
            "breastfeedingatwork",
            "allaitement au travail",
        )
    ):
        return "Working Moms"
    for candidate in (sheet_name, explicit_scene):
        if candidate:
            normalized = normalize_scene_tag(candidate)
            if normalized:
                return normalized
    if explicit_scene and _nfc(explicit_scene):
        return _nfc(explicit_scene)[:120]
    return None


def _map_us_tk_product_line(raw_value: str) -> tuple[str, str, str]:
    cleaned = _nfc(raw_value)
    if not cleaned:
        return ("跨品线", "", "")
    parts = [part.strip() for part in re.split(r"[,，、;]+", cleaned) if part.strip()]
    fallback_cross = False
    for part in parts:
        for tokens, mapped in _US_TK_PRODUCT_LINE_MAP:
            if any(token in part for token in tokens):
                if mapped[0] == "跨品线":
                    fallback_cross = True
                else:
                    return mapped
    if fallback_cross:
        return ("跨品线", "", "")
    preserved, matrix_line, sub_cat, _ = split_product_line_and_category(cleaned)
    return (preserved, matrix_line, sub_cat)


def _parse_int_safe(raw: Any) -> int:
    if raw is None or isinstance(raw, bool):
        return 0
    if isinstance(raw, (int, float)):
        return max(0, int(raw))
    text = _nfc(raw).replace(",", "")
    if not text:
        return 0
    try:
        return max(0, int(float(text)))
    except ValueError:
        return 0


def _parse_float_safe(raw: Any) -> float | None:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        return round(float(raw), 4)
    text = _nfc(raw).replace(",", "").replace("%", "")
    if not text:
        return None
    try:
        return round(float(text), 4)
    except ValueError:
        return None


_MAGNITUDE_NUM_RE = re.compile(
    r"(\d+(?:[.,\s\u00a0\u202f]\d+)*)\s*([kmb]|万|亿)?",
    re.IGNORECASE,
)
_MAGNITUDE_NOTE_RE = re.compile(r"[（(]([^）)]+)[）)]")
_MAGNITUDE_MULT: dict[str, float] = {
    "k": 1_000.0,
    "m": 1_000_000.0,
    "b": 1_000_000_000.0,
    "万": 10_000.0,
    "亿": 100_000_000.0,
}


def _parse_magnitude_text(raw: str) -> tuple[int, str | None]:
    """解析 FR INS ``量级`` 文本（如 ``~200K（原表历史参考）``、``342,620 帖（第三方）``）。"""
    text = _nfc(raw)
    if not text:
        return 0, None
    match = _MAGNITUDE_NUM_RE.search(text)
    volume = 0
    if match is not None:
        num_str = (
            match.group(1)
            .replace(",", "")
            .replace(" ", "")
            .replace("\u00a0", "")
            .replace("\u202f", "")
        )
        suffix = (match.group(2) or "").lower()
        try:
            value = float(num_str) * _MAGNITUDE_MULT.get(suffix, 1.0)
            volume = max(0, int(round(value)))
        except ValueError:
            volume = 0
    note_match = _MAGNITUDE_NOTE_RE.search(text)
    note_label = note_match.group(1).strip() if note_match else ""
    caliber_note = f"FR来源量级：{text}" if note_label or volume > 0 else text
    return volume, caliber_note[:500]


def _split_text_rows(text: str, warnings: list[str]) -> list[list[str]]:
    lines = [line for line in text.splitlines() if line.strip()]
    if not lines:
        return []
    sample = "\n".join(lines[:10])
    counts = {"\t": sample.count("\t"), ",": sample.count(","), ";": sample.count(";")}
    delimiter = max(counts, key=lambda key: counts[key])
    if counts[delimiter] == 0:
        warnings.append("粘贴内容未检测到制表符或逗号分隔符，按单列解析")
        delimiter = "\t"
    return [list(row) for row in csv.reader(io.StringIO(text), delimiter=delimiter)]


def _decode_csv_bytes(file_content: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return file_content.decode(encoding)
        except UnicodeDecodeError:
            continue
    return file_content.decode("utf-8", errors="replace")


def _extract_sheets(
    *,
    raw_text: str | None,
    file_content: bytes | None,
    filename: str | None,
    warnings: list[str],
) -> tuple[str, list[tuple[str, list[list[str]]]]]:
    if file_content:
        lowered = (filename or "").lower()
        if lowered.endswith(".xlsx") or file_content.startswith(b"PK\x03\x04"):
            workbook = load_workbook(
                io.BytesIO(file_content), data_only=True, read_only=True
            )
            try:
                sheets: list[tuple[str, list[list[str]]]] = []
                for name in workbook.sheetnames:
                    sheet = workbook[name]
                    sheet_rows = [
                        [_nfc(cell) for cell in row]
                        for row in sheet.iter_rows(values_only=True)
                    ]
                    sheets.append((name, sheet_rows))
                return "xlsx", sheets
            finally:
                workbook.close()
        text = _decode_csv_bytes(file_content)
        return "csv", [(filename or "csv", _split_text_rows(text, warnings))]
    if raw_text:
        return "text", [("raw_text", _split_text_rows(raw_text, warnings))]
    return "text", []


def _resolve_priority(
    *,
    explicit_priority: str | None,
    attention_priority: str | None,
    ever_ranked_main: str | None,
    preserved_line: str,
    canonical_line: str,
) -> tuple[str, str]:
    attn = _nfc(attention_priority).upper()
    if attn == "T1":
        return "P0必须使用", "P0"
    if attn == "T2" or _nfc(ever_ranked_main) in _TRUTHY_VALUES:
        return "P1重点推荐", "P1"

    hint_raw = _nfc(explicit_priority)
    if hint_raw in USAGE_PRIORITIES:
        short = hint_raw[:2] if hint_raw[:2] in _PRIORITY_HINT_MAP else "P2"
        return hint_raw, short
    hint_upper = hint_raw.upper()
    if hint_upper in _PRIORITY_HINT_MAP:
        return _PRIORITY_HINT_MAP[hint_upper], hint_upper

    if canonical_line in PRODUCT_LINE_PRIORITY_MAP:
        mapped = PRODUCT_LINE_PRIORITY_MAP[canonical_line]
        return mapped, mapped[:2]
    if preserved_line == "家居":
        return "P1重点推荐", "P1"
    return "P2灵活选用", "P2"


def _resolve_discovery_track(
    *,
    has_2y_backfill: str | None,
    explicit_track: str | None,
    explicit_strategy: str | None,
    source_market: str,
    reference_market: str | None,
    target_markets: list[str],
) -> tuple[str, str]:
    if _nfc(has_2y_backfill) in _TRUTHY_VALUES:
        return "tk_category_2y_top_videos", "tk_category_2y_top_videos"
    raw_track = _nfc(explicit_track)
    raw_strategy = _nfc(explicit_strategy)
    if raw_track in DISCOVERY_TRACKS:
        return raw_track, raw_strategy or raw_track
    if raw_strategy in DISCOVERY_TRACKS:
        return raw_strategy, raw_strategy
    if raw_strategy == "three_platform_keyword_cooccurrence":
        return "business_seed", raw_strategy
    if (
        (source_market == "US" or reference_market == "US")
        and any(market in CORE_EU_COUNTRY_CODES for market in target_markets)
    ):
        return "cross_market_variant", raw_strategy or "cross_market_variant"
    return "business_seed", raw_strategy or "three_platform_keyword_cooccurrence"


_SINGLE_SOURCE_PLATFORM_PATTERNS: Final[tuple[tuple[str, re.Pattern[str]], ...]] = (
    ("instagram", re.compile(r"instagram|(?<![a-z0-9])ins(?![a-z0-9])", re.IGNORECASE)),
    ("youtube", re.compile(r"youtube|(?<![a-z0-9])yt(?![a-z0-9])", re.IGNORECASE)),
    ("tiktok", re.compile(r"tiktok|(?<![a-z0-9])(?:tk|tt)(?![a-z0-9])", re.IGNORECASE)),
)


def _infer_single_source_platform(
    *,
    explicit_source_platform: str | None = None,
    filename: str | None = None,
    source_dataset: str | None = None,
    sheet_name: str | None = None,
    is_us_tk_sheet: bool = False,
) -> str | None:
    if explicit_source_platform:
        try:
            normalized = normalize_platform(explicit_source_platform)
        except ValueError:
            normalized = ""
        if normalized in AUTO_COLLECT_PLATFORMS:
            return normalized
    if is_us_tk_sheet:
        return "tiktok"
    combined = " ".join(part for part in (filename, source_dataset, sheet_name) if part)
    if not combined:
        return None
    hits = [plat for plat, pattern in _SINGLE_SOURCE_PLATFORM_PATTERNS if pattern.search(combined)]
    if len(hits) == 1:
        return hits[0]
    return None


def _parse_sheet_rows(
    *,
    sheet_name: str,
    rows: list[list[str]],
    source_dataset: str,
    filename: str | None,
    explicit_source_market: str | None,
    explicit_target_markets: list[str] | None,
    default_platforms: list[str],
    explicit_source_platform: str | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any], list[str]]:
    warnings: list[str] = []
    non_empty_rows = [row for row in rows if row and any(_nfc(cell) for cell in row)]
    if not non_empty_rows:
        return (
            [],
            {
                "sheet_name": sheet_name,
                "detected_header_row": None,
                "detected_headers": [],
                "total_rows": 0,
                "parsed_count": 0,
                "skipped_count": 0,
                "skipped": True,
                "skip_reason": "empty_sheet",
            },
            warnings,
        )

    header_idx, header_map, detected_headers = _detect_header_row(rows)
    if header_idx is None or not header_map:
        return (
            [],
            {
                "sheet_name": sheet_name,
                "detected_header_row": None,
                "detected_headers": [],
                "total_rows": len(non_empty_rows),
                "parsed_count": 0,
                "skipped_count": len(non_empty_rows),
                "skipped": True,
                "skip_reason": "no_header_row",
            },
            [f"Sheet「{sheet_name}」前 {HEADER_SCAN_LIMIT} 行未识别到有效表头，已跳过"],
        )

    col_lookup: dict[str, int] = {}
    for col_idx, field in header_map.items():
        col_lookup.setdefault(field, col_idx)

    def get_cell(row_values: list[str], field: str) -> str:
        col_idx = col_lookup.get(field)
        if col_idx is None or col_idx >= len(row_values):
            return ""
        return _nfc(row_values[col_idx])

    is_us_tk_sheet = bool(
        {
            "recommended_product_line",
            "has_2y_backfill",
            "attention_priority",
            "ever_ranked_main",
            "platform_total_views",
            "platform_total_posts",
            "backfill_video_count",
        }
        & set(col_lookup.keys())
    )
    sheet_market = _detect_market(
        explicit_market=explicit_source_market,
        row_market="US" if is_us_tk_sheet else None,
        filename=filename,
        sheet_name=sheet_name,
        target_markets=explicit_target_markets,
    )

    candidates: list[dict[str, Any]] = []
    data_rows = rows[header_idx + 1 :]
    total_data_rows = 0
    skipped_rows = 0

    for row in data_rows:
        if not row or all(not _nfc(cell) for cell in row):
            continue
        total_data_rows += 1

        raw_search_kw = get_cell(row, "search_keyword")
        raw_tag = get_cell(row, "tag_or_keyword")
        raw_hashtag = get_cell(row, "hashtag")
        native_keyword = raw_search_kw or raw_tag or raw_hashtag
        if not native_keyword:
            skipped_rows += 1
            continue

        # 严格红线：绝不翻译或改写原生词条文本，仅做 NFC 归一化与紧凑 Hashtag 派生。
        compact_hashtag = ensure_compact_hashtag(raw_hashtag or raw_tag or native_keyword)
        if not compact_hashtag or compact_hashtag == "#":
            skipped_rows += 1
            continue

        row_source_sheet = get_cell(row, "source_sheet") or sheet_name
        row_dataset = get_cell(row, "source_dataset") or source_dataset
        row_market = _detect_market(
            explicit_market=explicit_source_market,
            row_market=get_cell(row, "source_market") or ("US" if is_us_tk_sheet else None),
            filename=filename,
            sheet_name=row_source_sheet,
            target_markets=explicit_target_markets,
        )
        if not get_cell(row, "source_market") and not explicit_source_market and not is_us_tk_sheet:
            row_market = sheet_market

        parsed_targets = _parse_market_list(get_cell(row, "target_markets"))
        if explicit_target_markets:
            row_targets = list(explicit_target_markets)
        elif parsed_targets:
            row_targets = parsed_targets
        elif row_market == "US":
            row_targets = list(CORE_EU_COUNTRY_CODES)
        else:
            row_targets = [row_market]

        raw_platforms_cell = get_cell(row, "target_platforms")
        row_platforms = (
            _normalize_platform_list(raw_platforms_cell)
            if raw_platforms_cell
            else list(default_platforms)
        )

        # 品线/品类拆分与保留
        raw_line_cell = get_cell(row, "raw_product_line") or get_cell(
            row, "recommended_product_line"
        )
        explicit_line_cell = get_cell(row, "product_line")
        explicit_sub_cell = get_cell(row, "sub_category")

        inferred_scene: str | None = None
        if is_us_tk_sheet and get_cell(row, "recommended_product_line"):
            preserved_line, canonical_line, sub_cat = _map_us_tk_product_line(
                get_cell(row, "recommended_product_line")
            )
            raw_line_out = get_cell(row, "recommended_product_line")
        elif explicit_line_cell:
            raw_line_out = raw_line_cell or explicit_line_cell
            preserved_line = explicit_line_cell
            if explicit_line_cell == "跨品线":
                canonical_line = ""
                sub_cat = normalize_sub_category(explicit_sub_cell) if explicit_sub_cell else ""
            elif explicit_line_cell == "家居":
                canonical_line = "家纺与出行(P1)"
                if explicit_sub_cell:
                    sub_cat = normalize_sub_category(explicit_sub_cell)
                else:
                    _, _, sub_cat, inferred_scene = split_product_line_and_category(
                        raw_line_out, row_source_sheet
                    )
            else:
                _, split_matrix, split_sub, inferred_scene = split_product_line_and_category(
                    explicit_line_cell, row_source_sheet
                )
                canonical_line = normalize_product_line(explicit_line_cell) or split_matrix
                sub_cat = (
                    normalize_sub_category(explicit_sub_cell)
                    if explicit_sub_cell
                    else split_sub
                )
        else:
            raw_line_out = raw_line_cell
            preserved_line, canonical_line, sub_cat, inferred_scene = (
                split_product_line_and_category(raw_line_cell, row_source_sheet)
            )
            if explicit_sub_cell and not sub_cat:
                sub_cat = normalize_sub_category(explicit_sub_cell)

        scene_tag = _infer_scene_tag(
            explicit_scene=(
                get_cell(row, "scene_tag") or get_cell(row, "recommended_audience_stage")
            ),
            inferred_from_line=inferred_scene,
            sheet_name=row_source_sheet,
            raw_product_line=raw_line_out,
            keyword=native_keyword,
        )

        raw_word_category = get_cell(row, "word_category") or ("核心标签" if is_us_tk_sheet else "")
        canonical_word_cat, tag_type, word_type = normalize_social_word_category(raw_word_category)

        native_language, needs_market_variant, reference_market = _detect_language_and_variant(
            native_keyword,
            source_market=row_market,
            target_markets=row_targets,
            explicit_language=get_cell(row, "native_language") or None,
            explicit_variant=get_cell(row, "needs_market_variant") or None,
            explicit_reference_market=get_cell(row, "reference_market") or None,
        )

        discovery_track, collection_strategy = _resolve_discovery_track(
            has_2y_backfill=get_cell(row, "has_2y_backfill") or None,
            explicit_track=get_cell(row, "discovery_track") or None,
            explicit_strategy=get_cell(row, "collection_strategy") or None,
            source_market=row_market,
            reference_market=reference_market,
            target_markets=row_targets,
        )

        usage_priority, priority_hint = _resolve_priority(
            explicit_priority=get_cell(row, "priority_hint") or None,
            attention_priority=get_cell(row, "attention_priority") or None,
            ever_ranked_main=get_cell(row, "ever_ranked_main") or None,
            preserved_line=preserved_line,
            canonical_line=canonical_line,
        )

        source_search_kw = get_cell(row, "source_search_keyword") or raw_search_kw or native_keyword
        source_video_count = _parse_int_safe(get_cell(row, "source_video_count"))
        primary_volume: int | None = None
        secondary_volume: int | None = None
        volume_caliber_note: str | None = None
        raw_metrics: dict[str, Any] = {}

        raw_magnitude = get_cell(row, "source_magnitude")
        if raw_magnitude:
            mag_vol, mag_note = _parse_magnitude_text(raw_magnitude)
            primary_volume = mag_vol
            volume_caliber_note = mag_note
            raw_metrics["source_magnitude_raw"] = raw_magnitude

        if is_us_tk_sheet:
            reference_market = "US"
            needs_market_variant = True
            has_us_views = bool(get_cell(row, "platform_total_views"))
            has_us_posts = bool(get_cell(row, "platform_total_posts"))
            has_backfill_col = "backfill_video_count" in col_lookup
            platform_total_views = _parse_int_safe(get_cell(row, "platform_total_views"))
            platform_total_posts = _parse_int_safe(get_cell(row, "platform_total_posts"))
            backfill_count = (
                _parse_int_safe(get_cell(row, "backfill_video_count"))
                if has_backfill_col
                else source_video_count
            )
            if has_us_views:
                primary_volume = platform_total_views
            if has_us_posts:
                secondary_volume = platform_total_posts
            if has_backfill_col:
                source_video_count = backfill_count

            benchmark_fields: dict[str, Any] = {}
            for key, parser in (
                ("has_existing_videos", _nfc),
                ("unique_video_count", _parse_int_safe),
                ("collect_date_range", _nfc),
                ("has_2y_backfill", _nfc),
                ("backfill_video_count", _parse_int_safe),
                ("ad_ratio_pct", _parse_float_safe),
                ("avg_bgm_seconds", _parse_float_safe),
                ("commercial_music_pct", _parse_float_safe),
                ("original_audio_pct", _parse_float_safe),
                ("entered_daily_pool", _nfc),
                ("pool_date_range", _nfc),
                ("platform_total_posts", _parse_int_safe),
                ("platform_total_views", _parse_int_safe),
                ("ever_ranked_main", _nfc),
                ("watch_status", _nfc),
                ("attention_priority", _nfc),
                ("recommended_product_line", _nfc),
                ("recommended_audience_stage", _nfc),
                ("ad_ecology_label", _nfc),
            ):
                cell_val = get_cell(row, key)
                if cell_val:
                    parsed_val = parser(cell_val)
                    if parsed_val is not None and parsed_val != "":
                        benchmark_fields[key] = parsed_val
            if benchmark_fields:
                raw_metrics["us_tk_benchmark"] = benchmark_fields
                ad_eco = benchmark_fields.get("ad_ecology_label")
                note_parts = [
                    f"US TK基准：{platform_total_views:,} Views / {platform_total_posts:,} Posts",
                    f"回填{backfill_count}条视频",
                ]
                if ad_eco:
                    note_parts.append(str(ad_eco))
                volume_caliber_note = "；".join(note_parts)[:500]

            scope_info = classify_us_tk_scope_gate(
                compact_hashtag or native_keyword,
                raw_line_out,
            )
            if scope_info["out_of_scope_minor_line"]:
                raw_metrics["out_of_scope_minor_line"] = True
                raw_metrics["scope_status"] = "out_of_scope_minor_line"
                raw_metrics["scope_reason"] = scope_info["reason"]
                usage_priority = "不建议使用"
                needs_market_variant = False
            else:
                if scope_info["override_product_line"]:
                    preserved_line = scope_info["override_product_line"]
                    canonical_line = scope_info["override_canonical_line"]
                    sub_cat = scope_info["override_sub_category"]
                if scope_info["override_scene_tag"] and not scene_tag:
                    scene_tag = scope_info["override_scene_tag"]
                raw_metrics.setdefault(
                    "local_validation_status",
                    "美国跨市场参考（需本土化变体）",
                )
                if discovery_track == "tk_category_2y_top_videos":
                    raw_metrics.setdefault("increment_source", "TK两年爆款聚合")
        elif row_market == "FR":
            raw_metrics.setdefault("increment_source", "业务原表存量验证")
            raw_metrics.setdefault("local_validation_status", "法国业务原表已核验")

        detected_source_platform = _infer_single_source_platform(
            explicit_source_platform=explicit_source_platform,
            filename=filename,
            source_dataset=row_dataset,
            sheet_name=row_source_sheet,
            is_us_tk_sheet=is_us_tk_sheet,
        )
        if detected_source_platform is not None:
            raw_metrics.setdefault("source_platform", detected_source_platform)

        if scene_tag == "Working Moms":
            raw_metrics.setdefault(
                "related_product_lines",
                infer_working_moms_related_product_lines(
                    f"{native_keyword} {source_search_kw} {get_cell(row, 'sub_scenario')}"
                ),
            )

        primary_country = (
            row_market
            if row_market in COUNTRY_CODES
            else (row_targets[0] if row_targets and row_targets[0] in COUNTRY_CODES else "Global")
        )
        locale = _MARKET_DEFAULT_LOCALE.get(primary_country, "Global")

        applicable_categories = [sub_cat] if sub_cat else []
        candidates.append(
            {
                "source_dataset": row_dataset,
                "source_sheet": row_source_sheet,
                "source_market": row_market,
                "source_platform": detected_source_platform,
                "target_markets": row_targets,
                "target_platforms": row_platforms,
                "platforms": row_platforms,
                "raw_product_line": raw_line_out,
                "product_line": preserved_line or None,
                "canonical_product_line": canonical_line or None,
                "sub_category": sub_cat or None,
                "sub_scenario": get_cell(row, "sub_scenario") or None,
                "scene_tag": scene_tag,
                "word_category": canonical_word_cat or None,
                "tag_type": tag_type,
                "word_type": word_type,
                "search_keyword": native_keyword,
                "source_search_keyword": source_search_kw,
                "keyword": native_keyword,
                "hashtag": compact_hashtag,
                "native_language": native_language,
                "needs_market_variant": needs_market_variant,
                "reference_market": reference_market,
                "discovery_track": discovery_track,
                "collection_strategy": collection_strategy,
                "priority_hint": priority_hint,
                "usage_priority": usage_priority,
                "source_video_count": source_video_count,
                "country_code": primary_country,
                "locale": locale,
                "meaning_zh": get_cell(row, "meaning_zh") or None,
                "english_ref": get_cell(row, "english_ref") or None,
                "applicable_categories": applicable_categories,
                "primary_volume": primary_volume,
                "secondary_volume": secondary_volume,
                "volume_caliber_note": volume_caliber_note,
                "raw_metrics": raw_metrics or None,
            }
        )

    summary = {
        "sheet_name": sheet_name,
        "detected_header_row": header_idx + 1,
        "detected_headers": detected_headers,
        "total_rows": total_data_rows,
        "parsed_count": len(candidates),
        "skipped_count": skipped_rows,
        "skipped": False,
        "skip_reason": None,
    }
    return candidates, summary, warnings


def parse_social_seeds(
    raw_text: str | None = None,
    file_content: bytes | None = None,
    filename: str | None = None,
    *,
    source_market: str | None = None,
    target_markets: list[str] | None = None,
    default_platforms: list[str] | None = None,
    source_platform: str | None = None,
) -> dict[str, Any]:
    """解析多 Sheet .xlsx / .csv / TSV 社媒业务种子词库，返回预览响应字典。"""
    warnings: list[str] = []
    # 三平台默认同步泛化，忽略文件名或表名中的单平台暗示。
    resolved_platforms = _normalize_platform_list(default_platforms)
    normalized_targets = _parse_market_list(target_markets) if target_markets else None
    source_dataset = _nfc(filename) or "raw_text"

    try:
        source_format, sheets = _extract_sheets(
            raw_text=raw_text,
            file_content=file_content,
            filename=filename,
            warnings=warnings,
        )
    except Exception as exc:  # noqa: BLE001
        return {
            "candidates": [],
            "sheet_summaries": [],
            "total_rows": 0,
            "parsed_count": 0,
            "skipped_count": 0,
            "warnings": [f"无法解析导入文件：{exc}"],
            "detected_headers": [],
            "source_format": "xlsx" if (filename or "").lower().endswith(".xlsx") else "csv",
            "default_platforms": resolved_platforms,
        }

    if not sheets:
        return {
            "candidates": [],
            "sheet_summaries": [],
            "total_rows": 0,
            "parsed_count": 0,
            "skipped_count": 0,
            "warnings": warnings or ["未提供任何可解析内容"],
            "detected_headers": [],
            "source_format": source_format,
            "default_platforms": resolved_platforms,
        }

    all_candidates: list[dict[str, Any]] = []
    sheet_summaries: list[dict[str, Any]] = []
    detected_headers: list[str] = []
    total_rows = 0
    skipped_count = 0

    for sheet_name, rows in sheets:
        candidates, summary, sheet_warnings = _parse_sheet_rows(
            sheet_name=sheet_name,
            rows=rows,
            source_dataset=source_dataset,
            filename=filename,
            explicit_source_market=source_market,
            explicit_target_markets=normalized_targets,
            default_platforms=resolved_platforms,
            explicit_source_platform=source_platform,
        )
        all_candidates.extend(candidates)
        sheet_summaries.append(summary)
        warnings.extend(sheet_warnings)
        if not summary["skipped"]:
            total_rows += int(summary["total_rows"])
            skipped_count += int(summary["skipped_count"])
            if not detected_headers and summary["detected_headers"]:
                detected_headers = list(summary["detected_headers"])

    return {
        "candidates": all_candidates,
        "sheet_summaries": sheet_summaries,
        "total_rows": total_rows,
        "parsed_count": len(all_candidates),
        "skipped_count": skipped_count,
        "warnings": warnings,
        "detected_headers": detected_headers,
        "source_format": source_format,
        "default_platforms": resolved_platforms,
    }


def _resolve_candidate_locale_country(candidate: dict[str, Any]) -> tuple[str, str]:
    raw_country = _nfc(candidate.get("country_code")) or _nfc(candidate.get("source_market"))
    country = _normalize_market_code(raw_country)
    if country not in COUNTRY_CODES:
        targets = _parse_market_list(candidate.get("target_markets"))
        country = next((m for m in targets if m in COUNTRY_CODES), "Global")

    raw_locale = _nfc(candidate.get("locale"))
    if raw_locale:
        try:
            locale = normalize_locale(raw_locale)
        except ValueError:
            locale = COUNTRY_LOCALE_MAP.get(country, "Global")
    else:
        locale = COUNTRY_LOCALE_MAP.get(country, "Global")
    if country == "Global" and locale != "Global":
        country = locale_to_country(locale)
    return locale, country


def _resolve_candidate_keys(candidate: dict[str, Any]) -> tuple[str, str, list[str]] | None:
    raw_hashtag = _nfc(candidate.get("hashtag"))
    if raw_hashtag and raw_hashtag.strip("#").strip():
        compact_tag = ensure_compact_hashtag(raw_hashtag)
        if compact_tag and compact_tag != "#":
            try:
                normalized_key = normalize_topic_key(compact_tag)
            except ValueError:
                return None
            # 仅按紧凑标签自身键匹配，避免共享空格搜索词的 NFC 变音符孪生标签被误合并。
            return compact_tag[:300], normalized_key, [normalized_key]

    raw_keyword = (
        candidate.get("keyword")
        or candidate.get("search_keyword")
        or candidate.get("hashtag")
    )
    keyword = _nfc(raw_keyword).lstrip("#").strip()
    if not keyword:
        keyword = _nfc(raw_keyword)
    if not keyword or keyword.strip("#").strip() == "":
        return None
    try:
        normalized_key = normalize_topic_key(keyword)
    except ValueError:
        return None
    compact_keys = [normalized_key]
    for source in (candidate.get("hashtag"), format_hashtag_display(keyword)):
        if not source or str(source) == "#":
            continue
        try:
            ck = normalize_topic_key(str(source))
        except ValueError:
            continue
        if ck not in compact_keys:
            compact_keys.append(ck)
    return keyword[:300], normalized_key, compact_keys


def _resolve_candidate_tags(candidate: dict[str, Any]) -> tuple[str, str]:
    raw_word_cat = _nfc(candidate.get("word_category"))
    raw_tag = _nfc(candidate.get("tag_type"))
    raw_word = _nfc(candidate.get("word_type"))
    if raw_tag:
        try:
            tag = normalize_tag_type(raw_tag)
            word = raw_word if raw_word in {
                "product", "category", "audience", "pain_point", "scenario", "selling_point"
            } else tag_type_to_word_type(tag)
            return tag, word
        except ValueError:
            pass
    if raw_word_cat:
        _, tag, word = normalize_social_word_category(raw_word_cat)
        return tag, word
    if raw_word:
        return word_type_to_tag_type(raw_word), raw_word
    return "产品词", "product"


def _resolve_candidate_product_line(candidate: dict[str, Any]) -> str | None:
    raw_line = _nfc(candidate.get("product_line"))
    if not raw_line:
        return None
    # 完整保留「家居」「跨品线」等直通业务线，严禁强行覆盖成 5 大矩阵品线名。
    if raw_line in PASSTHROUGH_BUSINESS_LINES:
        return raw_line
    return normalize_product_line(raw_line) or raw_line[:40]


def _resolve_candidate_discovery_track(candidate: dict[str, Any]) -> str:
    raw = _nfc(candidate.get("discovery_track"))
    if raw in DISCOVERY_TRACKS:
        return raw
    return "business_seed"


async def estimate_social_seed_quota(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    candidates: list[dict[str, Any]],
    *,
    settings: Settings | None = None,
    day: date | None = None,
) -> dict[str, Any]:
    """估算本次社媒种子入库的平台配额、已存在词条数与今日剩余额度。"""
    resolved_settings = settings or get_settings()
    total_platform_pairs = 0
    p0_platform_pairs = 0
    pair_key_variants: dict[tuple[str, str, str], set[str]] = {}
    normalized_keys: set[str] = set()

    for candidate in candidates:
        if not isinstance(candidate, dict):
            continue
        raw_platforms = candidate.get("target_platforms") or candidate.get("platforms")
        platforms = _normalize_platform_list(raw_platforms)
        total_platform_pairs += len(platforms)
        if (
            candidate.get("usage_priority") == "P0必须使用"
            or candidate.get("priority_hint") == "P0"
        ):
            p0_platform_pairs += len(platforms)

        key_info = _resolve_candidate_keys(candidate)
        if key_info is None:
            continue
        _, canonical_key, compact_keys = key_info
        locale, _ = _resolve_candidate_locale_country(candidate)
        normalized_keys.update(compact_keys)
        for platform in platforms:
            slot = (platform, locale, canonical_key)
            pair_key_variants.setdefault(slot, set()).update(compact_keys)

    existing_in_workspace_count = 0
    if normalized_keys:
        rows = (
            await session.execute(
                select(
                    TopicRadarItem.platform,
                    TopicRadarItem.locale,
                    TopicRadarItem.normalized_key,
                ).where(
                    TopicRadarItem.workspace_id == workspace_id,
                    TopicRadarItem.normalized_key.in_(normalized_keys),
                )
            )
        ).all()
        existing_set = {(str(r[0]), str(r[1]), str(r[2])) for r in rows}
        existing_in_workspace_count = sum(
            1
            for (platform, locale, _canonical), variants in pair_key_variants.items()
            if any((platform, locale, key) in existing_set for key in variants)
        )

    tikhub_used, _ = await get_daily_usage(session, PROVIDER_TIKHUB, day=day)
    monid_used, _ = await get_daily_usage(session, PROVIDER_MONID, day=day)
    tikhub_remaining = max(0, int(resolved_settings.tikhub_daily_call_limit) - tikhub_used)
    monid_remaining = max(0, int(resolved_settings.monid_daily_call_limit) - monid_used)
    return {
        "total_platform_pairs": total_platform_pairs,
        "p0_platform_pairs": p0_platform_pairs,
        "existing_in_workspace_count": existing_in_workspace_count,
        "remaining_daily_calls": tikhub_remaining + monid_remaining,
        "network_mode": resolved_settings.effective_collection_network_mode,
    }


def _merge_unique(existing: list[str] | None, incoming: list[str]) -> list[str]:
    merged: list[str] = list(existing or [])
    seen = {val.lower() for val in merged}
    for value in incoming:
        key = value.lower()
        if key not in seen:
            merged.append(value)
            seen.add(key)
    return merged


async def _upsert_social_seed_item(
    session: AsyncSession,
    workspace: Workspace,
    *,
    candidate: dict[str, Any],
    default_platforms: list[str],
    top_n: int,
    max_results: int,
) -> tuple[int, int, int, list[uuid.UUID]]:
    key_info = _resolve_candidate_keys(candidate)
    if key_info is None:
        return 0, 0, 1, []
    keyword, normalized_key, compact_keys = key_info
    locale, country = _resolve_candidate_locale_country(candidate)
    product_line = _resolve_candidate_product_line(candidate)
    sub_category = _nfc(candidate.get("sub_category"))
    if sub_category:
        sub_category = normalize_sub_category(sub_category)
    applicable_categories: list[str] = []
    for raw_cat in candidate.get("applicable_categories") or []:
        cleaned_cat = normalize_sub_category(_nfc(raw_cat))
        if cleaned_cat and cleaned_cat not in applicable_categories:
            applicable_categories.append(cleaned_cat)
    if not applicable_categories and sub_category:
        applicable_categories = [sub_category]

    scene_tag_raw = _nfc(candidate.get("scene_tag"))
    scene_tag = (
        (normalize_scene_tag(scene_tag_raw) or scene_tag_raw[:120])
        if scene_tag_raw
        else None
    )
    discovery_track = _resolve_candidate_discovery_track(candidate)
    source_search_keyword = _nfc(
        candidate.get("source_search_keyword") or candidate.get("search_keyword") or keyword
    )[:300] or None
    source_video_count = _parse_int_safe(candidate.get("source_video_count"))
    reference_market_raw = _nfc(candidate.get("reference_market"))
    reference_market = (
        (_normalize_market_code(reference_market_raw) or reference_market_raw[:20])
        if reference_market_raw
        else None
    )
    needs_market_variant = bool(candidate.get("needs_market_variant", False))

    tag_type, word_type = _resolve_candidate_tags(candidate)
    usage_priority = _nfc(candidate.get("usage_priority"))
    if usage_priority not in USAGE_PRIORITIES:
        hint = _nfc(candidate.get("priority_hint")).upper()
        usage_priority = _PRIORITY_HINT_MAP.get(hint) or (
            PRODUCT_LINE_PRIORITY_MAP.get(product_line or "")
            or ("P1重点推荐" if product_line == "家居" else "P2灵活选用")
        )

    meaning_zh = _nfc(candidate.get("meaning_zh"))[:500] or None
    english_ref = _nfc(candidate.get("english_ref"))[:300] or None
    sub_scenario = _nfc(candidate.get("sub_scenario"))[:120] or None
    incoming_primary_volume = _parse_int_safe(
        candidate.get("primary_volume")
        if candidate.get("primary_volume") is not None
        else candidate.get("volume_primary")
    )
    incoming_secondary_volume = _parse_int_safe(candidate.get("secondary_volume"))
    volume_caliber_note = _nfc(candidate.get("volume_caliber_note"))[:500] or None
    raw_metrics_candidate = candidate.get("raw_metrics")
    incoming_raw_metrics = (
        dict(raw_metrics_candidate) if isinstance(raw_metrics_candidate, dict) else {}
    )
    is_out_of_scope = (
        incoming_raw_metrics.get("out_of_scope_minor_line") is True
        or incoming_raw_metrics.get("scope_status") == "out_of_scope_minor_line"
    )
    if is_out_of_scope:
        incoming_raw_metrics["out_of_scope_minor_line"] = True
        incoming_raw_metrics["scope_status"] = "out_of_scope_minor_line"
        usage_priority = "不建议使用"
        needs_market_variant = False
    if scene_tag == "Working Moms" and not incoming_raw_metrics.get("related_product_lines"):
        incoming_raw_metrics["related_product_lines"] = infer_working_moms_related_product_lines(
            f"{keyword} {source_search_keyword or ''} {sub_scenario or ''}"
        )

    raw_platforms = candidate.get("target_platforms") or candidate.get("platforms")
    resolved_platforms = (
        _normalize_platform_list(raw_platforms)
        if raw_platforms
        else list(default_platforms)
    )
    resolved_platforms = [p for p in resolved_platforms if p in SUPPORTED_PLATFORMS]
    if not resolved_platforms:
        return 0, 0, 1, []

    is_us_tk_benchmark = bool(incoming_raw_metrics.get("us_tk_benchmark"))
    raw_source_platform = _nfc(
        candidate.get("source_platform") or incoming_raw_metrics.get("source_platform")
    )
    detected_source_platform: str | None = None
    if raw_source_platform:
        try:
            normalized_sp = normalize_platform(raw_source_platform)
        except ValueError:
            normalized_sp = ""
        if normalized_sp in AUTO_COLLECT_PLATFORMS:
            detected_source_platform = normalized_sp
    is_single_source_volume = (
        not is_us_tk_benchmark
        and detected_source_platform in {"instagram", "youtube", "tiktok"}
        and (incoming_primary_volume > 0 or "source_magnitude_raw" in incoming_raw_metrics)
    )

    live_origins = {DATA_ORIGIN_LIVE_HYBRID, DATA_ORIGIN_LIVE_TIKHUB, DATA_ORIGIN_LIVE_MONID}
    created = 0
    updated = 0
    touched_ids: list[uuid.UUID] = []

    for platform in resolved_platforms:
        if is_us_tk_benchmark:
            if platform == "tiktok":
                platform_primary_volume = incoming_primary_volume
                platform_secondary_volume = incoming_secondary_volume
                platform_caliber_note = volume_caliber_note
                platform_raw_metrics = {
                    **incoming_raw_metrics,
                    "volume_caliber_type": "us_tk_platform_total",
                }
            else:
                platform_primary_volume = 0
                platform_secondary_volume = 0
                platform_caliber_note = "未获取本平台声量（见TT行）"
                platform_raw_metrics = dict(incoming_raw_metrics)
                platform_raw_metrics.pop("volume_caliber_type", None)
        elif is_single_source_volume and detected_source_platform is not None:
            if platform == detected_source_platform:
                platform_primary_volume = incoming_primary_volume
                platform_secondary_volume = incoming_secondary_volume
                platform_caliber_note = volume_caliber_note
                platform_raw_metrics = {
                    **incoming_raw_metrics,
                    "source_platform": detected_source_platform,
                }
                if incoming_primary_volume > 0:
                    platform_raw_metrics["volume_caliber_type"] = "authoritative_seed_retained"
            else:
                platform_primary_volume = 0
                platform_secondary_volume = 0
                platform_caliber_note = "未获取本平台声量，待实网采集"
                platform_raw_metrics = {
                    **incoming_raw_metrics,
                    "source_platform": detected_source_platform,
                    "volume_caliber_type": "pending_platform_verify",
                }
                platform_raw_metrics.pop("source_magnitude_raw", None)
        else:
            platform_primary_volume = incoming_primary_volume
            platform_secondary_volume = incoming_secondary_volume
            platform_caliber_note = volume_caliber_note
            platform_raw_metrics = incoming_raw_metrics

        matched_rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == workspace.id,
                        TopicRadarItem.platform == platform,
                        TopicRadarItem.locale == locale,
                        TopicRadarItem.normalized_key.in_(compact_keys),
                    )
                )
            )
            .scalars()
            .all()
        )
        existing = (
            None
            if not matched_rows
            else max(
                matched_rows,
                key=lambda row: (
                    1 if row.data_origin in live_origins else 0,
                    1 if int(row.primary_volume or 0) > 0 else 0,
                    1 if len(row.sample_posts or []) > 0 else 0,
                    int(row.primary_volume or 0),
                    1 if row.normalized_key == normalized_key else 0,
                ),
            )
        )
        stat_caliber = _nfc(candidate.get("stat_caliber"))
        if stat_caliber not in STAT_CALIBERS:
            stat_caliber = platform_default_stat_caliber(platform)

        if existing is None:
            item = TopicRadarItem(
                workspace_id=workspace.id,
                profile_id=None,
                platform=platform,
                locale=locale,
                category_line="mother_baby",
                word_type=word_type,
                keyword=keyword,
                normalized_key=normalized_key,
                seed_keyword=keyword,
                source_type=SOURCE_TYPE_IMPORT,
                status="archived" if is_out_of_scope else "candidate",
                auto_update_enabled=False,
                primary_volume=platform_primary_volume,
                primary_unit=stat_caliber,
                secondary_volume=platform_secondary_volume,
                secondary_unit="aux",
                heat_score=0.0,
                heat_delta=None,
                raw_metrics={"deferred": True, **platform_raw_metrics},
                last_task_run_id=None,
                last_raw_record_id=None,
                last_collected_at=None,
                next_scheduled_at=None,
                last_collection_status="deferred",
                collection_revision=0,
                query_max_results=max_results,
                top_n=top_n,
                meaning_zh=meaning_zh,
                heat_trend="待观察",
                country_code=country,
                stat_caliber=stat_caliber,
                tag_type=tag_type,
                applicable_categories=applicable_categories,
                target_audiences=[],
                relevance_level="中",
                usage_priority="不建议使用" if is_out_of_scope else usage_priority,
                marketing_channels=[],
                owner_name=None,
                previous_primary_volume=None,
                data_origin=DATA_ORIGIN_MANUAL_IMPORT,
                volume_caliber_note=platform_caliber_note,
                sample_posts=[],
                product_line=product_line,
                sub_scenario=sub_scenario,
                english_ref=english_ref,
                seo_seed_keyword=None,
                scene_tag=scene_tag,
                discovery_track=discovery_track,
                source_search_keyword=source_search_keyword,
                source_video_count=source_video_count,
                reference_market=reference_market,
                needs_market_variant=False if is_out_of_scope else needs_market_variant,
            )
            session.add(item)
            await session.flush()
            if item.id is not None:
                touched_ids.append(item.id)
            created += 1
        else:
            if product_line:
                existing.product_line = product_line
            if applicable_categories:
                existing.applicable_categories = _merge_unique(
                    existing.applicable_categories, applicable_categories
                )
            if scene_tag:
                existing.scene_tag = scene_tag
            if discovery_track and (
                discovery_track != "business_seed" or not existing.discovery_track
            ):
                existing.discovery_track = discovery_track
            if source_search_keyword:
                existing.source_search_keyword = source_search_keyword
            if source_video_count > int(existing.source_video_count or 0):
                existing.source_video_count = source_video_count
            if reference_market:
                existing.reference_market = reference_market
            if is_out_of_scope:
                existing.status = "archived"
                existing.usage_priority = "不建议使用"
                existing.auto_update_enabled = False
                existing.needs_market_variant = False
            elif needs_market_variant:
                existing.needs_market_variant = True
            if tag_type:
                existing.tag_type = tag_type
                existing.word_type = word_type
            # MC 人工决策保护铁律：绝不覆盖既有行的 status / auto_update_enabled / 非空 owner_name；
            # 已人工治理（非 candidate 或已指派负责人）时同样不得覆盖 usage_priority。
            is_mc_curated = (
                existing.status != "candidate" or bool((existing.owner_name or "").strip())
            )
            if (
                not is_out_of_scope
                and usage_priority
                and not is_mc_curated
                and existing.usage_priority in {"", "P3观察研究", "P2灵活选用"}
            ):
                existing.usage_priority = usage_priority
            if is_us_tk_benchmark and platform != "tiktok":
                if existing.data_origin not in live_origins:
                    existing.primary_volume = 0
                    existing.secondary_volume = 0
                    existing.volume_caliber_note = "未获取本平台声量（见TT行）"
            elif is_single_source_volume and platform != detected_source_platform:
                if existing.data_origin not in live_origins:
                    existing.primary_volume = 0
                    existing.secondary_volume = 0
                    existing.volume_caliber_note = "未获取本平台声量，待实网采集"
            else:
                existing_primary = int(existing.primary_volume or 0)
                if platform_primary_volume > 0 and (
                    existing_primary == 0 or platform_primary_volume > existing_primary
                ):
                    if existing_primary > 0:
                        existing.previous_primary_volume = existing_primary
                    existing.primary_volume = platform_primary_volume
                existing_secondary = int(existing.secondary_volume or 0)
                if platform_secondary_volume > 0 and (
                    existing_secondary == 0 or platform_secondary_volume > existing_secondary
                ):
                    existing.secondary_volume = platform_secondary_volume
                if platform_caliber_note and (
                    not existing.volume_caliber_note or existing.data_origin not in live_origins
                ):
                    existing.volume_caliber_note = platform_caliber_note
            if platform_raw_metrics:
                merged_metrics = dict(existing.raw_metrics or {})
                existing_related = merged_metrics.get("related_product_lines")
                if (
                    is_single_source_volume
                    and platform != detected_source_platform
                    and existing.data_origin in live_origins
                ):
                    # 保护已实网采集的非来源平台声量与口径不被重导种子覆写。
                    existing_caliber_type = merged_metrics.get("volume_caliber_type")
                    existing_mag_raw = merged_metrics.get("source_magnitude_raw")
                    merged_metrics.update(platform_raw_metrics)
                    if existing_caliber_type is not None:
                        merged_metrics["volume_caliber_type"] = existing_caliber_type
                    else:
                        merged_metrics.pop("volume_caliber_type", None)
                    if existing_mag_raw is not None:
                        merged_metrics["source_magnitude_raw"] = existing_mag_raw
                else:
                    merged_metrics.update(platform_raw_metrics)
                    if is_single_source_volume and platform != detected_source_platform:
                        merged_metrics.pop("source_magnitude_raw", None)
                if is_us_tk_benchmark and platform != "tiktok":
                    merged_metrics.pop("volume_caliber_type", None)
                if (
                    existing_related
                    and "related_product_lines" not in (
                        raw_metrics_candidate if isinstance(raw_metrics_candidate, dict) else {}
                    )
                ):
                    merged_metrics["related_product_lines"] = existing_related
                existing.raw_metrics = merged_metrics
            if meaning_zh and (not existing.meaning_zh or existing.meaning_zh == "未标注"):
                existing.meaning_zh = meaning_zh
            if english_ref and not existing.english_ref:
                existing.english_ref = english_ref
            if sub_scenario and not existing.sub_scenario:
                existing.sub_scenario = sub_scenario
            if country and not existing.country_code:
                existing.country_code = country
            if existing.stat_caliber is None:
                existing.stat_caliber = stat_caliber
            if existing.data_origin not in live_origins:
                existing.data_origin = DATA_ORIGIN_MANUAL_IMPORT
            await session.flush()
            if existing.id is not None:
                touched_ids.append(existing.id)
            updated += 1

    return created, updated, 0, touched_ids


async def commit_social_seeds(
    session: AsyncSession,
    workspace: Workspace,
    candidates: list[dict[str, Any]],
    platforms: list[str] | None = None,
    *,
    collect_mode: str = "defer",
    top_n: int = DEFAULT_TOP_N,
    auto_update_enabled: bool = True,
    max_results: int = 8,
) -> SocialSeedCommitOutcome:
    """将社媒业务种子候选词条按三平台泛化落库，可选触发受控实网刷新。"""
    del auto_update_enabled
    from data_intelligence_hub.services import topic_radar_service as svc

    if collect_mode not in {"defer", "live_p0_only", "live_now"}:
        raise svc.TopicRadarValidationError(
            "collect_mode must be defer, live_p0_only, or live_now"
        )
    if not candidates:
        raise svc.TopicRadarValidationError("candidates must not be empty")
    if not 1 <= top_n <= 200:
        raise svc.TopicRadarValidationError("top_n must be between 1 and 200")
    if not 1 <= max_results <= 30:
        raise svc.TopicRadarValidationError("max_results must be between 1 and 30")

    # 实网模式强制先过服务端出站策略门禁（fail closed，先于任何刷新调用）。
    if collect_mode in {"live_p0_only", "live_now"}:
        assert_collector_allowed("tikhub_social")

    batch_platforms = _normalize_platform_list(platforms)
    workspace_id = workspace.id
    total_created = 0
    total_updated = 0
    total_skipped = 0
    touched_ids: list[uuid.UUID] = []

    for candidate in candidates:
        if not isinstance(candidate, dict):
            total_skipped += 1
            continue
        created, updated, skipped, item_ids = await _upsert_social_seed_item(
            session,
            workspace,
            candidate=candidate,
            default_platforms=batch_platforms,
            top_n=top_n,
            max_results=max_results,
        )
        total_created += created
        total_updated += updated
        total_skipped += skipped
        touched_ids.extend(item_ids)

    await session.commit()

    runs: list[Any] = []
    live_batch_capped = False
    if collect_mode in {"live_p0_only", "live_now"} and touched_ids:
        unique_touched = list(dict.fromkeys(touched_ids))
        touched_result = await session.execute(
            select(TopicRadarItem).where(
                TopicRadarItem.workspace_id == workspace_id,
                TopicRadarItem.id.in_(unique_touched),
            )
        )
        by_id = {item.id: item for item in touched_result.scalars().all()}
        eligible = [
            by_id[item_id]
            for item_id in unique_touched
            if item_id in by_id
            and by_id[item_id].status == "candidate"
            and by_id[item_id].last_collection_status == "deferred"
            and by_id[item_id].platform != "facebook"
            and (
                collect_mode != "live_p0_only"
                or by_id[item_id].usage_priority == "P0必须使用"
            )
        ]
        if len(eligible) > MAX_LIVE_SOCIAL_SEED_BATCH:
            eligible = eligible[:MAX_LIVE_SOCIAL_SEED_BATCH]
            live_batch_capped = True
        for item in eligible:
            item_id = item.id
            try:
                outcome = await svc.refresh_item(session, workspace, item_id)
            except Exception:
                await session.rollback()
                failed = await svc.get_item(session, workspace_id, item_id)
                if failed is not None:
                    failed.last_collection_status = "deferred"
                    failed.auto_update_enabled = False
                    failed.next_scheduled_at = None
                    await session.commit()
                raise
            runs.append(outcome.run)

    return SocialSeedCommitOutcome(
        items_created=total_created,
        items_updated=total_updated,
        items_skipped=total_skipped,
        runs=tuple(runs),
        collect_mode=collect_mode,
        live_batch_capped=live_batch_capped,
        max_live_batch_limit=MAX_LIVE_SOCIAL_SEED_BATCH,
    )


__all__ = [
    "MAX_LIVE_SOCIAL_SEED_BATCH",
    "SocialSeedCommitOutcome",
    "build_french_working_moms_expert_seeds",
    "classify_us_tk_scope_gate",
    "commit_social_seeds",
    "estimate_social_seed_quota",
    "parse_social_seeds",
]
