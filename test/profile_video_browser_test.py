"""Exercise the shipped browser encoder with a cut between H.264 keyframes."""
import base64
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from urllib.parse import unquote, urlparse

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright = None

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(sync_playwright and shutil.which("ffmpeg") and shutil.which("ffprobe"),
                     "requires Playwright, Chrome, ffmpeg and ffprobe")
class BrowserClipTest(unittest.TestCase):
    def test_non_keyframe_clip_keeps_picture_sound_and_duration(self):
        config = json.loads((ROOT / ".dart_tool/package_config.json").read_text())
        package = next(p for p in config["packages"] if p["name"] == "video_trimmer")
        location = (ROOT / ".dart_tool" / unquote(urlparse(package["rootUri"]).path))
        source = (location / "lib/src/web/mediabunny_source.dart").read_text()
        module = source.split("mediabunnySource = r'''", 1)[1].rsplit("'''", 1)[0]
        with tempfile.TemporaryDirectory() as folder, sync_playwright() as playwright:
            video = Path(folder) / "input.mp4"
            subprocess.run([
                "ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i",
                "color=c=red:s=160x96:r=25:d=2", "-f", "lavfi", "-i",
                "color=c=blue:s=160x96:r=25:d=2", "-f", "lavfi", "-i",
                "sine=duration=4:sample_rate=48000", "-filter_complex",
                "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-map",
                "2:a", "-c:v", "libx264", "-g", "100", "-sc_threshold", "0",
                "-c:a", "aac", str(video),
            ], check=True)
            browser = playwright.chromium.launch(channel="chrome")
            page = browser.new_page()
            def fixture(route):
                path = urlparse(route.request.url).path
                if path == "/":
                    route.fulfill(content_type="text/html", body="<title>Clip</title>")
                elif path == "/profile-video-cut.js":
                    route.fulfill(path=ROOT / "web/profile-video-cut.js", content_type="text/javascript")
                elif path == "/input.mp4":
                    route.fulfill(path=video, content_type="video/mp4")
                else:
                    route.abort()
            page.route("**/*", fixture)
            page.goto("http://localhost/")
            data = page.evaluate("""async source => {
              const {cutProfileVideo} = await import('/profile-video-cut.js');
              const bytes = await cutProfileVideo(source, '/input.mp4', 1280, 3280, () => {});
              const blob = new Blob([bytes]);
              return new Promise(resolve => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result.split(',')[1]);
                reader.readAsDataURL(blob);
              });
            }""", module)
            browser.close()
            clip = Path(folder) / "cut.mp4"
            clip.write_bytes(base64.b64decode(data))
            result = subprocess.check_output([
                "ffprobe", "-v", "error", "-show_streams", "-of", "json", str(clip),
            ])
            streams = {s["codec_type"]: s for s in json.loads(result)["streams"]}
            for kind in ("video", "audio"):
                self.assertAlmostEqual(float(streams[kind]["duration"]), 2, delta=.1)
            # The transition at source 2 s falls 720 ms into the selection.
            for timestamp, component in [("0.48", 0), ("0.96", 2)]:
                rgb = subprocess.check_output(["ffmpeg", "-loglevel", "error", "-ss",
                    timestamp, "-i", str(clip), "-frames:v", "1", "-vf",
                    "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
                self.assertGreater(rgb[component], 200)


if __name__ == "__main__":
    unittest.main()
