#!/usr/bin/env bash
# 本地一键启动「起势 · 内容趋势观星台」前后端开发栈：
#   - 后端 FastAPI (apps/api)：http://127.0.0.1:8000
#   - 前端 Next.js (apps/trend-workbench)：http://localhost:3002
# 同源 /api/* 由 trend-workbench 的运行时动态路由代理到 API_INTERNAL_URL。

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ -z "${JWT_SECRET:-}" ]]; then
  echo "[dev-trend-workbench] 错误：缺少 JWT_SECRET。请先 export JWT_SECRET=<与 apps/api 相同的签名密钥>。" >&2
  exit 1
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "[dev-trend-workbench] 错误：缺少 DATABASE_URL。请先 export DATABASE_URL=<PostgreSQL 连接串>。" >&2
  exit 1
fi

export API_INTERNAL_URL="${API_INTERNAL_URL:-http://127.0.0.1:8000}"
export API_INTERNAL_URL="${API_INTERNAL_URL%/}"
export COLLECTION_NETWORK_MODE="${COLLECTION_NETWORK_MODE:-offline}"

case "$COLLECTION_NETWORK_MODE" in
  offline|restricted) ;;
  *)
    echo "[dev-trend-workbench] 错误：COLLECTION_NETWORK_MODE 仅支持 offline 或 restricted（当前：$COLLECTION_NETWORK_MODE）。" >&2
    exit 1
    ;;
esac

for cmd in uv pnpm psql; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "[dev-trend-workbench] 错误：缺少依赖命令 '$cmd'，请先安装后再启动。" >&2
    exit 1
  fi
done

echo "[dev-trend-workbench] 前置检查通过"
echo "  - API_INTERNAL_URL=$API_INTERNAL_URL"
echo "  - COLLECTION_NETWORK_MODE=$COLLECTION_NETWORK_MODE"
for optional_var in VOC_ARTIFACTS_DIR INSIGHT_VIRAL_DIR INSIGHT_REPORTS_DIR; do
  optional_value="${!optional_var:-}"
  if [[ -n "$optional_value" ]]; then
    export "$optional_var=$optional_value"
    echo "  - $optional_var=$optional_value"
  fi
done

API_PID=""
WEB_PID=""

cleanup() {
  local exit_code="${1:-0}"
  trap - EXIT INT TERM
  echo ""
  echo "[dev-trend-workbench] 正在停止前后端进程..."
  if [[ -n "$WEB_PID" ]] && kill -0 "$WEB_PID" 2>/dev/null; then
    kill "$WEB_PID" 2>/dev/null || true
  fi
  if [[ -n "$API_PID" ]] && kill -0 "$API_PID" 2>/dev/null; then
    kill "$API_PID" 2>/dev/null || true
  fi
  if [[ -n "$WEB_PID" ]]; then
    wait "$WEB_PID" 2>/dev/null || true
  fi
  if [[ -n "$API_PID" ]]; then
    wait "$API_PID" 2>/dev/null || true
  fi
  exit "$exit_code"
}

trap 'cleanup $?' EXIT
trap 'cleanup 130' INT
trap 'cleanup 143' TERM

echo "[dev-trend-workbench] 启动后端 uvicorn（apps/api -> http://127.0.0.1:8000）..."
(
  cd "$ROOT_DIR/apps/api"
  exec uv run uvicorn data_intelligence_hub.main:app --reload --host 127.0.0.1 --port 8000
) &
API_PID=$!

echo "[dev-trend-workbench] 启动前端 next dev（apps/trend-workbench -> http://localhost:3002）..."
(
  cd "$ROOT_DIR/apps/trend-workbench"
  exec pnpm exec next dev --port 3002
) &
WEB_PID=$!

echo "[dev-trend-workbench] 服务运行中（后端 PID=$API_PID，前端 PID=$WEB_PID）。按 Ctrl+C 可同时停止。"

while kill -0 "$API_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do
  sleep 1
done

echo "[dev-trend-workbench] 检测到子进程退出，正在清理另一端进程..."
