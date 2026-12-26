"""欧洲话题雷达 REST API 集成测试。

覆盖：
- 产品档案创建/主题预览/探索提交的完整采集链路（TaskRun/RawRecord/Item）；
- 三平台口径映射、多语种去重与 Top N 保留；
- 重点监测状态流转、每日更新开关、立即增量刷新与调度入口；
- CSV/JSON 导出与原生字符保留；
- quick-collect 新端点契约与 collector 目录同步。
"""

from __future__ import annotations

import io
import json
import unicodedata
import uuid
from collections.abc import AsyncGenerator, AsyncIterator
from datetime import UTC, datetime, timedelta

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from openpyxl import load_workbook  # type: ignore[import-untyped]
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
        "youtube": ("videos", "views", "video_count", "view_count"),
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
            "platforms": ["linkedin"],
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
    header = csv_resp.text.splitlines()[0].lstrip("\ufeff")
    assert header.split(",") == [
        "Hashtag",
        "标签含义",
        "话题量",
        "近期热度趋势",
        "适用国家",
        "社媒平台",
        "话题量统计口径",
        "标签类型",
        "适用品类",
        "目标人群",
        "品牌/品类相关性",
        "使用优先级",
        "适用营销渠道",
        "数据更新时间",
        "负责人",
    ]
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
        "/api/topic-radar/items/export", params={"format": "pdf"}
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


@pytest.mark.asyncio
async def test_keyword_batch_15col_fields_and_facebook_manual_boundary(
    client: AsyncClient,
) -> None:
    resp = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["#Milchpumpe"],
            "platforms": ["IG", "YT", "TT", "FB"],
            "country_code": "DE",
            "category_line": "mother_baby",
            "tag_type": "产品词",
            "meaning_zh": "吸奶器",
            "applicable_categories": ["吸奶器", "暖奶器"],
            "target_audiences": ["哺乳期妈妈", "职场妈妈"],
            "relevance_level": "高",
            "usage_priority": "P0必须使用",
            "marketing_channels": ["红人营销", "UGC", "社媒广告"],
            "owner_name": "Mira",
            "status": "monitored",
            "auto_update_enabled": True,
            "top_n": 20,
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert {run["platform"] for run in body["runs"]} == {
        "instagram",
        "youtube",
        "tiktok",
    }
    assert all(run["status"] == "success" for run in body["runs"])

    ig_items = (
        await client.get(
            "/api/topic-radar/items",
            params={"platform": "IG", "country_code": "DE", "limit": 100},
        )
    ).json()["items"]
    seed_ig = next(i for i in ig_items if i["normalized_key"] == "milchpumpe")
    assert seed_ig["hashtag_display"] == "#Milchpumpe"
    assert seed_ig["platform_code"] == "IG"
    assert seed_ig["country_code"] == "DE"
    assert seed_ig["locale"] == "de-DE"
    assert seed_ig["meaning_zh"] == "吸奶器"
    assert seed_ig["applicable_categories"] == ["吸奶器", "暖奶器"]
    assert seed_ig["target_audiences"] == ["哺乳期妈妈", "职场妈妈"]
    assert seed_ig["relevance_level"] == "高"
    assert seed_ig["usage_priority"] == "P0必须使用"
    assert seed_ig["marketing_channels"] == ["红人营销", "UGC", "社媒广告"]
    assert seed_ig["owner_name"] == "Mira"
    assert seed_ig["status"] == "monitored"
    assert seed_ig["tag_type"] == "产品词"
    assert seed_ig["stat_caliber"] == "帖子量"
    assert seed_ig["auto_update_enabled"] is True
    assert seed_ig["next_scheduled_at"] is not None
    assert seed_ig["freshness_status"] == "fresh"

    yt_items = (
        await client.get(
            "/api/topic-radar/items", params={"platform": "YT", "limit": 10}
        )
    ).json()["items"]
    assert yt_items
    assert all(item["stat_caliber"] == "视频量" for item in yt_items)

    fb_items = (
        await client.get(
            "/api/topic-radar/items", params={"platform": "FB", "limit": 10}
        )
    ).json()["items"]
    assert len(fb_items) == 1
    fb = fb_items[0]
    assert fb["keyword"] == "#Milchpumpe"
    assert fb["source_type"] == "manual"
    assert fb["manual_maintenance"] is True
    assert fb["auto_update_enabled"] is False
    assert fb["next_scheduled_at"] is None
    assert fb["stat_caliber"] == "其他"
    assert fb["last_collected_at"] is None
    assert fb["freshness_status"] == "unevaluated"

    fb_refresh = await client.post(f"/api/topic-radar/items/{fb['id']}/refresh")
    assert fb_refresh.status_code == 400

    fb_enable = await client.patch(
        f"/api/topic-radar/items/{fb['id']}",
        json={"auto_update_enabled": True},
    )
    assert fb_enable.status_code == 200
    assert fb_enable.json()["auto_update_enabled"] is False
    assert fb_enable.json()["next_scheduled_at"] is None


@pytest.mark.asyncio
async def test_import_export_xlsx_and_csv_roundtrip(client: AsyncClient) -> None:
    headers = [
        "Hashtag",
        "标签含义",
        "话题量",
        "近期热度趋势",
        "适用国家",
        "社媒平台",
        "话题量统计口径",
        "标签类型",
        "适用品类",
        "目标人群",
        "品牌/品类相关性",
        "使用优先级",
        "适用营销渠道",
        "数据更新时间",
        "负责人",
    ]
    nfd_warmer = unicodedata.normalize("NFD", "#Flaschenwärmer")
    rows = [
        [
            "#KarmieniePiersią",
            "【示例】母乳喂养",
            "18500",
            "快速上升",
            "PL",
            "IG",
            "帖子量",
            "用户需求词",
            "吸奶器、暖奶器",
            "哺乳期妈妈",
            "高",
            "P0必须使用",
            "红人营销、UGC",
            "2026-12-20 10:00",
            "Anna",
        ],
        [
            nfd_warmer,
            "暖奶器",
            "9000",
            "稳定上升",
            "DE",
            "TT",
            "浏览量",
            "产品词",
            "暖奶器",
            "新手妈妈",
            "高",
            "P1重点推荐",
            "社媒广告",
            "2026-12-20 11:00",
            "Lena",
        ],
        [
            "#Flaschenwärmer".lower(),
            "暖奶器合并",
            "10000",
            "",
            "DE",
            "TT",
            "",
            "",
            "吸奶器",
            "",
            "",
            "",
            "PR传播",
            "",
            "",
        ],
        [
            "#FBManualEU",
            "【示例】FB 存量示例",
            "不可获取",
            "待观察",
            "UK",
            "FB",
            "其他",
            "品牌词",
            "吸奶器",
            "父母及家庭",
            "中",
            "P2灵活选用",
            "PR传播、Campaign",
            "待首次刷新",
            "未指派",
        ],
        [
            "#BadCountry",
            "坏国家",
            "100",
            "稳定",
            "XX",
            "IG",
            "帖子量",
            "产品词",
            "",
            "",
            "高",
            "P0必须使用",
            "",
            "",
            "",
        ],
        [
            "#BadTrend",
            "坏趋势",
            "100",
            "飙升",
            "FR",
            "IG",
            "帖子量",
            "产品词",
            "",
            "",
            "高",
            "P0必须使用",
            "",
            "",
            "",
        ],
    ]
    csv_lines = [",".join(headers)]
    for row in rows:
        csv_lines.append(
            ",".join(f'"{str(cell).replace(chr(34), chr(34) * 2)}"' for cell in row)
        )
    csv_bytes = ("\ufeff" + "\n".join(csv_lines)).encode("utf-8")

    imported_resp = await client.post(
        "/api/topic-radar/items/import",
        files={"file": ("base_table.csv", csv_bytes, "text/csv")},
    )
    assert imported_resp.status_code == 200, imported_resp.text
    imported_body = imported_resp.json()
    assert imported_body["format"] == "csv"
    assert imported_body["total_rows"] == 6
    assert imported_body["imported"] == 3
    assert imported_body["merged"] == 1
    assert imported_body["skipped"] == 2
    assert {err["field"] for err in imported_body["errors"]} == {
        "适用国家",
        "近期热度趋势",
    }

    all_items = (
        await client.get("/api/topic-radar/items", params={"limit": 100})
    ).json()["items"]
    polish = next(i for i in all_items if i["keyword"] == "#KarmieniePiersią")
    assert polish["meaning_zh"] == "母乳喂养"
    assert polish["country_code"] == "PL"
    assert polish["locale"] == "pl-PL"
    assert polish["platform"] == "instagram"
    assert polish["stat_caliber"] == "帖子量"
    assert polish["tag_type"] == "用户需求词"
    assert polish["word_type"] == "pain_point"
    assert polish["applicable_categories"] == ["吸奶器", "暖奶器"]
    assert polish["target_audiences"] == ["哺乳期妈妈"]
    assert polish["marketing_channels"] == ["红人营销", "UGC"]
    assert polish["owner_name"] == "Anna"
    assert polish["last_collected_at"] is not None

    german_key = "#Flaschenwärmer".lstrip("#").lower()
    german = next(i for i in all_items if i["normalized_key"] == german_key)
    assert german["keyword"] == "#Flaschenwärmer"  # NFC 保真
    assert german["applicable_categories"] == ["暖奶器", "吸奶器"]
    assert german["marketing_channels"] == ["社媒广告", "PR传播"]
    assert german["auto_update_enabled"] is True

    fb_item = next(i for i in all_items if i["keyword"] == "#FBManualEU")
    assert fb_item["platform"] == "facebook"
    assert fb_item["source_type"] == "import"
    assert fb_item["manual_maintenance"] is True
    assert fb_item["auto_update_enabled"] is False
    assert fb_item["next_scheduled_at"] is None
    assert fb_item["last_collected_at"] is None
    assert fb_item["freshness_status"] == "unevaluated"
    assert fb_item["owner_name"] is None

    # 导出 15 列标准 .xlsx 并校验 Sheet 名、列序与 DataValidation。
    xlsx_resp = await client.get(
        "/api/topic-radar/items/export",
        params={"format": "xlsx", "country_code": "PL"},
    )
    assert xlsx_resp.status_code == 200, xlsx_resp.text
    assert xlsx_resp.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    workbook = load_workbook(io.BytesIO(xlsx_resp.content))
    sheet_name = "欧洲社媒 Hashtag 地图及使用指南"
    assert sheet_name in workbook.sheetnames
    sheet = workbook[sheet_name]
    assert [cell.value for cell in sheet[1]] == headers
    assert sheet.cell(row=2, column=1).value == "#KarmieniePiersią"
    assert sheet.cell(row=2, column=2).value == "母乳喂养"
    assert sheet.cell(row=2, column=5).value == "PL"
    assert sheet.cell(row=2, column=6).value == "IG"
    assert sheet.cell(row=2, column=15).value == "Anna"
    sqref_joined = " ".join(
        str(v.sqref) for v in sheet.data_validations.dataValidation
    )
    for col in ("D", "E", "F", "G", "H", "K", "L"):
        assert f"{col}2:" in sqref_joined

    # 将导出的 .xlsx 原样回导，应全部合并去重、无新增错误。
    reimport_resp = await client.post(
        "/api/topic-radar/items/import",
        files={
            "file": (
                "export.xlsx",
                xlsx_resp.content,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert reimport_resp.status_code == 200, reimport_resp.text
    reimport_body = reimport_resp.json()
    assert reimport_body["format"] == "xlsx"
    assert reimport_body["sheet_name"] == sheet_name
    assert reimport_body["total_rows"] == 1
    assert reimport_body["imported"] == 0
    assert reimport_body["merged"] == 1
    assert reimport_body["skipped"] == 0
    assert reimport_body["errors"] == []

    # 按营销渠道导出 CSV 筛选。
    csv_filtered = await client.get(
        "/api/topic-radar/items/export",
        params={"format": "csv", "marketing_channel": "UGC"},
    )
    assert csv_filtered.status_code == 200
    assert "#KarmieniePiersią" in csv_filtered.text
    assert "#FBManualEU" not in csv_filtered.text
    assert "#Flaschenwärmer" not in csv_filtered.text


@pytest.mark.asyncio
async def test_filters_patch_batch_classify_and_analytics_summary(
    client: AsyncClient,
) -> None:
    de_submit = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["#Milchpumpe"],
            "platforms": ["IG", "YT", "FB"],
            "country_code": "DE",
            "category_line": "mother_baby",
            "tag_type": "产品词",
            "meaning_zh": "吸奶器",
            "applicable_categories": ["吸奶器"],
            "target_audiences": ["哺乳期妈妈"],
            "relevance_level": "高",
            "usage_priority": "P0必须使用",
            "marketing_channels": ["红人营销", "UGC"],
            "owner_name": "Mira",
            "status": "monitored",
        },
    )
    assert de_submit.status_code == 201, de_submit.text

    pl_submit = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["#KarmieniePiersią"],
            "platforms": ["TT"],
            "country_code": "PL",
            "category_line": "mother_baby",
            "tag_type": "用户需求词",
            "applicable_categories": ["吸奶器", "暖奶器"],
            "usage_priority": "P2灵活选用",
            "marketing_channels": ["社媒广告"],
        },
    )
    assert pl_submit.status_code == 201, pl_submit.text

    meta = (await client.get("/api/topic-radar/meta")).json()
    assert meta["excel_sheet_name"] == "欧洲社媒 Hashtag 地图及使用指南"
    assert len(meta["standard_excel_columns"]) == 15
    assert len(meta["seo_extension_columns"]) == 4
    assert [line["value"] for line in meta["product_lines"]] == [
        "吸奶器(P0)",
        "喂养(P0)",
        "婴幼儿(P0)",
        "服纺(P1)",
        "家纺与出行(P1)",
    ]
    assert [line["priority"] for line in meta["product_lines"]] == [
        "P0",
        "P0",
        "P0",
        "P1",
        "P1",
    ]
    flattened_sub_categories = [
        sub
        for line in meta["product_lines"]
        for sub in line["sub_categories"]
    ]
    assert len(flattened_sub_categories) == 15
    assert flattened_sub_categories == meta["sub_categories"]
    assert len(meta["tag_types"]) == 11
    assert len(meta["stat_calibers"]) == 5
    assert len(meta["heat_trends"]) == 5
    assert len(meta["usage_priorities"]) == 5
    assert len(meta["relevance_levels"]) == 3
    assert len(meta["marketing_channels"]) == 6
    assert [c["value"] for c in meta["country_codes"]] == [
        "UK",
        "FR",
        "DE",
        "IT",
        "ES",
        "PL",
        "Global",
        "NL",
    ]
    fb_meta = next(p for p in meta["platforms"] if p["value"] == "facebook")
    assert fb_meta["auto_collect"] is False
    assert fb_meta["short_code"] == "FB"

    filtered = await client.get(
        "/api/topic-radar/items",
        params={
            "country_code": "DE",
            "platform": "IG",
            "stat_caliber": "帖子量",
            "tag_type": "产品词",
            "applicable_category": "吸奶器",
            "target_audience": "哺乳期妈妈",
            "relevance_level": "高",
            "usage_priority": "P0必须使用",
            "marketing_channel": "红人营销",
            "heat_trend": "待观察",
            "status": "monitored",
            "q": "Milchpumpe",
            "sort": "priority_desc",
            "limit": 100,
        },
    )
    assert filtered.status_code == 200, filtered.text
    filtered_items = filtered.json()["items"]
    assert filtered_items
    assert all(
        item["country_code"] == "DE"
        and item["platform"] == "instagram"
        and item["stat_caliber"] == "帖子量"
        and item["usage_priority"] == "P0必须使用"
        for item in filtered_items
    )

    unevaluated = await client.get(
        "/api/topic-radar/items",
        params={"freshness_status": "unevaluated", "limit": 100},
    )
    assert unevaluated.status_code == 200
    assert unevaluated.json()["total"] == 1
    assert unevaluated.json()["items"][0]["platform"] == "facebook"

    ig_items = (
        await client.get(
            "/api/topic-radar/items", params={"platform": "IG", "limit": 100}
        )
    ).json()["items"]
    tt_items = (
        await client.get(
            "/api/topic-radar/items", params={"platform": "TT", "limit": 100}
        )
    ).json()["items"]
    yt_items = (
        await client.get(
            "/api/topic-radar/items", params={"platform": "YT", "limit": 100}
        )
    ).json()["items"]
    fb_items = (
        await client.get(
            "/api/topic-radar/items", params={"platform": "FB", "limit": 100}
        )
    ).json()["items"]
    # 离线夹具故意同时返回 `#Milchpumpe` 与 `milchpumpe`（去重合并为 1 条），
    # 故 8 条原始记录落库为 7 条唯一词条。
    assert len(ig_items) == 7
    assert len(tt_items) == 7
    assert len(yt_items) == 7
    assert len(fb_items) == 1

    target_ig = next(i for i in ig_items if i["normalized_key"] == "milchpumpe")
    patched = await client.patch(
        f"/api/topic-radar/items/{target_ig['id']}",
        json={
            "meaning_zh": "电动吸奶器",
            "tag_type": "功能卖点词",
            "usage_priority": "P1重点推荐",
            "relevance_level": "高",
            "marketing_channels": ["红人营销", "PR传播"],
            "applicable_categories": ["吸奶器", "孕妇枕"],
            "target_audiences": ["职场妈妈"],
            "owner_name": "Lena",
            "country_code": "DE",
            "stat_caliber": "帖子量",
            "heat_trend": "快速上升",
            "top_n": 15,
        },
    )
    assert patched.status_code == 200, patched.text
    patched_body = patched.json()
    assert patched_body["meaning_zh"] == "电动吸奶器"
    assert patched_body["tag_type"] == "功能卖点词"
    assert patched_body["word_type"] == "selling_point"
    assert patched_body["usage_priority"] == "P1重点推荐"
    assert patched_body["marketing_channels"] == ["红人营销", "PR传播"]
    assert patched_body["applicable_categories"] == ["吸奶器", "孕妇枕"]
    assert patched_body["target_audiences"] == ["职场妈妈"]
    assert patched_body["owner_name"] == "Lena"
    assert patched_body["heat_trend"] == "快速上升"
    assert patched_body["top_n"] == 15

    bad_patch = await client.patch(
        f"/api/topic-radar/items/{target_ig['id']}", json={"usage_priority": "P9"}
    )
    assert bad_patch.status_code == 422

    pl_candidates = (
        await client.get(
            "/api/topic-radar/items",
            params={"country_code": "PL", "status": "candidate", "limit": 100},
        )
    ).json()["items"]
    assert len(pl_candidates) >= 2
    classify_ids = [item["id"] for item in pl_candidates[:2]]
    classified = await client.post(
        "/api/topic-radar/items/batch-classify",
        json={
            "item_ids": classify_ids,
            "usage_priority": "P1重点推荐",
            "relevance_level": "高",
            "marketing_channels": ["红人营销", "UGC"],
            "owner_name": "Nadia",
            "promote_to_monitored": True,
        },
    )
    assert classified.status_code == 200, classified.text
    classified_body = classified.json()
    assert classified_body["updated_count"] == 2
    for updated in classified_body["items"]:
        assert updated["status"] == "monitored"
        assert updated["usage_priority"] == "P1重点推荐"
        assert updated["relevance_level"] == "高"
        assert updated["marketing_channels"] == ["红人营销", "UGC"]
        assert updated["owner_name"] == "Nadia"
        assert updated["auto_update_enabled"] is True
        assert updated["next_scheduled_at"] is not None

    fb_classified = await client.post(
        "/api/topic-radar/items/batch-classify",
        json={
            "item_ids": [fb_items[0]["id"]],
            "usage_priority": "P0必须使用",
            "promote_to_monitored": True,
        },
    )
    assert fb_classified.status_code == 200
    fb_after = fb_classified.json()["items"][0]
    assert fb_after["status"] == "monitored"
    assert fb_after["usage_priority"] == "P0必须使用"
    assert fb_after["auto_update_enabled"] is False
    assert fb_after["next_scheduled_at"] is None

    summary_resp = await client.get(
        "/api/topic-radar/analytics/summary", params={"min_n": 2}
    )
    assert summary_resp.status_code == 200, summary_resp.text
    summary = summary_resp.json()
    assert summary["total"] == (
        len(ig_items) + len(tt_items) + len(yt_items) + len(fb_items)
    )
    assert summary["min_n"] == 2
    assert isinstance(summary["network_mode"], str)

    matrix = summary["country_category_matrix"]
    assert matrix["countries"] == ["UK", "FR", "DE", "IT", "ES", "PL", "Global"]
    de_row = next(r for r in matrix["rows"] if r["country_code"] == "DE")
    de_pump = next(
        c for c in de_row["cells"] if c["applicable_category"] == "吸奶器"
    )
    assert de_pump["total_count"] == len(ig_items) + len(yt_items) + len(fb_items)
    assert de_pump["status"] == "covered"
    assert de_pump["auto_monitor_active_count"] >= len(ig_items) + len(yt_items)
    pl_row = next(r for r in matrix["rows"] if r["country_code"] == "PL")
    pl_warmer = next(
        c for c in pl_row["cells"] if c["applicable_category"] == "暖奶器"
    )
    assert pl_warmer["total_count"] == len(tt_items)
    assert matrix["gap_cells"] > 0

    breakdown = summary["platform_caliber_breakdown"]
    groups = breakdown["groups"]
    core_platforms = {g["platform_code"] for g in groups}
    assert {"IG", "TT", "YT", "FB"} <= core_platforms
    ig_group = next(
        g
        for g in groups
        if g["platform_code"] == "IG" and g["stat_caliber"] == "帖子量"
    )
    tt_group = next(
        g
        for g in groups
        if g["platform_code"] == "TT" and g["stat_caliber"] == "浏览量"
    )
    fb_group = next(g for g in groups if g["platform_code"] == "FB")
    # 同平台同口径独立计算，严禁跨口径混加 IG 帖子量与 TT 浏览量。
    assert ig_group["count"] == len(ig_items)
    assert tt_group["count"] == len(tt_items)
    assert ig_group["max"] == max(item["primary_volume"] for item in ig_items)
    assert tt_group["max"] == max(item["primary_volume"] for item in tt_items)
    assert ig_group["median"] is not None
    assert ig_group["p75"] is not None
    assert tt_group["median"] is not None
    assert fb_group["manual_count"] == 1
    assert fb_group["auto_collect_count"] == 0
    assert fb_group["mean"] is None
    for group in groups:
        assert group["platform_code"] in {"IG", "TT", "YT", "FB"}

    tag_matrix = summary["tag_type_priority_matrix"]
    assert len(tag_matrix["rows"]) == 11
    assert sum(row["total"] for row in tag_matrix["rows"]) == summary["total"]

    channel_cov = summary["channel_coverage"]
    assert len(channel_cov["channels"]) == 6
    red = next(ch for ch in channel_cov["channels"] if ch["channel"] == "红人营销")
    assert red["p0_p1_count"] >= 1
    social_ads = next(
        ch for ch in channel_cov["channels"] if ch["channel"] == "社媒广告"
    )
    # 前序批量定级将 2 条 PL 候选词渠道覆盖为 红人营销/UGC，其余 5 条仍保留社媒广告。
    assert social_ads["total_count"] == len(tt_items) - 2


@pytest.mark.asyncio
async def test_refresh_updates_heat_trend_and_previous_volume(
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
            params={
                "platform": "IG",
                "locale": "de-DE",
                "sort": "primary_desc",
                "limit": 100,
            },
        )
    ).json()["items"]
    assert items
    target = items[0]
    old_volume = target["primary_volume"]
    old_heat = target["heat_score"]
    refreshed = await client.post(f"/api/topic-radar/items/{target['id']}/refresh")
    assert refreshed.status_code == 200, refreshed.text
    refreshed_item = refreshed.json()["item"]
    assert refreshed_item["previous_primary_volume"] == old_volume
    assert refreshed_item["primary_volume"] > old_volume
    assert refreshed_item["heat_score"] > old_heat
    assert refreshed_item["heat_delta"] is not None
    assert refreshed_item["heat_delta"] > 0
    assert refreshed_item["heat_trend"] == "稳定上升"
    assert refreshed_item["freshness_status"] == "fresh"

    trend_filtered = await client.get(
        "/api/topic-radar/items",
        params={"platform": "IG", "locale": "de-DE", "heat_trend": "稳定上升"},
    )
    assert trend_filtered.status_code == 200
    assert any(
        item["id"] == target["id"] for item in trend_filtered.json()["items"]
    )


@pytest.mark.asyncio
async def test_items_export_and_scheduler_v41_query_params(
    client: AsyncClient,
) -> None:
    submit = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["nursing bra", "mouche bébé"],
            "platforms": ["IG"],
            "country_code": "FR",
            "category_line": "mother_baby",
            "top_n": 20,
            "auto_update_enabled": True,
        },
    )
    assert submit.status_code == 201, submit.text

    listed = await client.get(
        "/api/topic-radar/items",
        params={
            "platform": "IG",
            "locale": "fr-FR",
            "sort_by": "primary_volume",
            "sort_dir": "desc",
        },
    )
    assert listed.status_code == 200, listed.text
    items = listed.json()["items"]
    assert len(items) >= 2
    volumes = [item["primary_volume"] for item in items]
    assert volumes == sorted(volumes, reverse=True)
    # PascalCase hashtag_display
    displays = {item["hashtag_display"] for item in items}
    assert "#NursingBra" in displays or "#MoucheBébé" in displays

    # Reject one item -> hidden by default in /items & /items/export unless include_rejected=true
    rejected_id = items[0]["id"]
    patch_resp = await client.patch(
        f"/api/topic-radar/items/{rejected_id}",
        json={"usage_priority": "不建议使用"},
    )
    assert patch_resp.status_code == 200, patch_resp.text

    default_resp = await client.get(
        "/api/topic-radar/items",
        params={"platform": "IG", "locale": "fr-FR", "limit": 100},
    )
    assert default_resp.status_code == 200
    assert all(item["id"] != rejected_id for item in default_resp.json()["items"])

    export_default = await client.get(
        "/api/topic-radar/items/export",
        params={"format": "json", "platform": "IG", "locale": "fr-FR"},
    )
    assert export_default.status_code == 200
    export_data = export_default.json()
    assert all(row["id"] != rejected_id for row in export_data["items"])
    assert export_data["filters"]["exclude_rejected"] is True

    export_included = await client.get(
        "/api/topic-radar/items/export",
        params={
            "format": "json",
            "platform": "IG",
            "locale": "fr-FR",
            "include_rejected": "true",
        },
    )
    assert export_included.status_code == 200
    assert any(row["id"] == rejected_id for row in export_included.json()["items"])

    # Invalid sort_by / sort_dir returns 400
    bad_sort = await client.get(
        "/api/topic-radar/items",
        params={"sort_by": "invalid_col"},
    )
    assert bad_sort.status_code == 400

    # Scheduler query param max_items takes precedence over body max_items
    future = (datetime.now(UTC) + timedelta(days=3)).isoformat()
    sched = await client.post(
        "/api/topic-radar/scheduler/run?max_items=1",
        json={"now": future, "limit": 50, "max_items": 5},
    )
    assert sched.status_code == 200, sched.text
    sched_body = sched.json()
    assert sched_body["processed"] == 1
    assert sched_body["refreshed_count"] == 1
    assert sched_body["failed_count"] == 0
    assert sched_body["remaining_due_count"] >= 1
    assert sched_body["network_mode"] in {"offline", "restricted"}
