#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -x backend/.venv/bin/python || ! -d bedside/node_modules || ! -d dashboard/node_modules ]]; then
  echo "Run bash scripts/codespace-setup.sh first." >&2
  exit 1
fi
pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
(
  cd backend
  exec .venv/bin/python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
) &
pids+=("$!")
(
  cd dashboard
  if [[ -n "${CODESPACE_NAME:-}" && -n "${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-}" ]]; then
    export __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS="${CODESPACE_NAME}-5173.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
  fi
  export VITE_BACKEND_URL="" VITE_USE_MOCK=false
  exec node node_modules/vite/bin/vite.js --host 0.0.0.0
) &
pids+=("$!")
(
  cd bedside
  if [[ -n "${CODESPACE_NAME:-}" && -n "${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-}" ]]; then
    export __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS="${CODESPACE_NAME}-5174.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
  fi
  export VITE_BACKEND_URL=""
  exec node node_modules/vite/bin/vite.js --host 0.0.0.0
) &
pids+=("$!")
echo "Open private forwarded ports 5173 (dashboard), 5174 (bedside), 8000 (API docs). Ctrl+C stops all three."
wait -n "${pids[@]}"
