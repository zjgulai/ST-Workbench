"""Wave 2 后端测试：SEO parse quota_estimate、live_p0_only 提交与撤销回滚。"""

from __future__ import annotations

import uuid
from collections.abc import AsyncGenerator, AsyncIterator
from datetime import UTC, datetime, timedelta

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import (
    TopicRadarItem,
    TrendProviderUsageLedger,
)
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.services import topic_radar_service
from data_intelligence_hub.services.topic_radar_service import (
    CollectionRunSummary,
    RefreshOutcome,
)


@pytest_asyncio.fixture()
async def client() -> AsyncIterator[AsyncClient]:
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
    async with AsyncClient(transport=transport, base_url="http://test") as async_client:
        async with session_factory() as session:
            owner = User(
                email=f"w2-{uuid.uuid4().hex[:8]}@example.com",
                password_hash="x",
                name="Wave2 Owner",
            )
            other = User(
                email=f"w2-other-{uuid.uuid4().hex[:8]}@example.com",
                password_hash="x",
                name="Other Owner",
            )
            session.add_all([owner, other])
            await session.flush()
            ws_a = Workspace(
                name="WS A",
                slug=DEMO_WORKSPACE_SLUG,
                owner_id=owner.id,
            )
            ws_b = Workspace(
                name="WS B",
                slug=f"ws-b-{uuid.uuid4().hex[:6]}",
                owner_id=other.id,
            )
            session.add_all([ws_a, ws_b])
            await session.flush()
            session.add_all(
                [
                    WorkspaceMember(workspace_id=ws_a.id, user_id=owner.id, role="owner"),
                    WorkspaceMember(workspace_id=ws_b.id, user_id=other.id, role="owner"),
                ]
            )
            await session.commit()
            owner_id = owner.id
            async_client.session_factory = session_factory  # type: ignore[attr-defined]
            async_client.workspace_id = ws_a.id  # type: ignore[attr-defined]
            async_client.other_workspace_id = ws_b.id  # type: ignore[attr-defined]
        async_client.cookies.set("access_token", create_access_token(owner_id))
        yield async_client

    app.dependency_overrides.clear()
    await engine.dispose()


def _item(
    workspace_id: uuid.UUID,
    *,
    keyword: str,
    platform: str = "instagram",
    locale: str = "en-GB",
    country_code: str = "UK",
    status: str = "candidate",
    usage_priority: str = "P2灵活选用",
    auto_update_enabled: bool = False,
    owner_name: str | None = None,
) -> TopicRadarItem:
    return TopicRadarItem(
        workspace_id=workspace_id,
        platform=platform,
        locale=locale,
        category_line="mother_baby",
        word_type="product",
        keyword=keyword,
        normalized_key=keyword.lstrip("#").strip().lower(),
        seed_keyword=keyword,
        source_type="import",
        status=status,
        auto_update_enabled=auto_update_enabled,
        primary_volume=0,
        primary_unit="posts",
        secondary_volume=0,
        secondary_unit="aux",
        heat_score=0.0,
        raw_metrics={"deferred": True},
        last_collection_status="deferred",
        country_code=country_code,
        stat_caliber="帖子量",
        usage_priority=usage_priority,
        owner_name=owner_name,
        data_origin="manual_import",
    )


def _ledger(
    workspace_id: uuid.UUID,
    *,
    provider: str,
    usage_date: datetime,
) -> TrendProviderUsageLedger:
    return TrendProviderUsageLedger(
        workspace_id=workspace_id,
        provider=provider,
        operation="topic_search",
        platform="instagram",
        endpoint="/test",
        usage_date=usage_date.date(),
        http_status=200,
        succeeded=True,
        cost_usd=0.0,
        latency_ms=100,
        created_at=usage_date,
    )


def _seo_candidate(
    keyword: str,
    *,
    country_code: str = "UK",
    locale: str = "en-GB",
    usage_priority: str = "P0必须使用",
    platforms: list[str] | None = None,
) -> dict[str, object]:
    return {
        "hashtag": "#" + "".join(keyword.split()),
        "keyword": keyword,
        "seo_seed_keyword": keyword,
        "country_code": country_code,
        "locale": locale,
        "product_line": "吸奶器(P0)",
        "sub_category": "吸奶器",
        "word_type": "product",
        "tag_type": "产品词",
        "usage_priority": usage_priority,
        "applicable_categories": ["吸奶器"],
        "platforms": platforms or ["instagram"],
    }


def _fake_refresh_outcome(item: TopicRadarItem) -> RefreshOutcome:
    now = datetime.now(UTC)
    item.last_collected_at = now
    item.last_collection_status = "success"
    item.primary_volume = 1234
    summary = CollectionRunSummary(
        task_run_id=uuid.uuid4(),
        task_id=uuid.uuid4(),
        source_id=uuid.uuid4(),
        platform=item.platform,
        keyword=item.keyword,
        status="success",
        records_count=1,
        error_message=None,
        raw_record_ids=(),
    )
    return RefreshOutcome(
        item=item,
        run=summary,
        previous_primary_volume=0,
        volume_delta=1234,
        deduped=False,
    )


@pytest.mark.asyncio
async def test_seo_parse_quota_estimate_workspace_dedupe_and_remaining_calls(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "collection_network_mode", "offline")
    monkeypatch.setattr(settings, "tikhub_daily_call_limit", 200)
    monkeypatch.setattr(settings, "monid_daily_call_limit", 50)
    monkeypatch.setattr(settings, "exa_daily_call_limit", 100)

    sf = client.session_factory  # type: ignore[attr-defined]
    ws_a = client.workspace_id  # type: ignore[attr-defined]
    ws_b = client.other_workspace_id  # type: ignore[attr-defined]
    now = datetime.now(UTC)
    yesterday = now - timedelta(days=1)

    async with sf() as session:
        session.add_all(
            [
                _item(ws_a, keyword="wearable breast pump", platform="instagram", locale="en-GB"),
                _item(ws_b, keyword="wearable breast pump", platform="tiktok", locale="en-GB"),
                _ledger(ws_a, provider="tikhub", usage_date=now),
                _ledger(ws_a, provider="tikhub", usage_date=now),
                _ledger(ws_b, provider="tikhub", usage_date=now),
                _ledger(ws_a, provider="monid", usage_date=now),
                _ledger(ws_a, provider="monid", usage_date=now),
                # Exa and yesterday rows must not reduce today's TikHub+Monid remaining calls.
                _ledger(ws_a, provider="exa", usage_date=now),
                _ledger(ws_a, provider="tikhub", usage_date=yesterday),
            ]
        )
        await session.commit()

    tsv = (
        "国家\t品线\t品类\t词类\t功能/场景细分\t英语翻译参考\t本地语SEO词\n"
        "UK\t吸奶器(P0)\t吸奶器\t品类词\t可穿戴\twearable breast pump\twearable breast pump\n"
        "FR\t服纺(P1)\t哺乳内衣\t产品词\t外出哺乳\tnursing bra\tsoutien-gorge allaitement"
    )
    resp = await client.post("/api/topic-radar/seo-keywords/parse", json={"raw_text": tsv})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["parsed_count"] == 2
    assert body["quota_estimate"] == {
        "total_platform_pairs": 6,
        "p0_platform_pairs": 3,
        "existing_in_workspace_count": 1,
        "remaining_daily_calls": (200 - 3) + (50 - 2),
        "network_mode": "offline",
    }


@pytest.mark.asyncio
async def test_seo_parse_quota_estimate_clamps_remaining_daily_calls_to_zero(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "collection_network_mode", "restricted")
    monkeypatch.setattr(settings, "tikhub_daily_call_limit", 1)
    monkeypatch.setattr(settings, "monid_daily_call_limit", 1)

    sf = client.session_factory  # type: ignore[attr-defined]
    ws_a = client.workspace_id  # type: ignore[attr-defined]
    now = datetime.now(UTC)
    async with sf() as session:
        session.add_all(
            [
                _ledger(ws_a, provider="tikhub", usage_date=now),
                _ledger(ws_a, provider="tikhub", usage_date=now),
                _ledger(ws_a, provider="monid", usage_date=now),
                _ledger(ws_a, provider="monid", usage_date=now),
            ]
        )
        await session.commit()

    tsv = (
        "国家\t品线\t品类\t词类\t功能/场景细分\t英语翻译参考\t本地语SEO词\n"
        "UK\t吸奶器(P0)\t吸奶器\t品类词\t可穿戴\twearable pump\twearable pump"
    )
    resp = await client.post("/api/topic-radar/seo-keywords/parse", json={"raw_text": tsv})
    assert resp.status_code == 200, resp.text
    estimate = resp.json()["quota_estimate"]
    assert estimate["remaining_daily_calls"] == 0
    assert estimate["network_mode"] == "restricted"


@pytest.mark.asyncio
async def test_seo_commit_collect_mode_defer_zero_calls(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    called: list[uuid.UUID] = []

    async def fail_refresh(
        session: AsyncSession,
        workspace: Workspace,
        item_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> RefreshOutcome:
        del session, workspace, now
        called.append(item_id)
        raise AssertionError("refresh_item must not run in defer mode")

    monkeypatch.setattr(topic_radar_service, "refresh_item", fail_refresh)
    resp = await client.post(
        "/api/topic-radar/seo-keywords/commit",
        json={
            "collect_mode": "defer",
            "platforms": ["instagram"],
            "candidates": [
                _seo_candidate("p0 pump", usage_priority="P0必须使用"),
                _seo_candidate("p1 bra", usage_priority="P1重点推荐"),
            ],
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["collect_mode"] == "defer"
    assert resp.json()["items_created"] == 2
    assert resp.json()["runs"] == []
    assert called == []


@pytest.mark.asyncio
async def test_seo_commit_collect_mode_live_p0_only_refreshes_only_p0(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    refreshed_keywords: list[str] = []

    async def fake_refresh(
        session: AsyncSession,
        workspace: Workspace,
        item_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> RefreshOutcome:
        del now
        item = await topic_radar_service.get_item(session, workspace.id, item_id)
        assert item is not None
        refreshed_keywords.append(f"{item.platform}:{item.keyword}")
        outcome = _fake_refresh_outcome(item)
        await session.commit()
        return outcome

    monkeypatch.setattr(topic_radar_service, "refresh_item", fake_refresh)
    resp = await client.post(
        "/api/topic-radar/seo-keywords/commit",
        json={
            "collect_mode": "live_p0_only",
            "platforms": ["instagram"],
            "candidates": [
                _seo_candidate("p0 pump", usage_priority="P0必须使用", platforms=["instagram"]),
                _seo_candidate("p0 fb skip", usage_priority="P0必须使用", platforms=["facebook"]),
                _seo_candidate("p1 bra", usage_priority="P1重点推荐", platforms=["instagram"]),
                _seo_candidate("p2 carrier", usage_priority="P2灵活选用", platforms=["instagram"]),
                _seo_candidate("p3 study", usage_priority="P3观察研究", platforms=["instagram"]),
            ],
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["collect_mode"] == "live_p0_only"
    assert body["items_created"] == 5
    assert len(body["runs"]) == 1
    assert refreshed_keywords == ["instagram:p0 pump"]

    sf = client.session_factory  # type: ignore[attr-defined]
    ws_a = client.workspace_id  # type: ignore[attr-defined]
    async with sf() as session:
        rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(TopicRadarItem.workspace_id == ws_a)
                )
            )
            .scalars()
            .all()
        )
    by_kw = {row.keyword: row for row in rows}
    assert by_kw["p0 pump"].last_collection_status == "success"
    for deferred_kw in ("p0 fb skip", "p1 bra", "p2 carrier", "p3 study"):
        assert by_kw[deferred_kw].status == "candidate"
        assert by_kw[deferred_kw].last_collection_status == "deferred"


@pytest.mark.asyncio
async def test_seo_commit_collect_mode_live_now_refreshes_all_priorities(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    refreshed_keywords: list[str] = []

    async def fake_refresh(
        session: AsyncSession,
        workspace: Workspace,
        item_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> RefreshOutcome:
        del now
        item = await topic_radar_service.get_item(session, workspace.id, item_id)
        assert item is not None
        refreshed_keywords.append(item.keyword)
        outcome = _fake_refresh_outcome(item)
        await session.commit()
        return outcome

    monkeypatch.setattr(topic_radar_service, "refresh_item", fake_refresh)
    resp = await client.post(
        "/api/topic-radar/seo-keywords/commit",
        json={
            "collect_mode": "live_now",
            "platforms": ["instagram"],
            "candidates": [
                _seo_candidate("live p0", usage_priority="P0必须使用"),
                _seo_candidate("live p1", usage_priority="P1重点推荐"),
                _seo_candidate("live p2", usage_priority="P2灵活选用"),
            ],
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["collect_mode"] == "live_now"
    assert len(resp.json()["runs"]) == 3
    assert set(refreshed_keywords) == {"live p0", "live p1", "live p2"}


@pytest.mark.asyncio
async def test_patch_item_undo_restores_candidate_priority_auto_update_and_clears_owner(
    client: AsyncClient,
) -> None:
    sf = client.session_factory  # type: ignore[attr-defined]
    ws_a = client.workspace_id  # type: ignore[attr-defined]
    async with sf() as session:
        item = _item(
            ws_a,
            keyword="undo patch tag",
            status="candidate",
            usage_priority="P2灵活选用",
            auto_update_enabled=False,
            owner_name=None,
        )
        session.add(item)
        await session.commit()
        item_id = item.id

    triage = await client.patch(
        f"/api/topic-radar/items/{item_id}",
        json={"mc_action": "retain_monitor", "owner_name": "Alice"},
    )
    assert triage.status_code == 200, triage.text
    assert triage.json()["status"] == "monitored"
    assert triage.json()["auto_update_enabled"] is True
    assert triage.json()["owner_name"] == "Alice"

    excluded = await client.patch(
        f"/api/topic-radar/items/{item_id}",
        json={"mc_action": "exclude"},
    )
    assert excluded.status_code == 200
    assert excluded.json()["status"] == "archived"
    assert excluded.json()["usage_priority"] == "不建议使用"

    undo = await client.patch(
        f"/api/topic-radar/items/{item_id}",
        json={
            "status": "candidate",
            "usage_priority": "P2灵活选用",
            "auto_update_enabled": False,
            "owner_name": None,
        },
    )
    assert undo.status_code == 200, undo.text
    body = undo.json()
    assert body["status"] == "candidate"
    assert body["usage_priority"] == "P2灵活选用"
    assert body["auto_update_enabled"] is False
    assert body["next_scheduled_at"] is None
    assert body["owner_name"] is None


@pytest.mark.asyncio
async def test_batch_classify_undo_restores_candidate_priority_auto_update_and_clears_owner(
    client: AsyncClient,
) -> None:
    sf = client.session_factory  # type: ignore[attr-defined]
    ws_a = client.workspace_id  # type: ignore[attr-defined]
    async with sf() as session:
        item_unassigned = _item(
            ws_a,
            keyword="undo batch none",
            status="candidate",
            usage_priority="P2灵活选用",
            auto_update_enabled=False,
            owner_name=None,
        )
        item_owned = _item(
            ws_a,
            keyword="undo batch mia",
            status="candidate",
            usage_priority="P3观察研究",
            auto_update_enabled=False,
            owner_name="Mia",
        )
        session.add_all([item_unassigned, item_owned])
        await session.commit()
        id_none, id_mia = item_unassigned.id, item_owned.id

    triage = await client.post(
        "/api/topic-radar/items/batch-classify",
        json={
            "item_ids": [str(id_none), str(id_mia)],
            "mc_action": "retain_monitor",
            "owner_name": "Alice",
        },
    )
    assert triage.status_code == 200, triage.text
    assert all(row["owner_name"] == "Alice" for row in triage.json()["items"])

    # Explicit null owner_name must clear owner_name back to None on undo.
    undo_none = await client.post(
        "/api/topic-radar/items/batch-classify",
        json={
            "item_ids": [str(id_none)],
            "status": "candidate",
            "usage_priority": "P2灵活选用",
            "auto_update_enabled": False,
            "owner_name": None,
        },
    )
    assert undo_none.status_code == 200, undo_none.text
    restored_none = undo_none.json()["items"][0]
    assert restored_none["status"] == "candidate"
    assert restored_none["usage_priority"] == "P2灵活选用"
    assert restored_none["auto_update_enabled"] is False
    assert restored_none["next_scheduled_at"] is None
    assert restored_none["owner_name"] is None

    # Omitting owner_name keeps existing owner unchanged.
    keep_owner = await client.post(
        "/api/topic-radar/items/batch-classify",
        json={
            "item_ids": [str(id_mia)],
            "status": "candidate",
            "usage_priority": "P3观察研究",
            "auto_update_enabled": False,
        },
    )
    assert keep_owner.status_code == 200
    assert keep_owner.json()["items"][0]["owner_name"] == "Alice"

    # Explicit owner_name restores original owner.
    undo_mia = await client.post(
        "/api/topic-radar/items/batch-classify",
        json={
            "item_ids": [str(id_mia)],
            "status": "candidate",
            "usage_priority": "P3观察研究",
            "auto_update_enabled": False,
            "owner_name": "Mia",
        },
    )
    assert undo_mia.status_code == 200
    restored_mia = undo_mia.json()["items"][0]
    assert restored_mia["status"] == "candidate"
    assert restored_mia["usage_priority"] == "P3观察研究"
    assert restored_mia["auto_update_enabled"] is False
    assert restored_mia["owner_name"] == "Mia"
