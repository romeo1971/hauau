"""Open the avatar photo editor and reload a chat in the loopback media fixture."""
import argparse
import functools
import http.server
import threading
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def check(web, sdk):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(web))
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as driver:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        origin = f"http://127.0.0.1:{server.server_port}"
        browser = driver.chromium.launch(channel="chrome", args=["--disable-background-networking"])
        context = browser.new_context(viewport={"width": 390, "height": 844}, locale="de-DE", service_workers="block")
        events = []
        messages = []

        def intercept(route):
            url = urlsplit(route.request.url)
            if url.hostname == "www.gstatic.com" and url.path.startswith("/firebasejs/"):
                file = sdk / Path(url.path).name
                if file.is_file():
                    return route.fulfill(path=file, content_type="application/javascript",
                                         headers={"Access-Control-Allow-Origin": "*"})
            if url.hostname != "127.0.0.1":
                return route.abort()
            if url.port != 18111:
                return route.continue_()
            headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "*",
                       "Access-Control-Allow-Methods": "POST, OPTIONS"}
            if route.request.method == "OPTIONS":
                return route.fulfill(status=204, headers=headers)
            if url.path.endswith("/avatarChat"):
                messages.append(route.request.post_data_json["message"])
                result = {"answer": "Tennis spielt man mit einem Schläger."}
            elif url.path.endswith("/chatAdPlacement"):
                action = route.request.post_data_json["data"]["action"]
                events.append(action)
                result = {"result": {"creative": {"headline": "Testanzeige Tennis", "description": "Test",
                          "cta": "Öffnen", "clickUrl": "https://example.invalid/"}, "ticket": "fixture"}
                          if action == "reserve" else {}}
            else:
                result = {"result": {}}
            return route.fulfill(json=result, headers=headers)

        context.route("**/*", intercept)
        page = context.new_page()
        page.set_default_timeout(20000)

        def semantics():
            page.locator("flt-semantics-placeholder").first.evaluate("el => el.click()")
            page.add_style_tag(content=".firebase-emulator-warning {pointer-events: none}")

        def focus(field):
            field.click()
            # Flutter replaces the accessibility proxy with its editing surface.
            page.wait_for_timeout(250)

        def reveal(field, viewport):
            # Flutter exposes controls outside its nested scroll viewport.
            # Scroll its real form before clicking the accessibility proxy.
            bounds = viewport.bounding_box()
            target = field.bounding_box()
            y = target["y"] + target["height"] / 2
            center = bounds["y"] + bounds["height"] / 2
            if abs(y - center) > (bounds["height"] - target["height"]) / 2:
                page.mouse.move(bounds["x"] + bounds["width"] / 2, center)
                page.mouse.wheel(0, round(y - center))
            expect(field).to_be_in_viewport(ratio=0.8)

        page.goto(origin + "/?guide")
        semantics()
        info = page.get_by_role("button", name="Avatar Infos", exact=True)
        bio = page.get_by_role("textbox", name="Über diesen Avatar")
        sport = page.get_by_role("textbox", name="Lieblingssportart")
        info.click()
        focus(bio)
        page.keyboard.type("Eine Fotografin aus Berlin.", delay=20)
        focus(sport)
        page.keyboard.type("Rudern", delay=30)
        page.get_by_label("DIY", exact=True).or_(page.get_by_text("DIY", exact=True)).first.click()
        info.click()
        expect(bio).to_be_hidden()
        info.click()
        save = page.get_by_role("button", name="Speichern", exact=True)
        expect(save).to_be_enabled()
        save.click()
        avatar = page.evaluate("""async () => {
            const app = performance.getEntriesByType('resource').find(r => r.name.endsWith('/firebase-app.js')).name;
            const {getAuth} = await import(new URL('firebase-auth.js',app));
            const fs = await import(new URL('firebase-firestore-pipelines.js',app));
            const uid = getAuth().currentUser.uid, id = 'profile-' + uid, db = fs.getFirestore();
            if (db.app.options.projectId !== 'demo-hauau-media') throw Error('Wrong fixture');
            const ref = fs.doc(db,'avatars',id);
            await fs.waitForPendingWrites(db);
            const saved = await fs.getDocFromServer(ref);
            if (saved.get('shortBio') !== 'Eine Fotografin aus Berlin.') throw Error('Missing short bio');
            let denied = false;
            try { await fs.updateDoc(ref,{shortBio:'x'.repeat(2501)}); }
            catch (err) { if (err.code !== 'permission-denied') throw err; denied = true; }
            if (!denied) throw Error('Oversized bio accepted');
            const before = saved.get('chatAdTopics');
            if (before?.sport !== 'Rudern' || !before.favorites?.includes('DIY')) {
                throw Error('Wrong fixture topics: '+JSON.stringify(before));
            }
            const photo = new URL('/icons/Icon-192.png',location.href).href;
            await fs.updateDoc(ref,{avatarImageUrl:photo,imageUrls:[photo]});
            await fs.setDoc(fs.doc(db,'avatarUserChats',uid+'_'+id,'messages','history'),{
                message_id:'history', sender:'user',content:'Gespeicherter Chatbeitrag', timestamp:1, avatar_id:id,user_id:uid});
            return id;
        }""")
        info.click()
        expect(bio).to_be_hidden()
        page.get_by_role("button", name="Zuschneiden").click()
        crop = page.get_by_role("dialog")
        expect(crop.get_by_role("button", name="Avatar Infos", exact=True)).to_be_visible()
        crop.get_by_role("button", name="Avatar Infos", exact=True).click()
        form = crop.get_by_role("group").filter(has=page.get_by_role("textbox", name="Lieblingssportart")).last
        crop_bio = crop.get_by_role("textbox", name="Über diesen Avatar")
        crop_sport = crop.get_by_role("textbox", name="Lieblingssportart")
        crop_save = crop.get_by_role("button", name="Speichern", exact=True)
        reveal(crop_bio, form)
        focus(crop_bio)
        expect(crop_bio).to_be_focused()
        page.keyboard.press("End")
        page.keyboard.type(" Analog.", delay=30)
        reveal(crop_sport, form)
        focus(crop_sport)
        expect(crop_sport).to_be_focused()
        page.keyboard.press("End")
        page.keyboard.type("-neu", delay=30)
        reveal(crop_save, form)
        crop_save.click()
        expect(crop_save).to_be_disabled()
        after_edit = page.evaluate("""async id => {
            const app = performance.getEntriesByType('resource').find(r => r.name.endsWith('/firebase-app.js')).name;
            const fs = await import(new URL('firebase-firestore-pipelines.js',app));
            const db = fs.getFirestore();
            await fs.waitForPendingWrites(db);
            const saved = await fs.getDocFromServer(fs.doc(db,'avatars',id));
            return [saved.get('shortBio'), saved.get('chatAdTopics.sport'), saved.get('chatAdTopics.favorites')];
        }""", avatar)
        assert after_edit == ["Eine Fotografin aus Berlin. Analog.", "Rudern-neu", ["DIY"]], after_edit
        page.goto(origin + "/?profile")
        semantics()
        expect(info).to_be_visible()
        greeting = page.get_by_role("button", name="Begrüßungstext", exact=True)
        expect(greeting).to_be_visible()
        assert info.bounding_box()["y"] < greeting.bounding_box()["y"]
        page.goto(origin + "/?chat#/avatar-chat?avatarId=" + avatar)
        semantics()
        history = page.get_by_role("group").filter(has_text="Gespeicherter Chatbeitrag")
        expect(history).to_be_visible()
        page.reload()
        semantics()
        expect(history).to_be_visible()
        message = page.get_by_role("textbox").first
        focus(message)
        page.keyboard.type("Ten", delay=30)
        page.get_by_role("button", name="Aktualisieren").click()
        focus(message)
        page.keyboard.press("End")
        page.keyboard.type("nis", delay=30)
        page.keyboard.press("Enter")
        expect(page.get_by_text("Testanzeige Tennis")).to_be_visible(timeout=15000)
        assert messages == ["Tennis"], messages
        page.wait_for_timeout(150)
        assert events == ["reserve", "displayed"], events
        browser.close()
        print("PASS retained the profile draft, saved bio and topics together, reopened them in the crop, "
              "verified the profile section order, restored the chat and displayed one fixture ad.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("web", type=Path)
    parser.add_argument("sdk", type=Path)
    args = parser.parse_args()
    check(args.web, args.sdk)
