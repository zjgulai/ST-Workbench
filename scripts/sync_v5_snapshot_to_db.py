#!/usr/bin/env python3
"""ST-Workbench v5.0 幂等增量生产快照导出与融合工具（零用户/密钥/凭据）。

用法：
  uv run python scripts/sync_v5_snapshot_to_db.py export --output /tmp/v5_snapshot.jsonl.gz
  uv run python scripts/sync_v5_snapshot_to_db.py import --input /tmp/v5_snapshot.jsonl.gz --dry-run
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
from data_intelligence_hub.services.topic_radar_analytics import (  # noqa: E402
    is_active_topic_item,
)
from data_intelligence_hub.topic_radar_constants import locale_to_country  # noqa: E402

STRIPPED_FIELDS: frozenset[str] = frozenset(
    {
        "id",
        "workspace_id",
        "profile_id",
        "last_task_run_id",
        "last_raw_record_id",
        "owner_name",
    }
)

EXPORT_FIELDS: tuple[str, ...] = (
    "platform",
    "locale",
    "category_line",
    "word_type",
    "keyword",
    "normalized_key",
    "seed_keyword",
    "source_type",
    "status",
    "auto_update_enabled",
    "primary_volume",
    "primary_unit",
    "secondary_volume",
    "secondary_unit",
    "heat_score",
    "heat_delta",
    "raw_metrics",
    "last_collected_at",
    "last_collection_status",
    "collection_revision",
    "query_max_results",
    "top_n",
    "meaning_zh",
    "heat_trend",
    "country_code",
    "stat_caliber",
    "tag_type",
    "applicable_categories",
    "target_audiences",
    "relevance_level",
    "usage_priority",
    "marketing_channels",
    "previous_primary_volume",
    "data_origin",
    "volume_caliber_note",
    "sample_posts",
    "product_line",
    "sub_scenario",
    "english_ref",
    "seo_seed_keyword",
    "scene_tag",
    "discovery_track",
    "source_search_keyword",
    "source_video_count",
    "reference_market",
    "needs_market_variant",
)

_UNION_LIST_RAW_KEYS: tuple[str, ...] = (
    "supplemental_keywords",
    "inferred_scenes",
    "related_product_lines",
)


def _is_raw_noise_or_minor(raw_metrics: Any) -> bool:
    if not isinstance(raw_metrics, dict):
        return False
    return (
        raw_metrics.get("out_of_scope_minor_line") is True
        or raw_metrics.get("out_of_scope_cross_domain_noise") is True
        or raw_metrics.get("cross_domain_viral_noise") is True
    )


def _is_excluded_no_content(raw_metrics: Any) -> bool:
    return isinstance(raw_metrics, dict) and raw_metrics.get("excluded_no_content") is True


def _resolved_country(country_code: str | None, locale: str | None) -> str:
    raw = (country_code or "").strip()
    if raw:
        upper = raw.upper()
        if upper == "GLOBAL":
            return "Global"
        return "UK" if upper == "GB" else upper
    return locale_to_country(locale or "Global")


def _parse_iso_dt(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _serialize_item(item: TopicRadarItem) -> dict[str, Any]:
    record: dict[str, Any] = {}
    for field in EXPORT_FIELDS:
        if field in STRIPPED_FIELDS:
            continue
        val = getattr(item, field, None)
        if isinstance(val, datetime):
            val = (val if val.tzinfo is not None else val.replace(tzinfo=UTC)).isoformat()
        record[field] = val
    return record


def _merge_unique_list(existing: list[Any] | None, incoming: list[Any] | None) -> list[Any]:
    out: list[Any] = list(existing or [])
    seen = {str(v).strip().lower() for v in out}
    for value in incoming or []:
        if value is None:
            continue
        key = str(value).strip().lower()
        if key and key not in seen:
            out.append(value)
            seen.add(key)
    return out


def _snapshot_counts(items: list[TopicRadarItem]) -> dict[str, int]:
    active = [it for it in items if is_active_topic_item(it)]
    return {
        "total_rows": len(items),
        "active_rows": len(active),
        "monitored_rows": sum(1 for it in active if it.status == "monitored"),
        "auto_update_rows": sum(1 for it in active if bool(it.auto_update_enabled)),
        "excluded_no_content_rows": sum(
            1 for it in items if _is_excluded_no_content(it.raw_metrics)
        ),
        "working_moms_rows": sum(
            1
            for it in active
            if (it.scene_tag or "").strip().lower() == "working moms"
        ),
    }


async def export_snapshot_records(
    session: AsyncSession,
    workspace_id: uuid.UUID,
) -> list[dict[str, Any]]:
    """导出净室活跃词与无有效内容自动排除项（剥离全部内部主键与负责人）。"""
    rows = list(
        (
            await session.execute(
                select(TopicRadarItem)
                .where(TopicRadarItem.workspace_id == workspace_id)
                .order_by(
                    TopicRadarItem.platform.asc(),
                    TopicRadarItem.locale.asc(),
                    TopicRadarItem.normalized_key.asc(),
                )
            )
        )
        .scalars()
        .all()
    )
    exported: list[dict[str, Any]] = []
    for item in rows:
        if _is_excluded_no_content(item.raw_metrics):
            exported.append(_serialize_item(item))
            continue
        if is_active_topic_item(item) and not _is_raw_noise_or_minor(item.raw_metrics):
            exported.append(_serialize_item(item))
    return exported


def _build_new_item(workspace_id: uuid.UUID, rec: dict[str, Any]) -> TopicRadarItem:
    excluded = _is_excluded_no_content(rec.get("raw_metrics"))
    status = "archived" if excluded else str(rec.get("status") or "candidate")
    priority = "不建议使用" if excluded else str(rec.get("usage_priority") or "P2灵活选用")
    auto_update = False if excluded else bool(rec.get("auto_update_enabled", False))
    return TopicRadarItem(
        workspace_id=workspace_id,
        profile_id=None,
        platform=str(rec["platform"]),
        locale=str(rec["locale"]),
        category_line=str(rec.get("category_line") or "mother_baby"),
        word_type=str(rec.get("word_type") or "category"),
        keyword=str(rec["keyword"]),
        normalized_key=str(rec["normalized_key"]),
        seed_keyword=str(rec.get("seed_keyword") or rec["keyword"]),
        source_type=str(rec.get("source_type") or "import"),
        status=status,
        auto_update_enabled=auto_update,
        primary_volume=int(rec.get("primary_volume") or 0),
        primary_unit=str(rec.get("primary_unit") or "other"),
        secondary_volume=int(rec.get("secondary_volume") or 0),
        secondary_unit=str(rec.get("secondary_unit") or "aux"),
        heat_score=float(rec.get("heat_score") or 0.0),
        heat_delta=rec.get("heat_delta"),
        raw_metrics=dict(rec.get("raw_metrics") or {}),
        last_task_run_id=None,
        last_raw_record_id=None,
        last_collected_at=_parse_iso_dt(rec.get("last_collected_at")),
        next_scheduled_at=None,
        last_collection_status=str(rec.get("last_collection_status") or "deferred"),
        collection_revision=int(rec.get("collection_revision") or 0),
        query_max_results=int(rec.get("query_max_results") or 8),
        top_n=int(rec.get("top_n") or 20),
        meaning_zh=rec.get("meaning_zh"),
        heat_trend=str(rec.get("heat_trend") or "待观察"),
        country_code=rec.get("country_code"),
        stat_caliber=rec.get("stat_caliber"),
        tag_type=rec.get("tag_type"),
        applicable_categories=list(rec.get("applicable_categories") or []),
        target_audiences=list(rec.get("target_audiences") or []),
        relevance_level=str(rec.get("relevance_level") or "中"),
        usage_priority=priority,
        marketing_channels=list(rec.get("marketing_channels") or []),
        owner_name=None,
        previous_primary_volume=rec.get("previous_primary_volume"),
        data_origin=str(rec.get("data_origin") or "manual_import"),
        volume_caliber_note=rec.get("volume_caliber_note"),
        sample_posts=list(rec.get("sample_posts") or []),
        product_line=rec.get("product_line"),
        sub_scenario=rec.get("sub_scenario"),
        english_ref=rec.get("english_ref"),
        seo_seed_keyword=rec.get("seo_seed_keyword"),
        scene_tag=rec.get("scene_tag"),
        discovery_track=str(rec.get("discovery_track") or "business_seed"),
        source_search_keyword=rec.get("source_search_keyword"),
        source_video_count=int(rec.get("source_video_count") or 0),
        reference_market=rec.get("reference_market"),
        needs_market_variant=False if excluded else bool(rec.get("needs_market_variant", False)),
    )


def _merge_existing_item(existing: TopicRadarItem, rec: dict[str, Any]) -> bool:
    """增量补齐既有行缺失的 v5 字段，严禁覆盖生产治理/手工维护/实网声量字段。"""
    changed = False
    is_protected = (
        existing.status == "monitored"
        or bool(existing.auto_update_enabled)
        or bool((existing.owner_name or "").strip())
    )
    has_live_or_vol = (
        str(existing.data_origin or "").startswith("live_")
        or int(existing.primary_volume or 0) > 0
    )

    if not (existing.scene_tag or "").strip() and rec.get("scene_tag"):
        existing.scene_tag = str(rec["scene_tag"])
        changed = True
    inc_track = str(rec.get("discovery_track") or "").strip()
    if inc_track and (
        not (existing.discovery_track or "").strip()
        or (existing.discovery_track == "business_seed" and inc_track != "business_seed")
    ):
        existing.discovery_track = inc_track
        changed = True
    if not (existing.source_search_keyword or "").strip() and rec.get("source_search_keyword"):
        existing.source_search_keyword = str(rec["source_search_keyword"])
        changed = True
    inc_svc = int(rec.get("source_video_count") or 0)
    if inc_svc > int(existing.source_video_count or 0):
        existing.source_video_count = inc_svc
        changed = True
    if not (existing.reference_market or "").strip() and rec.get("reference_market"):
        existing.reference_market = str(rec["reference_market"])
        changed = True
    if not (existing.product_line or "").strip() and rec.get("product_line"):
        existing.product_line = str(rec["product_line"])
        changed = True
    if not (existing.meaning_zh or "").strip() and rec.get("meaning_zh"):
        existing.meaning_zh = str(rec["meaning_zh"])
        changed = True
    if not (existing.sub_scenario or "").strip() and rec.get("sub_scenario"):
        existing.sub_scenario = str(rec["sub_scenario"])
        changed = True
    if not (existing.english_ref or "").strip() and rec.get("english_ref"):
        existing.english_ref = str(rec["english_ref"])
        changed = True
    if not (existing.seo_seed_keyword or "").strip() and rec.get("seo_seed_keyword"):
        existing.seo_seed_keyword = str(rec["seo_seed_keyword"])
        changed = True

    merged_cats = _merge_unique_list(
        existing.applicable_categories, rec.get("applicable_categories")
    )
    if merged_cats != list(existing.applicable_categories or []):
        existing.applicable_categories = merged_cats
        changed = True
    if not existing.target_audiences and rec.get("target_audiences"):
        existing.target_audiences = list(rec["target_audiences"])
        changed = True

    if (
        not is_protected
        and rec.get("needs_market_variant") is True
        and not bool(existing.needs_market_variant)
    ):
        existing.needs_market_variant = True
        changed = True

    if not has_live_or_vol and not _is_excluded_no_content(rec.get("raw_metrics")):
        inc_pv = int(rec.get("primary_volume") or 0)
        if inc_pv > 0:
            existing.primary_volume = inc_pv
            existing.secondary_volume = int(rec.get("secondary_volume") or 0)
            existing.heat_score = float(rec.get("heat_score") or 0.0)
            existing.volume_caliber_note = rec.get("volume_caliber_note")
            existing.data_origin = str(rec.get("data_origin") or existing.data_origin)
            changed = True

    existing_raw = dict(existing.raw_metrics or {})
    raw_candidate = rec.get("raw_metrics")
    inc_raw: dict[str, Any] = raw_candidate if isinstance(raw_candidate, dict) else {}
    raw_changed = False
    for key, value in inc_raw.items():
        if key == "manual_maintenance":
            continue
        if key in _UNION_LIST_RAW_KEYS and isinstance(value, list):
            merged_list = _merge_unique_list(existing_raw.get(key), value)
            if merged_list != list(existing_raw.get(key) or []):
                existing_raw[key] = merged_list
                raw_changed = True
            continue
        if key == "volume_caliber_type" and has_live_or_vol:
            continue
        if key not in existing_raw or existing_raw[key] in (None, "", []):
            existing_raw[key] = value
            raw_changed = True
    if raw_changed:
        existing.raw_metrics = existing_raw
        changed = True
    return changed


async def import_snapshot_records(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    records: list[dict[str, Any]],
    *,
    dry_run: bool = False,
) -> dict[str, Any]:
    """将快照幂等融合进目标工作空间，严格保护既有治理与监测字段。"""
    existing_rows = list(
        (
            await session.execute(
                select(TopicRadarItem).where(TopicRadarItem.workspace_id == workspace_id)
            )
        )
        .scalars()
        .all()
    )
    before = _snapshot_counts(existing_rows)

    by_primary: dict[tuple[str, str, str], TopicRadarItem] = {}
    by_country: dict[tuple[str, str, str], TopicRadarItem] = {}
    for row in existing_rows:
        by_primary[(row.platform, row.locale, row.normalized_key)] = row
        country = _resolved_country(row.country_code, row.locale)
        by_country.setdefault((row.platform, country, row.normalized_key), row)

    inserted = 0
    updated_existing = 0
    protected_retained = 0
    protected_watchlist = 0

    for rec in records:
        if _is_raw_noise_or_minor(rec.get("raw_metrics")):
            continue
        platform = str(rec["platform"])
        locale = str(rec["locale"])
        norm_key = str(rec["normalized_key"])
        country = _resolved_country(rec.get("country_code"), locale)
        existing = by_primary.get((platform, locale, norm_key)) or by_country.get(
            (platform, country, norm_key)
        )
        if existing is None:
            new_item = _build_new_item(workspace_id, rec)
            session.add(new_item)
            by_primary[(platform, locale, norm_key)] = new_item
            by_country[(platform, country, norm_key)] = new_item
            existing_rows.append(new_item)
            inserted += 1
        else:
            if existing.status == "monitored":
                protected_retained += 1
            if bool(existing.auto_update_enabled):
                protected_watchlist += 1
            if _merge_existing_item(existing, rec):
                updated_existing += 1

    await session.flush()
    after = _snapshot_counts(existing_rows)
    if dry_run:
        await session.rollback()
    else:
        await session.commit()

    return {
        "dry_run": dry_run,
        "before": before,
        "after": after,
        "inserted": inserted,
        "updated_existing": updated_existing,
        "protected_retained": protected_retained,
        "protected_watchlist": protected_watchlist,
    }


def write_jsonl_gz(path: Path, records: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wt", encoding="utf-8") as fh:
        for rec in records:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")


def read_jsonl_gz(path: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    with gzip.open(path, "rt", encoding="utf-8") as fh:
        for line in fh:
            stripped = line.strip()
            if stripped:
                records.append(json.loads(stripped))
    return records


async def _run_cli(args: argparse.Namespace) -> None:
    db_url = args.database_url or os.environ.get("DATABASE_URL")
    if not db_url:
        raise SystemExit("DATABASE_URL is required (via env or --database-url)")
    engine = create_async_engine(db_url)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    try:
        async with factory() as session:
            ws = (
                await session.execute(
                    select(Workspace).where(Workspace.slug == args.workspace_slug)
                )
            ).scalar_one_or_none()
            if ws is None:
                raise SystemExit(f"Workspace not found: {args.workspace_slug}")
            if args.command == "export":
                records = await export_snapshot_records(session, ws.id)
                out_path = Path(args.output)
                write_jsonl_gz(out_path, records)
                print(
                    json.dumps(
                        {
                            "command": "export",
                            "workspace_slug": args.workspace_slug,
                            "output": str(out_path),
                            "exported_count": len(records),
                            "size_bytes": out_path.stat().st_size,
                        },
                        ensure_ascii=False,
                    )
                )
            else:
                records = read_jsonl_gz(Path(args.input))
                report = await import_snapshot_records(
                    session, ws.id, records, dry_run=bool(args.dry_run)
                )
                print(json.dumps(report, ensure_ascii=False))
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="ST-Workbench v5.0 幂等快照导出/融合工具")
    sub = parser.add_subparsers(dest="command", required=True)
    p_exp = sub.add_parser("export", help="导出净室活跃词与无有效内容排除项")
    p_exp.add_argument("--output", required=True)
    p_exp.add_argument("--database-url", default=None)
    p_exp.add_argument("--workspace-slug", default="demo")
    p_imp = sub.add_parser("import", help="幂等增量融合快照至目标数据库")
    p_imp.add_argument("--input", required=True)
    p_imp.add_argument("--dry-run", action="store_true")
    p_imp.add_argument("--database-url", default=None)
    p_imp.add_argument("--workspace-slug", default="demo")
    asyncio.run(_run_cli(parser.parse_args()))


if __name__ == "__main__":
    main()
