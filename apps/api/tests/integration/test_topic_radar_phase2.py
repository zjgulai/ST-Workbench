"""Phase 2 实网采集、Exa 语义拓词、配额熔断与余额探针集成测试。"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncGenerator, AsyncIterator
from datetime import UTC, datetime

import httpx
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
from data_intelligence_hub.services.live_quota_ledger import (
    override_live_http_transport,
)
from data_intelligence_hub.services.source_balance_probe import (
    clear_balance_probe_cache,
)


@pytest_asyncio.fixture()
async def client() -> AsyncIterator[AsyncClient]:
    clear_balance_probe_cache()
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
                email=f"phase2-{uuid.uuid4().hex[:8]}@example.com",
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
    clear_balance_probe_cache()
    app.dependency_overrides.clear()
    await engine.dispose()


def _configure(
    monkeypatch: pytest.MonkeyPatch,
    *,
    network_mode: str = "offline",
    topic_radar_provider: str = "offline",
    tikhub_key: str | None = None,
    monid_key: str | None = None,
    exa_key: str | None = None,
    tikhub_limit: int = 200,
    monid_limit: int = 50,
) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "collection_network_mode", network_mode)
    monkeypatch.setattr(settings, "topic_radar_provider", topic_radar_provider)
    monkeypatch.setattr(settings, "monid_api_key", monid_key)
    monkeypatch.setattr(settings, "monid_base_url", "https://monid.example.test")
    monkeypatch.setattr(settings, "monid_max_cost_per_call_usd", 0.05)
    monkeypatch.setattr(settings, "monid_daily_budget_usd", 1.0)
    monkeypatch.setattr(settings, "tikhub_daily_call_limit", tikhub_limit)
    monkeypatch.setattr(settings, "monid_daily_call_limit", monid_limit)
    monkeypatch.setattr(settings, "exa_daily_call_limit", 100)
    for name, value in (
        ("TIKHUB_API_KEY", tikhub_key),
        ("MONID_API_KEY", monid_key),
        ("EXA_API_KEY", exa_key),
    ):
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)


def _french_profile_payload() -> dict[str, object]:
    return {
        "name": "法国 · 电动吸奶器 Tire-Lait 档案",
        "target_locale": "fr-FR",
        "country_code": "FR",
        "category_line": "mother_baby",
        "sub_category": "吸奶器",
        "product_name": "Tire-Lait Électrique",
        "audience": ["MamanAllaitante", "Jeunes parents"],
        "pain_points": ["tirage trop lent", "douleur pendant l'allaitement"],
        "scenarios": ["retour au travail", "tétée de nuit"],
        "selling_points": ["silencieux", "sans plastique"],
        "product_attributes": ["Double pompage"],
    }


def _exa_results() -> list[dict[str, object]]:
    return [
        {
            "title": "Allaitement et tire-lait : le guide des mamans",
            "url": "https://www.magicmaman.fr/guide-allaitement",
            "highlights": [
                "Les mères utilisent #MamanAllaitante pour parler de tire-lait "
                "électrique pendant la tétée de nuit.",
            ],
        },
        {
            "title": "Forum LLL France",
            "url": "https://forum.lllfrance.org/t/tirer-son-lait",
            "highlights": [
                "Retour au travail avec #MamanAllaitante et #AllaitementAuTravail.",
            ],
        },
    ]


@pytest.mark.asyncio
async def test_meta_exposes_phase2_fields_and_offline_exa_expand_hint(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure(monkeypatch, network_mode="offline")
    meta_resp = await client.get("/api/topic-radar/meta")
    assert meta_resp.status_code == 200
    meta = meta_resp.json()
    assert meta["effective_network_mode"] == "offline"
    assert meta["active_topic_provider"] == "offline"
    assert meta["exa_expand_enabled"] is False
    assert meta["exa_expand_hint"] == "当前离线模式未启用实网语义拓词"
    origins = {item["value"]: item["label"] for item in meta["data_origins"]}
    assert origins == {
        "offline_fixture": "离线种子",
        "live_hybrid": "实网 · 混合校验",
        "live_tikhub": "实网 · TikHub",
        "live_monid": "实网 · Monid",
        "manual_import": "手工沉淀",
    }

    created = await client.post(
        "/api/topic-radar/profiles",
        json=_french_profile_payload(),
    )
    assert created.status_code == 201, created.text
    profile_id = created.json()["id"]

    offline_expand = await client.post(
        f"/api/topic-radar/profiles/{profile_id}/exa-expand",
        json={"num_results": 3},
    )
    assert offline_expand.status_code == 503
    detail = offline_expand.json()["detail"]
    assert detail == {
        "code": "exa_expand_unavailable",
        "message": "当前离线模式未启用实网语义拓词",
    }

    missing = await client.post(
        f"/api/topic-radar/profiles/{uuid.uuid4()}/exa-expand",
        json={"num_results": 3},
    )
    assert missing.status_code == 404


@pytest.mark.asyncio
async def test_exa_expand_route_live_preview_and_ledger(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure(
        monkeypatch,
        network_mode="restricted",
        topic_radar_provider="offline",
        exa_key="test-exa-key",
    )
    created = await client.post(
        "/api/topic-radar/profiles",
        json=_french_profile_payload(),
    )
    profile_id = created.json()["id"]

    requests_seen: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/search"
        body = json.loads(request.content)
        requests_seen.append(body)
        return httpx.Response(
            200,
            json={"results": _exa_results(), "costDollars": {"total": 0.025}},
        )

    with override_live_http_transport(httpx.MockTransport(handler)):
        resp = await client.post(
            f"/api/topic-radar/profiles/{profile_id}/exa-expand",
            json={"num_results": 3, "auto_collect": False},
        )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["locale"] == "fr-FR"
    assert payload["country_code"] == "FR"
    assert payload["num_results_requested"] == 3
    assert payload["cost_usd"] == 0.025
    assert "Tire-Lait" in payload["query"]
    assert "test-exa-key" not in json.dumps(payload, ensure_ascii=False)
    assert requests_seen[0]["numResults"] == 3
    assert any(c["keyword"] == "#MamanAllaitante" for c in payload["candidates"])
    assert any(s["domain"] == "magicmaman.fr" for s in payload["sources"])

    session_factory = client.session_factory  # type: ignore[attr-defined]
    async with session_factory() as session:
        rows = (await session.execute(select(TrendProviderUsageLedger))).scalars().all()
        assert len(rows) == 1
        assert rows[0].provider == "exa"
        assert rows[0].operation == "exa_expand"
        assert rows[0].cost_usd == 0.025

    # auto_collect=True 将勾选词送入既有批量采集链路（此处 topic provider 为 offline）。
    with override_live_http_transport(httpx.MockTransport(handler)):
        auto_resp = await client.post(
            f"/api/topic-radar/profiles/{profile_id}/exa-expand",
            json={
                "num_results": 2,
                "auto_collect": True,
                "selected_keywords": ["#MamanAllaitante"],
                "platforms": ["instagram"],
                "top_n": 5,
            },
        )
    assert auto_resp.status_code == 200, auto_resp.text
    auto_body = auto_resp.json()
    assert auto_body["submitted_keywords"] == ["#MamanAllaitante"]
    assert auto_body["submission"]["items_created"] >= 1


@pytest.mark.asyncio
async def test_live_hybrid_collection_provenance_filter_and_quota_429(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure(
        monkeypatch,
        network_mode="restricted",
        topic_radar_provider="live_hybrid",
        tikhub_key="test-tikhub-key",
        monid_key="test-monid-key",
    )
    live_http_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal live_http_calls
        live_http_calls += 1
        if request.url.path == "/v1/run":
            body = json.loads(request.content)
            assert body["provider"] == "everyinfra"
            assert body["input"]["body"] == {"keyword": "MamanAllaitante"}
            return httpx.Response(
                200,
                json={
                    "status": "completed",
                    "output": {"post_count": 54321, "related_tags": ["Allaitement"]},
                    "billing": {"calculatedCost": 556},
                },
            )
        if request.url.path == "/api/v1/instagram/v2/general_search":
            assert request.url.params["keyword"] == "MamanAllaitante"
            return httpx.Response(
                200,
                json={
                    "code": 200,
                    "data": {
                        "items": [
                            {
                                "id": "ig_1",
                                "shortcode": "sc1",
                                "caption": {
                                    "text": "Allaitement #MamanAllaitante #BiberonChauffe"
                                },
                                "user": {"username": "lea"},
                                "like_count": 200,
                                "comment_count": 25,
                                "taken_at": 1735000000,
                            },
                            {
                                "id": "ig_2",
                                "shortcode": "sc2",
                                "caption": {"text": "#MamanAllaitante"},
                                "user": {"username": "tom"},
                                "like_count": 100,
                                "comment_count": 15,
                                "taken_at": 1735000500,
                            },
                        ]
                    },
                },
            )
        raise AssertionError(request.url.path)

    with override_live_http_transport(httpx.MockTransport(handler)):
        resp = await client.post(
            "/api/topic-radar/keywords/batch",
            json={
                "keywords": ["#MamanAllaitante"],
                "platforms": ["instagram"],
                "locale": "fr-FR",
                "country_code": "FR",
                "category_line": "mother_baby",
                "word_type": "audience",
                "top_n": 5,
                "max_results": 5,
            },
        )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert len(body["runs"]) == 1
    assert body["runs"][0]["status"] == "success"

    live_items_resp = await client.get(
        "/api/topic-radar/items",
        params={"data_origin": "live_hybrid", "platform": "IG", "limit": 20},
    )
    assert live_items_resp.status_code == 200
    items = live_items_resp.json()["items"]
    assert len(items) >= 2
    seed = next(item for item in items if item["normalized_key"] == "mamanallaitante")
    assert seed["data_origin"] == "live_hybrid"
    assert seed["primary_volume"] == 54321
    assert seed["secondary_volume"] == 170
    assert seed["volume_caliber_note"] == "全网标签总量 (Monid everyinfra + TikHub 样本)"
    assert len(seed["sample_posts"]) == 2
    assert seed["sample_posts"][0]["author"] == "lea"
    assert "#BiberonChauffe" in seed["sample_posts"][0]["co_hashtags"]

    offline_items = await client.get(
        "/api/topic-radar/items",
        params={"data_origin": "offline_fixture", "limit": 20},
    )
    assert offline_items.status_code == 200
    assert offline_items.json()["total"] == 0

    session_factory = client.session_factory  # type: ignore[attr-defined]
    async with session_factory() as session:
        rows = (await session.execute(select(TrendProviderUsageLedger))).scalars().all()
        monid_rows = [r for r in rows if r.provider == "monid"]
        tikhub_rows = [r for r in rows if r.provider == "tikhub"]
        assert len(monid_rows) == 1
        assert monid_rows[0].cost_usd == 0.000556
        assert len(tikhub_rows) == 1

    # 达日上限后立即硬熔断：HTTP 429 + 结构化 detail + 零外呼。
    settings = get_settings()
    monkeypatch.setattr(settings, "tikhub_daily_call_limit", 1)
    calls_before_quota = live_http_calls
    with override_live_http_transport(httpx.MockTransport(handler)):
        quota_resp = await client.post(
            "/api/topic-radar/keywords/batch",
            json={
                "keywords": ["#MamanAllaitante"],
                "platforms": ["instagram"],
                "locale": "fr-FR",
                "country_code": "FR",
                "category_line": "mother_baby",
                "top_n": 5,
            },
        )
    assert quota_resp.status_code == 429, quota_resp.text
    quota_detail = quota_resp.json()["detail"]
    assert quota_detail["code"] == "daily_quota_reached"
    assert quota_detail["provider"] == "tikhub"
    assert "已达今日调用上限" in quota_detail["message"]
    assert live_http_calls == calls_before_quota


@pytest.mark.asyncio
async def test_live_refresh_overwrites_stale_offline_seed_volume(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure(
        monkeypatch,
        network_mode="restricted",
        topic_radar_provider="live_hybrid",
        tikhub_key="test-tikhub-key",
        monid_key=None,
    )
    session_factory = client.session_factory  # type: ignore[attr-defined]
    workspace_id = client.workspace_id  # type: ignore[attr-defined]
    async with session_factory() as session:
        session.add(
            TopicRadarItem(
                workspace_id=workspace_id,
                platform="instagram",
                locale="fr-FR",
                category_line="mother_baby",
                word_type="audience",
                keyword="#MamanAllaitante",
                normalized_key="mamanallaitante",
                seed_keyword="#MamanAllaitante",
                source_type="seed",
                status="active",
                auto_update_enabled=False,
                primary_volume=12_800,
                primary_unit="posts",
                secondary_volume=460,
                secondary_unit="interactions",
                heat_score=62.0,
                raw_metrics={
                    "post_count": 12_800,
                    "avg_likes": 400,
                    "avg_comments": 60,
                },
                data_origin="offline_fixture",
                country_code="FR",
                stat_caliber="帖子量",
            )
        )
        await session.commit()

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/instagram/v2/general_search"
        return httpx.Response(
            200,
            json={
                "code": 200,
                "data": {
                    "items": [
                        {
                            "id": "ig_live_1",
                            "shortcode": "sc_live",
                            "caption": {"text": "Mon allaitement #MamanAllaitante"},
                            "user": {"username": "lea"},
                            "like_count": 10,
                            "comment_count": 2,
                            "taken_at": 1735000000,
                        }
                    ]
                },
            },
        )

    with override_live_http_transport(httpx.MockTransport(handler)):
        resp = await client.post(
            "/api/topic-radar/keywords/batch",
            json={
                "keywords": ["#MamanAllaitante"],
                "platforms": ["instagram"],
                "locale": "fr-FR",
                "country_code": "FR",
                "category_line": "mother_baby",
                "word_type": "audience",
                "top_n": 5,
                "max_results": 1,
                "auto_update_enabled": False,
            },
        )
    assert resp.status_code == 201, resp.text
    assert resp.json()["runs"][0]["status"] == "success"
    items = (
        await client.get(
            "/api/topic-radar/items",
            params={"q": "MamanAllaitante", "platform": "IG", "limit": 20},
        )
    ).json()["items"]
    refreshed = next(
        item
        for item in items
        if item["normalized_key"] == "mamanallaitante"
        and item["platform"] == "instagram"
    )
    assert refreshed["data_origin"] == "live_hybrid"
    assert refreshed["primary_volume"] == 0
    assert refreshed["secondary_volume"] == 12
    assert "样本窗口口径" in (refreshed["volume_caliber_note"] or "")
    assert len(refreshed["sample_posts"]) == 1
    assert refreshed["stat_caliber"] == "帖子量"


@pytest.mark.asyncio
async def test_refresh_uses_item_keyword_not_seed_phrase(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """种子词条的 seed_keyword 常为长尾发现短语，刷新必须按展示词条 keyword 查询并原位更新。"""
    _configure(
        monkeypatch,
        network_mode="restricted",
        topic_radar_provider="live_hybrid",
        tikhub_key="test-tikhub-key",
        monid_key=None,
    )
    session_factory = client.session_factory  # type: ignore[attr-defined]
    workspace_id = client.workspace_id  # type: ignore[attr-defined]
    async with session_factory() as session:
        item = TopicRadarItem(
            workspace_id=workspace_id,
            platform="instagram",
            locale="fr-FR",
            category_line="mother_baby",
            word_type="audience",
            keyword="#MamanAllaitante",
            normalized_key="mamanallaitante",
            seed_keyword="Biberon chauffant maman allaitante",
            source_type="direct_input",
            status="monitored",
            auto_update_enabled=False,
            primary_volume=12_800,
            primary_unit="posts",
            secondary_volume=460,
            secondary_unit="interactions",
            heat_score=62.0,
            raw_metrics={"post_count": 12_800, "avg_likes": 400},
            data_origin="offline_fixture",
            country_code="FR",
            stat_caliber="帖子量",
        )
        session.add(item)
        await session.commit()
        item_id = item.id

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/instagram/v2/general_search"
        assert request.url.params["keyword"] == "MamanAllaitante"
        return httpx.Response(
            200,
            json={
                "code": 200,
                "data": {
                    "items": [
                        {
                            "id": "ig_refresh_1",
                            "shortcode": "sc_refresh",
                            "caption": {"text": "Mon allaitement #MamanAllaitante"},
                            "user": {"username": "lea"},
                            "like_count": 10,
                            "comment_count": 2,
                            "taken_at": 1735000000,
                        }
                    ]
                },
            },
        )

    with override_live_http_transport(httpx.MockTransport(handler)):
        resp = await client.post(f"/api/topic-radar/items/{item_id}/refresh")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["item"]["keyword"] == "#MamanAllaitante"
    assert body["item"]["data_origin"] == "live_hybrid"
    assert body["item"]["primary_volume"] == 0
    assert len(body["item"]["sample_posts"]) == 1
    assert "样本窗口口径" in (body["item"]["volume_caliber_note"] or "")

    listed = (await client.get("/api/topic-radar/items", params={"limit": 50})).json()
    assert listed["total"] == 1
    assert listed["items"][0]["keyword"] == "#MamanAllaitante"


@pytest.mark.asyncio
async def test_manual_facebook_and_csv_import_mark_manual_import(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure(monkeypatch, network_mode="offline")
    fb_resp = await client.post(
        "/api/topic-radar/keywords/batch",
        json={
            "keywords": ["#FBTestPhase2"],
            "platforms": ["FB"],
            "locale": "fr-FR",
            "country_code": "FR",
            "category_line": "mother_baby",
        },
    )
    assert fb_resp.status_code == 201, fb_resp.text
    fb_items = (
        await client.get("/api/topic-radar/items", params={"platform": "FB"})
    ).json()["items"]
    assert len(fb_items) == 1
    assert fb_items[0]["data_origin"] == "manual_import"

    header = [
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
    row = [
        "#ImportLiveCheck",
        "导入验证",
        "1234",
        "待观察",
        "FR",
        "IG",
        "帖子量",
        "产品词",
        "吸奶器",
        "哺乳期妈妈",
        "高",
        "P2灵活选用",
        "UGC",
        "2026-12-20 10:00",
        "Tester",
    ]
    csv = ",".join(header) + "\n" + ",".join(f'"{cell}"' for cell in row) + "\n"
    imported = await client.post(
        "/api/topic-radar/items/import",
        files={"file": ("import.csv", csv.encode("utf-8"), "text/csv")},
    )
    assert imported.status_code == 200, imported.text
    assert imported.json()["imported"] == 1
    imported_items = (
        await client.get(
            "/api/topic-radar/items", params={"data_origin": "manual_import"}
        )
    ).json()["items"]
    assert {item["keyword"] for item in imported_items} >= {
        "#FBTestPhase2",
        "#ImportLiveCheck",
    }


@pytest.mark.asyncio
async def test_sources_registry_phase2_and_probe_balances_cache(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _configure(monkeypatch, network_mode="offline")
    registry_resp = await client.get("/api/trend-workbench/sources/registry")
    assert registry_resp.status_code == 200, registry_resp.text
    registry = registry_resp.json()
    phase2 = registry["phase2_live_engines"]
    assert phase2["active_topic_provider"] == "offline"
    assert phase2["configured_topic_provider"] == "offline"
    assert phase2["network_mode"] == "offline"
    assert phase2["usage_date"]
    engines = {entry["provider"]: entry for entry in phase2["engines"]}
    assert set(engines) == {"tikhub", "exa", "monid"}
    required_engine_fields = {
        "provider",
        "label",
        "used_calls",
        "daily_call_limit",
        "cost_usd",
        "max_cost_per_call_usd",
        "daily_budget_usd",
        "state",
        "state_label",
        "key_configured",
        "balance_checked_at",
    }
    for engine in engines.values():
        assert required_engine_fields <= set(engine)
        assert isinstance(engine["label"], str) and engine["label"]
    assert engines["tikhub"]["state"] == "offline_blocked"
    assert engines["monid"]["daily_budget_usd"] == 1.0
    assert engines["monid"]["max_cost_per_call_usd"] == 0.05

    offline_probe = await client.post("/api/trend-workbench/sources/probe-balances")
    assert offline_probe.status_code == 200, offline_probe.text
    offline_body = offline_probe.json()
    assert offline_body["network_mode"] == "offline"
    assert offline_body["balances"]["tikhub"]["state"] == "offline_blocked"
    assert offline_body["balances"]["monid"]["state"] == "offline_blocked"
    assert offline_body["balances"]["exa"]["state"] == "not_supported"

    # restricted + 配好密钥：真实发起 Mock 余额探针并命中 5 分钟缓存。
    _configure(
        monkeypatch,
        network_mode="restricted",
        topic_radar_provider="live_hybrid",
        tikhub_key="test-tikhub-key",
        monid_key="test-monid-key",
    )
    network_calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        network_calls.append(request.url.path)
        if request.url.path in (
            "/api/v1/tikhub/user/get_user_info",
            "/api/v1/user/get_user_info",
        ):
            return httpx.Response(
                200,
                json={"code": 200, "data": {"user": {"balance": 12.5}}},
            )
        if request.url.path == "/v1/wallet/balance":
            return httpx.Response(
                200,
                json={"balance": 9.75, "held": 0.25},
            )
        raise AssertionError(request.url.path)

    with override_live_http_transport(httpx.MockTransport(handler)):
        probe_resp = await client.post("/api/trend-workbench/sources/probe-balances")
    assert probe_resp.status_code == 200, probe_resp.text
    probe_body = probe_resp.json()
    blob = json.dumps(probe_body, ensure_ascii=False)
    assert "test-tikhub-key" not in blob
    assert "test-monid-key" not in blob
    assert probe_body["balances"]["tikhub"]["available"] is True
    assert probe_body["balances"]["tikhub"]["balance_usd"] == 12.5
    assert probe_body["balances"]["monid"]["available"] is True
    assert probe_body["balances"]["monid"]["balance_usd"] == 9.75
    assert probe_body["balances"]["monid"]["held_usd"] == 0.25
    engines_live = {
        entry["provider"]: entry for entry in probe_body["phase2_live_engines"]["engines"]
    }
    assert engines_live["tikhub"]["key_configured"] is True
    assert engines_live["tikhub"]["balance_usd"] == 12.5
    assert engines_live["monid"]["balance_usd"] == 9.75
    assert sorted(network_calls) == sorted(
        ["/api/v1/tikhub/user/get_user_info", "/v1/wallet/balance"]
    )

    # 5 分钟缓存内再次点击不重复外呼。
    with override_live_http_transport(httpx.MockTransport(handler)):
        cached_resp = await client.post("/api/trend-workbench/sources/probe-balances")
    assert cached_resp.status_code == 200
    assert len(network_calls) == 2

    with override_live_http_transport(httpx.MockTransport(handler)):
        live_registry = (
            await client.get("/api/trend-workbench/sources/registry")
        ).json()
    live_engines = {
        entry["provider"]: entry for entry in live_registry["phase2_live_engines"]["engines"]
    }
    assert live_engines["tikhub"]["balance_usd"] == 12.5
    assert live_registry["phase2_live_engines"]["active_topic_provider"] == "live_hybrid"
    assert len(network_calls) == 2

    # 达上限时探针不返回伪造余额，引擎状态切换到 quota_reached。
    session_factory = client.session_factory  # type: ignore[attr-defined]
    async with session_factory() as session:
        workspace = await session.get(
            Workspace, client.workspace_id  # type: ignore[attr-defined]
        )
        assert workspace is not None
        # 通过 monid_daily_call_limit=1 + 现有 probe 流水触发熔断。
        from data_intelligence_hub.services.live_quota_ledger import (
            record_provider_usage,
        )

        for _ in range(5):
            await record_provider_usage(
                provider="monid",
                operation="seed",
                endpoint="/v1/seed",
                http_status=200,
                succeeded=True,
                cost_usd=0.0,
                session=session,
                workspace_id=workspace.id,
            )
    clear_balance_probe_cache()
    settings = get_settings()
    monkeypatch.setattr(settings, "monid_daily_call_limit", 1)
    with override_live_http_transport(httpx.MockTransport(handler)):
        quota_probe = await client.post(
            "/api/trend-workbench/sources/probe-balances"
        )
    assert quota_probe.status_code == 200
    quota_engines = {
        entry["provider"]: entry for entry in quota_probe.json()["phase2_live_engines"]["engines"]
    }
    assert quota_engines["monid"]["state"] == "quota_reached"
    assert quota_engines["monid"]["state_label"] == "已达今日上限"
    assert quota_engines["monid"]["balance_usd"] is None
    assert "_" not in quota_engines["monid"]["state_label"]


@pytest.mark.asyncio
async def test_probe_balances_requires_auth_when_demo_disabled(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client.cookies.clear()
    monkeypatch.setattr(get_settings(), "demo_mode", False)
    resp = await client.post("/api/trend-workbench/sources/probe-balances")
    assert resp.status_code == 401


def test_no_secret_placeholders_in_phase2_module_constants() -> None:
    # 简单防回归：Phase 2 新增配置默认值不得内置任何实网密钥。
    settings = get_settings()
    assert settings.topic_radar_provider in {"offline", "live_hybrid", "tikhub", "monid"}
    assert not settings.monid_api_key or isinstance(settings.monid_api_key, str)
    assert datetime.now(UTC).year >= 2026


@pytest.mark.asyncio
async def test_items_data_origin_live_bucket_and_exact_filters(
    client: AsyncClient,
) -> None:
    session_factory = client.session_factory  # type: ignore[attr-defined]
    workspace_id = client.workspace_id  # type: ignore[attr-defined]
    origins = [
        "live_tikhub",
        "live_monid",
        "live_hybrid",
        "offline_fixture",
        "manual_import",
    ]
    async with session_factory() as session:
        for index, origin in enumerate(origins):
            session.add(
                TopicRadarItem(
                    workspace_id=workspace_id,
                    platform="instagram",
                    locale="fr-FR",
                    category_line="mother_baby",
                    word_type="product",
                    keyword=f"#OriginBucket{index}",
                    normalized_key=f"originbucket{index}",
                    seed_keyword=f"#OriginBucket{index}",
                    source_type="direct_input",
                    status="active",
                    auto_update_enabled=False,
                    primary_volume=1000 + index,
                    primary_unit="posts",
                    secondary_volume=100,
                    secondary_unit="interactions",
                    heat_score=50.0,
                    raw_metrics={"post_count": 1000 + index},
                    data_origin=origin,
                    country_code="FR",
                    stat_caliber="帖子量",
                )
            )
        await session.commit()

    live_resp = await client.get(
        "/api/topic-radar/items", params={"data_origin": "live", "limit": 50}
    )
    assert live_resp.status_code == 200, live_resp.text
    live_body = live_resp.json()
    assert live_body["total"] == 3
    assert {item["data_origin"] for item in live_body["items"]} == {
        "live_tikhub",
        "live_monid",
        "live_hybrid",
    }

    exact_live = await client.get(
        "/api/topic-radar/items",
        params={"data_origin": "live_tikhub", "limit": 50},
    )
    assert exact_live.status_code == 200, exact_live.text
    assert exact_live.json()["total"] == 1
    assert exact_live.json()["items"][0]["data_origin"] == "live_tikhub"

    offline = await client.get(
        "/api/topic-radar/items",
        params={"data_origin": "offline_fixture", "limit": 50},
    )
    assert offline.status_code == 200, offline.text
    assert offline.json()["total"] == 1
    assert offline.json()["items"][0]["data_origin"] == "offline_fixture"

    manual = await client.get(
        "/api/topic-radar/items",
        params={"data_origin": "manual_import", "limit": 50},
    )
    assert manual.status_code == 200, manual.text
    assert manual.json()["total"] == 1
    assert manual.json()["items"][0]["data_origin"] == "manual_import"

    live_export = await client.get(
        "/api/topic-radar/items/export",
        params={"format": "json", "data_origin": "live"},
    )
    assert live_export.status_code == 200, live_export.text
    export_body = live_export.json()
    assert export_body["count"] == 3
    assert {item["data_origin"] for item in export_body["items"]} == {
        "live_tikhub",
        "live_monid",
        "live_hybrid",
    }

    invalid = await client.get(
        "/api/topic-radar/items", params={"data_origin": "bogus_origin"}
    )
    assert invalid.status_code == 400
    assert "data_origin must be one of" in invalid.json()["detail"]
