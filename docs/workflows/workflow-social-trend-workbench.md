---
name: social-trend-workbench-workflow
description: 起势 · 内容趋势观星台（apps/trend-workbench）的双前端职责边界、环境变量、数据库迁移与母婴种子、15 列 Excel 底表规范、9 大页面操作指南、实网 Provider 切换、运行时代理与容器化部署说明。
---

# 起势 · 内容趋势观星台（Social Trend Workbench）操作手册

面向欧洲多语种社媒趋势观测与内容策源的业务工作台（`apps/trend-workbench`，监听端口 `:3002`）。本文覆盖本地启动、数据库迁移与种子初始化、15 列标准 Excel 导入导出、9 大业务页面操作边界、实网 Provider 切换以及运行时代理与 Docker Compose 部署。

> 全栈铁律：**离线夹具与受限样本不等于全网真相；机器输出趋势判据与多身份草稿，最终选题与发布须经人工拍板。**

## 1. 双前端职责边界

| 维度 | `apps/scraper-console`（工程运维控制台） | `apps/trend-workbench`（起势业务工作台） |
|---|---|---|
| 端口 | `:3001` | `:3002` |
| 使用者 | 工程 / 运维 / 采集治理人员 | 业务选品、内容策源与运营团队 |
| 核心职责 | 平台目录、采集任务、Source/TaskRun、运行时状态、Provider 实测、通道与系统运维 | 今日起势、话题雷达、爆款拆解、评论洞察（VOC）、选题简报、多身份草稿、产品档案、重点监测与数据源边界 |
| 欧洲话题雷达入口 | `/topic-radar`（工程编排、调度与原始采集任务视角） | `/topic-radar`（15 列业务底表治理、导入导出与监测视角） |
| 文案与壳层约束 | 工程运维导航 | 禁用 `shellNoSignal` 伪实时/夸张营销词（见 `apps/trend-workbench/src/lib/navigation.ts`） |
| 鉴权 | `JWT_SECRET` 校验，fail-closed | 同样校验 `JWT_SECRET`（`src/middleware.ts`），排除 `/api/*` 供同源代理直通；`#129` 门禁对 `/dashboard` 及 `/dashboard/*` 在鉴权前直接返回 404 |
| 关联文档 | [欧洲多语种话题雷达（Topic Radar）](./workflow-europe-topic-radar.md) | 本文档 |

两个前端共享同一个 FastAPI 后端（`apps/api`，`:8000`）与 PostgreSQL；`apps/trend-workbench` 所有浏览器请求均走同源相对路径 `/api/*`，由运行时 Route Handler 转发到 `API_INTERNAL_URL`，不直接跨域调用后端。

## 2. 环境变量表

下表列出运行与开发所需变量。**严禁在仓库、文档、Compose 文件或命令历史中写入明文密钥**；密钥仅通过本机环境变量或部署机 `.env.production` / 密钥管理系统注入。

| 变量名 | 适用端 | 必填 | 默认值 / 说明 |
|---|---|---|---|
| `JWT_SECRET` | 前端 / 后端 | 是 | HS256 JWT 验签与签发密钥，前后端必须完全一致；`trend-workbench` 中间件在缺失时 fail-closed 跳转 `/login`。生产 Compose 通过 `SCRAPY_JWT_SECRET` 映射注入。 |
| `DATABASE_URL` | 后端 | 是 | PostgreSQL 连接串，格式 `postgresql://<user>:<password>@<host>:5432/<db>`；后端 ORM 同步路径自动转换为 `postgresql+psycopg://`。 |
| `API_INTERNAL_URL` | 前端（运行时） | 否 | 默认 `http://localhost:8000`；动态代理 `/api/*` 的**运行时**上游地址。容器编排中设为 `http://api:8000`。尾斜杠自动规整。 |
| `NEXT_PUBLIC_API_URL` | 前端（可选兜底） | 否 | 仅作 `API_INTERNAL_URL` 未设置时的兜底或客户端显式覆盖；本地与默认生产容器保持为空，使浏览器走同源 `/api/*` 以正确透传 HttpOnly Cookie。 |
| `COLLECTION_NETWORK_MODE` | 后端 / 前端展示 | 否 | 默认 `offline`。只接受 `offline` 或 `restricted`（**不存在** `unrestricted` 模式，未知值导致配置校验失败）。 |
| `TOPIC_RADAR_PROVIDER` | 后端 | 否 | 默认 `offline`；可选 `offline` / `live_hybrid` / `tikhub` / `monid`。`COLLECTION_NETWORK_MODE=offline` 时强制锁定 `offline`；缺对应密钥时安全回退 `offline`。 |
| `TIKHUB_API_KEY` | 后端（实网） | 实网必填 | TikHub 社交检索与挑战/标签详情密钥；仅由部署机 `.env` 注入，禁止入库或日志回显。 |
| `TIKHUB_BASE_URL` | 后端（实网） | 否 | 默认 `https://api.tikhub.io`；通过 Compose 显式透传。 |
| `EXA_API_KEY` | 后端（实网） | 实网按需 | Exa 母语语境语义拓词密钥；未配置时 `exa-expand` 诚实返回 D10 受限提示。 |
| `MONID_API_KEY` / `MONID_BASE_URL` | 后端（实网） | 实网按需 | Monid 钱包余额与 `/v1/run` 网关密钥与地址（默认 `https://api.monid.ai`），单次强制注入 `maxCost`。 |
| `COLLECTION_HTTP_PROXY_URL` | 后端（实网） | 否 | 默认空（生产容器高速直连）；仅本地实网金丝雀按需设为显式代理，禁止硬编码代理凭据。 |
| `TIKHUB_DAILY_CALL_LIMIT` | 后端（配额熔断） | 否 | 默认 `200`；当日 UTC 调用流水达到上限后阻断外呼并返回 `429 daily_quota_reached`。 |
| `EXA_DAILY_CALL_LIMIT` | 后端（配额熔断） | 否 | 默认 `100`；同上。 |
| `MONID_DAILY_CALL_LIMIT` / `MONID_DAILY_BUDGET_USD` | 后端（配额熔断） | 否 | 默认 `50` 次 / `$1.00` 日预算；任一触顶即阻断外呼。 |
| `MONID_MAX_COST_PER_CALL_USD` | 后端（配额熔断） | 否 | 默认 `0.05`；每次 `POST /v1/run` 强制注入 `maxCost`，防止单次失控扣费。 |
| `COLLECTION_HTTP_GRANTS` | 后端 | 否 | 默认 `[]`；可控 HTTP 采集器的 JSON 数组白名单（见 §7）。 |
| `VOC_ARTIFACTS_DIR` | 后端 / 归档路径 | 否 | 默认解析仓库内 `voc_pipeline/artifacts/run-20261029-v2`；容器中指向只读挂载路径 `/app/readonly-snapshots/voc_pipeline/artifacts/run-20261029-v2`。 |
| `INSIGHT_VIRAL_DIR` | 后端 / 归档路径 | 否 | 默认解析仓库内 `insight_pipeline/tiktok_viral`；容器中指向 `/app/readonly-snapshots/insight_pipeline/tiktok_viral`。 |
| `INSIGHT_REPORTS_DIR` | 后端 / 归档路径 | 否 | 默认解析仓库内 `tools/insight-reports/tiktok-viral-topic/2026-10-31`；容器中指向 `/app/readonly-snapshots/insight-reports/tiktok-viral-topic/2026-10-31`。 |
| `SCRAPY_JWT_SECRET` | Compose 编排 | Compose 必填 | 既有生产编排使用的密钥变量名，映射为容器内 `JWT_SECRET`。 |
| `AUTH_COOKIE_SECURE` | 后端 | 否 | 本地 HTTP 开发为 `false`；生产 HTTPS 默认 `true`（Compose `SCRAPY_AUTH_COOKIE_SECURE`）。 |
| `TIKHUB_API_KEY` / `APIFY_API_TOKEN` 等 | 后端（实网） | 切实网按需 | 仅在 `COLLECTION_NETWORK_MODE=restricted` 且对应能力验证时由运行环境注入；不得写入仓库。 |
| `TREND_WORKBENCH_PORT` | Compose 宿主机端口 | 否 | 默认 `3002`，映射到容器 `3002` 端口。 |
| `PORT` / `HOSTNAME` | 前端容器 | 否 | 镜像内固化 `PORT=3002`、`HOSTNAME=0.0.0.0`。 |

本地开发环境变量示例（使用占位符，请按实际环境替换）：

```bash
export JWT_SECRET="<replace-with-shared-secret>"
export DATABASE_URL="postgresql://<db_user>:<db_password>@localhost:5432/<db_name>"
export API_INTERNAL_URL="http://127.0.0.1:8000"
export COLLECTION_NETWORK_MODE="offline"
```

## 3. PostgreSQL 迁移与欧洲六国母婴种子初始化

### 3.1 单一线性 head 迁移

Alembic 迁移保持**单一线性 head**（每个迁移文件只挂一条父链，禁止多头分叉）。执行：

```bash
cd apps/api
uv sync
uv run alembic heads      # 确认仅输出一条 (head)，当前为 202612230075
uv run alembic upgrade head
```

### 3.2 欧洲六国母婴种子（幂等）

`seed_topic_radar` 幂等初始化欧洲 6 国 + Global（`de-DE` / `fr-FR` / `es-ES` / `it-IT` / `en-GB` / `pl-PL` / `Global`）的 `mother_baby` 品类产品档案与 15 列 Hashtag 地图底表，覆盖母婴 8 大核心品类（吸奶器、暖奶器、婴儿监视器、餐具清洗机、婴儿推车、孕妇枕、婴儿背带、白噪音机）：

```bash
# 在仓库根目录执行（或 cd apps/api 后运行 uv run python -m data_intelligence_hub.scripts.seed_topic_radar）
./scripts/seed-topic-radar.sh

# 仅创建产品档案与标准底表，不触发初始离线采集
./scripts/seed-topic-radar.sh --no-collect

# 生产上线：只确保 demo 工作区与管理员账号存在，不灌入演示词条/简报/草稿
uv run --directory apps/api python -m data_intelligence_hub.scripts.seed_topic_radar --admin-only
```

说明：

- 种子脚本可重复执行，不会重复插入同一 `(workspace, platform, locale, normalized_key)` 词条。
- 若数据库尚无 demo workspace，脚本会创建示例账号与 demo 工作区；已有 demo workspace 时沿用既有账号。
- 生产账号通过环境变量参数化（幂等，不写入仓库）：`SEED_DEMO_EMAIL`（默认 `topic-radar-demo@example.com`）、`SEED_DEMO_PASSWORD`（默认仅用于本地演示）、`SEED_FORCE_RESET_PASSWORD=true` 时重置既有管理员密码；三者均只从环境变量注入，严禁写入 Compose 或文档。
- 全程在 `COLLECTION_NETWORK_MODE=offline` 下通过确定性离线夹具完成，不会发起外网请求。

## 4. 15 列 Excel 标准底表导入导出规范

欧洲社媒话题雷达采用《欧洲社媒 Hashtag 地图及使用指南》标准底表，工作表名为 `欧洲社媒 Hashtag 地图及使用指南`。

### 4.1 15 列固定列序

| 列 | 表头 | 说明 / 校验 |
|---|---|---|
| A | `Hashtag` | 原生语种标签或关键词；Unicode NFC 规范化、去首尾空白、去前导 `#`、合并内部空白后 `lower()` 生成 `normalized_key`（保留变音字符 `ä ö ü ß é è ê ñ ç`，不使用 casefold 改写 `ß`）。 |
| B | `标签含义` | 中文业务释义，不超过 500 字符。 |
| C | `话题量` | 主声量数值，写入时按平台口径解析。 |
| D | `近期热度趋势` | **下拉校验**：`快速上升` / `稳定上升` / `稳定` / `下降` / `待观察`。 |
| E | `适用国家` | **下拉校验**：`UK` / `FR` / `DE` / `IT` / `ES` / `PL` / `Global`（并兼容存量 `NL`）。 |
| F | `社媒平台` | **下拉校验**：`IG` / `TT` / `YT` / `FB`（自动采集覆盖 IG/TT/YT；FB 为手工存量兼容）。 |
| G | `话题量统计口径` | **下拉校验**：`帖子量` / `视频量` / `浏览量` / `其他` / `不可获取`。 |
| H | `标签类型` | **下拉校验**：按领域词类枚举（例如品类词、场景词、人群词、痛点词等，定义以 `topic_radar_constants.py` 为准）。 |
| I | `适用品类` | 分号/顿号等分隔的多值品类列表。 |
| J | `目标人群` | 多值目标人群列表。 |
| K | `品牌/品类相关性` | **下拉校验**：`高` / `中` / `低`。 |
| L | `使用优先级` | **下拉校验**：`P0必须使用` / `P1重点推荐` / `P2灵活选用` / `P3观察研究` / `不建议使用`。 |
| M | `适用营销渠道` | 多值渠道：`红人营销` / `UGC` / `官方社媒` / `Campaign` / `社媒广告` / `PR传播`。 |
| N | `数据更新时间` | 最近一次更新或采集时间。 |
| O | `负责人` | 业务责任人姓名或工号。 |

### 4.2 核心规则

- **Unicode NFC 与原生语种**：导入与存储前统一执行 NFC 规范化并保留原生语言（德/法/西/意/英/波兰语等），**一期不做机器翻译**，禁止把自动机翻文本写回 `Hashtag` 字段。
- **安全去重**：同一 `(workspace, platform, locale, normalized_key)` 只保留一条记录，同词条再次导入或采集时按更高热度 / 最新指标更新，不产生重复行。
- **下拉校验（共 7 条规则）**：导出 `.xlsx` 时在 `D / E / F / G / H / K / L` 列（对应 `近期热度趋势 / 适用国家 / 社媒平台 / 话题量统计口径 / 标签类型 / 品牌·品类相关性 / 使用优先级`）自动写入 **7 条标准 DataValidation 下拉规则（覆盖 D/E/F/G/H/K/L 列）**（`topic_radar_constants.py` 的 `EXCEL_DROPDOWN_ENUMS`，导出 XML 为 `<dataValidations count="7">` 含 7 个 `<dataValidation>` 元素）；导入时同样按服务端枚举校验并返回拒绝明细，不以客户端表格内容代替服务端校验。
- **导入导出入口**：
  - 导出：`GET /api/topic-radar/items/export?format=xlsx`（也支持 `csv` 带 UTF-8 BOM、`json`）；下载响应保留 `Content-Disposition`、`Content-Type` 与二进制字节流，经运行时 `/api/*` 代理原样透传。
  - 导入：`POST /api/topic-radar/items/import`（`multipart/form-data` 上传 `.xlsx`）；代理层流式转发请求体并完整保留 `multipart/form-data; boundary=...` 与二进制内容。
- **手工维护边界**：自动采集平台为 `instagram`、`youtube`、`tiktok`；`FB` 仅作为手工导入与底表治理兼容，不宣称自动采集。

## 5. 九大页面操作指南

导航分为三组：**趋势观星**（4 页）、**内容策源**（3 页）、**采集治理**（2 页）。所有页面共用 32px 底部证据边界条带与 10 态 D10 状态边界，不将离线夹具或受限样本包装为全网真相。

### 5.1 趋势观星

1. **`/overview` 今日起势**
   - 当前工作区趋势总览与人工待拍板队列：包含高热未建简报 Hashtag、待拍板选题简报、待审校草稿、过期监测项、VOC 核心发现、低饱和爆款机制及产品档案覆盖度。
   - 操作：刷新总览指标，按队列跳转到对应详情页处理；不在此页直接发布或绕过拍板门禁。

2. **`/topic-radar` 话题雷达**
   - 浏览欧洲六语种 + Global、主要品类线与三平台（IG / YT / TT）话题热度与 15 列底表治理字段。
   - 操作：筛选/排序；批量录入原生关键词或基于产品档案生成探索主题并提交初始采集；导入/导出 15 列 Excel/CSV/JSON；单条或批量维护热度趋势、国家、统计口径、相关性、使用优先级、营销渠道与负责人；单条增量刷新与手动触发每日调度（`POST /api/topic-radar/scheduler/run`）。
   - 边界：`heat_score` 基于平台对数归一化计算；离线模式下指标来自确定性夹具，不代表真实全网热度。

3. **`/virals` 爆款拆解**
   - 读取 `INSIGHT_VIRAL_DIR` 与 `INSIGHT_REPORTS_DIR` 冻结归档（只读挂载），展示爆款视频母题、机制族、可复刻性分层、饱和度与季节性拆解。
   - 操作：按样本概览与机制簇筛选查看机制详情与可复刻性说明。
   - 边界：明确标注样本量、冻结批次时间与不可外推声明；样本不足时展示 `insufficient` / `unmeasured` 状态，不把单一爆款样本包装成普适规律。

4. **`/voc` 评论洞察**
   - 读取 `VOC_ARTIFACTS_DIR` 冻结归档（只读挂载），呈现真实评论语义、四类框架计数账本、量化指标、平台分布与证据评级。
   - 操作：按框架、平台、样本状态筛选评论记录并查看原声证据。
   - 边界：区分 `offline_fixture` / `snapshot_archive` / `live` 数据模式与 `sufficient` / `insufficient` / `unmeasured` 样本状态；归档外推与未达标样本必须显式展示，禁止输出越界结论。

### 5.2 内容策源

5. **`/briefs` 选题简报**
   - 汇聚话题雷达 Hashtag、产品档案五维原生词素、VOC 原声证据与爆款机制族，形成结构化选题简报。
   - 操作：新建/编辑简报并维护三源/四源证据与合规红线 → 保存草稿或提交「待拍板 (`pending_approval`)」→ 审批人核对事实锚点与证据边界后执行「**人工拍板立项**」（`POST /api/briefs/{id}/approve`），自动生成素人号与品牌官号双身份草稿；证据不足时可退回补充证据。
   - 拍板门禁：机器只输出趋势判据与简报建议，不自动拍板、不自动发布；已转草稿的简报禁止重复拍板或修改状态。

6. **`/drafts` 多身份草稿**
   - 对比由已拍板简报生成的「素人号」与「品牌官号」双身份文稿，查看事实锚点、商业披露隔离标注与证据来源。
   - 操作：人工编辑内容 → 必要时按规则重新生成 (`regenerate`) → 人工审校确认后执行**锁稿**（`lock`，状态转为 `locked` 已锁稿）；支持导出 Markdown 等格式。
   - 边界：未锁稿草稿仅作待审素材；事实声明与披露信息须人工复核，锁定后视为终版冻结稿，发布仍需业务方按既有渠道流程人工拍板执行。

7. **`/profiles` 产品档案**
   - 管理目标市场产品档案（目标语种、国家、品类线、子品类、产品名及受众/痛点/场景/卖点/产品属性五维原生语种词素）。
   - 操作：新建/查看档案、生成探索主题并提交初始采集、检查欧洲六国 × 母婴核心品类覆盖度。

### 5.3 采集治理

8. **`/watchlist` 重点监测与调度**
   - 集中治理重点监测词条：状态流转、相关性/使用优先级/负责人维护、自动更新开关（`auto_update_enabled`）与 `top_n` 配置、单条增量刷新，以及手动触发每日自动更新调度。
   - 操作：筛选关注词条、批量更新状态/自动更新开关、刷新单条指标、运行调度并查看返回的刷新结果。
   - 边界：展示数据更新时间与新鲜度状态（fresh / stale / manual_maintenance 等）；过期监测项须显式提醒，不伪造最新时间。

9. **`/sources` 数据源与能力边界**
   - 集中投影后端 `/api/platform-packages/providers/status` 实测状态与采集目录只读信息。
   - 映射规则：后端 6 态 `availability` 与 14 天 `evidence_freshness` TTL 统一投影为五态（`live` / `pending_quota` / `limited` / `broken` / `not_built`）；`config-gated` 显示为 `pending_quota` 而不显示为 0；`policy_block_reason` 非空时标为受限阻断。
   - 边界：明确标注「YouTube / Reddit 官方直连未接入」与离线/受限样本边界，不谎报实网可用。

## 6. 实网 Provider 切换步骤

默认运行在 `COLLECTION_NETWORK_MODE=offline`，所有话题检索经确定性离线夹具完成。切到真实上游必须按以下顺序执行，**不得绕过 collector 抽象层**：

1. **切换网络模式**
   - 在运行环境（本地 shell 或部署机 `.env.production` + Compose 显式 `environment:` 列表）设置：
     ```dotenv
     COLLECTION_NETWORK_MODE=restricted
     ```
   - 禁止使用 `unrestricted`；任何未知模式都会导致配置校验失败。生产 Compose 必须把变量名显式列在 `api` 服务的 `environment:` 中（仅写 `.env.production` 而未在列表声明不会进入容器）。

2. **配置 Provider 密钥**
   - 按选用的固定上游 Provider 注入对应凭据（如 `TIKHUB_API_KEY`、`APIFY_API_TOKEN` 等），只经运行环境 secret 注入，禁止提交到 Git 或在文档/日志中回显。
   - 凭据缺失必须在 Provider 状态或采集结果中体现为 `config-gated`，不得把空结果标记为已验证成功。

3. **配置可控 HTTP 白名单（如涉及）**
   - 若启用 `generic_web` / `public_feed` / `ecommerce_product_page` / `ecommerce_product_discovery` 等可控 HTTP 采集器，需通过 `COLLECTION_HTTP_GRANTS` JSON 数组显式授予服务端批准，每项包含：
     - `collector_type`：固定枚举；
     - `hosts`：1–5 个精确主机名（不支持通配符与隐式子域）；
     - `expires_at`：带时区 ISO 8601 有效期；
     - `max_requests`（1–50）、`max_domains`（1–5）、`timeout_seconds`（>0 且 <=60）。
   - 同一 `collector_type` 只能且必须有一条有效批准配置；禁止 IP、URL userinfo、非 HTTP(S)、非默认端口、`.onion`、本地主机名。超过 5 个主机须分批改配置、重启并显式复核。

4. **注册并选择 `TopicDataProvider`**
   - 实现符合 `TopicDataProvider` 协议（`name: str` + `async def search(query: TopicSearchQuery) -> list[TopicCandidate]`）的实网 Provider。
   - 在初始化注册阶段调用 `register_topic_provider("<provider_name>", factory)`；采集配置传入 `"provider": "<provider_name>"` 即可切换，业务路由与 Service 代码无需改动。
   - 所有采集必须经 `collector 抽象层` 执行并落库为 `Source -> CollectionTask -> TaskRun -> RawRecord`，再由服务层聚合去重为 `topic_radar_items`。遵守 `provider_call=false`：业务路由、Agent 与 UI 不得直接调用第三方 Provider。

5. **架构约束与红线**
   - **不新增**独立的官方 Reddit 或 YouTube collector；现有 TikHub / Apify 能力保持不变。
   - Shopee 直连方案已取消，不恢复。
   - `TaskRun` 证据只认精确 `label = "[test] <endpoint_type>"`；不要用随意 label 替代实测证据。
   - 策略拒绝（`collection_policy_denied` / `outbound_domain_denied` / `outbound_budget_exceeded`）不是瞬时错误，scheduler 不会自动重试；调整策略后须人工重新触发复核。

6. **切换后验收**
   - 访问 `/sources` 或 `GET /api/platform-packages/providers/status` 核对最新 `availability`、`evidence_freshness` 与 `policy_block_reason`。
   - 排查 degraded 端点按固定顺序：先读 `400/422` 响应体 → 对照官方 spec 核对路径/方法与参数 → 确认参数透传 → 如返回成功但 `records_count=0`，再取原始响应确认嵌套结构。

### 6.1 Phase 2 三引擎实网混合采集架构（TikHub + Monid + Exa）

1. **Provider 拓扑**：`collectors/topic_providers.py` 注册 `tikhub`、`monid` 与 `live_hybrid` 三个实网 Provider；`topic_radar_service.py` 按 `TOPIC_RADAR_PROVIDER` 与当前网络模式动态选路，离线或密钥缺失时安全回退 `offline`。`COLLECTOR_REGISTRY` 维持 90 个采集器，`TIKHUB_ENDPOINT_MAP` 维持 62 个端点，不修改 `configs/*.lock.json`。
2. **平台采集口径**：
   - **Instagram**：`MONID_API_KEY` 就绪时调用 `everyinfra /instagram/hashtag_search` 取精确全网 `post_count`（作为 `primary_volume`），调用 TikHub `/api/v1/instagram/v2/general_search` 提取真实互动样本（`avg_likes`/`avg_comments`，计算 `avg_engagement`）与共现标签；未获取精确全网总帖数时主声量置 `0` 并在 `volume_caliber_note` 标注 `样本窗口口径`，绝不把当页条数伪造成全网总量。TikHub 失败且 Monid 可用时回退 `apify /apify/instagram-hashtag-scraper`（`resultsLimit <= 10`）。
   - **TikTok**：先用 TikHub `/api/v1/tiktok/app/v3/fetch_video_search_result` 取 Top-N 视频样本，从 `aweme_info.cha_list[].cid`、`aweme_info.text_extra[]`（`hashtag_name -> hashtag_id/cid`）与 `challenges[]` 宽容匹配（NFC + 去重音 + 小写）提取挑战 ID，再用 `fetch_hashtag_detail` 读取全网 `view_count`（`primary_volume`）与 `use_count`（`secondary_volume`）；失败时回退 Monid `mrscraper /tiktok/hashtag`，仍无挑战总量时按样本窗口口径将有效样本条数写入 `publish_count`。
   - **YouTube**：调用 TikHub `/api/v1/youtube/web_v2/get_general_search` 并传母语 `language_code`/`country_code`，解析多语种 `viewCountText`；失败回退 Monid `litescrape /youtube/search`；汇总 Top-N 样本累计播放量与命中视频数，口径标注 `Top-N 搜索样本累计播放量`。
3. **实网溯源字段**：`topic_radar_items` 持久化 `data_origin`（`offline_fixture` / `live_hybrid` / `live_tikhub` / `live_monid` / `manual_import`）、`volume_caliber_note` 与去敏后的 `sample_posts`（Top-N 帖子/视频）；实网刷新会覆盖旧离线种子的声量与口径，前端展示前一律经 `src/lib/text-sanitize.ts` 净化。
4. **Exa 母语语境拓词**：`POST /api/topic-radar/profiles/{profile_id}/exa-expand` 基于档案 `target_locale` / `country_code` 与五维母语词根构造原生语种查询（不翻译成中文），调用 `https://api.exa.ai/search`（`numResults <= 8`，带 `contents.highlights`），解析 `costDollars` 记账并提取带来源 URL/域名的原生 Hashtag 与母语短语；支持预览勾选转批量采集或 `auto_collect=true`。离线或未配 `EXA_API_KEY` 时诚实提示 `当前离线模式未启用实网语义拓词`。
5. **线上模式与边界**：生产默认离线；受控投产切换为 `COLLECTION_NETWORK_MODE=restricted` + `TOPIC_RADAR_PROVIDER=live_hybrid`，`COLLECTION_HTTP_PROXY_URL` 留空走腾讯云直连，`SCHEDULER_ENABLED=false` 保持自动全刷关闭。`/sources` 展示三引擎今日调用配额、美元消耗、余额探针与 D10 状态胶囊。

### 6.2 配额与美元成本硬熔断 SOP（`trend_provider_usage_ledger`）

1. **单一账本**：迁移 `202612230075_phase2_live_quota_ledger_and_provenance` 新建 `trend_provider_usage_ledger`，记录每次 TikHub / Exa / Monid 外呼的 `provider`、`operation`、`platform`、`endpoint`、UTC `usage_date`、`http_status`、`succeeded`、`cost_usd`、`latency_ms`、`error_code` 与 `created_at`；调用结束无论成功或失败都必须落账。
2. **外呼前硬熔断**：每次请求先执行 `outbound_policy` 校验（TikHub/Monid 校验 `tikhub_social`，Exa 校验 `exa_search`）并查询当日账本累计调用数与美元消耗：
   - 调用数达到 `TIKHUB_DAILY_CALL_LIMIT` / `EXA_DAILY_CALL_LIMIT` / `MONID_DAILY_CALL_LIMIT`；
   - 或 Monid 当日累计成本达到 `MONID_DAILY_BUDGET_USD`，或预估成本触及 `MONID_MAX_COST_PER_CALL_USD`；
   - 立即阻断外呼并返回结构化 HTTP `429`：`{"detail": {"code": "daily_quota_reached", "provider": "...", "message": "..."}}`，前端按 D10 映射为 `已达今日上限`。
3. **上游余额探针**：`POST /api/trend-workbench/sources/probe-balances` 在 `restricted` 且密钥就绪时查询 TikHub `get_user_info` 与 Monid `/v1/wallet/balance`，服务端 5 分钟内存缓存防频繁刷新；`/api/trend-workbench/sources/registry` 增量挂载 `phase2_live_engines`，只暴露布尔 `key_configured` 与余额/配额数值，绝不返回任何 API Key 或账号隐私。
4. **阈值调整与恢复 SOP**：
   - 阈值修改仅改部署机 `/opt/st-trend-workbench/.env` 中对应 `*_DAILY_CALL_LIMIT` / `MONID_DAILY_BUDGET_USD` / `MONID_MAX_COST_PER_CALL_USD`，经无回显操作注入，随后仅重建/滚动更新 `api` 与 `trend-workbench`；禁止写入 Git 或公开文档；
   - 达今日上限后系统不会绕过账本自动重试，待 UTC 次日自然重置或由管理员在核对上游余额与账本流水后提高阈值；非瞬时错误（出站策略拒绝）不自动重试；
   - 生产升级/迁移前必须先对 `st_trend_workbench_db` 执行 `pg_dump -Fc` 备份至 `/opt/st-trend-workbench/backups/`（`0600`），再执行 `alembic upgrade head` 至 `202612230075`；升级后通过 `/api/health` 核对 `schema_head="202612230075"`；
   - 验收脚本 `scripts/verify-prod-geo.mjs` 自适应 `offline` 与 `restricted` 模式：当线上为 `restricted` 时额外断言 `schema_head === "202612230075"`、`phase2_live_engines` 三引擎就绪且响应零密钥泄漏、存在 `data_origin=live_*` 且 `sample_posts` 非空的实网母婴词条。

## 7. 运行时代理与容器化说明

### 7.1 为什么移除静态 rewrites

`apps/trend-workbench/next.config.ts` 保留 `output: "standalone"`、`agentRules: false` 与 `allowedDevOrigins`，已移除静态 `rewrites(/api/:path* -> ...)`。原因是 Next.js standalone 构建会把 rewrite destination 在构建期固化进 `.next/routes-manifest.json`（例如固化为构建机上的 `http://localhost:8000/api/:path*`），导致容器运行时覆盖 `API_INTERNAL_URL` 不会生效。

### 7.2 运行时透明代理 Route Handler

`apps/trend-workbench/src/app/api/[...path]/route.ts` 导出 `dynamic = "force-dynamic"`、`runtime = "nodejs"` 及 `GET/POST/PATCH/PUT/DELETE/HEAD/OPTIONS`：

- **请求时读取上游**：每次请求在 handler 内读取 `process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"` 并去掉尾斜杠，运行期改环境变量即生效。
- **路径与查询串**：基于 `request.url` 原样保留 `pathname + search`。
- **请求转发**：保留 `Cookie`、`Authorization`、`Content-Type`（含 multipart boundary）、`Content-Length` 等头，移除 hop-by-hop 头并将 `Host` 设为上游主机；非 GET/HEAD 请求以 `request.body` + `duplex: "half"` 流式转发，二进制上传不损坏；`redirect: "manual"` 不自动跟随。
- **响应回传**：保留 `Content-Type`、`Content-Disposition`、`Cache-Control`、`ETag`、`Content-Length`，并通过 `getSetCookie()` 逐个回传全部 `Set-Cookie`（兼容回退 `get("set-cookie")`），二进制 `.xlsx` / `.csv` / `.md` / `.json` 原样流回。
- **上游不可达**：返回 `502` + `application/json`：`{"detail": "上游 API 网关不可达"}`。
- **Gzip 兜底**：Node `fetch` 自动解压 `gzip/br/deflate` 响应时，自动移除已失效的 `content-encoding` / 压缩态 `content-length`，避免下游解码错误或截断。

### 7.3 容器镜像与 Compose 编排

- **Dockerfile**：`apps/trend-workbench/Dockerfile` 采用 Node 22 alpine 多阶段构建，`apk add libc6-compat`，启用 `corepack` 并固定 `pnpm@9.15.4`，使用根 `pnpm-lock.yaml` 执行 `pnpm install --frozen-lockfile --filter trend-workbench...`，以 monorepo standalone 结构复制产物到 `/app` 与 `/app/apps/trend-workbench/.next/static`，以非 root 用户 `nextjs` 运行 `node apps/trend-workbench/server.js`，监听 `3002`；内置 `HEALTHCHECK` 探测 `http://127.0.0.1:3002/login` 返回 200。
- **独立生产编排（推荐）**：`configs/deploy/trend-workbench/docker-compose.prod.yml`（compose 项目名 `st_trend_workbench`，独立网络 `st_trend_workbench_internal` 与数据卷 `st_trend_workbench_postgres_data`，与 `data_achieve_scrapy` 完全解耦）：
  - `db`：`postgres:16-alpine`，不映射宿主机端口，`pg_isready` 健康检查；
  - `migrate`：复用 api 镜像执行 `alembic upgrade head`（当前 head `202612230075`），依赖 db healthy；
  - `api`：`APP_ENV=production`、`AUTH_COOKIE_SECURE`、`JWT_SECRET`、`DATABASE_URL`、`COLLECTION_NETWORK_MODE`、Phase 2 显式透传变量（`TOPIC_RADAR_PROVIDER`、`TIKHUB_API_KEY`、`TIKHUB_BASE_URL`、`EXA_API_KEY`、`MONID_API_KEY`、`MONID_BASE_URL`、`COLLECTION_HTTP_PROXY_URL`、`TIKHUB_DAILY_CALL_LIMIT`、`EXA_DAILY_CALL_LIMIT`、`MONID_DAILY_CALL_LIMIT`、`MONID_MAX_COST_PER_CALL_USD`、`MONID_DAILY_BUDGET_USD`，全部带安全默认值）与四个只读归档目录环境变量（`VOC_SPEC_DIR` / `VOC_ARTIFACTS_DIR` / `INSIGHT_VIRAL_DIR` / `INSIGHT_REPORTS_DIR`），对应 `:ro` 挂载，`/api/health` 健康检查；
  - `trend-workbench`：注入 `API_INTERNAL_URL=http://api:8000`、`JWT_SECRET`、`COLLECTION_NETWORK_MODE`（与后端模式同步用于前端展示），端口映射 `${TREND_WORKBENCH_BIND_IP:-127.0.0.1}:${TREND_WORKBENCH_PORT:-13302}:3002`（生产 `.env` 设 `172.20.0.1:13302` 仅供网关桥接访问）；
  - 环境变量模板：`configs/deploy/trend-workbench/.env.prod.example`；网关反代片段：`configs/deploy/trend-workbench/nginx-geo.luteos.com.conf`。
- **历史 Compose 覆盖文件**（腾讯云生产 A/B 的 `data_achieve_scrapy` 栈内挂载，仅供既有栈兼容）：`configs/deploy/scrapy/docker-compose.trend-workbench.yml` 在不修改既有 `docker-compose.yml` 的前提下：
  - 追加 `trend-workbench` 服务（`context: ../../..`, `dockerfile: apps/trend-workbench/Dockerfile`，`scrapy_internal` 网络），显式注入 `JWT_SECRET`（来自 `SCRAPY_JWT_SECRET`）、`API_INTERNAL_URL: http://api:8000`、`COLLECTION_NETWORK_MODE: offline` 与三个归档目录环境变量；
  - 为 `api` 服务补齐 `COLLECTION_NETWORK_MODE` 与三个归档目录环境变量；
  - 将三份冻结归档以 `:ro` 只读挂载到 `/app/readonly-snapshots/...`：
    - `voc_pipeline/artifacts/run-20261029-v2`
    - `insight_pipeline/tiktok_viral`
    - `tools/insight-reports/tiktok-viral-topic/2026-10-31`
- **本地一键开发脚本**：`scripts/dev-trend-workbench.sh` 校验 `JWT_SECRET`、`DATABASE_URL`、`API_INTERNAL_URL`、`COLLECTION_NETWORK_MODE` 与 `uv`/`pnpm`/`psql` 前置条件后，并行启动 `:8000` 后端与 `:3002` 前端，退出时通过 trap 自动清理双端进程。

## 8. 测试与启动命令

### 8.1 后端检查

```bash
cd apps/api
uv run ruff check src/data_intelligence_hub tests
uv run mypy src/data_intelligence_hub
uv run pytest -q
```

> 仓库当前 `pytest -q` 基线允许 4 个既有已知失败（见根目录 `AGENTS.md`）；新增改动须保证相关定向测试全部通过。

### 8.2 前端检查

```bash
pnpm --dir apps/trend-workbench exec tsc --noEmit
pnpm --dir apps/trend-workbench test
pnpm --dir apps/trend-workbench build
```

### 8.3 端到端测试

```bash
pnpm --dir apps/trend-workbench test:e2e
```

### 8.4 Docker Compose 启动与验证

```bash
ENV_FILE=/opt/data-achieve-scrapy/.env.production

docker compose --env-file "$ENV_FILE" \
  -f configs/deploy/scrapy/docker-compose.yml \
  -f configs/deploy/scrapy/docker-compose.trend-workbench.yml \
  up -d --build api trend-workbench

# 验证运行时代理穿透到 api:8000
curl -fsS http://127.0.0.1:3002/api/health
```

#### 8.4.1 独立生产栈（st_trend_workbench）启动与验证

```bash
# 生产 .env 参考 configs/deploy/trend-workbench/.env.prod.example
# （生产设 TREND_WORKBENCH_BIND_IP=172.20.0.1 仅供网关桥接；本地冒烟用 127.0.0.1）
docker compose --env-file .env.prod \
  -f configs/deploy/trend-workbench/docker-compose.prod.yml up -d --build

docker compose --env-file .env.prod \
  -f configs/deploy/trend-workbench/docker-compose.prod.yml \
  exec api python -m data_intelligence_hub.scripts.seed_topic_radar --admin-only

# 冒烟校验（宿主机端口默认 13302）
curl -fsS http://127.0.0.1:13302/api/health
curl -fsS http://127.0.0.1:13302/api/trend-workbench/voc/summary | head -c 200
curl -fsS http://127.0.0.1:13302/api/trend-workbench/virals/summary | head -c 200
curl -fsS http://127.0.0.1:13302/api/trend-workbench/sources/registry | head -c 200
```

#### 8.4.2 网关热加载上线 SOP（Inode 无损）

`geo.luteos.com` 反代片段位于 `configs/deploy/trend-workbench/nginx-geo.luteos.com.conf`（由生产网关按规范部署到 nginx 配置目录）。
- 更新配置文件时**先复制到同目录临时文件再原子重命名替换**，避免就地覆写产生半截内容；
- 热加载前先执行 `nginx -t` 校验语法，通过后再 `nginx -s reload`；reload 失败不重启网关，先回滚文件再 reload；
- 若网关容器通过 bind mount 挂载配置文件，替换文件会更换 inode，只 reload 不会生效，必须重建网关容器；
- 回滚：保留上一版配置副本（如 `nginx-geo.luteos.com.conf.bak`），原子替换回去后重新 `nginx -t && nginx -s reload`。

#### 8.4.3 公网生产验收脚本（`scripts/verify-prod-geo.mjs`）

仓库提供零硬编码凭据的公网巡检脚本，凭据仅从临时环境变量注入，不写入仓库或日志：

```bash
VERIFY_BASE_URL="https://geo.luteos.com" \
VERIFY_ADMIN_EMAIL="<admin-email>" \
VERIFY_ADMIN_PASSWORD="<admin-password>" \
node scripts/verify-prod-geo.mjs
```

覆盖项：TLS 证书链与主机名匹配、未登录 `/dashboard` 精确 `404`、未登录 `/topic-radar` 跳转 `/login?next=%2Ftopic-radar`、登录 Cookie `HttpOnly + Secure + SameSite=lax`、11 个前端视图 `200`、`/api/health` schema（自适应 offline `202612220074` / restricted `202612230075`）、232+ 条话题雷达数据与 6 国×8 品类矩阵、`.xlsx` 导出 15 列表头与 7 条标准 DataValidation 下拉规则（覆盖 D/E/F/G/H/K/L 列）、`voc/summary`（423 条 canonical / `g7_status=BLOCKED` / 12 条 FC）、`virals/summary`（288 条视频）、简报与 Markdown 导出、双身份草稿、`sources/registry`（offline 4/90 离线采集器；restricted 校验 `phase2_live_engines` 三引擎就绪、`schema_head=202612230075` 与零密钥泄漏，并核验存在 `data_origin=live_*` 且含非空 `sample_posts` 的实网母婴词条）以及登出 `204` 清 Cookie。

### 8.5 本地开发启动

```bash
export JWT_SECRET="<replace-with-shared-secret>"
export DATABASE_URL="postgresql://<db_user>:<db_password>@localhost:5432/<db_name>"
./scripts/dev-trend-workbench.sh
```

启动后访问：

- 业务工作台：<http://localhost:3002>（未登录自动跳转 `/login`，使用与 `apps/api` 一致的账号会话）
- 工程运维控制台：<http://localhost:3001/topic-radar>
