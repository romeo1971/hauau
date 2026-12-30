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
exports.campaignMediaCheckout = void 0;
exports.startCampaignCart = startCampaignCart;
exports.updateCartMusicRefund = updateCartMusicRefund;
exports.settleCampaignCart = settleCampaignCart;
exports.claimCart = claimCart;
exports.reconcileBuyerCart = reconcileBuyerCart;
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const mediaBuyerAccess_1 = require("./mediaBuyerAccess");
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const config_1 = require("./config");
const campaignOffers_1 = require("./campaignOffers");
const campaignSeats_1 = require("./campaignSeats");
const mediaPricing_1 = require("./mediaPricing");
const avatarBundleOffers_1 = require("./avatarBundleOffers");
const avatarBundleLimits_1 = require("./avatarBundleLimits");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const campaignCartMediaTax_1 = require("./campaignCartMediaTax");
const mediaDuplicatePayment_1 = require("./mediaDuplicatePayment");
const marketWallet_1 = require("./marketWallet");
const mediaCreditStaging_1 = require("./mediaCreditStaging");
const sellerDisclosure_1 = require("./sellerDisclosure");
const mediaTimeline_1 = require("./mediaTimeline");
const sellerOnboarding_1 = require("./sellerOnboarding");
const libraryDelivery_1 = require("./libraryDelivery");
const mediaCheckout_1 = require("./mediaCheckout");
const mediaCheckoutReservation_1 = require("./mediaCheckoutReservation");
const mediaMoment_1 = require("./mediaMoment");
const invoiceBasis_1 = require("./invoiceBasis");
const campaignCartAmounts_1 = require("./campaignCartAmounts");
const mediaCheckoutScope_1 = require("./mediaCheckoutScope");
const mediaDirectFees_1 = require("./mediaDirectFees");
const mediaCheckoutBasket_1 = require("./mediaCheckoutBasket");
const mediaCartQuote_1 = require("./mediaCartQuote");
const mediaConnectSettlement_1 = require("./mediaConnectSettlement");
const mediaCardAuthentication_1 = require("./mediaCardAuthentication");
const mediaSellerTax_1 = require("./mediaSellerTax");
const purchaseConfirmation_1 = require("./purchaseConfirmation");
const mediaPlatformCartAmounts_1 = require("./mediaPlatformCartAmounts");
const mediaReferenceRates_1 = require("./mediaReferenceRates");
const mediaDirectAdjustments_1 = require("./mediaDirectAdjustments");
const campaignInvoices_1 = require("./campaignInvoices");
const db = () => admin.firestore(), now = () => admin.firestore.FieldValue.serverTimestamp();
const fail = (msg) => new functions.https.HttpsError('failed-precondition', msg);
const expiredCheckout = () => new functions.https.HttpsError('failed-precondition', 'Checkout abgelaufen. Warenkorb erneut öffnen.', { reason: 'checkout_expired' });
function reviewedCart(cart) {
    var _a;
    if (cart.reason !== 'music_review')
        return fail('Diese Zahlung wird geprüft.');
    const status = (_a = cart.refundStatus) !== null && _a !== void 0 ? _a : 'pending';
    return new functions.https.HttpsError('failed-precondition', status === 'succeeded' ? 'Die Zahlung wurde vollständig erstattet.' :
        ['pending', 'requires_action'].includes(status) ? 'Die Erstattung deiner Zahlung wird bearbeitet.' : 'Die Erstattung wird vom Kundenservice geprüft.', { reason: 'music_refund', status });
}
const cartRef = (id) => db().collection('campaignMediaOrders').doc(id);
const userRef = (uid) => db().collection('users').doc(uid);
const usesRetiredCurrency = (cart) => !(0, mediaPricing_1.currentMediaCurrency)(cart.currency) || cart.lines.some(l => !(0, mediaPricing_1.currentMediaCurrency)(l.currency));
const mailHash = (email) => (0, mediaPricing_1.mediaKey)(['checkout-email', email.trim().toLowerCase()]);
const validKey = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
// A bundle carries its price once. Keep the saved cart's original rounding
// policy, then compare the final proceeds once per seller across all slots.
function creditPlan(cart, sellers) {
    var _a;
    const legacy = cart.total && cart.creditCartFeePolicy ?
        (0, mediaDirectFees_1.allocateCreditCartFees)(cart.lines.flatMap((line, i) => line.unit ? [{ id: String(i), amountMinor: line.unit }] : [])) : null;
    const current = cart.sellerCreditFeePolicy ? (0, mediaPlatformCartAmounts_1.sellerCartFees)(cart.lines.filter(line => line.unit).map(line => {
        var _a;
        return ({
            id: line.stage + ((_a = line.position) !== null && _a !== void 0 ? _a : ''), sellerId: line.sellerId, gross: line.unit, royaltyMicros: 0
        });
    })) : undefined;
    const net = new Map();
    const charges = cart.lines.map((line, i) => {
        var _a, _b, _c, _d;
        if (!line.unit)
            return {};
        const sellerCartFee = current === null || current === void 0 ? void 0 : current.get(line.stage + ((_a = line.position) !== null && _a !== void 0 ? _a : ''));
        const fee = (_b = sellerCartFee !== null && sellerCartFee !== void 0 ? sellerCartFee : legacy === null || legacy === void 0 ? void 0 : legacy.get(String(i))) !== null && _b !== void 0 ? _b : (0, mediaDirectFees_1.roundedSaleFees)(line.unit, 0, (_c = cart.minimumFeeCents) !== null && _c !== void 0 ? _c : 0, marketWallet_1.mediaCommissionBps);
        net.set(line.sellerId, ((_d = net.get(line.sellerId)) !== null && _d !== void 0 ? _d : 0) + (0, marketWallet_1.creditSaleProceeds)(line.unit, fee));
        return sellerCartFee ? { sellerCartFee } : { creditFee: fee };
    });
    for (const [id, amount] of net) {
        const profile = (_a = sellers.get(id)) === null || _a === void 0 ? void 0 : _a.data();
        if (!profile || !(0, marketWallet_1.creditSaleCovered)(profile, amount))
            return null;
    }
    return charges;
}
async function receiptFor(tx, uid, item) {
    return (0, mediaPricing_1.scopedReceipt)(tx, userRef(uid).collection('purchased_media'), item.key, item.documentId, item.sourceCreated, [], item.sourceCreatedAt);
}
async function purchaseFor(tx, uid, offer, receipt) {
    if (receipt.exists)
        return receipt;
    const legacy = await tx.get(userRef(uid).collection('purchased_media').doc(offer.mediaId));
    return await (0, mediaPricing_1.legacyOwnership)(tx, legacy, offer, true) ? legacy : receipt;
}
async function recentPurchase(tx, uid, line, receipt) {
    var _a, _b, _c, _d, _e, _f;
    const version = (0, campaignSeats_1.sourceVersion)(line);
    const recent = await tx.get(userRef(uid).collection('recentCampaignPurchases').doc(version));
    const purchase = receipt.get('purchasedAt');
    const time = Math.max(Number(recent.get('paidAt')) || 0, typeof purchase === 'number' ? purchase : ((_a = purchase === null || purchase === void 0 ? void 0 : purchase.toMillis) === null || _a === void 0 ? void 0 : _a.call(purchase)) || 0);
    // A delayed charge may only just have granted a new copy. Keep the actual
    // payment date for display and check the commit time for the retry window.
    if (Math.max(time, (_c = (_b = recent.updateTime) === null || _b === void 0 ? void 0 : _b.toMillis()) !== null && _c !== void 0 ? _c : 0) <= Date.now() - 300000)
        return;
    // A second sale can have the same timestamp. The marker revision also changes
    // when another copy is granted without replacing the canonical receipt.
    const prior = (0, mediaPricing_1.mediaKey)([uid, version, String(time), receipt.id, (_d = receipt.get('transactionId')) !== null && _d !== void 0 ? _d : '', String((_e = recent.updateTime) === null || _e === void 0 ? void 0 : _e.seconds), String((_f = recent.updateTime) === null || _f === void 0 ? void 0 : _f.nanoseconds)]);
    return { version, paidAt: time, prior };
}
function requireConfirmed(items, recent, scope, currency, confirmed) {
    // Read each prior purchase once but confirm every billable placement.
    const lines = items.flatMap(item => {
        var _a;
        const previous = recent.get(item.key);
        if (!previous)
            return [];
        const { prior, version, paidAt } = previous, position = (_a = item.position) !== null && _a !== void 0 ? _a : null, unit = item.unit;
        const confirmation = (0, mediaPricing_1.mediaKey)([scope, prior, String(position), String(unit), currency]);
        return confirmed.includes(confirmation) ? [] : [{ name: item.mediaName, position, version, unit, currency, paidAt, confirmation }];
    });
    if (lines.length)
        throw new functions.https.HttpsError('already-exists', 'Vor weniger als fünf Minuten gekauft.', { reason: 'recent_purchase', name: lines[0].name, lines });
}
function checkoutBase() {
    return (process.env.APP_URL || 'https://' + (0, config_1.activeProjectId)() + '.web.app').replace(/\/$/, '');
}
// An unpaid checkout from before rights classification can keep its old price only
// if the same staged files are distributable without adding license/tax terms.
async function mayResumeUnlicensedCart(tx, cart) {
    for (const line of cart.lines) {
        try {
            const offer = await (0, mediaPricing_1.readMediaOffer)(tx, line, 'historical');
            if ((0, campaignSeats_1.sourceVersion)(offer) !== (0, campaignSeats_1.sourceVersion)(line) || !await (0, mediaMusicLicense_1.permitsMusicSample)(offer, line.generation))
                return false;
        }
        catch (error) {
            if (['not-found', 'failed-precondition', 'invalid-argument'].includes(error.code))
                return false;
            throw error;
        }
    }
    return true;
}
function basketQuote(cart) {
    var _a, _b, _c;
    const paid = cart.lines.filter(line => line.unit > 0);
    const snapshot = (0, mediaPricing_1.mediaKey)([cart.signature, cart.currency, (_c = (_a = cart.stripeAccount) !== null && _a !== void 0 ? _a : (_b = cart.platformPrice) === null || _b === void 0 ? void 0 : _b.quoteId) !== null && _c !== void 0 ? _c : '', ...cart.lines.map(l => {
            var _a, _b, _c, _d, _e;
            return JSON.stringify([
                l.key, (0, campaignSeats_1.sourceVersion)(l), l.sellerId, l.unit, l.currency, l.generation,
                (_a = l.musicRights) === null || _a === void 0 ? void 0 : _a.receiptId,
                (_b = l.musicLicense) === null || _b === void 0 ? void 0 : _b.contractRevision,
                (_c = l.bundle) === null || _c === void 0 ? void 0 : _c.id,
                (_d = l.bundle) === null || _d === void 0 ? void 0 : _d.revision,
                (_e = l.consent) === null || _e === void 0 ? void 0 : _e.seller.revision,
                l.issuer, l.mediaName
            ]);
        })]);
    return { snapshot, sellerId: paid[0].sellerId, account: cart.stripeAccount, currency: cart.currency, total: cart.total,
        files: cart.lines.map(l => l.key), lines: cart.lines.flatMap((l, i) => l.unit ? [{ id: String(i), amountMinor: l.unit }] : []) };
}
async function startCampaignCart(uid, data, client = mediaCheckout_1.getMediaStripe, ip = 'local', origin, control, orderEmail) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
    const bundleCheckout = (data === null || data === void 0 ? void 0 : data.action) === 'startAvatarBundle', guestCheckout = (data === null || data === void 0 ? void 0 : data.action) === 'startAvatarGuest';
    const signedCart = (data === null || data === void 0 ? void 0 : data.action) === 'startAvatarCart';
    const avatarCheckout = bundleCheckout || guestCheckout || signedCart;
    if (signedCart && (!uid || data.campaignId))
        throw fail('Für diesen Warenkorb bitte anmelden.');
    if (guestCheckout && (uid || data.method !== 'stripe' || data.campaignId))
        throw fail('Gastzahlung nur für öffentliche Avatar-Angebote möglich.');
    if (bundleCheckout) {
        if (data.campaignId || !(0, mediaPricing_1.validMediaId)(data.bundleId))
            throw fail('Ungültiges Bundle.');
        data = { ...data, items: [{ avatarId: data.avatarId, bundleId: data.bundleId, revision: data.revision, amount: data.amount,
                    currency: data.currency, expectedCredits: data.expectedCredits, sellerRevision: data.sellerRevision, deliveryConsent: data.deliveryConsent }] };
    }
    if (!/^[\da-f-]{36}$/.test(data === null || data === void 0 ? void 0 : data.requestId) || !Array.isArray(data.items) || !data.items.length || data.items.length > (signedCart ? 40 : 4) ||
        signedCart && data.items.filter((item) => item === null || item === void 0 ? void 0 : item.bundleId).length > 4 ||
        !['stripe', 'credits'].includes(data.method))
        throw fail('Ungültiger Warenkorb.');
    const method = data.method;
    if (method === 'credits' && !uid)
        throw new functions.https.HttpsError('unauthenticated', 'Für Credits bitte anmelden.');
    const campaign = avatarCheckout ? null : (0, campaignOffers_1.campaignRef)(data.campaignId);
    const ref = cartRef((0, mediaPricing_1.mediaKey)(['cart', uid || 'guest', data.requestId]));
    const positioned = data.items.some((i) => (i === null || i === void 0 ? void 0 : i.position) !== undefined);
    if (avatarCheckout && (positioned || data.items.some((i) => !i || (i.campaignId && (i.bundleId || !(0, mediaPricing_1.validMediaId)(i.campaignId))) ||
        (i.bundleId != null ? !(0, mediaPricing_1.validMediaId)(i.bundleId) || !(0, mediaPricing_1.validMediaId)(i.avatarId) : !signedCart && !i.campaignId && (!i.playlistId || !i.itemId)))))
        throw fail('Veröffentlichter Titel fehlt.');
    if (!avatarCheckout && data.items.some((i) => (i === null || i === void 0 ? void 0 : i.bundleId) != null))
        throw fail('Bundles sind nur im Avatar-Angebot erhältlich.');
    if (data.items.some((i) => !i || typeof i !== 'object' || (positioned &&
        (!Number.isInteger(i.position) || i.position < 1 || i.position > 4 || !validKey(i.version)))))
        throw fail('Ungültige Platzzuordnung.');
    if (positioned && new Set(data.items.map((i) => i.position)).size !== data.items.length)
        throw fail('Platz mehrfach ausgewählt.');
    const inputs = [...data.items].sort((a, b) => { var _a, _b; return positioned ? a.position - b.position : String((_a = a.bundleId) !== null && _a !== void 0 ? _a : a.documentId).localeCompare(String((_b = b.bundleId) !== null && _b !== void 0 ? _b : b.documentId)); });
    // Keep the original signature for clients resuming an existing checkout without positions.
    const signature = (0, mediaPricing_1.mediaKey)([(_a = campaign === null || campaign === void 0 ? void 0 : campaign.id) !== null && _a !== void 0 ? _a : 'avatar-guest', method, ...inputs.map(i => i.bundleId ? JSON.stringify(['bundle', i.avatarId, i.bundleId, i.revision, i.amount, i.currency, i.expectedCredits, i.sellerRevision, i.deliveryConsent]) : JSON.stringify([i.avatarId, i.documentId, i.mediaType, i.mediaId,
            i.amount, i.currency, i.expectedCredits, i.sellerRevision, i.deliveryConsent, ...(positioned ? [i.position, i.version] : []), ...(avatarCheckout ? [i.playlistId, i.itemId] : []), ...(i.campaignId ? [i.campaignId] : []), ...(i.timelineVersion ? [i.timelineVersion] : [])]))]);
    // Stripe allocates a fresh child ID during each preview. Bind consent to
    // the stable parent attempt, including the displayed conversion, instead.
    const repeatScope = (0, mediaPricing_1.mediaKey)([(_b = control === null || control === void 0 ? void 0 : control.id) !== null && _b !== void 0 ? _b : ref.id, signature, (_d = (_c = control === null || control === void 0 ? void 0 : control.price) === null || _c === void 0 ? void 0 : _c.quoteId) !== null && _d !== void 0 ? _d : '']);
    const confirmed = campaign ? (_e = data.repeatConfirmations) !== null && _e !== void 0 ? _e : [] : [];
    if (!Array.isArray(confirmed) || confirmed.length > inputs.length || !confirmed.every(validKey))
        throw fail('Ungültige Kaufbestätigung.');
    const cart = await (0, mediaCheckoutReservation_1.withCartCheck)(client, () => db().runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m;
        if (uid && !(control === null || control === void 0 ? void 0 : control.quoteOnly) && await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw fail('Konto nicht verfügbar.');
        const stored = await tx.get(ref), old = stored.data();
        if (old) {
            if (old.basketId !== (control === null || control === void 0 ? void 0 : control.id) || old.signature !== signature || old.campaign !== ((_a = campaign === null || campaign === void 0 ? void 0 : campaign.id) !== null && _a !== void 0 ? _a : null) || old.uid !== (uid || null) ||
                (method === 'stripe' && old.currency === 'eur' && (data.expectedTotal !== undefined || old.processingCents) && data.expectedTotal !== old.total))
                throw fail('Warenkorb wurde geändert.');
            if (old.state === 'expired' && old.reason === 'credit_sale_unavailable')
                throw (0, marketWallet_1.creditSaleUnavailable)();
            if (old.state === 'expired' || old.state === 'open' && old.method === 'credits' && Date.now() / 1000 >= old.expires)
                throw expiredCheckout();
            if (old.state === 'review')
                throw reviewedCart(old);
            if (old.state === 'open' && Date.now() / 1000 >= old.expires && !old.session)
                throw new mediaCheckoutReservation_1.PendingCart(stored);
            return old;
        }
        if (control && !control.quoteOnly) {
            const basket = await tx.get(db().collection('mediaCheckoutBaskets').doc(control.id));
            if (!basket.exists || basket.get('expiredGroup') === ref.id)
                throw expiredCheckout();
        }
        // Historical basket children retain their original direct-charge scope.
        // Older single-currency clients can still start a new platform checkout.
        const newPlatform = method === 'stripe' && (!control || !!control.price);
        const limitRef = db().collection('campaignCheckoutThrottle').doc((0, mediaPricing_1.mediaKey)(['cart', uid || ip]));
        const limit = control ? undefined : await tx.get(limitRef);
        const hour = Math.floor(Date.now() / 3600000), count = (limit === null || limit === void 0 ? void 0 : limit.get('hour')) === hour ? limit.get('count') : 0;
        if (count >= 30)
            throw new functions.https.HttpsError('resource-exhausted', 'Bitte später erneut versuchen.');
        const expiresTomorrow = Date.now() + 86400000;
        let deadline = campaign ? Math.min(expiresTomorrow, ((_b = (await tx.get(campaign)).data()) === null || _b === void 0 ? void 0 : _b.end) || 0) : expiresTomorrow;
        const lines = [], keys = new Set(), recent = new Map();
        const sellerProfiles = new Map();
        const expanded = [], bundles = new Set(), bundleFiles = new Set();
        for (const [inputIndex, input] of inputs.entries()) {
            if (input.bundleId) {
                const bundle = await (0, avatarBundleOffers_1.readAvatarBundle)(tx, await tx.get(db().collection('avatars').doc(input.avatarId).collection('bundles').doc(input.bundleId)));
                if (bundle.revision !== input.revision)
                    throw fail('Das Bundle wurde geändert.');
                const key = JSON.stringify([bundle.avatarId, bundle.bundleId]);
                if (bundles.has(key))
                    throw fail('Bundle mehrfach ausgewählt.');
                bundles.add(key);
                if (uid && await (0, mediaBuyerAccess_1.ownsBundle)(tx, await tx.get((0, avatarBundleOffers_1.bundleReceipt)(uid, bundle.avatarId, bundle.bundleId, bundle.revision))))
                    throw new functions.https.HttpsError('already-exists', 'Dieses Bundle gehört dir bereits.');
                (0, mediaPricing_1.checkMediaQuote)(bundle.price, input.amount, input.currency);
                if (method === 'credits')
                    (0, mediaPricing_1.checkedCreditPrice)(bundle.price, input.expectedCredits);
                for (const [index, file] of bundle.files.entries()) {
                    if (bundleFiles.has(file.key))
                        throw fail('Diese Bundles enthalten dieselbe Datei.');
                    bundleFiles.add(file.key);
                    const member = { id: bundle.bundleId, title: bundle.title, revision: bundle.revision, index, inputIndex };
                    const price = index === 0 ? bundle.price : { price: 0, cents: 0, credits: 0, currency: bundle.price.currency };
                    expanded.push({ offer: { ...file, ...price }, input, inputIndex, bundle: member });
                }
            }
            else {
                const offer = await (0, mediaPricing_1.readMediaOffer)(tx, input);
                (0, mediaPricing_1.requireSingleOffer)(offer);
                expanded.push({ offer, input, inputIndex });
            }
        }
        if (expanded.length > avatarBundleLimits_1.maxBundleFiles)
            throw fail('Ein Warenkorb kann höchstens ' + avatarBundleLimits_1.maxBundleFiles + ' Dateien enthalten.');
        // At fulfillment every file can create a receipt, moment and recent-purchase marker.
        // Each sale can also create the invoice, seller/charge/campaign entries and license booking.
        if (signedCart && 3 * expanded.length + 7 * inputs.length + bundles.size + 8 > 500)
            throw fail('Für diese Anzahl an Dateien und Angeboten bitte den Warenkorb aufteilen.');
        for (const { offer, input, inputIndex, bundle } of expanded) {
            if (positioned ? input.version !== (0, campaignSeats_1.sourceVersion)(offer) : !bundle && (keys.has(offer.key) || bundleFiles.has(offer.key)))
                throw fail('Medium geändert oder mehrfach ausgewählt.');
            if (campaign) {
                if (!await (0, campaignOffers_1.campaignAccess)(tx, campaign.id, offer, undefined, input.position))
                    throw fail('Angebot an diesem Platz nicht verfügbar.');
            }
            else if (avatarCheckout && input.campaignId) {
                if (input.timelineVersion && input.timelineVersion !== (0, campaignSeats_1.sourceVersion)(offer))
                    throw fail('Angebot geändert.');
                if (!await (0, campaignOffers_1.campaignAccess)(tx, input.campaignId, offer))
                    throw fail('Kampagnenangebot nicht verfügbar.');
                deadline = Math.min(deadline, (_c = (await tx.get((0, campaignOffers_1.campaignRef)(input.campaignId))).get('end')) !== null && _c !== void 0 ? _c : expiresTomorrow);
            }
            else if (!bundle && !(await (0, mediaTimeline_1.publishedItems)(tx, signedCart ? uid : null, offer.avatar, input, offer)).length) {
                throw fail('Dieses Angebot ist im öffentlichen Avatar-Profil nicht mehr verfügbar.');
            }
            keys.add(offer.key);
            if (!bundle)
                (0, mediaPricing_1.checkMediaQuote)(offer, input.amount, input.currency);
            if (uid && offer.sellerId === uid && offer.cents)
                throw fail('Keine Eigenkäufe.');
            if (!sellerProfiles.has(offer.sellerId))
                sellerProfiles.set(offer.sellerId, await tx.get(userRef(offer.sellerId)));
            const profile = sellerProfiles.get(offer.sellerId).data();
            if (offer.cents)
                (0, mediaTimeline_1.requireReadySeller)(profile, offer);
            const consent = offer.cents ? (0, marketWallet_1.digitalConsent)(input, (0, sellerDisclosure_1.quotedSeller)(profile, input.sellerRevision)) : null;
            const licensedSingle = !bundle && offer.currency === 'eur' && ((0, mediaMusicLicense_1.needsMusicTariff)((_d = offer.musicRights) === null || _d === void 0 ? void 0 : _d.kind) || !!(0, mediaMusicLicense_1.directSaleTerritories)(offer.musicRights));
            const minimum = newPlatform || (campaign || input.campaignId) && offer.currency === 'eur' ? 1 : licensedSingle ? 50 : 200;
            const unit = method === 'credits' ? (0, mediaPricing_1.checkedCreditPrice)(offer, bundle && bundle.index > 0 ? 0 : input.expectedCredits) : offer.cents ? (0, mediaPricing_1.stripeUnitAmount)(offer, minimum) : 0;
            const original = (0, mediaMoment_1.creditSourcePath)(offer);
            const externalOriginal = !original && signedCart && !bundle && (!unit || method === 'stripe' && !newPlatform) && /^https?:\/\//i.test(offer.mediaUrl);
            if (!original && !externalOriginal)
                throw fail(unit ? mediaMoment_1.missingPaidOriginal : 'Die Datei steht für einen geschützten Download nicht bereit.');
            const existing = lines.find(l => l.key === offer.key);
            const generation = (_e = existing === null || existing === void 0 ? void 0 : existing.generation) !== null && _e !== void 0 ? _e : (original ? String((await (0, mediaMoment_1.creditSourceMetadata)(original)).generation) : '');
            const musicLicense = await (0, mediaMusicLicense_1.quoteMusicLicense)(tx, [offer], { buyerId: uid !== null && uid !== void 0 ? uid : null, grossCents: unit, currency: offer.currency,
                method, bundle: !!bundle, sellerAccount: profile === null || profile === void 0 ? void 0 : profile.stripeConnectAccountId, generation });
            const { avatar, ...rest } = offer;
            const price = (_f = control === null || control === void 0 ? void 0 : control.price) === null || _f === void 0 ? void 0 : _f.items[data.items.indexOf(input)];
            if (price && (!bundle || !bundle.index) && (price.amountMinor !== unit || price.currency !== offer.currency || musicLicense && ((_g = control === null || control === void 0 ? void 0 : control.price) === null || _g === void 0 ? void 0 : _g.chargeCurrency) !== 'eur'))
                throw fail('Der bestätigte Produktpreis hat sich geändert.');
            const line = { ...rest, ...(bundle && { bundle }), ...(method === 'credits' && { inputIndex }), ...(musicLicense && { musicLicense }), ...(positioned && { position: input.position }),
                ...(avatarCheckout && input.campaignId && { campaignSource: input.campaignId }),
                ...(method === 'stripe' && unit > 0 && { issuer: newPlatform ? (0, mediaConnectSettlement_1.connectDestination)(profile === null || profile === void 0 ? void 0 : profile.stripeConnectAccountId) : (0, mediaCheckoutScope_1.sellerCheckoutAccount)(profile) }),
                ...(externalOriginal && { externalOriginal: true }), stage: (0, mediaPricing_1.mediaKey)([ref.id, offer.key]), generation, unit: price && unit ? price.chargeMinor : unit, consent };
            if (uid && !existing) {
                if (!bundle) {
                    const purchase = await purchaseFor(tx, uid, offer, await receiptFor(tx, uid, line));
                    if (signedCart && purchase.exists)
                        throw new functions.https.HttpsError('already-exists', 'Dieses Medium gehört dir bereits.');
                    if (campaign || data.confirmRepeat !== true)
                        recent.set(line.key, await recentPurchase(tx, uid, line, purchase));
                }
                if (await (0, mediaCheckoutReservation_1.currentOrder)(tx, uid, offer))
                    throw fail('Für dieses Medium ist bereits ein Checkout offen.');
            }
            lines.push(line);
        }
        const currency = method === 'credits' ? 'eur' : (((_h = control === null || control === void 0 ? void 0 : control.price) === null || _h === void 0 ? void 0 : _h.chargeCurrency) || ((_j = lines.find(l => l.unit)) === null || _j === void 0 ? void 0 : _j.currency) || lines[0].currency);
        requireConfirmed(lines, recent, repeatScope, method === 'credits' ? 'credits' : currency, confirmed);
        if (method === 'stripe' && !(control === null || control === void 0 ? void 0 : control.price) && lines.some(l => l.unit && l.currency !== currency))
            throw fail('Für eine Kartenzahlung müssen die Medien dieselbe Währung haben.');
        const subtotal = lines.reduce((sum, l) => sum + l.unit, 0), expires = Math.floor(deadline / 1000);
        if (method === 'stripe' && currency === 'eur' && subtotal < 50)
            throw fail('Kartenzahlung ist ab 0,50 € Warenwert möglich.');
        const total = subtotal;
        if ((avatarCheckout || (method === 'stripe' && currency === 'eur')) && data.expectedTotal !== total)
            throw fail('Der Gesamtpreis hat sich geändert. Bitte die Kasse neu laden.');
        if (!Number.isSafeInteger(total) || method === 'stripe' && (!total || expires <= Date.now() / 1000 + 1810))
            throw fail('Kartenzahlung für diese Auswahl nicht verfügbar.');
        const sellers = new Set(lines.filter(line => line.unit > 0).map(line => line.sellerId));
        if (method === 'stripe' && !newPlatform && sellers.size !== 1)
            throw new functions.https.HttpsError('failed-precondition', 'Bitte jeden Verkäufer getrennt bezahlen.', { reason: 'multiple_sellers' });
        const seller = [...sellers][0], account = method === 'stripe' && !newPlatform ? (0, mediaCheckoutScope_1.sellerCheckoutAccount)((_k = sellerProfiles.get(seller)) === null || _k === void 0 ? void 0 : _k.data()) : undefined;
        const price = (_l = control === null || control === void 0 ? void 0 : control.price) !== null && _l !== void 0 ? _l : (newPlatform ? await (0, mediaCartQuote_1.makeCartPriceQuote)(inputs.map(i => ({ amount: i.amount, currency: (0, mediaPricing_1.mediaCurrency)(i.currency) })), ref.id, currency) : undefined);
        // Stripe may settle even a EUR charge in the platform's USD balance. Freeze
        // the contractual EUR-minimum conversion before authorization in either case.
        const usdValuation = price ? await (0, mediaReferenceRates_1.mediaReferenceRate)('usd') : undefined;
        if (newPlatform)
            (0, mediaPlatformCartAmounts_1.checkSellerFeeCoverage)(lines.map(l => { var _a, _b; return ({ sellerId: l.sellerId, gross: l.unit, royaltyMicros: (_b = (_a = l.musicLicense) === null || _a === void 0 ? void 0 : _a.minimumMicros) !== null && _b !== void 0 ? _b : 0 }); }), (price === null || price === void 0 ? void 0 : price.chargeCurrency) === 'usd' && usdValuation ? usdValuation.unitsPerEuroMicros / 1000000 : 1);
        const challengeDirectCart = !!account && lines.some(l => { var _a; return ((_a = l.musicLicense) === null || _a === void 0 ? void 0 : _a.schema) === 'society-download-v1' || (0, mediaMusicLicense_1.directSaleTerritories)(l.musicRights); });
        const result = { musicRightsChecked: true, ...(challengeDirectCart && { challengeDirectCart: true }), minimumFeeCents: marketWallet_1.mediaMinimumFeeCents, ...(account && { stripeAccount: account, commissionBps: marketWallet_1.mediaCommissionBps }),
            ...(control && { basketId: control.id }), ...(price && { platformPrice: price, connectSettlementVersion: 1, commissionBps: marketWallet_1.mediaCommissionBps }),
            ...(usdValuation && { usdValuation }),
            ...(method === 'credits' && { sellerCreditFeePolicy: true }), uid: uid || null, method, campaign: (_m = campaign === null || campaign === void 0 ? void 0 : campaign.id) !== null && _m !== void 0 ? _m : null, signature, lines, total, currency, base: checkoutBase(),
            ...((avatarCheckout || control) && { returnBase: (0, sellerOnboarding_1.appOrigin)(data.origin, origin) }), expires, state: 'open' };
        if (control === null || control === void 0 ? void 0 : control.quoteOnly)
            return result;
        if (method === 'credits' && !creditPlan(result, sellerProfiles))
            throw (0, marketWallet_1.creditSaleUnavailable)();
        if (control && basketQuote(result).snapshot !== control.snapshot)
            throw fail('Das Angebot hat sich seit dem Warenkorbstart geändert.');
        if (account)
            result.directFees = await (0, mediaDirectFees_1.reserveDirectFees)(tx, { orderKey: ref.id, sellerId: seller, account, currency,
                ...(control && { basket: { id: control.id, group: ref.id } }),
                lines: lines.flatMap((line, i) => line.unit ? [{ id: String(i), amountMinor: line.unit, ...(line.musicLicense && { musicLicense: line.musicLicense }) }] : []) });
        tx.create(ref, { ...result, ...(total > 0 && { contractSnapshot: (0, purchaseConfirmation_1.purchaseContract)(uid ? orderEmail : undefined) }),
            ...(method === 'stripe' && total > 0 && { sellerDestinations: [...new Set(lines.flatMap(l => l.unit && l.issuer ? [l.issuer] : []))] }), createdAt: now() });
        if (uid && method === 'stripe')
            for (const key of keys) {
                tx.set(db().collection('campaignBuyerReservations').doc((0, mediaPricing_1.mediaKey)([uid, key])), { order: ref.id, expires });
            }
        if (!control)
            tx.set(limitRef, { count: count + 1, hour }, { merge: true });
        return result;
    }));
    if (control === null || control === void 0 ? void 0 : control.quoteOnly)
        return { order: ref.id, preview: basketQuote(cart) };
    const purchasePage = (cart.returnBase || cart.base) + '/promotion.html?order=' + ref.id;
    if (cart.state === 'paid')
        return { ok: true, order: ref.id, ...(avatarCheckout && { purchasePage }), ...(cart.method === 'stripe' && { quotedTotal: cart.total }) };
    const retired = usesRetiredCurrency(cart);
    if (retired && method === 'credits')
        (0, mediaPricing_1.mediaCurrency)((_g = (_f = cart.lines.find(l => !(0, mediaPricing_1.currentMediaCurrency)(l.currency))) === null || _f === void 0 ? void 0 : _f.currency) !== null && _g !== void 0 ? _g : cart.currency);
    const account = cart.stripeAccount, scope = (0, mediaCheckoutScope_1.checkoutScope)(account);
    if (!!cart.directFees !== !!account)
        throw Error('Incomplete direct charge reservation');
    let stripeSession = method === 'stripe' && cart.session ? await client().checkout.sessions.retrieve(cart.session, {}, scope) : null;
    const oldPlatform = method === 'stripe' && !cart.directFees && !account && !cart.platformPrice;
    if ((oldPlatform || retired) && !stripeSession) {
        // A previous process may have created the session before saving Stripe's response.
        for await (const candidate of client().checkout.sessions.list({ created: { gte: cart.expires - 86405, lte: cart.expires }, limit: 100 }, scope)) {
            if (((_h = candidate.metadata) === null || _h === void 0 ? void 0 : _h.type) === 'campaign_cart' && candidate.metadata.orderKey === ref.id) {
                stripeSession = candidate;
                break;
            }
        }
    }
    if (method === 'stripe' && (!stripeSession || stripeSession.status === 'open') && (oldPlatform || retired ||
        !cart.musicRightsChecked && !await db().runTransaction(tx => mayResumeUnlicensedCart(tx, cart)))) {
        if (stripeSession) {
            const stripe = client();
            let closing;
            try {
                closing = await stripe.checkout.sessions.expire(stripeSession.id, {}, scope);
            }
            catch (error) {
                closing = await stripe.checkout.sessions.retrieve(stripeSession.id, {}, scope);
                if (closing.status === 'open')
                    throw error;
            }
            await settleCampaignCart(closing, stripe, false, account);
            if (closing.payment_status === 'paid') {
                const saved = (await ref.get()).data();
                if (saved.state !== 'paid')
                    throw reviewedCart(saved);
                return { ok: true, order: ref.id, quotedTotal: cart.total, ...(avatarCheckout && { purchasePage }) };
            }
        }
        else {
            await db().runTransaction(async (tx) => {
                const current = await tx.get(ref);
                if (current.get('state') === 'open' && !current.get('session')) {
                    if (current.get('directFees'))
                        await (0, mediaDirectFees_1.releaseDirectFees)(tx, ref.id);
                    tx.update(ref, { state: 'expired' });
                }
            });
        }
        throw expiredCheckout();
    }
    if (!cart.session) {
        const files = [...new Map(cart.lines.filter(l => !l.externalOriginal).map(l => [l.stage, l])).values()];
        for (let i = 0; i < files.length; i += 8) {
            await Promise.all(files.slice(i, i + 8).map(async (line) => {
                const original = (0, mediaMoment_1.creditSourcePath)(line);
                await (0, mediaMoment_1.stageCheckoutOriginal)(line, line.stage, await (0, mediaMoment_1.creditSourceMetadata)(original, line.generation));
            }));
        }
    }
    if (method === 'credits') {
        const declined = await (0, mediaCheckoutReservation_1.withCartCheck)(client, () => db().runTransaction(async (tx) => {
            var _a, _b, _c, _d, _e, _f;
            const state = (await tx.get(ref)).data(), buyer = await tx.get(userRef(uid));
            if (state.state === 'paid')
                return null;
            const staged = () => [...new Set(state.lines.filter(l => !l.externalOriginal).map(l => l.stage))];
            if (state.state === 'expired' && state.reason === 'credit_sale_unavailable')
                return staged();
            if (!buyer.exists || state.state !== 'open' || Date.now() / 1000 >= state.expires || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
                throw fail('Konto oder Angebot nicht verfügbar.');
            const verifiedBundles = new Map();
            const recent = new Map(), reads = new Map();
            const receipts = await Promise.all(state.lines.map(line => {
                if (!reads.has(line.key))
                    reads.set(line.key, receiptFor(tx, uid, line));
                return reads.get(line.key);
            }));
            for (const [i, line] of state.lines.entries()) {
                if (line.bundle) {
                    const member = line.bundle, input = inputs[member.inputIndex];
                    let current = verifiedBundles.get(member.inputIndex);
                    if (!current) {
                        current = await (0, avatarBundleOffers_1.readAvatarBundle)(tx, await tx.get(db().collection('avatars').doc(line.avatarId).collection('bundles').doc(member.id)), undefined, 'reserved');
                        if (await (0, mediaBuyerAccess_1.ownsBundle)(tx, await tx.get((0, avatarBundleOffers_1.bundleReceipt)(uid, line.avatarId, member.id, member.revision))))
                            throw fail('Dieses Bundle gehört dir bereits.');
                        if (current.revision !== member.revision)
                            throw fail('Das Bundle wurde geändert.');
                        (0, mediaPricing_1.checkMediaQuote)(current.price, input.amount, input.currency);
                        (0, mediaPricing_1.checkedCreditPrice)(current.price, input.expectedCredits);
                        if (current.price.cents) {
                            const profile = (await tx.get(userRef(current.sellerId))).data();
                            (0, mediaTimeline_1.requireReadySeller)(profile, { saleRights: true });
                            (0, sellerDisclosure_1.quotedSeller)(profile, input.sellerRevision);
                        }
                        verifiedBundles.set(member.inputIndex, current);
                    }
                    const file = current.files[member.index];
                    if (!file || (0, campaignSeats_1.sourceVersion)(file) !== (0, campaignSeats_1.sourceVersion)(line) || await (0, mediaCheckoutReservation_1.currentOrder)(tx, uid, file))
                        throw fail('Das Bundle wurde geändert.');
                    await (0, mediaMusicLicense_1.quoteMusicLicense)(tx, [file], { buyerId: uid, grossCents: line.unit, currency: 'eur', method, bundle: true });
                    continue;
                }
                // The signed order above reserved this version before staging.
                // Recheck price, publication and rights even if Premium has since ended.
                const offer = await (0, mediaPricing_1.readMediaOffer)(tx, line, 'reserved'), input = inputs[(_a = line.inputIndex) !== null && _a !== void 0 ? _a : i];
                (0, mediaPricing_1.requireSingleOffer)(offer);
                await (0, mediaMusicLicense_1.quoteMusicLicense)(tx, [offer], { buyerId: uid, grossCents: line.unit, currency: 'eur', method, bundle: false });
                const accessible = state.campaign || line.campaignSource ? await (0, campaignOffers_1.campaignAccess)(tx, state.campaign || line.campaignSource, offer, undefined, line.position) :
                    (await (0, mediaTimeline_1.publishedItems)(tx, uid, offer.avatar, input, offer, undefined, 'reserved')).length > 0;
                if ((0, campaignSeats_1.sourceVersion)(offer) !== (0, campaignSeats_1.sourceVersion)(line) || !accessible)
                    throw fail('Angebot geändert.');
                (0, mediaPricing_1.checkMediaQuote)(offer, line.cents, line.currency);
                (0, mediaPricing_1.checkedCreditPrice)(offer, line.unit);
                if (offer.sellerId !== line.sellerId || await (0, mediaCheckoutReservation_1.currentOrder)(tx, uid, offer))
                    throw fail('Angebot geändert.');
                const seller = await tx.get(userRef(line.sellerId));
                if (line.unit) {
                    (0, mediaTimeline_1.requireReadySeller)(seller.data(), offer);
                    (0, sellerDisclosure_1.quotedSeller)(seller.data(), input.sellerRevision);
                }
                if (signedCart && receipts[i].exists)
                    throw new functions.https.HttpsError('already-exists', 'Dieses Medium gehört dir bereits.');
                if (recent.has(line.key))
                    continue;
                const purchase = campaign ? await purchaseFor(tx, uid, offer, receipts[i]) : receipts[i];
                if (campaign || data.confirmRepeat !== true)
                    recent.set(line.key, await recentPurchase(tx, uid, line, purchase));
            }
            requireConfirmed(state.lines, recent, repeatScope, 'credits', confirmed);
            const profiles = await tx.getAll(...[...new Set(state.lines.map(l => l.sellerId))].map(userRef));
            const sellers = new Map(profiles.map(profile => [profile.id, profile]));
            const balances = new Map();
            // Re-read and settle against today's balances even for older checkouts.
            // Refusing one seller blocks the whole basket before any buyer debit,
            // grant, seller ledger write, confirmation or invoice can be committed.
            const charges = creditPlan(state, sellers);
            if (!charges) {
                const keys = staged();
                tx.update(ref, { state: 'expired', reason: 'credit_sale_unavailable' });
                (0, mediaCreditStaging_1.queueDeclinedCartCleanup)(tx, ref, keys);
                return keys;
            }
            if (state.total)
                tx.update(buyer.ref, (0, marketWallet_1.debitWallet)(buyer.data(), state.total));
            for (const [i, line] of state.lines.entries()) {
                const sale = ref.id + '_' + i, seller = sellers.get(line.sellerId);
                if (line.unit)
                    (0, marketWallet_1.bookMediaSale)(tx, seller, { id: sale, buyerId: uid, avatarId: line.avatarId, mediaId: (_c = (_b = line.bundle) === null || _b === void 0 ? void 0 : _b.id) !== null && _c !== void 0 ? _c : line.mediaId,
                        mediaName: (_e = (_d = line.bundle) === null || _d === void 0 ? void 0 : _d.title) !== null && _e !== void 0 ? _e : line.mediaName, position: line.position, gross: line.unit, minimumFeeCents: (_f = state.minimumFeeCents) !== null && _f !== void 0 ? _f : 0, stripeFee: 0, method,
                        ...charges[i] }, balances);
                grant(tx, ref, state, uid, i, receipts[i], buyer.data());
                if (line.unit)
                    recordSale(tx, state, line, sale, line.unit, 'eur');
            }
            const paidAt = Date.now();
            (0, purchaseConfirmation_1.queueCartConfirmation)(tx, ref, state, paidAt);
            tx.update(ref, { state: 'paid', claimedBy: uid, paidAt });
            return null;
        }));
        if (declined) {
            await Promise.allSettled(declined.map(mediaMoment_1.releaseCheckoutFiles));
            throw (0, marketWallet_1.creditSaleUnavailable)();
        }
        return { ok: true, order: ref.id, ...(avatarCheckout && { purchasePage }) };
    }
    const stripe = client(), base = cart.returnBase || cart.base;
    const landing = base + '/promotion.html?' + (cart.basketId ? 'basket=' + cart.basketId + '&' : cart.campaign ? 'campaign=' + encodeURIComponent(cart.campaign) + '&' : '');
    if (account && !stripeSession)
        await (0, mediaCheckoutScope_1.assertSellerCanCharge)(stripe, account, cart.directFees.sellerId);
    if (cart.platformPrice && !stripeSession) {
        const recipients = new Map(cart.lines.filter(l => l.unit).map(l => [l.sellerId, l.issuer]));
        await Promise.all([...recipients].map(([seller, id]) => (0, mediaConnectSettlement_1.assertTransferRecipient)(stripe, id, seller)));
    }
    const music = (_j = cart.lines.find(l => l.musicLicense)) === null || _j === void 0 ? void 0 : _j.musicLicense;
    // Free files from another seller are delivered by Hauau. They do not appear on the paid seller's Stripe invoice.
    const checkoutLines = cart.lines.flatMap((line, index) => (!line.bundle || line.bundle.index === 0) && (!cart.basketId || line.unit > 0) ? [{ line, index }] : []);
    const separateTaxes = !!account && !!music && checkoutLines.length > 1;
    const session = stripeSession !== null && stripeSession !== void 0 ? stripeSession : await stripe.checkout.sessions.create({
        ...(cart.directFees ? { invoice_creation: { enabled: true }, adaptive_pricing: { enabled: false },
            ...(cart.directFees.applicationFeeAmount > 0 && { payment_intent_data: { application_fee_amount: cart.directFees.applicationFeeAmount } }) } : (0, campaignInvoices_1.invoiceOptions)(cart.lines, Boolean(cart.platformPrice && music))),
        ...(cart.platformPrice ? (music ? { billing_address_collection: 'required' } : {}) : (0, mediaMusicLicense_1.musicCheckoutOptions)(music, account)),
        ...(cart.lines.some(l => (0, mediaMusicLicense_1.directSaleTerritories)(l.musicRights)) && { billing_address_collection: 'required' }),
        mode: 'payment', payment_method_types: ['card'], expires_at: cart.expires,
        ...(cart.challengeDirectCart && { ...mediaCardAuthentication_1.mediaCardOptions, payment_intent_data: { ...mediaCardAuthentication_1.mediaCardOptions.payment_intent_data,
                application_fee_amount: cart.directFees.applicationFeeAmount } }),
        ...(cart.platformPrice && { ...mediaCardAuthentication_1.mediaCardOptions, payment_intent_data: { ...mediaCardAuthentication_1.mediaCardOptions.payment_intent_data, transfer_group: ref.id } }),
        line_items: [...checkoutLines.map(({ line: l, index }) => {
                var _a, _b;
                return ({ quantity: 1, price_data: { ...(0, mediaMusicLicense_1.musicPriceOptions)(music), currency: cart.currency, unit_amount: l.unit,
                        product_data: { ...(0, mediaMusicLicense_1.musicProductOptions)(l.musicLicense), ...(separateTaxes && { metadata: { hauau_order: ref.id, hauau_line: String(index) } }),
                            name: (_b = (_a = l.bundle) === null || _a === void 0 ? void 0 : _a.title) !== null && _b !== void 0 ? _b : (l.position ? 'Platz ' + l.position + ' · ' + l.mediaName : l.mediaName) } } });
            }),
            ...(cart.processingCents ? [{ quantity: 1, price_data: { currency: cart.currency, unit_amount: cart.processingCents, product_data: { name: campaignCartAmounts_1.processingDescription } } }] : [])],
        metadata: { type: 'campaign_cart', orderKey: ref.id },
        success_url: landing + 'order=' + ref.id + '&checkout={CHECKOUT_SESSION_ID}',
        cancel_url: cart.basketId || cart.campaign ? landing + 'cancelled=true' : base + '/#/feed/' + encodeURIComponent(cart.lines[0].avatarId)
    }, { ...scope, idempotencyKey: ref.id });
    if (session.currency !== cart.currency || session.amount_total !== cart.total || ((_k = session.metadata) === null || _k === void 0 ? void 0 : _k.orderKey) !== ref.id)
        throw fail('Der Zahlungsbetrag stimmt nicht mit der Bestellung überein.');
    if (!cart.session) {
        const taxLines = separateTaxes ? await (0, campaignCartMediaTax_1.bindCartTaxLines)(stripe, session.id, account, ref.id, cart.lines, !!cart.basketId) : undefined;
        await ref.firestore.runTransaction(async (tx) => {
            const stored = await tx.get(ref);
            if (stored.get('state') === 'expired')
                throw expiredCheckout();
            if (stored.get('state') === 'review')
                throw reviewedCart(stored.data());
            if (stored.get('session') && stored.get('session') !== session.id)
                throw fail('Checkout-Zuordnung hat sich geändert.');
            if (stored.get('state') !== 'open' && session.payment_status !== 'paid')
                throw fail('Diese Zahlung wird geprüft.');
            if (!stored.get('session'))
                tx.update(ref, { session: session.id, ...(taxLines && { taxLines }) });
        });
    }
    if (session.payment_status === 'paid' || (cart.platformPrice || cart.challengeDirectCart) && session.status === 'complete') {
        await settleCampaignCart(session, stripe, true, account);
        const saved = (await ref.get()).data();
        if (saved.state === 'expired')
            throw expiredCheckout();
        if (saved.state !== 'paid')
            throw reviewedCart(saved);
        return { ok: true, order: ref.id, quotedTotal: cart.total, ...(avatarCheckout && { purchasePage }) };
    }
    if (session.status === 'expired' && session.payment_status === 'unpaid') {
        await settleCampaignCart(session, stripe, false, account);
        throw expiredCheckout();
    }
    if (!session.url || session.status !== 'open')
        throw fail('Diese Zahlung wird geprüft.');
    return { url: session.url, order: ref.id, session: session.id, quotedTotal: cart.total, ...(avatarCheckout && { purchasePage }) };
}
function recordSale(tx, cart, line, id, cents, currency) {
    var _a;
    const campaign = (_a = cart.campaign) !== null && _a !== void 0 ? _a : line.campaignSource;
    if (!campaign)
        return;
    tx.create((0, campaignOffers_1.campaignRef)(campaign).collection('sales').doc(id), { item: line.key, ...(line.position && { position: line.position }), ownerId: line.sellerId, cents, currency, at: now() });
}
function grant(tx, ref, cart, uid, i, receipt, buyer) {
    var _a;
    const l = cart.lines[i], id = ref.id + '_' + i, u = userRef(uid), amount = cart.method === 'credits' || cart.platformPrice ? l.unit : l.cents;
    const gateway = l.externalOriginal ? l.mediaUrl : cart.base + '/promotion.html?order=' + ref.id + '&file=' + i;
    const method = l.bundle && l.bundle.index > 0 ? 'bundle' : l.unit ? cart.method : 'free', date = (_a = cart.paidAt) !== null && _a !== void 0 ? _a : Date.now();
    const fields = { explicitContent: l.explicitContent === true, mediaId: l.mediaId, mediaType: l.mediaType, avatarId: l.avatarId, documentId: l.documentId, mediaName: l.mediaName,
        ...(l.position && { position: l.position }), ...(l.bundle && { bundleId: l.bundle.id, bundleTitle: l.bundle.title, bundleRevision: l.bundle.revision }),
        currency: cart.currency, amount, price: amount / 100, sourceCreatedAt: l.sourceCreatedAt, ...(l.consent && { deliveryConsent: l.consent }) };
    // The first purchase of a file populates its canonical receipt. Other copies
    // in this order get individual receipts, moments, invoices and download limits.
    const repeated = cart.lines.slice(0, i).some(other => other.key === l.key);
    const receiptRef = receipt.exists || repeated ? receipt.ref.parent.doc('cart_' + id) : receipt.ref;
    if (!repeated)
        tx.set(u.collection('recentCampaignPurchases').doc((0, campaignSeats_1.sourceVersion)(l)), { paidAt: date });
    const transactionId = l.bundle ? ref.id + '_' + (i - l.bundle.index) : id;
    tx.create(receiptRef, { ...fields, type: l.mediaType, purchasedAt: now(), paymentMethod: method, transactionId, momentId: id,
        cartOrder: ref.id, storedUrl: gateway, mediaUrl: gateway });
    tx.create(u.collection('moments').doc(id), { ...fields, id, userId: uid, originalUrl: gateway, storedUrl: gateway, receiptId: receiptRef.id, ...(l.bundle && { transactionId }),
        originalFileName: l.mediaName, acquiredAt: date, downloadCount: 0, maxDownloads: 5, type: l.mediaType, sellerId: l.sellerId, paymentMethod: method, tags: l.tags });
    if (l.bundle && l.bundle.index > 0)
        return;
    const purchase = l.bundle ? { ...fields, mediaType: 'bundle', mediaId: l.bundle.id, documentId: l.bundle.id, mediaName: l.bundle.title } : fields;
    if (l.bundle)
        tx.set((0, avatarBundleOffers_1.bundleReceipt)(uid, l.avatarId, l.bundle.id, l.bundle.revision), { avatarId: l.avatarId, bundleId: l.bundle.id, revision: l.bundle.revision, order: ref.id, acquiredAt: date });
    const invoice = (0, invoiceBasis_1.invoiceBasis)(purchase, 'D-' + id.slice(-24), date, uid, buyer);
    if (cart.contractSnapshot && (!cart.basketId || cart.platformPrice))
        invoice.confirmationId = (0, purchaseConfirmation_1.confirmationId)(ref);
    tx.create(u.collection('transactions').doc(id), { ...purchase, userId: uid, sellerId: l.sellerId, receiptId: receiptRef.id,
        ...(cart.method === 'credits' ? { credits: l.unit, creditUnit: 'cent', creditPayoutVersion: 2 } : { stripeSessionId: cart.session, paymentIntent: cart.intent, ...(cart.stripeAccount && { stripeAccount: cart.stripeAccount }) }),
        type: method === 'credits' ? 'credit_spent' : 'media_purchase', priceIncludesVat: true, status: 'completed', createdAt: now(), invoiceBasis: invoice, invoiceNumber: invoice.invoiceNumber });
}
async function updateCartMusicRefund(session, stripe, account) {
    var _a, _b, _c;
    const key = (_a = session.metadata) === null || _a === void 0 ? void 0 : _a.orderKey;
    if (((_b = session.metadata) === null || _b === void 0 ? void 0 : _b.type) !== 'campaign_cart' || !validKey(key) || session.payment_status !== 'paid')
        return;
    const ref = cartRef(key), cart = (await ref.get()).data();
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_c = session.payment_intent) === null || _c === void 0 ? void 0 : _c.id;
    if (!cart || !(0, mediaCheckoutScope_1.matchesCheckoutScope)(cart, account) || cart.state !== 'review' || cart.reason !== 'music_review' ||
        !intent || intent !== cart.intent || session.id !== cart.session || session.amount_total !== cart.total || session.currency !== cart.currency)
        return;
    const release = async () => {
        if (cart.musicRefundFilesReleased)
            return;
        await Promise.all([...new Set(cart.lines.filter(l => !l.externalOriginal).map(l => l.stage))].map(mediaMoment_1.releaseCheckoutFiles));
        await ref.update({ musicRefundFilesReleased: true });
    };
    if (cart.refundStatus === 'succeeded') {
        await release();
        return;
    }
    let refund;
    try {
        refund = await (0, mediaDuplicatePayment_1.refundMusicCheckout)(stripe, session.id, intent, cart.total, cart.currency, account);
    }
    catch (error) {
        if (error.code !== 'music_refund_review')
            throw error;
        await ref.firestore.runTransaction(async (tx) => {
            if ((await tx.get(ref)).get('refundStatus') !== 'succeeded')
                tx.update(ref, { refundStatus: 'manual_review' });
        });
        return;
    }
    await ref.firestore.runTransaction(async (tx) => {
        var _a;
        const stored = await tx.get(ref);
        if (stored.get('refundStatus') !== 'succeeded') {
            if (account && refund.status === 'succeeded')
                await (0, mediaDirectFees_1.releaseDirectFees)(tx, key);
            tx.update(ref, { refundStatus: (_a = refund.status) !== null && _a !== void 0 ? _a : 'pending', refundId: refund.id });
        }
    });
    if (refund.status === 'succeeded')
        await release();
}
async function settleCampaignCart(session, stripe, prepareInvoices = true, account) {
    var _a, _b, _c, _d, _e, _f, _g;
    const key = (_a = session.metadata) === null || _a === void 0 ? void 0 : _a.orderKey;
    if (((_b = session.metadata) === null || _b === void 0 ? void 0 : _b.type) !== 'campaign_cart' || !validKey(key))
        throw fail('Ungültige Bestellung.');
    const ref = cartRef(key);
    if (session.status === 'expired') {
        if (session.payment_status !== 'unpaid')
            throw fail('Diese Zahlung wird geprüft.');
        const lines = await db().runTransaction(async (tx) => {
            const c = (await tx.get(ref)).data();
            if (!c || !(0, mediaCheckoutScope_1.matchesCheckoutScope)(c, account) || c.session && c.session !== session.id || c.state !== 'open' && c.state !== 'expired')
                return [];
            if ((account || c.platformPrice) && !c.session)
                throw Error('Awaiting session binding');
            if (c.directFees)
                await (0, mediaDirectFees_1.releaseDirectFees)(tx, key);
            tx.update(ref, { state: 'expired', session: session.id });
            return c.lines;
        });
        await Promise.all([...new Set(lines.filter(l => !l.externalOriginal).map(l => l.stage))].map(mediaMoment_1.releaseCheckoutFiles));
        return;
    }
    const order = (await ref.get()).data();
    if (!order || !(0, mediaCheckoutScope_1.matchesCheckoutScope)(order, account) || (account || order.platformPrice) && order.session && order.session !== session.id)
        return;
    if ((account || order.platformPrice) && !order.session)
        throw Error('Awaiting session binding');
    if ((order.platformPrice || order.challengeDirectCart) && order.state === 'expired') {
        if (session.payment_status !== 'paid')
            return;
        const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_c = session.payment_intent) === null || _c === void 0 ? void 0 : _c.id;
        if (!intent || session.amount_total !== order.total || session.currency !== order.currency)
            throw fail('Ungültige Zahlung für eine abgelaufene Bestellung.');
        await db().runTransaction(async (tx) => {
            if ((await tx.get(ref)).get('state') === 'expired')
                tx.update(ref, { state: 'review', reason: 'music_review', intent, refundStatus: 'pending' });
        });
        await updateCartMusicRefund(session, stripe, account);
        return;
    }
    // Capture may have committed the order before tax, invoices or refund work
    // failed. Redelivery contains the original, pre-capture session snapshot.
    if ((order.platformPrice || order.challengeDirectCart) && order.state !== 'open' &&
        order.session === session.id && session.status === 'complete' && session.payment_status !== 'paid') {
        const paid = await stripe.checkout.sessions.retrieve(session.id, {}, (0, mediaCheckoutScope_1.checkoutScope)(account));
        if (paid.id !== session.id || ((_d = paid.metadata) === null || _d === void 0 ? void 0 : _d.orderKey) !== key || paid.metadata.type !== 'campaign_cart' ||
            paid.payment_status !== 'paid' || paid.currency !== order.currency || paid.amount_total !== order.total)
            throw Error('Awaiting matching paid cart for completion');
        session = paid;
    }
    let sellerMusicQuotes = order.sellerMusicQuotes;
    let buyerId = order.uid, checkedBuyer = false;
    async function resolveBuyer() {
        var _a;
        if (buyerId || checkedBuyer || !((_a = session.customer_details) === null || _a === void 0 ? void 0 : _a.email))
            return;
        try {
            const user = await admin.auth().getUserByEmail(session.customer_details.email);
            if (user.emailVerified && !user.disabled)
                buyerId = user.uid;
        }
        catch (error) {
            if (error.code !== 'auth/user-not-found')
                throw error;
        }
        checkedBuyer = true;
    }
    if ((order.platformPrice || order.challengeDirectCart) && order.state === 'open') {
        let declinedReason = 'card_authorization_declined';
        const outcome = await (0, mediaCardAuthentication_1.authenticateMediaCheckout)(stripe, session, { orderKey: key, amount: order.total, currency: order.currency, account }, async (at, awaitingCapture) => {
            var _a, _b, _c, _d, _e;
            await resolveBuyer();
            if (awaitingCapture && order.platformPrice) {
                // Includes checkouts opened before sellerDestinations was recorded.
                const recipients = new Set(order.lines.flatMap(l => l.unit && l.issuer ? [l.issuer] : []));
                if (recipients.size) {
                    const bindings = await db().getAll(...Array.from(recipients, stripeAccountOwner_1.sellerAccountBinding));
                    if (bindings.some(b => b.exists && (b.get('status') === 'disconnected' ||
                        order.lines.some(l => l.unit && l.issuer === b.id && l.sellerId !== b.get('uid'))))) {
                        declinedReason = 'seller_account_unavailable';
                        throw new functions.https.HttpsError('failed-precondition', 'Verkäuferkonto nicht verfügbar.', { reason: 'music_review' });
                    }
                }
            }
            if (buyerId && order.lines.some(l => l.unit && l.sellerId === buyerId)) {
                declinedReason = 'seller_purchase';
                throw new functions.https.HttpsError('failed-precondition', 'Keine Eigenkäufe.', { reason: 'music_review' });
            }
            try {
                for (const line of order.lines) {
                    (0, mediaMusicLicense_1.checkDirectSaleCountry)((0, mediaMusicLicense_1.directSaleTerritories)(line.musicRights), (_b = (_a = session.customer_details) === null || _a === void 0 ? void 0 : _a.address) === null || _b === void 0 ? void 0 : _b.country);
                    if (order.challengeDirectCart && line.musicLicense)
                        (0, mediaMusicLicense_1.musicTermsForCountry)(line.musicLicense, (_d = (_c = session.customer_details) === null || _c === void 0 ? void 0 : _c.address) === null || _d === void 0 ? void 0 : _d.country, at);
                }
            }
            catch (error) {
                declinedReason = 'seller_tax_review';
                throw error;
            }
            if (order.challengeDirectCart || sellerMusicQuotes || !order.lines.some(l => l.musicLicense))
                return;
            let result;
            try {
                result = await (0, mediaSellerTax_1.calculateCartMusicTax)(stripe, session, order.lines, at);
            }
            catch (error) {
                if (((_e = error.details) === null || _e === void 0 ? void 0 : _e.reason) === 'music_review')
                    declinedReason = 'seller_tax_review';
                throw error;
            }
            try {
                (0, mediaPlatformCartAmounts_1.checkSellerFeeCoverage)(order.lines.map((l, i) => { var _a, _b; return ({ sellerId: l.sellerId, gross: l.unit, royaltyMicros: (_b = (_a = result[String(i)]) === null || _a === void 0 ? void 0 : _a.royaltyMicros) !== null && _b !== void 0 ? _b : 0 }); }), 1);
            }
            catch (_f) {
                declinedReason = 'seller_fee_coverage';
                throw new functions.https.HttpsError('failed-precondition', 'Der Kaufpreis deckt die Gebühren nicht.', { reason: 'music_review' });
            }
            sellerMusicQuotes = await db().runTransaction(async (tx) => {
                const row = await tx.get(ref);
                const saved = row.get('sellerMusicQuotes');
                if (saved)
                    return saved;
                if (row.get('session') !== session.id || row.get('state') !== 'open')
                    throw Error('Order changed during tax calculation');
                tx.update(ref, { sellerMusicQuotes: result });
                return result;
            });
        });
        if (outcome === 'pending') {
            if (session.status === 'complete')
                throw Error('Awaiting final card capture');
            return;
        }
        if (outcome === 'declined') {
            const expired = await db().runTransaction(async (tx) => {
                const row = await tx.get(ref);
                if (row.get('session') !== session.id || row.get('state') !== 'open')
                    return false;
                if (order.directFees)
                    await (0, mediaDirectFees_1.releaseDirectFees)(tx, key);
                tx.update(ref, { state: 'expired', reason: declinedReason });
                return true;
            });
            if (expired)
                await Promise.all([...new Set(order.lines.filter(l => !l.externalOriginal).map(l => l.stage))].map(mediaMoment_1.releaseCheckoutFiles));
            return;
        }
        if (session.payment_status !== 'paid') {
            session = await stripe.checkout.sessions.retrieve(session.id, {}, (0, mediaCheckoutScope_1.checkoutScope)(account));
            if (session.payment_status !== 'paid')
                throw Error('Awaiting paid checkout after capture');
        }
    }
    if (session.payment_status !== 'paid')
        return;
    async function finishInvoices() {
        if (!prepareInvoices || order.sellerInvoices || !order.lines.some(l => l.issuer) ||
            !order.sellerMusicQuotes && !sellerMusicQuotes && new Set(order.lines.filter(l => l.unit).map(l => l.sellerId)).size < 2)
            return;
        const paid = (await ref.get()).data();
        if (paid.state !== 'paid' || paid.session !== session.id || paid.sellerInvoices)
            return;
        const invoices = await (0, campaignInvoices_1.prepareSellerInvoices)(stripe, session, key, paid.lines, paid.processingCents, paid.sellerMusicQuotes);
        if (invoices)
            await ref.update({ sellerInvoices: invoices });
    }
    if (order.state === 'review') {
        await updateCartMusicRefund(session, stripe, account);
        return;
    }
    if (order.state === 'paid') {
        if (order.platformPrice && sellerMusicQuotes)
            await (0, mediaSellerTax_1.recordCartMusicTax)(stripe, session, sellerMusicQuotes);
        await finishInvoices();
        await (0, mediaDirectAdjustments_1.reconcilePaidBasketIfAdjusted)(stripe, order.directFees);
        return;
    }
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_e = session.payment_intent) === null || _e === void 0 ? void 0 : _e.id;
    if (!intent || (!order.uid && !((_f = session.customer_details) === null || _f === void 0 ? void 0 : _f.email)))
        throw fail('Zahlungsbestätigung unvollständig.');
    await resolveBuyer();
    const payment = await stripe.paymentIntents.retrieve(intent, { expand: ['latest_charge.balance_transaction'] }, (0, mediaCheckoutScope_1.checkoutScope)(account));
    const charge = payment.latest_charge, bal = charge && typeof charge === 'object' ? charge.balance_transaction : null;
    if (!charge || typeof charge === 'string' || !charge.paid || charge.amount !== session.amount_total || charge.currency !== session.currency ||
        !bal || typeof bal === 'string' || !account && bal.currency !== 'eur' && !(order.platformPrice && bal.currency === 'usd'))
        throw Error('Awaiting confirmed cart settlement');
    let directSettlement;
    const musicIndex = order.lines.findIndex(line => line.musicLicense);
    let musicQuotes = sellerMusicQuotes !== null && sellerMusicQuotes !== void 0 ? sellerMusicQuotes : {};
    let musicReview = false;
    if (account) {
        if (!order.directFees)
            throw Error('Missing direct fee reservation');
        try {
            if (order.taxLines)
                musicQuotes = await (0, campaignCartMediaTax_1.cartMusicQuotes)(stripe, session, account, order.lines, order.taxLines, charge.created * 1000);
            else if (musicIndex >= 0) {
                if (order.lines.filter(l => (!l.bundle || l.bundle.index === 0) && (!order.basketId || l.unit > 0)).length !== 1)
                    throw new functions.https.HttpsError('failed-precondition', 'Zuordnung der Steuerpositionen fehlt.', { reason: 'music_review' });
                const q = (0, mediaMusicLicense_1.settleMusicLicense)(order.lines[musicIndex].musicLicense, session, charge.created * 1000, account);
                if (q)
                    musicQuotes[String(musicIndex)] = q;
            }
            if (order.directFees.lines.some(l => l.maxRoyaltyMicros > 0 && !musicQuotes[l.id]))
                throw new functions.https.HttpsError('failed-precondition', 'Lizenzgrundlage fehlt.', { reason: 'music_review' });
            directSettlement = await (0, mediaDirectFees_1.settleDirectFees)(stripe, order.directFees, charge, bal, musicQuotes);
        }
        catch (error) {
            if (((_g = error.details) === null || _g === void 0 ? void 0 : _g.reason) !== 'music_review')
                throw error;
            musicReview = true;
        }
    }
    const requiresRefund = await db().runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s;
        const c = (await tx.get(ref)).data();
        if (c.session && c.session !== session.id || c.total !== session.amount_total || c.currency !== session.currency || c.method !== 'stripe')
            throw fail('Zahlung stimmt nicht mit der Bestellung überein.');
        if (c.state === 'paid' || c.state === 'review')
            return c.reason === 'music_review';
        let musicLicense;
        try {
            if (musicReview || !c.musicRightsChecked && !await mayResumeUnlicensedCart(tx, c))
                throw new functions.https.HttpsError('failed-precondition', 'Musiklizenz im früheren Checkout fehlt.', { reason: 'music_review' });
            if (!account && !c.platformPrice)
                musicLicense = (0, mediaMusicLicense_1.settleMusicLicense)(c.lines[0].musicLicense, session, charge.created * 1000);
        }
        catch (error) {
            if (((_a = error.details) === null || _a === void 0 ? void 0 : _a.reason) !== 'music_review')
                throw error;
            tx.update(ref, { state: 'review', session: session.id, intent, reason: 'music_review', refundStatus: 'pending' });
            return true;
        }
        // A verified guest email may have resolved to an account since erased.
        // Keep the paid order claimable without recreating that user's library.
        const recipient = buyerId && !(await tx.get(db().collection('accountErasures').doc(buyerId))).exists ? buyerId : null;
        const receipts = recipient ? await Promise.all(c.lines.map(line => receiptFor(tx, recipient, line))) : [];
        const buyer = recipient ? await tx.get(userRef(recipient)) : null;
        if (buyerId && c.lines.some(line => line.sellerId === buyerId && line.unit > 0)) {
            tx.update(ref, { state: 'review', session: session.id, intent, reason: 'seller_purchase' });
            return false;
        }
        const sellers = await tx.getAll(...[...new Set(c.lines.map(l => l.sellerId))].map(userRef));
        if (c.directFees) {
            if (!directSettlement)
                throw Error('Missing direct fee settlement');
            await (0, mediaDirectFees_1.consumeDirectFees)(tx, c.directFees, directSettlement);
        }
        if (c.processingCents && (c.currency !== 'eur' || bal.amount !== c.total))
            throw fail('Abrechnungsbetrag stimmt nicht mit dem Europreis überein.');
        const weights = c.lines.map(l => l.unit), split = (amount) => c.platformPrice ? (0, mediaPlatformCartAmounts_1.splitSellerAmount)(amount, c.lines) : (0, campaignCartAmounts_1.splitCartAmount)(amount, weights);
        const nativeGross = split(bal.amount - (c.processingCents || 0)), nativeProcessing = split(c.processingCents ? 0 : bal.fee);
        const unitsPerEuro = bal.currency === 'usd' && c.platformPrice ? (c.currency === 'eur' ? bal.amount / c.total : ((_c = (_b = c.usdValuation) === null || _b === void 0 ? void 0 : _b.unitsPerEuroMicros) !== null && _c !== void 0 ? _c : 0) / 1000000) : 1;
        const minimumUnitsPerEuro = bal.currency === 'usd' && c.platformPrice ? ((_e = (_d = c.usdValuation) === null || _d === void 0 ? void 0 : _d.unitsPerEuroMicros) !== null && _e !== void 0 ? _e : 0) / 1000000 : 1;
        if (!Number.isFinite(unitsPerEuro) || unitsPerEuro <= 0)
            throw Error('Missing frozen EUR valuation for the settlement currency');
        const gross = unitsPerEuro === 1 ? nativeGross : split(Math.round(bal.amount / unitsPerEuro));
        const fees = unitsPerEuro === 1 ? nativeProcessing : split(Math.round(bal.fee / unitsPerEuro));
        const route = db().collection('mediaChargeSettlements').doc(charge.id), balances = new Map();
        const sellerFees = c.platformPrice ? (0, mediaPlatformCartAmounts_1.sellerCartFees)(c.lines.flatMap((l, i) => {
            var _a, _b;
            return l.unit ? [{ id: String(i), sellerId: l.sellerId,
                    gross: gross[i], royaltyMicros: (_b = (_a = musicQuotes[String(i)]) === null || _a === void 0 ? void 0 : _a.royaltyMicros) !== null && _b !== void 0 ? _b : 0 }] : [];
        })) : undefined;
        const payouts = c.platformPrice ? (0, mediaPlatformCartAmounts_1.nativeSellerPayouts)(c.lines.flatMap((l, i) => {
            var _a, _b;
            return l.unit ? [{ id: String(i), sellerId: l.sellerId,
                    gross: nativeGross[i], royaltyMicros: (_b = (_a = musicQuotes[String(i)]) === null || _a === void 0 ? void 0 : _a.royaltyMicros) !== null && _b !== void 0 ? _b : 0 }] : [];
        }), bal.currency, unitsPerEuro, c.lines.flatMap((l, i) => l.unit ? [nativeProcessing[i]] : []), minimumUnitsPerEuro) : undefined;
        const parts = [];
        const transfers = new Map();
        for (const [i, l] of c.lines.entries()) {
            if (recipient)
                grant(tx, ref, { ...c, session: session.id, intent, paidAt: charge.created * 1000 }, recipient, i, receipts[i], buyer === null || buyer === void 0 ? void 0 : buyer.data());
            if (!l.unit)
                continue;
            const id = key + '_' + i, seller = sellers.find(s => s.id === l.sellerId);
            const direct = directSettlement === null || directSettlement === void 0 ? void 0 : directSettlement.lines.find(line => line.id === String(i));
            const sellerCartFee = sellerFees === null || sellerFees === void 0 ? void 0 : sellerFees.get(String(i));
            const payout = payouts === null || payouts === void 0 ? void 0 : payouts.get(String(i));
            if (sellerCartFee && payout && payout.currency === 'usd') {
                const valued = Math.round(payout.commission / unitsPerEuro);
                sellerCartFee.commissionCents = valued;
                sellerCartFee.commissionRoundingMicros = Math.round(payout.commission / unitsPerEuro * 10000) - sellerCartFee.commissionExactMicros;
                sellerCartFee.roundingRevenueMicros = sellerCartFee.commissionRoundingMicros + sellerCartFee.licenseRoundingMicros;
            }
            if (account && !direct)
                throw Error('Missing direct fee line');
            if (c.connectSettlementVersion === 1 && !l.issuer)
                throw Error('Missing frozen Connect destination');
            (0, marketWallet_1.bookMediaSale)(tx, seller, { id, buyerId: recipient || 'guest_' + key, avatarId: l.avatarId, mediaId: (_g = (_f = l.bundle) === null || _f === void 0 ? void 0 : _f.id) !== null && _g !== void 0 ? _g : l.mediaId, mediaName: (_j = (_h = l.bundle) === null || _h === void 0 ? void 0 : _h.title) !== null && _j !== void 0 ? _j : l.mediaName,
                position: l.position, gross: (_k = direct === null || direct === void 0 ? void 0 : direct.grossCents) !== null && _k !== void 0 ? _k : gross[i], minimumFeeCents: (_l = c.minimumFeeCents) !== null && _l !== void 0 ? _l : 0, commissionBps: c.commissionBps, stripeFee: (_m = direct === null || direct === void 0 ? void 0 : direct.stripeFeeCents) !== null && _m !== void 0 ? _m : fees[i], method: 'stripe', ...(direct && { directFee: direct }),
                destination: c.connectSettlementVersion === 1 ? l.issuer : undefined, chargeAmountMinor: l.unit, liveMode: session.livemode,
                sellerCartFee, payout, musicLicense: account || c.platformPrice ? musicQuotes[String(i)] : musicLicense, chargeCurrency: charge.currency, exchangeRate: (_o = bal.exchange_rate) !== null && _o !== void 0 ? _o : null,
                balanceTransaction: bal.id, chargeId: charge.id }, balances, route.collection('lines').doc(id));
            if (payout && sellerCartFee) {
                let tr = transfers.get(l.sellerId);
                if (!tr) {
                    tr = { destination: l.issuer, members: [], amounts: { grossCents: 0, platformFeeCents: 0, stripeFeeCents: 0, licenseReserveCents: 0,
                            originalNetCents: 0, platformBasket: true, payout: { ...payout, gross: 0, processing: 0, commission: 0, license: 0, net: 0 } } };
                    transfers.set(l.sellerId, tr);
                }
                tr.members.push({ id, target: payout.net, weight: l.unit });
                for (const field of ['gross', 'processing', 'commission', 'license', 'net'])
                    tr.amounts.payout[field] += payout[field];
                tr.amounts.grossCents += gross[i];
                tr.amounts.stripeFeeCents += fees[i];
                tr.amounts.platformFeeCents += sellerCartFee.commissionCents;
                tr.amounts.licenseReserveCents += sellerCartFee.licenseCents;
                tr.amounts.originalNetCents += gross[i] - fees[i] - sellerCartFee.commissionCents - sellerCartFee.licenseCents;
            }
            parts.push({ id, weight: l.unit, ...(sellerCartFee && { sellerId: l.sellerId, gross: gross[i], commission: sellerCartFee.commissionCents }) });
            recordSale(tx, c, l, id, c.platformPrice ? l.unit : l.cents, c.currency);
        }
        for (const [seller, tr] of transfers)
            (0, mediaConnectSettlement_1.queueConnectSale)(tx, seller, tr.members[0].id, tr.destination, charge.id, charge.currency, tr.amounts, session.livemode, tr.members);
        tx.create(route, { cartLines: parts, ...(c.platformPrice && { platformBasket: true, orderKey: key, sessionId: session.id, currency: c.currency, chargeAmount: c.total,
                balanceCurrency: bal.currency, balanceAmount: bal.amount, balanceFee: bal.fee, unitsPerEuro, minimumUnitsPerEuro }),
            ...(account && { stripeAccount: account, payoutMethod: 'stripe_direct' }), ...(c.connectSettlementVersion && { connectSettlementVersion: c.connectSettlementVersion }), ...(c.processingCents && { processingCents: c.processingCents, actualStripeFeeCents: bal.fee }) });
        (0, purchaseConfirmation_1.queueCartConfirmation)(tx, ref, c, charge.created * 1000, (_p = session.customer_details) === null || _p === void 0 ? void 0 : _p.email);
        tx.update(ref, { state: 'paid', session: session.id, intent, paidAt: charge.created * 1000,
            ...(musicIndex >= 0 && ((_r = (_q = session.customer_details) === null || _q === void 0 ? void 0 : _q.address) === null || _r === void 0 ? void 0 : _r.country) && { licenseCountry: session.customer_details.address.country }), ...(recipient && { claimedBy: recipient }), ...(((_s = session.customer_details) === null || _s === void 0 ? void 0 : _s.email) && { emailKey: mailHash(session.customer_details.email) }) });
        return false;
    });
    if (requiresRefund)
        await updateCartMusicRefund(session, stripe, account);
    else if (order.platformPrice && sellerMusicQuotes && (await ref.get()).get('state') === 'paid')
        await (0, mediaSellerTax_1.recordCartMusicTax)(stripe, session, sellerMusicQuotes);
    else if (order.basketId && (await ref.get()).get('state') === 'paid')
        await (0, mediaDirectAdjustments_1.reconcilePaidBasketIfAdjusted)(stripe, order.directFees);
    await finishInvoices();
}
async function claimCart(uid, key, email) {
    if (!validKey(key))
        throw fail('Ungültige Bestellung.');
    const ref = cartRef(key);
    return db().runTransaction(async (tx) => {
        if ((await tx.get(db().doc('accountErasures/' + uid))).exists) {
            throw new functions.https.HttpsError('permission-denied', 'Konto nicht verfügbar.');
        }
        const cart = (await tx.get(ref)).data();
        if (!cart) {
            const owned = await (0, libraryDelivery_1.libraryClaim)(uid, key);
            if (owned)
                return owned;
            const single = await tx.get(db().collection('mediaCheckoutOrders').doc(key));
            if (single.get('userId') !== uid || single.get('buyerAccessRevoked') || single.get('fulfilled') !== true || !(0, mediaMusicLicense_1.isMusicLicenseSchema)(single.get('musicLicense.schema')) ||
                !single.get('staged') || single.get('duplicate') || single.get('settlementReview') || !single.get('sessionId'))
                throw new functions.https.HttpsError('permission-denied', 'Für den Abruf ist das zugehörige hauau-Konto erforderlich.');
            const license = single.get('musicLicense');
            const resolved = license.schema === 'society-download-v1' ? (0, mediaMusicLicense_1.musicTermsForCountry)(license, single.get('licenseCountry'), single.get('licensePaidAt')) : license;
            return { order: key, items: [{ index: 0, name: single.get('mediaName'), ...((0, mediaMusicLicense_1.isGemaReservation)(resolved) && { musicTdmReserved: true }) }] };
        }
        const bound = (cart === null || cart === void 0 ? void 0 : cart.claimedBy) || (cart === null || cart === void 0 ? void 0 : cart.uid);
        if (!cart || cart.state !== 'paid' || (bound ? bound !== uid : !email || cart.emailKey !== mailHash(email)))
            throw new functions.https.HttpsError('permission-denied', 'Für den Abruf ist das zugehörige hauau-Konto erforderlich.');
        const granted = new Set(cart.claimedIndexes);
        const missing = cart.lines.map((_, i) => i).filter(i => { var _a; return (!cart.claimedBy || cart.claimedIndexes && !granted.has(i)) && !((_a = cart.revokedFileIndexes) === null || _a === void 0 ? void 0 : _a.includes(i)); });
        if (!cart.claimedBy || missing.length) {
            const buyer = await tx.get(userRef(uid));
            const receipts = await Promise.all(missing.map(i => receiptFor(tx, uid, cart.lines[i])));
            for (const [j, i] of missing.entries()) {
                grant(tx, ref, cart, uid, i, receipts[j], buyer.data());
                granted.add(i);
            }
            tx.update(ref, { claimedBy: uid, claimedIndexes: [...granted] });
        }
        return { order: key, ...(cart.method === 'stripe' && { stripeDocuments: true }), items: cart.lines.flatMap((l, i) => { var _a, _b; return ((_a = cart.revokedFileIndexes) === null || _a === void 0 ? void 0 : _a.includes(i)) ? [] : [{ index: i, name: l.mediaName, ...(l.position && { position: l.position }), ...((0, mediaMusicLicense_1.isGemaReservation)(((_b = l.musicLicense) === null || _b === void 0 ? void 0 : _b.schema) === 'society-download-v1' ? (0, mediaMusicLicense_1.musicTermsForCountry)(l.musicLicense, cart.licenseCountry, cart.paidAt) : l.musicLicense) && { musicTdmReserved: true }), ...(l.externalOriginal && { externalUrl: l.mediaUrl }) }]; }) };
    });
}
async function reconcileBuyerCart(row, stripe) {
    var _a;
    const cart = row.data();
    if (cart.session)
        return reconcileKnownCartSession(row.id, cart, stripe);
    // A crash between session creation and binding must not open another
    // payment path. Search the original account and the entire checkout window.
    const scope = (0, mediaCheckoutScope_1.checkoutScope)(cart.stripeAccount);
    let found;
    for await (const session of stripe.checkout.sessions.list({ created: { gte: cart.expires - 86405, lte: cart.expires }, limit: 100 }, scope)) {
        if (((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.orderKey) !== row.id)
            continue;
        if (found || session.metadata.type !== 'campaign_cart')
            throw fail('Diese Kartenzahlung wird noch geprüft.');
        found = session;
    }
    if (found && (found.currency !== cart.currency || found.amount_total !== cart.total))
        throw fail('Ungültiger Checkout.');
    const separate = cart.stripeAccount && cart.lines.some(l => l.musicLicense) &&
        cart.lines.filter(l => (!l.bundle || l.bundle.index === 0) && (!cart.basketId || l.unit > 0)).length > 1;
    const taxLines = found && separate && found.status !== 'expired' ?
        await (0, campaignCartMediaTax_1.bindCartTaxLines)(stripe, found.id, cart.stripeAccount, row.id, cart.lines, !!cart.basketId) : undefined;
    const changed = await row.ref.firestore.runTransaction(async (tx) => {
        var _a;
        const current = await tx.get(row.ref);
        if (!((_a = current.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(row.updateTime)))
            return false;
        if (found)
            tx.update(row.ref, { session: found.id, ...(taxLines && { taxLines }) });
        else {
            if (cart.directFees)
                await (0, mediaDirectFees_1.releaseDirectFees)(tx, row.id);
            tx.update(row.ref, { state: 'expired' });
        }
        return true;
    });
    if (!changed)
        return;
    if (found)
        return reconcileKnownCartSession(row.id, { ...cart, session: found.id }, stripe);
    await Promise.all([...new Set(cart.lines.filter(l => !l.externalOriginal).map(l => l.stage))].map(mediaMoment_1.releaseCheckoutFiles));
}
async function reconcileKnownCartSession(key, order, stripe) {
    var _a, _b;
    const scope = (0, mediaCheckoutScope_1.checkoutScope)(order.stripeAccount), id = order.session;
    let session = await stripe.checkout.sessions.retrieve(id, {}, scope);
    if (session.id !== id || ((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.orderKey) !== key || ((_b = session.metadata) === null || _b === void 0 ? void 0 : _b.type) !== 'campaign_cart')
        throw fail('Ungültiger Checkout.');
    if (session.status === 'open' && usesRetiredCurrency(order)) {
        try {
            session = await stripe.checkout.sessions.expire(id, {}, scope);
        }
        catch (error) {
            session = await stripe.checkout.sessions.retrieve(id, {}, scope);
            if (session.status === 'open')
                throw error;
        }
    }
    if (session.status === 'expired' || session.payment_status === 'paid' || (order.platformPrice || order.challengeDirectCart) && session.status === 'complete')
        await settleCampaignCart(session, stripe, false, order.stripeAccount);
}
exports.campaignMediaCheckout = functions.runWith({ timeoutSeconds: 240 }).https.onCall(async (data, ctx) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o;
    const uid = ((_c = (_b = (_a = ctx.auth) === null || _a === void 0 ? void 0 : _a.token) === null || _b === void 0 ? void 0 : _b.firebase) === null || _c === void 0 ? void 0 : _c.sign_in_provider) === 'anonymous' ? undefined : (_d = ctx.auth) === null || _d === void 0 ? void 0 : _d.uid;
    const campaignStart = (data === null || data === void 0 ? void 0 : data.action) === 'start' || (data === null || data === void 0 ? void 0 : data.source) === 'campaign' && ['basketQuote', 'basketStart'].includes(data.action);
    const avatarStart = (data === null || data === void 0 ? void 0 : data.action) === 'startAvatarCart' || (data === null || data === void 0 ? void 0 : data.action) === 'startAvatarBundle';
    if ((campaignStart || avatarStart || (data === null || data === void 0 ? void 0 : data.expectedBuyer) !== undefined) && data.expectedBuyer !== (uid !== null && uid !== void 0 ? uid : null))
        throw new functions.https.HttpsError('permission-denied', 'Das Konto hat sich geändert. Bitte öffne die Kasse erneut.');
    if ((data === null || data === void 0 ? void 0 : data.action) === 'basketQuote' || (data === null || data === void 0 ? void 0 : data.action) === 'basketStart' || (data === null || data === void 0 ? void 0 : data.action) === 'basketNext') {
        return (0, mediaCheckoutBasket_1.checkoutBasket)(uid, data, mediaCheckout_1.getMediaStripe, (_e = ctx.rawRequest.ip) !== null && _e !== void 0 ? _e : 'unknown', ctx.rawRequest.get('origin'), (buyer, input, client, ip, origin, control) => {
            var _a;
            return startCampaignCart(buyer, input, client, ip, origin, control, buyer && buyer === ((_a = ctx.auth) === null || _a === void 0 ? void 0 : _a.uid) ? (0, purchaseConfirmation_1.confirmedOrderAddress)(ctx.auth.token) : undefined);
        });
    }
    if ((data === null || data === void 0 ? void 0 : data.action) === 'listAvatarBundles')
        return (0, avatarBundleOffers_1.listAvatarBundles)(data, (_f = ctx.auth) === null || _f === void 0 ? void 0 : _f.uid);
    if ((data === null || data === void 0 ? void 0 : data.action) === 'avatarOrderStatus') {
        if (!((_g = ctx.auth) === null || _g === void 0 ? void 0 : _g.uid) || !validKey(data.order))
            throw fail('Ungültige Bestellung.');
        const ref = cartRef(data.order), order = (await ref.get()).data();
        if (!order || order.uid !== ctx.auth.uid || order.campaign !== null)
            throw new functions.https.HttpsError('permission-denied', 'Kein Zugriff auf diese Bestellung.');
        if (order.state === 'open' && order.method === 'stripe' && order.session)
            await reconcileKnownCartSession(ref.id, order, (0, mediaCheckout_1.getMediaStripe)());
        const saved = await ref.get(), state = saved.get('state');
        return { paid: state === 'paid', expired: state === 'expired', review: state === 'review', ...(state === 'expired' && (0, mediaCardAuthentication_1.declinedMediaReason)(saved.get('reason'))),
            ...(state === 'paid' && { purchasePage: (order.returnBase || order.base) + '/promotion.html?order=' + ref.id }) };
    }
    if ((data === null || data === void 0 ? void 0 : data.action) === 'documents') {
        if (!validKey(data.order))
            throw fail('Ungültige Bestellung.');
        const cart = (await cartRef(data.order).get()).data();
        const uid = (_h = ctx.auth) === null || _h === void 0 ? void 0 : _h.uid, owner = (cart === null || cart === void 0 ? void 0 : cart.claimedBy) || (cart === null || cart === void 0 ? void 0 : cart.uid);
        const fromGuestBrowser = cart && !cart.uid && (!uid || !owner || uid === owner) && typeof data.requestId === 'string' && /^[\da-f-]{36}$/.test(data.requestId) &&
            (0, mediaPricing_1.mediaKey)(['cart', 'guest', data.requestId]) === data.order && data.session === cart.session;
        if (!cart || cart.state !== 'paid' || cart.method !== 'stripe' || !cart.session || !(uid && owner === uid || fromGuestBrowser))
            throw new functions.https.HttpsError('permission-denied', 'Kein Zugriff auf diesen Beleg.');
        const stripe = (0, mediaCheckout_1.getMediaStripe)();
        const scope = (0, mediaCheckoutScope_1.checkoutScope)(cart.stripeAccount), session = await stripe.checkout.sessions.retrieve(cart.session, { expand: campaignInvoices_1.documentExpansions }, scope);
        if (((_j = session.metadata) === null || _j === void 0 ? void 0 : _j.orderKey) !== data.order || ((_k = session.metadata) === null || _k === void 0 ? void 0 : _k.type) !== 'campaign_cart' || session.payment_status !== 'paid' ||
            session.status !== 'complete' || cart.total !== session.amount_total || cart.currency !== session.currency)
            throw fail('Zahlung nicht bestätigt.');
        const billed = { amountTotal: session.amount_total, currency: session.currency };
        if (cart.sellerInvoices) {
            const documents = [];
            for (const { id, seller } of cart.sellerInvoices) {
                const invoice = await stripe.invoices.retrieve(id, {}, scope);
                if (((_l = invoice.metadata) === null || _l === void 0 ? void 0 : _l.checkout) !== session.id || invoice.status !== 'paid' || !invoice.invoice_pdf)
                    return { ...billed, pending: true };
                documents.push({ kind: 'invoice', url: invoice.invoice_pdf, seller });
            }
            return { ...billed, documents };
        }
        if (cart.lines.some(l => l.issuer) && (new Set(cart.lines.filter(l => l.unit).map(l => l.sellerId)).size > 1 || cart.platformPrice && cart.sellerMusicQuotes))
            return { ...billed, pending: true };
        const doc = (0, campaignInvoices_1.sessionDocument)(session);
        return { ...billed, documents: doc ? [doc] : [], pending: !doc && Boolean(session.invoice || ((_m = session.invoice_creation) === null || _m === void 0 ? void 0 : _m.enabled)) };
    }
    if ((data === null || data === void 0 ? void 0 : data.action) === 'recoverGuests') {
        if (!ctx.auth)
            throw new functions.https.HttpsError('unauthenticated', 'Bitte anmelden.');
        const user = await admin.auth().getUser(ctx.auth.uid);
        if (user.disabled || !user.emailVerified || !user.email)
            return { verified: false };
        let query = db().collection('campaignMediaOrders').where('emailKey', '==', mailHash(user.email))
            .orderBy(admin.firestore.FieldPath.documentId()).limit(25);
        if (data.after != null) {
            if (!validKey(data.after))
                throw fail('Ungültige Seite.');
            query = query.startAfter(data.after);
        }
        const page = await query.get();
        let recovered = false;
        for (const doc of page.docs) {
            if (doc.get('state') === 'paid' && !doc.get('claimedBy') && !doc.get('uid')) {
                await claimCart(user.uid, doc.id, user.email);
                recovered = true;
            }
        }
        return { verified: true, recovered, after: page.size === 25 ? page.docs[24].id : null };
    }
    if ((data === null || data === void 0 ? void 0 : data.action) === 'library') {
        if (!ctx.auth)
            throw new functions.https.HttpsError('unauthenticated', 'Bitte anmelden.');
        const user = await admin.auth().getUser(ctx.auth.uid), orders = db().collection('campaignMediaOrders');
        const { Filter, FieldPath } = admin.firestore;
        const filters = [Filter.where('claimedBy', '==', user.uid), Filter.where('uid', '==', user.uid)];
        if (user.emailVerified && user.email)
            filters.push(Filter.where('emailKey', '==', mailHash(user.email)));
        const pageSize = 25;
        let query = orders.where(Filter.or(...filters)).orderBy(FieldPath.documentId()).limit(pageSize + 1).select('state', 'claimedBy', 'uid');
        if (data.after != null) {
            if (!validKey(data.after))
                throw fail('Ungültige Seite.');
            query = query.startAfter(data.after);
        }
        // Advance on scanned orders even when a whole page is pending or bound
        // to another owner. The disjunction deduplicates all three access paths.
        const page = await query.get();
        const result = [];
        for (const doc of page.docs.slice(0, pageSize)) {
            const bound = doc.get('claimedBy') || doc.get('uid');
            if (doc.get('state') === 'paid' && (!bound || bound === user.uid))
                result.push(await claimCart(user.uid, doc.id, user.emailVerified ? user.email : undefined));
        }
        return { orders: result, after: page.size > pageSize ? page.docs[pageSize - 1].id : null };
    }
    if ((data === null || data === void 0 ? void 0 : data.action) === 'claim') {
        if (!ctx.auth)
            throw new functions.https.HttpsError('unauthenticated', 'Bitte im hauau-Konto anmelden.');
        const user = await admin.auth().getUser(ctx.auth.uid);
        return claimCart(user.uid, data.order, user.emailVerified ? user.email : undefined);
    }
    if ((data === null || data === void 0 ? void 0 : data.action) === 'return') {
        if (!validKey(data.order) || typeof data.session !== 'string' || !/^cs_[\w]{8,240}$/.test(data.session))
            throw fail('Ungültige Rückkehr.');
        const order = (await cartRef(data.order).get()).data();
        if (!order || order.session !== data.session)
            throw fail('Ungültiger Checkout.');
        await reconcileKnownCartSession(data.order, order, (0, mediaCheckout_1.getMediaStripe)());
        const saved = await cartRef(data.order).get(), status = saved.get('state');
        return { paid: status === 'paid', expired: status === 'expired', review: status === 'review', ...(status === 'expired' && (0, mediaCardAuthentication_1.declinedMediaReason)(saved.get('reason'))), ...(saved.get('reason') === 'music_review' && { refundStatus: saved.get('refundStatus') || 'pending' }) };
    }
    if (!['start', 'startAvatarGuest', 'startAvatarBundle', 'startAvatarCart'].includes(data === null || data === void 0 ? void 0 : data.action))
        throw fail('Unbekannte Aktion.');
    return startCampaignCart(uid, data, mediaCheckout_1.getMediaStripe, ctx.rawRequest.ip, ctx.rawRequest.get('origin'), undefined, (0, purchaseConfirmation_1.confirmedOrderAddress)((_o = ctx.auth) === null || _o === void 0 ? void 0 : _o.token));
});
//# sourceMappingURL=campaignCart.js.map