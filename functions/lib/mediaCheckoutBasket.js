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
exports.checkoutBasket = checkoutBasket;
const node_crypto_1 = require("node:crypto");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v1/https");
const mediaPricing_1 = require("./mediaPricing");
const avatarBundleOffers_1 = require("./avatarBundleOffers");
const mediaCardAuthentication_1 = require("./mediaCardAuthentication");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const avatarBundleLimits_1 = require("./avatarBundleLimits");
const mediaTimeline_1 = require("./mediaTimeline");
const campaignOffers_1 = require("./campaignOffers");
const mediaCartQuote_1 = require("./mediaCartQuote");
const mediaPlatformCartAmounts_1 = require("./mediaPlatformCartAmounts");
const mediaReferenceRates_1 = require("./mediaReferenceRates");
const sellerOnboarding_1 = require("./sellerOnboarding");
const db = () => admin.firestore();
const invalid = (message) => new https_1.HttpsError('invalid-argument', message);
const denied = () => new https_1.HttpsError('permission-denied', 'Kein Zugriff auf diesen Warenkorb.');
const changed = () => new https_1.HttpsError('failed-precondition', 'Warenkorb oder Gesamtpreis hat sich geändert.', { reason: 'quote_changed' });
const key = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const digest = (token) => (0, node_crypto_1.createHash)('sha256').update(token).digest('hex');
const itemKeys = ['avatarId', 'documentId', 'mediaId', 'mediaType', 'bundleId', 'revision', 'position', 'version', 'playlistId',
    'itemId', 'amount', 'currency', 'expectedCredits', 'sellerRevision', 'deliveryConsent', 'campaignId', 'timelineVersion', 'utcOffsetMinutes'];
const identifierKeys = new Set(['avatarId', 'documentId', 'mediaId', 'bundleId', 'playlistId', 'itemId', 'campaignId']);
function cleanItems(value, limit) {
    if (!Array.isArray(value) || !value.length || value.length > limit)
        throw invalid('Ungültige Anzahl an Warenkorbpositionen.');
    return value.map(input => {
        if (!input || typeof input !== 'object')
            throw invalid('Ungültiges Angebot.');
        const item = {};
        for (const field of itemKeys) {
            const v = input[field];
            if (v == null)
                continue;
            if (typeof v === 'number' && !Number.isSafeInteger(v) || typeof v === 'string' && (identifierKeys.has(field) ? !(0, mediaPricing_1.validMediaId)(v) : v.length > 300) ||
                typeof v !== 'number' && typeof v !== 'string')
                throw invalid('Ungültiges Angebot.');
            item[field] = v;
        }
        return item;
    });
}
function authorize(basket, uid, token) {
    if (basket.uid && uid === basket.uid)
        return;
    if (basket.uid && uid || !key(token) || !basket.tokenHash ||
        !(0, node_crypto_1.timingSafeEqual)(Buffer.from(basket.tokenHash, 'hex'), Buffer.from(digest(token), 'hex')))
        throw denied();
}
function childData(b, g) {
    return { action: b.source === 'campaign' ? 'start' : b.uid ? 'startAvatarCart' : 'startAvatarGuest',
        method: 'stripe', campaignId: b.campaignId, items: g.indexes.map(i => b.items[i]), origin: b.origin, requestId: g.requestId,
        ...(b.source === 'campaign' ? { repeatConfirmations: b.repeatConfirmations } : { confirmRepeat: b.confirmRepeat }), expectedTotal: g.total };
}
async function groupItems(items, uid, campaignId) {
    const grouped = new Map(), free = [];
    let requiresEuro = false;
    await db().runTransaction(async (tx) => {
        var _a, _b;
        // Rebuild local arrays on a Firestore transaction retry.
        grouped.clear();
        free.length = 0;
        requiresEuro = false;
        let files = 0;
        for (const [index, item] of items.entries()) {
            let seller, price;
            if (item.bundleId != null) {
                if (campaignId || !(0, mediaPricing_1.validMediaId)(item.avatarId) || !(0, mediaPricing_1.validMediaId)(item.bundleId))
                    throw invalid('Ungültiges Bundle.');
                const bundle = await (0, avatarBundleOffers_1.readAvatarBundle)(tx, await tx.get(db().collection('avatars').doc(item.avatarId).collection('bundles').doc(item.bundleId)));
                seller = bundle.sellerId;
                price = bundle.price;
                files += bundle.files.length;
            }
            else {
                const offer = await (0, mediaPricing_1.readMediaOffer)(tx, item);
                if (item.timelineVersion && item.timelineVersion !== (0, mediaPricing_1.sourceVersion)(offer))
                    throw changed();
                if (offer.cents && (0, mediaMusicLicense_1.needsMusicTariff)((_a = offer.musicRights) === null || _a === void 0 ? void 0 : _a.kind))
                    requiresEuro = true;
                const campaign = campaignId || item.campaignId;
                const visible = campaign ? await (0, campaignOffers_1.campaignAccess)(tx, campaign, offer, undefined, typeof item.position === 'number' ? item.position : undefined) :
                    (await (0, mediaTimeline_1.publishedItems)(tx, uid !== null && uid !== void 0 ? uid : null, offer.avatar, item, offer)).length > 0;
                if (!visible)
                    throw new https_1.HttpsError('failed-precondition', 'Angebot nicht verfügbar.');
                seller = offer.sellerId;
                price = offer;
                files++;
            }
            if (files > avatarBundleLimits_1.maxBundleFiles)
                throw invalid('Ein Warenkorb kann höchstens ' + avatarBundleLimits_1.maxBundleFiles + ' Dateien enthalten.');
            try {
                (0, mediaPricing_1.checkMediaQuote)(price, item.amount, item.currency);
            }
            catch (error) {
                if (error instanceof https_1.HttpsError && error.message === 'MEDIA_PRICE_CHANGED')
                    throw changed();
                throw error;
            }
            if (!price.cents) {
                free.push(index);
                continue;
            }
            const id = JSON.stringify([seller, price.currency]), group = (_b = grouped.get(id)) !== null && _b !== void 0 ? _b : { indexes: [], total: 0, currency: price.currency, seller };
            group.indexes.push(index);
            group.total += (0, mediaPricing_1.stripeUnitAmount)(price, 1);
            grouped.set(id, group);
        }
    });
    const groups = [...grouped.values()];
    if (!groups.length)
        throw new https_1.HttpsError('failed-precondition', 'Kostenlose Dateien können ohne Kartenzahlung im Konto gespeichert werden.');
    groups[0].indexes.push(...free);
    return { groups, requiresEuro };
}
async function checkoutBasket(uid, data, client, ip, origin, start) {
    var _a, _b, _c, _d, _e, _f, _g;
    const token = (_a = data.resumeToken) !== null && _a !== void 0 ? _a : data.guestToken;
    let id, basket;
    if (data.action === 'basketStart' || data.action === 'basketQuote') {
        const quoting = data.action === 'basketQuote';
        const source = data.source;
        if (!['avatars', 'campaign'].includes(source) || (!quoting && (typeof data.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(data.requestId) ||
            (!uid || token != null) && !key(token))) || source === 'campaign' && !(0, mediaPricing_1.validMediaId)(data.campaignId) ||
            source === 'avatars' && data.campaignId != null)
            throw invalid('Ungültiger Warenkorbstart.');
        const items = cleanItems(data.items, uid && source === 'avatars' ? 40 : 4);
        if (items.filter(i => i.bundleId != null).length > 4)
            throw invalid('Zu viele Bundles.');
        if (source === 'campaign' && items.some(i => i.position != null) &&
            (items.some(i => i.position == null) || new Set(items.map(i => i.position)).size !== items.length))
            throw invalid('Ungültige Platzzuordnung.');
        const totals = data.expectedTotals;
        if (!totals || typeof totals !== 'object' || Array.isArray(totals) || !Object.entries(totals).length ||
            Object.entries(totals).some(([currency, n]) => !(/^[a-z]{3}$/).test(currency) || typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0))
            throw invalid('Ungültige Währungssummen.');
        const ordered = Object.keys(totals).sort().map(c => [c, totals[c]]);
        // Confirmation retries belong to the same attempt. Keep the legacy flag
        // in the signature for existing baskets only, never as campaign consent.
        const signatureFor = (flag) => { var _a; return (0, mediaPricing_1.mediaKey)([source, (_a = data.campaignId) !== null && _a !== void 0 ? _a : '', JSON.stringify(items), JSON.stringify(ordered), String(flag)]); };
        const confirmRepeat = source === 'avatars' && data.confirmRepeat === true;
        const signature = signatureFor(confirmRepeat);
        id = (0, mediaPricing_1.mediaKey)(['media-basket-v1', uid !== null && uid !== void 0 ? uid : 'guest', (_b = data.requestId) !== null && _b !== void 0 ? _b : 'quote']);
        const ref = db().collection('mediaCheckoutBaskets').doc(id);
        basket = quoting ? undefined : (await ref.get()).data();
        const verifyQuote = async () => {
            var _a, _b, _c, _d;
            if (ordered.some(([c]) => !(0, mediaPricing_1.currentMediaCurrency)(c)))
                throw invalid('Medienangebote sind nur in EUR oder USD verfügbar.');
            const allowed = db().collection('campaignCheckoutThrottle').doc((0, mediaPricing_1.mediaKey)(['basket', uid !== null && uid !== void 0 ? uid : ip]));
            await db().runTransaction(async (tx) => {
                const throttle = await tx.get(allowed), hour = Math.floor(Date.now() / 3600000);
                const count = throttle.get('hour') === hour ? throttle.get('count') : 0;
                if (count >= 30)
                    throw new https_1.HttpsError('resource-exhausted', 'Bitte später erneut versuchen.');
                tx.set(allowed, { hour, count: count + 1 });
            });
            const { groups: split, requiresEuro } = await groupItems(items, uid, data.campaignId), actual = new Map();
            for (const group of split)
                actual.set(group.currency, ((_a = actual.get(group.currency)) !== null && _a !== void 0 ? _a : 0) + group.total);
            if (actual.size !== ordered.length || [...actual].some(([c, n]) => totals[c] !== n))
                throw changed();
            const price = await (0, mediaCartQuote_1.makeCartPriceQuote)(items, JSON.stringify([source, uid !== null && uid !== void 0 ? uid : '', (_b = data.campaignId) !== null && _b !== void 0 ? _b : '']), requiresEuro ? 'eur' : data.chargeCurrency, quoting ? undefined : data.quoteId);
            const rate = price.chargeCurrency === 'usd' ? ((_d = (_c = price.reference) === null || _c === void 0 ? void 0 : _c.usdPerEur) !== null && _d !== void 0 ? _d : (await (0, mediaReferenceRates_1.mediaReferenceRate)('usd')).unitsPerEuroMicros / 1000000) : 1;
            (0, mediaPlatformCartAmounts_1.checkSellerFeeCoverage)(split.flatMap(g => g.indexes.map(i => ({ sellerId: g.seller, gross: price.items[i].chargeMinor, royaltyMicros: 0 }))), rate);
            return price;
        };
        if (quoting)
            return verifyQuote();
        const initialize = async () => {
            var _a, _b;
            const price = await verifyQuote();
            if (price.reference && !data.quoteId)
                throw new https_1.HttpsError('failed-precondition', 'Bitte den umgerechneten Gesamtpreis bestätigen.', { reason: 'quote_changed' });
            const planned = { source, uid: uid !== null && uid !== void 0 ? uid : null, items, signature, campaignId: (_a = data.campaignId) !== null && _a !== void 0 ? _a : null, tokenHash: key(token) ? digest(token) : null,
                origin: (0, sellerOnboarding_1.appOrigin)(data.origin, origin), confirmRepeat, createdAt: Date.now(), groups: [], price,
                ...(source === 'campaign' && { repeatConfirmations: (_b = data.repeatConfirmations) !== null && _b !== void 0 ? _b : [] }) };
            const indexes = items.map((_, i) => i), total = price.chargeTotalMinor, requestId = (0, node_crypto_1.randomUUID)();
            const child = childData(planned, { indexes, total, requestId });
            const quote = await start(uid, child, client, ip, planned.origin, { id, price, quoteOnly: true });
            if (!quote.preview || quote.preview.total !== total || quote.preview.currency !== price.chargeCurrency)
                throw changed();
            planned.groups.push({ indexes, total, requestId, order: quote.order, snapshot: quote.preview.snapshot });
            return db().runTransaction(async (tx) => {
                if (uid && (await tx.get(db().collection('accountErasures').doc(uid))).exists)
                    throw changed();
                const existing = await tx.get(ref);
                if (existing.exists)
                    return existing.data();
                tx.create(ref, planned);
                return planned;
            });
        };
        if (!basket) {
            try {
                basket = await initialize();
            }
            catch (error) {
                // A parallel start may already have registered these items and locked them for its first payment.
                basket = (await ref.get()).data();
                if (!basket)
                    throw error;
            }
        }
        authorize(basket, uid, token);
        const legacy = source === 'campaign' && basket.confirmRepeat && basket.signature === signatureFor(true);
        if (!legacy && basket.signature !== signature || basket.price && data.chargeCurrency && basket.price.chargeCurrency !== data.chargeCurrency)
            throw changed();
        // A newer purchase may have appeared after the preview, before reservation.
        if (source === 'campaign' && data.repeatConfirmations)
            basket = { ...basket, repeatConfirmations: data.repeatConfirmations };
    }
    else {
        if (data.action !== 'basketNext' || !key(data.basket))
            throw invalid('Ungültiger Warenkorb.');
        id = data.basket;
        basket = (await db().collection('mediaCheckoutBaskets').doc(id).get()).data();
        if (!basket)
            throw denied();
        authorize(basket, uid, token);
    }
    const paidOrders = [], paidItemIndexes = [], purchasePages = [];
    const base = basket.origin + '/promotion.html?', result = { basket: id, paidOrders, paidItemIndexes, purchasePages, totalGroups: basket.groups.length,
        resumePage: base + 'basket=' + id + (key(token) && basket.tokenHash === digest(token) ? '#resume=' + token : '') };
    const review = (order) => ({ ...result, state: 'review',
        ...(order.get('reason') === 'music_review' && { refundStatus: order.get('refundStatus') || 'pending' }) });
    for (const g of basket.groups) {
        const order = db().collection('campaignMediaOrders').doc(g.order);
        const saved = await order.get(), state = saved.get('state');
        if (state === 'review') {
            if (saved.get('reason') === 'music_review' && saved.get('session') &&
                ['pending', 'requires_action'].includes((_c = saved.get('refundStatus')) !== null && _c !== void 0 ? _c : 'pending')) {
                // The signed notification may be delayed. Reconcile only the
                // authorized basket's own payment, using the original account.
                const { reconcileBuyerCart } = await Promise.resolve().then(() => __importStar(require('./campaignCart')));
                await reconcileBuyerCart(saved, client());
                return review(await order.get());
            }
            return review(saved);
        }
        if (state === 'expired')
            return { ...result, state, ...(0, mediaCardAuthentication_1.declinedMediaReason)(saved.get('reason')) };
        if (basket.expiredGroup === g.order && !state)
            return { ...result, state: 'expired' };
        if (state !== 'paid') {
            if (!state && Date.now() - basket.createdAt >= 86400000)
                return { ...result, state: 'expired' };
            try {
                const next = await start((_d = basket.uid) !== null && _d !== void 0 ? _d : undefined, childData(basket, g), client, ip, basket.origin, { id, snapshot: g.snapshot, price: basket.price });
                if ('url' in next)
                    return { ...result, state: 'open', order: g.order, session: next.session, url: next.url, purchasePage: base + 'order=' + g.order };
                if (!('ok' in next) || !next.ok)
                    throw changed();
            }
            catch (error) {
                const e = error;
                if (((_e = e.details) === null || _e === void 0 ? void 0 : _e.reason) === 'checkout_expired')
                    return { ...result, state: 'expired', ...(0, mediaCardAuthentication_1.declinedMediaReason)((await order.get()).get('reason')) };
                const latest = await order.get();
                if (((_f = e.details) === null || _f === void 0 ? void 0 : _f.reason) === 'music_refund' || latest.get('state') === 'review')
                    return review(latest);
                // Previous purchases are durable even when a remaining offer has changed.
                if (paidOrders.length && ['failed-precondition', 'not-found', 'already-exists', 'permission-denied'].includes((_g = e.code) !== null && _g !== void 0 ? _g : '')) {
                    const stopped = await db().runTransaction(async (tx) => {
                        if ((await tx.get(order)).exists)
                            return false;
                        tx.update(db().collection('mediaCheckoutBaskets').doc(id), { expiredGroup: g.order });
                        return true;
                    });
                    return { ...result, state: stopped ? 'expired' : 'review' };
                }
                throw error;
            }
        }
        paidOrders.push(g.order);
        paidItemIndexes.push(...g.indexes);
        paidItemIndexes.sort((a, b) => a - b);
        purchasePages.push(base + 'order=' + g.order);
    }
    return { ...result, state: 'paid' };
}
//# sourceMappingURL=mediaCheckoutBasket.js.map