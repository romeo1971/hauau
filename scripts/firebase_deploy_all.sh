#!/usr/bin/env bash
set -euo pipefail

# Hauau uses Firestore. Neither Firebase project has a Realtime Database instance.
# Usage:
#   ./scripts/firebase_deploy_all.sh -p hauau-dev|hauau-prod

if [[ $# == 1 && "$1" == -h ]]; then
  echo "Usage: $0 -p hauau-dev|hauau-prod"
  exit 0
fi
if [[ $# != 2 || "$1" != -p ]]; then
  echo "ERROR: genau ein hauau-Projekt angeben. Usage: $0 -p hauau-dev|hauau-prod" >&2
  exit 2
fi

PROJECT="$2"
case "${PROJECT}" in
  hauau-dev) FLUTTER_TARGET="lib/main.dart"; GRAVITY_TEST_ADS=true ;;
  hauau-prod) FLUTTER_TARGET="lib/main_prod.dart"; GRAVITY_TEST_ADS=false ;;
  *)
    echo "ERROR: unbekanntes Projekt '${PROJECT}'. Erlaubt: hauau-dev oder hauau-prod." >&2
    exit 2
    ;;
esac

if ! command -v firebase >/dev/null 2>&1; then
  echo "ERROR: firebase CLI nicht gefunden. Install: npm i -g firebase-tools"
  exit 1
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Keep the locked descriptor open in this shell across build and hosting.
exec 9<firebase.json
python3 scripts/firebase_release_lock.py

echo "🔧 Baue Flutter Web..."
sh scripts/build_web_release.sh build/web -t "${FLUTTER_TARGET}" \
  "--dart-define=HAUAU_GRAVITY_TEST_ADS=${GRAVITY_TEST_ADS}"

echo "📦 Functions: install + build..."
(cd functions && npm ci && npm run build)

python3 scripts/provision_provider_secret.py "${PROJECT}" GRAVITY_API_KEY --if-missing
python3 scripts/provision_provider_secret.py "${PROJECT}" BREVO_API_KEY --if-missing

DEPLOY_ARGS=(deploy --only hosting,functions,firestore:rules,firestore:indexes,storage)
DEPLOY_ARGS+=(--project "${PROJECT}")

echo "🚀 Firebase Deploy..."
firebase "${DEPLOY_ARGS[@]}"

echo "✅ Fertig."



