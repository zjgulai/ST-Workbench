"""Trend Workbench REST API 集成测试。

覆盖 VOC/Virals 只读桥接与缺失产物优雅降级、选题简报与双身份草稿完整流转、
六国当地商业披露标签、人工复选锁稿门禁、Markdown/JSON 导出、重生成版本递增、
工作区隔离与 /overview 聚合决策队列。
"""

from __future__ import annotations

import json
import re
import unicodedata
import uuid
from collections.abc import AsyncGenerator, AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import cast

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.services.live_quota_ledger import (
    resolve_active_topic_provider,
)
from data_intelligence_hub.services.trend_workbench_service import EXPORT_IRON_LAW
from data_intelligence_hub.services.trend_workbench_voc import (
    _build_voc_context,
    _derive_pain_mechanism_criterion,
    _derive_reusable_hook_3s,
    _match_voc_rule,
)

_OWNER_ID: uuid.UUID | None = None
_WORKSPACE_ID: uuid.UUID | None = None

EXPECTED_DISCLOSURE_LABELS = {
    "DE": "Anzeige / Werbung",
    "FR": "Collaboration commerciale",
    "UK": "Ad / Gifted partnership",
    "ES": "Publicidad",
    "IT": "Pubblicità",
    "PL": "Współpraca reklamowa",
    "Global": "Paid partnership / Sponsored",
    "NL": "Advertentie / Betaalde samenwerking",
}

EXPECTED_CHECKLIST_IDS = [
    "native_oral_proofread",
    "local_disclosure_placed",
    "fact_anchor_verified",
    "safety_and_g7_guard",
]


@pytest_asyncio.fixture()
async def client() -> AsyncIterator[AsyncClient]:
    global _OWNER_ID, _WORKSPACE_ID
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async def override_session() -> AsyncGenerator[object, None]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_session] = override_session
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as async_client:
        async_client.session_factory = session_factory  # type: ignore[attr-defined]
        async with session_factory() as session:
            owner = User(
                email="owner@example.com",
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
            _OWNER_ID = owner.id
            _WORKSPACE_ID = workspace.id
            async_client.workspace_id = workspace.id  # type: ignore[attr-defined]
        assert _OWNER_ID is not None
        async_client.cookies.set("access_token", create_access_token(_OWNER_ID))
        yield async_client

    app.dependency_overrides.clear()
    await engine.dispose()


def _profile_payload(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "name": "德国 · 电动吸奶器 StillenMama 档案",
        "target_locale": "de-DE",
        "country_code": "DE",
        "category_line": "mother_baby",
        "sub_category": "吸奶器",
        "product_name": "Elektrische Milchpumpe",
        "audience": ["Frauen über 30", "Berufstätige Mütter"],
        "pain_points": ["wunde Brustwarzen", "zu wenig Zeit zum Abpumpen"],
        "scenarios": ["Nachtfütterung", "Rückkehr zur Arbeit"],
        "selling_points": ["leise", "Akku-Betrieb", "BPA-frei"],
        "product_attributes": ["Doppelpumpe", "LED-Display"],
    }
    payload.update(overrides)
    return payload


async def _create_profile(client: AsyncClient, **overrides: object) -> dict[str, object]:
    resp = await client.post(
        "/api/topic-radar/profiles", json=_profile_payload(**overrides)
    )
    assert resp.status_code == 201, resp.text
    result = resp.json()
    assert isinstance(result, dict)
    return cast("dict[str, object]", result)


async def _insert_item(
    client: AsyncClient,
    *,
    keyword: str,
    normalized_key: str,
    profile_id: str | None = None,
    platform: str = "tiktok",
    locale: str = "de-DE",
    country_code: str = "DE",
    category_line: str = "mother_baby",
    word_type: str = "product",
    usage_priority: str = "P0必须使用",
    status: str = "monitored",
    heat_score: float = 80.0,
    heat_trend: str = "稳定上升",
    applicable_categories: list[str] | None = None,
    marketing_channels: list[str] | None = None,
    last_collected_at: datetime | None = None,
    data_origin: str = "offline_fixture",
) -> str:
    workspace_id = client.workspace_id  # type: ignore[attr-defined]
    session_factory = client.session_factory  # type: ignore[attr-defined]
    async with session_factory() as session:
        item = TopicRadarItem(
            workspace_id=workspace_id,
            profile_id=uuid.UUID(profile_id) if profile_id else None,
            platform=platform,
            locale=locale,
            category_line=category_line,
            word_type=word_type,
            keyword=keyword,
            normalized_key=normalized_key,
            seed_keyword=keyword,
            source_type="direct_input",
            status=status,
            auto_update_enabled=True,
            primary_volume=50_000,
            primary_unit="views",
            secondary_volume=1_200,
            secondary_unit="videos",
            heat_score=heat_score,
            heat_delta=None,
            raw_metrics={"view_count": 50_000},
            last_collected_at=last_collected_at,
            next_scheduled_at=None,
            last_collection_status=(
                "success" if last_collected_at is not None else "imported"
            ),
            collection_revision=0,
            query_max_results=8,
            top_n=20,
            meaning_zh="测试话题",
            heat_trend=heat_trend,
            country_code=country_code,
            stat_caliber="浏览量",
            tag_type="产品词",
            applicable_categories=applicable_categories or ["吸奶器"],
            target_audiences=["哺乳期妈妈"],
            relevance_level="高",
            usage_priority=usage_priority,
            marketing_channels=marketing_channels or ["红人营销", "UGC"],
            owner_name="Tester",
            previous_primary_volume=None,
            data_origin=data_origin,
        )
        session.add(item)
        await session.commit()
        await session.refresh(item)
        return str(item.id)


async def _create_brief_payload(
    client: AsyncClient,
    *,
    profile_id: str | None = None,
    primary_item_id: str | None = None,
    hashtag_ids: list[str] | None = None,
    voc_record_ids: list[str] | None = None,
    viral_cluster_id: str | None = "F8",
    title: str = "德国吸奶器真实测评：职场妈妈夜间哺乳痛点",
    status: str = "draft",
    **extras: object,
) -> dict[str, object]:
    payload: dict[str, object] = {
        "profile_id": profile_id,
        "primary_item_id": primary_item_id,
        "voc_record_ids": voc_record_ids
        if voc_record_ids is not None
        else ["c-1opsx7o", "c-1sn9hb1"],
        "viral_cluster_id": viral_cluster_id,
        "title": title,
        "trend_signal_summary": "德国哺乳期话题热度靠前，夜间哺乳时间紧是核心痛点。",
        "hook_three_seconds": "职场妈妈夜里吸奶又慢又不舒服？前 3 秒切入真实体感。",
        "identity_division": "KOC 讲亲历者日常体感；Official 讲五维档案事实与非医疗边界。",
        "compliance_redlines": ["独立隔离当地商业披露标签", "不引用未经验证的总体情绪占比"],
        "recommended_format": "30 秒三段式口播",
        "evidence_grade": "公开评论与本地归档样本",
        "counterevidence_note": "示例数据与本地归档不代表全网真实情况，最终选题须人工确认。",
        "status": status,
    }
    if hashtag_ids is not None:
        payload["hashtag_ids"] = hashtag_ids
    payload.update(extras)
    return payload


async def _setup_approved_brief(
    client: AsyncClient,
) -> dict[str, object]:
    profile = await _create_profile(client)
    primary_id = await _insert_item(
        client,
        keyword="#Milchpumpe",
        normalized_key="milchpumpe",
        profile_id=str(profile["id"]),
    )
    second_id = await _insert_item(
        client,
        keyword="#StillenMama",
        normalized_key="stillenmama",
        profile_id=str(profile["id"]),
        platform="instagram",
        usage_priority="P1重点推荐",
        heat_score=86.0,
    )
    created = await client.post(
        "/api/trend-workbench/briefs",
        json=await _create_brief_payload(
            client,
            profile_id=str(profile["id"]),
            primary_item_id=primary_id,
            status="pending_approval",
        ),
    )
    assert created.status_code == 201, created.text
    brief_id = created.json()["brief"]["id"]
    patched = await client.patch(
        f"/api/trend-workbench/briefs/{brief_id}",
        json={"hashtag_ids": [primary_id, second_id]},
    )
    assert patched.status_code == 200, patched.text
    approved = await client.post(
        f"/api/trend-workbench/briefs/{brief_id}/approve",
        json={
            "decided_by": "QA Lead",
            "approval_note": "同意立项并生成脚本草稿",
            "generate_draft": True,
        },
    )
    assert approved.status_code == 200, approved.text
    data = approved.json()
    return {
        "profile": profile,
        "profile_id": str(profile["id"]),
        "primary_item_id": primary_id,
        "second_item_id": second_id,
        "brief_id": brief_id,
        "draft": data["draft"],
        "draft_id": data["draft"]["id"],
    }


# ---------------------------------------------------------------------------
# VOC / Virals 桥接与缺失产物降级
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_voc_summary_boundary_and_ledger(client: AsyncClient) -> None:
    resp = await client.get("/api/trend-workbench/voc/summary")
    assert resp.status_code == 200, resp.text
    body = resp.json()

    assert body["g7_status"] == "BLOCKED"
    assert body["metric_rows_count"] == 0
    assert body["d10_state"] == "insufficient_sample"
    assert body["zero_metric_row_reason"].strip()
    assert "G7" not in body["zero_metric_row_reason"]
    assert "交叉复核" in body["zero_metric_row_reason"]

    metrics = body["quantitative_metrics"]
    assert len(metrics) >= 3
    assert all(m["status"] == "unevaluated" for m in metrics)
    assert all(m["display_label"] == "未测" for m in metrics)
    assert all(m["blocked_reason"] for m in metrics)
    for metric in metrics:
        assert "G7" not in metric["blocked_reason"]
        assert "metric_rows" not in metric["blocked_reason"]

    counts = body["counts"]
    assert counts["raw_objects"] == 430
    assert counts["occurrences"] == 430
    assert counts["occurrences_raw"] == 430
    assert counts["occurrences_deduplicated"] == 430
    assert counts["canonical_records"] == 423
    assert counts["frame_memberships"] == 432
    assert counts["annotations"] == 593
    assert counts["metric_rows"] == 0

    ledger = body["evidence_ledger"]
    assert len(ledger) == 6
    assert [row["layer"] for row in ledger] == [
        "raw_object",
        "occurrence",
        "canonical_record",
        "frame_membership",
        "annotation",
        "metric_row",
    ]
    assert [row["count"] for row in ledger] == [430, 430, 423, 432, 593, 0]
    assert ledger[-1]["blocked"] is True
    assert "G7 BLOCKED" not in ledger[-1]["note"]
    assert "交叉复核" in ledger[-1]["note"]
    for row in ledger:
        assert row["unit"]
        assert row["note"]
        assert "G7" not in row["note"]
        assert "metric_rows" not in row["note"]

    frames = body["frames"]
    assert len(frames) == 4
    assert {frame["frame_id"] for frame in frames} == {
        "natural",
        "diagnostic",
        "qualitative_seed",
        "tiktok_shop_verified",
    }
    assert {frame["frame_id"]: frame["count"] for frame in frames} == {
        "natural": 149,
        "diagnostic": 8,
        "qualitative_seed": 100,
        "tiktok_shop_verified": 175,
    }
    assert all(frame["can_use_prevalence"] is False for frame in frames)
    assert all(frame["cross_frame_comparable"] is False for frame in frames)
    for frame in frames:
        assert frame["denominator_rule"]
        assert frame["purpose"]
        assert not re.search(r"[A-Za-z]{3,}", frame["denominator_rule"])
        assert not re.search(r"[A-Za-z]{3,}", frame["purpose"])

    platforms = body["platforms"]
    assert len(platforms) == 2
    assert all(p["cross_platform_comparable"] is False for p in platforms)
    assert all(p["note"] for p in platforms)

    forbidden = body["forbidden_conclusions"]
    assert len(forbidden) == 12
    assert [item["id"] for item in forbidden] == [f"FC-{i:02d}" for i in range(1, 13)]

    boundary = body["evidence_boundary"]
    assert boundary["source_state"] == "limited"
    assert boundary["data_mode"] == "snapshot_archive"
    assert boundary["provenance_mode"] == "snapshot_archive"
    assert boundary["sample_n"] == 423
    assert boundary["min_n"] == 30
    assert "2026-07-01..2026-10-29" in boundary["window"]
    assert "本地归档" in boundary["sample"]["basis"]
    assert boundary["sample"]["sample_status"] == "sufficient"
    assert boundary["sample"]["n"] == 423
    assert boundary["freshness"]["ttl_days"] == 30
    assert boundary["freshness"]["is_stale"] is False
    assert len(boundary["caveats"]) >= 3
    assert boundary["limitations"] == boundary["caveats"]
    boundary_text = " ".join(
        [boundary["window"], boundary["sample"]["basis"], *boundary["caveats"]]
    )
    for banned in (
        "离线夹具",
        "G7 BLOCKED",
        "min_n=",
        "metric_rows=0",
        "trend_content_briefs",
        "trend_identity_drafts",
    ):
        assert banned not in boundary_text


@pytest.mark.asyncio
async def test_voc_records_filter_pagination_and_criteria(
    client: AsyncClient,
) -> None:
    full = await client.get(
        "/api/trend-workbench/voc/records", params={"limit": 5, "offset": 0}
    )
    assert full.status_code == 200, full.text
    body = full.json()
    assert body["total"] == 423
    assert len(body["records"]) == 5
    assert body["limit"] == 5
    assert body["offset"] == 0
    assert set(body["available_frames"]) == {
        "natural",
        "diagnostic",
        "qualitative_seed",
        "tiktok_shop_verified",
    }
    assert set(body["available_platforms"]) == {"reddit", "tiktok_shop"}
    assert body["evidence_boundary"]["source_state"] == "limited"
    for record in body["records"]:
        assert record["canonical_id"]
        assert isinstance(record["pain_mechanism_criterion"], str)
        assert record["pain_mechanism_criterion"].strip()
        assert isinstance(record["reusable_hook_3s"], str)
        assert record["reusable_hook_3s"].strip()
        assert record["quote"]

    paginated = await client.get(
        "/api/trend-workbench/voc/records", params={"limit": 3, "offset": 2}
    )
    assert paginated.status_code == 200
    assert [r["canonical_id"] for r in paginated.json()["records"]] == [
        r["canonical_id"] for r in body["records"][2:5]
    ]

    natural = await client.get(
        "/api/trend-workbench/voc/records",
        params={"frame": "natural", "limit": 200, "offset": 0},
    )
    assert natural.status_code == 200
    natural_body = natural.json()
    assert natural_body["total"] == 149
    assert len(natural_body["records"]) == 149
    assert all("natural" in r["frames"] for r in natural_body["records"])

    tiktok = await client.get(
        "/api/trend-workbench/voc/records",
        params={"platform": "tiktok_shop", "limit": 200, "offset": 0},
    )
    assert tiktok.status_code == 200
    tiktok_body = tiktok.json()
    assert tiktok_body["total"] == 175
    assert all(r["source"] == "tiktok_shop" for r in tiktok_body["records"])

    searched = await client.get(
        "/api/trend-workbench/voc/records",
        params={"q": "belly", "limit": 20, "offset": 0},
    )
    assert searched.status_code == 200
    searched_body = searched.json()
    assert searched_body["total"] > 0
    assert searched_body["total"] < 423
    for record in searched_body["records"]:
        haystack = " ".join(
            [
                record.get("text") or "",
                record.get("title") or "",
                record["canonical_id"],
                record.get("subreddit") or "",
                " ".join(record.get("codes_hit") or []),
            ]
        ).lower()
        assert "belly" in haystack


@pytest.mark.asyncio
async def test_missing_artifacts_graceful_degradation(
    client: AsyncClient, tmp_path: object, monkeypatch: pytest.MonkeyPatch
) -> None:
    missing = str(tmp_path / "nonexistent-artifacts")  # type: ignore[operator]
    settings = get_settings()
    monkeypatch.setattr(settings, "voc_artifacts_dir", missing)
    monkeypatch.setattr(settings, "insight_viral_dir", missing)
    monkeypatch.setattr(settings, "insight_reports_dir", missing)

    voc_summary = await client.get("/api/trend-workbench/voc/summary")
    assert voc_summary.status_code == 200, voc_summary.text
    vs = voc_summary.json()
    assert vs["d10_state"] == "unconfigured"
    assert vs["evidence_boundary"]["source_state"] == "not_built"
    assert vs["g7_status"] == "BLOCKED"
    assert vs["metric_rows_count"] == 0
    assert vs["quantitative_metrics"] == []
    assert vs["forbidden_conclusions"] == []

    voc_records = await client.get("/api/trend-workbench/voc/records")
    assert voc_records.status_code == 200, voc_records.text
    vr = voc_records.json()
    assert vr["d10_state"] == "unconfigured"
    assert vr["evidence_boundary"]["source_state"] == "not_built"
    assert vr["records"] == []
    assert vr["total"] == 0

    virals = await client.get("/api/trend-workbench/virals/summary")
    assert virals.status_code == 200, virals.text
    vir = virals.json()
    assert vir["d10_state"] == "unconfigured"
    assert vir["evidence_boundary"]["source_state"] == "not_built"
    assert vir["mechanisms"] == []

    mechanism = await client.get("/api/trend-workbench/virals/mechanisms/F1")
    assert mechanism.status_code == 200, mechanism.text
    mech = mechanism.json()
    assert mech["cluster"] is None
    assert mech["d10_state"] == "unconfigured"
    assert mech["evidence_boundary"]["source_state"] == "not_built"

    overview = await client.get("/api/trend-workbench/overview")
    assert overview.status_code == 200, overview.text
    ov = overview.json()
    assert ov["d10_state"] == "unconfigured"
    assert ov["evidence_boundary"]["source_state"] == "not_built"
    assert ov["voc_highlights"] == []
    assert ov["viral_low_saturation_mechanisms"] == []
    assert set(ov["decision_queue"].keys()) >= {
        "high_heat_unbriefed_hashtags",
        "pending_briefs",
        "pending_drafts",
        "stale_watched_items",
        "total_actionable",
    }


@pytest.mark.asyncio
async def test_virals_summary_snapshot_metrics(client: AsyncClient) -> None:
    resp = await client.get("/api/trend-workbench/virals/summary")
    assert resp.status_code == 200, resp.text
    body = resp.json()

    sample = body["sample_overview"]
    assert sample["n_videos"] == 288
    assert sample["comments_total"] == 47073
    assert sample["comments_parsed"] == 47073
    assert sample["source_status"] == "snapshot_only"
    assert sample["generation_available"] is False
    assert sample["generation_reason_code"] == "source_not_connected"

    warning = body["seasonality_warning"]
    assert warning["halloween_videos"] == 64
    assert warning["halloween_share"] == pytest.approx(0.2222)
    assert warning["halloween_share_pct"] == pytest.approx(22.2)
    assert warning["non_halloween_videos"] == 224
    assert warning["high_tier_total"] == 116
    assert warning["high_tier_non_halloween"] == 71

    mechanisms = body["mechanisms"]
    assert len(mechanisms) == 10
    assert [m["id"] for m in mechanisms] == [f"F{i}" for i in range(1, 11)]
    for mechanism in mechanisms:
        assert mechanism["name"]
        assert mechanism["n_videos"] > 0
        assert isinstance(mechanism["replicability"]["high_share"], float)
        assert mechanism["saturation"]["status_label"]
        assert isinstance(mechanism["is_high_replicable_low_saturation"], bool)
        assert isinstance(mechanism["is_seasonal_skewed"], bool)
        assert mechanism["difficulty_label"]
        assert mechanism["recommendation_label"]
        assert mechanism["summary"]

    # 展示文案不再包含技术术语，但保留原始 source_status 供接口兼容。
    assert "snapshot_only" not in sample["sampling"]
    assert "abi_migtest" not in body["evidence_boundary"]["window"]
    assert "abi_migtest" not in body["evidence_boundary"]["sample"]["basis"]
    boundary_text = " ".join(body["evidence_boundary"]["caveats"])
    for banned in ("snapshot_only", "abi_migtest", "TTL", "min_n=", "G7", "离线夹具"):
        assert banned not in boundary_text

    boundary = body["evidence_boundary"]
    assert boundary["source_state"] == "limited"
    assert boundary["data_mode"] == "snapshot_archive"
    assert boundary["sample_n"] == 288
    assert boundary["min_n"] == 30
    assert boundary["freshness"]["is_stale"] is True
    assert body["d10_state"] == "stale"


@pytest.mark.asyncio
async def test_viral_mechanism_detail_f1_and_f8(client: AsyncClient) -> None:
    for cluster_id in ("F1", "F8", "f1"):
        resp = await client.get(
            f"/api/trend-workbench/virals/mechanisms/{cluster_id}"
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        normalized = cluster_id.upper()
        assert body["cluster"] is not None
        assert body["cluster"]["id"] == normalized
        assert body["cluster"]["name"]

        acts = body["three_act_structure"]
        assert len(acts) == 3
        for act in acts:
            assert act["stage"]
            assert act["goal"]
            assert act["visual_direction"]
            assert act["script_cue"]
            assert act["evidence_anchor"]

        videos = body["representative_videos"]
        assert len(videos) > 0
        assert all(v["video_id"] for v in videos)

        comments = body["linked_comments"]
        assert len(comments) > 0
        assert all(isinstance(c["text"], str) and c["text"].strip() for c in comments)

        adaptations = body["eu_six_country_adaptation"]
        assert len(adaptations) == 6
        assert {item["country_code"] for item in adaptations} == {
            "DE",
            "FR",
            "UK",
            "IT",
            "ES",
            "PL",
        }
        for item in adaptations:
            assert item["disclosure_label"] == EXPECTED_DISCLOSURE_LABELS[
                item["country_code"]
            ]
            assert item["category_fit"]
            assert item["shooting_advice"]

        assert body["evidence_boundary"]["source_state"] == "limited"
        assert body["d10_state"] == "stale"

    unknown = await client.get("/api/trend-workbench/virals/mechanisms/F999")
    assert unknown.status_code == 404


# ---------------------------------------------------------------------------
# 完整简报 -> 双身份草稿 -> 六国披露 -> 锁稿 -> 导出 -> 重生成
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_full_brief_to_draft_flow_with_country_disclosures(
    client: AsyncClient,
) -> None:
    profile = await _create_profile(client)
    profile_id = str(profile["id"])
    primary_id = await _insert_item(
        client,
        keyword="#Milchpumpe",
        normalized_key="milchpumpe",
        profile_id=profile_id,
    )
    second_id = await _insert_item(
        client,
        keyword="#StillenMama",
        normalized_key="stillenmama",
        profile_id=profile_id,
        platform="instagram",
        usage_priority="P1重点推荐",
        heat_score=82.0,
    )

    created = await client.post(
        "/api/trend-workbench/briefs",
        json=await _create_brief_payload(
            client,
            profile_id=profile_id,
            primary_item_id=primary_id,
            # 不传 hashtag_ids，验证自动补齐主话题。
            status="draft",
        ),
    )
    assert created.status_code == 201, created.text
    created_body = created.json()
    assert "evidence_boundary" in created_body
    assert created_body["drafts"] == []
    brief = created_body["brief"]
    brief_id = brief["id"]
    assert brief["profile_id"] == profile_id
    assert brief["profile_name"] == "德国 · 电动吸奶器 StillenMama 档案"
    assert brief["primary_item_keyword"] == "#Milchpumpe"
    assert brief["hashtag_ids"] == [primary_id]
    assert brief["hashtag_keywords"] == ["#Milchpumpe"]
    assert brief["country_code"] == "DE"
    assert brief["locale"] == "de-DE"
    assert brief["applicable_categories"] == ["吸奶器"]
    assert brief["marketing_channels"] == ["红人营销", "UGC"]
    assert brief["status"] == "draft"
    assert brief["draft_count"] == 0
    assert brief["latest_draft_id"] is None
    assert brief["draft_ids"] == []
    completeness = brief["evidence_completeness"]
    assert completeness["has_hashtag"] is True
    assert completeness["has_profile"] is True
    assert completeness["has_voc"] is True
    assert completeness["has_viral"] is True
    assert completeness["ready_count"] == 4
    assert completeness["total_count"] == 4
    assert completeness["missing_sources"] == []

    patched = await client.patch(
        f"/api/trend-workbench/briefs/{brief_id}",
        json={
            "title": "德国吸奶器夜间真实测评（待确认）",
            "status": "pending_approval",
            "hashtag_ids": [primary_id, second_id],
            "hook_three_seconds": "夜里吸奶又慢又不舒服？3 秒进入真实使用体感。",
        },
    )
    assert patched.status_code == 200, patched.text
    patched_brief = patched.json()["brief"]
    assert patched_brief["title"] == "德国吸奶器夜间真实测评（待确认）"
    assert patched_brief["status"] == "pending_approval"
    assert patched_brief["hashtag_ids"] == [primary_id, second_id]
    assert patched_brief["hashtag_keywords"] == ["#Milchpumpe", "#StillenMama"]
    assert patched_brief["evidence_completeness"]["ready_count"] == 4

    for invalid_status in ("approved", "converted_to_draft", "bogus"):
        bad = await client.patch(
            f"/api/trend-workbench/briefs/{brief_id}",
            json={"status": invalid_status},
        )
        assert bad.status_code == 400, bad.text
        assert "invalid_status_transition" in bad.json()["detail"]

    approved = await client.post(
        f"/api/trend-workbench/briefs/{brief_id}/approve",
        json={
            "decided_by": "QA Lead",
            "approval_note": "同意立项并生成脚本草稿",
            "generate_draft": True,
        },
    )
    assert approved.status_code == 200, approved.text
    approved_body = approved.json()
    assert approved_body["evidence_boundary"]["source_state"] == "limited"
    approved_brief = approved_body["brief"]
    assert approved_brief["status"] == "converted_to_draft"
    assert approved_brief["decided_by"] == "QA Lead"
    assert approved_brief["decided_at"] is not None
    assert approved_brief["approval_note"] == "同意立项并生成脚本草稿"
    assert approved_brief["draft_count"] == 1

    draft = approved_body["draft"]
    assert draft is not None
    draft_id = draft["id"]
    assert approved_brief["latest_draft_id"] == draft_id
    assert approved_brief["draft_ids"] == [draft_id]
    assert draft["brief_id"] == brief_id
    assert draft["country_code"] == "DE"
    assert draft["locale"] == "de-DE"
    assert draft["status"] == "pending_signoff"
    assert draft["version"] == 1
    assert draft["embedded_hashtags"] == ["#Milchpumpe", "#StillenMama"]
    assert draft["generation_mode"] == "deterministic_template"
    assert draft["generation_meta"] == {
        "template_engine": "offline_deterministic_v1",
        "llm_used": False,
    }
    assert draft["brief_title"] == "德国吸奶器夜间真实测评（待确认）"
    assert draft["profile_name"] == "德国 · 电动吸奶器 StillenMama 档案"
    assert draft["profile_summary"]["pain_points"] == [
        "wunde Brustwarzen",
        "zu wenig Zeit zum Abpumpen",
    ]
    assert draft["voc_record_ids"] == ["c-1opsx7o", "c-1sn9hb1"]
    assert draft["viral_cluster_id"] == "F8"
    assert len(draft["linked_hashtags"]) == 2
    assert draft["linked_hashtags"][0]["keyword"] == "#Milchpumpe"
    assert draft["linked_hashtags"][0]["usage_priority"] == "P0必须使用"

    koc = draft["koc_script"]
    official = draft["official_script"]
    assert koc["identity_label"] == "素人真实痛点测评号（KOC / 亲历者视角）"
    assert koc["persona"] == "亲历者日常口吻"
    assert koc["commercial_disclosure"] == "Anzeige / Werbung"
    assert "独立隔离展示当地商业合作披露标签" in koc["commercial_disclosure_note"]
    assert "仅记录个人日常使用体感" in koc["safety_boundary_note"]
    assert official["identity_label"] == "品牌官方专业发声号（Official / 专业顾问视角）"
    assert official["persona"] == "育儿产品顾问官方口吻"
    assert official["commercial_disclosure"] == "Anzeige / Werbung"
    assert official["official_channel_marker"] == "品牌自有官方频道 / Official Brand Channel"
    assert "不替代医生诊断、治疗或临床建议" in official["safety_boundary_note"]

    koc_text = " ".join(
        [koc["hook_00_03s"], koc["body_03_20s"], koc["cta_20_30s"]]
    )
    official_text = " ".join(
        [
            official["hook_00_03s"],
            official["body_03_20s"],
            official["cta_20_30s"],
        ]
    )
    for term in (
        "Frauen über 30",
        "wunde Brustwarzen",
        "#Milchpumpe",
        "Nachtfütterung",
        "leise",
        "Doppelpumpe",
        "F8",
    ):
        assert term in koc_text, f"missing {term!r} in KOC script"
    assert "原声编号" not in koc_text
    assert "c-1opsx7o" not in koc_text
    for term in (
        "Elektrische Milchpumpe",
        "吸奶器",
        "Frauen über 30",
        "Nachtfütterung",
        "leise",
        "Doppelpumpe",
        "F8",
    ):
        assert term in official_text, f"missing {term!r} in Official script"
    assert "keine ärztliche Diagnose" in official["body_03_20s"]
    assert "%" not in koc_text
    assert "%" not in official_text

    anchors = draft["fact_anchors"]
    assert len(anchors) >= 8
    assert all(a["verified"] is True for a in anchors)
    assert all(a["source_type"] == "product_profile_native_lexicon" for a in anchors)
    assert all(a["source_id"] == profile_id for a in anchors)
    anchor_values = {a["value"] for a in anchors}
    assert "Elektrische Milchpumpe" in anchor_values
    assert "wunde Brustwarzen" in anchor_values
    assert "Doppelpumpe" in anchor_values
    assert any(a["anchor_id"] == "profile.product_name.0" for a in anchors)
    assert any(a["anchor_id"] == "profile.audience.0" for a in anchors)

    checks = {c["id"]: c for c in draft["disclosure_checks"]}
    assert set(checks.keys()) == {
        "g7_blocked_sentiment_excluded",
        "commercial_disclosure_isolated",
        "fact_anchor_locked",
        "non_medical_safety_boundary",
        "fc_forbidden_conclusions_guard",
        "no_auto_publish",
    }
    assert all(c["passed"] is True for c in checks.values())
    assert "仅使用真实评论原句" in checks["g7_blocked_sentiment_excluded"]["detail"]
    assert "不计算总体情绪百分比" in checks["g7_blocked_sentiment_excluded"]["detail"]
    assert "G7" not in checks["g7_blocked_sentiment_excluded"]["detail"]
    assert "Anzeige / Werbung" in checks["commercial_disclosure_isolated"]["detail"]
    assert "已核对" in checks["fc_forbidden_conclusions_guard"]["detail"]
    assert "无自动发布" in checks["fc_forbidden_conclusions_guard"]["detail"]
    assert "FC-01" not in checks["fc_forbidden_conclusions_guard"]["detail"]

    checklist = draft["approval_checklist"]
    assert [item["id"] for item in checklist] == EXPECTED_CHECKLIST_IDS
    assert all(item["checked"] is False for item in checklist)
    assert all(item["required"] is True for item in checklist)
    assert "Anzeige / Werbung" in checklist[1]["label"]

    brief_detail = await client.get(f"/api/trend-workbench/briefs/{brief_id}")
    assert brief_detail.status_code == 200
    detail_body = brief_detail.json()
    assert detail_body["brief"]["draft_count"] == 1
    assert len(detail_body["drafts"]) == 1
    assert detail_body["drafts"][0]["id"] == draft_id
    assert "evidence_boundary" in detail_body

    # 六国当地商业披露标签覆盖：通过创建国家覆盖草稿逐一验证。
    locale_by_country = {
        "DE": "de-DE",
        "FR": "fr-FR",
        "UK": "en-GB",
        "ES": "es-ES",
        "IT": "it-IT",
        "PL": "pl-PL",
    }
    for country_code, locale in locale_by_country.items():
        override = await client.post(
            "/api/trend-workbench/drafts",
            json={
                "brief_id": brief_id,
                "country_code": country_code,
                "locale": locale,
            },
        )
        assert override.status_code == 201, override.text
        override_body = override.json()
        assert "evidence_boundary" in override_body
        country_draft = override_body["draft"]
        expected_label = EXPECTED_DISCLOSURE_LABELS[country_code]
        assert country_draft["country_code"] == country_code
        assert country_draft["locale"] == locale
        assert country_draft["koc_script"]["commercial_disclosure"] == expected_label
        assert country_draft["official_script"]["commercial_disclosure"] == expected_label
        disclosure_item = next(
            item
            for item in country_draft["approval_checklist"]
            if item["id"] == "local_disclosure_placed"
        )
        assert expected_label in disclosure_item["label"]
        assert country_draft["version"] == 1
        assert country_draft["status"] == "pending_signoff"
        # 各国口播稿应携带原生产品档案词素，且不出现 G7 百分比。
        combined = json.dumps(
            [country_draft["koc_script"], country_draft["official_script"]],
            ensure_ascii=False,
        )
        assert "%" not in combined
        assert "Elektrische Milchpumpe" in combined


@pytest.mark.asyncio
async def test_brief_export_markdown_json_and_validation(
    client: AsyncClient,
) -> None:
    setup = await _setup_approved_brief(client)
    brief_id = str(setup["brief_id"])

    md_resp = await client.get(
        f"/api/trend-workbench/briefs/{brief_id}/export",
        params={"format": "md"},
    )
    assert md_resp.status_code == 200, md_resp.text
    assert md_resp.headers["content-type"].startswith("text/markdown")
    assert "attachment" in md_resp.headers["content-disposition"]
    assert md_resp.headers["content-disposition"].endswith('.md"')
    md_text = md_resp.text
    assert "选题单" in md_text
    assert "德国吸奶器真实测评：职场妈妈夜间哺乳痛点" in md_text
    assert "德国 · 电动吸奶器 StillenMama 档案" in md_text
    assert "已齐备：4 / 4" in md_text
    assert "## 绑定 Hashtags" in md_text
    assert "#StillenMama" in md_text
    assert "F8" in md_text
    assert "c-1opsx7o" in md_text
    assert EXPORT_IRON_LAW in md_text
    assert "\u2014" not in md_text
    assert "%" not in md_text
    for banned in (
        "G7",
        "metric_rows",
        "离线夹具",
        "话题雷达",
        "拍板",
        "双身份",
        "NFC",
        "7 要素",
        "机制族",
    ):
        assert banned not in md_text

    json_resp = await client.get(
        f"/api/trend-workbench/briefs/{brief_id}/export",
        params={"format": "json"},
    )
    assert json_resp.status_code == 200, json_resp.text
    assert json_resp.headers["content-type"].startswith("application/json")
    assert json_resp.headers["content-disposition"].endswith('.json"')
    export_payload = json_resp.json()
    assert set(export_payload.keys()) == {
        "brief",
        "evidence_boundary",
        "exported_at",
    }
    assert export_payload["brief"]["id"] == brief_id
    assert (
        export_payload["brief"]["title"] == "德国吸奶器真实测评：职场妈妈夜间哺乳痛点"
    )
    assert export_payload["brief"]["evidence_completeness"]["ready_count"] == 4
    assert export_payload["evidence_boundary"]["source_state"] == "limited"

    invalid_export = await client.get(
        f"/api/trend-workbench/briefs/{brief_id}/export",
        params={"format": "pdf"},
    )
    assert invalid_export.status_code == 400

    missing = await client.get(
        f"/api/trend-workbench/briefs/{uuid.uuid4()}/export",
        params={"format": "md"},
    )
    assert missing.status_code == 404


@pytest.mark.asyncio
async def test_draft_lock_gate_export_and_regenerate(client: AsyncClient) -> None:
    setup = await _setup_approved_brief(client)
    brief_id = str(setup["brief_id"])
    draft_id = str(setup["draft_id"])

    # 未勾选或勾选不全禁止锁稿。
    empty_lock = await client.post(
        f"/api/trend-workbench/drafts/{draft_id}/lock",
        json={"approval_checklist": []},
    )
    assert empty_lock.status_code == 400, empty_lock.text
    assert "定稿核对项尚未全部勾选" in empty_lock.json()["detail"]

    partial_lock = await client.post(
        f"/api/trend-workbench/drafts/{draft_id}/lock",
        json={
            "approval_checklist": [
                {"id": "native_oral_proofread", "checked": True},
                {"id": "local_disclosure_placed", "checked": True},
                {"id": "fact_anchor_verified", "checked": True},
                {"id": "safety_and_g7_guard", "checked": False},
            ]
        },
    )
    assert partial_lock.status_code == 400

    # 通过 PATCH 勾选一项：不应触发内容版本递增。
    patched_one = await client.patch(
        f"/api/trend-workbench/drafts/{draft_id}",
        json={
            "approval_checklist": [
                {"id": "native_oral_proofread", "checked": True}
            ]
        },
    )
    assert patched_one.status_code == 200, patched_one.text
    patched_one_draft = patched_one.json()["draft"]
    assert patched_one_draft["version"] == 1
    assert patched_one_draft["approval_checklist"][0]["checked"] is True
    assert patched_one_draft["checklist_checked_count"] == 1

    # 脚本编辑：版本 +1。
    edited = await client.patch(
        f"/api/trend-workbench/drafts/{draft_id}",
        json={
            "koc_script": {
                "hook_00_03s": "夜里吸奶手忙脚乱？先看我的真实夜间体感。",
                "body_03_20s": "职场妈妈夜间哺乳时间紧，我在家记录实际使用体感。",
            },
            "official_script": {
                "cta_20_30s": "查看品牌官方频道与产品说明书，按说明在成人看护下使用。",
            },
        },
    )
    assert edited.status_code == 200, edited.text
    edited_draft = edited.json()["draft"]
    assert edited_draft["version"] == 2
    assert (
        edited_draft["koc_script"]["hook_00_03s"]
        == "夜里吸奶手忙脚乱？先看我的真实夜间体感。"
    )
    assert edited_draft["koc_script"]["identity_label"] == (
        "素人真实痛点测评号（KOC / 亲历者视角）"
    )
    assert "查看品牌官方频道" in edited_draft["official_script"]["cta_20_30s"]
    # 编辑脚本后人工复选状态保持，仍需显式全部勾选。
    assert edited_draft["approval_checklist"][0]["checked"] is True

    # 通过锁稿载荷提交其余三项并锁稿。
    locked = await client.post(
        f"/api/trend-workbench/drafts/{draft_id}/lock",
        json={
            "approval_checklist": [
                {"id": "native_oral_proofread", "checked": True},
                {"id": "local_disclosure_placed", "checked": True},
                {"id": "fact_anchor_verified", "checked": True},
                {"id": "safety_and_g7_guard", "checked": True},
            ],
            "locked_by": "Lead Reviewer",
        },
    )
    assert locked.status_code == 200, locked.text
    locked_draft = locked.json()["draft"]
    assert locked_draft["status"] == "locked"
    assert locked_draft["locked_by"] == "Lead Reviewer"
    assert locked_draft["locked_at"] is not None
    assert locked_draft["checklist_checked_count"] == 4
    assert locked_draft["ready_to_lock"] is False
    assert all(item["checked"] is True for item in locked_draft["approval_checklist"])
    assert locked.json()["evidence_boundary"]["source_state"] == "limited"

    # 已锁稿幂等返回 200，不重置锁稿信息。
    idempotent = await client.post(
        f"/api/trend-workbench/drafts/{draft_id}/lock",
        json={
            "approval_checklist": [
                {"id": "native_oral_proofread", "checked": True},
                {"id": "local_disclosure_placed", "checked": True},
                {"id": "fact_anchor_verified", "checked": True},
                {"id": "safety_and_g7_guard", "checked": True},
            ]
        },
    )
    assert idempotent.status_code == 200
    assert idempotent.json()["draft"]["status"] == "locked"
    assert idempotent.json()["draft"]["locked_by"] == "Lead Reviewer"

    # 锁稿后禁止编辑、重生成。
    edit_locked = await client.patch(
        f"/api/trend-workbench/drafts/{draft_id}",
        json={"koc_script": {"hook_00_03s": "不允许修改"}},
    )
    assert edit_locked.status_code == 409
    assert edit_locked.json()["detail"] == "draft_locked"

    regen_locked = await client.post(
        f"/api/trend-workbench/drafts/{draft_id}/regenerate",
        json={"preserve_checklist": False},
    )
    assert regen_locked.status_code == 409
    assert regen_locked.json()["detail"] == "draft_locked"

    # Markdown 导出。
    md_resp = await client.get(
        f"/api/trend-workbench/drafts/{draft_id}/export",
        params={"format": "md"},
    )
    assert md_resp.status_code == 200, md_resp.text
    assert md_resp.headers["content-type"].startswith("text/markdown")
    assert "attachment" in md_resp.headers["content-disposition"]
    assert md_resp.headers["content-disposition"].endswith('.md"')
    md_text = md_resp.text
    assert "德国吸奶器真实测评" in md_text
    assert "Anzeige / Werbung" in md_text
    assert "#Milchpumpe" in md_text
    assert "素人真实痛点测评号（KOC / 亲历者视角）" in md_text
    assert "品牌官方专业发声号（Official / 专业顾问视角）" in md_text
    assert "Elektrische Milchpumpe" in md_text
    assert "Lead Reviewer" in md_text
    assert "native_oral_proofread" in md_text
    assert EXPORT_IRON_LAW in md_text
    assert "\u2014" not in md_text
    assert "%" not in md_text
    for banned in (
        "G7",
        "metric_rows",
        "离线夹具",
        "话题雷达",
        "拍板",
        "双身份",
        "NFC",
        "7 要素",
        "生成模式",
    ):
        assert banned not in md_text

    # JSON 导出。
    json_resp = await client.get(
        f"/api/trend-workbench/drafts/{draft_id}/export",
        params={"format": "json"},
    )
    assert json_resp.status_code == 200, json_resp.text
    assert json_resp.headers["content-type"].startswith("application/json")
    assert json_resp.headers["content-disposition"].endswith('.json"')
    export_payload = json_resp.json()
    assert set(export_payload.keys()) == {
        "draft",
        "brief_summary",
        "evidence_boundary",
        "exported_at",
    }
    assert export_payload["draft"]["id"] == draft_id
    assert export_payload["brief_summary"]["id"] == brief_id
    assert export_payload["brief_summary"]["title"] == "德国吸奶器真实测评：职场妈妈夜间哺乳痛点"
    assert export_payload["evidence_boundary"]["source_state"] == "limited"

    invalid_export = await client.get(
        f"/api/trend-workbench/drafts/{draft_id}/export",
        params={"format": "pdf"},
    )
    assert invalid_export.status_code == 400

    # 新建未锁草稿：NFC 标签归一、重生成版本递增与 preserve_checklist。
    fresh = await client.post(
        "/api/trend-workbench/drafts",
        json={"brief_id": brief_id},
    )
    assert fresh.status_code == 201, fresh.text
    fresh_id = fresh.json()["draft"]["id"]
    assert fresh.json()["draft"]["version"] == 1
    assert fresh.json()["draft"]["status"] == "pending_signoff"

    nfd_hashtag = unicodedata.normalize("NFD", "#Flaschenwärmer")
    normalized_edit = await client.patch(
        f"/api/trend-workbench/drafts/{fresh_id}",
        json={"embedded_hashtags": [nfd_hashtag, "Flaschenwärmer", "#milchpumpe"]},
    )
    assert normalized_edit.status_code == 200, normalized_edit.text
    normalized_draft = normalized_edit.json()["draft"]
    assert normalized_draft["version"] == 2
    assert normalized_draft["embedded_hashtags"] == [
        unicodedata.normalize("NFC", "#Flaschenwärmer"),
        "#milchpumpe",
    ]

    check_one = await client.patch(
        f"/api/trend-workbench/drafts/{fresh_id}",
        json={
            "approval_checklist": [
                {"id": "local_disclosure_placed", "checked": True}
            ]
        },
    )
    assert check_one.status_code == 200
    assert check_one.json()["draft"]["version"] == 2

    regenerated = await client.post(
        f"/api/trend-workbench/drafts/{fresh_id}/regenerate",
        json={},
    )
    assert regenerated.status_code == 200, regenerated.text
    regenerated_draft = regenerated.json()["draft"]
    assert regenerated_draft["version"] == 3
    assert regenerated_draft["status"] == "pending_signoff"
    assert all(
        item["checked"] is False for item in regenerated_draft["approval_checklist"]
    )
    assert regenerated_draft["koc_script"]["body_03_20s"]

    check_again = await client.patch(
        f"/api/trend-workbench/drafts/{fresh_id}",
        json={
            "approval_checklist": [
                {"id": "safety_and_g7_guard", "checked": True}
            ]
        },
    )
    assert check_again.status_code == 200

    preserved = await client.post(
        f"/api/trend-workbench/drafts/{fresh_id}/regenerate",
        json={"preserve_checklist": True},
    )
    assert preserved.status_code == 200, preserved.text
    preserved_draft = preserved.json()["draft"]
    assert preserved_draft["version"] == 4
    kept = {
        item["id"]: item["checked"] for item in preserved_draft["approval_checklist"]
    }
    assert kept["safety_and_g7_guard"] is True
    assert kept["native_oral_proofread"] is False


@pytest.mark.asyncio
async def test_workspace_isolation_for_briefs_and_drafts(client: AsyncClient) -> None:
    setup = await _setup_approved_brief(client)
    brief_id = str(setup["brief_id"])
    draft_id = str(setup["draft_id"])
    assert _OWNER_ID is not None
    assert _WORKSPACE_ID is not None

    session_factory = client.session_factory  # type: ignore[attr-defined]
    async with session_factory() as session:
        other = Workspace(
            name="Other Workspace",
            slug="other-workspace",
            owner_id=_OWNER_ID,
        )
        session.add(other)
        await session.flush()
        session.add(
            WorkspaceMember(
                workspace_id=other.id,
                user_id=_OWNER_ID,
                role="owner",
            )
        )
        await session.commit()
        other_id = other.id

    client.cookies.set("active_workspace", str(other_id))
    try:
        assert (await client.get(f"/api/trend-workbench/briefs/{brief_id}")).status_code == 404
        assert (
            await client.patch(
                f"/api/trend-workbench/briefs/{brief_id}",
                json={"title": "越权修改"},
            )
        ).status_code == 404
        assert (
            await client.post(f"/api/trend-workbench/briefs/{brief_id}/approve", json={})
        ).status_code == 404
        assert (await client.get(f"/api/trend-workbench/drafts/{draft_id}")).status_code == 404
        assert (
            await client.patch(
                f"/api/trend-workbench/drafts/{draft_id}",
                json={"koc_script": {"hook_00_03s": "越权修改"}},
            )
        ).status_code == 404
        assert (
            await client.post(f"/api/trend-workbench/drafts/{draft_id}/regenerate", json={})
        ).status_code == 404
        assert (
            await client.post(
                f"/api/trend-workbench/drafts/{draft_id}/lock",
                json={"approval_checklist": []},
            )
        ).status_code == 404
        assert (
            await client.get(
                f"/api/trend-workbench/drafts/{draft_id}/export",
                params={"format": "md"},
            )
        ).status_code == 404
        assert (
            await client.get(
                f"/api/trend-workbench/briefs/{brief_id}/export",
                params={"format": "md"},
            )
        ).status_code == 404

        briefs = await client.get("/api/trend-workbench/briefs")
        assert briefs.status_code == 200
        assert briefs.json()["total"] == 0
        assert briefs.json()["items"] == []

        drafts = await client.get("/api/trend-workbench/drafts")
        assert drafts.status_code == 200
        assert drafts.json()["total"] == 0
        assert drafts.json()["items"] == []
    finally:
        client.cookies.set("active_workspace", str(_WORKSPACE_ID))

    # 原工作区仍可正常访问。
    own = await client.get(f"/api/trend-workbench/briefs/{brief_id}")
    assert own.status_code == 200
    assert own.json()["brief"]["id"] == brief_id


@pytest.mark.asyncio
async def test_overview_decision_queue_metrics_coverage_and_boundaries(
    client: AsyncClient,
) -> None:
    profile = await _create_profile(client)
    profile_id = str(profile["id"])
    now = datetime.now(UTC)

    unbriefed_p0 = await _insert_item(
        client,
        keyword="#UnbriefedP0",
        normalized_key="unbriefedp0",
        profile_id=profile_id,
        usage_priority="P0必须使用",
        heat_score=95.0,
        last_collected_at=now,
    )
    briefed_p0 = await _insert_item(
        client,
        keyword="#BriefedP0",
        normalized_key="briefedp0",
        profile_id=profile_id,
        usage_priority="P0必须使用",
        heat_score=92.0,
        last_collected_at=now,
    )
    draft_item = await _insert_item(
        client,
        keyword="#DraftItemP1",
        normalized_key="draftitemp1",
        profile_id=profile_id,
        usage_priority="P1重点推荐",
        heat_score=85.0,
        last_collected_at=now,
    )
    stale_none = await _insert_item(
        client,
        keyword="#StaleNever",
        normalized_key="staleNever",
        profile_id=profile_id,
        usage_priority="P2灵活选用",
        status="monitored",
        heat_score=40.0,
        last_collected_at=None,
    )
    stale_old = await _insert_item(
        client,
        keyword="#StaleOld",
        normalized_key="staleold",
        profile_id=profile_id,
        usage_priority="P2灵活选用",
        status="monitored",
        heat_score=45.0,
        last_collected_at=now - timedelta(hours=48),
    )
    live_item = await _insert_item(
        client,
        keyword="#LiveHybridItem",
        normalized_key="livehybriditem",
        platform="youtube",
        locale="en-GB",
        country_code="UK",
        category_line="beauty",
        applicable_categories=["护肤"],
        usage_priority="P2灵活选用",
        status="monitored",
        heat_score=60.0,
        last_collected_at=now,
        data_origin="live_hybrid",
    )
    facebook_stale = await _insert_item(
        client,
        keyword="#FacebookManual",
        normalized_key="facebookmanual",
        platform="facebook",
        locale="en-GB",
        country_code="UK",
        category_line="beauty",
        applicable_categories=["护肤"],
        usage_priority="P2灵活选用",
        status="monitored",
        heat_score=35.0,
        last_collected_at=now - timedelta(hours=72),
    )

    pending_brief_resp = await client.post(
        "/api/trend-workbench/briefs",
        json=await _create_brief_payload(
            client,
            profile_id=profile_id,
            primary_item_id=briefed_p0,
            voc_record_ids=["c-1opsx7o"],
            viral_cluster_id="F8",
            title="待拍板简报",
            status="pending_approval",
        ),
    )
    assert pending_brief_resp.status_code == 201, pending_brief_resp.text
    pending_brief_id = pending_brief_resp.json()["brief"]["id"]

    second_brief_resp = await client.post(
        "/api/trend-workbench/briefs",
        json=await _create_brief_payload(
            client,
            profile_id=profile_id,
            primary_item_id=draft_item,
            voc_record_ids=["c-1sn9hb1"],
            viral_cluster_id="F1",
            title="已转草稿简报",
            status="pending_approval",
        ),
    )
    assert second_brief_resp.status_code == 201, second_brief_resp.text
    second_brief_id = second_brief_resp.json()["brief"]["id"]
    approved_second = await client.post(
        f"/api/trend-workbench/briefs/{second_brief_id}/approve",
        json={"decided_by": "Overview Tester", "generate_draft": True},
    )
    assert approved_second.status_code == 200, approved_second.text
    pending_draft_id = approved_second.json()["draft"]["id"]

    overview_resp = await client.get("/api/trend-workbench/overview")
    assert overview_resp.status_code == 200, overview_resp.text
    overview = overview_resp.json()

    assert overview["d10_state"] == "stale"
    boundary = overview["evidence_boundary"]
    assert boundary["source_state"] == "limited"
    assert boundary["data_mode"] == "snapshot_archive"
    assert boundary["sample_n"] == 423
    assert boundary["min_n"] == 30
    assert boundary["freshness"]["is_stale"] is True
    caveat_text = " ".join(boundary["caveats"])
    assert "1/7" in caveat_text
    assert "并非全部为示例数据" in caveat_text
    assert "1/7" in boundary["window"]
    assert "实时采集 1/7" in boundary["sample"]["basis"]
    overview_boundary_text = " ".join(
        [boundary["window"], boundary["sample"]["basis"], *boundary["caveats"]]
    )
    for banned in ("离线夹具", "实网", "G7", "metric_rows", "人工拍板"):
        assert banned not in overview_boundary_text

    queue = overview["decision_queue"]
    unbriefed = queue["high_heat_unbriefed_hashtags"]
    assert [entry["id"] for entry in unbriefed] == [unbriefed_p0]
    assert unbriefed[0]["keyword"] == "#UnbriefedP0"
    assert unbriefed[0]["action_href"] == f"/briefs?item_id={unbriefed_p0}"
    assert unbriefed[0]["usage_priority"] == "P0必须使用"
    assert unbriefed[0]["heat_score"] == pytest.approx(95.0)
    assert briefed_p0 not in [entry["id"] for entry in unbriefed]
    assert draft_item not in [entry["id"] for entry in unbriefed]

    pending_briefs = queue["pending_briefs"]
    assert [entry["id"] for entry in pending_briefs] == [pending_brief_id]
    assert (
        pending_briefs[0]["action_href"]
        == f"/briefs?brief_id={pending_brief_id}"
    )
    assert pending_briefs[0]["title"] == "待拍板简报"
    assert pending_briefs[0]["evidence_completeness"]["ready_count"] == 4

    pending_drafts = queue["pending_drafts"]
    assert [entry["id"] for entry in pending_drafts] == [pending_draft_id]
    assert (
        pending_drafts[0]["action_href"]
        == f"/drafts?draft_id={pending_draft_id}"
    )
    assert pending_drafts[0]["title"] == "已转草稿简报"
    assert pending_drafts[0]["country_code"] == "DE"
    assert pending_drafts[0]["locale"] == "de-DE"
    assert pending_drafts[0]["version"] == 1
    assert pending_drafts[0]["checklist_progress"] == "0/4"
    assert pending_drafts[0]["checklist_checked_count"] == 0
    assert pending_drafts[0]["checklist_total_count"] == 4

    stale_items = queue["stale_watched_items"]
    assert {entry["id"] for entry in stale_items} == {stale_none, stale_old}
    assert facebook_stale not in {entry["id"] for entry in stale_items}
    assert all(entry["platform"].lower() != "facebook" for entry in stale_items)
    assert all(entry["action_href"] == "/watchlist" for entry in stale_items)
    stale_none_entry = next(e for e in stale_items if e["id"] == stale_none)
    assert stale_none_entry["last_collected_at"] is None
    assert stale_none_entry["freshness_status"] == "unevaluated"
    stale_old_entry = next(e for e in stale_items if e["id"] == stale_old)
    assert stale_old_entry["freshness_status"] == "stale"
    assert stale_old_entry["stale_hours"] >= 47.0

    assert queue["total_actionable"] == (
        len(unbriefed)
        + len(pending_briefs)
        + len(pending_drafts)
        + len(stale_items)
    )

    metrics = overview["metrics"]
    assert metrics["unbriefed_p0_p1_count"] == len(unbriefed)
    assert metrics["pending_brief_count"] == 1
    assert metrics["pending_draft_count"] == 1
    assert metrics["stale_watched_count"] == 2
    assert metrics["active_profile_count"] == 1
    assert metrics["brief_total"] == 2
    assert metrics["draft_total"] == 1
    assert metrics["locked_draft_count"] == 0
    assert metrics["voc_g7_blocked"] is True
    assert metrics["topic_radar_total_count"] == 7
    assert metrics["topic_radar_live_count"] == 1
    assert metrics["active_topic_provider"] == resolve_active_topic_provider()
    assert metrics["network_mode"] == get_settings().effective_collection_network_mode
    assert live_item not in {entry["id"] for entry in queue["stale_watched_items"]}

    highlights = overview["voc_highlights"]
    assert 1 <= len(highlights) <= 4
    for record in highlights:
        assert record["canonical_id"]
        assert record["pain_mechanism_criterion"]
        assert record["reusable_hook_3s"]

    low_sat = overview["viral_low_saturation_mechanisms"]
    assert len(low_sat) == 3
    assert all(item["cluster_id"] for item in low_sat)
    assert all(item["name"] for item in low_sat)
    assert all(item.get("status_label") for item in low_sat)
    assert all(item.get("difficulty_label") for item in low_sat)
    assert all(item.get("recommendation_label") for item in low_sat)
    assert all(item.get("replicability") for item in low_sat)
    sort_keys = [
        (
            1 if item.get("is_high_replicable_low_saturation") else 0,
            float(item["replicability"]["high_share"]),
        )
        for item in low_sat
    ]
    assert sort_keys == sorted(sort_keys, reverse=True)
    assert low_sat[0]["cluster_id"] == "F5"
    assert low_sat[1]["cluster_id"] == "F2"

    coverage = overview["profile_coverage"]
    entry = next(item for item in coverage if item["profile_id"] == profile_id)
    assert entry["name"] == "德国 · 电动吸奶器 StillenMama 档案"
    assert entry["country_code"] == "DE"
    assert entry["target_locale"] == "de-DE"
    assert entry["sub_category"] == "吸奶器"
    assert entry["product_name"] == "Elektrische Milchpumpe"
    assert entry["hashtag_count"] == 5
    assert entry["p0_p1_count"] == 3
    assert entry["brief_count"] == 2
    assert entry["draft_count"] == 1
    assert entry["coverage_status"] == "covered"
    assert entry["action_href"] == "/profiles"

    # 退回补充证据（rejected）后，被该简报引用的 P0 话题重新回到待立项队列。
    rejected = await client.patch(
        f"/api/trend-workbench/briefs/{pending_brief_id}",
        json={"status": "rejected", "rejection_reason": "补充反证后再报"},
    )
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["brief"]["status"] == "rejected"
    assert rejected.json()["brief"]["rejection_reason"] == "补充反证后再报"

    overview_after = (await client.get("/api/trend-workbench/overview")).json()
    unbriefed_after = [
        entry["id"]
        for entry in overview_after["decision_queue"]["high_heat_unbriefed_hashtags"]
    ]
    assert unbriefed_p0 in unbriefed_after
    assert briefed_p0 in unbriefed_after
    assert unbriefed_after == [unbriefed_p0, briefed_p0]
    assert overview_after["metrics"]["pending_brief_count"] == 0
    assert overview_after["metrics"]["unbriefed_p0_p1_count"] == 2


@pytest.mark.asyncio
async def test_overview_all_offline_boundary_and_facebook_stale_exclusion(
    client: AsyncClient,
) -> None:
    now = datetime.now(UTC)
    offline_stale = await _insert_item(
        client,
        keyword="#OfflineStale",
        normalized_key="offlinestale",
        usage_priority="P2灵活选用",
        status="monitored",
        heat_score=40.0,
        last_collected_at=now - timedelta(hours=30),
        data_origin="offline_fixture",
    )
    facebook_stale = await _insert_item(
        client,
        keyword="#FacebookManual",
        normalized_key="facebookmanual",
        platform="facebook",
        usage_priority="P2灵活选用",
        status="monitored",
        heat_score=35.0,
        last_collected_at=None,
    )

    resp = await client.get("/api/trend-workbench/overview")
    assert resp.status_code == 200, resp.text
    overview = resp.json()

    stale_items = overview["decision_queue"]["stale_watched_items"]
    assert [entry["id"] for entry in stale_items] == [offline_stale]
    assert facebook_stale not in {entry["id"] for entry in stale_items}

    metrics = overview["metrics"]
    assert metrics["stale_watched_count"] == 1
    assert metrics["topic_radar_total_count"] == 2
    assert metrics["topic_radar_live_count"] == 0
    assert metrics["active_topic_provider"] == resolve_active_topic_provider()
    assert metrics["network_mode"] == get_settings().effective_collection_network_mode

    assert overview["d10_state"] == "stale"
    boundary = overview["evidence_boundary"]
    assert boundary["source_state"] == "limited"
    assert boundary["data_mode"] == "snapshot_archive"
    assert boundary["sample_n"] == 423
    assert boundary["min_n"] == 30
    assert boundary["freshness"]["is_stale"] is True
    caveat_text = " ".join(boundary["caveats"])
    assert "当前话题词库为示例数据" in caveat_text
    assert "live=" not in caveat_text
    assert "live=" not in boundary["window"]
    assert "topic_radar live=" not in boundary["sample"]["basis"]

# ---------------------------------------------------------------------------
# UX-3 自然文案与术语扫描
# ---------------------------------------------------------------------------

_UX3_VOC_BANNED_TEMPLATES = (
    "用户自述孕期腰腹重力承载压力",
    "核心物理诉求聚焦于",
    "具备第一人称完整佩戴体验",
    "力学反馈",
    "核心物理诉求",
    "视觉锚点",
    "离线夹具",
    "G7",
    "metric_rows",
    "min_n=",
    "trend_content_briefs",
    "trend_identity_drafts",
    "7 要素",
)

_UX3_VOC_BANNED_JARGON = re.compile(r"离线夹具|G7 BLOCKED|7 要素")


def _synthetic_voc_copy(
    title: str, body: str, *, source: str = "reddit"
) -> tuple[str, str, str]:
    cn = {
        "canonical_id": "synthetic-voc",
        "title": title,
        "text": body,
        "source": source,
        "source_meta": {},
    }
    cd: dict[str, list[str]] = {"codes_hit": []}
    key = _match_voc_rule(_build_voc_context(cn, cd))["key"]
    return (
        key,
        _derive_pain_mechanism_criterion(cn, cd),
        _derive_reusable_hook_3s(cn, cd),
    )


@pytest.mark.asyncio
async def test_voc_records_natural_copy_and_synthetic_detectors(
    client: AsyncClient,
) -> None:
    records: list[dict[str, object]] = []
    offset = 0
    while True:
        resp = await client.get(
            "/api/trend-workbench/voc/records",
            params={"limit": 200, "offset": offset},
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        page = body["records"]
        assert isinstance(page, list) and page
        records.extend(page)
        offset += len(page)
        if offset >= body["total"]:
            break
    assert len(records) == 423

    summaries = [str(r["pain_mechanism_criterion"]).strip() for r in records]
    hooks = [str(r["reusable_hook_3s"]).strip() for r in records]
    assert all(summaries)
    assert all(hooks)
    assert len(set(summaries)) == 423
    assert len(set(hooks)) == 423
    for text_value in (*summaries, *hooks):
        assert "；" not in text_value and ";" not in text_value
        assert re.search(r"[A-Za-z]{2,}", text_value) is None
        for phrase in _UX3_VOC_BANNED_TEMPLATES:
            assert phrase not in text_value
        assert _UX3_VOC_BANNED_JARGON.search(text_value) is None
    assert len({s[:6] for s in summaries}) >= 60
    assert len({h[:6] for h in hooks}) >= 70

    # 合成样本 1：夜间吸奶器噪音（中英文）。
    en_pump_key, en_pump_summary, en_pump_hook = _synthetic_voc_copy(
        "Night pumping noise",
        "The breast pump is too loud and wakes the baby every night during night feeds",
    )
    assert en_pump_key == "pump_noise"
    assert "吸奶" in en_pump_summary and "吸奶" in en_pump_hook
    assert ("吵" in en_pump_summary) or ("响" in en_pump_summary)
    zh_pump_key, zh_pump_summary, zh_pump_hook = _synthetic_voc_copy(
        "夜间吸奶器太吵",
        "半夜起来吸奶，吸奶器声音很大，好不容易哄睡的宝宝又被吵醒",
    )
    assert zh_pump_key == "pump_noise"
    assert "吸奶" in zh_pump_summary and "吸奶" in zh_pump_hook
    for text_value in (en_pump_summary, en_pump_hook, zh_pump_summary, zh_pump_hook):
        assert re.search(r"[A-Za-z]{2,}", text_value) is None
        for phrase in _UX3_VOC_BANNED_TEMPLATES:
            assert phrase not in text_value

    # 合成样本 2：外出温奶太慢（中英文）。
    en_warmer_key, en_warmer_summary, en_warmer_hook = _synthetic_voc_copy(
        "Bottle warmer too slow",
        "Bottle warmer takes forever when we are out and about, baby is waiting",
    )
    assert en_warmer_key == "bottle_warmer_slow"
    assert "温奶器" in en_warmer_summary
    assert "温奶器" in en_warmer_hook
    zh_warmer_key, zh_warmer_summary, zh_warmer_hook = _synthetic_voc_copy(
        "外出温奶太慢",
        "出门带娃用温奶器热奶要等很久，宝宝饿得直哭，实在太慢了",
    )
    assert zh_warmer_key == "bottle_warmer_slow"
    assert "温奶器" in zh_warmer_summary
    assert "温奶器" in zh_warmer_hook
    for text_value in (
        en_warmer_summary,
        en_warmer_hook,
        zh_warmer_summary,
        zh_warmer_hook,
    ):
        assert re.search(r"[A-Za-z]{2,}", text_value) is None
        for phrase in _UX3_VOC_BANNED_TEMPLATES:
            assert phrase not in text_value


@pytest.mark.asyncio
async def test_virals_ux3_labels_three_act_and_natural_copy(
    client: AsyncClient,
) -> None:
    summary_resp = await client.get("/api/trend-workbench/virals/summary")
    assert summary_resp.status_code == 200, summary_resp.text
    summary = summary_resp.json()

    assert summary["sample_overview"]["n_videos"] == 288
    assert summary["seasonality_warning"]["halloween_share_pct"] == pytest.approx(22.2)
    assert summary["sample_overview"]["source_status"] == "snapshot_only"
    assert summary["sample_overview"]["generation_available"] is False
    sampling = summary["sample_overview"]["sampling"]
    assert "hashtag" not in sampling.lower()
    assert "top20" not in sampling.lower()
    assert "snapshot_only" not in summary["seasonality_warning"]["note"]
    assert "偏态" not in summary["seasonality_warning"]["note"]

    mechanisms = summary["mechanisms"]
    assert len(mechanisms) == 10
    allowed_difficulties = {
        "上手容易",
        "需要出镜演技",
        "需要实拍演示",
        "需要后期剪辑",
        "需要专业测评",
        "需要家庭场景配合",
    }
    allowed_recommendations = {
        "优先尝试",
        "值得试拍",
        "节日热点",
        "稳健常青",
        "谨慎跟拍",
    }
    jargon = re.compile(r"离线夹具|G7 BLOCKED|黄金钩子|回测|留存率|复刻率|因果|口径|红海|机制族")
    for mechanism in mechanisms:
        assert mechanism["difficulty_label"] in allowed_difficulties
        assert mechanism["recommendation_label"] in allowed_recommendations
        assert mechanism["summary"].strip()
        assert mechanism["status_label"].strip()
        assert jargon.search(mechanism["summary"]) is None
        assert jargon.search(mechanism["status_label"]) is None
        assert mechanism["saturation"]["status_label"] == mechanism["status_label"]
        assert mechanism["saturation"]["summary"] == mechanism["summary"]
        assert isinstance(mechanism["replicability"]["high_share"], float)
        assert isinstance(mechanism["is_high_replicable_low_saturation"], bool)
        assert isinstance(mechanism["is_seasonal_skewed"], bool)

    boundary_text = " ".join(
        [
            summary["evidence_boundary"]["window"],
            summary["evidence_boundary"]["sample"]["basis"],
            *summary["evidence_boundary"]["caveats"],
        ]
    )
    for banned in ("snapshot_only", "abi_migtest", "TTL", "min_n=", "G7", "离线夹具"):
        assert banned not in boundary_text

    expected_stages = ["0-3 秒怎么抓人", "3-15 秒怎么讲痛点", "15-30 秒怎么给方案"]
    expected_ranges = ["0-3 秒", "3-15 秒", "15-30 秒"]
    all_hooks: list[str] = []
    for family_id in [f"F{i}" for i in range(1, 11)]:
        detail_resp = await client.get(
            f"/api/trend-workbench/virals/mechanisms/{family_id}"
        )
        assert detail_resp.status_code == 200, detail_resp.text
        detail = detail_resp.json()
        three_act = detail["three_act_structure"]
        assert len(three_act) == 3
        assert [seg["stage"] for seg in three_act] == expected_stages
        assert [seg["time_range"] for seg in three_act] == expected_ranges
        for seg in three_act:
            assert seg["goal"].strip()
            assert seg["visual_direction"].strip()
            assert seg["script_cue"].strip()
            assert seg["evidence_anchor"].strip()
            for field in ("goal", "visual_direction", "script_cue", "evidence_anchor"):
                assert jargon.search(seg[field]) is None

        videos = detail["representative_videos"]
        assert len(videos) > 0
        hooks = [str(v["hook_3s_suggestion"]).strip() for v in videos]
        assert all(hooks)
        for hook in hooks:
            assert "视觉锚点" not in hook
            assert "结合 #" not in hook
            assert "真实场景，前 3 秒以" not in hook
            assert _UX3_VOC_BANNED_JARGON.search(hook) is None
        all_hooks.extend(hooks)

        comments = detail["linked_comments"]
        assert len(comments) > 0
        for comment in comments:
            assert str(comment["text"]).strip()
            criterion = str(comment["resonance_criterion"]).strip()
            assert criterion
            assert "question_cluster" not in criterion
            assert "top_liked_distribution" not in criterion
            assert "source_kind" not in criterion
            assert re.search(r"[A-Za-z]{2,}", criterion) is None

        adaptations = detail["eu_six_country_adaptation"]
        assert len(adaptations) == 6
        for item in adaptations:
            assert item["disclosure_label"] == EXPECTED_DISCLOSURE_LABELS[
                item["country_code"]
            ]
            assert "机制族" not in item["shooting_advice"]
        detail_boundary_text = " ".join(
            [
                detail["evidence_boundary"]["window"],
                detail["evidence_boundary"]["sample"]["basis"],
                *detail["evidence_boundary"]["caveats"],
            ]
        )
        for banned in ("abi_migtest", "snapshot_only", "TTL", "min_n=", "G7", "离线夹具", "机制族"):
            assert banned not in detail_boundary_text

    assert len(all_hooks) > 0
    assert len(set(all_hooks)) == len(all_hooks)


@pytest.mark.asyncio
async def test_display_copy_has_no_banned_jargon(client: AsyncClient) -> None:
    banned_regex = re.compile(
        r"离线夹具|G7 BLOCKED|7 要素|trend_content_briefs|trend_identity_drafts|min_n="
    )
    endpoints = [
        "/api/trend-workbench/overview",
        "/api/trend-workbench/voc/summary",
        "/api/trend-workbench/virals/summary",
        "/api/trend-workbench/virals/mechanisms/F1",
        "/api/trend-workbench/virals/mechanisms/F8",
    ]
    for endpoint in endpoints:
        resp = await client.get(endpoint)
        assert resp.status_code == 200, f"{endpoint}: {resp.text}"
        payload_text = json.dumps(resp.json(), ensure_ascii=False)
        match = banned_regex.search(payload_text)
        assert match is None, f"{endpoint} contains banned jargon: {match.group(0)}"

    records_resp = await client.get(
        "/api/trend-workbench/voc/records", params={"limit": 20, "offset": 0}
    )
    assert records_resp.status_code == 200, records_resp.text
    for record in records_resp.json()["records"]:
        visible = f"{record['pain_mechanism_criterion']} {record['reusable_hook_3s']}"
        assert banned_regex.search(visible) is None
        for phrase in _UX3_VOC_BANNED_TEMPLATES:
            assert phrase not in visible

    # VOC 摘要的直接展示字段不带技术术语。
    voc = (await client.get("/api/trend-workbench/voc/summary")).json()
    direct_fields = [
        voc["zero_metric_row_reason"],
        *[m["blocked_reason"] for m in voc["quantitative_metrics"]],
        *[f"{row['note']} {row['unit']}" for row in voc["evidence_ledger"]],
        *[f"{f['denominator_rule']} {f['purpose']}" for f in voc["frames"]],
        *[p["note"] for p in voc["platforms"]],
        voc["evidence_boundary"]["window"],
        voc["evidence_boundary"]["sample"]["basis"],
        *voc["evidence_boundary"]["caveats"],
    ]
    for field in direct_fields:
        assert banned_regex.search(field) is None
        assert "G7" not in field
        assert "metric_rows" not in field
        assert "离线夹具" not in field
        assert "实网" not in field
