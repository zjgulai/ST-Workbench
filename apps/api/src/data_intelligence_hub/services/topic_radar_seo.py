"""飞书《欧洲SEO关键词》表格导入解析与词条映射。

职责：
- 解析三种来源：飞书多行 TSV 粘贴文本、CSV（分隔符自动探测）、`.xlsx` 字节；
- 灵活识别中文表头（国家 / 品线 / 品类 / 词类 / 功能场景细分 / 英语翻译参考 /
  本地语 SEO 词），无表头行时按列位启发式识别；
- 将每行映射为 SEO 候选词条（含 `/` 拆分、本地词缺省回退英语、压缩 Hashtag）。

零外部网络调用：所有解析均基于本地字符串与 openpyxl。
"""

from __future__ import annotations

import csv
import io
import re
import unicodedata
import uuid
from datetime import date
from typing import Any

from openpyxl import load_workbook  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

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
    COUNTRY_CODES,
    COUNTRY_LOCALE_MAP,
    DEFAULT_TOP_N,
    PRODUCT_LINE_PRIORITY_MAP,
    derive_compact_hashtag,
    normalize_country_code,
    normalize_locale,
    normalize_product_line,
    normalize_seo_word_type,
    normalize_sub_category,
    platform_default_stat_caliber,
    resolve_product_line_for_category,
)

# 飞书表头别名 -> 内部字段名。
_HEADER_ALIASES: dict[str, str] = {
    # 国家列
    "国家": "country",
    "国家/地区": "country",
    "地区": "country",
    "市场": "country",
    "country": "country",
    # 品线列
    "品线": "product_line",
    "产品线": "product_line",
    "所属品线": "product_line",
    "产品品线": "product_line",
    "product_line": "product_line",
    # 品类列
    "品类": "category",
    "品类细分": "category",
    "细分类目": "category",
    "细分品类": "category",
    "category": "category",
    # 词类列
    "词类": "word_type",
    "词型": "word_type",
    "关键词类型": "word_type",
    "word_type": "word_type",
    # 功能/场景细分
    "功能/场景细分": "sub_scenario",
    "功能场景细分": "sub_scenario",
    "细分卖点": "sub_scenario",
    "功能/场景": "sub_scenario",
    "功能/卖点/场景": "sub_scenario",
    "场景细分": "sub_scenario",
    "sub_scenario": "sub_scenario",
    # 英语翻译参考
    "英语翻译参考": "english_ref",
    "英语参考": "english_ref",
    "英文参考": "english_ref",
    "英语": "english_ref",
    "英文": "english_ref",
    "english_ref": "english_ref",
    # 本地语 SEO 词
    "本地语seo词": "seo_keyword",
    "本地语SEO词": "seo_keyword",
    "本地语 seo 词": "seo_keyword",
    "本地语关键词": "seo_keyword",
    "本地语言seo词": "seo_keyword",
    "seo关键词": "seo_keyword",
    "SEO关键词": "seo_keyword",
    "核心SEO词": "seo_keyword",
    "核心seo词": "seo_keyword",
    "核心seo关键词": "seo_keyword",
    "核心SEO关键词": "seo_keyword",
    "seo关键词(本地语)": "seo_keyword",
    "本地语SEO关键词": "seo_keyword",
    "seo_keyword": "seo_keyword",
}

# 中日韩英国家别名 -> 标准国家码。
_COUNTRY_NAME_MAP: dict[str, str] = {
    "英国": "UK",
    "英國": "UK",
    "uk": "UK",
    "united kingdom": "UK",
    "germany": "DE",
    "德国": "DE",
    "德國": "DE",
    "de": "DE",
    "deutschland": "DE",
    "法国": "FR",
    "法國": "FR",
    "france": "FR",
    "fr": "FR",
    "意大利": "IT",
    "義大利": "IT",
    "italy": "IT",
    "it": "IT",
    "西班牙": "ES",
    "spain": "ES",
    "es": "ES",
    "波兰": "PL",
    "波蘭": "PL",
    "poland": "PL",
    "pl": "PL",
    "全球": "Global",
    "全球通用": "Global",
    "global": "Global",
    "all": "Global",
    "荷兰": "NL",
    "netherlands": "NL",
    "nl": "NL",
}

# 品线 + 优先级复合写法（如 "吸奶器(P0)" / "服纺(P1)"）提取品线前缀。
_PRIORITY_SUFFIX_RE = re.compile(r"^(?P<line>.+?)\((?P<priority>P[012])\)$")


def _nfc(value: Any) -> str:
    if value is None:
        return ""
    text = unicodedata.normalize("NFC", str(value)).strip()
    return text


def _normalize_header(value: Any) -> str:
    text = _nfc(value)
    if not text:
        return ""
    compact = text.replace(" ", "").replace("\u3000", "").replace("\n", "")
    compact_lower = compact.lower()
    if compact in _HEADER_ALIASES:
        return _HEADER_ALIASES[compact]
    if compact_lower in _HEADER_ALIASES:
        return _HEADER_ALIASES[compact_lower]
    return ""


def _looks_like_header_row(row: list[str]) -> bool:
    """识别飞书中文表头行：至少命中 2 个已知列别名。"""
    mapped = [_normalize_header(cell) for cell in row]
    known = {field for field in mapped if field}
    if len(known) >= 2:
        return True
    # 表头行特征：包含"国家"或"品线"或"SEO"字样。
    joined = "".join(row).lower()
    return "seo" in joined and ("国家" in joined or "品线" in joined or "品类" in joined)


def _parse_country(value: Any) -> str:
    """解析国家列：中文国名 / 标准短码 / 大小写变体，兜底 Global。"""
    cleaned = _nfc(value)
    if not cleaned:
        return "Global"
    lowered = cleaned.lower()
    if lowered in _COUNTRY_NAME_MAP:
        return _COUNTRY_NAME_MAP[lowered]
    try:
        return normalize_country_code(cleaned)
    except ValueError:
        return "Global"


def _parse_product_line(value: Any, fallback_category: Any = None) -> str:
    """解析品线列，支持 复合写法 "吸奶器(P0)"、"服纺(P1)" 与裸品类名。"""
    cleaned = _nfc(value)
    if cleaned:
        match = _PRIORITY_SUFFIX_RE.match(cleaned)
        base = match.group("line") if match else cleaned
        normalized = normalize_product_line(base)
        if normalized:
            return normalized
    # 品线为空时按品类反推。
    if fallback_category:
        category_clean = _nfc(fallback_category)
        if category_clean:
            return resolve_product_line_for_category(category_clean)
    return ""


def _parse_priority(value: Any, product_line: str) -> str:
    """品线优先级：优先取行内显式 (P0)/(P1) 标注，否则按品线映射。"""
    cleaned = _nfc(value)
    match = _PRIORITY_SUFFIX_RE.match(cleaned)
    if match:
        priority = match.group("priority")
        if priority == "P0":
            return "P0必须使用"
        if priority == "P1":
            return "P1重点推荐"
        return "P2灵活选用"
    mapped = PRODUCT_LINE_PRIORITY_MAP.get(product_line)
    if mapped:
        return mapped
    return "P2灵活选用"


def _split_slash_keyword(raw: str) -> list[str]:
    """按 `/` 拆分复合关键词（如 portable/wearable breast pump）。"""
    cleaned = unicodedata.normalize("NFC", raw).strip()
    if not cleaned:
        return []
    if "/" not in cleaned:
        return [cleaned]
    parts = [unicodedata.normalize("NFC", part).strip() for part in cleaned.split("/")]
    return [part for part in parts if part]


def _split_multi_labels(raw: Any) -> list[str]:
    """多值单元格：中英文逗号 / 顿号 / 分号 / 竖线 / 斜杠分隔。"""
    text = _nfc(raw)
    if not text:
        return []
    normalized = (
        text.replace("，", ",").replace("、", ",").replace("；", ";").replace("|", ",")
    )
    items = normalized.replace(";", ",").split(",")
    result: list[str] = []
    seen: set[str] = set()
    for item in items:
        cleaned = unicodedata.normalize("NFC", item).strip()
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen:
            continue
        seen.add(key)
        result.append(cleaned)
    return result


class ParsedSeoRow:
    """单行解析后的 SEO 候选词条。"""

    __slots__ = (
        "hashtag",
        "seo_seed_keyword",
        "locale",
        "country_code",
        "product_line",
        "sub_category",
        "sub_scenario",
        "word_type",
        "tag_type",
        "english_ref",
        "meaning_zh",
        "usage_priority",
        "applicable_categories",
        "platforms",
    )

    def __init__(self, **fields: Any) -> None:
        for name in self.__slots__:
            setattr(self, name, fields.get(name))

    def to_dict(self) -> dict[str, Any]:
        return {name: getattr(self, name) for name in self.__slots__}


def _normalize_platform_list(platforms: list[str]) -> list[str]:
    """默认 IG/TT/YT，校验并去重；未识别值回退全默认。"""
    from data_intelligence_hub.topic_radar_constants import normalize_platform

    if not platforms:
        return list(AUTO_COLLECT_PLATFORMS)
    cleaned: list[str] = []
    for platform in platforms:
        try:
            canonical = normalize_platform(platform)
        except ValueError:
            continue
        if canonical not in cleaned:
            cleaned.append(canonical)
    return cleaned or list(AUTO_COLLECT_PLATFORMS)


def _build_candidates(
    rows: list[list[str]],
    *,
    default_platforms: list[str],
    warnings: list[str],
) -> tuple[list[dict[str, Any]], list[str], list[str]]:
    """将文本行映射为候选词条。返回 (candidates, detected_headers, warnings)。"""
    candidates: list[dict[str, Any]] = []
    detected_headers: list[str] = []
    header_map: dict[int, str] = {}

    data_start = 0
    if rows and _looks_like_header_row(rows[0]):
        header_row = rows[0]
        detected_headers = [_nfc(cell) for cell in header_row]
        for idx, cell in enumerate(header_row):
            field = _normalize_header(cell)
            if field:
                header_map[idx] = field
        data_start = 1
        if not header_map:
            warnings.append("表头行未能识别任何标准列，已按无表头模式解析")
            data_start = 0

    # 无表头时的列位启发式：1列=SEO词；2列=国家+SEO词；3列=品线/品类+国家+SEO词。
    use_positional = not header_map
    positional_country_idx: int | None = None
    positional_line_idx: int | None = None
    if use_positional:
        width = max((len(row) for row in rows[data_start:]), default=0)
        if width >= 2:
            positional_country_idx = width - 2
            positional_line_idx = 0
        else:
            warnings.append("数据行过窄，无法识别国家/品线列，仅解析 SEO 词")

    # 无表头时校验第 0 列像国家码则整体右移。
    if use_positional and rows[data_start:]:
        first_cell = _nfc(rows[data_start][0]) if rows[data_start] else ""
        if first_cell.lower() in _COUNTRY_NAME_MAP or first_cell.upper() in COUNTRY_CODES:
            positional_country_idx = 0
            positional_line_idx = None

    seen_keys: set[tuple[str, str, str]] = set()
    for row in rows[data_start:]:
        if not row or all(not _nfc(cell) for cell in row):
            continue

        current_row = list(row)

        def field_value(field: str, row_values: list[str]) -> str:
            for idx, mapped in header_map.items():
                if mapped == field and idx < len(row_values):
                    return _nfc(row_values[idx])
            return ""

        if use_positional:
            raw_seo = ""
            raw_country = ""
            raw_line = ""
            for idx, cell in enumerate(current_row):
                text = _nfc(cell)
                if not text:
                    continue
                if idx == positional_country_idx:
                    raw_country = text
                elif positional_line_idx is not None and idx == positional_line_idx:
                    raw_line = text
                else:
                    raw_seo = text if not raw_seo else f"{raw_seo} {text}".strip()
            raw_category = raw_line
            raw_english = ""
            raw_sub_scenario = ""
            raw_word_type = ""
        else:
            raw_seo = field_value("seo_keyword", current_row)
            raw_country = field_value("country", current_row)
            raw_line = field_value("product_line", current_row)
            raw_category = field_value("category", current_row)
            raw_english = field_value("english_ref", current_row)
            raw_sub_scenario = field_value("sub_scenario", current_row)
            raw_word_type = field_value("word_type", current_row)

        if not raw_seo:
            continue

        country = _parse_country(raw_country)
        product_line = _parse_product_line(raw_line, fallback_category=raw_category)
        usage_priority = _parse_priority(raw_line or raw_category, product_line)

        # 词类 / 标签类型映射。
        tag_type = ""
        if raw_word_type:
            tag_type = normalize_seo_word_type(raw_word_type)

        # 本地语缺省时回退英语参考（UK 行规则）。
        seo_variants = _split_slash_keyword(raw_seo)
        english_variants = _split_slash_keyword(raw_english) if raw_english else []
        if len(seo_variants) < len(english_variants) and len(seo_variants) == 1:
            seo_variants = seo_variants * len(english_variants)

        for idx, variant in enumerate(seo_variants):
            # 存储原短语（保留空格连字符），Hashtag 压缩去空格。
            compact = derive_compact_hashtag(variant)
            if not compact or compact == "#":
                continue
            dedupe_key = (country, product_line, compact.lower())
            if dedupe_key in seen_keys:
                continue
            seen_keys.add(dedupe_key)
            # english_ref 对应拆分槽位；单值英文参考复用到全部拆分变体。
            if not english_variants:
                english_slot = raw_english
            elif len(english_variants) == 1:
                english_slot = english_variants[0]
            elif idx < len(english_variants):
                english_slot = english_variants[idx]
            else:
                english_slot = ""
            # meaning_zh 组合：国家 · 品线 (英语参考)。
            meaning_parts = []
            country_label = {
                "UK": "英国",
                "DE": "德国",
                "FR": "法国",
                "IT": "意大利",
                "ES": "西班牙",
                "PL": "波兰",
            }.get(country, "" if country == "Global" else country)
            if country_label:
                meaning_parts.append(country_label)
            if product_line:
                category_label = (
                    normalize_sub_category(raw_category) if raw_category else ""
                )
                meaning_parts.append(category_label or product_line)
            meaning_zh = " · ".join(meaning_parts)
            if english_slot:
                meaning_zh = f"{meaning_zh} ({english_slot})" if meaning_zh else english_slot

            sub_scenario = raw_sub_scenario
            if not sub_scenario and raw_category:
                canonical_category = normalize_sub_category(raw_category)
                if canonical_category:
                    sub_scenario = canonical_category

            candidates.append(
                {
                    "hashtag": compact,
                    "keyword": variant,
                    "seo_seed_keyword": variant,
                    "country_code": country,
                    "locale": {
                        "UK": "en-GB",
                        "DE": "de-DE",
                        "FR": "fr-FR",
                        "IT": "it-IT",
                        "ES": "es-ES",
                        "PL": "pl-PL",
                        "NL": "nl-NL",
                    }.get(country, "Global"),
                    "product_line": product_line or None,
                    "sub_category": normalize_sub_category(raw_category) if raw_category else None,
                    "sub_scenario": sub_scenario or None,
                    "word_type": "product",
                    "tag_type": tag_type or "产品词",
                    "english_ref": english_slot or None,
                    "meaning_zh": meaning_zh or None,
                    "usage_priority": usage_priority,
                    "applicable_categories": (
                        [normalize_sub_category(raw_category)]
                        if raw_category and normalize_sub_category(raw_category)
                        else []
                    ),
                    "platforms": _normalize_platform_list(default_platforms),
                }
            )

    parsed_count = len(candidates)
    total_rows = sum(1 for row in rows[data_start:] if row and any(_nfc(cell) for cell in row))
    if parsed_count == 0 and total_rows > 0:
        warnings.append("未能从任何数据行解析出有效 SEO 词，请检查列名或粘贴内容")
    return candidates, detected_headers, warnings


def parse_seo_keywords(
    raw_text: str | None = None,
    file_content: bytes | None = None,
    filename: str | None = None,
    default_platforms: list[str] | None = None,
) -> dict[str, Any]:
    """解析飞书《欧洲SEO关键词》粘贴文本 / CSV / XLSX 并映射候选词条。

    返回 SeoKeywordParseResponse 兼容 dict。
    """
    warnings: list[str] = []
    platforms = _normalize_platform_list(default_platforms or [])
    rows: list[list[str]] = []
    source_format = "text"

    if file_content:
        lowered = (filename or "").lower()
        if lowered.endswith(".xlsx") or file_content.startswith(b"PK\x03\x04"):
            source_format = "xlsx"
            try:
                workbook = load_workbook(
                    io.BytesIO(file_content), data_only=True, read_only=True
                )
            except Exception as exc:  # noqa: BLE001
                return {
                    "candidates": [],
                    "total_rows": 0,
                    "parsed_count": 0,
                    "skipped_count": 0,
                    "warnings": [f"无法解析 .xlsx 文件：{exc}"],
                    "detected_headers": [],
                    "source_format": "xlsx",
                }
            sheet = workbook[workbook.sheetnames[0]]
            for row in sheet.iter_rows(values_only=True):
                rows.append([_nfc(cell) for cell in row])
            workbook.close()
        else:
            source_format = "csv"
            text: str | None = None
            for encoding in ("utf-8-sig", "utf-8", "gb18030"):
                try:
                    text = file_content.decode(encoding)
                    break
                except UnicodeDecodeError:
                    continue
            if text is None:
                text = file_content.decode("utf-8", errors="replace")
            rows = _split_text_rows(text, warnings)
    elif raw_text:
        rows = _split_text_rows(raw_text, warnings)

    if not rows:
        return {
            "candidates": [],
            "total_rows": 0,
            "parsed_count": 0,
            "skipped_count": 0,
            "warnings": ["未提供任何可解析内容"] if not raw_text and not file_content else warnings,
            "detected_headers": [],
            "source_format": source_format,
        }

    parse_warnings: list[str] = []
    candidates, detected_headers, parse_warnings = _build_candidates(
        rows, default_platforms=platforms, warnings=parse_warnings
    )
    warnings.extend(parse_warnings)
    total_rows = sum(
        1
        for row in rows
        if row and any(_nfc(cell) for cell in row)
    ) - (1 if detected_headers else 0)
    return {
        "candidates": candidates,
        "total_rows": max(0, total_rows),
        "parsed_count": len(candidates),
        "skipped_count": max(0, total_rows - len(candidates)),
        "warnings": warnings,
        "detected_headers": detected_headers,
        "source_format": source_format,
    }


def _split_text_rows(text: str, warnings: list[str]) -> list[list[str]]:
    """按首个非空行推断分隔符（tab / 逗号 / 分号），解析文本行。"""
    lines = [line for line in text.splitlines() if line.strip()]
    if not lines:
        return []
    sample = "\n".join(lines[:5])
    counts = {"\t": sample.count("\t"), ",": sample.count(","), ";": sample.count(";")}
    delimiter = max(counts, key=lambda key: counts[key])
    if counts[delimiter] == 0:
        warnings.append("粘贴内容无制表符/逗号，整行按单列解析")
        delimiter = "\t"
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    return [list(row) for row in reader]


def caliber_for_platform(platform: str) -> str:
    """词条默认统计口径（defer 存库用）。"""
    return platform_default_stat_caliber(platform)


async def commit_seo_keywords(
    session: AsyncSession,
    workspace: Workspace,
    candidates: list[dict[str, Any]],
    platforms: list[str] | None = None,
    *,
    collect_mode: str = "defer",
    top_n: int = DEFAULT_TOP_N,
    auto_update_enabled: bool = True,
    max_results: int = 8,
) -> Any:
    """兼容入口：统一委托给服务层唯一实现，避免重复/伪实现。"""
    from data_intelligence_hub.services.topic_radar_service import (
        commit_seo_keywords as service_commit_seo_keywords,
    )

    return await service_commit_seo_keywords(
        session,
        workspace,
        candidates,
        platforms,
        collect_mode=collect_mode,
        top_n=top_n,
        auto_update_enabled=auto_update_enabled,
        max_results=max_results,
    )


async def estimate_seo_parse_quota(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    candidates: list[dict[str, Any]],
    *,
    settings: Settings | None = None,
    day: date | None = None,
) -> dict[str, Any]:
    """估算本次 SEO 解析候选的平台配额、工作区已存在数与今日剩余额度。"""
    resolved_settings = settings or get_settings()
    total_platform_pairs = 0
    p0_platform_pairs = 0
    pair_key_variants: dict[tuple[str, str, str], set[str]] = {}
    normalized_keys: set[str] = set()

    for candidate in candidates:
        if not isinstance(candidate, dict):
            continue
        raw_platforms = candidate.get("platforms")
        platforms = _normalize_platform_list(
            [str(p) for p in raw_platforms] if isinstance(raw_platforms, list) else []
        )
        pair_count = len(platforms)
        total_platform_pairs += pair_count
        if candidate.get("usage_priority") == "P0必须使用":
            p0_platform_pairs += pair_count

        raw_keyword = (
            candidate.get("keyword")
            or candidate.get("seo_seed_keyword")
            or candidate.get("hashtag")
        )
        if not raw_keyword:
            continue

        candidate_keys: set[str] = set()
        for candidate_raw in (
            raw_keyword,
            candidate.get("hashtag"),
            format_hashtag_display(str(raw_keyword)),
        ):
            if not candidate_raw:
                continue
            try:
                candidate_keys.add(normalize_topic_key(str(candidate_raw)))
            except ValueError:
                continue
        if not candidate_keys:
            continue

        canonical_source = candidate.get("hashtag") or format_hashtag_display(
            str(raw_keyword)
        )
        try:
            canonical_key = normalize_topic_key(str(canonical_source))
        except ValueError:
            canonical_key = next(iter(candidate_keys))

        country = _parse_country(candidate.get("country_code"))
        raw_locale = _nfc(candidate.get("locale"))
        if raw_locale:
            try:
                locale = normalize_locale(raw_locale)
            except ValueError:
                locale = COUNTRY_LOCALE_MAP.get(country, "Global")
        else:
            locale = COUNTRY_LOCALE_MAP.get(country, "Global")

        normalized_keys.update(candidate_keys)
        for platform in platforms:
            slot = (platform, locale, canonical_key)
            pair_key_variants.setdefault(slot, set()).update(candidate_keys)

    existing_in_workspace_count = 0
    if normalized_keys:
        stmt = select(
            TopicRadarItem.platform,
            TopicRadarItem.locale,
            TopicRadarItem.normalized_key,
        ).where(
            TopicRadarItem.workspace_id == workspace_id,
            TopicRadarItem.normalized_key.in_(normalized_keys),
        )
        rows = (await session.execute(stmt)).all()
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
    remaining_daily_calls = tikhub_remaining + monid_remaining

    return {
        "total_platform_pairs": total_platform_pairs,
        "p0_platform_pairs": p0_platform_pairs,
        "existing_in_workspace_count": existing_in_workspace_count,
        "remaining_daily_calls": remaining_daily_calls,
        "network_mode": resolved_settings.effective_collection_network_mode,
    }


__all__ = [
    "ParsedSeoRow",
    "caliber_for_platform",
    "estimate_seo_parse_quota",
    "parse_seo_keywords",
    "commit_seo_keywords",
]
