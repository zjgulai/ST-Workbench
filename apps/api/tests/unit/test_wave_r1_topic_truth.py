"""Wave R1 后端单一真值、排序、分页与口径卫生单元测试。"""

from __future__ import annotations

import re
import uuid
from collections.abc import AsyncGenerator, AsyncIterator
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.scripts.seed_topic_radar import DEMO_HASHTAGS
from data_intelligence_hub.services import topic_radar_service as svc
from data_intelligence_hub.services.topic_radar_analytics import (
    build_analytics_summary,
    classify_live_verification_state,
    compute_workspace_topic_counts,
    is_active_topic_item,
    resolve_item_product_line,
    sanitize_volume_caliber_note,
    summarize_workspace_topic_items,
)
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key
from data_intelligence_hub.services.trend_workbench_service import get_overview
from data_intelligence_hub.topic_radar_constants import PRODUCT_LINES

NOW = datetime(2026, 12, 28, 8, 0, tzinfo=UTC)
_BANNED_CALIBER_RE = re.compile(
    r"tikhub|apify|monid|mrscraper|everyinfra|litescrape|hashtag_detail|"
    r"\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b",
    re.IGNORECASE,
)


def _make_item(
    workspace_id: uuid.UUID,
    *,
    keyword: str,
    platform: str = "instagram",
    locale: str = "de-DE",
    country_code: str = "DE",
    stat_caliber: str = "帖子量",
    status: str = "candidate",
    auto_update_enabled: bool = False,
    primary_volume: int = 0,
    previous_primary_volume: int | None = None,
    heat_score: float = 10.0,
    heat_delta: float | None = None,
    heat_trend: str = "待观察",
    usage_priority: str = "P1重点推荐",
    product_line: str | None = "吸奶器(P0)",
    sub_scenario: str | None = None,
    applicable_categories: list[str] | None = None,
    meaning_zh: str | None = None,
    english_ref: str | None = None,
    data_origin: str = "offline_fixture",
    raw_metrics: dict[str, Any] | None = None,
    volume_caliber_note: str | None = None,
    last_collected_at: datetime | None = None,
) -> TopicRadarItem:
    return TopicRadarItem(
        id=uuid.uuid4(),
        workspace_id=workspace_id,
        profile_id=None,
        platform=platform,
        locale=locale,
        category_line="mother_baby",
        word_type="product",
        keyword=keyword,
        normalized_key=normalize_topic_key(keyword),
        seed_keyword=keyword,
        source_type="direct_input",
        status=status,
        auto_update_enabled=auto_update_enabled,
        primary_volume=primary_volume,
        primary_unit="posts",
        secondary_volume=0,
        secondary_unit="interactions",
        heat_score=heat_score,
        heat_delta=heat_delta,
        raw_metrics=raw_metrics or {},
        last_task_run_id=None,
        last_raw_record_id=None,
        last_collected_at=last_collected_at,
        next_scheduled_at=None,
        last_collection_status="success",
        collection_revision=0,
        query_max_results=8,
        top_n=20,
        product_line=product_line,
        sub_scenario=sub_scenario,
        english_ref=english_ref,
        seo_seed_keyword=keyword,
        meaning_zh=meaning_zh,
        heat_trend=heat_trend,
        country_code=country_code,
        stat_caliber=stat_caliber,
        tag_type="产品词",
        applicable_categories=applicable_categories or [],
        target_audiences=[],
        relevance_level="高",
        usage_priority=usage_priority,
        marketing_channels=[],
        owner_name=None,
        previous_primary_volume=previous_primary_volume,
        data_origin=data_origin,
        volume_caliber_note=volume_caliber_note,
        sample_posts=[],
        created_at=NOW,
        updated_at=NOW,
    )


@pytest_asyncio.fixture
async def api_env() -> AsyncIterator[SimpleNamespace]:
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
    async with session_factory() as session:
        owner = User(
            email=f"r1-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="x",
            name="R1 Owner",
        )
        session.add(owner)
        await session.flush()
        workspace = Workspace(
            name="R1 Workspace",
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

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            client.cookies.set("access_token", create_access_token(owner.id))
            yield SimpleNamespace(
                client=client,
                session=session,
                session_factory=session_factory,
                workspace=workspace,
                workspace_id=workspace.id,
            )

    app.dependency_overrides.clear()
    await engine.dispose()


def test_reexports_and_counting_identities_with_raw_metrics_live() -> None:
    assert svc.summarize_workspace_topic_items is summarize_workspace_topic_items
    assert svc.compute_workspace_topic_counts is compute_workspace_topic_counts

    ws = uuid.uuid4()
    items = [
        # active + live_with_volume (via data_origin) + monitored (auto)
        _make_item(
            ws,
            keyword="#LiveVol",
            status="monitored",
            auto_update_enabled=True,
            primary_volume=1200,
            data_origin="live_hybrid",
            country_code="DE",
            product_line="吸奶器(P0)",
        ),
        # active + live_sample_only (via raw_metrics.data_origin) + monitored (FB not auto)
        _make_item(
            ws,
            keyword="#LiveSampleFB",
            platform="facebook",
            stat_caliber="其他",
            status="monitored",
            auto_update_enabled=True,
            primary_volume=0,
            data_origin="offline_fixture",
            raw_metrics={"data_origin": "live_tikhub"},
            country_code="DE",
            product_line="喂养(P0)",
        ),
        # active + pending_live + candidate (retained == 0 in FR 婴幼儿 -> gap!)
        _make_item(
            ws,
            keyword="#PendingCand",
            status="candidate",
            primary_volume=500,
            data_origin="offline_fixture",
            country_code="FR",
            locale="fr-FR",
            product_line="婴幼儿(P0)",
        ),
        # excluded: archived
        _make_item(
            ws,
            keyword="#ArchivedRow",
            status="archived",
            auto_update_enabled=True,
            primary_volume=9999,
            data_origin="live_hybrid",
            country_code="IT",
            product_line="服纺(P1)",
        ),
        # excluded: usage_priority == 不建议使用
        _make_item(
            ws,
            keyword="#RejectedRow",
            status="monitored",
            auto_update_enabled=True,
            usage_priority="不建议使用",
            primary_volume=8888,
            data_origin="live_tikhub",
            country_code="ES",
            product_line="家纺与出行(P1)",
        ),
    ]

    assert [is_active_topic_item(i) for i in items] == [True, True, True, False, False]
    assert classify_live_verification_state(items[0]) == "live_with_volume"
    assert classify_live_verification_state(items[1]) == "live_sample_only"
    assert classify_live_verification_state(items[2]) == "pending_live"

    counts = summarize_workspace_topic_items(items, min_n=3)
    assert counts["active_total"] == 3
    assert counts["retained_count"] == 2
    assert counts["pending_candidate_count"] == 1
    assert counts["monitored_count"] == 1
    assert counts["archived_rejected_count"] == 2
    assert counts["workspace_raw_total"] == 5
    assert counts["live_with_volume_count"] == 1
    assert counts["live_sample_only_count"] == 1
    assert counts["pending_live_count"] == 1
    assert counts["retained_count"] + counts["pending_candidate_count"] == counts["active_total"]
    assert (
        counts["live_with_volume_count"]
        + counts["live_sample_only_count"]
        + counts["pending_live_count"]
        == counts["active_total"]
    )
    assert (
        counts["active_total"] + counts["archived_rejected_count"]
        == counts["workspace_raw_total"]
    )
    assert counts["gap_cell_count"] == 33  # 35 cells - 2 retained cells (DE 吸奶器, DE 喂养)

    summary = build_analytics_summary(items, network_mode="offline", min_n=3)
    assert summary["total"] == counts["active_total"]
    assert summary["topic_counts"] == counts
    matrix = summary["product_line_country_matrix"]
    assert matrix["gap_cells"] == counts["gap_cell_count"]
    fr_row = next(r for r in matrix["rows"] if r["country_code"] == "FR")
    fr_baby = next(c for c in fr_row["cells"] if c["product_line"] == "婴幼儿(P0)")
    assert fr_baby["pending_count"] == 1
    assert fr_baby["retained_count"] == 0
    assert fr_baby["status"] == "gap"
    triage = summary["mc_triage_progress"]
    assert triage["total_count"] == triage["retained_count"] + triage["pending_count"] == 3


def test_resolve_item_product_line_aliases_and_seed_hashtags_coverage() -> None:
    ws = uuid.uuid4()
    # Collision-safe multilingual/sub_scenario resolution when product_line is empty.
    cases = [
        (
            _make_item(ws, keyword="#AbpumpBH", product_line=None, sub_scenario="无缝哺乳内衣"),
            "服纺(P1)",
        ),
        (
            _make_item(ws, keyword="#PumpingBra", product_line=None, english_ref="pumping bra"),
            "服纺(P1)",
        ),
        (_make_item(ws, keyword="#CoussinAllaitement", product_line=None), "家纺与出行(P1)"),
        (_make_item(ws, keyword="#Flaschenwärmer", product_line=None), "喂养(P0)"),
        (_make_item(ws, keyword="#BabyphoneTest", product_line=None), "婴幼儿(P0)"),
        (_make_item(ws, keyword="#Laktator", product_line=None), "吸奶器(P0)"),
        (
            _make_item(
                ws,
                keyword="#UnknownXyz",
                product_line=None,
                applicable_categories=["未知品类"],
            ),
            "",
        ),
    ]
    for item, expected in cases:
        assert resolve_item_product_line(item) == expected

    # All 95 seeded DEMO_HASHTAGS resolve cleanly into the 5 PRODUCT_LINES.
    seed_items = [
        _make_item(
            ws,
            keyword=str(spec["keyword"]),
            platform=str(spec["platform"]),
            locale=str(spec["locale"]),
            country_code=str(spec["country_code"]),
            stat_caliber=str(spec["stat_caliber"]),
            status=str(spec.get("status") or "candidate"),
            usage_priority=str(spec["usage_priority"]),
            product_line=None,
            sub_scenario=spec.get("sub_scenario"),
            applicable_categories=list(spec.get("applicable_categories") or []),
            meaning_zh=spec.get("meaning_zh"),
            english_ref=spec.get("english_ref"),
        )
        for spec in DEMO_HASHTAGS
    ]
    for item in seed_items:
        assert resolve_item_product_line(item) in PRODUCT_LINES
    summary = build_analytics_summary(seed_items, network_mode="offline")
    triage = summary["mc_triage_progress"]
    assert (
        triage["total_count"]
        == triage["retained_count"] + triage["pending_count"]
        == summary["topic_counts"]["active_total"]
        == len(DEMO_HASHTAGS)
    )


def test_platform_caliber_breakdown_zero_floats() -> None:
    ws = uuid.uuid4()
    items = [
        _make_item(
            ws,
            keyword="#IG1",
            platform="instagram",
            stat_caliber="帖子量",
            primary_volume=100,
            last_collected_at=NOW,
        ),
        _make_item(
            ws,
            keyword="#IG2",
            platform="instagram",
            stat_caliber="帖子量",
            primary_volume=101,
            last_collected_at=NOW,
        ),
        _make_item(
            ws,
            keyword="#YT1",
            platform="youtube",
            stat_caliber="视频量",
            primary_volume=10,
            last_collected_at=NOW,
            raw_metrics={"view_count": 1000},
        ),
        _make_item(
            ws,
            keyword="#YT2",
            platform="youtube",
            stat_caliber="视频量",
            primary_volume=13,
            last_collected_at=NOW,
            raw_metrics={"view_count": 1001},
        ),
    ]
    summary = build_analytics_summary(items, network_mode="offline", min_n=2)
    breakdown = summary["platform_caliber_breakdown"]
    for group in breakdown["groups"]:
        for key in ("median", "p75", "max"):
            value = group[key]
            assert value is None or (isinstance(value, int) and not isinstance(value, bool))
    for entry in breakdown["platforms"]:
        for key in ("median", "sample_views_median"):
            value = entry[key]
            assert value is None or (isinstance(value, int) and not isinstance(value, bool))
    yt = next(p for p in breakdown["platforms"] if p["platform_code"] == "YT")
    assert yt["median"] == 12
    assert yt["sample_views_median"] == 1000


def test_sanitize_volume_caliber_note_removes_vendor_and_snake_case() -> None:
    samples = [
        ("全网挑战总量 (TikHub hashtag_detail)", "tiktok", "TikTok 官方话题总量口径"),
        ("全网挑战总量 (Monid mrscraper)", "tiktok", "多平台官方话题总量口径"),
        (
            "全网标签总量 (Monid everyinfra + TikHub 样本)",
            "instagram",
            "Instagram 官方话题总帖数口径（含近期样本）",
        ),
        ("全网标签总量 (Monid everyinfra)", "instagram", "Instagram 官方话题总帖数口径"),
        (
            "样本窗口口径 (Monid apify 搜索样本 5 条，未获取全网总帖数)",
            "instagram",
            "近期搜索样本窗口口径（5 条，未获取平台总帖数）",
        ),
        (
            "共现标签样本窗口口径 (TikHub 样本 3 条，未获取全网总帖数)",
            "instagram",
            "共现话题样本窗口口径（3 条，未获取平台总帖数）",
        ),
        (
            "关联标签 (Monid everyinfra，未获取全网总帖数)",
            "instagram",
            "关联话题口径（未获取平台总帖数）",
        ),
        (
            "样本窗口口径 (TikHub 搜索样本 4 条，未获取挑战总量)",
            "tiktok",
            "近期搜索样本窗口口径（4 条，未获取官方话题总量）",
        ),
        ("legacy foo_bar_baz from Apify", "instagram", "Instagram 话题帖子量口径"),
    ]
    for raw, platform, expected in samples:
        cleaned = sanitize_volume_caliber_note(raw, platform)
        assert cleaned == expected
        assert cleaned is not None
        assert _BANNED_CALIBER_RE.search(cleaned) is None
    assert sanitize_volume_caliber_note(None, "tiktok") is None
    assert sanitize_volume_caliber_note("实网主题口径", "instagram") == "实网主题口径"


@pytest.mark.asyncio
async def test_api_parity_overview_rising_dedupe_trend_sort_and_pagination(
    api_env: SimpleNamespace,
) -> None:
    session: AsyncSession = api_env.session
    ws_id: uuid.UUID = api_env.workspace_id
    client: AsyncClient = api_env.client

    items = [
        # Monitored active rising (same normalized_key across IG & TT -> deduped in overview!)
        _make_item(
            ws_id,
            keyword="#PumpHero",
            platform="instagram",
            status="monitored",
            auto_update_enabled=True,
            primary_volume=1500,
            previous_primary_volume=1000,
            heat_delta=None,
            heat_trend="快速上升",
            data_origin="live_hybrid",
            volume_caliber_note="全网标签总量 (Monid everyinfra + TikHub 样本)",
        ),
        _make_item(
            ws_id,
            keyword="#PumpHero",
            platform="tiktok",
            status="monitored",
            auto_update_enabled=True,
            primary_volume=25000,
            previous_primary_volume=20000,
            heat_delta=None,
            heat_trend="快速上升",
            data_origin="live_tikhub",
            volume_caliber_note="全网挑战总量 (TikHub hashtag_detail)",
        ),
        # Bogus 快速上升 (0) -> MUST be excluded from rising_hashtags & demoted in trend sort!
        _make_item(
            ws_id,
            keyword="#ZeroDeltaRising",
            platform="tiktok",
            status="candidate",
            primary_volume=8000,
            previous_primary_volume=8000,
            heat_delta=0.0,
            heat_trend="快速上升",
            data_origin="live_hybrid",
            volume_caliber_note="全网挑战总量 (Monid mrscraper)",
        ),
        # Candidate declining
        _make_item(
            ws_id,
            keyword="#DecliningTag",
            platform="instagram",
            status="candidate",
            primary_volume=400,
            previous_primary_volume=900,
            heat_delta=-5.0,
            heat_trend="下降",
            data_origin="offline_fixture",
        ),
        # Candidate steady rising with positive delta
        _make_item(
            ws_id,
            keyword="#SteadyGain",
            platform="youtube",
            stat_caliber="视频量",
            status="candidate",
            primary_volume=300,
            previous_primary_volume=250,
            heat_delta=2.5,
            heat_trend="稳定上升",
            data_origin="offline_fixture",
        ),
        # Candidate flat
        _make_item(
            ws_id,
            keyword="#FlatTag",
            platform="instagram",
            status="candidate",
            primary_volume=600,
            heat_delta=None,
            heat_trend="待观察",
            data_origin="offline_fixture",
        ),
        # Monitored but usage_priority == 不建议使用 -> excluded from default & monitored
        _make_item(
            ws_id,
            keyword="#MonitoredRejected",
            platform="instagram",
            status="monitored",
            auto_update_enabled=True,
            usage_priority="不建议使用",
            heat_delta=99.0,
            heat_trend="快速上升",
            primary_volume=50000,
            data_origin="live_hybrid",
        ),
        # Archived -> MUST be excluded from default & overview rising
        _make_item(
            ws_id,
            keyword="#ArchivedTag",
            platform="instagram",
            status="archived",
            heat_delta=100.0,
            heat_trend="快速上升",
            primary_volume=90000,
            data_origin="live_hybrid",
        ),
    ]
    session.add_all(items)
    await session.commit()

    expected_counts = await compute_workspace_topic_counts(session, ws_id)
    assert expected_counts["active_total"] == 6
    assert expected_counts["retained_count"] == 2
    assert expected_counts["pending_candidate_count"] == 4
    assert expected_counts["archived_rejected_count"] == 2

    # 1. Default /items & /items/export active parity + sanitized note + 3-state live
    default_resp = await client.get("/api/topic-radar/items", params={"limit": 100})
    assert default_resp.status_code == 200
    default_body = default_resp.json()
    assert default_body["total"] == expected_counts["active_total"]
    assert default_body["topic_counts"] == expected_counts
    for row in default_body["items"]:
        assert row["live_verification_state"] in {
            "live_with_volume",
            "live_sample_only",
            "pending_live",
        }
        if row["volume_caliber_note"] is not None:
            assert _BANNED_CALIBER_RE.search(row["volume_caliber_note"]) is None

    monitored_resp = await client.get(
        "/api/topic-radar/items", params={"status": "monitored", "limit": 100}
    )
    assert monitored_resp.status_code == 200
    assert monitored_resp.json()["total"] == expected_counts["retained_count"]

    candidate_resp = await client.get(
        "/api/topic-radar/items", params={"status": "candidate", "limit": 100}
    )
    assert candidate_resp.status_code == 200
    assert candidate_resp.json()["total"] == expected_counts["pending_candidate_count"]

    export_resp = await client.get("/api/topic-radar/items/export", params={"format": "json"})
    assert export_resp.status_code == 200
    assert export_resp.json()["count"] == expected_counts["active_total"]

    # 2. Pagination on status=candidate via page/page_size
    p1 = (
        await client.get(
            "/api/topic-radar/items",
            params={"status": "candidate", "page": 1, "page_size": 2},
        )
    ).json()
    p2 = (
        await client.get(
            "/api/topic-radar/items",
            params={"status": "candidate", "page": 2, "page_size": 2},
        )
    ).json()
    assert (p1["total"], p1["limit"], p1["offset"]) == (4, 2, 0)
    assert (p2["total"], p2["limit"], p2["offset"]) == (4, 2, 2)
    ids1 = {row["id"] for row in p1["items"]}
    ids2 = {row["id"] for row in p2["items"]}
    assert len(ids1) == 2 and len(ids2) == 2 and ids1.isdisjoint(ids2)

    # 3. sort_by=trend asc vs desc distinct first row & sort_by=default does not clobber sort
    desc_rows = (
        await client.get(
            "/api/topic-radar/items", params={"sort_by": "trend", "sort_dir": "desc"}
        )
    ).json()["items"]
    asc_rows = (
        await client.get(
            "/api/topic-radar/items", params={"sort_by": "trend", "sort_dir": "asc"}
        )
    ).json()["items"]
    assert desc_rows[0]["id"] != asc_rows[0]["id"]
    assert desc_rows[0]["keyword"] == "#PumpHero"
    assert desc_rows[0]["primary_volume"] == 25000
    # Zero-delta bogus rising item must NOT appear ahead of genuine #SteadyGain (delta=+2.5)
    keywords_desc = [row["keyword"] for row in desc_rows]
    assert keywords_desc.index("#SteadyGain") < keywords_desc.index("#ZeroDeltaRising")

    non_clobbered = (
        await client.get(
            "/api/topic-radar/items",
            params={"sort_by": "default", "sort": "trend_asc"},
        )
    ).json()["items"]
    assert non_clobbered[0]["id"] == asc_rows[0]["id"]

    # 4. /analytics/summary includes topic_counts
    analytics_resp = await client.get("/api/topic-radar/analytics/summary")
    assert analytics_resp.status_code == 200
    analytics_body = analytics_resp.json()
    assert analytics_body["total"] == expected_counts["active_total"]
    assert analytics_body["topic_counts"] == expected_counts

    # 5. get_overview metrics & deduplicated positive-only rising_hashtags
    overview = await get_overview(session, api_env.workspace)
    metrics = overview["metrics"]
    assert metrics["total_items"] == expected_counts["active_total"]
    for key in (
        "active_total",
        "retained_count",
        "pending_candidate_count",
        "monitored_count",
        "archived_rejected_count",
        "live_with_volume_count",
        "live_sample_only_count",
        "pending_live_count",
        "gap_cell_count",
    ):
        assert metrics[key] == expected_counts[key]
    assert "workspace_raw_total" not in metrics
    assert metrics["topic_counts"] == expected_counts

    rising = overview["rising_hashtags"]
    assert [row["keyword"] for row in rising] == ["#PumpHero", "#SteadyGain"]
    assert rising[0]["primary_volume"] == 25000
    assert rising[0]["effective_delta"] == 5000.0
    assert rising[0]["platform_count"] == 2
    assert rising[0]["platforms"] == ["instagram", "tiktok"]
    assert all(row["effective_delta"] > 0 for row in rising)
