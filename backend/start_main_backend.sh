#!/usr/bin/env bash
# Local API with the same chat routes as the Docker image and the existing video routes.
set -euo pipefail
cd "$(dirname "$0")"
if [[ -f ../venv/bin/activate ]]; then
  source ../venv/bin/activate
elif [[ -f .venv/bin/activate ]]; then
  source .venv/bin/activate
fi
echo "hauau · lokale API auf http://localhost:8002/docs"
exec uvicorn local_main:app --host 0.0.0.0 --port 8002 --reload
