#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
echo "=== Backend regression tests ==="
(cd backend && .venv/bin/python -m pytest -q)
echo "=== Bedside tests and build ==="
(cd bedside && npm test && npm run build)
echo "=== Caregiver build ==="
(cd dashboard && npm run build)
echo "Source tests and builds completed. Browser camera, microphone and provider APIs still need manual verification."
