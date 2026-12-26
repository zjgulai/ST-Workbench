"""Wave 2 种子扩充与 live_hybrid 实网保护回归测试。

覆盖：
1. 5 大品线与 15 细分品类在 DEMO_PROFILES / DEMO_HASHTAGS 全覆盖，新增服纺(P1)
   与 3 个 P0 细分档案，且含多国母语原生词根；
2. 待 MC 筛选 SEO 转化演示候选词字段契约；
3. `_upsert_curated_hashtag` 写入 SEO 字段并统一 YouTube 视频量主口径；
4. 幂等重跑与 collect=True 离线路径绝不覆盖 live_* 实网词条，只回填缺失 SEO 字段。
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core import database as database_module
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem, TopicRadarProfile
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.scripts import seed_topic_radar as seed_module
from data_intelligence_hub.scripts.seed_topic_radar import (
    DEMO_HASHTAGS,
    DEMO_PROFILES,
    _upsert_curated_hashtag,
    seed_topic_radar,
)
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key
from data_intelligence_hub.services.topic_radar_service import generate_exploration_themes
from data_intelligence_hub.topic_radar_constants import (
    PRODUCT_LINE_SUBCATEGORIES,
    PRODUCT_LINES,
    normalize_sub_category,
    resolve_product_line_for_category,
)

REQUIRED_NEW_SUBCATEGORIES = {
    "乳房按摩仪",
    "奶瓶消毒机",
    "吸鼻器",
    "哺乳内衣",
    "吸奶器内衣",
    "托腹带",
    "瑜伽球",
}


@pytest_asyncio.fixture()
async def seeded_env(
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncGenerator[dict[str, Any], None]:
    """隔离设置 + 内存库，并把 seed 脚本读到的 session 工厂指到内存库。"""
    monkeypatch.setenv("JWT_SECRET", "test-seed-jwt-secret-0123456789abcdef")
    monkeypatch.setenv("DATABASE_URL", "sqlite+aiosqlite://")
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(database_module, "engine", engine, raising=True)
    monkeypatch.setattr(
        database_module, "async_session_factory", session_factory, raising=True
    )
    monkeypatch.setattr(
        seed_module, "async_session_factory", session_factory, raising=True
    )
    yield {"session_factory": session_factory, "engine": engine}
    await engine.dispose()


def _canonical_categories(spec: dict[str, Any]) -> set[str]:
    return {
        normalize_sub_category(str(category))
        for category in (spec.get("applicable_categories") or [])
    }


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _find_curated_spec(
    platform: str,
    locale: str,
    *,
    usage_priority: str | None = None,
) -> dict[str, Any]:
    for spec in DEMO_HASHTAGS:
        if spec.get("source_type") == "import":
            continue
        if spec["platform"] != platform or spec["locale"] != locale:
            continue
        if usage_priority is not None and spec.get("usage_priority") != usage_priority:
            continue
        return spec
    raise AssertionError(f"missing curated spec: {platform}/{locale}")


async def _get_item_by_spec(
    session: AsyncSession,
    workspace_id: Any,
    spec: dict[str, Any],
) -> TopicRadarItem:
    result = await session.execute(
        select(TopicRadarItem).where(
            TopicRadarItem.workspace_id == workspace_id,
            TopicRadarItem.platform == spec["platform"],
            TopicRadarItem.locale == spec["locale"],
            TopicRadarItem.normalized_key == normalize_topic_key(spec["keyword"]),
        )
    )
    item = result.scalar_one_or_none()
    assert item is not None
    return item


def _make_live_theme_item(
    workspace_id: Any,
    profile: TopicRadarProfile,
    theme_keyword: str,
    live_time: datetime,
) -> TopicRadarItem:
    return TopicRadarItem(
        workspace_id=workspace_id,
        profile_id=profile.id,
        platform="instagram",
        locale=profile.target_locale,
        category_line=profile.category_line,
        word_type="audience",
        keyword=theme_keyword,
        normalized_key=normalize_topic_key(theme_keyword),
        seed_keyword=theme_keyword,
        source_type="profile_exploration",
        status="monitored",
        auto_update_enabled=False,
        primary_volume=765432,
        primary_unit="posts",
        secondary_volume=54321,
        secondary_unit="interactions",
        heat_score=88.8,
        heat_delta=1.5,
        raw_metrics={"post_count": 765432, "live": True},
        last_task_run_id=None,
        last_raw_record_id=None,
        last_collected_at=live_time,
        next_scheduled_at=live_time + timedelta(hours=24),
        last_collection_status="success",
        collection_revision=7,
        query_max_results=8,
        top_n=20,
        product_line=None,
        sub_scenario=None,
        english_ref=None,
        seo_seed_keyword=None,
        meaning_zh="实网主题样本",
        heat_trend="稳定上升",
        country_code=profile.country_code,
        stat_caliber="帖子量",
        tag_type="人群标签",
        applicable_categories=[],
        target_audiences=["实网人群"],
        relevance_level="高",
        usage_priority="P1重点推荐",
        marketing_channels=["UGC"],
        owner_name="LiveOps",
        previous_primary_volume=None,
        data_origin="live_hybrid",
        volume_caliber_note="实网主题口径",
        sample_posts=[{"title": "live theme"}],
    )


# ---------------------------------------------------------------------------
# 1. Seed data coverage
# ---------------------------------------------------------------------------


def test_demo_profiles_cover_five_product_lines_and_fifteen_subcategories() -> None:
    profile_subcategories = {
        normalize_sub_category(str(profile.get("sub_category") or ""))
        for profile in DEMO_PROFILES
    }
    assert set(PRODUCT_LINE_SUBCATEGORIES) <= profile_subcategories

    new_profiles = [
        profile
        for profile in DEMO_PROFILES
        if normalize_sub_category(str(profile.get("sub_category") or ""))
        in REQUIRED_NEW_SUBCATEGORIES
    ]
    assert {
        normalize_sub_category(str(profile["sub_category"]))
        for profile in new_profiles
    } >= REQUIRED_NEW_SUBCATEGORIES
    assert {"de-DE", "fr-FR", "en-GB", "pl-PL"} <= {
        str(profile["target_locale"]) for profile in new_profiles
    }

    for profile in DEMO_PROFILES:
        for field in (
            "name",
            "target_locale",
            "country_code",
            "category_line",
            "sub_category",
            "product_name",
            "audience",
            "pain_points",
            "scenarios",
            "selling_points",
            "product_attributes",
        ):
            assert profile.get(field), f"{profile.get('name')} missing {field}"


def test_demo_hashtags_have_seo_fields_and_full_matrix_coverage() -> None:
    assert DEMO_HASHTAGS
    line_coverage: set[str] = set()
    subcategory_counts: dict[str, int] = {
        subcategory: 0 for subcategory in PRODUCT_LINE_SUBCATEGORIES
    }
    for spec in DEMO_HASHTAGS:
        assert spec.get("product_line") in PRODUCT_LINES, spec.get("keyword")
        assert spec.get("sub_scenario"), spec.get("keyword")
        assert spec.get("english_ref"), spec.get("keyword")
        assert spec.get("seo_seed_keyword"), spec.get("keyword")
        first_category = str((spec.get("applicable_categories") or [""])[0])
        assert first_category
        assert resolve_product_line_for_category(first_category) == spec["product_line"]
        line_coverage.add(str(spec["product_line"]))
        for category in _canonical_categories(spec):
            if category in subcategory_counts:
                subcategory_counts[category] += 1
        if spec["platform"] == "youtube" and spec.get("source_type") != "import":
            assert spec.get("stat_caliber") == "视频量"
            assert int(spec["primary_volume"]) > 0
            assert int(spec["secondary_volume"]) > int(spec["primary_volume"])

    assert line_coverage == set(PRODUCT_LINES)
    for subcategory, count in subcategory_counts.items():
        assert count >= 2, f"{subcategory} only has {count} hashtags"

    new_subcategory_specs = [
        spec
        for spec in DEMO_HASHTAGS
        if spec.get("source_type") != "import"
        and _canonical_categories(spec) & REQUIRED_NEW_SUBCATEGORIES
    ]
    assert {"de-DE", "fr-FR", "en-GB", "pl-PL"} <= {
        str(spec["locale"]) for spec in new_subcategory_specs
    }
    new_keywords = " ".join(str(spec["keyword"]) for spec in new_subcategory_specs)
    assert any(char in new_keywords for char in "äöüß")
    assert any(char in new_keywords for char in "éèêëàâîôûçù")
    assert any(char in new_keywords for char in "ąćęłńóśźż")


def test_seo_candidate_demo_specs_are_pending_mc_screening() -> None:
    candidates = [
        spec for spec in DEMO_HASHTAGS if spec.get("source_type") == "import"
    ]
    assert len(candidates) >= 8
    assert {str(spec["product_line"]) for spec in candidates} == set(PRODUCT_LINES)
    assert len({str(spec["country_code"]) for spec in candidates}) >= 5
    for spec in candidates:
        assert spec["status"] == "candidate"
        assert spec["data_origin"] == "manual_import"
        assert spec["auto_update_enabled"] is False
        assert spec["product_line"] in PRODUCT_LINES
        assert spec["sub_scenario"]
        assert spec["english_ref"]
        assert spec["seo_seed_keyword"]


# ---------------------------------------------------------------------------
# 2. Upsert SEO fields + YouTube native caliber
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_upsert_curated_hashtag_writes_seo_fields_and_youtube_video_caliber(
    seeded_env: dict[str, Any],
) -> None:
    await seed_topic_radar(collect=False, admin_only=True)
    now = datetime(2026, 12, 20, 9, 0, tzinfo=UTC)
    session_factory = seeded_env["session_factory"]
    async with session_factory() as session:
        workspace = (
            await session.execute(
                select(Workspace).where(Workspace.slug == DEMO_WORKSPACE_SLUG)
            )
        ).scalar_one()

        youtube_spec: dict[str, Any] = {
            "keyword": "#TestYtCaliber",
            "platform": "youtube",
            "locale": "en-GB",
            "country_code": "UK",
            "meaning_zh": "测试视频量口径",
            "tag_type": "产品词",
            "applicable_categories": ["白噪音机"],
            "target_audiences": ["父母及家庭"],
            "relevance_level": "高",
            "usage_priority": "P2灵活选用",
            "marketing_channels": ["UGC"],
            "owner_name": "Tester",
            "stat_caliber": "浏览量",
            "heat_trend": "待观察",
            "primary_volume": 140,
            "secondary_volume": 52_000,
            "age_hours": 4,
            "product_line": "婴幼儿(P0)",
            "sub_scenario": "视频测评",
            "english_ref": "white noise review",
            "seo_seed_keyword": "white noise review",
        }
        created_item, created = await _upsert_curated_hashtag(
            session, workspace, youtube_spec, now=now
        )
        assert created is True
        assert created_item.stat_caliber == "视频量"
        assert created_item.primary_volume == 140
        assert created_item.primary_unit == "videos"
        assert created_item.secondary_volume == 52_000
        assert created_item.secondary_unit == "views"
        assert created_item.raw_metrics["video_count"] == 140
        assert created_item.raw_metrics["view_count"] == 52_000
        assert created_item.product_line == "婴幼儿(P0)"
        assert created_item.sub_scenario == "视频测评"
        assert created_item.english_ref == "white noise review"
        assert created_item.seo_seed_keyword == "white noise review"

        candidate_spec: dict[str, Any] = {
            "keyword": "#TestImportCandidate",
            "platform": "instagram",
            "locale": "fr-FR",
            "country_code": "FR",
            "meaning_zh": "测试待筛选候选",
            "tag_type": "产品词",
            "applicable_categories": ["托腹带"],
            "target_audiences": ["孕期妈妈"],
            "relevance_level": "高",
            "usage_priority": "P1重点推荐",
            "marketing_channels": ["红人营销"],
            "owner_name": "MC",
            "stat_caliber": "帖子量",
            "heat_trend": "待观察",
            "primary_volume": 0,
            "age_hours": None,
            "product_line": "服纺(P1)",
            "sub_scenario": "孕晚期托腹",
            "english_ref": "maternity belt",
            "seo_seed_keyword": "ceinture grossesse",
            "source_type": "import",
            "status": "candidate",
            "data_origin": "manual_import",
            "auto_update_enabled": False,
        }
        candidate_item, candidate_created = await _upsert_curated_hashtag(
            session, workspace, candidate_spec, now=now
        )
        assert candidate_created is True
        assert candidate_item.source_type == "import"
        assert candidate_item.status == "candidate"
        assert candidate_item.data_origin == "manual_import"
        assert candidate_item.auto_update_enabled is False
        assert candidate_item.primary_volume == 0
        assert candidate_item.secondary_volume == 0
        assert candidate_item.raw_metrics == {"deferred": True}
        assert candidate_item.last_collection_status == "deferred"
        assert candidate_item.product_line == "服纺(P1)"
        assert candidate_item.sub_scenario == "孕晚期托腹"
        assert candidate_item.english_ref == "maternity belt"
        assert candidate_item.seo_seed_keyword == "ceinture grossesse"
        await session.commit()


# ---------------------------------------------------------------------------
# 3. Live data protection
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_seed_idempotent_run_protects_live_items_and_backfills_missing_seo(
    seeded_env: dict[str, Any],
) -> None:
    await seed_topic_radar(collect=False)
    live_spec = _find_curated_spec(
        "instagram", "de-DE", usage_priority="P0必须使用"
    )
    custom_spec = _find_curated_spec(
        "instagram", "fr-FR", usage_priority="P0必须使用"
    )
    live_time = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)
    next_time = live_time + timedelta(hours=24)
    session_factory = seeded_env["session_factory"]

    async with session_factory() as session:
        workspace = (
            await session.execute(
                select(Workspace).where(Workspace.slug == DEMO_WORKSPACE_SLUG)
            )
        ).scalar_one()
        live_item = await _get_item_by_spec(session, workspace.id, live_spec)
        live_id = live_item.id
        live_item.data_origin = "live_hybrid"
        live_item.status = "candidate"
        live_item.auto_update_enabled = False
        live_item.primary_volume = 987654
        live_item.secondary_volume = 88888
        live_item.sample_posts = [{"title": "live"}]
        live_item.raw_metrics = {"post_count": 987654, "live": True}
        live_item.heat_score = 91.23
        live_item.heat_delta = 2.5
        live_item.heat_trend = "快速上升"
        live_item.last_collected_at = live_time
        live_item.next_scheduled_at = next_time
        live_item.last_collection_status = "success"
        live_item.volume_caliber_note = "实网主口径样本"
        live_item.usage_priority = "P3观察研究"
        live_item.meaning_zh = "实网人工含义"
        live_item.owner_name = "LiveOwner"
        live_item.product_line = None
        live_item.sub_scenario = None
        live_item.english_ref = None
        live_item.seo_seed_keyword = None

        custom_item = await _get_item_by_spec(session, workspace.id, custom_spec)
        custom_id = custom_item.id
        custom_item.data_origin = "live_tikhub"
        custom_item.primary_volume = 123456
        custom_item.secondary_volume = 65432
        custom_item.sample_posts = [{"title": "live custom"}]
        custom_item.raw_metrics = {"post_count": 123456, "live": True}
        custom_item.heat_score = 77.7
        custom_item.heat_trend = "稳定"
        custom_item.last_collected_at = live_time
        custom_item.volume_caliber_note = "另一实网口径"
        custom_item.status = "monitored"
        custom_item.auto_update_enabled = True
        custom_item.usage_priority = "P2灵活选用"
        custom_item.product_line = "自定义品线"
        custom_item.sub_scenario = "自定义场景"
        custom_item.english_ref = "custom english"
        custom_item.seo_seed_keyword = "custom seed"
        await session.commit()

    await seed_topic_radar(collect=False)

    async with session_factory() as session:
        refreshed = await session.get(TopicRadarItem, live_id)
        assert refreshed is not None
        assert refreshed.data_origin == "live_hybrid"
        assert refreshed.primary_volume == 987654
        assert refreshed.secondary_volume == 88888
        assert refreshed.sample_posts == [{"title": "live"}]
        assert refreshed.raw_metrics == {"post_count": 987654, "live": True}
        assert refreshed.heat_score == 91.23
        assert refreshed.heat_delta == 2.5
        assert refreshed.heat_trend == "快速上升"
        assert _as_utc(refreshed.last_collected_at) == live_time
        assert _as_utc(refreshed.next_scheduled_at) == next_time
        assert refreshed.volume_caliber_note == "实网主口径样本"
        assert refreshed.status == "candidate"
        assert refreshed.auto_update_enabled is False
        assert refreshed.usage_priority == "P3观察研究"
        assert refreshed.meaning_zh == "实网人工含义"
        assert refreshed.owner_name == "LiveOwner"
        assert refreshed.last_collection_status == "success"
        # 仅允许回填缺失的 SEO 字段
        assert refreshed.product_line == live_spec["product_line"]
        assert refreshed.sub_scenario == live_spec["sub_scenario"]
        assert refreshed.english_ref == live_spec["english_ref"]
        assert refreshed.seo_seed_keyword == live_spec["seo_seed_keyword"]

        refreshed_custom = await session.get(TopicRadarItem, custom_id)
        assert refreshed_custom is not None
        assert refreshed_custom.data_origin == "live_tikhub"
        assert refreshed_custom.primary_volume == 123456
        assert refreshed_custom.secondary_volume == 65432
        assert refreshed_custom.sample_posts == [{"title": "live custom"}]
        assert refreshed_custom.raw_metrics == {
            "post_count": 123456,
            "live": True,
        }
        assert refreshed_custom.heat_score == 77.7
        assert refreshed_custom.heat_trend == "稳定"
        assert _as_utc(refreshed_custom.last_collected_at) == live_time
        assert refreshed_custom.volume_caliber_note == "另一实网口径"
        assert refreshed_custom.status == "monitored"
        assert refreshed_custom.auto_update_enabled is True
        assert refreshed_custom.usage_priority == "P2灵活选用"
        # 已存在 SEO 字段不得被种子覆盖
        assert refreshed_custom.product_line == "自定义品线"
        assert refreshed_custom.sub_scenario == "自定义场景"
        assert refreshed_custom.english_ref == "custom english"
        assert refreshed_custom.seo_seed_keyword == "custom seed"


@pytest.mark.asyncio
async def test_collect_path_offline_does_not_pollute_live_items_and_reruns_idempotently(
    seeded_env: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("COLLECTION_NETWORK_MODE", "offline")
    await seed_topic_radar(collect=False)
    live_time = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)
    session_factory = seeded_env["session_factory"]
    live_spec = _find_curated_spec(
        "instagram", "de-DE", usage_priority="P0必须使用"
    )

    async with session_factory() as session:
        workspace = (
            await session.execute(
                select(Workspace).where(Workspace.slug == DEMO_WORKSPACE_SLUG)
            )
        ).scalar_one()
        profile = (
            await session.execute(
                select(TopicRadarProfile).where(
                    TopicRadarProfile.workspace_id == workspace.id,
                    TopicRadarProfile.name == DEMO_PROFILES[0]["name"],
                )
            )
        ).scalar_one()
        themes = generate_exploration_themes(profile)
        theme_keyword = next(
            str(theme["keyword"])
            for theme in themes
            if theme["dimension"] == "product_audience"
        )
        live_theme = _make_live_theme_item(
            workspace.id, profile, theme_keyword, live_time
        )
        session.add(live_theme)

        curated_live = await _get_item_by_spec(session, workspace.id, live_spec)
        curated_live_id = curated_live.id
        curated_live.data_origin = "live_hybrid"
        curated_live.status = "candidate"
        curated_live.auto_update_enabled = False
        curated_live.primary_volume = 987654
        curated_live.secondary_volume = 88888
        curated_live.sample_posts = [{"title": "live"}]
        curated_live.raw_metrics = {"post_count": 987654, "live": True}
        curated_live.heat_score = 91.23
        curated_live.heat_trend = "快速上升"
        curated_live.last_collected_at = live_time
        curated_live.volume_caliber_note = "实网主口径样本"
        curated_live.usage_priority = "P3观察研究"
        curated_live.product_line = None
        curated_live.sub_scenario = None
        curated_live.english_ref = None
        curated_live.seo_seed_keyword = None
        await session.commit()
        live_theme_id = live_theme.id

    summary = await seed_topic_radar(collect=True)
    assert summary["runs"] > 0

    async with session_factory() as session:
        theme_after = await session.get(TopicRadarItem, live_theme_id)
        assert theme_after is not None
        assert theme_after.primary_volume == 765432
        assert theme_after.secondary_volume == 54321
        assert theme_after.sample_posts == [{"title": "live theme"}]
        assert theme_after.raw_metrics == {"post_count": 765432, "live": True}
        assert theme_after.heat_score == 88.8
        assert theme_after.heat_delta == 1.5
        assert theme_after.heat_trend == "稳定上升"
        assert _as_utc(theme_after.last_collected_at) == live_time
        assert theme_after.data_origin == "live_hybrid"
        assert theme_after.volume_caliber_note == "实网主题口径"
        assert theme_after.status == "monitored"
        assert theme_after.auto_update_enabled is False
        assert theme_after.usage_priority == "P1重点推荐"
        assert theme_after.last_collection_status == "success"
        assert theme_after.collection_revision == 7

        curated_after = await session.get(TopicRadarItem, curated_live_id)
        assert curated_after is not None
        assert curated_after.data_origin == "live_hybrid"
        assert curated_after.primary_volume == 987654
        assert curated_after.secondary_volume == 88888
        assert curated_after.sample_posts == [{"title": "live"}]
        assert curated_after.raw_metrics == {"post_count": 987654, "live": True}
        assert curated_after.heat_score == 91.23
        assert curated_after.heat_trend == "快速上升"
        assert _as_utc(curated_after.last_collected_at) == live_time
        assert curated_after.volume_caliber_note == "实网主口径样本"
        assert curated_after.status == "candidate"
        assert curated_after.auto_update_enabled is False
        assert curated_after.usage_priority == "P3观察研究"
        assert curated_after.product_line == live_spec["product_line"]
        assert curated_after.sub_scenario == live_spec["sub_scenario"]
        assert curated_after.english_ref == live_spec["english_ref"]
        assert curated_after.seo_seed_keyword == live_spec["seo_seed_keyword"]
        item_count_before = int(
            (
                await session.execute(
                    select(func.count())
                    .select_from(TopicRadarItem)
                    .where(TopicRadarItem.workspace_id == workspace.id)
                )
            ).scalar_one()
        )

    await seed_topic_radar(collect=False)
    async with session_factory() as session:
        item_count_after = int(
            (
                await session.execute(
                    select(func.count())
                    .select_from(TopicRadarItem)
                    .where(TopicRadarItem.workspace_id == workspace.id)
                )
            ).scalar_one()
        )
        assert item_count_after == item_count_before
        theme_final = await session.get(TopicRadarItem, live_theme_id)
        assert theme_final is not None
        assert theme_final.primary_volume == 765432
        assert theme_final.sample_posts == [{"title": "live theme"}]
        assert theme_final.data_origin == "live_hybrid"
        curated_final = await session.get(TopicRadarItem, curated_live_id)
        assert curated_final is not None
        assert curated_final.primary_volume == 987654
        assert curated_final.secondary_volume == 88888
        assert curated_final.data_origin == "live_hybrid"


@pytest.mark.asyncio
async def test_seed_collect_generates_only_short_authentic_hashtags_lte_26(
    seeded_env: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from data_intelligence_hub.services.topic_radar_metrics import (
        resolve_item_hashtag_display,
    )

    monkeypatch.setenv("COLLECTION_NETWORK_MODE", "offline")
    await seed_topic_radar(collect=True)

    keywords_in_spec = {str(spec["keyword"]) for spec in DEMO_HASHTAGS}
    assert "#GymnastikballMama" in keywords_in_spec
    assert "#GymnastikballSchwangerschaft" not in keywords_in_spec

    session_factory = seeded_env["session_factory"]
    async with session_factory() as session:
        rows = list((await session.execute(select(TopicRadarItem))).scalars().all())
        assert rows
        too_long = [
            (
                row.keyword,
                resolve_item_hashtag_display(
                    row.keyword, row.seo_seed_keyword, row.seed_keyword
                ),
            )
            for row in rows
            if len(
                resolve_item_hashtag_display(
                    row.keyword, row.seo_seed_keyword, row.seed_keyword
                )
            )
            > 26
        ]
        assert too_long == [], f"seed generated hashtags > 26 chars: {too_long}"
