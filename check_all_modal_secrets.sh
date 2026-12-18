#!/bin/bash
# Nur Namen im aktiven Modal-Profil und dessen Umgebung prüfen.
# Keine Secret-Werte, App-Endpunkte oder Angaben zur Erreichbarkeit.
set -euo pipefail

if ! modal secret list --json 2>/dev/null | python3 -c '
import json
import sys

try:
    rows = json.load(sys.stdin)
except (ValueError, RecursionError):
    sys.exit(1)
if not isinstance(rows, list):
    sys.exit(1)
available = set()
for row in rows:
    name = row.get("Name", row.get("name")) if isinstance(row, dict) else None
    if not isinstance(name, str) or not name.strip():
        sys.exit(1)
    available.add(name)

required = {
    "bithuman-worker-serve": {"livekit-cloud", "bithuman-api", "openai-api", "elevenlabs-api",
                              "firebase-admin", "pinecone-api", "mistral-api"},
    "lipsync-orchestrator": {"lipsync-eleven", "liveportrait-ws", "livekit-cloud"},
    "sunriza-dynamics": {"firebase-credentials"},
    "liveportrait-ws": set(),
}
missing = False
for app, names in required.items():
    count = len(names - available)
    if count:
        print(f"{app} – {count} erforderliche Secret-Namen fehlen.", file=sys.stderr)
        missing = True
sys.exit(int(missing))
'; then
    echo "Modal-Prüfung fehlgeschlagen. CLI, Anmeldung, Umgebung und Secret-Namen prüfen." >&2
    exit 1
fi

echo "Alle erforderlichen Secret-Namen sind in der aktiven Modal-Umgebung vorhanden."
