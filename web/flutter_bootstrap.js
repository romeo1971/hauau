{{flutter_js}}
{{flutter_build_config}}

const release = {{flutter_service_worker_version}};
if (/^\d+$/.test(release) && _flutter.buildConfig.builds.some(build =>
    build.compileTarget === 'dart2js' || build.compileTarget === 'dart2wasm')) {
  document.documentElement.dataset.hauauRelease = release;
}
// Match the preload even when only the startup scripts or labels changed.
{
  const config = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null');
  for (const build of _flutter.buildConfig.builds) {
    if (!build.mainJsPath) continue;
    const version = build.mainJsPath === 'main.dart.js' && config?.build === 'release-' + release
      ? config.entryVersion || release : release;
    build.mainJsPath += '?v=' + encodeURIComponent(version);
  }
}
const firstHomeVideo = (typeof homeVideoStarting !== 'undefined' && homeVideoStarting) ||
  globalThis.hauauHeroMedia?.homeVideoReady;
// The private disk reader needs Firebase in Dart. Waiting for the worker
// before starting Flutter serializes two independent checks on Safari.
const startDiskReader = typeof globalThis.hauauTakeHomeDiskHint === 'function' &&
  !globalThis.hauauPrivateGalleryConnection?.transferring;
if (firstHomeVideo && !startDiskReader) {
  firstHomeVideo.then(() => _flutter.loader.load());
} else {
  _flutter.loader.load();
}
