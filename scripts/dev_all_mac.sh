#!/usr/bin/env bash
# Start hauau in independent Terminal sessions. Leave existing processes alone.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd -P)"
if [[ ! -f "$root/backend/app/main.py" || ! -f "$root/agent.py" || ! -f "$root/lib/main.dart" ]]; then
  echo "hauau-Projekt unvollständig." >&2
  exit 1
fi
if lsof -nP -iTCP:8000 -sTCP:LISTEN >/dev/null; then
  echo "Port 8000 ist belegt. Kein Dienst wurde gestartet oder beendet." >&2
  exit 1
fi

osascript - "$root" <<'APPLESCRIPT'
on run argv
  set projectRoot to item 1 of argv
  set projectCommand to "cd " & quoted form of projectRoot & " && "
  set backendCommand to "cd " & quoted form of (projectRoot & "/backend") & " && "
  tell application "Terminal"
    activate
    do script (backendCommand & "uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload")
    do script (projectCommand & "python3 agent.py console")
    do script (projectCommand & "flutter run")
  end tell
end run
APPLESCRIPT
