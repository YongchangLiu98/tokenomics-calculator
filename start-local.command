#!/bin/zsh

set -e

APP_DIR=${0:A:h}
LOCAL_PORT=${PORT:-4173}
LOCAL_URL="http://localhost:${LOCAL_PORT}"

cd "$APP_DIR"

if ! command -v npm >/dev/null 2>&1; then
  echo "未找到 Node.js/npm。请先安装 Node.js 22.13 或更高版本。"
  read -r "?按回车键退出..."
  exit 1
fi

if [[ ! -d node_modules ]]; then
  echo "首次启动：正在准备本地依赖（这些文件不会提交到 Git）..."
  npm install
fi

echo "正在启动 AI Factory Calculator：${LOCAL_URL}"
npm run dev -- --hostname 127.0.0.1 --port "${LOCAL_PORT}" &
SERVER_PID=$!

cleanup() {
  kill "${SERVER_PID}" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

for _ in {1..60}; do
  if curl -fsS "${LOCAL_URL}" >/dev/null 2>&1; then
    open "${LOCAL_URL}"
    wait "${SERVER_PID}"
    exit $?
  fi

  if ! kill -0 "${SERVER_PID}" >/dev/null 2>&1; then
    wait "${SERVER_PID}"
    exit $?
  fi

  sleep 1
done

echo "启动超时，请查看上方错误信息。"
exit 1
