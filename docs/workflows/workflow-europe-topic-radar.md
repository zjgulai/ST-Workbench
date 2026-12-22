---
name: europe-topic-radar-workflow
description: 欧洲多语种社媒原生关键词与话题雷达模块的本地启动、种子数据、采集口径与验收操作说明。
---

# 欧洲多语种话题雷达（Topic Radar）

覆盖 Instagram / YouTube / TikTok 的原生语言关键词与话题挖掘监测模块。
一期**不做机器翻译**：直接接收、校验并存储德/法/西/意/荷/英原生语言词条。

## 功能入口

- 后端：`/api/topic-radar/*`（产品档案、探索主题、关键词直录、监测清单、状态流转、增量刷新、每日更新调度、CSV/JSON 导出）。
- 前端：`apps/scraper-console` 控制台「连接器 → 欧洲话题雷达」，页面路径 `/topic-radar`。
- 采集链路：新增三个离线确定性 collector
  `instagram_topic_search` / `youtube_topic_search` / `tiktok_topic_search`，
  全部经 `collector 抽象层` 执行并落 `Source -> CollectionTask -> TaskRun -> RawRecord`，
  再由服务层聚合去重为 `topic_radar_items`。
- 业务工作台：面向业务选品与内容策源的「起势 · 内容趋势观星台」（`apps/trend-workbench`，端口 `:3002`）
  与 `:3001` 工程运维控制台的职责边界、15 列 Excel 底表规范、9 大页面操作指南及实网 Provider 切换步骤见
  [起势 · 内容趋势观星台操作手册](./workflow-social-trend-workbench.md)。

## 三平台统计口径

| 平台 | 主声量 (`primary_volume` / `unit`) | 辅声量 (`secondary_volume` / `unit`) | `raw_metrics` 必含 |
|---|---|---|---|
| `instagram` | 关联帖子总量 `post_count` / `posts` | 近期样本平均互动量 `avg_engagement` / `interactions` | `post_count`, `avg_likes`, `avg_comments`, `recent_7d_posts` |
| `youtube` | 关联视频播放总量 `view_count` / `views` | 关联视频发布总量 `video_count` / `videos` | `view_count`, `video_count`, `avg_likes`, `avg_comments` |
| `tiktok` | 话题/标签累计播放量 `view_count` / `views` | 关联作品发布总量 `publish_count` / `videos` | `view_count`, `publish_count`, `avg_likes`, `avg_shares` |

`heat_score` 计算（`0 ~ 100`）：

```text
log_norm(v, ref) = min(1, log10(1 + v) / log10(1 + ref))
heat_score = (0.7 * log_norm(primary, primary_ref)
            + 0.3 * log_norm(secondary, secondary_ref)) * 100
```

平台参考量级定义在 `apps/api/src/data_intelligence_hub/topic_radar_constants.py`。

## 多语种安全去重

`normalized_key` 规则：Unicode NFC 规范化 → 去首尾空白 → 去掉前导 `#` →
合并内部空白 → `lower()`（不使用 casefold，保留 ß）。变音字符 `ä ö ü ß é è ê ñ ç`
完整保留。同一 `(workspace, platform, locale, normalized_key)` 只保留一条，
按更高热度/最新指标更新。

## 本地启动

> 双前端协作：本节为 `:3001` 控制台与后端 API 的基础启动步骤；如需同时启动 `:3002` 起势业务工作台、使用一键脚本 `./scripts/dev-trend-workbench.sh` 或 Docker Compose 编排，见 [起势 · 内容趋势观星台操作手册](./workflow-social-trend-workbench.md)。

### 环境变量示例

```bash
export COLLECTION_NETWORK_MODE=offline
export JWT_SECRET=dev-crowdtest-secret-key
export SCRAPY_JWT_SECRET=dev-crowdtest-secret-key
export DATABASE_URL=postgresql+asyncpg://data_intel:dev_password@localhost:5432/data_intel
export NEXT_PUBLIC_API_URL=http://localhost:8000
```

### 1. 数据库迁移与种子数据

```bash
cd apps/api
uv sync
uv run alembic upgrade head
# 可选：生成德语 / 法语 / 西班牙语演示档案并执行初始离线采集
uv run python -m data_intelligence_hub.scripts.seed_topic_radar
```

在仓库根目录也可直接执行：

```bash
./scripts/seed-topic-radar.sh
```

仅创建档案、不触发采集：`./scripts/seed-topic-radar.sh --no-collect`。

若数据库尚不存在 demo workspace，种子脚本会创建示例账号
`topic-radar-demo@example.com` / `DemoPass123!`；已有 demo workspace 时沿用原账号。

### 2. 启动后端

```bash
cd apps/api
uv run uvicorn data_intelligence_hub.main:app --reload --port 8000
```

### 3. 启动控制台

```bash
pnpm install --frozen-lockfile
pnpm --dir apps/scraper-console dev
```

访问 <http://localhost:3001/topic-radar>。控制台中间件要求 `JWT_SECRET`
与 API 登录 Cookie 一致；缺失时 fail-closed 跳转登录页。

## 常用验收 API

```bash
# 三平台口径与枚举元数据
curl -s http://localhost:8000/api/topic-radar/meta

# 创建产品档案
curl -s -X POST http://localhost:8000/api/topic-radar/profiles \
  -H 'Content-Type: application/json' \
  -d '{"name":"德国演示","target_locale":"DE-de","category_line":"beauty","product_name":"Haarpflege Serum","audience":["Frauen über 30"],"pain_points":["trockene Kopfhaut"],"scenarios":["Morgenroutine"],"selling_points":["vegan"]}'

# 直接批量录入原生关键词并触发采集
curl -s -X POST http://localhost:8000/api/topic-radar/keywords/batch \
  -H 'Content-Type: application/json' \
  -d '{"keywords":["#Haarpflege","Sérum visage"],"platforms":["instagram","youtube","tiktok"],"locale":"DE-de","category_line":"beauty","word_type":"product","top_n":20,"auto_update_enabled":true}'

# 筛选清单 / 导出重点监测
curl -s 'http://localhost:8000/api/topic-radar/items?locale=DE-de&platform=instagram&sort=heat_desc'
curl -s 'http://localhost:8000/api/topic-radar/items/export?format=csv&platform=instagram'

# 手动执行每日自动更新调度（force=true 立即刷新全部）
curl -s -X POST http://localhost:8000/api/topic-radar/scheduler/run \
  -H 'Content-Type: application/json' -d '{"force":true,"limit":50}'
```

## 离线安全边界

默认 `COLLECTION_NETWORK_MODE=offline`。三个话题检索 collector 归类为
`offline`，使用确定性离线夹具（`collectors/topic_providers.py`）产出原生语种
候选话题与平台指标，不发起真实外网请求。接入真实上游时通过
`register_topic_provider(name, factory)` 注册新 Provider，并在采集配置中传
`provider` 名称即可切换；业务路由与 Service 不直接调用第三方 API。
