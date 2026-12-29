"""v5.0 Wave 3 新增路由集成测试（欧盟变体、4-Sheet 大宽表导出、飞书群机器人批量指令）。"""

from __future__ import annotations

import uuid
from collections.abc import AsyncGenerator, AsyncIterator
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.api.routes import topic_radar as topic_radar_route
from data_intelligence_hub.collectors.outbound_policy import CollectionPolicyDenied
from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.services import social_variant_verifier as variant_mod
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_MONID,
    ProviderQuotaExceededError,
)
from data_intelligence_hub.services.social_bot_mutations import (
    clear_bot_idempotency_cache,
)
from data_intelligence_hub.services.social_wide_table_exporter import (
    SHEET_1_FR_POOL,
    SHEET_2_WORKING_MOMS,
    SHEET_3_TK2Y_EU_VARIANTS,
    SHEET_4_EXCLUDED_NO_CONTENT,
    audit_v5_wide_table_xlsx,
)
from data_intelligence_hub.services.tikhub_transport import (
    TikHubTransportResult,
    reset_tikhub_transport_circuit,
)


@pytest_asyncio.fixture()
async def route_env(
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncIterator[tuple[AsyncSession, AsyncClient, uuid.UUID]]:
    reset_tikhub_transport_circuit()
    clear_bot_idempotency_cache()
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async with session_factory() as session:
        user = User(
            email=f"v5-wave3-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="x",
            name="Wave3 Tester",
        )
        session.add(user)
        await session.flush()
        workspace = Workspace(
            name="Wave3 WS",
            slug=DEMO_WORKSPACE_SLUG,
            owner_id=user.id,
        )
        session.add(workspace)
        await session.flush()
        session.add(
            WorkspaceMember(
                workspace_id=workspace.id, user_id=user.id, role="owner"
            )
        )
        await session.commit()

        settings = get_settings()
        monkeypatch.setattr(settings, "demo_mode", False)
        monkeypatch.setattr(settings, "collection_network_mode", "restricted")
        monkeypatch.setattr(settings, "tikhub_transport_mode", "monid_proxy_first")

        async def override_session() -> AsyncGenerator[AsyncSession, None]:
            yield session

        app.dependency_overrides[get_session] = override_session
        try:
            transport = ASGITransport(app=app)
            async with AsyncClient(
                transport=transport, base_url="http://test"
            ) as client:
                client.cookies.set("access_token", create_access_token(user.id))
                yield session, client, workspace.id
        finally:
            app.dependency_overrides.clear()

    await engine.dispose()
    reset_tikhub_transport_circuit()
    clear_bot_idempotency_cache()


def _seed_item(
    workspace_id: uuid.UUID,
    *,
    keyword: str,
    platform: str,
    locale: str,
    country_code: str,
    product_line: str = "吸奶器(P0)",
    scene_tag: str | None = None,
    discovery_track: str = "business_seed",
    status: str = "candidate",
    primary_volume: int = 1000,
    usage_priority: str = "P1重点推荐",
    raw_metrics: dict[str, Any] | None = None,
    sample_posts: list[dict[str, Any]] | None = None,
    source_search_keyword: str | None = None,
) -> TopicRadarItem:
    return TopicRadarItem(
        workspace_id=workspace_id,
        platform=platform,
        locale=locale,
        country_code=country_code,
        category_line="mother_baby",
        word_type="product",
        keyword=keyword,
        normalized_key=keyword.lstrip("#").lower(),
        seed_keyword=source_search_keyword or keyword,
        source_type="import",
        status=status,
        auto_update_enabled=False,
        primary_volume=primary_volume,
        primary_unit="posts",
        secondary_volume=10,
        secondary_unit="views",
        heat_score=20.0,
        raw_metrics=raw_metrics or {},
        sample_posts=sample_posts or [],
        product_line=product_line,
        applicable_categories=["吸奶器"] if product_line == "吸奶器(P0)" else [],
        scene_tag=scene_tag,
        discovery_track=discovery_track,
        source_search_keyword=source_search_keyword or keyword,
        source_video_count=1,
        usage_priority=usage_priority,
        needs_market_variant=(discovery_track == "cross_market_variant"),
    )


@pytest.mark.asyncio
async def test_eu_variants_route_dry_run_live_and_errors(
    route_env: tuple[AsyncSession, AsyncClient, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, client, workspace_id = route_env

    dry_resp = await client.post(
        "/api/topic-radar/expand/eu-variants",
        json={
            "variants": [
                {
                    "country_code": "DE",
                    "native_phrase": "elektrische Milchpumpe",
                    "product_line": "吸奶器(P0)",
                },
                {
                    "country_code": "PL",
                    "native_phrase": "laktator kwantowy zx99q",
                    "product_line": "吸奶器(P0)",
                },
            ],
            "dry_run": True,
        },
    )
    assert dry_resp.status_code == 200, dry_resp.text
    dry = dry_resp.json()
    assert dry["dry_run"] is True
    assert dry["variants_planned"] == 2
    assert dry["actual_calls"] == 0
    assert dry["estimated_calls"] == 2

    async def fake_call(*args: Any, **kwargs: Any) -> TikHubTransportResult:
        del args
        params = kwargs.get("query_params") or {}
        kw = str(params.get("keyword", ""))
        if "zx99q" in kw:
            return TikHubTransportResult(
                ok=True,
                transport_used="monid_proxy",
                provider_recorded="monid",
                http_status=200,
                payload={},
                items=[],
                pagination_token=None,
                cursor=None,
                has_more=False,
                cost_usd=0.001,
                latency_ms=120,
            )
        return TikHubTransportResult(
            ok=True,
            transport_used="monid_proxy",
            provider_recorded="monid",
            http_status=200,
            payload={},
            items=[
                {
                    "aweme_id": "de1",
                    "desc": "Beste elektrische Milchpumpe für Mama und Baby #Milchpumpe #Stillen",
                    "region": "DE",
                    "statistics": {"play_count": 42000, "digg_count": 880},
                    "cha_list": [{"cha_name": "milchpumpe"}],
                    "text_extra": [],
                }
            ],
            pagination_token=None,
            cursor=None,
            has_more=False,
            cost_usd=0.001,
            latency_ms=150,
        )

    monkeypatch.setattr(variant_mod, "call_tikhub_endpoint", fake_call)
    live_resp = await client.post(
        "/api/topic-radar/expand/eu-variants",
        json={
            "variants": [
                {
                    "country_code": "DE",
                    "native_phrase": "elektrische Milchpumpe",
                    "product_line": "吸奶器(P0)",
                },
                {
                    "country_code": "PL",
                    "native_phrase": "laktator kwantowy zx99q",
                    "product_line": "吸奶器(P0)",
                },
            ],
            "dry_run": False,
        },
    )
    assert live_resp.status_code == 200, live_resp.text
    live = live_resp.json()
    assert live["actual_calls"] == 2
    assert live["items_created"] == 1
    assert live["items_excluded"] == 1
    assert live["verified_items"][0]["local_validation_status"] == "待当地业务方校验"
    assert live["excluded_items"][0]["excluded_no_content"] is True

    excluded_rows = list(
        (
            await session.execute(
                select(TopicRadarItem).where(
                    TopicRadarItem.workspace_id == workspace_id,
                    TopicRadarItem.status == "archived",
                )
            )
        ).scalars()
    )
    assert len(excluded_rows) == 1
    assert excluded_rows[0].auto_update_enabled is False

    async def raise_quota(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise ProviderQuotaExceededError(
            PROVIDER_MONID, "Monid 当日预算已耗尽", code="daily_quota_reached"
        )

    monkeypatch.setattr(topic_radar_route, "expand_eu_locale_variants", raise_quota)
    quota_resp = await client.post(
        "/api/topic-radar/expand/eu-variants",
        json={"dry_run": False},
    )
    assert quota_resp.status_code == 429
    assert quota_resp.json()["detail"]["code"] == "daily_quota_reached"

    async def raise_policy(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise CollectionPolicyDenied(
            "offline mode denies outbound calls", code="offline_mode_blocked"
        )

    monkeypatch.setattr(topic_radar_route, "expand_eu_locale_variants", raise_policy)
    policy_resp = await client.post(
        "/api/topic-radar/expand/eu-variants",
        json={"dry_run": False},
    )
    assert policy_resp.status_code == 403


@pytest.mark.asyncio
async def test_export_v5_candidate_pool_xlsx_and_analytics_dedup(
    route_env: tuple[AsyncSession, AsyncClient, uuid.UUID],
) -> None:
    session, client, workspace_id = route_env
    session.add_all(
        [
            _seed_item(
                workspace_id,
                keyword="#mamanorganisee",
                platform="instagram",
                locale="fr-FR",
                country_code="FR",
                product_line="跨品线",
                scene_tag="Working Moms",
                primary_volume=12000,
                raw_metrics={
                    "increment_source": "业务原表存量验证",
                    "local_validation_status": "法国业务原表已核验",
                    "volume_caliber_type": "authoritative_seed_retained",
                    "related_product_lines": ["吸奶器(P0)", "喂养(P0)"],
                },
                sample_posts=[
                    {
                        "title": "Routine matin",
                        "url": "https://www.instagram.com/p/1234567890/",
                    },
                    {
                        "title": "Valid reel",
                        "url": "https://www.instagram.com/p/C8AbCdEf12/",
                    },
                ],
            ),
            _seed_item(
                workspace_id,
                keyword="#mamanorganisée",
                platform="instagram",
                locale="fr-FR",
                country_code="FR",
                product_line="跨品线",
                scene_tag="Working Moms",
                primary_volume=8500,
                raw_metrics={
                    "increment_source": "业务原表存量验证",
                    "local_validation_status": "法国业务原表已核验",
                    "volume_caliber_type": "authoritative_seed_retained",
                },
            ),
            _seed_item(
                workspace_id,
                keyword="#wearablepump",
                platform="tiktok",
                locale="en-US",
                country_code="US",
                product_line="吸奶器(P0)",
                discovery_track="tk_category_2y_top_videos",
                primary_volume=350000,
                raw_metrics={
                    "increment_source": "TK两年爆款聚合",
                    "local_validation_status": "美国跨市场参考（需本土化变体）",
                    "volume_caliber_type": "tt_sample_cumulative_plays",
                },
            ),
            _seed_item(
                workspace_id,
                keyword="#kidscartoon",
                platform="tiktok",
                locale="en-US",
                country_code="US",
                product_line="跨品线",
                status="archived",
                usage_priority="不建议使用",
                raw_metrics={"out_of_scope_minor_line": True},
            ),
            _seed_item(
                workspace_id,
                keyword="#laktatorkwantowyzx99q",
                platform="tiktok",
                locale="pl-PL",
                country_code="PL",
                product_line="吸奶器(P0)",
                status="archived",
                usage_priority="不建议使用",
                discovery_track="cross_market_variant",
                raw_metrics={
                    "excluded_no_content": True,
                    "excluded_reason": "检索返回0条视频内容",
                    "excluded_track": "eu_variants",
                    "local_validation_status": "无有效内容已自动排除",
                },
            ),
        ]
    )
    await session.commit()

    resp = await client.get("/api/topic-radar/export/v5-candidate-pool.xlsx")
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert "attachment" in resp.headers.get("content-disposition", "")
    assert len(resp.content) > 2000

    audit = audit_v5_wide_table_xlsx(resp.content)
    assert list(audit["sheets"].keys()) == [
        SHEET_1_FR_POOL,
        SHEET_2_WORKING_MOMS,
        SHEET_3_TK2Y_EU_VARIANTS,
        SHEET_4_EXCLUDED_NO_CONTENT,
    ]
    assert audit["spaced_hashtag_count"] == 0
    assert audit["broken_numeric_ig_links"] == 0
    assert audit["minor_line_leak_count"] == 0
    assert audit["engineering_jargon_hit_count"] == 0
    assert audit["excluded_sheet_rows"] == 1
    assert ["#mamanorganisee", "#mamanorganisée"] in audit["nfc_twin_pairs_found"]

    # Existing /items/export remains untouched
    legacy_resp = await client.get("/api/topic-radar/items/export?format=csv")
    assert legacy_resp.status_code == 200
    assert "text/csv" in legacy_resp.headers["content-type"]

    # Analytics summary carries deduped_cross_line_volume
    analytics_resp = await client.get("/api/topic-radar/analytics/summary")
    assert analytics_resp.status_code == 200, analytics_resp.text
    deduped = analytics_resp.json()["deduped_cross_line_volume"]
    assert deduped is not None
    assert deduped["no_cross_line_double_count"] is True
    assert deduped["deduped_total_unique_tuples"] == 3


@pytest.mark.asyncio
async def test_bot_mutations_route_actions_validation_and_idempotency(
    route_env: tuple[AsyncSession, AsyncClient, uuid.UUID],
) -> None:
    session, client, workspace_id = route_env

    # 1. Mixed valid + invalid batch using X-Idempotency-Key header
    payload = {
        "requested_by": "ops_alice",
        "source_channel": "feishu_bot",
        "mutations": [
            {
                "action": "add",
                "hashtag": "#tirerlaitbureau",
                "country_code": "FR",
                "platform": "instagram",
                "product_line": "吸奶器(P0)",
                "scene_tag": "Working Moms",
            },
            {
                "action": "add",
                "hashtag": "missing hash tag",
                "country_code": "FR",
                "product_line": "吸奶器(P0)",
            },
            {
                "action": "add",
                "hashtag": "#badtoytag",
                "country_code": "US",
                "product_line": "玩具早教",
            },
        ],
    }
    first = await client.post(
        "/api/topic-radar/bot/mutations",
        headers={"X-Idempotency-Key": "batch-hdr-001"},
        json=payload,
    )
    assert first.status_code == 200, first.text
    data = first.json()
    assert data["idempotency_key"] == "batch-hdr-001"
    assert data["deduped"] is False
    assert data["total"] == 3
    assert data["succeeded"] == 1
    assert data["failed"] == 2
    assert data["receipts"][0]["ok"] is True
    assert data["receipts"][1]["error_code"] == "invalid_compact_hashtag"
    assert data["receipts"][2]["error_code"] == "invalid_product_line"

    # Replay via header -> deduped=True
    replay_hdr = await client.post(
        "/api/topic-radar/bot/mutations",
        headers={"X-Idempotency-Key": "batch-hdr-001"},
        json=payload,
    )
    assert replay_hdr.status_code == 200
    assert replay_hdr.json()["deduped"] is True

    # 2. Body idempotency_key: update_priority / approve_local_variant / assign_scene_tag / exclude
    follow_up = await client.post(
        "/api/topic-radar/bot/mutations",
        json={
            "idempotency_key": "batch-body-002",
            "mutations": [
                {
                    "action": "update_priority",
                    "hashtag": "#tirerlaitbureau",
                    "country_code": "FR",
                    "usage_priority": "P0必须使用",
                },
                {
                    "action": "approve_local_variant",
                    "hashtag": "#tirerlaitbureau",
                    "country_code": "FR",
                },
                {
                    "action": "assign_scene_tag",
                    "hashtag": "#tirerlaitbureau",
                    "country_code": "FR",
                    "scene_tag": "Working Moms",
                },
                {
                    "action": "exclude",
                    "hashtag": "#tirerlaitbureau",
                    "country_code": "FR",
                },
            ],
        },
    )
    assert follow_up.status_code == 200, follow_up.text
    assert follow_up.json()["succeeded"] == 4
    assert follow_up.json()["failed"] == 0

    replay_body = await client.post(
        "/api/topic-radar/bot/mutations",
        json={
            "idempotency_key": "batch-body-002",
            "mutations": [{"action": "exclude", "hashtag": "#tirerlaitbureau"}],
        },
    )
    assert replay_body.status_code == 200
    assert replay_body.json()["deduped"] is True

    row = (
        await session.execute(
            select(TopicRadarItem).where(
                TopicRadarItem.workspace_id == workspace_id,
                TopicRadarItem.normalized_key == "tirerlaitbureau",
            )
        )
    ).scalar_one()
    assert row.status == "archived"
    assert row.auto_update_enabled is False
    assert row.raw_metrics["local_validation_status"] == "业务方群机器人已排除"
    assert row.raw_metrics["related_product_lines"]
