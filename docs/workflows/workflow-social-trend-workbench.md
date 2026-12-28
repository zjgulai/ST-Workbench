---
name: social-trend-workbench-workflow
description: "欧洲母婴社媒工作台（apps/trend-workbench，:3002 / geo.luteos.com）v4.2 Powertools Craft (Surgical Polish) 操作手册：涵盖 64px 顶栏 5 项一级胶囊与 SpringSegmentedTabs 二级子导航（覆盖全部 9 个业务路由）、双原型布局纪律（概览/档案/遥测看板页 3 HeroKpiCard vs 高频表格与作业页紧凑摘要条）、Crisp Light/Slate Dark 单调蓝阶双主题与双密度、5 个精密可视化原语与 /icon.svg、默认登录落地 /overview（上升趋势真实性校准）与 11 大预设业务视图、紧凑 #Hashtag 导出与 IG 紧凑词干、飞书《欧洲SEO关键词》seoImportMachine 三档自主权导入、MC 键盘极速分拣（J/K/1/2/3/Z）+ 5 秒 UndoToastBar 与外置底栏 ResizableDrawer、/watchlist 4 条快速批、/sources 分时遥测仪表盘、内容洞察四页 Wave R2/R3 精修（含 briefDraftStorage 与 7 态 draftSignoffMachine）、三引擎实网采集与配额熔断账本、seed 实网保护、迁移 head 202612240076、运行时代理、独立生产部署与 v4.2 公网验收脚本。"
---

# 欧洲母婴社媒工作台（Social Trend Workbench）v4.2 Powertools Craft (Surgical Polish) 操作手册

面向欧洲母婴社媒选词、MC 人工分拣、重点监测与内容参考的业务工作台（`apps/trend-workbench`，本地默认 `:3002`，公网 `https://geo.luteos.com`），现已全面升级为 **v4.0 Powertools Craft** 架构。本文覆盖 64px 五项顶栏胶囊壳层、双主题/双密度设计体系、11 大预设业务视图、本地启动、PostgreSQL 迁移与种子初始化（含 seed 实网保护）、15/19 列紧凑 `#Hashtag` 标准底表规范、SEO 三档自主权导入 SOP、MC 键盘分拣与可调宽语境抽屉、`/sources` 分时遥测看板、内容洞察四页工作流、三引擎实网与配额熔断账本、运行时代理、Docker Compose 部署及 v4.0 公网验收。

> 全栈铁律：**不做跨语言机翻，“翻译了就变味了”；平台原生口径绝不跨平台混加；离线夹具与受限样本不等于全网真相；机器输出趋势判据与草稿，最终选词、选题与发布须经人工拍板。**

## 1. 双前端职责边界

| 维度 | `apps/scraper-console`（工程采集控制台） | `apps/trend-workbench`（欧洲母婴社媒工作台） |
|---|---|---|
| 端口 | `:3001` | `:3002`（公网 `https://geo.luteos.com`） |
| 使用者 | 工程 / 运维 / 采集治理人员 | 各品线 MC、社媒运营、红人 BD、广告投手与内容策略师 |
| 核心职责 | 平台目录、采集任务、Source/TaskRun、运行时状态、Provider 实测、通道与系统运维 | Hashtag 词库与全景仪表盘、MC 三键分拣、词库统计总览、重点监测与日更、品线词根档案、采集连接与额度、2027 内容洞察参考 |
| 欧洲话题雷达入口 | `/topic-radar`（工程编排、调度与原始采集任务视角） | `/topic-radar`（15/19 列底表治理、SEO 粘贴导入、MC 筛选与监测视角） |
| 导航与默认落地 | 工程运维导航 | v4.0 `64px` 顶栏严格 5 项一级胶囊（`总览` / `词库` / `词根与监测` / `内容洞察` / `额度`）+ `SpringSegmentedTabs` 二级胶囊子导航（取代旧版 `240px` 左侧栏），覆盖全部 9 个业务路由；登录后默认落地 `/overview`（词库统计总览） |
| 文案与壳层约束 | 工程运维导航 | 支持 Crisp Light / Slate Dark 双主题（`data-theme`）与 Comfortable / Compact 双密度（`data-density`，零 FOUC）；禁用 `shellNoSignal` 伪实时词与工程黑话、禁止 Emoji、渐变、`<canvas>` 与 `/dashboard`，非透明度显式禁用态（`opacity: 1`），`6px` 纯 CSS 状态圆点与 `tabular-nums`，纯实色 `/icon.svg` Favicon，内置 5 个精密数据可视化原语（`HeroKpiCard`、`SparklinePrimitive`、`DiscreteMatrixHeatmap`、`HealthBlockTimeline`、`DonutDistributionCard`） |
| 鉴权 | `JWT_SECRET` 校验，fail-closed | 同样校验 `JWT_SECRET`（`src/middleware.ts`），排除 `/api/*` 供同源代理直通；`#129` 门禁对 `/dashboard` 及 `/dashboard/*` 在鉴权前直接返回 404 |
| 关联文档 | [欧洲多语种话题雷达（Topic Radar）](./workflow-europe-topic-radar.md) | 本文档；业务口径见 [PRD v2.0](./prd-eu-sns-hashtag-auto-collection.md) |

两个前端共享同一个 FastAPI 后端（`apps/api`，`:8000`）与 PostgreSQL；`apps/trend-workbench` 所有浏览器请求均走同源相对路径 `/api/*`，由运行时 Route Handler 转发到 `API_INTERNAL_URL`，不直接跨域调用后端。

## 2. 环境变量表

下表列出运行与开发所需变量。**严禁在仓库、文档、Compose 文件或命令历史中写入明文密钥、服务器 IP 或真实账号**；密钥仅通过本机环境变量或部署机受控 `.env` 文件 / 密钥管理系统注入。

| 变量名 | 适用端 | 必填 | 默认值 / 说明 |
|---|---|---|---|
| `JWT_SECRET` | 前端 / 后端 | 是 | HS256 JWT 验签与签发密钥，前后端必须完全一致；`trend-workbench` 中间件在缺失时 fail-closed 跳转 `/login`。生产 Compose 通过 `SCRAPY_JWT_SECRET` 映射注入。 |
| `DATABASE_URL` | 后端 | 是 | PostgreSQL 连接串，格式 `postgresql://<db_user>:<db_pass>@<host>:5432/<db_name>`；后端 ORM 同步路径自动转换为 `postgresql+psycopg://`。 |
| `API_INTERNAL_URL` | 前端（运行时） | 否 | 默认 `http://localhost:8000`；动态代理 `/api/*` 的**运行时**上游地址。容器编排中设为 `http://api:8000`。尾斜杠自动规整。 |
| `NEXT_PUBLIC_API_URL` | 前端（可选兜底） | 否 | 仅作 `API_INTERNAL_URL` 未设置时的兜底或客户端显式覆盖；本地与默认生产容器保持为空，使浏览器走同源 `/api/*` 以正确透传 HttpOnly Cookie。 |
| `COLLECTION_NETWORK_MODE` | 后端 / 前端展示 | 否 | 默认 `offline`。只接受 `offline` 或 `restricted`（**不存在** `unrestricted` 模式，未知值导致配置校验失败）。 |
| `TOPIC_RADAR_PROVIDER` | 后端 | 否 | 默认 `offline`；可选 `offline` / `live_hybrid` / `tikhub` / `monid`。`COLLECTION_NETWORK_MODE=offline` 时强制锁定 `offline`；缺对应密钥时安全回退 `offline`。 |
| `TIKHUB_API_KEY` | 后端（实网） | 实网必填 | TikHub 社交检索与挑战/标签详情密钥；仅由运行环境注入，禁止入库或日志回显。 |
| `TIKHUB_BASE_URL` | 后端（实网） | 否 | 默认 `https://api.tikhub.io`；通过 Compose 显式透传。 |
| `EXA_API_KEY` | 后端（实网） | 实网按需 | Exa 母语语境语义拓词密钥；未配置时 `exa-expand` 诚实返回 D10 受限提示。 |
| `MONID_API_KEY` / `MONID_BASE_URL` | 后端（实网） | 实网按需 | Monid 钱包余额与 `/v1/run` 网关密钥与地址（默认 `https://api.monid.ai`），单次强制注入 `maxCost`。 |
| `COLLECTION_HTTP_PROXY_URL` | 后端（实网） | 否 | 默认空（生产容器直连）；仅本地实网金丝雀按需设为显式代理，禁止硬编码代理凭据。 |
| `TIKHUB_DAILY_CALL_LIMIT` | 后端（配额熔断） | 否 | 默认 `200`；当日 UTC 调用流水达到上限后阻断外呼并返回 `429 daily_quota_reached`。 |
| `EXA_DAILY_CALL_LIMIT` | 后端（配额熔断） | 否 | 默认 `100`；同上。 |
| `MONID_DAILY_CALL_LIMIT` / `MONID_DAILY_BUDGET_USD` | 后端（配额熔断） | 否 | 默认 `50` 次 / `$1.00` 日预算；任一触顶即阻断外呼。 |
| `MONID_MAX_COST_PER_CALL_USD` | 后端（配额熔断） | 否 | 默认 `0.05`；每次 `POST /v1/run` 强制注入 `maxCost`，防止单次失控扣费。 |
| `SCHEDULER_ENABLED` | 后端调度 | 否 | 默认 `false`；生产受控投产保持自动全刷关闭，改由人工触发或重点监测队列按需执行。 |
| `COLLECTION_HTTP_GRANTS` | 后端 | 否 | 默认 `[]`；可控 HTTP 采集器的 JSON 数组白名单（见 §6）。 |
| `VOC_SPEC_DIR` / `VOC_ARTIFACTS_DIR` | 后端 / 归档路径 | 否 | 容器内指向只读挂载 `/app/readonly-snapshots/voc_pipeline/spec` 与 `/app/readonly-snapshots/voc_pipeline/artifacts/run-20261029-v2`；本地默认解析仓库内对应目录。 |
| `INSIGHT_VIRAL_DIR` | 后端 / 归档路径 | 否 | 容器内指向 `/app/readonly-snapshots/insight_pipeline/tiktok_viral`；本地默认解析仓库内对应目录。 |
| `INSIGHT_REPORTS_DIR` | 后端 / 归档路径 | 否 | 容器内指向 `/app/readonly-snapshots/insight-reports/tiktok-viral-topic/2026-10-31`；本地默认解析仓库内对应目录。 |
| `SCRAPY_JWT_SECRET` | Compose 编排 | Compose 必填 | 既有生产编排使用的密钥变量名，映射为容器内 `JWT_SECRET`。 |
| `AUTH_COOKIE_SECURE` | 后端 | 否 | 本地 HTTP 开发为 `false`；生产 HTTPS 默认 `true`（Compose `SCRAPY_AUTH_COOKIE_SECURE`）。 |
| `SEED_DEMO_EMAIL` / `SEED_DEMO_PASSWORD` / `SEED_FORCE_RESET_PASSWORD` | 种子脚本 | 否 | 仅从环境变量注入，用于初始化或按需重置演示/生产管理员账号；严禁将真实账号或密码写入仓库、Compose 或文档。 |
| `TREND_WORKBENCH_PORT` | Compose 宿主机端口 | 否 | 默认 `3002`，映射到容器 `3002` 端口。 |
| `PORT` / `HOSTNAME` | 前端容器 | 否 | 镜像内固化 `PORT=3002`、`HOSTNAME=0.0.0.0`。 |

本地开发环境变量示例（使用占位符，请按实际环境替换）：

```bash
export JWT_SECRET="<replace-with-shared-secret>"
export DATABASE_URL="postgresql://<db_user>:<db_pass>@localhost:5432/<db_name>"
export API_INTERNAL_URL="http://127.0.0.1:8000"
export COLLECTION_NETWORK_MODE="offline"
export TOPIC_RADAR_PROVIDER="offline"
```

## 3. PostgreSQL 迁移与欧洲六国母婴种子初始化

### 3.1 单一线性 head 迁移

Alembic 迁移保持**单一线性 head**（每个迁移文件只挂一条父链，禁止多头分叉）。执行：

```bash
cd apps/api
uv sync
uv run alembic heads      # 确认仅输出一条 (head)，当前为 202612240076
uv run alembic upgrade head
```

- 当前 head 为 `202612240076`（`202612240076_seo_mapping_and_product_lines`，父迁移 `202612230075_phase2_live_quota_ledger_and_provenance`）。
- `202612240076` 为 `topic_radar_items` 新增 4 个可空列：`product_line`（所属品线，40 字符）、`sub_scenario`（功能/场景细分，120 字符）、`english_ref`（英语翻译参考，300 字符）、`seo_seed_keyword`（来源 SEO 词，300 字符）；升级回填仅匹配已知品类规范别名，未知、空、非数组或无法解析的品类保持 `NULL`，不伪造默认品线，避免污染五品线统计。

### 3.2 欧洲 6 国 + Global × 5 大品线 15 细分品类种子（幂等）

`seed_topic_radar` 幂等初始化欧洲 6 国 + Global（`de-DE` / `fr-FR` / `es-ES` / `it-IT` / `en-GB` / `pl-PL` / `Global`）的 `mother_baby` 产品档案与 15 列 Hashtag 地图底表，覆盖 5 大品线（吸奶器(P0)、喂养(P0)、婴幼儿(P0)、服纺(P1)、家纺与出行(P1)）与 15 细分品类（吸奶器、乳房按摩仪；奶瓶清洗机、奶瓶消毒机、暖奶器；婴儿监视器、白噪音机、吸鼻器；哺乳内衣、吸奶器内衣、托腹带、瑜伽球；婴儿背带、孕妇枕、婴儿推车），包含德语、法语、英语、波兰语等母语词根，并包含处于“待 MC 筛选”状态的 SEO 转化演示候选词（`source_type=import`、`status=candidate`、`data_origin=manual_import`、`auto_update_enabled=False`，带 `product_line` / `sub_scenario` / `english_ref` / `seo_seed_keyword`）：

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
- 若数据库尚无 demo workspace，脚本会创建示例账号与 demo 工作区；已有 demo workspace 时沿用既有账号。示例账号与密码仅由环境变量 `SEED_DEMO_EMAIL`、`SEED_DEMO_PASSWORD`（`SEED_FORCE_RESET_PASSWORD=true` 时重置既有管理员密码）参数化注入，严禁写入 Compose 或文档。
- 全程默认在 `COLLECTION_NETWORK_MODE=offline` 下通过确定性离线夹具完成，不会发起外网请求。

### 3.3 seed 对 `live_hybrid` 实网数据的保护规则

幂等重跑 `seed_topic_radar` 或 `_upsert_curated_hashtag` 时，必须严格保护真实实网证据与人工决策：

- 若数据库现有词条的 `data_origin` 为 `live_hybrid`（或任意 `live_*` 实网来源），**绝对禁止**离线种子覆盖其 `primary_volume`、`secondary_volume`、`sample_posts`、`raw_metrics`、`heat_score`、`heat_trend`、`last_collected_at`、`data_origin`、`volume_caliber_note`、`status`、`auto_update_enabled`、`usage_priority` 等字段；
- 仅允许回填缺失的 `product_line` / `sub_scenario` / `english_ref`（以及为空时的 `seo_seed_keyword`）；
- 主流程中的 `promoted_ids` / `batch_classify_items` 同样不得覆盖 `live_*` 词条的人工/实网状态；离线 `collect=True` 路径也不得污染已存在的实网词条；
- 种子中的 YouTube 词条主口径统一为 `视频量`（`primary_volume` 对应视频数，`raw_metrics.view_count` 作播放量参考）；不得用种子重写任何既有实网指标。

## 4. 15 列标准底表与 19 列 SEO 扩展导出规范

欧洲社媒话题雷达采用《欧洲社媒 Hashtag 地图及使用指南》标准底表，工作表名为 `欧洲社媒 Hashtag 地图及使用指南`。

### 4.1 15 列固定列序

| 列 | 表头 | 说明 / 校验 |
|---|---|---|
| A | `Hashtag` | 紧凑原生语种标签（`format_hashtag_display` 与前端 `formatHashtag` 统一去除内部空格与连字符，如 `#mouchebébé`、`#KarmieniePiersią`）；Unicode NFC 规范化、去首尾空白、去前导 `#` 生成 `normalized_key`（完整保留欧洲原生变音字符 `ä ö ü ß é è ê ñ ç ą ć ę ł ń ó ś ź ż` 等，不使用 casefold 改写 `ß`）；原始带空格 SEO 短语原样保存在第 19 列 `来源SEO关键词`（`seo_seed_keyword`）。 |
| B | `标签含义` | 中文业务释义，不超过 500 字符；空值显式展示 `未标注`。 |
| C | `话题量` | 主声量数值，按平台原生口径写入；无值显示 `不可获取` 或 `未测`。 |
| D | `近期热度趋势` | **下拉校验**：`快速上升` / `稳定上升` / `稳定` / `下降` / `待观察`。 |
| E | `适用国家` | **下拉校验**：`UK` / `FR` / `DE` / `IT` / `ES` / `PL` / `Global`（兼容存量 `NL`）。 |
| F | `社媒平台` | **下拉校验**：`IG` / `TT` / `YT` / `FB`（自动采集覆盖 IG/TT/YT；FB 为手工存量兼容）。 |
| G | `话题量统计口径` | **下拉校验**：`帖子量` / `视频量` / `浏览量` / `其他` / `不可获取`（默认 IG=帖子量、TT=浏览量、YT=视频量、FB=其他/手工）。 |
| H | `标签类型` | **下拉校验**：11 类标签枚举（品牌词、品类词、产品词、功能卖点词、用户需求词、使用场景词、人群标签、情感价值词、热点趋势词、Campaign词、竞品词，以 `topic_radar_constants.py` 为准）。 |
| I | `适用品类` | 多值分隔列表（顿号/逗号等）；v2.0 覆盖 5 大品线 15 细分品类，兼容历史 8 大核心品类别名。 |
| J | `目标人群` | 多值目标人群列表。 |
| K | `品牌/品类相关性` | **下拉校验**：`高` / `中` / `低`。 |
| L | `使用优先级` | **下拉校验**：`P0必须使用` / `P1重点推荐` / `P2灵活选用` / `P3观察研究` / `不建议使用`。 |
| M | `适用营销渠道` | 多值渠道：`红人营销` / `UGC` / `官方社媒` / `Campaign` / `社媒广告` / `PR传播`。 |
| N | `数据更新时间` | 最近一次更新或采集时间。 |
| O | `负责人` | 业务责任人 / 品线 MC 负责人。 |

### 4.2 核心规则

- **Unicode NFC、紧凑 `#Hashtag` 与原生语种**：导入、展示与导出前统一执行 NFC 规范化并保留原生语言（德/法/西/意/英/波兰语等），**不做机器翻译**，禁止把自动机翻文本写回 `Hashtag` 字段；`Hashtag` 展示与 15/19 列 Excel 首列统一去除内部空格与连字符（零空格），Instagram 检索同步使用紧凑词干对接上游，并保留幂等库内紧缩助手 `compact_spaced_topic_items`（保留 `live_*` 与非零声量词条，不丢失实网证据）。
- **安全去重**：同一 `(workspace, platform, locale, normalized_key)` 只保留一条记录，同词条再次导入或采集时按更高热度 / 最新指标更新，不产生重复行。
- **下拉校验（共 7 条规则）**：导出 `.xlsx` 时在 `D / E / F / G / H / K / L` 列（对应 `近期热度趋势 / 适用国家 / 社媒平台 / 话题量统计口径 / 标签类型 / 品牌·品类相关性 / 使用优先级`）自动写入 **7 条标准 DataValidation 下拉规则**（`topic_radar_constants.py` 的 `EXCEL_DROPDOWN_ENUMS`，导出 XML 为 `<dataValidations count="7">` 含 7 个 `<dataValidation>` 元素）；导入时同样按服务端枚举校验并返回拒绝明细，不以客户端表格内容代替服务端校验。
- **导入导出入口**：
  - 导出：`GET /api/topic-radar/items/export?format=xlsx`（也支持 `csv` 带 UTF-8 BOM、`json`）；下载响应保留 `Content-Disposition`、`Content-Type` 与二进制字节流，经运行时 `/api/*` 代理原样透传。
  - 导入：`POST /api/topic-radar/items/import`（`multipart/form-data` 上传 `.xlsx`）；代理层流式转发请求体并完整保留 `multipart/form-data; boundary=...` 与二进制内容。
- **手工维护边界**：自动采集平台为 `instagram`、`youtube`、`tiktok`；`FB` 仅作为手工导入与底表治理兼容，不宣称自动采集、不消耗自动额度。

### 4.3 19 列 SEO 扩展导出（可选 `include_seo_cols`）

在 15 列标准底表之后可选追加 4 个 SEO 扩展列（合计 19 列）：

| 列序（19 列模式） | 表头 | 字段 | 说明 |
| :---: | :--- | :--- | :--- |
| **P（16）** | `所属品线` | `product_line` | 5 大品线标准值；未知/空保持空，不伪造默认品线 |
| **Q（17）** | `功能/场景细分` | `sub_scenario` | 细分功能/场景或品类细分 |
| **R（18）** | `英语翻译参考` | `english_ref` | 英语参考仅作语义对照 |
| **S（19）** | `来源SEO关键词` | `seo_seed_keyword` | 导入时的原始 SEO 短语 |

- 导出与列表均支持 `product_line` 过滤；`GET /api/topic-radar/items/export?...&include_seo_cols=true` 输出 19 列，默认或 `include_seo_cols=false` 保持 15 列。
- JSON 导出同步包含 4 个 SEO 字段；19 列 `.xlsx` / `.csv` 再次导入时可回填保留这 4 个字段。

## 5. v4.0 Powertools Craft 页面操作指南

### 5.0 64px 五项顶栏胶囊、二级子导航、双主题/双密度与 11 大预设业务视图

v4.0 移除旧版 `240px` 常驻左侧栏，采用 `64px` 粘性顶栏 **5 项一级分段胶囊** + 按需渲染的 `SpringSegmentedTabs` 二级胶囊子导航，完整覆盖全部 9 个业务路由（路由 URL 全部保持不变）：

| 顶栏一级胶囊（5 项） | 二级胶囊子导航 | 页面标题（`<h1>`） | 路由 | 定位 |
| :--- | :--- | :--- | :--- | :--- |
| **总览** | 无 | 词库统计总览 | `/overview` | **默认登录落地页**：3 KPI、7×15 热力矩阵、5 品线环图、原生口径平台表与真实性校准上升榜 |
| **词库** | 无 | Hashtag 词库 | `/topic-radar` | 零竖线底表、SEO 三档导入 FSM、品线全景统计与 MC 键盘待筛池 |
| **词根与监测** | 词根档案 | 品线词根档案 | `/profiles` | 5 大品线与 15 细分品类绑定、五维母语词根与 Exa 社区拓词 |
| | 重点监测 | 定时更新管理 | `/watchlist` | 重点监测队列、防抖乐观自动更新开关、体量变化与批次调度 |
| **内容洞察** | 用户原声 | 用户痛点原声 | `/voc` | 真实母婴评论原声与 `<16ms` 瞬时复制开场白（只读归档） |
| | 热门视频 | 热门视频拍法参考 | `/virals` | `J/K` 切行拍法表与三段基线时间轴拆解（只读归档） |
| | 选题单 | 选题单 | `/briefs` | 汇集多页证据、支持 `localStorage` 自动保存与跨页锚点合并 |
| | 脚本草稿 | 脚本草稿 | `/drafts` | `SpringSegmentedTabs` 双栏/单栏切换、当地合规披露隔离与 7 态定稿锁 |
| **额度** | 无 | 数据连接与今日额度 | `/sources` | 分时采集遥测热力图、5×28 健康时间线、双联环图、事件明细与折叠诊断 |

- **顶栏右侧全局控制**：提供密度切换（`comfortable` / `compact`，`data-density`）、主题切换（Powertools Crisp Light / Slate Dark，`data-theme`，首帧脚本零 FOUC）、全局刷新按钮（TanStack Query `invalidateQueries`）与账号登出；左侧提供 `WorkspaceSwitcher` 与边界状态指示。
- **默认登录落地 `/overview`**：`DEFAULT_AUTHENTICATED_ROUTE = "/overview"`，登录成功后默认进入「词库统计总览」；未登录访问任意业务页跳转 `/login`；`/dashboard` 与 `/dashboard/*` 在鉴权前直接返回 `404`。
- **11 大预设业务视图**（位于 `/topic-radar`）：在默认「欧洲总地图」全量视图之外，提供横向滚动吸附的 11 个一键快捷视图——主题视图 4 个（**必带与重点推荐** `must_use`、**高热与上升趋势** `trending`、**按国家分组** `by_country`、**按品类分组** `by_category`）+ 市场快捷视图 7 个（**英国 `UK`**、**法国 `FR`**、**德国 `DE`**、**意大利 `IT`**、**西班牙 `ES`**、**波兰 `PL`**、**全球 `Global`**）；当前预设通过 URL 参数 `preset=...` 保持，可叠加国家、平台、品线、细分品类、优先级、渠道等筛选。

### 5.1 `/topic-radar` Hashtag 词库

页面顶部使用 `SpringSegmentedTabs` 提供三个视图标签：默认 `词库地图`（底表总表）、`?view=candidates` `待 MC 筛选`、`?view=analytics` `品线全景统计`。

- **超净无竖线底表总表**：支持精简 8 列 / 完整 15 列切换，零竖向边框、水平发丝线与 `54px` 舒适行高；全圆角搜索胶囊与实色筛选胶囊支持按国家、平台、品线、细分品类、标签类型、优先级、营销渠道、数据来源与新鲜度组合筛选，完整兼容热力图钻取参数（`product_line` / `sub_category` / `country` / `data_origin` / `preset` / `view`）；状态列用 `6px` `.status-dot` + 文本，话题量列采用右对齐 `.num-stacked-cell` + `VolumeDeltaPulse`；单条刷新由 `X-Idempotency-Key` 与 8 秒进程内并发合并去重锁（`REFRESH_DEDUPE_TTL_SECONDS = 8.0`）保护连点不重复扣费，返回 `previous_primary_volume`、`volume_delta` 与 `deduped`。
- **飞书《欧洲SEO关键词》框选粘贴导入 SOP（`seoImportMachine` 三档自主权）**：
  1. 在飞书只读表《欧洲SEO关键词》中框选多行数据区域，按 `Cmd+C` / `Ctrl+C` 复制（或准备 `.xlsx` / `.csv` / `.tsv` 文件）；
  2. 在「Hashtag 词库」点击「从 SEO 词表导入」（或由 `/overview`、全景缺口格通过 `?action=seo-import` 自动打开，关窗时仅剥离 `action` 并保留全部筛选参数），打开导入弹窗；弹窗草稿由 `seoImportMachine` 自动持久化至 `localStorage`；
  3. 粘贴多行内容或上传 `.xlsx` / `.csv`，可选设置默认国家/品线/英语对照后点击「识别并生成预览」；
  4. 后端 `POST /api/topic-radar/seo-keywords/parse` 返回紧凑零空格 `#Hashtag`（保留欧洲母语变音符、`/` 复合词自动拆分）与 `quota_estimate`（`total_platform_pairs`、`p0_platform_pairs`、`existing_in_workspace_count`、`remaining_daily_calls`、`network_mode`，零外部配额消耗）；
  5. 在弹窗内通过 `SpringSegmentedTabs` 选择三档入库自主权：
     - **`defer` 仅存待筛（0 额度）**：零外部调用、零配额消耗；写入 `candidate` 待筛状态且不开启自动更新，不覆盖已有 `live_*` 实网词条；
     - **`live_p0_only` 仅查核心词（默认推荐）**：先全量落库，仅对 P0 核心词条执行实时采集，兼顾时效与配额；
     - **`live_now` 立即全量查询**：先落库，再按单批上限（`MAX_LIVE_SEO_BATCH = 10`）执行实时查询；如遇配额触顶返回 HTTP `429 daily_quota_reached`，`seoImportMachine` 自动切入 `quota_fallback` 态，支持一键无损改走 `defer`（0 额度）落库，绝不伪造成功。
- **手工补词与标准底表导入**：支持批量添加原生关键词与上传 15/19 列 `.xlsx` / `.csv`（服务端逐行枚举校验并给出拒绝明细）。

### 5.2 品线全景统计（`/topic-radar?view=analytics`）

聚合后端 `GET /api/topic-radar/analytics/summary`：

1. **上半部《欧洲 7 市场 × 5 大品线(P0/P1) 离散热力缺口矩阵》**（`product_line_country_matrix`）：
   - 7 个市场（`UK / FR / DE / IT / ES / PL / Global`）× 5 大品线，采用 `--heat-0..4` 离散色块展示 `已保留词数 (重点监测数)`；
   - 0 词空白格显式标示并支持点击直达 SEO 导入弹窗（自动预填对应国家与品线）；未知品类不伪造归入任何品线。
2. **下半部《五大品线 MC 梳理进度》与《各社媒平台原生口径统计》**：
   - 使用 `DonutDistributionCard`（`size={168}`、`layout="split"`、`--cat-1..5` + 15 格迷你离散进度条）展示总采 / MC 保留 / 重点监测 / 待判断，一键跳转 `/topic-radar?view=candidates`；
   - 零竖线 4 平台原生口径表严格分离 **IG（帖子量）**、**TT（视频浏览量）**、**YT（视频量 + 样本播放量参考）**、**FB（存量手工维护）**，绝不跨平台混加不同量纲。

### 5.3 各品线 MC 待筛候选池（`/topic-radar?view=candidates`）与 `ResizableDrawer` 可调宽抽屉

- **键盘极速分拣队列与 5 秒 `UndoToastBar`**：
  - 接入 `useTriageCommandQueue`：支持 `J` / `ArrowDown` 与 `K` / `ArrowUp` 切换候选行、`Enter` / `Space` 开关抽屉、候选态 `1`（保留+监测）/ `2`（仅保留）/ `3`（剔除）与 `Z` 撤销（在表单输入控件内自动忽略快捷键）；
  - 每次分拣通过 FIFO 异步命令缓冲 `<16ms` 乐观更新并弹出 **5 秒实色 `UndoToastBar`**，5 秒内点击撤销或按 `Z` 调用后端幂等恢复分拣前的 `status`、`usage_priority`、`auto_update_enabled` 与 `owner_name` 快照；同时支持批量指派 `品线 MC 负责人`。
- **三键状态语义**（`POST /api/topic-radar/items/batch-classify` 与单条 `PATCH /api/topic-radar/items/{id}`）：

| 按钮 / 快捷键 | `mc_action` | 状态与优先级结果 | 自动日更 | 后续流向 |
| :--- | :--- | :--- | :--- | :--- |
| **保留+监测（`1`）** | `retain_monitor` | `status=monitored`；未显式指定时按品线自动赋 `P0必须使用`（P0 品线）或 `P1重点推荐`（P1 品线），缺省回退 `P1重点推荐` | 开启（`auto_update_enabled=True`；**FB 强制关闭**且 `next_scheduled_at=None`） | 进入正式词库与重点监测日更队列 |
| **仅保留（`2`）** | `retain_only` | `status=monitored` | 关闭（`auto_update_enabled=False`、`next_scheduled_at=None`） | 留在正式词库、不日更、离开候选池 |
| **剔除（`3`）** | `exclude` | `status=archived`、`usage_priority=不建议使用` | 关闭（`auto_update_enabled=False`、`next_scheduled_at=None`） | 可逆归档、离开候选池、不物理删除 |

- **`ResizableDrawer` 可调宽语境核对抽屉**（替代旧版固定 420px 抽屉）：
  - 默认宽度 `460px`，支持左侧 `12px` 透明热区在 `380–680px` 范围指针拖拽（`4px` 启动迟滞、`440px / 580px` `±10px` 磁吸停靠、拖拽中按 `Escape` 回滚至起始宽度，宽度持久化到 `localStorage`）；
  - 顶部优先展示核心话题量与净化后的 **热门原帖参考**（标题、作者、互动数据、发布日期、共现标签及原帖外链），供 MC 数秒内核对母语语境；
  - 下方可编辑所属品线、功能/场景细分、英语翻译参考、来源 SEO 词、MC 负责人与 15 列属性；底部提供立即刷新（FB 禁用）、归档、写选题与保存修改。

### 5.4 `/overview` 词库统计总览（默认登录落地页）

- **第 1 层（3 张 `HeroKpiCard`）**：`词库总标签`（`6px` 圆点拆解已保留 / 待 MC 筛选 / 手工补录）、`实时已验量标签`、`重点监测与必带词`。
- **第 2 层（`DiscreteMatrixHeatmap`）**：《欧洲 7 市场 × 15 细分品类词库热力矩阵》，右上 `SpringSegmentedTabs` 瞬时切换 `保留词量` / `实时热度` / `重点监测`，点击任意单元格带参数钻取至 `/topic-radar`。
- **第 3 层（`DonutDistributionCard`）**：《五大品线词量分布与 MC 梳理进度》（`size={168}`、`layout="split"`、`--cat-1..5` + 15 格迷你进度块）。
- **第 4 层（零竖线平台原生口径表 + 真实性校准上升榜）**：严格分离 IG/TT/YT/FB 量纲；上升趋势榜（及后端 `get_overview` `rising_hashtags`）经过真实性校准——剔除归档项与负增量离线种子，按 `live_*` 实网已验优先、`快速上升` 优于 `稳定上升`、热度与主声量降序展示，提供 `[去写选题]` 跳转 `/briefs?item_id=...`。

### 5.5 `/watchlist` 定时更新管理

- 收敛为无大 KPI 卡的单行紧凑统计摘要条（`日更监测中 / 24h 内新鲜 / 超期待补采 / 今日剩余额度`，`0 .num-hero`，首行 `Y <= 270px`）+ 全圆角搜索/筛选胶囊 + 零竖线监测主表（`6px` 新鲜度圆点、`.num-stacked-cell` + `VolumeDeltaPulse`、防抖乐观 `auto_update_enabled` 开关与非透明禁用态）+ 底部批次运行历史表；手动批处理默认 `4 条（快速批）`。
- 自动更新资格：仅 `status=monitored`、`auto_update_enabled=True`、非 `archived` 且非 Facebook 的词条进入每日调度队列（`POST /api/topic-radar/scheduler/run`）；Facebook 词条静默标明 `手工维护（不支持自动抓取）`。

### 5.6 `/profiles` 品线词根档案

- 顶部 3 张 `HeroKpiCard`（`品线档案总数`、`母语词根覆盖`、`关联精选标签`）+ `34% / 66%` 分栏工作区（左侧无边框 `var(--bg-subtle)` 品线栈配 `--cat-*` 圆点与覆盖条，右侧单层白底卡片）。
- 管理 5 大品线（P0/P1）与 15 细分品类绑定及五维母语词根（`audience` / `pain_points` / `scenarios` / `selling_points` / `product_attributes`）；支持档案探索采集与 Exa 母语社区拓词（`POST /api/topic-radar/profiles/{profile_id}/exa-expand`，不翻译成中文，附来源域名锚点核验可信度）。

### 5.7 `/sources` 数据连接与今日额度（v4.0 分时遥测仪表盘）

- 消费只读遥测接口 `GET /api/trend-workbench/sources/telemetry?window_days=7&events_limit=30`（按 `workspace_id` 严格隔离，仅聚合 `trend_provider_usage_ledger`，零新增迁移、零外部调用、零密钥/令牌泄漏）及余额探针 `POST /api/trend-workbench/sources/probe-balances`（服务端 5 分钟缓存）。
- **第 1 层（3 张 `HeroKpiCard`）**：`今日采集请求`（含 `6px` 圆点成功/失败/跳过拆解与 12 桶 `SparklinePrimitive`）、`今日配额使用率`（调用量/上限、费用/日上限与均次费用）、`通道可用总余额`（右上支持窗口切换 `7 天 / 14 天 / 30 天` 与非透明禁用 `刷新余额`）。
- **第 2 层（7×24 `DiscreteMatrixHeatmap`）**：《分时采集用量热力图》（168 格），右上 `SpringSegmentedTabs` 切换 `调用次数` / `费用`（`$0.0000` 精度浮层）。
- **第 3 层（5×28 `HealthBlockTimeline`）**：覆盖 `TikHub · Instagram`、`TikHub · TikTok`、`TikHub · YouTube`、`Monid · IG 总量校准`、`Exa · 母语社区拓词` 5 条固定通道 × 28 个离散状态槽与右侧 `tabular-nums` 成功率。
- **第 4 层（双联 `DonutDistributionCard`）**：左卡 `调用分布`、右卡 `费用分布`，分别以 `--cat-1`（TikHub）、`--cat-2`（Monid）、`--cat-3`（Exa）实色分段呈现。
- **第 5 层（零竖线近期采集事件明细表）**：展示时间、引擎与平台、`6px` `.status-dot` 状态、延迟（`ms`）、操作与单次费用，动态文本经 `sanitizeText` 净化。
- **第 6 层（默认折叠底层诊断）**：底部默认关闭的 `<details>` 内保留 `<AdvancedDiagnostics />`，确保首屏零工程黑话、零密钥字段。

### 5.8 内容洞察四页 v4.2 工作流（`/voc`、`/virals`、`/briefs`、`/drafts`）

四页归入顶栏「内容洞察」分组的二级 `SpringSegmentedTabs` 子导航，已在 v4.2（Wave R2/R3）统一收敛为 `36px` 单行紧凑摘要条（`0 .num-hero`）、扁平单层边框（`maxBorderDepth <= 1`）与全站反黑话：

1. **`/voc` 用户痛点原声**：读取 `VOC_ARTIFACTS_DIR` 只读归档；`36px` 摘要条精确对账 423 条与四角分布 + 切入角度/品线/渠道筛选（统一 `婴幼儿(P0)` 品线口径，全面清除旧 `婴幼儿护理(P1)`）；服务端固定 `20` 条/页分页（`limit=20&offset=...`，`scrollHeight <= 2800px`）+ 双列高密度原声卡片，无边框口播开场白条支持 `<16ms` 瞬时 `[复制开场白]`，`line-clamp-3` 原声支持一键带入 `/briefs?voc_id=...`；右上「样本来源说明」抽屉如实披露样本边界。
2. **`/virals` 热门视频拍法参考**：读取 `INSIGHT_VIRAL_DIR` 与 `INSIGHT_REPORTS_DIR` 只读归档；`36px` 摘要条显式区分常青日常样本（224 条）与节日标记样本（64 条）；左侧 `42%` 零竖线扁平拍法表支持 `J/K` 键盘切行，右侧 `58%` 单层拆解卡由后端缓存 `default_mechanism_detail` 驱动实现首屏零等待三段基线时间轴直出（`00-03s` / `03-15s` / `15-30s`）、`[复制拍法提纲]`、参考视频样本、评论互动案例及 `[用此拍法建选题单]`。
3. **`/briefs` 选题单**：`36px` 摘要条 + `36% / 64%` 单层编辑区；裸访问默认自动选中首条真实选题单（消除空白占位与空态误报），全页仅保留页头右上角唯一蓝色主按钮 `+ 新建选题单`；通过 `briefDraftStorage` 自动保存本地草稿至 `localStorage`，跨页补充 `?item_id` / `?voc_id` / `?viral_cluster` 素材锚点时无损保留已键入正文并去重合并新锚点；人工确认通过后生成达人种草稿与品牌官方稿并跳转 `/drafts`，绝不自动发布。
4. **`/drafts` 脚本草稿**：`36px` 摘要条（合规标识去重）+ `SpringSegmentedTabs` 视图切换（`双栏并排对照` / `达人种草稿单栏` / `品牌官方稿单栏`）；移除内部固定高度滚动锁，采用 `2 列 x 6 行` 同步 CSS Grid（12 个直接子元素，`00-03s` 开场等关键行实现 `0px` 横向对齐）与单一可编辑 Hashtag 栏（支持删除芯片与回车追加），每栏独立展示当地广告合规披露条（`Anzeige / Werbung`、`Collaboration commerciale`、`Publicidad`、`Pubblicità`、`Współpraca reklamowa`）并支持 `<16ms` 复制；底部 `定稿核对` 由 7 态 `draftSignoffMachine` 严格守护，未勾满 4 项时以非透明禁用态锁定定稿按钮，定稿锁定后全部输入切入只读态，仅保留复制与 `导出 Markdown`。

### 5.9 各品线 MC 录屏 + 语音选词规则 SOP 协作机制

1. **录屏 + 语音口述**：各品线 MC 在 `/topic-radar?view=candidates` 筛选候选并打开 `ResizableDrawer` 可调宽抽屉核对原帖时录屏口述：保留/仅保留/剔除的依据、母语原词与误译“变味”案例、当地真实搜索与打标习惯、易混淆词根及正反例。
2. **沉淀规则与提示文档**：业务/产品整理为《品线选词规则 SOP》与提示文档（词根分类、适用国家与平台、优先级建议、反例清单），内部归档并脱敏，不进入公开仓库。
3. **迭代词表与档案**：将确认的词根补充到 `/profiles` 品线词根档案（绑定所属品线与细分品类），并通过 SEO 粘贴导入与候选池筛选持续修正词表和档案。
4. **批次复盘**：结合 `mc_triage_progress`、全景仪表盘 0 词空白格与 `/overview` 缺口提醒，按周/批次复盘补词与规则迭代。

## 6. 实网 Provider 切换、三引擎架构与配额熔断 SOP

默认运行在 `COLLECTION_NETWORK_MODE=offline`，所有话题检索经确定性离线夹具完成。切到真实上游必须按以下顺序执行，**不得绕过 collector 抽象层**：

1. **切换网络模式**
   - 在运行环境（本地 shell 或部署机受控 `.env` + Compose 显式 `environment:` 列表）设置：
     ```dotenv
     COLLECTION_NETWORK_MODE=restricted
     ```
   - 禁止使用 `unrestricted`；任何未知模式都会导致配置校验失败。生产 Compose 必须把变量名显式列在 `api` 服务的 `environment:` 中（仅写 `.env` 而未在列表声明不会进入容器）。

2. **配置 Provider 密钥**
   - 按选用的固定上游 Provider 注入对应凭据（`TIKHUB_API_KEY`、`EXA_API_KEY`、`MONID_API_KEY` 等），只经运行环境 secret 注入，禁止提交到 Git 或在文档/日志中回显。
   - 凭据缺失必须在 Provider 状态或采集结果中体现为 `config-gated` / `pending_quota`，不得把空结果标记为已验证成功。

3. **配置可控 HTTP 白名单（如涉及）**
   - 若启用 `generic_web` / `public_feed` / `ecommerce_product_page` / `ecommerce_product_discovery` 等可控 HTTP 采集器，需通过 `COLLECTION_HTTP_GRANTS` JSON 数组显式授予服务端批准，每项包含：
     - `collector_type`：固定枚举；
     - `hosts`：1–5 个精确主机名（不支持通配符与隐式子域）；
     - `expires_at`：带时区 ISO 8601 有效期；
     - `max_requests`（1–50）、`max_domains`（1–5）、`timeout_seconds`（>0 且 <=60）。
   - 同一 `collector_type` 只能且必须有一条有效批准配置；禁止 IP、URL userinfo、非 HTTP(S)、非默认端口、`.onion`、本地主机名。超过 5 个主机须分批改配置、重启并显式复核。

4. **注册并选择 `TopicDataProvider`**
   - 实现符合 `TopicDataProvider` 协议（`name: str` + `async def search(query: TopicSearchQuery) -> list[TopicCandidate]`）的实网 Provider。
   - 在初始化注册阶段调用 `register_topic_provider("<provider_name>", factory)`；采集配置传入 `"provider": "<provider_name>"` 或设置 `TOPIC_RADAR_PROVIDER` 即可切换，业务路由与 Service 代码无需改动。
   - 所有采集必须经 `collector 抽象层` 执行并落库为 `Source -> CollectionTask -> TaskRun -> RawRecord`，再由服务层聚合去重为 `topic_radar_items`。遵守 `provider_call=false`：业务路由、Agent 与 UI 不得直接调用第三方 Provider。

5. **架构约束与红线**
   - `COLLECTOR_REGISTRY` 维持 90 个采集器，`TIKHUB_ENDPOINT_MAP` 维持 62 个端点，不修改 `configs/*.lock.json`。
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
   - **Instagram**：`MONID_API_KEY` 就绪时调用 `everyinfra /instagram/hashtag_search` 取精确全网 `post_count`（作为 `primary_volume`，口径 `帖子量`），调用 TikHub `/api/v1/instagram/v2/general_search` 提取真实互动样本（`avg_likes`/`avg_comments`，计算 `avg_engagement`）与共现标签；未获取精确全网总帖数时主声量置 `0` 并在 `volume_caliber_note` 标注 `样本窗口口径`，绝不把当页条数伪造成全网总量。TikHub 失败且 Monid 可用时回退 `apify /apify/instagram-hashtag-scraper`（`resultsLimit <= 10`）。
   - **TikTok**：先用 TikHub `/api/v1/tiktok/app/v3/fetch_video_search_result` 取 Top-N 视频样本，从 `aweme_info.cha_list[].cid`、`aweme_info.text_extra[]`（`hashtag_name -> hashtag_id/cid`）与 `challenges[]` 宽容匹配（NFC + 去重音 + 小写）提取挑战 ID，再用 `fetch_hashtag_detail` 读取全网 `view_count`（`primary_volume`，口径 `浏览量`）与 `use_count`（`secondary_volume`）；失败时回退 Monid `mrscraper /tiktok/hashtag`，仍无挑战总量时按样本窗口口径将有效样本条数写入 `publish_count`。
   - **YouTube**：调用 TikHub `/api/v1/youtube/web_v2/get_general_search` 并传母语 `language_code`/`country_code`，解析多语种 `viewCountText`；失败回退 Monid `litescrape /youtube/search`；主口径对齐研讨会为 **视频量（`video_count`）**，同时汇总 Top-N 样本累计播放量（`raw_metrics.view_count`）作参考，口径标注 `Top-N 搜索样本累计播放量`。
3. **实网溯源字段**：`topic_radar_items` 持久化 `data_origin`（`offline_fixture` / `live_hybrid` / `live_tikhub` / `live_monid` / `manual_import`）、`volume_caliber_note` 与去敏后的 `sample_posts`（Top-N 帖子/视频）；实网刷新会覆盖旧离线种子的声量与口径，但 `seed_topic_radar` 重跑与 defer 导入不得反向覆盖实网词条（见 §3.3）；前端展示前一律经 `src/lib/text-sanitize.ts` 净化。
4. **Exa 母语语境拓词**：`POST /api/topic-radar/profiles/{profile_id}/exa-expand` 基于档案 `target_locale` / `country_code` 与五维母语词根构造原生语种查询（不翻译成中文），调用 `https://api.exa.ai/search`（`numResults <= 8`，带 `contents.highlights`），解析 `costDollars` 记账并提取带来源 URL/域名的原生 Hashtag 与母语短语；支持预览勾选转批量采集或 `auto_collect=true`。离线或未配 `EXA_API_KEY` 时诚实提示未启用实网语义拓词。
5. **线上模式与边界**：生产默认离线；受控投产切换为 `COLLECTION_NETWORK_MODE=restricted` + `TOPIC_RADAR_PROVIDER=live_hybrid`，`COLLECTION_HTTP_PROXY_URL` 留空走直连，`SCHEDULER_ENABLED=false` 保持自动全刷关闭。`/sources` 展示三引擎今日调用配额、美元消耗、余额探针与 D10 状态胶囊。

### 6.2 配额与美元成本硬熔断 SOP（`trend_provider_usage_ledger`）

1. **单一账本**：迁移 `202612230075_phase2_live_quota_ledger_and_provenance` 新建 `trend_provider_usage_ledger`，记录每次 TikHub / Exa / Monid 外呼的 `provider`、`operation`、`platform`、`endpoint`、UTC `usage_date`、`http_status`、`succeeded`、`cost_usd`、`latency_ms`、`error_code` 与 `created_at`；调用结束无论成功或失败都必须落账。后续迁移 `202612240076_seo_mapping_and_product_lines` 扩展 SEO 治理列，不改变账本结构。
2. **外呼前硬熔断**：每次请求先执行 `outbound_policy` 校验（TikHub/Monid 校验 `tikhub_social`，Exa 校验 `exa_search`）并查询当日账本累计调用数与美元消耗：
   - 调用数达到 `TIKHUB_DAILY_CALL_LIMIT`（默认 200） / `EXA_DAILY_CALL_LIMIT`（默认 100） / `MONID_DAILY_CALL_LIMIT`（默认 50）；
   - 或 Monid 当日累计成本达到 `MONID_DAILY_BUDGET_USD`（默认 `$1.00`），或预估成本触及 `MONID_MAX_COST_PER_CALL_USD`（默认 `$0.05`）；
   - 立即阻断外呼并返回结构化 HTTP `429`：`{"detail": {"code": "daily_quota_reached", "provider": "...", "message": "..."}}`，前端按 D10 映射为 `已达今日上限`。
3. **上游余额探针**：`POST /api/trend-workbench/sources/probe-balances` 在 `restricted` 且密钥就绪时查询 TikHub `get_user_info` 与 Monid `/v1/wallet/balance`，服务端 5 分钟内存缓存防频繁刷新；`/api/trend-workbench/sources/registry` 增量挂载 `phase2_live_engines`，只暴露布尔 `key_configured` 与余额/配额数值，绝不返回任何 API Key 或账号隐私。
4. **阈值调整与恢复 SOP**：
   - 阈值修改仅改部署机受控环境文件（仓库外、权限受限）中对应 `*_DAILY_CALL_LIMIT` / `MONID_DAILY_BUDGET_USD` / `MONID_MAX_COST_PER_CALL_USD`，经无回显操作注入，随后仅重建/滚动更新 `api` 与 `trend-workbench`；禁止写入 Git 或公开文档；
   - 达今日上限后系统不会绕过账本自动重试，待 UTC 次日自然重置或由管理员在核对上游余额与账本流水后提高阈值；非瞬时错误（出站策略拒绝）不自动重试；
   - 生产升级/迁移前必须先对 `st_trend_workbench_db` 执行 `pg_dump -Fc` 备份至部署机受控备份目录（`0600`），再执行 `alembic upgrade head` 至 `202612240076`；升级后通过 `/api/health` 核对 `schema_head="202612240076"`；
   - 验收脚本 `scripts/verify-prod-geo.mjs` 自适应 `offline` 与 `restricted` 模式：当线上为 `restricted` 时额外断言 `schema_head === "202612240076"`、`phase2_live_engines` 三引擎就绪且响应零密钥泄漏、存在 `data_origin=live_*` 且 `sample_posts` 非空的实网母婴词条。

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
  - `migrate`：复用 api 镜像执行 `alembic upgrade head`（当前 head `202612240076`），依赖 db healthy；
  - `api`：`APP_ENV=production`、`AUTH_COOKIE_SECURE`、`JWT_SECRET`、`DATABASE_URL`、`COLLECTION_NETWORK_MODE`、`SCHEDULER_ENABLED`、Phase 2 显式透传变量（`TOPIC_RADAR_PROVIDER`、`TIKHUB_API_KEY`、`TIKHUB_BASE_URL`、`EXA_API_KEY`、`MONID_API_KEY`、`MONID_BASE_URL`、`COLLECTION_HTTP_PROXY_URL`、`TIKHUB_DAILY_CALL_LIMIT`、`EXA_DAILY_CALL_LIMIT`、`MONID_DAILY_CALL_LIMIT`、`MONID_MAX_COST_PER_CALL_USD`、`MONID_DAILY_BUDGET_USD`，全部带安全默认值）与只读归档目录环境变量（`VOC_SPEC_DIR` / `VOC_ARTIFACTS_DIR` / `INSIGHT_VIRAL_DIR` / `INSIGHT_REPORTS_DIR`），对应 `:ro` 挂载，`/api/health` 健康检查；
  - `trend-workbench`：注入 `API_INTERNAL_URL=http://api:8000`、`JWT_SECRET`、`COLLECTION_NETWORK_MODE`（与后端模式同步用于前端展示），端口映射 `${TREND_WORKBENCH_BIND_IP:-127.0.0.1}:${TREND_WORKBENCH_PORT:-13302}:3002`（生产将 `TREND_WORKBENCH_BIND_IP` 设为宿主机网关桥接地址，本地冒烟保持 `127.0.0.1`）；
  - 环境变量模板：`configs/deploy/trend-workbench/.env.prod.example`；网关反代片段：`configs/deploy/trend-workbench/nginx-geo.luteos.com.conf`。
- **历史 Compose 覆盖文件**（既有 `data_achieve_scrapy` 栈兼容）：`configs/deploy/scrapy/docker-compose.trend-workbench.yml` 在不修改既有 `docker-compose.yml` 的前提下：
  - 追加 `trend-workbench` 服务（`context: ../../..`, `dockerfile: apps/trend-workbench/Dockerfile`，`scrapy_internal` 网络），显式注入 `JWT_SECRET`（来自 `SCRAPY_JWT_SECRET`）、`API_INTERNAL_URL: http://api:8000`、`COLLECTION_NETWORK_MODE: offline` 与归档目录环境变量；
  - 为 `api` 服务补齐 `COLLECTION_NETWORK_MODE` 与归档目录环境变量；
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

> 仓库当前 `pytest -q` 基线允许 4 个既有已知失败（见根目录 `AGENTS.md`）；新增改动须保证相关定向测试全部通过，不将基线失败误报为新增回归。

### 8.2 前端检查

```bash
pnpm --dir apps/trend-workbench typecheck
pnpm --dir apps/trend-workbench test
pnpm --dir apps/trend-workbench build
```

### 8.3 端到端测试

```bash
pnpm --dir apps/trend-workbench test:e2e
```

### 8.4 Docker Compose 启动与验证

```bash
# 使用部署机受控环境文件（仓库外，权限受限）
ENV_FILE="<deploy-env-file>"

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
# （生产将 TREND_WORKBENCH_BIND_IP 设为宿主机网关桥接地址；本地冒烟保持 127.0.0.1）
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
VERIFY_ADMIN_EMAIL="<admin-login>" \
VERIFY_ADMIN_PASSWORD="<admin-secret>" \
node scripts/verify-prod-geo.mjs
```

覆盖项：TLS 证书链与主机名匹配、`GET /icon.svg` 200 且零 CSS/SVG 渐变、未登录 `/dashboard` 精确 `404`、未登录 `/topic-radar` 跳转 `/login?next=%2Ftopic-radar`、登录 Cookie `HttpOnly + Secure + SameSite=lax`、全部 9 个受保护业务路由（及 `?view=analytics` / `?view=candidates`）`200` + 唯一 `<h1>` + SSR 零工程黑话、`/api/health` schema（`202612240076`）、5 大品线 × 15 细分品类与 35 格矩阵、`POST /api/topic-radar/seo-keywords/parse` 返回 `quota_estimate` + 紧凑零空格 Hashtag + 零配额消耗、15 列与 19 列 `.xlsx` 导出 7 条标准 DataValidation 下拉规则（覆盖 D/E/F/G/H/K/L 列）+ 首列紧凑 `#Hashtag` 零空格校验（同时兼容 `sharedStrings.xml` 与 `inlineStr`）、`voc/summary` 与 423 条自然原声、`virals/summary` 与 F1 三段拆解、`overview` 展示文本零黑话、选题单与 Markdown 导出、脚本草稿、`GET /api/trend-workbench/sources/telemetry?window_days=7` 分时遥测结构（12 桶 sparkline / 168 格热力图 / 5×28 健康时间线 / 3 引擎分布）与递归零密钥泄漏校验、`sources/registry`（offline 4/90 离线采集器；restricted 校验 `phase2_live_engines` 三引擎就绪、`schema_head=202612240076` 与零密钥泄漏，并核验存在 `data_origin=live_*` 且含非空 `sample_posts` 的实网母婴词条）以及登出 `204` 清 Cookie。

v4.2 新增 4 项公网硬门禁（累计 37/37 校验）：
1. `Unauth GET /login -> 200 cleanroom (zero dev seed hint)`：校验未登录 `/login` 返回 HTTP `200` 且 HTML 零 `seed-topic-radar.sh`、`本地开发种子`、`NEXT_PUBLIC_SHOW_DEV_HINTS` 泄漏。
2. `Four-endpoint workspace topic truth parity (active_total == retained + pending)`：并发核验 `/api/trend-workbench/overview`、`/api/topic-radar/analytics/summary`、`/api/topic-radar/items?limit=1`、`/api/topic-radar/items?status=candidate&limit=1` 的 `topic_counts` 与 `total` 完全一致。
3. `sources/telemetry?window_days=7` 事件文案卫生：校验 `recent_events[*].operation_label` 非空且不含 snake_case，`status_detail` 不含 `http_402` 或 `HTTP 402 · http_402`。
4. `voc/summary` 品线枚举一致性：校验 `product_line_breakdown` 不含 `婴幼儿护理(P1)` 且标签集合严格等于 `EXPECTED_PRODUCT_LINES`（含 `婴幼儿(P0)`）。

### 8.5 本地开发启动

```bash
export JWT_SECRET="<replace-with-shared-secret>"
export DATABASE_URL="postgresql://<db_user>:<db_pass>@localhost:5432/<db_name>"
./scripts/dev-trend-workbench.sh
```

启动后访问：

- 欧洲母婴社媒工作台：`http://localhost:3002`（未登录自动跳转 `/login`，登录后默认落地 `/overview` 词库统计总览；使用与 `apps/api` 一致的账号会话）
- 工程采集控制台：`http://localhost:3001/topic-radar`
