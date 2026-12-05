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
exports.setSellerDisclosure = void 0;
exports.publicSeller = publicSeller;
exports.quotedSeller = quotedSeller;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const crypto_1 = require("crypto");
const sellerOnboarding_1 = require("./sellerOnboarding");
const sellerFees_1 = require("./sellerFees");
// Only these deliberately published fields may leave the seller's profile.
function publicSeller(value) {
    if (!value || typeof value !== 'object')
        return null;
    const raw = value;
    const text = (key, max) => {
        const v = raw[key];
        return typeof v === 'string' && v.trim().length <= max && !/[\x00-\x1f\x7f]/.test(v) ? v.trim() : '';
    };
    const kind = raw.kind, name = text('name', 150);
    if ((kind !== 'trader' && kind !== 'private') || !name)
        return null;
    const party = { kind, name };
    if (kind === 'trader') {
        const street = text('street', 180), postalCode = text('postalCode', 24), city = text('city', 100), country = text('country', 100);
        const email = text('email', 254), phone = text('phone', 50), register = text('register', 220);
        if (!street || !postalCode || !city || !country || !/^\S+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\+?[0-9 ()/.-]{4,50}$/.test(phone))
            return null;
        Object.assign(party, { street, postalCode, city, country, email, phone }, register ? { register } : {});
    }
    const revision = (0, crypto_1.createHash)('sha256').update(JSON.stringify(party)).digest('hex');
    return { ...party, revision };
}
function quotedSeller(profile, revision) {
    const party = publicSeller(profile === null || profile === void 0 ? void 0 : profile.sellerDisclosure);
    if (!party || party.revision !== revision)
        throw new https_1.HttpsError('failed-precondition', 'Seller details changed. Reopen the offer.', { reason: 'seller_changed' });
    return party;
}
exports.setSellerDisclosure = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    const party = publicSeller(data === null || data === void 0 ? void 0 : data.party);
    if ((party === null || party === void 0 ? void 0 : party.kind) !== 'trader' || (data === null || data === void 0 ? void 0 : data.publish) !== true)
        throw new https_1.HttpsError('invalid-argument', 'Confirm complete seller information.');
    const profile = admin.firestore().collection('users').doc(auth.uid);
    return profile.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h;
        const current = await tx.get(profile);
        if (!current.exists)
            throw new https_1.HttpsError('not-found', 'Profile unavailable.');
        await (0, sellerOnboarding_1.verifiedSellerEmail)(auth.uid, party.email);
        const previous = publicSeller(current.get('sellerDisclosure'));
        const stored = current.get('sellerDeclaration');
        const receipts = profile.collection('sellerDeclarations');
        // Restoring a profile document does not remove its declaration receipts.
        const declaration = stored !== null && stored !== void 0 ? stored : (_a = (await tx.get(receipts.orderBy('at', 'desc').limit(1))).docs[0]) === null || _a === void 0 ? void 0 : _a.data();
        const sameParty = (declaration === null || declaration === void 0 ? void 0 : declaration.version) === 'seller-professional-v1' &&
            declaration.name === party.name && ((_b = declaration.register) !== null && _b !== void 0 ? _b : '') === ((_c = party.register) !== null && _c !== void 0 ? _c : '');
        const previousFees = (0, sellerFees_1.hasSellerFeeConsent)(current.data()) ? stored.feeVersion : undefined;
        const feeVersion = previousFees === sellerFees_1.sellerFeeVersion || ((_d = data.fees) === null || _d === void 0 ? void 0 : _d.version) === sellerFees_1.sellerFeeVersion ? sellerFees_1.sellerFeeVersion :
            previousFees === sellerFees_1.legacySellerFeeVersion || ((_e = data.fees) === null || _e === void 0 ? void 0 : _e.version) === sellerFees_1.legacySellerFeeVersion ? sellerFees_1.legacySellerFeeVersion : sellerFees_1.sellerFeeVersion;
        const needsConsent = previousFees !== feeVersion;
        if (stored && sameParty && (previous === null || previous === void 0 ? void 0 : previous.revision) === party.revision && !needsConsent)
            return { revision: party.revision };
        if (((_f = previous === null || previous === void 0 ? void 0 : previous.revision) !== null && _f !== void 0 ? _f : null) !== ((_g = data.previousRevision) !== null && _g !== void 0 ? _g : null))
            throw new https_1.HttpsError('aborted', 'Seller details changed.');
        const at = admin.firestore.FieldValue.serverTimestamp();
        if (declaration && !sameParty)
            throw new https_1.HttpsError('failed-precondition', 'The confirmed legal seller cannot be changed.');
        const feeReceipt = profile.collection('sellerFeeDeclarations').doc(feeVersion);
        if (needsConsent && !(await tx.get(feeReceipt)).exists) {
            const input = data.fees;
            const locale = (0, sellerFees_1.sellerFeeTextLocale)(input === null || input === void 0 ? void 0 : input.locale, input === null || input === void 0 ? void 0 : input.text, feeVersion);
            if ((input === null || input === void 0 ? void 0 : input.version) !== feeVersion || input.accepted !== true || !locale)
                throw new https_1.HttpsError('failed-precondition', 'Bitte bestätige die Verkaufsgebühren.');
            tx.create(feeReceipt, { uid: auth.uid, name: party.name, version: feeVersion, accepted: true,
                ...(feeVersion === sellerFees_1.sellerFeeVersion && { negotiatedLicenseRates: 'per_society_download_type_and_billing_country' }),
                commissionPercent: 10, minimumCommissionCents: 7, paymentFees: 'allocated_actual_stripe_fee', gema: 'as_applicable',
                commissionRounding: 'ceil_minor_unit_per_seller_basket', minimumScope: 'seller_subtotal', minimumFxRate: 'pre_checkout_ecb',
                licenseRounding: 'sum_exact_work_royalties_then_ceil_per_seller',
                roundingDifference: 'additional_platform_fee', textHash: (0, crypto_1.createHash)('sha256').update(input.text).digest('hex'),
                statement: feeVersion === sellerFees_1.sellerFeeVersion ? input.text : "Ich akzeptiere die folgenden Abzüge vom Verkaufserlös. hauau erhält 10 % der Bruttosumme der Artikel des jeweiligen Verkäufers im Warenkorb, mindestens 0,07 €. GEMA-Beträge und Mindestvergütungen werden je Werk berechnet. Pro Verkäufer werden Provision und Lizenzsumme jeweils einmal auf volle Cent aufgerundet. Die GEMA erhält den exakten Lizenzbetrag. Rundungsdifferenzen erhält hauau. Die tatsächliche Stripe-Zahlungsgebühr wird im Verhältnis der Verkaufssummen auf die Verkäufer verteilt. Für die Umrechnung des Mindestbetrags gilt der vor dem Checkout festgelegte EZB-Kurs.",
                locale, text: input.text, at });
        }
        if (!declaration) {
            const input = data.declaration;
            if ((input === null || input === void 0 ? void 0 : input.version) !== 'seller-professional-v1' || input.accepted !== true ||
                typeof input.text !== 'string' || input.text.length < 15 || input.text.length > 1500 ||
                typeof input.locale !== 'string' || !/^[a-z]{2}(-[A-Za-z]+)?$/.test(input.locale))
                throw new https_1.HttpsError('failed-precondition', 'Confirm the professional seller declaration.');
            const receipt = receipts.doc();
            const evidence = { uid: auth.uid, accepted: true, version: input.version, locale: input.locale, text: input.text,
                statement: 'Ich bestätige, dass ich auf hauau im Rahmen meiner selbstständigen beruflichen oder gewerblichen Tätigkeit verkaufe oder dazu berechtigt bin, für das angegebene Unternehmen zu verkaufen.',
                name: party.name, register: (_h = party.register) !== null && _h !== void 0 ? _h : '', receipt: receipt.id, at };
            tx.create(receipt, evidence);
            tx.update(profile, { sellerDeclaration: { ...evidence, feeVersion } });
        }
        else if (!stored || needsConsent) {
            tx.update(profile, { sellerDeclaration: { ...declaration, feeVersion } });
        }
        tx.update(profile, { sellerDisclosure: party, sellerDisclosureConfirmedAt: at });
        return { revision: party.revision };
    });
});
//# sourceMappingURL=sellerDisclosure.js.map