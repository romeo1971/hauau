#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

usage() {
  cat <<'EOF'
Sunriza Dev CLI

Usage:
  scripts/dev.sh <command>

Commands (häufig):
  help                     Zeigt diese Hilfe
  stack                    Versionen/Diagnose sammeln (-> brain/stack_versions_last.txt)
  hooks                    Git-Hooks installieren (pre-push sammelt Versionen)
  get                      flutter pub get
  clean                    flutter clean && rm -rf build/
  outdated                 flutter pub outdated --no-transitive

Start/Build:
  run:web                  Lokales Hauau in Chrome mit automatischem Dart-Reload (Port 53722)
  preview:web              Lokale Dev-Vorschau für den Codex-Browser (Port 8080)
  run:macos                flutter run -d macos
  run:ios                  flutter run -d ios
  build:ios                flutter build ios --release
  build:apk                flutter build apk --release

Qualität:
  format                   dart format .
  test                     flutter test

Beispiele:
  bash scripts/dev.sh stack
  bash scripts/dev.sh run:macos
EOF
}

cmd=${1:-help}
case "$cmd" in
  help|-h|--help)
    usage ;;
  stack)
    bash "$ROOT_DIR/scripts/check_stack_versions.sh" ;;
  hooks)
    bash "$ROOT_DIR/scripts/install_git_hooks.sh" ;;
  get)
    (cd "$ROOT_DIR" && flutter pub get) ;;
  clean)
    (cd "$ROOT_DIR" && flutter clean && rm -rf build/ || true) ;;
  outdated)
    (cd "$ROOT_DIR" && flutter pub outdated --no-transitive) ;;
  run:web)
    exec python3 "$ROOT_DIR/scripts/dev_web.py" ;;
  preview:web)
    cd "$ROOT_DIR"
    preview_dir=build/web-preview
    sh scripts/build_web_release.sh "$preview_dir" -t lib/main.dart --dart-define=HAUAU_GRAVITY_TEST_ADS=true
    exec python3 -m http.server 8080 --bind 127.0.0.1 --directory "$preview_dir" ;;
  run:macos)
    (cd "$ROOT_DIR" && flutter run -d macos) ;;
  run:ios)
    (cd "$ROOT_DIR" && flutter run -d ios) ;;
  build:ios)
    (cd "$ROOT_DIR" && flutter build ios --release) ;;
  build:apk)
    (cd "$ROOT_DIR" && flutter build apk --release) ;;
  format)
    (cd "$ROOT_DIR" && dart format .) ;;
  test)
    (cd "$ROOT_DIR" && flutter test) ;;
  *)
    echo "Unbekannter Befehl: $cmd" >&2
    usage
    exit 2 ;;
esac


