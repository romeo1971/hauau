#!/bin/bash
# Deploy all Modal Apps
# Run: bash deploy_all_modal.sh

set -e  # Exit on error
cd "$(dirname "$0")"
for entry in modal_bithuman_worker_serve.py modal_bithuman_complete_agent.py orchestrator/modal_app.py modal_dynamics.py modal_liveportrait_ws.py; do
  if [ ! -f "$entry" ]; then
    echo "Fehlender Modal-Einstieg $entry" >&2
    exit 1
  fi
done

echo "🚀 Deploying all Modal Apps..."
echo ""

echo "1️⃣ BitHuman Worker (MAIN)"
echo "================================"
modal deploy modal_bithuman_worker_serve.py
# Replace an old /join endpoint before the orchestrator sends any requests.
modal deploy modal_bithuman_complete_agent.py
echo ""

echo "2️⃣ Lipsync Orchestrator"
echo "================================"
modal deploy orchestrator/modal_app.py
echo ""

echo "3️⃣ Sunriza Dynamics"
echo "================================"
modal deploy modal_dynamics.py
echo ""

echo "4️⃣ LivePortrait WebSocket"
echo "================================"
modal deploy modal_liveportrait_ws.py
echo ""

echo "✅ Alle Apps deployed!"
echo ""







