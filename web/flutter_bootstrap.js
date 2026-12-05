{{flutter_js}}
{{flutter_build_config}}

const release = {{flutter_service_worker_version}};
if (/^\d+$/.test(release) && _flutter.buildConfig.builds.some(build =>
    build.compileTarget === 'dart2js' || build.compileTarget === 'dart2wasm')) {
  document.documentElement.dataset.hauauRelease = release;
}
// Load the entry point from the same build as the HTML and bootstrap.
for (const build of _flutter.buildConfig.builds) {
  if (build.mainJsPath) build.mainJsPath += '?v=' + encodeURIComponent(release);
}
if (typeof homeVideoStarting !== 'undefined' && homeVideoStarting) {
  homeVideoStarting.then(() => _flutter.loader.load());
} else {
  _flutter.loader.load();
}
