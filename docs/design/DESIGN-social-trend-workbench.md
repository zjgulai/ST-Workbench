---
name: design-social-trend-workbench
description: 欧洲母婴社媒工作台（Social Trend Workbench，apps/trend-workbench）v4.2 Powertools Craft (Surgical Polish) 终态设计系统契约。定义 64px 顶栏 5 项分段胶囊壳层与二级胶囊子导航（覆盖全部 9 个业务路由）、双原型布局纪律（概览/档案/遥测看板页 /overview、/profiles、/sources 保留 3 HeroKpiCard vs 高频表格与作业页 /topic-radar、candidates、/watchlist、/voc、/virals、/briefs、/drafts 收敛为无大 KPI 卡的紧凑摘要条 + 高频表首行 Y <= 270px）、双主题色板（Powertools Crisp Light `:root` 与 Powertools Slate Dark `[data-theme="dark"]` 单调纯色蓝阶 `--heat-0..4`，WCAG AA >= 4.5:1）、动态密度（`comfortable` / `compact`）、非透明度显式禁用令牌、光学排版、零嵌套边框 / 零渐变 / 零 `<canvas>` / 零 Emoji / 零破折号 / 零黑话红线、3 态实网核验与 4 端点词库口径一致性、生产 `/login` 净室门禁、物理交互原语、5 个 Powertools 精密组件 + `/icon.svg` 纯实色矢量图标、Wave R2/R3 几何契约（外置 ResizableDrawer 底栏、候选与 `/voc` 分页 `<= 2800px`、`/virals` 零等待 `default_mechanism_detail` 与扁平边框、`/briefs` 默认选中与唯一 `+ 新建选题单` 主按钮、`/drafts` 2x6 同步网格 `0px` 对齐与单一可编辑 Hashtag 栏），以及五项硬性门禁与自动化验收清单。
status: accepted
updated: 2026-12-28
version: 4.2
scope: apps/trend-workbench
---

# 欧洲母婴社媒工作台（Social Trend Workbench）设计系统契约 v4.2 Powertools Craft (Surgical Polish)

- **产品名**：欧洲母婴社媒工作台（Social Trend Workbench）
- **承载应用**：`apps/trend-workbench`（端口 `3002`）
- **视觉底座**：Powertools Craft v4.2 (Surgical Polish)（双主题精密分析台：Crisp Light + Slate Dark）
- **设计版本**：v4.2 Powertools Craft (Surgical Polish) 终态（覆盖全部 9 个业务路由：Wave 1 全球壳层/令牌/物理原语/5 精密组件/`/overview`/`/sources` + Wave 2 `/topic-radar`/`/profiles`/`/watchlist` 与四大交互原语 + Wave 3 紧凑 `#Hashtag`/上升趋势真实性校准与内容洞察四页 `/voc`/`/virals`/`/briefs`/`/drafts` + Wave R2/R3 双原型布局纪律、三态实网核验、四端点一致性、`/login` 净室门禁与几何精修）
- **默认入口**：`/overview`（总览 / 词库统计总览）；**不存在 `/dashboard`**
- **关联文档**：
  - [ADR-010：平行抽离社媒趋势与内容策源工作台](../adr/ADR-010-extract-social-trend-workbench.md)
  - [既有 Data Intelligence Product 设计系统](../../opendesign/design-systems/data-intelligence-product/DESIGN.md)（仅作工程纪律参照，色板、壳层与交互原语以本文为准）

---

## 1. 设计定位与不可违背红线

- **精密工具感（Powertools Craft）**：面向欧洲母婴跨境运营、MC 选词与内容同事，追求高信噪比、克制留白、物理级交互响应与零装饰噪音。界面文案保持业务化中文，数据库表名、接口路径、环境变量名与内部工程词仅允许存在于默认折叠的诊断区。
- **诚实优先于漂亮**：所有指标、热力图、健康时间线、分布环图与余额必须来源于真实后端接口，缺失或未采集显式呈现 `未测`、`样本不足`、`待查询` 或 `暂无数据`，严禁伪造数字、严禁静默填零、严禁把降级状态包装成成功。
- **绝对视觉与工程红线（自动化门禁强制拦截）**：
  1. **零渐变**：全站 `globals.css`、`src/app`、`src/components` 严禁出现 `linear-gradient(`、`radial-gradient(`，SVG 内严禁 `<linearGradient` / `<radialGradient`。全部表面、图元与进度色块采用 100% 实色 CSS 变量。
  2. **零 `<canvas>` 与零第三方图表库**：禁止引入 `recharts`、`chart.js`、`react-chartjs-2`、`echarts`、`victory`、`plotly.js`、`apexcharts`、`highcharts`、`d3` 等图表库，禁止渲染 `<canvas>`。
  3. **纯几何实色 `<svg>` 白名单**：仅允许 `SparklinePrimitive.tsx`（迷你趋势线）、`DonutDistributionCard.tsx`（环形分布图）与 `icon.tsx`（`1.75px` 线性 Lucide UI 图标）使用内联 `<svg>`，且必须 100% 实色、零渐变、带无障碍 `aria-label` 或 `aria-hidden="true"`。热力矩阵与健康时间线一律由纯 CSS Grid / Flex 离散圆角色块实现。
  4. **零嵌套卡片边框（Zero Nested Borders）**：主卡片为单层 `1px solid var(--border-hairline)`、`rounded-[16px]`；内部子行使用无边框 `var(--bg-subtle)` 表面或单条底部发丝线分隔，禁止 card-in-card 套娃边框。
  5. **零透明度禁用态**：禁用控件（`:disabled`、`[aria-disabled="true"]`）必须保持 `opacity: 1`，严禁使用 `disabled:opacity-*` 或 `opacity-50` / `opacity-60` / `opacity-70` / `opacity-80`；统一使用显式禁用色令牌 `--bg-disabled`、`--ink-disabled`、`--border-disabled`。
  6. **零 Emoji 与禁用 Unicode 装饰符号**：严禁 Emoji 以及 `●`、`✓`、`✗`、`✘`、`✔`、`⚠`、`▲`、`◐`、`■`、`○`、`→`、`←`、`↑`、`↓`、`★`、`☆`、`▼`、`↗`（U+2197，跳转箭头一律用 Lucide `ArrowUpRight`）；状态点一律使用 `6px` 纯 CSS 圆点 `.status-dot`。
  7. **零破折号占位（U+2014）**：全站源码、格式化函数与空态禁止使用 em dash `—`。
  8. **零黑话与零 `shellNoSignal` 词**：禁止 `dashboard`、`驾驶舱`、`数据大盘`、`大盘`、`实时监控`、`实网`、`离线`、`话题雷达`、`离线夹具`、`冻结快照`、`heat_score`、`topic_radar_items`、`last_collected_at`、`run_id`、`TTL`、`赋能`、`G7`、`FC-01`、`7 要素`、`多身份` 等词进入默认可见界面。
  9. **零 `/dashboard` 路由**：`src/app/dashboard` 不得存在，直接访问 `/dashboard` 返回 404，不得重定向回首页。

---

## 2. 双主题色板、动态密度与光学排版令牌

所有组件必须通过语义 CSS Variable 消费颜色与尺度，严禁在 TSX 业务组件中散落 raw hex 颜色字面量。

### 2.1 DT-5 核心基础色板（Light 兼容基准，25 个令牌）

为保持既有 7 个业务路由与 A6 色相差门禁向后兼容，`:root` 完整保留全部 25 个 DT-5 基础令牌：

| 语义角色 | CSS Token | Light `:root` 值 | 用途 |
|---|---|---|---|
| 画布 | `--canvas` | `#FFFFFF` | 页面主画布 |
| 次级表面 | `--surface-secondary` | `#F8FAFC` | 表头、次级表面、引用块 |
| 发丝线边框 | `--border-hairline` | `#E2E8F0`（Light 精密卡片可配合 `--border-hairline-subtle` 或统一校准） | 面板外框与水平分隔线 |
| 控件边框 | `--border-control` | `#7C8BA1` | 输入框、下拉框与次按钮边框 |
| 主文字 | `--text-primary` | `#0F172A` | 标题、核心数字、表格主列 |
| 次文字 | `--text-secondary` | `#334155` | 正文、副标题、说明文字 |
| 弱文字 | `--text-muted` | `#556377` | 元信息、脚注、时间戳 |
| 品牌主色 | `--brand-primary` | `#1D4ED8` | 主行动按钮、选中指示、焦点环（Hue `224.3°`） |
| 品牌悬停 | `--brand-hover` | `#0F3A8A` | 主按钮 hover / pressed（Hue `219.0°`） |
| 引用竖线 | `--quote-bar` | `#60A5FA` | 引用与口径左侧竖线 |

五态语义三元组（A6 相对 `#1D4ED8` 色相差均 `>= 15°`，前景对比度满足 WCAG AA `>= 4.5:1`）：
- Danger：`--danger-fg: #B91C1C` / `--danger-bg: #FEF2F2` / `--danger-border: #FECACA`（`ΔH = 135.7°`）
- Warning：`--warning-fg: #B45309` / `--warning-bg: #FFFBEB` / `--warning-border: #FDE68A`（`ΔH = 161.7°`）
- Success：`--success-fg: #047857` / `--success-bg: #ECFDF5` / `--success-border: #A7F3D0`（`ΔH = 61.4°`）
- Info：`--info-fg: #0369A1` / `--info-bg: #F0F9FF` / `--info-border: #BAE6FD`（`ΔH = 23.0°`）
- Neutral：`--neutral-fg: #3F3F46` / `--neutral-bg: #F4F4F5` / `--neutral-border: #D4D4D8`（`ΔH = 15.7°`）

### 2.2 Powertools v4.0 双主题令牌（Crisp Light 与 Slate Dark）

`html` 根节点通过 `data-theme="light" | "dark"` 切换主题，并在 `layout.tsx` 注入轻量初始化脚本从 `localStorage` 恢复偏好，避免首帧闪烁（FOUC）。

| 令牌分组 | CSS Token | Crisp Light（`:root`） | Slate Dark（`[data-theme="dark"]`） | 说明 |
|---|---|---|---|---|
| 表面层级 | `--bg-canvas` | `#FFFFFF` | `#0B0F17` | 整页画布底色 |
| 表面层级 | `--bg-card` | `#FAFAFC`（或纯白卡片配细框） | `#111827` | 主卡片表面 |
| 表面层级 | `--bg-subtle` | 浅灰无边框行底色 | 深灰无边框行底色 | 内部列表行、分段轨道与嵌套替代层 |
| 图标容器 | `--bg-icon-soft` | `#EEF4FF` | 校准深蓝微底 | `HeroKpiCard` 右上角柔和圆角图标底 |
| 禁用显式态 | `--bg-disabled` | 校准浅灰实色 | 校准深灰实色 | 禁用按钮/输入底色（强制 `opacity: 1`） |
| 禁用显式态 | `--ink-disabled` | 校准低饱和灰文字 | 校准暗灰文字 | 禁用态文字与图标（强制 `opacity: 1`） |
| 禁用显式态 | `--border-disabled` | 校准浅灰边框 | 校准暗灰边框 | 禁用态边框（强制 `opacity: 1`） |
| 5 级离散热力阶 | `--heat-0` .. `--heat-4` | 感知均匀实色蓝阶（0=空/极低，4=峰值） | 单调递增纯色蓝阶（`[data-theme="dark"]` 严格明度/饱和度单调递进，与 `#111827` 对比清晰，零渐变） | `DiscreteMatrixHeatmap` 与迷你块条 |
| 6 分类实色 | `--cat-1` .. `--cat-6` | 6 个高辨识实色分类色 | 暗色高可读实色分类色 | 5 大品线、3 大采集通道（TikHub/Monid/Exa）分布环图 |

Dark 模式下同步覆写 `--canvas`、`--surface-secondary`、`--border-hairline`、`--border-control`、`--text-primary`、`--text-secondary`、`--text-muted` 与五态前背景边框令牌，确保全部正文、标签与徽标在暗色背景下满足 **WCAG AA >= 4.5:1** 对比度，使未改动的 7 个既有路由在暗色模式下同样保持清晰可读。

### 2.3 动态密度（`data-density`）

`html` 根节点支持 `data-density="comfortable" | "compact"`，与主题共用 `src/lib/interaction/theme-density.ts`（持久化到 `localStorage`，无 FOUC）：
- `comfortable`（默认）：宽敞字号、常规行高与卡片内边距，适合日常审阅与跨部门汇报。
- `compact`：收紧字号、表格行高与区块间距，适合高密度选词、排查与大表扫读。
- 密度变化通过 CSS 变量驱动（零 JS 重排抖动），不改变胶囊最小内边距（始终 `>= 4px`）。

### 2.4 光学排版与数字纪律

- **全局数字**：`table`、`.tabular-nums`、`.kpi-value` 与所有指标数字启用 `font-variant-numeric: tabular-nums lining-nums`。
- **`.num-hero`**：主 KPI 大数字（`32px`、`font-weight: 700`、`letter-spacing: -0.03em`、`font-variant-numeric: tabular-nums lining-nums`、`font-optical-sizing: auto`）。
- **`.metric-unit-baseline`**：`display: inline-flex; align-items: baseline;` 将主数值与单位严格按光学基线对齐。
- **`.num-stacked-cell`**：表格内右对齐双行堆叠指标单元格（主值 + 平台原生单位/副注），用于严禁混算单位的跨平台对比列。
- **`.status-dot`**：`6px × 6px` 纯 CSS 实色圆点，配文字表达状态，取代 Unicode 圆点与冗余嵌套胶囊。
- **胶囊尺寸**：分段轨道内边距 `4px`，胶囊最小高度 `32px`，内边距 `6px 14px`（确保四边 `>= 4px`）；焦点环维持 `outline: 2px solid var(--border-focus); outline-offset: 2px`。

---

## 3. 全局壳层 v4.0：64px 顶栏 5 项分段胶囊 + 二级子导航

v4.0 移除旧版 240px 常驻左侧边栏，释放全宽精密画布，将导航收敛为顶栏 5 项一级胶囊与按需出现的二级胶囊子导航，**完整保留全部 9 个业务路由**。

### 3.1 壳层尺寸与固定文案

| 常量 | 值 | 说明 |
|---|---|---|
| `TOPBAR_HEIGHT` | `64` | 粘性顶栏高度 `h-[64px]` |
| `FOOTER_HEIGHT` | `32` | 固定页脚高度 `h-[32px]` |
| `APP_NAME` | `欧洲母婴社媒工作台` | 顶栏左侧品牌区（不使用 `<h1>`） |
| `APP_NAME_EN` | `Social Trend Workbench` | 英文副名 |
| `DEFAULT_AUTHENTICATED_ROUTE` | `/overview` | 登录后默认入口 |
| `FOOTER_IRON_LAW` | `欧洲母婴社媒选词与脚本工作台 · 平台数据供选词排期参考，发布前请核对当地广告规范` | 逐字固定于 `<footer aria-label="页脚说明">` |

主内容区使用 `<main id="main">`，全站每页 `#main` 内由 `<PageHeader>` 渲染**唯一 `<h1>`**。

### 3.2 一级 5 项分段胶囊（`TOP_NAV_ITEMS`，严格 `<= 5` 项）

| ID | 顶栏标签 | 默认路由 | 匹配路由 | 二级子导航（`subItems`） |
|---|---|---|---|---|
| `overview` | `总览` | `/overview` | `/overview` | 无 |
| `topic-radar` | `词库` | `/topic-radar` | `/topic-radar` | 无 |
| `roots-watch` | `词根与监测` | `/profiles` | `/profiles`, `/watchlist` | `词根档案`（`/profiles`）、`重点监测`（`/watchlist`） |
| `insights` | `内容洞察` | `/voc` | `/voc`, `/virals`, `/briefs`, `/drafts` | `用户原声`（`/voc`）、`热门视频`（`/virals`）、`选题单`（`/briefs`）、`脚本草稿`（`/drafts`） |
| `sources` | `额度` | `/sources` | `/sources` | 无 |

- 9 个唯一业务路由全部可达：`/overview`、`/topic-radar`、`/profiles`、`/watchlist`、`/voc`、`/virals`、`/briefs`、`/drafts`、`/sources`。
- 顶栏右侧固定控件：密度切换（`comfortable` / `compact`）、主题切换（Light / Dark）、圆形全局刷新按钮（点击微旋转动效 + TanStack Query `invalidateQueries` + 光学居中 Lucide 图标）、账号菜单 / 退出登录。
- 左侧保留轻量 `WorkspaceSwitcher`（工作区切换 + `invalidateQueries`）与品牌标识；`BoundaryStatusBadge`（动态呈现 `实时采集中` / `示例数据模式` / `连接检测中` / `连接异常`）保持无黑话、无环境变量名。
- 当当前路由属于 `roots-watch` 或 `insights` 时，顶栏下方自动渲染 `<SecondarySubnav>`（`SpringSegmentedTabs` `size="sm"`，无边框 `--bg-subtle` 轨道，零嵌套边框），支持一键切换同组子路由。
- 旧版 240px 常驻侧栏不得再在 `AppShell` 中渲染（兼容导出仅限 `navigation.ts` 保留维度常量与旧测试/遗留引用过渡）。

---

## 4. 物理交互原语（Interaction Primitives）

| 原语 / 文件 | 参数与行为契约 | 无障碍与降级 |
|---|---|---|
| `useHoverIntentGroup`（`src/lib/interaction/useHoverIntentGroup.ts`） | `enterDelay: 90ms`（防划过闪烁）、`leaveGrace: 140ms`（留出移入容错窗）、**Warm Handoff**（同组任意弹层已打开时切换相邻节点 `0ms` 瞬时交接）；导出纯状态机函数供无 DOM 单元测试 | 支持键盘 `Focus` / `Blur` 与 `Escape` 立即关闭 |
| `SpringSegmentedTabs`（`src/components/ui/SpringSegmentedTabs.tsx`） | 二阶临界阻尼弹簧控制器（`stiffness: 420`、`damping: 34`），通过 `requestAnimationFrame` 维护实时位置 `x` 与速度 `v`，中途切换目标保留连续速度不瞬移；导出纯函数 `stepSpring(state, target, dt, stiffness, damping)` 供单元测试；支持 `<Link>` 路由模式与受控切换模式、`size: "sm" \| "md"` | `prefers-reduced-motion: reduce` 时瞬时落位；`role="tablist"` / `tab` 或导航语义齐全 |
| `useScrollAndFocusMemory`（`src/lib/interaction/useScrollAndFocusMemory.ts`） | 按路由路径保存与恢复 `window.scrollY`（`sessionStorage` / `Map`）；弹窗或抽屉关闭后将焦点还原至触发元素 | 隐私模式异常安全降级 |
| `theme-density`（`src/lib/interaction/theme-density.ts`） | 管理 `data-theme`（`light` / `dark`）与 `data-density`（`comfortable` / `compact`）纯工具函数、Context / Hook 与 `localStorage` 持久化 | 配合 `layout.tsx` 避免 FOUC |

---

## 5. 五个 Powertools 精密组件契约（`src/components/powertools/`）

全部组件导出自 `src/components/powertools/index.ts`，严守零渐变、零 `<canvas>`、零嵌套边框、零 Emoji/禁用 Unicode 与 `tabular-nums lining-nums`。

| 组件 | 核心 Props 契约 | 实现约束 |
|---|---|---|
| `HeroKpiCard` | `{ label, value, unit?, subtitle?, icon, breakdown?: { label, value, dotColorVar }[], sparkline?: readonly number[], sparklineColorVar?, sparklineAriaLabel?, infoText?, footer?, className? }` | 右上柔和蓝底圆角图标盒（`--bg-icon-soft`）、32px 基线对齐 `.num-hero`、6px 纯 CSS `.status-dot` 构成明细、可选 `SparklinePrimitive`、轻量 `说明` Popover（点击/聚焦展开，`Escape` 关闭） |
| `SparklinePrimitive` | `{ values: readonly number[], width?, height?, strokeVar?, fillVar?, ariaLabel, className? }` | 纯几何实色内联 `<svg>`（零 `<linearGradient>` / `<radialGradient>`），带 `ariaLabel` |
| `DiscreteMatrixHeatmap` | `{ rowLabels, colLabels, cells: HeatmapCellDatum[], legendLabels?, ariaLabel, summaryText, onCellClick?, compact?, className? }` | 纯 CSS Grid 圆角离散 5 级（`0..4`，`--heat-0..4`）色块矩阵；接入 `useHoverIntentGroup` 浮层（0ms Warm Handoff）；支持 `href` 导航与 `onCellClick`；提供 `sr-only` 汇总文本与键盘聚焦 |
| `HealthBlockTimeline` | `{ rows: HealthTimelineRow[], ariaLabel, className? }` | 通道行 × 离散圆角状态槽（`idle` / `healthy` / `warning` / `error`），接入 `useHoverIntentGroup` 浮层，右侧对齐 `tabular-nums` 成功率（空值显式 `暂无`） |
| `DonutDistributionCard` | `{ title, subtitle?, centerValue, centerLabel, segments: DonutSegment[], size?, layout?: "split" \| "compact", emptyLabel?, ariaLabel, className? }` | 纯几何实色内联 `<svg>` 环形（`strokeDasharray` / `strokeDashoffset`，段间 `2px` 间隙，零渐变）；中心光学居中总值；右侧（`split`）或下方（`compact`）无边框 `var(--bg-subtle)` 行，支持迷你离散块条与 Lucide `ArrowUpRight` 钻取链接 |

---

## 6. `/overview`（词库统计总览）v4.0 契约

- **页头与范围子条**：保留唯一 `<h1>` `"词库统计总览"`（经 `<PageHeader>` 渲染）；左侧圆角范围胶囊 + 安静无边框同步时间摘要；右侧快捷动作（`从 SEO 词表生成标签` 导航至 `/topic-radar?action=seo-import`、`进入词库` 导航至 `/topic-radar`）。
- **第 1 层：3 张 `HeroKpiCard`（3 列响应式网格）**：
  1. `词库总标签`：含 3 色 `6px` CSS 圆点分解（已保留 / 待 MC 筛选 / 手工补录），全部取自真实接口。
  2. `实时已验量标签`：附带原帖样本量与 5 大品线覆盖说明。
  3. `重点监测与必带词`：含 P0/P1 构成与 24h 新鲜度指示。
- **第 2 层：《欧洲 7 市场 × 15 细分品类词库热力矩阵》**：使用 `DiscreteMatrixHeatmap`，右上 `SpringSegmentedTabs`（`size="sm"`）瞬时切换 `保留词量` | `实时热度` | `重点监测`；点击任意单元格携带国家与细分品类筛选参数直达 `/topic-radar`。
- **第 3 层：《五大品线词量分布与 MC 梳理进度》**：使用 `DonutDistributionCard`（`size={168}`、`layout="split"`），中心显示词库总量，右侧 5 条无边框 `var(--bg-subtle)` 品线行展示占比、保留/监测/待筛数量、15 格迷你离散进度块条与跳转链接，色值消费 `--cat-1..5`。
- **第 4 层：《各社媒平台原生口径与高热上升标签》**：零竖线边框、单条水平发丝线表格，严格右对齐 `tabular-nums`，使用 `.num-stacked-cell` 分离 IG 帖量、TT 播放量、YT 视频量与 FB 人工维护计数，**严禁跨平台混算不兼容单位**；外部动态文本必须经 `sanitizeText` 净化。
- **异常与空态**：继续接入 `<D10StateBoundary>`；缺失值统一呈现 `待采集` / `暂无数据` / `未测`，禁止假零与破折号。

---

## 7. `/sources`（采集连接与额度）v4.0 契约

- **页头与控制**：保留唯一 `<h1>` `"数据连接与今日额度"`（或与路由/测试对齐的页头标题）；右上提供时间窗口选择（`7 天` / `14 天` / `30 天`）与显式非透明禁用态 `刷新余额` 按钮（配微旋转加载图标）。
- **后端遥测契约**：消费 `GET /api/trend-workbench/sources/telemetry?window_days=7&events_limit=30`（按当前 `workspace_id` 严格隔离，零密钥/环境变量/URL token 明文，仅聚合 `trend_provider_usage_ledger`，零新增迁移）。
- **第 1 层：3 张 `HeroKpiCard`（3 列响应式网格）**：
  1. `今日采集请求`：`today_total_calls` + `6px` 圆点分解（成功 / 失败 / 缓存或跳过）+ 底部 `hourly_sparkline`（12 桶）。
  2. `今日配额使用率`：`quota_usage_pct%` + 调用量/上限（`today_total_calls / daily_call_cap`）+ 费用/日上限与均次费用。
  3. `通道可用总余额`：沿用既有余额探针接口汇总，`刷新余额` 触发真实重查；未配置或不可探测时诚实展示 `待查询` / `未配置`，绝不伪造余额。
- **第 2 层：《分时采集用量热力图》**：`DiscreteMatrixHeatmap`（7 × 24 = 168 格），右上 `SpringSegmentedTabs`（`size="sm"`）切换 `调用次数` | `费用`；费用模式按最高格动态计算 0..4 离散阶并以 `$0.0000` 精度展示浮层提示。
- **第 3 层：《采集引擎与平台通道健康时间线》**：`HealthBlockTimeline` 渲染 5 个固定通道 × 28 个离散状态槽：
  1. `TikHub · Instagram`（`tikhub_instagram`）
  2. `TikHub · TikTok`（`tikhub_tiktok`）
  3. `TikHub · YouTube`（`tikhub_youtube`）
  4. `Monid · IG 总量校准`（`monid_ig_calibrate`）
  5. `Exa · 母语社区拓词`（`exa_community`）
  右侧对齐 `tabular-nums` 成功率，`null` 时显式展示 `暂无`。
- **第 4 层：双联 `DonutDistributionCard`（`layout="compact"`）**：左卡 `调用分布`（中心总调用数），右卡 `费用分布`（中心 `$cost`），三色分别对应 `--cat-1`（TikHub）、`--cat-2`（Monid）、`--cat-3`（Exa）。
- **第 5 层：《近期采集请求事件明细表》**：零竖线边框、单条水平发丝线行，列含时间（`tabular-nums`）、引擎与平台、状态（`6px` CSS `.status-dot` + `成功` / `失败`，零嵌套胶囊）、响应延迟（`ms` 右对齐）、操作类型、单次费用（`$0.0006` 右对齐）。动态字段经 `sanitizeText` 净化；空态显示 `暂无采集事件记录`。
- **第 6 层：默认折叠底层诊断**：页面底部保留不带 `open` 属性的 `<details>`，渲染未修改的 `<AdvancedDiagnostics />`（`src/components/sources/advanced-diagnostics.tsx`），默认首屏零工程术语与零密钥泄漏。

---

## 8. 其余 7 个业务路由 v4.2 总览（全站 9 路由均已升至 Powertools Craft）

以下 7 个路由在保留全部业务数据契约与反黑话红线的基础上，已在 Wave 2、Wave 3 与 Wave R2/R3 完成 v4.2 Powertools Craft (Surgical Polish) 升级，统一消费双主题、动态密度、64px 顶栏/二级胶囊子导航与单层边框视觉语言；其中高频表格与作业页（`/topic-radar`、`candidates`、`/watchlist`、`/voc`、`/virals`、`/briefs`、`/drafts`）统一收敛为**无大 KPI 卡的紧凑摘要条（`0 .num-hero`）**：

- **`/topic-radar`（Hashtag 词库）**：精简 8 列（默认）/ 完整 15 列切换、4 桶数据来源筛选（`全部` / `实时数据` / `示例数据` / `手工导入`）、`SpringSegmentedTabs` 3 标签（`词库地图` / `待 MC 筛选` / `品线全景统计`）、11 项预设胶囊条、零竖线主表（首行 `Y <= 270px`）、`seoImportMachine` 三档自主权导入、MC 键盘队列（`J/K/1/2/3/Z`）+ 5 秒 `UndoToastBar`、候选分页、`ResizableDrawer` 可调宽抽屉（外置底栏操作区）与 `VolumeDeltaPulse`（详见 §12、§14）。
- **`/profiles`（品线词根档案）**：顶部保留 3 张 `HeroKpiCard` + `34% / 66%` 分栏，覆盖 5 大品线、15 细分品类、五维母语词根与 Exa 母语社区拓词来源域名锚点（详见 §12.4）。
- **`/watchlist`（定时更新管理）**：收敛为无大 KPI 卡的单行紧凑统计摘要条（`0 .num-hero`，首行 `Y <= 270px`，默认 `4 条（快速批）`）+ 零竖线监测主表（`6px` 新鲜度圆点、`.num-stacked-cell` + `VolumeDeltaPulse`、防抖乐观日更开关与非透明禁用态），Facebook 手工词安静标明 `手工维护（不支持自动抓取）`（详见 §12.4、§14.1）。
- **`/voc`（用户痛点原声）**：`36px` 单行摘要条（0 `.num-hero`）+ 扁平筛选条 + 20 条/页服务端分页高密度双列原声卡片（`scrollHeight <= 2800px`，`maxBorderDepth <= 1`）+ 统一 `婴幼儿(P0)` 品线口径（详见 §13.3、§14）。
- **`/virals`（热门视频拍法参考）**：`36px` 单行摘要条（0 `.num-hero`）+ `42% / 58%` 扁平零竖线拍法表（`maxBorderDepth <= 1`，`J/K` 键盘切行）+ 后端 `default_mechanism_detail` 驱动的首屏零等待三段基线时间轴拆解卡（详见 §13.3、§14）。
- **`/briefs`（选题单）**：`36px` 单行摘要条（0 `.num-hero`）+ `36% / 64%` 单层编辑区 + 裸访问默认选中首条真实选题单 + 全页唯一主按钮 `+ 新建选题单` + `briefDraftStorage` 本地草稿与跨页锚点合并（详见 §13.3、§14）。
- **`/drafts`（脚本草稿）**：`36px` 单行摘要条（0 `.num-hero`）+ `SpringSegmentedTabs` 双栏/单栏切换 + `2 列 x 6 行` 同步 CSS Grid（`0px` 横向基线对齐）+ 单一可编辑 Hashtag 栏 + 7 态 `draftSignoffMachine` 显式人工核对定稿锁（详见 §13.3、§14）。

---

## 9. 后端幂等刷新与数据安全契约

- **`POST /api/topic-radar/items/{item_id}/refresh`**：
  - 支持可选请求头 `X-Idempotency-Key`。
  - 进程内 `(workspace_id, item_id)` 8 秒 TTL 并发合并/去重锁：连点并发合并为单次上游请求，后续命中返回 `deduped: true`；异常时清理缓存防止锁中毒。
  - 返回可选字段 `previous_primary_volume` 与 `volume_delta`（`new - previous`，任一缺失时为 `null`）。
- **租户隔离与密钥卫生**：所有遥测与刷新接口严格按当前认证 `workspace_id` 隔离；日志、响应与 `error_code` 严禁包含 API key、环境变量值或带 token 的原始 URL。

---

## 10. 五项硬性门禁与 D10 十态

1. **`#129`**：无 `/dashboard` 路由；无 `<canvas>`；无第三方图表库；纯几何实色 SVG 仅限于 `SparklinePrimitive`、`DonutDistributionCard` 与 UI 图标。
2. **`DT-8`**：全站零 Emoji，零禁用 Unicode 字符（含 U+2197 `↗`）；业务图标统一走 Lucide `1.75px` 线性 `<Icon>`。
3. **`A2`**：缺失或未评估值一律显示 `未测` / `样本不足` / `待查询` / `暂无` / `未接入` / `未授权`，严禁使用 em dash `—`、`N/A`、`NaN` 或假零。
4. **`A6`**：五态语义徽标相对 `#1D4ED8` 色相差 `>= 15°`，前景对比度 `>= 4.5:1`，图标与中文文案齐全；常规状态行优先 `6px` 纯 CSS `.status-dot` + 文本以降低胶囊噪音。
5. **`D10`**：十种界面状态（`loading` / `empty` / `error` / `unconfigured` / `unauthorized` / `insufficient_sample` / `computing` / `stale` / `forbidden` / `quota_reached`）统一由 `<D10StateBoundary>` 承载，`error` 显式提示「这不代表没有数据」与「重试读取」。

---

## 11. 反黑话与 Powertools 自动化门禁（Wave 1 验收清单）

每次变更必须通过以下自动化验证：
1. [ ] `app-shell.test.ts`：`TOP_NAV_ITEMS.length === 5`（`<= 5`），二级组覆盖 `/profiles` + `/watchlist` 与 `/voc` + `/virals` + `/briefs` + `/drafts`，全部 9 个唯一路由可达；`TOPBAR_HEIGHT === 64`、`FOOTER_HEIGHT === 32`、`FOOTER_IRON_LAW` 逐字一致、`<main id="main"`、无 240px 常驻侧栏、`shellNoSignal` 零命中、每路由唯一 `<h1>`。
2. [ ] `design-gates.test.ts`：无 `/dashboard`、无图表库、无 `<canvas>`、零 Emoji / 禁用 Unicode（含 U+2197）、零 em dash `U+2014`、零 `linear-gradient` / `radial-gradient`（含 SVG `<linearGradient` / `<radialGradient`）、零禁用透明度（`opacity-50/60/70/80` 与 `disabled:opacity-*`）、Light + Dark 双主题及 `--bg-disabled` / `--ink-disabled` / `--border-disabled` / `--heat-0..4` / `--cat-1..6` 令牌齐全、raw hex 扫描零违规、`src/app/icon.svg` 存在且零渐变。
3. [ ] `component-contracts.test.ts`：基础 UI 原语（`Icon` / `StatusBadge` / `InlineMetricSummary` / `PageHeader` / `BoundaryStrip` / `OverlayPanel` / `EvidenceCard` / `Button` / `InputField` / `HorizontalTabs`）与 `SpringSegmentedTabs` 契约全绿，禁用态无 `opacity-`。
4. [ ] `powertools-craft.test.ts`：`stepSpring` 收敛、半程改目标速度连续与 `prefers-reduced-motion` 瞬时落位单测；`useHoverIntentGroup` 纯状态机（90ms 延迟 / 140ms 宽限 / 0ms Warm Handoff / Escape 立关）单测；5 个 Powertools 组件静态契约（零 `<canvas>`、零渐变、`tabular-nums`、无障碍标签、零黑话/Emoji/破折号）。
5. [ ] `anti-jargon-gate.test.ts`：全站 `src/app` + `src/components`（唯一排除 `advanced-diagnostics.tsx`）双轨扫描零命中。
6. [ ] `e2e/desktop-design-scale.spec.ts`（1280px & 1440px）：验证 64px 顶栏、无 240px 侧栏、恰好 5 个一级胶囊项、二级胶囊切换、Light/Dark 与密度持久化、`overview` 3 KPI + 热力图切换与钻取 + 环图 + 无横向溢出平台对比表、`sources` 3 KPI + 用量热力图切换 + 5×28 健康时间线 + 双联环图 + 事件表 + 默认折叠诊断、零 `<canvas>`、零计算渐变、每页 `#main` 内唯一 `<h1>`。

---

## 12. Wave 2 Powertools Craft v4.0 扩展规范（`/topic-radar`、`/profiles`、`/watchlist` 与四大交互原语）

### 12.1 令牌微调与无 404 Favicon

- **Light 空格可见性**：校准 `:root` 下 `--heat-0`（配 `--heat-0-border` 细边），确保 `/overview`、`/sources` 与 `/topic-radar` 热力矩阵的空值格在白色与浅灰底面上清晰可辨。
- **搜索胶囊与脉动高亮**：新增 `--bg-search-pill`（Light `#F4F6F9` / Dark 校准深底）与 `--brand-soft`，以及 900ms 实色 `VolumeDeltaPulse` 高亮动画（遵守 `prefers-reduced-motion: reduce`）。
- **纯实色矢量图标 `src/app/icon.svg`**：`32×32` 纯实色 `#EEF4FF` 圆角矩形与 `#2563EB` 几何标记，零渐变，消除全站路由 favicon 404 控制台报错。
- **环形中心数字自适应**：`src/lib/powertools-format.ts` 导出 `formatDonutCurrency(value)`（`>= $1` 两位小数如 `$65.18`；`0 < x < $1` 最多 4 位有效小数如 `$0.0081`；`0` 为 `$0.00`）与自适应字号选择器（`text-[22px]` -> `text-[18px]` -> `text-[15px]`），防止长金额贴近内环壁；同时导出 `formatVolumeDelta(delta)`（如 `+69.9K` / `-1.2K`）。

### 12.2 四个 Wave 2 交互与反馈原语

| 原语 / 模块 | 核心参数与契约 | 降级与无障碍 |
|---|---|---|
| `ResizableDrawer` + `src/lib/interaction/resizable-drawer.ts` | 默认 `460px`，范围 `380..680px`（受 `92vw` 钳制），`localStorage` 持久化；左侧 `12px` 透明热区 + 居中视觉手柄、`onPointerDown` `setPointerCapture`、`4px` 启动迟滞、`±10px` 磁吸停靠（`440px` / `580px`）、拖拽中 `Escape` / `onPointerCancel` 回滚至起始宽度、`overscroll-behavior: contain` | 关闭时恢复焦点至触发元素；纯数学函数 `clampDrawerWidth` / `applyDrawerSnap` / `shouldStartDrawerDrag` 可直接单测 |
| `useTriageCommandQueue` + `src/lib/interaction/triage-queue.ts` | 支持 `J/ArrowDown`、`K/ArrowUp`（`scrollIntoView({ block: "nearest" })`）、`Enter/Space` 开关抽屉、候选态 `1`（保留并监测）/ `2`（保留）/ `3`（剔除）、`Z` 5 秒内撤销；聚焦于 `input`/`textarea`/`select`/`contentEditable` 时忽略快捷键；FIFO 异步命令缓冲 + `<16ms` 乐观更新 + 5s 撤销快照 | 纯状态辅助函数与 `shouldIgnoreTriageKeyEvent` / `isUndoWindowActive` 可独立单测 |
| `UndoToastBar` | 5 秒实色撤销提示条（`[撤销]` + `Z` 提示），零渐变、零 Emoji/禁用 Unicode/破折号 | `role="status"`、`aria-live="polite"` |
| `seoImportMachine`（`src/lib/machines/seoImportMachine.ts`） | 显式有限状态机：`idle_empty` / `editing_draft` / `parsing` / `preview_ready` / `committing` / `succeeded` / `quota_fallback` / `error_recoverable`；非法转移拦截（如 `parsing` 禁止 `COMMIT`）；`localStorage` 草稿持久化与恢复提示/清空；HTTP `429 daily_quota_reached` 自动转入 `quota_fallback` 并支持一键切换 `defer`（0 额度） | 纯 TypeScript 零 React/DOM 依赖，可直接由 `node --test` 覆盖 |
| `VolumeDeltaPulse`（`src/components/powertools/VolumeDeltaPulse.tsx`） | 展示单条刷新返回的 `volume_delta` 微徽标（`+69.9K` / `-1.2K`），配合 900ms 实色 `--brand-soft` 脉动提示 | `prefers-reduced-motion: reduce` 下取消动画 |

### 12.3 `/topic-radar`（Hashtag 词库）v4.0 与 Gate 0.1

- **URL 参数完整解析（Gate 0.1）**：`extractInitialFiltersFromSearch` 完整解析 `product_line`、`sub_category`、`applicable_category`、`country` / `country_code`、`data_origin`、`preset`、`view`，向后兼容全部历史查询参数。
- **视图切换与筛选条**：顶部 `SpringSegmentedTabs` 切换 `词库地图` | `待 MC 筛选` | `品线全景统计`；横向 `scroll-snap-type: x proximity` 11 项预设胶囊条（含真实计数）；全圆角搜索胶囊（`var(--bg-search-pill)`）+ 实色圆角筛选胶囊 + `更多筛选` + `复制分层指南` + `8列 / 15列` 切换；当前筛选遮蔽新导入词条时展示单行提示 `[一键重置筛选查看]`。
- **主表与抽屉**：零竖向边框、单条 `1px solid var(--border-hairline)` 水平分隔线、`54px` 舒适行高；状态列使用 `6px` `.status-dot` + 文本；话题量列使用右对齐 `.num-stacked-cell` + `<VolumeDeltaPulse />`；优先级支持行内点击乐观更新；右侧 `hashtag-drawer.tsx` 接入 `ResizableDrawer`（`storageKey="st_hashtag_drawer_width"`）。
- **`?action=seo-import` 自动打开与清理**：解析 `action`、`country`/`country_code`、`product_line` 自动打开 `SeoImportModal` 并传入初始预填；**关闭弹窗时通过 `router.replace` 仅剥离 `action`（保留全部筛选参数）**，防止刷新后意外重开。
- **`SeoImportModal` 三档自主权与预估额度**：对接 `POST /api/topic-radar/seo-keywords/parse` 返回的 `quota_estimate`（`total_platform_pairs`、`p0_platform_pairs`、`existing_in_workspace_count`、`remaining_daily_calls`、`network_mode`，展示为纯业务中文）；通过 `SpringSegmentedTabs` 提供三档入库模式：`defer`（`仅存待筛 (0 额度)`）、`live_p0_only`（`仅查核心词 (推荐)`，默认）、`live_now`（`立即全量查询`）；`commit` 遇 `429` 无损切换至 `defer`。
- **`AnalyticsPanel`**：上半部 7 市场 × 5 品线离散色块矩阵（`--heat-0..4`），点击缺口格触发 `onOpenSeoImport({ countryCode, productLine })`；下半部 `DonutDistributionCard`（`size={168}`、`layout="split"`、`--cat-1..5` + 15 格 `miniBlocks`）+ 零竖线 4 平台原生口径表。

### 12.4 `/profiles` 与 `/watchlist`（词根与监测）v4.0

- **`/profiles`（品线词根档案）**：顶部 3 张 `HeroKpiCard`（`品线档案总数` / `母语词根覆盖` / `关联精选标签`）；桌面端 `34% / 66%` 分栏，左列为无边框 `var(--bg-subtle)` 品线档案栈（`--cat-*` 圆点、迷你 `--heat-0..4` 覆盖条），右列为单层 `.powertools-card`（五维母语词根、Exa 母语社区拓词并附**来源域名锚点**供核验可信度、零竖线关联 Hashtag 表）。
- **`/watchlist`（重点监测与日更）**：v4.2 中原顶部 3 张 `HeroKpiCard` 已收敛为轻边框单行 `watchlist-summary-strip`（`日更监测中 / 24h 内新鲜 / 超期待补采 / 今日剩余额度`，`0 .num-hero`，首行 `Y <= 270px`，默认 `4 条（快速批）`）；下方保留全圆角搜索与筛选胶囊、零竖线监测主表（`6px` 新鲜度圆点、`.num-stacked-cell` + `VolumeDeltaPulse`、防抖乐观 `auto_update_enabled` 开关与错误回滚、显式非透明禁用态）及底部最近批次运行历史表。

### 12.5 后端撤销与分档采集契约

- `POST /api/topic-radar/seo-keywords/parse`：保留全部旧字段并新增 `quota_estimate`。
- `POST /api/topic-radar/seo-keywords/commit`：`collect_mode` 扩展为 `"defer" | "live_p0_only" | "live_now"`（向后兼容缺省值）。
- `PATCH /api/topic-radar/items/{item_id}` 与 `POST /api/topic-radar/items/batch-classify`：支持 100% 幂等回滚至 `"candidate"` 及原 `usage_priority`、`auto_update_enabled`、`owner_name` 快照。

### 12.6 Wave 2 自动化与 E2E 门禁清单

1. [ ] `wave2-powertools-fsm.test.ts`：覆盖 `seoImportMachine` 状态转移/非法拦截/草稿持久化/`429` 降级、`useTriageCommandQueue` FIFO 缓冲/输入拦截/5s 撤销、`ResizableDrawer` 4px 迟滞/磁吸/钳制、`powertools-format` 货币自适应字号与体积增量格式、Gate 0.1 `extractInitialFiltersFromSearch`。
2. [ ] `design-gates.test.ts`：新增 `src/app/icon.svg` 存在且零渐变校验。
3. [ ] `e2e/wave2-powertools.spec.ts`：覆盖 `/overview` -> `/topic-radar?action=seo-import` 自动打开与关窗剥离 `action` 及草稿持久化；候选池 `1` / `3` 键盘分拣 + `UndoToastBar` `Z` 撤销回滚；`ResizableDrawer` 指针拖拽调宽（>4px 迟滞）与拖拽中 `Escape` 回滚；单条刷新 `VolumeDeltaPulse`（mocked/seeded `volume_delta`，零付费 API 调用）；全路由零 console/network `404`（含 `icon.svg`）。

---

## 13. Wave 3 Powertools Craft v4.0 终态规范（紧凑 `#Hashtag`、上升趋势校准与内容洞察四页）

### 13.1 紧凑 `#Hashtag` 展示/导出与 IG 紧凑词干

- **统一紧凑格式化**：后端 `format_hashtag_display`（`topic_radar_metrics.py`）与前端 `formatHashtag`（`src/lib/topic-radar.ts`）执行 NFC 规范化、去除前导 `#` 与外围空白，并移除内部空白与连字符（`[\s\-\u2010-\u2015]+`），**完整保留全部欧洲原生变音字符**（德语 `ä ö ü ß`、法/西/意语 `é è ê ñ ç`、波兰语 `ą ć ę ł ń ó ś ź ż` 等）以及数字和下划线。
- **15 / 19 列 Excel 导出对齐**：`build_excel_row` 首列（Column `A`，`Hashtag`）输出紧凑 `#Hashtag`（零内部空格），而第 19 列（`来源SEO关键词`）原样保留含空格的 `seo_seed_keyword` 供业务追溯；`POST /api/topic-radar/seo-keywords/parse` 返回的候选 `hashtag` 同样保证以 `#` 开头且零内部空白。
- **Instagram 紧凑词干与幂等库内清理**：Instagram 实网检索统一以去 `#` 紧凑词干调用 Monid `everyinfra /instagram/hashtag_search`、TikHub `/api/v1/instagram/v2/general_search` 与 Apify 回退；后端提供幂等工具 `compact_spaced_topic_items`（优先保留 `live_*` 与非零声量/样本词条，合并缺失 SEO 元数据并维护 `TrendContentBrief` 引用，绝不丢失实网证据）。

### 13.2 `/overview` 上升趋势真实性校准

- 后端 `get_overview`（新增 `rising_hashtags` 字段，向后兼容既有结构）与前端 `overview-model.ts`（`risingTop`）实施统一排序与真实性过滤：
  1. 排除已归档词条与任何负增量词条（`heat_delta < 0` 或 `primary_volume < previous_primary_volume`），杜绝负增量离线种子进入上升榜；
  2. 排序优先级：`live_*` 实网已验词条优先 → `快速上升` 优于 `稳定上升` 且正向 `heat_delta > 0` 优先 → `heat_score` 降序 → `primary_volume` 降序。

### 13.3 内容洞察四页 v4.0 Powertools Craft 契约（`/voc`、`/virals`、`/briefs`、`/drafts`）

四页均严守零 raw hex、零渐变、零 `<canvas>`、零内联非白名单 `<svg>`、非透明度显式禁用令牌（`opacity: 1`）、`6px` `.status-dot`、`tabular-nums`、零 Emoji/禁用 Unicode/破折号与反黑话门禁（`/briefs` 与 `/drafts` 额外禁止旧公文词）。

1. **`/voc`（用户痛点原声）**：
   - 顶部 3 张 `HeroKpiCard`：`收录母婴真实原声`（`6px` 圆点拆解 `Reddit 社区` / `TikTok Shop 评价`）、`高频痛点与使用场景`、`可复用前 3 秒开场白`。
   - 全圆角搜索胶囊 + 三组筛选胶囊（`切入角度` / `所属品线` / `来源渠道`）+ 非透明禁用 `清空筛选`。
   - 单层外框无嵌套原声卡片：顶部痛点结论、中间无边框 `bg-[var(--bg-card)]` 口播开场白条与 `[复制开场白]`（同步 `<16ms` 置为 `"已复制"`）、底部 `border-l-2 border-[var(--quote-bar)]` `line-clamp-3` 原声（`overflow-anchor: auto` 防展开跳动）与 `[用此痛点建选题单]`。
2. **`/virals`（热门视频拍法参考）**：
   - 顶部 3 张 `HeroKpiCard`：`归纳实用开场拍法`、`参考高互动母婴视频`（`6px` 圆点显式区分 `常青日常样本` 224 条 vs `节日标记样本` 64 条）、`配套真实评论样本`（47,073 条）。
   - `42% / 58%` 布局：左侧零竖线拍法表支持 `J / K` 键盘切行（经 `shouldIgnoreTriageKeyEvent` 忽略输入控件），右侧单层白底拆解卡提供 `[复制拍法提纲]`（`<16ms` 瞬时反馈）、`[用此拍法建选题单]`、无嵌套框三段基线对齐时间轴（`00-03s` `0-3 秒怎么抓人` / `03-15s` `3-15 秒怎么讲痛点` / `15-30s` `15-30 秒怎么给方案`）、`参考视频样本` 与 `评论互动案例`。
3. **`/briefs`（选题单）**：
   - 顶部 3 张 `HeroKpiCard`：`选题单总数`、`待确认与草稿队列`、`当前选题素材齐备度`（`X / 4 项`）。
   - `36% / 64%` 单层卡片工作区；引入纯 TS 状态持久化模块 `src/lib/machines/briefDraftStorage.ts`（`localStorage` 前缀 `tw-brief-draft-v4:`），支持本地草稿自动保存，并在跨页返回携带 `?item_id` / `?voc_id` / `?viral_cluster` 时调用 `mergeBriefPrefillAnchors` 无损保留用户已键入正文并去重合并新素材锚点。
4. **`/drafts`（脚本草稿）**：
   - 顶部 3 张 `HeroKpiCard`：`脚本草稿总量`、`当前人工核对进度`（`X / 4 项`）、`当地广告合规标识`（按目标市场展示，如 `DE · Anzeige / Werbung`、`FR · Collaboration commerciale`）。
   - `SpringSegmentedTabs` 视图切换：`双栏并排对照`（`split`，默认）| `达人种草稿单栏`（`koc`）| `品牌官方稿单栏`（`official`）。
   - 1:1 同步无嵌套双栏画布：达人种草稿与品牌官方稿横向对齐标题、独立当地广告合规披露提示条（`bg-[var(--warning-bg)]`，覆盖 `Anzeige / Werbung` / `Collaboration commerciale` / `Publicidad` / `Pubblicità` / `Współpraca reklamowa`）与三段口播内容，支持单段与含合规标识全文 `<16ms` 瞬时复制。
   - 纯 TS 7 态有限状态机 `src/lib/machines/draftSignoffMachine.ts` 严格驱动底部 `定稿核对` 流程（7 态：`editing` / `dirty_unsaved` / `ready_to_lock` / `locking` / `locked` / `regenerating` / `error_recoverable`）：未勾选全部 4 项时显式提示 `还需勾选 X 项核对清单方可定稿` 并以非透明禁用令牌锁定按钮；定稿锁定后所有编辑控件切换为只读锁定态，同时保留 `已定稿锁定` 状态与 `导出 Markdown`。

### 13.4 Wave 3 自动化与公网验收门禁

1. [ ] `wave3-insights-powertools.test.ts`：覆盖 `draftSignoffMachine` 7 态与非法转移拦截、`briefDraftStorage` 持久化与跨页素材锚点合并，以及 `/briefs`、`/drafts` 静态 Powertools 视觉红线。
2. [ ] `test_compact_hashtag_and_rising.py`：覆盖紧凑 `#Hashtag` 变音符保留、Excel 15/19 列导出首列零空格、IG 紧凑词干、`compact_spaced_topic_items` 幂等清理与 `/overview` 上升趋势校准。
3. [ ] `scripts/verify-prod-geo.mjs`（v4.0 基线公网契约，v4.2 扩展项见 §14.6）：覆盖 `GET /icon.svg`（200 且零渐变）、`GET /api/trend-workbench/sources/telemetry?window_days=7`（结构契约与递归零密钥泄漏）、`POST /api/topic-radar/seo-keywords/parse`（`quota_estimate` + 紧凑 Hashtag + 零配额消耗）、15/19 列 Excel 下拉校验与首列紧凑 Hashtag 零空格，以及全部 9 个受保护路由 SSR 零工程黑话检查。

---

## 14. v4.2 Powertools Craft (Surgical Polish) 契约（Wave R2 / R3）

本节定义 v4.2 相比 v4.0 的增量收敛契约，旨在消除首屏冗余 KPI 堆叠、内嵌滚动死锁、嵌套边框与跨接口统计漂移。凡本节与 §13.3 描述存在差异的页面结构，均以本节 v4.2 终态为准。

### 14.1 双原型布局纪律（Dual-Archetype Layout Discipline）

- **原型 A：概览 / 档案 / 遥测看板页（Overview / Profiles / Telemetry Archetype）**
  - 适用路由：`/overview`、`/profiles`、`/sources`。
  - 顶部保留 **3 张 `HeroKpiCard`**（`.num-hero` 为 `32px` 光学大数字），承担跨周期总量感知、构成拆解与趋势速览职责。
- **原型 B：高频表格与作业页（High-Frequency Table / Workbench Archetype）**
  - 适用路由：`/topic-radar`、`candidates`（`/topic-radar?view=candidates`）、`/watchlist`、`/voc`、`/virals`、`/briefs`、`/drafts`。
  - **移除顶部 3 张 `HeroKpiCard`（全页 `.num-hero` 数量严格为 `0`）**，统一收敛为无大 KPI 卡的紧凑单行摘要条（`min-h-[36px] rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-card)]`，提供 `watchlist-summary-strip` / `voc-summary-strip` / `virals-summary-strip` / `briefs-summary-strip` / `drafts-summary-strip` 等 `data-testid`）。
  - 首屏垂直压缩目标：**高频表首行与主内容首行 `Y <= 270px`**（桌面 `1440x900` 与 `1280x800` 下首屏直接进入可操作表格、卡片或编辑器）。

### 14.2 三态实网核验与四端点词库口径一致性

- **三态实网核验口径（`classify_live_verification_state`）**：
  - `live_with_volume`：实网已核验且具备非零原生平台声量指标。
  - `live_sample_only`：实网已触达并返回样本，但主声量指标待补齐或不可用。
  - `pending_live`：尚待实网核验（含仅存待筛的 `defer` 词条与历史离线基线词条）。
- **四端点唯一词库口径一致性（Topic Truth Parity）**：
  - 工作区活跃词口径为未归档且优先级不是 `不建议使用` 的词条。
  - `active_total == retained_count + pending_candidate_count` 必须恒成立。
  - 以下 4 个生产接口必须返回完全一致的 `topic_counts` 与 `candidates.total`：
    1. `GET /api/trend-workbench/overview`（`metrics.topic_counts`、`metrics.active_total`、`metrics.retained_count`、`metrics.pending_candidate_count`）
    2. `GET /api/topic-radar/analytics/summary`（`topic_counts`、`total === active_total`）
    3. `GET /api/topic-radar/items?limit=1`（`topic_counts`、`total === active_total`）
    4. `GET /api/topic-radar/items?status=candidate&limit=1`（`topic_counts`、`total === pending_candidate_count`）

### 14.3 暗色模式单调纯色蓝阶（Dark-Mode Monotonic Solid Blue Ramp）

- 在 `[data-theme="dark"]` 下，`--heat-0` 至 `--heat-4` 必须呈现**严格单调的纯色蓝阶**（在 `#111827` 卡片底色上明度与蓝相饱和度逐级递增，`--heat-0` 清晰可辨且不刺眼，`--heat-4` 明确指示峰值）。
- 严格禁用 `linear-gradient`、`radial-gradient` 与透明叠加制造热力阶梯；所有色块保持 100% 实色填充。

### 14.4 生产 `/login` 净室构建门禁（Cleanroom Build Gate）

- 未登录 `GET /login` 必须返回 HTTP `200`，且完整 HTML 响应（含脚本内嵌序列化内容）**严禁暴露**以下开发提示词或脚本名：
  - `seed-topic-radar.sh`
  - `本地开发种子`
  - `NEXT_PUBLIC_SHOW_DEV_HINTS`

### 14.5 Wave R2 / R3 几何与交互精修契约

1. **外置 `ResizableDrawer` 底栏**：可调宽抽屉的主操作底栏固定挂载在滚动内容容器之外，确保在低视口高度与长原帖列表中操作按钮始终可见、不被裁切。
2. **候选池分页与 `/voc` 分页及高度上限（`<= 2800px`）**：
   - 候选池与 `/voc` 均采用服务端分页；`/voc` 固定 `20` 条/页（`limit=20&offset=...`，`data-testid="voc-pagination"`，`aria-label="原声列表分页"`），`recordsQuery` 与 `summaryQuery` 并行发起。
   - `/voc` 采用无外框筛选条 + 双列高密度 `VocRecordCard`（左列 48% 痛点与无边框口播开场白条，右列 52% `border-l-2` `line-clamp-3` 原声与操作行），确保 `1440x900` 与 `1280x800` 下总页面高度 `scrollHeight <= 2800px`，且非表单容器 `maxBorderDepth <= 1`。
   - 前后端品线分类统一为 **`婴幼儿(P0)`**（与 `EXPECTED_PRODUCT_LINES` 严格一致，全面清除旧标签 `婴幼儿护理(P1)`）。
3. **`/virals` 首屏零等待与扁平边框**：
   - 后端 `GET /api/trend-workbench/virals/summary` 新增向后兼容字段 `default_mechanism_detail`（非空时优先预装 `F1`，否则取首项 `cluster_id`，经内存缓存返回，零外呼；未配置或空列表时返回 `null`）。
   - 前端 `detailQuery` 并行发起且不阻塞于 `summaryQuery.isSuccess`，首屏直接渲染 `[aria-label="拍法三步拆解"]`，杜绝 `正在加载拍法拆解` 闪屏等待。
   - 左右主面板仅保留单层外框，`搜索框` / `筛选胶囊` / `复制拍法提纲` 全面移除四边嵌套框，确保非表单容器 `maxBorderDepth <= 1`。
4. **`/briefs` 默认选中与唯一主按钮**：
   - 裸访问 `/briefs`（无 URL 预填参数且无未保存新建本地草稿）时，自动选中第 1 条真实选题单并立即渲染右侧三段编辑器，消除空白占位与空态误报 `4 / 4 项`（未选时显式展示 `未选择（0 / 4 项）`）。
   - 全页严格仅保留 **1 个**包含 `新建选题单` 的主按钮：页头右上角蓝色 `+ 新建选题单`；删除左侧队列头、右侧空态与默认空列表里的重复主按钮。
5. **`/drafts` `2 列 x 6 行` 同步 CSS Grid 与单一可编辑 Hashtag 栏**：
   - 移除左侧列表 `max-h-[70vh] overflow-y-auto` 与右侧内部固定高度滚动锁，让完整双语脚本自然纵向流式展开。
   - `双栏并排对照`（`data-testid="drafts-split-grid"`）使用 `2 列 x 6 行`、**12 个直接 Grid 子元素**（角色标题 / 当地广告合规披露条 / `00-03s` 开场 / `03-20s` 正文 / `20-30s` 结尾引导 / 底部 `复制含合规标识全文`），确保达人种草稿与品牌官方稿在 `00-03s` 等关键行实现 **`0px` 横向对齐**（容差 `<= 1px`）。
   - 将原只读标签组与独立输入框合并为单一紧凑可编辑容器 `data-testid="drafts-hashtag-editor"`：标签芯片内置 Lucide `X` 删除按钮（非锁定时可移除），同行支持 `Enter` / 逗号 / 空格 / 失焦追加及 `Backspace` 回删，并保留 `<16ms` 即时 `复制 Hashtag`。

### 14.6 `scripts/verify-prod-geo.mjs` v4.2 公网增量门禁

在保留既有全部公网校验的基础上，新增 4 项 v4.2 硬门禁：
1. `Unauth GET /login -> 200 cleanroom (zero dev seed hint)`：校验 HTTP `200` 且 HTML 零 `seed-topic-radar.sh`、`本地开发种子`、`NEXT_PUBLIC_SHOW_DEV_HINTS` 泄漏。
2. `Four-endpoint workspace topic truth parity (active_total == retained + pending)`：并发核验 `/api/trend-workbench/overview`、`/api/topic-radar/analytics/summary`、`/api/topic-radar/items?limit=1`、`/api/topic-radar/items?status=candidate&limit=1` 的 `topic_counts` 与 `total` 完全一致。
3. `sources/telemetry?window_days=7` 事件文案卫生：校验 `recent_events[*].operation_label` 非空且不含 snake_case，`status_detail` 不含 `http_402` 或 `HTTP 402 · http_402`。
4. `voc/summary` 品线枚举一致性：校验 `product_line_breakdown` 不含 `婴幼儿护理(P1)` 且标签集合严格等于 `EXPECTED_PRODUCT_LINES`（含 `婴幼儿(P0)`）。
