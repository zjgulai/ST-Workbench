---
name: data-intelligence-hub-readme
description: "ST-Workbench 项目总入口：双台架构（欧洲母婴社媒工作台 apps/trend-workbench :3002 / geo.luteos.com，v5.0 社媒原生双轨扩词 + 5 大核心品线 21 细分品类 + 职场妈妈跨品线人群池 + 双通道直连/代理热备；Powertools Craft 64px 五项顶栏胶囊壳层 + Crisp Light/Slate Dark 单调蓝阶双主题；工程采集控制台 apps/scraper-console :3001 + FastAPI 后端 apps/api :8000），覆盖多 Sheet 社媒种子导入与 4-Sheet 业务大宽表导出、跨界高播噪音护栏、飞书机器人幂等变更、幂等生产快照融合、TikHub + Monid + Exa 三引擎与配额熔断账本、本地启动、PostgreSQL 迁移、质量检查命令与文档导航。"
---

# ST-Workbench（Social Trend Workbench）

面向欧洲母婴出海的社媒选词与数据采集工作台。ST-Workbench 采用**双台架构**：业务侧面向欧洲母婴运营、红人 BD、广告投手与内容策略师；工程侧面向研发与运维的采集治理、调度与数据底座。

## 双台架构总览

| 工作台 | 目录 | 默认本地端口 | 使用对象与职责 |
|---|---|---|---|
| **欧洲母婴社媒工作台** | `apps/trend-workbench` | `:3002`（公网 `https://geo.luteos.com`） | v4.2 Powertools Craft (Surgical Polish) 业务选词主台：64px 顶栏 5 项分段胶囊 + 二级胶囊子导航覆盖全部 9 个业务路由；采用双原型布局纪律（概览/档案/遥测看板页 3 `HeroKpiCard` vs 高频表格与作业页无大 KPI 卡的紧凑摘要条），支持 Crisp Light / Slate Dark 双主题与 Comfortable / Compact 双密度，承载词库总览、Hashtag 词库与 MC 键盘分拣、品线词根、重点监测、分时遥测额度看板及内容洞察参考四页 |
| **工程采集控制台** | `apps/scraper-console` | `:3001` | 研发 / 运维 / 采集治理：平台目录、任务与运行记录、Provider 状态与通道运维 |
| **统一后端 API** | `apps/api` | `:8000` | FastAPI、collector 抽象层、话题雷达服务、三引擎 Provider 与配额熔断账本 |
| **数据库与迁移** | PostgreSQL 16 + Alembic | — | 单一线性迁移链；当前仓库 head 为 `202612290077`（含 v5.0 社媒原生扩词与跨市场变体字段） |

两个前端共享同一个 FastAPI 后端与 PostgreSQL 数据库。`apps/trend-workbench` 的浏览器请求统一走同源相对路径 `/api/*`，由运行时 Route Handler 代理到 `API_INTERNAL_URL`。

## 面向业务：欧洲母婴社媒工作台

### 业务定位：社媒 SEO 选词，抢占搜索入口

- **抢占搜索入口**：围绕欧洲 6 国（`UK` / `FR` / `DE` / `IT` / `ES` / `PL`）+ `Global` 的母婴原生搜索词与社媒标签，统一服务红人营销、社媒广告、官方社媒、UGC、Campaign 与 PR 传播六大渠道。
- **不做跨语言机翻——“翻译了就变味了”**：机器直译不符合当地用户的真实搜索与打标习惯。系统原样保留母语原生变音字符（德语 `ä ö ü ß`、法语/西语 `é è ê ñ ç`、波兰语 `ł ą ę ś ć ó ż ź` 等），禁止把自动机翻文本写回 `Hashtag`；最终选词由各品线 MC 结合原帖语境人工核对。

### 市场 × 品线 × 21 细分品类与「职场妈妈」人群池

- **7 个市场口径 + 美国打法参考**：`UK` 英国、`FR` 法国、`DE` 德国、`IT` 意大利、`ES` 西班牙、`PL` 波兰、`Global` 全球（另保留 `US` 美国 TikTok 两年爆款参考信号，不混入欧站本土声量）。
- **5 大核心品线（P0 / P1）× 21 细分品类**（v5.0 扩展，兼容既有 15 类 `meta` 字典）：

| 品线 | 优先级 | 细分品类（共 21 个） |
|---|---|---|
| **吸奶器(P0)** | P0 | 吸奶器、乳房按摩仪 |
| **喂养(P0)** | P0 | 奶瓶清洗机、奶瓶消毒机、暖奶器、冻奶壶与储奶、餐椅 |
| **婴幼儿(P0)** | P0 | 婴儿监视器、白噪音机、吸鼻器、体温贴与体温计 |
| **服纺(P1)** | P1 | 哺乳内衣、吸奶器内衣、托腹带、瑜伽球、家纺与孕产织物 |
| **家纺与出行(P1)** | P1 | 婴儿背带、孕妇枕、婴儿推车、尿布桶与换尿布、摇椅与安抚椅 |

- **「职场妈妈」（`Working Moms`）跨品线超级人群池**：同一标签可关联多条核心品线复用（`related_product_lines`），**跨品线汇总时声量严格按 `(keyword, platform, country)` 去重，绝不重复累加**；非核心小品线（如玩具早教）及跨界高播噪音词由护栏自动拦截隔离。
- **紧凑 `#Hashtag` 零空格展示与导出（不改写原语与 `seo_seed_keyword`）**：`Hashtag` 展示与 Excel 首列统一去除内部空格与连字符（保留全部欧洲原生变音字符，如 `#mouchebébé`、`#KarmieniePiersią`），NFC 变音双拼（如 `#mamanorganisee` 与 `#mamanorganisée`）独立共存；来源业务词原样保留，并提供幂等库内紧缩工具 `compact_spaced_topic_items`。

### v4.2 Powertools Craft 界面与交互架构

- **64px 顶栏 5 项分段胶囊 + 二级胶囊子导航**（取代旧版 240px 常驻左侧栏）：一级入口严格锁定 5 项（`总览` / `词库` / `词根与监测` / `内容洞察` / `额度`），二级路由由 `SpringSegmentedTabs` 临界阻尼弹簧胶囊无缝切换，完整覆盖全部 9 个业务路由；全站使用 `/icon.svg` 纯实色矢量图标。
- **双原型布局纪律**：**概览 / 档案 / 遥测看板页**（`/overview`、`/profiles`、`/sources`）顶部保留 3 张 `HeroKpiCard`；**高频表格与作业页**（`/topic-radar`、`candidates`、`/watchlist`、`/voc`、`/virals`、`/briefs`、`/drafts`）统一收敛为无大 KPI 卡的紧凑摘要条（0 `.num-hero`），保障高频表首行位置 `Y <= 270px`。
- **双主题单调蓝阶与双密度**：内置 Powertools Crisp Light 与 Slate Dark 双主题（`data-theme`，暗色 `--heat-0..4` 严格单调纯色蓝阶递进）及 Comfortable / Compact 双密度（`data-density`），通过首帧前注入脚本实现零 FOUC 持久化；全站严守零 CSS/SVG 渐变、零 `<canvas>`、显式非透明度禁用令牌（`opacity: 1`）、`6px` 纯 CSS 状态圆点与 `tabular-nums` 光学数字对齐。
- **5 个精密数据可视化与卡片原语**：`HeroKpiCard`、`SparklinePrimitive`、`DiscreteMatrixHeatmap`、`HealthBlockTimeline`、`DonutDistributionCard`，统一支撑 `/overview`、`/sources` 与 `/topic-radar`。

### 核心业务闭环

1. **双模式「导入社媒词表」与飞书《欧洲SEO关键词》粘贴转 Hashtag（`seoImportMachine` 三档自主权）**
   - 支持直接上传多 Sheet 社媒种子词表（`.xlsx` / `.csv`，自动识别品线/品类拆解、`职场妈妈` 专题标记、单来源平台声量防串台与 `待当地校验` 词条），或保留原飞书《欧洲SEO关键词》框选粘贴导入；自动经 `seoImportMachine` 有限状态机管理草稿持久化、解析校验与 HTTP `429` 无损降级。
   - 自动派生紧凑 `#Hashtag`（零内部空格/连字符，保留原生变音字符与大小写；`/` 复合词拆分；本地语缺失时按英语参考回退），返回 `quota_estimate`（总平台对数、P0 对数、库内已有数、当日剩余额度与网络模式）。
   - 三档入库自主权：**`defer` 仅存待筛（0 额度）**，零外呼进入各品线 MC 待筛候选池；**`live_p0_only` 仅查核心词（默认推荐）**，仅对 P0 核心词条执行实时查询；**`live_now` 立即全量查询**，按单批上限落库并查实时热度，失败或配额不足如实报错、不伪造成功。
   - **v5.0 社媒原生双轨扩词与噪音护栏**：`/topic-radar` 提供「实时扩词」两步弹窗（先 `dry_run: true` 预估调用次数与预计费用，再解锁执行），覆盖 **美国 TK 两年常青爆款聚合**、**业务词三平台关键词共现泛化** 与 **欧站 6 国本土变体校验**；内置跨界高播噪音护栏（拦截宠物/游戏/美妆/娱乐高频词及非种子单视频 500 万+ 跨界噪音，同时保护母婴与欧站小语种词根）。
   - **4-Sheet 业务交付大宽表导出**：`GET /api/topic-radar/export/v5-candidate-pool.xlsx` 一键导出《01_法国完整候选池大宽表》、《02_职场妈妈_WorkingMoms专题池》、《03_TK两年爆款与欧站变体验证池》与《04_无有效内容自动排除清单》（全量紧凑 `#Hashtag`、零 IG 纯数字死链、零工程黑话、自动防公式注入），同时保留原有 15/19 列标准 Excel 导出。
2. **11 大预设业务视图与超净无竖线词库表**
   - 在默认「欧洲总地图」全量视图之外，提供 4 个主题快捷视图（必带与重点推荐、高热与上升趋势、按国家分组、按品类分组）+ 7 个市场快捷视图（`UK / FR / DE / IT / ES / PL / Global`），一键切换筛选与分组视角；主表采用零竖向边框 + 水平发丝线排版，单条刷新提供 `VolumeDeltaPulse` 体量增量脉动与 `X-Idempotency-Key` + 8 秒进程内并发合并去重锁。
3. **各品线 MC 键盘极速分拣与可调宽语境抽屉**
   - 在《各品线 MC 待筛候选池》支持鼠标与键盘极速分拣（`J/K` 切行、`1` 保留+监测、`2` 仅保留、`3` 剔除、`Z` 撤销），搭配 FIFO 异步命令队列与 **5 秒 `UndoToastBar`** 精确幂等还原分拣前状态，并支持批量指派 `品线 MC 负责人`。
   - 点击候选行滑出 **`ResizableDrawer` 可调宽语境核对抽屉**（默认 `460px`，支持 `380–680px` 指针拖拽、`4px` 启动迟滞、`440px / 580px` 磁吸停靠、拖拽中 `Escape` 回滚及滚动容器外置底栏操作区），候选池支持服务端分页，顶部优先展示核心话题量与净化后的 **热门原帖参考**（标题、作者、互动数据、共现标签、原帖链接），帮助 MC 快速核对母语语境。
4. **词库统计总览（`/overview`）与全景热力仪表盘**
   - `/overview` 展示 3 张 `HeroKpiCard`、欧洲 7 市场 × 21 细分品类 `DiscreteMatrixHeatmap`（消费服务端全量 `overview_v5_summary`，默认 `全量覆盖` 并按对数分档呈现高密蓝阶，支持 `保留词量` / `实时热度` / `重点监测` 切换与钻取）、五大品线 `DonutDistributionCard` 及原生口径平台对比表。
   - `/topic-radar?view=analytics` 保留《欧洲 7 市场 × 5 大品线(P0/P1)》离散热力缺口矩阵（0 词空白格一键预填直达导入）、MC 分拣进度环图、平台原生口径统计及 21 细分品类/职场妈妈专题/来源轨道分布（显式标注跨品线去重不累加）。
5. **平台原生统计口径，绝不跨平台混加不同量纲**
   - **IG**：主口径 `帖子量`（辅：样本平均互动量；检索采用紧凑词干）。
   - **TT**：主口径 `浏览量`（辅：关联作品发布总量）。
   - **YT**：主口径 `视频量`（附：样本累计播放量参考）。
   - **FB**：仅存量导入与手工维护，永远不走自动爬虫出网，不耗自动采集额度。
   - 跨平台只允许汇总“条目数”，严禁把帖子量、浏览量、视频量直接相加。
6. **重点监测日更职责（`/watchlist`）与品线词根档案（`/profiles`）**
   - `/profiles` 顶部保留 3 张 `HeroKpiCard`，支持 5 大品线联动与 Exa 母语社区拓词（附来源域名锚点核验）；`/watchlist` 收敛为无大 KPI 卡的单行紧凑统计摘要条 + 零竖线监测主表（首行 `Y <= 270px`，默认支持 `4 条（快速批）` 补采），仅 `重点监测 + 已开启自动更新 + 非 FB` 词条进入每日更新队列。
7. **TikHub 直连优先 + Monid 代理热备、分时遥测（`/sources`）与配额熔断账本**
   - 通过 collector 抽象层与 `TopicDataProvider` 协议实现 TikHub、Monid、Exa 三引擎受控采集，默认配置 **`TIKHUB_TRANSPORT_MODE=auto`**（**TikHub 直连优先 · 备用代理热备**；直连余额不足 HTTP 402 时自动无缝降级 Monid 代理，瞬态 502/503/504/超时自动重试 1 次）。
   - 所有外呼统一记入 PostgreSQL 账本表 `trend_provider_usage_ledger`，并由只读遥测接口 `GET /api/trend-workbench/sources/telemetry` 驱动 `/sources` 分时仪表盘（含 **双通道运行与余额对比卡片**：并排展示 TikHub 直连通道与 Monid 备用代理通道的调用数、成功率、平均耗时、累计费用与实时余额，以及 3 张 `HeroKpiCard`、7×24 用量热力图、5 通道 × 28 槽健康时间线、分布环图与近期请求事件表，零密钥与枚举泄漏）。
   - 外呼前按 `TIKHUB_DAILY_CALL_LIMIT`、`EXA_DAILY_CALL_LIMIT`、`MONID_DAILY_CALL_LIMIT`、`MONID_DAILY_BUDGET_USD`、`MONID_MAX_COST_PER_CALL_USD` 硬熔断，触发时返回 HTTP `429 daily_quota_reached`。
   - **幂等变更、快照融合与种子保护**：提供飞书机器人幂等变更接口 `POST /api/topic-radar/bot/mutations`（支持转正核验、优先级调整、归档排除、场景打标与新增，按 `idempotency_key` 幂等重放）；`seed_topic_radar` 与生产融合脚本 `scripts/sync_v5_snapshot_to_db.py` 均保护既有人工决策、`live_*` 实网声量与监测配置不被覆盖。
8. **内容洞察四页 v4.2 精修（Wave R2 / R3：`/voc`、`/virals`、`/briefs`、`/drafts`）**
   - 四页统一采用 `36px` 单行紧凑摘要条（0 `.num-hero`）与扁平单层边框（`maxBorderDepth <= 1`）：
   - **`/voc`**：服务端 `20` 条/页分页 + 双列高密度卡片（`scrollHeight <= 2800px`）+ 前后端统一 `婴幼儿(P0)` 品线口径 + 无边框口播开场白条 `<16ms` 即时复制；
   - **`/virals`**：`virals/summary` 内置内存缓存 `default_mechanism_detail` 实现首屏零等待三段基线时间轴直出，去除嵌套四边边框；
   - **`/briefs`**：裸访问默认自动选中首条真实选题单（消除空白占位与空态 `4/4` 误报），全页仅保留页头右上角唯一蓝色主按钮 `+ 新建选题单`，保留本地草稿自动保存与跨页素材锚点合并；
   - **`/drafts`**：解除内部固定高度滚动锁，采用 `2 列 x 6 行` 同步 CSS Grid（`0px` 横向对齐）与单一可编辑 Hashtag 栏（支持 Lucide `X` 删除芯片与回车追加），保留 `SpringSegmentedTabs` 双栏/单栏切换、各国广告合规披露条与 7 态 `draftSignoffMachine` 定稿锁。
9. **选词规则 SOP 沉淀机制**
   - 支持各品线 MC 通过“录屏 + 语音讲解”口述选词判断与“语境变味”案例，由业务/产品协作沉淀为词根与规则/提示文档，再迭代回产品档案与词库。

### 工作台导航（v4.2 64px 顶栏 5 项一级胶囊 + 二级胶囊子导航）

| 顶栏一级胶囊（5 项） | 二级胶囊子导航 | 页面标题（`<h1>`） | 路由 |
|---|---|---|---|
| **总览** | 无 | 词库统计总览（默认登录落地页） | `/overview` |
| **词库** | 无 | Hashtag 词库 | `/topic-radar` |
| **词根与监测** | 词根档案 | 品线词根档案 | `/profiles` |
| 词根与监测 | 重点监测 | 定时更新管理 | `/watchlist` |
| **内容洞察** | 用户原声 | 用户痛点原声 | `/voc` |
| 内容洞察 | 热门视频 | 热门视频拍法参考 | `/virals` |
| 内容洞察 | 选题单 | 选题单 | `/briefs` |
| 内容洞察 | 脚本草稿 | 脚本草稿 | `/drafts` |
| **额度** | 无 | 数据连接与今日额度 | `/sources` |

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
uv run alembic heads          # 单一线性 head：202612290077 (head)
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
python3 scripts/check_migration_numbers.py --expect-head 202612290077
```

完整测试套件可能包含依赖历史夹具或专用 PostgreSQL 环境的用例；发布记录必须如实写明新增范围的测试结果与既有基线失败，不得把基线失败误报为本次回归。

### 数据库与迁移

- 迁移保持**单一线性 head**（禁止多头分叉）；当前仓库 head 为 `202612290077`。
- `202612240076_seo_mapping_and_product_lines` 为 `topic_radar_items` 增加 4 个可空 SEO 治理列：`product_line`、`sub_scenario`、`english_ref`、`seo_seed_keyword`；升级回填仅匹配已知品类规范别名，未知/空/非法品类保持 `NULL`，不伪造默认品线。
- 生产升级前必须完成数据库备份并核对 `/api/health` 的 `schema_head`；具体操作见 [欧洲母婴社媒工作台 v4.2 操作手册](docs/workflows/workflow-social-trend-workbench.md)。

### 生产部署、快照融合与零付费验收

- 独立生产栈编排：`configs/deploy/trend-workbench/docker-compose.prod.yml`（`st_trend_workbench`，Postgres 16 独立数据卷 + `api` + `trend-workbench`，显式透传 `TIKHUB_TRANSPORT_MODE` 默认 `auto`）。
- 幂等生产快照融合工具：`scripts/sync_v5_snapshot_to_db.py`（`export` 导出净室 `.jsonl.gz` 剥离用户/密钥/内部 ID，`import --dry-run` / 实导增量融合并 100% 保护生产既有保留状态、自动监测与负责人）。
- 公网零付费验收脚本：`scripts/verify-prod-geo.mjs`，凭据仅从临时环境变量注入，全程零付费外呼；在保留全部 37 项既有检查（TLS、`/icon.svg`、`/login` 净室、四端点真值一致性、9 路由 SSR 零黑话、15/19 列导出、VOC/Virals/Briefs/Drafts、离线/受限自适应门禁）基础上，新增 5 项 v5 校验（`overview_v5_summary` 21 品类 × 147 格与去重声量、`职场妈妈` 活跃池、`待当地校验` 池、4-Sheet 大宽表结构/零死链/零跨界噪音/零黑话、`/sources` 双通道遥测与零密钥泄漏）。
- 生产地址、容器状态、schema 与分支等易变事实统一以 [生产环境基线](docs/【运维手册】生产环境基线.md) 与现场 `/api/health` 返回为准。

## 文档导航

| 文档 | 用途 |
|---|---|
| [欧洲社媒 Hashtag 自动采集 PRD v2.0](docs/workflows/prd-eu-sns-hashtag-auto-collection.md) | 2026-12-02 研讨会决策、5 大品线 × 15 细分品类、统计口径、15 列底表字典、SEO 导入 SOP、MC 三键筛选与全景仪表盘、三阶段里程碑 |
| [欧洲母婴社媒工作台设计系统 v4.2](docs/design/DESIGN-social-trend-workbench.md) | Powertools Craft v4.2 (Surgical Polish) 64px 五项顶栏胶囊、双原型布局纪律、双主题单调蓝阶/双密度、Wave R2/R3 几何契约与反黑话自动化门禁 |
| [欧洲母婴社媒工作台 v4.2 操作手册](docs/workflows/workflow-social-trend-workbench.md) | 顶栏 5 项胶囊 + 二级子导航、11 大预设视图、SEO 三档导入 FSM、MC 键盘分拣与可调宽抽屉、分时遥测、内容洞察四页、15/19 列紧凑导出与生产部署 |
| [欧洲多语种话题雷达（Topic Radar）](docs/workflows/workflow-europe-topic-radar.md) | Topic Radar 基础 API、统计口径与工程视角说明 |
| [生产环境基线](docs/【运维手册】生产环境基线.md) | 当前域名、主机、容器、网络、数据卷与能力口径 |
| [API 合同](docs/api/api-contract-data-intelligence-hub-stable.md) | API 路径、认证与请求响应合同 |
| [技术架构](docs/architecture/architecture-data-intelligence-hub-stable.md) | 系统边界、运行拓扑和数据流 |
| [平台采集手册](docs/workflows/workflow-platform-collection-playbook-stable.md) | 采集能力、参数和调用方式 |
| [发布与回滚](docs/workflows/workflow-release-rollback-stable.md) | 日常生产发布和故障回滚 |
| [本地开发](docs/workflows/workflow-development-setup-stable.md) | 开发环境搭建 |
| [设计系统](opendesign/design-systems/data-intelligence-product/DESIGN.md) | 工程侧 Console 视觉和交互规范 |
