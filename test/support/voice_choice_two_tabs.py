"""Run against the loopback profile_media_emulator_app fixture and its emulators."""
import json
import re
import unittest
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = "http://127.0.0.1:18162/check.html"
DATABASE = "http://127.0.0.1:18102/v1/projects/demo-hauau-media/databases/(default)/documents"


def emulator(url, data=None):
    request = Request(url, data=None if data is None else json.dumps(data).encode(),
                      headers={"Content-Type": "application/json", "Authorization": "Bearer owner"})
    with urlopen(request, timeout=5) as response:
        return json.load(response)


def confirmed(page, read):
    for _ in range(140):
        value = read()
        if value:
            return value
        page.wait_for_timeout(150)
    raise AssertionError("Expected server state was not confirmed")


def local_only(route):
    url = urlparse(route.request.url)
    if url.hostname in {"127.0.0.1", "localhost"}:
        return route.continue_()
    cached = ROOT / ".dart_tool/price-warm-acceptance/web"
    if url.hostname == "www.gstatic.com" and url.path.startswith("/firebasejs/"):
        path = cached / "sdk" / Path(url.path).name
        if path.is_file():
            return route.fulfill(path=path, content_type="text/javascript",
                                 headers={"Access-Control-Allow-Origin": "*"})
    if url.hostname == "fonts.gstatic.com":
        path = cached / "cached-fonts" / url.path.lstrip("/")
        if path.is_file():
            return route.fulfill(path=path, headers={"Access-Control-Allow-Origin": "*"})
    return route.abort()


def open_screen(context, query):
    page = context.new_page()
    page.set_default_timeout(15000)
    page.goto(FIXTURE + query)
    page.locator("flt-semantics-placeholder").evaluate("(element) => element.click()")
    return page


class TwoTabVoiceTest(unittest.TestCase):
    def test_voice_choice_preserves_the_other_tabs_crop(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(channel="chrome")
            context = browser.new_context(viewport={"width": 760, "height": 1450})
            context.route("**/*", local_only)
            guide = open_screen(context, "?guide")
            heading = guide.get_by_role("heading", name=re.compile(r"[123]/3"))
            heading.wait_for()
            while "Profilfoto" not in heading.inner_text():
                guide.get_by_role("button", name="Zurück").click()
            auth = emulator("http://127.0.0.1:19102/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-media",
                            {"email": "profile-media@example.invalid", "password": "local-emulator-fixture",
                             "returnSecureToken": True})
            doc = DATABASE + "/avatars/profile-" + auth["localId"]
            def fields():
                return emulator(doc)["fields"]
            def hero():
                return fields().get("avatarImageUrl", {}).get("stringValue")
            def upload_crop():
                previous = hero()
                with guide.expect_file_chooser() as picker:
                    guide.get_by_role("button", name="Datei hochladen").click()
                picker.value.set_files(ROOT / "assets/logo/logo_hauau.png")
                guide.get_by_role("button", name="Zuschneiden", exact=True).last.click()
                return confirmed(guide, lambda: (new if (new := hero()) != previous else None))
            if not hero():
                upload_crop()
            previous_photo = hero()
            stale = open_screen(context, "?voiceTab")
            title = stale.get_by_text("Stimmwahl", exact=True)
            title.scroll_into_view_if_needed()
            title.click()
            # The open profile now holds the original media fields.
            guide.get_by_role("button", name="Zuschneiden", exact=True).click()
            guide.get_by_role("button", name="Zuschneiden", exact=True).last.click()
            revised = confirmed(guide, lambda: (new if (new := hero()) != previous_photo else None))
            if stale.get_by_text("Eigene", exact=True).count():
                stale.get_by_text("Eigene", exact=True).click()
            dropdown = stale.get_by_role("button", name=re.compile("Stimme wählen|Teststimme [AB]"))
            dropdown.click()
            current_voice = fields()["training"]["mapValue"]["fields"]["voice"]["mapValue"]["fields"].get("elevenVoiceId", {}).get("stringValue")
            letter = "A" if current_voice == "fixture-b" else "B"
            stale.get_by_text("Teststimme " + letter, exact=True).last.click()
            def selected():
                f = fields()
                voice = f["training"]["mapValue"]["fields"]["voice"]["mapValue"]["fields"]
                return f if voice.get("elevenVoiceId", {}).get("stringValue") == "fixture-" + letter.lower() else None
            final = confirmed(stale, selected)
            self.assertEqual(final["avatarImageUrl"]["stringValue"], revised)
            self.assertIn({"stringValue": revised}, final["imageUrls"]["arrayValue"]["values"])
            images = emulator(doc + "/images").get("documents", [])
            self.assertTrue(any(d["fields"].get("url", {}).get("stringValue") == revised for d in images))
            browser.close()


if __name__ == "__main__":
    unittest.main()
