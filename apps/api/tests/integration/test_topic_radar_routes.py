"""欧洲话题雷达 REST API 集成测试。

覆盖：
- 产品档案创建/主题预览/探索提交的完整采集链路（TaskRun/RawRecord/Item）；
- 三平台口径映射、多语种去重与 Top N 保留；
- 重点监测状态流转、每日更新开关、立即增量刷新与调度入口；
- CSV/JSON 导出与原生字符保留；
- quick-collect 新端点契约与 collector 目录同步。
"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncGenerator, AsyncIterator
from datetime import UTC, datetime, timedelta

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.raw_record import RawRecord
from data_intelligence_hub.models.task import TaskRun
from data_intelligence_hub.models.topic_radar import TopicRadarItem
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG

_LAST_OWNER_ID: uuid.UUID | None = None


@pytest_asyncio.fixture()
async def client() -> AsyncIterator[AsyncClient]:
    global _LAST_OWNER_ID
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
        # seed owner/workspace
        async with session_factory() as session:
            owner = User(
                email="owner@example.com", password_hash="x", name="Owner"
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
            _LAST_OWNER_ID = owner.id
            async_client.workspace_id = workspace.id  # type: ignore[attr-defined]
        assert _LAST_OWNER_ID is not None
        async_client.cookies.set("access_token", create_access_token(_LAST_OWNER_ID))
        yield async_client

    app.dependency_overrides.clear()
    await engine.dispose()


def _profile_payload(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "name": "德国 · Haarpflege Pflegeserie",
        "target_locale": "DE-de",
        "category_line": "beauty",
        "product_name": "Haarpflege Serum",
        "audience": ["Frauen über 30"],
        "pain_points": ["trockene Kopfhaut"],
        "scenarios": ["Morgenroutine", "nach dem Sport"],
        "selling_points": ["vegan"],
    }
    payload.update(overrides)
    return payload


@pytest.mark.asyncio
async def test_profile_exploration_full_collection_chain(client: AsyncClient) -> None:
    created = await client.post("/api/topic-radar/profiles", json=_profile_payload())
    assert created.status_code == 201
    profile = created.json()
    assert profile["target_locale"] == "DE-de"
    assert profile["audience"] == ["Frauen über 30"]

    listed = await client.get("/api/topic-radar/profiles")
    assert listed.status_code == 200
    assert any(item["id"] == profile["id"] for item in listed.json())

    themes_resp = await client.get(f"/api/topic-radar/profiles/{profile['id']}/themes")
    assert themes_resp.status_code == 200
    themes = themes_resp.json()["themes"]
    assert len(themes) >= 5
    assert any(theme["dimension"] == "product_audience" for theme in themes)
    selected_themes = themes[:2]

    submit = await client.post(
        f"/api/topic-radar/profiles/{profile['id']}/explore",
        json={
            "platforms": ["instagram", "youtube", "tiktok"],
            "theme_keys": [theme["theme_key"] for theme in selected_themes],
            "top_n": 20,
            "auto_update_enabled": True,
        },
    )
    assert submit.status_code == 201, submit.text
    body = submit.json()
    assert body["themes_submitted"] == 2
    assert len(body["runs"]) == 6
    assert body["items_created"] > 0
    assert body["items_merged"] > 0
    assert {run["platform"] for run in body["runs"]} == {
        "instagram",
        "youtube",
        "tiktok",
    }
    assert all(run["status"] == "success" for run in body["runs"])
    assert all(run["raw_record_ids"] for run in body["runs"])

    # 验证底层真实运行与 RawRecord 可追溯。
    session_factory = client.session_factory  # type: ignore[attr-defined]
    async with session_factory() as session:
        run_ids = [uuid.UUID(run["task_run_id"]) for run in body["runs"]]
        task_runs = (
            await session.execute(select(TaskRun).where(TaskRun.id.in_(run_ids)))
        ).scalars().all()
        assert len(task_runs) == 6
        raw_count = int(
            (
                await session.execute(
                    select(func.count()).select_from(RawRecord).where(
                        RawRecord.task_run_id.in_(run_ids)
                    )
                )
            ).scalar_one()
        )
        assert raw_count >= 6 * 4
        items = (await session.execute(select(TopicRadarItem))).scalars().all()
        assert items
        # 去重：同平台/语种/规范化键只有一条；种子带 # 的更高热度被保留。
        keys = [(item.platform, item.locale, item.normalized_key) for item in items]
        assert len(keys) == len(set(keys))
        assert any("#" in item.keyword for item in items)

        first_item = items[0]
        assert first_item.last_raw_record_id is not None
        raw = await session.get(RawRecord, first_item.last_raw_record_id)
        assert raw is not None
        assert raw.record_type == f"topic_radar_{first_item.platform}"
        assert isinstance(raw.content, dict)
        assert "raw_metrics" in raw.content
        assert first_item.last_task_run_id is not None

    # 三平台口径映射校验。
    expected_units = {
        "instagram": ("posts", "interactions", "post_count", "avg_engagement"),
        "youtube": ("views", "videos", "view_count", "video_count"),
        "tiktok": ("views", "videos", "view_count", "publish_count"),
    }
    for platform, (p_unit, s_unit, p_field, s_field) in expected_units.items():
        resp = await client.get(
            "/api/topic-radar/items",
            params={"platform": platform, "locale": "DE-de", "limit": 100},
        )
        assert resp.status_code == 200
        rows = resp.json()["items"]
        assert rows
        assert all(row["primary_unit"] == p_unit for row in rows)
        assert all(row["secondary_unit"] == s_unit for row in rows)
        sample = rows[0]
        raw_metrics = sample["raw_metrics"]
        assert p_field in raw_metrics
        assert "avg_likes" in raw_metrics
        assert "avg_comments" in raw_metrics or "avg_shares" in raw_metrics
        assert s_field in raw_metrics or platform == "instagram"

    # 组合筛选 + 模糊搜索 + 热度排序 + 原生变音字符保留。
    filtered = await client.get(
        "/api/topic-radar/items",
        params={
            "locale": "DE-de",
            "platform": "instagram",
            "category_line": "beauty",
            "word_type": "audience",
            "status": "candidate",
            "q": "über",
            "sort": "heat_desc",
        },
    )
    assert filtered.status_code == 200
    filtered_items = filtered.json()["items"]
    assert filtered_items
    assert all(
        "über" in item["keyword"].lower()
        or "über" in item["normalized_key"]
        or "über" in item["seed_keyword"].lower()
        for item in filtered_items
    )
    heats = [item["heat_score"] for item in filtered_items]
    assert heats == sorted(heats, reverse=True)
    assert all(0.0 <= heat <= 100.0 for heat in heats)


@pytest.mark.asyncio
async def test_direct_keyword_batch_validation_and_top_n_retention(
    client: AsyncClient,
) -> None:
    blank = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["   "],
            "platforms": ["instagram"],
            "locale": "DE-de",
            "category_line": "beauty",
        },
    )
    assert blank.status_code == 422

    bad_locale = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["Haarpflege"],
            "platforms": ["instagram"],
            "locale": "US-en",
            "category_line": "beauty",
        },
    )
    assert bad_locale.status_code == 422

    bad_platform = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["Haarpflege"],
            "platforms": ["facebook"],
            "locale": "DE-de",
            "category_line": "beauty",
        },
    )
    assert bad_platform.status_code == 422

    ok = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["Haarpflege", "#Haarpflege"],
            "platforms": ["instagram"],
            "locale": "DE-de",
            "category_line": "beauty",
            "word_type": "product",
            "top_n": 3,
            "auto_update_enabled": True,
        },
    )
    assert ok.status_code == 201, ok.text
    body = ok.json()
    assert len(body["runs"]) == 1
    assert body["items_created"] >= 4
    assert body["retention_archived"] >= 1

    candidates = await client.get(
        "/api/topic-radar/items",
        params={
            "platform": "instagram",
            "locale": "DE-de",
            "status": "candidate",
            "limit": 100,
        },
    )
    assert candidates.status_code == 200
    assert candidates.json()["total"] == 3

    archived = await client.get(
        "/api/topic-radar/items",
        params={
            "platform": "instagram",
            "locale": "DE-de",
            "status": "archived",
            "limit": 100,
        },
    )
    assert archived.json()["total"] >= 1


@pytest.mark.asyncio
async def test_status_auto_update_refresh_and_scheduler(client: AsyncClient) -> None:
    submit = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["Haarpflege"],
            "platforms": ["instagram"],
            "locale": "DE-de",
            "category_line": "beauty",
            "top_n": 20,
        },
    )
    assert submit.status_code == 201
    rows = (
        await client.get(
            "/api/topic-radar/items",
            params={"platform": "instagram", "sort": "heat_asc", "limit": 100},
        )
    ).json()["items"]
    assert rows
    item = rows[0]
    old_task_run_id = item["last_task_run_id"]
    old_heat = item["heat_score"]

    invalid = await client.patch(
        f"/api/topic-radar/items/{item['id']}", json={"status": "bogus"}
    )
    assert invalid.status_code == 422

    monitored = await client.patch(
        f"/api/topic-radar/items/{item['id']}", json={"status": "monitored"}
    )
    assert monitored.status_code == 200
    assert monitored.json()["status"] == "monitored"

    archived = await client.patch(
        f"/api/topic-radar/items/{item['id']}", json={"status": "archived"}
    )
    assert archived.status_code == 200
    assert archived.json()["status"] == "archived"
    assert archived.json()["next_scheduled_at"] is None

    restored = await client.patch(
        f"/api/topic-radar/items/{item['id']}",
        json={"status": "candidate", "auto_update_enabled": False},
    )
    assert restored.status_code == 200
    assert restored.json()["auto_update_enabled"] is False
    assert restored.json()["next_scheduled_at"] is None

    enabled = await client.patch(
        f"/api/topic-radar/items/{item['id']}",
        json={"auto_update_enabled": True},
    )
    assert enabled.status_code == 200
    assert enabled.json()["auto_update_enabled"] is True
    assert enabled.json()["next_scheduled_at"] is not None

    batch = await client.post(
        "/api/topic-radar/items/status",
        json={"item_ids": [item["id"]], "status": "monitored"},
    )
    assert batch.status_code == 200
    assert batch.json()[0]["status"] == "monitored"

    batch_auto = await client.post(
        "/api/topic-radar/items/auto-update",
        json={"item_ids": [item["id"]], "auto_update_enabled": True},
    )
    assert batch_auto.status_code == 200
    assert batch_auto.json()[0]["auto_update_enabled"] is True

    refreshed = await client.post(f"/api/topic-radar/items/{item['id']}/refresh")
    assert refreshed.status_code == 200, refreshed.text
    refreshed_body = refreshed.json()
    assert refreshed_body["run"]["status"] == "success"
    assert refreshed_body["run"]["raw_record_ids"]
    assert refreshed_body["item"]["last_task_run_id"] != old_task_run_id
    assert refreshed_body["item"]["collection_revision"] == 1
    assert refreshed_body["item"]["heat_delta"] is not None
    assert refreshed_body["item"]["heat_score"] >= old_heat
    assert refreshed_body["item"]["last_collected_at"] is not None

    future = (datetime.now(UTC) + timedelta(days=3)).isoformat()
    due = await client.post(
        "/api/topic-radar/scheduler/run",
        json={"now": future, "limit": 50},
    )
    assert due.status_code == 200, due.text
    due_body = due.json()
    assert due_body["processed"] >= 1
    assert due_body["succeeded"] == due_body["processed"]
    assert due_body["failed"] == 0
    assert all(result["status"] == "success" for result in due_body["results"])

    forced = await client.post(
        "/api/topic-radar/scheduler/run",
        json={"force": True, "limit": 50},
    )
    assert forced.status_code == 200
    assert forced.json()["processed"] >= 1


@pytest.mark.asyncio
async def test_export_csv_json_preserves_native_characters(
    client: AsyncClient,
) -> None:
    submit = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["Sérum visage"],
            "platforms": ["instagram"],
            "locale": "FR-fr",
            "category_line": "beauty",
            "top_n": 20,
        },
    )
    assert submit.status_code == 201
    rows = (
        await client.get(
            "/api/topic-radar/items",
            params={"platform": "instagram", "locale": "FR-fr", "limit": 100},
        )
    ).json()["items"]
    assert rows
    monitored_ids = [rows[0]["id"], rows[1]["id"]]
    monitor_resp = await client.post(
        "/api/topic-radar/items/status",
        json={"item_ids": monitored_ids, "status": "monitored"},
    )
    assert monitor_resp.status_code == 200

    csv_resp = await client.get(
        "/api/topic-radar/items/export",
        params={"format": "csv", "platform": "instagram"},
    )
    assert csv_resp.status_code == 200
    assert csv_resp.headers["content-type"].startswith("text/csv")
    assert "attachment" in csv_resp.headers["content-disposition"]
    header = csv_resp.text.splitlines()[0]
    assert "keyword" in header
    assert "top_n" in header
    assert "raw_metrics" in header
    assert len(csv_resp.text.splitlines()) - 1 == len(rows)
    assert "é" in csv_resp.text
    assert "Sérum" in csv_resp.text or "sérum" in csv_resp.text

    # 未指定 status 时必须与列表口径一致（全部状态），不能偷换成 monitored。
    json_resp = await client.get(
        "/api/topic-radar/items/export",
        params={"format": "json", "platform": "instagram"},
    )
    assert json_resp.status_code == 200
    payload = json_resp.json()
    assert payload["count"] == len(rows)
    assert {item["status"] for item in payload["items"]} == {"monitored", "candidate"}
    assert "é" in json_resp.text
    assert json.loads(json_resp.text)["filters"]["status"] is None
    assert all("top_n" in item for item in payload["items"])

    monitored_resp = await client.get(
        "/api/topic-radar/items/export",
        params={"format": "json", "platform": "instagram", "status": "monitored"},
    )
    assert monitored_resp.status_code == 200
    monitored_payload = monitored_resp.json()
    assert monitored_payload["count"] == 2
    assert all(
        item["status"] == "monitored" for item in monitored_payload["items"]
    )
    assert json.loads(monitored_resp.text)["filters"]["status"] == "monitored"

    bad_format = await client.get(
        "/api/topic-radar/items/export", params={"format": "xlsx"}
    )
    assert bad_format.status_code == 400


@pytest.mark.asyncio
async def test_resubmission_propagates_top_n_and_auto_update(
    client: AsyncClient,
) -> None:
    payload = {
        "keywords": ["Haarpflege"],
        "platforms": ["instagram"],
        "locale": "DE-de",
        "category_line": "beauty",
        "top_n": 12,
        "auto_update_enabled": False,
    }
    first = await client.post("/api/topic-radar/keywords/batch", json=payload)
    assert first.status_code == 201, first.text

    items = (
        await client.get(
            "/api/topic-radar/items",
            params={"platform": "instagram", "locale": "DE-de", "limit": 100},
        )
    ).json()["items"]
    assert items
    assert all(item["top_n"] == 12 for item in items)
    assert all(item["auto_update_enabled"] is False for item in items)
    assert all(item["next_scheduled_at"] is None for item in items)

    payload.update(top_n=8, auto_update_enabled=True)
    second = await client.post("/api/topic-radar/keywords/batch", json=payload)
    assert second.status_code == 201, second.text

    updated = (
        await client.get(
            "/api/topic-radar/items",
            params={"platform": "instagram", "locale": "DE-de", "limit": 100},
        )
    ).json()["items"]
    assert len(updated) == len(items)
    assert all(item["top_n"] == 8 for item in updated)
    assert all(item["auto_update_enabled"] is True for item in updated)
    assert all(item["next_scheduled_at"] is not None for item in updated)


@pytest.mark.asyncio
async def test_quick_collect_topic_endpoint_and_catalog_sync(
    client: AsyncClient,
) -> None:
    catalog = await client.get("/api/collectors/catalog")
    assert catalog.status_code == 200
    endpoints = {
        endpoint["endpoint_type"]
        for group in catalog.json()["collectors"]
        for endpoint in group["endpoints"]
    }
    assert {
        "instagram_topic_search",
        "youtube_topic_search",
        "tiktok_topic_search",
    } <= endpoints

    resp = await client.post(
        "/api/quick-collect",
        json={
            "project_id": "",
            "endpoint_type": "instagram_topic_search",
            "params": {"keyword": "Haarpflege", "locale": "DE-de"},
        },
    )
    # project_id 缺失应由请求校验拦截，不产生 500。
    assert resp.status_code == 422

    # 建项目后走 quick-collect 真实链路。
    from data_intelligence_hub.models.project import Project

    session_factory = client.session_factory  # type: ignore[attr-defined]
    async with session_factory() as session:
        workspace_id = client.workspace_id  # type: ignore[attr-defined]
        assert _LAST_OWNER_ID is not None
        project = Project(
            workspace_id=workspace_id,
            name="Quick",
            domain="social",
            owner_id=_LAST_OWNER_ID,
        )
        session.add(project)
        await session.commit()
        project_id = str(project.id)

    ok = await client.post(
        "/api/quick-collect",
        json={
            "project_id": project_id,
            "endpoint_type": "instagram_topic_search",
            "params": {"keyword": "Haarpflege", "locale": "DE-de"},
        },
    )
    assert ok.status_code == 201, ok.text
    body = ok.json()
    assert body["status"] == "success"
    assert body["records_count"] == 8
    assert len(body["records"]) == 8
    first = body["records"][0]["content"]
    assert first["platform"] == "instagram"
    assert first["raw_metrics"]["post_count"] >= 0


@pytest.mark.asyncio
async def test_profile_and_explore_validation_errors(client: AsyncClient) -> None:
    bad_locale = await client.post(
        "/api/topic-radar/profiles", json=_profile_payload(target_locale="US-en")
    )
    assert bad_locale.status_code == 422

    blank_term = await client.post(
        "/api/topic-radar/profiles", json=_profile_payload(audience=["  "])
    )
    assert blank_term.status_code == 422

    blank_product = await client.post(
        "/api/topic-radar/profiles", json=_profile_payload(product_name="  ")
    )
    assert blank_product.status_code == 422

    created = await client.post("/api/topic-radar/profiles", json=_profile_payload())
    profile_id = created.json()["id"]

    missing = await client.get(f"/api/topic-radar/profiles/{uuid.uuid4()}/themes")
    assert missing.status_code == 404

    unknown_theme = await client.post(
        f"/api/topic-radar/profiles/{profile_id}/explore",
        json={"platforms": ["instagram"], "theme_keys": ["does-not-exist"]},
    )
    assert unknown_theme.status_code == 400

    bad_explore_platform = await client.post(
        f"/api/topic-radar/profiles/{profile_id}/explore",
        json={"platforms": ["facebook"]},
    )
    assert bad_explore_platform.status_code == 422
