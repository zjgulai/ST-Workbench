"""Trend Workbench 领域服务：选题单、脚本草稿、定稿锁定与总览聚合。

所有写操作按 workspace 隔离并显式提交事务；草稿生成走本地规则模板引擎，
所有读/写接口返回均附带统一 evidence_boundary 说明对象。
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.models.topic_radar import TopicRadarItem, TopicRadarProfile
from data_intelligence_hub.models.trend_workbench import (
    TrendContentBrief,
    TrendIdentityDraft,
)
from data_intelligence_hub.services.live_quota_ledger import (
    resolve_active_topic_provider,
)
from data_intelligence_hub.services.topic_radar_analytics import (
    is_active_topic_item,
    summarize_workspace_topic_items,
)
from data_intelligence_hub.services.topic_radar_metrics import format_hashtag_display
from data_intelligence_hub.services.trend_workbench_boundary import (
    build_evidence_boundary,
)
from data_intelligence_hub.services.trend_workbench_drafts import (
    build_identity_draft_payload,
    normalize_country_code,
    normalize_hashtags,
    resolve_country_disclosure,
    resolve_country_locale,
)
from data_intelligence_hub.services.trend_workbench_virals import (
    get_viral_mechanism_detail,
    get_virals_summary,
)
from data_intelligence_hub.services.trend_workbench_voc import (
    get_voc_summary,
    list_voc_records,
)
from data_intelligence_hub.topic_radar_constants import (
    locale_to_country,
    normalize_locale,
)

P0_P1_PRIORITIES = {"P0必须使用", "P1重点推荐"}
_RISING_TRENDS = frozenset({"快速上升", "稳定上升"})
_TOP_RISING_LIMIT = 6
REQUIRED_CHECKLIST_IDS = (
    "native_oral_proofread",
    "local_disclosure_placed",
    "fact_anchor_verified",
    "safety_and_g7_guard",
)
PATCHABLE_BRIEF_STATUSES = {"draft", "pending_approval", "rejected"}
CREATE_BRIEF_STATUSES = {"draft", "pending_approval"}
EXPORT_IRON_LAW = (
    "内容边界说明：样本来自公开评论与本地归档，不代表全网真实比例；"
    "脚本与选题建议仅供参考，最终发布须由人工确认"
)
WATCHLIST_STALE_HOURS = 24
DEFAULT_BOUNDARY_CAVEATS = [
    "示例数据与本地归档样本不代表全网真实比例，请勿外推为总体占比",
    "系统整理的建议仅供参考，最终选题与发布须经人工确认",
]


class TrendWorkbenchError(Exception):
    """Trend Workbench 领域异常基类。"""


class TrendWorkbenchNotFoundError(TrendWorkbenchError):
    """资源不存在或不属于当前工作区。"""


class TrendWorkbenchValidationError(TrendWorkbenchError):
    """请求数据或业务状态转换不合法。"""


class TrendWorkbenchConflictError(TrendWorkbenchError):
    """资源状态冲突（如已锁稿或已转草稿）。"""


# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.isoformat()


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _str_list(value: Any) -> list[str]:
    if isinstance(value, list | tuple):
        return [str(item) for item in value if item is not None]
    return []


def _clean_optional(value: Any) -> str | None:
    if value is None:
        return None
    cleaned = str(value).strip()
    return cleaned or None


def _hashtag_display(keyword: str) -> str:
    return format_hashtag_display(keyword)


def _is_live_topic_item(item: TopicRadarItem) -> bool:
    return str(item.data_origin or "").startswith("live_")


def _effective_delta(item: TopicRadarItem) -> float | None:
    if item.heat_delta is not None:
        return float(item.heat_delta)
    if (
        item.previous_primary_volume is not None
        and item.primary_volume is not None
    ):
        return float(int(item.primary_volume) - int(item.previous_primary_volume))
    return None


def _has_negative_delta(item: TopicRadarItem) -> bool:
    if item.heat_delta is not None and float(item.heat_delta) < 0:
        return True
    return (
        item.previous_primary_volume is not None
        and item.primary_volume is not None
        and int(item.primary_volume) < int(item.previous_primary_volume)
    )


def _normalize_locale_value(
    locale: str | None, country_code: str | None
) -> str:
    if locale:
        try:
            return normalize_locale(locale)
        except ValueError:
            return locale.strip()
    if country_code:
        return resolve_country_locale(country_code)
    return "Global"


def _normalize_country_value(
    country_code: str | None, locale: str | None = None
) -> str:
    if country_code:
        return normalize_country_code(country_code)
    if locale:
        return locale_to_country(locale)
    return "Global"


def _parse_uuid(raw: Any) -> uuid.UUID | None:
    if isinstance(raw, uuid.UUID):
        return raw
    try:
        return uuid.UUID(str(raw))
    except (ValueError, AttributeError, TypeError):
        return None


def _boundary(
    *,
    source_state: str = "limited",
    data_mode: str = "offline_fixture",
    sample_n: int | None,
    min_n: int = 1,
    window: str,
    caveats: list[str] | None = None,
    basis: str = "",
    observed_at: str | None = None,
    ttl_days: int = 14,
    is_stale: bool = False,
) -> dict[str, Any]:
    return build_evidence_boundary(
        source_state=source_state,  # type: ignore[arg-type]
        data_mode=data_mode,  # type: ignore[arg-type]
        sample_n=sample_n,
        min_n=min_n,
        window=window,
        caveats=list(caveats or DEFAULT_BOUNDARY_CAVEATS),
        basis=basis,
        observed_at=observed_at or _utc_now().isoformat(),
        ttl_days=ttl_days,
        is_stale=is_stale,
    )


def _brief_evidence_boundary(completeness: dict[str, Any] | None = None) -> dict[str, Any]:
    ready_count = int((completeness or {}).get("ready_count", 0))
    return _boundary(
        source_state="limited",
        data_mode="offline_fixture",
        sample_n=ready_count,
        min_n=1,
        window="人工整理选题单 · 示例话题与本地归档样本",
        caveats=[
            "选题单由示例话题词库、本地评论样本与热门视频归档人工汇总而成",
            "系统生成的选题建议与脚本草稿须经人工确认，不会自动发布",
        ],
        basis="四类资料齐备数（话题标签 / 产品档案 / 用户原声 / 热门拍法）",
    )


def _draft_evidence_boundary(draft_like: dict[str, Any] | Any) -> dict[str, Any]:
    if isinstance(draft_like, dict):
        anchors = draft_like.get("fact_anchors") or []
        locale = str(draft_like.get("locale") or "Global")
        country = str(draft_like.get("country_code") or "Global")
    else:
        anchors = getattr(draft_like, "fact_anchors", None) or []
        locale = str(getattr(draft_like, "locale", "Global"))
        country = str(getattr(draft_like, "country_code", "Global"))
    return _boundary(
        source_state="limited",
        data_mode="offline_fixture",
        sample_n=len(anchors),
        min_n=1,
        window=f"标准模板生成的两版脚本 · {country}/{locale}",
        caveats=[
            "脚本由本地规则模板生成，不引用未经复核的总体情绪占比",
            "草稿仅供人工审校与定稿锁定，不提供自动发布通道",
            "示例数据与本地样本不代表全网真实情况",
        ],
        basis="草稿已核对的产品事实数",
    )


def ensure_evidence_boundary(payload: dict[str, Any]) -> dict[str, Any]:
    """确保桥接返回对象包含顶层 evidence_boundary（缺失时补离线兜底边界）。"""
    if isinstance(payload, dict) and not isinstance(
        payload.get("evidence_boundary"), dict
    ):
        payload["evidence_boundary"] = _boundary(
            source_state="not_built",
            data_mode="offline_fixture",
            sample_n=0,
            min_n=30,
            window="未配置本地快照产物",
            caveats=["本地快照产物目录未配置或尚未构建，当前不展示伪造指标。"],
            basis="fallback",
        )
    return payload


# ---------------------------------------------------------------------------
# 工作区引用加载与水合
# ---------------------------------------------------------------------------


async def _load_profile(
    session: AsyncSession, workspace_id: uuid.UUID, profile_id: uuid.UUID | None
) -> TopicRadarProfile | None:
    if profile_id is None:
        return None
    result = await session.execute(
        select(TopicRadarProfile).where(
            TopicRadarProfile.id == profile_id,
            TopicRadarProfile.workspace_id == workspace_id,
        )
    )
    profile = result.scalar_one_or_none()
    if profile is None:
        raise TrendWorkbenchNotFoundError("profile_not_found")
    return profile


async def _load_item(
    session: AsyncSession, workspace_id: uuid.UUID, item_id: uuid.UUID | None
) -> TopicRadarItem | None:
    if item_id is None:
        return None
    result = await session.execute(
        select(TopicRadarItem).where(
            TopicRadarItem.id == item_id,
            TopicRadarItem.workspace_id == workspace_id,
        )
    )
    item = result.scalar_one_or_none()
    if item is None:
        raise TrendWorkbenchNotFoundError("topic_radar_item_not_found")
    return item


async def _load_items_by_ids(
    session: AsyncSession, workspace_id: uuid.UUID, raw_ids: list[str]
) -> list[TopicRadarItem]:
    ordered: list[TopicRadarItem] = []
    seen: set[uuid.UUID] = set()
    for raw in raw_ids:
        parsed = _parse_uuid(raw)
        if parsed is None:
            raise TrendWorkbenchValidationError(f"invalid_hashtag_item_id: {raw}")
        if parsed in seen:
            continue
        seen.add(parsed)
        item = await _load_item(session, workspace_id, parsed)
        if item is not None:
            ordered.append(item)
    return ordered


async def _fetch_items_map(
    session: AsyncSession, workspace_id: uuid.UUID, item_ids: set[uuid.UUID]
) -> dict[uuid.UUID, TopicRadarItem]:
    if not item_ids:
        return {}
    rows = (
        await session.execute(
            select(TopicRadarItem).where(
                TopicRadarItem.workspace_id == workspace_id,
                TopicRadarItem.id.in_(item_ids),
            )
        )
    ).scalars().all()
    return {row.id: row for row in rows}


async def _fetch_profiles_map(
    session: AsyncSession, workspace_id: uuid.UUID, profile_ids: set[uuid.UUID]
) -> dict[uuid.UUID, TopicRadarProfile]:
    if not profile_ids:
        return {}
    rows = (
        await session.execute(
            select(TopicRadarProfile).where(
                TopicRadarProfile.workspace_id == workspace_id,
                TopicRadarProfile.id.in_(profile_ids),
            )
        )
    ).scalars().all()
    return {row.id: row for row in rows}


def _profile_summary(profile: TopicRadarProfile | None) -> dict[str, Any] | None:
    if profile is None:
        return None
    return {
        "id": str(profile.id),
        "name": profile.name,
        "product_name": profile.product_name,
        "sub_category": profile.sub_category,
        "category_line": profile.category_line,
        "country_code": profile.country_code,
        "target_locale": profile.target_locale,
        "audience": _str_list(profile.audience),
        "pain_points": _str_list(profile.pain_points),
        "scenarios": _str_list(profile.scenarios),
        "selling_points": _str_list(profile.selling_points),
        "product_attributes": _str_list(profile.product_attributes),
    }


def _item_rich(item: TopicRadarItem) -> dict[str, Any]:
    return {
        "id": str(item.id),
        "keyword": item.keyword,
        "hashtag_display": _hashtag_display(item.keyword),
        "platform": item.platform,
        "locale": item.locale,
        "country_code": item.country_code or locale_to_country(item.locale),
        "heat_score": item.heat_score,
        "heat_trend": item.heat_trend,
        "usage_priority": item.usage_priority,
        "status": item.status,
        "tag_type": item.tag_type,
        "meaning_zh": item.meaning_zh,
    }


def _ordered_brief_items(
    brief: TrendContentBrief, items_by_id: dict[uuid.UUID, TopicRadarItem]
) -> list[TopicRadarItem]:
    ordered: list[TopicRadarItem] = []
    seen: set[uuid.UUID] = set()
    if brief.primary_item_id is not None:
        primary = items_by_id.get(brief.primary_item_id)
        if primary is not None:
            ordered.append(primary)
            seen.add(primary.id)
    for raw in _str_list(brief.hashtag_ids):
        parsed = _parse_uuid(raw)
        if parsed is None or parsed in seen:
            continue
        item = items_by_id.get(parsed)
        if item is not None:
            ordered.append(item)
            seen.add(item.id)
    return ordered


def _evidence_completeness(
    brief: TrendContentBrief,
) -> dict[str, Any]:
    has_hashtag = bool(brief.primary_item_id or _str_list(brief.hashtag_ids))
    has_profile = brief.profile_id is not None
    has_voc = bool(_str_list(brief.voc_record_ids))
    has_viral = brief.viral_cluster_id is not None
    flags = [
        (has_hashtag, "hashtag", "Hashtag"),
        (has_profile, "profile", "产品档案"),
        (has_voc, "voc", "用户原声"),
        (has_viral, "viral", "热门拍法"),
    ]
    missing_sources = [code for ok, code, _ in flags if not ok]
    missing_labels = [label for ok, _, label in flags if not ok]
    ready_count = sum(1 for ok, _, _ in flags if ok)
    return {
        "has_hashtag": has_hashtag,
        "has_profile": has_profile,
        "has_voc": has_voc,
        "has_viral": has_viral,
        "ready_count": ready_count,
        "total_count": 4,
        "missing_sources": missing_sources,
        "missing_labels": missing_labels,
    }


def _brief_base_dict(
    brief: TrendContentBrief,
    *,
    items_by_id: dict[uuid.UUID, TopicRadarItem],
    profiles_by_id: dict[uuid.UUID, TopicRadarProfile],
    drafts: list[TrendIdentityDraft],
) -> dict[str, Any]:
    ordered_items = _ordered_brief_items(brief, items_by_id)
    hashtag_keywords: list[str] = []
    seen_keywords: set[str] = set()
    for item in ordered_items:
        key = item.keyword.casefold()
        if key in seen_keywords:
            continue
        seen_keywords.add(key)
        hashtag_keywords.append(item.keyword)
    primary_item = (
        items_by_id.get(brief.primary_item_id)
        if brief.primary_item_id is not None
        else None
    )
    profile = (
        profiles_by_id.get(brief.profile_id)
        if brief.profile_id is not None
        else None
    )
    completeness = _evidence_completeness(brief)
    draft_ids = [str(draft.id) for draft in drafts]
    sorted_drafts = sorted(
        drafts,
        key=lambda d: (
            _as_utc(d.created_at) or datetime.min.replace(tzinfo=UTC),
            d.version,
            str(d.id),
        ),
    )
    latest_draft_id = str(sorted_drafts[-1].id) if sorted_drafts else None
    hashtag_ids = [str(value) for value in _str_list(brief.hashtag_ids)]
    return {
        "id": str(brief.id),
        "workspace_id": str(brief.workspace_id),
        "project_id": str(brief.project_id) if brief.project_id else None,
        "profile_id": str(brief.profile_id) if brief.profile_id else None,
        "primary_item_id": str(brief.primary_item_id) if brief.primary_item_id else None,
        "hashtag_ids": hashtag_ids,
        "country_code": brief.country_code,
        "locale": brief.locale,
        "applicable_categories": _str_list(brief.applicable_categories),
        "marketing_channels": _str_list(brief.marketing_channels),
        "voc_record_ids": _str_list(brief.voc_record_ids),
        "viral_cluster_id": brief.viral_cluster_id,
        "title": brief.title,
        "trend_signal_summary": brief.trend_signal_summary,
        "hook_three_seconds": brief.hook_three_seconds,
        "identity_division": brief.identity_division,
        "compliance_redlines": _str_list(brief.compliance_redlines),
        "recommended_format": brief.recommended_format,
        "evidence_grade": brief.evidence_grade,
        "counterevidence_note": brief.counterevidence_note,
        "status": brief.status,
        "rejection_reason": brief.rejection_reason,
        "approval_note": brief.approval_note,
        "decided_by": brief.decided_by,
        "decided_at": _iso(brief.decided_at),
        "created_by": str(brief.created_by) if brief.created_by else None,
        "created_at": _iso(brief.created_at),
        "updated_at": _iso(brief.updated_at),
        "profile_name": profile.name if profile is not None else None,
        "primary_item_keyword": primary_item.keyword if primary_item else None,
        "hashtag_keywords": hashtag_keywords,
        "hashtags": [_item_rich(item) for item in ordered_items],
        "evidence_completeness": completeness,
        "draft_count": len(drafts),
        "latest_draft_id": latest_draft_id,
        "draft_ids": draft_ids,
        "profile_summary": _profile_summary(profile),
    }


async def _hydrate_single_brief(
    session: AsyncSession, brief: TrendContentBrief
) -> tuple[dict[str, Any], list[TrendIdentityDraft]]:
    drafts = list(
        (
            await session.execute(
                select(TrendIdentityDraft)
                .where(
                    TrendIdentityDraft.workspace_id == brief.workspace_id,
                    TrendIdentityDraft.brief_id == brief.id,
                )
                .order_by(
                    TrendIdentityDraft.created_at.asc(),
                    TrendIdentityDraft.id.asc(),
                )
            )
        )
        .scalars()
        .all()
    )
    profile_ids = {brief.profile_id} if brief.profile_id else set()
    item_ids: set[uuid.UUID] = set()
    if brief.primary_item_id:
        item_ids.add(brief.primary_item_id)
    for raw in _str_list(brief.hashtag_ids):
        parsed = _parse_uuid(raw)
        if parsed is not None:
            item_ids.add(parsed)
    profiles = await _fetch_profiles_map(session, brief.workspace_id, profile_ids)
    items = await _fetch_items_map(session, brief.workspace_id, item_ids)
    return (
        _brief_base_dict(
            brief,
            items_by_id=items,
            profiles_by_id=profiles,
            drafts=drafts,
        ),
        drafts,
    )


async def _hydrate_briefs(
    session: AsyncSession, workspace_id: uuid.UUID, briefs: list[TrendContentBrief]
) -> list[dict[str, Any]]:
    if not briefs:
        return []
    brief_ids = [brief.id for brief in briefs]
    draft_rows = list(
        (
            await session.execute(
                select(TrendIdentityDraft).where(
                    TrendIdentityDraft.workspace_id == workspace_id,
                    TrendIdentityDraft.brief_id.in_(brief_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    drafts_by_brief: dict[uuid.UUID, list[TrendIdentityDraft]] = {}
    for draft in draft_rows:
        drafts_by_brief.setdefault(draft.brief_id, []).append(draft)
    profile_ids = {brief.profile_id for brief in briefs if brief.profile_id}
    item_ids: set[uuid.UUID] = set()
    for brief in briefs:
        if brief.primary_item_id:
            item_ids.add(brief.primary_item_id)
        for raw in _str_list(brief.hashtag_ids):
            parsed = _parse_uuid(raw)
            if parsed is not None:
                item_ids.add(parsed)
    profiles = await _fetch_profiles_map(session, workspace_id, profile_ids)
    items = await _fetch_items_map(session, workspace_id, item_ids)
    hydrated: list[dict[str, Any]] = []
    for brief in briefs:
        hydrated.append(
            _brief_base_dict(
                brief,
                items_by_id=items,
                profiles_by_id=profiles,
                drafts=drafts_by_brief.get(brief.id, []),
            )
        )
    return hydrated


def _draft_base_dict(
    draft: TrendIdentityDraft,
    *,
    brief: TrendContentBrief | None,
    profile: TopicRadarProfile | None,
    items_by_id: dict[uuid.UUID, TopicRadarItem],
) -> dict[str, Any]:
    checklist = list(draft.approval_checklist or [])
    checked_count = sum(1 for item in checklist if item.get("checked") is True)
    total_count = len(checklist)
    disclosure_checks = list(draft.disclosure_checks or [])
    disclosure_passed = bool(disclosure_checks) and all(
        check.get("passed") is True for check in disclosure_checks
    )
    ready_to_lock = (
        draft.status != "locked"
        and total_count > 0
        and checked_count == total_count
        and disclosure_passed
    )
    linked_hashtags: list[dict[str, Any]] = []
    hashtag_keywords: list[str] = []
    brief_summary: dict[str, Any] | None = None
    if brief is not None:
        ordered_items = _ordered_brief_items(brief, items_by_id)
        linked_hashtags = [_item_rich(item) for item in ordered_items]
        seen_keywords: set[str] = set()
        for item in ordered_items:
            key = item.keyword.casefold()
            if key in seen_keywords:
                continue
            seen_keywords.add(key)
            hashtag_keywords.append(item.keyword)
        primary_item = (
            items_by_id.get(brief.primary_item_id)
            if brief.primary_item_id is not None
            else None
        )
        brief_summary = {
            "id": str(brief.id),
            "workspace_id": str(brief.workspace_id),
            "title": brief.title,
            "status": brief.status,
            "country_code": brief.country_code,
            "locale": brief.locale,
            "profile_id": str(brief.profile_id) if brief.profile_id else None,
            "profile_name": profile.name if profile is not None else None,
            "primary_item_id": (
                str(brief.primary_item_id) if brief.primary_item_id else None
            ),
            "primary_item_keyword": primary_item.keyword if primary_item else None,
            "hashtag_ids": [str(v) for v in _str_list(brief.hashtag_ids)],
            "hashtag_keywords": hashtag_keywords,
            "voc_record_ids": _str_list(brief.voc_record_ids),
            "viral_cluster_id": brief.viral_cluster_id,
            "evidence_grade": brief.evidence_grade,
            "recommended_format": brief.recommended_format,
            "trend_signal_summary": brief.trend_signal_summary,
            "hook_three_seconds": brief.hook_three_seconds,
            "identity_division": brief.identity_division,
            "compliance_redlines": _str_list(brief.compliance_redlines),
            "counterevidence_note": brief.counterevidence_note,
        }
    if not hashtag_keywords and draft.embedded_hashtags:
        hashtag_keywords = list(draft.embedded_hashtags)
    return {
        "id": str(draft.id),
        "workspace_id": str(draft.workspace_id),
        "brief_id": str(draft.brief_id),
        "profile_id": str(draft.profile_id) if draft.profile_id else None,
        "country_code": draft.country_code,
        "locale": draft.locale,
        "embedded_hashtags": _str_list(draft.embedded_hashtags),
        "koc_script": dict(draft.koc_script or {}),
        "official_script": dict(draft.official_script or {}),
        "fact_anchors": list(draft.fact_anchors or []),
        "disclosure_checks": disclosure_checks,
        "approval_checklist": checklist,
        "status": draft.status,
        "version": draft.version,
        "locked_by": draft.locked_by,
        "locked_at": _iso(draft.locked_at),
        "generation_mode": draft.generation_mode,
        "generation_meta": dict(draft.generation_meta or {}),
        "created_at": _iso(draft.created_at),
        "updated_at": _iso(draft.updated_at),
        "brief_title": brief.title if brief is not None else None,
        "brief_status": brief.status if brief is not None else None,
        "profile_name": profile.name if profile is not None else None,
        "profile_summary": _profile_summary(profile),
        "linked_hashtags": linked_hashtags,
        "hashtag_keywords": hashtag_keywords,
        "voc_record_ids": (
            _str_list(brief.voc_record_ids) if brief is not None else []
        ),
        "viral_cluster_id": brief.viral_cluster_id if brief is not None else None,
        "brief_summary": brief_summary,
        "brief": brief_summary,
        "checklist_checked_count": checked_count,
        "checklist_total_count": total_count,
        "checklist_progress": f"{checked_count}/{total_count}",
        "checklist_ready": (
            total_count > 0 and checked_count == total_count and disclosure_passed
        ),
        "disclosure_checks_passed": disclosure_passed,
        "ready_to_lock": ready_to_lock,
        "is_locked": draft.status == "locked",
    }


async def _hydrate_single_draft(
    session: AsyncSession, draft: TrendIdentityDraft
) -> dict[str, Any]:
    brief = (
        await session.execute(
            select(TrendContentBrief).where(
                TrendContentBrief.id == draft.brief_id,
                TrendContentBrief.workspace_id == draft.workspace_id,
            )
        )
    ).scalar_one_or_none()
    profile_ids: set[uuid.UUID] = set()
    if draft.profile_id:
        profile_ids.add(draft.profile_id)
    if brief is not None and brief.profile_id:
        profile_ids.add(brief.profile_id)
    item_ids: set[uuid.UUID] = set()
    if brief is not None:
        if brief.primary_item_id:
            item_ids.add(brief.primary_item_id)
        for raw in _str_list(brief.hashtag_ids):
            parsed = _parse_uuid(raw)
            if parsed is not None:
                item_ids.add(parsed)
    profiles = await _fetch_profiles_map(session, draft.workspace_id, profile_ids)
    items = await _fetch_items_map(session, draft.workspace_id, item_ids)
    profile = (
        profiles.get(draft.profile_id)
        if draft.profile_id is not None
        else (
            profiles.get(brief.profile_id)
            if brief is not None and brief.profile_id is not None
            else None
        )
    )
    return _draft_base_dict(
        draft, brief=brief, profile=profile, items_by_id=items
    )


async def _hydrate_drafts(
    session: AsyncSession, workspace_id: uuid.UUID, drafts: list[TrendIdentityDraft]
) -> list[dict[str, Any]]:
    if not drafts:
        return []
    brief_ids = {draft.brief_id for draft in drafts}
    briefs = list(
        (
            await session.execute(
                select(TrendContentBrief).where(
                    TrendContentBrief.workspace_id == workspace_id,
                    TrendContentBrief.id.in_(brief_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    briefs_by_id = {brief.id: brief for brief in briefs}
    profile_ids: set[uuid.UUID] = set()
    for draft in drafts:
        if draft.profile_id:
            profile_ids.add(draft.profile_id)
    for brief in briefs:
        if brief.profile_id:
            profile_ids.add(brief.profile_id)
    item_ids: set[uuid.UUID] = set()
    for brief in briefs:
        if brief.primary_item_id:
            item_ids.add(brief.primary_item_id)
        for raw in _str_list(brief.hashtag_ids):
            parsed = _parse_uuid(raw)
            if parsed is not None:
                item_ids.add(parsed)
    profiles = await _fetch_profiles_map(session, workspace_id, profile_ids)
    items = await _fetch_items_map(session, workspace_id, item_ids)
    hydrated: list[dict[str, Any]] = []
    for draft in drafts:
        brief_row = briefs_by_id.get(draft.brief_id)
        profile = (
            profiles.get(draft.profile_id)
            if draft.profile_id is not None
            else (
                profiles.get(brief_row.profile_id)
                if brief_row is not None and brief_row.profile_id is not None
                else None
            )
        )
        hydrated.append(
            _draft_base_dict(
                draft, brief=brief_row, profile=profile, items_by_id=items
            )
        )
    return hydrated


async def _get_brief_or_404(
    session: AsyncSession, workspace_id: uuid.UUID, brief_id: uuid.UUID
) -> TrendContentBrief:
    brief = (
        await session.execute(
            select(TrendContentBrief).where(
                TrendContentBrief.id == brief_id,
                TrendContentBrief.workspace_id == workspace_id,
            )
        )
    ).scalar_one_or_none()
    if brief is None:
        raise TrendWorkbenchNotFoundError("brief_not_found")
    return brief


async def _get_draft_or_404(
    session: AsyncSession, workspace_id: uuid.UUID, draft_id: uuid.UUID
) -> TrendIdentityDraft:
    draft = (
        await session.execute(
            select(TrendIdentityDraft).where(
                TrendIdentityDraft.id == draft_id,
                TrendIdentityDraft.workspace_id == workspace_id,
            )
        )
    ).scalar_one_or_none()
    if draft is None:
        raise TrendWorkbenchNotFoundError("draft_not_found")
    return draft


# ---------------------------------------------------------------------------
# 草稿生成上下文收集
# ---------------------------------------------------------------------------


async def _resolve_hashtag_keywords(
    session: AsyncSession, workspace_id: uuid.UUID, brief: TrendContentBrief
) -> list[str]:
    ids: list[uuid.UUID] = []
    if brief.primary_item_id is not None:
        ids.append(brief.primary_item_id)
    for raw in _str_list(brief.hashtag_ids):
        parsed = _parse_uuid(raw)
        if parsed is not None and parsed not in ids:
            ids.append(parsed)
    if not ids:
        return []
    items = await _fetch_items_map(session, workspace_id, set(ids))
    ordered: list[str] = []
    seen_ids: set[uuid.UUID] = set()
    for item_id in ids:
        if item_id in seen_ids:
            continue
        seen_ids.add(item_id)
        item = items.get(item_id)
        if item is not None and item.keyword.strip():
            ordered.append(item.keyword)
    return ordered


async def _fetch_selected_voc_records(
    session: AsyncSession, workspace_id: uuid.UUID, record_ids: list[str]
) -> list[dict[str, Any]]:
    selected: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw_id in record_ids:
        record_id = raw_id.strip()
        if not record_id or record_id in seen:
            continue
        seen.add(record_id)
        try:
            outcome = await list_voc_records(
                session, workspace_id, q=record_id, limit=5, offset=0
            )
        except Exception:
            continue
        records = outcome.get("records") if isinstance(outcome, dict) else None
        if not isinstance(records, list):
            continue
        match = next(
            (
                record
                for record in records
                if isinstance(record, dict)
                and record.get("canonical_id") == record_id
            ),
            None,
        )
        if match is not None:
            selected.append(match)
    return selected


async def _fetch_viral_cluster_detail(
    session: AsyncSession, workspace_id: uuid.UUID, cluster_id: str | None
) -> dict[str, Any] | None:
    if not cluster_id or not cluster_id.strip():
        return None
    normalized = cluster_id.strip().upper()
    try:
        detail = await get_viral_mechanism_detail(session, workspace_id, normalized)
    except Exception:
        return None
    if not isinstance(detail, dict):
        return None
    if detail.get("cluster") is None and not detail.get("cluster_id"):
        return None
    return detail


async def _build_draft_for_brief(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brief: TrendContentBrief,
    *,
    country_code: str | None = None,
    locale: str | None = None,
) -> dict[str, Any]:
    profile = (
        await session.execute(
            select(TopicRadarProfile).where(
                TopicRadarProfile.id == brief.profile_id,
                TopicRadarProfile.workspace_id == workspace_id,
            )
        )
    ).scalar_one_or_none() if brief.profile_id is not None else None
    hashtags = await _resolve_hashtag_keywords(session, workspace_id, brief)
    voc_records = await _fetch_selected_voc_records(
        session, workspace_id, _str_list(brief.voc_record_ids)
    )
    viral_detail = await _fetch_viral_cluster_detail(
        session, workspace_id, brief.viral_cluster_id
    )
    effective_country = country_code or brief.country_code or "Global"
    effective_locale = locale or brief.locale or resolve_country_locale(
        normalize_country_code(effective_country)
    )
    return build_identity_draft_payload(
        brief=brief,
        profile=profile,
        hashtags=hashtags,
        voc_records=voc_records,
        viral_cluster=viral_detail,
        country_code=effective_country,
        locale=effective_locale,
        brief_title=brief.title,
    )


# ---------------------------------------------------------------------------
# Briefs
# ---------------------------------------------------------------------------


async def list_briefs(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    status: str | None = None,
    profile_id: uuid.UUID | None = None,
    q: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    stmt = select(TrendContentBrief).where(
        TrendContentBrief.workspace_id == workspace_id
    )
    if status:
        stmt = stmt.where(TrendContentBrief.status == status)
    if profile_id is not None:
        stmt = stmt.where(TrendContentBrief.profile_id == profile_id)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                TrendContentBrief.title.ilike(pattern),
                TrendContentBrief.trend_signal_summary.ilike(pattern),
                TrendContentBrief.hook_three_seconds.ilike(pattern),
                TrendContentBrief.identity_division.ilike(pattern),
            )
        )
    total = int(
        (
            await session.execute(
                select(func.count()).select_from(stmt.subquery())
            )
        ).scalar_one()
    )
    rows = list(
        (
            await session.execute(
                stmt.order_by(
                    TrendContentBrief.updated_at.desc(),
                    TrendContentBrief.created_at.desc(),
                    TrendContentBrief.id.asc(),
                )
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )
    hydrated = await _hydrate_briefs(session, workspace_id, rows)
    boundary = _brief_evidence_boundary(
        {"ready_count": min(4, len(hydrated)) if hydrated else 0}
    )
    return {
        "items": hydrated,
        "briefs": hydrated,
        "total": total,
        "limit": limit,
        "offset": offset,
        "evidence_boundary": boundary,
    }


async def get_brief(
    session: AsyncSession, workspace_id: uuid.UUID, brief_id: uuid.UUID
) -> dict[str, Any]:
    brief = await _get_brief_or_404(session, workspace_id, brief_id)
    brief_dict, drafts = await _hydrate_single_brief(session, brief)
    draft_dicts = await _hydrate_drafts(session, workspace_id, drafts)
    return {
        "brief": brief_dict,
        "drafts": draft_dicts,
        "evidence_boundary": _brief_evidence_boundary(
            brief_dict.get("evidence_completeness")
        ),
    }


async def create_brief(
    session: AsyncSession,
    workspace: Any,
    payload: dict[str, Any],
    *,
    created_by: uuid.UUID | None = None,
) -> dict[str, Any]:
    workspace_id: uuid.UUID = workspace.id
    title = _clean_optional(payload.get("title"))
    if not title:
        raise TrendWorkbenchValidationError("title_required")
    status = _clean_optional(payload.get("status")) or "draft"
    if status not in CREATE_BRIEF_STATUSES:
        raise TrendWorkbenchValidationError(
            "invalid_brief_status: create allows draft or pending_approval"
        )

    profile_id = _parse_uuid(payload.get("profile_id"))
    if payload.get("profile_id") is not None and profile_id is None:
        raise TrendWorkbenchValidationError("invalid_profile_id")
    profile = await _load_profile(session, workspace_id, profile_id)

    primary_item_id = _parse_uuid(payload.get("primary_item_id"))
    if payload.get("primary_item_id") is not None and primary_item_id is None:
        raise TrendWorkbenchValidationError("invalid_primary_item_id")
    primary_item = await _load_item(session, workspace_id, primary_item_id)

    raw_hashtags = payload.get("hashtag_ids") or []
    cleaned_hashtag_ids: list[str] = []
    seen: set[str] = set()
    for raw in raw_hashtags:
        parsed = _parse_uuid(raw)
        if parsed is None:
            raise TrendWorkbenchValidationError(f"invalid_hashtag_item_id: {raw}")
        key = str(parsed)
        if key in seen:
            continue
        seen.add(key)
        await _load_item(session, workspace_id, parsed)
        cleaned_hashtag_ids.append(key)
    if not cleaned_hashtag_ids and primary_item is not None:
        cleaned_hashtag_ids = [str(primary_item.id)]
    if primary_item is not None and str(primary_item.id) not in cleaned_hashtag_ids:
        cleaned_hashtag_ids.insert(0, str(primary_item.id))

    voc_record_ids = [
        str(item).strip()
        for item in (payload.get("voc_record_ids") or [])
        if str(item).strip()
    ]
    voc_record_ids = list(dict.fromkeys(voc_record_ids))

    viral_cluster_id = _clean_optional(payload.get("viral_cluster_id"))
    if viral_cluster_id:
        viral_cluster_id = viral_cluster_id.upper()

    # 自动补齐国家 / 语种 / 适用品类 / 营销渠道
    country_code = _normalize_country_value(
        _clean_optional(payload.get("country_code"))
        or (primary_item.country_code if primary_item and primary_item.country_code else None)
        or (profile.country_code if profile else None),
        _clean_optional(payload.get("locale"))
        or (primary_item.locale if primary_item else None)
        or (profile.target_locale if profile else None),
    )
    locale = _normalize_locale_value(
        _clean_optional(payload.get("locale"))
        or (primary_item.locale if primary_item else None)
        or (profile.target_locale if profile else None),
        country_code,
    )
    provided_categories = payload.get("applicable_categories")
    if provided_categories is not None and len(provided_categories) > 0:
        applicable_categories = [str(v).strip() for v in provided_categories if str(v).strip()]
    else:
        applicable_categories = (
            _str_list(primary_item.applicable_categories)
            if primary_item is not None
            else []
        )
        if not applicable_categories and profile is not None and profile.sub_category:
            applicable_categories = [profile.sub_category]
    provided_channels = payload.get("marketing_channels")
    if provided_channels is not None and len(provided_channels) > 0:
        marketing_channels = [str(v).strip() for v in provided_channels if str(v).strip()]
    else:
        marketing_channels = (
            _str_list(primary_item.marketing_channels)
            if primary_item is not None
            else []
        )

    compliance_redlines = [
        str(v).strip()
        for v in (payload.get("compliance_redlines") or [])
        if str(v).strip()
    ]

    brief = TrendContentBrief(
        workspace_id=workspace_id,
        project_id=getattr(workspace, "project_id", None),
        profile_id=profile_id,
        primary_item_id=primary_item_id,
        hashtag_ids=cleaned_hashtag_ids,
        country_code=country_code,
        locale=locale,
        applicable_categories=applicable_categories,
        marketing_channels=marketing_channels,
        voc_record_ids=voc_record_ids,
        viral_cluster_id=viral_cluster_id,
        title=title,
        trend_signal_summary=_clean_optional(payload.get("trend_signal_summary")),
        hook_three_seconds=_clean_optional(payload.get("hook_three_seconds")),
        identity_division=_clean_optional(payload.get("identity_division")),
        compliance_redlines=compliance_redlines,
        recommended_format=_clean_optional(payload.get("recommended_format")),
        evidence_grade=_clean_optional(payload.get("evidence_grade")),
        counterevidence_note=_clean_optional(payload.get("counterevidence_note")),
        status=status,
        rejection_reason=None,
        approval_note=None,
        decided_by=None,
        decided_at=None,
        created_by=created_by,
    )
    session.add(brief)
    await session.flush()
    await session.commit()
    await session.refresh(brief)
    return await get_brief(session, workspace_id, brief.id)


async def update_brief(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brief_id: uuid.UUID,
    updates: dict[str, Any],
) -> dict[str, Any]:
    brief = await _get_brief_or_404(session, workspace_id, brief_id)
    if not updates:
        return await get_brief(session, workspace_id, brief_id)

    requested_status = updates.get("status")
    if requested_status is not None:
        status_candidate = _clean_optional(requested_status)
        if status_candidate not in PATCHABLE_BRIEF_STATUSES:
            raise TrendWorkbenchValidationError(
                "invalid_status_transition: PATCH allows draft, pending_approval or rejected; "
                "use /approve to approve"
            )
        if brief.status == "converted_to_draft":
            raise TrendWorkbenchValidationError(
                "invalid_status_transition: converted_to_draft brief cannot change status via PATCH"
            )

    if "title" in updates:
        title = _clean_optional(updates.get("title"))
        if not title:
            raise TrendWorkbenchValidationError("title_required")
        brief.title = title

    if "profile_id" in updates:
        raw_profile_id = updates.get("profile_id")
        if raw_profile_id is None:
            brief.profile_id = None
        else:
            parsed = _parse_uuid(raw_profile_id)
            if parsed is None:
                raise TrendWorkbenchValidationError("invalid_profile_id")
            await _load_profile(session, workspace_id, parsed)
            brief.profile_id = parsed

    if "primary_item_id" in updates:
        raw_item_id = updates.get("primary_item_id")
        if raw_item_id is None:
            brief.primary_item_id = None
        else:
            parsed = _parse_uuid(raw_item_id)
            if parsed is None:
                raise TrendWorkbenchValidationError("invalid_primary_item_id")
            await _load_item(session, workspace_id, parsed)
            brief.primary_item_id = parsed

    if "hashtag_ids" in updates:
        raw_hashtags = updates.get("hashtag_ids") or []
        cleaned: list[str] = []
        seen: set[str] = set()
        for raw in raw_hashtags:
            parsed = _parse_uuid(raw)
            if parsed is None:
                raise TrendWorkbenchValidationError(f"invalid_hashtag_item_id: {raw}")
            key = str(parsed)
            if key in seen:
                continue
            seen.add(key)
            await _load_item(session, workspace_id, parsed)
            cleaned.append(key)
        brief.hashtag_ids = cleaned
    if (
        "primary_item_id" in updates
        and brief.primary_item_id is not None
        and str(brief.primary_item_id) not in _str_list(brief.hashtag_ids)
    ):
        brief.hashtag_ids = [str(brief.primary_item_id), *_str_list(brief.hashtag_ids)]
    elif not _str_list(brief.hashtag_ids) and brief.primary_item_id is not None:
        brief.hashtag_ids = [str(brief.primary_item_id)]

    if "country_code" in updates and updates.get("country_code") is not None:
        brief.country_code = _normalize_country_value(
            _clean_optional(updates.get("country_code")), brief.locale
        )
    if "locale" in updates and updates.get("locale") is not None:
        brief.locale = _normalize_locale_value(
            _clean_optional(updates.get("locale")), brief.country_code
        )

    for list_field in (
        "applicable_categories",
        "marketing_channels",
        "voc_record_ids",
        "compliance_redlines",
    ):
        if list_field in updates and updates.get(list_field) is not None:
            values = [
                str(v).strip()
                for v in (updates.get(list_field) or [])
                if str(v).strip()
            ]
            if list_field == "voc_record_ids":
                values = list(dict.fromkeys(values))
            setattr(brief, list_field, values)

    for text_field in (
        "trend_signal_summary",
        "hook_three_seconds",
        "identity_division",
        "recommended_format",
        "evidence_grade",
        "counterevidence_note",
        "approval_note",
    ):
        if text_field in updates:
            setattr(brief, text_field, _clean_optional(updates.get(text_field)))

    if "viral_cluster_id" in updates:
        viral = _clean_optional(updates.get("viral_cluster_id"))
        brief.viral_cluster_id = viral.upper() if viral else None

    if "rejection_reason" in updates:
        brief.rejection_reason = _clean_optional(updates.get("rejection_reason"))

    if requested_status is not None:
        next_status = _clean_optional(requested_status)
        assert next_status is not None
        brief.status = next_status
        if next_status == "rejected":
            brief.rejection_reason = _clean_optional(
                updates.get("rejection_reason")
            ) or brief.rejection_reason or "退回补充证据"
        elif next_status in {"draft", "pending_approval"}:
            brief.rejection_reason = None

    brief.updated_at = _utc_now()
    await session.commit()
    await session.refresh(brief)
    return await get_brief(session, workspace_id, brief_id)


async def approve_brief(
    session: AsyncSession,
    workspace: Any,
    brief_id: uuid.UUID,
    *,
    decided_by: str | None = None,
    approval_note: str | None = None,
    generate_draft: bool = True,
    user_name: str | None = None,
) -> dict[str, Any]:
    brief = await _get_brief_or_404(session, workspace.id, brief_id)
    if brief.status == "converted_to_draft":
        raise TrendWorkbenchConflictError("brief_already_converted_to_draft")
    decided = (
        _clean_optional(decided_by)
        or _clean_optional(user_name)
        or "human_reviewer"
    )
    now = _utc_now()
    brief.decided_by = decided
    brief.decided_at = now
    brief.approval_note = _clean_optional(approval_note)
    brief.rejection_reason = None

    draft_dict: dict[str, Any] | None = None
    if generate_draft:
        payload = await _build_draft_for_brief(session, workspace.id, brief)
        draft = TrendIdentityDraft(
            workspace_id=workspace.id,
            brief_id=brief.id,
            profile_id=brief.profile_id,
            country_code=str(payload.get("country_code") or brief.country_code),
            locale=str(payload.get("locale") or brief.locale or "Global"),
            embedded_hashtags=list(payload.get("embedded_hashtags") or []),
            koc_script=dict(payload.get("koc_script") or {}),
            official_script=dict(payload.get("official_script") or {}),
            fact_anchors=list(payload.get("fact_anchors") or []),
            disclosure_checks=list(payload.get("disclosure_checks") or []),
            approval_checklist=list(payload.get("approval_checklist") or []),
            status="pending_signoff",
            version=1,
            generation_mode=str(
                payload.get("generation_mode") or "deterministic_template"
            ),
            generation_meta=dict(payload.get("generation_meta") or {}),
        )
        session.add(draft)
        brief.status = "converted_to_draft"
        await session.flush()
        await session.commit()
        await session.refresh(brief)
        await session.refresh(draft)
        draft_dict = await _hydrate_single_draft(session, draft)
    else:
        brief.status = "approved"
        await session.commit()
        await session.refresh(brief)

    brief_dict, _ = await _hydrate_single_brief(session, brief)
    boundary = (
        _draft_evidence_boundary(draft_dict)
        if draft_dict is not None
        else _brief_evidence_boundary(brief_dict.get("evidence_completeness"))
    )
    return {
        "brief": brief_dict,
        "draft": draft_dict,
        "evidence_boundary": boundary,
    }


# ---------------------------------------------------------------------------
# Drafts
# ---------------------------------------------------------------------------


async def list_drafts(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    *,
    status: str | None = None,
    brief_id: uuid.UUID | None = None,
    profile_id: uuid.UUID | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    stmt = select(TrendIdentityDraft).where(
        TrendIdentityDraft.workspace_id == workspace_id
    )
    if status:
        stmt = stmt.where(TrendIdentityDraft.status == status)
    if brief_id is not None:
        stmt = stmt.where(TrendIdentityDraft.brief_id == brief_id)
    if profile_id is not None:
        stmt = stmt.where(TrendIdentityDraft.profile_id == profile_id)
    total = int(
        (
            await session.execute(
                select(func.count()).select_from(stmt.subquery())
            )
        ).scalar_one()
    )
    rows = list(
        (
            await session.execute(
                stmt.order_by(
                    TrendIdentityDraft.updated_at.desc(),
                    TrendIdentityDraft.created_at.desc(),
                    TrendIdentityDraft.id.asc(),
                )
                .limit(limit)
                .offset(offset)
            )
        )
        .scalars()
        .all()
    )
    hydrated = await _hydrate_drafts(session, workspace_id, rows)
    return {
        "items": hydrated,
        "drafts": hydrated,
        "total": total,
        "limit": limit,
        "offset": offset,
        "evidence_boundary": _boundary(
            source_state="limited",
            data_mode="offline_fixture",
            sample_n=len(hydrated),
            min_n=1,
            window="脚本草稿列表 · 标准模板生成",
            caveats=[
                "脚本草稿由本地规则模板生成，仅供人工审校与定稿锁定",
                "不提供自动发布通道，总体情绪占比暂未统计",
            ],
            basis="草稿条目数",
        ),
    }


async def get_draft(
    session: AsyncSession, workspace_id: uuid.UUID, draft_id: uuid.UUID
) -> dict[str, Any]:
    draft = await _get_draft_or_404(session, workspace_id, draft_id)
    draft_dict = await _hydrate_single_draft(session, draft)
    return {
        "draft": draft_dict,
        "evidence_boundary": _draft_evidence_boundary(draft_dict),
    }


async def create_draft(
    session: AsyncSession,
    workspace: Any,
    *,
    brief_id: uuid.UUID,
    country_code: str | None = None,
    locale: str | None = None,
) -> dict[str, Any]:
    brief = await _get_brief_or_404(session, workspace.id, brief_id)
    override_country = _clean_optional(country_code)
    override_locale = _clean_optional(locale)
    payload = await _build_draft_for_brief(
        session,
        workspace.id,
        brief,
        country_code=override_country,
        locale=override_locale,
    )
    draft = TrendIdentityDraft(
        workspace_id=workspace.id,
        brief_id=brief.id,
        profile_id=brief.profile_id,
        country_code=str(payload.get("country_code") or brief.country_code),
        locale=str(payload.get("locale") or brief.locale or "Global"),
        embedded_hashtags=list(payload.get("embedded_hashtags") or []),
        koc_script=dict(payload.get("koc_script") or {}),
        official_script=dict(payload.get("official_script") or {}),
        fact_anchors=list(payload.get("fact_anchors") or []),
        disclosure_checks=list(payload.get("disclosure_checks") or []),
        approval_checklist=list(payload.get("approval_checklist") or []),
        status="pending_signoff",
        version=1,
        generation_mode=str(
            payload.get("generation_mode") or "deterministic_template"
        ),
        generation_meta=dict(payload.get("generation_meta") or {}),
    )
    session.add(draft)
    await session.flush()
    await session.commit()
    await session.refresh(draft)
    draft_dict = await _hydrate_single_draft(session, draft)
    return {
        "draft": draft_dict,
        "evidence_boundary": _draft_evidence_boundary(draft_dict),
    }


async def update_draft(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    draft_id: uuid.UUID,
    updates: dict[str, Any],
) -> dict[str, Any]:
    draft = await _get_draft_or_404(session, workspace_id, draft_id)
    if draft.status == "locked":
        raise TrendWorkbenchConflictError("draft_locked")

    content_changed = False

    if updates.get("koc_script") is not None:
        merged_koc = dict(draft.koc_script or {})
        for key, value in updates["koc_script"].items():
            if merged_koc.get(key) != value:
                merged_koc[key] = value
                content_changed = True
        draft.koc_script = merged_koc

    if updates.get("official_script") is not None:
        merged_official = dict(draft.official_script or {})
        for key, value in updates["official_script"].items():
            if merged_official.get(key) != value:
                merged_official[key] = value
                content_changed = True
        draft.official_script = merged_official

    if updates.get("embedded_hashtags") is not None:
        normalized = normalize_hashtags(list(updates["embedded_hashtags"]))
        if normalized != _str_list(draft.embedded_hashtags):
            draft.embedded_hashtags = normalized
            content_changed = True

    if updates.get("approval_checklist") is not None:
        merged_checklist = [dict(item) for item in (draft.approval_checklist or [])]
        toggle_map: dict[str, bool] = {}
        for entry in updates["approval_checklist"]:
            if isinstance(entry, dict):
                item_id = _clean_optional(entry.get("id"))
                if item_id:
                    toggle_map[item_id] = bool(entry.get("checked"))
        for item in merged_checklist:
            item_id = str(item.get("id") or "")
            if item_id in toggle_map:
                item["checked"] = toggle_map[item_id]
        draft.approval_checklist = merged_checklist

    if content_changed:
        draft.version = max(1, int(draft.version or 1)) + 1
        draft.status = "pending_signoff"
    draft.updated_at = _utc_now()
    await session.commit()
    await session.refresh(draft)
    draft_dict = await _hydrate_single_draft(session, draft)
    return {
        "draft": draft_dict,
        "evidence_boundary": _draft_evidence_boundary(draft_dict),
    }


async def regenerate_draft(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    draft_id: uuid.UUID,
    *,
    preserve_checklist: bool = False,
) -> dict[str, Any]:
    draft = await _get_draft_or_404(session, workspace_id, draft_id)
    if draft.status == "locked":
        raise TrendWorkbenchConflictError("draft_locked")
    brief = (
        await session.execute(
            select(TrendContentBrief).where(
                TrendContentBrief.id == draft.brief_id,
                TrendContentBrief.workspace_id == workspace_id,
            )
        )
    ).scalar_one_or_none()
    if brief is None:
        raise TrendWorkbenchNotFoundError("brief_not_found")
    payload = await _build_draft_for_brief(
        session,
        workspace_id,
        brief,
        country_code=draft.country_code,
        locale=draft.locale,
    )
    old_checklist = [dict(item) for item in (draft.approval_checklist or [])]
    new_checklist = [dict(item) for item in (payload.get("approval_checklist") or [])]
    if preserve_checklist:
        checked_by_id = {
            str(item.get("id") or ""): bool(item.get("checked"))
            for item in old_checklist
        }
        for item in new_checklist:
            item_id = str(item.get("id") or "")
            if item_id in checked_by_id:
                item["checked"] = checked_by_id[item_id]

    draft.embedded_hashtags = list(payload.get("embedded_hashtags") or [])
    draft.koc_script = dict(payload.get("koc_script") or {})
    draft.official_script = dict(payload.get("official_script") or {})
    draft.fact_anchors = list(payload.get("fact_anchors") or [])
    draft.disclosure_checks = list(payload.get("disclosure_checks") or [])
    draft.approval_checklist = new_checklist
    draft.profile_id = brief.profile_id
    draft.generation_mode = str(
        payload.get("generation_mode") or "deterministic_template"
    )
    draft.generation_meta = dict(payload.get("generation_meta") or {})
    draft.version = max(1, int(draft.version or 1)) + 1
    draft.status = "pending_signoff"
    draft.locked_by = None
    draft.locked_at = None
    draft.updated_at = _utc_now()
    await session.commit()
    await session.refresh(draft)
    draft_dict = await _hydrate_single_draft(session, draft)
    return {
        "draft": draft_dict,
        "evidence_boundary": _draft_evidence_boundary(draft_dict),
    }


async def lock_draft(
    session: AsyncSession,
    workspace: Any,
    draft_id: uuid.UUID,
    *,
    approval_checklist: list[dict[str, Any]] | None = None,
    locked_by: str | None = None,
    user_name: str | None = None,
) -> dict[str, Any]:
    draft = await _get_draft_or_404(session, workspace.id, draft_id)
    if draft.status == "locked":
        draft_dict = await _hydrate_single_draft(session, draft)
        return {
            "draft": draft_dict,
            "evidence_boundary": _draft_evidence_boundary(draft_dict),
        }

    merged_checklist = [dict(item) for item in (draft.approval_checklist or [])]
    if approval_checklist:
        toggle_map: dict[str, bool] = {}
        for entry in approval_checklist:
            if isinstance(entry, dict):
                item_id = _clean_optional(entry.get("id"))
                if item_id:
                    toggle_map[item_id] = bool(entry.get("checked"))
        for item in merged_checklist:
            item_id = str(item.get("id") or "")
            if item_id in toggle_map:
                item["checked"] = toggle_map[item_id]

    checklist_by_id = {str(item.get("id") or ""): item for item in merged_checklist}
    missing_required = [
        required_id
        for required_id in REQUIRED_CHECKLIST_IDS
        if required_id not in checklist_by_id
    ]
    unchecked_required = [
        required_id
        for required_id in REQUIRED_CHECKLIST_IDS
        if required_id in checklist_by_id
        and checklist_by_id[required_id].get("checked") is not True
    ]
    optional_unchecked = any(
        item.get("required", True) is True
        and item.get("checked") is not True
        for item in merged_checklist
        if str(item.get("id") or "") not in REQUIRED_CHECKLIST_IDS
    )
    if missing_required or unchecked_required or optional_unchecked:
        raise TrendWorkbenchValidationError(
            "定稿核对项尚未全部勾选，暂不能定稿锁定"
        )

    disclosure_checks = list(draft.disclosure_checks or [])
    failed_checks = [
        str(check.get("id") or "")
        for check in disclosure_checks
        if check.get("passed") is not True
    ]
    if not disclosure_checks or failed_checks:
        raise TrendWorkbenchValidationError(
            "披露隔离检查未全部通过，禁止锁稿"
        )

    draft.approval_checklist = merged_checklist
    draft.status = "locked"
    draft.locked_by = (
        _clean_optional(locked_by)
        or _clean_optional(user_name)
        or "human_reviewer"
    )
    draft.locked_at = _utc_now()
    draft.updated_at = _utc_now()
    await session.commit()
    await session.refresh(draft)
    draft_dict = await _hydrate_single_draft(session, draft)
    return {
        "draft": draft_dict,
        "evidence_boundary": _draft_evidence_boundary(draft_dict),
    }


def _render_markdown(draft: dict[str, Any], brief_summary: dict[str, Any] | None) -> str:
    koc = draft.get("koc_script") or {}
    official = draft.get("official_script") or {}
    localized = str(
        koc.get("commercial_disclosure")
        or official.get("commercial_disclosure")
        or resolve_country_disclosure(draft.get("country_code"))
    )
    title = str(
        draft.get("brief_title")
        or (brief_summary or {}).get("title")
        or "口播脚本定稿"
    )
    lines: list[str] = []
    lines.append(f"# 口播脚本定稿 · {title}")
    lines.append("")
    lines.append("## 元数据")
    lines.append("")
    lines.append(f"- 草稿 ID：{draft.get('id')}")
    lines.append(f"- 关联简报 ID：{draft.get('brief_id')}")
    lines.append(f"- 草稿版本：v{draft.get('version')}")
    lines.append(f"- 草稿状态：{draft.get('status')}")
    lines.append("- 生成方式：本地规则模板（不调用外部模型）")
    lines.append(f"- 目标国家/地区：{draft.get('country_code')}")
    lines.append(f"- 目标语种：{draft.get('locale')}")
    lines.append(f"- 关联产品档案：{draft.get('profile_name') or '未关联'}")
    lines.append(f"- 创建时间：{draft.get('created_at')}")
    lines.append(f"- 更新时间：{draft.get('updated_at')}")
    if draft.get("status") == "locked":
        lines.append(f"- 锁稿人：{draft.get('locked_by')}")
        lines.append(f"- 锁稿时间：{draft.get('locked_at')}")
    else:
        lines.append("- 锁稿状态：尚未锁稿（待人工复选确认）")
    lines.append("")

    lines.append("## 当地商业披露隔离区")
    lines.append("")
    lines.append(f"> 当地强制商业披露标签：{localized}")
    lines.append(
        f"> 披露说明：{koc.get('commercial_disclosure_note') or ''}"
    )
    lines.append("")

    lines.append("## 绑定的 Hashtags")
    lines.append("")
    hashtags = draft.get("embedded_hashtags") or []
    lines.append(" ".join(str(tag) for tag in hashtags) if hashtags else "未绑定 Hashtag")
    lines.append("")

    lines.append("## 达人种草稿（第一人称真实体验）")
    lines.append("")
    lines.append(f"- 身份定位：{koc.get('identity_label')}")
    lines.append(f"- 口吻人设：{koc.get('persona')}")
    lines.append("")
    lines.append("### 00-03s 痛点钩子")
    lines.append("")
    lines.append(str(koc.get("hook_00_03s") or ""))
    lines.append("")
    lines.append("### 03-20s 场景体感")
    lines.append("")
    lines.append(str(koc.get("body_03_20s") or ""))
    lines.append("")
    lines.append("### 20-30s 互动结尾")
    lines.append("")
    lines.append(str(koc.get("cta_20_30s") or ""))
    lines.append("")
    lines.append("> 商业披露隔离标签（KOC 必须独立展示）：" + localized)
    lines.append(f"> 披露说明：{koc.get('commercial_disclosure_note') or ''}")
    lines.append(f"> 安全边界：{koc.get('safety_boundary_note') or ''}")
    lines.append("")

    lines.append("## 品牌官方稿（专业解答与安全说明）")
    lines.append("")
    lines.append(f"- 身份定位：{official.get('identity_label')}")
    lines.append(f"- 口吻人设：{official.get('persona')}")
    lines.append(f"- 官方频道标识：{official.get('official_channel_marker')}")
    lines.append("")
    lines.append("### 00-03s 直答顾虑钩子")
    lines.append("")
    lines.append(str(official.get("hook_00_03s") or ""))
    lines.append("")
    lines.append("### 03-20s 五维档案事实卖点与非医疗安全边界声明")
    lines.append("")
    lines.append(str(official.get("body_03_20s") or ""))
    lines.append("")
    lines.append("### 20-30s 官方引导与自有频道标识")
    lines.append("")
    lines.append(str(official.get("cta_20_30s") or ""))
    lines.append("")
    lines.append("> 商业披露隔离标签（Official 必须独立展示）：" + localized)
    lines.append(f"> 披露说明：{official.get('commercial_disclosure_note') or ''}")
    lines.append(f"> 官方频道标识：{official.get('official_channel_marker')}")
    lines.append(f"> 安全边界声明：{official.get('safety_boundary_note') or ''}")
    lines.append("")

    lines.append("## 事实锚点（可溯源产品档案客观词素）")
    lines.append("")
    anchors = draft.get("fact_anchors") or []
    if anchors:
        lines.append("| anchor_id | 字段 | 中文标签 | 客观值 | 来源 | 已核验 |")
        lines.append("|---|---|---|---|---|---|")
        for anchor in anchors:
            verified = "是" if anchor.get("verified") is True else "否（待核验）"
            lines.append(
                "| {aid} | {field} | {label} | {value} | {source} | {verified} |".format(
                    aid=anchor.get("anchor_id", ""),
                    field=anchor.get("field", ""),
                    label=anchor.get("label_zh", ""),
                    value=str(anchor.get("value", "")).replace("|", "/"),
                    source=anchor.get("source_type", ""),
                    verified=verified,
                )
            )
    else:
        lines.append("尚未锁定产品档案事实锚点。")
    lines.append("")

    lines.append("## 披露隔离与边界检查")
    lines.append("")
    checks = draft.get("disclosure_checks") or []
    if checks:
        for check in checks:
            status_text = "已通过" if check.get("passed") is True else "未通过"
            lines.append(
                f"- [{status_text}] {check.get('id')}（{check.get('label_zh', '')}）："
                f"{check.get('detail', '')}"
            )
    else:
        lines.append("尚未执行披露隔离检查。")
    lines.append("")

    lines.append("## 定稿核对清单")
    lines.append("")
    checklist = draft.get("approval_checklist") or []
    if checklist:
        for item in checklist:
            mark = "x" if item.get("checked") is True else " "
            label = item.get("label") or item.get("label_zh")
            lines.append(f"- [{mark}] {label}（{item.get('id')}）")
    else:
        lines.append("尚未生成定稿核对清单。")
    lines.append("")

    lines.append("## 说明与边界")
    lines.append("")
    lines.append("- 草稿只引用真实评论原句，不引用未经复核的总体情绪占比。")
    lines.append("- 非医疗母婴安全边界：仅记录日常使用体感，不构成医疗建议或疗效宣称。")
    lines.append("- 无自动发布通道，必须经人工复选清单全部勾选并显式锁稿。")
    lines.append("")
    lines.append(EXPORT_IRON_LAW)
    return "\n".join(lines) + "\n"


async def export_draft(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    draft_id: uuid.UUID,
    *,
    fmt: str = "md",
) -> tuple[str, str, str]:
    export_format = (fmt or "").strip().lower()
    if export_format not in {"md", "json"}:
        raise TrendWorkbenchValidationError(
            "unsupported_export_format: format must be md or json"
        )
    draft = await _get_draft_or_404(session, workspace_id, draft_id)
    draft_dict = await _hydrate_single_draft(session, draft)
    brief_summary = draft_dict.get("brief_summary")
    boundary = _draft_evidence_boundary(draft_dict)
    exported_at = _utc_now().isoformat()
    if export_format == "md":
        content = _render_markdown(draft_dict, brief_summary)
        return (
            content,
            "text/markdown; charset=utf-8",
            f"trend-draft-{draft.id}.md",
        )
    json_payload = {
        "draft": draft_dict,
        "brief_summary": brief_summary,
        "evidence_boundary": boundary,
        "exported_at": exported_at,
    }
    return (
        json.dumps(json_payload, ensure_ascii=False, indent=2),
        "application/json; charset=utf-8",
        f"trend-draft-{draft.id}.json",
    )


def _render_brief_markdown(brief: dict[str, Any]) -> str:
    title = str(brief.get("title") or "未命名选题单")
    lines: list[str] = []
    lines.append(f"# 选题单 · {title}")
    lines.append("")
    lines.append("## 基本信息")
    lines.append("")
    lines.append(f"- 选题单 ID：{brief.get('id')}")
    lines.append(f"- 状态：{brief.get('status')}")
    lines.append(f"- 目标国家/地区：{brief.get('country_code')}")
    lines.append(f"- 目标语种：{brief.get('locale')}")
    lines.append(f"- 关联产品档案：{brief.get('profile_name') or '未关联'}")
    lines.append(f"- 主 Hashtag：{brief.get('primary_item_keyword') or '未关联'}")
    lines.append(f"- 用到的热门拍法：{brief.get('viral_cluster_id') or '未关联'}")
    lines.append(f"- 资料等级：{brief.get('evidence_grade') or '未测'}")
    lines.append(f"- 建议形式：{brief.get('recommended_format') or '未测'}")
    lines.append(f"- 关联脚本数：{brief.get('draft_count', 0)}")
    if brief.get("decided_by"):
        lines.append(f"- 确认人：{brief.get('decided_by')}")
    if brief.get("decided_at"):
        lines.append(f"- 确认时间：{brief.get('decided_at')}")
    if brief.get("approval_note"):
        lines.append(f"- 确认意见：{brief.get('approval_note')}")
    if brief.get("rejection_reason"):
        lines.append(f"- 退回原因：{brief.get('rejection_reason')}")
    lines.append(f"- 创建时间：{brief.get('created_at')}")
    lines.append(f"- 更新时间：{brief.get('updated_at')}")
    lines.append("")

    completeness = brief.get("evidence_completeness") or {}
    lines.append("## 四类资料齐备度")
    lines.append("")
    lines.append(
        f"- 已齐备：{completeness.get('ready_count', 0)} / {completeness.get('total_count', 4)}"
    )
    lines.append(
        "- 绑定状态："
        f"Hashtag={'已关联' if completeness.get('has_hashtag') else '未关联'}，"
        f"产品档案={'已关联' if completeness.get('has_profile') else '未关联'}，"
        f"用户原声={'已关联' if completeness.get('has_voc') else '未关联'}，"
        f"热门拍法={'已关联' if completeness.get('has_viral') else '未关联'}"
    )
    missing_labels = completeness.get("missing_labels") or []
    if missing_labels:
        missing_text = "、".join(str(label) for label in missing_labels)
        lines.append(f"- 待补充资料：{missing_text}")
    lines.append("")

    lines.append("## 选题依据与执行说明")
    lines.append("")
    lines.append(f"- 趋势判据：{brief.get('trend_signal_summary') or '未测'}")
    lines.append(f"- 前三秒钩子：{brief.get('hook_three_seconds') or '未测'}")
    lines.append(f"- 达人稿与官方稿分工：{brief.get('identity_division') or '未测'}")
    lines.append(f"- 反证与边界：{brief.get('counterevidence_note') or '未测'}")
    categories = brief.get("applicable_categories") or []
    channels = brief.get("marketing_channels") or []
    categories_text = "、".join(str(value) for value in categories) if categories else "未测"
    channels_text = "、".join(str(value) for value in channels) if channels else "未测"
    lines.append(f"- 适用品类：{categories_text}")
    lines.append(f"- 营销渠道：{channels_text}")
    redlines = brief.get("compliance_redlines") or []
    if redlines:
        lines.append("- 合规红线：")
        for redline in redlines:
            lines.append(f"  - {redline}")
    else:
        lines.append("- 合规红线：未测")
    lines.append("")

    lines.append("## 绑定 Hashtags")
    lines.append("")
    hashtags = brief.get("hashtags") or []
    if hashtags:
        lines.append("| Hashtag | 平台 | 国家/语种 | 优先级 | 热度 | 状态 |")
        lines.append("|---|---|---|---|---|---|")
        for tag in hashtags:
            keyword = str(
                tag.get("hashtag_display") or tag.get("keyword") or ""
            ).replace("|", "/")
            heat_score = tag.get("heat_score")
            heat_text = str(heat_score) if heat_score is not None else "未测"
            lines.append(
                "| {keyword} | {platform} | {country} | {priority} | {heat} | {status} |".format(
                    keyword=keyword,
                    platform=tag.get("platform") or "未测",
                    country=tag.get("country_code") or tag.get("locale") or "未测",
                    priority=tag.get("usage_priority") or "未测",
                    heat=heat_text,
                    status=tag.get("status") or "未测",
                )
            )
    else:
        hashtag_keywords = brief.get("hashtag_keywords") or []
        if hashtag_keywords:
            lines.append(" ".join(str(keyword) for keyword in hashtag_keywords))
        else:
            lines.append("未绑定 Hashtag")
    lines.append("")

    lines.append("## 引用的用户原声与热门拍法")
    lines.append("")
    voc_ids = brief.get("voc_record_ids") or []
    voc_text = "、".join(str(value) for value in voc_ids) if voc_ids else "未关联"
    lines.append(f"- 用户原声编号：{voc_text}")
    lines.append(f"- 用到的热门拍法：{brief.get('viral_cluster_id') or '未关联'}")
    lines.append("")

    draft_ids = brief.get("draft_ids") or []
    if draft_ids or brief.get("latest_draft_id"):
        lines.append("## 已生成脚本草稿")
        lines.append("")
        for draft_id in draft_ids:
            lines.append(f"- {draft_id}")
        if brief.get("latest_draft_id"):
            lines.append(f"- 最新草稿：{brief.get('latest_draft_id')}")
        lines.append("")

    lines.append("## 说明与合规边界")
    lines.append("")
    lines.append(
        "- 本选题单只引用真实评论原句，不引用未经复核的总体情绪占比。"
    )
    lines.append(
        "- 非医疗母婴安全边界：不构成医疗建议，不宣称预防、治疗或治愈任何疾病。"
    )
    lines.append(
        "- 示例数据与本地归档不代表全网真实情况；系统建议仅供参考，不提供自动发布通道。"
    )
    lines.append("")
    lines.append(EXPORT_IRON_LAW)
    return "\n".join(lines) + "\n"


async def export_brief(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    brief_id: uuid.UUID,
    *,
    fmt: str = "md",
) -> tuple[str, str, str]:
    export_format = (fmt or "").strip().lower()
    if export_format not in {"md", "json"}:
        raise TrendWorkbenchValidationError(
            "unsupported_export_format: format must be md or json"
        )
    brief = await _get_brief_or_404(session, workspace_id, brief_id)
    brief_dict, _drafts = await _hydrate_single_brief(session, brief)
    boundary = _brief_evidence_boundary(brief_dict.get("evidence_completeness"))
    exported_at = _utc_now().isoformat()
    if export_format == "md":
        content = _render_brief_markdown(brief_dict)
        return (
            content,
            "text/markdown; charset=utf-8",
            f"trend-brief-{brief.id}.md",
        )
    json_payload = {
        "brief": brief_dict,
        "evidence_boundary": boundary,
        "exported_at": exported_at,
    }
    return (
        json.dumps(json_payload, ensure_ascii=False, indent=2),
        "application/json; charset=utf-8",
        f"trend-brief-{brief.id}.json",
    )


# ---------------------------------------------------------------------------
# Overview 聚合
# ---------------------------------------------------------------------------


def _safe_float(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _mechanism_sort_key(mechanism: dict[str, Any]) -> tuple[int, float, float]:
    replicability = mechanism.get("replicability")
    high_share: Any = mechanism.get("high_share")
    if isinstance(replicability, dict) and replicability.get("high_share") is not None:
        high_share = replicability.get("high_share")
    median_play = mechanism.get("median_play")
    if median_play is None and isinstance(mechanism.get("saturation"), dict):
        median_play = mechanism["saturation"].get("non_halloween_median_play")
    return (
        1 if mechanism.get("is_high_replicable_low_saturation") else 0,
        _safe_float(high_share),
        _safe_float(median_play),
    )


def _enrich_mechanism(mechanism: dict[str, Any]) -> dict[str, Any]:
    enriched = dict(mechanism)
    replicability = mechanism.get("replicability")
    saturation = mechanism.get("saturation")
    cluster_id = (
        mechanism.get("cluster_id")
        or mechanism.get("id")
        or mechanism.get("family_id")
        or ""
    )
    enriched["cluster_id"] = str(cluster_id)
    if "high_share" not in enriched:
        enriched["high_share"] = (
            replicability.get("high_share")
            if isinstance(replicability, dict)
            else None
        )
    if not enriched.get("status_label"):
        enriched["status_label"] = (
            saturation.get("status_label")
            if isinstance(saturation, dict)
            else ""
        ) or ""
    if not enriched.get("summary") and isinstance(saturation, dict):
        enriched["summary"] = saturation.get("summary") or ""
    if "seasonality" not in enriched:
        enriched["seasonality"] = (
            mechanism.get("seasonality")
            or mechanism.get("seasonality_skew")
            or {}
        )
    if "median_play" not in enriched and isinstance(saturation, dict):
        enriched["median_play"] = saturation.get("non_halloween_median_play")
    return enriched


async def get_overview(
    session: AsyncSession, workspace: Any
) -> dict[str, Any]:
    workspace_id: uuid.UUID = workspace.id
    now = _utc_now()

    profiles = list(
        (
            await session.execute(
                select(TopicRadarProfile).where(
                    TopicRadarProfile.workspace_id == workspace_id
                )
            )
        )
        .scalars()
        .all()
    )
    items = list(
        (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == workspace_id
                )
            )
        )
        .scalars()
        .all()
    )
    briefs = list(
        (
            await session.execute(
                select(TrendContentBrief).where(
                    TrendContentBrief.workspace_id == workspace_id
                )
            )
        )
        .scalars()
        .all()
    )
    drafts = list(
        (
            await session.execute(
                select(TrendIdentityDraft).where(
                    TrendIdentityDraft.workspace_id == workspace_id
                )
            )
        )
        .scalars()
        .all()
    )

    counts = summarize_workspace_topic_items(items)
    topic_radar_total_count = len(items)
    topic_radar_live_count = sum(
        1 for item in items if str(item.data_origin or "").startswith("live_")
    )
    active_topic_provider = resolve_active_topic_provider()
    network_mode = get_settings().effective_collection_network_mode

    # 待立项高热 P0/P1 Hashtag（未被任何非 rejected 简报引用）
    referenced_item_ids: set[str] = set()
    for brief in briefs:
        if brief.status == "rejected":
            continue
        if brief.primary_item_id is not None:
            referenced_item_ids.add(str(brief.primary_item_id))
        for raw in _str_list(brief.hashtag_ids):
            referenced_item_ids.add(str(raw))
    unbriefed_items = [
        item
        for item in items
        if item.usage_priority in P0_P1_PRIORITIES
        and str(item.id) not in referenced_item_ids
        and item.status != "archived"
    ]
    unbriefed_items.sort(
        key=lambda item: (
            0 if _is_live_topic_item(item) else 1,
            1 if _has_negative_delta(item) else 0,
            -_safe_float(item.heat_score),
            item.keyword.casefold(),
        )
    )
    high_heat_unbriefed_hashtags: list[dict[str, Any]] = [
        {
            **_item_rich(item),
            "action_href": f"/briefs?item_id={item.id}",
        }
        for item in unbriefed_items
    ]

    rising_groups: dict[str, list[tuple[TopicRadarItem, float]]] = {}
    for item in items:
        if not is_active_topic_item(item) or _has_negative_delta(item):
            continue
        delta = _effective_delta(item)
        if delta is None or delta <= 0:
            continue
        key = str(item.normalized_key or "").strip().lower() or item.keyword.casefold()
        rising_groups.setdefault(key, []).append((item, delta))

    rising_winners: list[tuple[TopicRadarItem, float, list[str]]] = []
    for entries in rising_groups.values():
        platforms = sorted({str(entry.platform) for entry, _ in entries})
        entries.sort(
            key=lambda pair: (
                pair[1],
                int(pair[0].primary_volume or 0),
                1 if _is_live_topic_item(pair[0]) else 0,
                1 if str(pair[0].heat_trend or "").strip() == "快速上升" else 0,
                _safe_float(pair[0].heat_score),
            ),
            reverse=True,
        )
        winner, winner_delta = entries[0]
        rising_winners.append((winner, winner_delta, platforms))

    rising_winners.sort(
        key=lambda triple: (
            0 if _is_live_topic_item(triple[0]) else 1,
            0 if str(triple[0].heat_trend or "").strip() == "快速上升" else 1,
            -triple[1],
            -int(triple[0].primary_volume or 0),
            -_safe_float(triple[0].heat_score),
            triple[0].keyword.casefold(),
        )
    )
    rising_hashtags: list[dict[str, Any]] = [
        {
            **_item_rich(item),
            "primary_volume": int(item.primary_volume or 0),
            "heat_delta": (
                item.heat_delta if item.heat_delta is not None else round(delta, 4)
            ),
            "effective_delta": round(delta, 4),
            "platform_count": len(platforms),
            "platforms": platforms,
            "data_origin": item.data_origin,
            "action_href": f"/briefs?item_id={item.id}",
        }
        for item, delta, platforms in rising_winners[:_TOP_RISING_LIMIT]
    ]

    # 待拍板选题简报（draft / pending_approval）
    pending_brief_models = sorted(
        [
            brief
            for brief in briefs
            if brief.status in {"draft", "pending_approval"}
        ],
        key=lambda brief: (
            -(
                _as_utc(brief.updated_at) or datetime.min.replace(tzinfo=UTC)
            ).timestamp(),
            str(brief.id),
        ),
    )
    pending_brief_dicts = await _hydrate_briefs(
        session, workspace_id, pending_brief_models
    )
    pending_briefs: list[dict[str, Any]] = []
    for brief_dict in pending_brief_dicts:
        entry = dict(brief_dict)
        entry["action_href"] = f"/briefs?brief_id={brief_dict['id']}"
        pending_briefs.append(entry)

    # 待签认锁稿草稿（pending_signoff）
    pending_draft_models = sorted(
        [draft for draft in drafts if draft.status == "pending_signoff"],
        key=lambda draft: (
            -(
                _as_utc(draft.updated_at) or datetime.min.replace(tzinfo=UTC)
            ).timestamp(),
            str(draft.id),
        ),
    )
    pending_draft_hydrated = await _hydrate_drafts(
        session, workspace_id, pending_draft_models
    )
    pending_drafts: list[dict[str, Any]] = []
    for draft_dict in pending_draft_hydrated:
        checklist_total = int(draft_dict.get("checklist_total_count", 0))
        checklist_checked = int(draft_dict.get("checklist_checked_count", 0))
        title = draft_dict.get("brief_title") or "口播脚本草稿"
        pending_drafts.append(
            {
                "id": draft_dict["id"],
                "draft_id": draft_dict["id"],
                "brief_id": draft_dict["brief_id"],
                "title": title,
                "brief_title": title,
                "country_code": draft_dict.get("country_code"),
                "locale": draft_dict.get("locale"),
                "status": draft_dict.get("status"),
                "version": draft_dict.get("version"),
                "checklist_checked_count": checklist_checked,
                "checklist_total_count": checklist_total,
                "checklist_progress": f"{checklist_checked}/{checklist_total}",
                "disclosure_checks_passed": draft_dict.get("disclosure_checks_passed"),
                "updated_at": draft_dict.get("updated_at"),
                "created_at": draft_dict.get("created_at"),
                "action_href": f"/drafts?draft_id={draft_dict['id']}",
            }
        )

    # 过期 / 待补跑重点监测词（monitored 且 24h 未更新或无采集记录）
    stale_watched_entries: list[tuple[datetime, dict[str, Any]]] = []
    for item in items:
        if item.status != "monitored":
            continue
        # Facebook 无自动采集能力，手工沉淀词条不计入可刷新过期监控队列。
        if str(item.platform or "").lower() == "facebook":
            continue
        last_collected = _as_utc(item.last_collected_at)
        is_stale = last_collected is None or (
            now - last_collected
        ) > timedelta(hours=WATCHLIST_STALE_HOURS)
        if not is_stale:
            continue
        stale_hours = (
            round((now - last_collected).total_seconds() / 3600, 1)
            if last_collected is not None
            else None
        )
        sort_time = last_collected or datetime.min.replace(tzinfo=UTC)
        stale_watched_entries.append(
            (
                sort_time,
                {
                    "id": str(item.id),
                    "keyword": item.keyword,
                    "hashtag_display": _hashtag_display(item.keyword),
                    "platform": item.platform,
                    "locale": item.locale,
                    "country_code": item.country_code
                    or locale_to_country(item.locale),
                    "status": item.status,
                    "usage_priority": item.usage_priority,
                    "heat_score": item.heat_score,
                    "last_collected_at": _iso(item.last_collected_at),
                    "freshness_status": (
                        "unevaluated" if last_collected is None else "stale"
                    ),
                    "stale_hours": stale_hours,
                    "action_href": "/watchlist",
                },
            )
        )
    stale_watched_entries.sort(key=lambda pair: (pair[0], pair[1]["keyword"]))
    stale_watched_items = [entry for _, entry in stale_watched_entries]

    total_actionable = (
        len(high_heat_unbriefed_hashtags)
        + len(pending_briefs)
        + len(pending_drafts)
        + len(stale_watched_items)
    )

    metrics = {
        "unbriefed_p0_p1_count": len(high_heat_unbriefed_hashtags),
        "pending_brief_count": len(pending_briefs),
        "pending_draft_count": len(pending_drafts),
        "stale_watched_count": len(stale_watched_items),
        "active_profile_count": len(profiles),
        "brief_total": len(briefs),
        "draft_total": len(drafts),
        "locked_draft_count": sum(1 for d in drafts if d.status == "locked"),
        "topic_radar_total_count": topic_radar_total_count,
        "topic_radar_live_count": topic_radar_live_count,
        "total_items": counts["active_total"],
        "active_total": counts["active_total"],
        "retained_count": counts["retained_count"],
        "pending_candidate_count": counts["pending_candidate_count"],
        "monitored_count": counts["monitored_count"],
        "archived_rejected_count": counts["archived_rejected_count"],
        "live_with_volume_count": counts["live_with_volume_count"],
        "live_sample_only_count": counts["live_sample_only_count"],
        "pending_live_count": counts["pending_live_count"],
        "gap_cell_count": counts["gap_cell_count"],
        "topic_counts": counts,
        "active_topic_provider": active_topic_provider,
        "network_mode": network_mode,
    }

    # VOC 高共鸣原声摘录（最多 4 条）
    voc_highlights: list[dict[str, Any]] = []
    voc_summary: dict[str, Any] = {}
    try:
        voc_summary = ensure_evidence_boundary(
            await get_voc_summary(session, workspace_id)
        )
    except Exception:
        voc_summary = {
            "d10_state": "error",
            "evidence_boundary": _boundary(
                source_state="broken",
                data_mode="offline_fixture",
                sample_n=0,
                min_n=30,
                window="用户原声摘要读取异常",
                caveats=["用户原声摘要读取异常，不代表没有数据。"],
            ),
        }
    metrics["voc_g7_blocked"] = voc_summary.get("g7_status") == "BLOCKED"
    try:
        voc_records_result = await list_voc_records(
            session, workspace_id, limit=4, offset=0
        )
        records = voc_records_result.get("records")
        if isinstance(records, list):
            voc_highlights = [
                record for record in records[:4] if isinstance(record, dict)
            ]
    except Exception:
        voc_highlights = []

    # 爆款低饱和机制（优先高可复刻低饱和，再按高可复刻占比）
    viral_summary: dict[str, Any] = {}
    viral_mechanisms: list[dict[str, Any]] = []
    try:
        viral_summary = ensure_evidence_boundary(
            await get_virals_summary(session, workspace_id)
        )
        raw_mechanisms = viral_summary.get("mechanisms")
        if isinstance(raw_mechanisms, list):
            viral_mechanisms = [
                _enrich_mechanism(m)
                for m in raw_mechanisms
                if isinstance(m, dict)
            ]
    except Exception:
        viral_summary = {
            "d10_state": "error",
            "evidence_boundary": _boundary(
                source_state="broken",
                data_mode="offline_fixture",
                sample_n=0,
                min_n=30,
                window="热门视频摘要读取异常",
                caveats=["热门视频摘要读取异常，不代表没有数据。"],
            ),
        }
    viral_mechanisms.sort(key=_mechanism_sort_key, reverse=True)
    viral_low_saturation_mechanisms = viral_mechanisms[:3]

    # 产品档案覆盖台账
    profile_coverage: list[dict[str, Any]] = []
    for profile in profiles:
        matched_items = [
            item
            for item in items
            if item.profile_id == profile.id
            or item.locale == profile.target_locale
            or (
                profile.sub_category
                and profile.sub_category in _str_list(item.applicable_categories)
            )
            or (
                profile.country_code
                and item.country_code == profile.country_code
                and item.category_line == profile.category_line
            )
        ]
        matched_ids = {str(item.id) for item in matched_items}
        matched_briefs = [
            brief
            for brief in briefs
            if brief.profile_id == profile.id
            or (
                brief.primary_item_id is not None
                and str(brief.primary_item_id) in matched_ids
            )
        ]
        matched_brief_ids = {brief.id for brief in matched_briefs}
        matched_drafts = [
            draft
            for draft in drafts
            if draft.profile_id == profile.id or draft.brief_id in matched_brief_ids
        ]
        hashtag_count = len(matched_items)
        brief_count = len(matched_briefs)
        if brief_count > 0 and hashtag_count > 0:
            coverage_status = "covered"
        elif hashtag_count > 0:
            coverage_status = "partial"
        else:
            coverage_status = "gap"
        profile_coverage.append(
            {
                "id": str(profile.id),
                "profile_id": str(profile.id),
                "name": profile.name,
                "country_code": profile.country_code,
                "target_locale": profile.target_locale,
                "locale": profile.target_locale,
                "sub_category": profile.sub_category,
                "product_name": profile.product_name,
                "hashtag_count": hashtag_count,
                "p0_p1_count": sum(
                    1
                    for item in matched_items
                    if item.usage_priority in P0_P1_PRIORITIES
                ),
                "brief_count": brief_count,
                "draft_count": len(matched_drafts),
                "coverage_status": coverage_status,
                "action_href": "/profiles",
            }
        )

    voc_boundary = voc_summary.get("evidence_boundary") or {}
    viral_boundary = viral_summary.get("evidence_boundary") or {}
    voc_built = (
        voc_boundary.get("source_state") != "not_built"
        and voc_summary.get("d10_state") != "unconfigured"
    )
    viral_built = (
        viral_boundary.get("source_state") != "not_built"
        and viral_summary.get("d10_state") != "unconfigured"
    )
    has_live_topic_items = topic_radar_live_count > 0
    live_topic_note = (
        f"话题词库实时采集 {topic_radar_live_count}/{topic_radar_total_count}"
        f"（数据源 {active_topic_provider}，网络模式 {network_mode}）"
    )
    if not voc_built and not viral_built:
        d10_state = "unconfigured"
        topic_radar_caveat = (
            f"话题词库含 {topic_radar_live_count}/{topic_radar_total_count} "
            "条实时采集或混合来源话题（用户原声与热门视频归档未配置），"
            "不代表全网真实情况；所有操作须经人工确认。"
            if has_live_topic_items
            else "当前话题词库为示例数据，不代表全网真实情况；所有操作须经人工确认。"
        )
        overview_basis = "话题词库 + 人工维护的选题单与脚本草稿"
        if has_live_topic_items:
            overview_basis = f"{overview_basis}；{live_topic_note}"
        overview_boundary = _boundary(
            source_state="not_built",
            data_mode="offline_fixture",
            sample_n=0,
            min_n=30,
            window="聚合总览 · 用户原声与热门视频归档未配置",
            caveats=[
                "用户原声与热门视频归档未配置或尚未构建，当前不展示推测指标。",
                topic_radar_caveat,
            ],
            basis=overview_basis,
        )
    else:
        d10_state = "stale"
        canonical_count = 0
        if voc_built:
            voc_counts = voc_summary.get("counts")
            if isinstance(voc_counts, dict):
                canonical_count = int(voc_counts.get("canonical_records") or 0)
        sample_n = canonical_count if voc_built else 288
        if has_live_topic_items:
            topic_radar_caveat = (
                f"话题词库含 {topic_radar_live_count}/{topic_radar_total_count} "
                "条实时采集或混合来源话题，并非全部为示例数据；"
                "用户原声为 2026-10-29 本地归档；热门视频为 2026-10 本地归档。"
            )
            truth_caveat = (
                "示例数据、实时采集记录与本地归档样本不代表全网真实比例，"
                "最终选题与发布须经人工确认。"
            )
            overview_window = (
                f"聚合总览：话题词库（含 {topic_radar_live_count}/"
                f"{topic_radar_total_count} 条实时采集）+ 用户原声 2026-10-29 归档 + "
                "热门视频 2026-10 归档"
            )
            overview_basis = (
                "用户原声与热门视频归档样本量；"
                f"{live_topic_note}"
            )
        else:
            topic_radar_caveat = (
                "当前话题词库为示例数据；用户原声为 2026-10-29 本地归档；"
                "热门视频为 2026-10 本地归档。"
            )
            truth_caveat = (
                "示例数据与本地归档样本不代表全网真实比例，最终选题与发布须经人工确认。"
            )
            overview_window = (
                "聚合总览：话题词库示例数据 + 用户原声 2026-10-29 归档 + "
                "热门视频 2026-10 归档"
            )
            overview_basis = "用户原声与热门视频归档样本量"
        caveats = [
            topic_radar_caveat,
            "总体情绪占比暂未统计，请勿跨来源合并推算情绪比例。",
            truth_caveat,
        ]
        if not voc_built:
            caveats.append("用户原声本地产物未配置，原声摘录为空不代表没有评论数据。")
        if not viral_built:
            caveats.append(
                "热门视频本地产物未配置，推荐拍法为空不代表没有爆款数据。"
            )
        overview_boundary = _boundary(
            source_state="limited",
            data_mode="snapshot_archive",
            sample_n=sample_n,
            min_n=30,
            window=overview_window,
            caveats=caveats,
            basis=overview_basis,
            is_stale=True,
        )

    return {
        "decision_queue": {
            "high_heat_unbriefed_hashtags": high_heat_unbriefed_hashtags,
            "pending_briefs": pending_briefs,
            "pending_drafts": pending_drafts,
            "stale_watched_items": stale_watched_items,
            "total_actionable": total_actionable,
        },
        "metrics": metrics,
        "rising_hashtags": rising_hashtags,
        "voc_highlights": voc_highlights,
        "viral_low_saturation_mechanisms": viral_low_saturation_mechanisms,
        "profile_coverage": profile_coverage,
        "d10_state": d10_state,
        "evidence_boundary": overview_boundary,
    }
