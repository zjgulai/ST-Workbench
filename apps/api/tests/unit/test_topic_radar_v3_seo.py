"""Gate 0 Topic Radar V3 SEO 契约、鉴权、调度隔离与 15/19 列导出回归测试。"""

from __future__ import annotations

import base64
import io
import unicodedata
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from openpyxl import Workbook, load_workbook  # type: ignore[import-untyped]
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem, TrendProviderUsageLedger
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.schemas.topic_radar import SeoKeywordParseResponse
from data_intelligence_hub.services import topic_radar_service as svc
from data_intelligence_hub.services.topic_radar_excel import (
    build_standard_csv,
    build_standard_xlsx,
    parse_import_csv,
    parse_import_xlsx,
)
from data_intelligence_hub.services.topic_radar_metrics import normalize_topic_key
from data_intelligence_hub.services.topic_radar_seo import parse_seo_keywords
from data_intelligence_hub.topic_radar_constants import (
    SEO_EXTENSION_COLUMNS,
    STANDARD_EXCEL_COLUMNS,
    infer_product_line_from_categories,
    normalize_product_line,
    resolve_product_line_for_category,
)

_SIMPLE_TSV = (
    "国家\t品线\t品类\t词类\t功能/场景细分\t英语翻译参考\t本地语SEO词\n"
    "UK\t吸奶器(P0)\t吸奶器\t品类词\t可穿戴吸奶器\thands free breast pump\t"
    "wearable breast pump"
)

_MULTI_COUNTRY_TSV = (
    "国家\t品线\t品类\t词类\t功能/场景细分\t英语翻译参考\t本地语SEO词\n"
    "UK\t吸奶器(P0)\t吸奶器\t品类词\t可穿戴吸奶器\thands free pump\thands free pump\n"
    "DE\t喂养(P0)\t喂养-奶瓶清洗机\t产品词\t免手洗消毒\tBottle Washer\t"
    "Brustpumpe äöüß\n"
    "FR\t服纺(P1)\t服纺-哺乳内衣\t产品词\t外出哺乳\tNursing Bra\t"
    "Soutien-gorge d'allaitement\n"
    "IT\t婴幼儿(P0)\t婴幼儿-白噪音\t产品词\t夜灯安抚\tWhite Noise Machine\t"
    "Rumore bianco\n"
    "ES\t家纺与出行(P1)\t家纺与出行-婴儿推车\t产品词\t出行轻便\tStroller\tCochecito\n"
    "PL\t\t家纺与出行-婴儿背带\t产品词\t外出背带\tBaby Carrier\tNosidło dla dzieci\n"
    "UK\t吸奶器(P0)\t吸奶器\t品类词\t便携可穿戴\tPortable Wearable Breast Pump\t"
    "portable/wearable breast pump\n"
    "Global\t未知品线\t未知品类\t产品词\t未知场景\tUnknown Ref\tunknown keyword"
)

_FRONTEND_SAMPLE_TSV = (
    "国家\t品线\t细分品类\t功能/场景细分\t核心SEO词\t英语翻译参考\n"
    "UK\t吸奶器(P0)\t吸奶器\t便携可穿戴\tportable/wearable breast pump\t"
    "Portable Wearable Breast Pump\n"
    "DE\t吸奶器(P0)\t吸奶器\t免提静音\tBrustpumpe äöüß\tBreast Pump\n"
    "PL\t服纺(P1)\t哺乳内衣\t外出哺乳\tbiustonosz do karmienia\tNursing Bra\n"
    "DE\t喂养(P0)\t奶瓶清洗机\t免手洗消毒\tFlaschensterilisator\tBottle Washer\n"
    "FR\t婴幼儿(P0)\t白噪音机\t夜灯安抚\tveilleuse bruit blanc\tWhite Noise Machine"
)


def _xlsx_bytes(rows: list[list[str]]) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "SEO"
    for row in rows:
        sheet.append(row)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _make_item(workspace_id: uuid.UUID, **overrides: Any) -> TopicRadarItem:
    keyword = str(overrides.get("keyword", "wearable breast pump"))
    timestamp = datetime(2026, 12, 20, 8, 0, tzinfo=UTC)
    values: dict[str, Any] = {
        "id": uuid.uuid4(), "workspace_id": workspace_id,
        "profile_id": None, "platform": "instagram", "locale": "en-GB",
        "category_line": "mother_baby",
        "word_type": "product",
        "keyword": keyword,
        "normalized_key": normalize_topic_key(keyword),
        "seed_keyword": keyword,
        "source_type": "import",
        "status": "candidate",
        "auto_update_enabled": False,
        "primary_volume": 0,
        "primary_unit": "posts",
        "secondary_volume": 0,
        "secondary_unit": "aux",
        "heat_score": 0.0,
        "heat_delta": None,
        "raw_metrics": {"deferred": True},
        "last_task_run_id": None,
        "last_raw_record_id": None,
        "last_collected_at": None,
        "next_scheduled_at": None,
        "last_collection_status": "deferred",
        "collection_revision": 0,
        "query_max_results": 8,
        "top_n": 20,
        "product_line": "吸奶器(P0)",
        "sub_scenario": "可穿戴吸奶器",
        "english_ref": "hands free breast pump",
        "seo_seed_keyword": "wearable breast pump",
        "meaning_zh": "英国 · 吸奶器 (hands free breast pump)",
        "heat_trend": "待观察",
        "country_code": "UK",
        "stat_caliber": "帖子量",
        "tag_type": "产品词",
        "applicable_categories": ["吸奶器"],
        "target_audiences": [],
        "relevance_level": "中",
        "usage_priority": "P0必须使用",
        "marketing_channels": [],
        "owner_name": "Mia",
        "previous_primary_volume": None,
        "data_origin": "manual_import",
        "volume_caliber_note": None,
        "sample_posts": [],
        "created_at": timestamp,
        "updated_at": timestamp,
    }
    values.update(overrides)
    return TopicRadarItem(**values)


def _candidate(**overrides: Any) -> dict[str, Any]:
    value: dict[str, Any] = {
        "hashtag": "#wearablebreastpump",
        "keyword": "wearable breast pump",
        "seo_seed_keyword": "wearable breast pump",
        "country_code": "UK",
        "locale": "en-GB",
        "product_line": "吸奶器(P0)",
        "sub_category": "吸奶器",
        "sub_scenario": "可穿戴吸奶器",
        "word_type": "product",
        "tag_type": "产品词",
        "english_ref": "hands free breast pump",
        "meaning_zh": "英国 · 吸奶器 (hands free breast pump)",
        "usage_priority": "P0必须使用",
        "applicable_categories": ["吸奶器"],
        "platforms": ["instagram"],
    }
    value.update(overrides)
    return value


async def _create_engine_and_seed() -> tuple[
    Any, async_sessionmaker[AsyncSession], uuid.UUID, uuid.UUID
]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    async with session_factory() as session:
        owner = User(
            email=f"seo-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="x",
            name="SEO Owner",
        )
        session.add(owner)
        await session.flush()
        workspace = Workspace(
            name="SEO Workspace",
            slug=f"seo-{uuid.uuid4().hex[:8]}",
            owner_id=owner.id,
        )
        session.add(workspace)
        await session.flush()
        session.add(
            WorkspaceMember(
                workspace_id=workspace.id,
                user_id=owner.id,
                role="owner",
            )
        )
        await session.commit()
        return engine, session_factory, owner.id, workspace.id


@pytest_asyncio.fixture
async def db_env() -> AsyncIterator[SimpleNamespace]:
    engine, session_factory, owner_id, workspace_id = await _create_engine_and_seed()
    async with session_factory() as session:
        workspace = await session.get(Workspace, workspace_id)
        assert workspace is not None
        yield SimpleNamespace(
            engine=engine,
            session=session,
            session_factory=session_factory,
            workspace=workspace,
            owner_id=owner_id,
            workspace_id=workspace_id,
        )
    await engine.dispose()


@pytest_asyncio.fixture
async def route_env(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[SimpleNamespace]:
    engine, session_factory, owner_id, workspace_id = await _create_engine_and_seed()
    async def override_session() -> AsyncIterator[AsyncSession]:
        async with session_factory() as session:
            yield session
    app.dependency_overrides[get_session] = override_session
    monkeypatch.setattr(
        "data_intelligence_hub.api.deps.get_settings",
        lambda: SimpleNamespace(effective_demo_mode=False),
    )
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        client.cookies.set("access_token", create_access_token(owner_id))
        yield SimpleNamespace(
            client=client,
            session_factory=session_factory,
            owner_id=owner_id,
            workspace_id=workspace_id,
        )
    app.dependency_overrides.clear()
    await engine.dispose()


# ---------------------------------------------------------------------------
# Parser contract
# ---------------------------------------------------------------------------


def test_unknown_product_line_mapping_never_fabricates_default() -> None:
    assert normalize_product_line("") == ""
    assert normalize_product_line("未知品线") == ""
    assert resolve_product_line_for_category("未知品类") == ""
    assert infer_product_line_from_categories(["未知品类"]) == ""
    assert infer_product_line_from_categories(["奶瓶清洗机"]) == "喂养(P0)"


def test_parse_seo_keywords_tsv_paste() -> None:
    result = parse_seo_keywords(raw_text=_SIMPLE_TSV)
    assert result["parsed_count"] == 1
    candidate = result["candidates"][0]
    assert candidate["hashtag"] == "#WearableBreastPump"
    assert candidate["product_line"] == "吸奶器(P0)"
    assert candidate["country_code"] == "UK"
    assert candidate["locale"] == "en-GB"
    assert result["warnings"] == []
    SeoKeywordParseResponse.model_validate(result)


def test_parse_seo_keywords_countries_product_lines_slash_and_diacritics() -> None:
    result = parse_seo_keywords(raw_text=_MULTI_COUNTRY_TSV)
    assert result["parsed_count"] == 9
    assert result["total_rows"] == 8
    assert result["warnings"] == []
    by_key = {
        (candidate["country_code"], candidate["keyword"]): candidate
        for candidate in result["candidates"]
    }
    assert {
        (candidate["country_code"], candidate["locale"])
        for candidate in result["candidates"]
        if candidate["country_code"] != "Global"
    } == {
        ("UK", "en-GB"),
        ("DE", "de-DE"),
        ("FR", "fr-FR"),
        ("IT", "it-IT"),
        ("ES", "es-ES"),
        ("PL", "pl-PL"),
    }
    de = by_key[("DE", "Brustpumpe äöüß")]
    assert de["hashtag"] == "#BrustpumpeÄöüß"
    assert de["product_line"] == "喂养(P0)"
    assert de["sub_category"] == "奶瓶清洗机"
    assert de["applicable_categories"] == ["奶瓶清洗机"]
    assert de["usage_priority"] == "P0必须使用"
    assert unicodedata.is_normalized("NFC", de["keyword"])
    fr = by_key[("FR", "Soutien-gorge d'allaitement")]
    assert fr["product_line"] == "服纺(P1)"
    assert fr["sub_category"] == "哺乳内衣"
    assert fr["usage_priority"] == "P1重点推荐"
    it = by_key[("IT", "Rumore bianco")]
    assert it["product_line"] == "婴幼儿(P0)"
    assert it["sub_category"] == "白噪音机"
    es = by_key[("ES", "Cochecito")]
    assert es["product_line"] == "家纺与出行(P1)"
    assert es["sub_category"] == "婴儿推车"
    pl = by_key[("PL", "Nosidło dla dzieci")]
    assert pl["hashtag"] == "#NosidłoDlaDzieci"
    assert pl["product_line"] == "家纺与出行(P1)"
    assert pl["sub_category"] == "婴儿背带"
    assert unicodedata.is_normalized("NFC", pl["keyword"])
    portable = by_key[("UK", "portable")]
    wearable = by_key[("UK", "wearable breast pump")]
    assert portable["hashtag"] == "#portable"
    assert wearable["hashtag"] == "#WearableBreastPump"
    assert portable["product_line"] == "吸奶器(P0)"
    assert wearable["product_line"] == "吸奶器(P0)"
    assert portable["english_ref"] == "Portable Wearable Breast Pump"
    assert wearable["english_ref"] == "Portable Wearable Breast Pump"
    unknown = by_key[("Global", "unknown keyword")]
    assert unknown["product_line"] is None
    assert unknown["usage_priority"] == "P2灵活选用"


def test_frontend_sample_headers_parse_without_duplicate_warnings() -> None:
    result = parse_seo_keywords(raw_text=_FRONTEND_SAMPLE_TSV)
    assert result["parsed_count"] == 6
    assert result["detected_headers"][2] == "细分品类"
    assert result["detected_headers"][4] == "核心SEO词"
    assert result["warnings"] == []
    empty_result = parse_seo_keywords(
        raw_text="国家\t品线\t未知列\nUK\t吸奶器(P0)\tvalue\n"
    )
    assert empty_result["parsed_count"] == 0
    assert len(empty_result["warnings"]) == len(set(empty_result["warnings"]))


def test_parse_seo_keywords_xlsx_and_csv() -> None:
    xlsx = _xlsx_bytes(
        [
            ["国家", "品线", "品类", "功能/场景细分", "本地语SEO词", "英语翻译参考"],
            ["DE", "喂养(P0)", "喂养-奶瓶清洗机", "免手洗消毒", "Brustpumpe äöüß", "Bottle Washer"],
            ["PL", "服纺(P1)", "哺乳内衣", "外出哺乳", "biustonosz do karmienia", "Nursing Bra"],
        ]
    )
    xlsx_result = parse_seo_keywords(file_content=xlsx, filename="seo.xlsx")
    assert xlsx_result["source_format"] == "xlsx"
    assert xlsx_result["parsed_count"] == 2
    assert xlsx_result["candidates"][0]["country_code"] == "DE"
    csv_text = (
        "国家,品线,品类,本地语SEO词,英语翻译参考\n"
        "FR,服纺(P1),服纺-哺乳内衣,Soutien-gorge d'allaitement,Nursing Bra\n"
    )
    csv_result = parse_seo_keywords(
        file_content=csv_text.encode("utf-8"), filename="seo.csv"
    )
    assert csv_result["source_format"] == "csv"
    assert csv_result["parsed_count"] == 1
    assert csv_result["candidates"][0]["product_line"] == "服纺(P1)"


# ---------------------------------------------------------------------------
# Real route auth + payload contract
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_parse_route_auth_json_xlsx_and_multipart(
    route_env: SimpleNamespace,
) -> None:
    client: AsyncClient = route_env.client
    token = create_access_token(route_env.owner_id)
    client.cookies.clear()
    unauthorized = await client.post(
        "/api/topic-radar/seo-keywords/parse", json={"raw_text": _SIMPLE_TSV}
    )
    assert unauthorized.status_code == 401
    client.cookies.set("access_token", token)
    response = await client.post(
        "/api/topic-radar/seo-keywords/parse", json={"raw_text": _SIMPLE_TSV}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["parsed_count"] == 1
    assert body["warnings"] == []
    assert body["candidates"][0]["hashtag"] == "#WearableBreastPump"
    SeoKeywordParseResponse.model_validate(body)
    xlsx = _xlsx_bytes(
        [
            ["国家", "品线", "品类", "本地语SEO词", "英语翻译参考"],
            ["DE", "喂养(P0)", "奶瓶清洗机", "Brustpumpe äöüß", "Bottle Washer"],
            ["PL", "服纺(P1)", "哺乳内衣", "biustonosz do karmienia", "Nursing Bra"],
        ]
    )
    xlsx_response = await client.post(
        "/api/topic-radar/seo-keywords/parse",
        json={
            "file_base64": base64.b64encode(xlsx).decode("ascii"),
            "filename": "seo.xlsx",
        },
    )
    assert xlsx_response.status_code == 200, xlsx_response.text
    xlsx_body = xlsx_response.json()
    assert xlsx_body["source_format"] == "xlsx"
    assert xlsx_body["parsed_count"] == 2
    multipart_response = await client.post(
        "/api/topic-radar/seo-keywords/parse",
        files={"file": ("seo.tsv", _SIMPLE_TSV.encode("utf-8"), "text/tab-separated-values")},
    )
    assert multipart_response.status_code == 200, multipart_response.text
    assert multipart_response.json()["parsed_count"] == 1
    invalid_base64 = await client.post(
        "/api/topic-radar/seo-keywords/parse",
        json={"file_base64": "not-base64!!", "filename": "bad.xlsx"},
    )
    assert invalid_base64.status_code == 400
    empty_payload = await client.post(
        "/api/topic-radar/seo-keywords/parse", json={}
    )
    assert empty_payload.status_code == 400


@pytest.mark.asyncio
async def test_commit_route_auth_roundtrip_and_defer_persistence(
    route_env: SimpleNamespace,
) -> None:
    client: AsyncClient = route_env.client
    token = create_access_token(route_env.owner_id)
    parsed = await client.post(
        "/api/topic-radar/seo-keywords/parse", json={"raw_text": _SIMPLE_TSV}
    )
    assert parsed.status_code == 200, parsed.text
    candidates = parsed.json()["candidates"]
    client.cookies.clear()
    unauthorized = await client.post(
        "/api/topic-radar/seo-keywords/commit",
        json={"candidates": candidates, "collect_mode": "defer"},
    )
    assert unauthorized.status_code == 401
    client.cookies.set("access_token", token)
    committed = await client.post(
        "/api/topic-radar/seo-keywords/commit",
        json={"candidates": candidates, "collect_mode": "defer"},
    )
    assert committed.status_code == 200, committed.text
    body = committed.json()
    assert body["items_created"] == 3
    assert body["items_updated"] == 0
    assert body["items_skipped"] == 0
    assert body["runs"] == []
    assert body["collect_mode"] == "defer"
    assert body["live_batch_capped"] is False
    assert body["max_live_batch_limit"] == 10
    async with route_env.session_factory() as session:
        rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == route_env.workspace_id
                    )
                )
            )
            .scalars()
            .all()
        )
    assert len(rows) == 3
    for row in rows:
        assert row.status == "candidate"
        assert row.last_collection_status == "deferred"
        assert row.auto_update_enabled is False
        assert row.next_scheduled_at is None
        assert row.product_line == "吸奶器(P0)"
        assert row.sub_scenario == "可穿戴吸奶器"
        assert row.english_ref == "hands free breast pump"
        assert row.seo_seed_keyword == "wearable breast pump"
        assert row.data_origin == "manual_import"


@pytest.mark.asyncio
async def test_commit_route_live_now_returns_real_runs_without_fabrication(
    route_env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    sentinel_task_run_id = uuid.uuid4()
    sentinel_task_id = uuid.uuid4()
    sentinel_source_id = uuid.uuid4()
    async def fake_refresh(
        session: AsyncSession,
        workspace: Workspace,
        item_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> Any:
        del now
        item = await svc.get_item(session, workspace.id, item_id)
        assert item is not None
        return SimpleNamespace(
            run=svc.CollectionRunSummary(
                task_run_id=sentinel_task_run_id,
                task_id=sentinel_task_id,
                source_id=sentinel_source_id,
                platform=item.platform,
                keyword=item.keyword,
                status="success",
                records_count=2,
                error_message=None,
                raw_record_ids=("raw-seo-1", "raw-seo-2"),
            )
        )
    monkeypatch.setattr(svc, "refresh_item", fake_refresh)
    client: AsyncClient = route_env.client
    response = await client.post(
        "/api/topic-radar/seo-keywords/commit",
        json={
            "candidates": [_candidate(platforms=["instagram"])],
            "collect_mode": "live_now",
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["items_created"] == 1
    assert body["items_updated"] == 0
    assert body["collect_mode"] == "live_now"
    assert body["live_batch_capped"] is False
    assert body["max_live_batch_limit"] == 10
    assert len(body["runs"]) == 1
    run = body["runs"][0]
    assert run["task_run_id"] == str(sentinel_task_run_id)
    assert run["task_id"] == str(sentinel_task_id)
    assert run["source_id"] == str(sentinel_source_id)
    assert run["status"] == "success"
    assert run["records_count"] == 2
    assert run["raw_record_ids"] == ["raw-seo-1", "raw-seo-2"]


@pytest.mark.asyncio
async def test_commit_route_live_now_propagates_quota_error(
    route_env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fail_refresh(*args: Any, **kwargs: Any) -> Any:
        raise svc.TopicRadarQuotaExceededError(
            "tikhub", "TikHub 已达今日调用上限"
        )
    monkeypatch.setattr(svc, "refresh_item", fail_refresh)
    client: AsyncClient = route_env.client
    response = await client.post(
        "/api/topic-radar/seo-keywords/commit",
        json={
            "candidates": [_candidate(platforms=["instagram"])],
            "collect_mode": "live_now",
        },
    )
    assert response.status_code == 429, response.text
    detail = response.json()["detail"]
    assert detail["provider"] == "tikhub"
    assert detail["code"] == "daily_quota_reached"
    async with route_env.session_factory() as session:
        rows = list(
            (
                await session.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == route_env.workspace_id
                    )
                )
            )
            .scalars()
            .all()
        )
    assert len(rows) == 1
    assert rows[0].last_collection_status == "deferred"


# ---------------------------------------------------------------------------
# Defer safety, scheduler isolation, live data preservation, live_now scope
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_defer_commit_zero_quota_and_not_scheduled(
    db_env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def forbidden_refresh(*args: Any, **kwargs: Any) -> Any:
        raise AssertionError("defer must not trigger refresh_item")
    monkeypatch.setattr(svc, "refresh_item", forbidden_refresh)
    outcome = await svc.commit_seo_keywords(
        db_env.session,
        db_env.workspace,
        [_candidate(platforms=["instagram"])],
        platforms=["instagram"],
        collect_mode="defer",
    )
    assert outcome.items_created == 1
    assert outcome.runs == ()
    assert outcome.collect_mode == "defer"
    async with db_env.session_factory() as fresh:
        rows = list(
            (
                await fresh.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == db_env.workspace_id
                    )
                )
            )
            .scalars()
            .all()
        )
        ledger_count = (
            await fresh.execute(select(func.count(TrendProviderUsageLedger.id)))
        ).scalar_one()
    assert len(rows) == 1
    row = rows[0]
    assert row.status == "candidate"
    assert row.last_collection_status == "deferred"
    assert row.auto_update_enabled is False
    assert row.next_scheduled_at is None
    assert row.product_line == "吸奶器(P0)"
    assert ledger_count == 0
    now = datetime.now(UTC) + timedelta(days=2)
    normal = await svc.run_due_auto_updates(
        db_env.session, db_env.workspace, now=now, force=False
    )
    forced = await svc.run_due_auto_updates(
        db_env.session, db_env.workspace, now=now, force=True
    )
    assert normal.processed == 0
    assert forced.processed == 0


@pytest.mark.asyncio
async def test_defer_commit_does_not_pollute_live_item(
    db_env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def forbidden_refresh(*args: Any, **kwargs: Any) -> Any:
        raise AssertionError("defer must not trigger refresh_item")
    monkeypatch.setattr(svc, "refresh_item", forbidden_refresh)
    live_time = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)
    next_time = live_time + timedelta(hours=24)
    live_item = _make_item(
        db_env.workspace_id,
        data_origin="live_tikhub",
        status="monitored",
        auto_update_enabled=True,
        primary_volume=4321,
        heat_score=77.5,
        heat_delta=3.2,
        raw_metrics={"post_count": 4321},
        last_collected_at=live_time,
        next_scheduled_at=next_time,
        last_collection_status="success",
        collection_revision=4,
        meaning_zh="原标签含义",
    )
    db_env.session.add(live_item)
    await db_env.session.commit()
    live_id = live_item.id
    outcome = await svc.commit_seo_keywords(
        db_env.session,
        db_env.workspace,
        [_candidate(platforms=["instagram"])],
        platforms=["instagram"],
        collect_mode="defer",
    )
    assert outcome.items_created == 0
    assert outcome.items_updated == 1
    assert outcome.items_skipped == 0
    async with db_env.session_factory() as fresh:
        refreshed = await fresh.get(TopicRadarItem, live_id)
    assert refreshed is not None
    assert refreshed.data_origin == "live_tikhub"
    assert refreshed.status == "monitored"
    assert refreshed.primary_volume == 4321
    assert refreshed.heat_score == 77.5
    assert refreshed.raw_metrics == {"post_count": 4321}
    assert refreshed.last_collected_at is not None
    assert refreshed.last_collection_status == "success"
    assert refreshed.auto_update_enabled is True
    assert refreshed.next_scheduled_at is not None
    assert refreshed.meaning_zh == "原标签含义"
    assert refreshed.product_line == "吸奶器(P0)"
    assert refreshed.sub_scenario == "可穿戴吸奶器"
    assert refreshed.english_ref == "hands free breast pump"
    assert refreshed.seo_seed_keyword == "wearable breast pump"


@pytest.mark.asyncio
async def test_live_now_only_refreshes_current_import_with_real_run_ids(
    db_env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    old_item = _make_item(
        db_env.workspace_id,
        keyword="old deferred",
        normalized_key=normalize_topic_key("old deferred"),
        platform="instagram",
        locale="en-GB",
        status="candidate",
        last_collection_status="deferred",
        auto_update_enabled=False,
    )
    db_env.session.add(old_item)
    await db_env.session.commit()
    old_id = old_item.id
    calls: list[uuid.UUID] = []
    sentinel_runs: dict[uuid.UUID, svc.CollectionRunSummary] = {}
    async def fake_refresh(
        session: AsyncSession,
        workspace: Workspace,
        item_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> Any:
        item = await svc.get_item(session, workspace.id, item_id)
        assert item is not None
        assert item.id != old_id
        run = svc.CollectionRunSummary(
            task_run_id=uuid.uuid4(),
            task_id=uuid.uuid4(),
            source_id=uuid.uuid4(),
            platform=item.platform,
            keyword=item.keyword,
            status="success",
            records_count=1,
            error_message=None,
            raw_record_ids=("raw-1",),
        )
        calls.append(item_id)
        sentinel_runs[item_id] = run
        return SimpleNamespace(run=run)
    monkeypatch.setattr(svc, "refresh_item", fake_refresh)
    outcome = await svc.commit_seo_keywords(
        db_env.session,
        db_env.workspace,
        [_candidate(platforms=["instagram", "youtube"])],
        platforms=["instagram", "youtube"],
        collect_mode="live_now",
    )
    assert outcome.items_created == 2
    assert len(calls) == 2
    assert old_id not in calls
    assert {run.task_run_id for run in outcome.runs} == {
        sentinel_runs[item_id].task_run_id for item_id in calls
    }
    assert outcome.live_batch_capped is False
    assert outcome.max_live_batch_limit == 10
    async with db_env.session_factory() as fresh:
        old_after = await fresh.get(TopicRadarItem, old_id)
    assert old_after is not None
    assert old_after.last_collection_status == "deferred"


@pytest.mark.asyncio
async def test_live_now_caps_to_ten_touched_items(
    db_env: SimpleNamespace, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[uuid.UUID] = []
    async def fake_refresh(
        session: AsyncSession,
        workspace: Workspace,
        item_id: uuid.UUID,
        *,
        now: datetime | None = None,
    ) -> Any:
        item = await svc.get_item(session, workspace.id, item_id)
        assert item is not None
        calls.append(item_id)
        run = svc.CollectionRunSummary(
            task_run_id=uuid.uuid4(),
            task_id=uuid.uuid4(),
            source_id=uuid.uuid4(),
            platform=item.platform,
            keyword=item.keyword,
            status="success",
            records_count=0,
            error_message=None,
            raw_record_ids=(),
        )
        return SimpleNamespace(run=run)
    monkeypatch.setattr(svc, "refresh_item", fake_refresh)
    candidates = [
        _candidate(
            keyword=f"seo keyword {index}",
            hashtag=f"#seokeyword{index}",
            platforms=["instagram"],
        )
        for index in range(12)
    ]
    outcome = await svc.commit_seo_keywords(
        db_env.session,
        db_env.workspace,
        candidates,
        platforms=["instagram"],
        collect_mode="live_now",
    )
    assert outcome.items_created == 12
    assert len(calls) == 10
    assert outcome.live_batch_capped is True
    assert outcome.max_live_batch_limit == 10


# ---------------------------------------------------------------------------
# 19-column and 15-column export compatibility
# ---------------------------------------------------------------------------


def test_export_csv_xlsx_19_and_15_columns() -> None:
    workspace_id = uuid.uuid4()
    item = _make_item(workspace_id)
    csv15 = build_standard_csv([item])
    csv19 = build_standard_csv([item], include_seo_cols=True)
    header15 = csv15.lstrip("\ufeff").splitlines()[0].split(",")
    header19 = csv19.lstrip("\ufeff").splitlines()[0].split(",")
    assert header15 == list(STANDARD_EXCEL_COLUMNS)
    assert header19 == list(STANDARD_EXCEL_COLUMNS) + list(SEO_EXTENSION_COLUMNS)
    assert len(header15) == 15
    assert len(header19) == 19
    rows = list(csv19.lstrip("\ufeff").splitlines())
    assert rows[1].endswith(
        ",吸奶器(P0),可穿戴吸奶器,hands free breast pump,wearable breast pump"
    )
    workbook = load_workbook(
        io.BytesIO(build_standard_xlsx([item], include_seo_cols=True))
    )
    sheet = workbook.active
    headers = [cell.value for cell in sheet[1]]
    assert headers == list(STANDARD_EXCEL_COLUMNS) + list(SEO_EXTENSION_COLUMNS)
    assert [sheet.cell(row=2, column=column).value for column in range(16, 20)] == [
        "吸奶器(P0)",
        "可穿戴吸奶器",
        "hands free breast pump",
        "wearable breast pump",
    ]


@pytest.mark.asyncio
async def test_import_19_column_export_preserves_seo_fields(
    db_env: SimpleNamespace,
) -> None:
    export_item = _make_item(db_env.workspace_id)
    csv19 = build_standard_csv([export_item], include_seo_cols=True)
    parsed = parse_import_csv(csv19.lstrip("\ufeff").encode("utf-8-sig"))
    assert parsed.rows
    assert parsed.rows[0]["所属品线"] == "吸奶器(P0)"
    assert parsed.rows[0]["功能/场景细分"] == "可穿戴吸奶器"
    assert parsed.rows[0]["英语翻译参考"] == "hands free breast pump"
    assert parsed.rows[0]["来源SEO关键词"] == "wearable breast pump"
    outcome = await svc.import_items(
        db_env.session,
        db_env.workspace,
        content=csv19.lstrip("\ufeff").encode("utf-8-sig"),
        filename="seo19.csv",
    )
    assert outcome.imported == 1, outcome.errors
    assert outcome.errors == ()
    async with db_env.session_factory() as fresh:
        rows = list(
            (
                await fresh.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == db_env.workspace_id
                    )
                )
            )
            .scalars()
            .all()
        )
    assert len(rows) == 1
    assert rows[0].product_line == "吸奶器(P0)"
    assert rows[0].sub_scenario == "可穿戴吸奶器"
    assert rows[0].english_ref == "hands free breast pump"
    assert rows[0].seo_seed_keyword == "wearable breast pump"


@pytest.mark.asyncio
async def test_import_19_column_xlsx_export_preserves_seo_fields(
    db_env: SimpleNamespace,
) -> None:
    export_item = _make_item(db_env.workspace_id)
    xlsx19 = build_standard_xlsx([export_item], include_seo_cols=True)
    parsed = parse_import_xlsx(xlsx19)
    assert parsed.rows
    assert parsed.rows[0]["所属品线"] == "吸奶器(P0)"
    assert parsed.rows[0]["功能/场景细分"] == "可穿戴吸奶器"
    assert parsed.rows[0]["英语翻译参考"] == "hands free breast pump"
    assert parsed.rows[0]["来源SEO关键词"] == "wearable breast pump"
    outcome = await svc.import_items(
        db_env.session,
        db_env.workspace,
        content=xlsx19,
        filename="seo19.xlsx",
    )
    assert outcome.imported == 1, outcome.errors
    assert outcome.errors == ()
    async with db_env.session_factory() as fresh:
        rows = list(
            (
                await fresh.execute(
                    select(TopicRadarItem).where(
                        TopicRadarItem.workspace_id == db_env.workspace_id
                    )
                )
            )
            .scalars()
            .all()
        )
    assert len(rows) == 1
    assert rows[0].product_line == "吸奶器(P0)"
    assert rows[0].sub_scenario == "可穿戴吸奶器"
    assert rows[0].english_ref == "hands free breast pump"
    assert rows[0].seo_seed_keyword == "wearable breast pump"


@pytest.mark.asyncio
async def test_export_route_supports_19_15_columns_and_product_line_filter(
    route_env: SimpleNamespace,
) -> None:
    async with route_env.session_factory() as session:
        session.add_all(
            [
                _make_item(
                    route_env.workspace_id,
                    keyword="wearable breast pump",
                    product_line="吸奶器(P0)",
                    sub_scenario="可穿戴吸奶器",
                    english_ref="hands free breast pump",
                    seo_seed_keyword="wearable breast pump",
                ),
                _make_item(
                    route_env.workspace_id,
                    keyword="nursing bra",
                    platform="youtube",
                    locale="fr-FR",
                    country_code="FR",
                    primary_unit="videos",
                    stat_caliber="视频量",
                    product_line="服纺(P1)",
                    sub_scenario="外出哺乳",
                    english_ref="Nursing Bra",
                    seo_seed_keyword="soutien-gorge allaitement",
                    applicable_categories=["哺乳内衣"],
                    meaning_zh="法国 · 服纺 (Nursing Bra)",
                ),
            ]
        )
        await session.commit()
    client: AsyncClient = route_env.client
    response19 = await client.get(
        "/api/topic-radar/items/export",
        params={"format": "csv", "include_seo_cols": "true"},
    )
    assert response19.status_code == 200, response19.text
    header19 = response19.text.splitlines()[0].lstrip("\ufeff").split(",")
    assert header19 == list(STANDARD_EXCEL_COLUMNS) + list(SEO_EXTENSION_COLUMNS)
    assert len(response19.text.splitlines()) - 1 == 2
    response15 = await client.get(
        "/api/topic-radar/items/export", params={"format": "csv"}
    )
    assert response15.status_code == 200, response15.text
    header15 = response15.text.splitlines()[0].lstrip("\ufeff").split(",")
    assert header15 == list(STANDARD_EXCEL_COLUMNS)
    response15_explicit = await client.get(
        "/api/topic-radar/items/export",
        params={"format": "csv", "include_seo_cols": "false"},
    )
    assert response15_explicit.status_code == 200
    assert (
        response15_explicit.text.splitlines()[0].lstrip("\ufeff").split(",")
        == list(STANDARD_EXCEL_COLUMNS)
    )
    filtered = await client.get(
        "/api/topic-radar/items/export",
        params={
            "format": "csv",
            "include_seo_cols": "true",
            "product_line": "服纺(P1)",
        },
    )
    assert filtered.status_code == 200, filtered.text
    assert len(filtered.text.splitlines()) - 1 == 1
    assert "Nursing Bra" in filtered.text
    assert "hands free breast pump" not in filtered.text
    json_response = await client.get(
        "/api/topic-radar/items/export",
        params={
            "format": "json",
            "include_seo_cols": "true",
            "product_line": "吸奶器(P0)",
        },
    )
    assert json_response.status_code == 200, json_response.text
    payload = json_response.json()
    assert payload["count"] == 1
    assert payload["filters"]["product_line"] == "吸奶器(P0)"
    exported = payload["items"][0]
    assert exported["product_line"] == "吸奶器(P0)"
    assert exported["sub_scenario"] == "可穿戴吸奶器"
    assert exported["english_ref"] == "hands free breast pump"
    assert exported["seo_seed_keyword"] == "wearable breast pump"
