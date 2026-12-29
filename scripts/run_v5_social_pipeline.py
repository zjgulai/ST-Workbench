#!/usr/bin/env python3
"""ST-Workbench v5.0 Wave 3 社媒原生全链路交付流水线（离线种子 -> 实网三轨 -> 推理 -> 大宽表）。

安全与成本红线：
- 仅在 Python 内存中从 ``--keys-env`` 读取密钥写入 ``os.environ``，绝不打印、记录或落盘任何密钥值。
- 严格执行 ``COLLECTION_NETWORK_MODE=restricted``、``TIKHUB_TRANSPORT_MODE=monid_proxy_first``、
  ``TOPIC_RADAR_PROVIDER=monid`` 及 ``--max-calls`` / ``--max-budget-usd`` / 单次 ``$0.005`` 熔断。
- 并发安全：每个并发任务独立创建 ``AsyncSession``，且 Track B 按国家分区、Track C 按平台分区，
  避免跨任务共享会话或触发 ``(workspace_id, platform, locale, normalized_key)`` 唯一键冲突。
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import unicodedata
import uuid
from collections import defaultdict
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
API_SRC = REPO_ROOT / "apps" / "api" / "src"
if str(API_SRC) not in sys.path:
    sys.path.insert(0, str(API_SRC))

DEFAULT_DB_URL = "postgresql+asyncpg://pray@127.0.0.1:55432/st_workbench_v5_wave3"
DEFAULT_KEYS_ENV = "/Users/pray/Downloads/ST-Trend-Workbench-Phase1-Pack/.phase2-keys.env"
DEFAULT_OUTPUT_XLSX = (
    "/Users/pray/Downloads/ST-Workbench-v5-Deliverables/"
    "欧洲母婴Hashtag候选池大宽表_v5_wave3.xlsx"
)
FR_SEED_XLSX = Path("/Users/pray/Downloads/欧洲业务需求及数据/Momcozy_法国INS标签词表_按品类.xlsx")
US_SEED_XLSX = Path("/Users/pray/Downloads/欧洲业务需求及数据/美国母婴TK核心标签维度表.xlsx")

TK_2Y_PLAN: tuple[dict[str, str | None], ...] = tuple(
    {
        "keyword": kw,
        "product_line": pl,
        "sub_category": sub,
        "scene_tag": sc,
    }
    for kw, pl, sub, sc in (
        ("wearable breast pump", "吸奶器(P0)", "吸奶器", None),
        ("hands free breast pump", "吸奶器(P0)", "吸奶器", None),
        ("baby bottle washer", "喂养(P0)", "奶瓶清洗机", None),
        ("portable bottle warmer", "喂养(P0)", "暖奶器", None),
        ("baby monitor camera", "婴幼儿(P0)", "婴儿看护器", None),
        ("baby white noise machine", "婴幼儿(P0)", "白噪音机", None),
        ("pumping nursing bra", "服纺(P1)", "哺乳内衣", None),
        ("pregnancy belly band", "服纺(P1)", "托腹带", None),
        ("compact baby stroller", "家纺与出行(P1)", "婴儿推车", None),
        ("ergonomic baby carrier", "家纺与出行(P1)", "婴儿背带", None),
        ("working mom pumping", "跨品线", None, "Working Moms"),
        ("return to work mom", "跨品线", None, "Working Moms"),
    )
)

EU_VARIANTS_PLAN: tuple[dict[str, str | None], ...] = tuple(
    {
        "country_code": cc,
        "native_phrase": phrase,
        "product_line": pl,
        "scene_tag": sc,
    }
    for cc, phrase, pl, sc in (
        # Working Moms 6 countries x 3 = 18 calls
        ("UK", "working mum", "跨品线", "Working Moms"),
        ("UK", "return to work mum", "跨品线", "Working Moms"),
        ("UK", "pumping at work", "跨品线", "Working Moms"),
        ("FR", "équilibre vie pro vie perso", "跨品线", "Working Moms"),
        ("FR", "culpabilité maternelle", "跨品线", "Working Moms"),
        ("FR", "télétravail et bébé", "跨品线", "Working Moms"),
        ("DE", "berufstätige Mama", "跨品线", "Working Moms"),
        ("DE", "Elternzeit Ende", "跨品线", "Working Moms"),
        ("DE", "Abpumpen im Büro", "跨品线", "Working Moms"),
        ("IT", "mamma lavoratrice", "跨品线", "Working Moms"),
        ("IT", "rientro al lavoro", "跨品线", "Working Moms"),
        ("IT", "asilo nido", "跨品线", "Working Moms"),
        ("ES", "mamá trabajadora", "跨品线", "Working Moms"),
        ("ES", "conciliación familiar", "跨品线", "Working Moms"),
        ("ES", "vuelta al trabajo", "跨品线", "Working Moms"),
        ("PL", "pracująca mama", "跨品线", "Working Moms"),
        ("PL", "powrót do pracy po macierzyńskim", "跨品线", "Working Moms"),
        ("PL", "żłobek", "跨品线", "Working Moms"),
        # 5 Core Lines EU native variants = 10 calls
        ("DE", "elektrische Milchpumpe", "吸奶器(P0)", None),
        ("PL", "laktator elektryczny", "吸奶器(P0)", None),
        ("UK", "portable bottle warmer", "喂养(P0)", None),
        ("IT", "scaldabiberon portatile", "喂养(P0)", None),
        ("DE", "Babyphone mit Kamera", "婴幼儿(P0)", None),
        ("ES", "vigilabebés cámara", "婴幼儿(P0)", None),
        ("IT", "reggiseno allattamento", "服纺(P1)", None),
        ("PL", "biustonosz do karmienia", "服纺(P1)", None),
        ("ES", "silla de paseo ligera", "家纺与出行(P1)", None),
        ("DE", "Windeleimer", "家纺与出行(P1)", None),
        # 2 zero-content probe terms = 2 calls
        ("PL", "laktator kwantowy zx99q", "吸奶器(P0)", None),
        ("DE", "stillbh büroklammer xz88q", "服纺(P1)", None),
    )
)

FR_3PLATFORM_PLAN: tuple[dict[str, str | None], ...] = tuple(
    {
        "search_keyword": kw,
        "product_line": pl,
        "sub_category": sub,
        "scene_tag": sc,
        "priority_hint": prio,
    }
    for kw, pl, sub, sc, prio in (
        # 15 FR single-product sheets
        ("tire-lait mains libres", "吸奶器(P0)", "吸奶器", None, "P0"),
        ("chauffe-biberon", "喂养(P0)", "暖奶器", None, "P0"),
        ("lave-biberon", "喂养(P0)", "奶瓶清洗机", None, "P0"),
        ("conservation du lait maternel", "喂养(P0)", "储奶与喂养", None, "P0"),
        ("babyphone", "婴幼儿(P0)", "婴儿看护器", None, "P0"),
        ("veilleuse bébé", "婴幼儿(P0)", "白噪音与安抚", None, "P0"),
        ("mouche-bébé", "婴幼儿(P0)", "吸鼻器", None, "P0"),
        ("bébé malade", "婴幼儿(P0)", "婴幼儿护理", None, "P1"),
        ("vêtements d’allaitement", "服纺(P1)", "哺乳服饰", None, "P1"),
        ("gigoteuse", "家纺与出行(P1)", "睡袋", None, "P1"),
        ("poussette compacte", "家纺与出行(P1)", "婴儿推车", None, "P1"),
        ("porte-bébé", "家纺与出行(P1)", "婴儿背带", None, "P1"),
        ("transat bébé", "家纺与出行(P1)", "摇椅", None, "P1"),
        ("chaise haute", "喂养(P0)", "餐椅", None, "P1"),
        ("sac à langer", "家纺与出行(P1)", "妈咪包", None, "P1"),
        # 5 FR Working Moms original sheet terms
        ("maman active", "跨品线", None, "Working Moms", "P1"),
        ("reprise du travail", "跨品线", None, "Working Moms", "P1"),
        ("tirer son lait au travail", "跨品线", None, "Working Moms", "P1"),
        ("crèche", "跨品线", None, "Working Moms", "P1"),
        ("maman débordée", "跨品线", None, "Working Moms", "P1"),
        # 4 FR Working Moms expert supplement terms
        ("charge mentale", "跨品线", None, "Working Moms", "P1"),
        ("tirer son lait au bureau", "跨品线", None, "Working Moms", "P1"),
        ("assistante maternelle", "跨品线", None, "Working Moms", "P1"),
        ("routine du matin avec bébé", "跨品线", None, "Working Moms", "P1"),
    )
)


def _norm_key_text(value: str | None) -> str:
    return unicodedata.normalize("NFC", value or "").strip().lower()


def _load_keys_into_environ(keys_env_path: Path) -> list[str]:
    """仅在 Python 内存加载 .env 密钥到 os.environ，返回已加载变量名列表（不含值）。"""
    if not keys_env_path.is_file():
        raise FileNotFoundError(f"密钥文件不存在: {keys_env_path}")
    loaded_names: list[str] = []
    for raw_line in keys_env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if "=" not in line:
            continue
        name, raw_val = line.split("=", 1)
        key_name = name.strip()
        if not key_name:
            continue
        val = raw_val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in {"'", '"'}:
            val = val[1:-1]
        if val:
            os.environ[key_name] = val
            loaded_names.append(key_name)
    return loaded_names


def _configure_runtime_env(args: argparse.Namespace) -> list[str]:
    loaded_keys = _load_keys_into_environ(Path(args.keys_env))
    os.environ["DATABASE_URL"] = args.database_url
    os.environ["COLLECTION_NETWORK_MODE"] = "restricted"
    os.environ["TIKHUB_TRANSPORT_MODE"] = "monid_proxy_first"
    os.environ["TOPIC_RADAR_PROVIDER"] = "monid"
    os.environ["MONID_DAILY_CALL_LIMIT"] = str(args.max_calls)
    os.environ["MONID_DAILY_BUDGET_USD"] = str(args.max_budget_usd)
    os.environ["TIKHUB_MONID_PROXY_CONCURRENCY"] = str(args.concurrency)
    os.environ["TIKHUB_MONID_PROXY_MAX_COST_USD"] = "0.005"
    os.environ["MONID_MAX_COST_PER_CALL_USD"] = "0.005"
    return loaded_keys


async def _ensure_workspace(session_factory: Any) -> tuple[uuid.UUID, str]:
    from sqlalchemy import select

    from data_intelligence_hub.models.user import User
    from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
    from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG

    async with session_factory() as session:
        ws = (
            await session.execute(
                select(Workspace).where(Workspace.slug == DEMO_WORKSPACE_SLUG)
            )
        ).scalar_one_or_none()
        if ws is not None:
            return ws.id, ws.slug
        owner = (
            await session.execute(
                select(User).where(User.email == "v5-wave3-pipeline@local.test")
            )
        ).scalar_one_or_none()
        if owner is None:
            owner = User(
                email="v5-wave3-pipeline@local.test",
                password_hash="local-pipeline-disabled",
                name="Wave3 Pipeline",
            )
            session.add(owner)
            await session.flush()
        ws = Workspace(
            name="ST-Workbench v5 Wave3",
            slug=DEMO_WORKSPACE_SLUG,
            owner_id=owner.id,
        )
        session.add(ws)
        await session.flush()
        session.add(
            WorkspaceMember(workspace_id=ws.id, user_id=owner.id, role="owner")
        )
        await session.commit()
        return ws.id, ws.slug


async def _load_fetched_tuples(
    session_factory: Any, workspace_id: uuid.UUID
) -> set[tuple[str, str, str]]:
    """从数据库读取已实网抓取过的 (keyword, platform, country) 三元组集合。"""
    from sqlalchemy import select

    from data_intelligence_hub.models.topic_radar import TopicRadarItem

    fetched: set[tuple[str, str, str]] = set()
    async with session_factory() as session:
        rows = (
            await session.execute(
                select(
                    TopicRadarItem.platform,
                    TopicRadarItem.country_code,
                    TopicRadarItem.source_search_keyword,
                    TopicRadarItem.data_origin,
                    TopicRadarItem.last_collection_status,
                    TopicRadarItem.raw_metrics,
                ).where(TopicRadarItem.workspace_id == workspace_id)
            )
        ).all()
    for platform, country, src_kw, origin, col_status, raw_metrics in rows:
        metrics = raw_metrics if isinstance(raw_metrics, dict) else {}
        is_fetched = (
            origin in {"live_monid", "live_tikhub"}
            or col_status in {"success", "empty"}
            or bool(metrics.get("excluded_no_content"))
        )
        if not is_fetched:
            continue
        plat_norm = _norm_key_text(platform)
        cc_norm = (country or "").strip().upper()
        if src_kw:
            fetched.add((_norm_key_text(src_kw), plat_norm, cc_norm))
        native_phrase = metrics.get("native_phrase")
        if isinstance(native_phrase, str) and native_phrase.strip():
            fetched.add((_norm_key_text(native_phrase), plat_norm, cc_norm))
        extra_kws = metrics.get("fetched_search_keywords")
        if isinstance(extra_kws, list):
            for kw in extra_kws:
                if isinstance(kw, str) and kw.strip():
                    fetched.add((_norm_key_text(kw), plat_norm, cc_norm))
    return fetched


async def _record_fetched_keyword(
    session: Any, item_ids: list[uuid.UUID], keyword: str
) -> None:
    """将已完成的检索词写入返回条目的 raw_metrics.fetched_search_keywords 供断点续跑。"""
    if not item_ids:
        return
    from sqlalchemy import select

    from data_intelligence_hub.models.topic_radar import TopicRadarItem

    target = _norm_key_text(keyword)
    rows = list(
        (
            await session.execute(
                select(TopicRadarItem).where(TopicRadarItem.id.in_(item_ids[:5]))
            )
        ).scalars()
    )
    changed = False
    for row in rows:
        rm = dict(row.raw_metrics or {})
        existing = rm.get("fetched_search_keywords")
        kw_list = list(existing) if isinstance(existing, list) else []
        if target not in {_norm_key_text(str(x)) for x in kw_list}:
            kw_list.append(unicodedata.normalize("NFC", keyword).strip())
            rm["fetched_search_keywords"] = kw_list
            row.raw_metrics = rm
            changed = True
    if changed:
        await session.commit()


async def _check_wallet_balance(
    session_factory: Any, workspace_id: uuid.UUID, label: str
) -> dict[str, Any]:
    from data_intelligence_hub.core.config import get_settings
    from data_intelligence_hub.services.live_quota_ledger import live_ledger_context
    from data_intelligence_hub.services.monid_client import fetch_wallet_balance

    async with session_factory() as session:
        with live_ledger_context(session, workspace_id, operation="probe_balance"):
            bal = await fetch_wallet_balance(get_settings())
        await session.commit()
    info = {
        "label": label,
        "ok": bal.ok,
        "http_status": bal.http_status,
        "balance_usd": bal.balance_usd,
        "held_usd": bal.held_usd,
        "error_code": bal.error_code,
    }
    print(f"[wallet:{label}] {json.dumps(info, ensure_ascii=False)}", flush=True)
    return info


async def _run_stage_seed(
    session_factory: Any, workspace_id: uuid.UUID
) -> dict[str, Any]:
    from sqlalchemy import select

    from data_intelligence_hub.models.topic_radar import TopicRadarItem
    from data_intelligence_hub.models.workspace import Workspace
    from data_intelligence_hub.services.social_seed_importer import (
        build_french_working_moms_expert_seeds,
        commit_social_seeds,
        parse_social_seeds,
    )

    fr_bytes = FR_SEED_XLSX.read_bytes()
    us_bytes = US_SEED_XLSX.read_bytes()
    fr_parsed = parse_social_seeds(
        file_content=fr_bytes, filename=FR_SEED_XLSX.name, source_market="FR"
    )
    expert_seeds = build_french_working_moms_expert_seeds()
    us_parsed = parse_social_seeds(
        file_content=us_bytes, filename=US_SEED_XLSX.name, source_market="US"
    )

    us_retained = [
        c for c in us_parsed["candidates"]
        if not (c.get("raw_metrics") or {}).get("out_of_scope_minor_line")
    ]
    us_isolated = [
        c for c in us_parsed["candidates"]
        if (c.get("raw_metrics") or {}).get("out_of_scope_minor_line")
    ]

    async with session_factory() as session:
        ws = (
            await session.execute(select(Workspace).where(Workspace.id == workspace_id))
        ).scalar_one()
        fr_res = await commit_social_seeds(
            session, ws, fr_parsed["candidates"], collect_mode="defer"
        )
        wm_res = await commit_social_seeds(
            session, ws, expert_seeds, collect_mode="defer"
        )
        us_res = await commit_social_seeds(
            session, ws, us_parsed["candidates"], collect_mode="defer"
        )
        probe_rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == workspace_id,
                        TopicRadarItem.normalized_key.in_(["kidscartoon", "reborn"]),
                    )
                )
            ).scalars()
        )
    probe_status = [
        {
            "keyword": r.keyword,
            "platform": r.platform,
            "status": r.status,
            "out_of_scope": bool((r.raw_metrics or {}).get("out_of_scope_minor_line")),
        }
        for r in probe_rows
    ]
    summary = {
        "fr_sheets": len(fr_parsed.get("sheet_summaries", [])),
        "fr_total_rows": fr_parsed["total_rows"],
        "fr_parsed": fr_parsed["parsed_count"],
        "fr_created": fr_res.items_created,
        "fr_updated": fr_res.items_updated,
        "wm_expert_count": len(expert_seeds),
        "wm_created": wm_res.items_created,
        "wm_updated": wm_res.items_updated,
        "us_total_rows": us_parsed["total_rows"],
        "us_parsed": us_parsed["parsed_count"],
        "us_retained_candidates": len(us_retained),
        "us_isolated_candidates": len(us_isolated),
        "us_created": us_res.items_created,
        "us_updated": us_res.items_updated,
        "minor_line_probes": probe_status,
    }
    print(f"[stage:seed] {json.dumps(summary, ensure_ascii=False)}", flush=True)
    return summary


async def _run_stage_tk_2y(
    session_factory: Any,
    workspace_id: uuid.UUID,
    *,
    resume: bool,
) -> dict[str, Any]:
    from data_intelligence_hub.core.config import get_settings
    from data_intelligence_hub.services.social_expansion_engine import (
        expand_tk_2y_top_videos,
    )

    fetched = await _load_fetched_tuples(session_factory, workspace_id) if resume else set()
    settings = get_settings()
    calls = 0
    cost = 0.0
    created = 0
    updated = 0
    skipped = 0
    warnings: list[str] = []

    for entry in TK_2Y_PLAN:
        kw = str(entry["keyword"])
        if resume and (_norm_key_text(kw), "tiktok", "US") in fetched:
            skipped += 1
            continue
        async with session_factory() as session:
            res = await expand_tk_2y_top_videos(
                session,
                workspace_id,
                [kw],
                region="US",
                target_country="US",
                product_line=entry["product_line"],
                sub_category=entry["sub_category"],
                scene_tag=entry["scene_tag"],
                window_months=24,
                max_pages=1,
                include_90d_trends=False,
                dry_run=False,
                settings=settings,
            )
            item_ids = [
                uuid.UUID(c["item_id"])
                for c in res.get("candidates", [])
                if c.get("item_id")
            ]
            await _record_fetched_keyword(session, item_ids, kw)
        calls += int(res["actual_calls"])
        cost += float(res["actual_cost_usd"])
        created += int(res["items_created"])
        updated += int(res["items_updated"])
        warnings.extend(res.get("warnings", []))

    summary = {
        "planned": len(TK_2Y_PLAN),
        "skipped_resume": skipped,
        "actual_calls": calls,
        "actual_cost_usd": round(cost, 6),
        "items_created": created,
        "items_updated": updated,
        "warnings_count": len(warnings),
        "warnings": warnings[:10],
    }
    print(f"[stage:tk_2y] {json.dumps(summary, ensure_ascii=False)}", flush=True)
    return summary


async def _run_stage_eu_variants(
    session_factory: Any,
    workspace_id: uuid.UUID,
    *,
    resume: bool,
    concurrency: int,
) -> dict[str, Any]:
    from data_intelligence_hub.core.config import get_settings
    from data_intelligence_hub.services.social_variant_verifier import (
        expand_eu_locale_variants,
    )

    fetched = await _load_fetched_tuples(session_factory, workspace_id) if resume else set()
    by_country: dict[str, list[dict[str, str | None]]] = defaultdict(list)
    skipped = 0
    for entry in EU_VARIANTS_PLAN:
        cc = str(entry["country_code"]).upper()
        phrase = str(entry["native_phrase"])
        if resume and (_norm_key_text(phrase), "tiktok", cc) in fetched:
            skipped += 1
            continue
        by_country[cc].append(entry)

    settings = get_settings()
    sem = asyncio.Semaphore(max(1, min(concurrency, 4)))

    async def _run_country(cc: str, entries: list[dict[str, str | None]]) -> dict[str, Any]:
        async with sem, session_factory() as session:
            res = await expand_eu_locale_variants(
                session,
                workspace_id,
                variants=entries,
                max_calls=len(entries),
                dry_run=False,
                settings=settings,
            )
            return {"country": cc, **res}

    results = await asyncio.gather(
        *[_run_country(cc, entries) for cc, entries in by_country.items()]
    )
    summary = {
        "planned": len(EU_VARIANTS_PLAN),
        "skipped_resume": skipped,
        "actual_calls": sum(int(r["actual_calls"]) for r in results),
        "actual_cost_usd": round(sum(float(r["actual_cost_usd"]) for r in results), 6),
        "items_created": sum(int(r["items_created"]) for r in results),
        "items_updated": sum(int(r["items_updated"]) for r in results),
        "items_excluded": sum(int(r["items_excluded"]) for r in results),
        "failed_count": sum(len(r.get("failed_items", [])) for r in results),
        "excluded_samples": [
            e["native_phrase"] for r in results for e in r.get("excluded_items", [])
        ],
    }
    print(f"[stage:eu_variants] {json.dumps(summary, ensure_ascii=False)}", flush=True)
    return summary


async def _run_stage_fr_3platform(
    session_factory: Any,
    workspace_id: uuid.UUID,
    *,
    resume: bool,
    concurrency: int,
) -> dict[str, Any]:
    from data_intelligence_hub.core.config import get_settings
    from data_intelligence_hub.services.social_expansion_engine import (
        expand_keyword_cooccurrence,
    )

    fetched = await _load_fetched_tuples(session_factory, workspace_id) if resume else set()
    platforms = ("instagram", "youtube", "tiktok")
    settings = get_settings()
    sem = asyncio.Semaphore(max(1, min(concurrency, 3)))

    async def _run_platform(plat: str) -> dict[str, Any]:
        calls = 0
        cost = 0.0
        created = 0
        updated = 0
        skipped = 0
        warnings: list[str] = []
        async with sem:
            for seed in FR_3PLATFORM_PLAN:
                kw = str(seed["search_keyword"])
                if resume and (_norm_key_text(kw), plat, "FR") in fetched:
                    skipped += 1
                    continue
                async with session_factory() as session:
                    res = await expand_keyword_cooccurrence(
                        session,
                        workspace_id,
                        items=[
                            {
                                "search_keyword": kw,
                                "target_market": "FR",
                                "target_platforms": [plat],
                                "product_line": seed["product_line"],
                                "sub_category": seed["sub_category"],
                                "scene_tag": seed["scene_tag"],
                                "priority_hint": seed["priority_hint"] or "P1",
                            }
                        ],
                        target_platforms=[plat],
                        enrich_yt_details=False,
                        max_batch_size=1,
                        dry_run=False,
                        settings=settings,
                    )
                    item_ids = [
                        uuid.UUID(c["item_id"])
                        for c in res.get("candidates", [])
                        if c.get("item_id")
                    ]
                    await _record_fetched_keyword(session, item_ids, kw)
                calls += int(res["actual_calls"])
                cost += float(res["actual_cost_usd"])
                created += int(res["items_created"])
                updated += int(res["items_updated"])
                warnings.extend(res.get("warnings", []))
        return {
            "platform": plat,
            "skipped_resume": skipped,
            "actual_calls": calls,
            "actual_cost_usd": round(cost, 6),
            "items_created": created,
            "items_updated": updated,
            "warnings_count": len(warnings),
        }

    results = await asyncio.gather(*[_run_platform(p) for p in platforms])
    summary = {
        "planned_calls": len(FR_3PLATFORM_PLAN) * len(platforms),
        "skipped_resume": sum(int(r["skipped_resume"]) for r in results),
        "actual_calls": sum(int(r["actual_calls"]) for r in results),
        "actual_cost_usd": round(sum(float(r["actual_cost_usd"]) for r in results), 6),
        "items_created": sum(int(r["items_created"]) for r in results),
        "items_updated": sum(int(r["items_updated"]) for r in results),
        "by_platform": results,
    }
    print(f"[stage:fr_3platform] {json.dumps(summary, ensure_ascii=False)}", flush=True)
    return summary


async def _run_stage_infer_scenes(
    session_factory: Any, workspace_id: uuid.UUID
) -> dict[str, Any]:
    from data_intelligence_hub.services.social_scene_inference import (
        run_scene_inference_on_workspace,
    )

    async with session_factory() as session:
        summary = await run_scene_inference_on_workspace(session, workspace_id)
    print(f"[stage:infer_scenes] {json.dumps(summary, ensure_ascii=False)}", flush=True)
    return summary


async def _run_stage_export_xlsx(
    session_factory: Any, workspace_id: uuid.UUID, output_xlsx: Path
) -> dict[str, Any]:
    from data_intelligence_hub.services.social_wide_table_exporter import (
        export_v5_candidate_pool_xlsx,
    )

    async with session_factory() as session:
        _bytes, stats = await export_v5_candidate_pool_xlsx(
            session, workspace_id, output_path=output_xlsx
        )
    compact = {
        "output_path": stats.get("output_path"),
        "file_size_bytes": stats.get("file_size_bytes"),
        "source_item_count": stats.get("source_item_count"),
        "sheet_rows": {k: v["rows"] for k, v in stats["sheets"].items()},
        "spaced_hashtag_count": stats["spaced_hashtag_count"],
        "broken_numeric_ig_links": stats["broken_numeric_ig_links"],
        "nfc_twin_pairs_found": stats["nfc_twin_pairs_found"],
        "working_moms_countries": stats["working_moms_countries"],
        "minor_line_leak_count": stats["minor_line_leak_count"],
        "excluded_sheet_rows": stats["excluded_sheet_rows"],
        "engineering_jargon_hit_count": stats["engineering_jargon_hit_count"],
    }
    print(f"[stage:export_xlsx] {json.dumps(compact, ensure_ascii=False)}", flush=True)
    return compact


async def _run_pipeline(args: argparse.Namespace) -> int:
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

    from data_intelligence_hub.core.config import get_settings

    loaded_keys = _configure_runtime_env(args)
    get_settings.cache_clear()
    print(
        f"[init] stage={args.stage} resume={args.resume} max_calls={args.max_calls} "
        f"max_budget_usd={args.max_budget_usd} concurrency={args.concurrency} "
        f"loaded_key_names={sorted(loaded_keys)}",
        flush=True,
    )

    engine = create_async_engine(
        args.database_url,
        pool_pre_ping=True,
        pool_size=max(5, args.concurrency + 2),
        max_overflow=4,
    )
    session_factory = async_sessionmaker(
        bind=engine, class_=AsyncSession, expire_on_commit=False
    )

    try:
        workspace_id, workspace_slug = await _ensure_workspace(session_factory)
        print(f"[init] workspace_slug={workspace_slug} workspace_id={workspace_id}", flush=True)

        stage = args.stage
        needs_live = stage in {"all", "tk_2y", "eu_variants", "fr_3platform"}

        if stage in {"all", "seed"}:
            await _run_stage_seed(session_factory, workspace_id)

        if needs_live:
            wallet_before = await _check_wallet_balance(session_factory, workspace_id, "before")
            if not wallet_before["ok"]:
                print("[abort] Monid 钱包鉴权失败，中止实网采集。", flush=True)
                return 2
            bal_val = float(wallet_before["balance_usd"] or 0.0)
            if bal_val < 0.25:
                print(
                    f"[abort] Monid 余额不足 (${bal_val:.4f} < $0.25)，中止实网采集。",
                    flush=True,
                )
                return 2

        if stage in {"all", "tk_2y"}:
            await _run_stage_tk_2y(session_factory, workspace_id, resume=args.resume)

        if stage in {"all", "eu_variants"}:
            await _run_stage_eu_variants(
                session_factory, workspace_id, resume=args.resume, concurrency=args.concurrency
            )

        if stage in {"all", "fr_3platform"}:
            await _run_stage_fr_3platform(
                session_factory, workspace_id, resume=args.resume, concurrency=args.concurrency
            )

        if needs_live:
            await _check_wallet_balance(session_factory, workspace_id, "after")

        if stage in {"all", "infer_scenes"}:
            await _run_stage_infer_scenes(session_factory, workspace_id)

        if stage in {"all", "export_xlsx"}:
            await _run_stage_export_xlsx(session_factory, workspace_id, Path(args.output_xlsx))
    finally:
        await engine.dispose()
    return 0


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="ST-Workbench v5.0 Wave 3 Social Pipeline")
    parser.add_argument(
        "--stage",
        choices=[
            "all",
            "seed",
            "tk_2y",
            "eu_variants",
            "fr_3platform",
            "infer_scenes",
            "export_xlsx",
        ],
        default="all",
    )
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--max-calls", type=int, default=125)
    parser.add_argument("--max-budget-usd", type=float, default=0.24)
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--database-url", default=DEFAULT_DB_URL)
    parser.add_argument("--keys-env", default=DEFAULT_KEYS_ENV)
    parser.add_argument("--output-xlsx", default=DEFAULT_OUTPUT_XLSX)
    return parser


def main() -> int:
    parser = _build_parser()
    args = parser.parse_args()
    return asyncio.run(_run_pipeline(args))


if __name__ == "__main__":
    raise SystemExit(main())
