"""Wave 4 FR 声量防串台、直连 TikHub 真实计费与重试、直连遥测单元测试。"""

from __future__ import annotations

import io
import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
import pytest_asyncio
from openpyxl import Workbook  # type: ignore[import-untyped]
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.config import Settings, get_settings
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem, TrendProviderUsageLedger
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.schemas.trend_workbench import SourcesTelemetryResponse
from data_intelligence_hub.services import social_seed_importer as importer
from data_intelligence_hub.services import tikhub_transport
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_TIKHUB,
    override_live_http_transport,
)
from data_intelligence_hub.services.social_wide_table_exporter import (
    _CALIBER_TYPE_TO_ZH,
    FORBIDDEN_ENGINEERING_JARGON,
    _scrub_jargon,
)
from data_intelligence_hub.services.tikhub_transport import (
    call_tikhub_endpoint,
    reset_tikhub_transport_circuit,
)
from data_intelligence_hub.services.trend_workbench_telemetry import build_sources_telemetry

FORBIDDEN_COPY_TOKENS = (
    "\u2014",
    "\u2713",
    "\u2717",
    "\u26a0",
    "\u25cf",
    "\u25b2",
    "\u2192",
    "大盘",
    "离线",
    "话题雷达",
    "实网",
    "驾驶舱",
)


def _iter_strings(node: Any) -> Iterator[str]:
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for value in node.values():
            yield from _iter_strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from _iter_strings(value)


def _make_xlsx(sheet_name: str, rows: list[list[Any]]) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = sheet_name
    for row in rows:
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _make_settings(**overrides: object) -> Settings:
    settings = Settings(
        app_env="development",
        collection_network_mode="restricted",
        topic_radar_provider="live_hybrid",
        tikhub_daily_call_limit=200,
        exa_daily_call_limit=100,
        monid_daily_call_limit=50,
        monid_daily_budget_usd=1.0,
        tikhub_transport_mode="direct_only",
    )
    for key, value in overrides.items():
        setattr(settings, key, value)
    return settings


@pytest.fixture(autouse=True)
def _reset_circuit() -> Iterator[None]:
    reset_tikhub_transport_circuit()
    yield
    reset_tikhub_transport_circuit()


@pytest_asyncio.fixture()
async def db_env() -> AsyncIterator[tuple[AsyncSession, Workspace, uuid.UUID]]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    async with factory() as session:
        owner = User(
            email=f"w4-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="not-used",
            name="Wave4 Owner",
        )
        session.add(owner)
        await session.flush()
        ws = Workspace(name="Wave4 WS", slug=f"w4-{uuid.uuid4().hex[:8]}", owner_id=owner.id)
        ws_other = Workspace(
            name="Other WS", slug=f"w4o-{uuid.uuid4().hex[:8]}", owner_id=owner.id
        )
        session.add_all([ws, ws_other])
        await session.commit()
        yield session, ws, ws_other.id
    await engine.dispose()


def test_infer_single_source_platform_and_exporter_jargon_map() -> None:
    assert (
        importer._infer_single_source_platform(filename="Momcozy_法国INS标签词表_按品类.xlsx")
        == "instagram"
    )
    assert importer._infer_single_source_platform(filename="FR_YT_seeds.csv") == "youtube"
    assert importer._infer_single_source_platform(filename="US_TK_dims.xlsx") == "tiktok"
    assert (
        importer._infer_single_source_platform(
            filename="social_seeds_unified_v5.csv", explicit_source_platform="youtube"
        )
        == "youtube"
    )
    # 多平台混合或通用文件名返回 None
    assert importer._infer_single_source_platform(filename="INS_TT_merged.xlsx") is None
    assert importer._infer_single_source_platform(filename="social_seeds_unified_v5.csv") is None

    assert "pending_platform_verify" in FORBIDDEN_ENGINEERING_JARGON
    assert _CALIBER_TYPE_TO_ZH["pending_platform_verify"] == "未获取本平台声量，待实网采集"
    assert _scrub_jargon("pending_platform_verify") == "未获取本平台声量，待实网采集"


@pytest.mark.asyncio
async def test_fr_ins_volume_isolation_and_live_protection(
    db_env: tuple[AsyncSession, Workspace, uuid.UUID],
) -> None:
    session, ws, _ = db_env
    xlsx = _make_xlsx(
        "暖奶器",
        [
            ["品线", "分类", "搜索词", "标签", "量级"],
            ["喂养 / 暖奶器", "品类词", "biberon", "#biberon", "342,620 帖（第三方）"],
        ],
    )
    parsed = importer.parse_social_seeds(
        file_content=xlsx,
        filename="Momcozy_法国INS标签词表_按品类.xlsx",
    )
    assert parsed["parsed_count"] == 1
    cand = parsed["candidates"][0]
    assert cand["source_platform"] == "instagram"
    assert cand["raw_metrics"]["source_platform"] == "instagram"

    outcome = await importer.commit_social_seeds(
        session, ws, candidates=[cand], collect_mode="defer"
    )
    assert outcome.items_created == 3
    rows = list(
        (
            await session.execute(
                select(TopicRadarItem).where(TopicRadarItem.workspace_id == ws.id)
            )
        )
        .scalars()
        .all()
    )
    by_plat = {row.platform: row for row in rows}
    assert by_plat["instagram"].primary_volume == 342_620
    assert by_plat["instagram"].raw_metrics["volume_caliber_type"] == "authoritative_seed_retained"
    for derived in ("youtube", "tiktok"):
        assert by_plat[derived].primary_volume == 0
        assert by_plat[derived].secondary_volume == 0
        assert by_plat[derived].volume_caliber_note == "未获取本平台声量，待实网采集"
        assert by_plat[derived].raw_metrics["volume_caliber_type"] == "pending_platform_verify"
        assert "source_magnitude_raw" not in by_plat[derived].raw_metrics

    # 模拟 YT 已实网采集 + TT 为历史误复制的非实网行，重导不得覆写 YT 实网行，必须归零 TT 非实网行
    yt_row = by_plat["youtube"]
    yt_row.data_origin = "live_monid"
    yt_row.primary_volume = 77
    yt_row.secondary_volume = 1234
    yt_row.volume_caliber_note = "样本窗口共现（非全网累计总量）"
    yt_row.raw_metrics = {
        **yt_row.raw_metrics,
        "volume_caliber_type": "sample_window_cooccurrence",
    }
    tt_row = by_plat["tiktok"]
    tt_row.data_origin = "manual_import"
    tt_row.primary_volume = 342_620
    tt_row.raw_metrics = {
        **tt_row.raw_metrics,
        "source_magnitude_raw": "342,620 帖（第三方）",
        "volume_caliber_type": "authoritative_seed_retained",
    }
    await session.commit()

    await importer.commit_social_seeds(session, ws, candidates=[cand], collect_mode="defer")
    await session.refresh(yt_row)
    await session.refresh(tt_row)

    assert yt_row.primary_volume == 77
    assert yt_row.secondary_volume == 1234
    assert yt_row.volume_caliber_note == "样本窗口共现（非全网累计总量）"
    assert yt_row.raw_metrics["volume_caliber_type"] == "sample_window_cooccurrence"

    assert tt_row.primary_volume == 0
    assert tt_row.secondary_volume == 0
    assert tt_row.volume_caliber_note == "未获取本平台声量，待实网采集"
    assert tt_row.raw_metrics["volume_caliber_type"] == "pending_platform_verify"
    assert "source_magnitude_raw" not in tt_row.raw_metrics


@pytest.mark.asyncio
async def test_direct_tikhub_billing_and_transient_retry(
    db_env: tuple[AsyncSession, Workspace, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, ws, _ = db_env
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setenv("TIKHUB_API_KEY", "test-tikhub-key")
    monkeypatch.setattr(tikhub_transport, "_TRANSIENT_RETRY_BACKOFF_SECONDS", 0.0)
    settings = _make_settings(tikhub_transport_mode="direct_only")

    attempts: dict[str, int] = {"ok": 0, "probe": 0, "402": 0, "502_recover": 0, "net": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        kw = request.url.params.get("keyword", "")
        if kw == "ok":
            attempts["ok"] += 1
            return httpx.Response(200, json={"aweme_list": [{"aweme_id": "1"}]})
        if kw == "probe":
            attempts["probe"] += 1
            return httpx.Response(200, json={"code": 200, "data": {}})
        if kw == "402":
            attempts["402"] += 1
            return httpx.Response(402, json={"detail": "no balance"})
        if kw == "502_recover":
            attempts["502_recover"] += 1
            if attempts["502_recover"] == 1:
                return httpx.Response(502, json={"detail": "bad gateway"})
            return httpx.Response(200, json={"aweme_list": [{"aweme_id": "2"}]})
        if kw == "net":
            attempts["net"] += 1
            if attempts["net"] == 1:
                raise httpx.ConnectError("transient reset", request=request)
            return httpx.Response(200, json={"aweme_list": [{"aweme_id": "3"}]})
        raise AssertionError(f"unexpected kw={kw}")

    with override_live_http_transport(httpx.MockTransport(handler)):
        res_ok = await call_tikhub_endpoint(
            "/api/v1/tiktok/app/v3/fetch_video_search_result",
            query_params={"keyword": "ok"},
            platform="tiktok",
            operation="tiktok_video_search",
            estimated_cost_usd=0.002,
            settings=settings,
            session=session,
            workspace_id=ws.id,
        )
        res_probe = await call_tikhub_endpoint(
            "/api/v1/tikhub/user/get_user_info",
            query_params={"keyword": "probe"},
            platform=None,
            operation="probe_balance",
            estimated_cost_usd=0.002,
            settings=settings,
            session=session,
            workspace_id=ws.id,
        )
        res_402 = await call_tikhub_endpoint(
            "/api/v1/tiktok/app/v3/fetch_video_search_result",
            query_params={"keyword": "402"},
            platform="tiktok",
            operation="tiktok_video_search",
            estimated_cost_usd=0.002,
            settings=settings,
            session=session,
            workspace_id=ws.id,
        )
        res_502 = await call_tikhub_endpoint(
            "/api/v1/tiktok/app/v3/fetch_video_search_result",
            query_params={"keyword": "502_recover"},
            platform="tiktok",
            operation="tiktok_video_search",
            estimated_cost_usd=0.0015,
            settings=settings,
            session=session,
            workspace_id=ws.id,
        )
        res_net = await call_tikhub_endpoint(
            "/api/v1/tiktok/app/v3/fetch_video_search_result",
            query_params={"keyword": "net"},
            platform="tiktok",
            operation="tiktok_video_search",
            estimated_cost_usd=0.001,
            settings=settings,
            session=session,
            workspace_id=ws.id,
        )

    assert res_ok.ok is True and res_ok.cost_usd == 0.002
    assert res_probe.ok is True and res_probe.cost_usd == 0.0
    assert res_402.ok is False and res_402.http_status == 402 and res_402.cost_usd == 0.0
    assert res_502.ok is True and res_502.cost_usd == 0.0015
    assert res_net.ok is True and res_net.cost_usd == 0.001
    assert attempts == {"ok": 1, "probe": 1, "402": 1, "502_recover": 2, "net": 2}

    ledger_rows = list(
        (
            await session.execute(
                select(TrendProviderUsageLedger)
                .where(TrendProviderUsageLedger.workspace_id == ws.id)
                .order_by(TrendProviderUsageLedger.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    assert len(ledger_rows) == 5
    costs = [round(r.cost_usd, 6) for r in ledger_rows]
    assert costs == [0.002, 0.0, 0.0, 0.0015, 0.001]


@pytest.mark.asyncio
async def test_sources_telemetry_tikhub_direct_and_copy_hygiene(
    db_env: tuple[AsyncSession, Workspace, uuid.UUID],
) -> None:
    session, ws, ws_other_id = db_env
    now = datetime(2026, 12, 29, 12, 0, tzinfo=UTC)
    session.add_all(
        [
            TrendProviderUsageLedger(
                workspace_id=ws.id,
                provider=PROVIDER_TIKHUB,
                platform="instagram",
                operation="instagram_general_search",
                endpoint="/api/v1/instagram/v2/general_search",
                usage_date=now.date(),
                http_status=200,
                succeeded=True,
                cost_usd=0.001,
                latency_ms=100,
                created_at=now - timedelta(minutes=10),
            ),
            TrendProviderUsageLedger(
                workspace_id=ws.id,
                provider=PROVIDER_TIKHUB,
                platform="tiktok",
                operation="tiktok_video_search",
                endpoint="/api/v1/tiktok/app/v3/fetch_video_search_result",
                usage_date=now.date(),
                http_status=200,
                succeeded=True,
                cost_usd=0.002,
                latency_ms=300,
                created_at=now - timedelta(minutes=9),
            ),
            TrendProviderUsageLedger(
                workspace_id=ws.id,
                provider=PROVIDER_TIKHUB,
                platform="youtube",
                operation="youtube_general_search",
                endpoint="/api/v1/youtube/web/search_video",
                usage_date=now.date(),
                http_status=502,
                succeeded=False,
                cost_usd=0.0,
                latency_ms=500,
                error_code="http_502",
                created_at=now - timedelta(minutes=8),
            ),
            # probe_balance 必须排除出 tikhub_direct
            TrendProviderUsageLedger(
                workspace_id=ws.id,
                provider=PROVIDER_TIKHUB,
                platform=None,
                operation="probe_balance",
                endpoint="/api/v1/tikhub/user/get_user_info",
                usage_date=now.date(),
                http_status=200,
                succeeded=True,
                cost_usd=0.005,
                latency_ms=50,
                created_at=now - timedelta(minutes=7),
            ),
            # 他工作区行必须隔离
            TrendProviderUsageLedger(
                workspace_id=ws_other_id,
                provider=PROVIDER_TIKHUB,
                platform="tiktok",
                operation="tiktok_video_search",
                endpoint="/api/v1/tiktok/app/v3/fetch_video_search_result",
                usage_date=now.date(),
                http_status=200,
                succeeded=True,
                cost_usd=0.09,
                latency_ms=999,
                created_at=now - timedelta(minutes=6),
            ),
        ]
    )
    await session.commit()

    payload = await build_sources_telemetry(
        session, ws.id, settings=_make_settings(), window_days=7, events_limit=10, now=now
    )
    SourcesTelemetryResponse.model_validate(payload)
    assert payload["tikhub_direct"] == {
        "total_calls": 3,
        "succeeded_calls": 2,
        "failed_calls": 1,
        "success_rate_pct": 66.7,
        "avg_latency_ms": 300,
        "total_cost_usd": 0.003,
    }
    for text in _iter_strings(payload):
        for token in FORBIDDEN_COPY_TOKENS:
            assert token not in text, f"forbidden token {token!r} in {text!r}"
