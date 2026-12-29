"""Verify the Apple build phase using local SDK fixtures and an incremental app bundle."""
import json
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts import apple_firebase_config as apple


class NativeReleaseTarget(unittest.TestCase):
    def test_native_entry_points_and_default(self):
        # Use a shell fixture instead of starting Flutter or a native build.
        for platform in ("ios", "apk"):
            for args in ([], ["dev"], ["prod"], ["typo"], ["dev", "prod"]):
                result = subprocess.run(
                    ["/bin/bash", "-c", """
                    function flutter() { printf '%s\\n' "$*"; }
                    source "$@"
                    """, "fixture", "scripts/dev.sh", "build:" + platform, *args],
                    cwd=Path(__file__).resolve().parents[1], env={"PATH": "/usr/bin:/bin"},
                    capture_output=True, text=True, timeout=4)
                if args not in ([], ["dev"], ["prod"]):
                    self.assertEqual(result.returncode, 2)
                    self.assertNotIn("--release", result.stdout)
                else:
                    self.assertEqual(result.returncode, 0)
                    target = args[0] if args else "dev"
                    self.assertEqual(result.stdout.splitlines()[-1],
                                     f"build {platform} --release -t lib/main_{target}.dart")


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
            apps = {}
            for platform, bundle in (("ios", "example.test"), ("macos", "example.macos")):
                # Both Apple platforms use Firebase's ios app ID format.
                apps[platform] = f"1:{number}:ios:{platform}fixture"
                source = self.root / platform / ("Runner" if name == "dev" else "Firebase/prod") / "GoogleService-Info.plist"
                source.parent.mkdir(parents=True)
                data = {"PROJECT_ID": "hauau-" + name, "GOOGLE_APP_ID": apps[platform],
                        "BUNDLE_ID": bundle, "GCM_SENDER_ID": number}
                source.write_bytes(plistlib.dumps(data))
                self.sdk[platform, name] = source
            options = "lib/firebase_options_dev.dart" if name == "dev" else "lib/firebase_options_hauau_prod.dart"
            registry[options] = {"projectId": "hauau-" + name, "configurations": apps}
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
        prod = plistlib.loads(self.sdk["ios", "prod"].read_bytes())
        prod["GOOGLE_APP_ID"] = "1:200:ios:wrongRegistration"
        self.sdk["ios", "prod"].write_bytes(plistlib.dumps(prod))
        with self.assertRaisesRegex(ValueError, "does not match the registered ios app"):
            apple.configure("ios", "lib/main_prod.dart", "example.test", release=True)

    def test_macos_local_dev_prod_and_return_replace_sdk_and_callback(self):
        clients = {
            "HAUAU_MACOS_DEV_GOOGLE_CLIENT_ID": "100-macfixture.apps.googleusercontent.com",
            "HAUAU_MACOS_PROD_GOOGLE_CLIENT_ID": "200-macfixture.apps.googleusercontent.com",
            "HAUAU_IOS_DEV_GOOGLE_CLIENT_ID": "100-iosfixture.apps.googleusercontent.com",
        }
        with patch.object(apple.os, "environ", clients):
            for target, name in (("main", "dev"), ("main_prod", "prod"), ("main_dev", "dev")):
                with self.subTest(target=target):
                    apple.configure("macos", f"lib/{target}.dart", "example.macos",
                                    self.output, self.info, release=True)
                    sdk = plistlib.loads(self.output.read_bytes())
                    info = plistlib.loads(self.info.read_bytes())
                    source = plistlib.loads(self.sdk["macos", name].read_bytes())
                    client = clients[f"HAUAU_MACOS_{name.upper()}_GOOGLE_CLIENT_ID"]
                    scheme = ".".join(reversed(client.split(".")))
                    self.assertEqual(sdk, {**source, "CLIENT_ID": client, "REVERSED_CLIENT_ID": scheme})
                    self.assertEqual(info["GIDClientID"], client)
                    self.assertEqual([row["CFBundleURLSchemes"] for row in info["CFBundleURLTypes"]],
                                     [["hauau"], [scheme]])

    def test_macos_registered_bundle_switch_uses_the_matching_sdk_client(self):
        with patch.object(apple.os, "environ", {}):
            with self.assertRaisesRegex(ValueError, "HAUAU_MACOS_DEV_GOOGLE_CLIENT_ID"):
                apple.configure("macos", "lib/main.dart", "example.macos", release=True)
            for name, sender in (("dev", "100"), ("prod", "200"), ("dev", "100")):
                file = self.sdk["macos", name]
                sdk = plistlib.loads(file.read_bytes())
                bundle = "example.macos." + name
                client = sender + "-sdkfixture.apps.googleusercontent.com"
                sdk.update(BUNDLE_ID=bundle, CLIENT_ID=client,
                           REVERSED_CLIENT_ID=".".join(reversed(client.split("."))))
                file.write_bytes(plistlib.dumps(sdk))
                apple.configure("macos", f"lib/main_{name}.dart", bundle,
                                self.output, self.info, release=True)
                self.assertEqual(plistlib.loads(self.output.read_bytes()), sdk)
                self.assertEqual(plistlib.loads(self.info.read_bytes())["GIDClientID"], client)

    def test_macos_rejects_bundle_and_registration_changes_before_overwriting_build(self):
        dev_client = "100-macfixture.apps.googleusercontent.com"
        with patch.object(apple.os, "environ", {"HAUAU_MACOS_DEV_GOOGLE_CLIENT_ID": dev_client}):
            apple.configure("macos", "lib/main_dev.dart", "example.macos",
                            self.output, self.info, release=True)
        previous = self.output.read_bytes(), self.info.read_bytes()

        def reject(reason, bundle="example.macos"):
            with self.assertRaisesRegex(ValueError, reason):
                apple.configure("macos", "lib/main_prod.dart", bundle,
                                self.output, self.info, release=True)
            self.assertEqual((self.output.read_bytes(), self.info.read_bytes()), previous)

        with patch.object(apple.os, "environ", {"HAUAU_IOS_PROD_GOOGLE_CLIENT_ID": "200-iosfixture.apps.googleusercontent.com"}):
            reject("current registration uses", "example.other")
            reject("HAUAU_MACOS_PROD_GOOGLE_CLIENT_ID")
        with patch.object(apple.os, "environ", {"HAUAU_MACOS_PROD_GOOGLE_CLIENT_ID": dev_client}):
            reject("must match hauau-prod")
        prod = self.sdk["macos", "prod"]
        sdk = plistlib.loads(prod.read_bytes())
        ios = plistlib.loads(self.sdk["ios", "prod"].read_bytes())
        for field, value in (("PROJECT_ID", "hauau-dev"), ("GOOGLE_APP_ID", ios["GOOGLE_APP_ID"])):
            with self.subTest(field=field):
                prod.write_bytes(plistlib.dumps({**sdk, field: value}))
                reject("does not match the registered macos app")
