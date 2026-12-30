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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ghostCashCheckout = exports.reconcileGhostCash = void 0;
exports.checkExpiredGhostOrders = checkExpiredGhostOrders;
exports.startGhostCash = startGhostCash;
exports.settleGhostCash = settleGhostCash;
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const node_crypto_1 = require("node:crypto");
const stripe_1 = __importDefault(require("stripe"));
const ghostLabels_1 = require("./ghostLabels");
const sellerOnboarding_1 = require("./sellerOnboarding");
const stripeEnvironment_1 = require("./stripeEnvironment");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const mediaCardAuthentication_1 = require("./mediaCardAuthentication");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const mediaPricing_1 = require("./mediaPricing");
const marketWallet_1 = require("./marketWallet");
const mediaDirectFees_1 = require("./mediaDirectFees");
const purchaseConfirmation_1 = require("./purchaseConfirmation");
const invoiceBasis_1 = require("./invoiceBasis");
const libraryDelivery_1 = require("./libraryDelivery");
const mediaMoment_1 = require("./mediaMoment");
const mediaBuyerAccess_1 = require("./mediaBuyerAccess");
const db = () => admin.firestore();
const orderRef = (id) => db().collection('ghostCashOrders').doc(id);
const failed = (message) => new functions.https.HttpsError('failed-precondition', message);
const review = () => new functions.https.HttpsError('failed-precondition', 'White-Label-Zahlung nicht freigegeben.', { reason: 'music_review' });
const twoWeeks = 14 * 86400000;
const taxCodes = { audio: 'txcd_10401100', video: 'txcd_10402100', image: 'txcd_10501000', document: 'txcd_10503000' };
const timestamp = admin.firestore.Timestamp;
function refs(uid, id) {
    const row = db().doc('ghostSubmissions/' + id), buyer = db().doc('users/' + uid), receipt = 'ghost_' + id;
    return { row, buyer, receipt, lock: row.collection('cashReservations').doc(uid), holder: row.collection('holders').doc(uid), library: (0, libraryDelivery_1.libraryRef)(uid, receipt) };
}
async function finishWithoutPurchase(ref, state, reason, checkedVersion, refunded) {
    await db().runTransaction(async (tx) => {
        var _a;
        const order = await tx.get(ref);
        if (order.get('state') !== 'pending' || checkedVersion && !((_a = order.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(checkedVersion)))
            return;
        const { lock } = refs(order.get('uid'), order.get('labelId'));
        const reservation = await tx.get(lock);
        tx.update(ref, { state, ...(reason && { reason }), ...refunded, paymentReview: admin.firestore.FieldValue.delete() });
        if (reservation.get('order') === ref.id)
            tx.delete(lock);
    });
}
async function reviewPaidOrder(ref, session, reason) {
    await db().runTransaction(async (tx) => {
        const saved = await tx.get(ref);
        if (saved.get('state') !== 'pending' || saved.get('session') && saved.get('session') !== session ||
            saved.get('paymentReview') === reason)
            return;
        tx.update(ref, { paymentReview: reason, session });
    });
}
// Neither the deletion preflight nor the worker may initiate a capture.
async function checkExpiredGhostOrders(uid, client) {
    const pending = await db().collection('ghostCashOrders').where('uid', '==', uid).where('state', '==', 'pending').get();
    for (const order of pending.docs)
        await reconcileGhostOrder(order, client);
}
async function reconcileGhostOrder(order, client) {
    var _a, _b;
    const { session, expires, acceptedAt } = order.data();
    if (!Number.isSafeInteger(expires) || !Number.isSafeInteger(acceptedAt) || expires * 1000 > Date.now())
        return;
    const stripe = client !== null && client !== void 0 ? client : new stripe_1.default((0, stripeEnvironment_1.stripeKey)());
    if (order.get('liveMode') !== undefined && !(0, stripeEnvironment_1.stripeModeMatches)(order.get('liveMode')))
        return;
    let found;
    if (session)
        found = await stripe.checkout.sessions.retrieve(session);
    else {
        for await (const candidate of stripe.checkout.sessions.list({ created: { gte: Math.floor(acceptedAt / 1000) - 1, lte: expires }, limit: 100 })) {
            if (((_a = candidate.metadata) === null || _a === void 0 ? void 0 : _a.type) === 'ghost_cash' && candidate.metadata.orderKey === order.id) {
                found = candidate;
                break;
            }
        }
    }
    if (found && (((_b = found.metadata) === null || _b === void 0 ? void 0 : _b.type) !== 'ghost_cash' || found.metadata.orderKey !== order.id || session && session !== found.id))
        return;
    if ((found === null || found === void 0 ? void 0 : found.status) === 'complete') {
        if (found.payment_status !== 'paid' || !(0, stripeEnvironment_1.stripeModeMatches)(found.livemode) || !await (0, stripeEnvironment_1.ownsStripeSession)(found, stripe))
            return;
        if (order.get('approvedSession') !== found.id)
            return reviewPaidOrder(order.ref, found.id, 'missing_capture_approval');
        try {
            await settleGhostCash(stripe, found, true);
        }
        catch (error) {
            await reviewPaidOrder(order.ref, found.id, 'paid_delivery_pending');
            throw error;
        }
        return;
    }
    if (found && (found.status !== 'expired' || found.payment_status !== 'unpaid'))
        return;
    await finishWithoutPurchase(order.ref, 'expired', undefined, order.updateTime);
}
exports.reconcileGhostCash = functions.runWith({ timeoutSeconds: 240 }).pubsub.schedule('every 15 minutes').onRun(async () => {
    const cursor = db().doc('paymentMaintenance/ghostCash'), last = await cursor.get();
    let query = db().collection('ghostCashOrders').where('state', '==', 'pending').orderBy(admin.firestore.FieldPath.documentId()).limit(40);
    if (last.exists)
        query = query.startAfter(last.get('order'));
    const page = await query.get();
    for (let i = 0; i < page.size; i += 4)
        await Promise.all(page.docs.slice(i, i + 4).map(async (row) => {
            try {
                await reconcileGhostOrder(row);
            }
            catch (_a) {
                console.warn('GHOST payment still awaiting reconciliation');
            }
        }));
    if (page.size === 40)
        await cursor.set({ order: page.docs[39].id });
    else if (last.exists)
        await cursor.delete();
});
async function startGhostCash(stripe, uid, email, input, origin, liveMode) {
    var _a, _b, _c, _d, _e, _f, _g;
    if (!(0, mediaPricing_1.validMediaId)(input.id) || input.deliveryConsent !== marketWallet_1.consentVersion)
        throw failed('Bitte Sofortbereitstellung bestätigen.');
    const { row, lock, holder, library } = refs(uid, input.id);
    const reserved = await db().runTransaction(async (tx) => {
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw failed('Account unavailable');
        const [held, pending] = await tx.getAll(holder, lock);
        if (held.exists && await (0, mediaBuyerAccess_1.ghostAccessRevoked)(tx, uid, held.data()))
            throw failed('Diese Bestellung wurde erstattet.');
        if (held.exists)
            return { page: (0, libraryDelivery_1.libraryPage)(library.id) };
        if (pending.get('pending'))
            return { key: pending.get('order') };
        const { data: r, license, directCountries, declarationId, explicitContent } = await (0, ghostLabels_1.cashWhiteLabel)(tx, input.id, uid, input.expectedCents);
        const seller = await tx.get(db().doc('users/' + r.sellerId));
        const key = (0, mediaPricing_1.mediaKey)([uid, row.id, (0, node_crypto_1.randomUUID)()]), time = Date.now();
        tx.create(orderRef(key), { state: 'pending', uid, labelId: row.id, sellerId: r.sellerId, destination: seller.get('stripeConnectAccountId'),
            ...(liveMode !== undefined && { liveMode }),
            amount: r.cashCents, avatarId: r.avatarId, artistAvatarId: r.input.avatarId, type: r.input.mediaType, releaseAt: r.releaseAt,
            version: r.version, assets: r.assets, license, ...(directCountries && { directCountries, declarationId }), explicitContent, origin, email, contract: (0, purchaseConfirmation_1.purchaseContract)(email), acceptedAt: time,
            expires: Math.floor(time / 1000) + 3600, consent: { text: marketWallet_1.consentText, version: marketWallet_1.consentVersion, acceptedAt: timestamp.fromMillis(time) } });
        tx.set(lock, { order: key, pending: true });
        return { key };
    });
    if (reserved.page)
        return { page: reserved.page };
    const ref = orderRef(reserved.key), snapshot = await ref.get(), order = snapshot.data();
    if (order.session) {
        const session = await stripe.checkout.sessions.retrieve(order.session);
        if (session.status === 'open' && session.url)
            return { url: session.url, order: ref.id };
        await settleGhostCash(stripe, session);
        const saved = await ref.get();
        if (saved.get('state') === 'paid')
            return { page: (0, libraryDelivery_1.libraryPage)(library.id) };
        if (saved.get('state') === 'expired')
            return startGhostCash(stripe, uid, email, input, origin, liveMode);
        throw failed('Die Zahlung ist noch offen oder wurde von der Bank abgelehnt.');
    }
    if (order.expires <= Date.now() / 1000 + 1800) {
        // Retry the original request after an ambiguous network error only within Stripe's expiry window.
        // A missing session may already have been created. Locate it before releasing the reservation.
        for await (const s of stripe.checkout.sessions.list({ created: { gte: Math.floor(order.acceptedAt / 1000) - 1, lte: order.expires }, limit: 100 })) {
            if (((_a = s.metadata) === null || _a === void 0 ? void 0 : _a.orderKey) !== ref.id || s.metadata.type !== 'ghost_cash')
                continue;
            await ref.update({ session: s.id });
            return startGhostCash(stripe, uid, email, input, origin, liveMode);
        }
        await finishWithoutPurchase(ref, 'expired', undefined, snapshot.updateTime);
        return startGhostCash(stripe, uid, email, input, origin, liveMode);
    }
    const account = await (0, stripeAccountOwner_1.ownedStripeAccount)(stripe, order.destination, order.sellerId).catch(async (error) => {
        if (error.code === 'permission-denied' || error.code === 'resource_missing')
            await finishWithoutPurchase(ref, 'unavailable', undefined, snapshot.updateTime);
        throw error;
    });
    if (!account.payouts_enabled || ((_b = account.capabilities) === null || _b === void 0 ? void 0 : _b.transfers) !== 'active' || ((_e = (_d = (_c = account.settings) === null || _c === void 0 ? void 0 : _c.payouts) === null || _d === void 0 ? void 0 : _d.schedule) === null || _e === void 0 ? void 0 : _e.interval) === 'manual') {
        await finishWithoutPurchase(ref, 'unavailable', undefined, snapshot.updateTime);
        throw failed('Automatische Bankauszahlung derzeit nicht verfügbar.');
    }
    const session = await stripe.checkout.sessions.create({ ...mediaCardAuthentication_1.mediaCardOptions, mode: 'payment', expires_at: order.expires,
        customer_email: order.email, billing_address_collection: 'required', automatic_tax: { enabled: true, liability: { type: 'self' } },
        metadata: { type: 'ghost_cash', orderKey: ref.id }, line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: order.amount,
                    tax_behavior: 'inclusive', product_data: { name: (0, ghostLabels_1.neutralName)(order.labelId), tax_code: (_g = (_f = order.license) === null || _f === void 0 ? void 0 : _f.taxCode) !== null && _g !== void 0 ? _g : taxCodes[order.type] } } }],
        success_url: order.origin + '/ghost-return.html?order=' + ref.id, cancel_url: order.origin + '/ghost-return.html?cancel=1&order=' + ref.id }, { idempotencyKey: 'ghost-' + ref.id }).catch(async (error) => {
        // A lost response can still represent a live session. Only release a definitively rejected request.
        if (error.type === 'StripeInvalidRequestError' && error.code !== 'idempotency_key_in_use')
            await finishWithoutPurchase(ref, 'unavailable', undefined, snapshot.updateTime);
        throw error;
    });
    await ref.update({ session: session.id });
    if (!session.url)
        throw failed('Checkout nicht verfügbar.');
    return { url: session.url, order: ref.id };
}
async function settleGhostCash(stripe, session, paidRecovery = false) {
    var _a, _b, _c, _d, _e, _f;
    const md = session.metadata;
    if ((md === null || md === void 0 ? void 0 : md.type) !== 'ghost_cash' || !(0, mediaPricing_1.validMediaId)(md.orderKey))
        throw Error('Invalid GHOST session');
    const ref = orderRef(md.orderKey), order = (await ref.get()).data();
    if (!order || order.session && order.session !== session.id)
        throw Error('Unknown GHOST session');
    if (order.state !== 'pending')
        return;
    if (session.status === 'expired') {
        await finishWithoutPurchase(ref, 'expired');
        return;
    }
    if (session.status !== 'complete')
        return;
    const { buyer, receipt, lock, holder, library } = refs(order.uid, order.labelId);
    let declineReason;
    if (paidRecovery && (session.payment_status !== 'paid' || order.approvedSession !== session.id))
        throw Error('Missing capture approval');
    const payment = paidRecovery ? 'paid' : await (0, mediaCardAuthentication_1.authenticateMediaCheckout)(stripe, session, { orderKey: ref.id, currency: 'eur', amount: order.amount }, async (time, awaitingCapture) => {
        var _a, _b, _c, _d, _e;
        declineReason = 'seller_tax_review';
        if (((_a = session.automatic_tax) === null || _a === void 0 ? void 0 : _a.status) !== 'complete' || ((_b = session.automatic_tax.liability) === null || _b === void 0 ? void 0 : _b.type) !== 'self')
            throw review();
        (0, mediaMusicLicense_1.checkDirectSaleCountry)(order.directCountries, (_d = (_c = session.customer_details) === null || _c === void 0 ? void 0 : _c.address) === null || _d === void 0 ? void 0 : _d.country);
        const license = (0, mediaMusicLicense_1.settleMusicLicense)(order.license, { ...session, payment_status: 'paid' }, time);
        if (license && ((_e = order.license) === null || _e === void 0 ? void 0 : _e.schema) === 'society-download-v1') {
            const fees = (0, mediaDirectFees_1.roundedSaleFees)(order.amount, license.royaltyMicros);
            if (fees.commissionCents + fees.licenseCents + license.taxCents >= order.amount)
                throw review();
        }
        await db().runTransaction(async (tx) => {
            var _a, _b, _c, _d, _e;
            const [reservation, saved] = await tx.getAll(lock, ref);
            if (saved.get('state') === 'paid' && saved.get('session') === session.id)
                return;
            if (saved.get('state') !== 'pending')
                throw review();
            // An out-of-band Auth deletion can predate the payment callback.
            if (awaitingCapture && await (0, stripeAccountOwner_1.accountDeletionPending)(tx, order.uid))
                throw review();
            if (awaitingCapture && order.destination) {
                const target = await tx.get((0, stripeAccountOwner_1.sellerAccountBinding)(order.destination));
                if (target.exists && (target.get('status') === 'disconnected' || target.get('uid') !== order.sellerId)) {
                    declineReason = 'seller_account_unavailable';
                    throw review();
                }
            }
            if (saved.get('approvedSession') === session.id)
                return;
            if (reservation.get('order') !== ref.id)
                throw review();
            try {
                const reservedTariff = ((_a = order.license) === null || _a === void 0 ? void 0 : _a.schema) === 'society-download-v1';
                const offer = await (0, ghostLabels_1.cashWhiteLabel)(tx, order.labelId, order.uid, order.amount, time, reservedTariff, 'reserved');
                if (offer.data.version !== order.version || ((order.directCountries || offer.directCountries) && offer.declarationId !== order.declarationId) || (reservedTariff ? offer.declarationId !== order.license.declarationId :
                    ((_b = offer.license) === null || _b === void 0 ? void 0 : _b.declarationId) !== ((_c = order.license) === null || _c === void 0 ? void 0 : _c.declarationId) || ((_d = offer.license) === null || _d === void 0 ? void 0 : _d.contractRevision) !== ((_e = order.license) === null || _e === void 0 ? void 0 : _e.contractRevision)))
                    throw review();
            }
            catch (error) {
                if (['failed-precondition', 'permission-denied', 'not-found', 404].includes(error.code))
                    throw review();
                throw error;
            }
            tx.update(ref, { approvedSession: session.id });
        });
    });
    if (payment === 'declined') {
        await finishWithoutPurchase(ref, 'declined', declineReason);
        return;
    }
    if (payment !== 'paid')
        throw Error('Awaiting bank capture');
    const paid = await stripe.checkout.sessions.retrieve(session.id, { expand: ['total_details.breakdown', 'payment_intent.latest_charge.balance_transaction'] });
    const intent = paid.payment_intent;
    const charge = intent && typeof intent === 'object' ? intent.latest_charge : null;
    const balance = charge && typeof charge === 'object' ? charge.balance_transaction : null;
    if (paidRecovery && (paid.id !== session.id || ((_a = paid.metadata) === null || _a === void 0 ? void 0 : _a.orderKey) !== ref.id || paid.metadata.type !== 'ghost_cash' ||
        !intent || typeof intent === 'string' || intent.status !== 'succeeded' || intent.amount_received !== order.amount ||
        intent.capture_method !== 'manual' || paid.currency !== 'eur'))
        throw Error('Unconfirmed GHOST capture');
    if (paid.payment_status !== 'paid' || !charge || typeof charge === 'string' || !balance || typeof balance === 'string' || balance.currency !== 'eur' ||
        balance.amount !== order.amount || !charge.captured || !charge.paid || paid.amount_total !== order.amount)
        throw Error('Awaiting settled EUR payment');
    if (charge.refunded && charge.amount_refunded === order.amount) {
        let confirmed = 0;
        const seen = new Set();
        for await (const refund of stripe.refunds.list({ charge: charge.id, limit: 100 })) {
            if (refund.status !== 'succeeded' || seen.has(refund.id))
                continue;
            if ((typeof refund.charge === 'string' ? refund.charge : (_b = refund.charge) === null || _b === void 0 ? void 0 : _b.id) !== charge.id || refund.currency !== 'eur')
                throw Error('GHOST refund mismatch');
            confirmed += refund.amount;
            seen.add(refund.id);
        }
        if (confirmed !== order.amount)
            throw Error('GHOST refund awaiting confirmation');
        await finishWithoutPurchase(ref, 'refunded', 'refunded_before_delivery', undefined, { session: paid.id, charge: charge.id });
        return;
    }
    const tax = (_c = paid.total_details) === null || _c === void 0 ? void 0 : _c.amount_tax, taxes = (_e = (_d = paid.total_details) === null || _d === void 0 ? void 0 : _d.breakdown) === null || _e === void 0 ? void 0 : _e.taxes;
    if (typeof tax !== 'number' || !Number.isSafeInteger(tax) || tax < 0 || tax > order.amount || !taxes || taxes.reduce((sum, t) => sum + t.amount, 0) !== tax)
        throw Error('Awaiting Stripe tax evidence');
    if (!Number.isSafeInteger(balance.created) || balance.created < charge.created)
        throw Error('Missing capture timestamp');
    const paidAt = balance.created * 1000, music = (0, mediaMusicLicense_1.settleMusicLicense)(order.license, paid, charge.created * 1000);
    const address = (_f = paid.customer_details) === null || _f === void 0 ? void 0 : _f.address;
    const name = (0, ghostLabels_1.neutralName)(order.labelId), page = (0, libraryDelivery_1.libraryPage)(library.id), transaction = buyer.collection('transactions').doc(receipt);
    const at = timestamp.fromMillis(paidAt);
    await db().runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e;
        const [saved, owner, recipient, reservation, h] = await tx.getAll(ref, db().doc('users/' + order.sellerId), buyer, lock, holder);
        if (saved.get('state') === 'paid')
            return;
        if (saved.get('state') !== 'pending' || reservation.get('order') !== ref.id || h.exists)
            throw Error('GHOST reservation mismatch');
        if ((paidRecovery && !recipient.exists) || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, order.uid)) {
            if (saved.get('paymentReview') !== 'buyer_unavailable')
                tx.update(ref, { paymentReview: 'buyer_unavailable', session: paid.id });
            return;
        }
        const basis = (0, invoiceBasis_1.invoiceBasis)({ amount: order.amount, currency: 'EUR', mediaName: name }, 'G-' + ref.id.slice(0, 24), paidAt, order.uid, recipient.data());
        Object.assign(basis, { confirmationId: (0, purchaseConfirmation_1.confirmationId)(transaction), deliveryConsent: { text: marketWallet_1.consentText, acceptedMs: order.acceptedAt },
            vatCents: tax, netCents: order.amount - tax, vatPercent: taxes.reduce((sum, t) => sum + t.rate.percentage, 0),
            buyer: { name: ((_a = paid.customer_details) === null || _a === void 0 ? void 0 : _a.name) || basis.buyer.name, email: order.email, street: [address === null || address === void 0 ? void 0 : address.line1, address === null || address === void 0 ? void 0 : address.line2].filter(Boolean).join(' '),
                city: (_b = address === null || address === void 0 ? void 0 : address.city) !== null && _b !== void 0 ? _b : '', postalCode: (_c = address === null || address === void 0 ? void 0 : address.postal_code) !== null && _c !== void 0 ? _c : '', country: (_d = address === null || address === void 0 ? void 0 : address.country) !== null && _d !== void 0 ? _d : '' } });
        const asset = order.assets.neutral;
        const shared = { avatarId: order.avatarId, documentId: order.labelId, mediaId: order.labelId, mediaName: name, mediaUrl: page, storedUrl: page, explicitContent: order.explicitContent === true,
            amount: order.amount, price: order.amount / 100, currency: 'eur', paymentMethod: 'stripe', stripeSessionId: paid.id, downloadPage: page };
        (0, marketWallet_1.bookMediaSale)(tx, owner, { id: paid.id, buyerId: order.uid, avatarId: order.artistAvatarId, mediaId: order.labelId, mediaName: name,
            gross: order.amount, method: 'stripe', stripeFee: balance.fee, chargeId: charge.id, balanceTransaction: balance.id, destination: order.destination,
            chargeCurrency: 'eur', liveMode: paid.livemode, chargeAmountMinor: order.amount, notBefore: paidAt + twoWeeks, merchantTaxCents: tax,
            sellerCartFee: (0, mediaDirectFees_1.roundedSaleFees)(order.amount, (_e = music === null || music === void 0 ? void 0 : music.royaltyMicros) !== null && _e !== void 0 ? _e : 0), musicLicense: music });
        const evidence = music ? { musicLicense: (0, mediaMusicLicense_1.musicTermsForCountry)(order.license, music.territory, music.paidAt), saleId: paid.id } : {};
        tx.create(library, { ...asset, ...evidence, uid: order.uid, momentId: receipt, receiptId: receipt, basis: 'ghost_neutral', chargeId: charge.id,
            name: name + '.' + asset.extension, priorCount: 0, maxDownloads: 5 });
        tx.create(buyer.collection('purchased_media').doc(receipt), { ...shared, type: order.type, purchasedAt: at, momentId: receipt, transactionId: receipt });
        tx.create(buyer.collection('moments').doc(receipt), { ...(0, mediaMoment_1.purchasedMoment)(order.uid, receipt, { ...shared, mediaType: order.type }, 'stripe'),
            ...shared, copyPending: false, receiptId: receipt });
        tx.create(transaction, { ...shared, userId: order.uid, type: 'media_purchase', mediaType: order.type, status: 'completed', createdAt: at,
            invoiceNumber: basis.invoiceNumber, invoiceBasis: basis, deliveryConsent: order.consent });
        (0, purchaseConfirmation_1.queueSingleConfirmation)(tx, transaction, order.uid, basis, 'stripe', name, order.contract, { download: order.origin + page, invoiceTransaction: receipt });
        tx.create(holder, { receiptId: receipt, paymentMethod: 'stripe', chargeId: charge.id, redeemedAt: at, revealed: false, ...evidence });
        tx.set(db().doc('ghostRevealQueue/' + order.labelId), { dueAt: order.releaseAt, holders: admin.firestore.FieldValue.increment(1) }, { merge: true });
        tx.update(ref, { state: 'paid', session: paid.id, charge: charge.id, paidAt, paymentReview: admin.firestore.FieldValue.delete() });
        tx.delete(lock);
    });
}
exports.ghostCashCheckout = functions.region('us-central1').https.onCall(async (input, ctx) => {
    var _a, _b, _c, _d;
    const uid = (_a = ctx.auth) === null || _a === void 0 ? void 0 : _a.uid, email = (0, purchaseConfirmation_1.confirmedOrderAddress)((_b = ctx.auth) === null || _b === void 0 ? void 0 : _b.token);
    if (!uid || ((_d = (_c = ctx.auth) === null || _c === void 0 ? void 0 : _c.token.firebase) === null || _d === void 0 ? void 0 : _d.sign_in_provider) === 'anonymous')
        throw failed('Bitte anmelden.');
    const stripe = new stripe_1.default((0, stripeEnvironment_1.stripeKey)());
    if (input.action === 'start') {
        if (!email)
            throw failed('Bitte die E-Mail-Adresse für deine Kaufbestätigung bestätigen.');
        return startGhostCash(stripe, uid, email, input, (0, sellerOnboarding_1.appOrigin)(input.origin, ctx.rawRequest.get('origin')), (0, stripeEnvironment_1.stripeModeMatches)(true));
    }
    if (!['status', 'cancel'].includes(input.action) || !(0, mediaPricing_1.validMediaId)(input.order))
        throw failed('Unbekannte Bestellung.');
    const ref = orderRef(input.order), order = (await ref.get()).data();
    if (!order || order.uid !== uid)
        throw failed('Unbekannte Bestellung.');
    if (order.state === 'pending' && order.paymentReview)
        return { state: 'review' };
    if (order.state === 'pending' && order.session) {
        let s = await stripe.checkout.sessions.retrieve(order.session);
        if (input.action === 'cancel' && s.status === 'open')
            s = await stripe.checkout.sessions.expire(s.id);
        await settleGhostCash(stripe, s);
    }
    const final = await ref.get(), state = final.get('state');
    if (state === 'pending' && final.get('paymentReview'))
        return { state: 'review' };
    if (state === 'paid' && final.get('charge') && (await db().doc('mediaChargeSettlements/' + final.get('charge')).get()).get('buyerAccessRevoked'))
        return { state: 'refunded' };
    return { state, ...(final.get('reason') === 'seller_tax_review' && { reason: 'seller_tax_review' }), ...(state === 'paid' && { page: (0, libraryDelivery_1.libraryPage)(refs(uid, order.labelId).library.id) }) };
});
//# sourceMappingURL=ghostCash.js.map