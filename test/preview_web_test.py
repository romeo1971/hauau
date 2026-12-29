"""Exercise the same HTTP handler used by preview:web on an isolated port."""
import gzip
import hashlib
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import sys
import tempfile
from pathlib import Path
import threading
import unittest
from unittest.mock import patch

from scripts.preview_web import ROOT, PreviewHandler, build_preview, bundle, current_bundle


@unittest.skipUnless(sys.platform == "darwin", "macOS directory exchange")
class PreviewPublishTest(unittest.TestCase):
    def test_only_complete_preview_replaces_the_served_directory(self):
        tmp = tempfile.TemporaryDirectory(dir=ROOT, prefix=".preview-test-")
        self.addCleanup(tmp.cleanup)
        self.addCleanup(bundle.cache_clear)
        root = Path(tmp.name)
        live = root / "build/web-preview"
        script = live / "main.dart.js"
        args = ["-t", "lib/main.dart"]

        def release(command, cwd, check):
            self.assertEqual((command[:2], command[3:], cwd, check),
                             (["sh", "scripts/build_web_release.sh"], args, root, True))
            staged = root / command[2]
            self.assertEqual(staged.parent, live.parent)
            self.assertNotEqual(staged, live)
            (staged / "index.html").write_text("unfinished")
            if live.exists():
                self.assertEqual(gzip.decompress(current_bundle(script)[1]), b"first")
            if version == "failed":
                raise RuntimeError("interrupted")
            if version == "incomplete":
                return
            for name in ("flutter_bootstrap.js", "main.dart.js", "guest-discovery-start.js", "flutter_service_worker.js"):
                (staged / name).write_bytes(version.encode())
            (staged / "index.html").write_text(
                'id="hauau-firebase-release" "projectId":"hauau-dev" flutter_bootstrap.js?v=1')

        with patch("scripts.preview_web.ROOT", root), patch("subprocess.run", release):
            version = "first"
            build_preview(args)
            for version, error in (("failed", RuntimeError), ("incomplete", ValueError)):
                with self.assertRaises(error):
                    build_preview(args)
                self.assertEqual(script.read_bytes(), b"first")
            version = "second"
            note = live / "foreign.txt"
            note.write_text("untouched")
            with self.assertRaisesRegex(ValueError, "Unexpected content"):
                build_preview(args)
            self.assertEqual(note.read_text(), "untouched")
            note.unlink()
            old_part = live / "main.dart.js_23.part.js"
            old_part.write_text("unrelated")
            with self.assertRaisesRegex(ValueError, "Unexpected content"):
                build_preview(args)
            self.assertEqual(old_part.read_text(), "unrelated")
            old_part.write_text('((a,b)=>{a[b]=a[b]||{}})(self,"$__dart_deferred_initializers__")\n')
            with patch("ctypes.CDLL") as libc:
                libc.return_value.renamex_np.return_value = -1
                with self.assertRaisesRegex(OSError, "exchange"):
                    build_preview(args)
            with script.open("rb") as in_flight:
                build_preview(args)
                self.assertEqual(in_flight.read(), b"first")
            self.assertEqual(gzip.decompress(current_bundle(script)[1]), b"second")
            self.assertFalse(old_part.exists())
            self.assertEqual(list(live.parent.iterdir()), [live])


class PreviewTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(bundle.cache_clear)
        self.root = Path(tmp.name)
        server = ThreadingHTTPServer(("127.0.0.1", 0), lambda *args: PreviewHandler(*args, directory=tmp.name))
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02})
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.port = server.server_port

    def request(self, path, encoding="gzip, deflate, br", method="GET", **headers):
        connection = HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            connection.request(method, path, headers={"Accept-Encoding": encoding, **headers})
            response = connection.getresponse()
            return response.status, response.headers, response.read()
        finally:
            connection.close()

    def test_landing_entry_revalidates_even_inside_the_editor(self):
        for page in ("creator-landing.html", "promotion.html"):
            (self.root / page).write_text("current")
            path = "/" + page + "?page=test"
            status, headers, body = self.request(path)
            self.assertEqual((status, body), (200, b"current"))
            self.assertEqual(headers["Cache-Control"], "no-cache")
            status, headers, body = self.request(path, **{"If-Modified-Since": headers["Last-Modified"]})
            self.assertEqual((status, body), (304, b""))
            self.assertEqual(headers["Cache-Control"], "no-cache")

    def test_hash_and_rebuild(self):
        data = b"console.log('test');" * 1000
        script = self.root / "main.dart.js"
        script.write_bytes(data)
        path = "/main.dart.js?v=" + hashlib.sha256(data).hexdigest()[:16]
        status, headers, body = self.request(path)
        self.assertEqual(status, 200)
        self.assertEqual(gzip.decompress(body), data)
        self.assertIn("immutable", headers["Cache-Control"])
        self.assertEqual(headers["Vary"], "Accept-Encoding")
        conditional = {"If-None-Match": headers["ETag"]}
        self.assertEqual(self.request(path, **conditional)[::2], (304, b""))
        script.write_bytes(data.upper())
        status, headers, body = self.request(path, **conditional)
        self.assertEqual(status, 200)
        self.assertEqual(gzip.decompress(body), data.upper())
        self.assertEqual(headers["Cache-Control"], "no-cache")

    def test_wasm_revalidates_and_media_is_untouched(self):
        (self.root / "canvaskit").mkdir()
        path = "/canvaskit/canvaskit.wasm"
        data = bytes(range(256)) * 100
        (self.root / path[1:]).write_bytes(data)
        status, headers, body = self.request(path, method="HEAD")
        self.assertEqual((status, body), (200, b""))
        self.assertEqual(headers["Content-Type"], "application/wasm")
        self.assertEqual(headers["Cache-Control"], "no-cache")
        self.assertEqual(int(headers["Content-Length"]), len(self.request(path)[2]))
        self.assertEqual(self.request(path, **{"If-None-Match": headers["ETag"]})[0], 304)
        self.assertEqual(self.request(path, "gzip;q=0, identity")[2], data)
        for other in ("clip.mp4", "index.html", "guest-discovery-worker.js"):
            (self.root / other).write_bytes(data)
            self.assertEqual(self.request("/" + other)[2], data)
