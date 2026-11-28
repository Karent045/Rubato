#!/usr/bin/env bash
# Starts Next.js on an internal port and the API on Render's public $PORT (the API proxies pages to Next).
set -euo pipefail
APP="${APP_DIR:-/app}"
PUBLIC_PORT="${PORT:-10000}"
export TMP_DIR="${TMP_DIR:-/tmp/rubato}"
mkdir -p "$TMP_DIR"

( cd "$APP/web" && PORT=3000 HOSTNAME=127.0.0.1 exec node server.js ) &
WEB_PID=$!

( cd "$APP/server" && PORT="$PUBLIC_PORT" HOST=0.0.0.0 NEXT_INTERNAL_URL=http://127.0.0.1:3000 exec node dist/index.js ) &
API_PID=$!

trap 'kill -TERM $WEB_PID $API_PID 2>/dev/null' TERM INT
# if either process dies, stop the container so Render restarts it
wait -n $WEB_PID $API_PID
kill -TERM $WEB_PID $API_PID 2>/dev/null || true
wait
