"""Wave 2 品线矩阵、MC 分诊、平台原生口径与三态兼容单元测试。"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
import pytest_asyncio
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem, TopicRadarProfile
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.schemas.topic_radar import (
    AnalyticsSummaryResponse,
    BatchClassifyRequest,
    ItemUpdateRequest,
    ProfileResponse,
)
from data_intelligence_hub.services import topic_radar_service as svc
from data_intelligence_hub.services.topic_radar_analytics import build_analytics_summary
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key
from data_intelligence_hub.topic_radar_constants import (
    PRODUCT_LINES,
    STANDARD_COUNTRY_CODES,
)

NOW = datetime(2026, 12, 24, 10, 0, tzinfo=UTC)


def _make_item(
    workspace_id: uuid.UUID | None = None,
    *,
    keyword: str | None = None,
    platform: str = "instagram",
    locale: str = "de-DE",
    country_code: str = "DE",
    stat_caliber: str = "帖子量",
    status: str = "candidate",
    auto_update_enabled: bool = False,
    primary_volume: int = 0,
    usage_priority: str = "P3观察研究",
    product_line: str | None = None,
    applicable_categories: list[str] | None = None,
    raw_metrics: dict[str, Any] | None = None,
    last_collected_at: datetime | None = None,
    heat_trend: str = "待观察",
    next_scheduled_at: datetime | None = None,
    owner_name: str | None = None,
) -> TopicRadarItem:
    text = keyword or f"#wave2-{uuid.uuid4().hex[:10]}"
    return TopicRadarItem(
        id=uuid.uuid4(),
        workspace_id=workspace_id or uuid.uuid4(),
        profile_id=None,
        platform=platform,
        locale=locale,
        category_line="mother_baby",
        word_type="product",
        keyword=text,
        normalized_key=normalize_topic_key(text),
        seed_keyword=text,
        source_type="import",
        status=status,
        auto_update_enabled=auto_update_enabled,
        primary_volume=primary_volume,
        primary_unit="posts",
        secondary_volume=0,
        secondary_unit="aux",
        heat_score=0.0,
        heat_delta=None,
        raw_metrics=raw_metrics or {},
        last_task_run_id=None,
        last_raw_record_id=None,
        last_collected_at=last_collected_at,
        next_scheduled_at=next_scheduled_at,
        last_collection_status="deferred",
        collection_revision=0,
        query_max_results=8,
        top_n=20,
        product_line=product_line,
        sub_scenario=None,
        english_ref=None,
        seo_seed_keyword=text,
        meaning_zh=None,
        heat_trend=heat_trend,
        country_code=country_code,
        stat_caliber=stat_caliber,
        tag_type="产品词",
        applicable_categories=applicable_categories or [],
        target_audiences=[],
        relevance_level="中",
        usage_priority=usage_priority,
        marketing_channels=[],
        owner_name=owner_name,
        previous_primary_volume=None,
        data_origin="manual_import",
        volume_caliber_note=None,
        sample_posts=[],
        created_at=NOW,
        updated_at=NOW,
    )


def _cell(summary: dict[str, Any], country: str, line: str) -> dict[str, Any]:
    row = next(
        r for r in summary["product_line_country_matrix"]["rows"] if r["country_code"] == country
    )
    cell: dict[str, Any] = next(c for c in row["cells"] if c["product_line"] == line)
    return cell


def test_product_line_country_matrix_counts_legacy_and_gap_statuses() -> None:
    items = [
        # DE 吸奶器：3 条已保留（全部自动监测）→ covered
        _make_item(
            country_code="DE",
            product_line="吸奶器(P0)",
            status="monitored",
            auto_update_enabled=True,
        ),
        _make_item(
            country_code="DE",
            product_line="吸奶器(P0)",
            status="monitored",
            auto_update_enabled=True,
        ),
        _make_item(
            country_code="DE",
            product_line="吸奶器(P0)",
            status="monitored",
            auto_update_enabled=True,
        ),
        # 归档条目不得计入 retained/pending
        _make_item(
            country_code="DE",
            product_line="吸奶器(P0)",
            status="archived",
            auto_update_enabled=True,
        ),
        # FR 喂养：旧品类餐具清洗机→奶瓶清洗机→喂养(P0)
        _make_item(
            country_code="FR",
            locale="fr-FR",
            product_line=None,
            applicable_categories=["餐具清洗机"],
            status="monitored",
            auto_update_enabled=True,
        ),
        _make_item(
            country_code="FR",
            locale="fr-FR",
            product_line=None,
            applicable_categories=["奶瓶清洗机"],
            status="candidate",
        ),
        # IT 未知品类不得伪造归入吸奶器
        _make_item(country_code="IT", locale="it-IT", applicable_categories=["未知品类"]),
        # UK 同一条目多品类只计一次；服纺保留 2 条（1 条自动日更）+ 1 条待判断
        _make_item(
            country_code="UK",
            locale="en-GB",
            product_line="吸奶器(P0)",
            applicable_categories=["吸奶器", "暖奶器"],
            status="monitored",
            auto_update_enabled=True,
        ),
        _make_item(country_code="UK", locale="en-GB", product_line="服纺(P1)", status="monitored"),
        _make_item(
            country_code="UK",
            locale="en-GB",
            applicable_categories=["未知品类", "哺乳内衣"],
            status="candidate",
        ),
        _make_item(
            country_code="UK",
            locale="en-GB",
            product_line="服纺(P1)",
            status="monitored",
            auto_update_enabled=True,
        ),
        # PL 仅有候选词：retained == 0 → gap（即使 pending > 0）
        _make_item(
            country_code="PL", locale="pl-PL", product_line="婴幼儿(P0)", status="candidate"
        ),
        # ES 仅归档条目：不计入 retained/pending → gap
        _make_item(country_code="ES", locale="es-ES", product_line="喂养(P0)", status="archived"),
        # Global：FB 即使状态 monitored 也不计日更
        _make_item(
            country_code="Global",
            locale="Global",
            platform="facebook",
            stat_caliber="其他",
            product_line="家纺与出行(P1)",
            status="monitored",
            auto_update_enabled=True,
        ),
        _make_item(
            country_code="Global",
            locale="Global",
            product_line="家纺与出行(P1)",
            status="monitored",
            auto_update_enabled=True,
        ),
    ]
    summary = build_analytics_summary(items, network_mode="offline", min_n=3)
    matrix = summary["product_line_country_matrix"]
    assert [line["value"] for line in matrix["product_lines"]] == list(PRODUCT_LINES)
    assert [line["priority"] for line in matrix["product_lines"]] == ["P0", "P0", "P0", "P1", "P1"]
    assert matrix["product_lines"][0]["sub_categories"] == ["吸奶器", "乳房按摩仪"]
    assert matrix["product_lines"][1]["sub_categories"] == ["奶瓶清洗机", "奶瓶消毒机", "暖奶器"]
    assert matrix["countries"] == list(STANDARD_COUNTRY_CODES)
    assert [row["country_code"] for row in matrix["rows"]] == list(STANDARD_COUNTRY_CODES)
    assert all(len(row["cells"]) == 5 for row in matrix["rows"])

    de_pump = _cell(summary, "DE", "吸奶器(P0)")
    assert (de_pump["retained_count"], de_pump["monitored_count"], de_pump["pending_count"]) == (
        3,
        3,
        0,
    )
    assert de_pump["status"] == "covered"

    fr_feed = _cell(summary, "FR", "喂养(P0)")
    assert (fr_feed["retained_count"], fr_feed["monitored_count"], fr_feed["pending_count"]) == (
        1,
        1,
        1,
    )
    assert fr_feed["status"] == "thin"

    it_row = next(row for row in matrix["rows"] if row["country_code"] == "IT")
    assert all(
        (cell["retained_count"], cell["monitored_count"], cell["pending_count"], cell["status"])
        == (0, 0, 0, "gap")
        for cell in it_row["cells"]
    )

    uk_pump = _cell(summary, "UK", "吸奶器(P0)")
    assert (uk_pump["retained_count"], uk_pump["monitored_count"]) == (1, 1)
    uk_feed = _cell(summary, "UK", "喂养(P0)")
    assert (uk_feed["retained_count"], uk_feed["pending_count"]) == (0, 0)
    uk_textile = _cell(summary, "UK", "服纺(P1)")
    assert (
        uk_textile["retained_count"],
        uk_textile["monitored_count"],
        uk_textile["pending_count"],
    ) == (2, 1, 1)
    assert uk_textile["status"] == "thin"

    pl_baby = _cell(summary, "PL", "婴幼儿(P0)")
    assert (pl_baby["retained_count"], pl_baby["pending_count"], pl_baby["status"]) == (
        0,
        1,
        "gap",
    )
    es_row = next(row for row in matrix["rows"] if row["country_code"] == "ES")
    assert all(cell["status"] == "gap" for cell in es_row["cells"])
    global_home = _cell(summary, "Global", "家纺与出行(P1)")
    assert (global_home["retained_count"], global_home["monitored_count"]) == (2, 1)
    assert matrix["gap_cells"] > 0
    assert matrix["gap_cells"] == summary["topic_counts"]["gap_cell_count"]

    relaxed = build_analytics_summary(items, network_mode="offline", min_n=2)
    assert _cell(relaxed, "UK", "服纺(P1)")["status"] == "covered"
    assert _cell(relaxed, "PL", "婴幼儿(P0)")["status"] == "gap"


def test_mc_triage_progress_counts_and_totals() -> None:
    items = [
        # 吸奶器：2 自动监测 + 1 手工监测 + 1 待判断 + 1 归档 + 1 优先级不建议使用（排除）
        _make_item(product_line="吸奶器(P0)", status="monitored", auto_update_enabled=True),
        _make_item(product_line="吸奶器(P0)", status="monitored", auto_update_enabled=True),
        _make_item(product_line="吸奶器(P0)", status="monitored", auto_update_enabled=False),
        _make_item(product_line="吸奶器(P0)", status="candidate"),
        _make_item(product_line="吸奶器(P0)", status="archived"),
        _make_item(product_line="吸奶器(P0)", status="candidate", usage_priority="不建议使用"),
        # 喂养：仅 1 条候选
        _make_item(product_line="喂养(P0)", status="candidate"),
        # 服纺：2 条自动监测
        _make_item(product_line="服纺(P1)", status="monitored", auto_update_enabled=True),
        _make_item(product_line="服纺(P1)", status="monitored", auto_update_enabled=True),
        # 家纺与出行：FB 不计日更
        _make_item(
            platform="facebook",
            stat_caliber="其他",
            product_line="家纺与出行(P1)",
            status="monitored",
            auto_update_enabled=True,
        ),
        # 未知品类不进入任何品线合计
        _make_item(applicable_categories=["未知品类"], status="candidate"),
    ]
    summary = build_analytics_summary(items, network_mode="offline", min_n=3)
    triage = summary["mc_triage_progress"]
    assert len(triage["lines"]) == 5
    assert [line["product_line"] for line in triage["lines"]] == list(PRODUCT_LINES)
    assert [line["priority"] for line in triage["lines"]] == ["P0", "P0", "P0", "P1", "P1"]
    by_line = {line["product_line"]: line for line in triage["lines"]}
    pump = by_line["吸奶器(P0)"]
    assert pump["total_count"] == 4
    assert pump["retained_count"] == 3
    assert pump["monitored_count"] == 2
    assert pump["pending_count"] == 1
    feed = by_line["喂养(P0)"]
    assert (
        feed["total_count"],
        feed["retained_count"],
        feed["monitored_count"],
        feed["pending_count"],
    ) == (1, 0, 0, 1)
    baby = by_line["婴幼儿(P0)"]
    assert (
        baby["total_count"],
        baby["retained_count"],
        baby["monitored_count"],
        baby["pending_count"],
    ) == (0, 0, 0, 0)
    textile = by_line["服纺(P1)"]
    assert (
        textile["total_count"],
        textile["retained_count"],
        textile["monitored_count"],
        textile["pending_count"],
    ) == (2, 2, 2, 0)
    home = by_line["家纺与出行(P1)"]
    assert (
        home["total_count"],
        home["retained_count"],
        home["monitored_count"],
        home["pending_count"],
    ) == (1, 1, 0, 0)
    assert triage["total_count"] == 8
    assert triage["retained_count"] == 6
    assert triage["monitored_count"] == 4
    assert triage["pending_count"] == 2


def test_platform_caliber_breakdown_platforms_isolated_and_youtube_reference() -> None:
    items = [
        _make_item(
            platform="instagram",
            stat_caliber="帖子量",
            primary_volume=1200,
            last_collected_at=NOW,
            heat_trend="稳定上升",
            usage_priority="P0必须使用",
            raw_metrics={"post_count": 1200},
        ),
        _make_item(
            platform="instagram",
            stat_caliber="帖子量",
            primary_volume=1800,
            last_collected_at=NOW,
            heat_trend="待观察",
            usage_priority="P1重点推荐",
            raw_metrics={"post_count": 1800},
        ),
        _make_item(
            platform="tiktok",
            stat_caliber="浏览量",
            primary_volume=50_000_000,
            last_collected_at=NOW,
            heat_trend="快速上升",
            usage_priority="P2灵活选用",
            raw_metrics={"view_count": 50_000_000},
        ),
        _make_item(
            platform="youtube",
            stat_caliber="视频量",
            primary_volume=10,
            last_collected_at=NOW,
            heat_trend="稳定上升",
            usage_priority="P0必须使用",
            raw_metrics={"video_count": 10, "view_count": 1_000_000},
        ),
        _make_item(
            platform="youtube",
            stat_caliber="视频量",
            primary_volume=30,
            last_collected_at=None,
            heat_trend="待观察",
            usage_priority="P3观察研究",
            raw_metrics={"video_count": 30, "view_count": 3_000_000},
        ),
        _make_item(
            platform="youtube",
            stat_caliber="视频量",
            primary_volume=0,
            last_collected_at=None,
            heat_trend="待观察",
            usage_priority="P3观察研究",
            raw_metrics={"view_count": None},
        ),
        _make_item(
            platform="facebook",
            stat_caliber="不可获取",
            primary_volume=0,
            last_collected_at=None,
            auto_update_enabled=False,
            usage_priority="P3观察研究",
            raw_metrics={"manual": True},
        ),
    ]
    summary = build_analytics_summary(items, network_mode="offline", min_n=2)
    breakdown = summary["platform_caliber_breakdown"]
    assert breakdown["groups"]
    platforms = breakdown["platforms"]
    assert [entry["platform_code"] for entry in platforms] == ["IG", "TT", "YT", "FB"]
    by_code = {entry["platform_code"]: entry for entry in platforms}

    ig = by_code["IG"]
    assert ig["platform"] == "instagram"
    assert ig["display_name"] == "Instagram"
    assert ig["primary_caliber"] == "帖子量"
    assert ig["collection_mode"].startswith("auto")
    assert ig["boundary_note"]
    assert (ig["count"], ig["measured_count"], ig["manual_count"]) == (2, 2, 0)
    assert ig["median"] == 1500.0
    assert ig["rising_trend_count"] == 1
    assert ig["p0_p1_count"] == 2
    assert ig["sample_views_median"] is None

    tt = by_code["TT"]
    assert tt["primary_caliber"] == "浏览量"
    assert tt["collection_mode"].startswith("auto")
    assert (tt["count"], tt["measured_count"]) == (1, 1)
    assert tt["median"] == 50_000_000.0
    assert tt["rising_trend_count"] == 1
    assert tt["p0_p1_count"] == 0
    assert tt["sample_views_median"] is None

    yt = by_code["YT"]
    assert yt["primary_caliber"] == "视频量"
    assert yt["collection_mode"].startswith("auto")
    assert yt["boundary_note"]
    assert yt["count"] == 3
    # 第三条无 view_count，且视频量为 0 未采集，不计入 measured_count
    assert yt["measured_count"] == 2
    # 仅按视频量中位数（10, 30）计算，不能混入播放量
    assert yt["median"] == 20.0
    assert yt["sample_views_median"] == 2_000_000.0
    assert yt["rising_trend_count"] == 1
    assert yt["p0_p1_count"] == 1
    assert yt["manual_count"] == 0

    fb = by_code["FB"]
    assert fb["platform"] == "facebook"
    assert fb["primary_caliber"] == "其他"
    assert fb["collection_mode"] == "manual_only"
    assert fb["boundary_note"]
    assert (fb["count"], fb["measured_count"], fb["manual_count"]) == (1, 0, 1)
    assert fb["median"] is None
    assert fb["rising_trend_count"] == 0
    assert fb["p0_p1_count"] == 0
    assert fb["sample_views_median"] is None

    # 原有 groups 保留且各平台不跨口径混加
    ig_group = next(
        group
        for group in breakdown["groups"]
        if group["platform_code"] == "IG" and group["stat_caliber"] == "帖子量"
    )
    assert ig_group["median"] == 1500.0
    assert len({group["platform_code"] for group in breakdown["groups"]}) <= 4


def test_profile_response_derives_product_line_without_db_column() -> None:
    assert "product_line" not in TopicRadarProfile.__table__.columns
    base: dict[str, Any] = {
        "id": uuid.uuid4(),
        "workspace_id": uuid.uuid4(),
        "project_id": None,
        "name": "Wave2 档案",
        "target_locale": "de-DE",
        "country_code": "DE",
        "category_line": "mother_baby",
        "product_name": "示例产品",
        "product_attributes": [],
        "audience": ["新手妈妈"],
        "pain_points": [],
        "scenarios": [],
        "selling_points": [],
        "created_at": NOW,
        "updated_at": NOW,
    }
    cases = {
        "吸奶器": "吸奶器(P0)",
        "奶瓶清洗机": "喂养(P0)",
        "餐具清洗机": "喂养(P0)",
        "哺乳内衣": "服纺(P1)",
        "婴儿推车": "家纺与出行(P1)",
        "未知品类": None,
        None: None,
    }
    for sub_category, expected in cases.items():
        profile = SimpleNamespace(**base, sub_category=sub_category)
        parsed = ProfileResponse.model_validate(profile)
        assert parsed.product_line == expected
    assert "product_line" in ProfileResponse.model_fields


@pytest_asyncio.fixture
async def db_env() -> AsyncIterator[SimpleNamespace]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    async with session_factory() as session:
        hash_col = next(
            column.name for column in User.__table__.columns if column.name.endswith("_hash")
        )
        owner = User(email=f"wave2-{uuid.uuid4().hex[:10]}@example.com", name="Wave2 Owner")
        setattr(owner, hash_col, "x")
        session.add(owner)
        await session.flush()
        workspace = Workspace(
            name="Wave2 A", slug=f"wave2-a-{uuid.uuid4().hex[:8]}", owner_id=owner.id
        )
        workspace_b = Workspace(
            name="Wave2 B", slug=f"wave2-b-{uuid.uuid4().hex[:8]}", owner_id=owner.id
        )
        session.add_all([workspace, workspace_b])
        await session.flush()
        session.add_all(
            [
                WorkspaceMember(workspace_id=workspace.id, user_id=owner.id, role="owner"),
                WorkspaceMember(workspace_id=workspace_b.id, user_id=owner.id, role="owner"),
            ]
        )
        await session.commit()
        yield SimpleNamespace(
            session=session,
            session_factory=session_factory,
            workspace=workspace,
            workspace_b=workspace_b,
            workspace_id=workspace.id,
            workspace_b_id=workspace_b.id,
        )
    await engine.dispose()


@pytest.mark.asyncio
async def test_batch_classify_mc_action_states_and_legacy_compatibility(
    db_env: SimpleNamespace,
) -> None:
    session: AsyncSession = db_env.session
    ws = db_env.workspace_id
    pump = _make_item(
        ws, product_line="吸奶器(P0)", status="candidate", usage_priority="P3观察研究"
    )
    nursing = _make_item(
        ws, product_line=None, applicable_categories=["哺乳内衣"], usage_priority="P2灵活选用"
    )
    fb = _make_item(
        ws,
        platform="facebook",
        stat_caliber="其他",
        product_line="吸奶器(P0)",
        usage_priority="P3观察研究",
    )
    explicit = _make_item(ws, product_line="服纺(P1)", usage_priority="P3观察研究")
    retain_only = _make_item(
        ws,
        product_line="喂养(P0)",
        usage_priority="P2灵活选用",
        auto_update_enabled=True,
        next_scheduled_at=NOW + timedelta(hours=5),
    )
    exclude = _make_item(
        ws,
        product_line="婴幼儿(P0)",
        usage_priority="P0必须使用",
        auto_update_enabled=True,
        next_scheduled_at=NOW + timedelta(hours=5),
    )
    legacy_arch = _make_item(
        ws,
        product_line="吸奶器(P0)",
        usage_priority="P0必须使用",
        auto_update_enabled=True,
        next_scheduled_at=NOW + timedelta(hours=5),
    )
    legacy_promote = _make_item(
        ws, product_line=None, applicable_categories=["奶瓶清洗机"], usage_priority="P3观察研究"
    )
    legacy_monitor = _make_item(ws, product_line="家纺与出行(P1)", usage_priority="P3观察研究")
    legacy_promote_fb = _make_item(
        ws,
        platform="facebook",
        stat_caliber="其他",
        product_line="吸奶器(P0)",
        usage_priority="P3观察研究",
    )
    session.add_all(
        [
            pump,
            nursing,
            fb,
            explicit,
            retain_only,
            exclude,
            legacy_arch,
            legacy_promote,
            legacy_monitor,
            legacy_promote_fb,
        ]
    )
    await session.commit()

    retained = await svc.batch_classify_items(
        session,
        ws,
        [pump.id, nursing.id, fb.id],
        mc_action="retain_monitor",
        owner_name="Nina",
        now=NOW,
    )
    by_id = {item.id: item for item in retained}
    assert by_id[pump.id].status == "monitored"
    assert by_id[pump.id].usage_priority == "P0必须使用"
    assert by_id[pump.id].auto_update_enabled is True
    assert by_id[pump.id].next_scheduled_at is not None
    assert by_id[pump.id].owner_name == "Nina"
    assert by_id[nursing.id].status == "monitored"
    assert by_id[nursing.id].usage_priority == "P1重点推荐"
    assert by_id[nursing.id].auto_update_enabled is True
    assert by_id[nursing.id].next_scheduled_at is not None
    assert by_id[nursing.id].owner_name == "Nina"
    assert by_id[fb.id].status == "monitored"
    assert by_id[fb.id].usage_priority == "P0必须使用"
    assert by_id[fb.id].auto_update_enabled is False
    assert by_id[fb.id].next_scheduled_at is None
    assert by_id[fb.id].owner_name == "Nina"

    explicit_out = await svc.batch_classify_items(
        session,
        ws,
        [explicit.id],
        mc_action="retain_monitor",
        usage_priority="P2灵活选用",
        owner_name="Leo",
        now=NOW,
    )
    assert explicit_out[0].status == "monitored"
    assert explicit_out[0].usage_priority == "P2灵活选用"
    assert explicit_out[0].auto_update_enabled is True
    assert explicit_out[0].owner_name == "Leo"

    only_out = await svc.batch_classify_items(
        session, ws, [retain_only.id], mc_action="retain_only", now=NOW
    )
    assert only_out[0].status == "monitored"
    assert only_out[0].usage_priority == "P2灵活选用"
    assert only_out[0].auto_update_enabled is False
    assert only_out[0].next_scheduled_at is None

    exclude_out = await svc.batch_classify_items(
        session, ws, [exclude.id], mc_action="exclude", now=NOW
    )
    assert exclude_out[0].status == "archived"
    assert exclude_out[0].usage_priority == "不建议使用"
    assert exclude_out[0].auto_update_enabled is False
    assert exclude_out[0].next_scheduled_at is None

    arch_out = await svc.batch_classify_items(
        session, ws, [legacy_arch.id], status="archived", now=NOW
    )
    assert arch_out[0].status == "archived"
    assert arch_out[0].usage_priority == "不建议使用"
    assert arch_out[0].auto_update_enabled is False
    assert arch_out[0].next_scheduled_at is None

    promote_out = await svc.batch_classify_items(
        session, ws, [legacy_promote.id], promote_to_monitored=True, now=NOW
    )
    assert promote_out[0].status == "monitored"
    assert promote_out[0].usage_priority == "P0必须使用"
    assert promote_out[0].auto_update_enabled is True
    assert promote_out[0].next_scheduled_at is not None

    monitor_out = await svc.batch_classify_items(
        session,
        ws,
        [legacy_monitor.id],
        status="monitored",
        auto_update_enabled=True,
        now=NOW,
    )
    assert monitor_out[0].status == "monitored"
    assert monitor_out[0].usage_priority == "P1重点推荐"
    assert monitor_out[0].auto_update_enabled is True
    assert monitor_out[0].next_scheduled_at is not None

    promote_fb_out = await svc.batch_classify_items(
        session, ws, [legacy_promote_fb.id], promote_to_monitored=True, now=NOW
    )
    assert promote_fb_out[0].status == "monitored"
    assert promote_fb_out[0].auto_update_enabled is False
    assert promote_fb_out[0].next_scheduled_at is None

    with pytest.raises(svc.TopicRadarValidationError):
        await svc.batch_classify_items(session, ws, [pump.id], mc_action="bogus", now=NOW)
    with pytest.raises(ValidationError):
        BatchClassifyRequest(item_ids=[uuid.uuid4()], mc_action="bogus")
    parsed = BatchClassifyRequest(
        item_ids=[uuid.uuid4()],
        mc_action="retain_monitor",
        owner_name="Nina",
    )
    assert parsed.mc_action == "retain_monitor"


@pytest.mark.asyncio
async def test_update_item_patch_three_state_compatibility(db_env: SimpleNamespace) -> None:
    session: AsyncSession = db_env.session
    ws = db_env.workspace_id
    archived_patch = _make_item(
        ws,
        status="monitored",
        product_line="吸奶器(P0)",
        usage_priority="P0必须使用",
        auto_update_enabled=True,
        next_scheduled_at=NOW + timedelta(hours=5),
    )
    priority_exclude = _make_item(
        ws,
        status="monitored",
        product_line="吸奶器(P0)",
        usage_priority="P1重点推荐",
        auto_update_enabled=True,
        next_scheduled_at=NOW + timedelta(hours=5),
    )
    auto_priority = _make_item(ws, product_line="婴幼儿(P0)", usage_priority="P3观察研究")
    auto_fallback = _make_item(
        ws, product_line=None, applicable_categories=["未知品类"], usage_priority="P3观察研究"
    )
    explicit_priority = _make_item(ws, product_line="吸奶器(P0)", usage_priority="P3观察研究")
    auto_off = _make_item(
        ws,
        status="monitored",
        product_line="吸奶器(P0)",
        usage_priority="P0必须使用",
        auto_update_enabled=True,
        next_scheduled_at=NOW + timedelta(hours=5),
    )
    fb_item = _make_item(
        ws,
        platform="facebook",
        stat_caliber="其他",
        product_line="吸奶器(P0)",
        usage_priority="P3观察研究",
    )
    mc_monitor = _make_item(ws, product_line="服纺(P1)", usage_priority="P3观察研究")
    mc_only = _make_item(
        ws,
        product_line="喂养(P0)",
        usage_priority="P2灵活选用",
        auto_update_enabled=True,
        next_scheduled_at=NOW + timedelta(hours=5),
    )
    mc_exclude = _make_item(
        ws,
        product_line="吸奶器(P0)",
        usage_priority="P0必须使用",
        auto_update_enabled=True,
        next_scheduled_at=NOW + timedelta(hours=5),
    )
    session.add_all(
        [
            archived_patch,
            priority_exclude,
            auto_priority,
            auto_fallback,
            explicit_priority,
            auto_off,
            fb_item,
            mc_monitor,
            mc_only,
            mc_exclude,
        ]
    )
    await session.commit()

    result = await svc.update_item(
        session, ws, archived_patch.id, updates={"status": "archived"}, now=NOW
    )
    assert result.status == "archived"
    assert result.usage_priority == "不建议使用"
    assert result.auto_update_enabled is False
    assert result.next_scheduled_at is None

    result = await svc.update_item(
        session, ws, priority_exclude.id, updates={"usage_priority": "不建议使用"}, now=NOW
    )
    assert result.status == "archived"
    assert result.usage_priority == "不建议使用"
    assert result.auto_update_enabled is False
    assert result.next_scheduled_at is None

    result = await svc.update_item(
        session,
        ws,
        auto_priority.id,
        updates={"status": "monitored", "auto_update_enabled": True},
        now=NOW,
    )
    assert result.status == "monitored"
    assert result.usage_priority == "P0必须使用"
    assert result.auto_update_enabled is True
    assert result.next_scheduled_at is not None

    result = await svc.update_item(
        session,
        ws,
        auto_fallback.id,
        updates={"status": "monitored", "auto_update_enabled": True},
        now=NOW,
    )
    assert result.status == "monitored"
    assert result.usage_priority == "P1重点推荐"
    assert result.auto_update_enabled is True
    assert result.next_scheduled_at is not None

    result = await svc.update_item(
        session,
        ws,
        explicit_priority.id,
        updates={
            "status": "monitored",
            "auto_update_enabled": True,
            "usage_priority": "P2灵活选用",
        },
        now=NOW,
    )
    assert result.status == "monitored"
    assert result.usage_priority == "P2灵活选用"
    assert result.auto_update_enabled is True

    result = await svc.update_item(
        session, ws, auto_off.id, updates={"auto_update_enabled": False}, now=NOW
    )
    assert result.status == "monitored"
    assert result.usage_priority == "P0必须使用"
    assert result.auto_update_enabled is False
    assert result.next_scheduled_at is None

    result = await svc.update_item(
        session,
        ws,
        fb_item.id,
        updates={"status": "monitored", "auto_update_enabled": True},
        now=NOW,
    )
    assert result.status == "monitored"
    assert result.usage_priority == "P3观察研究"
    assert result.auto_update_enabled is False
    assert result.next_scheduled_at is None

    result = await svc.update_item(
        session,
        ws,
        mc_monitor.id,
        updates={"mc_action": "retain_monitor", "owner_name": "Mia"},
        now=NOW,
    )
    assert result.status == "monitored"
    assert result.usage_priority == "P1重点推荐"
    assert result.auto_update_enabled is True
    assert result.next_scheduled_at is not None
    assert result.owner_name == "Mia"

    result = await svc.update_item(
        session, ws, mc_only.id, updates={"mc_action": "retain_only"}, now=NOW
    )
    assert result.status == "monitored"
    assert result.usage_priority == "P2灵活选用"
    assert result.auto_update_enabled is False
    assert result.next_scheduled_at is None

    result = await svc.update_item(
        session, ws, mc_exclude.id, updates={"mc_action": "exclude"}, now=NOW
    )
    assert result.status == "archived"
    assert result.usage_priority == "不建议使用"
    assert result.auto_update_enabled is False
    assert result.next_scheduled_at is None

    with pytest.raises(svc.TopicRadarValidationError):
        await svc.update_item(session, ws, fb_item.id, updates={"mc_action": "bogus"}, now=NOW)
    with pytest.raises(ValidationError):
        ItemUpdateRequest(mc_action="bogus")
    assert ItemUpdateRequest(mc_action="exclude").mc_action == "exclude"


@pytest.mark.asyncio
async def test_get_analytics_summary_isolation_and_product_line_filter(
    db_env: SimpleNamespace,
) -> None:
    session: AsyncSession = db_env.session
    ws = db_env.workspace_id
    other_ws = db_env.workspace_b_id
    items = [
        _make_item(
            ws,
            country_code="DE",
            product_line="吸奶器(P0)",
            status="monitored",
            auto_update_enabled=True,
            usage_priority="P0必须使用",
            primary_volume=100,
            last_collected_at=NOW,
            raw_metrics={"post_count": 100},
        ),
        _make_item(
            ws,
            country_code="DE",
            platform="tiktok",
            stat_caliber="浏览量",
            product_line=None,
            applicable_categories=["餐具清洗机"],
            status="candidate",
        ),
        _make_item(
            ws,
            country_code="DE",
            platform="youtube",
            stat_caliber="视频量",
            product_line=None,
            applicable_categories=["未知品类"],
            status="candidate",
        ),
        _make_item(
            ws,
            country_code="DE",
            product_line="吸奶器(P0)",
            status="archived",
            auto_update_enabled=True,
        ),
        _make_item(
            other_ws,
            country_code="DE",
            product_line="吸奶器(P0)",
            status="monitored",
            auto_update_enabled=True,
        ),
    ]
    session.add_all(items)
    await session.commit()

    summary = await svc.get_analytics_summary(session, ws, min_n=3)
    assert summary["total"] == 3
    assert summary["topic_counts"]["active_total"] == 3
    assert summary["topic_counts"]["archived_rejected_count"] == 1
    assert summary["topic_counts"]["workspace_raw_total"] == 4
    assert summary["product_line_country_matrix"]["countries"] == list(STANDARD_COUNTRY_CODES)
    assert (
        summary["product_line_country_matrix"]["gap_cells"]
        == summary["topic_counts"]["gap_cell_count"]
    )
    assert _cell(summary, "DE", "吸奶器(P0)")["retained_count"] == 1
    assert _cell(summary, "DE", "吸奶器(P0)")["monitored_count"] == 1
    assert _cell(summary, "DE", "喂养(P0)")["pending_count"] == 1
    assert summary["mc_triage_progress"]["lines"]
    validated = AnalyticsSummaryResponse.model_validate(summary)
    assert validated.product_line_country_matrix["countries"] == list(STANDARD_COUNTRY_CODES)
    assert validated.mc_triage_progress["lines"]
    assert validated.topic_counts is not None
    assert validated.topic_counts["active_total"] == 3

    filtered = await svc.get_analytics_summary(session, ws, min_n=3, product_line="喂养(P0)")
    assert filtered["total"] == 1
    assert filtered["product_line"] == "喂养(P0)"
    assert filtered["product_line_aggregation"] is not None
    assert _cell(filtered, "DE", "喂养(P0)")["pending_count"] == 1
    assert _cell(filtered, "DE", "吸奶器(P0)")["retained_count"] == 0
