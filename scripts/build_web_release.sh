#!/bin/sh
set -eu

# Run from the Hauau project root. The first argument is the output directory.
output=${1:?Web build output directory required}
shift
flutter build web --release --output "$output" "$@"
# Even a static local server may cache the loader. Each HTML release must
# request the loader that names its matching main.dart.js version.
loader_version=$(cksum < "$output/flutter_bootstrap.js" | awk '{print $1}')
sed "s|src=\"flutter_bootstrap.js[^\"]*\"|src=\"flutter_bootstrap.js?v=$loader_version\"|" \
  "$output/index.html" > "$output/index.html.tmp"
mv "$output/index.html.tmp" "$output/index.html"
python3 scripts/finalize_web_release.py "$output" "$@"
# Flutter generates a retirement worker that navigates all open tabs.
cp web/retire-flutter-worker.js "$output/flutter_service_worker.js"
