"""话题雷达单条刷新量差与幂等并发合并集成测试。"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncGenerator, AsyncIterator, Iterator
from datetime import UTC, datetime

import httpx
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.api.routes import topic_radar as topic_radar_routes
from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.services import topic_radar_service
from data_intelligence_hub.services.live_quota_ledger import (
    override_live_http_transport,
)
from data_intelligence_hub.services.topic_radar_service import (
    CollectionRunSummary,
    RefreshOutcome,
    TopicRadarError,
    compute_volume_delta,
)


@pytest.fixture(autouse=True)
def _reset_dedupe_state() -> Iterator[None]:
    topic_radar_routes.reset_refresh_dedupe_state()
    yield
    topic_radar_routes.reset_refresh_dedupe_state()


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
                email=f"idem-{uuid.uuid4().hex[:8]}@example.com",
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
                    workspace_id=workspace.id, user_id=owner.id, role="owner"
                )
            )
            await session.commit()
            owner_id = owner.id
            async_client.session_factory = session_factory  # type: ignore[attr-defined]
            async_client.workspace_id = workspace.id  # type: ignore[attr-defined]
        async_client.cookies.set("access_token", create_access_token(owner_id))
        yield async_client

    app.dependency_overrides.clear()
    await engine.dispose()


async def _seed_item(
    client: AsyncClient,
    *,
    keyword: str = "#StillenMama",
    platform: str = "instagram",
    primary_volume: int = 12_800,
) -> TopicRadarItem:
    session_factory = client.session_factory  # type: ignore[attr-defined]
    workspace_id = client.workspace_id  # type: ignore[attr-defined]
    async with session_factory() as session:
        item = TopicRadarItem(
            workspace_id=workspace_id,
            platform=platform,
            locale="de-DE",
            category_line="mother_baby",
            word_type="audience",
            keyword=keyword,
            normalized_key=keyword.lstrip("#").lower(),
            seed_keyword=keyword,
            source_type="direct_input",
            status="monitored",
            auto_update_enabled=False,
            primary_volume=primary_volume,
            primary_unit="posts",
            secondary_volume=240,
            secondary_unit="interactions",
            heat_score=55.0,
            raw_metrics={"post_count": primary_volume},
            data_origin="offline_fixture",
            country_code="DE",
            stat_caliber="帖子量",
        )
        session.add(item)
        await session.commit()
        await session.refresh(item)
        return item


def _fake_outcome(
    item: TopicRadarItem,
    *,
    previous_volume: int | None,
    new_volume: int,
) -> RefreshOutcome:
    now = datetime.now(UTC)
    item.primary_volume = new_volume
    item.previous_primary_volume = previous_volume
    item.last_collected_at = now
    item.last_collection_status = "success"
    item.updated_at = now
    summary = CollectionRunSummary(
        task_run_id=uuid.uuid4(),
        task_id=uuid.uuid4(),
        source_id=uuid.uuid4(),
        platform=item.platform,
        keyword=item.keyword,
        status="success",
        records_count=1,
        error_message=None,
        raw_record_ids=(str(uuid.uuid4()),),
    )
    delta = (
        None if previous_volume is None else new_volume - previous_volume
    )
    return RefreshOutcome(
        item=item,
        run=summary,
        previous_primary_volume=previous_volume,
        volume_delta=delta,
        deduped=False,
    )


def test_compute_volume_delta_handles_missing_values() -> None:
    assert compute_volume_delta(None, 100) is None
    assert compute_volume_delta(100, None) is None
    assert compute_volume_delta(None, None) is None
    assert compute_volume_delta(1000, 1250) == 250
    assert compute_volume_delta(1250, 1000) == -250
    assert compute_volume_delta(0, 50) == 50


@pytest.mark.asyncio
async def test_refresh_returns_previous_primary_volume_and_volume_delta(
    client: AsyncClient,
) -> None:
    submit = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["#StillenMama"],
            "platforms": ["IG"],
            "country_code": "DE",
            "category_line": "mother_baby",
            "top_n": 20,
            "auto_update_enabled": True,
        },
    )
    assert submit.status_code == 201, submit.text
    items = (
        await client.get(
            "/api/topic-radar/items",
            params={"platform": "IG", "locale": "de-DE", "limit": 50},
        )
    ).json()["items"]
    assert items
    target = items[0]
    old_volume = target["primary_volume"]

    resp = await client.post(f"/api/topic-radar/items/{target['id']}/refresh")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["deduped"] is False
    assert body["previous_primary_volume"] == old_volume
    assert body["volume_delta"] == body["item"]["primary_volume"] - old_volume
    assert body["item"]["previous_primary_volume"] == old_volume
    assert body["run"]["status"] == "success"


@pytest.mark.asyncio
async def test_refresh_returns_negative_volume_delta_when_volume_drops(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "collection_network_mode", "restricted")
    monkeypatch.setattr(settings, "topic_radar_provider", "live_hybrid")
    monkeypatch.setattr(settings, "monid_api_key", None)
    monkeypatch.setenv("TIKHUB_API_KEY", "test-tikhub-key")
    item = await _seed_item(client, keyword="#MamanAllaitante", primary_volume=12_800)

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/instagram/v2/general_search"
        return httpx.Response(
            200,
            json={
                "code": 200,
                "data": {
                    "items": [
                        {
                            "id": "ig_drop_1",
                            "shortcode": "sc_drop",
                            "caption": {"text": "#MamanAllaitante"},
                            "user": {"username": "lea"},
                            "like_count": 5,
                            "comment_count": 1,
                            "taken_at": 1735000000,
                        }
                    ]
                },
            },
        )

    with override_live_http_transport(httpx.MockTransport(handler)):
        resp = await client.post(f"/api/topic-radar/items/{item.id}/refresh")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["previous_primary_volume"] == 12_800
    assert body["item"]["primary_volume"] == 0
    assert body["volume_delta"] == -12_800
    assert body["deduped"] is False


@pytest.mark.asyncio
async def test_refresh_concurrent_double_click_coalesces_single_upstream_call(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = await _seed_item(client, primary_volume=5_000)
    calls = 0
    started = asyncio.Event()
    release = asyncio.Event()

    async def fake_refresh(
        session: AsyncSession,
        workspace: Workspace,
        item_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> RefreshOutcome:
        del workspace, now
        nonlocal calls
        calls += 1
        started.set()
        await release.wait()
        loaded = await topic_radar_service.get_item(
            session, client.workspace_id, item_id  # type: ignore[attr-defined]
        )
        assert loaded is not None
        return _fake_outcome(loaded, previous_volume=5_000, new_volume=6_200)

    monkeypatch.setattr(topic_radar_routes, "refresh_item", fake_refresh)

    req1 = asyncio.create_task(
        client.post(f"/api/topic-radar/items/{item.id}/refresh")
    )
    await started.wait()
    req2 = asyncio.create_task(
        client.post(
            f"/api/topic-radar/items/{item.id}/refresh",
            headers={"X-Idempotency-Key": "click-pair-1"},
        )
    )
    await asyncio.sleep(0.02)
    release.set()
    r1, r2 = await asyncio.gather(req1, req2)

    assert calls == 1
    assert r1.status_code == 200 and r2.status_code == 200
    b1, b2 = r1.json(), r2.json()
    assert b1["deduped"] is False
    assert b2["deduped"] is True
    assert b1["run"]["task_run_id"] == b2["run"]["task_run_id"]
    assert b1["previous_primary_volume"] == 5_000
    assert b1["volume_delta"] == 1_200
    assert b2["previous_primary_volume"] == 5_000
    assert b2["volume_delta"] == 1_200


@pytest.mark.asyncio
async def test_refresh_sequential_within_ttl_dedupes_then_expires(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = await _seed_item(client, primary_volume=2_000)
    calls = 0
    fake_clock = 100.0

    monkeypatch.setattr(
        "data_intelligence_hub.api.routes.topic_radar.time.monotonic",
        lambda: fake_clock,
    )

    async def fake_refresh(
        session: AsyncSession,
        workspace: Workspace,
        item_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> RefreshOutcome:
        del workspace, now
        nonlocal calls
        calls += 1
        loaded = await topic_radar_service.get_item(
            session, client.workspace_id, item_id  # type: ignore[attr-defined]
        )
        assert loaded is not None
        return _fake_outcome(
            loaded,
            previous_volume=2_000 + (calls - 1) * 500,
            new_volume=2_000 + calls * 500,
        )

    monkeypatch.setattr(topic_radar_routes, "refresh_item", fake_refresh)

    r1 = await client.post(
        f"/api/topic-radar/items/{item.id}/refresh",
        headers={"X-Idempotency-Key": "idem-seq-1"},
    )
    assert r1.status_code == 200
    assert r1.json()["deduped"] is False
    assert calls == 1

    fake_clock = 105.0
    r2 = await client.post(
        f"/api/topic-radar/items/{item.id}/refresh",
        headers={"X-Idempotency-Key": "idem-seq-1"},
    )
    assert r2.status_code == 200
    assert r2.json()["deduped"] is True
    assert r2.json()["run"]["task_run_id"] == r1.json()["run"]["task_run_id"]
    assert calls == 1

    fake_clock = 109.0
    r3 = await client.post(
        f"/api/topic-radar/items/{item.id}/refresh",
        headers={"X-Idempotency-Key": "idem-seq-2"},
    )
    assert r3.status_code == 200
    assert r3.json()["deduped"] is False
    assert r3.json()["run"]["task_run_id"] != r1.json()["run"]["task_run_id"]
    assert calls == 2


@pytest.mark.asyncio
async def test_refresh_failure_does_not_poison_cache_and_subsequent_retry_succeeds(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = await _seed_item(client, primary_volume=3_000)
    calls = 0
    started = asyncio.Event()
    release = asyncio.Event()

    async def flaky_refresh(
        session: AsyncSession,
        workspace: Workspace,
        item_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> RefreshOutcome:
        del workspace, now
        nonlocal calls
        calls += 1
        if calls == 1:
            started.set()
            await release.wait()
            raise TopicRadarError("upstream_temporary_failure")
        loaded = await topic_radar_service.get_item(
            session, client.workspace_id, item_id  # type: ignore[attr-defined]
        )
        assert loaded is not None
        return _fake_outcome(loaded, previous_volume=3_000, new_volume=3_400)

    monkeypatch.setattr(topic_radar_routes, "refresh_item", flaky_refresh)

    req1 = asyncio.create_task(
        client.post(
            f"/api/topic-radar/items/{item.id}/refresh",
            headers={"X-Idempotency-Key": "retry-key"},
        )
    )
    await started.wait()
    req2 = asyncio.create_task(
        client.post(
            f"/api/topic-radar/items/{item.id}/refresh",
            headers={"X-Idempotency-Key": "retry-key"},
        )
    )
    await asyncio.sleep(0.02)
    release.set()
    r1, r2 = await asyncio.gather(req1, req2)

    assert calls == 1
    assert r1.status_code == 502
    assert r2.status_code == 502

    r3 = await client.post(
        f"/api/topic-radar/items/{item.id}/refresh",
        headers={"X-Idempotency-Key": "retry-key"},
    )
    assert calls == 2
    assert r3.status_code == 200
    body = r3.json()
    assert body["deduped"] is False
    assert body["previous_primary_volume"] == 3_000
    assert body["volume_delta"] == 400
