"""Check the local guide's playback navigation and closing during a replacement upload."""

import argparse
import base64
import io
import re
import wave
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


def check_guide(url, sdk_dir, video_sources=None):
    if urlsplit(url).hostname not in {"localhost", "127.0.0.1"}:
        raise ValueError("Loopback fixture URL required")
    output = io.BytesIO()
    with wave.open(output, "wb") as sound:
        sound.setparams((1, 1, 8000, 0, "NONE", ""))
        sound.writeframes(bytes([128]) * 8000 * 12)
    wav = output.getvalue()
    sample_requests = []

    def local_only(route):
        source = urlsplit(route.request.url)
        if source.hostname == "www.gstatic.com" and source.path.startswith("/firebasejs/"):
            sdk = sdk_dir / Path(source.path).name
            if sdk.is_file():
                return route.fulfill(path=sdk, content_type="application/javascript", headers={"Access-Control-Allow-Origin": "*"})
        if source.hostname not in {"localhost", "127.0.0.1"}:
            return route.abort()
        if source.path != "/guide-audio.wav":
            return route.continue_()
        sample_requests.append(route.request.method)
        headers = {"Accept-Ranges": "bytes"}
        span = route.request.headers.get("range")
        if span:
            start, stop = span.removeprefix("bytes=").split("-")
            first, last = int(start), int(stop) if stop else len(wav) - 1
            headers["Content-Range"] = f"bytes {first}-{last}/{len(wav)}"
            return route.fulfill(status=206, content_type="audio/wav", headers=headers, body=wav[first:last + 1])
        return route.fulfill(content_type="audio/wav", headers=headers, body=wav)

    with sync_playwright() as driver:
        with driver.chromium.launch(channel="chrome", args=["--disable-background-networking"]) as browser:
            context = browser.new_context(service_workers="block")
            context.route("**/*", local_only)
            page = context.new_page()
            # just_audio does not attach its media element to the visible DOM.
            page.add_init_script("""const play = HTMLMediaElement.prototype.play;
                HTMLMediaElement.prototype.play = function() {
                    if (this instanceof HTMLAudioElement) window.guidePlayer = this;
                    return play.apply(this, arguments);
                };""")
            page.goto(url)
            page.locator("flt-semantics-placeholder").evaluate("e => e.click()")
            if video_sources:
                check_video_cache(page, context, video_sources)
                return
            advance = page.get_by_role("button", name="Überspringen")
            play = page.get_by_role("button", name="Abspielen oder pausieren")
            advance.click()
            play.click()
            page.wait_for_function("window.guidePlayer?.currentTime >= 1.25")
            page.evaluate("window.firstGuidePlayer = window.guidePlayer")
            page.get_by_role("button", name="Zurück").click()
            page.wait_for_function("window.firstGuidePlayer.paused")
            paused = page.evaluate("window.firstGuidePlayer.currentTime")
            downloads = len(sample_requests)
            assert downloads > 0 and paused > 0
            advance.click()
            play.wait_for()
            assert page.evaluate("window.firstGuidePlayer.paused")
            assert abs(paused - page.evaluate("window.firstGuidePlayer.currentTime")) < 0.1
            page.get_by_text(f"00:{int(paused):02d} / 00:12", exact=True).wait_for()
            play.click()
            page.wait_for_function("t => window.guidePlayer.currentTime > t + 0.3", arg=paused)
            assert page.evaluate("window.firstGuidePlayer === window.guidePlayer")
            assert len(sample_requests) == downloads
            print(f"PASS voice sample paused at {paused:.2f} s, resumed on the same player, {downloads} media request(s) in total")
            check_close_during_upload(page, context)


def check_video_cache(page, context, sources):
    originals = {f"/guide-cache-{index}.mp4": path.read_bytes() for index, path in enumerate(sources)}
    first, second = originals
    requests = {first: [], second: []}
    fail_media = None

    def video(route):
        name = urlsplit(route.request.url).path
        data = originals[name]
        span = route.request.headers.get('range')
        requests[name].append((route.request.resource_type, span))
        if name == fail_media and route.request.resource_type == 'media':
            return route.abort('failed')
        headers = {'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store'}
        if span:
            start, stop = span.removeprefix('bytes=').split('-')
            a, b = int(start), min(int(stop), len(data)-1) if stop else len(data)-1
            headers['Content-Range'] = f'bytes {a}-{b}/{len(data)}'
            return route.fulfill(status=206, headers=headers, content_type='video/mp4', body=data[a:b+1])
        return route.fulfill(headers=headers, content_type='video/mp4', body=data)

    context.route('**/guide-cache-*.mp4', video)
    page.get_by_role('heading', name=re.compile(r'^[123]\/3')).wait_for()
    if page.get_by_role('heading', name=re.compile(r'^3\/3')).count():
        page.get_by_role('button', name='Zurück').click()
    page.evaluate("""async () => {
        const appUrl = performance.getEntriesByType('resource').find(e => e.name.endsWith('/firebase-app.js')).name;
        const module = name => import(new URL(name, appUrl).href);
        const [{getAuth}, fs] = await Promise.all([module('firebase-auth.js'), module('firebase-firestore-pipelines.js')]);
        const user = getAuth().currentUser;
        if (user?.email !== 'guide-audio@example.invalid' || fs.getFirestore().app.options.projectId !== 'demo-hauau-media') throw Error('Wrong fixture');
        const avatar = fs.doc(fs.getFirestore(), 'avatars', 'profile-' + user.uid);
        const before = (await fs.getDocFromServer(avatar)).data();
        window.selectTestVideo = path => {const url = new URL(path, location.href).href;
            return fs.updateDoc(avatar, {videoUrls:[url], 'training.heroVideoUrl':url});};
        window.restoreTestVideo = () => fs.updateDoc(avatar, {videoUrls:before.videoUrls, 'training.heroVideoUrl':before.training?.heroVideoUrl ?? fs.deleteField()});
        const revoke = URL.revokeObjectURL.bind(URL);
        window.releasedVideoUrls = [];
        URL.revokeObjectURL = url => {window.releasedVideoUrls.push(url); return revoke(url);};
    }""")
    ready = page.get_by_role('dialog').get_by_role('button', name='Abspielen oder pausieren')
    close = page.get_by_role('button', name='Close').last
    edit = page.get_by_role('button', name='Zuschneiden')

    def open_editor():
        edit.click()
        try:
            ready.wait_for(timeout=10000)
        except Exception as error:
            raise AssertionError(f'Clip editor failed to become ready: {page.locator("body").aria_snapshot()}\nRequests {requests}') from error
        return page.wait_for_function("""() => Array.from(document.querySelectorAll('video')).find(v => v.currentSrc.startsWith('blob:') && v.readyState >= 1)?.currentSrc""").json_value()

    try:
        page.evaluate('path => window.selectTestVideo(path)', first)
        original_blob = open_editor()
        assert requests[first].count(('xhr', None)) == 1, requests[first]
        close.click()
        ready.wait_for(state='detached')
        before = list(requests[first])
        assert open_editor() == original_blob
        assert requests[first] == before, requests[first]
        close.click()
        ready.wait_for(state='detached')
        page.evaluate('path => window.selectTestVideo(path)', second)
        page.wait_for_function('url => window.releasedVideoUrls.includes(url)', arg=original_blob)
        next_blob = open_editor()
        assert next_blob != original_blob
        assert requests[second].count(('xhr', None)) == 1, requests[second]
        close.click()
        ready.wait_for(state='detached')
        print(f'PASS repeated editor used identical blob with zero new requests; source change revoked it and loaded a new blob. A requests {requests[first]}, B requests {requests[second]}')

        page.evaluate('path => window.selectTestVideo(path)', first)
        page.wait_for_function('url => window.releasedVideoUrls.includes(url)', arg=next_blob)
        page.wait_for_function("""path => Array.from(document.querySelectorAll('video')).some(v => v.currentSrc.endsWith(path) && v.readyState >= 1)""", arg=first)
        baseline = requests[first].count(('xhr', None))
        fail_media = first
        page.get_by_role('button', name='Vorschaubild').click()
        poster_blob = page.wait_for_function("""() => Array.from(document.querySelectorAll('video')).find(v => v.currentSrc.startsWith('blob:') && v.readyState >= 1)?.currentSrc""").json_value()
        assert requests[first].count(('xhr', None)) == baseline + 1, requests[first]
        fail_media = None
        requests_after_poster = list(requests[first])
        dialog = page.get_by_role('dialog')
        dialog.get_by_role('button', name='', exact=True).first.click()
        dialog.wait_for(state='detached')
        assert open_editor() == poster_blob
        assert requests[first] == requests_after_poster, requests[first]
        close.click()
        ready.wait_for(state='detached')
        print('PASS poster fallback fetched the source once, then the clip editor reused the same blob with zero new requests')
    finally:
        page.evaluate('window.restoreTestVideo()')


def check_close_during_upload(page, context):
    back = page.get_by_role("button", name="Zurück")
    back.click()
    back.click()
    page.evaluate("""async () => {
        const appUrl = performance.getEntriesByType('resource').find(e => e.name.endsWith('/firebase-app.js')).name;
        const module = name => import(new URL(name, appUrl).href);
        const [{getAuth}, fs] = await Promise.all([module('firebase-auth.js'), module('firebase-firestore-pipelines.js')]);
        const user = getAuth().currentUser;
        const avatar = fs.doc(fs.getFirestore(), 'avatars', 'profile-' + user.uid);
        window.guidePhotoState = async () => {
            const data = (await fs.getDocFromServer(avatar)).data();
            const images = await fs.getDocsFromServer(fs.collection(avatar, 'images'));
            return {hero: data.avatarImageUrl || data.imageUrls[0], first: data.imageUrls[0],
                    pending: data.guidePhotoUploadId, files: images.docs.map(doc => doc.get('url'))};
        };
    }""")
    original = page.evaluate("window.guidePhotoState()")
    image = page.evaluate("""() => { const c = document.createElement('canvas');
        c.width=90; c.height=160; const ctx=c.getContext('2d'); ctx.fillStyle='#336699';
        ctx.fillRect(0,0,90,160); return c.toDataURL().split(',')[1]; }""")
    pending = []

    def hold_upload(route):
        if route.request.method == 'POST' and not pending:
            pending.append(route)
        else:
            route.continue_()

    context.route("http://127.0.0.1:19192/**", hold_upload)
    # The existing-photo upload control is icon-only in Flutter's semantics tree.
    with page.expect_file_chooser() as chooser:
        page.get_by_role("button", name="", exact=True).click()
    chooser.value.set_files({"name": "guide-replacement.png", "mimeType": "image/png", "buffer": base64.b64decode(image)})
    with page.expect_request(lambda req: urlsplit(req.url).port == 19192 and req.method == 'POST'):
        page.get_by_role("button", name="Zuschneiden").last.click()
    page.get_by_role("button", name=re.compile("Close|Schließen")).click()
    page.get_by_role("heading", name="1/3 · Profilfoto").wait_for(state="detached")
    assert len(pending) == 1 and page.evaluate("window.guidePhotoState()")["pending"]
    pending[0].continue_()
    page.wait_for_function("""async previous => {
        const state = await window.guidePhotoState();
        return !state.pending && state.hero !== previous && state.first === state.hero && state.files.includes(state.hero);
    }""", arg=original["hero"])
    print("PASS confirmed replacement photo selected in the avatar and stored in its image document after closing the guide during upload")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url", help="Loopback fixture URL with ?audioGuide")
    parser.add_argument("sdk_dir", type=Path, help="Local Firebase Web SDK directory")
    parser.add_argument("--video-sources", nargs=2, type=Path, metavar=("FIRST", "SECOND"), help="Test editor reuse and invalidation with two local MP4 fixtures")
    args = parser.parse_args()
    check_guide(args.url, args.sdk_dir, args.video_sources)
