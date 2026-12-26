"""15 列《欧洲社媒 Hashtag 地图及使用指南》标准 Excel / CSV 导入导出。

设计目标：
- 100% 对齐业务标准 15 列与列序；
- 导出 `.xlsx` 写入 Sheet 名 ``欧洲社媒 Hashtag 地图及使用指南``，
  并在 D/E/F/G/H/K/L 列写入标准下拉枚举 ``DataValidation``；
- 导入支持 `.xlsx`（优先读取标准 Sheet，否则首个非空 Sheet）与 `.csv`，
  自动识别 15 列中文表头，可选清洗 ``【示例】`` 前缀；
- 所有词条保持 Unicode NFC 原生字符，不做机翻、不剥离变音符号。
"""

from __future__ import annotations

import csv
import io
import unicodedata
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.services.topic_radar_metrics import (
    resolve_item_hashtag_display,
)
from data_intelligence_hub.topic_radar_constants import (
    EXCEL_DROPDOWN_ENUMS,
    SEO_EXTENSION_COLUMNS,
    STANDARD_EXCEL_COLUMNS,
    STANDARD_EXCEL_SHEET_NAME,
    locale_to_country,
    platform_default_stat_caliber,
    platform_to_short_code,
    word_type_to_tag_type,
)

_HEADER_ALIASES: dict[str, str] = {
    "hashtag": "Hashtag",
    "#": "Hashtag",
    "hashtags": "Hashtag",
    "标签": "Hashtag",
    "关键词": "Hashtag",
    "标签含义": "标签含义",
    "含义": "标签含义",
    "中文含义": "标签含义",
    "中文释义": "标签含义",
    "释义": "标签含义",
    "话题量": "话题量",
    "声量": "话题量",
    "主声量": "话题量",
    "近期热度趋势": "近期热度趋势",
    "热度趋势": "近期热度趋势",
    "趋势": "近期热度趋势",
    "适用国家": "适用国家",
    "国家": "适用国家",
    "国家/地区": "适用国家",
    "市场": "适用国家",
    "社媒平台": "社媒平台",
    "平台": "社媒平台",
    "社交媒体平台": "社媒平台",
    "话题量统计口径": "话题量统计口径",
    "统计口径": "话题量统计口径",
    "话题量口径": "话题量统计口径",
    "标签类型": "标签类型",
    "词型": "标签类型",
    "标签分类": "标签类型",
    "适用品类": "适用品类",
    "品类": "适用品类",
    "关联品类": "适用品类",
    "目标人群": "目标人群",
    "人群": "目标人群",
    "受众": "目标人群",
    "品牌/品类相关性": "品牌/品类相关性",
    "相关性": "品牌/品类相关性",
    "品牌品类相关性": "品牌/品类相关性",
    "使用优先级": "使用优先级",
    "优先级": "使用优先级",
    "适用营销渠道": "适用营销渠道",
    "营销渠道": "适用营销渠道",
    "渠道": "适用营销渠道",
    "数据更新时间": "数据更新时间",
    "更新时间": "数据更新时间",
    "更新日期": "数据更新时间",
    "负责人": "负责人",
    "主理人": "负责人",
    "owner": "负责人",
    # SEO 扩展 4 列（19 列导出兼容回导）
    "所属品线": "所属品线",
    "功能/场景细分": "功能/场景细分",
    "英语翻译参考": "英语翻译参考",
    "来源SEO关键词": "来源SEO关键词",
    "来源seo关键词": "来源SEO关键词",
}


@dataclass(frozen=True)
class ImportRowErrorData:
    row: int
    field: str
    message: str


@dataclass(frozen=True)
class ParsedImportFile:
    rows: list[dict[str, Any]] = field(default_factory=list)
    sheet_name: str | None = None
    file_format: str = "xlsx"
    errors: list[ImportRowErrorData] = field(default_factory=list)


def _nfc_cell(value: Any) -> str:
    if value is None:
        return ""
    text = unicodedata.normalize("NFC", str(value)).strip()
    return text


def clean_example_prefix_text(text: str) -> str:
    """清洗业务底表中常见的 ``【示例】`` 前缀。"""
    cleaned = unicodedata.normalize("NFC", text).strip()
    for prefix in ("【示例】", "[示例]", "【例子】"):
        while cleaned.startswith(prefix):
            cleaned = cleaned[len(prefix) :].strip()
    return cleaned


def _normalize_header(value: Any) -> str:
    text = _nfc_cell(value).replace("\ufeff", "").replace(" ", "").replace("\n", "")
    lowered = text.lower()
    return _HEADER_ALIASES.get(lowered, _HEADER_ALIASES.get(text, ""))


def format_export_updated_at(item: TopicRadarItem) -> str:
    if item.last_collected_at is not None:
        dt = item.last_collected_at
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.astimezone(UTC).strftime("%Y-%m-%d %H:%M")
    return "待首次刷新"


def format_export_volume(item: TopicRadarItem) -> int | str:
    caliber = item.stat_caliber or platform_default_stat_caliber(item.platform)
    volume = int(item.primary_volume or 0)
    if caliber == "不可获取":
        return "不可获取"
    if item.last_collected_at is None and volume == 0:
        return "未测"
    return volume


def build_excel_row(item: TopicRadarItem, *, include_seo_cols: bool = False) -> list[Any]:
    """将条目转换为 15 列标准底表行（列 1 带 # 展示）；可选追加 4 列 SEO 扩展列。"""
    country = item.country_code or locale_to_country(item.locale)
    tag_type = item.tag_type or word_type_to_tag_type(item.word_type)
    caliber = item.stat_caliber or platform_default_stat_caliber(item.platform)
    meaning = (item.meaning_zh or "").strip() or "未标注"
    owner = (item.owner_name or "").strip() or "未指派"
    row: list[Any] = [
        resolve_item_hashtag_display(
            item.keyword, item.seo_seed_keyword, item.seed_keyword
        ),
        meaning,
        format_export_volume(item),
        item.heat_trend or "待观察",
        country,
        platform_to_short_code(item.platform),
        caliber,
        tag_type,
        "、".join(item.applicable_categories or []),
        "、".join(item.target_audiences or []),
        item.relevance_level or "中",
        item.usage_priority or "P3观察研究",
        "、".join(item.marketing_channels or []),
        format_export_updated_at(item),
        owner,
    ]
    if include_seo_cols:
        row.extend(
            [
                (getattr(item, "product_line", None) or "").strip(),
                (getattr(item, "sub_scenario", None) or "").strip(),
                (getattr(item, "english_ref", None) or "").strip(),
                (getattr(item, "seo_seed_keyword", None) or "").strip(),
            ]
        )
    return row


def build_standard_csv(
    items: list[TopicRadarItem], *, include_seo_cols: bool = False
) -> str:
    """导出 15 列标准 CSV（带 UTF-8 BOM，原生字符完整保留）；可选追加 4 列 SEO 扩展列。"""
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer)
    header = list(STANDARD_EXCEL_COLUMNS)
    if include_seo_cols:
        header.extend(SEO_EXTENSION_COLUMNS)
    writer.writerow(header)
    for item in items:
        row = build_excel_row(item, include_seo_cols=include_seo_cols)
        writer.writerow(["" if cell is None else str(cell) for cell in row])
    return "\ufeff" + buffer.getvalue()


def build_standard_xlsx(
    items: list[TopicRadarItem], *, include_seo_cols: bool = False
) -> bytes:
    """导出 15 列标准 .xlsx 工作簿，并在 D/E/F/G/H/K/L 写入下拉校验；可选追加 4 列 SEO 扩展列。"""
    from openpyxl import Workbook  # type: ignore[import-untyped]
    from openpyxl.styles import Font  # type: ignore[import-untyped]
    from openpyxl.worksheet.datavalidation import (  # type: ignore[import-untyped]
        DataValidation,
    )

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = STANDARD_EXCEL_SHEET_NAME
    header = list(STANDARD_EXCEL_COLUMNS)
    if include_seo_cols:
        header.extend(SEO_EXTENSION_COLUMNS)
    sheet.append(header)

    for cell in sheet[1]:
        cell.font = Font(bold=True)
    sheet.freeze_panes = "A2"

    for item in items:
        sheet.append(build_excel_row(item, include_seo_cols=include_seo_cols))

    max_validation_row = max(len(items) + 200, 500)
    for col_letter, enum_values in EXCEL_DROPDOWN_ENUMS.items():
        formula = '"' + ",".join(enum_values) + '"'
        validation = DataValidation(
            type="list",
            formula1=formula,
            allow_blank=True,
        )
        validation.errorTitle = "标准枚举校验"
        validation.error = "请从下拉列表中选择标准枚举值"
        validation.promptTitle = col_letter
        validation.prompt = "请选择标准枚举值"
        sheet.add_data_validation(validation)
        validation.add(f"{col_letter}2:{col_letter}{max_validation_row}")

    widths = {
        "A": 28,
        "B": 30,
        "C": 14,
        "D": 16,
        "E": 12,
        "F": 12,
        "G": 18,
        "H": 16,
        "I": 24,
        "J": 22,
        "K": 18,
        "L": 16,
        "M": 26,
        "N": 20,
        "O": 14,
    }
    if include_seo_cols:
        widths.update({
            "P": 18,
            "Q": 24,
            "R": 28,
            "S": 24,
        })
    for col_letter, width in widths.items():
        sheet.column_dimensions[col_letter].width = width

    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _locate_header_and_rows(
    raw_rows: list[list[Any]],
) -> tuple[list[str], list[list[Any]], ImportRowErrorData | None]:
    headers: list[str] = []
    header_index = -1
    for idx, row in enumerate(raw_rows[:15]):
        mapped = [_normalize_header(cell) for cell in row]
        if "Hashtag" in mapped and sum(1 for item in mapped if item) >= 2:
            headers = mapped
            header_index = idx
            break
    if header_index < 0:
        return (
            [],
            [],
            ImportRowErrorData(
                row=1,
                field="header",
                message="未识别到标准 15 列表头（至少需包含 Hashtag 列）",
            ),
        )
    return headers, raw_rows[header_index + 1 :], None


def _rows_to_dicts(
    headers: list[str], data_rows: list[list[Any]]
) -> list[tuple[int, dict[str, Any]]]:
    result: list[tuple[int, dict[str, Any]]] = []
    # Excel 行号从 1 开始，header 行之后的第 1 条数据行号由调用方近似反映即可。
    for offset, row in enumerate(data_rows, start=2):
        if not row or all(_nfc_cell(cell) == "" for cell in row):
            continue
        record: dict[str, Any] = {}
        for col_idx, header in enumerate(headers):
            if not header:
                continue
            value = row[col_idx] if col_idx < len(row) else ""
            record[header] = value
        result.append((offset, record))
    return result


def parse_import_xlsx(content: bytes) -> ParsedImportFile:
    from openpyxl import load_workbook

    try:
        workbook = load_workbook(io.BytesIO(content), data_only=True, read_only=True)
    except Exception as exc:  # noqa: BLE001
        return ParsedImportFile(
            file_format="xlsx",
            errors=[
                ImportRowErrorData(
                    row=1, field="file", message=f"无法解析 .xlsx 文件：{exc}"
                )
            ],
        )

    sheet_names = list(workbook.sheetnames)
    ordered_names = (
        [STANDARD_EXCEL_SHEET_NAME]
        if STANDARD_EXCEL_SHEET_NAME in sheet_names
        else []
    ) + [name for name in sheet_names if name != STANDARD_EXCEL_SHEET_NAME]

    chosen_sheet = None
    chosen_rows: list[list[Any]] = []
    for name in ordered_names:
        sheet = workbook[name]
        rows = [list(row) for row in sheet.iter_rows(values_only=True)]
        if any(any(_nfc_cell(cell) != "" for cell in row) for row in rows):
            chosen_sheet = name
            chosen_rows = rows
            break
    workbook.close()

    if chosen_sheet is None:
        return ParsedImportFile(
            file_format="xlsx",
            errors=[
                ImportRowErrorData(
                    row=1, field="file", message="工作簿内未找到非空 Sheet"
                )
            ],
        )

    headers, data_rows, header_error = _locate_header_and_rows(chosen_rows)
    if header_error is not None:
        return ParsedImportFile(
            file_format="xlsx",
            sheet_name=chosen_sheet,
            errors=[header_error],
        )
    parsed_rows = _rows_to_dicts(headers, data_rows)
    return ParsedImportFile(
        rows=[record for _, record in parsed_rows],
        sheet_name=chosen_sheet,
        file_format="xlsx",
    )


def parse_import_csv(content: bytes) -> ParsedImportFile:
    text: str | None = None
    for encoding in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            text = content.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        text = content.decode("utf-8", errors="replace")

    sample_lines = [line for line in text.splitlines() if line.strip()][:5]
    sample = "\n".join(sample_lines)
    if sample:
        counts = {
            ",": sample.count(","),
            "\t": sample.count("\t"),
            ";": sample.count(";"),
        }
        delimiter = max(counts, key=lambda key: counts[key])
    else:
        delimiter = ","

    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    raw_rows = [list(row) for row in reader]
    headers, data_rows, header_error = _locate_header_and_rows(raw_rows)
    if header_error is not None:
        return ParsedImportFile(file_format="csv", errors=[header_error])
    rows = _rows_to_dicts(headers, data_rows)
    return ParsedImportFile(
        rows=[record for _, record in rows],
        sheet_name=None,
        file_format="csv",
    )


def parse_import_file(content: bytes, filename: str) -> ParsedImportFile:
    lowered = (filename or "").lower()
    if lowered.endswith(".csv") or (
        not lowered.endswith(".xlsx") and not content.startswith(b"PK\x03\x04")
    ):
        return parse_import_csv(content)
    return parse_import_xlsx(content)


def parse_datetime_cell(raw: Any) -> datetime | None:
    """解析底表``数据更新时间``列（支持 datetime 对象与常见文本日期）。"""
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo is not None else raw.replace(tzinfo=UTC)
    text = _nfc_cell(raw)
    if not text or text in {"待首次刷新", "未测", "不可获取"}:
        return None
    candidate = text.replace("Z", "+00:00").replace("/", "-")
    for fmt in (
        None,
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d",
    ):
        try:
            dt = (
                datetime.fromisoformat(candidate)
                if fmt is None
                else datetime.strptime(text, fmt)
            )
            return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
        except ValueError:
            continue
    return None


__all__ = [
    "ImportRowErrorData",
    "ParsedImportFile",
    "build_excel_row",
    "build_standard_csv",
    "build_standard_xlsx",
    "clean_example_prefix_text",
    "format_export_updated_at",
    "format_export_volume",
    "parse_datetime_cell",
    "parse_import_csv",
    "parse_import_file",
    "parse_import_xlsx",
]
