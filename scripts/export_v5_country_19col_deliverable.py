#!/usr/bin/env python3
"""ST-Workbench v5.0 分国 19 列交付总表导出与独立自检 CLI。

示例：
  uv run python scripts/export_v5_country_19col_deliverable.py --from-jsonl-gz /tmp/v5.jsonl.gz
  uv run python scripts/export_v5_country_19col_deliverable.py --database-url "$DATABASE_URL"
  uv run python scripts/export_v5_country_19col_deliverable.py --audit-only /path/to/file.xlsx
"""

from __future__ import annotations

import argparse
import asyncio
import gzip
import json
import os
import sys
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
API_SRC = REPO_ROOT / "apps" / "api" / "src"
if str(API_SRC) not in sys.path:
    sys.path.insert(0, str(API_SRC))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.ext.asyncio import (  # noqa: E402
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from data_intelligence_hub.models.topic_radar import TopicRadarItem  # noqa: E402
from data_intelligence_hub.models.workspace import Workspace  # noqa: E402
from data_intelligence_hub.services.social_country_19col_exporter import (  # noqa: E402
    SHEET_DE,
    SHEET_FR,
    SHEET_UK,
    audit_v5_country_19col_xlsx,
    build_v5_country_19col_xlsx,
    export_v5_country_19col_xlsx,
)
from data_intelligence_hub.services.social_wide_table_exporter import _is_excluded  # noqa: E402

DEFAULT_OUTPUT_PATH = Path(
    "/Users/pray/Downloads/ST-Workbench-v5-Deliverables/"
    "欧洲母婴社媒Hashtag完整交付总表_分国19列_20261229.xlsx"
)
_PREVIEW_SHEETS = (SHEET_FR, SHEET_UK, SHEET_DE)
_DATETIME_FIELDS = ("last_collected_at", "next_scheduled_at", "created_at", "updated_at")
_ALLOWED_ITEM_FIELDS = frozenset(TopicRadarItem.__table__.columns.keys())


def _parse_iso_dt(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _record_to_item(record: dict[str, Any], workspace_id: uuid.UUID) -> TopicRadarItem:
    keyword = str(record.get("keyword") or record.get("seed_keyword") or "")
    kwargs: dict[str, Any] = {
        k: v for k, v in record.items() if k in _ALLOWED_ITEM_FIELDS
    }
    for dt_field in _DATETIME_FIELDS:
        if dt_field in kwargs:
            kwargs[dt_field] = _parse_iso_dt(kwargs[dt_field])
    kwargs.setdefault("id", uuid.uuid4())
    kwargs["workspace_id"] = workspace_id
    kwargs.setdefault("platform", "instagram")
    kwargs.setdefault("locale", "fr-FR")
    kwargs.setdefault("category_line", "mother_baby")
    kwargs.setdefault("word_type", "product")
    kwargs.setdefault("keyword", keyword)
    kwargs.setdefault("normalized_key", keyword.lstrip("#").strip().lower())
    kwargs.setdefault("seed_keyword", keyword)
    kwargs.setdefault("source_type", "import")
    kwargs.setdefault("status", "candidate")
    kwargs.setdefault("auto_update_enabled", False)
    kwargs.setdefault("primary_volume", 0)
    kwargs.setdefault("primary_unit", "posts")
    kwargs.setdefault("secondary_volume", 0)
    kwargs.setdefault("secondary_unit", "aux")
    kwargs.setdefault("heat_score", 0.0)
    kwargs["raw_metrics"] = dict(kwargs.get("raw_metrics") or {})
    kwargs.setdefault("collection_revision", 0)
    kwargs.setdefault("query_max_results", 8)
    kwargs.setdefault("top_n", 20)
    kwargs.setdefault("heat_trend", "待观察")
    kwargs["applicable_categories"] = list(kwargs.get("applicable_categories") or [])
    kwargs["target_audiences"] = list(kwargs.get("target_audiences") or [])
    kwargs.setdefault("relevance_level", "中")
    kwargs.setdefault("usage_priority", "P3观察研究")
    kwargs["marketing_channels"] = list(kwargs.get("marketing_channels") or [])
    kwargs.setdefault("data_origin", "offline_fixture")
    kwargs["sample_posts"] = list(kwargs.get("sample_posts") or [])
    kwargs.setdefault("discovery_track", "business_seed")
    kwargs.setdefault("source_video_count", 0)
    kwargs["needs_market_variant"] = bool(kwargs.get("needs_market_variant", False))
    return TopicRadarItem(**kwargs)


def load_items_from_jsonl_gz(path: Path) -> list[TopicRadarItem]:
    ws_id = uuid.uuid4()
    items: list[TopicRadarItem] = []
    with gzip.open(path, "rt", encoding="utf-8") as fh:
        for line in fh:
            stripped = line.strip()
            if not stripped:
                continue
            rec = json.loads(stripped)
            if isinstance(rec, dict):
                items.append(_record_to_item(rec, ws_id))
    return items


def _print_report(report: dict[str, Any], preview_count: int) -> None:
    previews = report.get("previews", {})
    summary = {k: v for k, v in report.items() if k != "previews"}
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if preview_count <= 0:
        return
    for sheet in _PREVIEW_SHEETS:
        rows = previews.get(sheet, [])[:preview_count]
        print(f"\n=== 预览: {sheet} (top {len(rows)}) ===")
        for idx, row in enumerate(rows, start=1):
            print(
                f"{idx:>2}. {row.get('Hashtag', '')} | "
                f"{row.get('适用国家', '')}/{row.get('社媒平台', '')} | "
                f"{row.get('话题量', '')} ({row.get('话题量统计口径', '')}) | "
                f"{row.get('使用优先级', '')} | {row.get('所属品线', '')} | "
                f"{row.get('标签含义', '')}"
            )


async def _export_from_db(db_url: str, workspace_slug: str, output_path: Path) -> dict[str, Any]:
    engine = create_async_engine(db_url)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    try:
        async with factory() as session:
            ws = (
                await session.execute(
                    select(Workspace).where(Workspace.slug == workspace_slug)
                )
            ).scalar_one_or_none()
            if ws is None and workspace_slug == "demo":
                ws = (
                    await session.execute(
                        select(Workspace).where(Workspace.slug == "data-achieve-demo")
                    )
                ).scalar_one_or_none()
            if ws is None:
                raise SystemExit(f"Workspace slug not found: {workspace_slug}")
            _bytes, stats = await export_v5_country_19col_xlsx(
                session, ws.id, output_path=output_path
            )
            return stats
    finally:
        await engine.dispose()


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Export or audit the v5 10-sheet country-split 19-column deliverable workbook."
    )
    parser.add_argument("--database-url", default=None, help="Async SQLAlchemy database URL.")
    parser.add_argument("--workspace-slug", default="demo", help="Target workspace slug.")
    parser.add_argument(
        "--from-jsonl-gz",
        default=None,
        help="Read-only JSONL.gz snapshot path (skips database connection).",
    )
    parser.add_argument(
        "--audit-only",
        default=None,
        help="Run independent audit against an existing .xlsx workbook without exporting.",
    )
    parser.add_argument(
        "--output",
        default=str(DEFAULT_OUTPUT_PATH),
        help="Output .xlsx path.",
    )
    parser.add_argument(
        "--preview-count",
        type=int,
        default=10,
        help="Number of preview rows to print for FR/UK/DE sheets.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    if args.audit_only:
        report = audit_v5_country_19col_xlsx(Path(args.audit_only))
        _print_report(report, max(0, args.preview_count))
        return 0

    output_path = Path(args.output)
    if args.from_jsonl_gz:
        items = load_items_from_jsonl_gz(Path(args.from_jsonl_gz))
        excluded_count = sum(1 for it in items if _is_excluded(it))
        xlsx_bytes = build_v5_country_19col_xlsx(
            items,
            exported_at=datetime.now(UTC),
            excluded_count=excluded_count,
        )
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(xlsx_bytes)
        report = audit_v5_country_19col_xlsx(xlsx_bytes)
        report["source_item_count"] = len(items)
        report["output_path"] = str(output_path)
        _print_report(report, max(0, args.preview_count))
        return 0

    db_url = args.database_url or os.environ.get("DATABASE_URL")
    if not db_url:
        raise SystemExit(
            "Provide --audit-only, --from-jsonl-gz, or DATABASE_URL / --database-url."
        )
    report = asyncio.run(_export_from_db(db_url, args.workspace_slug, output_path))
    _print_report(report, max(0, args.preview_count))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
