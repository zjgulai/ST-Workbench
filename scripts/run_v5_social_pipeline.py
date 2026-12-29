#!/usr/bin/env python3
"""ST-Workbench v5.0 Wave 3/4 社媒原生全链路交付流水线。

安全与成本红线：
- 仅在 Python 内存中从 ``--keys-env`` 读取密钥写入 ``os.environ``，绝不打印、记录或落盘任何密钥值。
- 支持 ``--transport-mode {auto,direct_only,monid_proxy_first}``，仅在进程 env 注入
  ``TIKHUB_DAILY_CALL_LIMIT=1600``（不改 ``config.py`` 默认值）。
- 并发安全：每个并发任务独立创建 ``AsyncSession``，Track B 按国家分区、Track C 按平台分区，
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
    "欧洲母婴Hashtag候选池大宽表_v5_full.xlsx"
)
FR_SEED_XLSX = Path("/Users/pray/Downloads/欧洲业务需求及数据/Momcozy_法国INS标签词表_按品类.xlsx")
US_SEED_XLSX = Path("/Users/pray/Downloads/欧洲业务需求及数据/美国母婴TK核心标签维度表.xlsx")
PRIORITY_RANK = {"P0": 0, "P1": 1, "P2": 2, "P3": 3}

TK_2Y_PLAN: tuple[dict[str, str | None], ...] = tuple(
    {"keyword": kw, "product_line": pl, "sub_category": sub, "scene_tag": sc}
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
    {"country_code": cc, "native_phrase": p, "product_line": pl, "scene_tag": sc}
    for cc, p, pl, sc in (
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
        ("PL", "laktator kwantowy zx99q", "吸奶器(P0)", None),
        ("DE", "stillbh büroklammer xz88q", "服纺(P1)", None),
    )
)

FR_3PLATFORM_PLAN: tuple[dict[str, str | None], ...] = tuple(
    {
        "search_keyword": kw, "product_line": pl,
        "sub_category": sub, "scene_tag": sc, "priority_hint": prio,
    }
    for kw, pl, sub, sc, prio in (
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
        ("maman active", "跨品线", None, "Working Moms", "P1"),
        ("reprise du travail", "跨品线", None, "Working Moms", "P1"),
        ("tirer son lait au travail", "跨品线", None, "Working Moms", "P1"),
        ("crèche", "跨品线", None, "Working Moms", "P1"),
        ("maman débordée", "跨品线", None, "Working Moms", "P1"),
        ("charge mentale", "跨品线", None, "Working Moms", "P1"),
        ("tirer son lait au bureau", "跨品线", None, "Working Moms", "P1"),
        ("assistante maternelle", "跨品线", None, "Working Moms", "P1"),
        ("routine du matin avec bébé", "跨品线", None, "Working Moms", "P1"),
    )
)


def _norm_key_text(value: str | None) -> str:
    return unicodedata.normalize("NFC", value or "").strip().lower()


def _load_keys_into_environ(keys_env_path: Path) -> list[str]:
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
        val = raw_val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in {"'", '"'}:
            val = val[1:-1]
        if key_name and val:
            os.environ[key_name] = val
            loaded_names.append(key_name)
    return loaded_names


def _configure_runtime_env(args: argparse.Namespace) -> list[str]:
    loaded_keys = _load_keys_into_environ(Path(args.keys_env))
    mode = "direct_only" if args.stage == "smoke_direct" else args.transport_mode
    os.environ["DATABASE_URL"] = args.database_url
    os.environ["COLLECTION_NETWORK_MODE"] = "restricted"
    os.environ["TIKHUB_TRANSPORT_MODE"] = mode
    os.environ["TOPIC_RADAR_PROVIDER"] = "monid" if mode == "monid_proxy_first" else "tikhub"
    os.environ["TIKHUB_DAILY_CALL_LIMIT"] = "1600"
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
            await session.execute(select(Workspace).where(Workspace.slug == DEMO_WORKSPACE_SLUG))
        ).scalar_one_or_none()
        if ws is not None:
            return ws.id, ws.slug
        owner = (
            await session.execute(select(User).where(User.email == "v5-wave3-pipeline@local.test"))
        ).scalar_one_or_none()
        if owner is None:
            owner = User(
                email="v5-wave3-pipeline@local.test",
                password_hash="local-pipeline-disabled",
                name="Wave3 Pipeline",
            )
            session.add(owner)
            await session.flush()
        ws = Workspace(name="ST-Workbench v5 Wave3", slug=DEMO_WORKSPACE_SLUG, owner_id=owner.id)
        session.add(ws)
        await session.flush()
        session.add(WorkspaceMember(workspace_id=ws.id, user_id=owner.id, role="owner"))
        await session.commit()
        return ws.id, ws.slug


async def _load_fetched_tuples(
    session_factory: Any, workspace_id: uuid.UUID
) -> set[tuple[str, str, str]]:
    """从数据库读取已实网成功抓取过的 (keyword, platform, country) 三元组集合。"""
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
    for platform, country, src_kw, _origin, _col_status, raw_metrics in rows:
        metrics = raw_metrics if isinstance(raw_metrics, dict) else {}
        plat_norm = _norm_key_text(platform)
        cc_norm = (country or "").strip().upper()
        ok_plats = metrics.get("fetched_platforms_ok")
        if isinstance(ok_plats, list):
            for entry in ok_plats:
                if isinstance(entry, dict):
                    p_ok = _norm_key_text(str(entry.get("platform") or plat_norm))
                    k_ok = _norm_key_text(str(entry.get("keyword") or ""))
                    c_ok = str(entry.get("country") or cc_norm).upper()
                    if k_ok and p_ok:
                        fetched.add((k_ok, p_ok, c_ok))
        is_excluded = bool(metrics.get("excluded_no_content"))
        if is_excluded:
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
    session: Any,
    item_ids: list[uuid.UUID],
    keyword: str,
    *,
    platform: str | None = None,
    country: str | None = None,
) -> None:
    if not item_ids:
        return
    from sqlalchemy import select

    from data_intelligence_hub.models.topic_radar import TopicRadarItem

    target = _norm_key_text(keyword)
    clean_kw = unicodedata.normalize("NFC", keyword).strip()
    rows = list(
        (await session.execute(select(TopicRadarItem).where(TopicRadarItem.id.in_(item_ids[:5]))))
        .scalars()
    )
    changed = False
    for row in rows:
        rm = dict(row.raw_metrics or {})
        kw_list = list(rm.get("fetched_search_keywords") or [])
        if target not in {_norm_key_text(str(x)) for x in kw_list}:
            kw_list.append(clean_kw)
            rm["fetched_search_keywords"] = kw_list
            changed = True
        if platform and country:
            ok_list = list(rm.get("fetched_platforms_ok") or [])
            marker = {"keyword": clean_kw, "platform": platform, "country": country}
            if marker not in ok_list:
                ok_list.append(marker)
                rm["fetched_platforms_ok"] = ok_list
                changed = True
        row.raw_metrics = rm
    if changed:
        await session.commit()


async def _check_monid_balance(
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
        "label": label, "ok": bal.ok, "http_status": bal.http_status,
        "balance_usd": bal.balance_usd, "held_usd": bal.held_usd, "error_code": bal.error_code,
    }
    print(f"[wallet:monid:{label}] {json.dumps(info, ensure_ascii=False)}", flush=True)
    return info


async def _check_tikhub_balance(
    session_factory: Any, workspace_id: uuid.UUID, label: str
) -> dict[str, Any]:
    from data_intelligence_hub.collectors.live_topic_providers import probe_tikhub_balance
    from data_intelligence_hub.core.config import get_settings
    from data_intelligence_hub.services.live_quota_ledger import live_ledger_context

    async with session_factory() as session:
        with live_ledger_context(session, workspace_id, operation="probe_balance"):
            bal = await probe_tikhub_balance(get_settings())
        await session.commit()
    info = {"label": label, **bal}
    print(f"[wallet:tikhub:{label}] {json.dumps(info, ensure_ascii=False)}", flush=True)
    return info


async def _run_stage_smoke_direct(
    session_factory: Any, workspace_id: uuid.UUID
) -> int:
    """Step A：TikHub 直连 3-Call 冒烟（TT/IG/YT 各 1 次），严格校验 <5s 与 200 非空。"""
    from data_intelligence_hub.core.config import get_settings
    from data_intelligence_hub.services.social_expansion_engine import (
        COST_INSTAGRAM_SEARCH_USD,
        COST_TIKTOK_SEARCH_USD,
        COST_YOUTUBE_SEARCH_USD,
        ENDPOINT_INSTAGRAM_GENERAL_SEARCH,
        ENDPOINT_TIKTOK_VIDEO_SEARCH,
        ENDPOINT_YOUTUBE_GENERAL_SEARCH,
    )
    from data_intelligence_hub.services.tikhub_transport import call_tikhub_endpoint

    tikhub_bal = await _check_tikhub_balance(session_factory, workspace_id, "smoke_before")
    await _check_monid_balance(session_factory, workspace_id, "smoke_before")
    bal_val = tikhub_bal.get("balance_usd")
    if not tikhub_bal.get("available") or bal_val is None or float(bal_val) < 1.0:
        print(f"[abort] TikHub 余额不足或探测失败: {bal_val} (< $1.00)", flush=True)
        return 2

    settings = get_settings()
    probes = (
        (
            "tiktok", ENDPOINT_TIKTOK_VIDEO_SEARCH,
            {"keyword": "tire-lait", "sort_type": 0, "publish_time": 0, "count": 5, "region": "FR"},
            COST_TIKTOK_SEARCH_USD,
        ),
        (
            "instagram", ENDPOINT_INSTAGRAM_GENERAL_SEARCH,
            {"keyword": "tire-lait"},
            COST_INSTAGRAM_SEARCH_USD,
        ),
        (
            "youtube", ENDPOINT_YOUTUBE_GENERAL_SEARCH,
            {"search_query": "tire-lait", "language_code": "fr-FR", "country_code": "FR"},
            COST_YOUTUBE_SEARCH_USD,
        ),
    )
    all_ok = True
    results: list[dict[str, Any]] = []
    for plat, endpoint, params, est_cost in probes:
        async with session_factory() as session:
            res = await call_tikhub_endpoint(
                endpoint, method="GET", query_params=params, platform=plat,
                operation="smoke_direct_probe", estimated_cost_usd=est_cost,
                settings=settings, session=session, workspace_id=workspace_id,
            )
            await session.commit()
        passed = (
            res.ok
            and res.provider_recorded == "tikhub"
            and res.http_status == 200
            and res.latency_ms < 15000
            and len(res.items) > 0
        )
        if not passed:
            all_ok = False
        results.append({
            "platform": plat, "ok": res.ok, "provider_used": res.provider_recorded,
            "http_status": res.http_status, "latency_ms": res.latency_ms,
            "items_count": len(res.items), "cost_usd": res.cost_usd,
            "error_code": res.error_code, "passed": passed,
        })
    smoke_payload = {"all_passed": all_ok, "results": results}
    print(f"[stage:smoke_direct] {json.dumps(smoke_payload, ensure_ascii=False)}", flush=True)
    return 0 if all_ok else 3


def _build_full_fr_seeds() -> tuple[list[dict[str, Any]], list[dict[str, Any]], int]:
    from data_intelligence_hub.services.social_seed_importer import (
        build_french_working_moms_expert_seeds,
        parse_social_seeds,
    )

    fr_parsed = parse_social_seeds(
        file_content=FR_SEED_XLSX.read_bytes(), filename=FR_SEED_XLSX.name, source_market="FR"
    )
    expert_seeds = build_french_working_moms_expert_seeds()
    all_cands = [*fr_parsed["candidates"], *expert_seeds]
    merged: dict[str, dict[str, Any]] = {}
    for cand in all_cands:
        raw_kw = str(cand.get("search_keyword") or cand.get("source_search_keyword") or "").strip()
        key = _norm_key_text(raw_kw)
        if not key:
            continue
        prio = str(cand.get("priority_hint") or "P2").upper()
        if prio not in PRIORITY_RANK:
            prio = "P2"
        scene = cand.get("scene_tag")
        sub = cand.get("sub_category")
        pl = cand.get("product_line") or cand.get("canonical_product_line")
        existing = merged.get(key)
        if existing is None:
            merged[key] = {
                "search_keyword": unicodedata.normalize("NFC", raw_kw),
                "product_line": pl,
                "sub_category": sub,
                "scene_tag": scene,
                "priority_hint": prio,
            }
        else:
            if PRIORITY_RANK[prio] < PRIORITY_RANK[str(existing["priority_hint"])]:
                existing["priority_hint"] = prio
            if scene == "Working Moms":
                existing["scene_tag"] = "Working Moms"
            elif not existing.get("scene_tag") and scene:
                existing["scene_tag"] = scene
            if not existing.get("product_line") and pl:
                existing["product_line"] = pl
            if not existing.get("sub_category") and sub:
                existing["sub_category"] = sub
    plan = sorted(
        merged.values(),
        key=lambda x: (PRIORITY_RANK[str(x["priority_hint"])], _norm_key_text(x["search_keyword"])),
    )
    return all_cands, plan, int(fr_parsed["parsed_count"])


async def _run_stage_seed(session_factory: Any, workspace_id: uuid.UUID) -> dict[str, Any]:
    from sqlalchemy import select

    from data_intelligence_hub.models.topic_radar import TopicRadarItem
    from data_intelligence_hub.models.workspace import Workspace
    from data_intelligence_hub.services.social_seed_importer import (
        build_french_working_moms_expert_seeds,
        commit_social_seeds,
        parse_social_seeds,
    )

    fr_parsed = parse_social_seeds(
        file_content=FR_SEED_XLSX.read_bytes(), filename=FR_SEED_XLSX.name, source_market="FR"
    )
    expert_seeds = build_french_working_moms_expert_seeds()
    us_parsed = parse_social_seeds(
        file_content=US_SEED_XLSX.read_bytes(), filename=US_SEED_XLSX.name, source_market="US"
    )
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
        wm_res = await commit_social_seeds(session, ws, expert_seeds, collect_mode="defer")
        us_res = await commit_social_seeds(
            session, ws, us_parsed["candidates"], collect_mode="defer"
        )
        probes = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == workspace_id,
                        TopicRadarItem.normalized_key.in_(["kidscartoon", "reborn"]),
                    )
                )
            ).scalars()
        )
    summary = {
        "fr_sheets": len(fr_parsed.get("sheet_summaries", [])),
        "fr_parsed": fr_parsed["parsed_count"],
        "fr_created": fr_res.items_created, "fr_updated": fr_res.items_updated,
        "wm_expert_count": len(expert_seeds),
        "wm_created": wm_res.items_created, "wm_updated": wm_res.items_updated,
        "us_parsed": us_parsed["parsed_count"],
        "us_retained_candidates": len(us_parsed["candidates"]) - len(us_isolated),
        "us_isolated_candidates": len(us_isolated),
        "us_created": us_res.items_created, "us_updated": us_res.items_updated,
        "minor_line_probes": [
            {"keyword": r.keyword, "platform": r.platform, "status": r.status} for r in probes
        ],
    }
    print(f"[stage:seed] {json.dumps(summary, ensure_ascii=False)}", flush=True)
    return summary


async def _run_stage_tk_2y(
    session_factory: Any, workspace_id: uuid.UUID, *, resume: bool
) -> dict[str, Any]:
    from data_intelligence_hub.core.config import get_settings
    from data_intelligence_hub.services.social_expansion_engine import expand_tk_2y_top_videos

    fetched = await _load_fetched_tuples(session_factory, workspace_id) if resume else set()
    settings = get_settings()
    calls = created = updated = skipped = 0
    cost = 0.0
    warnings: list[str] = []
    for entry in TK_2Y_PLAN:
        kw = str(entry["keyword"])
        if resume and (_norm_key_text(kw), "tiktok", "US") in fetched:
            skipped += 1
            continue
        async with session_factory() as session:
            res = await expand_tk_2y_top_videos(
                session, workspace_id, [kw], region="US", target_country="US",
                product_line=entry["product_line"], sub_category=entry["sub_category"],
                scene_tag=entry["scene_tag"], window_months=24, max_pages=1,
                include_90d_trends=False, dry_run=False, settings=settings,
            )
            ids = [uuid.UUID(c["item_id"]) for c in res.get("candidates", []) if c.get("item_id")]
            if not res.get("warnings"):
                await _record_fetched_keyword(session, ids, kw, platform="tiktok", country="US")
        calls += int(res["actual_calls"])
        cost += float(res["actual_cost_usd"])
        created += int(res["items_created"])
        updated += int(res["items_updated"])
        warnings.extend(res.get("warnings", []))
    summary = {
        "planned": len(TK_2Y_PLAN), "skipped_resume": skipped, "actual_calls": calls,
        "actual_cost_usd": round(cost, 6), "items_created": created, "items_updated": updated,
        "warnings_count": len(warnings),
    }
    print(f"[stage:tk_2y] {json.dumps(summary, ensure_ascii=False)}", flush=True)
    return summary


async def _run_stage_eu_variants(
    session_factory: Any, workspace_id: uuid.UUID, *, resume: bool, concurrency: int
) -> dict[str, Any]:
    from data_intelligence_hub.core.config import get_settings
    from data_intelligence_hub.services.social_variant_verifier import expand_eu_locale_variants

    fetched = await _load_fetched_tuples(session_factory, workspace_id) if resume else set()
    by_country: dict[str, list[dict[str, str | None]]] = defaultdict(list)
    skipped = 0
    for entry in EU_VARIANTS_PLAN:
        cc = str(entry["country_code"]).upper()
        if resume and (_norm_key_text(entry["native_phrase"]), "tiktok", cc) in fetched:
            skipped += 1
            continue
        by_country[cc].append(entry)
    settings = get_settings()
    sem = asyncio.Semaphore(max(1, min(concurrency, 4)))

    async def _run_country(cc: str, entries: list[dict[str, str | None]]) -> dict[str, Any]:
        async with sem, session_factory() as session:
            return {"country": cc, **(await expand_eu_locale_variants(
                session, workspace_id, variants=entries, max_calls=len(entries),
                dry_run=False, settings=settings,
            ))}

    results = await asyncio.gather(*[_run_country(c, e) for c, e in by_country.items()])
    summary = {
        "planned": len(EU_VARIANTS_PLAN), "skipped_resume": skipped,
        "actual_calls": sum(int(r["actual_calls"]) for r in results),
        "actual_cost_usd": round(sum(float(r["actual_cost_usd"]) for r in results), 6),
        "items_created": sum(int(r["items_created"]) for r in results),
        "items_updated": sum(int(r["items_updated"]) for r in results),
        "items_excluded": sum(int(r["items_excluded"]) for r in results),
    }
    print(f"[stage:eu_variants] {json.dumps(summary, ensure_ascii=False)}", flush=True)
    return summary


def _is_transient_warning(warnings: list[str]) -> bool:
    joined = " ".join(warnings).lower()
    return any(tok in joined for tok in ("502", "503", "504", "timeout"))


async def _run_stage_fr_3platform(
    session_factory: Any,
    workspace_id: uuid.UUID,
    *,
    resume: bool,
    concurrency: int,
    full_fr: bool,
    max_budget_usd: float,
) -> dict[str, Any]:
    from sqlalchemy import select

    from data_intelligence_hub.core.config import get_settings
    from data_intelligence_hub.models.workspace import Workspace
    from data_intelligence_hub.services.social_expansion_engine import (
        expand_keyword_cooccurrence,
    )
    from data_intelligence_hub.services.social_seed_importer import commit_social_seeds

    if full_fr:
        all_cands, plan, fr_parsed_cnt = _build_full_fr_seeds()
        async with session_factory() as session:
            ws = (
                await session.execute(select(Workspace).where(Workspace.id == workspace_id))
            ).scalar_one()
            seed_res = await commit_social_seeds(session, ws, all_cands, collect_mode="defer")
        print(
            f"[fr_full_seed] parsed={fr_parsed_cnt}+12={len(all_cands)} "
            f"unique_keywords={len(plan)} "
            f"created={seed_res.items_created} updated={seed_res.items_updated}",
            flush=True,
        )
    else:
        plan = list(FR_3PLATFORM_PLAN)

    fetched = await _load_fetched_tuples(session_factory, workspace_id) if resume else set()
    settings = get_settings()
    platforms = ("instagram", "youtube", "tiktok")
    sem = asyncio.Semaphore(max(1, min(concurrency, 3)))
    state = {"calls": 0, "cost": 0.0, "done_pairs": 0, "stopped_budget": False}
    state_lock = asyncio.Lock()
    warn_cap = max(0.0, min(3.0, max_budget_usd - 0.1))

    async def _run_platform(plat: str) -> dict[str, Any]:
        calls = created = updated = skipped = retried = fail_cnt = 0
        cost = 0.0
        async with sem:
            for seed in plan:
                if state["stopped_budget"]:
                    break
                kw = str(seed["search_keyword"])
                if resume and (_norm_key_text(kw), plat, "FR") in fetched:
                    skipped += 1
                    continue
                res: dict[str, Any] = {}
                for attempt in range(2):
                    async with session_factory() as session:
                        res = await expand_keyword_cooccurrence(
                            session, workspace_id,
                            items=[{
                                "search_keyword": kw, "target_market": "FR",
                                "target_platforms": [plat],
                                "product_line": seed["product_line"],
                                "sub_category": seed["sub_category"],
                                "scene_tag": seed["scene_tag"],
                                "priority_hint": seed["priority_hint"] or "P1",
                            }],
                            target_platforms=[plat], enrich_yt_details=False,
                            max_batch_size=1, dry_run=False, settings=settings,
                        )
                        ids = [
                            uuid.UUID(c["item_id"])
                            for c in res.get("candidates", []) if c.get("item_id")
                        ]
                        if not res.get("warnings"):
                            await _record_fetched_keyword(
                                session, ids, kw, platform=plat, country="FR"
                            )
                    calls += int(res["actual_calls"])
                    cost += float(res["actual_cost_usd"])
                    created += int(res["items_created"])
                    updated += int(res["items_updated"])
                    warns = list(res.get("warnings") or [])
                    if (
                        attempt == 0 and warns and _is_transient_warning(warns)
                        and float(res["actual_cost_usd"]) == 0.0
                    ):
                        retried += 1
                        await asyncio.sleep(2.0)
                        continue
                    if warns:
                        fail_cnt += 1
                        print(
                            f"[warn:fr_3platform] plat={plat} kw={kw!r} warns={warns}",
                            flush=True,
                        )
                    break
                async with state_lock:
                    state["calls"] += int(res.get("actual_calls", 0))
                    state["cost"] = round(state["cost"] + float(res.get("actual_cost_usd", 0.0)), 6)
                    state["done_pairs"] += 1
                    if state["done_pairs"] % 20 == 0:
                        print(
                            f"[progress:fr_3platform] pairs={state['done_pairs']} "
                            f"calls={state['calls']} session_cost=${state['cost']:.4f}",
                            flush=True,
                        )
                    if state["cost"] >= warn_cap:
                        state["stopped_budget"] = True
                        print(
                            f"[budget-guard] session_cost=${state['cost']:.4f} >= "
                            f"${warn_cap:.2f}, stopping.",
                            flush=True,
                        )
        return {
            "platform": plat, "skipped_resume": skipped, "actual_calls": calls,
            "actual_cost_usd": round(cost, 6), "items_created": created,
            "items_updated": updated, "retried": retried, "warnings_count": fail_cnt,
        }

    results = await asyncio.gather(*[_run_platform(p) for p in platforms])
    summary = {
        "unique_keywords": len(plan), "planned_calls": len(plan) * 3,
        "skipped_resume": sum(int(r["skipped_resume"]) for r in results),
        "actual_calls": sum(int(r["actual_calls"]) for r in results),
        "actual_cost_usd": round(sum(float(r["actual_cost_usd"]) for r in results), 6),
        "items_created": sum(int(r["items_created"]) for r in results),
        "items_updated": sum(int(r["items_updated"]) for r in results),
        "stopped_budget": state["stopped_budget"],
        "by_platform": results,
    }
    print(f"[stage:fr_3platform] {json.dumps(summary, ensure_ascii=False)}", flush=True)
    return summary


async def _run_stage_infer_scenes(session_factory: Any, workspace_id: uuid.UUID) -> dict[str, Any]:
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
        "nfc_twin_pairs_count": len(stats["nfc_twin_pairs_found"]),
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
        f"[init] stage={args.stage} mode={os.environ['TIKHUB_TRANSPORT_MODE']} "
        f"full_fr={args.full_fr} resume={args.resume} max_budget_usd={args.max_budget_usd} "
        f"concurrency={args.concurrency} loaded_key_names={sorted(loaded_keys)}",
        flush=True,
    )
    engine = create_async_engine(
        args.database_url, pool_pre_ping=True,
        pool_size=max(5, args.concurrency + 2), max_overflow=4,
    )
    session_factory = async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)
    try:
        workspace_id, workspace_slug = await _ensure_workspace(session_factory)
        print(f"[init] workspace_slug={workspace_slug} workspace_id={workspace_id}", flush=True)
        stage = args.stage
        if stage == "smoke_direct":
            return await _run_stage_smoke_direct(session_factory, workspace_id)
        if stage in {"all", "seed"}:
            await _run_stage_seed(session_factory, workspace_id)
        needs_live = stage in {"all", "tk_2y", "eu_variants", "fr_3platform"}
        if needs_live:
            await _check_tikhub_balance(session_factory, workspace_id, "before")
            await _check_monid_balance(session_factory, workspace_id, "before")
        if stage in {"all", "tk_2y"}:
            await _run_stage_tk_2y(session_factory, workspace_id, resume=args.resume)
        if stage in {"all", "eu_variants"}:
            await _run_stage_eu_variants(
                session_factory, workspace_id, resume=args.resume, concurrency=args.concurrency
            )
        if stage in {"all", "fr_3platform"}:
            await _run_stage_fr_3platform(
                session_factory, workspace_id, resume=args.resume,
                concurrency=args.concurrency, full_fr=args.full_fr,
                max_budget_usd=args.max_budget_usd,
            )
        if needs_live:
            await _check_tikhub_balance(session_factory, workspace_id, "after")
            await _check_monid_balance(session_factory, workspace_id, "after")
        if stage in {"all", "infer_scenes"}:
            await _run_stage_infer_scenes(session_factory, workspace_id)
        if stage in {"all", "export_xlsx"}:
            await _run_stage_export_xlsx(session_factory, workspace_id, Path(args.output_xlsx))
    finally:
        await engine.dispose()
    return 0


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="ST-Workbench v5.0 Wave 3/4 Social Pipeline")
    parser.add_argument(
        "--stage",
        choices=[
            "all", "seed", "smoke_direct", "tk_2y",
            "eu_variants", "fr_3platform", "infer_scenes", "export_xlsx",
        ],
        default="all",
    )
    parser.add_argument(
        "--transport-mode",
        choices=["auto", "direct_only", "monid_proxy_first"],
        default="auto",
    )
    parser.add_argument("--full-fr", action="store_true")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--max-calls", type=int, default=600)
    parser.add_argument("--max-budget-usd", type=float, default=3.50)
    parser.add_argument("--concurrency", type=int, default=3)
    parser.add_argument("--database-url", default=DEFAULT_DB_URL)
    parser.add_argument("--keys-env", default=DEFAULT_KEYS_ENV)
    parser.add_argument("--output-xlsx", default=DEFAULT_OUTPUT_XLSX)
    return parser


def main() -> int:
    return asyncio.run(_run_pipeline(_build_parser().parse_args()))


if __name__ == "__main__":
    raise SystemExit(main())
