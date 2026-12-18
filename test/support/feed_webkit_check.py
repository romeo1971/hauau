"""Exercise the local guest feed in a fresh WebKit context. No account or writes."""

import argparse
import base64
import json
import os
import subprocess
import time
from collections import Counter
from pathlib import Path
from urllib.parse import unquote_plus

from playwright.sync_api import Error as PlaywrightError, sync_playwright


def check_swipes(page, width, counts):
    page.goto("http://127.0.0.1:8080/#/explore", wait_until="domcontentloaded")
    assert page.evaluate("""() => JSON.parse(document.getElementById('hauau-firebase-release')
        .textContent).options.projectId === 'hauau-dev'"""), "Expected the local dev preview"
    page.mouse.move(width // 2, 412)
    clip = {"x": width // 2 - 110, "y": 322, "width": 220, "height": 180}
    state = """() => {
        const players = [...document.querySelectorAll('video')].filter(v => !v.paused);
        const v = players[0], b = v?.getBoundingClientRect();
        if (players.length !== 1 || !document.querySelector('flutter-view') ||
            document.getElementById('home-start') || !v.dataset.avatar || !v.dataset.source ||
            v.readyState < 2 || v.seeking || v.error || !v.videoWidth ||
            getComputedStyle(v).visibility !== 'visible' || Math.abs(b.top) > 1 ||
            b.left > innerWidth/2 || b.right < innerWidth/2 || b.bottom <= innerHeight/2) return null;
        return [v.dataset.avatar, v.dataset.source, v.currentTime];
    }"""

    def transition(label, delta=0, previous=None, expected=None, hold=0.3):
        started = time.monotonic()
        if delta:
            page.mouse.wheel(0, delta)
        elif label == "reload":
            page.reload(wait_until="commit")
        frames, times, blocked = [], [], []
        first_paint = None
        reload_samples = {}
        paint_state = """() => {
            const blocked = !!window.hauauHeroMedia?.guestPaintBlocked?.();
            if (blocked && !window.guestReleaseProbe) {
                const probe = window.guestReleaseProbe = {released: null};
                const observer = new MutationObserver(() => {
                    if (window.hauauHeroMedia?.guestPaintBlocked?.()) return;
                    probe.released = performance.now();
                    observer.disconnect();
                });
                observer.observe(document.head, {childList:true});
            }
            return [performance.now(), blocked,
                performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
                window.guestReleaseProbe?.released ?? null];
        }"""
        candidate = None
        settled = False
        def capture():
            image = page.screenshot(clip=clip, scale="css", type="jpeg", quality=90)
            times.append(round(1000 * (time.monotonic() - started)))
            frames.append(base64.b64encode(image).decode("ascii"))

        while time.monotonic() - started < (30 if label == "start" else 10):
            if label != "start":
                if label == "reload" and first_paint is None:
                    before = page.evaluate(paint_state)
                capture()
            # A WebKit snapshot can read the new backing store even while
            # rendering is blocked. Report these pixels separately. Never
            # excuse a blank after first paint or after release of the gate.
            if label == "reload" and first_paint is None:
                after = page.evaluate(paint_state)
                _, gate, first_paint, _ = after
                reload_samples[times[-1]] = (before, after)
                if gate and first_paint is None:
                    blocked.append(times[-1])
                elif before[1] and not gate:
                    # Check the first unblocked pixels immediately as well.
                    # Both samples still count towards the blank frame check.
                    capture()
            sample = page.evaluate(state)
            now = time.monotonic()
            if not sample or (previous and sample[0] == previous[0]):
                candidate = None
            elif candidate != sample[:2]:
                candidate = sample[:2]
                since, position, first = now, sample[2], len(frames)
            elif now - since >= hold and abs(sample[2] - position) > 0.05:
                settled = True
                break
            page.wait_for_timeout(20 if frames else 60)
        if frames:
            # Only pass pixels via stdin. Keep the existing sharp dependency
            # outside the guest page and return numerical measurements only.
            measurements = subprocess.run(["node", "-e", """
                const sharp = require(require.resolve('sharp',{paths:['./functions']}));
                (async () => {
                  let previous;
                  const results = [];
                  for (const data of JSON.parse(require('fs').readFileSync(0,'utf8'))) {
                    const pixels = await sharp(Buffer.from(data,'base64')).resize(64,48,{fit:'fill'})
                        .greyscale().raw().toBuffer();
                    let edges = 0, motion = 0;
                    for (let i=1;i<pixels.length;i++) {
                      if (i%64 && Math.abs(pixels[i]-pixels[i-1])>6) edges++;
                      if (previous && Math.abs(pixels[i]-previous[i])>8) motion++;
                    }
                    results.push([edges,motion]);
                    previous = pixels;
                  }
                  process.stdout.write(JSON.stringify(results));
                })();
            """], input=json.dumps(frames), text=True, capture_output=True, check=True,
                cwd=Path(__file__).resolve().parents[2])
            samples = json.loads(measurements.stdout)
            flat = [ms for ms, (edges, _) in zip(times, samples) if edges < 12]
            before_paint = [ms for ms in flat if ms in blocked]
            blank = [ms for ms in flat if ms not in blocked]
            if label == "reload" and blank:
                # Do not silently discount a snapshot that straddles the release.
                print("blank [document_ms, blocked, content_paint_ms, release_ms] before/after",
                      [(ms, reload_samples.get(ms)) for ms in blank[:8]], flush=True)
            moves = sum(motion >= 20 for _, motion in samples[first:]) if settled else 0
            print(label, "frames", len(times), "first_ms", times[0], "max_gap_ms",
                  max(b-a for a, b in zip([0] + times, times)), "blank_ms", blank[:8],
                  "blocked_blank_count", len(before_paint), "blocked_last_ms", before_paint[-1:],
                  "content_paint_ms", first_paint, "settled", settled,
                  "first_target_ms", times[first-1] if settled else None, "motion", moves, flush=True)
            counts["blank_frames"] += len(blank)
            counts["still_cards"] += int(not moves)
        if not settled:
            print(label, "attached,playing,ready", page.evaluate("""() => {
                const videos = [...document.querySelectorAll('video')];
                return [videos.length, videos.filter(v => !v.paused).length, videos.map(v => v.readyState)];
            }"""), flush=True)
        assert settled, "Expected exactly one moving video after the Flutter handoff"
        assert expected is None or candidate == expected, "Unexpected card or video"
        return candidate

    original = transition("start")
    neighbor = transition("down", 827, original, hold=2)
    transition("cancel", -9, expected=neighbor, hold=0.8)
    transition("back", -827, neighbor, original, hold=1)
    transition("down-again", 827, original, neighbor, hold=1)
    transition("reload", expected=neighbor)
    transition("reload", expected=neighbor)
    transition("after-reload", -827, neighbor, original, hold=1)
    transition("return", 827, original, neighbor, hold=1)
    assert counts["documents"] == 3 and not counts["crash"]
    print("guest avatarAccess requests", counts["avatar_access"],
          "public social", counts["social"], "non-social", counts["other_access"], flush=True)
    assert not counts["other_access"], "Unexpected avatarAccess action in guest feed"
    assert not counts["blank_frames"], "Empty guest frame"
    assert not counts["still_cards"], "No visible movement on a settled card"


def check_feed(webkit, seconds, width, interval, screenshots, reload_every, control,
               expect_videos, dpr, max_reloads, swipe_check=False):
    if swipe_check:
        # Page screenshots otherwise wait for all fonts, missing the reload.
        os.environ["PW_TEST_SCREENSHOT_NO_FONTS_READY"] = "1"
    with sync_playwright() as driver, driver.webkit.launch(executable_path=webkit) as browser:
        page = browser.new_page(viewport={"width": width, "height": 824},
                                device_scale_factor=dpr,
                                service_workers="block" if control and control != "legal" else "allow")
        counts = Counter()
        cards = set()

        def console(message):
            text = message.text.lower()
            if "listen/channel" in text and message.type == "error":
                counts["listen_errors"] += 1
            elif "webkitblobresource" in text or "source map" in text:
                counts["resource_errors"] += 1
            elif message.type == "error":
                counts["other_errors"] += 1

        def page_error(error):
            counts["page_errors"] += 1
            text = str(error).lower()
            for kind in ("listen/channel", "access control", "source map", "load failed",
                         "abort", "cancel", "network", "blob", "cors", "invalidstate"):
                if kind in text:
                    counts[kind] += 1

        def request(req):
            if req.is_navigation_request() and req.frame == page.main_frame:
                counts["documents"] += 1
            if req.resource_type == "media":
                counts["media_requests"] += 1
            if "avatarAccess" in req.url:
                counts["avatar_access"] += 1
                if swipe_check and req.method == "POST":
                    action = req.post_data_json.get("data", {}).get("action")
                    counts["social" if action == "social" else "other_access"] += 1
            if "/Listen/channel" in req.url:
                counts["channel_requests"] += 1
                if req.method == "GET" and "RID=rpc" in req.url:
                    counts["listen_streams"] += 1
                if "TYPE=terminate" in req.url:
                    counts["listen_close"] += 1
                # Count outgoing operations only. Never print target paths or account data.
                body = unquote_plus(req.post_data or "")
                for operation in ("addTarget", "removeTarget"):
                    if operation in body:
                        counts[operation] += body.count(operation)

        def failed(req):
            if "/Listen/channel" in req.url and "RID=rpc" in req.url:
                counts["stream_cancelled" if req.failure == "cancelled" else "stream_failed"] += 1

        page.on("console", console)
        page.on("request", request)
        page.on("requestfailed", failed)
        page.on("crash", lambda _: counts.update(["crash"]))
        page.on("pageerror", page_error)
        if swipe_check:
            assert not control and not screenshots, "Swipe check uses only live, in-memory samples"
            try:
                return check_swipes(page, width, counts)
            except PlaywrightError as error:
                raise RuntimeError("WebKit swipe failed: " + type(error).__name__) from None
        route = {"legal": "legal-privacy", "landing": ""}.get(control, "explore")
        if control == "shell":
            page.route("**/flutter_bootstrap.js*", lambda req: req.abort())
        if control == "no-bridge":
            page.route("**/guest-discovery-start.js*", lambda req: req.abort())
        if control == "offline-listen":
            page.route("**/google.firestore.v1.Firestore/Listen/**", lambda req: req.abort())
        if control in ("offline-media", "no-artwork"):
            def no_media(request):
                url = request.request.url.lower()
                if request.request.resource_type == "media" or ".mp4" in url or (
                    control == "no-artwork" and (request.request.resource_type == "image"
                    or "firebasestorage.googleapis.com" in url
                    or any(ext in url for ext in (".webp", ".png", ".jpg", ".jpeg")))):
                    counts["media_blocked"] += 1
                    request.abort()
                else:
                    request.continue_()
            page.route("**/*", no_media)
        page.goto("http://localhost:8080/#/" + route, wait_until="domcontentloaded")
        loader = page.locator('script[src*="flutter_bootstrap.js"]').get_attribute("src")
        print("WebKit", browser.version, "loader", loader, "width", width, "DPR", dpr, flush=True)
        if control:
            print("Isolated comparison only:", control, flush=True)
            for attempt in range(7):
                if attempt:
                    page.reload(wait_until="domcontentloaded")
                page.wait_for_timeout(6000)
                print("documents", attempt + 1, "views", page.locator("flutter-view").count(),
                      "videos", page.locator("video").count(), dict(counts), flush=True)
            return
        page.locator("video[data-avatar]").first.wait_for(state="attached", timeout=30000)
        page.mouse.move(width // 2, 330)
        started = time.monotonic()
        step = 0
        last = None
        reloads = 0
        while True:
            elapsed = time.monotonic() - started
            current = page.locator("video").evaluate_all("""videos => {
                const center = videos.filter(v => {
                  const b = v.getBoundingClientRect();
                  return b.left <= innerWidth/2 && b.right >= innerWidth/2 &&
                    b.top < 330 && b.bottom > 330;
                });
                const visible = center.find(v => !v.paused);
                const stopped = center[0] || videos[0];
                return [videos.length, videos.filter(v => !v.paused).length,
                    visible?.dataset.avatar || visible?.currentSrc, visible?.readyState, visible?.currentTime,
                    !stopped ? "detached" : !center.length ? "outside" :
                      stopped.error ? "error_" + stopped.error.code :
                      stopped.paused ? "paused_" + stopped.readyState : "loading_" + stopped.readyState];
            }""")
            total, playing, card, ready, position, reason = current
            if card:
                cards.add(card)
                if last and card != last[0]:
                    counts["changes"] += 1
                if last and (card, position) == last:
                    counts["stalled"] += 1
                last = (card, position)
            if not card or ready < 2:
                counts["no_playing_video"] += 1
                counts[reason] += 1
                if last:
                    counts["gaps_after_start"] += 1
            if playing > 1:
                counts["simultaneous"] += 1
            if screenshots and (step < 15 or not card and counts["no_playing_video"] < 20):
                page.screenshot(path=screenshots / f"step-{step}.jpg", scale="css", quality=55)
            if step % 5 == 0 or elapsed >= seconds:
                print(round(elapsed, 1), "s", len(cards), "cards", total, "attached",
                      playing, "playing", dict(counts), flush=True)
            if elapsed >= seconds:
                break
            if (reload_every and (max_reloads is None or reloads < max_reloads)
                    and elapsed >= (reloads + 1) * reload_every):
                reloads += 1
                page.reload(wait_until="domcontentloaded")
            elif interval:
                page.mouse.wheel(0, 620 if step % 4 < 2 else -620)
            step += 1
            page.wait_for_timeout(1000 * (interval or 2))
        assert counts["documents"] == reloads + 1 and not counts["crash"]
        assert cards and (not interval or counts["changes"])
        if expect_videos:
            assert not counts["gaps_after_start"], "Expected continuous video after startup"
        assert not any(counts[key] for key in ("listen_errors", "resource_errors", "page_errors",
                                                "simultaneous", "stalled", "other_errors"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--webkit", help="Path to an existing Playwright WebKit executable")
    parser.add_argument("--swipe-check", action="store_true", help="Check guest card transitions and reload in memory")
    parser.add_argument("--seconds", type=int, default=300)
    parser.add_argument("--width", type=int, default=912)
    parser.add_argument("--dpr", type=int, choices=[1, 2], default=1, help="Device pixels per CSS pixel")
    parser.add_argument("--expect-videos", action="store_true",
                        help="Require a playing video at every sample after start on a video-only route")
    parser.add_argument("--interval", type=float, default=2, help="Seconds per swipe, 0 for idle control")
    parser.add_argument("--screenshots", type=Path, help="Optional directory for the first 15 public frames")
    parser.add_argument("--reload-every", type=int, default=0, help="Seconds between explicit reloads")
    parser.add_argument("--max-reloads", type=int, help="Stop reloading and observe the last page until timeout")
    parser.add_argument("--control", choices=["legal", "landing", "shell", "network", "offline-listen",
                                              "offline-media", "no-artwork", "no-bridge"],
                        help="Isolate reloads without feed, Flutter, service worker or page Listen requests")
    check_feed(**vars(parser.parse_args()))
