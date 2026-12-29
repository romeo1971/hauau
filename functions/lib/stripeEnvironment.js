"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.stripeKey = stripeKey;
exports.stripeModeMatches = stripeModeMatches;
exports.signingSecret = signingSecret;
exports.projectStripeOrigin = projectStripeOrigin;
exports.checkoutBelongsHere = checkoutBelongsHere;
exports.ownsStripeSession = ownsStripeSession;
const functions = __importStar(require("firebase-functions/v1"));
const firebase_admin_1 = require("firebase-admin");
const config_1 = require("./config");
function stripeKey(adminTest = false) {
    var _a;
    const key = ((adminTest && process.env.HAUAU_STRIPE_ADMIN_TEST_KEY) ||
        process.env.STRIPE_SECRET_KEY || ((_a = functions.config().stripe) === null || _a === void 0 ? void 0 : _a.secret_key) || '').trim();
    if (!/^(sk|rk)_(test|live)_/.test(key)) {
        throw new functions.https.HttpsError('failed-precondition', 'Stripe Secret Key nicht konfiguriert');
    }
    if (/^(sk|rk)_live_/.test(key) && (adminTest || (0, config_1.activeProjectId)() !== 'hauau-prod')) {
        throw new functions.https.HttpsError('failed-precondition', 'Für diese Zahlung braucht hauau einen Stripe-Testschlüssel.');
    }
    return key;
}
function stripeModeMatches(live) {
    return live === /^(sk|rk)_live_/.test(stripeKey());
}
function signingSecret(binding, legacy) {
    // Keep the endpoint ID and its signing secret in the same Secret Manager version.
    if (!binding)
        return (legacy() || '').trim();
    const entry = JSON.parse(binding);
    if (!/^we_[A-Za-z0-9]+$/.test(entry.endpoint) || !/^whsec_[A-Za-z0-9]+$/.test(entry.secret)) {
        throw new Error('Ungültige Zuordnung des Stripe-Webhooks.');
    }
    return entry.secret;
}
// The two Firebase projects can receive the same signed event from a shared Stripe sandbox.
function projectStripeOrigin(origin, project = (0, config_1.activeProjectId)()) {
    if (project !== 'hauau-dev' && project !== 'hauau-prod')
        return false;
    const canonical = /^https:\/\/(hauau-dev|hauau-prod)\.(?:web\.app|firebaseapp\.com)$/.exec(origin);
    if (canonical)
        return canonical[1] === project;
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(origin))
        return project === 'hauau-dev';
    return origin.startsWith('https://') && !!process.env.APP_URL && origin === new URL(process.env.APP_URL).origin;
}
function checkoutBelongsHere(successUrl, project = (0, config_1.activeProjectId)()) {
    if (!successUrl)
        return false;
    let origin;
    try {
        origin = new URL(successUrl).origin;
    }
    catch (_a) {
        return false;
    }
    return projectStripeOrigin(origin, project);
}
async function ownsStripeSession(session, stripe, account) {
    const md = session.metadata;
    if (!md || !['credits_purchase', 'storage_subscription', 'media_purchase', 'campaign_cart', 'hauau_promotion', 'ghost_cash'].includes(md.type)) {
        return false;
    }
    if (md.type === 'hauau_promotion' && md.checkoutProject && md.checkoutProject !== (0, config_1.activeProjectId)())
        return false;
    if (account) {
        const table = md.type === 'media_purchase' ? 'mediaCheckoutOrders' : md.type === 'campaign_cart' ? 'campaignMediaOrders' : null;
        if (!table || !/^[a-f0-9]{64}$/.test(md.orderKey || ''))
            return false;
        // A connected business can create its own Checkout metadata and return URLs.
        // Fulfill only the session Hauau actually created on this seller account.
        const order = await (0, firebase_admin_1.firestore)().collection(table).doc(md.orderKey).get();
        if (!order.exists || order.get('stripeAccount') !== account)
            return false;
        const expected = order.get(table === 'campaignMediaOrders' ? 'session' : 'sessionId');
        if (!expected)
            throw Error('Checkout session has not yet been recorded');
        return expected === session.id;
    }
    const url = session.success_url || (await stripe.checkout.sessions.retrieve(session.id)).success_url;
    if (md.type === 'ghost_cash') {
        if (!/^[a-f0-9]{64}$/.test(md.orderKey || ''))
            return false;
        const order = await (0, firebase_admin_1.firestore)().collection('ghostCashOrders').doc(md.orderKey).get();
        if (!order.exists || !order.get('origin') ||
            url !== order.get('origin') + '/ghost-return.html?order=' + order.id)
            return false;
        // A signed event can arrive before checkout creation returns. Only the
        // exact local order may claim it, even in a shared Stripe sandbox.
        const expected = order.get('session');
        return expected ? expected === session.id : checkoutBelongsHere(url);
    }
    if (checkoutBelongsHere(url))
        return true;
    // A legacy custom return domain can have changed since checkout. Use the original local order.
    // The other project's canonical URL is unambiguous, even for early purchases without an order document.
    if (url && /^https:\/\/hauau-(dev|prod)\.(?:web\.app|firebaseapp\.com)(?:\/|$)/.test(url))
        return false;
    const id = md.orderId || md.orderKey;
    if (!id || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
        return false;
    const db = (0, firebase_admin_1.firestore)();
    switch (md.type) {
        case 'media_purchase': return (await db.collection('mediaCheckoutOrders').doc(id).get()).exists;
        case 'campaign_cart': return (await db.collection('campaignMediaOrders').doc(id).get()).exists;
        case 'hauau_promotion': return (await db.collection('promotionPayments').doc(id).get()).exists;
        default:
            if (!md.userId || md.userId.includes('/'))
                return false;
            return (await db.collection(md.type === 'credits_purchase' ? 'creditPackageOrders' : 'storageSubscriptions')
                .doc(md.userId).collection('orders').doc(id).get()).exists;
    }
}
//# sourceMappingURL=stripeEnvironment.js.map