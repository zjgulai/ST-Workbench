---
name: adr-010-extract-social-trend-workbench
description: 裁决在 ST-Workbench 平行抽离独立业务工作台 apps/trend-workbench（起势 · 内容趋势观星台，端口 3002）的职责边界、零耦合共享策略、后端底座复用原则，以及证据边界五态显式化与 voc_pipeline / insight_pipeline 薄聚合 API 扩展契约。
status: accepted
updated: 2026-12-26
scope: apps/trend-workbench, apps/scraper-console, apps/api, voc_pipeline, insight_pipeline
---

# ADR-010：平行抽离社媒趋势与内容策源工作台（apps/trend-workbench）

- **状态**：accepted
- **日期**：2026-12-23
- **编号说明**：`docs/architecture/decisions/` 已占用 `ADR-001`–`ADR-008`，`docs/tickets/NB-2026-11-02-next-batch.md` 预占 `ADR-009`（两前端边界）；本文按 `docs/adr/` 新建首个顺序编号 ADR 记为 `ADR-010`。
- **关联文档**：
  - [新工作台设计系统契约](../design/DESIGN-social-trend-workbench.md)
  - [ADR-007：下一批基线（鉴权、事务与目录执行边界）](../architecture/decisions/ADR-007-baseline-auth-and-transaction.md)
  - [洞察报告接入设计（/insight/new）](../design/insight-new-integration.md)
  - [Data Intelligence Hub Agent 工程协作指南](../../AGENTS.md)

---

## 1. 背景与约束

### 1.1 仓库现状盘点结论（2026-12-22 实测）

1. **Monorepo 与前端基线**
   - 根目录 `package.json` 使用 `pnpm@9.15.4`；`pnpm-workspace.yaml` 当前仅声明 `apps/web` 与 `apps/scraper-console`。
   - 现有三个应用：
     - `apps/api`：FastAPI 后端（端口 `8000`），`main.py` 挂载 46 处 `include_router`，共 43 个路由模块、约 250+ 端点；截至 Phase 2 投产最新 Alembic 迁移为 `202612230075_phase2_live_quota_ledger_and_provenance`（基于 `202612220074` 的单 head，历史共 75 个迁移）。
     - `apps/web`：Next.js `^15.0.0` + React `^19.0.0` + Tailwind v4 + **Vitest `^2.1.0`**，端口 `3000`，生产挂 `/insight`（有 `NEXT_PUBLIC_MOCK_API` 开关）。
     - `apps/scraper-console`：Next.js `16.3.0`（App Router，`output: "standalone"`）+ React `19.2.8` + TypeScript `^5` + Tailwind CSS `^4`（`@tailwindcss/postcss`）+ `@tanstack/react-query ^5.101.4` + `zod ^4.4.3` + `lucide-react ^1.31.0`，端口 `3001`；**单测为 `node --test "src/**/*.test.ts"`**，E2E 为 `@playwright/test 1.60.0`（无 Vitest）。
   - **鉴权与 Cookie 真实协议**：
     - 后端 `core/config.py` 定义 `jwt_algorithm = "HS256"`、`jwt_expires_minutes = 1440`、`auth_cookie_name = "access_token"`、`auth_cookie_secure`。
     - `core/security.py` 签发 payload 为 `{"sub": str(user_id), "exp": ..., "type": "access"}`；`api/routes/auth.py` 写 `HttpOnly; SameSite=lax; Path=/` 的 `access_token` Cookie；`api/deps.py` 定义工作区切换 Cookie `active_workspace`（`WORKSPACE_COOKIE_NAME`）。
     - `apps/scraper-console/src/middleware.ts` 与 `lib/jwt.ts` 使用 Edge 原生 Web Crypto（`crypto.subtle`）校验 `access_token` 的 HS256 签名、`exp` 与 `type`，读取环境变量 `JWT_SECRET`，**缺失密钥时 fail closed**；未通过重定向 `/login?next=...` 并清除失效 Cookie；已通过访问 `/login` 重定向 `/dashboard`（`apps/scraper-console` 行为；新工作台不使用 `/dashboard`）。
     - `core/config.py` 默认 `cors_origins = ["http://localhost:3000", "http://localhost:3001", "http://127.0.0.1:3001"]`，**不含 3002**。
2. **存量管线真实成熟度（均为离线/冻结脚本，未接入 `apps/api` 运行时）**
   - `voc_pipeline/`：独立 Python 标准库 CLI 包（`python3 -m voc.cli`），与 `apps/api` 无运行时 import；`spec/voc-method-spec.json` 定义 11 道门禁（G0–G10）、14 个技能、6 级计数链（`raw_object → occurrence → canonical_record → frame_membership → annotation → metric_row`）、6 级证据评级与 12 条禁止结论（FC-01..FC-12）。`artifacts/run-20261029-v2/` 为冻结产物：430 raw_objects / 423 canonical_records / 432 frame_memberships（`reddit` 248 + `tiktok_shop` 175）；`g7_status="BLOCKED"`、`metric_rows=[]`（零正式指标行，未完成双编码员校准）；`delivery-manifest.json` 标明 `local_only`。
   - `insight_pipeline/tiktok_viral/`：独立离线分析脚本（`run.sh` 串联 7 步纯标准库脚本，固定 `PYTHONHASHSEED=0`），输入为本地 Docker `abi_migtest`（`abitest` 库）2026-10 采样快照（288 条 deepread 母婴爆款视频、47,073 条评论，非随机样本、万圣节占比 22.2%）。输出 `mech-clusters.json`（10 机制族）、`replicability.json`（288 条可复刻性分档）、`saturation.json`（竞争饱和/红海/空白/竞品对照）、`comments.json`（评论意图与 12 条机会）。其打包成品 `tools/insight-reports/tiktok-viral-topic/2026-10-31/` 已导入数据库表 `insight_reports` / `insight_report_contents`，由 `/api/insight/*` 提供 4 个只读端点，且 `generation.available=false`（`source_not_connected`）。
   - `tools/insight-report/`：两个独立 Python 标准库报告构建器（`ir_impl/` 与 `insight_report/`），将 `voc_pipeline/artifacts/run-20261029` 转为 `report-data.json` + 单文件 `report.html`（含 fail-closed 校验、四问、七件套与 12 条反模式拦截）。
   - `opendesign/design-systems/data-intelligence-product/`：面向 `apps/web` 的暖玫瑰色设计系统（`--surface-canvas: #f7f2ed`、`--accent-1: #9b4355`、侧栏 `272px`），不直接套用于新工作台。
3. **后端采集底座与 Provider 现状**
   - `COLLECTOR_REGISTRY` 注册 90 个 collector 类；`_ENDPOINT_TO_COLLECTOR` 映射 287 个端点；`TIKHUB_ENDPOINT_MAP` 含 62 个 TikHub 端点；`COLLECTOR_CATALOG` 含 103 条定义；`outbound_policy.py` 对 90 个 collector 做严格四组划分：
     - `OFFLINE_COLLECTORS`（4）：`manual_json`、`instagram_topic_search`、`youtube_topic_search`、`tiktok_topic_search`。
     - `GUARDED_HTTP_COLLECTORS`（4）：`generic_web`、`public_feed`、`ecommerce_product_page`、`ecommerce_product_discovery`（需服务端 `COLLECTION_HTTP_GRANTS` 单域名白名单 + 非离线网络模式）。
     - `PROVIDER_API_COLLECTORS`（29）：`apify_actor`、`tikhub_social`、`github_*`、`anysearch`、`exa_*`、`hackernews_*`、`npm/pypi/crates/rubygems/go/packagist/nuget/pubdev` 等（需密钥且仅 `restricted` 网络模式放行）。
     - `UNSUPPORTED_COLLECTORS`（53）：含 `twscrape_*`、`firecrawl_*`、`jina_reader`、`mediacrawler`、`playwright_browser`、`browser_use_task`、OSINT 系列等，受控出口禁止执行（`assert_collector_allowed` 直接抛 `CollectionPolicyDenied`）。
   - **关键事实（Phase 1 基线）**：`topic_radar_service.py:_run_collection_query` 在 Phase 1 硬编码 `"provider": "offline"`，且 `topic_providers.py` 仅注册了 `OfflineTopicDataProvider`（确定性离线夹具）；**Phase 2 已在保持 90 采集器与目录锁不变的前提下新增 `tikhub` / `monid` / `live_hybrid` Provider 与动态选路（见 §7）**。
   - **官方 API 边界**：`social_api/youtube/` 与 `social_api/reddit/` 仅有 preflight / quota / fixture 契约；`DisabledYouTubeTransportFactory` 与 `AsyncPrawTransportFactory(live_client_enabled=False)` 结构性禁用 live 执行；工程纪律明确**不新增独立官方 Reddit/YouTube collector**。
   - `platform_packages/status.py` 已实现 6 态 `availability`（`verified / config-gated / degraded / empty / untested / disabled`）与 `evidence_freshness`（`fresh / stale`，TTL 14 天），证据提取自 `label=[test] <endpoint_type>` 的 quick-collect 运行。

### 1.2 业务问题

运维控制台 `apps/scraper-console` 面向工程运维与爬虫配置（平台包、quick-collect、任务/运行/原始记录、ABI 数据集、凭证）；而全球社媒负责人与内容策略师需要的是面向内容决策的业务工作台：回答「今天什么在起势、机制为何有效、受众真实痛点是什么、下周该拍什么、素人号与品牌官号怎么写、这条结论的证据边界是否足够硬」。

若把业务工作台硬塞进 `scraper-console`，会导致两类用户心智混杂，并受既有暖色视觉体系与运维导航结构掣肘；若另起一套独立后端，则会形成双数据库/双采集口径漂移，直接违背 `provider_call=false` 与单一事实源原则。

---

## 2. 决策

### D1：双前端职责边界与零耦合共享策略

新建独立 Next.js 应用 `apps/trend-workbench`（产品名：**起势 · 内容趋势观星台 / Social Trend Workbench**，默认端口 `3002`），与 `apps/scraper-console`（工程爬虫运维台，端口 `3001`）平行共存。

| 维度 | `apps/scraper-console`（端口 3001） | `apps/trend-workbench`（端口 3002） |
|---|---|---|
| 目标用户 | 平台工程 / 采集运维 / 数据工程 | 全球社媒负责人 / 内容策略师 / 品牌运营 |
| 核心任务 | 采集配置、平台包、quick-collect、项目/任务/运行/原始记录、ABI 数据集、凭证与 Provider 状态、排障 | 趋势观星（今日起势/话题雷达/爆款拆解/评论洞察）、内容策源（选题简报/多身份草稿/产品档案）、采集治理（重点监测与调度/数据源与能力边界） |
| 界面思维 | 工程参数、采集器名、RawRecord/TaskRun/Source、Provider 状态机 | 业务问题与证据判据；技术参数与原始错误收进折叠「技术诊断」 |
| 视觉体系 | `opendesign/design-systems/data-intelligence-product`（暖纸底 `#f7f2ed` + 玫瑰主色 `#9b4355` + `272px` 侧栏） | 独立 Powertools Craft v4.0 双主题精密分析台（Crisp Light + Slate Dark、Comfortable/Compact 双密度、`64px` 顶栏 5 项分段胶囊 + 二级胶囊子导航，取代早期 `240px` 侧栏），见 `docs/design/DESIGN-social-trend-workbench.md` |
| 禁止事项 | — | 不暴露爬虫脚本/Provider 密钥/API 参数编辑；不做自动外发或自动发布 |

**零耦合共享策略**：

1. **目录与构建零耦合**：`apps/trend-workbench` 为独立包（加入 `pnpm-workspace.yaml`），自带 `package.json`、`next.config.ts`、`tailwindcss` v4 配置、`src/middleware.ts`、`src/lib/jwt.ts`、`src/lib/api-client.ts` 与 `src/app/globals.css`。**禁止**通过 `../scraper-console/src/...` 相对路径或 workspace 私有包直接互相 import 业务源码/组件/样式。
2. **契约层薄复制**：JWT 验签（Web Crypto HS256）、Cookie 名（`access_token` / `active_workspace`）、API 错误信封与基础类型定义采用薄复制或以独立契约文件维护，确保任一前端升级（如 `scraper-console` 停留在 Next 16 暖色体系，`trend-workbench` 采用浅色分析台体系）互不破坏。
3. **跨应用跳转单向化**：仅在页内显式技术外链处允许通过环境变量（如 `NEXT_PUBLIC_CONSOLE_URL`）跳转至 `scraper-console` 对应排障页，反向亦不侵入其导航体系；不修改 `scraper-console` 冻结导航表 `src/lib/routes.ts`。
4. **独立运行与测试**：`trend-workbench` 独立跑在 `3002`；单测遵循与 `scraper-console` 对齐的 `node --test`（或独立声明 Vitest，Wave 2 拍板并锁定，不得依赖 `scraper-console` 的 `node_modules`），E2E 使用 Playwright 独立指向 3002。

### D2：后端复用原则（100% 沿用底座 + 薄聚合扩展契约）

后端 `apps/api` 为唯一数据与采集控制面，`trend-workbench` 100% 通过 HTTP Cookie 会话调用现有 API：

1. **100% 沿用现有 PostgreSQL 模型与迁移链**：
   - 不新建平行核心业务表取代 `topic_radar_profiles`、`topic_radar_items`、`projects`、`sources`、`collection_tasks`、`task_runs`、`raw_records`、`insight_reports`、`insight_report_contents`。
   - **禁止修改既有迁移链与并行开 head**（当前 head 为 `202612230075`，遵循 ADR-007 D1 单 head 纪律）。早期 Wave 1 零数据库迁移；Phase 2 通过单一线性迁移 `202612230075_phase2_live_quota_ledger_and_provenance` 持久化实网账本与溯源字段，不破坏既有表结构与 16 处迁移 head 守卫。
2. **100% 沿用 Collector 抽象层与 `provider_call=false`**：
   - 所有采集必须经 `BaseCollector` / `COLLECTOR_REGISTRY` / `outbound_policy` / `quick_collect` 链路；前端和聚合路由永不直接请求 TikHub/Apify/YouTube/Reddit。
   - 严守「不新增独立官方 Reddit/YouTube collector」约束。
3. **100% 复用既有可直连接口（零改造）**：
   - 鉴权与工作区：`POST /api/auth/login`、`POST /api/auth/register`、`POST /api/auth/logout`、`GET /api/auth/me`、`GET /api/workspaces`、`POST /api/workspaces/{workspace_id}/activate`、`GET/POST/DELETE /api/workspaces/current/members...`。
   - 话题雷达全套 14 个端点（`/api/topic-radar/meta`、`/profiles` CRUD、`/profiles/{id}/themes`、`/profiles/{id}/explore`、`/keywords/batch`、`/items`、`/items/export`、`/items/{id}` PATCH、`/items/status`、`/items/auto-update`、`/items/{id}/refresh`、`/scheduler/run`）。
   - 采集治理与溯源：`/api/projects`、`/api/sources`、`/api/tasks`（含 `/scheduler/overview`、`/{id}/run|pause|resume`）、`/api/runs`、`/api/raw-records`、`/api/collectors`（`/catalog`、`/docs`）、`/api/platform-packages`（含 `/providers/status`）、`/api/usage`（`/summary`、`/runs`）。
   - 归档洞察报告：`/api/insight/analysis-types`、`/api/insight/reports`、`/api/insight/reports/{report_id}`、`/api/insight/reports/{report_id}/content`。
4. **薄聚合 API 扩展契约（后续 Wave 以新路由组实现，不改已有响应字段语义）**：
   - 统一挂载于 `/api/trend-workbench/*`（或只读聚合门面），路由依赖保持 `AuthContextDep` / 生产 fail-closed，按 `context.workspace.id` 严格隔离；核心是提供跨数据源统一的**证据边界信封（EvidenceBoundaryEnvelope）**，不重算原始指标、不编造数字。

---

## 3. 证据边界显式化与桥接契约

### 3.1 数据源五态模型与离线/实网标识

所有向 `trend-workbench` 输出的面板、卡片、指标与列表项必须携带统一边界对象 `evidence_boundary`（含 `source_state`、`provenance_mode` 与样本量 `n / min_n`）：

```json
{
  "source_state": "live | pending_quota | limited | broken | not_built",
  "provenance_mode": "live | offline_fixture | snapshot_archive",
  "sample": {
    "n": 288,
    "min_n": 30,
    "sample_status": "sufficient | insufficient | unmeasured",
    "basis": "2026-10 abi_migtest 392 hashtag × 43 天 top20 采样（288 条非随机）"
  },
  "freshness": {
    "observed_at": "2026-10-28T00:00:00Z",
    "ttl_days": 14,
    "is_stale": true
  },
  "limitations": ["非随机样本", "含万圣节节点偏差 22.2%", "source_status=snapshot_only"]
}
```

**后端既有状态到五态的确定性映射**（以 `platform_packages/status.py` + `outbound_policy.py` + `topic_radar` / `social_api` 现状为单一事实源）：

| 五态值 | UI 中文标签 | 后端依据（真实代码） | 典型场景 |
|---|---|---|---|
| `live` | 实网可用 | `availability == "verified"` 且 `evidence_freshness == "fresh"`，且 `outbound_policy` 允许执行（非 `unsupported`） | TikHub/Apify 近期 `[test] <endpoint_type>` 实测成功且未超 14 天 TTL |
| `pending_quota` | 配额/凭据待补 | `availability == "config-gated"`（缺 `GROUP_REQUIREMENTS` 凭据）；或 `social_api` 配额/预检阻塞；或 `http_grant` 未配 | 缺 `TIKHUB_API_KEY` / `APIFY_API_TOKEN`；YouTube/Reddit 官方配额或 OAuth 预检阻塞 |
| `limited` | 受限样本 / 离线夹具 | `provenance_mode ∈ {"offline_fixture", "snapshot_archive"}`；或 `availability ∈ {"empty", "degraded"}` 且已有本地快照/夹具记录；或 `freshness.is_stale == true`；或 `sample_status == "insufficient"` | `topic_radar` 硬编码 `provider="offline"`；`voc_pipeline` 快照（`g7_status=BLOCKED`）；`insight_pipeline` 288 条本地快照；`verified` 超过 14 天 TTL |
| `broken` | 上游故障 / 策略拦截 | `availability == "degraded"`（最近实测失败）且无可用降级快照；或 `policy_block_reason` 非空（`unsupported` 53 个 collector）；或 `insight_report_integrity_failed` | 采集运行报错；受控出口禁止的 `twscrape`/`firecrawl`/`mediacrawler` 等；报告正文哈希校验失败 |
| `not_built` | 尚未建设 / 未接入 | `social_api` live 执行结构性禁用（`youtube_live_execution_disabled` / `reddit_live_execution_disabled`）；`availability == "untested"` 且无数据；`insight` `generation.available == false`；尚未实现的策源生成能力 | 官方 YouTube/Reddit 实时直连；`insight` 在线重生成；未注册实网 `TopicDataProvider` |

**关键诚实性规则**：

- **`topic_radar` 现状标注**：`topic_radar_service.py` 当前写死 `provider="offline"`，因此即使接口 HTTP 200 返回数据，聚合层必须标注 `provenance_mode: "offline_fixture"`、`source_state: "limited"`，**绝不可**标成 `live` 或"全网真实热度"。
- **`insight` 现状标注**：`insight_reports` 中已导入的 `tiktok_viral_topic` 为 `source_status: "snapshot_only"`，对应 `provenance_mode: "snapshot_archive"`；生成能力 `available: false` 标 `not_built`。
- **缺失值门禁（A2）**：若某数据源无观测记录或 `n == 0`，`sample_status` 必须为 `unmeasured` / `insufficient`，UI 显式展示 `未测` 或 `样本不足`，禁止返回 `null` 后由前端渲染为 `—`。

### 3.2 `voc_pipeline` 桥接契约（只读读取冻结 artifacts）

不直接 `import voc_pipeline` 执行在线采集或改写其目录；在后续 Wave 由薄聚合服务只读加载指定 `run_id` 目录（默认白名单目录 `voc_pipeline/artifacts/run-20261029-v2` / `run-20261029` 或通过受控配置挂载只读路径），校验 `delivery-manifest.json` 中的字节数/SHA-256 后投影为只读 API DTO：

| 桥接源文件（真实路径） | 暴露字段与语义约束 |
|---|---|
| `voc_pipeline/artifacts/run-20261029-v2/delivery-manifest.json` | `run_id`、`delivery_state`（`local_only=true`）、`gates_executed` / `gates_not_executed`、`artifacts[]` 完整性校验 |
| `voc_pipeline/artifacts/run-20261029-v2/corpus-summary.json` | 六级计数账本：`raw_objects` / `occurrences` / `canonical_records` / `frame_counts`（`natural: 149`, `diagnostic: 8`, `qualitative_seed: 100`, `tiktok_shop_verified: 175`）；**禁止跨 frame 相加或比较百分比** |
| `voc_pipeline/artifacts/run-20261029-v2/consumer-metric-view-contract.json` | `qa_state: "blocked_g7_not_executed"`、`metric_rows_authorized: 0`、四 frame 分母规则 |
| `voc_pipeline/artifacts/run-20261029-v2/metric-summary.json` | `g7_status: "BLOCKED"`、`metric_rows: []`、`zero_metric_row_reason`、共现矩阵与 aspect 计数（仅作描述性/诊断性展示，不呈现总体情绪率） |
| `voc_pipeline/artifacts/run-20261029-v2/claims.json` & `evidence-grade-report.json` | 12 条 claim：`grade`（Confirmed / Directional / Supported hypothesis / Evidence gap / Blocked / Not authorized）、四问（`observed / interpretation / counterevidence / decision`）、`basis / unit / limit / status` |
| `voc_pipeline/artifacts/run-20261029-v2/recommendations.json` | 3 条建议：`premise / next_step / kpi / guardrail / status` |
| `voc_pipeline/spec/forbidden_conclusions.json` | 12 条禁止结论元数据（FC-01..FC-12），供前端合规提示与证据抽屉引用 |

**红线**：桥接层必须强制透出 `g7_status=BLOCKED` 与 `metric_rows=0` 对应「样本不足 / 未授权正式指标（G7 未执行）」状态；绝不对外输出总体情绪率、NPS/ROI 排名、覆盖率伪装漏斗、跨 frame 百分比比较或疗效结论。

### 3.3 `insight_pipeline` 桥接契约（TikTok 爆款拆解 + 归档报告）

提供双路径只读聚合：

1. **结构化分析产物桥接**（后续 Wave 薄聚合端点，只读解析 `insight_pipeline/tiktok_viral/*.json` 或落库只读投影）：
   - `mech-clusters.json`：10 个机制族、`n_videos=288`、`median_play`、`mechanism_frequencies_ge3`、`top5_motif_mechanism`、万圣节/非万圣节季节拆分。
   - `replicability.json`：288 条视频的 `tier`（高/中/低/无法判断）、`rule`、`reason`、`peak_play`、`motifs`、`ip_risk`、`seasonal_halloween`。
   - `saturation.json`：`supply_density`、`motif_mechanism`（红海/失效/潜在空白/半满足/样本不足观察区 `watch_insufficient_sample`）、`competitor_comparison`、7 条 `action_hypotheses`、18 条 `key_findings`。
   - `comments.json`：评论意图分布、高频问题簇、季节性、12 条内容机会与 9 条 `caveats`。
2. **归档报告只读桥接**（直接复用既有 `/api/insight/*`）：
   - `GET /api/insight/analysis-types`（`tiktok_viral_topic`，`generation.available=false`）。
   - `GET /api/insight/reports`、`GET /api/insight/reports/{report_id}`、`GET /api/insight/reports/{report_id}/content`（复用 `sandbox` iframe + CSP 校验机制，不改造原路由）。

**边界强制标注**：所有爆款拆解页面固定展示：本地 `abi_migtest` 2026-10 快照、288 条非随机采样、万圣节占比 22.2% 敏感度提示、`peak_play` 为抓取峰值非生命周期总播放、不可做因果推断。

### 3.4 选题简报与多身份草稿契约（产品档案复用 + 事实/披露隔离）

- **产品档案（`/profiles`）**：直接复用 `topic_radar_profiles` 表及 `/api/topic-radar/profiles*` 接口，字段天然匹配 `name / target_locale / category_line / product_name / audience / pain_points / scenarios / selling_points`（原生语种词素，不自动机器翻译）。
- **选题简报（`/briefs`）与多身份草稿（`/drafts`）薄契约**：
  - 输入锚定：`profile_id`（产品档案）+ `topic_item_ids`（话题雷达条目）+ `claim_refs` / `mechanism_refs`（可选：VOC claim 与爆款机制引用）。
  - 输出草稿对象结构（支持多身份对比）：
    - `identities`: `["creator_ugc" | "brand_official"]`（素人号 / 品牌官号；可并排对比）。
    - `fact_isolation`（事实/披露隔离标注）：
      - `verified_facts[]`：每条必带 `claim_id` 或 `raw_record_id` 或 `keyword` 溯源，区分 `observed`（直接观测）与 `inferred`（机器推导）；
      - `disclosure_requirements[]`：显式区分素人号（不得虚构建言、限制口吻、标注合作需求）与品牌官号（商业披露标识、品牌事实口径、不可冒用素人体感）；
      - `prohibited_claims[]`：关联 FC-01..FC-12 禁止结论与医学/功效红线。
    - `approval_state`: 固定 `draft_pending_human_approval`；任何草稿均不触发自动发布、飞书外发或邮件发送。
  - **存储演进**：Wave 2 仅做前端静态/客户端态或只读演示投影；若需工作区级持久化，待 Wave 3 经独立 ADR/迁移立项后再建表，本轮不触碰数据库结构。

---

## 4. 鉴权、本地开发与部署衔接

1. **中间件鉴权**：`apps/trend-workbench/src/middleware.ts` 复制 `scraper-console` 的 Web Crypto HS256 验签逻辑，读取同一 `JWT_SECRET` 与 Cookie `access_token`；缺 `JWT_SECRET` 严格 fail closed。
2. **路由差异**：登录成功或已登录访问 `/login` 时，**统一跳转 `/overview`**；严禁出现 `/dashboard` 路由（落实 `#129` 门禁）。
3. **本地跨端口（3002 → 8000）**：
   - 运行时同源代理已落地：`apps/trend-workbench/src/app/api/[...path]/route.ts` 在每次请求时读取 `API_INTERNAL_URL`，浏览器只访问同源 `/api/*`，不依赖 CORS。
   - 如需直连后端（如脚本调试），通过本地环境变量 `CORS_ORIGINS` 显式放行 `http://localhost:3002` / `http://127.0.0.1:3002`，避免修改生产默认值。
4. **生产挂载（已落地）**：独立生产编排位于 `configs/deploy/trend-workbench/`（compose 项目名 `st_trend_workbench`，独立网络与数据卷），与 `data_achieve_scrapy` 完全解耦；网关通过 `configs/deploy/trend-workbench/nginx-geo.luteos.com.conf` 反代 `https://geo.luteos.com` → `172.20.0.1:13302`。前端容器注入同一 `JWT_SECRET` 与 `API_INTERNAL_URL=http://api:8000`。
5. **数据库与快照只读接入（已落地）**：`voc_pipeline/spec`、`voc_pipeline/artifacts/run-20261029-v2`、`insight_pipeline/tiktok_viral` 与 `tools/insight-reports/...` 四个冻结归档以只读卷挂载到 `/app/readonly-snapshots/...`，并通过 `VOC_SPEC_DIR` / `VOC_ARTIFACTS_DIR` / `INSIGHT_VIRAL_DIR` / `INSIGHT_REPORTS_DIR` 注入容器。

---

## 5. 明确不做的事（非目标）

1. **不改存量运行代码**：不修改 `apps/api`、`apps/scraper-console`、`apps/web`、`voc_pipeline`、`insight_pipeline` 中的任何业务代码或迁移脚本（Wave 1 仅落盘本文与设计契约）。
2. **不绕过 Collector 抽象层**：不允许新工作台或其后端聚合层直接调用 TikHub/Apify/YouTube/Reddit 官方 API（`provider_call=false`）。
3. **不新建官方 Reddit/YouTube collector**：沿用现有 TikHub/Apify 与 `social_api` 禁用边界。
4. **不编造实时能力**：不把 `offline` 夹具与本地 `snapshot_only` 数据包装为实网实时结果，不提供假「开始分析」或假「自动生成」按钮。
5. **不破坏既有生产基线**：不触碰共享网络 `lighthouse_ai_video_net`，不修改现有迁移 heads，不提交任何密钥或 `.env.production`。
6. **不接入自动发布**：多身份草稿仅供人工评审拍板，不接外发通道。

---

## 6. 后果与 Wave 2 衔接清单

### 正向后果

- 运维台与业务工作台心智彻底解耦，两个前端互不拖累视觉与发布节奏。
- 后端单一采集底座与数据源事实完全复用，零双库漂移。
- 离线夹具、受限样本与未建成能力通过五态模型显式暴露，避免把演示夹具当全网真相。

### 代价与风险

- 薄聚合层需桥接本地静态 JSON 产物，容器化部署前需明确只读挂载策略或快照表结构。
- `topic_radar` 当前硬编码 `offline`、`voc_pipeline` `g7_status=BLOCKED`，Wave 2 初始所见数据将以 `limited` / `not_built` 状态为主；需确保 UI 严格按 `A2`/`D10` 呈现，而不是为了好看伪造完整指标。
- 本地 `3002` 端口跨域已由运行时同源代理彻底规避；仅直连调试才需要本地 CORS 显式放行。

### Wave 2 准入结论

满足以下前提即可进入 Wave 2（初始化 `apps/trend-workbench` 工程脚手架与共享鉴权/API 客户端）：
1. 将 `apps/trend-workbench` 加入 `pnpm-workspace.yaml`；
2. 脚手架锁定 Next.js App Router + React 19 + TypeScript + Tailwind v4 + `@tanstack/react-query` + `lucide-react` + `zod`，默认端口 `3002`；
3. 移植并自测 HS256 JWT 验签中间件（复用 `access_token` / `JWT_SECRET`），登录默认跳 `/overview`；
4. 按 `docs/design/DESIGN-social-trend-workbench.md` 落地基础 Tokens、`AppShell`（240px/64px + 唯一 `<h1>` + 页脚铁律）、`<InlineMetricSummary>`（7 要素）、D10 十态与 `A2`/`A6`/`DT-8`/`#129` 校验。

---

## 7. Phase 2 实网投产架构补充（Wave P2-2 / P2-3）

- **数据库迁移与溯源字段**：单一线性迁移 `202612230075_phase2_live_quota_ledger_and_provenance`（基于 `202612220074`）新建 `trend_provider_usage_ledger` 账本表，并为 `topic_radar_items` 增加 `data_origin`（默认 `offline_fixture`）、`volume_caliber_note`、`sample_posts`（默认 `[]`）；全部字段向后兼容，16 处迁移 head pin 守卫统一至 `202612230075`。
- **三引擎混合采集**：`collectors/topic_providers.py` 注册 `tikhub` / `monid` / `live_hybrid`，`services/topic_radar_service.py` 按 `TOPIC_RADAR_PROVIDER` 与 `COLLECTION_NETWORK_MODE` 动态选路，离线或密钥缺失强制回退 `offline`。IG 合并 Monid `everyinfra /instagram/hashtag_search` 全网帖子量与 TikHub 样本互动；TikTok 从 `cha_list` / `text_extra` / `challenges` 宽容提取挑战 ID 并调 `fetch_hashtag_detail`，失败回退 Monid `mrscraper /tiktok/hashtag`，无挑战总量时按样本窗口把有效样本数写入 `publish_count`；YouTube 解析多语种 `viewCountText` 并汇总 Top-N 样本播放量。所有缺失全网总量场景主声量置 0 并在 `volume_caliber_note` 标注口径，绝不把样本条数伪造为全网总量。
- **Exa 母语语境语义拓词**：`POST /api/topic-radar/profiles/{profile_id}/exa-expand` 以档案五维母语词根构造原生查询（绝不翻译成中文），调用 Exa `/search`（`numResults <= 8` + `highlights`）并解析 `costDollars` 记账，产出带来源 URL/域名证据的母语 Hashtag 与短语，支持勾选或 `auto_collect` 送入话题雷达。
- **持久化配额与美元硬熔断**：`services/live_quota_ledger.py` 在每次 TikHub / Exa / Monid 外呼前校验出站策略与当日 UTC 账本累计调用次数/成本；`TIKHUB_DAILY_CALL_LIMIT=200`、`EXA_DAILY_CALL_LIMIT=100`、`MONID_DAILY_CALL_LIMIT=50`、`MONID_MAX_COST_PER_CALL_USD=0.05`、`MONID_DAILY_BUDGET_USD=1.00` 任一触顶即阻断并返回结构化 HTTP `429 daily_quota_reached`，前端映射至 D10 `quota_reached`（`已达今日上限`）；调用无论成败均落账。`POST /api/trend-workbench/sources/probe-balances` 提供 5 分钟缓存的 TikHub / Monid 余额探针，`/sources` 展示三引擎账本、余额与状态胶囊且响应零密钥泄漏。
- **生产 Compose 显式透传**：`configs/deploy/trend-workbench/docker-compose.prod.yml` 的 `api.environment` 显式映射 `TOPIC_RADAR_PROVIDER`、`TIKHUB_API_KEY`、`TIKHUB_BASE_URL`、`EXA_API_KEY`、`MONID_API_KEY`、`MONID_BASE_URL`、`COLLECTION_HTTP_PROXY_URL`、`TIKHUB_DAILY_CALL_LIMIT`、`EXA_DAILY_CALL_LIMIT`、`MONID_DAILY_CALL_LIMIT`、`MONID_MAX_COST_PER_CALL_USD`、`MONID_DAILY_BUDGET_USD`（安全默认值），`trend-workbench` 同步接收 `COLLECTION_NETWORK_MODE`；`SCHEDULER_ENABLED=false` 保持自动全刷关闭。生产密钥仅由部署机 `.env`（`0600`）注入，不落 Git、日志与签收报告。
- **投产变更 SOP**：先对 `st_trend_workbench_db` 执行 `pg_dump -Fc` 备份至 `/opt/st-trend-workbench/backups/`（`0600`），按 release SHA 目录切换 `/opt/st-trend-workbench/current` 软链，`docker compose ... build api trend-workbench` → `run --rm --no-deps api alembic upgrade head`（确认 `202612230075`）→ `up -d api trend-workbench` 等待双容器 healthy 与 `http://172.20.0.1:13302/api/health` 返回 `schema_head=202612230075`；严禁触碰 `ai_video_nginx`（`172.20.0.1:13302` 保持不变）及同服其余存量容器。
- **公网验收**：`scripts/verify-prod-geo.mjs` 自适应 offline / restricted：restricted 下断言 `schema_head === "202612240076"`（自 Phase 2 `202612230075` 演进至 v3.0/v4.0 单一线性 head）、`phase2_live_engines` 三引擎就绪且响应零密钥泄漏、存在 `data_origin=live_*` 且含非空 `sample_posts` 的实网母婴词条；同时覆盖 v4.0 Powertools Craft 契约（见 §8）。

---

## 8. v4.0 Powertools Craft 终态架构补充（2026-12-26）

在保持 D1（双前端零耦合）、D2（后端单一事实源与 `provider_call=false`）及单一线性迁移 head（`202612240076`，`202612240076_seo_mapping_and_product_lines`，零新增迁移）不变的前提下，`apps/trend-workbench` 与对应薄聚合 API 完成 v4.0 Powertools Craft 全站收官：

1. **全球壳层与双主题/双密度设计体系**：
   - 以 `64px` 顶栏严格 5 项一级胶囊（`总览` / `词库` / `词根与监测` / `内容洞察` / `额度`）与 `SpringSegmentedTabs` 二级胶囊子导航取代旧版 `240px` 常驻左侧栏，完整覆盖全部 9 个业务路由（`/overview`、`/topic-radar`、`/profiles`、`/watchlist`、`/sources`、`/voc`、`/virals`、`/briefs`、`/drafts`）；`/dashboard` 仍在中间件鉴权前硬返回 `404`。
   - 落地 Powertools Crisp Light & Slate Dark 双主题（`data-theme`）与 Comfortable / Compact 双密度（`data-density`），由首帧前注入脚本防 FOUC 持久化；全站强制非透明度显式禁用令牌（`opacity: 1`）、零 CSS/SVG 渐变、零 `<canvas>`、`6px` 纯 CSS 状态圆点、`tabular-nums` 与纯实色 `/icon.svg` Favicon。
   - 沉淀 5 个精密数据可视化与卡片原语：`HeroKpiCard`、`SparklinePrimitive`、`DiscreteMatrixHeatmap`、`HealthBlockTimeline`、`DonutDistributionCard`（纯几何实色 SVG 仅限 `SparklinePrimitive`、`DonutDistributionCard` 与 Lucide UI 图标）。
2. **`/sources` 只读分时遥测仪表盘**：
   - 新增只读端点 `GET /api/trend-workbench/sources/telemetry`（`services/trend_workbench_telemetry.py`），按当前认证 `workspace_id` 严格隔离，仅聚合 `trend_provider_usage_ledger`，零新增迁移、零外部调用、零密钥/令牌明文（错误码经 `sanitize_error_code` 脱敏）。
   - 返回 `hero_kpis`（含 12 桶 `hourly_sparkline`）、`usage_heatmap`（7×24 = 168 格）、`channel_health_timeline`（5 固定通道 × 28 槽）、`provider_distribution`（TikHub / Monid / Exa 调用与费用双分布）及 `recent_events`；底层工程诊断保留在默认折叠 `<details>` 内。
3. **`/topic-radar`、`/profiles`、`/watchlist` 精密交互与后端契约**：
   - 主表采用零竖线水平发丝线排版；SEO 导入接入有限状态机 `seoImportMachine`，消费 `POST /api/topic-radar/seo-keywords/parse` 返回的 `quota_estimate`（`total_platform_pairs` / `p0_platform_pairs` / `existing_in_workspace_count` / `remaining_daily_calls` / `network_mode`），并由 `POST /api/topic-radar/seo-keywords/commit` 支持三档自主权（`defer` / `live_p0_only` / `live_now`），遇 HTTP `429` 无损切换至 `defer`。
   - MC 候选池接入 `useTriageCommandQueue`（`J/K/1/2/3/Z` 键盘分拣 + FIFO 队列）与 5 秒 `UndoToastBar`（对接 `PATCH /api/topic-radar/items/{id}` 与 `POST /api/topic-radar/items/batch-classify` 幂等状态还原）；右侧抽屉升级为 `ResizableDrawer`（默认 `460px`，`380–680px` 拖拽 + `4px` 启动迟滞 + `440/580px` 磁吸停靠 + `Escape` 回滚）。
   - 单条刷新 `POST /api/topic-radar/items/{item_id}/refresh` 支持 `X-Idempotency-Key` 与 8 秒进程内并发合并/去重锁（`REFRESH_DEDUPE_TTL_SECONDS = 8.0`），返回 `previous_primary_volume`、`volume_delta` 与 `deduped`，前端以 `VolumeDeltaPulse` 呈现体量增量。
4. **紧凑 `#Hashtag` 口径与 `/overview` 上升趋势真实性校准**：
   - `format_hashtag_display` 与前端 `formatHashtag` 统一剥离内部空格与连字符，原样保留欧洲母语变音字符；15/19 列 Excel 首列输出零空格紧凑 `#Hashtag`，第 19 列 `来源SEO关键词` 原样保留 `seo_seed_keyword`；Instagram 实网检索统一传递紧凑词干；提供幂等清理助手 `compact_spaced_topic_items`（保留实网与非零数据，合并重复元数据）。
   - `/overview` 上升趋势榜与 `get_overview` 新增 `rising_hashtags` 实施真实性校准：排除归档与负增量词条（杜绝负增量离线种子上榜），按 `live_*` 优先、`快速上升` > `稳定上升`、热度与主声量降序排列。
5. **内容洞察四页 v4.0 终态（`/voc`、`/virals`、`/briefs`、`/drafts`）**：
   - 四页统一接入 3 张 `HeroKpiCard`、单层边框卡片与零工程黑话文案；`/voc` 提供无边框口播开场白条与 `<16ms` 瞬时复制确认；`/virals` 提供 `42% / 58%` 无竖线拍法表（`J/K` 切行）与三段基线时间轴；`/briefs` 引入 `briefDraftStorage`（`localStorage` 自动保存）与跨页素材锚点无损合并；`/drafts` 引入 7 态 `draftSignoffMachine` 显式人工定稿锁、`SpringSegmentedTabs` 双栏/单栏切换及各国当地广告合规披露隔离条。
6. **公网验收升级**：
   - `scripts/verify-prod-geo.mjs` 增补 5 项 v4.0 强校验：`/icon.svg` 200 且零渐变、`GET /api/trend-workbench/sources/telemetry?window_days=7` 遥测契约与递归零密钥检查、`seo-keywords/parse` `quota_estimate` 与紧凑 Hashtag 校验、15/19 列 Excel 首列紧凑 Hashtag 零空格检查（兼容 `sharedStrings` 与 `inlineStr`），以及全部 9 个受保护路由 SSR 零工程黑话门禁。
