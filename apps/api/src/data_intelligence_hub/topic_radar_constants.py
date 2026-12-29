"""欧洲多语种社媒话题雷达与 15 列 Hashtag 地图底表领域常量。

这里是平台、语种/国家、品类线、词类维度、统计口径与 15 列标准枚举的唯一事实源。
一期不做机器翻译：所有词条按原生语言原样接收与存储。
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any, Final

# ------------------------------------------------------------------------------
# SEO 与 产品线常数 (Wave 3 新增)
# ------------------------------------------------------------------------------

PRODUCT_LINES: Final[tuple[str, ...]] = (
    "吸奶器(P0)",
    "喂养(P0)",
    "婴幼儿(P0)",
    "服纺(P1)",
    "家纺与出行(P1)",
)

PRODUCT_LINE_TREE: Final[list[dict[str, Any]]] = [
    {
        "value": "吸奶器(P0)",
        "label": "吸奶器(P0)",
        "priority": "P0",
        "categories": [
            {"value": "吸奶器", "label": "吸奶器"},
            {"value": "乳房按摩仪", "label": "乳房按摩仪"},
        ],
    },
    {
        "value": "喂养(P0)",
        "label": "喂养(P0)",
        "priority": "P0",
        "categories": [
            {"value": "奶瓶清洗机", "label": "奶瓶清洗机"},
            {"value": "奶瓶消毒机", "label": "奶瓶消毒机"},
            {"value": "暖奶器", "label": "暖奶器"},
        ],
    },
    {
        "value": "婴幼儿(P0)",
        "label": "婴幼儿(P0)",
        "priority": "P0",
        "categories": [
            {"value": "婴儿监视器", "label": "婴儿监视器"},
            {"value": "白噪音机", "label": "白噪音机"},
            {"value": "吸鼻器", "label": "吸鼻器"},
        ],
    },
    {
        "value": "服纺(P1)",
        "label": "服纺(P1)",
        "priority": "P1",
        "categories": [
            {"value": "哺乳内衣", "label": "哺乳内衣"},
            {"value": "吸奶器内衣", "label": "吸奶器内衣"},
            {"value": "托腹带", "label": "托腹带"},
            {"value": "瑜伽球", "label": "瑜伽球"},
        ],
    },
    {
        "value": "家纺与出行(P1)",
        "label": "家纺与出行(P1)",
        "priority": "P1",
        "categories": [
            {"value": "婴儿背带", "label": "婴儿背带"},
            {"value": "孕妇枕", "label": "孕妇枕"},
            {"value": "婴儿推车", "label": "婴儿推车"},
        ],
    },
]

LEGACY_076_PRODUCT_LINES_MAP: Final[dict[str, str]] = {
    **{k: "吸奶器(P0)" for k in (
        "吸奶器", "吸奶器-吸奶器", "乳房按摩仪", "吸奶器-乳房按摩", "乳房按摩",
    )},
    **{k: "喂养(P0)" for k in (
        "奶瓶清洗机", "喂养-奶瓶清洗机", "清洗机",
        "奶瓶消毒机", "喂养-奶瓶消毒机", "消毒机",
        "暖奶器", "喂养-暖奶器",
    )},
    **{k: "婴幼儿(P0)" for k in (
        "婴儿监视器", "婴幼儿-婴儿监视器", "监视器",
        "白噪音机", "婴幼儿-白噪音", "白噪音",
        "吸鼻器", "婴幼儿-吸鼻器",
    )},
    **{k: "服纺(P1)" for k in (
        "哺乳内衣", "服纺-哺乳内衣",
        "吸奶器内衣", "服纺-吸奶器内衣",
        "托腹带", "服纺-托腹带",
        "瑜伽球", "服纺-瑜伽球",
    )},
    **{k: "家纺与出行(P1)" for k in (
        "婴儿背带", "家纺-婴儿背带", "家纺与出行-婴儿背带", "背带",
        "孕妇枕", "家纺与出行-孕妇枕",
        "婴儿推车", "家纺与出行-婴儿推车", "推车",
    )},
}

V5_ADDED_SUBCATEGORIES: Final[tuple[str, ...]] = (
    "冻奶壶与储奶",
    "餐椅",
    "体温贴与体温计",
    "尿布桶与换尿布",
    "摇椅与安抚椅",
    "家纺与孕产织物",
)

PRODUCT_LINE_TREE_V5: Final[list[dict[str, Any]]] = [
    {
        "value": "吸奶器(P0)",
        "label": "吸奶器(P0)",
        "priority": "P0",
        "categories": [
            {"value": "吸奶器", "label": "吸奶器"},
            {"value": "乳房按摩仪", "label": "乳房按摩仪"},
        ],
    },
    {
        "value": "喂养(P0)",
        "label": "喂养(P0)",
        "priority": "P0",
        "categories": [
            {"value": "奶瓶清洗机", "label": "奶瓶清洗机"},
            {"value": "奶瓶消毒机", "label": "奶瓶消毒机"},
            {"value": "暖奶器", "label": "暖奶器"},
            {"value": "冻奶壶与储奶", "label": "冻奶壶与储奶"},
            {"value": "餐椅", "label": "餐椅"},
        ],
    },
    {
        "value": "婴幼儿(P0)",
        "label": "婴幼儿(P0)",
        "priority": "P0",
        "categories": [
            {"value": "婴儿监视器", "label": "婴儿监视器"},
            {"value": "白噪音机", "label": "白噪音机"},
            {"value": "吸鼻器", "label": "吸鼻器"},
            {"value": "体温贴与体温计", "label": "体温贴与体温计"},
        ],
    },
    {
        "value": "服纺(P1)",
        "label": "服纺(P1)",
        "priority": "P1",
        "categories": [
            {"value": "哺乳内衣", "label": "哺乳内衣"},
            {"value": "吸奶器内衣", "label": "吸奶器内衣"},
            {"value": "托腹带", "label": "托腹带"},
            {"value": "瑜伽球", "label": "瑜伽球"},
            {"value": "家纺与孕产织物", "label": "家纺与孕产织物"},
        ],
    },
    {
        "value": "家纺与出行(P1)",
        "label": "家纺与出行(P1)",
        "priority": "P1",
        "categories": [
            {"value": "婴儿背带", "label": "婴儿背带"},
            {"value": "孕妇枕", "label": "孕妇枕"},
            {"value": "婴儿推车", "label": "婴儿推车"},
            {"value": "尿布桶与换尿布", "label": "尿布桶与换尿布"},
            {"value": "摇椅与安抚椅", "label": "摇椅与安抚椅"},
        ],
    },
]

_SUBCATEGORY_ALIASES: Final[dict[str, str]] = {
    "吸奶器": "吸奶器",
    "吸奶器-吸奶器": "吸奶器",
    "乳房按摩仪": "乳房按摩仪",
    "吸奶器-乳房按摩": "乳房按摩仪",
    "乳房按摩": "乳房按摩仪",
    "奶瓶清洗机": "奶瓶清洗机",
    "喂养-奶瓶清洗机": "奶瓶清洗机",
    "喂养 / 奶瓶清洗机": "奶瓶清洗机",
    "清洗机": "奶瓶清洗机",
    "奶瓶消毒机": "奶瓶消毒机",
    "喂养-奶瓶消毒机": "奶瓶消毒机",
    "消毒机": "奶瓶消毒机",
    "暖奶器": "暖奶器",
    "喂养-暖奶器": "暖奶器",
    "喂养 / 暖奶器": "暖奶器",
    "冻奶壶与储奶": "冻奶壶与储奶",
    "母乳储存": "冻奶壶与储奶",
    "冻奶壶": "冻奶壶与储奶",
    "储奶": "冻奶壶与储奶",
    "喂养-冻奶壶与储奶": "冻奶壶与储奶",
    "喂养-母乳储存": "冻奶壶与储奶",
    "喂养 / 母乳储存": "冻奶壶与储奶",
    "餐椅": "餐椅",
    "喂养-餐椅": "餐椅",
    "喂养 / 餐椅": "餐椅",
    "婴儿监视器": "婴儿监视器",
    "婴幼儿-婴儿监视器": "婴儿监视器",
    "婴幼儿 / 监视器": "婴儿监视器",
    "监视器": "婴儿监视器",
    "白噪音机": "白噪音机",
    "婴幼儿-白噪音": "白噪音机",
    "婴幼儿 / 白噪音": "白噪音机",
    "白噪音": "白噪音机",
    "吸鼻器": "吸鼻器",
    "婴幼儿-吸鼻器": "吸鼻器",
    "婴幼儿 / 吸鼻器": "吸鼻器",
    "体温贴与体温计": "体温贴与体温计",
    "体温贴": "体温贴与体温计",
    "体温计": "体温贴与体温计",
    "婴幼儿-体温贴与体温计": "体温贴与体温计",
    "婴幼儿-体温贴": "体温贴与体温计",
    "婴幼儿 / 体温贴": "体温贴与体温计",
    "哺乳内衣": "哺乳内衣",
    "服纺-哺乳内衣": "哺乳内衣",
    "服纺 / 哺乳内衣": "哺乳内衣",
    "吸奶器内衣": "吸奶器内衣",
    "服纺-吸奶器内衣": "吸奶器内衣",
    "托腹带": "托腹带",
    "服纺-托腹带": "托腹带",
    "瑜伽球": "瑜伽球",
    "服纺-瑜伽球": "瑜伽球",
    "家纺与孕产织物": "家纺与孕产织物",
    "家纺": "家纺与孕产织物",
    "孕产织物": "家纺与孕产织物",
    "服纺-家纺与孕产织物": "家纺与孕产织物",
    "服纺-家纺": "家纺与孕产织物",
    "服纺 / 家纺": "家纺与孕产织物",
    "婴儿背带": "婴儿背带",
    "家纺-婴儿背带": "婴儿背带",
    "家纺与出行-婴儿背带": "婴儿背带",
    "出行-背带": "婴儿背带",
    "出行 / 背带": "婴儿背带",
    "背带": "婴儿背带",
    "孕妇枕": "孕妇枕",
    "家纺与出行-孕妇枕": "孕妇枕",
    "婴儿推车": "婴儿推车",
    "家纺与出行-婴儿推车": "婴儿推车",
    "出行-推车": "婴儿推车",
    "出行 / 推车": "婴儿推车",
    "推车": "婴儿推车",
    "尿布桶与换尿布": "尿布桶与换尿布",
    "尿布桶": "尿布桶与换尿布",
    "换尿布": "尿布桶与换尿布",
    "家居-尿布桶": "尿布桶与换尿布",
    "家居 / 尿布桶": "尿布桶与换尿布",
    "家纺与出行-尿布桶与换尿布": "尿布桶与换尿布",
    "摇椅与安抚椅": "摇椅与安抚椅",
    "摇椅": "摇椅与安抚椅",
    "安抚椅": "摇椅与安抚椅",
    "家居-摇椅": "摇椅与安抚椅",
    "家居 / 摇椅": "摇椅与安抚椅",
    "家纺与出行-摇椅与安抚椅": "摇椅与安抚椅",
}

PRODUCT_LINES_MAP: Final[dict[str, str]] = {
    **LEGACY_076_PRODUCT_LINES_MAP,
    **{k: "喂养(P0)" for k in (
        "冻奶壶与储奶", "母乳储存", "冻奶壶", "储奶",
        "喂养-冻奶壶与储奶", "喂养-母乳储存", "喂养 / 母乳储存",
        "餐椅", "喂养-餐椅", "喂养 / 餐椅",
        "喂养 / 暖奶器", "喂养 / 奶瓶清洗机",
    )},
    **{k: "婴幼儿(P0)" for k in (
        "体温贴与体温计", "体温贴", "体温计",
        "婴幼儿-体温贴与体温计", "婴幼儿-体温贴", "婴幼儿 / 体温贴",
        "婴幼儿 / 监视器", "婴幼儿 / 白噪音", "婴幼儿 / 吸鼻器",
    )},
    **{k: "服纺(P1)" for k in (
        "家纺与孕产织物", "家纺", "孕产织物",
        "服纺-家纺与孕产织物", "服纺-家纺", "服纺 / 家纺",
        "服纺 / 哺乳内衣",
    )},
    **{k: "家纺与出行(P1)" for k in (
        "家居", "出行",
        "尿布桶与换尿布", "尿布桶", "换尿布",
        "家居-尿布桶", "家居 / 尿布桶", "家纺与出行-尿布桶与换尿布",
        "摇椅与安抚椅", "摇椅", "安抚椅",
        "家居-摇椅", "家居 / 摇椅", "家纺与出行-摇椅与安抚椅",
        "出行 / 推车", "出行-推车",
        "出行 / 背带", "出行-背带",
    )},
}

PASSTHROUGH_BUSINESS_LINES: Final[tuple[str, ...]] = ("家居", "跨品线")

SCENE_TAGS: Final[tuple[str, ...]] = (
    "Working Moms",
    "夜间育儿",
    "外出通勤",
    "产后恢复",
    "待产包",
    "职场背奶",
    "居家安抚",
    "辅食喂养",
    "孕期/备孕",
    "新生儿(0-3M)",
    "婴儿(3-12M)",
    "幼童/少儿(1Y+)",
    "家庭/父母",
)

SCENE_TAG_ALIASES: Final[dict[str, str]] = {
    "working moms": "Working Moms",
    "working mom": "Working Moms",
    "working moms人群": "Working Moms",
    "workingmom": "Working Moms",
    "workingmoms": "Working Moms",
    "workingmum": "Working Moms",
    "workingmums": "Working Moms",
    "职场妈妈": "Working Moms",
    "职场妈妈人群": "Working Moms",
    "夜间育儿": "夜间育儿",
    "夜奶": "夜间育儿",
    "夜间": "夜间育儿",
    "睡眠": "夜间育儿",
    "外出通勤": "外出通勤",
    "外出": "外出通勤",
    "通勤": "外出通勤",
    "出行": "外出通勤",
    "产后恢复": "产后恢复",
    "产后": "产后恢复",
    "待产包": "待产包",
    "待产": "待产包",
    "职场背奶": "职场背奶",
    "背奶": "职场背奶",
    "居家安抚": "居家安抚",
    "安抚": "居家安抚",
    "辅食喂养": "辅食喂养",
    "辅食": "辅食喂养",
    "孕期/备孕": "孕期/备孕",
    "孕期": "孕期/备孕",
    "备孕": "孕期/备孕",
    "孕产": "孕期/备孕",
    "新生儿(0-3m)": "新生儿(0-3M)",
    "新生儿": "新生儿(0-3M)",
    "0-3m": "新生儿(0-3M)",
    "婴儿(3-12m)": "婴儿(3-12M)",
    "婴儿": "婴儿(3-12M)",
    "3-12m": "婴儿(3-12M)",
    "幼童/少儿(1y+)": "幼童/少儿(1Y+)",
    "幼童": "幼童/少儿(1Y+)",
    "少儿": "幼童/少儿(1Y+)",
    "1y+": "幼童/少儿(1Y+)",
    "家庭/父母": "家庭/父母",
    "家庭": "家庭/父母",
    "父母": "家庭/父母",
    "宝妈/家庭": "家庭/父母",
}

SOCIAL_WORD_CATEGORY_MAP: Final[dict[str, tuple[str, str]]] = {
    "关联品类词": ("品类词", "category"),
    "内容词": ("热点趋势词", "scenario"),
    "场景词": ("使用场景词", "scenario"),
    "人群词": ("人群标签", "audience"),
    "品牌词": ("品牌词", "product"),
    "产品词": ("产品词", "product"),
    "功能词": ("功能卖点词", "selling_point"),
    "品类词": ("品类词", "category"),
    "痛点词": ("用户需求词", "pain_point"),
    "需求词": ("用户需求词", "pain_point"),
    "竞品词": ("竞品词", "category"),
}

DISCOVERY_TRACKS: Final[tuple[str, ...]] = (
    "business_seed",
    "tk_category_2y_top_videos",
    "ig_post_expansion",
    "yt_video_expansion",
    "tt_keyword_expansion",
    "cross_market_variant",
    "offline_seed",
)

FRENCH_16_SHEET_FALLBACK_MAP: Final[dict[str, tuple[str, str, str | None]]] = {
    "吸奶器": ("吸奶器(P0)", "吸奶器", None),
    "暖奶器": ("喂养(P0)", "暖奶器", None),
    "奶瓶清洗机": ("喂养(P0)", "奶瓶清洗机", None),
    "冻奶壶与储奶": ("喂养(P0)", "冻奶壶与储奶", None),
    "婴儿监视器": ("婴幼儿(P0)", "婴儿监视器", None),
    "监视器": ("婴幼儿(P0)", "婴儿监视器", None),
    "白噪音": ("婴幼儿(P0)", "白噪音机", None),
    "白噪音机": ("婴幼儿(P0)", "白噪音机", None),
    "吸鼻器": ("婴幼儿(P0)", "吸鼻器", None),
    "体温贴与体温计": ("婴幼儿(P0)", "体温贴与体温计", None),
    "哺乳内衣": ("服纺(P1)", "哺乳内衣", None),
    "家纺与孕产织物": ("服纺(P1)", "家纺与孕产织物", None),
    "推车": ("家纺与出行(P1)", "婴儿推车", None),
    "婴儿推车": ("家纺与出行(P1)", "婴儿推车", None),
    "婴儿背带": ("家纺与出行(P1)", "婴儿背带", None),
    "摇椅与安抚椅": ("家居", "摇椅与安抚椅", None),
    "餐椅": ("喂养(P0)", "餐椅", None),
    "尿布桶与换尿布": ("家居", "尿布桶与换尿布", None),
    "Working Moms": ("跨品线", "", "Working Moms"),
    "Working Moms人群": ("跨品线", "", "Working Moms"),
}

_LINE_CATEGORY_SPLIT_RE: Final[re.Pattern[str]] = re.compile(r"\s*[/／\-]\s*")

PRODUCT_LINE_PRIORITY_MAP: Final[dict[str, str]] = {
    "吸奶器(P0)": "P0必须使用",
    "喂养(P0)": "P0必须使用",
    "婴幼儿(P0)": "P0必须使用",
    "服纺(P1)": "P1重点推荐",
    "家纺与出行(P1)": "P1重点推荐",
}

PRODUCT_LINE_SUBCATEGORIES: Final[tuple[str, ...]] = (
    "吸奶器", "乳房按摩仪",
    "奶瓶清洗机", "奶瓶消毒机", "暖奶器",
    "婴儿监视器", "白噪音机", "吸鼻器",
    "哺乳内衣", "吸奶器内衣", "托腹带", "瑜伽球",
    "婴儿背带", "孕妇枕", "婴儿推车",
)

STANDARD_SUBCATEGORIES_V5: Final[tuple[str, ...]] = (
    *PRODUCT_LINE_SUBCATEGORIES,
    *V5_ADDED_SUBCATEGORIES,
)

SEO_EXTENSION_COLUMNS: Final[tuple[str, ...]] = (
    "所属品线",
    "功能/场景细分",
    "英语翻译参考",
    "来源SEO关键词",
)


def normalize_product_line(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        return ""
    if cleaned in PRODUCT_LINES:
        return cleaned
    if cleaned in PRODUCT_LINES_MAP:
        return PRODUCT_LINES_MAP[cleaned]
    for line in PRODUCT_LINES:
        if line.startswith(cleaned) or cleaned.startswith(line):
            return line
    return ""


def normalize_sub_category(value: str, product_line: str | None = None) -> str:
    cleaned = value.strip()
    if cleaned in _SUBCATEGORY_ALIASES:
        return _SUBCATEGORY_ALIASES[cleaned]
    if product_line:
        prefixed = f"{product_line}-{cleaned}"
        if prefixed in _SUBCATEGORY_ALIASES:
            return _SUBCATEGORY_ALIASES[prefixed]
    return cleaned


def resolve_product_line_for_category(value: str) -> str:
    canonical = normalize_sub_category(value)
    return PRODUCT_LINES_MAP.get(value.strip(), PRODUCT_LINES_MAP.get(canonical, ""))


def infer_product_line_from_categories(categories: list[str]) -> str:
    for cat in categories or []:
        text = str(cat).strip()
        mapped = PRODUCT_LINES_MAP.get(text) or PRODUCT_LINES_MAP.get(
            normalize_sub_category(text)
        )
        if mapped:
            return mapped
    return ""


def normalize_scene_tag(value: str) -> str | None:
    cleaned = value.strip()
    if not cleaned:
        return None
    if cleaned in SCENE_TAGS:
        return cleaned
    lowered = cleaned.lower()
    if lowered in SCENE_TAG_ALIASES:
        return SCENE_TAG_ALIASES[lowered]
    compact = re.sub(r"\s+", " ", lowered)
    return SCENE_TAG_ALIASES.get(compact)


def split_product_line_and_category(
    raw_value: str, sheet_name: str | None = None
) -> tuple[str, str, str, str | None]:
    """拆分原始品线/品类字段，保留直通业务品线并映射标准矩阵品线。

    返回 ``(preserved_product_line, canonical_matrix_line,
    canonical_sub_category, inferred_scene_tag)``。
    """
    cleaned = raw_value.strip()
    fallback = (
        FRENCH_16_SHEET_FALLBACK_MAP.get(sheet_name.strip())
        if sheet_name and sheet_name.strip()
        else None
    )

    if not cleaned:
        if fallback is not None:
            fb_line, fb_cat, fb_scene = fallback
            matrix_line = (
                ""
                if fb_line == "跨品线"
                else (
                    resolve_product_line_for_category(fb_cat)
                    or normalize_product_line(fb_line)
                )
            )
            return (fb_line, matrix_line, fb_cat, fb_scene)
        return ("", "", "", None)

    parts = [part.strip() for part in _LINE_CATEGORY_SPLIT_RE.split(cleaned) if part.strip()]
    if len(parts) >= 2:
        left = parts[0]
        right = " ".join(parts[1:]) if len(parts) > 2 else parts[1]
        inferred_scene = normalize_scene_tag(right)
        if left == "跨品线":
            scene = inferred_scene or (fallback[2] if fallback is not None else None)
            return ("跨品线", "", "", scene)
        canonical_sub = normalize_sub_category(right)
        is_known_sub = canonical_sub in STANDARD_SUBCATEGORIES_V5
        sub_out = canonical_sub if is_known_sub else ""
        matrix_line = (
            PRODUCT_LINES_MAP.get(cleaned)
            or (resolve_product_line_for_category(canonical_sub) if is_known_sub else "")
            or normalize_product_line(left)
        )
        if left in PASSTHROUGH_BUSINESS_LINES:
            preserved = left
        elif matrix_line:
            preserved = matrix_line
        elif fallback is not None:
            fb_line, fb_cat, fb_scene = fallback
            fb_matrix = (
                ""
                if fb_line == "跨品线"
                else (
                    resolve_product_line_for_category(fb_cat)
                    or normalize_product_line(fb_line)
                )
            )
            return (fb_line, fb_matrix, fb_cat, inferred_scene or fb_scene)
        else:
            preserved = cleaned
        return (preserved, matrix_line, sub_out, inferred_scene)

    direct_fallback = FRENCH_16_SHEET_FALLBACK_MAP.get(cleaned)
    if direct_fallback is not None:
        fb_line, fb_cat, fb_scene = direct_fallback
        matrix_line = (
            ""
            if fb_line == "跨品线"
            else (
                resolve_product_line_for_category(fb_cat)
                or normalize_product_line(fb_line)
            )
        )
        return (fb_line, matrix_line, fb_cat, fb_scene)

    if cleaned == "跨品线":
        scene = fallback[2] if fallback is not None else None
        return ("跨品线", "", "", scene)
    if cleaned in PASSTHROUGH_BUSINESS_LINES:
        return (cleaned, normalize_product_line(cleaned), "", None)

    canonical_sub = normalize_sub_category(cleaned)
    if canonical_sub in STANDARD_SUBCATEGORIES_V5:
        matrix_line = resolve_product_line_for_category(canonical_sub)
        return (matrix_line, matrix_line, canonical_sub, None)

    matrix_line = normalize_product_line(cleaned)
    if matrix_line:
        return (matrix_line, matrix_line, "", None)

    inferred_scene = normalize_scene_tag(cleaned)
    if fallback is not None:
        fb_line, fb_cat, fb_scene = fallback
        fb_matrix = (
            ""
            if fb_line == "跨品线"
            else (
                resolve_product_line_for_category(fb_cat)
                or normalize_product_line(fb_line)
            )
        )
        return (fb_line, fb_matrix, fb_cat, inferred_scene or fb_scene)

    return (cleaned, "", "", inferred_scene)


def normalize_seo_word_type(value: str) -> str:
    cleaned = value.strip()
    mapping = {
        "关联品类词": "品类词",
        "内容词": "热点趋势词",
        "功能词": "功能卖点词",
        "品类词": "品类词",
        "场景词": "使用场景词",
        "人群词": "人群标签",
        "痛点词": "用户需求词",
        "需求词": "用户需求词",
        "品牌词": "品牌词",
        "产品词": "产品词",
        "竞品词": "竞品词",
        "情感价值词": "情感价值词",
        "热点趋势词": "热点趋势词",
        "Campaign词": "Campaign词",
    }
    if cleaned in mapping:
        return mapping[cleaned]
    try:
        return normalize_tag_type(cleaned)
    except ValueError:
        return cleaned


def normalize_social_word_category(value: str) -> tuple[str, str, str]:
    """返回 ``(canonical_word_category, tag_type, word_type)``。"""
    cleaned = value.strip()
    if not cleaned:
        return ("", "产品词", "product")
    if cleaned in SOCIAL_WORD_CATEGORY_MAP:
        tag_type, word_type = SOCIAL_WORD_CATEGORY_MAP[cleaned]
        return (cleaned, tag_type, word_type)
    tag_type = normalize_seo_word_type(cleaned)
    if tag_type in TAG_TYPE_TO_WORD_TYPE:
        return (cleaned, tag_type, TAG_TYPE_TO_WORD_TYPE[tag_type])
    return (cleaned, "产品词", "product")


_COMPACT_HASHTAG_SPLIT_RE: Final[re.Pattern[str]] = re.compile(
    r"[\s\-\u2010-\u2015.,!?;:'\"()\[\]{}<>/\\|@#$%^&*+=~`_·・，。、！？；：（）【】《》]+"
)


def _pascal_compact_token(token: str) -> str:
    first = token[0]
    head = first if first == "ß" else first.upper()
    return head + token[1:]


def derive_compact_hashtag(phrase: str) -> str:
    normalized = unicodedata.normalize("NFC", phrase).strip()
    while normalized.startswith("#"):
        normalized = normalized[1:].strip()
    # Split on whitespace/hyphens/punctuation while preserving diacritics.
    tokens = [token for token in _COMPACT_HASHTAG_SPLIT_RE.split(normalized) if token]
    if not tokens:
        return "#"
    if len(tokens) == 1:
        return f"#{tokens[0]}"
    return f"#{''.join(_pascal_compact_token(token) for token in tokens)}"


CORE_FIVE_PRODUCT_LINES: Final[tuple[str, ...]] = PRODUCT_LINES

INCREMENT_SOURCES_V5: Final[tuple[str, ...]] = (
    "业务原表存量验证",
    "三平台共现新发现",
    "帖子场景推理补充",
    "TK两年爆款聚合",
    "欧站小语种变体",
)

FRENCH_WORKING_MOMS_EXPERT_SEEDS: Final[tuple[str, ...]] = (
    "charge mentale",
    "équilibre vie pro vie perso",
    "culpabilité maternelle",
    "tirer son lait au bureau",
    "allaitement et reprise du travail",
    "conservation lait maternel",
    "stockage lait maternel",
    "assistante maternelle",
    "assmat",
    "télétravail et bébé",
    "routine du matin avec bébé",
    "organisation familiale",
)

_WM_PUMPING_KEYWORDS: Final[tuple[str, ...]] = (
    "tirer son lait",
    "tire-lait",
    "allaitement",
    "lait maternel",
    "conservation",
    "stockage",
    "pumping",
    "breastmilk",
    "abpumpen",
    "tiralatte",
    "sacaleches",
    "banco de leche",
    "laktator",
    "odciąganie",
    "pokarmu",
)
_WM_PUMP_RE: Final[re.Pattern[str]] = re.compile(r"pump(?!kin)")

_WM_MORNING_COMMUTE_KEYWORDS: Final[tuple[str, ...]] = (
    "crèche",
    "creche",
    "assistante maternelle",
    "assmat",
    "nounou",
    "routine du matin",
    "nursery",
    "drop off",
    "daycare",
    "eingewöhnung",
    "asilo nido",
    "guardería",
    "żłobek",
    "zlobek",
)
_WM_MORNING_BOUNDARY_RE: Final[re.Pattern[str]] = re.compile(
    r"(?<![a-zà-ÿœæ])(?:garde(?:r|s)?|matin(?:s|ée|ee)?|kita)(?![a-zà-ÿœæ])"
)

_WM_NIGHT_LOAD_KEYWORDS: Final[tuple[str, ...]] = (
    "nuit",
    "sommeil",
    "fatigue",
    "épuisée",
    "débordée",
    "surmenée",
    "burn-out",
    "burnout",
    "charge mentale",
    "culpabilité",
    "mum guilt",
    "mom guilt",
    "réveil",
)

_WM_PREGNANCY_WORK_KEYWORDS: Final[tuple[str, ...]] = (
    "grossesse",
    "enceinte",
    "congé maternité",
    "conge maternite",
    "maternity leave",
    "pregnant",
    "mutterschutz",
    "elternzeit",
    "gravidanza",
    "embarazo",
    "macierzyński",
    "macierzyńskim",
)

_WM_GENERAL_BALANCE_KEYWORDS: Final[tuple[str, ...]] = (
    "maman active",
    "working mum",
    "working mom",
    "berufstätige mama",
    "mamma lavoratrice",
    "mamá trabajadora",
    "pracująca mama",
    "reprise du travail",
    "équilibre vie pro vie perso",
    "télétravail",
    "organisation familiale",
    "vereinbarkeit",
    "conciliazione",
    "conciliación",
    "vuelta al trabajo",
    "rientro al lavoro",
    "return to work",
)

_WM_DEFAULT_LINES: Final[tuple[str, ...]] = (
    "吸奶器(P0)",
    "喂养(P0)",
    "家纺与出行(P1)",
)

SINGLE_VIDEO_VIRAL_NOISE_MIN_PLAYS: Final[int] = 5_000_000

CROSS_DOMAIN_NOISE_HASHTAGS: Final[frozenset[str]] = frozenset(
    {
        "kitty", "meow", "catsoftiktok", "cat", "cats", "kitten", "kittens",
        "cutecat", "cutecats", "catlover", "catlovers", "catlife", "chaton",
        "kucing", "gatito", "dogsoftiktok", "puppy", "puppies", "dog", "dogs",
        "doglover", "cutedog", "petsoftiktok", "pets", "anime", "manga",
        "naruto", "onepiece", "roblox", "minecraft", "fortnite", "valorant",
        "genshin", "genshinimpact", "gaming", "gamer", "football", "soccer",
        "fifa", "nba", "makeup", "makeuptutorial", "skincare", "grwm", "asmr",
        "funny", "funnyvideos", "funnyvideo", "comedy", "meme", "memes",
        "edits", "edit", "capcut", "pov", "relatable", "storytime", "unboxing",
        "haul", "shortvideo", "shortvideos", "shorts", "viralshorts",
        "viralvideos", "viralvideo", "new", "duet", "stitch", "greenscreen",
        "reborn", "kidscartoon",
    }
)

_EXPLICIT_EXCLUDED_MINOR_OR_NOISE_TAGS: Final[frozenset[str]] = frozenset(
    {"reborn", "kidscartoon"}
)

CROSS_DOMAIN_NOISE_SUBSTRINGS: Final[tuple[str, ...]] = (
    "catsoftiktok", "dogsoftiktok", "cutecat", "catlover", "doglover",
    "petsoftiktok", "kucing", "roblox", "minecraft", "fortnite", "valorant",
    "funnyvideo", "viralshorts", "shortvideo",
)

MOTHER_BABY_PROTECTED_ROOTS: Final[tuple[str, ...]] = (
    "bebe", "bébé", "baby", "babies", "maman", "mom", "mum", "mama", "mamma",
    "mother", "matern", "parent", "famille", "family", "papa", "father",
    "nourrisson", "newborn", "infant", "toddler", "enfant", "kids", "child",
    "twoundertwo", "undertwo", "lait", "milk", "allait", "tirelait",
    "breastfeed", "breastpump", "pump", "lacta", "nursing", "biberon", "bottle",
    "sterilis", "steriliz", "tetine", "tétine", "tetee", "pacifier", "sevrage",
    "wean", "diversification", "poussette", "stroller", "pram", "pushchair",
    "kinderwagen", "passeggino", "cochecito", "carrito", "wozek", "portebebe",
    "portage", "carrier", "babytrage", "tragetuch", "marsupio", "nosidlo",
    "couche", "diaper", "nappy", "windel", "pannolin", "panal", "langer",
    "wickel", "creche", "crèche", "daycare", "nounou", "assmat", "kita", "nido",
    "zlobek", "żłobek", "guarderia", "grossesse", "enceinte", "pregnan",
    "schwanger", "gravidanza", "incinta", "embaraz", "ciaza", "accouchement",
    "birth", "postpartum", "postnatal", "prenatal", "wochenbett", "naissance",
    "berceau", "crib", "bassinet", "cuna", "nursery", "gigoteuse", "swaddle",
    "doudou", "veilleuse", "transat", "bouncer", "chaisehaute", "highchair",
    "babyphone", "ecoutebebe", "whitenoise", "bruitblanc", "rauschen",
    "rumorebianco", "ruidoblanco", "bialyszum", "mouchebebe", "mouchage",
    "nasal", "nasensauger", "aspirador", "aspirator", "rhume", "bronchiolite",
    "thermometre", "fieber", "stillen", "stillbh", "stillmama", "milchpumpe",
    "abpumpen", "bauchband", "stillkissen", "eltern", "hebamme", "tiralatte",
    "allattamento", "sacaleches", "lactancia", "laktator", "karmienie",
    "babyshower", "workingmom", "workingmum", "backtowork", "maternityleave",
    "chargementale",
)

_POLISH_L_TRANSLATION: Final[dict[int, str]] = str.maketrans({"ł": "l", "Ł": "L"})
_NOISE_COMPACT_RE: Final[re.Pattern[str]] = re.compile(r"[\s#_\-\u2010-\u2015]+")


def _strip_diacritics_for_match(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.translate(_POLISH_L_TRANSLATION))
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


_PROTECTED_ROOTS_NORM: Final[tuple[str, ...]] = tuple(
    dict.fromkeys(
        _strip_diacritics_for_match(unicodedata.normalize("NFC", root).lower())
        for root in MOTHER_BABY_PROTECTED_ROOTS
    )
)


def classify_cross_domain_viral_noise(
    keyword: str,
    *,
    source_video_count: int = 0,
    primary_volume: int = 0,
    discovery_track: str = "",
) -> tuple[bool, str | None]:
    """识别跨界宠物/娱乐/泛流量噪音与单视频爆量异常词，保护母婴 6 国词根。"""
    nfc = unicodedata.normalize("NFC", keyword or "").strip().lower()
    compact = _NOISE_COMPACT_RE.sub("", nfc)
    if not compact:
        return (False, None)
    stem = _strip_diacritics_for_match(compact)
    if (
        compact in _EXPLICIT_EXCLUDED_MINOR_OR_NOISE_TAGS
        or stem in _EXPLICIT_EXCLUDED_MINOR_OR_NOISE_TAGS
    ):
        return (True, "cross_domain_pet_or_entertainment_noise")
    if any(root in compact or root in stem for root in _PROTECTED_ROOTS_NORM):
        return (False, None)
    if (
        compact in CROSS_DOMAIN_NOISE_HASHTAGS
        or stem in CROSS_DOMAIN_NOISE_HASHTAGS
        or any(sub in compact or sub in stem for sub in CROSS_DOMAIN_NOISE_SUBSTRINGS)
    ):
        return (True, "cross_domain_pet_or_entertainment_noise")
    is_seed = (discovery_track or "").strip().lower() in {"business_seed", "offline_seed"}
    if (
        not is_seed
        and int(source_video_count or 0) == 1
        and int(primary_volume or 0) >= SINGLE_VIDEO_VIRAL_NOISE_MIN_PLAYS
    ):
        return (True, "cross_domain_viral_noise")
    return (False, None)


def is_compact_hashtag(value: str) -> bool:
    """判断是否为紧凑单 ``#`` 话题标签（NFC 归一化后无空白、长度 >= 2）。"""
    if not isinstance(value, str):
        return False
    normalized = unicodedata.normalize("NFC", value).strip()
    return (
        len(normalized) >= 2
        and normalized.startswith("#")
        and not normalized.startswith("##")
        and not any(ch.isspace() for ch in normalized)
    )


def ensure_compact_hashtag(value: str) -> str:
    """已是合法紧凑 Hashtag 时原样保留大小写与变音符，否则调用派生规则转换。"""
    if not isinstance(value, str):
        return "#"
    normalized = unicodedata.normalize("NFC", value).strip()
    if is_compact_hashtag(normalized):
        return normalized
    return derive_compact_hashtag(normalized)


def infer_working_moms_related_product_lines(text: str) -> list[str]:
    """按职场妈妈话题语义推理关联的 5 大核心品线（去重并按 PRODUCT_LINES 排序）。"""
    normalized = unicodedata.normalize("NFC", text or "").lower()
    spaced = re.sub(r"[\s_\-]+", " ", normalized)
    matched: set[str] = set()

    if (
        any(kw in normalized or kw in spaced for kw in _WM_PUMPING_KEYWORDS)
        or _WM_PUMP_RE.search(normalized)
    ):
        matched.update(("吸奶器(P0)", "喂养(P0)", "服纺(P1)"))
    if (
        any(kw in normalized or kw in spaced for kw in _WM_MORNING_COMMUTE_KEYWORDS)
        or _WM_MORNING_BOUNDARY_RE.search(spaced)
    ):
        matched.update(("家纺与出行(P1)", "喂养(P0)"))
    if any(kw in normalized or kw in spaced for kw in _WM_NIGHT_LOAD_KEYWORDS):
        matched.update(("婴幼儿(P0)", "吸奶器(P0)"))
    if any(kw in normalized or kw in spaced for kw in _WM_PREGNANCY_WORK_KEYWORDS):
        matched.update(("服纺(P1)", "家纺与出行(P1)"))

    if not matched:
        if any(kw in normalized or kw in spaced for kw in _WM_GENERAL_BALANCE_KEYWORDS):
            matched.update(_WM_DEFAULT_LINES)
        else:
            matched.update(_WM_DEFAULT_LINES)
    return [line for line in PRODUCT_LINES if line in matched]

# ------------------------------------------------------------------------------
# 存量常量 (保持不变)
# ------------------------------------------------------------------------------

# 标准欧洲 6 国 + Global 语种（Wave 3 主口径）。
STANDARD_LOCALES: Final[tuple[str, ...]] = (
    "de-DE",
    "fr-FR",
    "es-ES",
    "it-IT",
    "en-GB",
    "pl-PL",
    "Global",
)

# 兼容 Wave 1/2 存量语种简称与荷兰语扩展。
LEGACY_LOCALES: Final[tuple[str, ...]] = (
    "nl-NL",
    "DE-de",
    "FR-fr",
    "ES-es",
    "IT-it",
    "NL-nl",
    "UK-en",
)

SUPPORTED_LOCALES: Final[tuple[str, ...]] = (
    *STANDARD_LOCALES,
    *LEGACY_LOCALES,
)

LOCALE_LABELS: Final[dict[str, str]] = {
    "de-DE": "德国 · 德语",
    "fr-FR": "法国 · 法语",
    "es-ES": "西班牙 · 西班牙语",
    "it-IT": "意大利 · 意大利语",
    "en-GB": "英国 · 英语",
    "pl-PL": "波兰 · 波兰语",
    "nl-NL": "荷兰 · 荷兰语",
    "Global": "全球 · 英语/多语种",
    "DE-de": "德国 · 德语（存量兼容）",
    "FR-fr": "法国 · 法语（存量兼容）",
    "ES-es": "西班牙 · 西班牙语（存量兼容）",
    "IT-it": "意大利 · 意大利语（存量兼容）",
    "NL-nl": "荷兰 · 荷兰语（存量兼容）",
    "UK-en": "英国 · 英语（存量兼容）",
}

# 7 项标准适用国家枚举（并兼容 NL）。
STANDARD_COUNTRY_CODES: Final[tuple[str, ...]] = (
    "UK",
    "FR",
    "DE",
    "IT",
    "ES",
    "PL",
    "Global",
)
COUNTRY_CODES: Final[tuple[str, ...]] = (*STANDARD_COUNTRY_CODES, "NL")
CORE_EU_COUNTRY_CODES: Final[tuple[str, ...]] = (
    "UK",
    "FR",
    "DE",
    "IT",
    "ES",
    "PL",
)

COUNTRY_LABELS: Final[dict[str, str]] = {
    "UK": "英国 (UK)",
    "FR": "法国 (FR)",
    "DE": "德国 (DE)",
    "IT": "意大利 (IT)",
    "ES": "西班牙 (ES)",
    "PL": "波兰 (PL)",
    "Global": "全球 (Global)",
    "NL": "荷兰 (NL)",
}

COUNTRY_LOCALE_MAP: Final[dict[str, str]] = {
    "UK": "en-GB",
    "FR": "fr-FR",
    "DE": "de-DE",
    "IT": "it-IT",
    "ES": "es-ES",
    "PL": "pl-PL",
    "Global": "Global",
    "NL": "nl-NL",
}

LOCALE_TO_COUNTRY_MAP: Final[dict[str, str]] = {
    "en-GB": "UK",
    "UK-en": "UK",
    "UK": "UK",
    "fr-FR": "FR",
    "FR-fr": "FR",
    "FR": "FR",
    "de-DE": "DE",
    "DE-de": "DE",
    "DE": "DE",
    "it-IT": "IT",
    "IT-it": "IT",
    "IT": "IT",
    "es-ES": "ES",
    "ES-es": "ES",
    "ES": "ES",
    "pl-PL": "PL",
    "PL-pl": "PL",
    "PL": "PL",
    "nl-NL": "NL",
    "NL-nl": "NL",
    "NL": "NL",
    "Global": "Global",
    "global": "Global",
    "GLOBAL": "Global",
}

# 7 大品类线：新增母婴核心品类线，保留原有 6 条品类线向后兼容。
CATEGORY_LINES: Final[tuple[str, ...]] = (
    "mother_baby",
    "beauty",
    "fashion",
    "home",
    "electronics",
    "health",
    "food",
)

CATEGORY_LINE_LABELS: Final[dict[str, str]] = {
    "mother_baby": "母婴用品",
    "beauty": "美妆个护",
    "fashion": "服饰鞋包",
    "home": "家居生活",
    "electronics": "3C 电子",
    "health": "健康保健",
    "food": "食品饮料",
}

# 母婴 8 大核心品类（用于覆盖矩阵与产品档案）。
MOTHER_BABY_CATEGORIES: Final[tuple[str, ...]] = (
    "吸奶器",
    "暖奶器",
    "婴儿监视器",
    "餐具清洗机",
    "婴儿推车",
    "孕妇枕",
    "婴儿背带",
    "白噪音机",
)

# 适用品类常见短名别名 -> 核心品类标准名（用于矩阵归并统计，不修改原始存储值）。
MOTHER_BABY_CATEGORY_ALIASES: Final[dict[str, str]] = {
    "监视器": "婴儿监视器",
    "婴儿监视器": "婴儿监视器",
    "清洗机": "餐具清洗机",
    "奶瓶清洗机": "餐具清洗机",
    "消毒清洗机": "餐具清洗机",
    "餐具清洗机": "餐具清洗机",
    "推车": "婴儿推车",
    "婴儿推车": "婴儿推车",
    "背带": "婴儿背带",
    "婴儿背带": "婴儿背带",
    "吸奶器": "吸奶器",
    "电动吸奶器": "吸奶器",
    "暖奶器": "暖奶器",
    "温奶器": "暖奶器",
    "孕妇枕": "孕妇枕",
    "哺乳枕": "孕妇枕",
    "白噪音机": "白噪音机",
    "安抚白噪音机": "白噪音机",
}

APPLICABLE_CATEGORY_OPTIONS: Final[tuple[str, ...]] = (
    *MOTHER_BABY_CATEGORIES,
    "监视器",
    "清洗机",
    "推车",
    "背带",
)

TARGET_AUDIENCE_OPTIONS: Final[tuple[str, ...]] = (
    "哺乳期妈妈",
    "新手妈妈",
    "孕期妈妈",
    "职场妈妈",
    "父母及家庭",
    "二胎妈妈",
    "待产家庭",
)

# 词类维度（6 类存量词型，与 11 类标签类型双向兼容）。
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

# 15 列标准底表列 8：11 类标签类型标准枚举。
TAG_TYPES: Final[tuple[str, ...]] = (
    "品牌词",
    "品类词",
    "产品词",
    "功能卖点词",
    "用户需求词",
    "使用场景词",
    "人群标签",
    "情感价值词",
    "热点趋势词",
    "Campaign词",
    "竞品词",
)

WORD_TYPE_TO_TAG_TYPE: Final[dict[str, str]] = {
    "product": "产品词",
    "category": "品类词",
    "audience": "人群标签",
    "pain_point": "用户需求词",
    "scenario": "使用场景词",
    "selling_point": "功能卖点词",
}

TAG_TYPE_TO_WORD_TYPE: Final[dict[str, str]] = {
    "品牌词": "product",
    "品类词": "category",
    "产品词": "product",
    "功能卖点词": "selling_point",
    "用户需求词": "pain_point",
    "使用场景词": "scenario",
    "人群标签": "audience",
    "情感价值词": "audience",
    "热点趋势词": "scenario",
    "Campaign词": "scenario",
    "竞品词": "category",
}

# 15 列标准底表列 4：5 态近期热度趋势。
HEAT_TRENDS: Final[tuple[str, ...]] = (
    "快速上升",
    "稳定上升",
    "稳定",
    "下降",
    "待观察",
)

# 15 列标准底表列 7：5 项话题量统计口径。
STAT_CALIBERS: Final[tuple[str, ...]] = (
    "帖子量",
    "视频量",
    "浏览量",
    "其他",
    "不可获取",
)

# 15 列标准底表列 11：3 项品牌/品类相关性。
RELEVANCE_LEVELS: Final[tuple[str, ...]] = ("高", "中", "低")

# 15 列标准底表列 12：5 项使用优先级。
USAGE_PRIORITIES: Final[tuple[str, ...]] = (
    "P0必须使用",
    "P1重点推荐",
    "P2灵活选用",
    "P3观察研究",
    "不建议使用",
)

# 15 列标准底表列 13：6 大适用营销渠道。
MARKETING_CHANNELS: Final[tuple[str, ...]] = (
    "红人营销",
    "UGC",
    "官方社媒",
    "Campaign",
    "社媒广告",
    "PR传播",
)

STANDARD_EXCEL_SHEET_NAME: Final[str] = "欧洲社媒 Hashtag 地图及使用指南"
STANDARD_EXCEL_COLUMNS: Final[tuple[str, ...]] = (
    "Hashtag",
    "标签含义",
    "话题量",
    "近期热度趋势",
    "适用国家",
    "社媒平台",
    "话题量统计口径",
    "标签类型",
    "适用品类",
    "目标人群",
    "品牌/品类相关性",
    "使用优先级",
    "适用营销渠道",
    "数据更新时间",
    "负责人",
)

# Excel DataValidation 列清单：D/E/F/G/H/K/L。
EXCEL_DROPDOWN_ENUMS: Final[dict[str, tuple[str, ...]]] = {
    "D": HEAT_TRENDS,
    "E": COUNTRY_CODES,
    "F": ("IG", "TT", "YT", "FB"),
    "G": STAT_CALIBERS,
    "H": TAG_TYPES,
    "K": RELEVANCE_LEVELS,
    "L": USAGE_PRIORITIES,
}

# 三平台自动采集 + FB 手工存量兼容。
AUTO_COLLECT_PLATFORMS: Final[tuple[str, ...]] = (
    "instagram",
    "youtube",
    "tiktok",
)

SUPPORTED_PLATFORMS: Final[tuple[str, ...]] = (
    "instagram",
    "youtube",
    "tiktok",
    "facebook",
)

PLATFORM_LABELS: Final[dict[str, str]] = {
    "instagram": "Instagram",
    "youtube": "YouTube",
    "tiktok": "TikTok",
    "facebook": "Facebook（手工维护）",
}

PLATFORM_SHORT_CODES: Final[dict[str, str]] = {
    "instagram": "IG",
    "youtube": "YT",
    "tiktok": "TT",
    "facebook": "FB",
}

SHORT_CODE_TO_PLATFORM: Final[dict[str, str]] = {
    "IG": "instagram",
    "INSTAGRAM": "instagram",
    "YT": "youtube",
    "YOUTUBE": "youtube",
    "TT": "tiktok",
    "TIKTOK": "tiktok",
    "FB": "facebook",
    "FACEBOOK": "facebook",
}

PLATFORM_ENDPOINT_TYPES: Final[dict[str, str]] = {
    "instagram": "instagram_topic_search",
    "youtube": "youtube_topic_search",
    "tiktok": "tiktok_topic_search",
}

PLATFORM_COLLECTOR_TYPES: Final[dict[str, str]] = dict(PLATFORM_ENDPOINT_TYPES)

# 平台话题量统计口径对照表（含 FB 手工维护边界）。
PLATFORM_CALIBER_SPECS: Final[dict[str, dict[str, Any]]] = {
    "instagram": {
        "short_code": "IG",
        "display_name": "Instagram",
        "primary_caliber": "帖子量",
        "secondary_caliber": "平均互动量",
        "primary_field": "post_count",
        "secondary_field": "avg_engagement",
        "collection_mode": "auto_offline",
        "boundary_note": "IG 自动采集主口径为关联帖子量，辅口径为平均互动量",
    },
    "tiktok": {
        "short_code": "TT",
        "display_name": "TikTok",
        "primary_caliber": "浏览量",
        "secondary_caliber": "视频量",
        "primary_field": "view_count",
        "secondary_field": "publish_count",
        "collection_mode": "auto_offline",
        "boundary_note": "TT 自动采集主口径为话题累计播放量，辅口径为发布视频量",
    },
    "youtube": {
        "short_code": "YT",
        "display_name": "YouTube",
        "primary_caliber": "视频量",
        "secondary_caliber": "浏览量",
        "primary_field": "video_count",
        "secondary_field": "view_count",
        "collection_mode": "auto_offline",
        "boundary_note": (
            "YT 自动采集主口径为关联视频发布总量（视频量），"
            "辅口径保留关联视频播放总量（浏览量）作参考"
        ),
    },
    "facebook": {
        "short_code": "FB",
        "display_name": "Facebook",
        "primary_caliber": "其他",
        "secondary_caliber": "不可获取",
        "primary_field": "manual_primary",
        "secondary_field": "manual_secondary",
        "collection_mode": "manual_only",
        "boundary_note": "FB 不走自动爬虫出网，仅支持底表手工录入/导入维护",
    },
}

PLATFORM_DEFAULT_STAT_CALIBER: Final[dict[str, str]] = {
    "instagram": "帖子量",
    "youtube": "视频量",
    "tiktok": "浏览量",
    "facebook": "其他",
}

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
SOURCE_TYPE_MANUAL: Final[str] = "manual"
SOURCE_TYPE_IMPORT: Final[str] = "import"
DATA_ORIGIN_OFFLINE_FIXTURE: Final[str] = "offline_fixture"
DATA_ORIGIN_LIVE_HYBRID: Final[str] = "live_hybrid"
DATA_ORIGIN_LIVE_TIKHUB: Final[str] = "live_tikhub"
DATA_ORIGIN_LIVE_MONID: Final[str] = "live_monid"
DATA_ORIGIN_MANUAL_IMPORT: Final[str] = "manual_import"
DATA_ORIGINS: Final[tuple[str, ...]] = (
    DATA_ORIGIN_OFFLINE_FIXTURE,
    DATA_ORIGIN_LIVE_HYBRID,
    DATA_ORIGIN_LIVE_TIKHUB,
    DATA_ORIGIN_LIVE_MONID,
    DATA_ORIGIN_MANUAL_IMPORT,
)
DATA_ORIGIN_LABELS: Final[dict[str, str]] = {
    DATA_ORIGIN_OFFLINE_FIXTURE: "离线种子",
    DATA_ORIGIN_LIVE_HYBRID: "实网 · 混合校验",
    DATA_ORIGIN_LIVE_TIKHUB: "实网 · TikHub",
    DATA_ORIGIN_LIVE_MONID: "实网 · Monid",
    DATA_ORIGIN_MANUAL_IMPORT: "手工沉淀",
}
SOURCE_TYPES: Final[tuple[str, ...]] = (
    SOURCE_TYPE_PROFILE_EXPLORATION,
    SOURCE_TYPE_DIRECT_INPUT,
    SOURCE_TYPE_MANUAL,
    SOURCE_TYPE_IMPORT,
)

DEFAULT_TOP_N: Final[int] = 20
AUTO_UPDATE_INTERVAL_HOURS: Final[int] = 24

# 三平台话题量统计口径对照（自动采集主、辅声量口径与 raw_metrics 必含字段）。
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
            "field": "video_count",
            "unit": "videos",
            "label": "关联视频发布总量",
        },
        "secondary": {
            "field": "view_count",
            "unit": "views",
            "label": "关联视频播放总量",
        },
        "raw_fields": (
            "view_count",
            "video_count",
            "avg_likes",
            "avg_comments",
        ),
        "normalization_reference": {
            "primary": 200_000,
            "secondary": 1_000_000_000,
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
    "de-DE": {
        "mother_baby": "Babypflege",
        "beauty": "Schönheit",
        "fashion": "Mode",
        "home": "Zuhause",
        "electronics": "Elektronik",
        "health": "Gesundheit",
        "food": "Ernährung",
    },
    "fr-FR": {
        "mother_baby": "Puériculture",
        "beauty": "Beauté",
        "fashion": "Mode",
        "home": "Maison",
        "electronics": "Électronique",
        "health": "Santé",
        "food": "Alimentation",
    },
    "es-ES": {
        "mother_baby": "CuidadoBebé",
        "beauty": "Belleza",
        "fashion": "Moda",
        "home": "Hogar",
        "electronics": "Electrónica",
        "health": "Salud",
        "food": "Alimentación",
    },
    "it-IT": {
        "mother_baby": "CuraBebé",
        "beauty": "Bellezza",
        "fashion": "Moda",
        "home": "Casa",
        "electronics": "Elettronica",
        "health": "Salute",
        "food": "Alimentazione",
    },
    "pl-PL": {
        "mother_baby": "PielęgnacjaNiemowlaka",
        "beauty": "Uroda",
        "fashion": "Moda",
        "home": "Dom",
        "electronics": "Elektronika",
        "health": "Zdrowie",
        "food": "Żywienie",
    },
    "en-GB": {
        "mother_baby": "BabyEssentials",
        "beauty": "Beauty",
        "fashion": "Fashion",
        "home": "Home",
        "electronics": "Electronics",
        "health": "Health",
        "food": "Food",
    },
    "nl-NL": {
        "mother_baby": "Babyverzorging",
        "beauty": "Schoonheid",
        "fashion": "Mode",
        "home": "Wonen",
        "electronics": "Elektronica",
        "health": "Gezondheid",
        "food": "Voeding",
    },
    "Global": {
        "mother_baby": "MotherBaby",
        "beauty": "Beauty",
        "fashion": "Fashion",
        "home": "Home",
        "electronics": "Electronics",
        "health": "Health",
        "food": "Food",
    },
}
# 存量语种别名与标准语种共享原生品类锚点词。
for _alias, _canonical in (
    ("DE-de", "de-DE"),
    ("FR-fr", "fr-FR"),
    ("ES-es", "es-ES"),
    ("IT-it", "it-IT"),
    ("NL-nl", "nl-NL"),
    ("UK-en", "en-GB"),
):
    LOCALIZED_CATEGORY_TERMS[_alias] = LOCALIZED_CATEGORY_TERMS[_canonical]

HEAT_SCORE_PRIMARY_WEIGHT: Final[float] = 0.7
HEAT_SCORE_SECONDARY_WEIGHT: Final[float] = 0.3


def topic_record_type(platform: str) -> str:
    """RawRecord 的 record_type，按平台区分便于追溯。"""
    return f"topic_radar_{platform}"


def normalize_country_code(value: str) -> str:
    """将国家短码/语种/中英文别名规范化为标准 country_code。"""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("country_code must not be blank")
    upper = cleaned.upper()
    if upper in COUNTRY_CODES:
        return "Global" if upper == "GLOBAL" else upper
    if upper in {"GB", "UNITEDKINGDOM", "UNITED_KINGDOM"}:
        return "UK"
    if cleaned in LOCALE_TO_COUNTRY_MAP:
        return LOCALE_TO_COUNTRY_MAP[cleaned]
    for locale, country in LOCALE_TO_COUNTRY_MAP.items():
        if locale.lower() == cleaned.lower():
            return country
    raise ValueError(
        f"country_code must be one of {', '.join(COUNTRY_CODES)}"
    )


def country_to_locale(country_code: str) -> str:
    return COUNTRY_LOCALE_MAP[normalize_country_code(country_code)]


def locale_to_country(locale: str) -> str:
    if locale in LOCALE_TO_COUNTRY_MAP:
        return LOCALE_TO_COUNTRY_MAP[locale]
    lowered = locale.strip().lower()
    for key, value in LOCALE_TO_COUNTRY_MAP.items():
        if key.lower() == lowered:
            return value
    # 兜底解析语种前缀（如 de-AT -> DE）。
    prefix = lowered.split("-")[0].upper()
    if prefix in COUNTRY_CODES:
        return "Global" if prefix == "GLOBAL" else prefix
    return "Global"


def normalize_locale(value: str) -> str:
    """校验并规范化语种；兼容存量别名与标准语种。"""
    cleaned = value.strip()
    if cleaned in SUPPORTED_LOCALES:
        return cleaned
    for locale in SUPPORTED_LOCALES:
        if locale.lower() == cleaned.lower():
            return locale
    if cleaned in COUNTRY_LOCALE_MAP:
        return COUNTRY_LOCALE_MAP[cleaned]
    upper = cleaned.upper()
    if upper in COUNTRY_LOCALE_MAP:
        return COUNTRY_LOCALE_MAP[upper]
    raise ValueError(f"locale must be one of {', '.join(SUPPORTED_LOCALES)}")


def normalize_platform(value: str) -> str:
    """将平台短码（IG/YT/TT/FB）或全称规范化为小写平台名。"""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("platform must not be blank")
    lower = cleaned.lower()
    if lower in SUPPORTED_PLATFORMS:
        return lower
    upper = cleaned.upper()
    if upper in SHORT_CODE_TO_PLATFORM:
        return SHORT_CODE_TO_PLATFORM[upper]
    raise ValueError(
        f"platform must be one of {', '.join(SUPPORTED_PLATFORMS)}"
    )


def platform_to_short_code(value: str) -> str:
    try:
        canonical = normalize_platform(value)
    except ValueError:
        return value.upper()
    return PLATFORM_SHORT_CODES.get(canonical, value.upper())


def platform_default_stat_caliber(platform: str) -> str:
    return PLATFORM_DEFAULT_STAT_CALIBER.get(platform, "其他")


def word_type_to_tag_type(word_type: str) -> str:
    return WORD_TYPE_TO_TAG_TYPE.get(word_type, "产品词")


def tag_type_to_word_type(tag_type: str) -> str:
    return TAG_TYPE_TO_WORD_TYPE.get(tag_type, "product")


def normalize_tag_type(value: str) -> str:
    """校验 11 类标准标签类型，同时兼容旧 word_type 英文值转换。"""
    cleaned = value.strip()
    if cleaned in TAG_TYPES:
        return cleaned
    if cleaned in WORD_TYPE_TO_TAG_TYPE:
        return WORD_TYPE_TO_TAG_TYPE[cleaned]
    lowered = cleaned.lower()
    if lowered in WORD_TYPE_TO_TAG_TYPE:
        return WORD_TYPE_TO_TAG_TYPE[lowered]
    raise ValueError(f"tag_type must be one of {', '.join(TAG_TYPES)}")


def normalize_mother_baby_category(value: str) -> str | None:
    """将品类短名/别名映射到母婴 8 大核心品类；未知品类返回 None。"""
    cleaned = value.strip()
    if cleaned in MOTHER_BABY_CATEGORY_ALIASES:
        return MOTHER_BABY_CATEGORY_ALIASES[cleaned]
    return None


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


def is_supported_country_code(value: str) -> bool:
    return value in COUNTRY_CODES