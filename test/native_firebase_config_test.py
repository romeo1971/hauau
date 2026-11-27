"""Verify the Apple build phase using local SDK fixtures and an incremental app bundle."""
import json
from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest.mock import patch

from scripts import apple_firebase_config as apple


class AppleFirebaseTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory(dir=Path(".dart_tool"))
        self.addCleanup(work.cleanup)
        self.root = Path(work.name).resolve()
        self.info = self.root / "Info.plist"
        self.output = self.root / "App" / "GoogleService-Info.plist"
        self.info.write_bytes(plistlib.dumps({
            "CFBundleURLTypes": [{"CFBundleURLSchemes": ["hauau"]}],
        }, fmt=plistlib.FMT_BINARY))
        self.sdk = {}
        registry = {}
        for name, number in (("dev", "100"), ("prod", "200")):
            app_id = f"1:{number}:ios:fixture"
            source = self.root / "ios" / ("Runner" if name == "dev" else "Firebase/prod") / "GoogleService-Info.plist"
            source.parent.mkdir(parents=True)
            data = {"PROJECT_ID": "hauau-" + name, "GOOGLE_APP_ID": app_id,
                    "BUNDLE_ID": "example.test", "GCM_SENDER_ID": number}
            source.write_bytes(plistlib.dumps(data))
            self.sdk[name] = source
            options = "lib/firebase_options_dev.dart" if name == "dev" else "lib/firebase_options_hauau_prod.dart"
            registry[options] = {"projectId": "hauau-" + name, "configurations": {"ios": app_id}}
        (self.root / "firebase.json").write_text(json.dumps({"flutter": {"platforms": {"dart": registry}}}))
        path = patch.object(apple, "__file__", str(self.root / "scripts" / "apple_firebase_config.py"))
        path.start()
        self.addCleanup(path.stop)

    def test_build_switch_replaces_callback_and_sdk_before_signing(self):
        for name, sender in (("dev", "100"), ("prod", "200"), ("dev", "100")):
            client = sender + "-fixture.apps.googleusercontent.com"
            with patch.object(apple.os, "environ", {f"HAUAU_IOS_{name.upper()}_GOOGLE_CLIENT_ID": client}):
                apple.configure("ios", f"lib/main_{name}.dart", "example.test", self.output, self.info, release=True)
            sdk = plistlib.loads(self.output.read_bytes())
            info = plistlib.loads(self.info.read_bytes())
            self.assertEqual(sdk["PROJECT_ID"], "hauau-" + name)
            self.assertEqual(sdk["CLIENT_ID"], client)
            self.assertEqual(sdk["REVERSED_CLIENT_ID"], ".".join(reversed(client.split("."))))
            self.assertEqual(info["GIDClientID"], client)
            self.assertEqual([row["CFBundleURLSchemes"] for row in info["CFBundleURLTypes"]],
                             [["hauau"], [sdk["REVERSED_CLIENT_ID"]]])
            self.assertTrue(self.info.read_bytes().startswith(b"bplist"))

    def test_mismatched_registration_or_missing_release_client_rejects_build(self):
        with patch.object(apple.os, "environ", {}):
            with self.assertRaisesRegex(ValueError, "current registration uses"):
                apple.configure("ios", "lib/main_dev.dart", "example.other", release=True)
            with self.assertRaisesRegex(ValueError, "no Google Sign-In OAuth client"):
                apple.configure("ios", "lib/main_dev.dart", "example.test", release=True)
        with patch.object(apple.os, "environ", {"HAUAU_IOS_PROD_GOOGLE_CLIENT_ID": "100-fixture.apps.googleusercontent.com"}):
            with self.assertRaisesRegex(ValueError, "must match hauau-prod"):
                apple.configure("ios", "lib/main_prod.dart", "example.test", release=True)
        prod = plistlib.loads(self.sdk["prod"].read_bytes())
        prod["GOOGLE_APP_ID"] = "1:200:ios:wrongRegistration"
        self.sdk["prod"].write_bytes(plistlib.dumps(prod))
        with self.assertRaisesRegex(ValueError, "does not match the registered ios app"):
            apple.configure("ios", "lib/main_prod.dart", "example.test", release=True)
