---
name: design-social-trend-workbench
description: 欧洲母婴社媒工作台（Social Trend Workbench，apps/trend-workbench）v2.2 设计系统契约。固定 voc-workbench 浅色分析台 DT-5 色板、#129 / DT-8 / A2 / A6 / D10 五项硬性门禁、Wave UX-1 人话导航与 3 层极简指标卡、/overview 今日待办、Wave UX-2 的 Hashtag 词库精简 8 列/完整 15 列切换与四张 KPI 卡、抽屉顶部原帖样本、国家品类缺口表、产品档案/定时更新/数据连接与今日额度业务化布局、折叠高级诊断，以及 Wave UX-3 的用户痛点原声卡片流、热门视频拍法参考三步时间线、选题单三块编辑与脚本草稿双栏定稿工作室、全站递归反黑话门禁（src/app + src/components）与首屏密度/E2E 对齐规范。
status: accepted
updated: 2026-12-24
version: 2.2
scope: apps/trend-workbench
---

# 欧洲母婴社媒工作台（Social Trend Workbench）设计系统契约 v2.2

- **产品名**：欧洲母婴社媒工作台（Social Trend Workbench）
- **承载应用**：`apps/trend-workbench`（端口 `3002`）
- **视觉底座**：严格采用 `voc-workbench` 企业级浅色分析台规范
- **设计版本**：v2.2（Wave UX-1 + Wave UX-2 + Wave UX-3：全站人话化、低噪音、去套娃边框；覆盖词库、产品档案、定时更新、数据连接与今日额度，以及用户痛点原声、热门视频拍法参考、选题单、脚本草稿四个创作主链路页面）
- **默认入口**：`/overview`（今日待办）；**不存在 `/dashboard`**
- **关联文档**：
  - [ADR-010：平行抽离社媒趋势与内容策源工作台](../adr/ADR-010-extract-social-trend-workbench.md)
  - [既有 Data Intelligence Product 设计系统](../../opendesign/design-systems/data-intelligence-product/DESIGN.md)（仅作工程纪律参照，色板与侧栏尺寸以本文为准）

---

## 1. 设计定位与视觉气质

- **人话优先（v2.0 / v2.1 / v2.2 核心）**：面向欧洲母婴跨境运营与内容同事，界面统一使用业务语言（选词、选题、脚本、产品档案、定时更新、数据连接与额度、痛点提炼、开场白、拍法拆解）。数据库表名、接口路径、环境变量名、门槛符号（如 `min_n=`）与内部工程词只允许出现在默认折叠的「技术诊断」区或开发内部文档中，不得出现在主界面。Wave UX-2 将同一规则扩展到 `Hashtag 词库`、`产品档案`、`定时更新管理`、`数据连接与今日额度`，工程排障内容统一折叠进页面底部「展开高级系统组件诊断（仅供研发运维排查）」。Wave UX-3 进一步重写 `用户痛点原声`（单列评论卡片流 + 样本说明抽屉）、`热门视频拍法参考`（拍法列表 + 三步时间线）、`选题单`（三块业务表单 + 底部导出/确认栏）与 `脚本草稿`（双栏文档式定稿工作室 + 定稿核对条），并将反黑话门禁扩展到 `src/app` 与 `src/components` 全部页面与组件。
- **诚实优先于漂亮**：实时采集与示例数据模式必须诚实区分；缺失、未评估、样本不足与阻断状态必须显式可见；不得用渐变、玻璃拟态、发光卡片或伪装图表掩盖数据缺口。
- **克制而精确**：纯白画布、发丝线分隔、单一品牌蓝行动色、清晰的字号层级与紧凑表格密度；首屏聚焦「核心数字 + 最紧迫待办」。
- **明确禁止**：
  - 彩色渐变 / 线性渐变 / 径向渐变卡片（`linear-gradient` / `radial-gradient`）与 glassmorphism
  - 装饰性阴影堆叠、嵌套卡片套娃边框（card-in-card borders）
  - 以 `opacity-` 表示禁用态（必须改用显式 disabled 色值 token）
  - 任何 Emoji 或装饰性 Unicode 符号
  - 装饰性 `<svg>/<canvas>` 统计图表
  - `/dashboard` 路由与重复的侧栏跳转按钮组

---

## 2. 设计 Tokens（DT-5 核心色板与排版）

所有组件必须通过语义 CSS Variable 消费颜色，禁止在业务组件中散落 raw hex。

### 2.1 核心中性色与品牌色（DT-5，10 个）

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
| 引用竖线 | `--quote-bar` | `#60A5FA` | 引用原文、证据摘录、口径说明左侧 `3px` 竖线 |

### 2.2 五态语义色（DT-5，15 个：前景 / 背景 / 边框）

| 语义态 | Token 前缀 | 前景（Text/Icon） | 背景（Surface） | 边框（Border） | 相对 `#1D4ED8` 色相差（A6 校验） | 典型语义 |
|---|---|---|---|---|---|---|
| Danger | `--danger-fg` / `--danger-bg` / `--danger-border` | `#B91C1C` | `#FEF2F2` | `#FECACA` | `135.7°`（通过） | 读取失败、上游故障、阻断状态 |
| Warning | `--warning-fg` / `--warning-bg` / `--warning-border` | `#B45309` | `#FFFBEB` | `#FDE68A` | `161.7°`（通过） | 样本不足、数据过期、配额待补 |
| Success | `--success-fg` / `--success-bg` / `--success-border` | `#047857` | `#ECFDF5` | `#A7F3D0` | `61.4°`（通过） | 实网已验证、实时采集中、门禁通过 |
| Info | `--info-fg` / `--info-bg` / `--info-border` | `#0369A1` | `#F0F9FF` | `#BAE6FD` | `23.0°`（通过） | 只读说明、计算中、示例数据提示 |
| Neutral | `--neutral-fg` / `--neutral-bg` / `--neutral-border` | `#3F3F46` | `#F4F4F5` | `#D4D4D8` | `15.7°`（通过） | 未接入、未授权中性态、示例数据模式、已归档 |

> **A6 实现备注**：`--neutral-fg`（`#3F3F46`）为低饱和 zinc（`S=5.3%`，Hue `240.0°`），与 `#1D4ED8`（Hue `224.3°`）色相差 `15.7°`，刚过 `15°` 门禁。禁止在实现中引入 `blue-600` / `sky-600` 等与 `#1D4ED8` 同色相区间的颜色作为状态徽标底色或前景；禁止仅靠颜色区分状态，必须配 `1.75px` 线性图标 + 明确中文文案。

### 2.3 排版、间距与焦点环

- **字体栈**：系统无衬线栈（`-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "Noto Sans SC", "PingFang SC", sans-serif`）；等宽栈仅用于 ID、哈希与诊断字段。不引入额外外部 Web Font 依赖。
- **字号尺度**：
  - 页面唯一 `<h1>`：`24px / 32px`，`font-weight: 600`
  - 区块标题 `<h2>`：`18px / 26px`，`font-weight: 600`
  - 面板标题 `<h3>`：`15px / 22px`，`font-weight: 600`
  - 正文：`14px / 22px`
  - 标签 / 按钮：`13px / 18px`，`font-weight: 500`
  - 元信息 / 脚注：`12px / 18px`
  - 极简指标卡主数值：`24px-28px` 加粗（推荐 `26px / 30px`，`font-weight: 700`）
- **数字排版**：所有数字列、指标数值、计数与表格数字必须启用 `font-variant-numeric: tabular-nums`（`.tabular-nums` / `.kpi-value` 全局定义）。
- **基础间距**：4px 基准（4 / 8 / 12 / 16 / 24 / 32 / 48）。
- **圆角**：徽标 `4px`（胶囊状态徽标 `9999px`）、按钮与输入框 `6px`、面板 `8px`。
- **焦点环**：`outline: 2px solid #1D4ED8; outline-offset: 2px`（或等价 `box-shadow` 3px 环），键盘聚焦必须清晰可见。
- **禁用态**：使用显式语义色（如 `disabled:cursor-not-allowed disabled:border-[var(--border-hairline)] disabled:bg-[var(--neutral-bg)] disabled:text-[var(--text-muted)]`），禁止用 `opacity-50` / `opacity-60` / `disabled:opacity-` 降低透明度。

---

## 3. Wave UX-1 v2.0 设计契约

### 3.1 人话导航与壳层

- **品牌名**：`APP_NAME = "欧洲母婴社媒工作台"`，`APP_NAME_EN = "Social Trend Workbench"`；侧栏品牌区不得出现 `<h1>`。
- **三大业务分组与 9 个页面名称（逐字固定，路由不变）**：

| 分组 | 页面名称 | 路由 |
|---|---|---|
| **找词与趋势**（4 项） | **今日待办** | `/overview` |
| 找词与趋势 | **Hashtag 词库** | `/topic-radar` |
| 找词与趋势 | **热门视频参考** | `/virals` |
| 找词与趋势 | **用户痛点原声** | `/voc` |
| **选题与脚本**（3 项） | **选题单** | `/briefs` |
| 选题与脚本 | **脚本草稿** | `/drafts` |
| 选题与脚本 | **产品档案** | `/profiles` |
| **更新与设置**（2 项） | **定时更新** | `/watchlist` |
| 更新与设置 | **数据连接与额度** | `/sources` |

- **顶栏动态状态胶囊**（`<BoundaryStatusBadge>`，基于真实探针 `fetchTopicRadarMeta` 动态展示）：
  - 读取中：中性灰 `连接检测中`
  - 读取失败：危险红 `连接异常`（说明后端连接失败，不代表没有数据）
  - 受限实时模式（`effective_network_mode === "restricted"` 或 `network_mode === "restricted"`）：绿色 `实时采集中`（`variant="success"`）
  - 离线示例模式：安静中性灰 `示例数据模式`（`variant="neutral"`）
  - **禁止**在胶囊或提示中出现环境变量名（如 `COLLECTION_NETWORK_MODE`）、`provider=offline`、`离线夹具` 等工程词。
- **全局页脚固定文案（逐字固定）**：
  > 欧洲母婴社媒选词与脚本工作台 · 平台数据供选词排期参考，发布前请核对当地广告规范
  - 固定在 `AppShell` 底部 `h-[32px]`，与内容区用发丝线分隔，`aria-label="页脚说明"`。
- **壳层尺寸（不变）**：侧栏展开 `240px` / 收起 `64px`，顶栏 `56px`，页脚 `32px`；主内容区为 `<main id="main">`。

### 3.2 3 层极简指标卡（`<InlineMetricSummary>` / `<MetricTile>`）

v2.0 用 3 层极简卡片取代旧版平铺 6-7 行键值表面；底层数据解析仍由 `@/lib/metric-display` 的 `resolveMetricTileDisplay` 提供（保持向后兼容的 `sampleText` 等字段供库层与旧测试使用，但不得在卡片表面平铺渲染）。

- **卡片几何**：高度 `<= 96px`（默认 `px-4 py-2.5`），单层卡片 `rounded-[8px] border border-[var(--border-hairline)] bg-[var(--canvas)]`，零嵌套边框；`InlineMetricSummary` 的 `items` 模式渲染响应式网格 `grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4`。
- **卡片表面严格只有 3 层**：

| 层 | 内容 | 规格 |
|---|---|---|
| 1. 顶行 | 业务指标名 + 右上角轻量 `说明` 触发 | 指标名 `13px / 18px` 中等字重次文字，单行 `truncate`；触发为 `13px` Info 线性图标 + `说明`（`12px` 弱文字），可访问 `role="button"`、`aria-expanded`、`aria-controls` |
| 2. 主值 | 主数值 + 可选单位 | 主值 `24px-28px` 加粗 `tabular-nums`（推荐 `kpi-value text-[26px] leading-[30px] font-bold`），单位 `12px` 弱文字；未评估显示 `未测`、样本不足显示 `样本不足`（A2，绝不回退破折号） |
| 3. 底行 | 单行短提示或链接 | `resolveMetricHint(props)`，`<= 16` 字，`12px / 16px` 弱文字单行 `truncate`；提供 `hintHref` 时渲染 Next.js `<Link>`（下划线 / hover 品牌色） |

- **渐进式 Popover（点击/聚焦才出现）**：
  - 默认关闭（`useState(false)`），仅在用户主动点击或键盘聚焦 `说明` 触发时打开，支持 `Escape` 关闭与焦点离开容器自动关闭。
  - 内容由 `resolveMetricExplanationText(props)` 生成，使用大白话说明样本来源与计算口径（如「示例数据」「历史快照」「实时采集」），并附纯中文状态说明与观测窗口；**禁止**出现 `min_n=`、`n=`、`min_n`、表名、原始 API 路径。
  - 卡片表面**禁止**渲染 `display.sampleText`、`display.targetText`、`display.basisText`、`display.windowText` 等平铺键值行。
- **组件约束**：`inline-metric-summary.tsx` 必须为 `"use client"`，导出 `MetricTile` 与 `InlineMetricSummary`，引用 `resolveMetricTileDisplay` / `resolveMetricHint` / `resolveMetricExplanationText`（来自 `@/lib/metric-display`）；零 `<svg>`、零 `<canvas>`、零图表库、零渐变、零 `opacity-` 禁用态。

### 3.3 去套娃边框与视觉噪音规范

- **禁止卡片套娃**：不得在带边框卡片内部再嵌套带边框卡片（card-in-card）；列表行用单层外层卡片 + `divide-y divide-[var(--border-hairline)]` 分隔，行本身不加边框与独立卡片底色。
- **禁止渐变**：`src/app` 与 `src/components` 全部页面与组件零 `linear-gradient` / `radial-gradient`。
- **禁止透明度禁用态**：`src/app` 与 `src/components` 全部页面与组件零 `disabled:opacity-`、`opacity-50/60/70/80`；禁用态使用显式 disabled 颜色 token（如 `disabled:cursor-not-allowed disabled:border-[var(--border-hairline)] disabled:bg-[var(--neutral-bg)] disabled:text-[var(--text-muted)]`）。
- **胶囊与徽标密度**：状态胶囊四边内边距 `>= 4px`（`px-2.5 py-1`），圆角 `9999px`；列表每行最多 `1-2` 个状态徽标，其余信息用纯文本或趋势文案表达。
- **数字对齐**：所有数字与金额/百分比/计数均启用 `tabular-nums`。
- **符号纪律**：禁止 Emoji、装饰性 Unicode 符号与破折号占位；缺失值用 `未测` / `样本不足`。

### 3.4 `<PageHeader>` 与 `<BoundaryStrip>`

- **`<PageHeader>`**：
  - `subtitle?: string` 可选，建议 `<= 28` 字，单行 `line-clamp-1`，例如 `今日待办` 的副标题为 `每天先看核心数字，再处理最紧迫待办`。
  - 页面唯一 `<h1>{title}</h1>`，标题简洁直接。
  - `actions` 最多 1 个主行动按钮 + 1-2 个次行动按钮；禁止堆放重复侧栏导航的页面跳转按钮组，禁止在 `meta` 塞黄底警告徽标堆。
- **`<BoundaryStrip>`**：
  - 仅用于真实的阻断 / 错误 / 提示，单行纯文本，总长度 `<= 45` 字（`slice(0, 45)`，超出追加省略号并 `truncate`），`aria-label="提示"`。
  - 不渲染多个彩色 `StatusBadge` 胶囊，不出现 API 路径、表名或工程术语；正常状态的 `/overview` 不渲染黄色免责声明条。

### 3.5 `/overview` 今日待办 v2.0 布局

1. **页头**：`<PageHeader title="今日待办" subtitle="每天先看核心数字，再处理最紧迫待办" actions={...} />`。
   - `actions` 仅 2 个按钮：
     - 主按钮 `+ 挖掘新标签`（Compass 图标 + `挖掘新标签`，打开 `ExploreModal`）
     - 次按钮 `更新监测数据`（CalendarClock 图标 + `更新监测数据`，打开调度 `OverlayPanel`）
   - 删除旧版 7 个冗余导航按钮与黄色免责声明框。
2. **第 1 行：4 枚核心 KPI 卡**（`<InlineMetricSummary items={tiles} />`，3 层极简卡）：
   - 卡 1：`待选题高优标签`（值：`unbriefed_p0_p1_count`；提示：`P0/P1 尚未排期标签`）
   - 卡 2：`待确认选题与草稿`（值：待确认选题单 + 待定稿脚本合计；提示：`X 份选题单 · Y 份脚本待定稿`）
   - 卡 3：`超 24h 待更新标签`（排除人工维护的 Facebook，仅统计 IG / TikTok / YouTube 可自动更新词条；提示链接至 `/watchlist`）
   - 卡 4：`词库实时数据覆盖`（分子 `topic_radar_live_count` / 分母 `topic_radar_total_count`，展示如 `42 / 232`；提示覆盖国家与产品档案数，链接至 `/topic-radar`）
3. **第 2 行：62/38 双栏**（`grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,62fr)_minmax(0,38fr)]`，零嵌套边框）：
   - **左栏（62%）`优先处理事项`**：单张卡片，内含 `<HorizontalTabs>` 3 个标签页，每个标签页仅展示最紧迫的 Top 6 行：
     1. `高优标签待选题`（数量 `hashtags.length`）：`#Hashtag` + 国家/平台 + 最多 1-2 个状态/趋势徽标 + 热度（`tabular-nums`），右侧按钮 `去写选题` -> `/briefs?item_id=...`，底部 `查看全部` -> `/topic-radar?view=candidates`。
     2. `选题与脚本待定稿`（数量待确认选题单 + 待定稿脚本）：选题单行按钮 `去拍板` -> `/briefs?brief_id=...`；草稿行含进度徽标（如 `复选 2/4`）与按钮 `去定稿` -> `/drafts?draft_id=...`；底部 `查看全部` -> `/briefs`。
     3. `监测词待更新`（数量可刷新监测词）：`#Hashtag` + 国家/平台 + 纯文本未更新时长（如 `超过 36 小时未更新` / `尚未采集`），按钮 `去刷新` -> `/watchlist`；底部 `查看全部` -> `/watchlist`。
     - 行之间使用 `divide-y divide-[var(--border-hairline)]` 单行紧凑排布，不套独立边框卡片；`role="tabpanel"` 配 `tabpanel-${activeTab}` / `tab-${activeTab}`。
   - **右栏（38%）两张垂直堆叠卡片**：
     1. 上卡 `近期高赞用户痛点`：只取 2 条高赞痛点；顶部用加粗中文展示核心痛点与推荐开场钩子；下方英文原声默认 `line-clamp-3`（2-3 行截断），提供 `展开原文` / `收起原文` 切换；**禁止**机器码（如 `run-20261029-v2`、`frame: natural`、`record c-...`、`canonical_id`、EvidenceCard 溯源/样本注记、G7 / 快照字样）；底部文字链 `查看全部用户痛点` -> `/voc`。
     2. 下卡 `各国产品档案进度`：极简紧凑 `<table>` 列出全部 9 个产品档案，表头 `国家 · 产品名`、`已备 P0/P1 词数`、`脚本数`，行高紧凑（`py-1.5`）、数字 `tabular-nums`、行间无嵌套卡片；底部文字链 `管理产品档案` -> `/profiles`。
4. **弹窗与状态的纯中文文案**：
   - 调度面板：`单次最多更新条数`、`忽略预定时间，立即强制刷新`、`开始更新监测数据`、`更新完成：共处理 X 条，成功 Y 条，失败 Z 条`；保留 `runTopicRadarScheduler`、`schedulerMutation.isPending` 与 `ExploreModal`（含 `onSubmitted` / `onViewInRadar`）接线。
   - 加载 / 空态 / 错误态使用 `D10StateBoundary` 纯中文说明，不出现 `/api/...`、`G7`、`离线夹具`、`冻结快照`、`last_collected_at` 等词；错误态保留 `这不代表没有数据` 与 `重试读取`。
5. **深链约束**：禁止裸 `router.push("/topic-radar")`；保留 candidates 视图深链 `router.push("/topic-radar?view=candidates")`。

---

## 4. Wave UX-2 v2.1 设计契约

### 4.1 `/topic-radar` · Hashtag 词库

- **页头**：`<PageHeader title="Hashtag 词库">`，不放大段副标题与工程徽标；移除 `BoundaryStrip`。右侧动作严格为 3 个：
  1. 次按钮 `导入 Excel`
  2. 次按钮 `导出标准 Excel`
  3. 主按钮 `+ 添加 / 挖掘标签`（打开 `role="menu"` 弹出菜单，含 `手动批量添加标签` -> `KeywordBatchModal`、`从产品档案挖掘` -> `ExploreModal`；支持外部点击与 `Escape` 关闭）
- **4 枚 KPI 卡**（`<InlineMetricSummary>`，标签逐字固定）：
  | 顺序 | 指标名 | 数值口径 | 说明 |
  |---|---|---|---|
  | 1 | `P0/P1 核心可用词` | P0 必须使用 + P1 重点推荐 词条数 / 全部词库词条 | 提示 `高优可直接选用词条` |
  | 2 | `实时数据已更新` | `live_*` 词条数 / 全部词库词条；无实时数据时状态 `empty` 且不显示「实时采集」 | 提示 `已刷新实时采集数据` |
  | 3 | `6 国×品类已覆盖网格` | 核心无缺口格数 / 核心总格数（48 格） | 缺分析数据时 `未测` |
  | 4 | `待筛选新候选词` | 待筛选候选词条数（条） | 缺失时显式 `未测` |
  - 所有 `hint` `<= 16` 字，Popover 说明使用纯业务中文；零 `/api/`、`min_n`、`offline_fixture`、`auto_update_enabled=true`、`夹具`、`实网`。
  - 保留导出常量 `buildTopicRadarMetricTiles`、`LIVE_CROSS_PERIOD_METRIC_LABEL`（值 `跨周期话题量增速`）；`buildProfileMetricTiles` 与 `buildWatchlistMetricTiles` 同样只用纯业务文案（`label` / `hint` / `explanation`）。
- **数据来源标签与筛选桶**：
  - `DATA_ORIGIN_LABELS`（5 个键）：`offline_fixture -> 系统示例`；`live_hybrid / live_tikhub / live_monid -> 实时采集`；`manual_import -> 手工导入`。
  - `DATA_ORIGIN_FILTER_OPTIONS` 4 个业务桶：`全部`（`""`）、`实时数据`（`live`）、`示例数据`（`offline_fixture`）、`手工导入`（`manual_import`）。
  - URL 解析 `extractInitialFiltersFromSearch` 同时接受 `live` 桶与历史精确枚举值；保留 `dataOriginBadgeVariant`、`resolveDataOrigin`、`formatDataOrigin`，页面保留 `label="数据来源"` 与 `updateFilter("data_origin", ...)` 接线。
- **3 个业务标签页**（逐字固定）：`全部词库`、`覆盖缺口与平台分布`、`待筛选候选词`。保留 URL 同步：`Suspense`、`useSearchParams`、`usePathname`、`router.replace(`、`buildTopicRadarViewSearch`、`normalizeTopicRadarTab`、`extractInitialFiltersFromSearch`、`syncTabToUrl("table")` 与 `view=candidates` 入口；禁止 `window.location.search`。
- **筛选栏与视图切换**：
  - 单行精简筛选栏：关键词搜索、国家、平台、母婴品类、优先级 P0~P3、营销渠道、数据来源；主行动按钮 `复制当前筛选 Hashtag`；其余低频筛选折叠进 `<details>更多筛选条件`。
  - 右侧视图切换 `视图：精简 8 列 | 完整 15 列`，默认 `精简 8 列`。
- **主表列规范**：
  - 精简 8 列逐字固定：`Hashtag`、`中文含义`、`国家 · 平台`、`话题量`（`118,533 帖` 形式，`tabular-nums`）、`趋势`、`使用优先级`、`适用渠道`、`操作`（`写选题` / `详情`）。`Hashtag` 仅对 `live_*` 词条显示紧凑绿色 `实时` 徽标；每行最多 1-2 个徽标，`px-4 py-3` 宽松行高，零嵌套边框。
  - 完整 15 列保留 `HASHTAG_COLUMNS` 全部标准列（Hashtag、标签含义、话题量、近期热度趋势、适用国家、社媒平台、话题量统计口径、标签类型、适用品类、目标人群、品牌/品类相关性、使用优先级、适用营销渠道、数据更新时间、负责人）；Excel 导出始终输出完整 15 列标准表头。
- **词条抽屉（`hashtag-drawer.tsx`）**：
  - 顶部：`核心话题量` 大号 `tabular-nums` 数值（含可读单位、趋势与优先级上下文，无嵌套边框）+ `近期热门原帖样本（Top 5）`（保留 `sanitizeSamplePosts`、`sanitizeDisplayText`、单条立即刷新；空态 `暂未采集热门原帖，点击立即刷新获取`；来源标签 `数据来源：` 使用纯业务文案）。
  - 下方：15 列标准属性可编辑表单（保留保存 / 刷新 / 归档动作）；不展示 `normalized_key`、`NFC`、`offline_fixture`、`last_task_run_id`、`last_raw_record_id`、原始 `heat_score` 与接口路径。
- **覆盖缺口与平台分布（`analytics-panel.tsx` + `lib/topic-radar-analytics.ts`）**：
  - `欧洲 6 国 × 8 大母婴品类缺口表`（6 国 UK/FR/DE/IT/ES/PL × 8 大核心品类）以清晰色块单元格呈现，5 秒可扫读；缺口格直接显示并可点击 `缺词 · 去补充`；其他格显示 `3 词` 等内容。保留导出函数 `getMatrixCellBadge`、`getMatrixCellTone`、`summarizeAnalyticsBoundary`，标签只使用 `已覆盖` / `样本不足` / `缺词 · 去补充` / `未测`（绝不出现破折号或空值）。`summarizeAnalyticsBoundary` 输出纯中文摘要（如 `全量词条 4 条 · 已覆盖 12 格 · 缺词 36 格`），零 `min_n`、`离线夹具`、`实网`。
  - 保留简洁 `平台分布` 摘要，移除学术脚注、嵌套框与工程口径术语。
- **候选池与弹窗（`candidate-pool.tsx`、`explore-modal.tsx`、`keyword-batch-modal.tsx`、`import-export-modals.tsx`）**：
  - 可见文案全面业务化：`Exa 母语社区拓词`（替代旧「语义」说法）、`当前为示例数据模式，暂未开启母语社区拓词`、`开启每日定时更新`、`保留法语/德语重音符号`、`一键送入词库采集`（旧页面名 `话题雷达` 统一改为 `Hashtag 词库` / `词库`）；保留 `dataOriginBadgeVariant`、`formatDataOrigin`、`expandTopicRadarProfileWithExa`、`sanitizeExaCandidates`、`sanitizeExaEvidence`、`D10StateBoundary` 与 `一键送入词库采集` 等契约钩子。

### 4.2 `/profiles` · 产品档案

- `<PageHeader title="产品档案">`：无工程副标题（不出现 `(/profiles/{id}/explore)`、`NFC 字符保真声明`、`离线夹具 · 受限样本` 等），可选 `<= 28` 字业务副标题（实际：`维护目标市场的产品信息与当地常用说法`）；右侧最多 1 个主按钮 + 1-2 个次按钮（`刷新列表`、`新建产品档案`），移除 `BoundaryStrip` 与顶部状态徽标堆。
- 右侧详情固定展示五类原生语种搜索词根（逐字固定）：`人群`、`产品品类`、`用户痛点`、`使用场景`、`核心卖点`。
- 详情顶部 2 个直觉动作：`检索三平台热门标签`、`Exa 母语社区拓词`；保留 `expandTopicRadarProfileWithExa`、`sanitizeExaCandidates`、`sanitizeExaEvidence`、`D10StateBoundary`、`一键送入词库采集` 引用。
- 全页自然业务中文反馈；缺失值使用 `暂无` / `暂无品类` / `未指派` / `待更新`，绝不使用破折号；保留 CRUD、搜索词根编辑与探索链接功能；无嵌套卡片边框、无渐变、无 `opacity-` 禁用态。

### 4.3 `/watchlist` · 定时更新管理

- `<PageHeader title="定时更新管理">`，可选纯业务副标题（实际：`管理话题的每日定时刷新与更新状态`）；移除 `BoundaryStrip` 与默认可见的接口路径/字段名/代码变量（`/items/auto-update`、`/scheduler/run`、`TaskRun`、`auto_update=true`、`freshness_status`、`stale_hours`、`next_scheduled_at`、`force=true`、`limit`、`auto_update_enabled`、`离线夹具`、`实网`、`冻结快照`）。
- 主表严格 7 列（逐字固定）：`Hashtag`、`国家 · 平台`、`当前话题量`、`趋势`、`上次更新时间`、`自动更新状态`、`操作`；操作按钮为 `立即刷新` / `暂停`，暂停后为 `恢复`；每行最多 2 个状态徽标，数据来源用轻量纯文字表达（保留 `dataOriginBadgeVariant`、`resolveDataOrigin`、`formatDataOrigin`）。
- Facebook 手工词条安静展示 `手工维护（不支持自动抓取）`，不参与自动刷新。
- 保留批量刷新/批量暂停/恢复工具栏、单条立即刷新、自动更新开关，以及候选池入口 `router.push("/topic-radar?view=candidates")`。
- 顶部保留最多 4 枚 UX-1 `<InlineMetricSummary>` 指标卡，由 `buildWatchlistMetricTiles` 提供纯业务中文 `hint` / `explanation`；无数据时状态视为未测（`未测`），不得出现破折号/空白/假零值。

### 4.4 `/sources` · 数据连接与今日额度

- `<PageHeader title="数据连接与今日额度">`，可选纯业务副标题（实际：`查看三个数据通道今日用量与账户余额`）。
- **首屏三张数据通道额度卡**（响应式 `grid-cols-1 md:grid-cols-3`）：
  | 通道 | 副标题（逐字固定） | 展示 |
  |---|---|---|
  | `TikHub` | `三平台实时数据` | `今日已用次数 / 每日上限`（如 `12 / 100`）、`账户剩余可用余额`、`刷新余额` |
  | `Exa` | `欧洲母语社区拓词` | 同上；余额不可探针时显示 `待查询` / `点击刷新余额查看` |
  | `Monid` | `Instagram 总量与备用通道` | 同上 |
  - 数值使用 `kpi-value` / `tabular-nums`；每卡保留 `data-testid="live-engine-card-${provider}"`、`formatQuotaUsage`、`probeSourceBalances` 与 `刷新余额` 按钮；保留 `D10StateBoundary`、`mapApiErrorToD10State`。
  - 可选的单次限价 / 每日预算上限以纯业务中文小字展示，不出现 `配额账本`、`实网` 等工程词。
- **业务模块状态表**（3 行，无嵌套边框，每行最多 1 个状态徽标）：
  | 业务模块 | 当前状态 | 说明 |
  |---|---|---|
  | `Hashtag 词库` | `实时采集已开启`（离线模式诚实显示 `示例数据模式`） | 按真实运行模式动态推导 |
  | `用户痛点参考` | `历史样本库` | 历史样本 |
  | `热门视频参考` | `历史样本库` | 历史样本 |
- **折叠高级诊断**：页面底部固定渲染默认关闭的 `<details>`（**不得带 `open` 属性**），`summary` 逐字固定为 `展开高级系统组件诊断（仅供研发运维排查）`；所有旧版工程内容（4 类采集器分区常量、90 个采集器清单、五态能力矩阵、`runtime_gate`、`decision_contract`、`COLLECTION_NETWORK_MODE`、原始 JSON、`导出能力清单 (JSON)`、`查看底层采集器`、`三态业务拍板权限契约`、`sources-group-row-` 等）全部迁入独立文件 `src/components/sources/advanced-diagnostics.tsx`（导出 `AdvancedDiagnostics`），默认首屏零黑话。
- 高级诊断文件不进入默认可见文案反黑话扫描；其余 `/sources` 主文件与页面仍受全部门禁约束。

### 4.5 后端筛选契约与兼容

- `GET /api/topic-radar/items` 的 `data_origin=live` 作为业务桶映射全部 `live_*`（`live_hybrid` / `live_tikhub` / `live_monid`），其余精确值 `offline_fixture` / `manual_import` 等保持原精确匹配，非法值继续返回 400。
- 词库导出（JSON/CSV/XLSX）继续输出完整 15 列标准表头；列表 total 与筛选行为保持一致。

---

## 5. Wave UX-3 v2.2 设计契约

### 5.1 `/voc` · 用户痛点原声（单列评论卡片流）

- **页头**：`<PageHeader title="用户痛点原声">`，动态副标题 `共 ${sampleTotalDisplay} 条母婴真实用户评论，供提炼拍摄痛点与开场白参考`（接口缺失时兜底 423 条；样本拆分兜底 Reddit 248 条 + TikTok Shop 已购评价 175 条）。右侧动作仅 2 个：`样本说明`（打开 `OverlayPanel` 右侧抽屉，`max-w-[480px]`）与 `刷新原声`（读取中显示 `读取中`）。
- **删除旧版**：黄底 G7 门禁提示、`BoundaryStrip`、4 枚 `核心指标摘要（7 要素 · 4 列）` 指标卡、68/32 双栏右侧六层证据账本/四框架计数/平台拆分/FC 红线侧栏与四框架筛选标签。
- **`样本说明` 抽屉**：只用大白话说明样本构成与局限：`评论来源`（`Reddit 社区讨论`：自然讨论、诊断求助、早期样本；`TikTok Shop 已购评价`）、`怎么读这份样本`、`样本局限说明`（单标注员、未做交叉校对、不输出整体情绪占比），footer `知道了`；抽屉内同样不得出现 `G7`、`metric_rows`、`FC-01..FC-12`、`min_n`、`raw_object`、`canonical_record`、`frame_membership`、`run-20261029-v2`、`离线夹具` 等技术词。
- **主体**为全宽单列 `section[aria-label="用户痛点原声卡片流"]`：
  - 精简筛选行：搜索框 `搜索原声关键词`（250ms 防抖）、平台下拉 `全部平台` / `Reddit` / `TikTok Shop 已购评价`、`清空筛选`；保留 API 入参 `platform` / `q` / `limit=20` / `offset`。
  - 分页条 `nav[aria-label="原声列表分页"]`：`上一页` / `下一页` / `第 X / Y 页 · 共 N 条`（`tabular-nums`）。
  - 单条卡片（单层外框，无套娃边框）阅读顺序固定为三段：
    1. 顶部加粗 `痛点提炼`（来源字段 `pain_mechanism_criterion`，空值 `暂无痛点提炼`）与左侧品牌蓝竖线的 `前 3 秒开场白`（来源字段 `reusable_hook_3s`，空值 `暂无开场白`）。
    2. 浅灰 `--surface-secondary` 原声引用块（无额外边框）：显示 `quote || text || title`（空值 `暂无评论原文`），默认 `line-clamp-3`；原文超过 120 字或超过 3 行时提供 `展开全文` / `收起` 切换（`aria-expanded`）。右上角只保留平台徽标：`Reddit` 或 `TikTok Shop 已购评价`。隐藏 `canonical_id`（`c-...`）、`frames`、`evidence_grade`、`product_match`、`codes_hit`、`medical_flags`、语种/体验范围/来源标签等工程字段。
    3. 底部动作：`复制开场白`（`navigator.clipboard.writeText`，成功显示 `已复制`，失败显示 `复制失败，请手动选择`）与 `用此痛点建选题单`（`router.push("/briefs?voc_id=...")`，跳转参数内部使用 `canonical_id`，界面不显示 ID）。
- **状态文案**：加载/错误/未接入/空态统一使用 `D10StateBoundary` 纯中文文案（`正在读取用户痛点原声` / `当前筛选下暂无评论原声` 等）。
- **静态契约测试**：`stitch-wiring.test.ts` 断言上述标题、副标题、样本说明、卡片三段、复制/建选题单、`line-clamp-3`、平台标签、`fetchVocSummary` / `fetchVocRecords` 与旧技术区块移除；`app-shell.test.ts` 断言全站唯一 `PageHeader` 与零内联 `<h1>`。

### 5.2 `/virals` · 热门视频拍法参考（拍法列表 + 三步时间线）

- **页头**：`<PageHeader title="热门视频拍法参考">`，动态副标题 `基于 ${nVideosText} 条高互动母婴视频归纳可复用的前 3 秒开场套路（已单独标记节日热点视频）`（兜底 288 条）。右侧动作：`刷新` 与 `样本说明`（`OverlayPanel` 右侧抽屉，`max-w-[460px]`；大白话说明样本总数、节日热点（万圣节）视频条数/占比（默认 64 条 / 22.2%）与常青视频条数（224 条），并提示发布前按当地广告规范复核；不出现 SHA、schema、表名或 API 路径）。
- **删除旧版**：`BoundaryStrip`、黄色警告墙、4 枚 `7 要素` KPI 卡、归档技术指标面板，以及 `source_status=snapshot_only`、`abi_migtest`、`generation_available`、`replicability`、`本地快照`、`TTL`、`min_n`、`万圣节偏态隔离` 等工程词。
- **左栏 `section[aria-label="拍法类型列表"]`**：
  - 筛选：`优先尝试` 切片（`onlyHighLowSat`）、`节日热点` 切片（`onlySeasonalSkewed`）、`搜索拍法关键词`、`清空筛选`；计数 `显示 X / 共 10 种拍法`（`tabular-nums`）。
  - 默认选中 `F1`（不存在时选第一条）；保留 `fetchViralsSummary`、`fetchViralMechanismDetail`、`filterViralMechanisms`。
  - 每张拍法卡只显示业务信息：拍法名称、两行摘要（`line-clamp-2`）、`参考视频 N 条`、`拍摄难度：{difficulty_label 或兜底}`、`推荐度：{recommendation_label 或兜底}`；默认不突出原始 `F1` 等集群编号；推荐度使用单个状态徽标（每行最多 1-2 个徽标）。
- **右栏 `section[aria-label="拍法拆解详情"]`**：
  - 头部展示拍法名、一句话摘要、`参考视频 N 条`、`拍摄难度：`、`推荐度：` 与主按钮 `带入选题单`（`router.push("/briefs?viral_cluster=...")`）。
  - 垂直时间线 `section[aria-label="拍法三步拆解"]` 固定三段标题与时间区间（逐字固定）：`0-3 秒怎么抓人`（`0-3 秒`）、`3-15 秒怎么讲痛点`（`3-15 秒`）、`15-30 秒怎么给方案`（`15-30 秒`）；每段按顺序展示四个业务字段：`这步要做什么`（`goal`）、`画面怎么拍`（`visual_direction`）、`口播/字幕参考`（`script_cue`）、`为什么有效`（`evidence_anchor`），空值显示 `待更新`；左侧品牌蓝竖线 + 圆点时间线，不用宽表或嵌套卡片。
  - `评论互动案例`（`aria-label="评论互动案例"`）：引用真实评论原文、`点赞 N`（`tabular-nums`）、纯中文共鸣说明（不含 `comment_id` / `source_kind` / `question_cluster:`），空态 `暂无评论互动案例`。
  - `参考视频样本`（`aria-label="参考视频样本"`）：紧凑卡片显示 caption、`峰值播放`、`节日热点视频` / `常青视频` 标签、可选 `含版权角色风险` 与自然语言 `hook_3s_suggestion`；隐藏 `video_id` / `rule` / `tier` / `ip_terms` 原始码，空态 `暂无参考视频样本`。
- **静态契约测试**：`stitch-wiring.test.ts` 断言三段标题、时间区间、业务字段、难度/推荐度标签、`带入选题单` 路由与旧技术字段移除。

### 5.3 `/briefs` · 选题单（三块业务表单 + 底部导出/确认栏）

- **页头**：`<PageHeader title="选题单">`，副标题 `把选词、痛点和拍法整理成一页可确认的拍摄方案`；当选中选题单已有 `latest_draft_id` 时，`actions` 只显示次按钮 `查看脚本草稿`（跳转 `/drafts?draft_id=...`）。删除旧标题 `选题简报`、旧 meta 徽标、`BoundaryStrip`、4 枚 `核心指标摘要（7 要素 · 4 列）` 指标卡与公文腔模块标题。
- **左侧队列 `aside[aria-label="选题单列表"]`**：标题 `选题列表`、计数 `共 N 份 · 当前显示 M 份`、主按钮 `新建选题单`、状态筛选（`草稿` / `待确认` / `已通过` / `已退回` / `已生成脚本`）；每行显示选题标题、国家 · Hashtag、`已生成 N 份脚本`（`tabular-nums`）与最多 2 枚徽标（状态 + `资料齐备 ready/total`）。
- **编辑区四个紧凑区块**（外层 section + 发丝线分隔，无卡片套娃、无公文腔）：
  1. `section[aria-label="关联标签与目标市场"]`，标题 `关联标签与目标市场`：`选题标题`、`关联产品档案`、`主 Hashtag`、`关联 Hashtags（多选）`（含 `筛选 Hashtags`、`已选 N 个` 与可搜索复选列表）、`目标国家`、`语种`、`适用品类（多选）`、`营销渠道（多选）`。
  2. `section[aria-label="核心痛点与前 3 秒拍法"]`，标题 `核心痛点与前 3 秒拍法`：`筛选用户原声`（占位 `输入原声关键词或平台筛选`；选项展示原声摘要片段 + 纯平台标签 `Reddit` / `TikTok Shop 已购评价`，不显示 `canonical_id`）、`爆款拍法参考`（显示拍法纯名称，不显示 `F1` 等原始编号）、`核心痛点与热度信号`、`前 3 秒怎么拍`；建议时长 / 合规提醒 / 反证与限制折叠进 `<details>` `更多说明（可选）`。
  3. `section[aria-label="达人稿与官方稿分工"]`，标题 `达人稿与官方稿分工`：`达人稿与官方稿分工` 文本域，占位文案 `说明达人稿（第一人称真实体验）与品牌官方稿（专业解答与安全说明）各自说什么`。
  4. 底部动作栏：次按钮 `保存草稿`、`提交确认`、`退回修改`（按状态显示）、`导出选题单`（调用 `handleExportBrief("md")`）、`导出 JSON`（`handleExportBrief("json")`），主按钮 `确认通过并生成脚本`（调用 `handleApproveAndGenerate()`，成功后 `router.push("/drafts?draft_id=...")`；当无草稿编号返回时给出纯中文提示）。导出按钮在未选中已保存选题单时禁用，反馈使用 `exportFeedback` / `exportError` 纯中文条。
- **流程与预填**：保留选择选题单加载详情、新建、保存/更新、提交确认、退回修改、Markdown/JSON 导出、`useSearchParams` + `parseBriefQueryPrefill` 预填（`?voc_id` / `?viral_cluster` / `?brief_id` / `?item_id`）、`app/(workbench)/briefs/page.tsx` 的 `Suspense` 包裹与 `正在加载选题单` 兜底；导出通过 `downloadBriefExport` 请求真实导出路径。
- **禁用旧口吻**：`G7`、`7 要素`、`双身份`、`多身份`、`拍板`、`起势信号锚点`、`双蓝线证据卡` 等（briefs/drafts 目录额外黑名单 `拍板`）。

### 5.4 `/drafts` · 脚本草稿（双栏文档式定稿工作室）

- **页头**：`<PageHeader title="脚本草稿">`，副标题 `同一选题的两份脚本，核对后即可定稿导出`；删除旧标题 `多身份草稿`、旧长副标题、meta 徽标、`BoundaryStrip`、4 枚指标卡与溯源技术段。
- **左侧 `aside[aria-label="草稿列表"]`**：标题 `草稿列表`、计数 `共 N 份脚本`；每行选题标题、国家/语种、纯中文状态徽标（`待确认` / `已定稿`），最多 2 枚徽标；空态/错误/加载态纯中文。
- **工作室头部**：选题标题、状态徽标、`国家 / 语种`、`第 N 版`（`tabular-nums`）；动作 `查看选题单`（`/briefs?brief_id=...`）、`保存修改`、`重新生成脚本`、`导出 JSON`。元信息条仅显示 `关联产品档案：{profileName} · 共 N 个 Hashtag`、`复制 Hashtag` 与 `嵌入 Hashtag` 输入框（保留 `embedded_hashtags` 保存能力，不出现 NFC / `canonical_id` / `draft_id` 等词）。
- **主体**为文档式双栏 `grid grid-cols-1 gap-5 lg:grid-cols-2`（窄屏折单列，无嵌套卡片边框）：
  - 左栏标题逐字固定 `达人种草稿（第一人称真实体验）`，右栏标题逐字固定 `品牌官方稿（专业解答与安全说明）`。
  - 每栏三段脚本：`0-3 秒开场`、`3-20 秒痛点与体验`（官方栏 `3-20 秒产品解答`）、`20-30 秒结尾引导`（字段 `hook_00_03s` / `body_03_20s` / `cta_20_30s`），段落间用底部发丝线分隔而非嵌套卡片。
  - 每段右上角提供单段复制按钮（`复制` / `已复制` / 失败 `复制失败`，`aria-label` 如 `复制开场 0-3 秒` / `复制痛点与体验 3-20 秒` / `复制产品解答 3-20 秒` / `复制结尾引导 20-30 秒`；使用 `navigator.clipboard.writeText` 与 `try/catch`）。
  - 每栏顶部醒目展示当地广告合作标识：`当地广告合作标识：{disclosureLabel || "未测"}`（由 `resolveCountryDisclosure` 与脚本自带 `commercial_disclosure` 推导；如 FR `Collaboration commerciale`、DE `Anzeige / Werbung`）；官方栏额外显示 `官方频道标识：{officialChannelMarker || "未测"}`。
- **底部定稿区 `section[aria-label="定稿核对"]`**：标题 `定稿核对`，状态徽标 `未勾选 N 项` 或 `已定稿锁定`，纯中文 readiness 提示；4 个必须保留的 `<input type="checkbox">`（`checked` 来自后端 `approval_checklist`，映射纯中文标签）：
  - `native_oral_proofread` -> `母语表达已通读顺口`
  - `local_disclosure_placed` -> `当地广告合作标识已放在开头或显眼位置`
  - `fact_anchor_verified` -> `产品信息与卖点已核对无误`
  - `safety_and_g7_guard` -> `没有夸大功效或医疗承诺`
  - 主按钮 `定稿锁定`（`disabled={!readiness.ready || isLocked || actionsBusy}`，调用 `handleLockDraft` -> `lockDraft(id, { approval_checklist })`；锁定成功显示 `已定稿锁定` 并保留复制/导出）；次按钮 `导出 Markdown`（`handleExport("md")`）。编辑 textarea、`嵌入 Hashtag` 与 checklist 在锁定时用显式 disabled 颜色 token 禁用，不得使用 `opacity-80` 等透明度禁用态。
- **流程与预填**：保留 `fetchDrafts` / `fetchDraft` / `updateDraft` / `regenerateDraft` / `lockDraft` / `downloadDraftExport`、`useSearchParams` + `parseDraftQueryPrefill`（`?draft_id` / `?brief_id`）、`Suspense` 包裹与 `正在加载脚本草稿` 兜底。

### 5.5 后端自然语言直出与前端类型契约（Wave UX-3）

- **VOC 原声与提炼**：后端 `trend_workbench_voc.py` 基于 423 条真实评论产物改写 `pain_mechanism_criterion` 与 `reusable_hook_3s`，输出自然口语中文、避免模板化套话（禁用 `用户自述孕期腰腹重力承载压力`、`核心物理诉求聚焦于`、`具备第一人称完整佩戴体验`、`力学反馈` 等旧模板句），并保证开场白具备足够区分度；机器字段（`g7_status="BLOCKED"`、`metric_rows_count=0`、`counts`、`forbidden_conclusions`、`evidence_ledger`、`frames`、`platforms`）保持兼容，直接展示的 `zero_metric_row_reason`、`quantitative_metrics[].blocked_reason`、`evidence_boundary` 文本以及 overview/brief/draft 的证据边界字符串清洗为纯中文。
- **Virals 拍法与三段式**：后端 `trend_workbench_virals.py` 将三段式模板（F1..F10）改写为导演式中文；`three_act_structure` 的 `stage` 逐字固定为 `0-3 秒怎么抓人` / `3-15 秒怎么讲痛点` / `15-30 秒怎么给方案`，`time_range` 为 `0-3 秒` / `3-15 秒` / `15-30 秒`；前端 `ViralMechanismCluster` 类型新增可选 `difficulty_label?: string` 与 `recommendation_label?: string`（如 `上手容易` / `需要实拍演示` 等；推荐度 5 种：`优先尝试` / `值得试拍` / `节日热点` / `稳健常青` / `谨慎跟拍`），列表与详情优先使用后端标签并提供纯中文兜底；`hook_3s_suggestion` 不得复用 `结合 #xxx 真实场景 + 前 3 秒以...为视觉锚点` 模板；`linked_comments[].resonance_criterion` 与 `get_virals_summary` 直接展示文案去除 `snapshot_only` / `abi_migtest` / `TTL` / `min_n` / `G7` / `离线夹具` 等工程词，数值字段（`n_videos=288`、万圣节占比 22.2% 等）与原始 `source_status` 兼容字段保持准确。
- **生成草稿与种子数据**：`trend_workbench_drafts.py` 的 8 语种 `koc_body`/脚本模板与 `seed_topic_radar.py` 的种子简报/档案文案移除 `G7` / `话题雷达` / `离线夹具` / `metric_rows` / `FC-01` 等可见术语，保留内部 checklist id（`safety_and_g7_guard` 等）、状态与 6 国披露标签；新增 `tests/integration/test_trend_workbench_copy_hygiene.py` 覆盖。
- **前端类型与门禁**：`src/lib/api/trend-workbench.ts` 保留现有字段兼容并允许上述新增可选字段；`anti-jargon-gate.test.ts` 增加后端服务源码级检查，断言 `trend_workbench_service.py` / `trend_workbench_voc.py` / `trend_workbench_virals.py` 不再包含上述旧模板短语与视觉锚点模板（后端 pytest 另行覆盖输出数值与唯一性校验）。

### 5.6 首屏密度与 E2E / 生产巡检对齐（Wave UX-3）

- **首屏密度基线（1440×900）**：`/overview` 今日待办首屏在 900px 高度内完整显示 4 枚 KPI 卡与 `优先处理事项` 首条待办（无黄色免责声明墙、无 `7 要素` / `证据边界铁律`）。
- **九路由纯中文与反黑话检查**：E2E 与 `scripts/verify-prod-geo.mjs` 覆盖 9 个登录后路由：`/voc` 验证 423 条、痛点/开场白/展开全文/平台标签/复制/建选题单与样本说明；`/virals` 验证 288 条、拍法字段与三段标题、评论案例、`带入选题单`；`/briefs` 验证三块标题、`导出选题单` 200 与 `确认通过并生成脚本` 进入 `/drafts?draft_id=...`；`/drafts` 验证双栏标题、单段复制、当地披露标识、4 个 checkbox 与 `定稿锁定` 前后置状态、`导出 Markdown` 200；`/profiles` / `/watchlist` / `/sources` 保持 UX-2 契约；九页 SSR HTML 不得包含旧黑话（`G7 定量情绪占比锁定为未测`、`离线夹具`、`abi_migtest`、`snapshot_only`、`7 要素`、`FC-01`、`多身份草稿`、`话题雷达`）。
- **生产数据巡检**：校验 VOC 全量 423 条记录均有非空痛点提炼与开场白、无旧模板句、开场白唯一数与记录数一致；Virals 每个拍法均有 `difficulty_label` / `recommendation_label` 且 `F1` 三段标题逐字匹配；Overview 直出文本无 `离线夹具` / `G7 BLOCKED` / `7 要素` / 表名；保持 TLS、鉴权、导出、活跃上下文与密钥卫生检查不变。

## 6. 五项硬性门禁（不可违背）

### 6.1 `#129`：禁用装饰性统计图表、禁用 `/dashboard`、核心指标必用 3 层 `<InlineMetricSummary>`

1. **严禁装饰性 `<svg>/<canvas>` 统计图表**：页面内禁止渲染折线图、柱状图、饼图、雷达图、热力色块矩阵等 `<svg>`/`<canvas>` 统计可视化；趋势与对比通过表格、键值行、纯 CSS 文本进度条/比例条（带精确数值与分母）和 `<InlineMetricSummary>` 表达。
   - 例外：仅允许 `1.75px` 几何线性 UI 图标（带 `aria-hidden="true"` 或可访问标签）、无图表语义的品牌字标，以及既有的报告详情 `iframe srcdoc`（只读归档报告视图，不新增新图表）。
2. **严禁 `/dashboard` 路由**：不创建 `src/app/dashboard`；登录后默认跳转 `/overview`。若用户直接输入 `/dashboard` 返回 404 或重定向至 `/overview`（**不得存在 `/dashboard` 页面实现**）。
3. **所有核心指标采用 v2.0 3 层极简 `<InlineMetricSummary>` / `<MetricTile>`**：卡片表面只呈现 3 层（业务名 + `说明` 触发、`tabular-nums` 主值 + 单位、`<=16` 字单行提示/链接），高度 `<= 96px`；底层数据口径（样本量与门槛、来源模式、状态、窗口、目标口径）由 `@/lib/metric-display` 承载，并在用户点击/聚焦 `说明` 后以大白话 Popover 渐进呈现。严禁平铺 6-7 行键值面板；严禁在 Popover 中出现表名或 `min_n=` 等工程符号。

### 6.2 `DT-8`：Icon-Only + 文字配对，严禁 Emoji 与 Unicode 符号

- **严禁在 UI 文本中出现任何 Emoji**（如 `📈`, `🔥`, `✅`, `⚠️` 等）。
- **严禁使用任何 Unicode 符号替代图标或状态标记**：明确禁止 `✓`、`✗`、`✘`、`✔`、`⚠`、`●`、`○`、`▲`、`▼`、`→`、`←`、`↑`、`↓`、`★`、`☆`（列表符号除外，但状态/导航/面包屑分隔严禁使用 `→` 等符号）。
- **统一使用 `1.75px` 几何线性 SVG 图标配明确文字**：基于 `lucide-react` 封装统一 `<Icon>` 组件，强制 `strokeWidth={1.75}`、`strokeLinecap="round"`、`strokeLinejoin="round"`，且必须与可读文字标签配对（除已具 `aria-label` 的图标按钮外，装饰性子图标加 `aria-hidden="true"`）。

### 6.3 `A2`：缺失或未评估值必须显式展示「未测」或「样本不足」

- 任何缺失、为 `null`/`undefined`、尚未采集、尚未计算、被阻断或样本不足的字段，**必须显式展示中文状态词**：`未测`、`样本不足`、`未接入` 或 `未授权`。
- **严禁折叠为 `—`、`-`、`--`、`N/A`、`NaN`、空白**或静默回退为 `0`。
- 示例：
  - 热度变化缺失 -> 展示 `未测`（不得显示 `—`）。
  - 样本量少于门槛 -> 展示 `样本不足`。
  - 无最近采集时间 -> 展示 `未测（尚无运行记录）`。
  - 官方 YouTube / Reddit 未接入 -> 展示 `未接入`。
- `resolveMetricTileDisplay` 仍须输出 `未测` / `样本不足` 并保留兼容字段 `sampleText`（如 `n=4 / min_n=8`），供底层计算与回归测试使用。

### 6.4 `A6`：状态徽标与 `#1D4ED8` 保持至少 15° 色相差

- 任何状态徽标（Danger / Warning / Success / Info / Neutral）必须满足：**徽标前景色或边框色相对品牌主色 `#1D4ED8`（Hue `224.3°`）的 HSL 色相差 `ΔH ≥ 15°`**（实际采用色板已校验：`135.7° / 161.7° / 61.4° / 23.0° / 15.7°` 全部达标）。
- 禁止新增或混用与 `#1D4ED8` 色相差 `< 15°` 的蓝色系（如 `#2563EB`、`#3B82F6`）用于状态徽标，以免状态与品牌行动色混淆。
- 状态徽标必须同时满足：`1.75px` 线性图标 + 中文状态文字 + 语义三色三元组（前景/背景/边框），不得仅依赖色块传意。

### 6.5 `D10`：完整定义十种界面状态

任何数据面板、列表、详情区与聚合接口渲染点，必须完整实现以下 10 种界面状态，并统一接入 `<D10StateBoundary state="..." />`（导出常量 `D10_STATES` 与 `D10_STATE_META`）：

| 编号 | 状态名 | 代码常量 | 语义色 | 图标（1.75px） | 标题文案 | 说明与边界 | 用户可执行动作 | 严禁表现 |
|---|---|---|---|---|---|---|---|---|
| 1 | `加载中` | `loading` | Neutral/Info | `Loader2`（有限旋转，遵循 reduced-motion）或静态骨架 | 正在读取数据 | 保留容器几何占位，`aria-busy="true"` | 无需操作（可取消导航） | 全屏白屏闪烁、无占位跳动 |
| 2 | `暂无数据` | `empty` | Neutral | `Inbox` | 暂无符合条件的数据 | 区分「尚未生成记录」与「当前筛选无命中」 | 调整筛选 / 前往创建或探索 | 把空数据说成「成功」、画假占位行 |
| 3 | `读取失败` | `error` | Danger | `CircleAlert` | 读取失败 | 明确包含「这不代表没有数据」说明；`role="alert"`；技术堆栈收进折叠区；提供 `重试读取` 按钮 | 重试读取 / 查看技术诊断 | 暴露原始 Provider 报错明文给业务主视图 |
| 4 | `未接入` | `unconfigured` | Neutral | `PlugZap` | 该能力尚未接入 | 明确说明上游未建成或数据源未连接 | 查看已归档快照 / 前往数据连接与额度 | 渲染一个必败的「立即生成」主按钮 |
| 5 | `未授权` | `unauthorized` | Warning | `KeyRound` | 尚未授权或凭据缺失 | 缺少配置密钥或处于未授权边界 | 查看所需权限 / 前往数据连接与额度 | 把未授权数据展示成 0 或破折号占位 |
| 6 | `样本不足` | `insufficient_sample` | Warning | `TriangleAlert` | 样本不足 | 用纯中文展示当前样本量与缺口原因（如「当前样本 4 条」，不出现 `min_n=` / `n=` 工程符号） | 查看补证动作 / 发起新一轮采集建议 | 用小样本算总体百分比或排名 |
| 7 | `计算中` | `computing` | Info | `RefreshCw` | 正在计算 / 汇总中 | 对应异步任务处理中，展示已耗时间或步骤 | 查看运行进度 / 离开后自动通知（`aria-live="polite"`） | 假装成功、伪造 100% 进度条动画 |
| 8 | `数据过期` | `stale` | Warning | `Clock` | 数据已过期 | 展示最后观测时间与已超时效窗天数，数据仍可读但必须标过期 | 发起增量刷新 / 触发重新采集 | 静默展示过期数据并宣称实时有效 |
| 9 | `无权限` | `forbidden` | Danger | `ShieldX` | 无权访问该工作区资源 | 对应 403 / 跨工作区隔离 | 返回有权限页面 / 切换工作区 / 联系管理员 | 泄露「是否存在」的 404/403 细节 |
| 10 | `已达今日上限` | `quota_reached` | Warning | `Gauge` | 已达今日采集或配额上限 | 对应配额或无配额上限阻塞 | 查看限额说明 / 次日自动恢复或申请额度调整 | 继续允许触发扣费采集、显示假队列 |

---

## 7. 反黑话门禁（Anti-Jargon Gate）

- **门禁测试**：`apps/trend-workbench/src/__tests__/anti-jargon-gate.test.ts`（`node:test` + `node:assert/strict` + TypeScript AST 可见文案提取器 + 原文级注释遮罩扫描）。
- **核心 16 项黑名单**（扫描源码原文与可见文本；英文表名/接口/符号不区分大小写，中文精确匹配）：

```text
离线夹具
冻结快照
7 要素
GET /api/
POST /api/
trend_content_briefs
trend_identity_drafts
topic_radar_profiles
last_collected_at
min_n=
G7 BLOCKED
metric_rows
趋势观星
内容策源
多身份草稿
证据边界铁律
```

- **全站扩展可见黑名单（v2.2 落地）**：
  - **旧术语与公文腔**：`实网`、`离线`、`离线种子`、`夹具`、`话题雷达`、`多身份`、`双身份`、`策源输入`、`策源`、`载体规格`、`G7`、`FC-01`、`FC 禁止结论`、`7 要素` / `7要素`、`机制族`、`黄金钩子`、`回测`、`留存率`、`复刻率`、`红海`、`本地快照`、`TTL`、`视觉锚点`、`万圣节偏态隔离`、`今日起势`、`起势信号锚点`、`双蓝线证据卡`、`口径已核`、`破圈起势` 等。
  - **工程字段 / 枚举 / 表名 / 采集器常量**：`source_status`、`snapshot_only`、`snapshot_archive`、`generation_available`、`replicability`、`abi_migtest`、`raw_object(s)`、`canonical_record(s)`、`canonical_id`、`frame_membership`（复数）、`evidence_ledger`、`forbidden_conclusions`、`zero_metric_row_reason`、`source_kind`、`question_cluster`、`run-20261029-v2`、`run_id`、`g7_status`、`metric_rows_count`、`evidence_grade`、`product_match`、`codes_hit`、`medical_flags`、`tiktok_shop_verified`、`check_id=`、`fact_anchor`、`disclosure_checks`、`generation_mode`、`min_n` / `min_n=`、`provider=offline`、`auto_update=true`、`stale_hours`、`TaskRun`、`normalized_key`、`NFC`、`decision_contract`、`runtime_gate`、`last_*`、`next_scheduled_at`、`OFFLINE_COLLECTORS` / `PROVIDER_API_COLLECTORS` / `GUARDED_HTTP_COLLECTORS` / `UNSUPPORTED_COLLECTORS`、`COLLECTION_NETWORK_MODE`、`force=true`、`heat_score`、`topic_radar_items`、`data_origin`、`offline_fixture`、`freshness_status`、`auto_update_enabled` 等。
  - **`briefs` / `drafts` 目录额外黑名单**：`拍板`（`/overview` 仍保留旧待办状态文案，不纳入该目录级禁用）。
  - **代码标识符豁免边界**：代码内部合法标识符与属性（`canonical_id` 用于 React `key` / `href` 参数 / 表单选中，`disclosure_checks` 读取用于锁定校验，`fact_anchor_verified` / `safety_and_g7_guard` 作为 checklist 内部 id，`occurrences` 作为候选词出现次数，`data-testid` 等测试属性，以及 `source_status` / `snapshot_only` 的代码比较）不视为可见文案泄漏；仅当它们以 JSX 文本、可见属性、UI 文案字段或直接渲染技术属性（如 `{record.canonical_id}`、`{summary.source_status}`）出现时才失败。
- **双轨扫描机制（UX-3 升级）**：
  1. **可见文案 AST 提取扫描**：提取 JSX 文本节点、可见 JSX 属性（`title` / `aria-label` / `placeholder` / `label` 等）、UI 字符串字面量与模板文本片段；忽略 import/export 路径、注释、TS 类型字面量、`className` / `data-testid` / `href` / `key` / `value` 等非可见属性子树与对象属性名；同时检测直接渲染的技术属性（`data_origin`、`freshness_status`、`g7_status`、`metric_rows_count`、`source_status`、`generation_available`、`replicability`、`canonical_id`、`evidence_grade`、`product_match` 等）。
  2. **原文不可辩驳串扫描（注释遮罩）**：用 TypeScript scanner 将单行/块注释替换为空格并保留行号，再对非注释源码扫描带前导斜杠的 `/api/` 路径、`GET /api/`、`POST /api/`、`auto_update=true`、`TaskRun`、`provider=offline`、`NFC`、`min_n` 等标签位、四类采集器常量、`decision_contract`、`runtime_gate`、`metric_rows`、`G7 BLOCKED`、`FC-01..FC-12` 模式、DB 表名与旧中文黑话；注释不误报，但真实字符串、模板或 JSX 中的隐藏技术词仍被捕获。
  3. **后端模板源码检查**：读取 `apps/api/src/data_intelligence_hub/services/trend_workbench_service.py`、`trend_workbench_voc.py`、`trend_workbench_virals.py`，断言不再包含 `用户自述孕期腰腹重力承载压力`、`核心物理诉求聚焦于`、`具备第一人称完整佩戴体验`、`力学反馈`、`为视觉锚点` 与旧 `结合 #xxx ... 前 3 秒以...为视觉锚点` 模板。
- **同时禁止的样式模式（全站 `src/app` + `src/components`）**：`linear-gradient`、`radial-gradient`、`disabled:opacity-`、`opacity-50/60/70/80`（门禁扫描零匹配）；`design-gates.test.ts` 另做全站源码（去注释后）raw hex 颜色扫描，禁止业务组件散落 `#RGB` / `#RRGGBB`。
- **扫描范围（v2.2 落地，递归 `.ts` / `.tsx`，排除 `__tests__`）**：
  - **全部页面与组件**：`src/app/` 与 `src/components/` 递归全部文件（含 `login`、`layout`、`not-found`、route handler、`shell`、`ui`、`overview`、`topic-radar`、`profiles`、`watchlist`、`sources`、`voc`、`virals`、`briefs`、`drafts` 等）。
  - **唯一显式排除**：`src/components/sources/advanced-diagnostics.tsx`（默认折叠、仅供研发运维排查的 `<details>` 面板；主文件 `sources-workbench.tsx` 仍被完整扫描）。
  - **UI 文案库智能扫描**：`src/lib/topic-radar.ts`、`src/lib/topic-radar-analytics.ts` 扫描可见字符串字面量，不误伤 API 类型与内部逻辑；其余内部库不在本门禁可见文案范围。
  - **额外可见文案文件**：`src/middleware.ts`（404 硬阻断 HTML 模板）纳入可见文案与原文双轨扫描，防止中间件兜底页回退 `今日起势` 等旧页面名；测试同时验证 TS 代码与 matcher 正则不误报、旧 HTML 文案可被提取器捕获。
  - **内建自测**：提取器注入测试覆盖 `title="离线夹具"`、`{item.data_origin}`、`G7 阻断 · 7 要素`、`{record.canonical_id}` 必被捕获，而 import / 类型字面量 / `data-testid="G7"` / `className="offline_fixture"` / `href` 与 `key` 中的 `canonical_id` / `source_status` 比较均不误报；另有注释遮罩专项测试验证注释不误报且真实 `/api/` 字符串仍被捕获。
- **覆盖进度**：UX-1（3 目录）与 UX-2（6 目录）均已纳入全站递归扫描；UX-3 完成全站 `src/app` + `src/components` 覆盖与后端模板源码检查；折叠高级诊断区保留必要排障字段，但主界面永不直接呈现。
- **原则**：业务主界面只用用户听得懂的话；出现内部表名、API 路径、不可读代码变量、渐变或透明度禁用态即视为门禁失败。

---

## 8. AppShell 与信息架构映射

### 8.1 全局壳层结构

- **左侧边栏（Sidebar）**：
  - 展开宽度：`240px`；收起宽度：`64px`（支持桌面端手动切换 + 持久化偏好）。
  - 收起态仅保留 `1.75px` 线性图标 + Tooltip / `aria-label`；展开态图标 + 中文名称 + 分组标题。
  - 当前路由采用精确前缀最长匹配高亮（`aria-current="page"`）。
  - `< lg`（`<1024px`）折叠为抽屉导航，支持焦点陷阱（focus trap）、Escape 关闭与焦点恢复。
  - 品牌区展示 `欧洲母婴社媒工作台` / `Social Trend Workbench`，不使用 `<h1>`。
- **顶栏（TopBar，`h-[56px]`）**：
  - 左侧：移动端导航按钮 + 面包屑（用 `1.75px` `ChevronRight`，不得用 `→`）。
  - 右侧：当前工作区指示 / 切换入口、当前登录用户与退出、全局动态状态胶囊（`实时采集中` / `示例数据模式` / `连接检测中` / `连接异常`）。
- **主内容区 `#main`**：
  - **每页 `#main` 内必须且仅有一个 `<h1>`**（由 `<PageHeader>` 渲染），标题简洁直接，不堆砌营销口号。
  - 页面摘要、核心指标行（3 层 `<InlineMetricSummary>`）、主体工作区（表格/清单/双栏对比）。
- **全局页脚**：固定在 `AppShell` 底部 `h-[32px]`，逐字固定为：
  > 欧洲母婴社媒选词与脚本工作台 · 平台数据供选词排期参考，发布前请核对当地广告规范

### 8.2 三大业务分组与 9 路由映射

| 分组 | 页面名称 | 路由 | 核心职责（用户问题） | 数据边界与说明 |
|---|---|---|---|---|
| **找词与趋势** | **今日待办** | `/overview` | 今天先看哪 4 个数字、哪几件待办最紧迫 | v2.0 首屏：2 个页头按钮、4 枚 KPI 卡、62/38 双栏（左 `优先处理事项` 3 标签 Top 6；右 `近期高赞用户痛点` + `各国产品档案进度`）；无 `/dashboard` |
| 找词与趋势 | **Hashtag 词库** | `/topic-radar` | 跨欧洲 6 语种 × 6 品类 × 三平台找词与看趋势 | 复用 `/api/topic-radar/*`；显式区分实时采集与示例数据模式、三平台声量口径差异与热度归一化说明 |
| 找词与趋势 | **热门视频参考** | `/virals` | 看 10 类高互动拍法、前 3 秒开场与可复用套路 | 页头 `热门视频拍法参考`；左拍法类型列表（`参考视频` / `拍摄难度` / `推荐度`）+ 右三步时间线（`0-3 秒怎么抓人` / `3-15 秒怎么讲痛点` / `15-30 秒怎么给方案`）+ `评论互动案例` + `参考视频样本`；`带入选题单` 跳转 `/briefs?viral_cluster=...`；样本含 288 条视频（64 条节日热点另行标记） |
| 找词与趋势 | **用户痛点原声** | `/voc` | 逐条看真实评论的痛点提炼、前 3 秒开场白与原声引用 | 页头 `用户痛点原声`；全宽单列卡片流（423 条评论：Reddit 248 + TikTok Shop 已购评价 175）；`样本说明` 抽屉纯中文；不输出整体定量情绪占比，隐藏所有机器 ID 与证据账本 |
| **选题与脚本** | **选题单** | `/briefs` | 把标签、痛点原声与爆款拍法整理为可确认的选题单 | 页头 `选题单`；三块业务表单（`关联标签与目标市场` / `核心痛点与前 3 秒拍法` / `达人稿与官方稿分工`）；底部 `导出选题单` 与主按钮 `确认通过并生成脚本`（→ `/drafts?draft_id=...`） |
| 选题与脚本 | **脚本草稿** | `/drafts` | 同一选题的达人稿与官方稿并排核对并定稿导出 | 页头 `脚本草稿`；文档式双栏 `达人种草稿（第一人称真实体验）` / `品牌官方稿（专业解答与安全说明）` + 单段复制 + 当地广告合作标识 + 4 项 `定稿核对` checkbox + `定稿锁定` / `导出 Markdown`；无自动发布能力 |
| 选题与脚本 | **产品档案** | `/profiles` | 管理目标市场产品档案与原生语种词素 | 复用 `/api/topic-radar/profiles*`；语种以 `SUPPORTED_LOCALES` 为准，不做机器翻译 |
| **更新与设置** | **定时更新** | `/watchlist` | 管理重点监测词、自动更新与最近运行状态 | 复用 `/api/topic-radar/items*` + 调度接口；暴露自动更新开关、下次计划时间与新鲜度状态；Facebook 人工词不计入自动更新 |
| 更新与设置 | **数据连接与额度** | `/sources` | 集中查看各平台数据源状态、额度与能力边界 | 复用 `/api/platform-packages/providers/status` 与目录边界，统一投影为五态与 `未测` / `样本不足` |

> **侧栏标签与页头标题分工**：侧栏导航名称保持上表 9 项（v2.0 人话导航）；Wave UX-2 页面页头标题分别为 `Hashtag 词库`（`/topic-radar`）、`产品档案`（`/profiles`）、`定时更新管理`（`/watchlist`）、`数据连接与今日额度`（`/sources`）；Wave UX-3 页面页头标题分别为 `用户痛点原声`（`/voc`）、`热门视频拍法参考`（`/virals`）、`选题单`（`/briefs`）、`脚本草稿`（`/drafts`）。`/virals` 侧栏项为 `热门视频参考`、`/voc` 侧栏项为 `用户痛点原声`，其余对应侧栏项仍沿用 UX-1 名称。

---

## 9. 核心组件语义契约

### 9.1 `<HorizontalTabs>`

- 用于页面内标签切换（如 `/overview` 的 `优先处理事项` 3 标签）。
- `role="tablist"` / `role="tab"` / `aria-selected` / `aria-controls` / `tabIndex`；支持 `ArrowLeft` / `ArrowRight` / `Home` / `End` 键盘导航；触控高度 `min-h-[36px]`；计数使用 `tabular-nums`。

### 9.2 `<StatusBadge>` 与基础控件

- `<StatusBadge>` 支持 `danger / warning / success / info / neutral / numeric` 六种变体，`1.75px` 线性图标 + 中文文字，胶囊圆角 `9999px`、`text-[12px]`、四边内边距 `>= 4px`（`px-2.5 py-1`）。
- `<Button>` 支持 `primary / secondary / tertiary / icon` 四变体；`<InputField>` 支持 `aria-invalid` / `aria-describedby`；禁用态均使用显式颜色 token，禁止 `opacity-`。

### 9.3 `<EvidenceCard>` 与 `<QuoteBlock>`

- `<EvidenceCard>` 保留引用竖线 `border-l-2 border-[var(--quote-bar)]`、来源标签与文字反馈复制按钮（`复制脚本钩子` / `已复制`），供证据详情视图使用；`/overview` 右栏痛点卡不再堆放机器溯源徽标。
- `<QuoteBlock>` 引用评论原文、洞察摘录或口径条款时，左侧固定 `3px solid var(--quote-bar)`（`#60A5FA`），底色 `--surface-secondary`（`#F8FAFC`），标注原始语言、平台与时间；不得改写原文语种伪造翻译。

### 9.4 `<EvidenceDrawer>`

- 从任意结论、指标、话题行或草稿论断右侧滑出（桌面 `420px`，移动端全屏抽屉）。
- 必含 6 栏：`主张/结论`、`证据等级`、`溯源标识`、`样本与口径`、`反证与限制`、`禁止外推项`。
- 原始 JSON / 上游报错 / 哈希置于默认折叠的「技术诊断」区。
- **UX-3 范围说明**：`/voc` 主页面已改为全宽单列评论卡片流并移除六层证据侧栏，不再挂载 `EvidenceDrawer`；本组件仅保留给需要深挖证据链的历史/后续详情视图。

### 9.5 `<DraftIdentityCompare>`（脚本草稿双栏定稿工作室）

- 针对同一选题以文档式双栏 `grid grid-cols-1 gap-5 lg:grid-cols-2` 并排呈现左栏 `达人种草稿（第一人称真实体验）`（标题逐字固定）与右栏 `品牌官方稿（专业解答与安全说明）`（标题逐字固定）；窄屏折单列，每栏为单层文档表面（不外嵌卡片套娃），段落间用底部发丝线分隔。
- 每栏三段脚本字段：`0-3 秒开场`、`3-20 秒痛点与体验`（官方栏 `3-20 秒产品解答`）、`20-30 秒结尾引导`（对应 `hook_00_03s` / `body_03_20s` / `cta_20_30s`）；每段右上角提供单段复制按钮（`复制` / `已复制` / `复制失败`，`aria-label` 为 `复制开场 0-3 秒` / `复制痛点与体验 3-20 秒` / `复制产品解答 3-20 秒` / `复制结尾引导 20-30 秒`），调用 `navigator.clipboard.writeText` 并捕获失败。
- **披露与合规**：每栏顶部醒目展示 `当地广告合作标识：{disclosureLabel || "未测"}`（国家由 `resolveCountryDisclosure` 与脚本 `commercial_disclosure` 共同决定，如 FR `Collaboration commerciale`、DE `Anzeige / Werbung`）；官方栏额外展示 `官方频道标识：{officialChannelMarker || "未测"}`。不出现旧版「已核事实 / 机器推断 / 人工拍板区」技术分区与溯源标记堆。
- **定稿核对区** `section[aria-label="定稿核对"]`：4 个后端 `approval_checklist` 复选框输入（`native_oral_proofread` -> `母语表达已通读顺口`、`local_disclosure_placed` -> `当地广告合作标识已放在开头或显眼位置`、`fact_anchor_verified` -> `产品信息与卖点已核对无误`、`safety_and_g7_guard` -> `没有夸大功效或医疗承诺`）；主按钮 `定稿锁定` 仅在 `isDraftReadyToLock(checklist, draft.disclosure_checks)` 通过、未锁定且无并发操作时可点击，锁定后显示 `已定稿锁定` 徽标；次按钮 `导出 Markdown`。编辑与锁定控件在锁定态使用显式 disabled 颜色 token，禁止透明度禁用；**无自动发布按钮**。

### 9.6 `<D10StateBoundary>`

- 统一消费 10 种状态，导出 `D10_STATES` 与 `D10_STATE_META`；每个状态渲染固定 `1.75px` 图标、标题、说明、原因与可执行动作；`error` 包含「这不代表没有数据」与 `重试读取`；异步完成播报使用 `aria-live="polite"`，阻断性错误使用 `role="alert"`；可见样本文案为纯中文，不含 `min_n=` / `n=`。

### 9.7 `<DataTable>` / `<RowList>`

- 适用业务清单与对比场景，优先表格/结构化行而非大网格等宽卡片。
- 固定表头、窄屏切换摘要行或容器内横向滚动（禁止整页横向溢出）。
- 行间用 `divide-y` 发丝线分隔，不套独立边框卡片；每行「状态 / 边界」列永不被截断隐藏。

### 9.8 `<OverlayPanel>`（右侧抽屉 / 居中弹层）

- 受控 `open` / `onClose`；`side` 为 true 时贴右侧全高抽屉（`ml-auto h-full w-full border-l border-[var(--border-hairline)]`，默认 `max-w-[580px]`，可用 `widthClassName` 覆盖，如 VOC `样本说明` 抽屉 `max-w-[480px]`、Virals `样本说明` 抽屉 `max-w-[460px]`）；居中模式 `max-w-[820px]`、`max-h-[88vh]`。
- 语义约定：`role="dialog"`、`aria-modal="true"`、`aria-label={ariaLabel ?? title}`，标题 `h2` + 可选 `description`；打开时锁定 body 滚动并监听 `Escape` 关闭；遮罩按钮 `aria-label="关闭遮罩"`，右上关闭按钮 `aria-label="关闭弹窗"`，底部可选 `footer` 操作条。
- 组件测试 `component-contracts.test.ts` 固定校验上述语义、侧滑样式与关闭行为；抽屉内可见文案同样受全站反黑话门禁约束。

---

## 10. 响应式、动效与无障碍

| 断点 | 布局行为 |
|---|---|
| `≥1440px` | `240px` 展开侧栏 + 主内容区；`/overview` 启用 62/38 双栏；`/virals` 启用 42/58 双栏（左拍法列表 + 右拆解时间线）；`/briefs` 启用 40/60 双栏（左选题列表 + 右编辑区）；`/drafts` 为 280px 脚本列表 + 主区（脚本正文 `lg` 起双栏）；KPI 卡 4 列 |
| `1024–1439px` | 侧栏可收起至 `64px` 或保持 `240px` + 缩小页边距；`/overview`、`/virals`、`/briefs` 双栏堆叠为单列；`/drafts` 在 `lg` 以上保留 280px 列表与双栏脚本、低于 `lg` 堆叠；KPI 卡 2 列 |
| `768–1023px` | 侧栏默认收起为 `64px`（或抽屉），两栏内容按业务优先级折叠；`/voc` 卡片流保持单列，筛选行自动换行，`/virals` 三段 `dl` 字段单列堆叠 |
| `375–767px` | 单列，移动顶栏 + 抽屉导航，KPI 卡 1 列，触控目标 `≥44×44px`，表格在带 `aria-label` 的滚动容器内展示；`/voc` 引用块默认 `line-clamp-3` + `展开全文`；`/drafts` 定稿核对条纵向堆叠 |

- **无障碍基线**：
  - 文本与控件对比度满足 WCAG 2.2 AA。
  - 全链路键盘可达（侧栏、顶栏、筛选、指标卡 `说明` 触发与 Popover、标签页、表格、抽屉、弹窗），Popover 支持 `Escape` 关闭，弹层关闭后焦点回到触发元素。
  - 动效时长：`120ms` hover/focus、`180ms` 面板、`240ms` 抽屉；仅动画 `opacity/transform`；严格遵守 `prefers-reduced-motion: reduce`。
- **文案纪律**：
  - 全中文业务界面，技术标识符仅在技术诊断或原语言词条中保留原样。
  - 绝不对降级、示例数据、受限样本或阻断结果写「成功」。
  - 明确区分「实时采集中」与「示例数据模式」，区分「观测事实」「机器推断」「未测 / 样本不足」。

---

## 11. 检查清单（Wave UX-1 × UX-2 × UX-3 v2.2 验收门禁）

每次新增或修改 `apps/trend-workbench` 页面必须逐项自检：
1. [ ] `#129`：无任意 `<svg>/<canvas>` 统计图表；无 `/dashboard` 路由；核心指标全部使用 3 层极简 `<InlineMetricSummary>`（`<=96px`）。
2. [ ] `DT-8`：UI 源码/渲染文本无 Emoji，无 `✓ ✗ ⚠ ● ▲ →` 等 Unicode 符号；所有业务图标为 `1.75px` 线性 SVG 配文字。
3. [ ] `A2`：全站不存在把缺失/未评估折叠为 `—`/`-`/`N/A`/空白的代码路径，统一显示 `未测` / `样本不足` / `暂无` / `待更新`。
4. [ ] `A6`：状态徽标与 `#1D4ED8` 色相差 `≥15°`，且图标+文案齐全。
5. [ ] `D10`：十种界面状态组件全部定义并可在测试与页面中显式触发。
6. [ ] 人话壳层：品牌名 `欧洲母婴社媒工作台`；3 分组（`找词与趋势` / `选题与脚本` / `更新与设置`）；9 页面名称与路由逐字一致；顶栏状态胶囊为 `实时采集中` / `示例数据模式`；页脚说明逐字一致。
7. [ ] 3 层指标卡：高度 `<=96px`、无嵌套边框、仅点击/聚焦打开 `说明` Popover；主值 `tabular-nums`；底行 `<=16` 字；无表名与 `min_n=`。
8. [ ] 视觉降噪：全站 `src/app` + `src/components` 零 `linear-gradient` / `radial-gradient`、零 `opacity-` 禁用态、零 raw hex 颜色；胶囊内边距 `>=4px`、列表每行最多 1-2 个状态徽标。
9. [ ] `PageHeader`：`subtitle` 可选 `<=28` 字，`actions` 最多 1 主 + 1-2 次，无重复侧栏按钮组；`BoundaryStrip` 单行 `<=45` 字纯文本。
10. [ ] `/overview` 今日待办：仅 `+ 挖掘新标签` 与 `更新监测数据` 两个按钮、4 枚 KPI 卡、62/38 双栏（左 3 标签 Top 6；右 2 条痛点 + 9 档案表）；无裸 `/topic-radar` 跳转。
11. [ ] `/topic-radar` Hashtag 词库：页头仅 `导入 Excel` / `导出标准 Excel` / `+ 添加 / 挖掘标签`；4 KPI 卡标签 `P0/P1 核心可用词` / `实时数据已更新` / `6 国×品类已覆盖网格` / `待筛选新候选词`；3 标签 `全部词库` / `覆盖缺口与平台分布` / `待筛选候选词`；精简 8 列（默认）/ 完整 15 列切换；数据来源 4 桶（全部/实时数据/示例数据/手工导入）与 `系统示例`/`实时采集`/`手工导入` 标签；抽屉顶部 `核心话题量` + `近期热门原帖样本（Top 5）`；缺口表含 `缺词 · 去补充` 与 `已覆盖`/`样本不足`/`未测`。
12. [ ] `/profiles` 产品档案：五类词根 `人群` / `产品品类` / `用户痛点` / `使用场景` / `核心卖点`；顶部动作 `检索三平台热门标签` / `Exa 母语社区拓词`；无 `BoundaryStrip` 与工程副标题。
13. [ ] `/watchlist` 定时更新管理：严格 7 列 `Hashtag` / `国家 · 平台` / `当前话题量` / `趋势` / `上次更新时间` / `自动更新状态` / `操作`；`立即刷新` / `暂停` / `恢复`；Facebook 显示 `手工维护（不支持自动抓取）`；保留候选池入口 `router.push("/topic-radar?view=candidates")`。
14. [ ] `/sources` 数据连接与今日额度：首屏 3 张通道卡（TikHub / Exa / Monid）展示 `今日已用次数 / 每日上限`、`账户剩余可用余额`、`刷新余额`；3 行业务模块状态表；旧工程内容全部折叠进默认关闭 `<details>`，`summary` 为 `展开高级系统组件诊断（仅供研发运维排查）`，且位于 `advanced-diagnostics.tsx`。
15. [ ] 反黑话门禁：`anti-jargon-gate.test.ts` 覆盖全量 `src/app` / `src/components` 递归页面与组件（唯一排除 `advanced-diagnostics.tsx`）+ `lib/topic-radar.ts` / `lib/topic-radar-analytics.ts` 可见文案 + `src/middleware.ts` 404 HTML 额外文件；核心 16 项 + 全站 UX-3 扩展黑名单零命中；注释遮罩原文不可辩驳串零命中；零渐变与零透明度禁用态；后端三服务无旧模板短语；提取器、中间件与注释遮罩自测通过。
16. [ ] AppShell：`240/64/56/32` 尺寸不变；9 路由每页 `#main` 内由 `PageHeader` 渲染唯一 `<h1>`（含 voc/virals/briefs/drafts 客户端组件）；响应式与键盘无障碍达标。
17. [ ] `/voc` 用户痛点原声：`PageHeader title="用户痛点原声"` 与 `共 N 条母婴真实用户评论，供提炼拍摄痛点与开场白参考`；`样本说明` 抽屉（无技术词）；全宽单列卡片流先 `痛点提炼` + `前 3 秒开场白`，引用块 `line-clamp-3` + `展开全文`/`收起`，右上仅 `Reddit` / `TikTok Shop 已购评价`，底部 `复制开场白` + `用此痛点建选题单`；无 G7 黄框 / 指标卡 / 证据账本侧栏。
18. [ ] `/virals` 热门视频拍法参考：`PageHeader title="热门视频拍法参考"` + 288 条副标题；左 `拍法类型列表` 含 `参考视频` / `拍摄难度` / `推荐度` 与 `优先尝试` / `节日热点` 筛选；右三段标题逐字 `0-3 秒怎么抓人` / `3-15 秒怎么讲痛点` / `15-30 秒怎么给方案` + `这步要做什么` / `画面怎么拍` / `口播/字幕参考` / `为什么有效` + `评论互动案例` + `参考视频样本` + `带入选题单`；无 `snapshot_only` / `abi_migtest` / `replicability` 等工程词。
19. [ ] `/briefs` 选题单：`PageHeader title="选题单"`；队列 `选题单列表`；三块标题 `关联标签与目标市场` / `核心痛点与前 3 秒拍法` / `达人稿与官方稿分工`；底部 `导出选题单` 与 `确认通过并生成脚本`（成功跳 `/drafts?draft_id=...`）；保留 `useSearchParams` + `parseBriefQueryPrefill` 预填与 `Suspense`。
20. [ ] `/drafts` 脚本草稿：`PageHeader title="脚本草稿"`；双栏标题 `达人种草稿（第一人称真实体验）` / `品牌官方稿（专业解答与安全说明）`；单段复制按钮；`当地广告合作标识：` 与官方频道标识；`section[aria-label="定稿核对"]` 4 个 checkbox + `定稿锁定` + `导出 Markdown` + `已定稿锁定`；无 `opacity-80` 禁用态，无自动发布。
21. [ ] 首屏密度与 E2E / `verify-prod-geo.mjs`：1440×900 下 `/overview` 首屏展示 4 枚 KPI 卡与首条待办；9 路由 SSR HTML 无旧黑话；VOC 423 条自然文案与唯一开场白、Virals 新三段标题与难度/推荐度标签、Overview 直出文本无工程词，均纳入巡检脚本。
