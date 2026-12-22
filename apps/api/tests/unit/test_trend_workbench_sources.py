"""趋势观星台数据源注册表只读内省与导出单元测试。"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncGenerator, AsyncIterator, Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.collectors.outbound_policy import GUARDED_HTTP_COLLECTORS
from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.services.trend_workbench_sources import (
    SOURCES_EXPORT_FILENAME,
    build_sources_export,
    build_sources_registry,
)

REPO_ROOT = Path(__file__).resolve().parents[4]
DEFAULT_VOC_DIR = REPO_ROOT / "voc_pipeline/artifacts/run-20261029-v2"
DEFAULT_VIRAL_DIR = REPO_ROOT / "insight_pipeline/tiktok_viral"
DEFAULT_REPORTS_DIR = (
    REPO_ROOT / "tools/insight-reports/tiktok-viral-topic/2026-10-31"
)

FORBIDDEN_COPY_TOKENS = (
    "\u2014",
    "\u2713",
    "\u2717",
    "\u26a0",
    "\u25cf",
    "\u25b2",
    "\u25d0",
    "\u25a0",
    "\u25cb",
    "\u2192",
    "\u5927\u76d8",
)


def _make_settings(**overrides: Any) -> Settings:
    settings = Settings(
        app_env=overrides.pop("app_env", "development"),
        collection_network_mode=overrides.pop("collection_network_mode", "offline"),
        collection_http_grants=overrides.pop("collection_http_grants", []),
        VOC_ARTIFACTS_DIR=str(DEFAULT_VOC_DIR),
        INSIGHT_VIRAL_DIR=str(DEFAULT_VIRAL_DIR),
        INSIGHT_REPORTS_DIR=str(DEFAULT_REPORTS_DIR),
    )
    for key, value in overrides.items():
        setattr(settings, key, value)
    return settings


def _iter_strings(node: Any) -> Iterator[str]:
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for value in node.values():
            yield from _iter_strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from _iter_strings(value)


def test_registry_real_counts_groups_and_metrics() -> None:
    settings = _make_settings(collection_network_mode="offline")
    now = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
    registry = build_sources_registry(settings, now=now, env={})

    assert registry["generated_at"] == "2026-12-22T12:00:00+00:00"
    rg = registry["runtime_gate"]
    assert rg["network_mode"] == "offline"
    assert rg["http_grants_count"] == 0
    assert rg["total_collectors"] == 90
    assert rg["partition_counts"] == {
        "OFFLINE_COLLECTORS": 4,
        "PROVIDER_API_COLLECTORS": 29,
        "GUARDED_HTTP_COLLECTORS": 4,
        "UNSUPPORTED_COLLECTORS": 53,
    }
    assert rg["offline_collectors_count"] == 4
    assert rg["provider_api_collectors_count"] == 29
    assert rg["guarded_http_collectors_count"] == 4
    assert rg["unsupported_collectors_count"] == 53
    assert rg["allowed_collectors_count"] == 4
    assert rg["policy_blocked_collectors_count"] == 86
    assert rg["snapshot_volumes_ready_count"] == 2
    assert rg["snapshot_volumes_total_count"] == 2

    official = rg["official_api"]
    assert official["youtube_live_enabled"] is False
    assert official["reddit_live_enabled"] is False
    assert official["structurally_disabled"] is True
    assert official["youtube_block_reason"] == "youtube_live_execution_disabled"
    assert official["reddit_block_reason"] == "reddit_live_execution_disabled"

    groups = registry["capability_groups"]
    assert [group["group_id"] for group in groups] == [
        "europe_topic_radar_offline",
        "tikhub_social_pack",
        "third_party_api_pool",
        "guarded_http_pack",
        "voc_artifacts_snapshot",
        "virals_snapshot_archive",
        "official_api_and_blocked_pool",
    ]
    required_group_keys = {
        "group_id",
        "title",
        "policy_partition",
        "internal_state",
        "external_state",
        "sample_freshness_label",
        "what_we_see",
        "what_we_cannot_see",
        "unlock_requirement",
        "collectors",
        "collector_count",
    }
    for group in groups:
        assert required_group_keys.issubset(group.keys())
        assert group["collector_count"] == len(group["collectors"])

    assert [group["collector_count"] for group in groups] == [
        4,
        1,
        28,
        4,
        1,
        1,
        53,
    ]
    assert groups[1]["endpoint_mapping_count"] == 62
    assert groups[1]["key_configured"] is False
    assert groups[3]["external_state"] == "受限可用"
    assert groups[6]["policy_partition_label"] == "UNSUPPORTED / DISABLED"
    assert groups[6]["official_direct_state"] == "not_built"
    assert [api["api_id"] for api in groups[6]["official_direct_apis"]] == [
        "youtube_official_api",
        "reddit_official_api",
    ]
    for api in groups[6]["official_direct_apis"]:
        assert api["transport_enabled"] is False
        assert "disabled" in api["block_reason"]

    metrics = registry["metrics"]
    assert [metric["key"] for metric in metrics] == [
        "offline_deterministic_collectors",
        "restricted_unlockable_provider_collectors",
        "default_blocked_and_unbuilt_collectors",
        "official_direct_streaming_quota",
    ]
    required_metric_keys = {
        "key",
        "label",
        "numerator",
        "denominator",
        "value",
        "unit",
        "window",
        "sampling_layer",
        "sample_n",
        "min_n",
        "status",
        "target",
        "provenance",
        "basis",
        "observed_at",
        "is_stale",
    }
    for metric in metrics:
        assert required_metric_keys.issubset(metric.keys())

    assert (metrics[0]["numerator"], metrics[0]["denominator"]) == (4, 90)
    assert metrics[0]["status"] == "limited"
    assert metrics[0]["sampling_layer"] == "offline_fixture"
    assert metrics[0]["observed_at"] == registry["generated_at"]
    assert (metrics[1]["numerator"], metrics[1]["denominator"]) == (33, 90)
    assert metrics[1]["status"] == "pending_quota"
    assert (metrics[2]["numerator"], metrics[2]["denominator"]) == (53, 90)
    assert metrics[2]["status"] == "broken"
    assert metrics[3]["numerator"] is None
    assert metrics[3]["denominator"] is None
    assert metrics[3]["value"] is None
    assert metrics[3]["status"] == "unevaluated"
    assert metrics[3]["sampling_layer"] == "unmeasured"

    contract = registry["decision_contract"]
    assert [item["external_state"] for item in contract] == [
        "实网可用",
        "受限可用",
        "未建设或异常",
    ]
    assert [item["internal_states"] for item in contract] == [
        ["live"],
        ["limited", "pending_quota"],
        ["broken", "not_built"],
    ]
    assert [item["tone"] for item in contract] == ["success", "warning", "danger"]
    for item in contract:
        assert item["summary"]
        assert item["business_permission"]
        assert item["allowed_decisions"]
        assert item["required_guardrail"]
        assert item["prohibited_actions"]

    boundary = registry["evidence_boundary"]
    assert boundary["source_state"] == "limited"
    assert boundary["sample_n"] == 90
    assert boundary["min_n"] == 1


def test_no_secret_values_leak_in_registry_and_export(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secrets = {
        "TIKHUB_API_KEY": "super-secret-tikhub-abc123",
        "APIFY_API_TOKEN": "super-secret-apify-def456",
        "EXA_API_KEY": "super-secret-exa-ghi789",
        "ANYSEARCH_API_KEY": "super-secret-anysearch-jkl012",
    }
    for name, value in secrets.items():
        monkeypatch.setenv(name, value)

    settings = _make_settings(collection_network_mode="restricted")
    registry = build_sources_registry(settings)
    export = build_sources_export(settings)

    registry_blob = json.dumps(registry, ensure_ascii=False)
    export_blob = json.dumps(export, ensure_ascii=False)
    for secret_value in secrets.values():
        assert secret_value not in registry_blob
        assert secret_value not in export_blob

    rg = registry["runtime_gate"]
    assert rg["allowed_collectors_count"] == 33
    groups = {group["group_id"]: group for group in registry["capability_groups"]}
    assert groups["tikhub_social_pack"]["key_configured"] is True
    assert groups["tikhub_social_pack"]["internal_state"] == "live"
    assert groups["tikhub_social_pack"]["external_state"] == "实网可用"
    assert groups["third_party_api_pool"]["internal_state"] == "live"
    assert groups["third_party_api_pool"]["external_state"] == "实网可用"

    export_by_id = {entry["collector_id"]: entry for entry in export["collectors"]}
    assert export_by_id["tikhub_social"]["required_env_vars"] == ["TIKHUB_API_KEY"]
    assert export_by_id["tikhub_social"]["is_configured"] is True
    assert export_by_id["apify_actor"]["is_configured"] is True
    assert export_by_id["exa_search"]["is_configured"] is True
    assert export_by_id["exa_answer"]["is_configured"] is True
    assert export_by_id["anysearch"]["is_configured"] is True

    settings_secret = _make_settings(
        collection_network_mode="restricted",
        apify_api_token=SecretStr("settings-only-apify-secret-999"),
    )
    registry_from_settings = build_sources_registry(settings_secret, env={})
    assert "settings-only-apify-secret-999" not in json.dumps(
        registry_from_settings, ensure_ascii=False
    )
    settings_groups = {
        group["group_id"]: group for group in registry_from_settings["capability_groups"]
    }
    apify_entry = next(
        entry
        for entry in settings_groups["third_party_api_pool"]["collectors"]
        if entry["collector_id"] == "apify_actor"
    )
    assert apify_entry["is_configured"] is True


def test_snapshot_counts_read_dynamically_from_frozen_artifacts() -> None:
    settings = _make_settings(collection_network_mode="offline")
    registry = build_sources_registry(settings, env={})
    volumes = registry["runtime_gate"]["snapshot_volumes"]
    assert len(volumes) == 2

    voc, viral = volumes
    assert voc["volume_id"] == "voc_artifacts"
    assert voc["title"] == "VOC 评论原声冻结管线"
    assert voc["ready"] is True
    assert voc["methodology_gate"] == "g7_status=BLOCKED"
    assert voc["source_state"] == "limited"
    assert voc["deduplicated_records"] == 423
    assert voc["metric_rows"] == 0

    assert viral["volume_id"] == "insight_viral"
    assert viral["title"] == "TikTok 母婴爆款机制归档包"
    assert viral["ready"] is True
    assert viral["methodology_gate"] == "snapshot_only"
    assert viral["source_state"] == "limited"
    assert viral["videos_count"] == 288
    assert viral["seasonality_skew_pct"] == 22.2

    groups = {group["group_id"]: group for group in registry["capability_groups"]}
    voc_pkg = groups["voc_artifacts_snapshot"]["snapshot_package"]
    assert voc_pkg["package_id"] == "voc_artifacts"
    assert voc_pkg["volume_env"] == "VOC_ARTIFACTS_DIR"
    assert voc_pkg["ready"] is True
    assert voc_pkg["canonical_records"] == 423
    assert voc_pkg["deduplicated_records"] == 423
    assert voc_pkg["raw_objects"] == 430
    assert voc_pkg["frame_memberships"] == 432
    assert voc_pkg["metric_rows"] == 0
    assert voc_pkg["g7_status"] == "BLOCKED"
    assert voc_pkg["methodology_gate"] == "g7_status=BLOCKED"
    voc_text = groups["voc_artifacts_snapshot"]["text"]
    assert "423" in voc_text
    assert "G7" in voc_text
    assert "g7_status=BLOCKED" in voc_text

    viral_pkg = groups["virals_snapshot_archive"]["snapshot_package"]
    assert viral_pkg["package_id"] == "insight_viral"
    assert viral_pkg["volume_env"] == "INSIGHT_VIRAL_DIR"
    assert viral_pkg["ready"] is True
    assert viral_pkg["videos_count"] == 288
    assert viral_pkg["comments_total"] == 47073
    assert viral_pkg["source_status"] == "snapshot_only"
    assert viral_pkg["seasonality_skew_pct"] == 22.2
    assert viral_pkg["methodology_gate"] == "snapshot_only"
    viral_text = groups["virals_snapshot_archive"]["text"]
    assert "288" in viral_text
    assert "22.2%" in viral_text
    assert "禁作常态全量分布预测" in viral_text


def test_snapshot_readers_follow_injected_artifact_files(tmp_path: Path) -> None:
    voc_dir = tmp_path / "voc_custom"
    voc_dir.mkdir()
    (voc_dir / "corpus-summary.json").write_text(
        json.dumps(
            {
                "canonical_records": 12,
                "raw_objects": 15,
                "frame_memberships": 18,
            }
        ),
        encoding="utf-8",
    )
    (voc_dir / "metric-summary.json").write_text(
        json.dumps({"g7_status": "BLOCKED", "metric_rows": []}),
        encoding="utf-8",
    )
    viral_dir = tmp_path / "viral_custom"
    viral_dir.mkdir()
    (viral_dir / "replicability.json").write_text(
        json.dumps({"meta": {"n": 7}, "videos": []}),
        encoding="utf-8",
    )
    (viral_dir / "mech-clusters.json").write_text(
        json.dumps({"seasonality": {"share": 0.5}}),
        encoding="utf-8",
    )
    reports_dir = tmp_path / "reports_custom"
    reports_dir.mkdir()
    (reports_dir / "manifest.json").write_text(
        json.dumps(
            {
                "source_status": "snapshot_only",
                "data_scope": {
                    "window_label": "2026-11",
                    "window_end": "2026-11-30",
                    "source": {
                        "tables": [{"name": "si_tiktok_comment", "rows": 321}]
                    },
                },
            }
        ),
        encoding="utf-8",
    )

    settings = _make_settings(
        collection_network_mode="offline",
        voc_artifacts_dir=str(voc_dir),
        insight_viral_dir=str(viral_dir),
        insight_reports_dir=str(reports_dir),
    )
    registry = build_sources_registry(settings, env={})
    volumes = registry["runtime_gate"]["snapshot_volumes"]
    assert volumes[0]["deduplicated_records"] == 12
    assert volumes[0]["metric_rows"] == 0
    assert volumes[1]["videos_count"] == 7
    assert volumes[1]["seasonality_skew_pct"] == 50.0

    groups = {group["group_id"]: group for group in registry["capability_groups"]}
    assert groups["voc_artifacts_snapshot"]["snapshot_package"]["raw_objects"] == 15
    assert (
        groups["virals_snapshot_archive"]["snapshot_package"]["comments_total"]
        == 321
    )
    assert (
        groups["virals_snapshot_archive"]["snapshot_package"]["window"]
        == "2026-11（截至 2026-11-30）"
    )
    assert "12" in groups["voc_artifacts_snapshot"]["text"]
    assert "7" in groups["virals_snapshot_archive"]["text"]
    assert "50.0%" in groups["virals_snapshot_archive"]["text"]


def test_missing_snapshot_dirs_degrade_to_not_built(tmp_path: Path) -> None:
    settings = _make_settings(
        collection_network_mode="offline",
        voc_artifacts_dir=str(tmp_path / "missing_voc"),
        insight_viral_dir=str(tmp_path / "missing_viral"),
        insight_reports_dir=str(tmp_path / "missing_reports"),
    )
    registry = build_sources_registry(settings, env={})
    rg = registry["runtime_gate"]
    assert rg["snapshot_volumes_ready_count"] == 0
    assert rg["snapshot_volumes_total_count"] == 2
    voc, viral = rg["snapshot_volumes"]
    assert voc["ready"] is False
    assert voc["methodology_gate"] == "missing"
    assert voc["source_state"] == "not_built"
    assert voc["deduplicated_records"] is None
    assert voc["metric_rows"] is None
    assert viral["ready"] is False
    assert viral["methodology_gate"] == "missing"
    assert viral["source_state"] == "not_built"
    assert viral["videos_count"] is None
    assert viral["seasonality_skew_pct"] is None

    groups = {group["group_id"]: group for group in registry["capability_groups"]}
    voc_group = groups["voc_artifacts_snapshot"]
    assert voc_group["internal_state"] == "not_built"
    assert voc_group["external_state"] == "未建设或异常"
    assert voc_group["collectors"][0]["is_configured"] is False
    assert voc_group["collectors"][0]["missing_env_vars"] == ["VOC_ARTIFACTS_DIR"]
    viral_group = groups["virals_snapshot_archive"]
    assert viral_group["internal_state"] == "not_built"
    assert viral_group["external_state"] == "未建设或异常"
    assert viral_group["collectors"][0]["is_configured"] is False
    assert viral_group["collectors"][0]["missing_env_vars"] == ["INSIGHT_VIRAL_DIR"]


def test_snapshot_package_audit_entries_match_contract() -> None:
    registry = build_sources_registry(_make_settings(), env={})
    groups = {group["group_id"]: group for group in registry["capability_groups"]}
    required_keys = {
        "kind",
        "collector_id",
        "partition",
        "policy_partition",
        "required_env_vars",
        "is_configured",
        "env_var_statuses",
        "missing_env_vars",
        "blocked_reason",
        "execution_allowed",
        "source",
    }
    voc_entry = groups["voc_artifacts_snapshot"]["collectors"][0]
    assert required_keys.issubset(voc_entry.keys())
    assert voc_entry["kind"] == "snapshot_package"
    assert voc_entry["collector_id"] == "voc_artifacts_snapshot"
    assert voc_entry["partition"] == "snapshot_archive"
    assert voc_entry["policy_partition"] == "SNAPSHOT_ARCHIVE"
    assert voc_entry["required_env_vars"] == ["VOC_ARTIFACTS_DIR"]
    assert voc_entry["is_configured"] is True
    assert voc_entry["env_var_statuses"] == [
        {"name": "VOC_ARTIFACTS_DIR", "is_configured": True}
    ]
    assert voc_entry["missing_env_vars"] == []
    assert voc_entry["blocked_reason"] is None
    assert voc_entry["execution_allowed"] is True
    assert voc_entry["source"] == "SNAPSHOT_ARCHIVE"

    viral_entry = groups["virals_snapshot_archive"]["collectors"][0]
    assert required_keys.issubset(viral_entry.keys())
    assert viral_entry["collector_id"] == "virals_snapshot_archive"
    assert viral_entry["required_env_vars"] == ["INSIGHT_VIRAL_DIR"]
    assert viral_entry["source"] == "SNAPSHOT_ARCHIVE"


def test_offline_vs_restricted_settings_affect_allowed_blocked_and_group_states() -> None:
    offline_registry = build_sources_registry(
        _make_settings(collection_network_mode="offline"), env={}
    )
    offline_gate = offline_registry["runtime_gate"]
    assert offline_gate["network_mode"] == "offline"
    assert offline_gate["allowed_collectors_count"] == 4
    assert offline_gate["policy_blocked_collectors_count"] == 86
    offline_groups = {
        group["group_id"]: group for group in offline_registry["capability_groups"]
    }
    assert offline_groups["tikhub_social_pack"]["internal_state"] == "pending_quota"
    assert offline_groups["third_party_api_pool"]["internal_state"] == "pending_quota"
    assert offline_groups["guarded_http_pack"]["internal_state"] == "pending_quota"
    assert (
        offline_groups["official_api_and_blocked_pool"]["internal_state"] == "broken"
    )

    restricted_registry = build_sources_registry(
        _make_settings(collection_network_mode="restricted"), env={}
    )
    restricted_gate = restricted_registry["runtime_gate"]
    assert restricted_gate["network_mode"] == "restricted"
    assert restricted_gate["allowed_collectors_count"] == 33
    assert restricted_gate["policy_blocked_collectors_count"] == 57
    restricted_groups = {
        group["group_id"]: group for group in restricted_registry["capability_groups"]
    }
    assert restricted_groups["tikhub_social_pack"]["internal_state"] == "pending_quota"
    assert restricted_groups["third_party_api_pool"]["internal_state"] == "pending_quota"
    assert restricted_groups["guarded_http_pack"]["internal_state"] == "pending_quota"

    export_restricted = build_sources_export(
        _make_settings(collection_network_mode="restricted"), env={}
    )
    entries = {entry["collector_id"]: entry for entry in export_restricted["collectors"]}
    assert entries["tikhub_social"]["execution_allowed"] is True
    assert entries["tikhub_social"]["blocked_reason"] is None
    assert entries["generic_web"]["execution_allowed"] is False
    assert "服务端域名批准" in str(entries["generic_web"]["blocked_reason"])

    env = {
        "TIKHUB_API_KEY": "k",
        "APIFY_API_TOKEN": "k",
        "EXA_API_KEY": "k",
        "ANYSEARCH_API_KEY": "k",
    }
    grants = [
        {
            "collector_type": collector_id,
            "hosts": ["example.com"],
            "expires_at": "2099-01-01T00:00:00Z",
        }
        for collector_id in sorted(GUARDED_HTTP_COLLECTORS)
    ]
    unlocked_registry = build_sources_registry(
        _make_settings(
            collection_network_mode="restricted",
            collection_http_grants=grants,
        ),
        env=env,
    )
    unlocked_gate = unlocked_registry["runtime_gate"]
    assert unlocked_gate["http_grants_count"] == 4
    assert unlocked_gate["allowed_collectors_count"] == 37
    assert unlocked_gate["policy_blocked_collectors_count"] == 53
    unlocked_groups = {
        group["group_id"]: group for group in unlocked_registry["capability_groups"]
    }
    assert unlocked_groups["tikhub_social_pack"]["internal_state"] == "live"
    assert unlocked_groups["tikhub_social_pack"]["external_state"] == "实网可用"
    assert unlocked_groups["third_party_api_pool"]["internal_state"] == "live"
    assert unlocked_groups["third_party_api_pool"]["external_state"] == "实网可用"
    assert unlocked_groups["guarded_http_pack"]["internal_state"] == "live"
    assert unlocked_groups["guarded_http_pack"]["external_state"] == "受限可用"

    offline_with_creds = build_sources_registry(
        _make_settings(
            collection_network_mode="offline",
            collection_http_grants=grants,
        ),
        env=env,
    )
    assert offline_with_creds["runtime_gate"]["allowed_collectors_count"] == 4
    assert offline_with_creds["runtime_gate"]["policy_blocked_collectors_count"] == 86
    creds_groups = {
        group["group_id"]: group
        for group in offline_with_creds["capability_groups"]
    }
    assert creds_groups["tikhub_social_pack"]["internal_state"] == "pending_quota"
    assert creds_groups["third_party_api_pool"]["internal_state"] == "pending_quota"
    assert creds_groups["guarded_http_pack"]["internal_state"] == "pending_quota"
    guarded_entry = next(
        entry
        for entry in creds_groups["guarded_http_pack"]["collectors"]
        if entry["collector_id"] == "generic_web"
    )
    assert guarded_entry["is_configured"] is True
    assert guarded_entry["execution_allowed"] is False

    expired_grants = [
        {
            "collector_type": collector_id,
            "hosts": ["example.com"],
            "expires_at": "2020-01-01T00:00:00Z",
        }
        for collector_id in sorted(GUARDED_HTTP_COLLECTORS)
    ]
    expired_registry = build_sources_registry(
        _make_settings(
            collection_network_mode="restricted",
            collection_http_grants=expired_grants,
        ),
        env={},
    )
    assert expired_registry["runtime_gate"]["allowed_collectors_count"] == 33
    expired_groups = {
        group["group_id"]: group for group in expired_registry["capability_groups"]
    }
    assert expired_groups["guarded_http_pack"]["internal_state"] == "pending_quota"


def test_collector_audit_env_mapping_and_public_collectors() -> None:
    export = build_sources_export(_make_settings(), env={})
    collectors = export["collectors"]
    assert len(collectors) == 90
    by_id = {entry["collector_id"]: entry for entry in collectors}

    required_keys = {
        "collector_id",
        "partition",
        "policy_partition",
        "required_env_vars",
        "is_configured",
        "env_var_statuses",
        "missing_env_vars",
        "blocked_reason",
        "execution_allowed",
        "source",
    }
    for entry in collectors:
        assert required_keys.issubset(entry.keys())
        assert entry["source"] == "COLLECTOR_REGISTRY"
        assert isinstance(entry["required_env_vars"], list)
        assert isinstance(entry["is_configured"], bool)
        assert isinstance(entry["execution_allowed"], bool)
        assert isinstance(entry["env_var_statuses"], list)
        assert isinstance(entry["missing_env_vars"], list)

    expected_env: dict[str, list[str]] = {
        "tikhub_social": ["TIKHUB_API_KEY"],
        "apify_actor": ["APIFY_API_TOKEN"],
        "exa_search": ["EXA_API_KEY"],
        "exa_answer": ["EXA_API_KEY"],
        "anysearch": ["ANYSEARCH_API_KEY"],
        "twscrape_search": ["TWITTER_ACCOUNTS_JSON", "TWITTER_ACCOUNTS_FILE"],
        "firecrawl_crawl": ["FIRECRAWL_API_KEY"],
        "jina_reader": ["JINA_API_KEY"],
        "bestblogs_articles": ["BESTBLOGS_API_KEY"],
        "blackbird_email_osint": ["BLACKBIRD_BASE_URL"],
        "spiderfoot_domain_osint": ["SPIDERFOOT_BASE_URL"],
        "bilibili_video_search": ["MEDIACRAWLER_BASE_URL"],
        "baidu_search": ["ANYCRAWL_BASE_URL"],
        "playwright_browser": ["OBSCURA_CDP_URL"],
        "browser_use_task": ["BROWSER_USE_BRIDGE_URL"],
        "robin_darkweb_search": ["TOR_PROXY_URL"],
        "generic_web": ["COLLECTION_HTTP_GRANTS"],
    }
    for collector_id, env_names in expected_env.items():
        assert by_id[collector_id]["required_env_vars"] == env_names

    for collector_id in (
        "manual_json",
        "instagram_topic_search",
        "npm_package",
        "pypi_search",
        "hackernews_front_page",
        "github_repo",
    ):
        assert by_id[collector_id]["required_env_vars"] == []
        assert by_id[collector_id]["is_configured"] is True
        assert by_id[collector_id]["env_var_statuses"] == []
        assert by_id[collector_id]["missing_env_vars"] == []

    twscrape_partial = build_sources_export(
        _make_settings(),
        env={"TWITTER_ACCOUNTS_JSON": "[]"},
    )
    twscrape_entry = next(
        entry
        for entry in twscrape_partial["collectors"]
        if entry["collector_id"] == "twscrape_search"
    )
    assert twscrape_entry["is_configured"] is True
    assert twscrape_entry["missing_env_vars"] == []
    assert twscrape_entry["execution_allowed"] is False


def test_export_payload_structure_and_summary_counts() -> None:
    now = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
    export = build_sources_export(_make_settings(), now=now, env={})
    assert export["schema_version"] == "trend_workbench_sources_registry_v1"
    assert export["generated_at"] == "2026-12-22T12:00:00+00:00"
    assert export["network_mode"] == "offline"
    assert export["summary_counts"] == {
        "registered_collectors": 90,
        "snapshot_packages": 2,
        "capability_groups": 7,
    }
    assert len(export["collectors"]) == 90
    assert len(export["snapshot_packages"]) == 2
    assert len(export["capability_groups"]) == 7
    assert len(export["decision_contract"]) == 3
    assert export["runtime_gate"]["total_collectors"] == 90
    assert export["evidence_boundary"]["source_state"] == "limited"

    partition_counts = {"offline": 0, "provider_api": 0, "guarded_http": 0, "unsupported": 0}
    for entry in export["collectors"]:
        partition_counts[entry["partition"]] += 1
    assert partition_counts == {
        "offline": 4,
        "provider_api": 29,
        "guarded_http": 4,
        "unsupported": 53,
    }

    five_states = {"live", "pending_quota", "limited", "broken", "not_built"}
    for package in export["snapshot_packages"]:
        assert package["policy_partition"] == "SNAPSHOT_ARCHIVE"
        assert package["partition"] == "snapshot_archive"
        assert package["internal_state"] in {"limited", "not_built"}
        assert package["external_state"] in {"受限可用", "未建设或异常"}
        assert set(package["state_breakdown"]) == five_states
        assert package["audit_entry"]["source"] == "SNAPSHOT_ARCHIVE"
    assert [package["package_id"] for package in export["snapshot_packages"]] == [
        "voc_artifacts",
        "insight_viral",
    ]


def test_forbidden_copy_symbols_and_words_absent() -> None:
    settings = _make_settings()
    registry = build_sources_registry(settings, env={})
    export = build_sources_export(settings, env={})
    for payload in (registry, export):
        for text in _iter_strings(payload):
            for token in FORBIDDEN_COPY_TOKENS:
                assert token not in text, f"forbidden token {token!r} found in {text!r}"


@pytest_asyncio.fixture()
async def authed_client() -> AsyncIterator[AsyncClient]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async def override_session() -> AsyncGenerator[AsyncSession, None]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_session] = override_session
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        async with session_factory() as session:
            owner = User(
                email=f"owner-sources-{uuid.uuid4().hex[:8]}@example.com",
                password_hash="x",
                name="Owner",
            )
            session.add(owner)
            await session.flush()
            workspace = Workspace(
                name="Demo",
                slug=DEMO_WORKSPACE_SLUG,
                owner_id=owner.id,
            )
            session.add(workspace)
            await session.flush()
            session.add(
                WorkspaceMember(
                    workspace_id=workspace.id,
                    user_id=owner.id,
                    role="owner",
                )
            )
            await session.commit()
            owner_id = owner.id
        client.cookies.set("access_token", create_access_token(owner_id))
        yield client

    app.dependency_overrides.clear()
    await engine.dispose()


@pytest.mark.asyncio
async def test_routes_registry_and_export_headers(
    authed_client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "collection_network_mode", "offline")
    monkeypatch.setattr(settings, "collection_http_grants", [])
    monkeypatch.setattr(settings, "voc_artifacts_dir", str(DEFAULT_VOC_DIR))
    monkeypatch.setattr(settings, "insight_viral_dir", str(DEFAULT_VIRAL_DIR))
    monkeypatch.setattr(settings, "insight_reports_dir", str(DEFAULT_REPORTS_DIR))

    registry_resp = await authed_client.get("/api/trend-workbench/sources/registry")
    assert registry_resp.status_code == 200, registry_resp.text
    registry = registry_resp.json()
    assert registry["runtime_gate"]["total_collectors"] == 90
    assert len(registry["capability_groups"]) == 7
    assert len(registry["metrics"]) == 4

    export_resp = await authed_client.get("/api/trend-workbench/sources/export")
    assert export_resp.status_code == 200, export_resp.text
    disposition = export_resp.headers.get("content-disposition")
    assert disposition == f'attachment; filename="{SOURCES_EXPORT_FILENAME}"'
    assert export_resp.headers["content-type"].startswith("application/json")
    export = export_resp.json()
    assert export["summary_counts"] == {
        "registered_collectors": 90,
        "snapshot_packages": 2,
        "capability_groups": 7,
    }
    assert export["network_mode"] == "offline"
    assert len(export["collectors"]) == 90


@pytest.mark.asyncio
async def test_routes_require_auth_when_demo_mode_disabled(
    authed_client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    authed_client.cookies.clear()
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    registry_resp = await authed_client.get("/api/trend-workbench/sources/registry")
    assert registry_resp.status_code == 401
    export_resp = await authed_client.get("/api/trend-workbench/sources/export")
    assert export_resp.status_code == 401
