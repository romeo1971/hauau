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
exports.onboardingDetails = onboardingDetails;
exports.appOrigin = appOrigin;
exports.startSellerOnboarding = startSellerOnboarding;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const node_crypto_1 = require("node:crypto");
const config_1 = require("./config");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const consentVersion = 'stripe-profile-v1';
const text = (value) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : undefined;
function onboardingDetails(profile, input) {
    var _a, _b, _c, _d;
    const { country, email, businessType } = input;
    const company = businessType === 'company';
    const address = { country };
    for (const [field, key, businessKey] of [
        ['line1', 'street', 'businessStreet'], ['postal_code', 'postalCode', 'businessPostalCode'], ['city', 'city', 'businessCity'],
    ]) {
        const value = text((_b = (_a = (company ? profile[businessKey] : undefined)) !== null && _a !== void 0 ? _a : profile[key]) !== null && _b !== void 0 ? _b : (_c = profile.address) === null || _c === void 0 ? void 0 : _c[key]);
        if (value)
            address[field] = value;
    }
    const firstName = text(profile.firstName), lastName = text(profile.lastName), companyName = text((_d = profile.businessName) !== null && _d !== void 0 ? _d : profile.companyName);
    const details = {
        type: 'express', country, email, business_type: company ? 'company' : 'individual',
        capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
        settings: { payouts: { schedule: { interval: 'monthly', monthly_anchor: 28 } } },
        ...(company ? { company: { address, ...(companyName && { name: companyName }) } } :
            { individual: { address, ...(firstName && { first_name: firstName }), ...(lastName && { last_name: lastName }) } }),
    };
    return details;
}
function appOrigin(requested, host) {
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
    if ([configured, 'https://' + project + '.web.app', 'https://' + project + '.firebaseapp.com'].includes(origin.origin))
        return origin.origin;
    if (project === 'hauau-dev' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) && ['http:', 'https:'].includes(origin.protocol))
        return origin.origin;
    return configured;
}
async function startSellerOnboarding(stripe, uid, input, host) {
    var _a;
    const db = admin.firestore(), user = db.collection('users').doc(uid);
    const order = user.collection('sellerOnboarding').doc('current');
    const request = await db.runTransaction(async (tx) => {
        var _a, _b;
        const [profile, prior] = await tx.getAll(user, order);
        if (!profile.exists)
            throw new v1_1.https.HttpsError('not-found', 'Profil fehlt.');
        if (profile.get('sellerDisconnecting'))
            throw new v1_1.https.HttpsError('failed-precondition', 'Die Kontotrennung läuft.');
        if (profile.get('stripeConnectAccountId'))
            return { account: profile.get('stripeConnectAccountId') };
        const country = String((_a = input.country) !== null && _a !== void 0 ? _a : '').trim().toUpperCase(), email = String((_b = input.email) !== null && _b !== void 0 ? _b : '').trim();
        if (input.consent !== consentVersion || !/^[A-Z]{2}$/.test(country) || email.length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !['individual', 'company'].includes(String(input.businessType)))
            throw new v1_1.https.HttpsError('invalid-argument', 'Bitte Kontotyp, Land, E-Mail und Datenübermittlung bestätigen.');
        if (prior.get('state') === 'creating')
            return { draft: prior.data() };
        const draft = { id: (0, node_crypto_1.randomUUID)(), started: Date.now(), state: 'creating', consent: consentVersion,
            details: onboardingDetails({ ...profile.data(), ...(input.businessType === 'company' && text(input.companyName) && { businessName: text(input.companyName) }) }, { country, email, businessType: String(input.businessType) }) };
        tx.set(order, draft);
        return { draft };
    });
    let account;
    if (request.account)
        account = await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, request.account, uid);
    else {
        const draft = request.draft;
        const metadata = { userId: uid, onboardingId: draft.id };
        if (Date.now() - draft.started >= 23 * 3600000) {
            let found;
            for await (const existing of stripe.accounts.list({ created: { gte: Math.floor(draft.started / 1000) - 60 }, limit: 100 })) {
                if (((_a = existing.metadata) === null || _a === void 0 ? void 0 : _a.userId) === uid && existing.metadata.onboardingId === draft.id) {
                    found = existing;
                    break;
                }
            }
            if (!found) {
                // No external account was created during the previous key's lifetime.
                await db.runTransaction(async (tx) => {
                    const prior = await tx.get(order);
                    if (prior.get('state') === 'creating' && prior.get('id') === draft.id)
                        tx.update(order, { state: 'expired' });
                });
                throw new v1_1.https.HttpsError('aborted', 'Bitte die Einrichtung erneut starten.');
            }
            account = found;
        }
        else {
            try {
                account = await stripe.accounts.create({ ...draft.details, metadata }, { idempotencyKey: 'seller-' + draft.id });
            }
            catch (error) {
                if (error.type === 'StripeInvalidRequestError') {
                    await db.runTransaction(async (tx) => {
                        const prior = await tx.get(order);
                        if (prior.get('state') === 'creating' && prior.get('id') === draft.id)
                            tx.update(order, { state: 'rejected' });
                    });
                }
                throw error;
            }
        }
        await db.runTransaction(async (tx) => {
            var _a;
            const [profile, prior] = await tx.getAll(user, order);
            if (profile.get('stripeConnectAccountId') === account.id)
                return;
            if (!profile.exists || profile.get('stripeConnectAccountId') || prior.get('state') !== 'creating' || prior.get('id') !== draft.id)
                throw new v1_1.https.HttpsError('aborted', 'Verkäuferkonto hat sich geändert.');
            tx.update(user, { isSeller: true, businessType: draft.details.business_type, stripeConnectAccountId: account.id,
                ...(((_a = draft.details.company) === null || _a === void 0 ? void 0 : _a.name) && { businessName: draft.details.company.name }),
                stripeConnectStatus: 'pending', payoutsEnabled: false, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
            tx.update(order, { state: 'linked', accountId: account.id, linkedAt: admin.firestore.FieldValue.serverTimestamp(),
                details: admin.firestore.FieldValue.delete() });
        });
    }
    if (account.charges_enabled && account.payouts_enabled)
        return { accountId: account.id, status: 'active' };
    const origin = appOrigin(input.origin, host);
    const link = await stripe.accountLinks.create({ account: account.id, type: 'account_onboarding',
        refresh_url: origin + '/?seller_return=refresh#/seller-onboarding',
        return_url: origin + '/?seller_return=complete#/seller-onboarding' });
    return { accountId: account.id, url: link.url, status: 'pending' };
}
//# sourceMappingURL=sellerOnboarding.js.map