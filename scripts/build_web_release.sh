#!/bin/sh
set -eu

# Run from the Hauau project root. The first argument is the output directory.
output=${1:?Web build output directory required}
shift
# Keep the live macOS preview intact until this same release pipeline finishes.
case "${output%/}" in
  build/web-preview|./build/web-preview|"$PWD"/build/web-preview)
    if [ "$(uname -s)" = Darwin ]; then
      cd "$(dirname "$0")/.."
      exec python3 scripts/preview_web.py --build "$@"
    fi ;;
esac
# Use the renderer shipped with this SDK. A non-Wasm CDN response otherwise
# aborts Flutter initialization while the already painted feed stays on screen.
flutter build web --release --no-web-resources-cdn --output "$output" "$@"
# The release loader embeds flutter.js but the SDK can omit its source map.
# Publish a map reference only when the corresponding asset is present.
if [ ! -f "$output/flutter.js.map" ]; then
  for loader in "$output/flutter.js" "$output/flutter_bootstrap.js"; do
    [ -f "$loader" ] || continue
    sed '/^\/\/# sourceMappingURL=flutter\.js\.map[[:space:]]*$/d' "$loader" > "$loader.tmp"
    mv "$loader.tmp" "$loader"
  done
fi
# Even a static local server may cache the loader. Each HTML release must
# request the loader that names its matching main.dart.js version.
loader_version=$(cksum < "$output/flutter_bootstrap.js" | awk '{print $1}')
sed "s|src=\"flutter_bootstrap.js[^\"]*\"|src=\"flutter_bootstrap.js?v=$loader_version\"|" \
  "$output/index.html" > "$output/index.html.tmp"
mv "$output/index.html.tmp" "$output/index.html"
python3 scripts/finalize_web_release.py "$output" "$@"
# Flutter generates a retirement worker that navigates all open tabs.
cp web/retire-flutter-worker.js "$output/flutter_service_worker.js"
