#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python_bin="${PYTHON_BIN:-python3.11}"
"$python_bin" --version
node --version
npm --version
"$python_bin" -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
npm ci --prefix bedside
npm ci --prefix dashboard
printf '\nSetup complete. Run: bash scripts/codespace-run.sh\n'
