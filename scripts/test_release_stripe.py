import ast
import json
import re
import subprocess
import sys
import unittest
from unittest.mock import patch

import release_stripe as release


class StripeReleaseTest(unittest.TestCase):
    def full_release_fixture(self, *args):
        # Only the advisory lock is real. No tools can be resolved via PATH.
        commands = """
            dirname() { echo scripts; }
            assert_locked() {
                if "$interpreter" -B scripts/firebase_release_lock.py 9<firebase.json; then
                    echo "Release lock not held" >&2
                    exit 7
                fi
            }
            sh() { assert_locked; echo "WEB $*"; }
            firebase() { assert_locked; echo "FIREBASE $*"; }
            npm() { :; }
            python3() {
                if [[ $1 == scripts/firebase_release_lock.py ]]; then
                    "$interpreter" -B "$1"
                fi
            }
            source scripts/firebase_deploy_all.sh "$@"
        """
        return subprocess.run(["/bin/bash", "-c", commands, "fixture", *args],
                              cwd=release.ROOT, env={"PATH": "", "interpreter": sys.executable},
                              text=True, capture_output=True, timeout=5)

    def test_release_requires_one_explicit_target_before_work(self):
        for invalid in [[], ["-p", "other"], ["-p", "hauau-dev", "-p", "hauau-prod"],
                        ["-p", "hauau-prod", "hauau-dev"], ["-p", "hauau-prod", "--"]]:
            result = self.full_release_fixture(*invalid)
            self.assertEqual(result.returncode, 2, result.stderr)
            self.assertNotIn("WEB ", result.stdout)
            self.assertNotIn("FIREBASE ", result.stdout)
        for project, entry in [("hauau-dev", "main.dart"), ("hauau-prod", "main_prod.dart")]:
            result = self.full_release_fixture("-p", project)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("WEB scripts/build_web_release.sh build/web -t lib/" + entry, result.stdout)
            self.assertIn("--project " + project, result.stdout)

    def test_stripe_and_full_release_exclude_each_other_across_projects(self):
        args = ["release_stripe.py", "hauau-prod", "--mode", "test", "--deploy"]
        def while_locked(_):
            blocked = self.full_release_fixture("-p", "hauau-dev")
            self.assertNotEqual(blocked.returncode, 0)
            self.assertIn("bereits eine Veröffentlichung", blocked.stderr)
            self.assertNotIn("WEB ", blocked.stdout)

        with patch.object(sys, "argv", args), patch.object(release, "release", side_effect=while_locked) as run:
            release.main()
            run.assert_called_once()
            with (release.ROOT / "firebase.json").open("rb") as lock:
                release.acquire_release_lock(lock.fileno())
                with self.assertRaisesRegex(SystemExit, "bereits eine Veröffentlichung"):
                    release.main()
            run.assert_called_once()

    def test_standalone_pages_receive_the_same_web_options_as_flutter(self):
        finalizer = ast.parse((release.ROOT / "scripts/finalize_web_release.py").read_text())
        bind = next(node for node in finalizer.body if isinstance(node, ast.FunctionDef)
                    and node.name == "bind_standalone_firebase")
        scope = {"json": json}
        exec(compile(ast.Module(body=[bind], type_ignores=[]), "release-binding", "exec"), scope)
        for page in ("promotion", "kampagnen-admin", "kasse", "creator-landing", "ghost-return"):
            source = (release.ROOT / "web" / (page + ".html")).read_text()
            for project in ("hauau-dev", "hauau-prod"):
                options = {"projectId": project, "appId": "fixture"}
                html = scope["bind_standalone_firebase"](source, options)
                config, = re.findall(r'id="hauau-firebase-release">(.*?)</script>', html)
                self.assertEqual(json.loads(config)["options"], options)

    def test_payment_release_includes_return_and_withdrawal_group(self):
        for name in ("verifyMediaCheckoutReturn", "campaignWithdrawal", "manageAdConnections",
                     "submitLegalDeclaration", "manageLegalDeclarations", "avatarSharePage",
                     "getPublicAvatars", "notifyPublicAvatarChange", "avatarAccess", "suggestCampaignCandidates",
                     "artistIndex", "notifyCampaignInvitationChange", "notifyCampaignConsentChange",
                     "manageAccountErasure", "processAccountErasure", "onHauauAccountDeleted",
                     "moderateAvatar", "ghostLabelAction", "ghostRelease",
                     "circleAction", "timelineAdAction", "closeTimelineAds"):
            self.assertEqual(release.FUNCTIONS.count(name), 1)

    def test_existing_checkout_and_connect_migrate_their_own_deployed_signer_without_prompt(self):
        for project, handler, legacy in (
                ("hauau-dev", "stripeWebhook", "STRIPE_WEBHOOK_SECRET"),
                ("hauau-prod", "stripeConnectWebhook", "STRIPE_CONNECT_WEBHOOK_SECRET")):
            with self.subTest(project=project, handler=handler):
                url = f"https://us-central1-{project}.cloudfunctions.net/{handler}"
                endpoint = {"url": url, "id": "we_fixture", "created": 100, "livemode": False,
                            "enabled_events": ["*"], "status": "enabled"}
                row = {"updateTime": "2026-01-01T12:00:00Z",
                       "environmentVariables": {legacy: "whsec_saved"}}
                if project == "hauau-dev":
                    row["serviceConfig"] = {"environmentVariables": row.pop("environmentVariables")}
                with (patch.object(release, "cloud", return_value=json.dumps(row)) as cloud,
                      patch.object(release, "read_secret", return_value=None) as read,
                      patch.object(release, "verify_signature") as verify,
                      patch.object(release, "save_secret") as save,
                      patch.object(release.getpass, "getpass", side_effect=AssertionError)):
                    self.assertEqual(release.ensure_hook(project, "fixture", handler, [endpoint], None, False),
                                     (url, "whsec_saved"))
                    self.assertEqual(cloud.call_args.args[:4], (project, "functions", "describe", handler))
                    self.assertIn("environmentVariables." + legacy, cloud.call_args.args[-1])
                    read.assert_called_once_with(project, release.HOOKS[handler][0])
                    verify.assert_called_once_with(url, "whsec_saved", False)
                    self.assertEqual(json.loads(save.call_args.args[-1]),
                                     {"endpoint": "we_fixture", "secret": "whsec_saved"})

    def test_verified_secret_manager_fallback_and_recreated_endpoint(self):
        endpoint = {"url": "https://us-central1-hauau-dev.cloudfunctions.net/stripeWebhook",
                    "created": 100, "livemode": False}
        row = {"updateTime":"1970-01-01T00:03:20Z", "environmentVariables":{"STRIPE_WEBHOOK_SECRET":"whsec_old"}}
        with (patch.object(release, "cloud", return_value=json.dumps(row)),
              patch.object(release, "read_secret", return_value="whsec_current") as read,
              patch.object(release, "verify_signature", side_effect=[release.SignatureRejected(), None]) as verify):
            self.assertEqual(release.existing_signer("hauau-dev", "stripeWebhook", endpoint), "whsec_current")
            read.assert_called_once_with("hauau-dev", "STRIPE_WEBHOOK_SECRET")
            self.assertEqual(verify.call_count, 2)
            self.assertIsNone(release.existing_signer("hauau-dev", "stripeWebhook", {**endpoint, "created":201}))
            self.assertEqual(verify.call_count, 2)

    def test_existing_destination_keeps_its_events_and_secret(self):
        endpoint = {"url": "https://us-central1-hauau-dev.cloudfunctions.net/stripeWebhook",
                    "id": "we_fixture", "enabled_events": ["customer.created"], "status": "enabled"}
        stored = json.dumps({"endpoint": endpoint["id"], "secret": "whsec_fixture"})
        with (patch.object(release, "read_secret", return_value=stored),
              patch.object(release, "save_secret") as save,
              patch.object(release, "stripe") as stripe):
            with self.assertRaises(SystemExit):
                release.ensure_hook("hauau-dev", "fixture", "stripeWebhook", [endpoint], None, True)
            stripe.assert_not_called()
            release.ensure_hook("hauau-dev", "fixture", "stripeWebhook", [endpoint], None, False)
            _, path, fields = stripe.call_args.args
            self.assertEqual(path, "webhook_endpoints/we_fixture")
            self.assertIn("customer.created", fields["enabled_events[]"])
            self.assertIn("invoice.payment_succeeded", fields["enabled_events[]"])
            endpoint["enabled_events"] = fields["enabled_events[]"]
            release.ensure_hook("hauau-dev", "fixture", "stripeWebhook", [endpoint], None, False)
            stripe.assert_called_once()
            save.assert_not_called()

    def test_new_prod_connect_destination_ignores_dev_and_binds_returned_secret(self):
        url = "https://us-central1-hauau-prod.cloudfunctions.net/stripeConnectWebhook"
        other = {"url": url.replace("hauau-prod", "hauau-dev")}
        created = {"url": url, "id": "we_fixture", "secret": "whsec_fixture",
                   "enabled_events": ["*"], "status": "enabled"}
        with (patch.object(release, "read_secret", return_value=None),
              patch.object(release, "save_secret") as save,
              patch.object(release, "stripe", return_value=created) as stripe):
            self.assertEqual(release.ensure_hook("hauau-prod", "fixture", "stripeConnectWebhook",
                                                 [other], None, False), (url, "whsec_fixture"))
            fields = stripe.call_args.args[2]
            self.assertEqual(fields["url"], url)
            self.assertEqual(fields["connect"], "true")
            self.assertEqual(json.loads(save.call_args.args[-1]),
                             {"endpoint": "we_fixture", "secret": "whsec_fixture"})
