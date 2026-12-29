"""ST-Workbench v5.0 分国 19 列业务交付总表导出与独立自检审计器。

导出 10 个工作表（1 个总览与口径说明 + 8 个分国 19 列数据表 + 1 个职场妈妈精选表）：
- 全部 9 个数据表第 1 行均为标准 19 列表头（无上方合并横幅），可直接粘贴入飞书多维表格；
- 国家表内部实施三梯队「本土核心优先」排序，防止英文泛词借继承的 P0 优先级挤占前排；
- 零工程黑话、零破折号占位符（无 ``—``/``–``/``-``/``--``/``N/A``）、零公式注入风险；
- 严格区分原生平台量、样本窗口共现参考与待本平台采集三态口径，严禁跨平台混加。
"""

from __future__ import annotations

import io
import re
import unicodedata
import uuid
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

from openpyxl import Workbook, load_workbook  # type: ignore[import-untyped]
from openpyxl.styles import Alignment, Font, PatternFill  # type: ignore[import-untyped]
from openpyxl.utils import get_column_letter  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.services.social_wide_table_exporter import (
    _BANNER_FILL,
    _BANNER_FONT,
    _CELL_BORDER,
    _COUNTRY_ORDER,
    _DATA_FONT,
    _HEADER_ALIGN,
    _HEADER_FILL,
    _HEADER_FONT,
    _ZEBRA_FILL,
    FORBIDDEN_ENGINEERING_JARGON,
    _display_width,
    _format_compact_tag,
    _guard_cell_value,
    _is_cross_domain_noise,
    _is_excluded,
    _is_minor_line,
    _is_working_moms_item,
    _item_country,
    _nfc,
    _positive_int,
    _raw_metrics,
    _resolve_cooccurrence_count,
    _style_worksheet,
)
from data_intelligence_hub.services.topic_radar_analytics import (
    is_active_topic_item,
    resolve_item_product_line,
)
from data_intelligence_hub.services.topic_radar_excel import clean_example_prefix_text
from data_intelligence_hub.topic_radar_constants import (
    PRODUCT_LINE_TREE_V5,
    SEO_EXTENSION_COLUMNS,
    STANDARD_EXCEL_COLUMNS,
    classify_cross_domain_viral_noise,
    is_compact_hashtag,
    normalize_sub_category,
    platform_to_short_code,
    word_type_to_tag_type,
)

STANDARD_19_COLUMNS: Final[tuple[str, ...]] = (
    *STANDARD_EXCEL_COLUMNS,
    *SEO_EXTENSION_COLUMNS,
)

SHEET_00_OVERVIEW: Final[str] = "00_总览与口径说明"
SHEET_FR: Final[str] = "FR_法国"
SHEET_UK: Final[str] = "UK_英国"
SHEET_DE: Final[str] = "DE_德国"
SHEET_IT: Final[str] = "IT_意大利"
SHEET_ES: Final[str] = "ES_西班牙"
SHEET_PL: Final[str] = "PL_波兰"
SHEET_GLOBAL: Final[str] = "Global_泛欧"
SHEET_US_REF: Final[str] = "US_美国TK打法参考"
SHEET_WORKING_MOMS: Final[str] = "Working_Moms_职场妈妈"

COUNTRY_DATA_SHEETS: Final[tuple[str, ...]] = (
    SHEET_FR,
    SHEET_UK,
    SHEET_DE,
    SHEET_IT,
    SHEET_ES,
    SHEET_PL,
    SHEET_GLOBAL,
    SHEET_US_REF,
)
ALL_DATA_SHEETS: Final[tuple[str, ...]] = (*COUNTRY_DATA_SHEETS, SHEET_WORKING_MOMS)
ALL_WORKBOOK_SHEETS: Final[tuple[str, ...]] = (SHEET_00_OVERVIEW, *ALL_DATA_SHEETS)

_COUNTRY_TO_SHEET: Final[dict[str, str]] = {
    "FR": SHEET_FR,
    "UK": SHEET_UK,
    "DE": SHEET_DE,
    "IT": SHEET_IT,
    "ES": SHEET_ES,
    "PL": SHEET_PL,
    "US": SHEET_US_REF,
}

_COUNTRY_META: Final[dict[str, tuple[str, str]]] = {
    SHEET_FR: ("FR", "法国"),
    SHEET_UK: ("UK", "英国"),
    SHEET_DE: ("DE", "德国"),
    SHEET_IT: ("IT", "意大利"),
    SHEET_ES: ("ES", "西班牙"),
    SHEET_PL: ("PL", "波兰"),
    SHEET_GLOBAL: ("Global/NL", "泛欧"),
    SHEET_US_REF: ("US", "美国"),
}

_COUNTRY_ZH: Final[dict[str, str]] = {
    "FR": "法国",
    "UK": "英国",
    "DE": "德国",
    "IT": "意大利",
    "ES": "西班牙",
    "PL": "波兰",
    "US": "美国",
    "NL": "荷兰",
    "Global": "泛欧",
}

_SHEET_MATURITY_NOTE: Final[dict[str, str]] = {
    SHEET_FR: "已完成 100% 实网核验与本土核心词沉淀",
    SHEET_UK: "基准词、职场妈妈与 5 品线变体，待当地扩词",
    SHEET_DE: "基准词、职场妈妈与 5 品线变体，待当地扩词",
    SHEET_IT: "基准词、职场妈妈与 5 品线变体，待当地扩词",
    SHEET_ES: "基准词、职场妈妈与 5 品线变体，待当地扩词",
    SHEET_PL: "基准词、职场妈妈与 5 品线变体，待当地扩词",
    SHEET_GLOBAL: "泛欧通用及小语种（含 NL）合并归档",
    SHEET_US_REF: "仅作美国 TK 两年爆款打法参考，不直接等价欧站投放词",
}

_PRIORITY_RANK: Final[dict[str, int]] = {
    "P0必须使用": 0,
    "P1重点推荐": 1,
    "P2灵活选用": 2,
    "P2常规补充": 2,
    "P3观察研究": 3,
}

_SEED_TRACKS: Final[frozenset[str]] = frozenset({"business_seed", "offline_seed", ""})
_EXPANSION_TRACKS: Final[frozenset[str]] = frozenset(
    {"ig_post_expansion", "yt_video_expansion", "tt_keyword_expansion"}
)

_LINE_DEFAULT_CATEGORY: Final[dict[str, str]] = {
    "吸奶器(P0)": "吸奶器相关",
    "喂养(P0)": "喂养用品",
    "婴幼儿(P0)": "婴幼儿看护护理",
    "服纺(P1)": "孕产服纺",
    "家纺与出行(P1)": "家纺与出行用品",
}

_LINE_DEFAULT_AUDIENCE: Final[dict[str, str]] = {
    "吸奶器(P0)": "哺乳期妈妈",
    "喂养(P0)": "新手妈妈、哺乳期妈妈",
    "婴幼儿(P0)": "新手爸妈、育儿家庭",
    "服纺(P1)": "孕产期及哺乳妈妈",
    "家纺与出行(P1)": "孕产家庭、出行父母",
}

_PLATFORM_INFO: Final[tuple[tuple[str, str, str], ...]] = (
    ("IG", "instagram", "帖子量（官方话题或样本共现）"),
    ("TT", "tiktok", "浏览量（平台累计或样本累计播放）"),
    ("YT", "youtube", "视频量（官方话题或样本共现）"),
    ("FB", "facebook", "手工维护参考量"),
)

_ENGLISH_GENERIC_TAGS: Final[frozenset[str]] = frozenset(
    {
        "newborn", "baby", "babies", "babyboy", "babygirl", "postpartum",
        "twoundertwo", "sinusrelief", "sinusrinse", "family", "familytime",
        "motherhood", "momlife", "mumlife", "parenting", "pregnant", "pregnancy",
        "breastfeeding", "breastpump", "pumping", "pumpingmom", "workingmom",
        "workingmoms", "workingmum", "toddler", "toddlermom", "infant",
        "nursery", "nurserydesign", "nurseryideas", "stroller", "diaper",
        "diapers", "bottlewarmer", "bottlesterilizer", "bottlewasher",
        "whitenoise", "babymonitor", "nasalaspirator", "nursingbra",
        "maternity", "maternityleave", "backtowork", "daycare", "momguilt",
        "mumguilt", "firsttimemom", "gentleparenting", "newmom", "newmum",
        "newparents", "babyessentials", "babygear", "babystuff", "momtok",
        "mumtok", "babycare", "babysleep", "breastmilk", "milksupply",
        "lactation", "handsfree", "wearablepump", "babycarrier",
        "pregnancypillow", "nursingpillow", "bellyband", "birthingball",
        "yogaball", "diaperbag", "highchair", "soundmachine", "babysound",
        "nasal", "sinus", "coldrelief", "congestion", "toddlers", "kids",
        "kid", "parents", "parentlife", "mom", "mum", "workingmums",
        "pumpingmoms", "breastfeedingmom", "breastfeedingmoms", "babytips",
        "momtips", "mumtips", "babyproducts", "babyregistry", "babyshower",
        "newbornbaby", "newbornlife", "babyroutine", "bedtimeroutine",
        "sleepregression", "sleeptraining", "parentinghacks", "momhacks",
        "mumhacks", "parentingtips", "firsttimeparents", "momboss",
    }
)

_NATIVE_RULES: Final[dict[str, tuple[str, tuple[str, ...]]]] = {
    "FR": (
        "éèêëàâçùûôîïœæ",
        (
            "maman", "bebe", "allait", "tirelait", "tirersonlait", "creche",
            "grossesse", "enceinte", "poussette", "couche", "langer", "biberon",
            "chauffe", "sterilisateur", "lavebiberon", "chambre", "nuit",
            "matern", "sommeil", "portebebe", "portage", "mouche", "nez",
            "rhume", "bronchiolite", "bruitblanc", "babyphone", "ecoutebebe",
            "soutien", "brassiere", "ceinture", "ballon", "coussin", "transat",
            "chaisehaute", "gigoteuse", "doudou", "veilleuse", "thermometre",
            "fievre", "sevrage", "diversification", "tetine", "tetee",
            "naissance", "accouchement", "nourrisson", "enfant", "famille",
            "parentalite", "conseilsparentaux", "bienetre", "sante", "confort",
            "assmat", "nounou", "garde", "reprise", "travail", "boulot",
            "bureau", "teletravail", "chargementale", "culpabilite",
            "equilibre", "viepro", "organisation", "quotidien", "astuce",
            "conseil", "maison", "promenade", "valise", "laitmaternel",
            "conservation", "stockage", "fatigue", "epuisee", "debordee",
            "reveil", "cododo",
        ),
    ),
    "DE": (
        "äöüß",
        (
            "mama", "still", "milchpumpe", "abpump", "flaschen", "nasensauger",
            "babyphone", "babytrage", "tragetuch", "kinderwagen", "bauchband",
            "schwanger", "geburt", "wochenbett", "eltern", "hebamme", "kita",
            "eingew", "windel", "wickel", "rauschen", "fieber", "schlaf",
            "berufst", "vereinbarkeit", "mutterschutz", "muttertag", "brust",
            "reiniger", "sterilisator", "kissen", "windeleimer",
        ),
    ),
    "IT": (
        "àèéìíîòóùú",
        (
            "mamma", "bimbo", "bimba", "bambin", "neonato", "allattamento",
            "tiralatte", "scaldabiberon", "sterilizzatore", "lavabiberon",
            "passeggino", "marsupio", "pannolin", "gravidanza", "incinta",
            "parto", "asilonido", "nido", "rumorebianco", "aspiratore",
            "reggiseno", "fascia", "cuscino", "sonno", "nanna", "lavoratrice",
            "rientro", "conciliazione", "svezzamento", "corredino",
        ),
    ),
    "ES": (
        "áéíóúñü",
        (
            "mama", "bebe", "lactancia", "sacaleches", "calientabiberones",
            "esterilizador", "lavabiberones", "cochecito", "carrito",
            "silladepaseo", "portabebe", "panal", "embaraz", "parto",
            "posparto", "guarderia", "ruidoblanco", "vigilabebe", "aspirador",
            "sujetador", "faja", "cojin", "pelota", "cuna", "sueno",
            "trabajadora", "vueltaaltrabajo", "conciliacion", "maternidad",
            "crianza",
        ),
    ),
    "PL": (
        "ąćęłńóśźż",
        (
            "mama", "niemowl", "dzieck", "malusz", "laktator", "karmienie",
            "odciaganie", "pokarm", "butelk", "podgrzewacz", "sterylizator",
            "myjka", "wozek", "nosidlo", "pielusz", "ciaz", "porod",
            "macierzyn", "zlobek", "bialyszum", "aspirator", "biustonosz",
            "rogal", "poduszka", "pas", "pracujaca", "powrot", "wyprawka",
            "sen",
        ),
    ),
}

_EXTRA_JARGON_REPLACEMENTS: Final[dict[str, str]] = {
    "discovery_track": "发现来源",
    "needs_market_variant": "待当地业务校验",
    "offline_fixture": "业务基准词",
    "offline_seed": "业务原表存量",
    "business_seed": "业务原表存量",
    "monid_proxy": "实网代理通道",
    "live_tikhub": "实网直连采集",
    "live_monid": "实网代理采集",
    "live_hybrid": "实网混合采集",
    "manual_import": "人工导入",
    "direct_input": "直接录入",
    "profile_exploration": "档案探索",
    "ig_post_expansion": "三平台共现挖掘",
    "yt_video_expansion": "三平台共现挖掘",
    "tt_keyword_expansion": "三平台共现挖掘",
    "tk_category_2y_top_videos": "TK两年爆款聚合",
    "cross_market_variant": "欧站本土语种变体",
    "sample_window_cooccurrence": "样本窗口共现",
    "tt_sample_cumulative_plays": "样本累计播放量",
    "authoritative_seed_retained": "业务原表保留声量",
    "pending_platform_verify": "待本平台采集",
    "us_tk_platform_total": "美国TK平台累计基准",
    "out_of_scope_cross_domain_noise": "跨界噪音已排除",
    "cross_domain_viral_noise": "跨界高播噪音",
    "out_of_scope_minor_line": "非核心小品线",
    "excluded_no_content": "无有效内容已排除",
    "offline": "基准",
    "fixture": "基准",
}

_JARGON_WORD_BOUNDARY_TOKENS: Final[frozenset[str]] = frozenset({"offline", "fixture"})

_ALL_JARGON_TOKENS: Final[tuple[str, ...]] = tuple(
    sorted(
        {
            *(t.lower() for t in FORBIDDEN_ENGINEERING_JARGON),
            *(t.lower() for t in _EXTRA_JARGON_REPLACEMENTS),
        },
        key=len,
        reverse=True,
    )
)

_JARGON_PATTERN: Final[re.Pattern[str]] = re.compile(
    "|".join(
        rf"\b{re.escape(tok)}\b" if tok in _JARGON_WORD_BOUNDARY_TOKENS else re.escape(tok)
        for tok in _ALL_JARGON_TOKENS
    ),
    re.IGNORECASE,
)

_ILLEGAL_XML_CTRL_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")
_INLINE_DASH_RE: Final[re.Pattern[str]] = re.compile(r"\s*[\u2014\u2013]+\s*")
_TAG_COMPACT_RE: Final[re.Pattern[str]] = re.compile(r"[\s#_\-\u2010-\u2015.,!?;:'\"()\[\]{}/\\]+")
_POLISH_L_MAP: Final[dict[int, str]] = str.maketrans({"ł": "l", "Ł": "L"})
_DASH_PLACEHOLDERS: Final[frozenset[str]] = frozenset({"—", "–", "-", "--", "n/a"})
_XML_NS_MAIN: Final[str] = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"

_SECTION_FILL = PatternFill(start_color="334155", end_color="334155", fill_type="solid")
_SECTION_FONT = Font(bold=True, color="FFFFFF", size=11)
_TITLE_FONT = Font(bold=True, color="FFFFFF", size=14)
_SUBTITLE_FONT = Font(italic=False, color="334155", size=10)
_TOTAL_FILL = PatternFill(start_color="DBEAFE", end_color="DBEAFE", fill_type="solid")
_TOTAL_FONT = Font(bold=True, color="0F172A", size=10)
_OVERVIEW_LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)
_OVERVIEW_RIGHT = Alignment(horizontal="right", vertical="center", wrap_text=False)


def _strip_diacritics(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.translate(_POLISH_L_MAP))
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


def _clean_business_text(value: Any) -> str:
    """NFC 归一化、剥离非法 XML 字符、替换工程黑话与破折号，将空占位符归为空串。"""
    if value is None:
        return ""
    raw = _ILLEGAL_XML_CTRL_RE.sub("", unicodedata.normalize("NFC", str(value)))
    lead = "\t" if raw.startswith("\t") else ("\r" if raw.startswith("\r") else "")
    cleaned = raw.strip()
    if not cleaned or cleaned.lower() in _DASH_PLACEHOLDERS:
        return ""
    cleaned = _JARGON_PATTERN.sub(
        lambda m: _EXTRA_JARGON_REPLACEMENTS.get(m.group(0).lower(), "业务数据"),
        cleaned,
    )
    cleaned = _INLINE_DASH_RE.sub(" · ", cleaned).strip(" ·")
    if not cleaned or cleaned.lower() in _DASH_PLACEHOLDERS:
        return ""
    return lead + cleaned


def _clean_compact_tag(item: TopicRadarItem) -> str:
    tag = _format_compact_tag(item)
    tag = _ILLEGAL_XML_CTRL_RE.sub("", unicodedata.normalize("NFC", tag)).strip()
    tag = _INLINE_DASH_RE.sub("", tag)
    return tag if tag else "#"


def _is_deliverable_active_item(item: TopicRadarItem) -> bool:
    return (
        is_active_topic_item(item)
        and not _is_excluded(item)
        and not _is_minor_line(item)
        and not _is_cross_domain_noise(item)
    )


def resolve_country_sheet(item: TopicRadarItem) -> tuple[str, str]:
    """返回 ``(目标工作表名, 规范国家代码)``；NL/Global/未知归入泛欧表但保留原国家码。"""
    country = _item_country(item)
    sheet_name = _COUNTRY_TO_SHEET.get(country, SHEET_GLOBAL)
    return (sheet_name, country)


def is_native_language_tag(compact_tag: str, country: str) -> bool:
    """判断紧凑 Hashtag 是否为目标市场本土语种标签（严防英文泛词冒充小语种核心词）。"""
    norm_country = "UK" if country.strip().upper() == "GB" else country.strip().upper()
    if norm_country not in _NATIVE_RULES:
        return True
    nfc = unicodedata.normalize("NFC", compact_tag or "").strip().lower()
    compact = _TAG_COMPACT_RE.sub("", nfc)
    if not compact:
        return False
    stem = _strip_diacritics(compact)
    diacritics, roots = _NATIVE_RULES[norm_country]
    if any(ch in compact for ch in diacritics):
        return True
    if compact in _ENGLISH_GENERIC_TAGS or stem in _ENGLISH_GENERIC_TAGS:
        return False
    return any(root in compact or root in stem for root in roots)


def _item_sort_tier(item: TopicRadarItem, country: str) -> tuple[int, tuple[Any, ...]]:
    norm_country = "UK" if country.strip().upper() == "GB" else country.strip().upper()
    track = _nfc(item.discovery_track).lower()
    variant_pending = bool(item.needs_market_variant) or track == "cross_market_variant"
    is_monitored = _nfc(item.status).lower() == "monitored"
    ref_market = _nfc(item.reference_market).upper()
    tag = _clean_compact_tag(item)
    tag_lower = tag.lower()
    prio_rank = _PRIORITY_RANK.get(_nfc(item.usage_priority), 4)
    prim_vol = int(item.primary_volume or 0)
    co_cnt = _resolve_cooccurrence_count(item)

    if norm_country in _NATIVE_RULES:
        native = is_native_language_tag(tag, norm_country)
    elif norm_country == "UK":
        native = (not variant_pending) and ref_market != "US"
    else:
        native = not variant_pending

    in_tier1 = (not variant_pending) and (
        is_monitored or (track in _SEED_TRACKS and native)
    )
    if in_tier1:
        return (
            0,
            (
                0,
                0 if is_monitored else 1,
                0 if native else 1,
                prio_rank,
                -prim_vol,
                -co_cnt,
                tag_lower,
            ),
        )
    if (not variant_pending) and native:
        return (1, (1, -co_cnt, -prim_vol, prio_rank, 0, 0, tag_lower))
    return (
        2,
        (2, 0 if not variant_pending else 1, -prim_vol, -co_cnt, prio_rank, 0, tag_lower),
    )


def country_row_sort_key(item: TopicRadarItem, country: str) -> tuple[Any, ...]:
    """三梯队本土核心优先排序键（返回同构 7 元组确保跨梯队安全比较）。"""
    return _item_sort_tier(item, country)[1]


def _resolve_meaning_zh(item: TopicRadarItem, country: str, resolved_line: str) -> str:
    raw_str = str(item.meaning_zh or "")
    lead = "\t" if raw_str.startswith("\t") else ("\r" if raw_str.startswith("\r") else "")
    raw_meaning = lead + clean_example_prefix_text(raw_str)
    cleaned = _clean_business_text(raw_meaning)
    if cleaned == "未标注":
        cleaned = ""

    track = _nfc(item.discovery_track).lower()
    needs_verify = bool(item.needs_market_variant) or track == "cross_market_variant"

    if not cleaned:
        is_wm = _is_working_moms_item(item)
        sub_or_line = (
            _clean_business_text(item.sub_scenario)
            or _clean_business_text(resolved_line)
            or ("职场妈妈" if is_wm else "母婴通用")
        )
        src_kw = _clean_business_text(
            item.source_search_keyword or item.seed_keyword or ""
        )
        co_cnt = _resolve_cooccurrence_count(item)
        if track in _EXPANSION_TRACKS:
            if src_kw:
                count_clause = f"（共现 {co_cnt} 帖）" if co_cnt > 0 else ""
                cleaned = f"来源词「{src_kw}」三平台共现挖掘{count_clause} · {sub_or_line}"
            else:
                cleaned = f"三平台母婴内容共现挖掘 · {sub_or_line}"
        elif track == "tk_category_2y_top_videos" or country == "US":
            bench = _raw_metrics(item).get("us_tk_benchmark")
            backfill = (
                _positive_int(bench.get("backfill_video_count"))
                if isinstance(bench, Mapping)
                else 0
            ) or _positive_int(item.source_video_count)
            cleaned = f"美国TK两年爆款基准词（回填 {backfill} 条视频 · {sub_or_line}）"
        elif track == "cross_market_variant":
            ref_m = _nfc(item.reference_market).upper()
            prim = int(item.primary_volume or 0)
            kw_disp = src_kw or _clean_compact_tag(item).lstrip("#")
            if ref_m == "US" and prim == 0:
                cleaned = f"跨市场母婴参考词「{kw_disp}」 · {sub_or_line}"
            else:
                cleaned = f"欧站本土语种变体「{kw_disp}」 · {sub_or_line}"
        else:
            country_zh = _COUNTRY_ZH.get(country, "泛欧")
            cleaned = f"{country_zh}母婴核心储备词 · {sub_or_line}"

    if needs_verify and "待当地业务" not in cleaned:
        cleaned = f"{cleaned}（待当地业务校验）"
    return _clean_business_text(cleaned) or "母婴核心储备词"


def _resolve_volume_and_caliber(item: TopicRadarItem) -> tuple[int | str, str]:
    caliber_type = _nfc(_raw_metrics(item).get("volume_caliber_type")).lower()
    prim_vol = int(item.primary_volume or 0)
    co_cnt = _resolve_cooccurrence_count(item)
    platform = _nfc(item.platform).lower()
    orig_caliber = _clean_business_text(item.stat_caliber)

    if caliber_type == "sample_window_cooccurrence":
        return (
            (co_cnt, "样本窗口共现（仅样本参考）")
            if co_cnt > 0
            else ("待更新", "待本平台采集")
        )
    if caliber_type == "tt_sample_cumulative_plays":
        return (
            (prim_vol, "样本累计播放量")
            if prim_vol > 0
            else ("待更新", "待本平台采集")
        )
    if caliber_type == "pending_platform_verify" or (prim_vol == 0 and co_cnt == 0):
        return ("待更新", "待本平台采集")
    if prim_vol > 0:
        if platform == "instagram":
            return (prim_vol, "帖子量")
        if platform == "youtube":
            return (prim_vol, "视频量")
        if platform == "tiktok":
            return (prim_vol, "浏览量")
        if platform == "facebook":
            return (prim_vol, "帖子量" if orig_caliber == "帖子量" else "手工维护参考量")
        return (prim_vol, orig_caliber or "平台原生量")
    return (co_cnt, "样本窗口共现（仅样本参考）")


def _join_unique(values: Sequence[str]) -> str:
    out: list[str] = []
    seen: set[str] = set()
    for val in values:
        cleaned = _clean_business_text(val)
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            out.append(cleaned)
    return "、".join(out)


def _resolve_categories(item: TopicRadarItem, resolved_line: str) -> str:
    cats = _join_unique(list(item.applicable_categories or []))
    if cats:
        return cats
    sub = _clean_business_text(item.sub_scenario)
    if sub:
        return sub
    return _LINE_DEFAULT_CATEGORY.get(resolved_line, "跨品线通用")


def _resolve_audiences(item: TopicRadarItem, resolved_line: str) -> str:
    is_wm = _is_working_moms_item(item)
    if is_wm:
        parts: list[str] = ["职场妈妈 (Working Moms)"]
        skip = {"职场妈妈", "working moms", "working mom"}
        seen = {p.lower() for p in parts}
        for aud in item.target_audiences or []:
            cleaned = _clean_business_text(aud)
            low = cleaned.lower()
            if cleaned and low not in skip and low not in seen:
                seen.add(low)
                parts.append(cleaned)
        return "、".join(parts)
    auds = _join_unique(list(item.target_audiences or []))
    if auds:
        return auds
    return _LINE_DEFAULT_AUDIENCE.get(resolved_line, "母婴家庭人群")


def _normalize_scene_label(value: Any) -> str:
    cleaned = _clean_business_text(value)
    if not cleaned:
        return ""
    if cleaned.lower() in {"working moms", "working mom", "workingmoms", "workingmom"}:
        return "职场妈妈 (Working Moms)"
    return cleaned


def _resolve_feature_scene(item: TopicRadarItem) -> str:
    raw_inferred = _raw_metrics(item).get("inferred_scenes")
    candidates: list[str] = [
        _normalize_scene_label(item.sub_scenario),
        _normalize_scene_label(item.scene_tag),
    ]
    if isinstance(raw_inferred, list):
        candidates.extend(_normalize_scene_label(s) for s in raw_inferred)
    return _join_unique(candidates) or "暂无"


def _format_updated_at(item: TopicRadarItem) -> str:
    dt = item.last_collected_at
    if dt is None:
        return "待更新"
    aware = dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    return aware.astimezone(UTC).strftime("%Y-%m-%d %H:%M")


def _build_19col_row(item: TopicRadarItem, country: str) -> list[Any]:
    is_wm = _is_working_moms_item(item)
    resolved_line = _clean_business_text(resolve_item_product_line(item))
    display_line = resolved_line or ("跨品线（职场妈妈）" if is_wm else "跨品线通用")
    volume_val, caliber_val = _resolve_volume_and_caliber(item)
    tag_type = (
        _clean_business_text(item.tag_type)
        or _clean_business_text(word_type_to_tag_type(item.word_type))
        or "产品词"
    )
    is_high_rel = _nfc(item.status).lower() == "monitored" or _nfc(item.usage_priority) in {
        "P0必须使用",
        "P1重点推荐",
    }
    relevance = _clean_business_text(item.relevance_level) or ("高" if is_high_rel else "中")
    priority = _clean_business_text(item.usage_priority) or "P3观察研究"
    channels = _join_unique(list(item.marketing_channels or [])) or "待更新"
    owner = _clean_business_text(item.owner_name)
    if owner == "未标注":
        owner = ""
    english_ref = _clean_business_text(item.english_ref)
    if not english_ref and country in {"UK", "US"}:
        english_ref = _clean_business_text(item.source_search_keyword) or _clean_business_text(
            item.seed_keyword
        )
    seo_kw = (
        _clean_business_text(item.seo_seed_keyword)
        or _clean_business_text(item.source_search_keyword)
        or _clean_business_text(item.seed_keyword)
    )
    return [
        _clean_compact_tag(item),
        _resolve_meaning_zh(item, country, resolved_line),
        volume_val,
        _clean_business_text(item.heat_trend) or "待观察",
        country,
        platform_to_short_code(item.platform),
        caliber_val,
        tag_type,
        _resolve_categories(item, resolved_line),
        _resolve_audiences(item, resolved_line),
        relevance,
        priority,
        channels,
        _format_updated_at(item),
        owner or "未指派",
        display_line,
        _resolve_feature_scene(item),
        english_ref or "暂无",
        seo_kw or "暂无",
    ]


def _write_overview_section_bar(ws: Any, row_idx: int, text: str, col_span: int = 7) -> None:
    ws.merge_cells(start_row=row_idx, start_column=1, end_row=row_idx, end_column=col_span)
    cell = ws.cell(row=row_idx, column=1, value=_guard_cell_value(_clean_business_text(text)))
    cell.fill = _SECTION_FILL
    cell.font = _SECTION_FONT
    cell.alignment = _OVERVIEW_LEFT
    cell.border = _CELL_BORDER
    for c_idx in range(2, col_span + 1):
        ws.cell(row=row_idx, column=c_idx).border = _CELL_BORDER
    ws.row_dimensions[row_idx].height = 24


def _write_overview_table(
    ws: Any,
    start_row: int,
    headers: Sequence[str],
    rows: Sequence[Sequence[Any]],
    *,
    highlight_rows: frozenset[int] = frozenset(),
) -> int:
    for c_idx, header in enumerate(headers, start=1):
        cell = ws.cell(
            row=start_row,
            column=c_idx,
            value=_guard_cell_value(_clean_business_text(header)),
        )
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        cell.alignment = _HEADER_ALIGN
        cell.border = _CELL_BORDER
    ws.row_dimensions[start_row].height = 25

    for r_offset, row_vals in enumerate(rows):
        excel_row = start_row + 1 + r_offset
        is_hl = r_offset in highlight_rows
        is_zebra = (not is_hl) and (r_offset % 2 == 1)
        for c_idx, raw_val in enumerate(row_vals, start=1):
            is_num = isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool)
            val = raw_val if is_num else _clean_business_text(raw_val)
            cell = ws.cell(row=excel_row, column=c_idx, value=_guard_cell_value(val))
            cell.border = _CELL_BORDER
            if is_hl:
                cell.fill = _TOTAL_FILL
                cell.font = _TOTAL_FONT
            else:
                cell.font = _DATA_FONT
                if is_zebra:
                    cell.fill = _ZEBRA_FILL
            if is_num:
                cell.alignment = _OVERVIEW_RIGHT
                cell.number_format = "#,##0"
            else:
                cell.alignment = _OVERVIEW_LEFT
        ws.row_dimensions[excel_row].height = 21
    return start_row + 1 + len(rows)


def _populate_overview_sheet(
    ws: Any,
    *,
    active_items: Sequence[TopicRadarItem],
    routed_buckets: Mapping[str, list[tuple[TopicRadarItem, str, int]]],
    wm_count: int,
    excluded_count: int,
    exported_at: datetime,
) -> None:
    col_span = 7
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=col_span)
    title_cell = ws.cell(
        row=1,
        column=1,
        value="欧洲母婴社媒 Hashtag 完整交付总表（分国 19 列）总览与口径说明",
    )
    title_cell.fill = _HEADER_FILL
    title_cell.font = _TITLE_FONT
    title_cell.alignment = _OVERVIEW_LEFT
    ws.row_dimensions[1].height = 34

    ts_label = exported_at.astimezone(UTC).strftime("%Y-%m-%d %H:%M UTC")
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=col_span)
    sub_cell = ws.cell(
        row=2,
        column=1,
        value=(
            f"导出时间：{ts_label} · 覆盖 8 个分国表与 1 个职场妈妈精选表 · "
            "所有数据表第 1 行均为标准 19 列表头，可直接粘贴至飞书多维表格"
        ),
    )
    sub_cell.fill = _BANNER_FILL
    sub_cell.font = _SUBTITLE_FONT
    sub_cell.alignment = _OVERVIEW_LEFT
    ws.row_dimensions[2].height = 24

    retained_count = sum(1 for it in active_items if _nfc(it.status).lower() == "monitored")
    watchlist_count = sum(
        1
        for it in active_items
        if _nfc(it.status).lower() == "monitored"
        and bool(it.auto_update_enabled)
        and _nfc(it.platform).lower() != "facebook"
    )

    row_cursor = 4
    _write_overview_section_bar(ws, row_cursor, "核心交付指标汇总", col_span=3)
    row_cursor = _write_overview_table(
        ws,
        row_cursor + 1,
        (
            "指标名称",
            "数量",
            "统计口径说明",
        ),
        [
            (
                "活跃交付词条总数（8 个分国表合计）",
                len(active_items),
                "已排除归档、不建议使用、无有效内容、小品线及跨界噪音",
            ),
            (
                "自动排除无有效内容词条数",
                excluded_count,
                "检索返回 0 条有效内容后自动排除，不再消耗后续额度",
            ),
            ("已确认保留词条数", retained_count, "业务已确认保留或正在监测的核心词汇"),
            (
                "自动更新监测词条数",
                watchlist_count,
                "开启周期更新且支持自动采集（排除手工维护平台 FB）",
            ),
            ("职场妈妈专题活跃词条数", wm_count, "跨国跨品线精选视图，不重复计入 8 个分国表合计"),
        ],
    ) + 1

    # Table 1: 8 country sheets + Working Moms
    _write_overview_section_bar(
        ws, row_cursor, "表 1：各分国工作表与职场妈妈专题行数与成熟度", col_span
    )
    t1_rows: list[list[Any]] = []
    tier_totals = [0, 0, 0]
    for sheet_name in COUNTRY_DATA_SHEETS:
        bucket = routed_buckets[sheet_name]
        t1_cnt = sum(1 for _, _, tier in bucket if tier == 0)
        t2_cnt = sum(1 for _, _, tier in bucket if tier == 1)
        t3_cnt = sum(1 for _, _, tier in bucket if tier == 2)
        tier_totals[0] += t1_cnt
        tier_totals[1] += t2_cnt
        tier_totals[2] += t3_cnt
        code, zh = _COUNTRY_META[sheet_name]
        t1_rows.append([
            sheet_name,
            f"{zh} ({code})",
            len(bucket),
            t1_cnt,
            t2_cnt,
            t3_cnt,
            _SHEET_MATURITY_NOTE[sheet_name],
        ])
    country_sum = sum(len(routed_buckets[s]) for s in COUNTRY_DATA_SHEETS)
    t1_rows.append([
        "8 个分国工作表合计",
        "FR/UK/DE/IT/ES/PL/Global/US",
        country_sum,
        tier_totals[0],
        tier_totals[1],
        tier_totals[2],
        "严格等于活跃交付词条总数，零漏算且零跨国重复",
    ])
    t1_rows.append([
        SHEET_WORKING_MOMS,
        "跨国跨品线",
        wm_count,
        0,
        0,
        0,
        "跨品线超级人群专题视图，可从各分国复用，不计入 8 国合计",
    ])
    row_cursor = _write_overview_table(
        ws,
        row_cursor + 1,
        (
            "工作表名称",
            "覆盖市场",
            "词条行数",
            "第一梯队核心",
            "第二梯队本土",
            "第三梯队泛词/待校验",
            "数据成熟度说明",
        ),
        t1_rows,
        highlight_rows=frozenset({len(COUNTRY_DATA_SHEETS)}),
    ) + 1

    # Table 2: Platform-isolated stats
    _write_overview_section_bar(
        ws, row_cursor, "表 2：分平台独立去重统计（严禁跨平台直接相加）", col_span
    )
    t2_rows: list[list[Any]] = []
    for short_code, plat_key, caliber_desc in _PLATFORM_INFO:
        plat_items = [it for it in active_items if _nfc(it.platform).lower() == plat_key]
        unique_tags = {_clean_compact_tag(it).lower() for it in plat_items}
        native_cnt = 0
        sample_cnt = 0
        pending_cnt = 0
        for it in plat_items:
            val, cal = _resolve_volume_and_caliber(it)
            if isinstance(val, int):
                if "样本" in cal:
                    sample_cnt += 1
                else:
                    native_cnt += 1
            else:
                pending_cnt += 1
        t2_rows.append([
            short_code,
            len(unique_tags),
            len(plat_items),
            native_cnt,
            sample_cnt,
            pending_cnt,
            caliber_desc,
        ])
    t2_rows.append([
        "口径说明",
        0,
        0,
        0,
        0,
        0,
        "各平台单位不同（帖子量 / 浏览量 / 视频量），请分平台独立评估，严禁跨平台求和",
    ])
    row_cursor = _write_overview_table(
        ws,
        row_cursor + 1,
        (
            "社媒平台",
            "唯一标签数",
            "活跃记录数",
            "原生平台量词条",
            "样本参考词条",
            "待本平台采集",
            "平台统计口径",
        ),
        t2_rows,
        highlight_rows=frozenset({len(_PLATFORM_INFO)}),
    ) + 1

    # Table 3: 5 core product lines x 21 subcategories + Working Moms
    _write_overview_section_bar(
        ws,
        row_cursor,
        "表 3：5 大核心品线 × 21 细分品类与职场妈妈专题覆盖",
        col_span=6,
    )
    valid_subs = {
        str(cat["value"])
        for entry in PRODUCT_LINE_TREE_V5
        for cat in entry["categories"]
    }
    sub_buckets: dict[str, list[TopicRadarItem]] = defaultdict(list)
    unmapped_count = 0
    for it in active_items:
        matched: set[str] = set()
        raw_line = getattr(it, "product_line", None)
        for cat in it.applicable_categories or []:
            canon = normalize_sub_category(str(cat), raw_line)
            if canon in valid_subs:
                matched.add(canon)
        if not matched and item_sub_ok(it.sub_scenario):
            canon = normalize_sub_category(str(it.sub_scenario), raw_line)
            if canon in valid_subs:
                matched.add(canon)
        if matched:
            for sub in matched:
                sub_buckets[sub].append(it)
        else:
            unmapped_count += 1

    t3_rows: list[list[Any]] = []
    for entry in PRODUCT_LINE_TREE_V5:
        line_name = str(entry["value"])
        for cat in entry["categories"]:
            sub_name = str(cat["value"])
            sub_bucket = sub_buckets.get(sub_name, [])
            countries_hit = len({_item_country(it) for it in sub_bucket})
            retained_sub = sum(
                1 for it in sub_bucket if _nfc(it.status).lower() == "monitored"
            )
            t3_rows.append([
                line_name,
                sub_name,
                len(sub_bucket),
                countries_hit,
                retained_sub,
                "已覆盖" if sub_bucket else "待补充当地种子",
            ])
    wm_items = [it for it in active_items if _is_working_moms_item(it)]
    t3_rows.append([
        "跨品线（职场妈妈）",
        "职场妈妈 (Working Moms)",
        len(wm_items),
        len({_item_country(it) for it in wm_items}),
        sum(1 for it in wm_items if _nfc(it.status).lower() == "monitored"),
        "跨品线复用人群池，汇总时不与核心品线重复累加",
    ])
    if unmapped_count > 0:
        t3_rows.append([
            "通用/待细分",
            "未归入单一细分品类",
            unmapped_count,
            0,
            0,
            "多为泛母婴核心词或跨场景词，投放前可按需归类",
        ])
    row_cursor = _write_overview_table(
        ws,
        row_cursor + 1,
        ("所属核心品线", "细分品类", "活跃词条数", "覆盖国家数", "已保留词数", "覆盖状态说明"),
        t3_rows,
    ) + 1

    # 4 plain-Chinese business notes
    _write_overview_section_bar(ws, row_cursor, "使用须知与口径说明（业务必读）", col_span)
    notes = (
        (
            "1. 市场成熟度差异",
            "FR 法国已完成 100% 实网核验与本土核心词沉淀；UK/DE/IT/ES/PL 当前为基准词、"
            "职场妈妈与 5 大品线小语种变体，后续仍需当地业务方补充本土种子扩词；"
            "US 美国表仅为 TK 两年爆款打法参考，不直接等同欧站投放词。",
        ),
        (
            "2. 跨品线复用与飞书粘贴规则",
            "职场妈妈等场景标签支持跨品线复用，汇总声量时严禁重复累加；"
            "不同社媒平台统计单位不同，严禁跨平台直接相加。所有 9 个数据工作表第 1 行"
            "均为标准 19 列表头（无合并横幅），可直接复制粘贴进入飞书多维表格。",
        ),
        (
            "3. 「待当地业务校验」复核流程",
            "标有「待当地业务校验」的词条主要为欧站本土语种变体或跨市场参考词。"
            "请各国家负责人复核语义准确性、品牌合规性与当地搜索习惯："
            "确认可用调升为监测保留，误判词条标记为不建议使用。",
        ),
        (
            "4. 与 4-Sheet 生产溯源附件配合使用",
            "本总表聚焦分国 19 列投放选词与直接入库；如需核查 Top 3 原帖证据链接、"
            "帖子补充自然短语、变音双拼对照清单与无有效内容自动排除明细，"
            "请同步查阅配套的 4-Sheet 生产溯源附件。",
        ),
    )
    for idx, (heading, body) in enumerate(notes, start=1):
        r = row_cursor + idx
        c_head = ws.cell(row=r, column=1, value=_guard_cell_value(heading))
        c_head.font = _BANNER_FONT
        c_head.fill = _BANNER_FILL
        c_head.alignment = _OVERVIEW_LEFT
        c_head.border = _CELL_BORDER
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=col_span)
        c_body = ws.cell(row=r, column=2, value=_guard_cell_value(body))
        c_body.font = _DATA_FONT
        c_body.alignment = _OVERVIEW_LEFT
        c_body.border = _CELL_BORDER
        for c_idx in range(3, col_span + 1):
            ws.cell(row=r, column=c_idx).border = _CELL_BORDER
        ws.row_dimensions[r].height = 38

    ws.freeze_panes = "A3"
    col_widths = (28, 26, 14, 15, 15, 19, 48)
    for c_idx, width in enumerate(col_widths, start=1):
        ws.column_dimensions[get_column_letter(c_idx)].width = width


def item_sub_ok(value: str | None) -> bool:
    return isinstance(value, str) and bool(value.strip())


def build_v5_country_19col_xlsx(
    items: Sequence[TopicRadarItem],
    *,
    exported_at: datetime | None = None,
    excluded_count: int | None = None,
) -> bytes:
    """生成 10-Sheet 分国 19 列业务交付总表 ``.xlsx`` 字节流。"""
    ts = exported_at or datetime.now(UTC)
    effective_excluded = (
        excluded_count if excluded_count is not None else sum(1 for it in items if _is_excluded(it))
    )
    active_items = [it for it in items if _is_deliverable_active_item(it)]

    routed_buckets: dict[str, list[tuple[TopicRadarItem, str, int]]] = {
        sheet: [] for sheet in COUNTRY_DATA_SHEETS
    }
    wm_bucket: list[tuple[TopicRadarItem, str, int]] = []

    for item in active_items:
        sheet_name, country = resolve_country_sheet(item)
        tier, _ = _item_sort_tier(item, country)
        routed_buckets[sheet_name].append((item, country, tier))
        if _is_working_moms_item(item):
            wm_bucket.append((item, country, tier))

    for sheet_name in COUNTRY_DATA_SHEETS:
        routed_buckets[sheet_name].sort(
            key=lambda entry: country_row_sort_key(entry[0], entry[1])
        )
    wm_bucket.sort(
        key=lambda entry: (
            _COUNTRY_ORDER.get(entry[1], 99),
            country_row_sort_key(entry[0], entry[1]),
        )
    )

    wb = Workbook()
    ws_overview = wb.active
    ws_overview.title = SHEET_00_OVERVIEW
    _populate_overview_sheet(
        ws_overview,
        active_items=active_items,
        routed_buckets=routed_buckets,
        wm_count=len(wm_bucket),
        excluded_count=effective_excluded,
        exported_at=ts,
    )

    for sheet_name in COUNTRY_DATA_SHEETS:
        ws = wb.create_sheet(title=sheet_name)
        rows = [_build_19col_row(it, country) for it, country, _ in routed_buckets[sheet_name]]
        _style_worksheet(ws, STANDARD_19_COLUMNS, rows)
        _clamp_19col_widths(ws, rows)

    ws_wm = wb.create_sheet(title=SHEET_WORKING_MOMS)
    wm_rows = [_build_19col_row(it, country) for it, country, _ in wm_bucket]
    _style_worksheet(ws_wm, STANDARD_19_COLUMNS, wm_rows)
    _clamp_19col_widths(ws_wm, wm_rows)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _clamp_19col_widths(ws: Any, rows: Sequence[Sequence[Any]]) -> None:
    """保持列宽在 12..48 之间，避免长含义或关键词列撑爆视图。"""
    for col_idx, header in enumerate(STANDARD_19_COLUMNS, start=1):
        max_w = _display_width(header) + 4
        for row_vals in rows[:200]:
            max_w = max(max_w, _display_width(row_vals[col_idx - 1]) + 2)
        ws.column_dimensions[get_column_letter(col_idx)].width = max(12, min(max_w, 48))


def _inspect_sheet_xml_metadata(raw_bytes: bytes) -> dict[str, dict[str, Any]]:
    """快速从 xlsx XML 读取 freeze_panes / auto_filter / 合并单元格元数据，避免全量加载对象。"""
    meta: dict[str, dict[str, Any]] = {}
    with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
        wb_xml = ET.fromstring(zf.read("xl/workbook.xml"))
        rels_xml = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        rid_to_target: dict[str, str] = {}
        for rel in rels_xml:
            rid = rel.attrib.get("Id")
            target = rel.attrib.get("Target")
            if rid and target:
                clean_target = target.lstrip("/")
                if not clean_target.startswith("xl/"):
                    clean_target = f"xl/{clean_target}"
                rid_to_target[rid] = clean_target

        ns = {"m": _XML_NS_MAIN}
        rid_attr = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
        for sheet_el in wb_xml.findall(".//m:sheets/m:sheet", ns):
            name = sheet_el.attrib.get("name", "")
            rid = sheet_el.attrib.get(rid_attr, "")
            target = rid_to_target.get(rid)
            if not name or not target or target not in zf.namelist():
                continue
            ws_xml = ET.fromstring(zf.read(target))
            pane_el = ws_xml.find(".//m:sheetViews/m:sheetView/m:pane", ns)
            freeze_top_left = pane_el.attrib.get("topLeftCell", "") if pane_el is not None else ""
            freeze_state = pane_el.attrib.get("state", "") if pane_el is not None else ""
            af_el = ws_xml.find("m:autoFilter", ns)
            af_ref = af_el.attrib.get("ref", "") if af_el is not None else ""
            merged_refs = [
                mc.attrib.get("ref", "")
                for mc in ws_xml.findall(".//m:mergeCells/m:mergeCell", ns)
            ]
            row1_merged = any(
                bool(re.search(r"^[A-Z]+1:", ref)) for ref in merged_refs
            )
            meta[name] = {
                "freeze_panes": freeze_top_left if freeze_state == "frozen" else "",
                "auto_filter_ref": af_ref,
                "row1_merged": row1_merged,
            }
    return meta


def audit_v5_country_19col_xlsx(source: bytes | str | Path) -> dict[str, Any]:
    """只读重开 `.xlsx` 并独立审计 10 表结构、19 列表头、排序、黑话、破折号与噪音。"""
    if isinstance(source, (bytes, bytearray)):
        raw_bytes = bytes(source)
    else:
        raw_bytes = Path(source).read_bytes()
    file_size_bytes = len(raw_bytes)
    xml_meta = _inspect_sheet_xml_metadata(raw_bytes)

    wb = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
    sheets_report: dict[str, dict[str, Any]] = {}
    spaced_hashtag_count = 0
    cross_domain_noise_count = 0
    engineering_jargon_hits: list[dict[str, str]] = []
    dash_placeholder_count = 0
    header_19col_match = True
    freeze_panes_ok = True
    auto_filter_ok = True
    previews: dict[str, list[dict[str, Any]]] = {}
    fr_top10_all_native_core = False

    preview_targets = {SHEET_FR, SHEET_UK, SHEET_DE}
    expected_headers = list(STANDARD_19_COLUMNS)

    try:
        sheet_names = list(wb.sheetnames)
        expected_sheet_order_match = sheet_names == list(ALL_WORKBOOK_SHEETS)

        for name in sheet_names:
            all_rows = [list(row) for row in wb[name].iter_rows(values_only=True)]
            for r_idx, row in enumerate(all_rows, start=1):
                for c_idx, cell in enumerate(row, start=1):
                    if cell is None:
                        continue
                    text = str(cell)
                    stripped = text.strip()
                    if (
                        "\u2014" in text
                        or "\u2013" in text
                        or stripped.lower() in _DASH_PLACEHOLDERS
                    ):
                        dash_placeholder_count += 1
                    match = _JARGON_PATTERN.search(text)
                    if match is not None:
                        engineering_jargon_hits.append({
                            "sheet": name,
                            "row": str(r_idx),
                            "col": str(c_idx),
                            "token": match.group(0),
                        })

            if name == SHEET_00_OVERVIEW:
                sheets_report[name] = {
                    "rows": len(all_rows),
                    "cols": max((len(r) for r in all_rows), default=0),
                }
                continue

            hdr_raw = all_rows[0] if all_rows else []
            headers = [_nfc(c) for c in hdr_raw[: len(expected_headers)]]
            data_rows = [
                r
                for r in all_rows[1:]
                if any(c is not None and str(c).strip() != "" for c in r)
            ]
            meta = xml_meta.get(name, {})
            if headers != expected_headers or len(hdr_raw) != len(expected_headers):
                header_19col_match = False
            if meta.get("freeze_panes") != "A2":
                freeze_panes_ok = False
            if not str(meta.get("auto_filter_ref") or "").startswith("A1:S"):
                auto_filter_ok = False

            sheets_report[name] = {
                "rows": len(data_rows),
                "cols": len(hdr_raw),
                "headers_match": (
                    headers == expected_headers and len(hdr_raw) == len(expected_headers)
                ),
                "freeze_panes": meta.get("freeze_panes", ""),
                "auto_filter_ref": meta.get("auto_filter_ref", ""),
                "row1_merged": bool(meta.get("row1_merged", False)),
            }

            if name in ALL_DATA_SHEETS:
                for row in data_rows:
                    tag_val = _nfc(row[0] if row else "")
                    if not is_compact_hashtag(tag_val):
                        spaced_hashtag_count += 1
                    if classify_cross_domain_viral_noise(tag_val)[0]:
                        cross_domain_noise_count += 1

            if name in preview_targets:
                previews[name] = [
                    {
                        col_name: ("" if idx >= len(row) or row[idx] is None else row[idx])
                        for idx, col_name in enumerate(STANDARD_19_COLUMNS)
                    }
                    for row in data_rows[:10]
                ]

            if name == SHEET_FR:
                top10 = data_rows[:10]
                fr_top10_all_native_core = bool(top10) and all(
                    is_native_language_tag(_nfc(r[0] if r else ""), "FR")
                    and "待当地业务" not in _nfc(r[1] if len(r) > 1 else "")
                    for r in top10
                )
    finally:
        wb.close()

    country_sheets_total_rows = sum(
        int(sheets_report.get(sheet, {}).get("rows", 0))
        for sheet in COUNTRY_DATA_SHEETS
    )
    wm_meta = xml_meta.get(SHEET_WORKING_MOMS, {})
    return {
        "file_size_bytes": file_size_bytes,
        "sheet_names": sheet_names,
        "expected_sheet_order_match": expected_sheet_order_match,
        "header_19col_match": header_19col_match,
        "freeze_panes_ok": freeze_panes_ok,
        "auto_filter_ok": auto_filter_ok,
        "working_moms_no_merged_banner": not bool(wm_meta.get("row1_merged", False)),
        "country_sheets_total_rows": country_sheets_total_rows,
        "sheets": sheets_report,
        "spaced_hashtag_count": spaced_hashtag_count,
        "cross_domain_noise_count": cross_domain_noise_count,
        "engineering_jargon_hits": engineering_jargon_hits,
        "engineering_jargon_hit_count": len(engineering_jargon_hits),
        "dash_placeholder_count": dash_placeholder_count,
        "fr_top10_all_native_core": fr_top10_all_native_core,
        "previews": previews,
    }


async def export_v5_country_19col_xlsx(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    output_path: Path | None = None,
) -> tuple[bytes, dict[str, Any]]:
    """从数据库读取工作空间全部话题条目并导出 10-Sheet 分国 19 列交付总表与审计摘要。"""
    stmt = select(TopicRadarItem).where(TopicRadarItem.workspace_id == workspace_id)
    items = list((await session.execute(stmt)).scalars().all())
    excluded_count = sum(1 for it in items if _is_excluded(it))
    xlsx_bytes = build_v5_country_19col_xlsx(
        items,
        exported_at=datetime.now(UTC),
        excluded_count=excluded_count,
    )
    if output_path is not None:
        resolved = Path(output_path)
        resolved.parent.mkdir(parents=True, exist_ok=True)
        resolved.write_bytes(xlsx_bytes)
    stats = audit_v5_country_19col_xlsx(xlsx_bytes)
    stats["source_item_count"] = len(items)
    if output_path is not None:
        stats["output_path"] = str(Path(output_path))
    return xlsx_bytes, stats


__all__ = [
    "ALL_DATA_SHEETS",
    "ALL_WORKBOOK_SHEETS",
    "COUNTRY_DATA_SHEETS",
    "SHEET_00_OVERVIEW",
    "SHEET_DE",
    "SHEET_ES",
    "SHEET_FR",
    "SHEET_GLOBAL",
    "SHEET_IT",
    "SHEET_PL",
    "SHEET_UK",
    "SHEET_US_REF",
    "SHEET_WORKING_MOMS",
    "STANDARD_19_COLUMNS",
    "audit_v5_country_19col_xlsx",
    "build_v5_country_19col_xlsx",
    "country_row_sort_key",
    "export_v5_country_19col_xlsx",
    "is_native_language_tag",
    "resolve_country_sheet",
]
