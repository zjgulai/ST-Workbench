"""Exa 母语语境语义拓词单元测试（MockTransport，零真实消耗）。"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core.config import get_settings
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import (
    TopicRadarProfile,
    TrendProviderUsageLedger,
)
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.services.exa_topic_expand import (
    ExaExpandUnavailableError,
    build_exa_native_query,
    expand_profile_with_exa,
    extract_exa_candidates,
    parse_exa_cost_usd,
)
from data_intelligence_hub.services.live_quota_ledger import (
    PROVIDER_EXA,
    ProviderQuotaExceededError,
    live_ledger_context,
    override_live_http_transport,
    record_provider_usage,
)


@pytest_asyncio.fixture()
async def db_bundle() -> AsyncIterator[tuple[AsyncSession, Workspace, TopicRadarProfile]]:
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
            email=f"exa-{uuid.uuid4().hex[:8]}@example.com",
            password_hash="x",
            name="Owner",
        )
        session.add(owner)
        await session.flush()
        workspace = Workspace(name="Demo", slug="demo", owner_id=owner.id)
        session.add(workspace)
        await session.flush()
        profile = TopicRadarProfile(
            workspace_id=workspace.id,
            name="法国 · 电动吸奶器 Tire-Lait 档案",
            target_locale="fr-FR",
            country_code="FR",
            category_line="mother_baby",
            sub_category="吸奶器",
            product_name="Tire-Lait Électrique",
            audience=["MamanAllaitante", "Jeunes parents"],
            pain_points=["tirage trop lent", "douleur pendant l'allaitement"],
            scenarios=["retour au travail", "tétée de nuit"],
            selling_points=["silencieux", "sans plastique"],
            product_attributes=["Double pompage"],
        )
        session.add(profile)
        await session.commit()
        yield session, workspace, profile
    await engine.dispose()


def _exa_results() -> list[dict[str, object]]:
    return [
        {
            "title": "Allaitement et tire-lait : le guide des mamans",
            "url": "https://www.magicmaman.fr/guide-allaitement",
            "highlights": [
                "Les mères utilisent souvent #MamanAllaitante pour partager "
                "leur expérience de l'allaitement au quotidien.",
                "#TireLait Électrique : silence et confort pendant la tétée de nuit.",
            ],
        },
        {
            "title": "Forum LLL France - tirer son lait au travail",
            "url": "https://forum.lllfrance.org/t/tirer-son-lait",
            "highlights": [
                "Discussion #MamanAllaitante et #AllaitementAuTravail : le tire-lait "
                "électrique change la routine.",
            ],
        },
        {
            "title": "Recette de gâteau au chocolat",
            "url": "https://example.com/cake",
            "highlights": ["Aucun rapport avec le sujet."],
        },
    ]


def test_build_native_query_and_cost_parsing() -> None:
    profile = TopicRadarProfile(
        workspace_id=uuid.uuid4(),
        name="FR",
        target_locale="fr-FR",
        country_code="FR",
        category_line="mother_baby",
        sub_category="吸奶器",
        product_name="Tire-Lait Électrique",
        audience=["MamanAllaitante", "中文词"],
        pain_points=["tirage trop lent"],
        scenarios=["retour au travail"],
        selling_points=["silencieux"],
    )
    query = build_exa_native_query(profile)
    assert "Tire-Lait Électrique" in query
    assert "MamanAllaitante" in query
    assert "forum avis témoignage" in query
    assert "吸奶器" not in query
    assert "中文词" not in query
    assert parse_exa_cost_usd({"costDollars": {"total": 0.021}}) == 0.021
    assert parse_exa_cost_usd({"costDollars": 0.004}) == 0.004
    assert parse_exa_cost_usd({}) == 0.0


def test_extract_exa_candidates_hashtags_phrases_and_evidence() -> None:
    profile = TopicRadarProfile(
        workspace_id=uuid.uuid4(),
        name="FR",
        target_locale="fr-FR",
        country_code="FR",
        category_line="mother_baby",
        sub_category="吸奶器",
        product_name="Tire-Lait Électrique",
        audience=["MamanAllaitante", "Jeunes parents"],
        pain_points=["tirage trop lent"],
        scenarios=["retour au travail"],
        selling_points=["silencieux"],
        product_attributes=["Double pompage"],
    )
    candidates, sources = extract_exa_candidates(_exa_results(), profile, max_candidates=20)
    assert len(sources) == 3
    by_keyword = {c["keyword"]: c for c in candidates}
    assert "#MamanAllaitante" in by_keyword
    hashtag = by_keyword["#MamanAllaitante"]
    assert hashtag["kind"] == "hashtag"
    assert hashtag["occurrences"] == 2
    assert hashtag["evidence"][0]["domain"] == "magicmaman.fr"
    assert hashtag["evidence"][0]["url"].startswith("https://www.magicmaman.fr/")
    assert hashtag["evidence"][0]["snippet"]
    assert "tire-lait" in " ".join(by_keyword).lower() or any(
        "tire" in keyword.lower() for keyword in by_keyword
    )
    assert all("cake" not in str(source["url"]) for source in sources[:2])


@pytest.mark.asyncio
async def test_expand_profile_offline_and_missing_key_are_honest(
    db_bundle: tuple[AsyncSession, Workspace, TopicRadarProfile],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace, profile = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "offline")
    with pytest.raises(ExaExpandUnavailableError) as exc_info:
        await expand_profile_with_exa(session, workspace, profile)
    assert exc_info.value.code == "exa_expand_unavailable"
    assert str(exc_info.value) == "当前离线模式未启用实网语义拓词"

    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.delenv("EXA_API_KEY", raising=False)
    with pytest.raises(ExaExpandUnavailableError) as exc_info2:
        await expand_profile_with_exa(session, workspace, profile)
    assert str(exc_info2.value) == "当前离线模式未启用实网语义拓词"


@pytest.mark.asyncio
async def test_expand_profile_exa_search_records_usage_and_extracts_native_terms(
    db_bundle: tuple[AsyncSession, Workspace, TopicRadarProfile],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace, profile = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setenv("EXA_API_KEY", "test-exa-key")
    monkeypatch.setattr(singleton, "exa_daily_call_limit", 100)

    captured: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/search"
        assert request.headers["x-api-key"] == "test-exa-key"
        body = json.loads(request.content)
        captured.append(body)
        return httpx.Response(
            200,
            json={"results": _exa_results(), "costDollars": {"total": 0.03}},
        )

    with override_live_http_transport(httpx.MockTransport(handler)):
        outcome = await expand_profile_with_exa(
            session,
            workspace,
            profile,
            num_results=3,
        )

    assert captured[0]["numResults"] == 3
    assert captured[0]["contents"] == {"highlights": True}
    assert "Tire-Lait" in str(captured[0]["query"])
    assert outcome.results_count == 3
    assert outcome.cost_usd == 0.03
    assert outcome.num_results_requested == 3
    assert any(c["keyword"] == "#MamanAllaitante" for c in outcome.candidates)
    assert any(source["domain"] == "forum.lllfrance.org" for source in outcome.sources)

    rows = (await session.execute(select(TrendProviderUsageLedger))).scalars().all()
    assert len(rows) == 1
    assert rows[0].provider == PROVIDER_EXA
    assert rows[0].operation == "exa_expand"
    assert rows[0].cost_usd == 0.03
    assert rows[0].succeeded is True


@pytest.mark.asyncio
async def test_expand_profile_quota_cutoff_blocks_before_http(
    db_bundle: tuple[AsyncSession, Workspace, TopicRadarProfile],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace, profile = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setenv("EXA_API_KEY", "test-exa-key")
    monkeypatch.setattr(singleton, "exa_daily_call_limit", 1)
    http_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal http_calls
        http_calls += 1
        return httpx.Response(200, json={"results": []})

    with live_ledger_context(session, workspace.id):
        await record_provider_usage(
            provider=PROVIDER_EXA,
            operation="seed",
            endpoint="/search",
            http_status=200,
            succeeded=True,
            cost_usd=0.0,
        )
        with (
            override_live_http_transport(httpx.MockTransport(handler)),
            pytest.raises(ProviderQuotaExceededError),
        ):
            await expand_profile_with_exa(session, workspace, profile, num_results=3)
    assert http_calls == 0


@pytest.mark.asyncio
async def test_expand_profile_auto_collect_submits_selected_keywords(
    db_bundle: tuple[AsyncSession, Workspace, TopicRadarProfile],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session, workspace, profile = db_bundle
    singleton = get_settings()
    monkeypatch.setattr(singleton, "collection_network_mode", "restricted")
    monkeypatch.setattr(singleton, "topic_radar_provider", "offline")
    monkeypatch.setenv("EXA_API_KEY", "test-exa-key")

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"results": _exa_results(), "costDollars": 0.01},
        )

    calls: list[dict[str, object]] = []

    async def fake_submit(
        _session: AsyncSession,
        _workspace: Workspace,
        *,
        keywords: list[str],
        platforms: list[str],
        locale: str | None = None,
        country_code: str | None = None,
        category_line: str = "mother_baby",
        word_type: str = "product",
        profile_id: uuid.UUID | None = None,
        top_n: int = 20,
        max_results: int = 8,
        **_kwargs: object,
    ) -> object:
        calls.append(
            {
                "keywords": keywords,
                "platforms": platforms,
                "locale": locale,
                "country_code": country_code,
                "profile_id": profile_id,
                "top_n": top_n,
                "max_results": max_results,
            }
        )
        from data_intelligence_hub.services.topic_radar_service import (
            SubmissionOutcome,
            UpsertStats,
        )

        return SubmissionOutcome(
            runs=(),
            stats=UpsertStats(created=len(keywords)),
            retention_archived=0,
            top_n=top_n,
            themes_submitted=None,
        )

    from data_intelligence_hub.services import topic_radar_service

    monkeypatch.setattr(topic_radar_service, "submit_keyword_batch", fake_submit)

    with override_live_http_transport(httpx.MockTransport(handler)):
        outcome = await expand_profile_with_exa(
            session,
            workspace,
            profile,
            num_results=2,
            auto_collect=True,
            selected_keywords=["#MamanAllaitante", "#TireLait"],
            platforms=["instagram", "tiktok"],
            top_n=5,
            max_results=4,
        )

    assert outcome.submitted_keywords == ["#MamanAllaitante", "#TireLait"]
    assert outcome.submission is not None
    assert calls == [
        {
            "keywords": ["#MamanAllaitante", "#TireLait"],
            "platforms": ["instagram", "tiktok"],
            "locale": "fr-FR",
            "country_code": "FR",
            "profile_id": profile.id,
            "top_n": 5,
            "max_results": 4,
        }
    ]
