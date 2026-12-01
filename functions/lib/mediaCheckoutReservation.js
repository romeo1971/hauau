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
exports.orderRef = void 0;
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
const db = () => admin.firestore();
const orderRef = (key) => db().collection('mediaCheckoutOrders').doc(key);
exports.orderRef = orderRef;
const slotRef = (uid, key) => db().collection('mediaCheckoutReservations').doc((0, mediaPricing_1.mediaKey)([uid, key]));
async function currentOrder(tx, uid, offer) {
    const cartLock = await tx.get(db().collection('campaignBuyerReservations').doc((0, mediaPricing_1.mediaKey)([uid, offer.key])));
    if (cartLock.exists && cartLock.get('expires') > Date.now() / 1000) {
        const cart = await tx.get(db().collection('campaignMediaOrders').doc(cartLock.get('order')));
        if (cart.get('state') === 'open')
            throw new v1_1.https.HttpsError('failed-precondition', 'Für diese Datei ist ein Warenkorb-Checkout offen.');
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
function reserveOrder(tx, uid, offer, amount, campaignEndsAt, campaignId, deliveryConsent, returnToLanding = false) {
    const { avatar, ...snapshot } = offer;
    const started = Math.floor(Date.now() / 1000);
    const expires = campaignEndsAt === undefined ? started + 86400 : Math.min(started + 86400, Math.floor(campaignEndsAt / 1000));
    // Stripe requires at least 30 minutes for a new hosted card checkout. An
    // existing shorter-lived checkout can still be resumed until its deadline.
    if (expires <= started + 1800)
        throw new v1_1.https.HttpsError('failed-precondition', 'The offer ends in less than 30 minutes. You can still pay with credits.', { reason: 'card_window' });
    const orderKey = (0, mediaPricing_1.mediaKey)([uid, offer.key, db().collection('mediaCheckoutOrders').doc().id]);
    const order = { ...snapshot, minimumFeeCents: marketWallet_1.mediaMinimumFeeCents, userId: uid, orderKey, amount, managed: (0, mediaMoment_1.managedOriginal)(offer),
        started, expires, returnBase: process.env.APP_URL || 'https://' + (0, config_1.activeProjectId)() + '.web.app',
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
    return { mode: 'payment', payment_method_types: ['card'], expires_at: order.expires,
        line_items: [{ quantity: 1, price_data: { currency: order.currency, unit_amount: order.amount,
                    product_data: { name: mediaName, description: 'Type: ' + mediaType } } }],
        success_url: landing ? landing + '&media_session={CHECKOUT_SESSION_ID}' : `${order.returnBase}/stripe_success.html?avatarId=${encodeURIComponent(avatarId)}&mediaId=${encodeURIComponent(mediaId)}&mediaName=${encodeURIComponent(mediaName)}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: landing ? landing + '&cancelled=true' : order.returnBase + '/stripe_success.html?cancelled=true',
        metadata: { type: 'media_purchase', userId: order.userId, avatarId, mediaId, documentId, mediaType,
            mediaName: mediaName.slice(0, 500), mediaUrl: mediaUrl.length <= 500 ? mediaUrl : '', orderKey } };
}
// If the creating process died before recording Stripe's response, retry the
// immutable request. Past its creation window, look up that single attempt,
// including a payment whose completion webhook has not arrived yet.
async function stripeSession(order, stripe) {
    var _a;
    const sessions = stripe.checkout.sessions;
    if (order.sessionId)
        return sessions.retrieve(order.sessionId);
    let session;
    if (order.legacySession || Math.floor(Date.now() / 1000) + 1800 >= order.expires) {
        for await (const s of sessions.list({ created: { gte: order.started - 5, lte: order.expires }, limit: 100 })) {
            if (((_a = s.metadata) === null || _a === void 0 ? void 0 : _a.orderKey) === order.orderKey) {
                session = s;
                break;
            }
        }
        const safeAfter = order.legacySession ? order.started + 300 : order.expires;
        if (!session && Date.now() / 1000 < safeAfter) {
            throw new v1_1.https.HttpsError('unavailable', 'Verifying checkout expiration');
        }
        if (!session)
            return null;
    }
    else {
        session = await sessions.create(params(order), { idempotencyKey: order.orderKey });
    }
    await (0, exports.orderRef)(order.orderKey).update({ sessionId: session.id });
    return session;
}
async function markExpired(key, expectedSession) {
    const release = await (0, mediaPricing_1.runMediaTransaction)(db(), async (tx) => {
        const ref = (0, exports.orderRef)(key);
        const order = (await tx.get(ref)).data();
        if (!order || order.fulfilled || (expectedSession && order.sessionId && expectedSession !== order.sessionId))
            return false;
        tx.update(ref, { expired: true, ...(expectedSession ? { sessionId: expectedSession } : {}) });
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
    if (session && session.status !== 'expired' && session.payment_status !== 'paid') {
        try {
            session = await stripe.checkout.sessions.expire(session.id);
        }
        catch (error) {
            session = await stripe.checkout.sessions.retrieve(session.id);
            if (session.status !== 'expired' && session.payment_status !== 'paid')
                throw error;
        }
    }
    if ((session === null || session === void 0 ? void 0 : session.payment_status) === 'paid') {
        await fulfill(session);
        return;
    }
    if (session && session.status !== 'expired')
        throw new v1_1.https.HttpsError('unavailable', 'Checkout pending');
    await markExpired(key, session === null || session === void 0 ? void 0 : session.id);
}
//# sourceMappingURL=mediaCheckoutReservation.js.map