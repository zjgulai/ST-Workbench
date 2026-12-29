"""Wave R1 后端文案去技术化、VOC 品类与四角度校准、爆款统计与草稿标点单测。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.database import get_session
from data_intelligence_hub.core.security import create_access_token
from data_intelligence_hub.main import app
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TrendProviderUsageLedger
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import DEMO_WORKSPACE_SLUG
from data_intelligence_hub.schemas.trend_workbench import SourcesTelemetryResponse
from data_intelligence_hub.services.trend_workbench_drafts import (
    build_identity_draft_payload,
)
from data_intelligence_hub.services.trend_workbench_telemetry import (
    _build_recent_events,
)
from data_intelligence_hub.services.trend_workbench_virals import get_virals_summary
from data_intelligence_hub.services.trend_workbench_voc import (
    _load_records_cached,
    get_voc_summary,
    list_voc_records,
)


def _ledger_row(
    *,
    provider: str = "tikhub",
    platform: str | None = "instagram",
    operation: str,
    succeeded: bool,
    http_status: int | None,
    error_code: str | None = None,
    now: datetime,
) -> TrendProviderUsageLedger:
    return TrendProviderUsageLedger(
        id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        provider=provider,
        platform=platform,
        operation=operation,
        endpoint="/api/test",
        usage_date=now.date(),
        http_status=http_status,
        succeeded=succeeded,
        cost_usd=0.0,
        latency_ms=120,
        error_code=error_code,
        created_at=now,
    )


def test_telemetry_recent_events_labels_and_deduplicated_status_detail() -> None:
    now = datetime(2026, 12, 28, 3, 0, tzinfo=UTC)
    cases = [
        (
            "instagram_apify_hashtag_fallback",
            "instagram",
            False,
            402,
            "http_402",
            "Instagram 备用通道补采",
            "上游通道余额不足 (402)",
        ),
        (
            "tiktok_hashtag_detail",
            "tiktok",
            True,
            200,
            None,
            "TikTok 话题详情采集",
            "采集成功 (200)",
        ),
        (
            "hashtag_detail",
            "tiktok",
            True,
            201,
            None,
            "TikTok 话题详情采集",
            "采集成功 (201)",
        ),
        (
            "tiktok_hashtag_posts",
            "tiktok",
            False,
            429,
            "http_429",
            "TikTok 话题样本采集",
            "通道请求频次受限 (429)",
        ),
        (
            "hashtag_posts",
            "tiktok",
            False,
            401,
            "http_401",
            "TikTok 话题样本采集",
            "通道凭据受限 (401)",
        ),
        (
            "instagram_hashtag_search",
            "instagram",
            False,
            403,
            "http_403",
            "Instagram 话题声量采集",
            "通道凭据受限 (403)",
        ),
        (
            "instagram_hashtag",
            "instagram",
            False,
            404,
            "http_404",
            "Instagram 话题声量采集",
            "目标话题未收录 (404)",
        ),
        (
            "youtube_search",
            "youtube",
            False,
            502,
            "http_502",
            "YouTube 关键词视频采集",
            "上游通道响应异常 (502)",
        ),
        (
            "youtube_hashtag",
            "youtube",
            False,
            None,
            "request_timeout",
            "YouTube 关键词视频采集",
            "上游通道响应超时",
        ),
        (
            "exa_search",
            "web",
            True,
            None,
            None,
            "Exa 语义拓词检索",
            "采集成功 (200)",
        ),
        (
            "exa_expand",
            "web",
            True,
            200,
            None,
            "Exa 语义拓词检索",
            "采集成功 (200)",
        ),
        (
            "monid_hashtag",
            "instagram",
            True,
            200,
            None,
            "多平台话题总量核验",
            "采集成功 (200)",
        ),
        (
            "mrscraper",
            "instagram",
            True,
            200,
            None,
            "多平台话题总量核验",
            "采集成功 (200)",
        ),
        (
            "custom_unknown_sync_op",
            "tiktok",
            False,
            500,
            "http_500",
            "TikTok 话题数据采集",
            "上游通道响应异常 (500)",
        ),
    ]
    rows = [
        _ledger_row(
            platform=plat,
            operation=op,
            succeeded=ok,
            http_status=code,
            error_code=err,
            now=now,
        )
        for op, plat, ok, code, err, _, _ in cases
    ]
    events = _build_recent_events(rows, events_limit=len(rows), now_utc=now)
    by_op = {event["operation"]: event for event in events}

    for op, _, _, _, _, expected_label, expected_status in cases:
        event = by_op[op]
        assert event["operation_label"] == expected_label
        assert event["status_detail"] == expected_status
        assert "_" not in event["operation_label"]
        assert "http_" not in event["status_detail"].lower()
        assert "HTTP 402 · http_402" not in event["status_detail"]

    # Confirm schema accepts and retains the new fields
    validated = SourcesTelemetryResponse.model_validate(
        {
            "workspace_id": str(uuid.uuid4()),
            "window_days": 7,
            "generated_at": now.isoformat(),
            "tikhub_transport_mode": "auto",
            "tikhub_transport_label": "直连优先（402 自动切换代理）",
            "tikhub_direct": {
                "total_calls": 0,
                "succeeded_calls": 0,
                "failed_calls": 0,
                "success_rate_pct": None,
                "avg_latency_ms": None,
                "total_cost_usd": 0.0,
            },
            "monid_tikhub_proxy": {
                "total_calls": 0,
                "succeeded_calls": 0,
                "failed_calls": 0,
                "direct_402_fallback_count": 0,
                "avg_latency_ms": None,
                "total_cost_usd": 0.0,
                "max_cost_per_call_usd": 0.005,
            },
            "hero_kpis": {
                "today_total_calls": 0,
                "succeeded_count": 0,
                "failed_count": 0,
                "cached_or_skipped_count": 0,
                "quota_usage_pct": 0.0,
                "daily_call_cap": 350,
                "today_cost_usd": 0.0,
                "daily_cost_cap_usd": 1.0,
                "avg_cost_usd": 0.0,
                "hourly_sparkline": [0] * 12,
            },
            "usage_heatmap": [],
            "channel_health_timeline": [],
            "provider_distribution": [],
            "recent_events": events,
        }
    )
    assert validated.recent_events[0].operation_label != ""
    assert validated.recent_events[0].status_detail != ""


@pytest.mark.asyncio
async def test_voc_taxonomy_belly_band_fix_angles_and_pagination() -> None:
    repo_root = Path(__file__).resolve().parents[4]
    art_dir = repo_root / "voc_pipeline" / "artifacts" / "run-20261029-v2"
    records = _load_records_cached(art_dir)
    assert len(records) == 423

    # Record #1 and Momcozy belly-band posts must resolve to 服纺(P1) · 托腹带
    first = records[0]
    assert first["canonical_id"] == "c-1opsx7o"
    assert first["product_line_key"] == "apparel"
    assert first["product_line_label"] == "服纺(P1)"
    assert first["sub_category"] == "托腹带"
    assert first["category_label"] == "服纺(P1) · 托腹带"

    by_id = {rec["canonical_id"]: rec for rec in records}
    assert by_id["c-1svdohq"]["category_label"] == "服纺(P1) · 托腹带"
    assert by_id["c-1ok0mye"]["category_label"] == "服纺(P1) · 托腹带"
    assert by_id["c-1rqq680"]["category_label"] == "服纺(P1) · 托腹带"

    belly_tokens = (
        "belly band",
        "bellyband",
        "pregnancy belt",
        "maternity belt",
        "support band",
        "support belt",
        "belly support",
        "pelvic belt",
        "si belt",
        "托腹带",
    )
    for rec in records:
        haystack = f"{rec.get('title') or ''} {rec.get('text') or ''}".lower()
        if any(token in haystack for token in belly_tokens):
            assert rec["category_label"] == "服纺(P1) · 托腹带", rec["canonical_id"]

    ws_id = uuid.uuid4()
    summary = await get_voc_summary(None, ws_id)
    angle_breakdown = summary["angle_breakdown"]
    assert [item["key"] for item in angle_breakdown] == [
        "pain_complaint",
        "usage_scenario",
        "competitor_comparison",
        "purchase_concern",
    ]
    assert [item["label"] for item in angle_breakdown] == [
        "痛点吐槽",
        "使用场景",
        "竞品对比",
        "下单顾虑",
    ]
    assert all(item["count"] > 0 for item in angle_breakdown)
    assert sum(item["count"] for item in angle_breakdown) == 423
    assert sum(summary["counts"]["angle_counts"].values()) == 423
    assert sum(item["count"] for item in summary["product_line_breakdown"]) == 423
    assert {item["label"] for item in summary["product_line_breakdown"]} == {
        "吸奶器(P0)",
        "喂养(P0)",
        "婴幼儿(P0)",
        "服纺(P1)",
        "家纺与出行(P1)",
    }

    expected_pain = summary["counts"]["angle_counts"]["pain_complaint"]
    page1 = await list_voc_records(
        None,
        ws_id,
        angle="pain_complaint",
        product_line="apparel",
        page=1,
        page_size=10,
    )
    page2 = await list_voc_records(
        None,
        ws_id,
        angle="pain_complaint",
        product_line="apparel",
        page=2,
        page_size=10,
    )
    assert 0 < page1["total"] <= expected_pain
    assert page1["total"] == page2["total"]
    assert len(page1["records"]) == 10
    assert {r["angle_key"] for r in page1["records"]} == {"pain_complaint"}
    assert {r["product_line_key"] for r in page1["records"]} == {"apparel"}
    assert not (
        {r["canonical_id"] for r in page1["records"]}
        & {r["canonical_id"] for r in page2["records"]}
    )

    # Verify HTTP route query params (angle, product_line, page, page_size)
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async def override_session():
        async with session_factory() as session:
            yield session

    async with session_factory() as session:
        user = User(email="voc-r1@example.com", password_hash="x", name="VOC R1")
        session.add(user)
        await session.flush()
        ws = Workspace(name="Demo", slug=DEMO_WORKSPACE_SLUG, owner_id=user.id)
        session.add(ws)
        await session.flush()
        session.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role="owner"))
        await session.commit()
        user_id = user.id

    app.dependency_overrides[get_session] = override_session
    try:
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            client.cookies.set("access_token", create_access_token(user_id))
            resp = await client.get(
                "/api/trend-workbench/voc/records",
                params={
                    "angle": "pain_complaint",
                    "product_line": "apparel",
                    "page": 2,
                    "page_size": 5,
                },
            )
            assert resp.status_code == 200, resp.text
            body = resp.json()
            assert body["total"] == page1["total"]
            assert body["offset"] == 5
            assert body["limit"] == 5
            assert len(body["records"]) == 5
            assert all(r["angle_key"] == "pain_complaint" for r in body["records"])
            assert all(r["product_line_key"] == "apparel" for r in body["records"])
    finally:
        app.dependency_overrides.clear()
        await engine.dispose()


@pytest.mark.asyncio
async def test_virals_summary_mechanism_counts_and_multi_label_note() -> None:
    summary = await get_virals_summary(None, uuid.uuid4())
    mech_summary = summary["mechanism_summary"]
    assert mech_summary == {
        "total_mechanisms": 10,
        "priority_count": 2,
        "evergreen_count": 7,
        "seasonal_count": 1,
    }
    assert (
        mech_summary["priority_count"]
        + mech_summary["evergreen_count"]
        + mech_summary["seasonal_count"]
        == len(summary["mechanisms"])
    )
    assert summary["multi_label_note"] == (
        "单条高互动视频可同时命中多个开场机制，"
        "各拍法关联视频数之和大于 288 条独立去重视频总数。"
    )
    default_detail = summary["default_mechanism_detail"]
    assert default_detail is not None
    assert default_detail["cluster"]["cluster_id"] == "F1"
    assert len(default_detail["three_act_structure"]) == 3


@pytest.mark.parametrize(
    "country_code",
    ["ES", "DE", "FR", "UK", "IT", "PL", "NL", "Global"],
)
@pytest.mark.parametrize(
    "raw_hook",
    [
        "¿Dolor lumbar en el embarazo? Prueba esta rutina real.",
        "职场妈妈夜里吸奶又慢又不舒服？前 3 秒切入真实体感。",
        "Empieza aquí ahora…!；",
        "Gancho con doble cierre。.",
    ],
)
def test_draft_scripts_have_no_double_sentence_punctuation(
    country_code: str,
    raw_hook: str,
) -> None:
    profile = SimpleNamespace(
        id=uuid.UUID("00000000-0000-0000-0000-000000000099"),
        product_name="Faja premamá",
        sub_category="托腹带",
        audience=["Futuras mamás"],
        pain_points=["dolor lumbar"],
        scenarios=["caminata diaria"],
        selling_points=["soporte suave"],
        product_attributes=["transpirable"],
    )
    brief = {
        "id": "brief-es-1",
        "title": "Prueba de faja premamá",
        "country_code": country_code,
        "hook_three_seconds": raw_hook,
        "trend_signal_summary": "Señal confirmada en comentarios.",
    }
    payload = build_identity_draft_payload(
        brief=brief,
        profile=profile,  # type: ignore[arg-type]
        hashtags=["#FajaPremama"],
        voc_records=[
            {
                "pain_mechanism_criterion": "Dolor lumbar al caminar.",
                "reusable_hook_3s": "Mira cómo se ajusta sin apretar！",
            }
        ],
        viral_cluster={
            "cluster": {
                "cluster_id": "F2",
                "name": "悬念揭秘类",
                "definition": "Mostrar contraste antes y después.",
            }
        },
        country_code=country_code,
    )

    for script_key in ("koc_script", "official_script"):
        script = payload[script_key]
        for field in ("hook_00_03s", "body_03_20s", "cta_20_30s"):
            text = script[field]
            for bad in ("。。", ".。", "。.", "！！", "？？"):
                assert bad not in text, (
                    f"{country_code} {script_key}.{field} contains {bad!r}: {text!r}"
                )
