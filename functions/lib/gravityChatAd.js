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
exports.gravityChatAd = void 0;
const api_1 = require("@gravity-ai/api");
const node_crypto_1 = require("node:crypto");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const avatarHttpAccess_1 = require("./avatarHttpAccess");
const config_1 = require("./config");
const placement = 'hauau-web-chat-unter-eingabe';
const gravity = new api_1.Gravity({ production: false, alwaysReturn: true, supportsSpec: false, enableFrames: false });
function landingPage(value, ...measurements) {
    if (typeof value !== 'string')
        return;
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || url.username || url.password)
            return;
        // Never use a tracking redirect as the destination of a test click.
        for (const raw of measurements) {
            if (typeof raw !== 'string' || !URL.canParse(raw))
                continue;
            const link = new URL(raw);
            if (link.hostname === url.hostname && link.pathname === url.pathname)
                return;
        }
        url.search = '';
        url.hash = '';
        return url.href;
    }
    catch ( /* A text-only test ad can still be displayed. */_a) { /* A text-only test ad can still be displayed. */ }
    return undefined;
}
exports.gravityChatAd = (0, https_1.onRequest)({ region: 'us-central1', cors: true, invoker: 'public',
    secrets: ['GRAVITY_API_KEY'] }, async (req, res) => {
    var _a, _b, _c, _d, _e, _f, _g;
    res.set('Cache-Control', 'no-store');
    if ((0, config_1.activeProjectId)() !== 'hauau-dev') {
        res.sendStatus(404);
        return;
    }
    if (req.method !== 'POST') {
        res.sendStatus(405);
        return;
    }
    const { userId, avatarId, turnId, action = 'reserve' } = (_a = req.body) !== null && _a !== void 0 ? _a : {};
    if (action !== 'reserve' && action !== 'displayed') {
        res.sendStatus(400);
        return;
    }
    if (typeof turnId !== 'string' || !/^[\w-]{16,80}$/.test(turnId)) {
        res.sendStatus(400);
        return;
    }
    const access = await (0, avatarHttpAccess_1.authorizeAvatar)(req, res, userId, avatarId, true);
    if (!access)
        return;
    if (!process.env.GRAVITY_API_KEY) {
        res.status(503).json({ status: 'unconfigured' });
        return;
    }
    const db = admin.firestore();
    const chat = db.collection('avatarUserChats').doc(access.uid + '_' + avatarId);
    const turn = chat.collection('turns').doc(turnId);
    const reservation = turn.collection('ads').doc('gravity');
    // Both Hauau chat backends claim the turn before starting their LLM call.
    const input = await db.runTransaction(async (tx) => {
        const [receipt, question, previous] = await tx.getAll(turn, chat.collection('messages').doc('u-' + turnId), reservation);
        if (action === 'displayed') {
            if (previous.exists && !previous.get('displayedAt') && receipt.get('state') === 'done')
                tx.update(reservation, { displayedAt: admin.firestore.FieldValue.serverTimestamp() });
            return null;
        }
        if (!receipt.exists)
            return { pending: true };
        if (!['processing', 'done'].includes(receipt.get('state')) || previous.exists ||
            !receipt.createTime || Date.now() - receipt.createTime.toMillis() > 10 * 60000)
            return null;
        const content = question.get('content');
        if (typeof content !== 'string' || (0, node_crypto_1.createHash)('sha256').update(content).digest('hex') !== receipt.get('digest'))
            return null;
        tx.create(reservation, { requestedAt: admin.firestore.FieldValue.serverTimestamp() });
        return { pending: false };
    });
    if (!input) {
        res.sendStatus(204);
        return;
    }
    if (input.pending) {
        res.status(202).json({ status: 'pending' });
        return;
    }
    // Authorize and deduplicate internally. The test provider sees only
    // fixtures, never the incoming socket, headers, chat or identity.
    const result = await gravity.getAds({
        ip: '192.0.2.1',
        body: { gravity_context: {
                user: { id: 'hauau-test-user' },
                sessionId: 'hauau-test-session',
                device: { ua: 'Hauau-Test/1.0', locale: 'en-US', timezone: 'UTC' },
            } },
    }, [{ role: 'user', content: 'hauau test' }], [{ placement: 'below_response', placement_id: placement }]);
    const ad = result.ads[0];
    const destination = landingPage(ad === null || ad === void 0 ? void 0 : ad.url, ad === null || ad === void 0 ? void 0 : ad.clickUrl, ad === null || ad === void 0 ? void 0 : ad.impUrl);
    const headline = ((_b = ad === null || ad === void 0 ? void 0 : ad.title) === null || _b === void 0 ? void 0 : _b.trim()) || ((_c = ad === null || ad === void 0 ? void 0 : ad.brandName) === null || _c === void 0 ? void 0 : _c.trim()) || ((_d = ad === null || ad === void 0 ? void 0 : ad.adText) === null || _d === void 0 ? void 0 : _d.trim());
    console.info('Gravity test ad', { providerStatus: result.status, ads: result.ads.length });
    if (!headline) {
        res.status(200).json({ providerStatus: result.status });
        return;
    }
    res.json({ providerStatus: result.status, creative: { headline, description: (_e = ad.adText) !== null && _e !== void 0 ? _e : '', cta: (_f = ad.cta) !== null && _f !== void 0 ? _f : '',
            brand: (_g = ad.brandName) !== null && _g !== void 0 ? _g : '', ...(destination && { destination }) } });
});
//# sourceMappingURL=gravityChatAd.js.map