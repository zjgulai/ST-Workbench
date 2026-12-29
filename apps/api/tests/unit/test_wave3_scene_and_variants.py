"""Wave 3 场景推理、补充自然短语、Precision Fix A/B 与欧洲 6 国变体核验单元测试。"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.config import Settings
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.services import social_expansion_engine as engine
from data_intelligence_hub.services import social_scene_inference as scene_mod
from data_intelligence_hub.services import social_variant_verifier as variant_mod
from data_intelligence_hub.services.tikhub_transport import TikHubTransportResult
from data_intelligence_hub.topic_radar_constants import PRODUCT_LINES, is_compact_hashtag


def _mock_settings(**overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "collection_network_mode": "restricted",
        "tikhub_transport_mode": "monid_proxy_first",
        "monid_daily_call_limit": 50,
        "monid_daily_budget_usd": 0.50,
        "monid_max_cost_per_call_usd": 0.005,
        "tikhub_monid_proxy_max_cost_usd": 0.005,
        "tikhub_daily_call_limit": 50,
    }
    values.update(overrides)
    return Settings(**values)


def _ok_result(
    items: list[dict[str, Any]],
    *,
    cost_usd: float = 0.001,
) -> TikHubTransportResult:
    return TikHubTransportResult(
        ok=True,
        transport_used="monid_proxy",
        provider_recorded="monid",
        http_status=200,
        payload={"items": items},
        items=items,
        pagination_token=None,
        cursor=None,
        has_more=False,
        cost_usd=cost_usd,
        latency_ms=80,
    )


@pytest_asyncio.fixture
async def db_env() -> AsyncIterator[tuple[async_sessionmaker[AsyncSession], uuid.UUID]]:
    sql_engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with sql_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(sql_engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        user = User(
            email=f"w3-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="not-used",
            name="Wave3 Owner",
        )
        session.add(user)
        await session.flush()
        ws = Workspace(
            name="Wave3 Expansion WS",
            slug=f"w3-{uuid.uuid4().hex[:8]}",
            owner_id=user.id,
        )
        session.add(ws)
        await session.flush()
        session.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role="owner"))
        await session.commit()
        ws_id = ws.id
    yield factory, ws_id
    await sql_engine.dispose()


def test_scene_inference_multilingual_five_scenes() -> None:
    posts: list[dict[str, Any]] = [
        {
            "title": "Reprise du travail et pumping at work avec crèche",
            "desc": "Mon organisation de la charge mentale #allaitement",
            "co_hashtags": ["#tirelait"],
        },
        {
            "caption": {"text": "Abpumpen im Büro nach der Elternzeit und Kita"},
            "co_hashtags": [],
        },
        {
            "title": "Rientro al lavoro e asilo nido, mamma lavoratrice",
        },
        {
            "title": "Vuelta al trabajo y guardería, mamá trabajadora",
        },
        {
            "title": "Pracująca mama: powrót do pracy i żłobek",
        },
        {
            "title": "Réveil nocturne à 23h30, cododo et biberon de nuit",
        },
        {
            "snippet": "Check-list valise de maternité avant accouchement",
        },
        {
            "full_description": "Balade en poussette avec mon sac à langer",
        },
        {
            "desc": "Récupération post-partum et rééducation périnée",
        },
    ]
    res = scene_mod.infer_scenes_from_posts(posts)
    assert res["primary_scene"] == "Working Moms"
    assert res["scene_evidence_counts"] == {
        "Working Moms": 5,
        "夜间育儿": 1,
        "待产包": 1,
        "外出通勤": 1,
        "产后恢复": 1,
    }
    assert set(res["inferred_scenes"]) == {
        "Working Moms",
        "夜间育儿",
        "待产包",
        "外出通勤",
        "产后恢复",
    }
    assert res["related_product_lines"]
    assert all(line in PRODUCT_LINES for line in res["related_product_lines"])
    assert "吸奶器(P0)" in res["related_product_lines"]
    assert "家纺与出行(P1)" in res["related_product_lines"]


def test_extract_supplemental_keywords_filters_noise_and_seeds() -> None:
    posts = [
        {
            "title": "Chambre bébé routine du matin avec bébé #bebe https://example.com/a",
            "desc": "Lien en bio code promo produit offert abonnement abonnez-vous",
            "view_count": 12000,
        },
        {
            "title": "Routine du matin avec bébé et valise maternité avant naissance",
            "desc": "Chambre bébé cosy #maman link in bio",
            "view_count": 8000,
        },
    ]
    extracted = scene_mod.extract_supplemental_keywords(
        posts,
        existing_seed_phrases=["chambre bébé"],
        market="FR",
        max_phrases=8,
    )
    assert extracted
    phrases = [item["phrase"] for item in extracted]
    assert all("chambre bébé" not in p for p in phrases)
    assert all("lien en bio" not in p and "code promo" not in p for p in phrases)
    assert any("routine du matin" in p or "matin avec bébé" in p for p in phrases)
    for item in extracted:
        assert set(item.keys()) == {
            "phrase",
            "compact_hashtag",
            "post_count",
            "total_engagement",
            "inferred_scene",
            "increment_source",
        }
        assert is_compact_hashtag(item["compact_hashtag"])
        assert item["increment_source"] == "帖子场景推理补充"


def test_classify_increment_source_five_way() -> None:
    assert (
        scene_mod.classify_increment_source(
            {"discovery_track": "business_seed", "raw_metrics": {}}
        )
        == "业务原表存量验证"
    )
    assert (
        scene_mod.classify_increment_source(
            {"discovery_track": "tk_category_2y_top_videos", "raw_metrics": {}}
        )
        == "TK两年爆款聚合"
    )
    assert (
        scene_mod.classify_increment_source(
            {"discovery_track": "cross_market_variant", "raw_metrics": {}}
        )
        == "欧站小语种变体"
    )
    assert (
        scene_mod.classify_increment_source(
            {
                "discovery_track": "ig_post_expansion",
                "raw_metrics": {"is_scene_inferred_supplement": True},
            }
        )
        == "帖子场景推理补充"
    )
    assert (
        scene_mod.classify_increment_source(
            {"discovery_track": "yt_video_expansion", "raw_metrics": {}}
        )
        == "三平台共现新发现"
    )


@pytest.mark.asyncio
async def test_precision_fix_a_yt_bigrams_never_enter_keyword(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    factory, ws_id = db_env
    settings = _mock_settings()

    async def fake_call(endpoint: str, **_kwargs: Any) -> TikHubTransportResult:
        assert endpoint == engine.ENDPOINT_YOUTUBE_GENERAL_SEARCH
        return _ok_result(
            [
                {
                    "videoId": f"yt{i}",
                    "title": {"runs": [{"text": f"Chambre bébé room tour cosy {i}"}]},
                    "viewCountText": {"simpleText": f"{i * 10}\u202f000\u00a0vues"},
                    "descriptionSnippet": {"runs": [{"text": "Valise maternité complète"}]},
                }
                for i in range(1, 5)
            ]
        )

    monkeypatch.setattr(engine, "call_tikhub_endpoint", fake_call)

    async with factory() as session:
        res = await engine.expand_keyword_cooccurrence(
            session,
            ws_id,
            items=[
                {
                    "search_keyword": "chambre bébé",
                    "target_market": "FR",
                    "product_line": "家纺与出行(P1)",
                    "target_platforms": ["youtube"],
                }
            ],
            settings=settings,
        )
        rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == ws_id,
                        TopicRadarItem.platform == "youtube",
                    )
                )
            ).scalars()
        )
        for row in rows:
            assert is_compact_hashtag(row.keyword)
            assert " " not in row.keyword
            assert row.primary_volume == 0
            assert row.raw_metrics["volume_caliber_type"] == "sample_window_cooccurrence"
        assert all(is_compact_hashtag(c["keyword"]) for c in res["candidates"])
        assert all(" " not in c["keyword"] for c in res["candidates"])
        assert any(
            row.raw_metrics.get("increment_source") == "帖子场景推理补充"
            and row.raw_metrics.get("supplemental_keywords")
            for row in rows
        )
        assert not any(
            phrase in {"chambre bébé", "room tour"} for row in rows for phrase in [row.keyword]
        )


@pytest.mark.asyncio
async def test_precision_fix_b_ig_yt_never_overwrite_authoritative_seed_volume(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    factory, ws_id = db_env
    settings = _mock_settings()

    async with factory() as session:
        ig_seed = TopicRadarItem(
            workspace_id=ws_id,
            platform="instagram",
            locale="fr-FR",
            category_line="mother_baby",
            word_type="category",
            keyword="#sacalanger",
            normalized_key="sacalanger",
            seed_keyword="sac à langer",
            source_type="import",
            status="monitored",
            auto_update_enabled=True,
            primary_volume=158000,
            primary_unit="posts",
            secondary_volume=1200,
            secondary_unit="interactions",
            heat_score=60.0,
            raw_metrics={
                "increment_source": "业务原表存量验证",
                "local_validation_status": "法国业务原表已核验",
            },
            collection_revision=0,
            query_max_results=20,
            top_n=20,
            country_code="FR",
            usage_priority="P0必须使用",
            discovery_track="business_seed",
            source_video_count=1,
            needs_market_variant=False,
        )
        yt_seed = TopicRadarItem(
            workspace_id=ws_id,
            platform="youtube",
            locale="fr-FR",
            category_line="mother_baby",
            word_type="category",
            keyword="#sacalanger",
            normalized_key="sacalanger",
            seed_keyword="sac à langer",
            source_type="import",
            status="monitored",
            auto_update_enabled=True,
            primary_volume=4200,
            primary_unit="videos",
            secondary_volume=900000,
            secondary_unit="views",
            heat_score=50.0,
            raw_metrics={
                "increment_source": "业务原表存量验证",
                "local_validation_status": "法国业务原表已核验",
            },
            collection_revision=0,
            query_max_results=20,
            top_n=20,
            country_code="FR",
            usage_priority="P0必须使用",
            discovery_track="business_seed",
            source_video_count=1,
            needs_market_variant=False,
        )
        session.add_all([ig_seed, yt_seed])
        await session.commit()
        ig_seed_id, yt_seed_id = ig_seed.id, yt_seed.id

    async def fake_call(endpoint: str, **_kwargs: Any) -> TikHubTransportResult:
        if endpoint == engine.ENDPOINT_INSTAGRAM_GENERAL_SEARCH:
            return _ok_result(
                [
                    {
                        "id": "ig1",
                        "code": "ABC123xyz",
                        "like_count": 300,
                        "comment_count": 20,
                        "caption": {
                            "text": "Reprise du travail #sacalanger #nouveautagig",
                            "hashtags": ["sacalanger", "nouveautagig"],
                        },
                        "user": {"username": "maman_fr"},
                    }
                ],
                cost_usd=0.002,
            )
        if endpoint == engine.ENDPOINT_YOUTUBE_GENERAL_SEARCH:
            return _ok_result(
                [
                    {
                        "videoId": "yt_a",
                        "title": {"runs": [{"text": "Guide #sacalanger #nouveautagyt"}]},
                        "viewCountText": {"simpleText": "55\u202f000\u00a0vues"},
                        "descriptionSnippet": {"runs": [{"text": "Pour la crèche"}]},
                    }
                ],
                cost_usd=0.001,
            )
        raise AssertionError(f"unexpected endpoint: {endpoint}")

    monkeypatch.setattr(engine, "call_tikhub_endpoint", fake_call)

    async with factory() as session:
        await engine.expand_keyword_cooccurrence(
            session,
            ws_id,
            items=[
                {
                    "search_keyword": "sac à langer",
                    "target_market": "FR",
                    "target_platforms": ["instagram", "youtube"],
                }
            ],
            settings=settings,
        )
        ig_refreshed = await session.get(TopicRadarItem, ig_seed_id)
        yt_refreshed = await session.get(TopicRadarItem, yt_seed_id)
        assert ig_refreshed is not None and yt_refreshed is not None
        assert ig_refreshed.primary_volume == 158000
        assert ig_refreshed.previous_primary_volume is None
        assert ig_refreshed.raw_metrics["volume_caliber_type"] == "authoritative_seed_retained"
        assert ig_refreshed.raw_metrics["increment_source"] == "业务原表存量验证"
        assert ig_refreshed.raw_metrics["local_validation_status"] == "法国业务原表已核验"

        assert yt_refreshed.primary_volume == 4200
        assert yt_refreshed.previous_primary_volume is None
        assert yt_refreshed.raw_metrics["volume_caliber_type"] == "authoritative_seed_retained"

        new_ig = (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == ws_id,
                    TopicRadarItem.platform == "instagram",
                    TopicRadarItem.normalized_key == "nouveautagig",
                )
            )
        ).scalar_one()
        assert new_ig.primary_volume == 0
        assert new_ig.source_video_count == 1
        assert new_ig.raw_metrics["volume_caliber_type"] == "sample_window_cooccurrence"
        assert "样本窗口共现" in (new_ig.volume_caliber_note or "")

        new_yt = (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == ws_id,
                    TopicRadarItem.platform == "youtube",
                    TopicRadarItem.normalized_key == "nouveautagyt",
                )
            )
        ).scalar_one()
        assert new_yt.primary_volume == 0
        assert new_yt.secondary_volume == 55000
        assert new_yt.raw_metrics["volume_caliber_type"] == "sample_window_cooccurrence"
        assert "样本窗口共现" in (new_yt.volume_caliber_note or "")


def test_eu_6_country_native_variants_coverage() -> None:
    d = variant_mod.EU_6_COUNTRY_NATIVE_VARIANTS
    assert set(d.keys()) == {"UK", "FR", "DE", "IT", "ES", "PL"}
    for country, bucket in d.items():
        assert "Working Moms" in bucket
        for line in PRODUCT_LINES:
            assert line in bucket and len(bucket[line]) >= 2, f"{country} missing {line}"
    assert "working mum" in d["UK"]["Working Moms"]
    assert "culpabilité maternelle" in d["FR"]["Working Moms"]
    assert "elektrische Milchpumpe" in d["DE"]["吸奶器(P0)"]
    assert "Babyphone mit Kamera" in d["DE"]["婴幼儿(P0)"]
    assert "Windeleimer" in d["DE"]["家纺与出行(P1)"]
    assert "laktator elektryczny" in d["PL"]["吸奶器(P0)"]
    assert "biustonosz do karmienia" in d["PL"]["服纺(P1)"]
    assert "portable bottle warmer" in d["UK"]["喂养(P0)"]
    assert "scaldabiberon portatile" in d["IT"]["喂养(P0)"]
    assert "reggiseno allattamento" in d["IT"]["服纺(P1)"]
    assert "vigilabebés cámara" in d["ES"]["婴幼儿(P0)"]
    assert "silla de paseo ligera" in d["ES"]["家纺与出行(P1)"]


@pytest.mark.asyncio
async def test_expand_eu_locale_variants_pending_and_zero_content_exclusion(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    factory, ws_id = db_env
    settings = _mock_settings()
    fixed_now = datetime(2026, 12, 29, 14, 0, tzinfo=UTC)
    seen_regions: list[str] = []

    async def fake_call(
        endpoint: str,
        *,
        query_params: dict[str, Any] | None = None,
        **_kwargs: Any,
    ) -> TikHubTransportResult:
        assert endpoint == engine.ENDPOINT_TIKTOK_VIDEO_SEARCH
        kw = (query_params or {}).get("keyword", "")
        seen_regions.append(str((query_params or {}).get("region")))
        if kw == "working mum":
            return _ok_result(
                [
                    {
                        "aweme_id": "uk_wm_1",
                        "region": "GB",
                        "desc": "Return to work mum pumping at work #workingmum",
                        "statistics": {"play_count": 120000, "digg_count": 4000},
                        "author": {"unique_id": "uk_mum"},
                    }
                ]
            )
        if kw == "laktator kwantowy zx99q":
            return _ok_result([])
        return _ok_result([])

    monkeypatch.setattr(variant_mod, "call_tikhub_endpoint", fake_call)

    async with factory() as session:
        dry = await variant_mod.expand_eu_locale_variants(
            session,
            ws_id,
            variants=[
                {
                    "country_code": "UK",
                    "native_phrase": "working mum",
                    "scene_tag": "Working Moms",
                    "product_line": "跨品线",
                },
                {
                    "country_code": "PL",
                    "native_phrase": "laktator kwantowy zx99q",
                    "product_line": "吸奶器(P0)",
                },
            ],
            dry_run=True,
            settings=settings,
            now=fixed_now,
        )
        assert dry["actual_calls"] == 0
        assert dry["estimated_calls"] == 2
        assert seen_regions == []

        res = await variant_mod.expand_eu_locale_variants(
            session,
            ws_id,
            variants=[
                {
                    "country_code": "UK",
                    "native_phrase": "working mum",
                    "scene_tag": "Working Moms",
                    "product_line": "跨品线",
                },
                {
                    "country_code": "PL",
                    "native_phrase": "laktator kwantowy zx99q",
                    "product_line": "吸奶器(P0)",
                },
            ],
            max_calls=10,
            dry_run=False,
            settings=settings,
            now=fixed_now,
        )
        assert seen_regions == ["GB", "PL"]
        assert res["items_created"] == 1
        assert res["items_excluded"] == 1

        wm_row = (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == ws_id,
                    TopicRadarItem.country_code == "UK",
                )
            )
        ).scalar_one()
        assert is_compact_hashtag(wm_row.keyword)
        assert wm_row.status == "candidate"
        assert wm_row.discovery_track == "cross_market_variant"
        assert wm_row.raw_metrics["increment_source"] == "欧站小语种变体"
        assert wm_row.raw_metrics["local_validation_status"] == "待当地业务方校验"
        assert wm_row.raw_metrics["volume_caliber_type"] == "tt_sample_cumulative_plays"
        assert "吸奶器(P0)" in wm_row.raw_metrics["related_product_lines"]

        exc_row = (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == ws_id,
                    TopicRadarItem.country_code == "PL",
                )
            )
        ).scalar_one()
        assert exc_row.status == "archived"
        assert exc_row.auto_update_enabled is False
        assert exc_row.next_scheduled_at is None
        assert exc_row.usage_priority == "不建议使用"
        assert exc_row.raw_metrics["excluded_no_content"] is True
        assert exc_row.raw_metrics["local_validation_status"] == "无有效内容已自动排除"
        assert exc_row.raw_metrics["excluded_track"] == "eu_variants"


@pytest.mark.asyncio
async def test_load_seeds_skips_minor_line_and_excluded_and_workspace_inference(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
) -> None:
    factory, ws_id = db_env
    async with factory() as session:
        session.add_all(
            [
                TopicRadarItem(
                    workspace_id=ws_id,
                    platform="tiktok",
                    locale="fr-FR",
                    category_line="mother_baby",
                    word_type="category",
                    keyword="#repriseTravail",
                    normalized_key="reprisetravail",
                    seed_keyword="reprise du travail",
                    source_search_keyword="reprise du travail",
                    source_type="import",
                    status="candidate",
                    auto_update_enabled=False,
                    primary_volume=500,
                    primary_unit="views",
                    secondary_volume=10,
                    secondary_unit="videos",
                    heat_score=20.0,
                    raw_metrics={},
                    country_code="FR",
                    usage_priority="P1重点推荐",
                    sample_posts=[
                        {
                            "id": "p1",
                            "title": "Reprise du travail au bureau et tire-lait mains libres",
                            "view_count": 5000,
                            "like_count": 300,
                            "comment_count": 20,
                            "co_hashtags": ["#crèche"],
                        }
                    ],
                ),
                TopicRadarItem(
                    workspace_id=ws_id,
                    platform="tiktok",
                    locale="en-US",
                    category_line="mother_baby",
                    word_type="category",
                    keyword="#kidscartoon",
                    normalized_key="kidscartoon",
                    seed_keyword="kidscartoon",
                    source_type="import",
                    status="candidate",
                    auto_update_enabled=False,
                    primary_volume=100,
                    primary_unit="views",
                    secondary_volume=1,
                    secondary_unit="videos",
                    heat_score=5.0,
                    raw_metrics={"out_of_scope_minor_line": True},
                    country_code="US",
                    usage_priority="不建议使用",
                ),
                TopicRadarItem(
                    workspace_id=ws_id,
                    platform="tiktok",
                    locale="pl-PL",
                    category_line="mother_baby",
                    word_type="category",
                    keyword="#LaktatorKwantowy",
                    normalized_key="laktatorkwantowy",
                    seed_keyword="laktator kwantowy",
                    source_type="direct_input",
                    status="candidate",
                    auto_update_enabled=False,
                    primary_volume=0,
                    primary_unit="views",
                    secondary_volume=0,
                    secondary_unit="videos",
                    heat_score=0.0,
                    raw_metrics={"excluded_no_content": True},
                    country_code="PL",
                    usage_priority="不建议使用",
                ),
            ]
        )
        await session.commit()

        seeds = await engine._load_seeds_from_db(
            session,
            ws_id,
            product_line=None,
            country_code=None,
            priority=None,
            scene_tag=None,
            default_platforms=["tiktok"],
            max_batch_size=10,
        )
        assert [s["search_keyword"] for s in seeds] == ["reprise du travail"]

        inf_res = await scene_mod.run_scene_inference_on_workspace(session, ws_id)
        assert inf_res["items_scanned"] == 1
        assert inf_res["items_enriched"] == 1
        assert inf_res["working_moms_inferred"] == 1

        wm_item = (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == ws_id,
                    TopicRadarItem.normalized_key == "reprisetravail",
                )
            )
        ).scalar_one()
        assert wm_item.scene_tag == "Working Moms"
        assert "Working Moms" in wm_item.raw_metrics["inferred_scenes"]
        assert wm_item.raw_metrics["scene_evidence_counts"]["Working Moms"] == 1
        assert "吸奶器(P0)" in wm_item.raw_metrics["related_product_lines"]
        assert wm_item.raw_metrics["supplemental_keywords"]


@pytest.mark.asyncio
async def test_variant_fuzzy_fallback_probe_rejection(
    db_env: tuple[async_sessionmaker[AsyncSession], uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    factory, ws_id = db_env
    settings = _mock_settings()
    fixed_now = datetime(2026, 12, 29, 15, 0, tzinfo=UTC)

    # 直接验证显著词素/探针词校验边界
    assert not variant_mod._video_matches_variant_query(
        {"desc": "Polecam laktator bezprzewodowy #laktator #karmienie"},
        "laktator kwantowy zx99q",
    )
    assert not variant_mod._video_matches_variant_query(
        {"desc": "Mein liebster Still-BH #stillbh #stillen"},
        "stillbh büroklammer xz88q",
    )
    assert not variant_mod._video_matches_variant_query(
        {"desc": "Mój laktator elektryczny #laktator"},
        "laktator kwantowy",
    )
    assert not variant_mod._video_matches_variant_query(
        {"desc": "Best baby bottle warmer #babybottle"},
        "baby bottle zx99q",
    )
    assert variant_mod._video_matches_variant_query(
        {"desc": "Testing #workingmum routine"},
        "working mum",
    )
    assert variant_mod._video_matches_variant_query(
        {"desc": "Bestes Babyphone mit Kamera #babyphone #kamera"},
        "Babyphone mit Kamera",
    )
    assert variant_mod._video_matches_variant_query(
        {"desc": "Powrót do pracy po urlopie macierzyńskim"},
        "powrót do pracy po macierzyńskim",
    )
    assert variant_mod._video_matches_variant_query(
        {"desc": "Pierwszy dzień #zlobek"},
        "żłobek",
    )
    assert variant_mod._video_matches_variant_query(
        {"desc": "Momcozy M5 review #pumping"},
        "Momcozy M5",
    )

    # 端到端模拟 TikTok 模糊搜索回退返回真实母婴视频但 0 命中探针词
    async def fake_fuzzy_call(
        endpoint: str,
        *,
        query_params: dict[str, Any] | None = None,
        **_kwargs: Any,
    ) -> TikHubTransportResult:
        assert endpoint == engine.ENDPOINT_TIKTOK_VIDEO_SEARCH
        kw = (query_params or {}).get("keyword", "")
        if kw == "laktator kwantowy zx99q":
            return _ok_result(
                [
                    {
                        "aweme_id": "pl_real_1",
                        "region": "PL",
                        "desc": "Najlepszy laktator do karmienia #laktator",
                        "statistics": {"play_count": 730475, "digg_count": 5000},
                        "author": {"unique_id": "pl_mom"},
                    }
                ]
            )
        if kw == "stillbh büroklammer xz88q":
            return _ok_result(
                [
                    {
                        "aweme_id": "de_real_1",
                        "region": "DE",
                        "desc": "Momcozy Still-BH Test #stillbh #stillen",
                        "statistics": {"play_count": 715371, "digg_count": 4200},
                        "author": {"unique_id": "Momcozy_DE"},
                    }
                ]
            )
        return _ok_result(
            [
                {
                    "aweme_id": "de_ok_1",
                    "region": "DE",
                    "desc": "Babyphone mit Kamera Vergleich #babyphone #kamera",
                    "statistics": {"play_count": 90000, "digg_count": 1200},
                    "author": {"unique_id": "de_mom"},
                }
            ]
        )

    monkeypatch.setattr(variant_mod, "call_tikhub_endpoint", fake_fuzzy_call)

    async with factory() as session:
        res = await variant_mod.expand_eu_locale_variants(
            session,
            ws_id,
            variants=[
                {
                    "country_code": "PL",
                    "native_phrase": "laktator kwantowy zx99q",
                    "product_line": "吸奶器(P0)",
                },
                {
                    "country_code": "DE",
                    "native_phrase": "stillbh büroklammer xz88q",
                    "product_line": "服纺(P1)",
                },
                {
                    "country_code": "DE",
                    "native_phrase": "Babyphone mit Kamera",
                    "product_line": "婴幼儿(P0)",
                },
            ],
            dry_run=False,
            settings=settings,
            now=fixed_now,
        )
        assert res["items_created"] == 1
        assert res["items_excluded"] == 2
        assert {e["native_phrase"] for e in res["excluded_items"]} == {
            "laktator kwantowy zx99q",
            "stillbh büroklammer xz88q",
        }
        assert [v["native_phrase"] for v in res["verified_items"]] == ["Babyphone mit Kamera"]

        rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(TopicRadarItem.workspace_id == ws_id)
                )
            ).scalars()
        )
        by_kw = {r.keyword: r for r in rows}
        assert by_kw["#LaktatorKwantowyZx99q"].status == "archived"
        assert by_kw["#LaktatorKwantowyZx99q"].auto_update_enabled is False
        assert by_kw["#LaktatorKwantowyZx99q"].raw_metrics["excluded_no_content"] is True
        assert by_kw["#StillbhBüroklammerXz88q"].status == "archived"
        assert by_kw["#StillbhBüroklammerXz88q"].auto_update_enabled is False
        assert by_kw["#StillbhBüroklammerXz88q"].raw_metrics["excluded_no_content"] is True
        assert by_kw["#BabyphoneMitKamera"].status == "candidate"
        assert by_kw["#BabyphoneMitKamera"].raw_metrics["local_validation_status"] == (
            "待当地业务方校验"
        )
