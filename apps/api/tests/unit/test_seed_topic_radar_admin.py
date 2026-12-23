"""seed_topic_radar 账号参数化回归测试。

覆盖任务一的硬性要求：
1. SEED_DEMO_EMAIL / SEED_DEMO_PASSWORD 注入后，种子管理员的 bcrypt 哈希必须匹配该密码；
2. SEED_FORCE_RESET_PASSWORD=true 时，既有 demo 管理员密码被重置为新密码；
3. --admin-only 只建工作区与管理员，不写任何 TopicRadarItem / 简报 / 草稿。
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from typing import Any

import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from data_intelligence_hub.core import database as database_module
from data_intelligence_hub.core.security import verify_password
from data_intelligence_hub.models import Base
from data_intelligence_hub.models.topic_radar import TopicRadarItem, TopicRadarProfile
from data_intelligence_hub.models.trend_workbench import (
    TrendContentBrief,
    TrendIdentityDraft,
)
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace
from data_intelligence_hub.scripts import seed_topic_radar as seed_module
from data_intelligence_hub.scripts.seed_topic_radar import seed_topic_radar


@pytest_asyncio.fixture()
async def seeded_env(
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncGenerator[dict[str, Any], None]:
    """隔离设置 + 内存库，并把 seed 脚本读到的 session 工厂指到内存库。"""
    monkeypatch.setenv("JWT_SECRET", "test-seed-jwt-secret-0123456789abcdef")
    monkeypatch.setenv("DATABASE_URL", "sqlite+aiosqlite://")
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(database_module, "engine", engine, raising=True)
    monkeypatch.setattr(
        database_module, "async_session_factory", session_factory, raising=True
    )
    # seed 脚本用 from ... import 拿到旧工厂引用；同时替换脚本模块内绑定。
    monkeypatch.setattr(seed_module, "async_session_factory", session_factory, raising=True)
    yield {"session_factory": session_factory, "engine": engine}


@pytest.mark.asyncio
async def test_admin_only_seeds_custom_email_and_password(
    seeded_env: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SEED_DEMO_EMAIL", "Trend-Admin@Example.com")
    monkeypatch.setenv("SEED_DEMO_PASSWORD", "ProdStrong!Pass-42")
    monkeypatch.setenv("SEED_FORCE_RESET_PASSWORD", "true")

    summary = await seed_topic_radar(collect=False, admin_only=True)
    assert summary["admin_only"] is True

    session_factory = seeded_env["session_factory"]
    async with session_factory() as session:
        user = (
            (
                await session.execute(
                    select(User).where(User.email == "trend-admin@example.com")
                )
            )
            .scalars()
            .one()
        )
        assert verify_password("ProdStrong!Pass-42", user.password_hash)
        workspace = (
            await session.execute(
                select(Workspace).where(Workspace.slug == "data-achieve-demo")
            )
        ).scalar_one()
        assert workspace.owner_id == user.id

        assert (await session.scalar(select(func.count()).select_from(TopicRadarItem))) == 0
        assert (await session.scalar(select(func.count()).select_from(TopicRadarProfile))) == 0
        assert (await session.scalar(select(func.count()).select_from(TrendContentBrief))) == 0
        assert (await session.scalar(select(func.count()).select_from(TrendIdentityDraft))) == 0


@pytest.mark.asyncio
async def test_force_reset_password_rotates_existing_admin(
    seeded_env: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SEED_DEMO_PASSWORD", "OldWeak!Pass-11")
    await seed_topic_radar(collect=False, admin_only=True)

    monkeypatch.setenv("SEED_DEMO_PASSWORD", "NewStrong!Pass-77")
    monkeypatch.setenv("SEED_FORCE_RESET_PASSWORD", "true")
    await seed_topic_radar(collect=False, admin_only=True)

    session_factory = seeded_env["session_factory"]
    async with session_factory() as session:
        user = (
            (
                await session.execute(
                    select(User).where(
                        User.email == "topic-radar-demo@example.com"
                    )
                )
            )
            .scalars()
            .one()
        )
        assert verify_password("NewStrong!Pass-77", user.password_hash)
        assert not verify_password("OldWeak!Pass-11", user.password_hash)
