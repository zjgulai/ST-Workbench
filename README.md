---
name: data-intelligence-hub-readme
description: "ST-Workbench 项目总入口：双台架构（欧洲母婴社媒工作台 apps/trend-workbench :3002 / geo.luteos.com 与工程采集控制台 apps/scraper-console :3001 + FastAPI 后端 apps/api :8000），覆盖社媒 SEO 选词、欧洲 6 国 + Global × 5 大品线 15 细分品类、飞书《欧洲SEO关键词》框选粘贴转 Hashtag、11 大预设业务视图、MC 三键人工筛选闭环、TikHub + Monid + Exa 三引擎实网采集与配额熔断账本、2027 内容洞察延伸层，以及本地启动、PostgreSQL 迁移、质量检查命令与文档导航。"
---

# ST-Workbench（Social Trend Workbench）

面向欧洲母婴出海的社媒选词与数据采集工作台。ST-Workbench 采用**双台架构**：业务侧面向欧洲母婴运营、红人 BD、广告投手与内容策略师；工程侧面向研发与运维的采集治理、调度与数据底座。

## 双台架构总览

| 工作台 | 目录 | 默认本地端口 | 使用对象与职责 |
|---|---|---|---|
| **欧洲母婴社媒工作台** | `apps/trend-workbench` | `:3002`（公网 `https://geo.luteos.com`） | 业务选词主战场：Hashtag 词库、词库全景仪表盘、各品线 MC 待筛候选池、词库统计总览、重点监测与日更、品线词根档案，以及 2027 内容洞察参考层 |
| **工程采集控制台** | `apps/scraper-console` | `:3001` | 研发 / 运维 / 采集治理：平台目录、任务与运行记录、Provider 状态与通道运维 |
| **统一后端 API** | `apps/api` | `:8000` | FastAPI、collector 抽象层、话题雷达服务、三引擎 Provider 与配额熔断账本 |
| **数据库与迁移** | PostgreSQL 16 + Alembic | — | 单一线性迁移链；当前仓库 head 为 `202612240076` |

两个前端共享同一个 FastAPI 后端与 PostgreSQL 数据库。`apps/trend-workbench` 的浏览器请求统一走同源相对路径 `/api/*`，由运行时 Route Handler 代理到 `API_INTERNAL_URL`。

## 面向业务：欧洲母婴社媒工作台

### 业务定位：社媒 SEO 选词，抢占搜索入口

- **抢占搜索入口**：围绕欧洲 6 国（`UK` / `FR` / `DE` / `IT` / `ES` / `PL`）+ `Global` 的母婴原生搜索词与社媒标签，统一服务红人营销、社媒广告、官方社媒、UGC、Campaign 与 PR 传播六大渠道。
- **不做跨语言机翻——“翻译了就变味了”**：机器直译不符合当地用户的真实搜索与打标习惯。系统原样保留母语原生变音字符（德语 `ä ö ü ß`、法语/西语 `é è ê ñ ç`、波兰语 `ł ą ę ś ć ó ż ź` 等），禁止把自动机翻文本写回 `Hashtag`；最终选词由各品线 MC 结合原帖语境人工核对。

### 市场 × 品线 × 15 细分品类

- **7 个市场口径**：`UK` 英国、`FR` 法国、`DE` 德国、`IT` 意大利、`ES` 西班牙、`PL` 波兰、`Global` 全球。
- **5 大品线（P0 / P1）× 15 细分品类**：

| 品线 | 优先级 | 细分品类（共 15 个） |
|---|---|---|
| **吸奶器(P0)** | P0 | 吸奶器、乳房按摩仪 |
| **喂养(P0)** | P0 | 奶瓶清洗机、奶瓶消毒机、暖奶器 |
| **婴幼儿(P0)** | P0 | 婴儿监视器、白噪音机、吸鼻器 |
| **服纺(P1)** | P1 | 哺乳内衣、吸奶器内衣、托腹带、瑜伽球 |
| **家纺与出行(P1)** | P1 | 婴儿背带、孕妇枕、婴儿推车 |

### 核心业务闭环

1. **飞书《欧洲SEO关键词》只读表框选粘贴转 Hashtag**
   - 在飞书只读表《欧洲SEO关键词》中框选多行直接复制粘贴，或上传 `.xlsx` / `.csv` / `.tsv`；自动识别中文表头（国家、品线、细分品类、功能/场景细分、英语翻译参考、本地语 SEO 词等）或无表头列位。
   - 自动派生紧凑 `#Hashtag`（保留原生变音字符与大小写；`/` 复合词拆分；本地语缺失时按英语参考回退），默认目标平台为 `IG / TT / YT`，支持逐行调整。
   - 两种入库模式：**`defer` 先存入词库（不耗额度）**，零外部调用进入各品线 MC 待筛候选池；**`live_now` 存入并立即查实时热度**，先落库再仅对本次触及的前 10 条候选执行实时查询，超出单批上限的候选留待后续，失败或配额不足如实报错、不伪造成功。
2. **11 大预设业务视图**
   - 在默认「欧洲总地图」全量视图之外，提供 4 个主题快捷视图（必带与重点推荐、高热与上升趋势、按国家分组、按品类分组）+ 7 个市场快捷视图（`UK / FR / DE / IT / ES / PL / Global`），一键切换筛选与分组视角。
3. **各品线 MC 三键人工筛选闭环**
   - 在《各品线 MC 待筛候选池》对候选词执行三键分拣：**`保留+监测`**（转入重点监测并开启日更，自动补齐品线优先级）、**`仅保留`**（留在正式词库、不日更、离开候选池）、**`剔除`**（标记不建议使用并归档，可逆、不物理删除），支持批量指派 `品线 MC 负责人`。
   - 点击候选行从右侧滑出 **420px 语境核对抽屉**，顶部优先展示净化后的 **热门原帖参考（Top 3）**（标题、作者、互动数据、共现标签、原帖链接），帮助 MC 在数秒内核对母语语境是否“变味”。
4. **词库全景仪表盘**
   - 通栏主表《欧洲 6 国 + Global × 5 大品线(P0/P1) 关键词梳理与重点监测统计表》展示每格 `已保留词数 (重点监测数)`；0 词空白格显式标红并支持点击预填国家与品线直达 SEO 词表导入。
   - 配套《各品线 MC 人工筛选与重点监测进度》（总采 / MC 保留 / 重点监测 / 待判断，一键进入待筛池清零）与《各社媒平台原生口径统计》。
5. **平台原生统计口径，绝不跨平台混加不同量纲**
   - **IG**：主口径 `帖子量`（辅：样本平均互动量）。
   - **TT**：主口径 `浏览量`（辅：关联作品发布总量）。
   - **YT**：主口径 `视频量`（附：样本累计播放量参考）。
   - **FB**：仅存量导入与手工维护，永远不走自动爬虫出网，不耗自动采集额度。
   - 跨平台只允许汇总“条目数”，严禁把帖子量、浏览量、视频量直接相加。
6. **重点监测日更职责**
   - 仅 `重点监测 + 已开启自动更新 + 非 FB` 的词条进入每日更新队列；`仅保留` 与 `deferred` 候选不自动消耗日更额度；Facebook 词条显式标注手工维护边界。
7. **TikHub + Monid + Exa 三引擎实网采集与配额熔断账本**
   - 通过 collector 抽象层与 `TopicDataProvider` 协议实现 TikHub、Monid、Exa 三引擎受控实网采集（`live_hybrid`），离线模式或密钥缺失时安全回退 `offline`。
   - 所有外呼统一记入 PostgreSQL 账本表 `trend_provider_usage_ledger`（调用次数、美元成本、HTTP 状态、耗时、错误码）；外呼前按 `TIKHUB_DAILY_CALL_LIMIT`、`EXA_DAILY_CALL_LIMIT`、`MONID_DAILY_CALL_LIMIT`、`MONID_DAILY_BUDGET_USD`、`MONID_MAX_COST_PER_CALL_USD` 硬熔断，触发时返回 HTTP `429 daily_quota_reached`。
   - **幂等种子保护**：`seed_topic_radar` 重跑时绝不覆盖 `live_hybrid` / `live_*` 实网词条的声量、原帖样本、来源与人工决策字段，仅回填缺失的 SEO 扩展元数据。
8. **2027 内容洞察延伸层**（导航分组「内容洞察参考 (2027)」）
   - 热门视频参考（`/virals`）、用户痛点原声（`/voc`）、选题单（`/briefs`）、脚本草稿（`/drafts`），衔接已保留的高热 `Hashtag` 与产品档案证据，输出可供人工审校的选题与脚本草稿。
9. **选词规则 SOP 沉淀机制**
   - 支持各品线 MC 通过“录屏 + 语音讲解”口述选词判断与“语境变味”案例，由业务/产品协作沉淀为词根与规则/提示文档，再迭代回产品档案与词库。

### 工作台导航

| 导航分组 | 页面 | 路由 |
|---|---|---|
| **Hashtag 采集与统计** | Hashtag 词库 | `/topic-radar` |
| Hashtag 采集与统计 | 词库统计总览（默认登录落地页） | `/overview` |
| Hashtag 采集与统计 | 重点监测与日更 | `/watchlist` |
| Hashtag 采集与统计 | 品线词根档案 | `/profiles` |
| Hashtag 采集与统计 | 采集连接与额度 | `/sources` |
| **内容洞察参考 (2027)** | 热门视频参考 | `/virals` |
| 内容洞察参考 (2027) | 用户痛点原声 | `/voc` |
| 内容洞察参考 (2027) | 选题单 | `/briefs` |
| 内容洞察参考 (2027) | 脚本草稿 | `/drafts` |

## 面向研发与运维

### 关键目录

```text
apps/api/                       FastAPI 后端、collector 抽象层、调度与数据库迁移
apps/trend-workbench/           欧洲母婴社媒工作台（业务主台，:3002）
apps/scraper-console/           工程采集控制台（研发运维台，:3001）
apps/web/                       历史洞察应用（生产仅内部保留）
configs/deploy/trend-workbench/ 独立生产编排、环境变量模板与网关反代片段
configs/deploy/scrapy/          既有 DIH 生产编排与 edge Nginx
scripts/                        种子、开发启动、迁移校验与公网验收脚本
docs/                           API、架构、PRD、操作手册与运维文档
opendesign/design-systems/      工程侧设计规范
```

### 本地启动

```bash
# 1. 后端（apps/api :8000）
cd apps/api
uv sync
uv run alembic heads          # 单一线性 head：202612240076 (head)
uv run alembic upgrade head
uv run uvicorn data_intelligence_hub.main:app --reload --port 8000

# 2. 可选：幂等写入欧洲 6 国 + Global 的 5 大品线演示档案与底表（不触发外呼）
cd ../..
./scripts/seed-topic-radar.sh --no-collect

# 3. 欧洲母婴社媒工作台（apps/trend-workbench :3002）
pnpm install --frozen-lockfile
pnpm --dir apps/trend-workbench dev

# 4. 工程采集控制台（apps/scraper-console :3001）
pnpm --dir apps/scraper-console dev
```

也可使用一键开发脚本（需先导出 `JWT_SECRET`、`DATABASE_URL`，可选 `API_INTERNAL_URL` 与 `COLLECTION_NETWORK_MODE=offline`）：

```bash
./scripts/dev-trend-workbench.sh
```

启动后访问：

- 欧洲母婴社媒工作台：`http://localhost:3002`（未登录跳转 `/login`，登录后默认落地 `/overview`；`/dashboard` 在鉴权前硬返回 404）
- 工程采集控制台：`http://localhost:3001`

### 外访安全默认值

本地采集默认 `COLLECTION_NETWORK_MODE=offline`，不发送真实外部请求；仅接受 `offline` 与 `restricted`，不存在 `unrestricted` 模式。实网三引擎默认关闭；凭据通过运行环境变量注入，严禁写入仓库、Compose 模板或文档。详见 [采集外访安全边界](docs/standards/collection-outbound-safety.md)。

### 质量检查与测试命令

```bash
# 后端（apps/api）
cd apps/api
uv run ruff check .
uv run mypy src
uv run pytest -q
uv run alembic heads

# 欧洲母婴社媒工作台（apps/trend-workbench）
pnpm --dir apps/trend-workbench typecheck
pnpm --dir apps/trend-workbench test
pnpm --dir apps/trend-workbench build
pnpm --dir apps/trend-workbench test:e2e

# 工程采集控制台（apps/scraper-console）
pnpm --dir apps/scraper-console test
pnpm --dir apps/scraper-console exec tsc --noEmit
pnpm --dir apps/scraper-console build

# 迁移编号与单一 head 校验（仓库根目录）
python3 scripts/check_migration_numbers.py --expect-head 202612240076
```

完整测试套件可能包含依赖历史夹具或专用 PostgreSQL 环境的用例；发布记录必须如实写明新增范围的测试结果与既有基线失败，不得把基线失败误报为本次回归。

### 数据库与迁移

- 迁移保持**单一线性 head**（禁止多头分叉）；当前仓库 head 为 `202612240076`。
- `202612240076_seo_mapping_and_product_lines` 为 `topic_radar_items` 增加 4 个可空 SEO 治理列：`product_line`、`sub_scenario`、`english_ref`、`seo_seed_keyword`；升级回填仅匹配已知品类规范别名，未知/空/非法品类保持 `NULL`，不伪造默认品线。
- 生产升级前必须完成数据库备份并核对 `/api/health` 的 `schema_head`；具体操作见 [欧洲母婴社媒工作台 V2 操作手册](docs/workflows/workflow-social-trend-workbench.md)。

### 生产部署与验收

- 独立生产栈编排：`configs/deploy/trend-workbench/docker-compose.prod.yml`（`st_trend_workbench`，Postgres 16 独立数据卷 + `api` + `trend-workbench`）。
- 公网验收脚本：`scripts/verify-prod-geo.mjs`，凭据仅从临时环境变量注入，不硬编码任何账号或密钥。
- 生产地址、容器状态、schema 与分支等易变事实统一以 [生产环境基线](docs/【运维手册】生产环境基线.md) 与现场 `/api/health` 返回为准。

## 文档导航

| 文档 | 用途 |
|---|---|
| [欧洲社媒 Hashtag 自动采集 PRD v2.0](docs/workflows/prd-eu-sns-hashtag-auto-collection.md) | 2026-12-02 研讨会决策、5 大品线 × 15 细分品类、统计口径、15 列底表字典、SEO 导入 SOP、MC 三键筛选与全景仪表盘、三阶段里程碑 |
| [欧洲母婴社媒工作台 V2 操作手册](docs/workflows/workflow-social-trend-workbench.md) | 两大类导航与 11 大预设视图、环境变量、迁移与种子保护、15/19 列导出、页面操作、三引擎与配额熔断、代理与部署 |
| [欧洲多语种话题雷达（Topic Radar）](docs/workflows/workflow-europe-topic-radar.md) | Topic Radar 基础 API、统计口径与工程视角说明 |
| [生产环境基线](docs/【运维手册】生产环境基线.md) | 当前域名、主机、容器、网络、数据卷与能力口径 |
| [API 合同](docs/api/api-contract-data-intelligence-hub-stable.md) | API 路径、认证与请求响应合同 |
| [技术架构](docs/architecture/architecture-data-intelligence-hub-stable.md) | 系统边界、运行拓扑和数据流 |
| [平台采集手册](docs/workflows/workflow-platform-collection-playbook-stable.md) | 采集能力、参数和调用方式 |
| [发布与回滚](docs/workflows/workflow-release-rollback-stable.md) | 日常生产发布和故障回滚 |
| [本地开发](docs/workflows/workflow-development-setup-stable.md) | 开发环境搭建 |
| [设计系统](opendesign/design-systems/data-intelligence-product/DESIGN.md) | 工程侧 Console 视觉和交互规范 |
