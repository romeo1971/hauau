"""Browser regression for owner_list_emulator_app on loopback, with local SDK assets."""
import json
import unittest
from urllib.parse import parse_qs
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from voice_choice_two_tabs import DATABASE, emulator, local_only


class OwnerListStartTest(unittest.TestCase):
    def test_public_menu_and_private_navigation_before_flutter(self):
        with sync_playwright() as driver:
            browser = driver.chromium.launch(channel="chrome")
            context = browser.new_context()
            context.route("**/*", local_only)
            context.route("**/main.dart.js", lambda route: route.abort())
            page = context.new_page()
            page.goto("http://127.0.0.1:18468/#/explore", wait_until="domcontentloaded")
            public = page.locator("#home-start")
            public.locator("[data-home-menu]").click()
            expect(public).to_have_attribute("data-open-menu", "true")
            expect(page.locator("nav.hauau-start-nav")).to_be_hidden()
            page.goto("http://127.0.0.1:18468/?private#/home", wait_until="domcontentloaded")
            home = page.locator("#home-start")
            home.locator("[data-home-menu]").click()
            self.assertIsNone(home.get_attribute("data-open-menu"))
            expect(page.locator("nav.hauau-start-nav")).to_be_hidden()
            page.goto("http://127.0.0.1:18468/?private#/avatar-list", wait_until="domcontentloaded")
            private = page.locator("#avatar-list-start")
            expect(private.locator("input")).to_be_visible()
            expect(page.locator("nav.hauau-start-nav")).to_be_hidden()
            expect(private.locator("[data-row]")).to_have_count(0)
            browser.close()

    def test_cold_start_tabs_reconnect_and_language(self):
        email = f"owner-list-{uuid4().hex}@example.invalid"
        signup = emulator("http://127.0.0.1:19102/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo",
                          {"email": email, "password": "local-owner-list", "returnSecureToken": True})
        uid = signup["localId"]
        root = "projects/demo-hauau-media/databases/(default)/documents/"
        profile = root + "users/" + uid
        avatar = root + "avatars/owner-list-" + uid

        def commit(*writes):
            return emulator(DATABASE + ":commit", {"writes": list(writes)})

        def language(code):
            return {"update": {"name": profile, "fields": {"language": {"stringValue": code}}},
                    "updateMask": {"fieldPaths": ["language"]}}

        commit({"update": {"name": profile, "fields": {"isOnboarded": {"booleanValue": True},
                                                        "language": {"stringValue": "en"}}}},
               {"update": {"name": avatar, "fields": {"id": {"stringValue": avatar.split("/")[-1]},
                   "userId": {"stringValue": uid}, "firstName": {"stringValue": "Fixture"},
                   "avatarImageUrl": {"stringValue": "http://127.0.0.1:18468/icons/Icon-192.png"},
                   "isPublic": {"booleanValue": False}, "createdAt": {"integerValue": "1000"},
                   "updatedAt": {"integerValue": "1000"}}}})
        targets, extra_reads = [], []
        with sync_playwright() as driver:
            browser = driver.chromium.launch(channel="chrome")
            context = browser.new_context(viewport={"width": 430, "height": 890})
            context.route("**/*", local_only)
            page = context.new_page()
            page.set_default_timeout(25000)
            expect.set_options(timeout=25000)
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e).splitlines()[0][:220]))

            def count_queries(request):
                if ":runQuery" in request.url:
                    extra_reads.append(request.url.split("?")[0])
                if not request.post_data or "/Listen/channel" not in request.url:
                    return
                for key, values in parse_qs(request.post_data).items():
                    if key.endswith("___data__"):
                        message = json.loads(values[0])
                        query = message.get("addTarget", {}).get("query", {}).get("structuredQuery", {})
                        if any(collection.get("collectionId") == "avatars" for collection in query.get("from", [])):
                            targets.append(query)

            page.on("request", count_queries)
            page.goto(f"http://127.0.0.1:18468/?user={email}#/avatar-list", wait_until="domcontentloaded")
            view = page.locator(".hauau-avatar-list[data-live]:visible")
            expect(view.locator("[data-list-action=chat]")).to_be_visible()
            page.locator("flt-semantics-placeholder").evaluate("element => element.click()")
            # The Firebase emulator injects its own bottom overlay over the real tab bar.
            page.add_style_tag(content=".firebase-emulator-warning { pointer-events:none }")
            expect(view.get_by_role("button", name="Open chat with Fixture")).to_be_visible()
            expect(view.get_by_role("button", name="Make Fixture public")).to_be_visible()
            expect(page.locator("nav.hauau-start-nav a")).to_have_text(["Home", "My Avatars", "Favorites", "Moments"])
            self.assertEqual(len(targets), 1)
            self.assertFalse(extra_reads)
            view.locator("input").fill("Fixt")
            page.locator("nav.hauau-start-nav").get_by_role("link", name="Home", exact=True).click()
            page.locator("nav.hauau-start-nav").get_by_role("link", name="My Avatars", exact=True).click()
            expect(view.locator("input")).to_have_value("Fixt")
            self.assertEqual(len(targets), 1)
            commit(language("de"))
            expect(page.locator("nav.hauau-start-nav a")).to_have_text(["Startseite", "Meine Avatare", "Favoriten", "Momente"])
            expect(view.get_by_role("button", name="Chat mit Fixture öffnen")).to_be_visible()
            expect(view.get_by_role("button", name="Fixture öffentlich machen")).to_be_visible()
            view.get_by_role("button", name="Fixture öffentlich machen").click()
            expect(view.get_by_role("button", name="Fixture privat machen")).to_be_visible()
            context.set_offline(True)
            expect(view.locator("[data-row]")).to_have_count(0)
            commit({"delete": avatar})
            context.set_offline(False)
            expect(view.locator("[data-empty]")).to_be_visible()
            expect(view.locator("[data-row]")).to_have_count(0)
            # An upgraded browser may still hold the pre-release card projection.
            # Delay the database during reload and verify that its name never paints.
            page.evaluate("""() => {
              const scope = 'owner.start.v1.demo-hauau-media.';
              const saved = JSON.parse(sessionStorage.getItem(scope + 'profile'));
              saved.data = [{id:'removed', name:'Revoked legacy avatar', fullName:'Revoked legacy avatar',
                             nickname:'Revoked legacy avatar', public:false, needsSetup:false}];
              sessionStorage.setItem(scope + 'list', JSON.stringify(saved));
            }""")
            def unavailable(route):
                route.abort()

            page.route("http://127.0.0.1:18102/**", unavailable)
            # Flutter's tab URLs discard the fixture-only login query.
            page.evaluate("email => history.replaceState(history.state, '', '?user='+email+'#/avatar-list')", email)
            with page.expect_request(lambda req: "/Listen/channel" in req.url):
                page.reload(wait_until="domcontentloaded")
            expect(page.locator(".hauau-avatar-list:visible").first.locator("input")).to_be_visible()
            expect(page.locator("[data-row]")).to_have_count(0)
            expect(page.get_by_text("Revoked legacy avatar")).to_have_count(0)
            page.unroute("http://127.0.0.1:18102/**", unavailable)
            page.goto(f"http://127.0.0.1:18468/?user={email}&reconnected#/avatar-list", wait_until="domcontentloaded")
            expect(view.locator("[data-empty]")).to_be_visible()
            self.assertFalse(errors)
            context.close()
            browser.close()


if __name__ == "__main__":
    unittest.main()
