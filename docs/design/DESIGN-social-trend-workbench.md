---
name: design-social-trend-workbench
description: 起势 · 内容趋势观星台（apps/trend-workbench）的设计系统契约。固定 voc-workbench 浅色分析台色板、#129 / DT-8 / A2 / A6 / D10 五项硬性门禁、AppShell 240px/64px 侧栏与三大业务分组导航映射、核心组件语义及页脚证据边界铁律文案。
status: accepted
updated: 2026-12-23
scope: apps/trend-workbench
---

# 起势 · 内容趋势观星台（Social Trend Workbench）设计系统契约

- **产品名**：起势 · 内容趋势观星台（Social Trend Workbench）
- **承载应用**：`apps/trend-workbench`（端口 `3002`）
- **视觉底座**：严格采用 `voc-workbench` 企业级浅色分析台规范
- **关联文档**：
  - [ADR-010：平行抽离社媒趋势与内容策源工作台](../adr/ADR-010-extract-social-trend-workbench.md)
  - [既有 Data Intelligence Product 设计系统](../../opendesign/design-systems/data-intelligence-product/DESIGN.md)（仅作工程纪律参照，色板与侧栏尺寸以本文为准）

---

## 1. 设计定位与视觉气质

- **企业级浅色分析台**：面向全球社媒负责人与内容策略师的白天高频决策工作台，一切视觉元素服务于「扫读证据、对照口径、识别边界、人工拍板」。
- **诚实优先于漂亮**：离线夹具、受限样本、阻塞门禁与未建成能力必须诚实可见；不得用渐变、玻璃拟态、发光卡片或伪装图表掩盖数据缺口。
- **克制而精确**：纯白画布、发丝线分隔、单一品牌蓝行动色、清晰的字号层级与紧凑表格密度；技术参数与原始报错收进折叠「技术诊断」区。
- **禁止**：彩色渐变卡片、glassmorphism、装饰性阴影堆叠、嵌套卡片套娃、任何 Emoji 或装饰性 Unicode 符号、装饰性 `<svg>/<canvas>` 统计图表。

---

## 2. 设计 Tokens（核心色板与排版）

所有组件必须通过语义 CSS Variable 消费颜色，禁止在业务组件中散落 raw hex。

### 2.1 核心中性色与品牌色

| 语义角色 | CSS Token | 值 | 典型用途 |
|---|---|---|---|
| 画布 | `--canvas` | `#FFFFFF` | 页面主画布、主面板底色 |
| 次级表面 | `--surface-secondary` | `#F8FAFC` | 表头、分组容器、引用块、次级信息带 |
| 发丝线边框 | `--border-hairline` | `#E2E8F0` | 分隔线、表格水平线、面板外框 |
| 控件边框 | `--border-control` | `#7C8BA1` | 输入框、下拉框、次按钮的可交互边框 |
| 主文字 | `--text-primary` | `#0F172A` | 标题、核心数字、表格主列 |
| 次文字 | `--text-secondary` | `#334155` | 正文、副标题、说明文字 |
| 弱文字 | `--text-muted` | `#556377` | 元信息、口径脚注、时间戳 |
| 品牌主色 | `--brand-primary` | `#1D4ED8` | 唯一主行动按钮、选中态指示、聚焦强调（Hue `224.3°`；`--border-focus` 为其别名） |
| 品牌悬停 | `--brand-hover` | `#0F3A8A` | 主按钮 hover / pressed 态（Hue `219.0°`） |
| 引用竖线 | `--quote-bar` | `#60A5FA` | 引用原文、证据摘录、口径说明左侧 3px 竖线 |

### 2.2 五态语义色（前景 / 背景 / 边框）

| 语义态 | Token 前缀 | 前景（Text/Icon） | 背景（Surface） | 边框（Border） | 相对 `#1D4ED8` 色相差（A6 校验） | 典型语义 |
|---|---|---|---|---|---|---|
| Danger | `--danger-fg` / `--danger-bg` / `--danger-border` | `#B91C1C` | `#FEF2F2` | `#FECACA` | `135.7°`（通过） | 读取失败、上游故障 `broken`、阻断门禁 |
| Warning | `--warning-fg` / `--warning-bg` / `--warning-border` | `#B45309` | `#FFFBEB` | `#FDE68A` | `161.7°`（通过） | 样本不足、数据过期、配额待补 `pending_quota` |
| Success | `--success-fg` / `--success-bg` / `--success-border` | `#047857` | `#ECFDF5` | `#A7F3D0` | `61.4°`（通过） | 实网已验证 `live`、G 门禁通过、新鲜样本 |
| Info | `--info-fg` / `--info-bg` / `--info-border` | `#0369A1` | `#F0F9FF` | `#BAE6FD` | `23.0°`（通过） | 只读说明、计算中、离线夹具提示 |
| Neutral | `--neutral-fg` / `--neutral-bg` / `--neutral-border` | `#3F3F46` | `#F4F4F5` | `#D4D4D8` | `15.7°`（通过） | 未接入 `unconfigured` / `not_built`、已归档、无权限中性态 |

> **A6 实现备注**：`--neutral-fg`（`#3F3F46`）为低饱和 zinc（`S=5.3%`，Hue `240.0°`），与 `#1D4ED8`（Hue `224.3°`）色相差 `15.7°`，刚过 15° 门禁。禁止在实现中引入 `blue-600` / `sky-600` 等与 `#1D4ED8` 同色相区间的颜色作为状态徽标底色或前景；禁止仅靠颜色区分状态，必须配 `1.75px` 线性图标 + 明确中文文案。

### 2.3 排版与间距

- **字体栈**：系统无衬线栈（`-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Noto Sans SC", "PingFang SC", sans-serif`）；等宽栈仅用于 ID、哈希与诊断字段。不引入额外外部 Web Font 依赖。
- **字号尺度**：
  - 页面唯一 `<h1>`：`24px / 32px`，`font-weight: 600`（克制，不做营销级巨字）
  - 区块标题 `<h2>`：`18px / 26px`，`font-weight: 600`
  - 面板标题 `<h3>`：`15px / 22px`，`font-weight: 600`
  - 正文：`14px / 22px`
  - 标签 / 按钮：`13px / 18px`，`font-weight: 500`
  - 元信息 / 脚注：`12px / 18px`
  - 数字列必须启用 `font-variant-numeric: tabular-nums`。
- **基础间距**：4px 基准（4 / 8 / 12 / 16 / 24 / 32 / 48）。
- **圆角**：徽标 `4px`、按钮与输入框 `6px`、面板 `8px`（克制，不使用大面积 `16px` 软卡片与全圆角按钮）。
- **焦点环**：`outline: 2px solid #1D4ED8; outline-offset: 2px`（或等价 `box-shadow` 3px 环），键盘聚焦必须清晰可见。

---

## 3. 五项硬性门禁（不可违背）

### 3.1 `#129`：禁用装饰性统计图表、禁用 `/dashboard`、核心指标必用 7 要素 `<InlineMetricSummary>`

1. **严禁装饰性 `<svg>/<canvas>` 统计图表**：页面内禁止渲染折线图、柱状图、饼图、雷达图、热力色块矩阵等 `<svg>`/`<canvas>` 统计可视化；趋势与对比通过表格、键值行、纯 CSS 文本进度条/比例条（带精确数值与分母）和 `<InlineMetricSummary>` 表达。
   - 例外：仅允许 `1.75px` 几何线性 UI 图标（带 `aria-hidden="true"` 或可访问标签）、无图表语义的品牌字标，以及既有的报告详情 `iframe srcdoc`（只读归档报告视图，不新增新图表）。
2. **严禁 `/dashboard` 路由**：新应用不创建 `src/app/dashboard`；登录后默认跳转 `/overview`。若用户直接输入 `/dashboard` 返回 404 或重定向至 `/overview`（推荐重定向至 `/overview`，但**不得存在 `/dashboard` 页面实现**）。
3. **所有核心指标采用 `<InlineMetricSummary>`（7 要素行内数字瓷砖）**：每一枚核心指标瓷砖必须完整渲染以下 7 个要素，缺一不可：
   - **要素 1｜指标名称（Label）**：明确业务口径中文标签，如「监测候选话题数」「高可复刻机制族数」。
   - **要素 2｜主数值与单位（Value + Unit）**：`tabular-nums` 数值 + 明确单位（如 `14 个`、`288 条`、`0 行`）。
   - **要素 3｜样本量与门槛（`n / min_n`）**：显式展示当前样本量 `n` 与最低统计门槛 `min_n`（如 `n=288 / min_n=30`，或 `n=0 / min_n=8`）。
   - **要素 4｜证据来源与模式（Provenance）**：显式标注 `离线夹具` / `本地快照` / `实网采集`（与五态呼应，绝不把离线夹具呈现为实网）。
   - **要素 5｜证据状态标签（Status）**：使用五态语义徽标（`实网可用 / 配额待补 / 受限样本 / 上游故障 / 尚未建设`）或样本态（`样本不足 / 未测`）。
   - **要素 6｜口径说明与分母（Basis / Denominator）**：一行短句说明统计口径或计算基础（如「按 canonical_records 去重计数，跨 frame 不累加」）。
   - **要素 7｜观测时间与新鲜度（Freshness）**：数据截止时间 / 最近采集时间与过期标记（如 `截至 2026-10-28 · 已超 14 天 TTL`）。

### 3.2 `DT-8`：Icon-Only + 文字配对，严禁 Emoji 与 Unicode 符号

- **严禁在 UI 文本中出现任何 Emoji**（如 `📈`, `🔥`, `✅`, `⚠️` 等）。
- **严禁使用任何 Unicode 符号替代图标或状态标记**：明确禁止 `✓`、`✗`、`✘`、`✔`、`⚠`、`●`、`○`、`▲`、`▼`、`→`、`←`、`↑`、`↓`、`★`、`☆`、`•`（列表符号除外，但状态/导航/面包屑分隔严禁使用 `→` 等符号）。
- **统一使用 `1.75px` 几何线性 SVG 图标配明确文字**：基于 `lucide-react` 封装统一 `<Icon>` 组件，强制 `strokeWidth={1.75}`、`strokeLinecap="round"`、`strokeLinejoin="round"`，且必须与可读文字标签配对（除已具 `aria-label` 的图标按钮外，装饰性子图标加 `aria-hidden="true"`）。

### 3.3 `A2`：缺失或未评估值必须显式展示「未测」或「样本不足」

- 任何缺失、为 `null`/`undefined`、尚未采集、尚未计算、G 门禁阻断或分母不足的字段，**必须显式展示中文状态词**：`未测`、`样本不足`、`未接入` 或 `未授权（G7 阻断）`。
- **严禁折叠为 `—`、`-`、`--`、`N/A`、`NaN`、空白**或静默回退为 `0`。
- 示例：
  - `topic_radar_items.heat_delta == null` → 展示 `未测`（不得显示 `—`）。
  - `voc_pipeline` `metric_rows` 为空（`g7_status=BLOCKED`）→ 展示 `样本不足（G7 未执行，正式指标行 0）`。
  - 无 `last_collected_at` → 展示 `未测（尚无运行记录）`。
  - 官方 YouTube / Reddit 实网 → 展示 `未接入（官方直连未启用）`。

### 3.4 `A6`：状态徽标与 `#1D4ED8` 保持至少 15° 色相差

- 任何状态徽标（Danger / Warning / Success / Info / Neutral）必须满足：**徽标前景色或边框色相对品牌主色 `#1D4ED8`（Hue `224.3°`）的 HSL 色相差 `ΔH ≥ 15°`**（实际采用色板已校验：`135.7° / 161.7° / 61.4° / 23.0° / 15.7°` 全部达标）。
- 禁止新增或混用与 `#1D4ED8` 色相差 `< 15°` 的蓝色系（如 `#2563EB`、`#3B82F6`）用于状态徽标，以免状态与品牌行动色混淆。
- 状态徽标必须同时满足：`1.75px` 线性图标 + 中文状态文字 + 语义三色三元组（前景/背景/边框），不得仅依赖色块传意。

### 3.5 `D10`：完整定义十种界面状态

任何数据面板、列表、详情区与聚合接口渲染点，必须完整实现以下 10 种界面状态，并统一接入 `<D10StateBoundary state="..." />`（导出常量 `D10_STATES` 与 `D10_STATE_META`）：

| 编号 | 状态名 | 代码常量 | 语义色 | 图标（1.75px） | 标题文案 | 说明与边界 | 用户可执行动作 | 严禁表现 |
|---|---|---|---|---|---|---|---|---|
| 1 | `加载中` | `loading` | Neutral/Info | `Loader2`（有限旋转，遵循 reduced-motion）或静态骨架 | 正在读取数据 | 保留容器几何占位，`aria-busy="true"` | 无需操作（可取消导航） | 全屏白屏闪烁、无占位跳动 |
| 2 | `暂无数据` | `empty` | Neutral | `Inbox` | 暂无符合条件的数据 | 区分「尚未生成记录」与「当前筛选无命中」 | 调整筛选 / 前往创建产品档案或发起话题探索 | 把空数据说成「成功」、画假占位行 |
| 3 | `读取失败` | `error` | Danger | `CircleAlert` | 读取失败 | 明确包含「这不代表没有数据」说明；`role="alert"`；技术堆栈收进折叠区；提供重试读取按钮 | 重试读取 / 查看技术诊断 | 暴露原始 Provider 报错明文给业务主视图 |
| 4 | `未接入` | `unconfigured` | Neutral | `PlugZap` | 该能力尚未接入 | 明确说明上游未建成或数据源未连接（如官方 YouTube/Reddit、在线洞察重生成） | 查看已归档快照 / 数据源与能力边界 | 渲染一个必败的「立即生成」主按钮 |
| 5 | `未授权` | `unauthorized` | Warning | `KeyRound` | 尚未授权或凭据缺失 | 缺少配置密钥或处于未授权边界（如 G7 双编码未执行、缺 API Token） | 查看所需权限 / 前往采集治理边界页 | 把未授权数据展示成 0 或破折号占位 |
| 6 | `样本不足` | `insufficient_sample` | Warning | `TriangleAlert` | 样本不足 | 展示当前 `n` 与最低门槛 `min_n`（如 `n=4 / min_n=8`）及缺口原因（如 `g7_status=BLOCKED`） | 查看补证动作 / 发起新一轮采集建议 | 用小样本算总体百分比或排名 |
| 7 | `计算中` | `computing` | Info | `RefreshCw` | 正在计算 / 汇总中 | 对应异步任务（`queued`/`running`/刷新词条/scheduler）处理中，展示已耗时间或步骤 | 查看运行进度 / 离开后自动通知（`aria-live="polite"`） | 假装成功、伪造 100% 进度条动画 |
| 8 | `数据过期` | `stale` | Warning | `Clock` | 数据已过期 | 展示最后观测时间、已超 TTL 天数（如 `超过 14 天验证时效窗`），数据仍可读但必须标过期 | 发起增量刷新 / 触发重新采集 | 静默展示过期数据并宣称实网有效 |
| 9 | `无权限` | `forbidden` | Danger | `ShieldX` | 无权访问该工作区资源 | 对应 403 / 跨工作区隔离（`dataset_forbidden` / `workspace_not_found` / `insufficient_role`） | 返回有权限页面 / 切换工作区 / 联系管理员 | 区分泄露「是否存在」的 404/403 细节（按 API 安全规则） |
| 10 | `已达今日上限` | `quota_reached` | Warning | `Gauge` | 已达今日采集或配额上限 | 对应配额或无配额上限阻塞（`pending_quota` / MCP daily collects / 外部免费额度耗尽） | 查看限额说明 / 次日自动恢复或申请额度调整 | 继续允许触发扣费采集、显示假队列 |

---

## 4. AppShell 与信息架构映射

### 4.1 全局壳层结构

- **左侧边栏（Sidebar）**：
  - 展开宽度：`240px`；收起宽度：`64px`（支持桌面端手动切换 + 持久化偏好）。
  - 收起态仅保留 `1.75px` 线性图标 + Tooltip / `aria-label`；展开态图标 + 中文名称 + 分组标题。
  - 当前路由采用精确前缀最长匹配高亮（`aria-current="page"`）。
  - `< lg`（`<1024px`）折叠为抽屉导航，支持焦点陷阱（focus trap）、Escape 关闭与焦点恢复。
- **顶栏（TopBar）**：
  - 左侧：移动端导航按钮 + 面包屑（用 `1.75px` `ChevronRight`，不得用 `→`）。
  - 右侧：当前工作区指示 / 切换入口、当前登录用户与退出、全局边界状态胶囊（如 `离线夹具模式` / `快照模式`，遵守 A2/A6）。
- **主内容区 `#main`**：
  - **每页 `#main` 内必须且仅有一个 `<h1>`**（由 `<PageHeader>` 渲染），标题简洁直接，不堆砌营销口号。
  - 页面摘要、关键指标行（`<InlineMetricSummary>` 组合）、主体工作区（表格/清单/双栏对比）。
- **全局页脚铁律文案**：
  - 固定在 `AppShell` 底部（与内容区保持清晰发丝线分隔），**逐字固定为**：
    > 证据边界铁律：离线夹具与受限样本不等于全网真相 · 机器输出趋势判据与多身份草稿，最终选题与发布须经人工拍板

### 4.2 三大业务分组与页面路由映射

侧边栏严格按以下三大分组组织，共 9 个核心页面：

| 分组 | 页面名称 | 路由 | 核心职责（用户问题） | 对接后端/产物与边界必标 |
|---|---|---|---|---|
| **组 1：趋势观星** | **今日起势** | `/overview` | 今日/当前工作区趋势总览与人工待拍板队列 | 聚合 `/api/topic-radar/items`、`/api/insight/reports`、VOC 快照与 `/api/platform-packages/providers/status`；顶部 4–6 枚 7 要素 `<InlineMetricSummary>`；**无 `/dashboard`** |
| 组 1：趋势观星 | **话题雷达** | `/topic-radar` | 跨欧洲 6 语种 × 6 品类 × 三平台（IG/YouTube/TikTok）话题热度与探索主题 | 复用 `/api/topic-radar/*`（14 端点）；显式标注 `provider="offline"` 离线夹具、三平台主/辅声量口径差异与 `heat_score` 归一化公式、`top_n` |
| 组 1：趋势观星 | **爆款拆解** | `/virals` | 拆解爆款视频母题、10 机制族、可复刻性分档、红海/空白饱和与评论需求 | 桥接 `insight_pipeline/tiktok_viral` 冻结产物 + `/api/insight/*` 归档报告；显式标注 `abi_migtest` 2026-10 快照、`n=288` 非随机采样、万圣节占比 22.2%、`ip_risk`、`source_status=snapshot_only` |
| 组 1：趋势观星 | **评论洞察** | `/voc` | 洞察真实评论语义、痛点共现、四类 frame 计数账本与证据评级 | 桥接 `voc_pipeline`（`run-20261029-v2`）；强透出 `g7_status=BLOCKED`、`metric_rows=0`（样本不足）、六层计数链、四 frame 独立分母与 12 条禁止结论（FC-01..FC-12） |
| **组 2：内容策源** | **选题简报** | `/briefs` | 将趋势判据、爆款机制与评论需求收敛为可拍板的选题简报 | 锚定产品档案 + 话题雷达条目 + 事实/机制引用；每条选题带证据级别、反证/边界、建议目标语种、格式与人工拍板动作 |
| 组 2：内容策源 | **多身份草稿** | `/drafts` | 素人号与品牌官号多稿对比，事实与商业披露隔离 | 并排对照素人号（UGC 口吻）与品牌官号（品牌声明口吻）；强制标注 `已核事实` / `机器推断` / `商业披露要求` / `禁止话术`；状态锁为草稿待人工拍板，不自动发布 |
| 组 2：内容策源 | **产品档案** | `/profiles` | 管理目标市场产品档案与原生语种词素（人群/痛点/场景/卖点） | 复用 `/api/topic-radar/profiles*`；语种真源为 `topic_radar_constants.py` 的 `SUPPORTED_LOCALES`（标准 `de-DE / fr-FR / es-ES / it-IT / en-GB / pl-PL / Global`，兼容存量 `DE-de / FR-fr / ES-es / IT-it / NL-nl / UK-en` 等旧写法）；不做机器翻译 |
| **组 3：采集治理** | **重点监测与调度** | `/watchlist` | 管理重点监测话题（`candidate/monitored/archived`）、自动更新与最近运行状态 | 复用 `/api/topic-radar/items*` + `/api/tasks` + `/api/runs` + `/api/sources`；暴露 `auto_update_enabled`、`next_scheduled_at`、`freshness_status`、`stale_hours` 与 `scheduler/run` |
| 组 3：采集治理 | **数据源与能力边界** | `/sources` | 集中呈现各平台/数据源可用状态、五态边界、样本与离线/实网标识 | 复用 `/api/platform-packages/providers/status`（6 态 `availability` + `evidence_freshness`）、`/api/collectors/catalog` 与管线快照边界，统一投影为五态 + `未测/样本不足` |

---

## 5. 核心组件语义契约

### 5.1 `<InlineMetricSummary>` 与 `<MetricTile>`（7 要素行内数字瓷砖）

- **结构**：单行/紧凑内联排布，避免大空白仪表盘卡片网格；支持横向响应式折行。
- **7 要素契约（Wave 2 实现对齐）**：
  ```ts
  type MetricTileProps = {
    label: string;                          // 1. 指标名
    numerator?: number | string | null;     // 2. 分子 / 主数值
    denominator?: number | string | null;   // 2. 分母（与 numerator 组成比例）
    value?: number | string | null;         // 2. 无分子分母时的主数值
    unit?: string;                          // 2. 单位
    window: string;                         // 3. 观测窗口与新鲜度
    samplingLayer: SamplingLayer | string;  // 4. 采样层与来源模式（offline_fixture / snapshot_archive / live / raw_record / derived / unmeasured）
    sampleN?: number | null;                // 5. 当前样本量 n
    minN: number | null;                    // 5. 最低门槛 min_n
    status: MetricStatus;                   // 6. 证据与样本状态
    target: string;                         // 7. 目标口径与统计基础
    provenance?: "live" | "offline_fixture" | "snapshot_archive";
    basis?: string;
    observedAt?: string | null;
    isStale?: boolean;
  };
  ```
- **A2 强约束**：当 `status === "unevaluated"` 或主数值缺失时，主值渲染位直接输出语义文字 `未测`；当 `sampleN < minN` 或 `status === "insufficient_sample"` 时输出 `样本不足`；严禁在任何分支回退为破折号占位 `—` 或静默回退为 `0`。

### 5.2 `<EvidenceBoundaryBadge>` 与 `<BoundaryStrip>`

- 展示五态（`live / pending_quota / limited / broken / not_built`）+ 来源模式（`实网 / 离线夹具 / 本地快照`）+ 样本量 `n / min_n`。
- 遵循 A6 色相差与 DT-8 图标配文规范（`1.75px` 线性图标 + 中文文案）。
- 页面级 `<BoundaryStrip>` 位于 `<PageHeader>` 下方，用单行紧凑条带昭示本页全部数据的证据边界与限制，不藏进折叠菜单。

### 5.3 `<EvidenceDrawer>`

- 从任意结论、指标、话题行或草稿论断右侧滑出（桌面 `420px`，移动端全屏抽屉）。
- 必含 6 栏：`主张/结论`、`证据等级`（六级证据状态）、`溯源标识`（`claim_id` / `raw_record_id` / `task_run_id` / `keyword`）、`样本与口径（n / min_n / basis）`、`反证与限制`、`禁止外推项`。
- 原始 JSON / Provider 报错 / 哈希置于默认折叠的「技术诊断」区。

### 5.4 `<QuoteBlock>`

- 引用评论原文、洞察摘录或口径条款时，左侧固定 `3px solid var(--quote-bar)`（`#60A5FA`），底色 `--surface-secondary`（`#F8FAFC`），标注原始语言、平台与时间；不得改写原文语种伪造翻译。

### 5.5 `<DraftIdentityCompare>`（多身份草稿对比）

- 针对同一选题并排呈现「素人号草稿」与「品牌官号草稿」两栏（窄屏折为单列切换）。
- 每栏强制分区标注：
  1. `已核事实（可溯源）`：列出引用的 `claim_id` / `keyword` / 样本量；
  2. `机器推断（待核验）`：显式打标为草稿推论，不混入事实；
  3. `商业披露与合规隔离`：素人号 vs 品牌官号各自披露义务、禁用词（FC 规则/医学红线）；
  4. `人工拍板区`：支持 `采纳 / 修改 / 驳回` 记录，**无自动发布按钮**。

### 5.6 `<D10StateBoundary>`（D10 十态统一容器）

- 统一消费 `state: "loading" | "empty" | "error" | "unconfigured" | "unauthorized" | "insufficient_sample" | "computing" | "stale" | "forbidden" | "quota_reached"`，导出 `D10_STATES` 与 `D10_STATE_META`。
- 每个状态渲染固定图标（`1.75px`）、标题、说明、原因与可执行动作；其中 `error` 明确包含「这不代表没有数据」与重试读取按钮；异步完成播报使用 `aria-live="polite"`，阻断性错误使用 `role="alert"`。

### 5.7 `<DataTable>` / `<RowList>`

- 适用业务清单与对比场景，优先表格/结构化行而非大网格等宽卡片。
- 固定表头、可选密度切换（舒适/紧凑，默认舒适）、窄屏切换摘要行或容器内横向滚动（禁止整页横向溢出）。
- 每行「证据边界 / 状态」列永不被截断隐藏。

---

## 6. 响应式、动效与无障碍

| 断点 | 布局行为 |
|---|---|
| `≥1440px` | 240px 展开侧栏 + 主内容区 + 可选右侧证据/对比辅助列；内容最大宽度受控，不无限拉宽表格行距 |
| `1024–1439px` | 侧栏可收起至 64px 或保持 240px + 缩小页边距 |
| `768–1023px` | 侧栏默认收起为 64px（或抽屉），两栏内容按业务优先级折叠 |
| `375–767px` | 单列，移动顶栏 + 抽屉导航，触控目标 `≥44×44px`，表格在带 `aria-label` 的滚动容器内展示 |

- **无障碍基线**：
  - 文本与控件对比度满足 WCAG 2.2 AA。
  - 全链路键盘可达（侧栏、顶栏、筛选、表格、抽屉、弹窗），弹层关闭后焦点回到触发元素。
  - 动效时长：`120ms` hover/focus、`180ms` 面板、`240ms` 抽屉；仅动画 `opacity/transform`；严格遵守 `prefers-reduced-motion: reduce`。
- **文案纪律**：
  - 全中文业务界面，技术标识符仅在技术诊断或原语言词条中保留原样。
  - 绝不对降级、离线夹具、受限样本或阻断结果写「成功」。
  - 明确区分「观测事实」「机器推断」「未测 / 样本不足」。

---

## 7. 检查清单（Wave 2+ 验收门禁）

每次新增或修改 `apps/trend-workbench` 页面必须逐项自检：
1. [ ] `#129`：无任意 `<svg>/<canvas>` 统计图表；无 `/dashboard` 路由；核心指标全部使用 7 要素 `<InlineMetricSummary>`。
2. [ ] `DT-8`：UI 源码/渲染文本无 Emoji，无 `✓ ✗ ⚠ ● ▲ →` 等 Unicode 符号；所有业务图标为 `1.75px` 线性 SVG 配文字。
3. [ ] `A2`：全站不存在把缺失/未评估折叠为 `—`/`-`/`N/A`/空白的代码路径，统一显示 `未测` 或 `样本不足`。
4. [ ] `A6`：状态徽标与 `#1D4ED8` 色相差 `≥15°`，且图标+文案齐全。
5. [ ] `D10`：十种界面状态组件全部定义并可在测试与页面中显式触发。
6. [ ] AppShell：侧栏支持 `240px / 64px` 切换；每页 `#main` 内唯一 `<h1>`；页脚铁律文案逐字一致。
7. [ ] 证据边界：离线夹具、本地快照、未接入与样本不足均显式透出，不冒充全网真相或自动发布。
