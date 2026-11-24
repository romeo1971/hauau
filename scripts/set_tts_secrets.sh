#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT_DIR/tts_apiKeys/eleven.env"

PROJECT=""
while getopts "p:h" opt; do
  case "$opt" in
    p) PROJECT="$OPTARG" ;;
    h)
      echo "Usage: $0 -p hauau-dev|hauau-prod"
      exit 0
      ;;
    *)
      echo "Usage: $0 -p hauau-dev|hauau-prod" >&2
      exit 2
      ;;
  esac
done

if [[ "${PROJECT}" != "hauau-dev" && "${PROJECT}" != "hauau-prod" ]]; then
  echo "ERROR: explizites Hauau-Projekt ist Pflicht. Usage: $0 -p hauau-dev|hauau-prod" >&2
  exit 2
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo "eleven.env nicht gefunden: $ENV_FILE" >&2
  echo "Beispiel:\nELEVENLABS_API_KEY=...\nELEVEN_VOICE_ID=21m00Tcm4TlvDq8ikWAM\nELEVEN_TTS_MODEL=eleven_multilingual_v2" >&2
  exit 1
fi

# Shell-Export der Variablen
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

if [[ -z "${ELEVENLABS_API_KEY:-}" ]]; then
  echo "ELEVENLABS_API_KEY fehlt in $ENV_FILE" >&2
  exit 1
fi

printf %s "$ELEVENLABS_API_KEY" | firebase --project "$PROJECT" functions:secrets:set ELEVENLABS_API_KEY --data-file=-

if [[ -n "${ELEVEN_VOICE_ID:-}" ]]; then
  printf %s "$ELEVEN_VOICE_ID" | firebase --project "$PROJECT" functions:secrets:set ELEVEN_VOICE_ID --data-file=-
fi

if [[ -n "${ELEVEN_TTS_MODEL:-}" ]]; then
  printf %s "$ELEVEN_TTS_MODEL" | firebase --project "$PROJECT" functions:secrets:set ELEVEN_TTS_MODEL --data-file=-
fi

echo "Secrets für ${PROJECT} gesetzt. Deploy bitte ebenfalls mit explizitem Projekt:"
echo "firebase --project ${PROJECT} deploy --only functions:testTTS"
