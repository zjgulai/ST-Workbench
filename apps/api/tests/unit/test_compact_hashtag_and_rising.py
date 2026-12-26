"""Compact #Hashtag 展示/导出、IG 紧凑词干、幂等去空格清理与 /overview 上升榜校准测试。"""

from __future__ import annotations

import json
import unicodedata
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.collectors.live_topic_providers import (
    LiveHybridTopicDataProvider,
    _display_hashtag,
)
from data_intelligence_hub.collectors.topic_providers import TopicSearchQuery
from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.trend_workbench import TrendContentBrief
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.services import topic_radar_service as svc
from data_intelligence_hub.services.live_quota_ledger import (
    live_ledger_context,
    override_live_http_transport,
)
from data_intelligence_hub.services.topic_radar_excel import build_excel_row
from data_intelligence_hub.services.topic_radar_metrics import (
    format_hashtag_display,
    normalize_topic_key,
)
from data_intelligence_hub.services.topic_radar_seo import estimate_seo_parse_quota
from data_intelligence_hub.services.trend_workbench_service import (
    _hashtag_display,
    get_overview,
)


@pytest_asyncio.fixture
async def db_env() -> AsyncIterator[SimpleNamespace]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    async with session_factory() as session:
        owner = User(
            email=f"hygiene-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="x",
            name="Hygiene Owner",
        )
        session.add(owner)
        await session.flush()
        workspace = Workspace(
            name="Hygiene Workspace",
            slug=f"hygiene-{uuid.uuid4().hex[:8]}",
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
        yield SimpleNamespace(
            engine=engine,
            session=session,
            session_factory=session_factory,
            workspace=workspace,
            workspace_id=workspace.id,
            owner_id=owner.id,
        )
    await engine.dispose()


def _make_item(workspace_id: uuid.UUID, **overrides: Any) -> TopicRadarItem:
    keyword = str(overrides.get("keyword", "mouche bébé"))
    now = datetime(2026, 12, 24, 10, 0, tzinfo=UTC)
    values: dict[str, Any] = {
        "id": uuid.uuid4(),
        "workspace_id": workspace_id,
        "profile_id": None,
        "platform": "instagram",
        "locale": "fr-FR",
        "category_line": "mother_baby",
        "word_type": "product",
        "keyword": keyword,
        "normalized_key": normalize_topic_key(keyword),
        "seed_keyword": keyword,
        "source_type": "import",
        "status": "candidate",
        "auto_update_enabled": False,
        "primary_volume": 0,
        "primary_unit": "posts",
        "secondary_volume": 0,
        "secondary_unit": "interactions",
        "heat_score": 0.0,
        "heat_delta": None,
        "raw_metrics": {"post_count": 0},
        "last_task_run_id": None,
        "last_raw_record_id": None,
        "last_collected_at": None,
        "next_scheduled_at": None,
        "last_collection_status": "deferred",
        "collection_revision": 0,
        "query_max_results": 8,
        "top_n": 20,
        "product_line": None,
        "sub_scenario": None,
        "english_ref": None,
        "seo_seed_keyword": None,
        "meaning_zh": None,
        "heat_trend": "待观察",
        "country_code": "FR",
        "stat_caliber": "帖子量",
        "tag_type": "产品词",
        "applicable_categories": [],
        "target_audiences": [],
        "relevance_level": "中",
        "usage_priority": "P1重点推荐",
        "marketing_channels": [],
        "owner_name": None,
        "previous_primary_volume": None,
        "data_origin": "manual_import",
        "volume_caliber_note": None,
        "sample_posts": [],
        "created_at": now,
        "updated_at": now,
    }
    values.update(overrides)
    return TopicRadarItem(**values)


def _configure_live_ig(
    monkeypatch: pytest.MonkeyPatch,
    *,
    monid_key: str | None = "test-monid-key",
    tikhub_key: str | None = "test-tikhub-key",
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "collection_network_mode", "restricted")
    monkeypatch.setattr(settings, "topic_radar_provider", "live_hybrid")
    monkeypatch.setattr(settings, "monid_api_key", monid_key)
    monkeypatch.setattr(settings, "monid_base_url", "https://monid.example.test")
    monkeypatch.setattr(settings, "monid_max_cost_per_call_usd", 0.05)
    monkeypatch.setattr(settings, "monid_daily_budget_usd", 1.0)
    monkeypatch.setattr(settings, "tikhub_daily_call_limit", 200)
    monkeypatch.setattr(settings, "monid_daily_call_limit", 50)
    if tikhub_key is None:
        monkeypatch.delenv("TIKHUB_API_KEY", raising=False)
    else:
        monkeypatch.setenv("TIKHUB_API_KEY", tikhub_key)
    if monid_key is None:
        monkeypatch.delenv("MONID_API_KEY", raising=False)
    else:
        monkeypatch.setenv("MONID_API_KEY", monid_key)


# ---------------------------------------------------------------------------
# Task 1.1.1: Compact #Hashtag display & export
# ---------------------------------------------------------------------------


def test_format_hashtag_display_compacts_spaces_hyphens_and_preserves_diacritics() -> None:
    cases = [
        ("mouche bébé", "#mouchebébé"),
        ("nursing bra", "#nursingbra"),
        ("lactation massager", "#lactationmassager"),
        ("Soutien-gorge", "#Soutiengorge"),
        ("Soutien\u2013gorge\u2014bébé", "#Soutiengorgebébé"),
        ("#MamanAllaitante", "#MamanAllaitante"),
        ("KarmieniePiersią", "#KarmieniePiersią"),
        ("  ##  Flaschen_wärmer 2026 ", "#Flaschen_wärmer2026"),
        (
            unicodedata.normalize("NFD", "ä ö ü ß é è ê ñ ç ą ć ę ł ń ó ś ź ż"),
            "#äöüßéèêñçąćęłńóśźż",
        ),
        ("", "#"),
        ("   ---   ", "#"),
        ("###", "#"),
    ]
    for raw, expected in cases:
        result = format_hashtag_display(raw)
        assert result == expected
        assert unicodedata.is_normalized("NFC", result)
        assert _hashtag_display(raw) == expected
        expected_empty_or_tag = "" if expected == "#" else expected
        assert svc._seo_display_hashtag(raw) == expected_empty_or_tag
        assert _display_hashtag(raw) == expected_empty_or_tag


def test_build_excel_row_compacts_col1_and_preserves_spaced_seo_seed_col19() -> None:
    item = _make_item(
        uuid.uuid4(),
        keyword="mouche-bébé électrique",
        seo_seed_keyword="mouche-bébé électrique",
        product_line="婴幼儿(P0)",
        sub_scenario="吸鼻器",
        english_ref="electric nasal aspirator",
    )
    row = build_excel_row(item, include_seo_cols=True)
    assert row[0] == "#mouchebébéélectrique"
    assert " " not in row[0]
    assert "-" not in row[0]
    assert row[18] == "mouche-bébé électrique"


# ---------------------------------------------------------------------------
# Task 1.1.2: Instagram compact stem on Monid / TikHub / Apify
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_instagram_search_sends_compact_stem_and_keeps_original_seed_keyword(
    db_env: SimpleNamespace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_live_ig(monkeypatch)
    seen_monid_body: list[dict[str, Any]] = []
    seen_tikhub_keywords: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/run":
            payload = json.loads(request.content)
            seen_monid_body.append(payload)
            assert payload["provider"] == "everyinfra"
            assert payload["endpoint"] == "/instagram/hashtag_search"
            assert payload["input"]["body"] == {"keyword": "mouchebébé"}
            return httpx.Response(
                200,
                json={
                    "status": "completed",
                    "output": [
                        {"rank": 1, "name": "mouchebébé", "post_count": 18420},
                        {"rank": 2, "name": "mouche-bébé-manuel", "post_count": 320},
                    ],
                    "billing": {"calculatedCost": 556},
                },
            )
        if request.url.path == "/api/v1/instagram/v2/general_search":
            seen_tikhub_keywords.append(request.url.params["keyword"])
            assert request.url.params["keyword"] == "mouchebébé"
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "items": [
                            {
                                "id": "ig_mb_1",
                                "shortcode": "mb1",
                                "caption": {
                                    "text": "Astuce nez bouché #mouchebébé #bébéconfort"
                                },
                                "user": {"username": "maman_fr"},
                                "like_count": 120,
                                "comment_count": 14,
                                "taken_at": 1735000000,
                            }
                        ]
                    },
                },
            )
        raise AssertionError(request.url.path)

    query = TopicSearchQuery(
        platform="instagram",
        keyword="mouche bébé",
        locale="fr-FR",
        category_line="mother_baby",
        word_type="product",
        max_results=5,
        snapshot_version=0,
        top_n=5,
    )
    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(db_env.session, db_env.workspace_id),
    ):
        candidates = await LiveHybridTopicDataProvider().search(query)

    assert len(seen_monid_body) == 1
    assert seen_tikhub_keywords == ["mouchebébé"]
    seed = candidates[0]
    assert seed.is_seed_keyword is True
    assert seed.keyword == "mouche bébé"
    assert seed.raw_metrics["post_count"] == 18420
    assert seed.sample_posts[0]["co_hashtags"] == ["#bébéconfort"]
    related_keywords = [c.keyword for c in candidates[1:]]
    assert "#bébéconfort" in related_keywords
    assert "#mouchebébémanuel" in related_keywords
    assert "#mouchebébé" not in related_keywords


@pytest.mark.asyncio
async def test_instagram_apify_fallback_uses_compact_stem(
    db_env: SimpleNamespace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure_live_ig(monkeypatch)
    apify_bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/run":
            payload = json.loads(request.content)
            if payload["provider"] == "everyinfra":
                return httpx.Response(
                    200,
                    json={
                        "status": "completed",
                        "output": [{"rank": 1, "name": "Soutiengorge", "post_count": 9900}],
                    },
                )
            if payload["provider"] == "apify":
                apify_bodies.append(payload["input"]["body"])
                return httpx.Response(
                    200,
                    json={
                        "status": "completed",
                        "output": [
                            {
                                "id": "apify_1",
                                "shortcode": "sg1",
                                "caption": "Test #Soutiengorge #Allaitement",
                                "ownerUsername": "claire",
                                "likesCount": 60,
                                "commentsCount": 8,
                            }
                        ],
                    },
                )
        if request.url.path == "/api/v1/instagram/v2/general_search":
            return httpx.Response(200, json={"code": 200, "data": {"items": []}})
        raise AssertionError(request.url.path)

    query = TopicSearchQuery(
        platform="instagram",
        keyword="Soutien-gorge",
        locale="fr-FR",
        category_line="mother_baby",
        word_type="product",
        max_results=3,
        snapshot_version=0,
        top_n=5,
    )
    with (
        override_live_http_transport(httpx.MockTransport(handler)),
        live_ledger_context(db_env.session, db_env.workspace_id),
    ):
        candidates = await LiveHybridTopicDataProvider().search(query)

    assert apify_bodies == [{"hashtags": ["Soutiengorge"], "resultsLimit": 5}]
    assert candidates[0].keyword == "Soutien-gorge"
    assert candidates[0].raw_metrics["post_count"] == 9900
    assert len(candidates[0].sample_posts) == 1


# ---------------------------------------------------------------------------
# Task 1.1.3: Pre/post compaction dedupe & idempotent DB compaction
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_seo_quota_estimate_and_upsert_match_both_spaced_and_compact(
    db_env: SimpleNamespace,
) -> None:
    compacted_item = _make_item(
        db_env.workspace_id,
        keyword="wearablebreastpump",
        normalized_key=normalize_topic_key("wearablebreastpump"),
        platform="instagram",
        locale="en-GB",
        country_code="UK",
        data_origin="live_hybrid",
        status="monitored",
        primary_volume=12000,
        last_collection_status="success",
    )
    db_env.session.add(compacted_item)
    await db_env.session.commit()

    candidate = {
        "hashtag": "#wearablebreastpump",
        "keyword": "wearable breast pump",
        "seo_seed_keyword": "wearable breast pump",
        "country_code": "UK",
        "locale": "en-GB",
        "product_line": "吸奶器(P0)",
        "sub_scenario": "可穿戴吸奶器",
        "english_ref": "hands free pump",
        "usage_priority": "P0必须使用",
        "platforms": ["instagram", "tiktok"],
    }

    estimate = await estimate_seo_parse_quota(
        db_env.session, db_env.workspace_id, [candidate]
    )
    assert estimate["total_platform_pairs"] == 2
    assert estimate["existing_in_workspace_count"] == 1

    outcome = await svc.commit_seo_keywords(
        db_env.session,
        db_env.workspace,
        [candidate],
        platforms=["instagram"],
        collect_mode="defer",
    )
    assert outcome.items_updated == 1
    assert outcome.items_created == 1  # tiktok created, instagram updated in place

    rows = list(
        (
            await db_env.session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == db_env.workspace_id,
                    TopicRadarItem.platform == "instagram",
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1
    assert rows[0].id == compacted_item.id
    assert rows[0].primary_volume == 12000
    assert rows[0].data_origin == "live_hybrid"
    assert rows[0].seo_seed_keyword == "wearable breast pump"
    assert rows[0].product_line == "吸奶器(P0)"


@pytest.mark.asyncio
async def test_compact_spaced_topic_items_inplace_merge_repoint_skip_and_idempotency(
    db_env: SimpleNamespace,
) -> None:
    ws_id = db_env.workspace_id

    # 1. Spaced item with no conflict -> compact in place, keep volume/samples/status.
    solo_spaced = _make_item(
        ws_id,
        keyword="mouche bébé",
        platform="instagram",
        locale="fr-FR",
        data_origin="live_hybrid",
        status="monitored",
        primary_volume=4500,
        sample_posts=[{"id": "p1", "title": "sample"}],
        seo_seed_keyword=None,
    )

    # 2. Spaced zero-volume dup vs compact live_hybrid survivor -> merge + repoint + delete.
    compact_live = _make_item(
        ws_id,
        keyword="nursingbra",
        platform="instagram",
        locale="en-GB",
        country_code="UK",
        data_origin="live_hybrid",
        status="monitored",
        primary_volume=98000,
        sample_posts=[{"id": "nb1", "title": "live post"}],
        seo_seed_keyword=None,
        product_line=None,
        sub_scenario=None,
        english_ref=None,
        meaning_zh=None,
    )
    spaced_zero_dup = _make_item(
        ws_id,
        keyword="nursing bra",
        platform="instagram",
        locale="en-GB",
        country_code="UK",
        data_origin="manual_import",
        status="candidate",
        primary_volume=0,
        sample_posts=[],
        seo_seed_keyword="nursing bra",
        product_line="服纺(P1)",
        sub_scenario="外出哺乳",
        english_ref="Nursing Bra",
        meaning_zh="英国 · 哺乳内衣",
    )

    # 3. Spaced live_tikhub vs compact zero-volume dup -> delete dup, compact survivor.
    spaced_live_winner = _make_item(
        ws_id,
        keyword="lactation-massager",
        platform="tiktok",
        locale="en-GB",
        country_code="UK",
        data_origin="live_tikhub",
        status="monitored",
        primary_volume=76000,
        sample_posts=[{"id": "lm1", "title": "tt post"}],
        seo_seed_keyword=None,
        product_line=None,
    )
    compact_zero_loser = _make_item(
        ws_id,
        keyword="lactationmassager",
        platform="tiktok",
        locale="en-GB",
        country_code="UK",
        data_origin="manual_import",
        status="candidate",
        primary_volume=0,
        sample_posts=[],
        product_line="吸奶器(P0)",
        english_ref="Lactation Massager",
    )

    # 4. Both live_* conflict -> must skip without losing either row.
    live_conflict_spaced = _make_item(
        ws_id,
        keyword="baby monitor",
        platform="youtube",
        locale="de-DE",
        country_code="DE",
        data_origin="live_tikhub",
        primary_volume=2100,
    )
    live_conflict_compact = _make_item(
        ws_id,
        keyword="babymonitor",
        platform="youtube",
        locale="de-DE",
        country_code="DE",
        data_origin="live_hybrid",
        primary_volume=5400,
    )

    db_env.session.add_all(
        [
            solo_spaced,
            compact_live,
            spaced_zero_dup,
            spaced_live_winner,
            compact_zero_loser,
            live_conflict_spaced,
            live_conflict_compact,
        ]
    )
    await db_env.session.flush()

    brief = TrendContentBrief(
        workspace_id=ws_id,
        primary_item_id=spaced_zero_dup.id,
        hashtag_ids=[str(spaced_zero_dup.id), str(compact_zero_loser.id)],
        country_code="UK",
        locale="en-GB",
        title="Test brief repointing",
        status="draft",
    )
    db_env.session.add(brief)
    await db_env.session.commit()

    # Dry run must not mutate anything in DB.
    dry_report = await svc.compact_spaced_topic_items(
        db_env.session, ws_id, dry_run=True
    )
    assert dry_report["scanned"] == 7
    assert dry_report["compacted"] == 1
    assert dry_report["merged"] == 2
    assert dry_report["skipped"] == 1
    assert len(dry_report["skipped_conflicts"]) == 1

    async with db_env.session_factory() as check_dry:
        dry_solo = await check_dry.get(TopicRadarItem, solo_spaced.id)
        assert dry_solo is not None
        assert dry_solo.keyword == "mouche bébé"

    # Real compaction run.
    report = await svc.compact_spaced_topic_items(db_env.session, ws_id, dry_run=False)
    assert report["scanned"] == 7
    assert report["compacted"] == 1
    assert report["merged"] == 2
    assert report["skipped"] == 1
    assert len(report["skipped_conflicts"]) == 1
    assert report["skipped_conflicts"][0]["reason"] == "both_live_conflict"

    async with db_env.session_factory() as verify_session:
        # Solo compacted in place.
        solo_after = await verify_session.get(TopicRadarItem, solo_spaced.id)
        assert solo_after is not None
        assert solo_after.keyword == "mouchebébé"
        assert solo_after.normalized_key == "mouchebébé"
        assert solo_after.seo_seed_keyword == "mouche bébé"
        assert solo_after.primary_volume == 4500
        assert solo_after.data_origin == "live_hybrid"
        assert solo_after.sample_posts == [{"id": "p1", "title": "sample"}]

        # Compact live survivor received missing SEO metadata; duplicate deleted.
        nb_survivor = await verify_session.get(TopicRadarItem, compact_live.id)
        assert nb_survivor is not None
        assert nb_survivor.primary_volume == 98000
        assert nb_survivor.seo_seed_keyword == "nursing bra"
        assert nb_survivor.product_line == "服纺(P1)"
        assert nb_survivor.sub_scenario == "外出哺乳"
        assert nb_survivor.english_ref == "Nursing Bra"
        assert nb_survivor.meaning_zh == "英国 · 哺乳内衣"
        assert await verify_session.get(TopicRadarItem, spaced_zero_dup.id) is None

        # Spaced live winner compacted after deleting compact zero duplicate.
        lm_survivor = await verify_session.get(TopicRadarItem, spaced_live_winner.id)
        assert lm_survivor is not None
        assert lm_survivor.keyword == "lactationmassager"
        assert lm_survivor.normalized_key == "lactationmassager"
        assert lm_survivor.seo_seed_keyword == "lactation-massager"
        assert lm_survivor.primary_volume == 76000
        assert lm_survivor.product_line == "吸奶器(P0)"
        assert lm_survivor.english_ref == "Lactation Massager"
        assert await verify_session.get(TopicRadarItem, compact_zero_loser.id) is None

        # Brief references repointed to survivors.
        brief_after = await verify_session.get(TrendContentBrief, brief.id)
        assert brief_after is not None
        assert brief_after.primary_item_id == compact_live.id
        assert brief_after.hashtag_ids == [
            str(compact_live.id),
            str(spaced_live_winner.id),
        ]

        # Live vs live conflict preserved both items.
        assert await verify_session.get(TopicRadarItem, live_conflict_spaced.id) is not None
        assert await verify_session.get(TopicRadarItem, live_conflict_compact.id) is not None

    # Second run is strictly idempotent (no-op for compacted/merged).
    second_report = await svc.compact_spaced_topic_items(
        db_env.session, ws_id, dry_run=False
    )
    assert second_report["compacted"] == 0
    assert second_report["merged"] == 0
    assert second_report["skipped"] == 1


# ---------------------------------------------------------------------------
# Task 1.2: /overview Rising Trends Authenticity Calibration
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_overview_rising_hashtags_and_unbriefed_authenticity_sorting(
    db_env: SimpleNamespace,
) -> None:
    ws_id = db_env.workspace_id
    items = [
        # Offline seed with negative heat_delta -> EXCLUDED from rising, demoted in unbriefed.
        _make_item(
            ws_id,
            keyword="offline neg delta",
            platform="instagram",
            locale="de-DE",
            country_code="DE",
            status="monitored",
            usage_priority="P0必须使用",
            data_origin="offline_fixture",
            heat_trend="快速上升",
            heat_score=99.0,
            heat_delta=-4.5,
            primary_volume=50000,
        ),
        # Live item whose volume dropped vs previous_primary_volume -> EXCLUDED from rising.
        _make_item(
            ws_id,
            keyword="live volume drop",
            platform="instagram",
            locale="fr-FR",
            country_code="FR",
            status="monitored",
            usage_priority="P0必须使用",
            data_origin="live_hybrid",
            heat_trend="快速上升",
            heat_score=95.0,
            heat_delta=0.0,
            primary_volume=800,
            previous_primary_volume=1000,
        ),
        # Archived rising item -> EXCLUDED from rising & unbriefed.
        _make_item(
            ws_id,
            keyword="archived rising",
            platform="tiktok",
            locale="en-GB",
            country_code="UK",
            status="archived",
            usage_priority="P0必须使用",
            data_origin="live_hybrid",
            heat_trend="快速上升",
            heat_score=98.0,
            heat_delta=6.0,
            primary_volume=90000,
        ),
        # Live 快速上升 positive delta -> #1 in rising_hashtags.
        _make_item(
            ws_id,
            keyword="live fast rising",
            platform="instagram",
            locale="fr-FR",
            country_code="FR",
            status="monitored",
            usage_priority="P0必须使用",
            data_origin="live_hybrid",
            heat_trend="快速上升",
            heat_score=72.0,
            heat_delta=5.2,
            primary_volume=25000,
            previous_primary_volume=18000,
        ),
        # Live 稳定上升 positive delta -> #2 in rising_hashtags (even with higher heat_score).
        _make_item(
            ws_id,
            keyword="live steady rising",
            platform="tiktok",
            locale="de-DE",
            country_code="DE",
            status="monitored",
            usage_priority="P1重点推荐",
            data_origin="live_tikhub",
            heat_trend="稳定上升",
            heat_score=85.0,
            heat_delta=1.5,
            primary_volume=40000,
            previous_primary_volume=35000,
        ),
        # Offline 快速上升 positive delta -> #3 (after live_* items).
        _make_item(
            ws_id,
            keyword="offline valid rising",
            platform="youtube",
            locale="en-GB",
            country_code="UK",
            status="candidate",
            usage_priority="P1重点推荐",
            data_origin="offline_fixture",
            heat_trend="快速上升",
            heat_score=91.0,
            heat_delta=3.0,
            primary_volume=15000,
        ),
    ]
    db_env.session.add_all(items)
    await db_env.session.commit()

    overview = await get_overview(db_env.session, db_env.workspace)
    assert "decision_queue" in overview
    assert "metrics" in overview
    assert "rising_hashtags" in overview

    rising = overview["rising_hashtags"]
    assert [entry["keyword"] for entry in rising] == [
        "live fast rising",
        "live steady rising",
        "offline valid rising",
    ]
    assert rising[0]["hashtag_display"] == "#livefastrising"
    assert rising[0]["data_origin"] == "live_hybrid"
    assert rising[0]["primary_volume"] == 25000
    assert rising[0]["heat_delta"] == 5.2

    unbriefed = overview["decision_queue"]["high_heat_unbriefed_hashtags"]
    # Live non-negative items come first (sorted by heat_score desc), then live negative,
    # then offline non-negative, then offline negative.
    assert [entry["keyword"] for entry in unbriefed] == [
        "live steady rising",
        "live fast rising",
        "live volume drop",
        "offline valid rising",
        "offline neg delta",
    ]
    assert unbriefed[0]["hashtag_display"] == "#livesteadyrising"
