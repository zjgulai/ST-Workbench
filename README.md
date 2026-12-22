---
name: data-intelligence-hub-readme
description: ST-Workbench（Data Intelligence Hub）项目入口文档，介绍业务价值、核心能力、欧洲多语种话题雷达模块、快速上手和文档导航。
---

# Data Intelligence Hub（ST-Workbench）

把多平台数据采集、治理与洞察收敛成一条可追溯的流水线，并内置欧洲多语种社媒话题雷达。

Data Intelligence Hub 通过统一 API、平台 Skill 和共享 MCP Runtime 调用采集能力，
将结果落为 `RawRecord`，再以项目、任务、运行记录和数据集四层管理起来，
最终接到 ABI 看板与业务洞察工作台。

## 业务价值

- **一处接入，覆盖多平台**：不必为每个平台单独对接 SDK、维护登录态或处理配额，
  在能力目录里按平台、数据类型和 Provider 选能力即可发起采集。
- **结果可追溯、可复用**：每次运行都留下运行状态、成本、证据等级与原始记录，
  数据能回溯到来源，也能沉淀成数据集版本反复使用，而不是一次性抓取的 JSON。
- **直接服务业务决策**：采集结果接入 `/abi` 与 `/insight`，支撑选品、竞品追踪、
  内容趋势和达人分析；采集与消费之间的路径是连通的。
- **在可控边界内运行**：生产严格鉴权、工作区隔离、删除与导出留审计，
  本地采集默认不外访，避免采集动作越过授权边界。

## 核心能力

**采集能力层** — 平台 Skill 描述能力边界，collector 抽象层统一承接第三方
Provider 调用，共享 MCP Runtime 让 Agent 能直接调用采集工具。新平台按固定
注册步骤接入；业务路由和 Agent 不得绕过 collector 直接调用 Provider API。

**调度与运行层** — 项目 → 任务 → 运行记录三层结构。支持手动运行、一次性
quick-collect 与常驻调度；运行详情逐层展示步骤、成本、证据等级与原始结果。

**数据资产层** — 采集结果统一落为 `RawRecord`；数据集版本、导出预览与原始记录
浏览构成可复用的资产面。ABI 看板提供查询、上传与导出入口。

**洞察与集成层** — `/insight` 洞察工作台与 TikTok 爆款选题报告查看器；
MCP over HTTP（Bearer Token）把采集能力开放给外部 Agent；API 合同稳定可依赖。

**欧洲多语种话题雷达（Topic Radar）** — 面向 Instagram / YouTube / TikTok 的
原生语言关键词与话题挖掘监测模块。支持产品档案、探索主题、关键词批量直录、
监测清单与状态流转、增量刷新、每日自动更新调度，以及跟随当前筛选条件的
CSV / JSON 导出；一期不做机器翻译，直接校验并保留德/法/西/意/荷/英原生词条。

## 能力规模与实时口径

平台、能力视图、唯一 endpoint、可执行工具与 MCP 工具的实时数量，以
`GET /api/platform-packages`、`GET /api/tool-catalog`、`GET /api/health`
及 `GET /api/platform-packages/providers/status` 的返回为准。

生产地址、部署状态、数据库 schema 与容器等易变事实统一维护在
[生产环境基线](docs/【运维手册】生产环境基线.md)，本页不复述 revision、
容器或分支状态，避免入口文档随每次发版过期。

## 典型工作流

```text
/connect  配置平台凭证与登录态
  → /projects  建项目
  → /tools  选采集能力
  → /tasks  建任务并运行
  → /runs  看状态、证据等级与原始记录
  → /assets  沉淀数据集版本并导出
  → /abi  /insight  消费数据、形成洞察
```

## 欧洲多语种话题雷达（Topic Radar）

控制台入口：<http://localhost:3001/topic-radar>（「连接器 → 欧洲话题雷达」），
后端接口位于 `/api/topic-radar/*`。

- **数据链路**：新增 `instagram_topic_search` / `youtube_topic_search` /
  `tiktok_topic_search` 三个离线确定性 collector，统一经 collector 抽象层落
  `Source → CollectionTask → TaskRun → RawRecord`，再由服务层聚合去重为
  `topic_radar_items`。
- **多语种去重**：`normalized_key` 采用 Unicode NFC、去首尾空白与前导 `#`、
  合并内部空白后 `lower()`（不用 casefold，保留 `ß`）；变音字符完整保留；
  同一 `(workspace, platform, locale, normalized_key)` 只保留一条。
- **热度口径**：平台主/辅声量按对数归一后以 `0.7 / 0.3` 加权为 `0–100`
  `heat_score`；条目响应与导出同时携带 `raw_metrics` 与 `top_n`。
- **筛选一致的导出**：前端导出的查询参数严格继承当前筛选条件，未显式指定
  `status` 时后端不再隐式附加 `monitored`，导出结果与页面清单口径一致。
- **重提回写**：同一词条再次提交时会同步更新 `top_n` 与
  `auto_update_enabled` / `next_scheduled_at` 配置。

### 本地体验

```bash
# 迁移 +（可选）写入德/法/西演示档案并执行初始离线采集
cd apps/api
uv run alembic upgrade head
uv run python -m data_intelligence_hub.scripts.seed_topic_radar

# 仓库根目录等价命令
./scripts/seed-topic-radar.sh
```

启动后端与控制台后访问 <http://localhost:3001/topic-radar>。
详细统计口径、验收 API 与离线安全边界见
[欧洲多语种话题雷达工作流](docs/workflows/workflow-europe-topic-radar.md)。

## 系统组成

```text
Browser
  → shared ai_video_nginx / TLS
  → data_achieve_scrapy_edge
  → data_achieve_scrapy_console 或 data_achieve_scrapy_api
  → data_achieve_scrapy_db
```

主要代码目录：

```text
apps/api/                       FastAPI API、采集器、调度器、Skill/MCP Runtime
apps/scraper-console/           Next.js 采集管理台，生产公网主界面
apps/web/                       保留的洞察应用，生产仅内部运行
configs/deploy/scrapy/          当前生产 Docker Compose 与 edge Nginx
configs/bridges/                SpiderFoot、MediaCrawler 等桥接服务
docs/                           API、架构、运维和采集文档
opendesign/design-systems/      前端设计系统
```

## 本地开发

### 外访安全默认值

本地采集默认 `COLLECTION_NETWORK_MODE=offline`，不发送真实采集请求。
快速采集保持一次性手动任务。扫描器、未受控浏览器和 sidecar 不允许直接执行。

如需受控 HTTP，必须由维护者配置精确域名、有效期和请求预算；请求参数不能授予权限。
参见 [采集外访安全边界](docs/standards/collection-outbound-safety.md)。
生产环境是否启用该策略，以部署配置与生产环境基线为准。

### 后端

```bash
cd apps/api
uv sync
uv run alembic upgrade head
uv run uvicorn data_intelligence_hub.main:app --reload --port 8000
```

### 采集管理台

```bash
pnpm install --frozen-lockfile
pnpm --dir apps/scraper-console dev
```

本地访问：<http://localhost:3001>。

### 部署必读

`apps/web` 的中间件会校验 `JWT_SECRET`；生产 Compose 要求
`SCRAPY_JWT_SECRET` 并映射到 web / console 的 `JWT_SECRET`。
缺少该变量时鉴权 fail-closed，发布前务必确认环境变量已配置。

## 质量检查

```bash
# 后端
cd apps/api
uv run ruff check .
uv run mypy src
uv run pytest
uv run alembic heads

# Console
pnpm --dir apps/scraper-console test
pnpm --dir apps/scraper-console exec tsc --noEmit
pnpm --dir apps/scraper-console lint
pnpm --dir apps/scraper-console build

# 生产 Compose 配置
docker compose \
  -f configs/deploy/scrapy/docker-compose.yml \
  --env-file /path/to/.env.production \
  config --quiet
```

完整测试套件可能包含依赖历史夹具或专用 PostgreSQL 环境的测试。发布时必须记录新增范围的测试结果和已知基线失败，不得将基线失败误报为本次回归。

## 新增采集能力

新增 endpoint 至少需要同步以下位置：

1. `apps/api/src/data_intelligence_hub/collectors/`：实现 collector。
2. `apps/api/src/data_intelligence_hub/collectors/registry.py`：注册 collector。
3. `apps/api/src/data_intelligence_hub/api/routes/collectors.py`：添加 catalog 定义。
4. `apps/api/src/data_intelligence_hub/api/routes/quick_collect.py`：添加 quick-collect 映射和默认参数。
5. `apps/api/src/data_intelligence_hub/services/collector_catalog.py`：添加配置校验。
6. `apps/scraper-console/`：仅在需要新平台展示或特殊参数表单时修改。
7. 测试、平台包锁文件和相关 Playbook：按变更范围同步。

所有第三方 Provider 调用必须经过 collector 抽象层，业务路由和 Agent 不得绕过 collector 直接调用 Provider API。

## 部署

日常发布、迁移、demo seed、共享网关 reload 和回滚按 [发布与回滚清单](docs/workflows/workflow-release-rollback-stable.md) 执行。

全量销毁重建按 [scrapy.luteos.com 全量重建](docs/workflows/【运维手册】scrapy-luteos全量重建.md) 执行。

生产安装说明见 [腾讯云生产部署](docs/deployment-new-server.md)。

## 文档导航

| 文档 | 用途 |
|---|---|
| [生产环境基线](docs/【运维手册】生产环境基线.md) | 当前域名、主机、容器、网络、数据卷和能力口径 |
| [API 合同](docs/api/api-contract-data-intelligence-hub-stable.md) | API 路径、认证与请求响应合同 |
| [技术架构](docs/architecture/architecture-data-intelligence-hub-stable.md) | 系统边界、运行拓扑和数据流 |
| [平台采集手册](docs/workflows/workflow-platform-collection-playbook-stable.md) | 采集能力、参数和调用方式 |
| [欧洲多语种话题雷达](docs/workflows/workflow-europe-topic-radar.md) | Topic Radar 启动、种子数据、统计口径与验收 API |
| [发布与回滚](docs/workflows/workflow-release-rollback-stable.md) | 日常生产发布和故障回滚 |
| [本地开发](docs/workflows/workflow-development-setup-stable.md) | 开发环境搭建 |
| [设计系统](opendesign/design-systems/data-intelligence-product/DESIGN.md) | Console 视觉和交互规范 |
