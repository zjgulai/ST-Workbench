"""ST-Workbench v5.0 Wave 3 四-Sheet 业务交付大宽表导出与独立自检审计器。

护栏：
- 零工程黑话：所有内部枚举均映射为业务中文，并由审计器全单元格二次扫描；
- 公式注入防护：以 ``=`` / ``+`` / ``-`` / ``@`` / ``\\t`` / ``\\r`` 开头的字符串前置 ``'``，
  ``#`` 开头的 Hashtag 保持原样；
- IG 零死链双重守卫：剥离 ``instagram.com/p/<纯数字>`` 链接；
- 紧凑 ``#Hashtag`` 双重守卫：首列统一经 ``ensure_compact_hashtag`` 归一化并保留 NFC 变音符；
- 变音双拼共存：法国池内按去重音词干识别独立共存变体；
- Sheet 3 严控核心 5 品线 + ``Working Moms``，双重剔除小品线与无有效内容词条；
  US TK 基准与两年爆款行仅收录 ``platform == "tiktok"`` 主行，消除 IG/YT 重复展示。
"""

from __future__ import annotations

import io
import itertools
import re
import unicodedata
import uuid
from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Final

from openpyxl import Workbook, load_workbook  # type: ignore[import-untyped]
from openpyxl.styles import (  # type: ignore[import-untyped]
    Alignment,
    Border,
    Font,
    PatternFill,
    Side,
)
from openpyxl.utils import get_column_letter  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.topic_radar_constants import (
    CORE_FIVE_PRODUCT_LINES,
    PRODUCT_LINES,
    classify_cross_domain_viral_noise,
    ensure_compact_hashtag,
    is_compact_hashtag,
    locale_to_country,
    platform_default_stat_caliber,
    platform_to_short_code,
    word_type_to_tag_type,
)

SHEET_1_FR_POOL: Final[str] = "01_法国完整候选池大宽表"
SHEET_2_WORKING_MOMS: Final[str] = "02_职场妈妈_WorkingMoms专题池"
SHEET_3_TK2Y_EU_VARIANTS: Final[str] = "03_TK两年爆款与欧站变体验证池"
SHEET_4_EXCLUDED_NO_CONTENT: Final[str] = "04_无有效内容自动排除清单"

SHEET_2_BANNER_TEXT: Final[str] = (
    "说明：职场妈妈（Working Moms）属跨品线超级人群池，同一标签跨产品可复用，"
    "跨品线汇总时量级不可累加；小语种变体须由当地业务方校验后转正。"
)

SHEET_1_HEADERS: Final[tuple[str, ...]] = (
    "Hashtag（紧凑规范）", "增量来源", "来源业务搜索词", "适用国家", "社媒平台",
    "所属核心品线", "细分品类", "人群与场景（含推理）", "关联核心品线（不累加）", "标签类型",
    "原生声量主口径", "声量口径说明", "辅口径（均互动/作品数/样本播放）", "共现原帖数",
    "帖子补充自然短语", "Top原帖证据链接（IG零死链）", "本地校验状态", "变音双拼共存提示",
    "美国打法参考信号",
)

SHEET_2_HEADERS: Final[tuple[str, ...]] = (
    "Hashtag（紧凑规范）", "关联核心品线（跨品线复用不累加）", "本地校验状态",
    "原生变体/来源搜索词", "适用国家", "社媒平台", "原生声量主口径", "声量口径说明",
    "共现原帖/视频数", "辅口径（均互动/样本播放）", "帖子补充自然短语", "Top原帖证据链接",
    "增量来源", "专家补充标记",
)

SHEET_3_HEADERS: Final[tuple[str, ...]] = (
    "Hashtag（紧凑规范）", "增量来源", "所属核心品线/专题", "细分品类",
    "关联核心品线（不累加）", "美国参考搜索词/原标签", "美国两年常青回填视频数",
    "平台累计Views", "平台累计Posts", "广告生态判定", "欧站适用国家",
    "欧站本土原生搜索词", "欧站实网样本视频数", "欧站实网样本累计播放量",
    "本地校验状态", "原片证据链接", "数据口径说明",
)

SHEET_4_HEADERS: Final[tuple[str, ...]] = (
    "候选词条/变体", "紧凑Hashtag标识", "适用国家", "社媒平台", "所属核心品线/专题",
    "来源轨道", "排除原因", "本地校验状态", "自动日更状态", "检测排除时间",
)

FORBIDDEN_ENGINEERING_JARGON: Final[tuple[str, ...]] = (
    "business_seed", "tk_category_2y_top_videos", "ig_post_expansion",
    "yt_video_expansion", "tt_keyword_expansion", "cross_market_variant",
    "offline_fixture", "live_monid", "live_tikhub", "manual_import", "monid_proxy",
    "out_of_scope_minor_line", "excluded_no_content", "sample_window_cooccurrence",
    "authoritative_seed_retained", "tt_sample_cumulative_plays", "us_tk_platform_total",
    "pending_platform_verify", "out_of_scope_cross_domain_noise", "cross_domain_viral_noise",
)

_JARGON_REPLACEMENTS: Final[tuple[tuple[str, str], ...]] = (
    ("tk_category_2y_top_videos", "TK两年爆款聚合"),
    ("authoritative_seed_retained", "业务原表权威声量保留"),
    ("sample_window_cooccurrence", "样本窗口共现统计"),
    ("tt_sample_cumulative_plays", "实网样本视频累计播放"),
    ("out_of_scope_cross_domain_noise", "跨界噪音已排除"),
    ("cross_domain_viral_noise", "跨界高播噪音"),
    ("out_of_scope_minor_line", "非核心小品线"),
    ("pending_platform_verify", "未获取本平台声量，待实网采集"),
    ("us_tk_platform_total", "美国TK平台累计基准"),
    ("cross_market_variant", "欧站小语种变体"),
    ("tt_keyword_expansion", "三平台共现扩词"),
    ("excluded_no_content", "无有效内容已自动排除"),
    ("ig_post_expansion", "三平台共现扩词"),
    ("yt_video_expansion", "三平台共现扩词"),
    ("offline_fixture", "离线种子"),
    ("business_seed", "业务原表存量验证"),
    ("manual_import", "业务原表导入"),
    ("offline_seed", "业务原表存量验证"),
    ("live_tikhub", "实网直连采集"),
    ("monid_proxy", "实网代理通道"),
    ("live_monid", "实网代理采集"),
)

_TRACK_TO_INCREMENT_SOURCE: Final[dict[str, str]] = {
    "business_seed": "业务原表存量验证", "offline_seed": "业务原表存量验证",
    "tk_category_2y_top_videos": "TK两年爆款聚合", "ig_post_expansion": "三平台共现新发现",
    "yt_video_expansion": "三平台共现新发现", "tt_keyword_expansion": "三平台共现新发现",
    "cross_market_variant": "欧站小语种变体",
}

_EXCLUDED_TRACK_TO_ZH: Final[dict[str, str]] = {
    "eu_variants": "欧站小语种变体", "cross_market_variant": "欧站小语种变体",
    "fr_3platform": "三平台共现扩词", "ig_post_expansion": "三平台共现扩词",
    "yt_video_expansion": "三平台共现扩词", "tt_keyword_expansion": "三平台共现扩词",
    "tk_category_2y_top_videos": "TK两年爆款聚合", "tk_2y": "TK两年爆款聚合",
    "business_seed": "业务原表存量验证", "offline_seed": "业务原表存量验证",
}

_CALIBER_TYPE_TO_ZH: Final[dict[str, str]] = {
    "authoritative_seed_retained": "业务原表权威声量保留（未被样本窗口覆盖）",
    "sample_window_cooccurrence": "样本窗口共现统计（非全网累计总量）",
    "tt_sample_cumulative_plays": "实网样本视频累计播放量（非全网累计总量）",
    "us_tk_platform_total": "美国TK平台累计基准（需欧站本土化验证）",
    "pending_platform_verify": "未获取本平台声量，待实网采集",
}

_BANNED_SHEET3_TAGS: Final[frozenset[str]] = frozenset({"#kidscartoon", "#reborn"})
_EU_SIX_COUNTRIES: Final[frozenset[str]] = frozenset({"FR", "UK", "DE", "IT", "ES", "PL"})
_COUNTRY_ORDER: Final[dict[str, int]] = {
    "FR": 0, "UK": 1, "DE": 2, "IT": 3, "ES": 4, "PL": 5, "US": 6, "NL": 7, "Global": 8,
}

_BROKEN_IG_NUMERIC_RE: Final[re.Pattern[str]] = re.compile(
    r"instagram\.com/p/\d+(?:/|$|\?)", re.IGNORECASE
)
_FORMULA_PREFIXES: Final[tuple[str, ...]] = ("=", "+", "-", "@", "\t", "\r")
_ILLEGAL_XML_CTRL_RE: Final[re.Pattern[str]] = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")

_HEADER_FILL = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
_HEADER_FONT = Font(bold=True, color="FFFFFF", size=10)
_BANNER_FILL = PatternFill(start_color="E2E8F0", end_color="E2E8F0", fill_type="solid")
_BANNER_FONT = Font(bold=True, color="0F172A", size=10)
_DATA_FONT = Font(color="0F172A", size=10)
_ZEBRA_FILL = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
_THIN_SIDE = Side(border_style="thin", color="CBD5E1")
_CELL_BORDER = Border(left=_THIN_SIDE, right=_THIN_SIDE, top=_THIN_SIDE, bottom=_THIN_SIDE)
_HEADER_ALIGN = Alignment(horizontal="center", vertical="center", wrap_text=True)
_DATA_ALIGN_WRAP = Alignment(horizontal="left", vertical="top", wrap_text=True)
_DATA_ALIGN_NUM = Alignment(horizontal="right", vertical="top", wrap_text=False)
_BANNER_ALIGN = Alignment(horizontal="left", vertical="center", wrap_text=True)


def _nfc(value: Any) -> str:
    return "" if value is None else unicodedata.normalize("NFC", str(value)).strip()


def _scrub_jargon(text: str) -> str:
    if not text:
        return ""
    raw = _ILLEGAL_XML_CTRL_RE.sub("", unicodedata.normalize("NFC", text))
    # Preserve leading \t/\r so formula-injection guard prefixes them with '.
    lead = "\t" if raw.startswith("\t") else ("\r" if raw.startswith("\r") else "")
    cleaned = raw.strip()
    if not cleaned:
        return ""
    for token, zh_label in _JARGON_REPLACEMENTS:
        if token in cleaned.lower():
            cleaned = re.sub(re.escape(token), zh_label, cleaned, flags=re.IGNORECASE)
    return lead + cleaned


def _guard_cell_value(value: Any) -> Any:
    if isinstance(value, str):
        cleaned = _ILLEGAL_XML_CTRL_RE.sub("", value)
        return "'" + cleaned if cleaned.startswith(_FORMULA_PREFIXES) else cleaned
    return value


def _raw_metrics(item: TopicRadarItem) -> dict[str, Any]:
    return dict(item.raw_metrics) if isinstance(item.raw_metrics, Mapping) else {}


def _is_excluded(item: TopicRadarItem) -> bool:
    return _raw_metrics(item).get("excluded_no_content") is True


def _is_minor_line(item: TopicRadarItem) -> bool:
    return _raw_metrics(item).get("out_of_scope_minor_line") is True


def _is_cross_domain_noise(item: TopicRadarItem) -> bool:
    m = _raw_metrics(item)
    return (
        m.get("out_of_scope_cross_domain_noise") is True
        or m.get("cross_domain_viral_noise") is True
    )


def _item_country(item: TopicRadarItem) -> str:
    raw = _nfc(item.country_code)
    if raw:
        upper = raw.upper()
        return "UK" if upper == "GB" else ("Global" if upper == "GLOBAL" else upper)
    locale = _nfc(item.locale)
    if locale.lower() in {"en-us", "us"}:
        return "US"
    return locale_to_country(locale) if locale else "Global"


def _is_fr_item(item: TopicRadarItem) -> bool:
    raw_country = _nfc(item.country_code).upper()
    return raw_country == "FR" if raw_country else _nfc(item.locale).lower() == "fr-fr"


def _format_compact_tag(item: TopicRadarItem) -> str:
    raw = _nfc(item.keyword) or _nfc(item.seed_keyword) or _nfc(item.source_search_keyword)
    compact = ensure_compact_hashtag(raw) if raw else "#"
    if compact == "#" and _nfc(item.source_search_keyword):
        return ensure_compact_hashtag(_nfc(item.source_search_keyword))
    return compact


def _accent_strip_stem(tag: str) -> str:
    nfc = _nfc(tag)
    body = nfc[1:] if nfc.startswith("#") else nfc
    decomposed = unicodedata.normalize("NFD", body)
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn").lower()


def _has_inferred_wm(metrics: Mapping[str, Any]) -> bool:
    inferred = metrics.get("inferred_scenes")
    return isinstance(inferred, list) and any(_nfc(s).lower() == "working moms" for s in inferred)


def _is_working_moms_item(item: TopicRadarItem) -> bool:
    if _nfc(item.scene_tag).lower() == "working moms":
        return True
    if _has_inferred_wm(_raw_metrics(item)):
        return True
    return any(_nfc(aud) == "职场妈妈" for aud in (item.target_audiences or []))


def _extract_valid_links(item: TopicRadarItem, *, limit: int = 3) -> str:
    links: list[str] = []
    seen: set[str] = set()
    for post in item.sample_posts or []:
        if not isinstance(post, Mapping):
            continue
        url = _nfc(post.get("url"))
        if not url or not url.lower().startswith(("http://", "https://")):
            continue
        if _BROKEN_IG_NUMERIC_RE.search(url) or url.lower() in seen:
            continue
        seen.add(url.lower())
        links.append(_scrub_jargon(url))
        if len(links) >= limit:
            break
    return "\n".join(links)


def _resolve_increment_source(item: TopicRadarItem) -> str:
    explicit = _nfc(_raw_metrics(item).get("increment_source"))
    if explicit:
        return _scrub_jargon(explicit)
    track = _nfc(item.discovery_track).lower()
    if track in _TRACK_TO_INCREMENT_SOURCE:
        return _TRACK_TO_INCREMENT_SOURCE[track]
    return "TK两年爆款聚合" if _item_country(item) == "US" else "业务原表存量验证"


def _resolve_local_status(item: TopicRadarItem) -> str:
    explicit = _nfc(_raw_metrics(item).get("local_validation_status"))
    if explicit:
        return _scrub_jargon(explicit)
    if _is_excluded(item):
        return "无有效内容已自动排除"
    country = _item_country(item)
    track = _nfc(item.discovery_track).lower()
    if track == "cross_market_variant":
        return "待当地业务方校验"
    if country == "US":
        return "美国跨市场参考（需本土化变体）"
    if country == "FR" and track in {"business_seed", "offline_seed", ""}:
        return "法国业务原表已核验"
    return "实网共现待业务复核"


def _resolve_related_lines(item: TopicRadarItem) -> str:
    raw_lines = _raw_metrics(item).get("related_product_lines")
    if not isinstance(raw_lines, list):
        return ""
    norm_set = {_nfc(v) for v in raw_lines}
    return "、".join(line for line in PRODUCT_LINES if line in norm_set)


def _resolve_sub_category(item: TopicRadarItem) -> str:
    parts: list[str] = []
    seen: set[str] = set()
    for candidate in (*(item.applicable_categories or []), item.sub_scenario):
        text = _scrub_jargon(_nfc(candidate))
        if text and text.lower() not in seen:
            seen.add(text.lower())
            parts.append(text)
    return "、".join(parts)


def _resolve_scenes_display(item: TopicRadarItem) -> str:
    metrics = _raw_metrics(item)
    counts = metrics.get("scene_evidence_counts")
    counts_map = counts if isinstance(counts, Mapping) else {}
    parts: list[str] = []
    seen: set[str] = set()

    def _add(label: str) -> None:
        cleaned = _scrub_jargon(label)
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            parts.append(cleaned)

    if _nfc(item.scene_tag):
        _add(_nfc(item.scene_tag))
    inferred = metrics.get("inferred_scenes")
    if isinstance(inferred, list):
        for scene in inferred:
            scene_text = _nfc(scene)
            if not scene_text:
                continue
            ev_count = _positive_int(counts_map.get(scene_text))
            _add(f"{scene_text}（推理{ev_count}帖）" if ev_count > 0 else f"{scene_text}（推理）")
    for aud in item.target_audiences or []:
        _add(_nfc(aud))
    return "、".join(parts)


def _resolve_supplemental_keywords(item: TopicRadarItem) -> str:
    raw = _raw_metrics(item).get("supplemental_keywords")
    if not isinstance(raw, list):
        return ""
    phrases: list[str] = []
    seen: set[str] = set()
    for entry in raw:
        text = _scrub_jargon(_nfc(entry)).lstrip("#").strip()
        if text and text.lower() not in seen:
            seen.add(text.lower())
            phrases.append(text)
    return "、".join(phrases)


def _resolve_primary_volume(item: TopicRadarItem) -> int | str:
    caliber = _nfc(item.stat_caliber) or platform_default_stat_caliber(item.platform)
    return "不可获取" if caliber == "不可获取" else int(item.primary_volume or 0)


def _resolve_caliber_note(item: TopicRadarItem) -> str:
    note = _scrub_jargon(_nfc(item.volume_caliber_note))
    if note:
        return note
    caliber_type = _nfc(_raw_metrics(item).get("volume_caliber_type")).lower()
    if caliber_type in _CALIBER_TYPE_TO_ZH:
        return _CALIBER_TYPE_TO_ZH[caliber_type]
    defaults = {
        "instagram": "IG主口径为关联帖子量", "tiktok": "TT主口径为累计播放量",
        "youtube": "YT主口径为关联视频量", "facebook": "FB仅支持手工维护口径",
    }
    return defaults.get(_nfc(item.platform).lower(), "以平台原生主口径为准")


def _positive_int(val: Any) -> int:
    ok = isinstance(val, (int, float)) and not isinstance(val, bool)
    return int(val) if ok and int(val) > 0 else 0


def _resolve_aux_metrics(item: TopicRadarItem) -> str:
    metrics = _raw_metrics(item)
    sec = int(item.secondary_volume or 0)
    platform = _nfc(item.platform).lower()
    parts: list[str] = []
    if platform == "instagram":
        eng_val = _positive_int(metrics.get("avg_engagement")) or sec
        if eng_val > 0:
            parts.append(f"均互动 {eng_val:,}")
    elif platform == "tiktok":
        if sec > 0:
            parts.append(f"作品/样本数 {sec:,}")
        sample_plays = _positive_int(metrics.get("sample_total_plays"))
        if sample_plays > 0:
            parts.append(f"样本播放 {sample_plays:,}")
    elif platform == "youtube":
        if sec > 0:
            parts.append(f"播放量 {sec:,}")
        sample_views = _positive_int(metrics.get("sample_total_views"))
        if sample_views > 0:
            parts.append(f"样本播放 {sample_views:,}")
    elif sec > 0:
        parts.append(f"辅口径 {sec:,}")
    return "；".join(parts)


def _resolve_cooccurrence_count(item: TopicRadarItem) -> int:
    sample_cnt = _positive_int(_raw_metrics(item).get("sample_post_count"))
    return _positive_int(item.source_video_count) or sample_cnt


def _extract_us_bench_fields(item: TopicRadarItem) -> tuple[str, int, int, int, str]:
    bench = _raw_metrics(item).get("us_tk_benchmark")
    bench_map = bench if isinstance(bench, Mapping) else {}
    return (
        _scrub_jargon(str(item.source_search_keyword or item.keyword or "")),
        int(bench_map.get("backfill_video_count") or item.source_video_count or 0),
        int(bench_map.get("platform_total_views") or item.primary_volume or 0),
        int(bench_map.get("platform_total_posts") or item.secondary_volume or 0),
        _scrub_jargon(_nfc(bench_map.get("ad_ecology_label"))),
    )


def _is_us_tk_row(item: TopicRadarItem) -> bool:
    track = _nfc(item.discovery_track).lower()
    has_bench = isinstance(_raw_metrics(item).get("us_tk_benchmark"), Mapping)
    if track == "cross_market_variant" and _item_country(item) in _EU_SIX_COUNTRIES:
        return has_bench
    return (
        _item_country(item) == "US"
        or track == "tk_category_2y_top_videos"
        or _nfc(item.reference_market).upper() == "US"
        or has_bench
    )


def _build_us_benchmark_index(items: Sequence[TopicRadarItem]) -> dict[str, TopicRadarItem]:
    index: dict[str, TopicRadarItem] = {}
    for item in items:
        if _is_sheet3_minor_or_noise(item):
            continue
        if not _is_us_tk_row(item) or _nfc(item.platform).lower() != "tiktok":
            continue
        key = _format_compact_tag(item).lower()
        prev = index.get(key)
        if prev is None or int(item.primary_volume or 0) > int(prev.primary_volume or 0):
            index[key] = item
    return index


def _format_us_signal(item: TopicRadarItem, us_index: Mapping[str, TopicRadarItem]) -> str:
    if isinstance(_raw_metrics(item).get("us_tk_benchmark"), Mapping):
        _, backfill, views, _, ad_eco = _extract_us_bench_fields(item)
        base = f"美国对标：播放 {views:,}，回填 {backfill}条"
        return f"{base}（{ad_eco}）" if ad_eco else base
    matched = us_index.get(_format_compact_tag(item).lower())
    if matched is None:
        return "无直接美国对标"
    _, backfill, views, _, _ = _extract_us_bench_fields(matched)
    return f"美国同词参考：播放 {views:,}，2年回填 {backfill}条"


def _compute_twin_notes(pool1_items: Sequence[TopicRadarItem]) -> dict[str, str]:
    by_stem: dict[str, list[str]] = defaultdict(list)
    seen_lower: set[str] = set()
    for item in pool1_items:
        tag_lower = _format_compact_tag(item).lower()
        if tag_lower in seen_lower or tag_lower == "#":
            continue
        seen_lower.add(tag_lower)
        by_stem[_accent_strip_stem(tag_lower)].append(tag_lower)
    notes: dict[str, str] = {}
    for tags in by_stem.values():
        ordered = sorted(tags)
        if len(ordered) < 2:
            notes[ordered[0]] = "单一拼写"
        else:
            for tag_lower in ordered:
                others = [t for t in ordered if t != tag_lower]
                notes[tag_lower] = f"与 {'、'.join(others)} 变音双拼独立共存"
    return notes


def _is_sheet3_minor_or_noise(item: TopicRadarItem) -> bool:
    if _is_excluded(item) or _is_minor_line(item) or _is_cross_domain_noise(item):
        return True
    if _format_compact_tag(item).lower() in _BANNED_SHEET3_TAGS:
        return True
    metrics = _raw_metrics(item)
    bench = metrics.get("us_tk_benchmark")
    rec_line = _nfc(bench.get("recommended_product_line")) if isinstance(bench, Mapping) else ""
    line_candidates = (
        _nfc(item.product_line), _nfc(metrics.get("raw_product_line")), rec_line
    )
    return any("玩具早教" in line for line in line_candidates)


def _is_sheet3_eligible(item: TopicRadarItem) -> bool:
    if _is_sheet3_minor_or_noise(item):
        return False
    track = _nfc(item.discovery_track).lower()
    is_us = _is_us_tk_row(item)
    if is_us and _nfc(item.platform).lower() != "tiktok":
        return False
    in_scope = is_us or track == "cross_market_variant"
    in_core = _nfc(item.product_line) in CORE_FIVE_PRODUCT_LINES
    return in_scope and (in_core or _is_working_moms_item(item))


def _display_width(value: Any) -> int:
    text = "" if value is None else str(value)
    lines = text.splitlines() or [""]
    widths = [
        sum(2 if unicodedata.east_asian_width(ch) in {"W", "F"} else 1 for ch in line)
        for line in lines
    ]
    return max(widths, default=0)


def _style_worksheet(
    ws: Any,
    headers: Sequence[str],
    rows: Sequence[Sequence[Any]],
    *,
    header_row_idx: int = 1,
    banner_text: str | None = None,
) -> None:
    col_count = len(headers)
    last_col = get_column_letter(col_count)
    if banner_text is not None:
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=col_count)
        bc = ws.cell(row=1, column=1, value=_guard_cell_value(banner_text))
        bc.fill, bc.font = _BANNER_FILL, _BANNER_FONT
        bc.alignment, bc.border = _BANNER_ALIGN, _CELL_BORDER
        ws.row_dimensions[1].height = 34

    for col_idx, header in enumerate(headers, start=1):
        cell = ws.cell(row=header_row_idx, column=col_idx, value=_guard_cell_value(header))
        cell.fill, cell.font = _HEADER_FILL, _HEADER_FONT
        cell.alignment, cell.border = _HEADER_ALIGN, _CELL_BORDER
    ws.row_dimensions[header_row_idx].height = 28

    for row_offset, row_values in enumerate(rows, start=1):
        excel_row = header_row_idx + row_offset
        is_zebra = row_offset % 2 == 0
        for col_idx, raw_val in enumerate(row_values, start=1):
            cell = ws.cell(row=excel_row, column=col_idx, value=_guard_cell_value(raw_val))
            cell.font, cell.border = _DATA_FONT, _CELL_BORDER
            if is_zebra:
                cell.fill = _ZEBRA_FILL
            if isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool):
                cell.alignment, cell.number_format = _DATA_ALIGN_NUM, "#,##0"
            else:
                cell.alignment = _DATA_ALIGN_WRAP

    ws.freeze_panes = f"A{header_row_idx + 1}"
    ws.auto_filter.ref = f"A{header_row_idx}:{last_col}{header_row_idx + len(rows)}"
    for col_idx, header in enumerate(headers, start=1):
        max_w = _display_width(header) + 4
        for row_values in rows[:200]:
            max_w = max(max_w, _display_width(row_values[col_idx - 1]) + 2)
        ws.column_dimensions[get_column_letter(col_idx)].width = max(12, min(max_w, 48))


def _build_sheet1_rows(
    items: Sequence[TopicRadarItem], us_index: Mapping[str, TopicRadarItem]
) -> list[list[Any]]:
    pool1 = [
        it for it in items
        if _is_fr_item(it) and not _is_excluded(it) and not _is_minor_line(it)
        and not _is_cross_domain_noise(it)
        and _format_compact_tag(it).lower() not in _BANNED_SHEET3_TAGS
    ]
    pool1.sort(
        key=lambda it: (
            _nfc(it.product_line) or "zzz", _nfc(it.platform),
            -int(it.primary_volume or 0), -_resolve_cooccurrence_count(it),
            _format_compact_tag(it).lower(),
        )
    )
    twin_notes = _compute_twin_notes(pool1)
    rows: list[list[Any]] = []
    for item in pool1:
        tag = _format_compact_tag(item)
        tag_type = _nfc(item.tag_type) or word_type_to_tag_type(item.word_type)
        fallback_line = "跨品线" if _is_working_moms_item(item) else ""
        core_line = _scrub_jargon(_nfc(item.product_line)) or fallback_line
        rows.append([
            tag, _resolve_increment_source(item),
            _scrub_jargon(str(item.source_search_keyword or item.seed_keyword or "")),
            "FR", platform_to_short_code(item.platform), core_line,
            _resolve_sub_category(item), _resolve_scenes_display(item),
            _resolve_related_lines(item), _scrub_jargon(tag_type),
            _resolve_primary_volume(item), _resolve_caliber_note(item),
            _resolve_aux_metrics(item), _resolve_cooccurrence_count(item),
            _resolve_supplemental_keywords(item), _extract_valid_links(item),
            _resolve_local_status(item), twin_notes.get(tag.lower(), "单一拼写"),
            _format_us_signal(item, us_index),
        ])
    return rows


def _build_sheet2_rows(items: Sequence[TopicRadarItem]) -> list[list[Any]]:
    wm_items = [
        it for it in items
        if not _is_excluded(it) and not _is_minor_line(it)
        and not _is_cross_domain_noise(it) and _is_working_moms_item(it)
        and _format_compact_tag(it).lower() not in _BANNED_SHEET3_TAGS
    ]
    wm_items.sort(
        key=lambda it: (
            _COUNTRY_ORDER.get(_item_country(it), 99),
            0 if _raw_metrics(it).get("is_working_moms_expert_supplement") else 1,
            _nfc(it.platform), -int(it.primary_volume or 0),
            -_resolve_cooccurrence_count(it), _format_compact_tag(it).lower(),
        )
    )
    rows: list[list[Any]] = []
    for item in wm_items:
        metrics = _raw_metrics(item)
        if metrics.get("is_working_moms_expert_supplement") is True:
            expert_flag = "是（法国专家补充）"
        elif _nfc(item.scene_tag).lower() != "working moms" and _has_inferred_wm(metrics):
            expert_flag = "否（帖子场景推理）"
        elif _nfc(item.discovery_track).lower() == "cross_market_variant":
            expert_flag = "否（欧站原生变体）"
        else:
            expert_flag = "否（业务原表/共现）"
        rows.append([
            _format_compact_tag(item), _resolve_related_lines(item), _resolve_local_status(item),
            _scrub_jargon(str(item.source_search_keyword or item.seed_keyword or "")),
            _item_country(item), platform_to_short_code(item.platform),
            _resolve_primary_volume(item), _resolve_caliber_note(item),
            _resolve_cooccurrence_count(item), _resolve_aux_metrics(item),
            _resolve_supplemental_keywords(item), _extract_valid_links(item),
            _resolve_increment_source(item), expert_flag,
        ])
    return rows


def _build_sheet3_rows(
    items: Sequence[TopicRadarItem], us_index: Mapping[str, TopicRadarItem]
) -> list[list[Any]]:
    eligible = [item for item in items if _is_sheet3_eligible(item)]
    eligible.sort(
        key=lambda it: (
            0 if _is_us_tk_row(it) else 1,
            _COUNTRY_ORDER.get(_item_country(it), 99),
            _nfc(it.product_line) or "zzz", -int(it.primary_volume or 0),
            _format_compact_tag(it).lower(),
        )
    )
    rows: list[list[Any]] = []
    for item in eligible:
        country = _item_country(item)
        track = _nfc(item.discovery_track).lower()
        is_eu_variant = country in _EU_SIX_COUNTRIES and track == "cross_market_variant"
        is_us = _is_us_tk_row(item) and not is_eu_variant
        core_label = _scrub_jargon(_nfc(item.product_line))
        if (not core_label or core_label == "跨品线") and _is_working_moms_item(item):
            core_label = "跨品线（Working Moms）"

        us_src = item if is_us else us_index.get(_format_compact_tag(item).lower())
        us_cols: tuple[str, int | str, int | str, int | str, str] = (
            _extract_us_bench_fields(us_src) if us_src is not None else ("", "", "", "", "")
        )
        eu_cols: tuple[str, str, int | str, int | str] = (
            (country, _scrub_jargon(str(item.source_search_keyword or item.keyword or "")),
             int(item.source_video_count or 0), int(item.primary_volume or 0))
            if is_eu_variant else ("", "", "", "")
        )
        caliber_note = _resolve_caliber_note(item)
        if is_us and "仅收录TT主行" not in caliber_note:
            caliber_note = f"{caliber_note}；仅收录TT主行，已剔除IG/YT重复行"
        rows.append([
            _format_compact_tag(item), _resolve_increment_source(item), core_label,
            _resolve_sub_category(item), _resolve_related_lines(item),
            *us_cols, *eu_cols,
            _resolve_local_status(item), _extract_valid_links(item), caliber_note,
        ])
    return rows


def _build_sheet4_rows(items: Sequence[TopicRadarItem]) -> list[list[Any]]:
    excluded = [item for item in items if _is_excluded(item)]
    excluded.sort(
        key=lambda it: (
            _COUNTRY_ORDER.get(_item_country(it), 99),
            _nfc(_raw_metrics(it).get("excluded_at")),
            _nfc(it.source_search_keyword or it.keyword).lower(),
        )
    )
    rows: list[list[Any]] = []
    for item in excluded:
        metrics = _raw_metrics(item)
        raw_track = _nfc(metrics.get("excluded_track")) or _nfc(item.discovery_track)
        track_zh = (
            _EXCLUDED_TRACK_TO_ZH.get(raw_track.lower(), _scrub_jargon(raw_track))
            or "欧站小语种变体"
        )
        reason = _scrub_jargon(_nfc(metrics.get("excluded_reason"))) or "检索返回0条有效母婴内容"
        core_label = _scrub_jargon(_nfc(item.product_line)) or (
            "跨品线（Working Moms）" if _is_working_moms_item(item) else "核心候选池"
        )
        kw_display = str(item.source_search_keyword or item.seed_keyword or item.keyword or "")
        rows.append([
            _scrub_jargon(kw_display),
            _format_compact_tag(item), _item_country(item), platform_to_short_code(item.platform),
            core_label, track_zh, reason, "无有效内容已自动排除",
            "已关闭（零后续额度消耗）", _scrub_jargon(_nfc(metrics.get("excluded_at"))),
        ])
    return rows


def build_v5_wide_table_xlsx(
    items: Sequence[TopicRadarItem], *, exported_at: datetime | None = None
) -> bytes:
    """生成 4-Sheet 业务交付大宽表 ``.xlsx`` 字节流。"""
    del exported_at
    wb = Workbook()
    ws1 = wb.active
    ws1.title = SHEET_1_FR_POOL
    ws2 = wb.create_sheet(title=SHEET_2_WORKING_MOMS)
    ws3 = wb.create_sheet(title=SHEET_3_TK2Y_EU_VARIANTS)
    ws4 = wb.create_sheet(title=SHEET_4_EXCLUDED_NO_CONTENT)
    us_index = _build_us_benchmark_index(items)
    _style_worksheet(ws1, SHEET_1_HEADERS, _build_sheet1_rows(items, us_index))
    _style_worksheet(
        ws2, SHEET_2_HEADERS, _build_sheet2_rows(items),
        header_row_idx=2, banner_text=SHEET_2_BANNER_TEXT,
    )
    _style_worksheet(ws3, SHEET_3_HEADERS, _build_sheet3_rows(items, us_index))
    _style_worksheet(ws4, SHEET_4_HEADERS, _build_sheet4_rows(items))
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def audit_v5_wide_table_xlsx(source: bytes | str | Path) -> dict[str, Any]:
    """只读重开 `.xlsx` 并独立审计格式、死链、变音双拼、小品线泄露与工程黑话。"""
    if isinstance(source, (bytes, bytearray)):
        raw_bytes = bytes(source)
        file_size_bytes = len(raw_bytes)
        wb = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
    else:
        path = Path(source)
        file_size_bytes = path.stat().st_size
        wb = load_workbook(path, read_only=True, data_only=True)

    sheets_report: dict[str, dict[str, Any]] = {}
    spaced_hashtag_count = 0
    broken_numeric_ig_links = 0
    minor_line_leak_count = 0
    cross_domain_pet_noise_count = 0
    engineering_jargon_hits: list[dict[str, str]] = []
    sheet1_tags_lower: set[str] = set()
    working_moms_countries: set[str] = set()
    excluded_sheet_rows = 0

    try:
        for name in wb.sheetnames:
            all_rows = [list(row) for row in wb[name].iter_rows(values_only=True)]
            header_idx = 1 if name == SHEET_2_WORKING_MOMS else 0
            hdr_raw = all_rows[header_idx] if len(all_rows) > header_idx else []
            headers = [_nfc(c) for c in hdr_raw]
            data_rows = [
                r for r in all_rows[header_idx + 1 :]
                if any(c is not None and str(c).strip() != "" for c in r)
            ]
            samples = [
                [("" if c is None else c) for c in r[: len(headers)]] for r in data_rows[:3]
            ]
            sheets_report[name] = {
                "rows": len(data_rows), "cols": len(headers),
                "headers": headers, "sample_rows": samples,
            }
            for r_idx, row in enumerate(all_rows, start=1):
                for c_idx, cell in enumerate(row, start=1):
                    if cell is None:
                        continue
                    text = str(cell)
                    if _BROKEN_IG_NUMERIC_RE.search(text):
                        broken_numeric_ig_links += 1
                    lower = text.lower()
                    for token in FORBIDDEN_ENGINEERING_JARGON:
                        if token in lower:
                            engineering_jargon_hits.append({
                                "sheet": name, "row": str(r_idx),
                                "col": str(c_idx), "token": token,
                            })
            if name in {SHEET_1_FR_POOL, SHEET_2_WORKING_MOMS, SHEET_3_TK2Y_EU_VARIANTS}:
                for row in data_rows:
                    tag_val = _nfc(row[0] if row else "")
                    if not is_compact_hashtag(tag_val):
                        spaced_hashtag_count += 1
                    elif name == SHEET_1_FR_POOL:
                        sheet1_tags_lower.add(tag_val.lower())
                    if classify_cross_domain_viral_noise(tag_val)[0]:
                        cross_domain_pet_noise_count += 1
            if name == SHEET_2_WORKING_MOMS:
                c_col = headers.index("适用国家") if "适用国家" in headers else 4
                working_moms_countries.update(
                    _nfc(row[c_col]) for row in data_rows if c_col < len(row) and _nfc(row[c_col])
                )
            elif name == SHEET_3_TK2Y_EU_VARIANTS:
                for row in data_rows:
                    for cell in row:
                        text = _nfc(cell)
                        low = text.lower()
                        if "#kidscartoon" in low or "#reborn" in low or "玩具早教" in text:
                            minor_line_leak_count += 1
            elif name == SHEET_4_EXCLUDED_NO_CONTENT:
                excluded_sheet_rows = len(data_rows)
    finally:
        wb.close()

    by_stem: dict[str, list[str]] = defaultdict(list)
    for tag_lower in sorted(sheet1_tags_lower):
        by_stem[_accent_strip_stem(tag_lower)].append(tag_lower)
    nfc_twin_pairs_found = [
        [p[0], p[1]]
        for tags in by_stem.values()
        if len(tags) >= 2
        for p in itertools.combinations(sorted(tags), 2)
    ]
    return {
        "file_size_bytes": file_size_bytes,
        "sheets": sheets_report,
        "spaced_hashtag_count": spaced_hashtag_count,
        "broken_numeric_ig_links": broken_numeric_ig_links,
        "nfc_twin_pairs_found": nfc_twin_pairs_found,
        "working_moms_countries": sorted(working_moms_countries),
        "minor_line_leak_count": minor_line_leak_count,
        "cross_domain_pet_noise_count": cross_domain_pet_noise_count,
        "excluded_sheet_rows": excluded_sheet_rows,
        "engineering_jargon_hits": engineering_jargon_hits,
        "engineering_jargon_hit_count": len(engineering_jargon_hits),
    }


async def export_v5_candidate_pool_xlsx(
    session: AsyncSession, workspace_id: uuid.UUID, *, output_path: Path | None = None
) -> tuple[bytes, dict[str, Any]]:
    """从数据库读取工作空间全部话题条目并导出 4-Sheet 交付大宽表与审计摘要。"""
    stmt = select(TopicRadarItem).where(TopicRadarItem.workspace_id == workspace_id)
    items = list((await session.execute(stmt)).scalars().all())
    xlsx_bytes = build_v5_wide_table_xlsx(items, exported_at=datetime.now(UTC))
    if output_path is not None:
        resolved = Path(output_path)
        resolved.parent.mkdir(parents=True, exist_ok=True)
        resolved.write_bytes(xlsx_bytes)
    stats = audit_v5_wide_table_xlsx(xlsx_bytes)
    stats["source_item_count"] = len(items)
    if output_path is not None:
        stats["output_path"] = str(Path(output_path))
    return xlsx_bytes, stats


__all__ = [
    "FORBIDDEN_ENGINEERING_JARGON", "SHEET_1_FR_POOL", "SHEET_1_HEADERS",
    "SHEET_2_BANNER_TEXT", "SHEET_2_HEADERS", "SHEET_2_WORKING_MOMS",
    "SHEET_3_HEADERS", "SHEET_3_TK2Y_EU_VARIANTS", "SHEET_4_EXCLUDED_NO_CONTENT",
    "SHEET_4_HEADERS", "audit_v5_wide_table_xlsx", "build_v5_wide_table_xlsx",
    "export_v5_candidate_pool_xlsx",
]
