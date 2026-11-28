import json
import unittest
from unittest.mock import patch

import release_stripe as release


class StripeReleaseTest(unittest.TestCase):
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
