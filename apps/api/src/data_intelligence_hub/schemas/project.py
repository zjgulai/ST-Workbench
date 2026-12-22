from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

# 业务域闭集。前端 `/domain/[domain]` 有 7 个域，这里必须同源，
# 否则「Agent 生态 / 平台采集 / 合规边界」三个域建项目会被 422 拒绝，
# 域页永远只有空壳。`mixed` 是跨域项目的兜底值。
#
# Project.domain 列是 String(30)，没有 DB CHECK，扩取值不需要迁移。
ProjectDomain = Literal[
    "osint",
    "ecommerce",
    "social",
    "competitor",
    "agent",
    "platform",
    "governance",
    "mixed",
]
ProjectStatus = Literal["active", "archived"]


class ProjectCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    domain: ProjectDomain


class ProjectUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=5000)
    domain: ProjectDomain | None = None
    status: ProjectStatus | None = None

    # 这些列在库里是 NOT NULL。省略字段表示「不改」（default=None 不会进
    # exclude_unset 的 dump），但显式传 null 会被 setattr 写成 NULL 触发 500。
    # 在边界把显式 null 拒成 422。description 可空，不在此列。
    @field_validator("name", "domain", "status")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("must not be null")
        return value


class ProjectResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    workspace_id: uuid.UUID
    name: str
    description: str | None
    domain: str
    status: str
    owner_id: uuid.UUID
    created_at: datetime
    updated_at: datetime
