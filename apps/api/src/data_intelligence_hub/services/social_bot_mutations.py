"""飞书群机器人批量指令写入服务（Wave 3）。

支持 5 类受控变更动作：
- ``add``：录入或更新紧凑 ``#Hashtag`` 候选词（严格限制核心 5 品线或 Working Moms 跨品线）；
- ``update_priority``：按 ``USAGE_PRIORITIES`` 更新使用优先级；
- ``approve_local_variant``：当地业务方校验通过转正为 ``monitored``；
- ``exclude``：业务方手动排除归档并关闭自动日更；
- ``assign_scene_tag``：指派场景标签，若为 ``Working Moms`` 自动挂载关联核心品线。

可靠性与审计约束：
- 单条校验失败不中断整批指令，逐条返回结构化 receipt；
- ``(workspace_id, idempotency_key)`` 双向幂等（有界进程缓存 + DB 审计日志回查）；
- 每次修改 ``raw_metrics`` 均赋新字典对象，确保 SQLAlchemy 正确检测 JSON 变更。
"""

from __future__ import annotations

import copy
import unicodedata
import uuid
from collections import OrderedDict
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any, Final

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key
from data_intelligence_hub.topic_radar_constants import (
    CORE_FIVE_PRODUCT_LINES,
    DATA_ORIGIN_MANUAL_IMPORT,
    INCREMENT_SOURCES_V5,
    SOURCE_TYPE_DIRECT_INPUT,
    USAGE_PRIORITIES,
    country_to_locale,
    infer_working_moms_related_product_lines,
    is_compact_hashtag,
    normalize_country_code,
    normalize_platform,
    normalize_scene_tag,
    platform_default_stat_caliber,
)

SUPPORTED_BOT_ACTIONS: Final[frozenset[str]] = frozenset(
    {
        "add",
        "update_priority",
        "approve_local_variant",
        "exclude",
        "assign_scene_tag",
    }
)

_IDEMPOTENCY_CACHE_MAX: Final[int] = 512
_IDEMPOTENCY_CACHE: OrderedDict[tuple[str, str], dict[str, Any]] = OrderedDict()


def clear_bot_idempotency_cache() -> None:
    """清空进程内幂等缓存（仅用于单元测试模拟进程重启）。"""
    _IDEMPOTENCY_CACHE.clear()


def _nfc(value: Any) -> str:
    if value is None:
        return ""
    return unicodedata.normalize("NFC", str(value)).strip()


def _resolve_country_and_locale(
    mut: Mapping[str, Any], *, default_country: str = "FR"
) -> tuple[str | None, str | None, str | None]:
    raw_country = _nfc(mut.get("country_code"))
    raw_locale = _nfc(mut.get("locale"))
    if not raw_country and not raw_locale:
        return default_country, country_to_locale(default_country), None
    if raw_country:
        if raw_country.upper() == "US":
            return "US", raw_locale or "en-US", None
        try:
            country = normalize_country_code(raw_country)
        except ValueError as exc:
            return None, None, str(exc)
        locale = raw_locale or country_to_locale(country)
        return country, locale, None
    if raw_locale.lower() in {"en-us", "us"}:
        return "US", "en-US", None
    try:
        country = normalize_country_code(raw_locale)
    except ValueError:
        return None, None, f"无法识别语种或国家: {raw_locale}"
    return country, raw_locale, None


def _resolve_platforms(
    mut: Mapping[str, Any], *, allow_default: bool
) -> tuple[list[str] | None, str | None]:
    raw_list = mut.get("platforms")
    raw_single = mut.get("platform")
    candidates: list[str] = []
    if isinstance(raw_list, Sequence) and not isinstance(raw_list, (str, bytes)):
        candidates = [_nfc(entry) for entry in raw_list if _nfc(entry)]
    elif raw_single is not None and _nfc(raw_single):
        candidates = [_nfc(raw_single)]
    if not candidates:
        return (["instagram"], None) if allow_default else ([], None)
    resolved: list[str] = []
    seen: set[str] = set()
    for entry in candidates:
        try:
            platform = normalize_platform(entry)
        except ValueError as exc:
            return None, str(exc)
        if platform not in seen:
            seen.add(platform)
            resolved.append(platform)
    return resolved, None


def _validate_product_line(
    product_line: str,
    *,
    scene_tag: str | None,
    required: bool,
) -> tuple[str | None, str | None]:
    cleaned = _nfc(product_line)
    if not cleaned:
        if required:
            return None, "add 指令必须指定核心 5 品线（或 Working Moms 下的跨品线）"
        return None, None
    if cleaned in CORE_FIVE_PRODUCT_LINES:
        return cleaned, None
    if cleaned == "跨品线" and scene_tag == "Working Moms":
        return cleaned, None
    return None, f"非法品线 '{cleaned}'：仅允许核心 5 品线，或 Working Moms 专题下的跨品线"


def _append_audit_entry(
    item: TopicRadarItem,
    *,
    action: str,
    requested_by: str,
    source_channel: str,
    idempotency_key: str | None,
    applied_at: str,
    index: int,
    message: str,
    extra_metrics: Mapping[str, Any] | None = None,
) -> None:
    next_metrics = dict(item.raw_metrics or {})
    if extra_metrics:
        next_metrics.update(extra_metrics)
    audit_raw = next_metrics.get("bot_mutation_audit")
    audit_list = list(audit_raw) if isinstance(audit_raw, list) else []
    audit_list.append(
        {
            "action": action,
            "requested_by": requested_by,
            "source_channel": source_channel,
            "idempotency_key": idempotency_key,
            "applied_at": applied_at,
            "index": index,
            "hashtag": item.keyword,
            "platform": item.platform,
            "country_code": item.country_code,
            "message": message,
        }
    )
    next_metrics["bot_mutation_audit"] = audit_list
    item.raw_metrics = next_metrics


def _cache_put(cache_key: tuple[str, str], payload: dict[str, Any]) -> None:
    _IDEMPOTENCY_CACHE[cache_key] = copy.deepcopy(payload)
    _IDEMPOTENCY_CACHE.move_to_end(cache_key)
    while len(_IDEMPOTENCY_CACHE) > _IDEMPOTENCY_CACHE_MAX:
        _IDEMPOTENCY_CACHE.popitem(last=False)


async def _find_replayed_response(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    idempotency_key: str,
    *,
    requested_by: str,
    source_channel: str,
) -> dict[str, Any] | None:
    cache_key = (str(workspace_id), idempotency_key)
    cached = _IDEMPOTENCY_CACHE.get(cache_key)
    if cached is not None:
        replayed = copy.deepcopy(cached)
        replayed["deduped"] = True
        return replayed

    stmt = select(TopicRadarItem).where(TopicRadarItem.workspace_id == workspace_id)
    result = await session.execute(stmt)
    matched_by_index: dict[int, dict[str, Any]] = {}
    for item in result.scalars().all():
        audit_raw = (item.raw_metrics or {}).get("bot_mutation_audit")
        if not isinstance(audit_raw, list):
            continue
        for entry in audit_raw:
            if not isinstance(entry, Mapping):
                continue
            if entry.get("idempotency_key") != idempotency_key:
                continue
            idx = int(entry.get("index", 0))
            rec = matched_by_index.get(idx)
            if rec is None:
                matched_by_index[idx] = {
                    "index": idx,
                    "ok": True,
                    "action": str(entry.get("action") or ""),
                    "hashtag": str(entry.get("hashtag") or item.keyword),
                    "item_ids": [str(item.id)],
                    "applied_at": str(entry.get("applied_at") or ""),
                    "message": str(entry.get("message") or "幂等重放命中"),
                }
            elif str(item.id) not in rec["item_ids"]:
                rec["item_ids"].append(str(item.id))

    if not matched_by_index:
        return None

    receipts = [matched_by_index[idx] for idx in sorted(matched_by_index)]
    replayed = {
        "idempotency_key": idempotency_key,
        "requested_by": requested_by,
        "source_channel": source_channel,
        "deduped": True,
        "total": len(receipts),
        "succeeded": len(receipts),
        "failed": 0,
        "receipts": receipts,
    }
    _cache_put(cache_key, replayed)
    return replayed


async def _find_target_items(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    normalized_key: str,
    *,
    platforms: Sequence[str],
    country_code: str | None,
    locale: str | None,
) -> list[TopicRadarItem]:
    stmt = select(TopicRadarItem).where(
        TopicRadarItem.workspace_id == workspace_id,
        TopicRadarItem.normalized_key == normalized_key,
    )
    if platforms:
        stmt = stmt.where(TopicRadarItem.platform.in_(list(platforms)))
    if locale:
        stmt = stmt.where(TopicRadarItem.locale == locale)
    elif country_code:
        stmt = stmt.where(TopicRadarItem.country_code == country_code)
    result = await session.execute(stmt)
    return list(result.scalars().all())


def _error_receipt(
    index: int,
    action: str,
    hashtag: str,
    error_code: str,
    message: str,
) -> dict[str, Any]:
    return {
        "index": index,
        "ok": False,
        "action": action,
        "hashtag": hashtag,
        "error_code": error_code,
        "message": message,
        "item_ids": [],
    }


async def _handle_add(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    mut: Mapping[str, Any],
    *,
    index: int,
    compact_tag: str,
    normalized_key: str,
    requested_by: str,
    source_channel: str,
    idempotency_key: str | None,
    applied_at: str,
) -> dict[str, Any]:
    raw_scene = _nfc(mut.get("scene_tag"))
    scene_tag: str | None = None
    if raw_scene:
        scene_tag = normalize_scene_tag(raw_scene)
        if scene_tag is None:
            return _error_receipt(
                index, "add", compact_tag, "invalid_scene_tag", f"无法识别场景标签: {raw_scene}"
            )

    product_line, line_err = _validate_product_line(
        _nfc(mut.get("product_line")), scene_tag=scene_tag, required=True
    )
    if line_err is not None or product_line is None:
        return _error_receipt(
            index, "add", compact_tag, "invalid_product_line", line_err or "品线非法"
        )

    country, locale, loc_err = _resolve_country_and_locale(mut, default_country="FR")
    if loc_err is not None or country is None or locale is None:
        return _error_receipt(
            index, "add", compact_tag, "invalid_locale", loc_err or "国家或语种非法"
        )

    platforms, plat_err = _resolve_platforms(mut, allow_default=True)
    if plat_err is not None or not platforms:
        return _error_receipt(index, "add", compact_tag, "invalid_platform", plat_err or "平台非法")

    raw_priority = _nfc(mut.get("usage_priority") or mut.get("priority"))
    if raw_priority and raw_priority not in USAGE_PRIORITIES:
        return _error_receipt(
            index, "add", compact_tag, "invalid_usage_priority", f"非法优先级: {raw_priority}"
        )
    default_priority = (
        "P1重点推荐"
        if scene_tag == "Working Moms" or product_line.endswith("(P0)")
        else "P2灵活选用"
    )
    usage_priority = raw_priority or default_priority

    raw_increment = _nfc(mut.get("increment_source"))
    if raw_increment and raw_increment in INCREMENT_SOURCES_V5:
        increment_source = raw_increment
    elif country not in {"FR", "Global"}:
        increment_source = "欧站小语种变体"
    else:
        increment_source = "业务原表存量验证"

    sub_cat = _nfc(mut.get("sub_category")) or None
    source_kw = _nfc(mut.get("source_search_keyword")) or compact_tag
    meaning_zh = _nfc(mut.get("meaning_zh")) or None
    owner_name = _nfc(mut.get("owner_name")) or requested_by
    context_text = f"{compact_tag} {source_kw} {sub_cat or ''} {_nfc(mut.get('context'))}"
    related_lines = (
        infer_working_moms_related_product_lines(context_text)
        if scene_tag == "Working Moms"
        else []
    )
    touched_ids: list[str] = []
    for platform in platforms:
        stmt = select(TopicRadarItem).where(
            TopicRadarItem.workspace_id == workspace_id,
            TopicRadarItem.platform == platform,
            TopicRadarItem.locale == locale,
            TopicRadarItem.normalized_key == normalized_key,
        )
        existing = (await session.execute(stmt)).scalar_one_or_none()
        caliber = platform_default_stat_caliber(platform)
        extra_metrics: dict[str, Any] = {
            "local_validation_status": "群机器人已录入",
            "increment_source": increment_source,
        }
        if related_lines:
            extra_metrics["related_product_lines"] = related_lines

        if existing is None:
            item = TopicRadarItem(
                workspace_id=workspace_id,
                profile_id=None,
                platform=platform,
                locale=locale,
                category_line="mother_baby",
                word_type="audience" if scene_tag == "Working Moms" else "product",
                keyword=compact_tag,
                normalized_key=normalized_key,
                seed_keyword=compact_tag,
                source_type=SOURCE_TYPE_DIRECT_INPUT,
                status="candidate",
                auto_update_enabled=False,
                primary_volume=0,
                primary_unit=caliber,
                secondary_volume=0,
                secondary_unit="aux",
                heat_score=0.0,
                heat_delta=None,
                raw_metrics={},
                collection_revision=0,
                query_max_results=8,
                top_n=20,
                product_line=product_line,
                sub_scenario=sub_cat,
                meaning_zh=meaning_zh,
                heat_trend="待观察",
                country_code=country,
                stat_caliber=caliber,
                tag_type="人群标签" if scene_tag == "Working Moms" else "产品词",
                applicable_categories=[sub_cat] if sub_cat else [],
                target_audiences=["职场妈妈"] if scene_tag == "Working Moms" else [],
                relevance_level="高" if scene_tag == "Working Moms" else "中",
                usage_priority=usage_priority,
                marketing_channels=[],
                owner_name=owner_name,
                data_origin=DATA_ORIGIN_MANUAL_IMPORT,
                sample_posts=[],
                scene_tag=scene_tag,
                discovery_track=(
                    "cross_market_variant" if country not in {"FR", "Global"} else "business_seed"
                ),
                source_search_keyword=source_kw,
                source_video_count=0,
                needs_market_variant=(country != "FR"),
            )
            session.add(item)
            await session.flush()
            target = item
            msg = "已新增候选词"
        else:
            target = existing
            target.keyword = compact_tag
            target.product_line = product_line
            if sub_cat:
                target.sub_scenario = sub_cat
            if scene_tag:
                target.scene_tag = scene_tag
            if raw_priority:
                target.usage_priority = usage_priority
            if meaning_zh:
                target.meaning_zh = meaning_zh
            if _nfc(mut.get("source_search_keyword")):
                target.source_search_keyword = source_kw
            msg = "已更新候选词"

        _append_audit_entry(
            target,
            action="add",
            requested_by=requested_by,
            source_channel=source_channel,
            idempotency_key=idempotency_key,
            applied_at=applied_at,
            index=index,
            message=msg,
            extra_metrics=extra_metrics,
        )
        await session.flush()
        touched_ids.append(str(target.id))

    return {
        "index": index,
        "ok": True,
        "action": "add",
        "hashtag": compact_tag,
        "item_ids": touched_ids,
        "applied_at": applied_at,
        "message": f"已录入/更新 {len(touched_ids)} 条记录",
    }


async def _handle_existing_mutation(
    session: AsyncSession,
    workspace_id: uuid.UUID,
    action: str,
    mut: Mapping[str, Any],
    *,
    index: int,
    compact_tag: str,
    normalized_key: str,
    requested_by: str,
    source_channel: str,
    idempotency_key: str | None,
    applied_at: str,
) -> dict[str, Any]:
    raw_country = _nfc(mut.get("country_code"))
    raw_locale = _nfc(mut.get("locale"))
    country_filter: str | None = None
    locale_filter: str | None = None
    if raw_country or raw_locale:
        country_filter, locale_filter, loc_err = _resolve_country_and_locale(mut)
        if loc_err is not None:
            return _error_receipt(index, action, compact_tag, "invalid_locale", loc_err)
        if not raw_locale:
            locale_filter = None

    platforms, plat_err = _resolve_platforms(mut, allow_default=False)
    if plat_err is not None or platforms is None:
        return _error_receipt(
            index, action, compact_tag, "invalid_platform", plat_err or "平台非法"
        )

    new_priority = _nfc(mut.get("usage_priority") or mut.get("priority"))
    if action == "update_priority":
        if new_priority not in USAGE_PRIORITIES:
            return _error_receipt(
                index, action, compact_tag, "invalid_usage_priority", f"非法优先级: {new_priority}"
            )
    elif (
        action == "approve_local_variant"
        and new_priority
        and new_priority not in USAGE_PRIORITIES
    ):
        return _error_receipt(
            index, action, compact_tag, "invalid_usage_priority", f"非法优先级: {new_priority}"
        )

    resolved_scene: str | None = None
    if action == "assign_scene_tag":
        raw_scene = _nfc(mut.get("scene_tag"))
        resolved_scene = normalize_scene_tag(raw_scene) if raw_scene else None
        if resolved_scene is None:
            return _error_receipt(
                index, action, compact_tag, "invalid_scene_tag", f"无法识别场景标签: {raw_scene}"
            )

    validated_line: str | None = None
    if _nfc(mut.get("product_line")):
        validated_line, line_err = _validate_product_line(
            _nfc(mut.get("product_line")),
            scene_tag=resolved_scene or normalize_scene_tag(_nfc(mut.get("scene_tag"))),
            required=False,
        )
        if line_err is not None:
            return _error_receipt(index, action, compact_tag, "invalid_product_line", line_err)

    targets = await _find_target_items(
        session,
        workspace_id,
        normalized_key,
        platforms=platforms,
        country_code=country_filter,
        locale=locale_filter,
    )
    if not targets:
        return _error_receipt(
            index, action, compact_tag, "item_not_found", f"未找到匹配词条: {compact_tag}"
        )

    touched_ids: list[str] = []
    for item in targets:
        extra_metrics: dict[str, Any] = {}
        if validated_line:
            item.product_line = validated_line
        if action == "update_priority":
            item.usage_priority = new_priority
            msg = f"优先级已更新为 {new_priority}"
        elif action == "approve_local_variant":
            item.status = "monitored"
            item.needs_market_variant = False
            if new_priority:
                item.usage_priority = new_priority
            extra_metrics["local_validation_status"] = "当地业务方已校验转正"
            msg = "当地业务方已校验转正"
        elif action == "exclude":
            item.status = "archived"
            item.auto_update_enabled = False
            item.next_scheduled_at = None
            item.usage_priority = "不建议使用"
            extra_metrics["local_validation_status"] = "业务方群机器人已排除"
            if _nfc(mut.get("reason")):
                extra_metrics["bot_exclude_reason"] = _nfc(mut.get("reason"))
            msg = "业务方群机器人已排除归档"
        else:  # assign_scene_tag
            item.scene_tag = resolved_scene
            if resolved_scene == "Working Moms":
                ctx = (
                    f"{compact_tag} {item.source_search_keyword or ''} "
                    f"{item.sub_scenario or ''} {_nfc(mut.get('context'))}"
                )
                extra_metrics["related_product_lines"] = (
                    infer_working_moms_related_product_lines(ctx)
                )
            msg = f"场景标签已设为 {resolved_scene}"

        _append_audit_entry(
            item,
            action=action,
            requested_by=requested_by,
            source_channel=source_channel,
            idempotency_key=idempotency_key,
            applied_at=applied_at,
            index=index,
            message=msg,
            extra_metrics=extra_metrics,
        )
        touched_ids.append(str(item.id))

    await session.flush()
    return {
        "index": index,
        "ok": True,
        "action": action,
        "hashtag": compact_tag,
        "item_ids": touched_ids,
        "applied_at": applied_at,
        "message": f"已更新 {len(touched_ids)} 条记录",
    }


async def apply_feishu_bot_mutations(
    session: AsyncSession,
    workspace: Workspace,
    mutations: Sequence[Mapping[str, Any]],
    *,
    idempotency_key: str | None = None,
    requested_by: str = "feishu_bot",
    source_channel: str = "feishu_bot",
    now: datetime | None = None,
) -> dict[str, Any]:
    """执行飞书群机器人批量指令并返回逐条回执与幂等状态。"""
    clean_key = _nfc(idempotency_key) or None
    if clean_key is not None:
        replayed = await _find_replayed_response(
            session,
            workspace.id,
            clean_key,
            requested_by=requested_by,
            source_channel=source_channel,
        )
        if replayed is not None:
            return replayed

    ts = now if now is not None else datetime.now(UTC)
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=UTC)
    applied_at = ts.astimezone(UTC).isoformat()

    receipts: list[dict[str, Any]] = []
    succeeded = 0
    failed = 0

    for idx, mut in enumerate(mutations):
        action = _nfc(mut.get("action")).lower()
        raw_tag = _nfc(mut.get("hashtag"))
        if action not in SUPPORTED_BOT_ACTIONS:
            receipts.append(
                _error_receipt(
                    idx, action, raw_tag, "unsupported_action", f"不支持的动作: {action}"
                )
            )
            failed += 1
            continue

        if not is_compact_hashtag(raw_tag):
            receipts.append(
                _error_receipt(
                    idx,
                    action,
                    raw_tag,
                    "invalid_compact_hashtag",
                    "Hashtag 必须以单个 # 开头、不含空格且长度不少于 2",
                )
            )
            failed += 1
            continue

        compact_tag = unicodedata.normalize("NFC", raw_tag).strip()
        normalized_key = normalize_topic_key(compact_tag)

        if action == "add":
            receipt = await _handle_add(
                session,
                workspace.id,
                mut,
                index=idx,
                compact_tag=compact_tag,
                normalized_key=normalized_key,
                requested_by=requested_by,
                source_channel=source_channel,
                idempotency_key=clean_key,
                applied_at=applied_at,
            )
        else:
            receipt = await _handle_existing_mutation(
                session,
                workspace.id,
                action,
                mut,
                index=idx,
                compact_tag=compact_tag,
                normalized_key=normalized_key,
                requested_by=requested_by,
                source_channel=source_channel,
                idempotency_key=clean_key,
                applied_at=applied_at,
            )

        receipts.append(receipt)
        if receipt["ok"]:
            succeeded += 1
        else:
            failed += 1

    if succeeded > 0:
        await session.commit()

    response = {
        "idempotency_key": clean_key,
        "requested_by": requested_by,
        "source_channel": source_channel,
        "deduped": False,
        "total": len(mutations),
        "succeeded": succeeded,
        "failed": failed,
        "receipts": receipts,
    }
    if clean_key is not None:
        _cache_put((str(workspace.id), clean_key), response)
    return response


__all__ = [
    "SUPPORTED_BOT_ACTIONS",
    "apply_feishu_bot_mutations",
    "clear_bot_idempotency_cache",
]
