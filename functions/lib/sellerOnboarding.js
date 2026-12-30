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
exports.appOrigin = appOrigin;
exports.verifiedSellerEmail = verifiedSellerEmail;
exports.startSellerOnboarding = startSellerOnboarding;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const node_crypto_1 = require("node:crypto");
const config_1 = require("./config");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const sellerFees_1 = require("./sellerFees");
const directChargeAccount_1 = require("./directChargeAccount");
const consentVersion = 'stripe-email-v1';
const previousConsentVersion = 'stripe-country-email-v1';
function appOrigin(requested, host, flow) {
    const project = (0, config_1.activeProjectId)();
    const configured = new URL(process.env.APP_URL || 'https://' + project + '.web.app').origin;
    if (typeof requested !== 'string')
        return configured;
    let origin;
    try {
        origin = new URL(requested);
    }
    catch (_a) {
        return configured;
    }
    if (origin.origin !== host)
        return configured;
    if ((flow === 'mediaCheckout' || flow === 'sellerOnboarding' || flow === 'storageSubscription') && project === 'hauau-prod' &&
        ['https://hauau.de', 'https://www.hauau.de'].includes(origin.origin))
        return origin.origin;
    if ([configured, 'https://' + project + '.web.app', 'https://' + project + '.firebaseapp.com'].includes(origin.origin))
        return origin.origin;
    if (project === 'hauau-dev' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) && ['http:', 'https:'].includes(origin.protocol))
        return origin.origin;
    return configured;
}
async function verifiedSellerEmail(uid, expected) {
    const user = await admin.auth().getUser(uid);
    if (user.disabled || !user.emailVerified || !user.email) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Bitte bestätige die E-Mail-Adresse deines hauau-Kontos.', { reason: 'unverified_email' });
    }
    // The form value only confirms which address the seller saw.
    if (expected !== undefined && expected !== user.email) {
        throw new v1_1.https.HttpsError('failed-precondition', 'Die Konto-E-Mail stimmt nicht überein. Öffne die Einrichtung erneut.', { reason: 'email_changed' });
    }
    return user.email;
}
async function startSellerOnboarding(stripe, uid, input, host) {
    var _a;
    const db = admin.firestore(), user = db.collection('users').doc(uid);
    const order = user.collection('sellerOnboarding').doc('current');
    const currentProfile = () => db.runTransaction(async (tx) => {
        const profile = await tx.get(user);
        if (!profile.exists || profile.get('sellerDisconnecting') || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid)) {
            throw new v1_1.https.HttpsError('failed-precondition', 'Account unavailable.');
        }
        return profile;
    }, { readOnly: true });
    const initial = await currentProfile(), oldId = initial.get('stripeConnectAccountId');
    const returnKey = (id) => (0, node_crypto_1.createHash)('sha256').update(JSON.stringify(['seller-return', uid, id])).digest('hex');
    if (input.refreshKey !== undefined && (!oldId || input.refreshKey !== returnKey(oldId)))
        throw new v1_1.https.HttpsError('aborted', 'Verkäuferkonto hat sich geändert.');
    if (input.expectedUserId !== undefined && input.expectedUserId !== uid ||
        input.resumeAccount !== undefined && (!oldId || input.resumeAccount !== oldId))
        throw new v1_1.https.HttpsError('aborted', 'Verkäuferkonto hat sich geändert.');
    async function checkConnection(expected) {
        var _a;
        const current = await currentProfile();
        if ((current.get('stripeConnectAccountId') || null) !== (expected || null) ||
            !((_a = current.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(initial.createTime))) {
            throw new v1_1.https.HttpsError('aborted', 'Verkäuferkonto hat sich geändert.');
        }
    }
    const previous = oldId ? await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, oldId, uid) : undefined;
    const replacing = previous && !(0, directChargeAccount_1.isDirectChargeAccount)(previous) && input.replaceAccount === oldId;
    const request = await db.runTransaction(async (tx) => {
        var _a, _b, _c;
        const [profile, prior] = await tx.getAll(user, order);
        if (!profile.exists || !((_a = profile.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(initial.createTime)) || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw new v1_1.https.HttpsError('failed-precondition', 'Account unavailable.');
        if (profile.get('sellerDeclaration.version') !== 'seller-professional-v1')
            throw new v1_1.https.HttpsError('failed-precondition', 'Bitte zuerst die Verkäufererklärung auf hauau bestätigen.');
        if (!(0, sellerFees_1.hasSellerFeeConsent)(profile.data()))
            throw new v1_1.https.HttpsError('failed-precondition', 'Bitte bestätige die Verkaufsgebühren auf hauau.');
        if (profile.get('sellerDisconnecting'))
            throw new v1_1.https.HttpsError('failed-precondition', 'Die Kontotrennung läuft.');
        if ((profile.get('stripeConnectAccountId') || null) !== (oldId || null)) {
            throw new v1_1.https.HttpsError('aborted', 'Verkäuferkonto hat sich geändert.');
        }
        if (previous && !replacing)
            return { account: previous };
        if (replacing && profile.get('pendingWithdrawal')) {
            throw new v1_1.https.HttpsError('failed-precondition', 'Bitte die laufende Auszahlung zuerst abschließen.');
        }
        if ((input.consent !== consentVersion && input.consent !== previousConsentVersion) ||
            (input.consent === consentVersion && typeof input.email !== 'string'))
            throw new v1_1.https.HttpsError('invalid-argument', 'Bitte die Übermittlung der bestätigten Konto-E-Mail bestätigen.');
        const email = await verifiedSellerEmail(uid, input.email);
        const emailKey = (id) => (0, node_crypto_1.createHash)('sha256').update(JSON.stringify([id, email])).digest('hex');
        if (prior.get('state') === 'creating' && (prior.get('previousAccountId') || null) === (oldId || null)) {
            return { draft: { id: prior.get('id'), started: prior.get('started'),
                    changed: prior.get('model') === 'direct-v1' && prior.get('emailKey') !== emailKey(prior.get('id')),
                    model: prior.get('model') }, email };
        }
        if (previous) {
            const historical = (0, stripeAccountOwner_1.sellerAccountBinding)(previous.id), binding = await tx.get(historical);
            if (binding.exists && (binding.get('uid') !== uid || binding.get('status') !== 'active'))
                throw new v1_1.https.HttpsError('aborted', 'Die bisherige Kontoverbindung hat sich geändert.');
            // The old onboarding record will be replaced; preserve the active binding even across a lost response.
            tx.set(historical, { uid, status: 'active', onboardingId: (_c = (_b = previous.metadata) === null || _b === void 0 ? void 0 : _b.onboardingId) !== null && _c !== void 0 ? _c : null }, { merge: true });
        }
        const draft = { id: (0, node_crypto_1.randomUUID)(), started: Date.now(), state: 'creating', consent: consentVersion,
            model: 'direct-v1', previousAccountId: oldId || null };
        tx.set(order, { ...draft, emailKey: emailKey(draft.id) });
        return { draft: { ...draft, changed: false }, email };
    });
    let account;
    if (request.account)
        account = request.account;
    else {
        const draft = request.draft;
        const email = request.email;
        const expired = Date.now() - draft.started >= 23 * 3600000;
        let found;
        const review = db.collection('stripeOnboardingReviews').doc(draft.id);
        if (expired || draft.changed || draft.model !== 'direct-v1') {
            for await (const existing of stripe.accounts.list({ created: { gte: Math.floor(draft.started / 1000) - 60 }, limit: 100 })) {
                if (((_a = existing.metadata) === null || _a === void 0 ? void 0 : _a.onboardingId) === draft.id && (!existing.metadata.userId || existing.metadata.userId === uid)) {
                    if (found)
                        throw new v1_1.https.HttpsError('aborted', 'Mehrdeutige Stripe-Zuordnung. Bitte Support kontaktieren.');
                    found = existing;
                }
            }
            if (!found && expired) {
                // No external account was created during the previous key's lifetime.
                await db.runTransaction(async (tx) => {
                    const prior = await tx.get(order);
                    if (prior.get('state') === 'creating' && prior.get('id') === draft.id) {
                        tx.update(order, { state: 'expired' });
                        tx.delete(review);
                    }
                });
                throw new v1_1.https.HttpsError('aborted', 'Bitte die Einrichtung erneut starten.');
            }
            if (!found && draft.changed)
                throw new v1_1.https.HttpsError('failed-precondition', 'Die frühere Stripe-Anfrage wird noch geprüft. Bitte versuche es später erneut.');
        }
        if (found)
            account = found;
        else {
            // This marker survives a lost provider response or an erasure during
            // account creation. Never silently create another external account.
            await db.runTransaction(async (tx) => {
                var _a;
                const [profile, prior] = await tx.getAll(user, order);
                if (!profile.exists || !((_a = profile.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(initial.createTime)) || profile.get('sellerDisconnecting') ||
                    (profile.get('stripeConnectAccountId') || null) !== (oldId || null) || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid) ||
                    prior.get('state') !== 'creating' || prior.get('id') !== draft.id)
                    throw new v1_1.https.HttpsError('aborted', 'Verkäuferkonto hat sich geändert.');
                tx.set(review, { uid, started: draft.started, state: 'awaiting_result' }, { merge: true });
            });
            try {
                account = await stripe.accounts.create({
                    // Stripe uses the platform's country-specific Connect onboarding settings.
                    type: 'standard', email,
                    metadata: { onboardingId: draft.id },
                }, { idempotencyKey: 'seller-direct-' + draft.id });
            }
            catch (error) {
                if (error.type === 'StripeInvalidRequestError' &&
                    error.code !== 'idempotency_key_in_use') {
                    await db.runTransaction(async (tx) => {
                        const prior = await tx.get(order);
                        if (prior.get('state') === 'creating' && prior.get('id') === draft.id) {
                            tx.update(order, { state: 'rejected' });
                            tx.delete(review);
                        }
                    });
                }
                throw error;
            }
        }
        const linked = await db.runTransaction(async (tx) => {
            var _a;
            const binding = (0, stripeAccountOwner_1.sellerAccountBinding)(account.id);
            const [profile, prior, owner] = await tx.getAll(user, order, binding);
            if (owner.exists && owner.get('uid') !== uid)
                throw new v1_1.https.HttpsError('permission-denied', 'Kontozuordnung widersprüchlich.');
            if (profile.get('stripeConnectAccountId') === account.id && owner.get('uid') === uid && owner.get('status') === 'active')
                return true;
            if (owner.get('status') === 'disconnected' || !profile.exists || !((_a = profile.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(initial.createTime)) || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid) ||
                (profile.get('stripeConnectAccountId') || null) !== (oldId || null) ||
                profile.get('sellerDisconnecting') || prior.get('state') !== 'creating' || prior.get('id') !== draft.id ||
                (replacing && profile.get('pendingWithdrawal'))) {
                tx.set(review, { uid, started: draft.started, accountId: account.id, state: 'unlinked', at: admin.firestore.FieldValue.serverTimestamp() });
                return false;
            }
            if (previous && previous.id !== account.id) {
                const oldBinding = await tx.get((0, stripeAccountOwner_1.sellerAccountBinding)(previous.id));
                if (oldBinding.get('uid') !== uid || oldBinding.get('status') !== 'active')
                    throw new v1_1.https.HttpsError('aborted', 'Die bisherige Kontoverbindung hat sich geändert.');
                tx.update(oldBinding.ref, { status: 'superseded', supersededAt: admin.firestore.FieldValue.serverTimestamp() });
            }
            tx.set(binding, { uid, status: 'active', onboardingId: draft.id, linkedAt: admin.firestore.FieldValue.serverTimestamp() });
            tx.update(user, { isSeller: true, stripeConnectAccountId: account.id,
                sellerDisconnectRequested: admin.firestore.FieldValue.delete(),
                sellerDisconnectRequestedAt: admin.firestore.FieldValue.delete(),
                sellerDisconnectRequestedAccountId: admin.firestore.FieldValue.delete(),
                stripeDirectChargeAccountId: (0, directChargeAccount_1.isDirectChargeAccount)(account) ? account.id : admin.firestore.FieldValue.delete(),
                stripeConnectStatus: (0, directChargeAccount_1.sellerAccountStatus)(account), payoutsEnabled: account.payouts_enabled === true,
                updatedAt: admin.firestore.FieldValue.serverTimestamp() });
            tx.update(order, { state: 'linked', accountId: account.id, consent: input.consent, country: admin.firestore.FieldValue.delete(),
                emailKey: admin.firestore.FieldValue.delete(),
                linkedAt: admin.firestore.FieldValue.serverTimestamp(),
                details: admin.firestore.FieldValue.delete() });
            tx.delete(review);
            return true;
        });
        if (!linked)
            throw new v1_1.https.HttpsError('aborted', 'Verkäuferkonto hat sich geändert.');
    }
    await checkConnection(account.id);
    if (!(0, directChargeAccount_1.isDirectChargeAccount)(account))
        return { accountId: account.id, status: 'reconnect_required' };
    if ((0, directChargeAccount_1.sellerAccountStatus)(account) === 'active')
        return { accountId: account.id, status: 'active' };
    const origin = appOrigin(input.origin, host, 'sellerOnboarding');
    const link = await stripe.accountLinks.create({ account: account.id, type: 'account_onboarding',
        refresh_url: origin + '/?seller_return=refresh&seller_link=' + returnKey(account.id) + '#/seller-onboarding',
        return_url: origin + '/?seller_return=complete#/seller-onboarding' });
    await checkConnection(account.id);
    return { accountId: account.id, url: link.url, status: 'pending' };
}
//# sourceMappingURL=sellerOnboarding.js.map