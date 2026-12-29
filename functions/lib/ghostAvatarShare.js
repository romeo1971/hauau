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
exports.ghostAvatarShare = void 0;
const firestore_1 = require("firebase-admin/firestore");
const node_crypto_1 = require("node:crypto");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const avatarAccess_1 = require("./avatarAccess");
const ghostWallet_1 = require("./ghostWallet");
const mediaPricing_1 = require("./mediaPricing");
const tokenPattern = /^[A-Za-z0-9_-]{32}$/;
exports.ghostAvatarShare = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    var _a;
    const { action, avatarId, browser, token } = data !== null && data !== void 0 ? data : {};
    const member = auth && ((_a = auth.token.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) !== 'anonymous' ? auth.uid : null;
    const guestLink = action === 'previewLink';
    if (!(0, mediaPricing_1.validMediaId)(avatarId) || (!guestLink && (typeof browser !== 'string' || !tokenPattern.test(browser))) ||
        (!guestLink && action !== 'link' && action !== 'open') || (action === 'open' &&
        (typeof token !== 'string' || !tokenPattern.test(token)))) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid avatar share.');
    }
    if (data.viewer !== member || (action === 'link' && !member) || (guestLink && member)) {
        throw new https_1.HttpsError('unauthenticated', 'Account changed.');
    }
    const db = admin.firestore();
    const browserKey = guestLink ? '' : (0, mediaPricing_1.mediaKey)(['browser', avatarId, browser]);
    const links = db.collection('ghostShareLinks');
    const source = (uid) => db.collection('ghostShareSources').doc((0, mediaPricing_1.mediaKey)([avatarId, uid]));
    const visits = db.collection('ghostShareVisits');
    return (0, mediaPricing_1.runMediaTransaction)(db, async (tx) => {
        const avatar = await tx.get(db.collection('avatars').doc(avatarId));
        if (member)
            await (0, avatarAccess_1.assertCanParticipate)(tx, avatar, member);
        else
            await (0, avatarAccess_1.assertAvatarViewer)(tx, avatar, null);
        if (action === 'link' || guestLink) {
            // One opaque address per destination. Neither account nor sender token
            // belongs in crawler requests, cached image URLs or link metadata.
            const route = avatar.ref.collection('avatarShareRoutes').doc('current');
            const saved = await tx.get(route);
            const code = saved.exists ? saved.get('code') : (0, node_crypto_1.randomBytes)(24).toString('base64url');
            const stamp = avatar.updateTime;
            const version = (0, mediaPricing_1.mediaKey)([code, String(stamp.seconds), String(stamp.nanoseconds)]).slice(0, 16);
            const preview = { path: '/s/' + code + '/' + version, public: avatar.get('isPublic') === true };
            if (!member) {
                if (!saved.exists)
                    tx.create(route, { code });
                return preview;
            }
            const owner = source(member);
            const device = owner.collection('devices').doc(browserKey);
            const [prior, knownDevice] = await tx.getAll(owner, device);
            const share = prior.exists ? prior.get('token') : (0, node_crypto_1.randomBytes)(24).toString('base64url');
            if (!saved.exists)
                tx.create(route, { code });
            if (!prior.exists) {
                tx.create(owner, { token: share });
                tx.create(links.doc(share), { avatarId, sender: member });
            }
            if (!knownDevice.exists)
                tx.create(device, { createdAt: firestore_1.FieldValue.serverTimestamp() });
            return { ...preview, token: share };
        }
        const link = await tx.get(links.doc(token));
        if (!link.exists || link.get('avatarId') !== avatarId) {
            throw new https_1.HttpsError('not-found', 'Unknown avatar share.');
        }
        const sender = link.get('sender');
        if (member === sender)
            return { credited: false };
        const accountKey = member ? (0, mediaPricing_1.mediaKey)(['account', avatarId, member]) : null;
        const browserVisit = visits.doc(browserKey);
        const accountVisit = accountKey ? visits.doc(accountKey) : null;
        const [ownDevice, browserRow] = await tx.getAll(source(sender).collection('devices').doc(browserKey), browserVisit);
        if (!member && ownDevice.exists)
            return { credited: false };
        const accountRow = accountVisit ? await tx.get(accountVisit) : null;
        // A signed-in recipient can use another device. A guest who signs in keeps their first visit.
        const seen = (accountRow === null || accountRow === void 0 ? void 0 : accountRow.exists) || (browserRow.exists &&
            (!member || browserRow.get('account') == null || browserRow.get('account') === accountKey));
        if (!seen) {
            const receipt = 'share_' + (accountKey !== null && accountKey !== void 0 ? accountKey : browserKey);
            const award = await (0, ghostWallet_1.prepareGhostEntry)(tx, sender, receipt, 5, 'share', { avatarId });
            award();
        }
        if (!browserRow.exists)
            tx.create(browserVisit, { account: accountKey });
        else if (accountKey && browserRow.get('account') == null)
            tx.update(browserVisit, { account: accountKey });
        if (accountVisit && !(accountRow === null || accountRow === void 0 ? void 0 : accountRow.exists))
            tx.create(accountVisit, { opened: true });
        return { credited: !seen };
    });
});
//# sourceMappingURL=ghostAvatarShare.js.map