"""一键生成欧洲多语种话题雷达演示档案与初始采集数据。

用法（在 apps/api 目录）：
    uv run python -m data_intelligence_hub.scripts.seed_topic_radar
    uv run python -m data_intelligence_hub.scripts.seed_topic_radar --no-collect

默认在 COLLECTION_NETWORK_MODE=offline 下也能完成采集：
三个平台采集器按确定性离线夹具产出 RawRecord 并聚合为监测清单。
"""

from __future__ import annotations

import argparse
import asyncio
import json
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from data_intelligence_hub.core.database import async_session_factory
from data_intelligence_hub.core.security import hash_password
from data_intelligence_hub.models.project import Project
from data_intelligence_hub.models.topic_radar import TopicRadarProfile
from data_intelligence_hub.models.user import User
from data_intelligence_hub.models.workspace import Workspace, WorkspaceMember
from data_intelligence_hub.repositories.workspaces import (
    DEMO_WORKSPACE_SLUG,
    get_demo_workspace,
)
from data_intelligence_hub.services.topic_radar_service import (
    TopicItemFilters,
    batch_update_status,
    create_profile,
    generate_exploration_themes,
    list_items,
    list_profiles,
    submit_profile_exploration,
)

DEMO_PROFILES: tuple[dict[str, Any], ...] = (
    {
        "name": "德国 · Haarpflege Pflegeserie",
        "target_locale": "DE-de",
        "category_line": "beauty",
        "product_name": "Haarpflege Serum",
        "audience": ["Frauen über 30", "Berufstätige"],
        "pain_points": ["trockene Kopfhaut", "splissiges Haar"],
        "scenarios": ["Morgenroutine", "nach dem Sport"],
        "selling_points": ["vegan", "ohne Silikone"],
    },
    {
        "name": "法国 · Soin Visage Naturel",
        "target_locale": "FR-fr",
        "category_line": "beauty",
        "product_name": "Sérum Visage Éclat",
        "audience": ["peaux sensibles", "femmes actives"],
        "pain_points": ["peau sèche", "taches brunes"],
        "scenarios": ["routine du soir", "voyage"],
        "selling_points": ["naturel", "sans paraben"],
    },
    {
        "name": "西班牙 · Cuidado Capilar Rizado",
        "target_locale": "ES-es",
        "category_line": "beauty",
        "product_name": "Mascarilla Capilar",
        "audience": ["mujeres con rizos", "jóvenes"],
        "pain_points": ["cabello seco", "encrespamiento"],
        "scenarios": ["ducha diaria", "playa"],
        "selling_points": ["sin sulfatos", "vegano"],
    },
)

DEMO_PLATFORMS = ["instagram", "youtube", "tiktok"]


async def _ensure_demo_workspace(session: AsyncSession) -> Workspace:
    workspace = await get_demo_workspace(session)
    if workspace is not None:
        return workspace
    owner = User(
        email="topic-radar-demo@example.com",
        password_hash=hash_password("DemoPass123!"),
        name="Topic Radar Demo",
        status="active",
    )
    session.add(owner)
    await session.flush()
    workspace = Workspace(
        name="Data Intelligence Demo",
        slug=DEMO_WORKSPACE_SLUG,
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
    await session.refresh(workspace)
    return workspace


async def _ensure_project(session: AsyncSession, workspace: Workspace) -> Project:
    result = await session.execute(
        select(Project)
        .where(Project.workspace_id == workspace.id)
        .order_by(Project.created_at.asc())
        .limit(1)
    )
    project = result.scalar_one_or_none()
    if project is not None:
        return project
    project = Project(
        workspace_id=workspace.id,
        name="欧洲话题雷达",
        description="Europe multilingual topic radar collections",
        domain="social",
        status="active",
        owner_id=workspace.owner_id,
    )
    session.add(project)
    await session.commit()
    await session.refresh(project)
    return project


async def _ensure_profile(
    session: AsyncSession,
    workspace: Workspace,
    data: dict[str, Any],
) -> TopicRadarProfile:
    existing = await list_profiles(session, workspace.id)
    for profile in existing:
        if profile.name == data["name"]:
            return profile
    return await create_profile(
        session,
        workspace,
        name=data["name"],
        target_locale=data["target_locale"],
        category_line=data["category_line"],
        product_name=data["product_name"],
        audience=list(data["audience"]),
        pain_points=list(data["pain_points"]),
        scenarios=list(data["scenarios"]),
        selling_points=list(data["selling_points"]),
    )


async def seed_topic_radar(*, collect: bool = True) -> dict[str, Any]:
    summary: dict[str, Any] = {"profiles": [], "runs": 0, "items_created": 0}
    async with async_session_factory() as session:
        workspace = await _ensure_demo_workspace(session)
        project = await _ensure_project(session, workspace)
        for data in DEMO_PROFILES:
            profile = await _ensure_profile(session, workspace, data)
            profile_entry: dict[str, Any] = {
                "id": str(profile.id),
                "name": profile.name,
                "locale": profile.target_locale,
                "category_line": profile.category_line,
                "themes_available": len(generate_exploration_themes(profile)),
            }
            if collect:
                themes = generate_exploration_themes(profile)
                selected = [
                    (theme["keyword"], theme["word_type"]) for theme in themes[:2]
                ]
                outcome = await submit_profile_exploration(
                    session,
                    workspace,
                    profile_id=profile.id,
                    platforms=list(DEMO_PLATFORMS),
                    themes=selected,
                    top_n=20,
                    auto_update_enabled=True,
                    max_results=8,
                )
                summary["runs"] += len(outcome.runs)
                summary["items_created"] += outcome.stats.created
                profile_entry["submitted_themes"] = len(selected)
                profile_entry["runs"] = len(outcome.runs)
                profile_entry["items_created"] = outcome.stats.created
                profile_entry["items_updated"] = outcome.stats.updated
                profile_entry["items_merged"] = outcome.stats.merged
                candidates, _ = await list_items(
                    session,
                    workspace.id,
                    TopicItemFilters(
                        locale=profile.target_locale,
                        status="candidate",
                        sort="heat_desc",
                        limit=3,
                    ),
                )
                if candidates:
                    await batch_update_status(
                        session,
                        workspace.id,
                        [item.id for item in candidates],
                        "monitored",
                    )
                    profile_entry["monitored_seeded"] = len(candidates)
            summary["profiles"].append(profile_entry)
        summary["workspace_id"] = str(workspace.id)
        summary["project_id"] = str(project.id)
        summary["collection_network_mode"] = "offline-compatible"
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Seed Europe multilingual topic radar demo profiles."
    )
    parser.add_argument(
        "--no-collect",
        action="store_true",
        help="Only create demo profiles; skip initial offline collection.",
    )
    args = parser.parse_args()
    result = asyncio.run(seed_topic_radar(collect=not args.no_collect))
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
