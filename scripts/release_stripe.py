"""Operator command to wire and deploy Hauau payments for one Firebase project."""
import argparse
import getpass
import hashlib
import hmac
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

from firebase_release_lock import acquire_release_lock

ROOT = Path(__file__).resolve().parents[1]
HOOKS = {
    "stripeWebhook": ("HAUAU_STRIPE_CHECKOUT_SIGNING_SECRET", [
        "checkout.session.completed", "checkout.session.expired",
        "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed",
        "invoice.payment_succeeded", "customer.subscription.deleted", "charge.refunded",
        "application_fee.refunded", "application_fee.refund.updated",
        "refund.created", "refund.updated", "refund.failed", "charge.refund.updated",
        "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed",
        "charge.dispute.funds_withdrawn", "charge.dispute.funds_reinstated",
    ]),
    "stripeConnectWebhook": ("HAUAU_STRIPE_CONNECT_SIGNING_SECRET", [
        "account.updated", "account.application.deauthorized",
        "checkout.session.completed", "checkout.session.expired", "checkout.session.async_payment_succeeded",
        "charge.refunded", "refund.created", "refund.updated", "refund.failed", "charge.refund.updated",
        "charge.dispute.created", "charge.dispute.updated", "charge.dispute.closed",
        "charge.dispute.funds_withdrawn", "charge.dispute.funds_reinstated",
    ]),
}
FUNCTIONS = [
    *HOOKS, "promotionAction", "paidPromotion", "campaignMediaCheckout", "campaignMediaDownload",
    "sendPurchaseConfirmation", "retryPurchaseConfirmations", "prepareMediaPurchaseConfirmation", "ensureInvoiceFiles", "generateInvoice",
    "createCreditsCheckoutSession", "getCreditsCheckoutDetails", "manageCreditSubscription",
    "manageStorageSubscription", "createMediaCheckoutSession", "mediaCheckoutWebhook",
    "cancelMediaCheckout", "verifyMediaCheckoutReturn", "purchaseMediaWithCredits", "copyMediaToMoments", "avatarPreparedContent",
    "processCreditsPayment", "sellerWithdrawal", "reconcileMediaSellerTaxRefund",
    "ghostCashCheckout", "reconcileGhostCash", "reconcileSellerWithdrawals", "reconcileSellerDisconnects",
    "setSellerDisclosure", "setAvatarBundle", "getMediaTimelineOffers", "getMediaOfferPreview", "settleMediaConnectSale", "retryMediaConnectSales",
    "createConnectedAccount", "refreshSellerStatus", "disconnectSellerAccount", "requestSellerDisconnect",
    "createSellerDashboardLink", "createCardSetupCheckout", "createSetupIntent", "getPaymentMethods",
    "deletePaymentMethod", "setDefaultPaymentMethod", "createPaymentIntentWithCard",
    # Deploy the entire exported trigger group before activating the web build.
    "campaignWithdrawal", "manageAdConnections", "circleAction", "timelineAdAction", "closeTimelineAds",
    "processPromotionCampaigns", "startCampaignAdBooking", "retryCampaignAdBookings",
    # Hosting also publishes the standalone contract, campaign and admin clients.
    "submitLegalDeclaration", "manageLegalDeclarations", "avatarSharePage",
    "getPublicAvatars", "notifyPublicAvatarChange", "avatarAccess", "suggestCampaignCandidates",
    "artistIndex", "notifyCampaignInvitationChange", "notifyCampaignConsentChange",
    "ghostLabelAction", "ghostRelease", "moderateAvatar", "manageAccountErasure",
    "onHauauAccountDeleted", "processAccountErasure",
]


def cloud(project, *args, value=None):
    result = subprocess.run(["gcloud", *args, "--project", project, "--quiet"],
                            input=value, text=True, stdout=subprocess.PIPE, check=True)
    return result.stdout.strip()


def function_config(project, name):
    fields = ("environmentVariables.STRIPE_SECRET_KEY,serviceConfig.environmentVariables.STRIPE_SECRET_KEY,"
              "serviceConfig.uri,httpsTrigger.url")
    row = json.loads(cloud(project, "functions", "describe", name, "--region=us-central1",
                           "--format=json(" + fields + ")"))
    config = row.get("serviceConfig", row)
    return config.get("environmentVariables", {}).get("STRIPE_SECRET_KEY", ""), (
        config.get("uri") or row.get("httpsTrigger", {}).get("url"))


def stripe(key, path, fields=None, request_id=None):
    headers = {"Authorization": "Bearer " + key, "Stripe-Version": "2025-09-30.clover"}
    if request_id:
        headers["Idempotency-Key"] = request_id
    body = urllib.parse.urlencode(fields, doseq=True).encode() if fields is not None else None
    request = urllib.request.Request("https://api.stripe.com/v1/" + path, data=body, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        problem = json.load(error).get("error", {})
        raise SystemExit(f"Stripe HTTP {error.code}: {problem.get('code') or problem.get('type')} "
                         f"({problem.get('param') or path.split('?')[0]})") from None


def destinations(key):
    path = "webhook_endpoints?limit=100"
    while True:
        page = stripe(key, path)
        yield from page["data"]
        if not page["has_more"]:
            return
        path = "webhook_endpoints?limit=100&starting_after=" + page["data"][-1]["id"]


def read_secret(project, name):
    found = cloud(project, "secrets", "list", "--filter=name:" + name, "--format=value(name)")
    if name not in {row.rsplit("/", 1)[-1] for row in found.splitlines()}:
        return None
    return cloud(project, "secrets", "versions", "access", "latest", "--secret=" + name)


def save_secret(project, name, old, new):
    if old == new:
        return
    if old is None:
        cloud(project, "secrets", "create", name, "--replication-policy=automatic", "--data-file=-", value=new)
    else:
        cloud(project, "secrets", "versions", "add", name, "--data-file=-", value=new)


class SignatureRejected(SystemExit):
    pass


def existing_signer(project, handler, endpoint):
    legacy = {"stripeWebhook": "STRIPE_WEBHOOK_SECRET",
              "stripeConnectWebhook": "STRIPE_CONNECT_WEBHOOK_SECRET"}[handler]
    fields = f"updateTime,environmentVariables.{legacy},serviceConfig.environmentVariables.{legacy}"
    row = json.loads(cloud(project, "functions", "describe", handler, "--region=us-central1",
                           "--format=json(" + fields + ")"))
    # A revision deployed before Stripe created this destination cannot know its signing secret.
    if row.get("updateTime") and endpoint["created"] > datetime.fromisoformat(
            row["updateTime"].replace("Z", "+00:00")).timestamp():
        return None
    configured = row.get("serviceConfig", row).get("environmentVariables", {}).get(legacy, "").strip()
    for source in ("function", "secret-manager"):
        candidate = configured if source == "function" else read_secret(project, legacy)
        if not candidate or not re.fullmatch(r"whsec_[A-Za-z0-9]+", candidate):
            continue
        if source == "secret-manager" and candidate == configured:
            continue
        try:
            verify_signature(endpoint["url"], candidate, endpoint["livemode"])
            return candidate
        except SignatureRejected:
            continue
    return None


def ensure_hook(project, key, handler, endpoints, uri, check):
    name, events = HOOKS[handler]
    url = f"https://us-central1-{project}.cloudfunctions.net/{handler}"
    matches = [e for e in endpoints if e["url"].rstrip("/") in (url, uri)]
    if len(matches) > 1:
        raise SystemExit(f"Mehrere Stripe-Ziele für {handler}. Vor dem Deploy in Stripe prüfen.")
    endpoint = matches[0] if matches else None
    old = read_secret(project, name)
    entry = json.loads(old) if old else {}
    if endpoint is None:
        if check:
            raise SystemExit(f"Stripe-Ziel fehlt: {url}")
        endpoint = stripe(key, "webhook_endpoints", {
            "url": url, "enabled_events[]": events, "connect": str(handler == "stripeConnectWebhook").lower(),
            "api_version": "2025-09-30.clover", "description": f"{project} · {handler}",
        }, "hauau-hook-" + hashlib.sha256(url.encode()).hexdigest())
    enabled = set(endpoint["enabled_events"])
    missing = set(events) - enabled if "*" not in enabled else set()
    if missing or endpoint["status"] != "enabled":
        if check:
            raise SystemExit(f"{handler}: deaktiviert oder fehlende Ereignisse: {', '.join(sorted(missing))}")
        stripe(key, "webhook_endpoints/" + endpoint["id"],
               {"enabled_events[]": sorted(enabled | missing), "disabled": "false"})
    if entry.get("endpoint") != endpoint["id"] or not re.fullmatch(r"whsec_[A-Za-z0-9]+", entry.get("secret", "")):
        if check:
            raise SystemExit(f"Zuordnung des Signaturschlüssels zu {handler} steht noch aus (--deploy).")
        secret = endpoint.get("secret")
        if not secret and matches and entry.get("endpoint") in (None, endpoint["id"]):
            secret = existing_signer(project, handler, endpoint)
        secret = secret or getpass.getpass(
            f"Stripe Workbench → {endpoint['url']} ({endpoint['id']}) → Signing secret (whsec_…): ").strip()
        if not re.fullmatch(r"whsec_[A-Za-z0-9]+", secret):
            raise SystemExit("Kein gültiger Webhook-Signaturschlüssel.")
        save_secret(project, name, old, json.dumps({"endpoint": endpoint["id"], "secret": secret}))
        entry = {"endpoint": endpoint["id"], "secret": secret}
    print(f"{project}: {handler} registriert.", flush=True)
    return endpoint["url"], entry["secret"]


def verify_signature(url, secret, live):
    # Same public HTTPS entry as Stripe. This inert event cannot initiate a sale or a booking.
    body = json.dumps({"type": "ping", "livemode": live, "data": {"object": {"object": "event"}}}).encode()
    timestamp = str(int(time.time()))
    digest = hmac.new(secret.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()
    headers = {"Content-Type": "application/json", "Stripe-Signature": f"t={timestamp},v1={digest}"}
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=body, headers=headers), timeout=90) as response:
            if json.load(response).get("received") is not True:
                raise SystemExit(f"Webhook hat die Signaturprobe nicht bestätigt: {url}")
    except urllib.error.HTTPError as error:
        if error.code == 400:
            raise SignatureRejected(f"Webhook-Signatur an {url} abgelehnt (HTTP 400).") from None
        raise SystemExit(f"Webhook-Signaturprobe an {url}: HTTP {error.code}. Signaturschlüssel und Aufrufrechte prüfen.") from None


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("project", choices=["hauau-dev", "hauau-prod"])
    parser.add_argument("--mode", required=True, choices=["test", "live"], action="append")
    parser.add_argument("--deploy", action="store_true", help="Build, Stripe-Konfiguration und Firebase-Deploy ausführen")
    args = parser.parse_args()
    if len(args.mode) != 1:
        parser.error("Genau einen Stripe-Modus angeben.")
    args.mode = args.mode[0]
    project = args.project
    if project == "hauau-dev" and args.mode == "live":
        parser.error("Dev verwendet den Stripe-Testmodus.")
    if args.deploy:
        with (ROOT / "firebase.json").open("rb") as lock:
            acquire_release_lock(lock.fileno())
            release(args)
    else:
        release(args)


def release(args):
    project = args.project
    key, _ = function_config(project, "createCreditsCheckoutSession")
    if not re.fullmatch(r"(sk|rk)_" + args.mode + r"_[A-Za-z0-9_]+", key):
        raise SystemExit(f"Der bereitgestellte Shop-Schlüssel passt nicht zum gewählten Modus {args.mode}.")
    endpoints = list(destinations(key))
    if args.deploy:
        target = "lib/main.dart" if project == "hauau-dev" else "lib/main_prod.dart"
        subprocess.run(["npm", "--prefix", "functions", "run", "build"], cwd=ROOT, check=True)
        test_ads = "true" if project == "hauau-dev" else "false"
        subprocess.run(["sh", "scripts/build_web_release.sh", "build/web", "-t", target,
                        "--dart-define=HAUAU_GRAVITY_TEST_ADS=" + test_ads], cwd=ROOT, check=True)
    probes = []
    for handler in HOOKS:
        _, uri = function_config(project, handler)
        probes.append(ensure_hook(project, key, handler, endpoints, uri, not args.deploy))
    test_name = "HAUAU_STRIPE_ADMIN_TEST_KEY"
    current = read_secret(project, test_name)
    if not current:
        if not args.deploy:
            raise SystemExit("Schlüssel für den Admin-Testkauf fehlt.")
        admin_key = key if args.mode == "test" else getpass.getpass("Stripe-Testschlüssel für Admin-Testkäufe: ").strip()
        if not re.fullmatch(r"(sk|rk)_test_[A-Za-z0-9_]+", admin_key):
            raise SystemExit("Admin-Testkäufe benötigen einen Testschlüssel.")
        save_secret(project, test_name, current, admin_key)
    elif not re.fullmatch(r"(sk|rk)_test_[A-Za-z0-9_]+", current):
        raise SystemExit("Der hinterlegte Admin-Schlüssel ist kein Testschlüssel.")
    if args.deploy:
        for start in range(0, len(FUNCTIONS), 8):
            targets = ",".join("functions:" + f for f in FUNCTIONS[start:start+8])
            subprocess.run(["firebase", "deploy", "--project", project, "--only", targets], cwd=ROOT, check=True)
    for handler in ["createCreditsCheckoutSession", "createMediaCheckoutSession", "campaignMediaCheckout",
                    "settleMediaConnectSale", "retryMediaConnectSales", "reconcileMediaSellerTaxRefund",
                    "manageStorageSubscription", "getPaymentMethods", "createConnectedAccount", "disconnectSellerAccount",
                    "ghostCashCheckout", "reconcileGhostCash", "sellerWithdrawal", "reconcileSellerWithdrawals",
                    "reconcileSellerDisconnects", *HOOKS]:
        deployed, _ = function_config(project, handler)
        if deployed != key:
            if (not re.fullmatch(r"(sk|rk)_" + args.mode + r"_[A-Za-z0-9_]+", deployed)
                    or stripe(deployed, "account")["id"] != stripe(key, "account")["id"]):
                raise SystemExit(f"{handler}: Stripe-Modus oder Konto weicht vom Credits-Shop ab.")
    for url, secret in probes:
        verify_signature(url, secret, args.mode == "live")
    if args.deploy:
        # Publish the seller fee version accepted by the pricing rules with the matching checkout.
        subprocess.run(["firebase", "deploy", "--project", project, "--only", "firestore:indexes,firestore:rules,hosting"], cwd=ROOT, check=True)
    print(f"{project}: Stripe-{args.mode}, Checkout- und Connect-Webhooks haben die Signaturprobe bestätigt.")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(f"{error.cmd[0]} beendet mit Status {error.returncode}.")
