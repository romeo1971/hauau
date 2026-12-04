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
exports.baseUrl = exports.sponsors = void 0;
exports.sponsorOffer = sponsorOffer;
exports.promotionCheckout = promotionCheckout;
exports.confirmPromotionReturn = confirmPromotionReturn;
exports.refundPayment = refundPayment;
exports.settlePromotion = settlePromotion;
exports.advanceCampaign = advanceCampaign;
exports.expireOffer = expireOffer;
exports.reconcilePromotionRefunds = reconcilePromotionRefunds;
exports.chatSponsor = chatSponsor;
const avatarPublication_1 = require("./avatarPublication");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const mediaCheckout_1 = require("./mediaCheckout");
const mediaPricing_1 = require("./mediaPricing");
const config_1 = require("./config");
const shopCheckoutRecovery_1 = require("./shopCheckoutRecovery");
const creatorAdvertising_1 = require("./creatorAdvertising");
const campaignOffers_1 = require("./campaignOffers");
const campaignCatalog_1 = require("./campaignCatalog");
const campaignPrices_1 = require("./campaignPrices");
const campaignSeats_1 = require("./campaignSeats");
const sponsors = () => admin.firestore().collection('chatSponsorships');
exports.sponsors = sponsors;
const orders = () => admin.firestore().collection('promotionPayments');
const baseUrl = () => new URL(process.env.APP_URL || 'https://' + (0, config_1.activeProjectId)() + '.web.app').origin;
exports.baseUrl = baseUrl;
async function sponsorOffer(uid, d) {
    if (!(0, mediaPricing_1.validMediaId)(d.avatarId) || !(0, campaignCatalog_1.clean)(d.partner) || !(0, mediaPricing_1.validMediaId)(d.id))
        throw (0, campaignOffers_1.problem)('Select chat and sponsor.');
    const ref = (0, exports.sponsors)().doc(d.id), db = ref.firestore;
    return db.runTransaction(async (tx) => {
        const avatar = await tx.get(db.collection('avatars').doc(d.avatarId));
        if (!(await (0, avatarPublication_1.privateChatDeadline)(avatar, tx)))
            throw (0, campaignOffers_1.problem)('Select a public chat.');
        const amount = (await (0, campaignPrices_1.prices)(tx)).values.sponsor, old = await tx.get(ref);
        if (old.exists) {
            if (old.get('createdBy') !== uid || old.get('partner') !== (0, campaignCatalog_1.clean)(d.partner) || old.get('avatarId') !== d.avatarId)
                throw (0, campaignOffers_1.problem)('Offer changed.');
        }
        else
            tx.create(ref, { createdBy: uid, avatarId: d.avatarId, partner: (0, campaignCatalog_1.clean)(d.partner), amount, limit: 100, count: 0, status: 'offered', createdAt: (0, campaignOffers_1.stamp)() });
        return { id: ref.id };
    });
}
async function promotionCheckout(uid, id, sponsor) {
    const c = sponsor ? (0, exports.sponsors)().doc((0, campaignOffers_1.campaignRef)(id).id) : (0, campaignOffers_1.campaignRef)(id);
    const ref = orders().doc((0, mediaPricing_1.mediaKey)([sponsor ? 'sponsor' : 'owner', id, uid]));
    const order = await ref.firestore.runTransaction(async (tx) => {
        const offer = await tx.get(c), old = await tx.get(ref);
        if (!offer.exists)
            throw (0, campaignOffers_1.problem)('Offer unavailable.');
        if (old.exists && old.get('uid') !== uid)
            throw (0, campaignOffers_1.problem)('Booking already reserved.');
        if (offer.get('creatorLandingId') && !(0, creatorAdvertising_1.matchesAdPage)(offer, await tx.get((0, campaignOffers_1.campaignRef)(offer.get('creatorLandingId')))))
            throw (0, campaignOffers_1.problem)('Die beworbene Landingpage hat sich geändert.');
        if (sponsor) {
            if (offer.get('status') !== 'offered')
                throw (0, campaignOffers_1.problem)('Sponsorship unavailable.');
        }
        else {
            const accepted = await tx.get(c.collection('consents').doc(uid));
            if (!offer.get('paid') || !offer.get('owners').includes(uid) || !accepted.exists || accepted.get('signature') !== offer.get('signature'))
                throw (0, campaignOffers_1.problem)('Bitte zuerst die Einladung bestätigen.');
            if ((0, campaignSeats_1.isRound)(offer)) {
                const seat = (0, campaignSeats_1.mySeat)(offer, uid);
                if (offer.get('status') !== 'recruiting' || (seat === null || seat === void 0 ? void 0 : seat.state) !== 'reserved' || seat.until <= Date.now())
                    throw (0, campaignOffers_1.problem)('Kein reservierter Platz verfügbar.');
                await (0, campaignOffers_1.currentItems)(tx, offer, true, (0, campaignSeats_1.candidatesOf)(offer).filter(i => i.ownerId === uid), true);
            }
            else {
                if (offer.get('deadline') <= Date.now() || offer.get('status') !== 'invited')
                    throw (0, campaignOffers_1.problem)('Offer expired.');
                await (0, campaignOffers_1.currentItems)(tx, offer);
            }
        }
        const quote = sponsor ? { ownerBudget: 0, ownerFee: offer.get('amount') } : (0, campaignSeats_1.ownerQuote)(offer, uid);
        if (!old.exists)
            tx.create(ref, { uid, offerId: id, sponsor, started: Math.floor(Date.now() / 1000), attempt: 0,
                ...(!sponsor && (0, campaignSeats_1.isRound)(offer) && { seatUntil: (0, campaignSeats_1.mySeat)(offer, uid).until }),
                ...(offer.get('creatorLandingId') && { creatorLandingId: offer.get('creatorLandingId') }),
                budget: quote.ownerBudget, fee: quote.ownerFee,
                state: 'open', returnBase: (0, exports.baseUrl)() });
        return ref;
    });
    const o = await order.get();
    if (o.get('state') !== 'open')
        return { state: o.get('state') };
    const stripe = (0, mediaCheckout_1.getMediaStripe)(), key = ref.id + '_' + o.get('attempt');
    const line = (cents, name) => ({ quantity: 1, price_data: { currency: 'eur', unit_amount: cents, tax_behavior: 'exclusive', product_data: { name } } });
    const items = sponsor ? [line(o.get('fee'), 'hauau · 100 Sponsoreneinblendungen')] :
        [line(o.get('budget'), 'hauau · Werbebudget'), ...(o.get('fee') ? [line(o.get('fee'), 'hauau · Kampagnengebühr')] : [])];
    const returnUrl = o.get('returnBase') + (o.get('creatorLandingId') ? '/creator-landing.html?page=' + encodeURIComponent(o.get('creatorLandingId')) :
        '/promotion.html?' + (sponsor ? 'sponsor' : 'offer') + '=' + encodeURIComponent(id));
    const session = await (0, shopCheckoutRecovery_1.recoverShopCheckout)(stripe, o, { mode: 'payment', client_reference_id: uid, payment_method_types: ['card'],
        ...(o.get('seatUntil') && { expires_at: Math.min(o.get('started') + 86400, Math.max(o.get('started') + 1920, Math.floor(o.get('seatUntil') / 1000))) }),
        line_items: items, automatic_tax: { enabled: true }, billing_address_collection: 'required', tax_id_collection: { enabled: true },
        adaptive_pricing: { enabled: false }, success_url: returnUrl + '&session_id={CHECKOUT_SESSION_ID}', cancel_url: returnUrl,
        metadata: { type: 'hauau_promotion', orderId: ref.id, attempt: String(o.get('attempt')) } }, 'promotion_' + key);
    if (!session || session.status === 'expired') {
        await ref.firestore.runTransaction(async (tx) => {
            const latest = await tx.get(ref);
            if (latest.get('attempt') === o.get('attempt') && latest.get('state') === 'open')
                tx.update(ref, { attempt: o.get('attempt') + 1, started: Math.floor(Date.now() / 1000), sessionId: admin.firestore.FieldValue.delete() });
        });
        throw (0, campaignOffers_1.problem)('Checkout expired. Retry.');
    }
    if (session.status === 'complete') {
        await settlePromotion(session);
        return { state: 'complete' };
    }
    await ref.firestore.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (latest.get('state') === 'open' && latest.get('attempt') === o.get('attempt'))
            tx.update(ref, { sessionId: session.id });
    });
    return { url: session.url };
}
async function confirmPromotionReturn(uid, id) {
    var _a;
    if (typeof id !== 'string' || !/^cs_[A-Za-z0-9_]{1,240}$/.test(id))
        throw (0, campaignOffers_1.problem)('Invalid checkout.');
    const session = await (0, mediaCheckout_1.getMediaStripe)().checkout.sessions.retrieve(id);
    if (session.client_reference_id !== uid || ((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'hauau_promotion')
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    await settlePromotion(session);
    return { state: session.payment_status };
}
async function refundPayment(order, intent) {
    var _a;
    const stored = await order.get();
    if (stored.get('state') === 'refunded')
        return;
    const stripe = (0, mediaCheckout_1.getMediaStripe)();
    const known = stored.get('refundId');
    // Recover a successful refund even if the function stopped before saving its ID.
    let refund = known ? await stripe.refunds.retrieve(known) :
        (await stripe.refunds.list({ payment_intent: intent, limit: 100 })).data.find(r => { var _a; return ((_a = r.metadata) === null || _a === void 0 ? void 0 : _a.hauauOrder) === order.path; });
    if (!refund)
        refund = await stripe.refunds.create({ payment_intent: intent, metadata: { hauauOrder: order.path } }, { idempotencyKey: 'promotion-refund-' + intent });
    const state = refund.status === 'succeeded' ? 'refunded' : refund.status === 'failed' || refund.status === 'canceled' ? 'refundReview' : 'refundPending';
    const result = { state, refundId: refund.id, refundStatus: (_a = refund.status) !== null && _a !== void 0 ? _a : 'pending', ...(state === 'refunded' && { refundedAt: (0, campaignOffers_1.stamp)() }) };
    await order.firestore.runTransaction(async (tx) => {
        const latest = await tx.get(order);
        if (latest.get('state') !== 'refunded')
            tx.update(order, result);
    });
}
async function settlePromotion(session) {
    var _a, _b;
    if (((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'hauau_promotion' || session.payment_status !== 'paid')
        return;
    const order = orders().doc(session.metadata.orderId);
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_b = session.payment_intent) === null || _b === void 0 ? void 0 : _b.id;
    if (!intent)
        throw (0, campaignOffers_1.problem)('Payment missing.');
    const before = await order.get();
    let paidAt = Date.now();
    if (before.get('seatUntil') && paidAt >= before.get('seatUntil') && !before.get('intent')) {
        const payment = await (0, mediaCheckout_1.getMediaStripe)().paymentIntents.retrieve(intent, { expand: ['latest_charge'] });
        const charge = payment.latest_charge;
        if (!charge || typeof charge === 'string')
            throw (0, campaignOffers_1.problem)('Zeitpunkt der Kartenzahlung wird geprüft.');
        paidAt = charge.created * 1000;
    }
    const refund = await order.firestore.runTransaction(async (tx) => {
        const o = await tx.get(order);
        if (!o.exists || o.get('uid') !== session.client_reference_id || session.mode !== 'payment' || session.currency !== 'eur' ||
            session.amount_subtotal !== o.get('budget') + o.get('fee') || session.automatic_tax.status !== 'complete')
            throw (0, campaignOffers_1.problem)('Payment mismatch.');
        if (o.get('intent') === intent && o.get('state') !== 'open')
            return o.get('state') === 'refundPending';
        if (o.get('intent') && o.get('intent') !== intent) {
            const duplicate = orders().doc((0, mediaPricing_1.mediaKey)(['duplicate', order.id, intent]));
            const saved = await tx.get(duplicate);
            if (saved.get('state') === 'refunded')
                return false;
            if (!saved.exists)
                tx.create(duplicate, { state: 'refundPending', originalOrder: order.id, offerId: o.get('offerId'), sponsor: o.get('sponsor'), sessionId: session.id, intent, paidAt: (0, campaignOffers_1.stamp)() });
            return duplicate;
        }
        const sponsor = o.get('sponsor'), offer = sponsor ? (0, exports.sponsors)().doc(o.get('offerId')) : (0, campaignOffers_1.campaignRef)(o.get('offerId'));
        const c = await tx.get(offer), uid = o.get('uid');
        const round = !sponsor && c.exists && (0, campaignSeats_1.isRound)(c);
        const seat = round ? (0, campaignSeats_1.mySeat)(c, uid) : undefined;
        const available = round ? c.get('status') === 'recruiting' && (seat === null || seat === void 0 ? void 0 : seat.state) === 'reserved' && paidAt < seat.until :
            c.exists && c.get('status') === 'invited' && Date.now() < c.get('deadline');
        const landing = c.get('creatorLandingId') ? await tx.get((0, campaignOffers_1.campaignRef)(c.get('creatorLandingId'))) : null;
        const sameLanding = !landing || (0, creatorAdvertising_1.matchesAdPage)(c, landing);
        const accept = c.exists && sameLanding && (sponsor ? c.get('status') === 'offered' :
            available && c.get('owners').includes(uid) && (await tx.get(offer.collection('consents').doc(uid))).get('signature') === c.get('signature'));
        tx.update(order, { state: accept ? 'paid' : 'refundPending', sessionId: session.id, intent, paidAt: (0, campaignOffers_1.stamp)(), gross: session.amount_total, livePayment: session.livemode === true });
        if (!accept)
            return true;
        if (landing)
            tx.update(landing.ref, { creatorAdUntil: c.get('end') });
        if (sponsor)
            tx.update(offer, { status: 'active', buyer: uid });
        else if (round) {
            const seats = (0, campaignSeats_1.seatsOf)(c), paid = seats.find(s => s.uid === uid);
            paid.state = 'paid';
            paid.until = 0;
            (0, campaignSeats_1.writeSeats)(tx, c, seats, Date.now());
        }
        else {
            const confirmed = [...new Set([...c.get('confirmed'), uid])];
            tx.update(offer, { confirmed, ...(confirmed.length === 4 && { status: 'funded', published: true }) });
        }
        return false;
    });
    if (refund)
        await refundPayment(refund === true ? order : refund, intent);
}
// Before reassigning a seat, reconcile Stripe even if its webhook or the write of the session ID was delayed.
async function advanceCampaign(ref, now = Date.now()) {
    var _a, _b;
    const before = await ref.get();
    if (!before.exists || before.get('status') !== 'recruiting')
        return;
    const expired = (0, campaignSeats_1.seatsOf)(before).filter(s => s.state === 'reserved' && s.until <= now);
    const releasable = new Set();
    for (const seat of expired) {
        const order = await orders().doc((0, mediaPricing_1.mediaKey)(['owner', ref.id, seat.uid])).get();
        if (order.exists && order.get('state') === 'open') {
            const stripe = (0, mediaCheckout_1.getMediaStripe)(), sessions = stripe.checkout.sessions;
            let session;
            if (order.get('sessionId'))
                session = await sessions.retrieve(order.get('sessionId'));
            else {
                for await (const candidate of sessions.list({ created: { gte: order.get('started') - 5, lte: Math.ceil(now / 1000) }, limit: 100 })) {
                    if (((_a = candidate.metadata) === null || _a === void 0 ? void 0 : _a.orderId) === order.id && ((_b = candidate.metadata) === null || _b === void 0 ? void 0 : _b.attempt) === String(order.get('attempt'))) {
                        session = candidate;
                        break;
                    }
                }
            }
            if ((session === null || session === void 0 ? void 0 : session.status) === 'open') {
                try {
                    session = await sessions.expire(session.id);
                }
                catch (_c) {
                    session = await sessions.retrieve(session.id);
                }
            }
            if ((session === null || session === void 0 ? void 0 : session.payment_status) === 'paid')
                await settlePromotion(session);
            else if (session && session.status !== 'expired')
                continue;
        }
        releasable.add(seat.uid);
    }
    await ref.firestore.runTransaction(async (tx) => {
        const c = await tx.get(ref);
        if (c.get('status') !== 'recruiting')
            return;
        const seats = (0, campaignSeats_1.seatsOf)(c);
        for (const s of seats)
            if (s.state === 'reserved' && s.until <= now && releasable.has(s.uid)) {
                s.state = 'expired';
                s.until = 0;
            }
        (0, campaignSeats_1.writeSeats)(tx, c, seats, now, true);
    });
}
async function expireOffer(ref) {
    const expired = await ref.firestore.runTransaction(async (tx) => {
        const c = await tx.get(ref);
        if (c.get('status') === 'expired')
            return true;
        if (c.get('status') !== 'invited' || Date.now() < c.get('deadline'))
            return false;
        tx.update(ref, { status: 'expired', published: false });
        return true;
    });
    if (!expired)
        return;
    const paid = await orders().where('offerId', '==', ref.id).get();
    for (const doc of paid.docs)
        if (!doc.get('sponsor') && ['paid', 'refundPending'].includes(doc.get('state')))
            await refundPayment(doc.ref, doc.get('intent'));
    await ref.update({ status: 'closed' });
}
async function reconcilePromotionRefunds() {
    const pending = await orders().where('state', '==', 'refundPending').orderBy(admin.firestore.FieldPath.documentId()).get();
    for (const payment of pending.docs) {
        try {
            await refundPayment(payment.ref, payment.get('intent'));
        }
        catch (e) {
            await payment.ref.update({ refundError: e instanceof Error ? e.name : 'StripeError', checkedAt: (0, campaignOffers_1.stamp)() });
        }
    }
}
async function chatSponsor(uid, d) {
    if (!(0, mediaPricing_1.validMediaId)(d.avatarId))
        throw new https_1.HttpsError('invalid-argument', 'Invalid chat.');
    const db = admin.firestore(), avatar = db.collection('avatars').doc(d.avatarId);
    return db.runTransaction(async (tx) => {
        const a = await tx.get(avatar);
        if (a.get('userId') === uid || !(await (0, avatarPublication_1.privateChatDeadline)(a, tx)))
            return {};
        const mark = d.action === 'impression';
        const visit = db.collection('chatSponsorVisits').doc((0, mediaPricing_1.mediaKey)([uid, d.avatarId]));
        const previous = await tx.get(visit), now = Date.now();
        if (mark) {
            if (!previous.exists || previous.get('counted') || previous.get('sponsorId') !== d.id || previous.get('nonce') !== d.nonce ||
                now - previous.get('started') < 1000 || now - previous.get('started') > 30 * 60000)
                return {};
            const offer = await tx.get((0, exports.sponsors)().doc(previous.get('sponsorId')));
            if (!offer.exists || offer.get('status') !== 'active' || offer.get('buyer') === uid || offer.get('count') >= offer.get('limit'))
                return {};
            const count = offer.get('count') + 1;
            tx.update(offer.ref, { count, ...(count === offer.get('limit') && { status: 'complete' }) });
            tx.update(visit, { counted: true });
            return {};
        }
        if (previous.exists && now - previous.get('started') < 30 * 60000) {
            if (previous.get('counted'))
                return {};
            const s = await tx.get((0, exports.sponsors)().doc(previous.get('sponsorId')));
            return s.get('status') === 'active' ? { id: s.id, partner: s.get('partner'), nonce: previous.get('nonce') } : {};
        }
        const candidates = await tx.get((0, exports.sponsors)().where('avatarId', '==', d.avatarId).where('status', '==', 'active').limit(10));
        const s = candidates.docs.find(doc => doc.get('buyer') !== uid);
        if (!s)
            return {};
        const nonce = visit.collection('nonces').doc().id;
        tx.set(visit, { started: now, counted: false, nonce, sponsorId: s.id });
        return { id: s.id, partner: s.get('partner'), nonce };
    });
}
//# sourceMappingURL=campaignPayments.js.map