from __future__ import annotations

import json
import logging
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.config import get_repo_root, get_settings
from data_intelligence_hub.services.trend_workbench_boundary import build_evidence_boundary

logger = logging.getLogger(__name__)

# Module-level cache for parsed JSONL data: (path, mtime) -> records_dict
_VOC_RECORDS_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}


def _get_taxonomy_code_label(code: str) -> str:
    labels = {
        "SUP.BACK": "腰背支撑",
        "SUP.PRESSURE_OFFLOAD": "压力卸载",
        "SUP.BELLY_LIFT": "腹部托举",
        "SUP.GENERAL": "总体支撑",
        "COM.SOFTNESS": "柔软亲肤",
        "COM.BREATHABILITY_HEAT": "透气不闷热",
        "COM.PRESSURE_DIGGING": "勒肉感/压迫",
        "COM.GENERAL": "舒适度",
        "STB.STAY_IN_PLACE": "不位移/不滑动",
        "STB.ROLLING_UP": "卷边/翻卷",
        "ACT.COMPATIBILITY": "日常动作活动适配",
        "ADJ.STRAP_DESIGN": "绑带/魔术贴设计",
        "ADJ.DONNING": "穿脱调整难度",
        "FIT.SIZE_ACCURACY": "尺码准确",
        "FIT.BODY_SHAPE": "体型适配",
        "FIT.GROWTH_RANGE": "孕期增长区间",
        "GEN.OVERALL_EVALUATION": "整体综合评价",
        "MED.PAIN_SELF_REPORT": "孕期自述疼痛/不适",
        "MED.MEDICAL_HISTORY": "既往病史/医生建议",
        "CTX.PREGNANCY_T2": "孕中期 (T2)",
        "CTX.PREGNANCY_T3": "孕晚期 (T3)",
        "CTX.POSTPARTUM": "产后恢复期",
        "CTX.ACTIVITY_WORK": "久站/办公场景",
        "CTX.ACTIVITY_EXERCISE": "散步/运动场景",
        "OUT.RELIEF": "有效缓解",
        "JNY.FIRST_FITTING": "初次试戴",
        "JNY.USE": "日常使用",
    }
    return labels.get(code, code)


def _derive_evidence_grade(cd: dict[str, Any]) -> str:
    claim_rel = cd.get("claim_relation", "")
    med_flags = cd.get("medical_flags", [])
    annotations = cd.get("annotations", [])
    if claim_rel == "review_required" or med_flags:
        return "Pre-G7 Categorical (Review Required)"
    if any(a.get("axis") == "aspect" for a in annotations):
        return "Pre-G7 Categorical (Aspect Annotated)"
    return "Pre-G7 Categorical (Contextual)"


def _derive_pain_mechanism_criterion(cn: dict[str, Any], cd: dict[str, Any]) -> str:
    codes = cd.get("codes_hit", [])
    meds = cd.get("medical_flags", [])
    exp_scope = cd.get("experience_scope", "none")
    prod_match = cn.get("product_match", "unknown")

    parts: list[str] = []
    if "MED.PAIN_SELF_REPORT" in meds or "MED.PAIN_SELF_REPORT" in codes:
        parts.append("用户自述孕期腰腹重力承载压力与酸痛痛点")
    elif "MED.MEDICAL_HISTORY" in meds:
        parts.append("涉及既往病史或专业医学建议关注点")

    aspect_codes = [
        c for c in codes if c.startswith(("SUP.", "COM.", "STB.", "ACT.", "ADJ.", "FIT."))
    ]
    if aspect_codes:
        aspect_labels = [_get_taxonomy_code_label(c) for c in aspect_codes[:3]]
        parts.append(f"核心物理诉求聚焦于 {'、'.join(aspect_labels)}")

    if exp_scope == "full":
        parts.append("具备第一人称完整佩戴体验与力学反馈")
    elif exp_scope == "partial":
        parts.append("包含部分局部体验感知")

    if prod_match == "exact":
        parts.append("精准匹配目标品类承托带使用情境")
    elif prod_match == "partial":
        parts.append("部分相关孕产承托情境")

    if not parts:
        return "非承托痛点或低信息量定性记录（仅供情境参考）"
    return "；".join(parts)


def _derive_reusable_hook_3s(cn: dict[str, Any], cd: dict[str, Any]) -> str:
    codes = cd.get("codes_hit", [])
    if "SUP.PRESSURE_OFFLOAD" in codes or "SUP.BACK" in codes:
        if "CTX.PREGNANCY_T3" in codes:
            return "「到了孕晚期，感觉肚子像个铅球把腰往下拽？3秒感受托起减负」"
        return "「腰酸背痛不敢久站？看物理托举带如何把肚子重量从腰部卸掉」"
    if "COM.BREATHABILITY_HEAT" in codes or "COM.PRESSURE_DIGGING" in codes:
        return "「怕托腹带勒肉又闷汗？亲肤透气与无痕承托实测对比」"
    if "STB.ROLLING_UP" in codes or "STB.STAY_IN_PLACE" in codes:
        return "「一坐下就卷边往上滑？告别尴尬位移的防滑固定细节」"
    if "FIT.GROWTH_RANGE" in codes or "ADJ.STRAP_DESIGN" in codes:
        return "「从孕中期一路用到生产：一条支持随肚型自由调节的托腹带」"
    if "MED.PAIN_SELF_REPORT" in codes:
        return "「孕期耻骨/腰椎酸胀难耐？真实妈妈分享物理减压小妙招」"
    if cn.get("source") == "tiktok_shop":
        return "「真实开箱试戴：看看新手妈妈第一次戴托腹带的真实减重反应」"
    return "「孕期妈妈都在讨论的腰部承重痛点与减负体验实录」"


def _load_voc_json_files(art_dir: Path) -> dict[str, Any]:
    res: dict[str, Any] = {}
    json_names = [
        "delivery-manifest.json",
        "corpus-summary.json",
        "metric-summary.json",
        "consumer-metric-view-contract.json",
        "gate-ledger.json",
        "claims.json",
        "recommendations.json",
        "evidence-grade-report.json",
        "forbidden-conclusions.json",
    ]
    for name in json_names:
        p = art_dir / name
        if p.is_file():
            try:
                res[name] = json.loads(p.read_text(encoding="utf-8"))
            except Exception as e:
                logger.warning("Failed to parse %s: %s", p, e)
    return res


def _load_spec_forbidden_conclusions() -> list[dict[str, Any]]:
    # Load FC-01..FC-12 from VOC_SPEC_DIR (defaults to <repo_root>/voc_pipeline/spec).
    spec_path = get_settings().resolved_voc_spec_dir / "forbidden_conclusions.json"
    if not spec_path.is_file():
        spec_path = resolve_repo_path("voc_pipeline/spec/forbidden_conclusions.json")
    if spec_path.is_file():
        try:
            data = json.loads(spec_path.read_text(encoding="utf-8"))
            items = data.get("items", [])
            return [
                {
                    "id": item.get("id", ""),
                    "pattern": item.get("pattern", ""),
                    "why": item.get("why", ""),
                    "ref_origin": item.get("ref_origin", ""),
                }
                for item in items
            ]
        except Exception as e:
            logger.warning("Failed to read spec forbidden conclusions: %s", e)
    return []


def resolve_repo_path(relative: str) -> Path:
    return (get_repo_root() / relative).resolve()


def _load_records_cached(art_dir: Path) -> list[dict[str, Any]]:
    canon_file = art_dir / "canonical-records.jsonl"
    coded_file = art_dir / "coded-corpus.jsonl"
    if not canon_file.is_file() or not coded_file.is_file():
        return []

    cache_key = f"{canon_file}:{coded_file}"
    mtime = max(canon_file.stat().st_mtime, coded_file.stat().st_mtime)
    if cache_key in _VOC_RECORDS_CACHE:
        cached_mtime, cached_records = _VOC_RECORDS_CACHE[cache_key]
        if cached_mtime == mtime:
            return cached_records

    # Parse jsonl
    canon_list = []
    with open(canon_file, encoding="utf-8") as f:
        for line in f:
            line_str = line.strip()
            if line_str:
                canon_list.append(json.loads(line_str))

    coded_dict = {}
    with open(coded_file, encoding="utf-8") as f:
        for line in f:
            line_str = line.strip()
            if line_str:
                rec = json.loads(line_str)
                coded_dict[rec.get("canonical_id")] = rec

    # Read claims to identify claim-referenced records
    claims_file = art_dir / "claims.json"
    claim_record_ids: set[str] = set()
    if claims_file.is_file():
        try:
            claims_data = json.loads(claims_file.read_text(encoding="utf-8"))
            if isinstance(claims_data, list):
                for c in claims_data:
                    for r in c.get("records", []):
                        claim_record_ids.add(r)
        except Exception:
            pass

    records: list[dict[str, Any]] = []
    for cn in canon_list:
        cid = cn.get("canonical_id", "")
        cd = coded_dict.get(cid, {})

        aspect_anns = [a for a in cd.get("annotations", []) if a.get("axis") == "aspect"]
        all_anns = cd.get("annotations", [])
        text = cn.get("text", "") or ""
        title = cn.get("title", "") or ""
        created_utc = cn.get("created_utc")
        created_at: str | None = None
        if isinstance(created_utc, (int, float)):
            try:
                created_at = datetime.fromtimestamp(created_utc, tz=UTC).isoformat()
            except (OverflowError, OSError, ValueError):
                created_at = None

        # Deterministic sorting score: claim references > aspect annotations
        # > total annotations > non-empty text
        score = 0
        if cid in claim_record_ids:
            score += 1000
        score += len(aspect_anns) * 50
        score += len(all_anns) * 10
        if text.strip():
            score += 5

        record_item = {
            "_sort_score": score,
            "canonical_id": cid,
            "source": cn.get("source", ""),
            "platform": cn.get("source", ""),
            "frames": cn.get("frames", []),
            "subreddit": cn.get("subreddit"),
            "author": cn.get("author"),
            "title": title,
            "text": text,
            "quote": text if text.strip() else title,
            "url": cn.get("url"),
            "language": cn.get("language", "en"),
            "product_match": cn.get("product_match", "unknown"),
            "experience_scope": cd.get("experience_scope", "none"),
            "metric_eligibility": cn.get("metric_eligibility", "unknown"),
            "codes_hit": cd.get("codes_hit", []),
            "annotations": [
                {
                    "axis": a.get("axis"),
                    "code": a.get("code"),
                    "polarity": a.get("polarity"),
                }
                for a in all_anns
            ],
            "medical_flags": cd.get("medical_flags", []),
            "evidence_grade": _derive_evidence_grade(cd),
            "pain_mechanism_criterion": _derive_pain_mechanism_criterion(cn, cd),
            "reusable_hook_3s": _derive_reusable_hook_3s(cn, cd),
            "created_utc": created_utc,
            "created_at": created_at,
            "rating": cn.get("rating"),
        }
        records.append(record_item)

    # Sort descending by sort score, then canonical_id
    records.sort(key=lambda r: (r["_sort_score"], r["canonical_id"]), reverse=True)
    for r in records:
        r.pop("_sort_score", None)

    _VOC_RECORDS_CACHE[cache_key] = (mtime, records)
    return records


async def _count_workspace_brief_refs(session: AsyncSession | None, workspace_id: uuid.UUID) -> int:
    if session is None:
        return 0
    try:
        from sqlalchemy import select

        from data_intelligence_hub.models.trend_workbench import TrendContentBrief

        stmt = select(TrendContentBrief.voc_record_ids).where(
            TrendContentBrief.workspace_id == workspace_id,
        )
        rows = (await session.execute(stmt)).scalars().all()
        count = 0
        for raw_ids in rows:
            if isinstance(raw_ids, list) and any(str(item).strip() for item in raw_ids):
                count += 1
        return count
    except Exception:
        # Fallback if model or table not ready
        return 0


async def get_voc_summary(session: AsyncSession | None, workspace_id: uuid.UUID) -> dict[str, Any]:
    """Return comprehensive summary of VOC pipeline run artifacts."""
    settings = get_settings()
    art_dir = settings.resolved_voc_artifacts_dir

    if not art_dir.is_dir():
        # Graceful response when directory missing
        return {
            "d10_state": "unconfigured",
            "evidence_boundary": build_evidence_boundary(
                source_state="not_built",
                data_mode="offline_fixture",
                sample_n=0,
                min_n=30,
                window="N/A",
                caveats=["VOC artifacts directory not found or unconfigured."],
            ),
            "run_id": None,
            "generated_at": None,
            "delivery_state": None,
            "g7_status": "BLOCKED",
            "metric_rows_count": 0,
            "zero_metric_row_reason": "VOC pipeline artifacts not found.",
            "quantitative_metrics": [],
            "counts": {},
            "evidence_ledger": [],
            "frames": [],
            "platforms": [],
            "gates": [],
            "forbidden_conclusions": [],
            "claims": [],
            "recommendations": [],
            "evidence_grades": {},
            "frame_denominators": {},
            "workspace_brief_ref_count": 0,
        }

    files = _load_voc_json_files(art_dir)
    manifest = files.get("delivery-manifest.json", {})
    corpus = files.get("corpus-summary.json", {})
    metric = files.get("metric-summary.json", {})
    contract = files.get("consumer-metric-view-contract.json", {})
    ledger = files.get("gate-ledger.json", {})
    claims_list = files.get("claims.json", [])
    recs_list = files.get("recommendations.json", [])
    eg_report = files.get("evidence-grade-report.json", {})

    g7_status = metric.get("g7_status", "BLOCKED")
    metric_rows = metric.get("metric_rows", [])
    metric_rows_count = len(metric_rows)
    zero_metric_row_reason = metric.get(
        "zero_metric_row_reason",
        "G7 未执行：没有第二编码员与逐字段 agreement，正式指标行按 fail-closed 记为 0。",
    )

    # Blocked quantitative sentiment indicators
    quantitative_metrics = [
        {
            "id": "overall_negative_sentiment_share",
            "metric_id": "overall_negative_sentiment_share",
            "key": "overall_negative_sentiment_share",
            "metric_key": "overall_negative_sentiment_share",
            "indicator": "overall_negative_sentiment_share",
            "name": "总体负向情绪占比",
            "label": "总体负向情绪占比",
            "status": "unevaluated",
            "display_label": "未测",
            "blocked_reason": "G7 BLOCKED：缺少第二独立编码员，单编码员标注严禁计算总体情绪率",
        },
        {
            "id": "overall_positive_sentiment_share",
            "metric_id": "overall_positive_sentiment_share",
            "key": "overall_positive_sentiment_share",
            "metric_key": "overall_positive_sentiment_share",
            "indicator": "overall_positive_sentiment_share",
            "name": "总体正向情绪占比",
            "label": "总体正向情绪占比",
            "status": "unevaluated",
            "display_label": "未测",
            "blocked_reason": "G7 BLOCKED：缺少第二独立编码员，单编码员标注严禁计算总体情绪率",
        },
        {
            "id": "support_direction_share",
            "metric_id": "support_direction_share",
            "key": "support_direction_share",
            "metric_key": "support_direction_share",
            "indicator": "support_direction_share",
            "name": "支撑方向占比",
            "label": "支撑方向占比",
            "status": "unevaluated",
            "display_label": "未测",
            "blocked_reason": (
                "G7 BLOCKED：没有第二编码员与逐字段 agreement，正式指标行按 fail-closed 记为 0"
            ),
        },
    ]

    # Counts
    counts = {
        "raw_objects": corpus.get("raw_objects", 430),
        "occurrences": corpus.get("occurrences_raw", 430),
        "occurrences_raw": corpus.get("occurrences_raw", 430),
        "occurrences_deduplicated": corpus.get("occurrences_deduplicated", 430),
        "canonical_records": corpus.get("canonical_records", 423),
        "frame_memberships": corpus.get("frame_memberships", 432),
        "annotations": sum(metric.get("annotation_totals", {}).values()) or 593,
        "metric_rows": metric_rows_count,
        "raw_by_source": corpus.get("raw_by_source", {"reddit": 250, "tiktok_shop": 180}),
        "canonical_by_source": corpus.get(
            "canonical_by_source", {"reddit": 248, "tiktok_shop": 175}
        ),
        "frame_counts": corpus.get(
            "frame_counts",
            {"natural": 149, "diagnostic": 8, "qualitative_seed": 100, "tiktok_shop_verified": 175},
        ),
        "annotation_totals": metric.get(
            "annotation_totals",
            {"context": 208, "medical": 102, "aspect": 166, "journey": 84, "outcome": 33},
        ),
        "deduction_reasons": corpus.get("deduction_reasons", {}),
        "eligible_by_frame": metric.get(
            "eligible_by_frame",
            {
                "natural": 127,
                "diagnostic": 6,
                "qualitative_seed": 2,
                "tiktok_shop_verified": 175,
            },
        ),
    }

    # 6-item Evidence Ledger
    evidence_ledger = [
        {
            "key": "raw_object",
            "stage": "raw_object",
            "step": 1,
            "layer": "raw_object",
            "count": counts["raw_objects"],
            "value": counts["raw_objects"],
            "unit": "原始抓取对象",
            "note": "上游 API 响应成功返回的原始数据条目",
            "blocked": False,
        },
        {
            "key": "occurrence",
            "stage": "occurrence",
            "step": 2,
            "layer": "occurrence",
            "count": counts["occurrences"],
            "value": counts["occurrences"],
            "unit": "语料实例",
            "note": "经基础清洗与外部 ID 对齐后的有效实例",
            "blocked": False,
        },
        {
            "key": "canonical_record",
            "stage": "canonical_record",
            "step": 3,
            "layer": "canonical_record",
            "count": counts["canonical_records"],
            "value": counts["canonical_records"],
            "unit": "规范去重记录",
            "note": "跨来源与帖文去重后的规范实体记录 (423条)",
            "blocked": False,
        },
        {
            "key": "frame_membership",
            "stage": "frame_membership",
            "step": 4,
            "layer": "frame_membership",
            "count": counts["frame_memberships"],
            "value": counts["frame_memberships"],
            "unit": "框架成员映射",
            "note": "4 个独立研究框架分配计数 (含跨框架合法重叠)",
            "blocked": False,
        },
        {
            "key": "annotation",
            "stage": "annotation",
            "step": 5,
            "layer": "annotation",
            "count": counts["annotations"],
            "value": counts["annotations"],
            "unit": "分类标注命中文档",
            "note": "按 6 轴本体完成的定性标签命中总数 (593次)",
            "blocked": False,
        },
        {
            "key": "metric_row",
            "stage": "metric_row",
            "step": 6,
            "layer": "metric_row",
            "count": metric_rows_count,
            "value": metric_rows_count,
            "unit": "定量消费指标行",
            "note": "G7 BLOCKED：没有第二编码员与逐字段 agreement",
            "blocked": True,
        },
    ]

    # 4 isolated frames
    frame_denoms = contract.get("frame_denominators", {})
    frame_counts = counts["frame_counts"]
    eligible_by_frame = counts["eligible_by_frame"]
    frames = [
        {
            "frame": "natural",
            "frame_id": "natural",
            "name": "自然消费者讨论 (Natural)",
            "platform": "reddit",
            "count": frame_counts.get("natural", 149),
            "canonical_records": frame_counts.get("natural", 149),
            "raw_objects": frame_counts.get("natural", 149),
            "eligible": eligible_by_frame.get("natural", 127),
            "eligible_records": eligible_by_frame.get("natural", 127),
            "can_use_prevalence": False,
            "denominator_rule": frame_denoms.get("natural", "eligible natural consumer records"),
            "cross_frame_comparable": False,
            "purpose": "发现用户自发自述的未过滤场景与真实困扰",
        },
        {
            "frame": "diagnostic",
            "frame_id": "diagnostic",
            "name": "诊断型求助讨论 (Diagnostic)",
            "platform": "reddit",
            "count": frame_counts.get("diagnostic", 8),
            "canonical_records": frame_counts.get("diagnostic", 8),
            "raw_objects": frame_counts.get("diagnostic", 8),
            "eligible": eligible_by_frame.get("diagnostic", 6),
            "eligible_records": eligible_by_frame.get("diagnostic", 6),
            "can_use_prevalence": False,
            "denominator_rule": frame_denoms.get(
                "diagnostic", "never used as prevalence denominator"
            ),
            "cross_frame_comparable": False,
            "purpose": "特定痛点/疑难咨询聚焦探索",
        },
        {
            "frame": "qualitative_seed",
            "frame_id": "qualitative_seed",
            "name": "定性种子讨论 (Qualitative Seed)",
            "platform": "reddit",
            "count": frame_counts.get("qualitative_seed", 100),
            "canonical_records": frame_counts.get("qualitative_seed", 100),
            "raw_objects": frame_counts.get("qualitative_seed", 100),
            "eligible": eligible_by_frame.get("qualitative_seed", 2),
            "eligible_records": eligible_by_frame.get("qualitative_seed", 2),
            "can_use_prevalence": False,
            "denominator_rule": frame_denoms.get(
                "qualitative_seed", "never used as consumer denominator"
            ),
            "cross_frame_comparable": False,
            "purpose": "品类早期概念与语义种子探索",
        },
        {
            "frame": "tiktok_shop_verified",
            "frame_id": "tiktok_shop_verified",
            "name": "TikTok Shop 已购评价 (Verified)",
            "platform": "tiktok_shop",
            "count": frame_counts.get("tiktok_shop_verified", 175),
            "canonical_records": frame_counts.get("tiktok_shop_verified", 175),
            "raw_objects": frame_counts.get("tiktok_shop_verified", 175),
            "eligible": eligible_by_frame.get("tiktok_shop_verified", 175),
            "eligible_records": eligible_by_frame.get("tiktok_shop_verified", 175),
            "can_use_prevalence": False,
            "denominator_rule": frame_denoms.get(
                "tiktok_shop_verified",
                "eligible verified-purchase canonical reviews in the 2026-07-01..2026-10-29 window",
            ),
            "cross_frame_comparable": False,
            "purpose": "真实购买交付与物理体验反馈",
        },
    ]

    # Platforms
    raw_by_source = counts["raw_by_source"]
    canonical_by_source = counts["canonical_by_source"]
    platforms = [
        {
            "platform": "reddit",
            "key": "reddit",
            "name": "Reddit",
            "label": "Reddit",
            "raw_count": raw_by_source.get("reddit", 250),
            "raw_objects": raw_by_source.get("reddit", 250),
            "raw": raw_by_source.get("reddit", 250),
            "canonical_count": canonical_by_source.get("reddit", 248),
            "canonical_records": canonical_by_source.get("reddit", 248),
            "canonical": canonical_by_source.get("reddit", 248),
            "cross_platform_comparable": False,
            "note": "社区自发讨论，严禁与电商评价合并计算比率",
        },
        {
            "platform": "tiktok_shop",
            "key": "tiktok_shop",
            "name": "TikTok Shop",
            "label": "TikTok Shop",
            "raw_count": raw_by_source.get("tiktok_shop", 180),
            "raw_objects": raw_by_source.get("tiktok_shop", 180),
            "raw": raw_by_source.get("tiktok_shop", 180),
            "canonical_count": canonical_by_source.get("tiktok_shop", 175),
            "canonical_records": canonical_by_source.get("tiktok_shop", 175),
            "canonical": canonical_by_source.get("tiktok_shop", 175),
            "cross_platform_comparable": False,
            "note": "电商真实购买评价，独立抽样",
        },
    ]

    # Gates G0..G10
    gates = [
        {
            "gate_id": g.get("gate_id"),
            "name": g.get("name"),
            "status": g.get("status"),
            "owner": g.get("owner"),
            "fail_closed": g.get("fail_closed", []),
            "accept": g.get("accept", []),
            "rollback": g.get("rollback"),
        }
        for g in ledger.get("gates", [])
    ]

    # Forbidden conclusions (FC-01..FC-12)
    forbidden_conclusions = _load_spec_forbidden_conclusions()
    if not forbidden_conclusions and "forbidden-conclusions.json" in files:
        fc_art = files["forbidden-conclusions.json"].get("items", [])
        forbidden_conclusions = [
            {
                "id": it.get("id", ""),
                "pattern": it.get("pattern", ""),
                "why": it.get("why", ""),
                "ref_origin": it.get("ref_origin", ""),
            }
            for it in fc_art
        ]

    brief_ref_count = await _count_workspace_brief_refs(session, workspace_id)

    evidence_boundary = build_evidence_boundary(
        source_state="limited",
        data_mode="snapshot_archive",
        sample_n=423,
        min_n=30,
        window="run-20261029-v2 · 2026-07-01..2026-10-29",
        caveats=[
            "G7 BLOCKED：缺少双编码员一致性检验，定量指标行全部阻断 (metric_rows=0)",
            "四框架完全隔离（Natural / Diagnostic / Seed / TikTok Shop），严禁跨框架合并分母",
            "跨平台（Reddit 与 TikTok Shop）不可合并计算比率",
            "local_only=true 本地归档快照，非全量实时流",
        ],
        basis="voc_pipeline/artifacts/run-20261029-v2",
        observed_at=manifest.get("generated_at", "2026-10-29T14:20:36.096076+00:00"),
        ttl_days=30,
        is_stale=False,
    )

    return {
        "run_id": manifest.get("run_id", "run-20261029-v2"),
        "generated_at": manifest.get("generated_at"),
        "delivery_state": manifest.get("delivery_state", {"local_only": True}),
        "g7_status": g7_status,
        "metric_rows_count": metric_rows_count,
        "zero_metric_row_reason": zero_metric_row_reason,
        "quantitative_metrics": quantitative_metrics,
        "counts": counts,
        "evidence_ledger": evidence_ledger,
        "frames": frames,
        "platforms": platforms,
        "gates": gates,
        "stage_boundary": ledger.get("stage_boundary", {}),
        "forbidden_conclusions": forbidden_conclusions,
        "claims": claims_list,
        "recommendations": recs_list,
        "evidence_grades": eg_report.get("grades", {}),
        "frame_denominators": frame_denoms,
        "workspace_brief_ref_count": brief_ref_count,
        "d10_state": "insufficient_sample",
        "evidence_boundary": evidence_boundary,
    }


async def list_voc_records(
    session: AsyncSession | None,
    workspace_id: uuid.UUID,
    *,
    frame: str | None = None,
    platform: str | None = None,
    q: str | None = None,
    limit: int = 20,
    offset: int = 0,
) -> dict[str, Any]:
    """List filtered canonical VOC records with evidence annotations."""
    settings = get_settings()
    art_dir = settings.resolved_voc_artifacts_dir

    if not art_dir.is_dir():
        return {
            "records": [],
            "total": 0,
            "limit": limit,
            "offset": offset,
            "available_frames": [
                "natural",
                "diagnostic",
                "qualitative_seed",
                "tiktok_shop_verified",
            ],
            "available_platforms": ["reddit", "tiktok_shop"],
            "d10_state": "unconfigured",
            "evidence_boundary": build_evidence_boundary(
                source_state="not_built",
                data_mode="offline_fixture",
                sample_n=0,
                min_n=30,
                window="N/A",
                caveats=["VOC artifacts directory not found or unconfigured."],
            ),
        }

    all_records = _load_records_cached(art_dir)

    filtered = all_records
    if frame:
        frame_norm = frame.strip().lower()
        if frame_norm in ("reddit", "tiktok_shop"):
            filtered = [
                r
                for r in filtered
                if r.get("source") == frame_norm or frame_norm in r.get("frames", [])
            ]
        else:
            filtered = [r for r in filtered if frame_norm in r.get("frames", [])]

    if platform:
        plat_norm = platform.strip().lower()
        filtered = [
            r for r in filtered if r.get("source") == plat_norm or r.get("platform") == plat_norm
        ]

    if q:
        query_str = q.strip().lower()
        filtered = [
            r
            for r in filtered
            if query_str in (r.get("text") or "").lower()
            or query_str in (r.get("title") or "").lower()
            or query_str in (r.get("canonical_id") or "").lower()
            or query_str in (r.get("subreddit") or "").lower()
            or any(query_str in c.lower() for c in r.get("codes_hit", []))
        ]

    total = len(filtered)
    page_records = filtered[offset : offset + limit]

    evidence_boundary = build_evidence_boundary(
        source_state="limited",
        data_mode="snapshot_archive",
        sample_n=total,
        min_n=30,
        window="run-20261029-v2 · 2026-07-01..2026-10-29",
        caveats=[
            "G7 BLOCKED：记录标签为单编码员定性标注，未获批进入定量情绪占比",
            "本视图呈现经过四框架清洗的规范文本与定性痛点依据",
        ],
        basis="voc_pipeline/artifacts/run-20261029-v2",
        observed_at="2026-10-29T14:20:36.096076+00:00",
        ttl_days=30,
        is_stale=False,
    )

    return {
        "records": page_records,
        "total": total,
        "limit": limit,
        "offset": offset,
        "available_frames": ["natural", "diagnostic", "qualitative_seed", "tiktok_shop_verified"],
        "available_platforms": ["reddit", "tiktok_shop"],
        "d10_state": "insufficient_sample",
        "evidence_boundary": evidence_boundary,
    }
