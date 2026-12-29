"""Wave 5 跨界高播噪音护栏、needs_market_variant 直写、overview_v5_summary 与快照融合单测。"""

from __future__ import annotations

import importlib.util
import sys
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.schemas.topic_radar import (
    AnalyticsSummaryResponse,
    BatchClassifyRequest,
    ItemUpdateRequest,
)
from data_intelligence_hub.services import topic_radar_service as svc
from data_intelligence_hub.services.social_wide_table_exporter import (
    FORBIDDEN_ENGINEERING_JARGON,
    audit_v5_wide_table_xlsx,
    build_v5_wide_table_xlsx,
)
from data_intelligence_hub.services.topic_radar_analytics import build_analytics_summary
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key
from data_intelligence_hub.topic_radar_constants import (
    CROSS_DOMAIN_NOISE_HASHTAGS,
    CROSS_DOMAIN_NOISE_SUBSTRINGS,
    MOTHER_BABY_PROTECTED_ROOTS,
    PRODUCT_LINE_TREE_V5,
    SINGLE_VIDEO_VIRAL_NOISE_MIN_PLAYS,
    STANDARD_COUNTRY_CODES,
    classify_cross_domain_viral_noise,
)

REPO_ROOT = Path(__file__).resolve().parents[4]
SYNC_SCRIPT_PATH = REPO_ROOT / "scripts" / "sync_v5_snapshot_to_db.py"


def _load_sync_module() -> Any:
    spec = importlib.util.spec_from_file_location("sync_v5_snapshot_to_db", SYNC_SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["sync_v5_snapshot_to_db"] = module
    spec.loader.exec_module(module)
    return module


def _make_item(workspace_id: uuid.UUID, **overrides: Any) -> TopicRadarItem:
    keyword = str(overrides.get("keyword", "#tirelait"))
    now = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)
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
        "primary_unit": "帖子量",
        "secondary_volume": 0,
        "secondary_unit": "aux",
        "heat_score": 0.0,
        "heat_delta": None,
        "raw_metrics": {},
        "last_task_run_id": None,
        "last_raw_record_id": None,
        "last_collected_at": None,
        "next_scheduled_at": None,
        "last_collection_status": "deferred",
        "collection_revision": 0,
        "query_max_results": 8,
        "top_n": 20,
        "product_line": "吸奶器(P0)",
        "sub_scenario": None,
        "english_ref": None,
        "seo_seed_keyword": None,
        "meaning_zh": None,
        "heat_trend": "待观察",
        "country_code": "FR",
        "stat_caliber": "帖子量",
        "tag_type": "产品词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": [],
        "relevance_level": "中",
        "usage_priority": "P1重点推荐",
        "marketing_channels": [],
        "owner_name": None,
        "previous_primary_volume": None,
        "data_origin": "manual_import",
        "volume_caliber_note": None,
        "sample_posts": [],
        "scene_tag": None,
        "discovery_track": "business_seed",
        "source_search_keyword": None,
        "source_video_count": 0,
        "reference_market": None,
        "needs_market_variant": False,
        "created_at": now,
        "updated_at": now,
    }
    values.update(overrides)
    return TopicRadarItem(**values)


@pytest_asyncio.fixture()
async def db_env() -> AsyncIterator[tuple[AsyncSession, Workspace]]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as session:
        user = User(
            email=f"w5-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="not-used",
            name="Wave5 Owner",
        )
        session.add(user)
        await session.flush()
        ws = Workspace(name="Wave5 WS", slug="demo", owner_id=user.id)
        session.add(ws)
        await session.commit()
        yield session, ws
    await engine.dispose()


def test_cross_domain_viral_noise_guardrail_and_exporter_exclusion() -> None:
    assert SINGLE_VIDEO_VIRAL_NOISE_MIN_PLAYS == 5_000_000
    assert "catsoftiktok" in CROSS_DOMAIN_NOISE_HASHTAGS
    assert "kucing" in CROSS_DOMAIN_NOISE_SUBSTRINGS
    assert "żłobek" in MOTHER_BABY_PROTECTED_ROOTS

    noise_tags = (
        "#kitty",
        "#meow",
        "#catsoftiktok",
        "#cutecat",
        "#kucing",
        "#catlover",
        "#funny",
        "#funnyvideos",
        "#roblox",
        "#makeup",
        "#haul",
        "#reborn",
        "#kidscartoon",
    )
    for tag in noise_tags:
        blocked, reason = classify_cross_domain_viral_noise(
            tag, source_video_count=3, primary_volume=500, discovery_track="tt_keyword_expansion"
        )
        assert blocked is True, tag
        assert reason == "cross_domain_pet_or_entertainment_noise", tag

    for viral_tag in ("#saline", "#coldandfluseason"):
        blocked, reason = classify_cross_domain_viral_noise(
            viral_tag,
            source_video_count=1,
            primary_volume=6_000_000,
            discovery_track="tt_keyword_expansion",
        )
        assert blocked is True, viral_tag
        assert reason == "cross_domain_viral_noise", viral_tag
        # 业务原表种子不受单视频爆量阈值误伤
        seed_blocked, _ = classify_cross_domain_viral_noise(
            viral_tag,
            source_video_count=1,
            primary_volume=6_000_000,
            discovery_track="business_seed",
        )
        assert seed_blocked is False, viral_tag

    protected_tags = (
        "#newborn",
        "#baby",
        "#postpartum",
        "#twoundertwo",
        "#mouchebébé",
        "#MoucheBébéÉlectrique",
        "#funnybaby",
        "#babyhaul",
        "#motherhood",
        "#familytime",
        "#ostéopathienourrissons",
        "#stillbh",
        "#żłobek",
    )
    for tag in protected_tags:
        blocked, reason = classify_cross_domain_viral_noise(
            tag,
            source_video_count=1,
            primary_volume=9_000_000,
            discovery_track="tt_keyword_expansion",
        )
        assert blocked is False and reason is None, tag

    # 导出器必须剔除标记为跨界噪音的行，且审计器检测出 0 宠物噪音泄露
    assert "out_of_scope_cross_domain_noise" in FORBIDDEN_ENGINEERING_JARGON
    assert "cross_domain_viral_noise" in FORBIDDEN_ENGINEERING_JARGON
    ws_id = uuid.uuid4()
    items = [
        _make_item(ws_id, keyword="#tirelait", primary_volume=20000),
        _make_item(ws_id, keyword="#reborn", primary_volume=12000),
        _make_item(
            ws_id,
            keyword="#kitty",
            platform="tiktok",
            primary_volume=82_000_000,
            raw_metrics={"out_of_scope_cross_domain_noise": True},
        ),
        _make_item(
            ws_id,
            keyword="#saline",
            platform="tiktok",
            primary_volume=9_000_000,
            raw_metrics={"cross_domain_viral_noise": True},
        ),
        _make_item(
            ws_id,
            keyword="#RientroAlLavoro",
            country_code="IT",
            locale="it-IT",
            status="archived",
            usage_priority="不建议使用",
            raw_metrics={"excluded_no_content": True, "excluded_reason": "0条有效母婴内容"},
        ),
    ]
    xlsx = build_v5_wide_table_xlsx(items)
    audit = audit_v5_wide_table_xlsx(xlsx)
    assert audit["cross_domain_pet_noise_count"] == 0
    assert audit["engineering_jargon_hit_count"] == 0
    assert audit["sheets"]["01_法国完整候选池大宽表"]["rows"] == 1
    assert audit["sheets"]["04_无有效内容自动排除清单"]["rows"] == 1


@pytest.mark.asyncio
async def test_needs_market_variant_direct_patch(
    db_env: tuple[AsyncSession, Workspace],
) -> None:
    session, ws = db_env
    item = _make_item(
        ws.id,
        keyword="#WorkingMum",
        country_code="UK",
        locale="en-GB",
        needs_market_variant=False,
        raw_metrics={"increment_source": "欧站小语种变体"},
    )
    session.add(item)
    await session.commit()

    req_true = ItemUpdateRequest(needs_market_variant=True)
    assert req_true.needs_market_variant is True
    batch_req = BatchClassifyRequest(item_ids=[item.id], needs_market_variant=False)
    assert batch_req.needs_market_variant is False

    updated = await svc.update_item(
        session, ws.id, item.id, updates=req_true.model_dump(exclude_unset=True)
    )
    assert updated.needs_market_variant is True
    assert updated.raw_metrics["local_validation_status"] == "待当地业务方确认"

    reverted = await svc.update_item(
        session, ws.id, item.id, updates={"needs_market_variant": False}
    )
    assert reverted.needs_market_variant is False
    assert reverted.raw_metrics["local_validation_status"] == "当地业务方已校验转正"


def test_overview_v5_summary_21_subcategories_147_cells() -> None:
    now = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)
    ws_id = uuid.uuid4()
    items = [
        _make_item(
            ws_id,
            keyword="#poubelleacouches",
            country_code="FR",
            locale="fr-FR",
            product_line="家居",
            applicable_categories=["尿布桶与换尿布"],
            usage_priority="P0必须使用",
            status="monitored",
            auto_update_enabled=True,
            data_origin="live_tikhub",
            primary_volume=5000,
            heat_score=62.5,
            last_collected_at=now - timedelta(hours=2),
            sample_posts=[{"id": "p1", "title": "test", "url": None}],
        ),
        _make_item(
            ws_id,
            keyword="#chargementale",
            country_code="FR",
            locale="fr-FR",
            product_line="跨品线",
            applicable_categories=[],
            scene_tag="Working Moms",
            usage_priority="P1重点推荐",
            data_origin="manual_import",
            source_type="import",
            last_collected_at=now - timedelta(days=3),
        ),
        _make_item(
            ws_id,
            keyword="#fbtag",
            platform="facebook",
            country_code="DE",
            locale="de-DE",
            product_line="喂养(P0)",
            applicable_categories=["餐椅"],
            usage_priority="P2灵活选用",
            data_origin="manual_import",
            stat_caliber="其他",
        ),
        _make_item(
            ws_id,
            keyword="#archived",
            status="archived",
            usage_priority="不建议使用",
            applicable_categories=["吸奶器"],
        ),
    ]
    summary = build_analytics_summary(items, network_mode="offline", generated_at=now)
    AnalyticsSummaryResponse.model_validate(summary)
    v5 = summary["overview_v5_summary"]
    expected_subs = [
        str(cat["value"]) for line in PRODUCT_LINE_TREE_V5 for cat in line["categories"]
    ]
    assert v5["markets"] == list(STANDARD_COUNTRY_CODES)
    assert len(expected_subs) == 21
    assert v5["sub_categories_v5"] == expected_subs
    assert len(v5["heatmap_cells"]) == 7 * 21 == 147
    assert v5["working_moms_active_count"] == 1
    assert v5["p0_count"] == 1
    assert v5["p1_count"] == 1
    assert v5["fresh_24h_count"] == 1
    assert v5["manual_count"] == 2
    assert v5["fb_manual_count"] == 1
    assert v5["sample_post_count"] == 1
    assert v5["live_line_coverage"] == 1
    assert v5["latest_collected_at"] == (now - timedelta(hours=2)).isoformat()

    fr_diaper = next(
        c
        for c in v5["heatmap_cells"]
        if c["country_code"] == "FR" and c["sub_category"] == "尿布桶与换尿布"
    )
    assert fr_diaper["active_count"] == 1
    assert fr_diaper["retained_count"] == 1
    assert fr_diaper["monitored_count"] == 1
    assert fr_diaper["live_count"] == 1
    assert fr_diaper["avg_heat_score"] == 62.5
    assert fr_diaper["heat_sample_count"] == 1


@pytest.mark.asyncio
async def test_sync_v5_snapshot_export_and_idempotent_protected_import(
    tmp_path: Path,
) -> None:
    sync_mod = _load_sync_module()
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async with factory() as session:
        user = User(email="sync-test@example.com", password_hash="x", name="Sync")
        session.add(user)
        await session.flush()
        src_ws = Workspace(name="Src", slug="src", owner_id=user.id)
        dst_ws = Workspace(name="Dst", slug="demo", owner_id=user.id)
        session.add_all([src_ws, dst_ws])
        await session.flush()
        src_ws_id = src_ws.id
        dst_ws_id = dst_ws.id

        # 源库：1 个活跃词（带补充短语）+ 1 个排除项 + 1 个跨界噪音（必须排除）
        session.add_all(
            [
                _make_item(
                    src_ws_id,
                    keyword="#tirelait",
                    primary_volume=99999,
                    data_origin="live_tikhub",
                    owner_name="ShouldStripOwner",
                    scene_tag="Working Moms",
                    source_search_keyword="tire lait",
                    source_video_count=12,
                    needs_market_variant=True,
                    raw_metrics={
                        "supplemental_keywords": ["tirage de lait"],
                        "inferred_scenes": ["Working Moms"],
                    },
                ),
                _make_item(
                    src_ws_id,
                    keyword="#newv5tag",
                    primary_volume=3500,
                    data_origin="live_tikhub",
                    scene_tag="夜间育儿",
                ),
                _make_item(
                    src_ws_id,
                    keyword="#kitty",
                    platform="tiktok",
                    primary_volume=82_000_000,
                    raw_metrics={"out_of_scope_cross_domain_noise": True},
                ),
                _make_item(
                    src_ws_id,
                    keyword="#RientroAlLavoro",
                    country_code="IT",
                    locale="it-IT",
                    status="archived",
                    usage_priority="不建议使用",
                    raw_metrics={"excluded_no_content": True, "excluded_reason": "0条内容"},
                ),
                # 目标生产库已有治理过的 #tirelait
                _make_item(
                    dst_ws_id,
                    keyword="#tirelait",
                    status="monitored",
                    auto_update_enabled=True,
                    usage_priority="P0必须使用",
                    owner_name="Prod MC",
                    marketing_channels=["红人营销", "UGC"],
                    relevance_level="高",
                    meaning_zh="电动吸奶器",
                    primary_volume=12000,
                    data_origin="live_monid",
                    raw_metrics={"manual_maintenance": {"note": "核心词"}},
                ),
            ]
        )
        await session.commit()

        records = await sync_mod.export_snapshot_records(session, src_ws_id)
        assert len(records) == 3  # #tirelait, #newv5tag, #RientroAlLavoro（剔除 #kitty）
        for rec in records:
            for stripped in ("id", "workspace_id", "profile_id", "owner_name"):
                assert stripped not in rec

        gz_path = tmp_path / "v5_snapshot.jsonl.gz"
        sync_mod.write_jsonl_gz(gz_path, records)
        reloaded = sync_mod.read_jsonl_gz(gz_path)

        # dry-run 不写入
        dry_report = await sync_mod.import_snapshot_records(
            session, dst_ws_id, reloaded, dry_run=True
        )
        assert dry_report["dry_run"] is True
        assert dry_report["inserted"] == 2
        assert dry_report["protected_retained"] == 1
        assert dry_report["protected_watchlist"] == 1
        after_dry = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(TopicRadarItem.workspace_id == dst_ws_id)
                )
            )
            .scalars()
            .all()
        )
        assert len(after_dry) == 1

        # 正式首导
        first = await sync_mod.import_snapshot_records(
            session, dst_ws_id, reloaded, dry_run=False
        )
        assert first["inserted"] == 2
        assert first["updated_existing"] == 1
        assert first["protected_retained"] == 1
        assert first["protected_watchlist"] == 1

        dst_rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(TopicRadarItem.workspace_id == dst_ws_id)
                )
            )
            .scalars()
            .all()
        )
        by_kw = {r.keyword: r for r in dst_rows}
        prod_tl = by_kw["#tirelait"]
        assert prod_tl.status == "monitored"
        assert prod_tl.auto_update_enabled is True
        assert prod_tl.usage_priority == "P0必须使用"
        assert prod_tl.owner_name == "Prod MC"
        assert prod_tl.marketing_channels == ["红人营销", "UGC"]
        assert prod_tl.meaning_zh == "电动吸奶器"
        assert prod_tl.primary_volume == 12000  # 不覆盖生产 live_* 声量
        assert prod_tl.needs_market_variant is False  # 不把已治理行标待确认
        assert prod_tl.raw_metrics["manual_maintenance"] == {"note": "核心词"}
        assert prod_tl.scene_tag == "Working Moms"  # 增量补齐缺失 v5 字段
        assert prod_tl.raw_metrics["supplemental_keywords"] == ["tirage de lait"]
        assert by_kw["#newv5tag"].status == "candidate"
        assert by_kw["#RientroAlLavoro"].status == "archived"

        # 幂等二次导入：0 新增、0 更新
        second = await sync_mod.import_snapshot_records(
            session, dst_ws_id, reloaded, dry_run=False
        )
        assert second["inserted"] == 0
        assert second["updated_existing"] == 0
        assert second["protected_retained"] == 1
        assert second["protected_watchlist"] == 1

    await engine.dispose()
