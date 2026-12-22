#!/usr/bin/env bash
# 一键生成欧洲话题雷达演示档案并执行离线初始采集。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/apps/api"
exec uv run python -m data_intelligence_hub.scripts.seed_topic_radar "$@"
