"""起势观星台数据源与能力边界实时内省服务。

只读内省 COLLECTOR_REGISTRY、outbound_policy 四分区、Settings 运行时门禁、
social_api 官方直连 Transport 开关与本地冻结快照体积；不发起任何外网采集，
绝不返回任何密钥、令牌或环境变量原值。
"""

from __future__ import annotations

import json
import logging
import os
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import SecretStr

from data_intelligence_hub.collectors.outbound_policy import (
    ExecutionKind,
    canonical_host,
    execution_kind,
)
from data_intelligence_hub.collectors.registry import COLLECTOR_REGISTRY
from data_intelligence_hub.collectors.tikhub_social import TIKHUB_ENDPOINT_MAP
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.platform_packages.status import GROUP_REQUIREMENTS
from data_intelligence_hub.services.live_quota_ledger import (
    build_phase2_live_engines_sync,
)
from data_intelligence_hub.services.trend_workbench_boundary import (
    DataMode,
    build_evidence_boundary,
)
from data_intelligence_hub.social_api.reddit.official_transport import (
    AsyncPrawTransportFactory,
)
from data_intelligence_hub.social_api.youtube.official_transport import (
    GoogleYouTubeTransportFactory,
)

logger = logging.getLogger(__name__)

SOURCES_EXPORT_FILENAME = "trend-workbench-sources-registry.json"
SOURCES_EXPORT_SCHEMA_VERSION = "trend_workbench_sources_registry_v1"

NetworkMode = Literal["offline", "restricted"]
FIVE_STATES: tuple[str, ...] = (
    "live",
    "pending_quota",
    "limited",
    "broken",
    "not_built",
)

_PARTITION_NAMES: dict[ExecutionKind, str] = {
    "offline": "OFFLINE_COLLECTORS",
    "provider_api": "PROVIDER_API_COLLECTORS",
    "guarded_http": "GUARDED_HTTP_COLLECTORS",
    "unsupported": "UNSUPPORTED_COLLECTORS",
}

_SERP_COLLECTORS: frozenset[str] = frozenset(
    {"baidu_search", "bing_search", "duckduckgo_search"}
)

_EXPLICIT_ENV_GROUPS: dict[str, tuple[tuple[str, ...], ...]] = {
    "browser_use_task": (("BROWSER_USE_BRIDGE_URL",),),
    "playwright_browser": (("OBSCURA_CDP_URL",),),
}

_PREFIX_ENV_GROUPS: tuple[tuple[str, tuple[tuple[str, ...], ...]], ...] = (
    ("spiderfoot_", (("SPIDERFOOT_BASE_URL",),)),
    ("robin_", (("TOR_PROXY_URL",),)),
)

_OFFLINE_POLICY_REASON = "collection_policy_denied: 当前执行环境为离线模式"
_MISSING_GRANT_REASON = "缺少唯一的服务端域名批准配置"
_INVALID_GRANT_REASON = "服务端域名批准无效或已过期"
_REDDIT_INTROSPECTION_USER_AGENT = "DataIntelligenceHub-TrendWorkbench/1.0"


def _normalize_now(now: datetime | None) -> datetime:
    resolved = now or datetime.now(UTC)
    if resolved.tzinfo is None:
        return resolved.replace(tzinfo=UTC)
    return resolved.astimezone(UTC)


def _read_json_dict(path: Path) -> dict[str, Any] | None:
    if not path.is_file():
        return None
    try:
        raw: object = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        logger.warning("Failed to read JSON artifact %s: %s", path, exc)
        return None
    if not isinstance(raw, dict):
        return None
    return {str(key): value for key, value in raw.items()}


def _as_int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return None


def _as_float(value: object) -> float | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    return None


def _secret_is_configured(secret: SecretStr | None) -> bool:
    if secret is None:
        return False
    return bool(secret.get_secret_value().strip())


def _env_var_configured(
    name: str,
    settings: Settings,
    env: Mapping[str, str],
) -> bool:
    if bool(env.get(name, "").strip()):
        return True
    if name == "APIFY_API_TOKEN":
        return _secret_is_configured(settings.apify_api_token)
    return False


def _collector_required_env_groups(collector_id: str) -> tuple[tuple[str, ...], ...]:
    explicit = _EXPLICIT_ENV_GROUPS.get(collector_id)
    if explicit is not None:
        return explicit
    for prefix, groups in _PREFIX_ENV_GROUPS:
        if collector_id.startswith(prefix):
            return groups
    if collector_id in _SERP_COLLECTORS:
        return GROUP_REQUIREMENTS.get("serp", ())
    direct = GROUP_REQUIREMENTS.get(collector_id)
    if direct is not None:
        return direct
    for group_key in sorted(GROUP_REQUIREMENTS, key=len, reverse=True):
        if collector_id.startswith(f"{group_key}_"):
            return GROUP_REQUIREMENTS[group_key]
    return ()


def _flatten_env_groups(groups: tuple[tuple[str, ...], ...]) -> list[str]:
    seen: set[str] = set()
    names: list[str] = []
    for group in groups:
        for name in group:
            if name not in seen:
                seen.add(name)
                names.append(name)
    return names


def _missing_env_vars(
    groups: tuple[tuple[str, ...], ...],
    settings: Settings,
    env: Mapping[str, str],
) -> list[str]:
    missing: list[str] = []
    seen: set[str] = set()
    for group in groups:
        if any(_env_var_configured(name, settings, env) for name in group):
            continue
        for name in group:
            if name not in seen:
                seen.add(name)
                missing.append(name)
    return missing


def _http_grant_status(
    collector_type: str,
    grants: Sequence[Mapping[str, Any]],
    now: datetime,
) -> tuple[bool, str | None]:
    matches = [grant for grant in grants if grant.get("collector_type") == collector_type]
    if len(matches) != 1:
        return False, _MISSING_GRANT_REASON
    raw = matches[0]
    try:
        hosts_value = raw.get("hosts")
        if not isinstance(hosts_value, list) or not 1 <= len(hosts_value) <= 5:
            raise ValueError
        if not all(isinstance(host, str) for host in hosts_value):
            raise ValueError
        hosts = frozenset(canonical_host(host) for host in hosts_value)
        expires_raw = raw.get("expires_at")
        if not isinstance(expires_raw, str):
            raise ValueError
        expires_at = datetime.fromisoformat(expires_raw.replace("Z", "+00:00"))
        max_requests = raw.get("max_requests", 50)
        max_domains = raw.get("max_domains", 5)
        timeout_seconds = raw.get("timeout_seconds", 60)
        if type(max_requests) is not int or not 1 <= max_requests <= 50:
            raise ValueError
        if (
            type(max_domains) is not int
            or not 1 <= max_domains <= 5
            or len(hosts) > max_domains
        ):
            raise ValueError
        if type(timeout_seconds) not in (int, float) or not 0 < timeout_seconds <= 60:
            raise ValueError
        if expires_at.tzinfo is None or expires_at <= now:
            raise ValueError
    except (AttributeError, TypeError, ValueError):
        return False, _INVALID_GRANT_REASON
    return True, None


def _build_collector_entry(
    collector_id: str,
    *,
    kind: ExecutionKind,
    network_mode: NetworkMode,
    settings: Settings,
    env: Mapping[str, str],
    now: datetime,
) -> dict[str, Any]:
    policy_partition = _PARTITION_NAMES[kind]
    if kind == "guarded_http":
        grant_ok, grant_reason = _http_grant_status(
            collector_id, settings.collection_http_grants, now
        )
        required_env_vars = ["COLLECTION_HTTP_GRANTS"]
        is_configured = grant_ok
        env_var_statuses = [
            {"name": "COLLECTION_HTTP_GRANTS", "is_configured": grant_ok}
        ]
        missing_env_vars = [] if grant_ok else ["COLLECTION_HTTP_GRANTS"]
        if network_mode == "offline":
            execution_allowed = False
            blocked_reason: str | None = _OFFLINE_POLICY_REASON
        elif not grant_ok:
            execution_allowed = False
            blocked_reason = (
                f"collection_policy_denied: {grant_reason or _MISSING_GRANT_REASON}"
            )
        else:
            execution_allowed = True
            blocked_reason = None
    else:
        groups = _collector_required_env_groups(collector_id)
        required_env_vars = _flatten_env_groups(groups)
        env_var_statuses = [
            {
                "name": name,
                "is_configured": _env_var_configured(name, settings, env),
            }
            for name in required_env_vars
        ]
        missing_env_vars = _missing_env_vars(groups, settings, env)
        is_configured = len(missing_env_vars) == 0
        if kind == "offline":
            execution_allowed = True
            blocked_reason = None
        elif kind == "unsupported":
            execution_allowed = False
            blocked_reason = (
                f"collection_policy_denied: {collector_id} 未具备受控出口，禁止执行"
            )
        else:
            execution_allowed = network_mode == "restricted"
            blocked_reason = None if execution_allowed else _OFFLINE_POLICY_REASON
    return {
        "kind": "collector",
        "collector_id": collector_id,
        "partition": kind,
        "policy_partition": policy_partition,
        "required_env_vars": required_env_vars,
        "is_configured": is_configured,
        "env_var_statuses": env_var_statuses,
        "missing_env_vars": missing_env_vars,
        "blocked_reason": blocked_reason,
        "execution_allowed": execution_allowed,
        "source": "COLLECTOR_REGISTRY",
    }


def _build_official_api_status() -> dict[str, Any]:
    youtube_factory = GoogleYouTubeTransportFactory()
    reddit_factory = AsyncPrawTransportFactory(
        user_agent=_REDDIT_INTROSPECTION_USER_AGENT
    )
    youtube_enabled = bool(youtube_factory.live_client_enabled)
    reddit_enabled = bool(reddit_factory.live_client_enabled)
    return {
        "youtube_live_enabled": youtube_enabled,
        "reddit_live_enabled": reddit_enabled,
        "structurally_disabled": (not youtube_enabled) and (not reddit_enabled),
        "youtube_block_reason": (
            "youtube_live_execution_disabled"
            if not youtube_enabled
            else "youtube_live_execution_enabled"
        ),
        "reddit_block_reason": (
            "reddit_live_execution_disabled"
            if not reddit_enabled
            else "reddit_live_execution_enabled"
        ),
    }


def _build_voc_snapshot(settings: Settings) -> dict[str, Any]:
    voc_dir = settings.resolved_voc_artifacts_dir
    corpus = _read_json_dict(voc_dir / "corpus-summary.json")
    metric = _read_json_dict(voc_dir / "metric-summary.json")
    manifest = _read_json_dict(voc_dir / "delivery-manifest.json")
    ready = voc_dir.is_dir() and corpus is not None and metric is not None

    deduplicated_records: int | None = None
    raw_objects: int | None = None
    frame_memberships: int | None = None
    metric_rows: int | None = None
    g7_status: str | None = None
    run_id: str | None = None
    window = "VOC 冻结产物缺失"

    if ready and corpus is not None and metric is not None:
        deduplicated_records = _as_int(corpus.get("canonical_records"))
        raw_objects = _as_int(corpus.get("raw_objects"))
        frame_memberships = _as_int(corpus.get("frame_memberships"))
        g7_raw = metric.get("g7_status")
        if isinstance(g7_raw, str) and g7_raw.strip():
            g7_status = g7_raw.strip()
        metric_rows_raw = metric.get("metric_rows")
        if isinstance(metric_rows_raw, list):
            metric_rows = len(metric_rows_raw)
        else:
            metric_rows = _as_int(metric_rows_raw)
        manifest_run_id = manifest.get("run_id") if manifest is not None else None
        if isinstance(manifest_run_id, str) and manifest_run_id.strip():
            run_id = manifest_run_id.strip()
        else:
            run_id = voc_dir.name
        metric_rows_label = str(metric_rows) if metric_rows is not None else "missing"
        window = (
            f"VOC 冻结快照 {run_id}（g7_status={g7_status or 'missing'}，"
            f"metric_rows={metric_rows_label}）"
        )

    methodology_gate = f"g7_status={g7_status}" if (ready and g7_status) else "missing"
    return {
        "volume_id": "voc_artifacts",
        "title": "VOC 评论原声冻结管线",
        "path": str(voc_dir),
        "ready": ready,
        "methodology_gate": methodology_gate,
        "source_state": "limited" if ready else "not_built",
        "deduplicated_records": deduplicated_records,
        "raw_objects": raw_objects,
        "frame_memberships": frame_memberships,
        "metric_rows": metric_rows,
        "g7_status": g7_status,
        "run_id": run_id,
        "window": window,
    }


def _extract_comments_total(
    manifest: dict[str, Any] | None,
    comments_data: dict[str, Any] | None,
) -> int | None:
    if manifest is not None:
        data_scope = manifest.get("data_scope")
        if isinstance(data_scope, dict):
            source = data_scope.get("source")
            if isinstance(source, dict):
                tables = source.get("tables")
                if isinstance(tables, list):
                    for table in tables:
                        if isinstance(table, dict) and table.get("name") == "si_tiktok_comment":
                            rows = _as_int(table.get("rows"))
                            if rows is not None:
                                return rows
    if comments_data is not None:
        meta = comments_data.get("meta")
        if isinstance(meta, dict):
            corpus = meta.get("corpus")
            if isinstance(corpus, dict):
                return _as_int(corpus.get("comments"))
    return None


def _extract_viral_window(
    manifest: dict[str, Any] | None,
    viral_dir: Path,
) -> str:
    if manifest is not None:
        data_scope = manifest.get("data_scope")
        if isinstance(data_scope, dict):
            label = data_scope.get("window_label")
            end = data_scope.get("window_end")
            label_text = label.strip() if isinstance(label, str) and label.strip() else None
            end_text = end.strip() if isinstance(end, str) and end.strip() else None
            if label_text and end_text:
                return f"{label_text}（截至 {end_text}）"
            if label_text:
                return label_text
            if end_text:
                return f"截至 {end_text}"
    return viral_dir.name or "本地归档快照"


def _build_viral_snapshot(settings: Settings) -> dict[str, Any]:
    viral_dir = settings.resolved_insight_viral_dir
    report_dir = settings.resolved_insight_reports_dir
    replicability = _read_json_dict(viral_dir / "replicability.json")
    mech_clusters = _read_json_dict(viral_dir / "mech-clusters.json")
    manifest = _read_json_dict(report_dir / "manifest.json")
    comments_data = _read_json_dict(viral_dir / "comments.json")
    ready = (
        viral_dir.is_dir() and replicability is not None and mech_clusters is not None
    )

    videos_count: int | None = None
    comments_total: int | None = None
    source_status: str | None = None
    seasonality_skew_pct: float | None = None
    window = "TikTok 母婴爆款机制归档包缺失"

    if ready and replicability is not None and mech_clusters is not None:
        meta = replicability.get("meta")
        videos_count = _as_int(meta.get("n")) if isinstance(meta, dict) else None
        if videos_count is None:
            videos_list = replicability.get("videos")
            if isinstance(videos_list, list):
                videos_count = len(videos_list)
        seasonality = mech_clusters.get("seasonality")
        share = (
            _as_float(seasonality.get("share")) if isinstance(seasonality, dict) else None
        )
        if share is not None:
            seasonality_skew_pct = round(share * 100.0, 1)
        if manifest is not None:
            raw_status = manifest.get("source_status")
            if isinstance(raw_status, str) and raw_status.strip():
                source_status = raw_status.strip()
        comments_total = _extract_comments_total(manifest, comments_data)
        window = _extract_viral_window(manifest, viral_dir)

    methodology_gate = (
        source_status if (ready and source_status) else "missing"
    )
    return {
        "volume_id": "insight_viral",
        "title": "TikTok 母婴爆款机制归档包",
        "path": str(viral_dir),
        "ready": ready,
        "methodology_gate": methodology_gate,
        "source_state": "limited" if ready else "not_built",
        "videos_count": videos_count,
        "comments_total": comments_total,
        "source_status": source_status,
        "seasonality_skew_pct": seasonality_skew_pct,
        "window": window,
    }


def _build_snapshot_audit_entry(
    *,
    collector_id: str,
    volume_env: str,
    ready: bool,
    missing_reason: str,
) -> dict[str, Any]:
    return {
        "kind": "snapshot_package",
        "collector_id": collector_id,
        "partition": "snapshot_archive",
        "policy_partition": "SNAPSHOT_ARCHIVE",
        "required_env_vars": [volume_env],
        "is_configured": ready,
        "env_var_statuses": [{"name": volume_env, "is_configured": ready}],
        "missing_env_vars": [] if ready else [volume_env],
        "blocked_reason": None if ready else missing_reason,
        "execution_allowed": ready,
        "source": "SNAPSHOT_ARCHIVE",
    }


def _state_breakdown(state: str, count: int) -> dict[str, int]:
    return {name: (count if name == state else 0) for name in FIVE_STATES}


def _voc_volume_summary(voc: dict[str, Any]) -> dict[str, Any]:
    return {
        "volume_id": voc["volume_id"],
        "title": voc["title"],
        "path": voc["path"],
        "ready": voc["ready"],
        "methodology_gate": voc["methodology_gate"],
        "source_state": voc["source_state"],
        "deduplicated_records": voc["deduplicated_records"],
        "metric_rows": voc["metric_rows"],
    }


def _viral_volume_summary(viral: dict[str, Any]) -> dict[str, Any]:
    return {
        "volume_id": viral["volume_id"],
        "title": viral["title"],
        "path": viral["path"],
        "ready": viral["ready"],
        "methodology_gate": viral["methodology_gate"],
        "source_state": viral["source_state"],
        "videos_count": viral["videos_count"],
        "seasonality_skew_pct": viral["seasonality_skew_pct"],
    }


def _group_offline(
    entries: list[dict[str, Any]],
    total_collectors: int,
) -> dict[str, Any]:
    count = len(entries)
    return {
        "group_id": "europe_topic_radar_offline",
        "title": "欧洲话题雷达三平台搜索与手工离线包",
        "policy_partition": "OFFLINE_COLLECTORS",
        "internal_state": "limited",
        "external_state": "受限可用",
        "state_breakdown": _state_breakdown("limited", count),
        "sample_freshness_label": f"离线确定性夹具 · 当前可用 {count}/{total_collectors}",
        "text": (
            f"离线确定性采集包包含 {count} 个注册采集器"
            "（manual_json、instagram_topic_search、youtube_topic_search、tiktok_topic_search），"
            "仅依赖本地夹具与人工导入，作为零外网安全基线运行。"
        ),
        "what_we_see": (
            "可看到手工 JSON 导入与 Instagram、YouTube、TikTok 欧洲话题离线搜索共 "
            f"{count} 个确定性采集器，均不发起外网请求。"
        ),
        "what_we_cannot_see": (
            "无法获取实网实时热度、播放量或最新评论；离线夹具不代表全量样本真实趋势。"
        ),
        "unlock_requirement": (
            "离线模式无需额外凭据即可执行；若需实网数据须切换 restricted 模式并配置第三方 API "
            "凭据。"
        ),
        "collectors": entries,
        "collector_count": count,
    }


def _group_tikhub(
    entries: list[dict[str, Any]],
    *,
    network_mode: NetworkMode,
    endpoint_mapping_count: int,
    key_configured: bool,
) -> dict[str, Any]:
    live = network_mode == "restricted" and key_configured
    internal_state = "live" if live else "pending_quota"
    external_state = "实网可用" if live else "受限可用"
    key_status = "已配置" if key_configured else "未配置"
    readiness = "实网就绪" if live else "等待 restricted 模式与 TIKHUB_API_KEY"
    return {
        "group_id": "tikhub_social_pack",
        "title": "TikHub 社媒多平台聚合包",
        "policy_partition": "PROVIDER_API_COLLECTORS",
        "internal_state": internal_state,
        "external_state": external_state,
        "state_breakdown": _state_breakdown(internal_state, len(entries)),
        "endpoint_mapping_count": endpoint_mapping_count,
        "key_configured": key_configured,
        "sample_freshness_label": f"{endpoint_mapping_count} 个端点映射 · {readiness}",
        "text": (
            f"TikHub 社媒聚合包暴露 {endpoint_mapping_count} 个端点映射，"
            f"TIKHUB_API_KEY 配置状态为{key_status}，当前网络模式为 {network_mode}；"
            "本包不替代官方直连 API。"
        ),
        "what_we_see": (
            f"可看到 TikHub 社媒采集器的 {endpoint_mapping_count} 个端点映射与凭据布尔状态，"
            "覆盖 TikTok、Instagram、YouTube、Reddit 等社媒聚合路径。"
        ),
        "what_we_cannot_see": (
            "无法在离线模式或未配置 TIKHUB_API_KEY 时调用上游，"
            "也无法保证上游实时配额、限流或返回条数。"
        ),
        "unlock_requirement": (
            "配置环境变量 TIKHUB_API_KEY 并将 COLLECTION_NETWORK_MODE 设为 restricted。"
        ),
        "collectors": entries,
        "collector_count": len(entries),
    }


def _group_third_party(
    entries: list[dict[str, Any]],
    *,
    network_mode: NetworkMode,
) -> dict[str, Any]:
    keyed_entries = [entry for entry in entries if entry["required_env_vars"]]
    configured_keyed = sum(1 for entry in keyed_entries if entry["is_configured"])
    all_keyed_configured = configured_keyed == len(keyed_entries)
    live = network_mode == "restricted" and all_keyed_configured
    internal_state = "live" if live else "pending_quota"
    external_state = "实网可用" if live else "受限可用"
    missing_keyed = [
        str(entry["collector_id"])
        for entry in keyed_entries
        if not entry["is_configured"]
    ]
    return {
        "group_id": "third_party_api_pool",
        "title": "Apify / Exa / AnySearch 等第三方 API 采集池",
        "policy_partition": "PROVIDER_API_COLLECTORS",
        "internal_state": internal_state,
        "external_state": external_state,
        "state_breakdown": _state_breakdown(internal_state, len(entries)),
        "keyed_collectors_count": len(keyed_entries),
        "configured_keyed_collectors_count": configured_keyed,
        "missing_keyed_collectors": missing_keyed,
        "sample_freshness_label": (
            f"{len(entries)} 个第三方 API 采集器 · "
            f"凭据型 {configured_keyed}/{len(keyed_entries)} 已配置"
        ),
        "text": (
            f"第三方 API 采集池包含 {len(entries)} 个采集器"
            f"（其中 {len(keyed_entries)} 个需要凭据），"
            f"当前凭据就绪 {configured_keyed}/{len(keyed_entries)}，网络模式为 {network_mode}。"
            "公共包注册表与 Hacker News、GitHub 采集器无需额外环境变量，但同样受网络模式门禁约束。"
        ),
        "what_we_see": (
            "可看到 Apify、Exa、AnySearch 等需要凭据的采集器，以及 npm、PyPI、Crates、RubyGems、"
            "Go、Packagist、NuGet、Pub.dev、GitHub、Hacker News 等公共采集器的注册清单与"
            "凭据布尔状态。"
        ),
        "what_we_cannot_see": (
            "未在实网调用前无法确认第三方余额、限流或返回质量；"
            "离线模式或凭据缺失时不会发起请求。"
        ),
        "unlock_requirement": (
            "将 COLLECTION_NETWORK_MODE 设为 restricted，并配置 APIFY_API_TOKEN、EXA_API_KEY、"
            "ANYSEARCH_API_KEY 等所需环境变量。"
        ),
        "collectors": entries,
        "collector_count": len(entries),
    }


def _group_guarded_http(
    entries: list[dict[str, Any]],
    *,
    network_mode: NetworkMode,
) -> dict[str, Any]:
    granted = sum(1 for entry in entries if entry["is_configured"])
    all_granted = granted == len(entries)
    live = network_mode == "restricted" and all_granted
    internal_state = "live" if live else "pending_quota"
    return {
        "group_id": "guarded_http_pack",
        "title": "受控白名单网页与电商商品页采集包",
        "policy_partition": "GUARDED_HTTP_COLLECTORS",
        "internal_state": internal_state,
        "external_state": "受限可用",
        "state_breakdown": _state_breakdown(internal_state, len(entries)),
        "required_env_vars": ["COLLECTION_HTTP_GRANTS"],
        "granted_collectors_count": granted,
        "sample_freshness_label": (
            f"受控白名单 HTTP · 域名授权 {granted}/{len(entries)} 就绪 · 网络模式 {network_mode}"
        ),
        "text": (
            "受控白名单网页与电商商品页采集包包含 "
            f"{len(entries)} 个采集器（generic_web、public_feed、ecommerce_product_page、"
            f"ecommerce_product_discovery），当前有效域名授权 {granted}/{len(entries)}。"
        ),
        "what_we_see": (
            "可看到受控 HTTP 采集器清单及其 COLLECTION_HTTP_GRANTS 逐采集器授权就绪状态。"
        ),
        "what_we_cannot_see": (
            "未获服务端精确公网域名白名单授权的目标域名一律拒绝放行，"
            "无法绕过预算、超时或过期时间限制。"
        ),
        "unlock_requirement": (
            "配置 COLLECTION_HTTP_GRANTS（包含 collector_type、精确公网 hosts、未来 expires_at "
            "与预算限制），并将 COLLECTION_NETWORK_MODE 设为 restricted。"
        ),
        "collectors": entries,
        "collector_count": len(entries),
    }


def _group_voc_snapshot(
    snapshot: dict[str, Any],
    entries: list[dict[str, Any]],
) -> dict[str, Any]:
    ready = bool(snapshot["ready"])
    dedup = snapshot["deduplicated_records"]
    raw = snapshot["raw_objects"]
    memberships = snapshot["frame_memberships"]
    metric_rows = snapshot["metric_rows"]
    g7_status = snapshot["g7_status"]
    g7_label = g7_status or "missing"
    internal_state = "limited" if ready else "not_built"
    external_state = "受限可用" if ready else "未建设或异常"
    if ready:
        text = (
            f"本地冻结 VOC 快照含 {dedup} 条去重原声（原始对象 {raw} 条、frame 成员关系 "
            f"{memberships} 条），当前 g7_status={g7_label}、正式定量指标行 {metric_rows} 条，"
            "受 G7 门禁阻断定量分析，仅可作描述性查阅。"
        )
        what_we_see = (
            f"可只读看到 {dedup} 条去重原声与 {metric_rows} 条正式定量指标行摘要"
            f"（g7_status={g7_label}）。"
        )
        label = f"冻结快照 · {dedup} 条去重原声 · g7_status={g7_label} · metric_rows={metric_rows}"
    else:
        text = "未检测到本地 VOC 冻结产物，VOC 评论原声冻结管线尚未构建。"
        what_we_see = "未检测到本地 VOC 冻结产物摘要文件，不展示伪造计数。"
        label = "冻结快照缺失 · 未构建"
    package = {
        "package_id": "voc_artifacts",
        "volume_env": "VOC_ARTIFACTS_DIR",
        "path": snapshot["path"],
        "ready": ready,
        "canonical_records": dedup,
        "deduplicated_records": dedup,
        "raw_objects": raw,
        "frame_memberships": memberships,
        "metric_rows": metric_rows,
        "g7_status": g7_status,
        "methodology_gate": snapshot["methodology_gate"],
        "window": snapshot["window"],
    }
    return {
        "group_id": "voc_artifacts_snapshot",
        "title": "VOC 评论原声冻结管线",
        "policy_partition": "SNAPSHOT_ARCHIVE",
        "internal_state": internal_state,
        "external_state": external_state,
        "state_breakdown": _state_breakdown(internal_state, len(entries)),
        "sample_freshness_label": label,
        "text": text,
        "what_we_see": what_we_see,
        "what_we_cannot_see": (
            "看不到未授权定量结论：当 g7_status=BLOCKED 且 metric_rows=0 时，"
            "禁止计算或展示总体情绪占比、NPS/ROI 排名或跨 frame 百分比比较。"
        ),
        "unlock_requirement": (
            "配置 VOC_ARTIFACTS_DIR 指向完整 VOC 冻结产物目录，并完成 G7 双盲第二编码员一致性门禁，"
            "才可解锁正式定量指标行。"
        ),
        "snapshot_package": package,
        "collectors": entries,
        "collector_count": len(entries),
    }


def _group_virals_snapshot(
    snapshot: dict[str, Any],
    entries: list[dict[str, Any]],
) -> dict[str, Any]:
    ready = bool(snapshot["ready"])
    videos_count = snapshot["videos_count"]
    comments_total = snapshot["comments_total"]
    source_status = snapshot["source_status"]
    skew = snapshot["seasonality_skew_pct"]
    internal_state = "limited" if ready else "not_built"
    external_state = "受限可用" if ready else "未建设或异常"
    source_status_label = source_status or "missing"
    if ready:
        skew_text = f"{skew:.1f}%" if skew is not None else "missing"
        comments_text = str(comments_total) if comments_total is not None else "missing"
        text = (
            f"本地冻结 TikTok 母婴爆款机制归档包含 {videos_count} 条视频"
            f"（关联评论 {comments_text} 条），万圣节季节偏态 {skew_text}，"
            f"source_status={source_status_label}；该样本为非随机历史归档，"
            "禁作常态全量分布预测。"
        )
        what_we_see = (
            f"可只读看到 {videos_count} 条视频的机制聚类与可复刻性归档摘要，"
            f"并显式标注 {skew_text} 季节偏态。"
        )
        label = (
            f"冻结归档 · {videos_count} 条视频 · 季节偏态 {skew_text} · "
            f"{source_status_label}"
        )
    else:
        text = "未检测到本地 TikTok 母婴爆款机制归档包，尚未构建。"
        what_we_see = "未检测到本地 TikTok 母婴爆款机制归档包，不展示伪造计数。"
        label = "归档包缺失 · 未构建"
    package = {
        "package_id": "insight_viral",
        "volume_env": "INSIGHT_VIRAL_DIR",
        "path": snapshot["path"],
        "ready": ready,
        "videos_count": videos_count,
        "comments_total": comments_total,
        "source_status": source_status,
        "seasonality_skew_pct": skew,
        "methodology_gate": snapshot["methodology_gate"],
        "window": snapshot["window"],
    }
    return {
        "group_id": "virals_snapshot_archive",
        "title": "TikTok 母婴爆款机制归档包",
        "policy_partition": "SNAPSHOT_ARCHIVE",
        "internal_state": internal_state,
        "external_state": external_state,
        "state_breakdown": _state_breakdown(internal_state, len(entries)),
        "sample_freshness_label": label,
        "text": text,
        "what_we_see": what_we_see,
        "what_we_cannot_see": (
            "不能将该非随机历史归档外推为常态全量分布预测，也无法代表当前全网实时爆款分布。"
        ),
        "unlock_requirement": (
            "配置 INSIGHT_VIRAL_DIR 与 INSIGHT_REPORTS_DIR 指向完整冻结归档目录；"
            "在线洞察重生成能力尚未接入。"
        ),
        "snapshot_package": package,
        "collectors": entries,
        "collector_count": len(entries),
    }


def _group_unsupported(
    entries: list[dict[str, Any]],
    official_api_status: dict[str, Any],
) -> dict[str, Any]:
    count = len(entries)
    yt_enabled = bool(official_api_status["youtube_live_enabled"])
    rd_enabled = bool(official_api_status["reddit_live_enabled"])
    yt_reason = str(official_api_status["youtube_block_reason"])
    rd_reason = str(official_api_status["reddit_block_reason"])
    official_apis = [
        {
            "id": "youtube_official_api",
            "api_id": "youtube_official_api",
            "name": "YouTube Data API 官方直连",
            "platform": "youtube",
            "transport_factory": "GoogleYouTubeTransportFactory",
            "transport_enabled": yt_enabled,
            "state": "live" if yt_enabled else "not_built",
            "external_state": "实网可用" if yt_enabled else "未建设或异常",
            "block_reason": yt_reason,
        },
        {
            "id": "reddit_official_api",
            "api_id": "reddit_official_api",
            "name": "Reddit 官方直连 API",
            "platform": "reddit",
            "transport_factory": "AsyncPrawTransportFactory",
            "transport_enabled": rd_enabled,
            "state": "live" if rd_enabled else "not_built",
            "external_state": "实网可用" if rd_enabled else "未建设或异常",
            "block_reason": rd_reason,
        },
    ]
    yt_label = "启用" if yt_enabled else "禁用"
    rd_label = "启用" if rd_enabled else "禁用"
    return {
        "group_id": "official_api_and_blocked_pool",
        "title": "YouTube / Reddit 官方直连 API 与策略封锁采集器池",
        "policy_partition": "UNSUPPORTED_COLLECTORS",
        "policy_partition_label": "UNSUPPORTED / DISABLED",
        "internal_state": "broken",
        "official_direct_state": "not_built" if not (yt_enabled or rd_enabled) else "live",
        "external_state": "未建设或异常",
        "state_breakdown": _state_breakdown("broken", count),
        "official_direct_apis": official_apis,
        "sample_freshness_label": (
            f"策略封锁 {count} 个采集器 · 官方直连结构性禁用"
            f"（YouTube {yt_label} / Reddit {rd_label}）"
        ),
        "text": (
            f"受控出口策略封锁 {count} 个未具备受控出口的采集器，"
            f"YouTube 官方直连 Transport live_client_enabled={yt_enabled}（{yt_reason}），"
            f"Reddit 官方直连 Transport live_client_enabled={rd_enabled}（{rd_reason}）。"
        ),
        "what_we_see": (
            f"可看到 {count} 个策略封锁采集器的凭据变量名与封锁原因，"
            "以及 YouTube、Reddit 官方直连 Transport 的实时布尔状态。"
        ),
        "what_we_cannot_see": (
            "无法通过请求参数解锁封锁采集器；官方直连流式配额未实测且结构性禁用，不虚报配额数字。"
        ),
        "unlock_requirement": (
            "需由平台侧升级受控出口策略或实现受管官方直连执行器；当前不提供请求级解禁开关。"
        ),
        "collectors": entries,
        "collector_count": count,
    }


def _build_runtime_gate(
    *,
    network_mode: NetworkMode,
    settings: Settings,
    total_collectors: int,
    partition_counts: dict[str, int],
    collector_entries: list[dict[str, Any]],
    voc_snapshot: dict[str, Any],
    viral_snapshot: dict[str, Any],
    official_api_status: dict[str, Any],
) -> dict[str, Any]:
    allowed_count = sum(1 for entry in collector_entries if entry["execution_allowed"])
    blocked_count = sum(
        1 for entry in collector_entries if not entry["execution_allowed"]
    )
    volumes = [_voc_volume_summary(voc_snapshot), _viral_volume_summary(viral_snapshot)]
    ready_count = sum(1 for volume in volumes if volume["ready"])
    return {
        "network_mode": network_mode,
        "http_grants_count": len(settings.collection_http_grants),
        "total_collectors": total_collectors,
        "partition_counts": partition_counts,
        "offline_collectors_count": partition_counts["OFFLINE_COLLECTORS"],
        "provider_api_collectors_count": partition_counts["PROVIDER_API_COLLECTORS"],
        "guarded_http_collectors_count": partition_counts["GUARDED_HTTP_COLLECTORS"],
        "unsupported_collectors_count": partition_counts["UNSUPPORTED_COLLECTORS"],
        "allowed_collectors_count": allowed_count,
        "policy_blocked_collectors_count": blocked_count,
        "snapshot_volumes_ready_count": ready_count,
        "snapshot_volumes_total_count": len(volumes),
        "snapshot_volumes": volumes,
        "official_api": official_api_status,
    }


def _build_metrics(
    *,
    network_mode: NetworkMode,
    total_collectors: int,
    offline_count: int,
    provider_api_count: int,
    unsupported_count: int,
    generated_at: str,
) -> list[dict[str, Any]]:
    unlockable_count = offline_count + provider_api_count
    basis = "实时内省 COLLECTOR_REGISTRY 与 outbound_policy 四分区"
    return [
        {
            "key": "offline_deterministic_collectors",
            "label": "离线确定性可用采集器",
            "numerator": offline_count,
            "denominator": total_collectors,
            "value": offline_count,
            "unit": "个",
            "window": f"COLLECTION_NETWORK_MODE={network_mode} · 注册采集器总数 {total_collectors}",
            "sampling_layer": "offline_fixture",
            "sample_n": total_collectors,
            "min_n": 1,
            "status": "limited",
            "target": "ONLY outbound_policy.OFFLINE_COLLECTORS 纯离线确定性采集器（不发起外网）",
            "provenance": "offline_fixture",
            "basis": basis,
            "observed_at": generated_at,
            "is_stale": False,
        },
        {
            "key": "restricted_unlockable_provider_collectors",
            "label": "受限可解锁第三方采集器",
            "numerator": unlockable_count,
            "denominator": total_collectors,
            "value": unlockable_count,
            "unit": "个",
            "window": (
                f"COLLECTION_NETWORK_MODE={network_mode} · OFFLINE {offline_count} + "
                f"PROVIDER_API {provider_api_count} / 总数 {total_collectors}"
            ),
            "sampling_layer": "live",
            "sample_n": total_collectors,
            "min_n": 1,
            "status": "pending_quota",
            "target": (
                f"OFFLINE_COLLECTORS({offline_count}) + "
                f"PROVIDER_API_COLLECTORS({provider_api_count}) = {unlockable_count} 个在切换 "
                "restricted 网络模式且凭据/白名单就绪后可解锁"
            ),
            "provenance": "live",
            "basis": basis,
            "observed_at": generated_at,
            "is_stale": False,
        },
        {
            "key": "default_blocked_and_unbuilt_collectors",
            "label": "默认封锁与未建设采集器",
            "numerator": unsupported_count,
            "denominator": total_collectors,
            "value": unsupported_count,
            "unit": "个",
            "window": (
                f"COLLECTION_NETWORK_MODE={network_mode} · UNSUPPORTED {unsupported_count} / "
                f"总数 {total_collectors}"
            ),
            "sampling_layer": "live",
            "sample_n": total_collectors,
            "min_n": 1,
            "status": "broken",
            "target": (
                f"UNSUPPORTED_COLLECTORS({unsupported_count}) 受控出口策略禁止执行；"
                "YouTube/Reddit 官方直连 Transport 结构性禁用"
            ),
            "provenance": "live",
            "basis": basis,
            "observed_at": generated_at,
            "is_stale": False,
        },
        {
            "key": "official_direct_streaming_quota",
            "label": "实网官方直连流式配额",
            "numerator": None,
            "denominator": None,
            "value": None,
            "unit": "配额",
            "window": (
                f"COLLECTION_NETWORK_MODE={network_mode} · 官方直连 Transport 结构性未启用"
            ),
            "sampling_layer": "unmeasured",
            "sample_n": None,
            "min_n": 1,
            "status": "unevaluated",
            "target": "YouTube / Reddit 官方直连实网执行结构性禁用，不虚报流式配额",
            "provenance": None,
            "basis": (
                "实时内省 GoogleYouTubeTransportFactory 与 AsyncPrawTransportFactory "
                "live_client_enabled"
            ),
            "observed_at": None,
            "is_stale": False,
        },
    ]


def _build_decision_contract() -> list[dict[str, Any]]:
    return [
        {
            "external_state": "实网可用",
            "internal_states": ["live"],
            "tone": "success",
            "summary": (
                "数据源已在当前受限网络模式与有效凭据或白名单下具备实网采集条件，"
                "可用于当期选题与内容策划。"
            ),
            "business_permission": "允许基于实网返回结果进入人工审校后的选题简报与内容起草流程。",
            "allowed_decisions": [
                "纳入当日话题监测与选题候选",
                "生成带事实锚点与来源溯源的选题简报",
                "安排人工复核后进入双身份草稿起草",
            ],
            "required_guardrail": (
                "仍须保留证据边界信封与时效 TTL，核验样本量 n 与最低门槛 min_n，"
                "并遵守平台凭据与配额上限。"
            ),
            "prohibited_actions": [
                "跳过人工拍板直接自动发布内容",
                "把单一平台实网样本宣称为全网无盲区结论",
                "绕过服务端受控出口策略直连第三方接口",
            ],
        },
        {
            "external_state": "受限可用",
            "internal_states": ["limited", "pending_quota"],
            "tone": "warning",
            "summary": (
                "数据源当前仅提供离线夹具、本地冻结快照，或处于等待网络模式、凭据、白名单解锁的状态，"
                "不具备无限制实网能力。"
            ),
            "business_permission": (
                "允许在明确标注受限来源、样本量与缺口的前提下，"
                "用于方向探索、人工验证与受限归档查阅。"
            ),
            "allowed_decisions": [
                "使用离线夹具或本地冻结快照做方向探索与假设生成",
                "制定补齐凭据、域名白名单或 G7 双盲编码的解锁计划",
                "记录证据缺口并转人工审核",
            ],
            "required_guardrail": (
                "页面与导出必须显式标注离线夹具、本地快照或待补配额状态、n/min_n 与局限说明，"
                "禁止把受限样本包装成实网全量结论。"
            ),
            "prohibited_actions": [
                "将离线夹具或受限快照表述为全网实网数据",
                "在 G7 BLOCKED 状态下输出总体情绪率或疗效结论",
                "将含季节偏态的归档样本当作常态全量分布预测",
            ],
        },
        {
            "external_state": "未建设或异常",
            "internal_states": ["broken", "not_built"],
            "tone": "danger",
            "summary": (
                "该来源受受控出口策略封锁、官方直连 Transport 结构性禁用或本地冻结产物缺失，"
                "当前不可执行或尚未建设。"
            ),
            "business_permission": (
                "仅允许做只读边界展示与替代方案规划，不得当作可用实网来源纳入生产决策。"
            ),
            "allowed_decisions": [
                "查阅封锁原因与缺失依赖清单",
                "切换至可实现离线采集器或已就绪受限快照",
                "登记能力建设或策略评审需求",
            ],
            "required_guardrail": (
                "必须保留封锁或未建设状态提示与替代数据源说明，不得降级绕过策略或伪造可用性。"
            ),
            "prohibited_actions": [
                "尝试通过请求参数解锁受控出口封锁采集器",
                "伪造未测官方直连配额或拼装虚假指标",
                "把异常或缺失数据静默显示为空样本正常结果",
            ],
        },
    ]


def _build_snapshot_export_entry(
    group: dict[str, Any],
    *,
    collector_id: str,
    package_id: str,
    volume_env: str,
    snapshot_package: dict[str, Any],
) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "package_id": package_id,
        "collector_id": collector_id,
        "title": group["title"],
        "volume_env": volume_env,
        "ready": snapshot_package["ready"],
        "policy_partition": group["policy_partition"],
        "partition": "snapshot_archive",
        "internal_state": group["internal_state"],
        "external_state": group["external_state"],
        "source_state": group["internal_state"],
        "state_breakdown": group["state_breakdown"],
        "methodology_gate": snapshot_package["methodology_gate"],
        "window": snapshot_package["window"],
        "sample_freshness_label": group["sample_freshness_label"],
        "what_we_see": group["what_we_see"],
        "what_we_cannot_see": group["what_we_cannot_see"],
        "unlock_requirement": group["unlock_requirement"],
        "text": group["text"],
        "audit_entry": group["collectors"][0],
        "snapshot_package": snapshot_package,
    }
    flat_keys = (
        "canonical_records",
        "deduplicated_records",
        "raw_objects",
        "frame_memberships",
        "metric_rows",
        "g7_status",
        "videos_count",
        "comments_total",
        "source_status",
        "seasonality_skew_pct",
    )
    for key in flat_keys:
        if key in snapshot_package:
            entry[key] = snapshot_package[key]
    return entry


def _introspect_sources(
    settings: Settings,
    *,
    now: datetime,
    env: Mapping[str, str] | None,
    phase2_live_engines: dict[str, Any] | None = None,
) -> dict[str, Any]:
    env_map: Mapping[str, str] = os.environ if env is None else env
    generated_at = now.isoformat()
    network_mode: NetworkMode = settings.effective_collection_network_mode
    resolved_phase2 = (
        phase2_live_engines
        if phase2_live_engines is not None
        else build_phase2_live_engines_sync(settings, env=env_map)
    )

    registered_ids = sorted(COLLECTOR_REGISTRY)
    kinds_by_id: dict[str, ExecutionKind] = {
        collector_id: execution_kind(collector_id) for collector_id in registered_ids
    }
    collector_entries = [
        _build_collector_entry(
            collector_id,
            kind=kinds_by_id[collector_id],
            network_mode=network_mode,
            settings=settings,
            env=env_map,
            now=now,
        )
        for collector_id in registered_ids
    ]
    entries_by_id = {str(entry["collector_id"]): entry for entry in collector_entries}

    offline_ids = [
        collector_id for collector_id in registered_ids if kinds_by_id[collector_id] == "offline"
    ]
    provider_ids = [
        collector_id
        for collector_id in registered_ids
        if kinds_by_id[collector_id] == "provider_api"
    ]
    guarded_ids = [
        collector_id
        for collector_id in registered_ids
        if kinds_by_id[collector_id] == "guarded_http"
    ]
    unsupported_ids = [
        collector_id
        for collector_id in registered_ids
        if kinds_by_id[collector_id] == "unsupported"
    ]
    partition_counts = {
        "OFFLINE_COLLECTORS": len(offline_ids),
        "PROVIDER_API_COLLECTORS": len(provider_ids),
        "GUARDED_HTTP_COLLECTORS": len(guarded_ids),
        "UNSUPPORTED_COLLECTORS": len(unsupported_ids),
    }

    voc_snapshot = _build_voc_snapshot(settings)
    viral_snapshot = _build_viral_snapshot(settings)
    voc_audit = _build_snapshot_audit_entry(
        collector_id="voc_artifacts_snapshot",
        volume_env="VOC_ARTIFACTS_DIR",
        ready=bool(voc_snapshot["ready"]),
        missing_reason="snapshot_archive_missing: 本地冻结产物目录或关键摘要文件缺失",
    )
    viral_audit = _build_snapshot_audit_entry(
        collector_id="virals_snapshot_archive",
        volume_env="INSIGHT_VIRAL_DIR",
        ready=bool(viral_snapshot["ready"]),
        missing_reason="snapshot_archive_missing: 本地冻结归档包目录或关键文件缺失",
    )

    official_api_status = _build_official_api_status()
    tikhub_entry = entries_by_id.get("tikhub_social")
    tikhub_entries = [tikhub_entry] if tikhub_entry is not None else []
    tikhub_key_configured = (
        bool(tikhub_entry["is_configured"]) if tikhub_entry is not None else False
    )
    third_party_entries = [
        entries_by_id[collector_id]
        for collector_id in provider_ids
        if collector_id != "tikhub_social"
    ]
    offline_entries = [entries_by_id[collector_id] for collector_id in offline_ids]
    guarded_entries = [entries_by_id[collector_id] for collector_id in guarded_ids]
    unsupported_entries = [entries_by_id[collector_id] for collector_id in unsupported_ids]

    capability_groups = [
        _group_offline(offline_entries, len(registered_ids)),
        _group_tikhub(
            tikhub_entries,
            network_mode=network_mode,
            endpoint_mapping_count=len(TIKHUB_ENDPOINT_MAP),
            key_configured=tikhub_key_configured,
        ),
        _group_third_party(third_party_entries, network_mode=network_mode),
        _group_guarded_http(guarded_entries, network_mode=network_mode),
        _group_voc_snapshot(voc_snapshot, [voc_audit]),
        _group_virals_snapshot(viral_snapshot, [viral_audit]),
        _group_unsupported(unsupported_entries, official_api_status),
    ]

    runtime_gate = _build_runtime_gate(
        network_mode=network_mode,
        settings=settings,
        total_collectors=len(registered_ids),
        partition_counts=partition_counts,
        collector_entries=collector_entries,
        voc_snapshot=voc_snapshot,
        viral_snapshot=viral_snapshot,
        official_api_status=official_api_status,
    )
    metrics = _build_metrics(
        network_mode=network_mode,
        total_collectors=len(registered_ids),
        offline_count=len(offline_ids),
        provider_api_count=len(provider_ids),
        unsupported_count=len(unsupported_ids),
        generated_at=generated_at,
    )
    data_mode: DataMode = "offline_fixture"
    ready_volumes = int(runtime_gate["snapshot_volumes_ready_count"])
    total_volumes = int(runtime_gate["snapshot_volumes_total_count"])
    evidence_boundary = build_evidence_boundary(
        source_state="limited",
        data_mode=data_mode,
        sample_n=len(registered_ids),
        min_n=1,
        window=(
            f"COLLECTION_NETWORK_MODE={network_mode} · 注册采集器 {len(registered_ids)} · "
            f"快照卷 {ready_volumes}/{total_volumes} 就绪"
        ),
        caveats=[
            "本页为只读代码与运行时配置内省，不发起外网采集，也不替代真实采集结果。",
            "快照归档仅可作受限历史查阅：VOC 受 G7 门禁阻断定量，"
            "爆款归档含季节偏态且禁作常态全量分布预测。",
            "所有凭据与白名单仅暴露布尔配置状态，严禁在接口与导出中返回任何密钥或环境变量值。",
        ],
        basis=(
            "实时内省 COLLECTOR_REGISTRY、outbound_policy 四分区、Settings 运行时门禁"
            "与本地冻结快照体积"
        ),
        observed_at=generated_at,
        ttl_days=14,
        is_stale=False,
    )

    voc_group = capability_groups[4]
    viral_group = capability_groups[5]
    snapshot_packages = [
        _build_snapshot_export_entry(
            voc_group,
            collector_id="voc_artifacts_snapshot",
            package_id="voc_artifacts",
            volume_env="VOC_ARTIFACTS_DIR",
            snapshot_package=voc_group["snapshot_package"],
        ),
        _build_snapshot_export_entry(
            viral_group,
            collector_id="virals_snapshot_archive",
            package_id="insight_viral",
            volume_env="INSIGHT_VIRAL_DIR",
            snapshot_package=viral_group["snapshot_package"],
        ),
    ]

    registry = {
        "generated_at": generated_at,
        "runtime_gate": runtime_gate,
        "metrics": metrics,
        "evidence_boundary": evidence_boundary,
        "capability_groups": capability_groups,
        "decision_contract": _build_decision_contract(),
        "phase2_live_engines": resolved_phase2,
    }
    return {
        "registry": registry,
        "collectors": collector_entries,
        "snapshot_packages": snapshot_packages,
    }


def build_sources_registry(
    settings: Settings | None = None,
    *,
    now: datetime | None = None,
    env: Mapping[str, str] | None = None,
    phase2_live_engines: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """构建 GET /sources/registry 只读内省响应，支持注入设置与环境变量映射。"""
    resolved_settings = settings or get_settings()
    resolved_now = _normalize_now(now)
    data = _introspect_sources(
        resolved_settings,
        now=resolved_now,
        env=env,
        phase2_live_engines=phase2_live_engines,
    )
    registry: dict[str, Any] = data["registry"]
    return registry


def build_sources_export(
    settings: Settings | None = None,
    *,
    now: datetime | None = None,
    env: Mapping[str, str] | None = None,
    phase2_live_engines: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """构建 GET /sources/export 完整导出 JSON，不包含任何密钥或环境变量原值。"""
    resolved_settings = settings or get_settings()
    resolved_now = _normalize_now(now)
    data = _introspect_sources(
        resolved_settings,
        now=resolved_now,
        env=env,
        phase2_live_engines=phase2_live_engines,
    )
    registry = data["registry"]
    collectors = data["collectors"]
    snapshot_packages = data["snapshot_packages"]
    capability_groups = registry["capability_groups"]
    runtime_gate = registry["runtime_gate"]
    return {
        "schema_version": SOURCES_EXPORT_SCHEMA_VERSION,
        "generated_at": registry["generated_at"],
        "network_mode": runtime_gate["network_mode"],
        "runtime_gate": runtime_gate,
        "evidence_boundary": registry["evidence_boundary"],
        "capability_groups": capability_groups,
        "collectors": collectors,
        "snapshot_packages": snapshot_packages,
        "decision_contract": registry["decision_contract"],
        "phase2_live_engines": registry["phase2_live_engines"],
        "summary_counts": {
            "registered_collectors": len(collectors),
            "snapshot_packages": len(snapshot_packages),
            "capability_groups": len(capability_groups),
        },
    }
