#!/usr/bin/env bash
set -euo pipefail

# Deploy: Flutter Web (Hosting) + Functions + Rules + Indexes + Storage + RTDB
# Usage:
#   ./scripts/firebase_deploy_all.sh -p hauau-dev|hauau-prod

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

if [[ -z "${PROJECT}" ]]; then
  echo "ERROR: explizites Hauau-Projekt ist Pflicht. Usage: $0 -p hauau-dev|hauau-prod" >&2
  exit 2
fi

case "${PROJECT}" in
  hauau-dev) FLUTTER_TARGET="lib/main.dart" ;;
  hauau-prod) FLUTTER_TARGET="lib/main_prod.dart" ;;
  *)
    echo "ERROR: unbekanntes Projekt '${PROJECT}'. Erlaubt: hauau-dev oder hauau-prod." >&2
    exit 2
    ;;
esac

if ! command -v firebase >/dev/null 2>&1; then
  echo "ERROR: firebase CLI nicht gefunden. Install: npm i -g firebase-tools"
  exit 1
fi

echo "🔧 Baue Flutter Web..."
sh scripts/build_web_release.sh build/web -t "${FLUTTER_TARGET}"

echo "📦 Functions: install + build..."
(cd functions && npm ci && npm run build)

DEPLOY_ARGS=(deploy --only hosting,functions,firestore:rules,firestore:indexes,storage,database)
DEPLOY_ARGS+=(--project "${PROJECT}")

echo "🚀 Firebase Deploy..."
firebase "${DEPLOY_ARGS[@]}"

echo "✅ Fertig."



