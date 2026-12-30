"""Serve the local Flutter preview with compressed app bundles on loopback."""
from functools import lru_cache, partial
import gzip
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
from pathlib import Path
import re
import sys


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'test/support'))
import safari_home_probe

APP_BUNDLES = ("/main.dart.js", "/canvaskit/canvaskit.wasm", "/canvaskit/chromium/canvaskit.wasm")


def build_preview(args):
    """Run the regular release steps off the served path, then swap on macOS."""
    import ctypes
    import os
    import subprocess
    import tempfile

    build = ROOT / "build"
    live = build / "web-preview"
    if build.is_symlink() or live.is_symlink():
        raise ValueError("Refusing a linked preview directory")
    build.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=build, prefix=".web-preview-") as directory:
        staged = Path(directory)
        subprocess.run(["sh", "scripts/build_web_release.sh", str(staged.relative_to(ROOT)), *args],
                       cwd=ROOT, check=True)
        # Optional local read-only guest handler. Never part of build/web or a deploy.
        for arg in args:
            match = re.fullmatch(r"--dart-define=HAUAU_LOCAL_LANDING_MEDIA_PORT=(\d{1,5})", arg)
            if match and 0 < int(match[1]) <= 65535:
                page = staged / "promotion.html"
                port = f'<meta name="hauau-landing-media-port" content="{match[1]}">'
                page.write_text(page.read_text().replace("<head>", "<head>" + port, 1))
        html = (staged / "index.html").read_text()
        if ('id="hauau-firebase-release"' not in html or '"projectId":"hauau-dev"' not in html
                or "flutter_bootstrap.js?v=" not in html
                or any(not (staged / name).stat().st_size for name in (
                    "flutter_bootstrap.js", "main.dart.js", "guest-discovery-start.js", "flutter_service_worker.js"))):
            raise ValueError("Incomplete local dev preview")
        if not live.exists():
            staged.rename(live)
            return

        # After the swap TemporaryDirectory owns the previous build. Never
        # retire a directory with unrelated files or links as generated output.
        def check_previous(folder):
            for entry in folder.iterdir():
                if entry.name.endswith(".env") or entry.name.startswith(".env.") or entry.is_symlink():
                    raise ValueError("Unexpected content in previous preview")
                if not (staged / entry.relative_to(live)).exists():
                    # dart2js may renumber or drop deferred parts between builds.
                    # Verify both the generated filename and its loader signature.
                    if (entry.parent == live and re.fullmatch(r"main\.dart\.js_\d+\.part\.js", entry.name)
                            and entry.is_file()):
                        with entry.open("rb") as part:
                            if part.readline(128).rstrip() == b'((a,b)=>{a[b]=a[b]||{}})(self,"$__dart_deferred_initializers__")':
                                continue
                    raise ValueError("Unexpected content in previous preview")
                if entry.is_dir():
                    check_previous(entry)
        check_previous(live)
        rename_swap = 0x00000002  # Darwin RENAME_SWAP
        if ctypes.CDLL(None, use_errno=True).renamex_np(os.fsencode(staged), os.fsencode(live), rename_swap):
            raise OSError(ctypes.get_errno(), "Could not exchange preview directories")


@lru_cache(maxsize=3)
def bundle(path, stamp):
    # Each completed preview can replace the files at the same served path.
    data = path.read_bytes()
    return hashlib.sha256(data).hexdigest(), gzip.compress(data, compresslevel=5, mtime=0)


def current_bundle(path):
    info = path.stat()
    return bundle(path, (info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns))


class PreviewHandler(SimpleHTTPRequestHandler):
    def log_request(self, code="-", size="-"):
        # Do not log preview URLs, which can include private query parameters.
        self.log_message("%s %s", self.command, code)

    def do_POST(self):
        safari_home_probe.record(self)

    def send_head(self):
        route, _, query = self.path.partition("?")
        if route.startswith(safari_home_probe.prefix):
            if self.headers.get("Host") not in safari_home_probe.hosts:
                return self.send_error(403)
            page = safari_home_probe.render(Path(self.directory), route)
            if page is None:
                return self.send_error(404)
            mime, body = page
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Frame-Options", "DENY")
            self.end_headers()
            return io.BytesIO(body)
        if route not in APP_BUNDLES:
            return super().send_head()

        self.vary_encoding = True
        accepted = self.headers.get("Accept-Encoding", "")
        if "Range" in self.headers or not any(
            re.fullmatch(r"gzip(?:\s*;\s*q\s*=\s*(?:1(?:\.0*)?|0\.\d*[1-9]\d*))?", token.strip(), re.I)
            for token in accepted.split(",")
        ):
            return super().send_head()

        path = Path(self.translate_path(self.path))
        try:
            digest, body = current_bundle(path)
        except OSError:
            return self.send_error(404)

        versioned = route == "/main.dart.js" and query == "v=" + digest[:16]
        tag = f'W/"{digest}-gzip"'
        unchanged = self.headers.get("If-None-Match") == tag
        self.send_response(304 if unchanged else 200)
        self.send_header("ETag", tag)
        self.send_header("Cache-Control", "private, max-age=31536000, immutable" if versioned else "no-cache")
        if unchanged:
            self.end_headers()
            return None

        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        return io.BytesIO(body)

    def end_headers(self):
        # Match Firebase Hosting for the entry documents, including iframe
        # navigations. A 304 can still reuse the body and all cached media.
        if self.path.partition("?")[0] in ("/creator-landing.html", "/promotion.html", "/embed.html"):
            self.send_header("Cache-Control", "no-cache")
        if getattr(self, "vary_encoding", False):
            self.send_header("Vary", "Accept-Encoding")
        super().end_headers()


if __name__ == "__main__":
    if sys.argv[1:2] == ["--build"]:
        build_preview(sys.argv[2:])
        sys.exit(0)
    preview = ROOT / "build" / "web-preview"
    handler = partial(PreviewHandler, directory=str(preview))
    with ThreadingHTTPServer(("127.0.0.1", 8080), handler) as server:
        for route in APP_BUNDLES:
            path = preview / route[1:]
            if path.is_file():
                current_bundle(path)
        server.serve_forever()
