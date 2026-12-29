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
exports.PendingCart = exports.orderRef = void 0;
exports.openBuyerCheckouts = openBuyerCheckouts;
exports.checkExpiredBuyerCheckouts = checkExpiredBuyerCheckouts;
exports.checkExpiredCheckouts = checkExpiredCheckouts;
exports.withCartCheck = withCartCheck;
exports.currentOrder = currentOrder;
exports.reserveOrder = reserveOrder;
exports.prepareOrder = prepareOrder;
exports.stripeSession = stripeSession;
exports.markExpired = markExpired;
exports.closeOrder = closeOrder;
const admin = __importStar(require("firebase-admin"));
const v1_1 = require("firebase-functions/v1");
const mediaPricing_1 = require("./mediaPricing");
const config_1 = require("./config");
const mediaMoment_1 = require("./mediaMoment");
const marketWallet_1 = require("./marketWallet");
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const mediaDirectFees_1 = require("./mediaDirectFees");
const mediaCheckoutScope_1 = require("./mediaCheckoutScope");
const mediaCardAuthentication_1 = require("./mediaCardAuthentication");
const db = () => admin.firestore();
const orderRef = (key) => db().collection('mediaCheckoutOrders').doc(key);
exports.orderRef = orderRef;
const slotRef = (uid, key) => db().collection('mediaCheckoutReservations').doc((0, mediaPricing_1.mediaKey)([uid, key]));
// Older single-item orders have neither status flag until they settle. A
// comparison against false would miss exactly those still payable orders.
async function openBuyerCheckouts(uid, tx) {
    const single = db().collection('mediaCheckoutOrders').where('userId', '==', uid)
        .select('expired', 'fulfilled', 'expires', 'sessionId', 'stripeAccount');
    const carts = db().collection('campaignMediaOrders').where('uid', '==', uid)
        .where('method', '==', 'stripe').where('state', '==', 'open')
        .select('expires', 'session', 'stripeAccount', 'state');
    const [orders, baskets] = await Promise.all([tx ? tx.get(single) : single.get(), tx ? tx.get(carts) : carts.get()]);
    return [...orders.docs.filter(row => !row.get('expired') && !row.get('fulfilled')), ...baskets.docs];
}
// A failed staging request or lost provider response may leave no webhook.
// Reconcile strictly after expiry, without creating, cancelling or capturing.
async function checkExpiredBuyerCheckouts(uid, client) {
    await checkExpiredCheckouts(await openBuyerCheckouts(uid), client);
}
async function checkExpiredCheckouts(orders, client) {
    var _a, _b, _c;
    for (const row of orders) {
        if (!row.exists || !row.updateTime || !row.createTime)
            continue;
        const version = row.updateTime;
        const single = row.ref.parent.id === 'mediaCheckoutOrders';
        if (single ? row.get('expired') || row.get('fulfilled') : row.get('state') !== 'open')
            continue;
        // Legacy orders use the same 24-hour window as currentOrder.
        const expires = (_a = row.get('expires')) !== null && _a !== void 0 ? _a : Math.floor(row.createTime.toMillis() / 1000) + 86400;
        const id = row.get(single ? 'sessionId' : 'session');
        if (!Number.isSafeInteger(expires) || expires * 1000 > Date.now())
            continue;
        const type = single ? 'media_purchase' : 'campaign_cart';
        const sessions = client().checkout.sessions, scope = (0, mediaCheckoutScope_1.checkoutScope)(row.get('stripeAccount'));
        let found;
        if (id)
            found = await sessions.retrieve(id, {}, scope);
        else {
            for await (const candidate of sessions.list({ created: { gte: expires - 86405, lte: expires }, limit: 100 }, scope)) {
                if (((_b = candidate.metadata) === null || _b === void 0 ? void 0 : _b.orderKey) === row.id) {
                    found = candidate;
                    break;
                }
            }
        }
        if (found && (((_c = found.metadata) === null || _c === void 0 ? void 0 : _c.type) !== type || found.metadata.orderKey !== row.id ||
            found.status !== 'expired' || found.payment_status !== 'unpaid' || id && found.id !== id))
            continue;
        if (single) {
            await markExpired(row.id, found === null || found === void 0 ? void 0 : found.id, undefined, row.updateTime);
            continue;
        }
        const stages = await db().runTransaction(async (tx) => {
            var _a;
            const cart = await tx.get(row.ref);
            if (!((_a = cart.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(version)))
                return [];
            if (cart.get('directFees'))
                await (0, mediaDirectFees_1.releaseDirectFees)(tx, row.id);
            tx.update(row.ref, { state: 'expired', ...(found && { session: found.id }) });
            return cart.get('lines').filter(l => !l.externalOriginal).map(l => l.stage);
        });
        await Promise.all([...new Set(stages)].map(mediaMoment_1.releaseCheckoutFiles));
    }
}
class PendingCart extends Error {
    constructor(cart) {
        super('Pending card checkout');
        this.cart = cart;
    }
}
exports.PendingCart = PendingCart;
// Expiry ends the payment window, not a payment already made. Resolve the
// specific prior cart outside Firestore, then repeat all ownership checks.
async function withCartCheck(client, attempt) {
    const checked = new Set();
    for (;;) {
        try {
            return await attempt();
        }
        catch (error) {
            if (!(error instanceof PendingCart))
                throw error;
            const { cart } = error;
            if (checked.has(cart.id))
                throw new v1_1.https.HttpsError('failed-precondition', 'Diese Kartenzahlung wird noch geprüft.');
            checked.add(cart.id);
            await (await Promise.resolve().then(() => __importStar(require('./campaignCart')))).reconcileBuyerCart(cart, client());
        }
    }
}
async function currentOrder(tx, uid, offer) {
    const cartLock = await tx.get(db().collection('campaignBuyerReservations').doc((0, mediaPricing_1.mediaKey)([uid, offer.key])));
    if (cartLock.exists) {
        const cart = await tx.get(db().collection('campaignMediaOrders').doc(cartLock.get('order')));
        if (cart.get('state') === 'open') {
            if (cart.get('uid') === uid && cart.get('method') === 'stripe' && cart.get('expires') <= Date.now() / 1000)
                throw new PendingCart(cart);
            throw new v1_1.https.HttpsError('failed-precondition', 'Für diese Datei ist ein Warenkorb-Checkout offen.');
        }
        if (cart.get('state') === 'review' && cart.get('refundStatus') !== 'succeeded')
            throw new v1_1.https.HttpsError('failed-precondition', 'Diese Kartenzahlung wird noch geprüft.');
    }
    const slot = await tx.get(slotRef(uid, offer.key));
    if (slot.exists) {
        const order = (await tx.get((0, exports.orderRef)(slot.get('orderKey')))).data();
        return order && !order.expired && !order.fulfilled ? order : null;
    }
    // Earlier versions had no per-buyer reservation. Drain any still-open
    // orders for this exact asset before allowing a new payment method.
    const matches = await tx.get(db().collection('mediaCheckoutOrders').where('userId', '==', uid)
        .where('avatarId', '==', offer.avatarId).where('mediaType', '==', offer.mediaType)
        .where('documentId', '==', offer.documentId));
    const legacy = matches.docs.find(doc => (!doc.get('started') || doc.get('legacySession')) &&
        !doc.get('expired') && !doc.get('fulfilled'));
    if (!legacy)
        return null;
    const started = Math.floor(legacy.createTime.toMillis() / 1000);
    const fields = { orderKey: legacy.id, legacySession: true, closing: true, prepared: true,
        started, expires: started + 24 * 3600 };
    tx.update(legacy.ref, fields);
    return { ...legacy.data(), ...fields };
}
async function reserveOrder(tx, uid, offer, amount, campaignEndsAt, campaignId, deliveryConsent, returnToLanding, connect, returnOrigin) {
    const { avatar, ...snapshot } = offer;
    const started = Math.floor(Date.now() / 1000);
    const expires = campaignEndsAt === undefined ? started + 86400 : Math.min(started + 86400, Math.floor(campaignEndsAt / 1000));
    // Stripe requires at least 30 minutes for a new hosted card checkout. An
    // existing shorter-lived checkout can still be resumed until its deadline.
    if (expires <= started + 1800)
        throw new v1_1.https.HttpsError('failed-precondition', 'The offer ends in less than 30 minutes. You can still pay with credits.', { reason: 'card_window' });
    const orderKey = (0, mediaPricing_1.mediaKey)([uid, offer.key, db().collection('mediaCheckoutOrders').doc().id]);
    const directFees = await (0, mediaDirectFees_1.reserveDirectFees)(tx, { orderKey, sellerId: offer.sellerId, account: connect.stripeAccount, currency: offer.currency,
        lines: [{ id: 'single', amountMinor: amount, ...(connect.musicLicense && { musicLicense: connect.musicLicense }) }] });
    const order = { ...snapshot, minimumFeeCents: marketWallet_1.mediaMinimumFeeCents, ...connect, directFees, commissionBps: marketWallet_1.mediaCommissionBps, userId: uid, orderKey, amount, managed: (0, mediaMoment_1.managedOriginal)(offer),
        started, expires, requireCardChallenge: true, returnBase: returnOrigin || process.env.APP_URL || 'https://' + (0, config_1.activeProjectId)() + '.web.app',
        ...(campaignId && { campaignId }), ...(campaignId && returnToLanding && { returnToLanding: true }), ...(deliveryConsent && { deliveryConsent }) };
    tx.create((0, exports.orderRef)(orderKey), { ...order, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    tx.set(slotRef(uid, offer.key), { orderKey });
    return order;
}
async function prepareOrder(order) {
    if (order.prepared)
        return;
    const staged = await (0, mediaMoment_1.stageCheckoutOriginal)(order, order.orderKey);
    const open = await (0, mediaPricing_1.runMediaTransaction)(db(), async (tx) => {
        const ref = (0, exports.orderRef)(order.orderKey);
        const current = (await tx.get(ref)).data();
        if (current.closing || current.expired || current.fulfilled)
            return false;
        tx.update(ref, { prepared: true, staged });
        return true;
    });
    if (!open) {
        // Another invocation may have prepared this same order before it closed.
        // Paid orders retain staged content until fulfillment confirms delivery.
        const current = (await (0, exports.orderRef)(order.orderKey).get()).data();
        if (staged && current.expired)
            await (0, mediaMoment_1.releaseCheckoutFiles)(order.orderKey);
        throw new v1_1.https.HttpsError('aborted', 'Checkout changed');
    }
}
function params(order) {
    const { avatarId, mediaId, mediaName, mediaType, mediaUrl, documentId, orderKey } = order;
    const landing = order.returnToLanding && order.campaignId ? order.returnBase + '/promotion.html?campaign=' + encodeURIComponent(order.campaignId) : null;
    const ref = order.stripeAccount ? '&order=' + orderKey : '';
    return { ...(0, mediaMusicLicense_1.musicCheckoutOptions)(order.musicLicense, order.stripeAccount), ...((0, mediaMusicLicense_1.directSaleTerritories)(order.musicRights) && { billing_address_collection: 'required' }), mode: 'payment', payment_method_types: ['card'], expires_at: order.expires,
        ...(order.requireCardChallenge && mediaCardAuthentication_1.mediaCardOptions),
        ...(order.directFees && { payment_intent_data: { ...(order.requireCardChallenge && mediaCardAuthentication_1.mediaCardOptions.payment_intent_data), application_fee_amount: order.directFees.applicationFeeAmount }, invoice_creation: { enabled: true }, adaptive_pricing: { enabled: false } }),
        line_items: [{ quantity: 1, price_data: { ...(0, mediaMusicLicense_1.musicPriceOptions)(order.musicLicense), currency: order.currency, unit_amount: order.amount,
                    product_data: { ...(0, mediaMusicLicense_1.musicProductOptions)(order.musicLicense), name: mediaName, description: 'Type: ' + mediaType } } }],
        success_url: landing ? landing + '&media_session={CHECKOUT_SESSION_ID}' + ref : `${order.returnBase}/stripe_success.html?avatarId=${encodeURIComponent(avatarId)}&mediaId=${encodeURIComponent(mediaId)}&mediaName=${encodeURIComponent(mediaName)}&session_id={CHECKOUT_SESSION_ID}${ref}`,
        cancel_url: landing ? landing + '&cancelled=true' : order.returnBase + '/stripe_success.html?cancelled=true',
        metadata: { type: 'media_purchase', userId: order.userId, avatarId, mediaId, documentId, mediaType,
            mediaName: mediaName.slice(0, 500), mediaUrl: !order.musicLicense && mediaUrl.length <= 500 ? mediaUrl : '', orderKey } };
}
// If the creating process died before recording Stripe's response, retry the
// immutable request. Past its creation window, look up that single attempt,
// including a payment whose completion webhook has not arrived yet.
async function stripeSession(order, stripe) {
    var _a;
    const sessions = stripe.checkout.sessions;
    const scope = (0, mediaCheckoutScope_1.checkoutScope)(order.stripeAccount);
    if (!!order.directFees !== !!order.stripeAccount)
        throw Error('Incomplete direct charge reservation');
    if (order.sessionId)
        return sessions.retrieve(order.sessionId, {}, scope);
    let session;
    const platformOrder = !order.directFees && !order.stripeAccount;
    const retiredCurrency = !(0, mediaPricing_1.currentMediaCurrency)(order.currency);
    if (platformOrder || order.legacySession || retiredCurrency || Math.floor(Date.now() / 1000) + 1800 >= order.expires) {
        for await (const s of sessions.list({ created: { gte: order.started - 5, lte: order.expires }, limit: 100 }, scope)) {
            if (((_a = s.metadata) === null || _a === void 0 ? void 0 : _a.orderKey) === order.orderKey) {
                session = s;
                break;
            }
        }
        const safeAfter = order.legacySession || platformOrder || retiredCurrency ? order.started + 300 : order.expires;
        if (!session && Date.now() / 1000 < safeAfter) {
            throw new v1_1.https.HttpsError('unavailable', 'Verifying checkout expiration');
        }
        if (!session)
            return null;
    }
    else {
        if (order.stripeAccount)
            await (0, mediaCheckoutScope_1.assertSellerCanCharge)(stripe, order.stripeAccount, order.sellerId);
        session = await sessions.create(params(order), { ...scope, idempotencyKey: order.orderKey });
    }
    await (0, exports.orderRef)(order.orderKey).update({ sessionId: session.id });
    return session;
}
async function markExpired(key, expectedSession, reason, checkedVersion) {
    const release = await (0, mediaPricing_1.runMediaTransaction)(db(), async (tx) => {
        var _a;
        const ref = (0, exports.orderRef)(key);
        const snapshot = await tx.get(ref);
        // A session binding or settlement may have arrived during provider lookup.
        if (checkedVersion && !((_a = snapshot.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(checkedVersion)))
            return false;
        const order = snapshot.data();
        if (!order || order.fulfilled || (expectedSession && order.sessionId && expectedSession !== order.sessionId))
            return false;
        const outcome = reason && expectedSession
            ? await tx.get(db().collection('users').doc(order.userId).collection('transactions').doc(expectedSession))
            : null;
        if ((outcome === null || outcome === void 0 ? void 0 : outcome.exists) && (outcome.get('type') !== 'media_payment_declined' || outcome.get('orderKey') !== key)) {
            throw Error('Checkout already has a different buyer outcome');
        }
        if (order.directFees)
            await (0, mediaDirectFees_1.releaseDirectFees)(tx, key);
        if (outcome && !outcome.exists) {
            // The buyer's checkout listener also receives declines. Only completed
            // ledger entries have an amount, invoice data and a booking timestamp.
            tx.create(outcome.ref, {
                type: 'media_payment_declined', status: reason, orderKey: key, stripeSessionId: expectedSession,
                userId: order.userId, resolvedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
        }
        tx.update(ref, { expired: true, ...(reason && { reason }), ...(expectedSession ? { sessionId: expectedSession } : {}) });
        return order.managed === true;
    });
    if (release)
        await (0, mediaMoment_1.releaseCheckoutFiles)(key);
}
// Free/credit purchases and price changes use the same Stripe close path.
// Once 'closing' is set, no invocation may return this checkout URL anymore.
async function closeOrder(key, client, fulfill) {
    const order = await (0, mediaPricing_1.runMediaTransaction)(db(), async (tx) => {
        const ref = (0, exports.orderRef)(key);
        const current = (await tx.get(ref)).data();
        if (current.expired || current.fulfilled)
            return null;
        if (!current.prepared) {
            if (current.directFees)
                await (0, mediaDirectFees_1.releaseDirectFees)(tx, key);
            tx.update(ref, { closing: true, expired: true });
            return null;
        }
        tx.update(ref, { closing: true });
        return current;
    });
    if (!order) {
        const state = (await (0, exports.orderRef)(key).get()).data();
        if (state.expired && state.managed)
            await (0, mediaMoment_1.releaseCheckoutFiles)(key);
        return;
    }
    const stripe = client();
    let session = await stripeSession(order, stripe);
    if ((session === null || session === void 0 ? void 0 : session.status) === 'complete' && order.requireCardChallenge) {
        await fulfill(session, order.stripeAccount);
        return;
    }
    if (session && session.status !== 'expired' && session.payment_status !== 'paid') {
        try {
            session = await stripe.checkout.sessions.expire(session.id, {}, (0, mediaCheckoutScope_1.checkoutScope)(order.stripeAccount));
        }
        catch (error) {
            session = await stripe.checkout.sessions.retrieve(session.id, {}, (0, mediaCheckoutScope_1.checkoutScope)(order.stripeAccount));
            if (session.status === 'complete' && order.requireCardChallenge) {
                await fulfill(session, order.stripeAccount);
                return;
            }
            if (session.status !== 'expired' && session.payment_status !== 'paid')
                throw error;
        }
    }
    if ((session === null || session === void 0 ? void 0 : session.payment_status) === 'paid') {
        await fulfill(session, order.stripeAccount);
        return;
    }
    if (session && session.status !== 'expired')
        throw new v1_1.https.HttpsError('unavailable', 'Checkout pending');
    await markExpired(key, session === null || session === void 0 ? void 0 : session.id);
}
//# sourceMappingURL=mediaCheckoutReservation.js.map