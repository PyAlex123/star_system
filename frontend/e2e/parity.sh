#!/usr/bin/env bash
# Стенд паритета: старый интерфейс (эталон) против нового на одинаковых данных и остановленном времени.
#
#   frontend/e2e/parity.sh                      # всё: сборка, эталон, сравнение, проверка подпути
#   frontend/e2e/parity.sh --project=notebook-desktop --grep "журнал"   # аргументы уходят в Playwright
#
# Что делает:
#   1. собирает новый интерфейс (npm run build в frontend/; SKIP_BUILD=1 — не собирать);
#   2. держит рабочую копию эталона (git worktree) на коммите из frontend/e2e/BASELINE;
#   3. готовит данные scripts/qa_seed.py — одна папка на оба прогона (копии);
#   4. поднимает scripts/qa_serve.py на эталоне → снимки .golden/ (PW_TARGET=old),
#      затем на этой рабочей копии → сравнение с ними (PW_TARGET=new); порт один и тот же;
#   5. проверяет работу на подпути /stars (prefix-smoke.mjs). SKIP_PREFIX=1 — пропустить.
#
# Нужно: Python с пакетами requirements-dev.txt (PYTHON=.venv/bin/python), Node, пакеты в frontend/
# и frontend/e2e (npm ci), Chromium для Playwright. Отчёт о расхождениях — frontend/e2e/report/index.html.
set -euo pipefail

E2E="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$E2E/../.." && pwd)"
PY="${PYTHON:-python3}"
WORK="${QA_WORK:-${TMPDIR:-/tmp}/zvezdy-parity}"
PORT="$(node -p "require('$E2E/qa.json').port")"
PREFIX_PORT="$(node -p "require('$E2E/qa.json').prefixPort")"
BASELINE="$(tr -d '[:space:]' < "$E2E/BASELINE")"
SERVER_PID=""

stop_server() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  SERVER_PID=""
}
trap stop_server EXIT

wait_healthy() {
  local url="$1"
  for _ in $(seq 1 60); do
    if curl -sf "$url/healthz" >/dev/null 2>&1; then return 0; fi
    sleep 0.5
  done
  echo "Сервер стенда не отвечает: $url" >&2
  return 1
}

# Свежая копия данных стенда для одного прогона
fresh_data() {
  local name="$1"
  rm -rf "${WORK:?}/$name"
  cp -a "$WORK/seed" "$WORK/$name"
}

start_server() {   # start_server <рабочая копия> <данные> <порт> [подпуть]
  local root="$1" data="$2" port="$3" prefix="${4:-}"
  "$PY" "$ROOT/scripts/qa_serve.py" --root "$root" --data "$data" --port "$port" --prefix "$prefix" \
    > "$WORK/server-$(basename "$data").log" 2>&1 &
  SERVER_PID=$!
  wait_healthy "http://127.0.0.1:$port"
}

mkdir -p "$WORK"

if [ "${SKIP_BUILD:-}" != "1" ]; then
  echo "▸ сборка нового интерфейса"
  npm --prefix "$ROOT/frontend" run --silent build
fi

echo "▸ эталон: $BASELINE"
if [ ! -d "$WORK/baseline" ] || [ "$(git -C "$WORK/baseline" rev-parse HEAD 2>/dev/null)" != "$(git -C "$ROOT" rev-parse "$BASELINE")" ]; then
  git -C "$ROOT" worktree remove --force "$WORK/baseline" 2>/dev/null || rm -rf "${WORK:?}/baseline"
  git -C "$ROOT" worktree prune
  git -C "$ROOT" worktree add --detach "$WORK/baseline" "$BASELINE" >/dev/null
fi

echo "▸ данные стенда"
rm -rf "${WORK:?}/seed"
"$PY" "$ROOT/scripts/qa_seed.py" "$WORK/seed" > "$WORK/seed.log" 2>&1 || { cat "$WORK/seed.log"; exit 1; }

cd "$E2E"

echo "▸ старый интерфейс → эталонные снимки"
rm -rf "${E2E:?}/.golden"
fresh_data data-old
start_server "$WORK/baseline" "$WORK/data-old" "$PORT"
PW_TARGET=old npx playwright test --update-snapshots=all --reporter=dot "$@" || {
  echo "Эталон снят с ошибками: проверьте сцены на старом интерфейсе" >&2; exit 1; }
stop_server

echo "▸ новый интерфейс → сравнение"
fresh_data data-new
start_server "$ROOT" "$WORK/data-new" "$PORT"
status=0
PW_TARGET=new npx playwright test "$@" || status=$?
stop_server

if [ "${SKIP_PREFIX:-}" != "1" ]; then
  echo "▸ подпуть /stars"
  fresh_data data-prefix
  start_server "$ROOT" "$WORK/data-prefix" "$PORT" /stars
  node "$E2E/prefix-smoke.mjs" || status=$?
  stop_server
fi

if [ "$status" -ne 0 ]; then
  echo "Есть расхождения — отчёт: $E2E/report/index.html" >&2
fi
exit "$status"
