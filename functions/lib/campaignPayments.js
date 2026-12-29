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
exports.retireChatSponsors = retireChatSponsors;
exports.checkActiveSponsors = checkActiveSponsors;
exports.promotionCheckout = promotionCheckout;
exports.sponsorDetails = sponsorDetails;
exports.confirmPromotionReturn = confirmPromotionReturn;
exports.reconcilePromotionEvent = reconcilePromotionEvent;
exports.refundPayment = refundPayment;
exports.settlePromotion = settlePromotion;
exports.advanceCampaign = advanceCampaign;
exports.expireOffer = expireOffer;
exports.rotateCampaignWork = rotateCampaignWork;
exports.reconcilePromotionRefunds = reconcilePromotionRefunds;
exports.chatSponsor = chatSponsor;
const avatarPublication_1 = require("./avatarPublication");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const circles_1 = require("./circles");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const mediaCheckout_1 = require("./mediaCheckout");
const stripeEnvironment_1 = require("./stripeEnvironment");
const mediaPricing_1 = require("./mediaPricing");
const config_1 = require("./config");
const shopCheckoutRecovery_1 = require("./shopCheckoutRecovery");
const creatorAdvertising_1 = require("./creatorAdvertising");
const campaignOffers_1 = require("./campaignOffers");
const campaignCatalog_1 = require("./campaignCatalog");
const campaignPrices_1 = require("./campaignPrices");
const adProvisionTypes_1 = require("./adProvisionTypes");
const promotionCoverage_1 = require("./promotionCoverage");
const campaignSeats_1 = require("./campaignSeats");
const sponsors = () => admin.firestore().collection('chatSponsorships');
exports.sponsors = sponsors;
const orders = () => admin.firestore().collection('promotionPayments');
const baseUrl = () => new URL(process.env.APP_URL || 'https://' + (0, config_1.activeProjectId)() + '.web.app').origin;
exports.baseUrl = baseUrl;
async function bookableChat(tx, avatar) {
    return !!await (0, avatarPublication_1.privateChatDeadline)(avatar, tx) && !await (0, stripeAccountOwner_1.accountDeletionPending)(tx, avatar.get('userId')) &&
        (0, circles_1.availableCircleChat)(tx, avatar);
}
async function sponsorOffer(uid, d) {
    if (!(0, mediaPricing_1.validMediaId)(d.avatarId) || !(0, campaignCatalog_1.clean)(d.partner) || !(0, mediaPricing_1.validMediaId)(d.id))
        throw (0, campaignOffers_1.problem)('Select chat and sponsor.');
    const ref = (0, exports.sponsors)().doc(d.id), db = ref.firestore;
    return db.runTransaction(async (tx) => {
        const avatar = await tx.get(db.collection('avatars').doc(d.avatarId));
        if (!await bookableChat(tx, avatar))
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
async function availableChat(tx, offer) {
    const id = offer.get('avatarId');
    if (!(0, mediaPricing_1.validMediaId)(id))
        return false;
    const avatar = await tx.get(offer.ref.firestore.collection('avatars').doc(id));
    return bookableChat(tx, avatar);
}
// A temporarily private chat can resume. A deleted one can never finish
// delivery. Never guess a pro-rata refund for impressions already delivered.
async function retireChatSponsors(avatarId) {
    const offers = await (0, exports.sponsors)().where('avatarId', '==', avatarId).get();
    const pending = offers.docs.filter(row => ['active', 'offered'].includes(row.get('status')));
    const results = await Promise.allSettled(pending.map(row => retireSponsor(row, avatarId)));
    for (const result of results)
        if (result.status === 'rejected')
            throw result.reason;
}
async function retireSponsor(row, avatarId) {
    await row.ref.firestore.runTransaction(async (tx) => {
        const [avatar, offer] = await tx.getAll(row.ref.firestore.collection('avatars').doc(avatarId), row.ref);
        if (offer.get('avatarId') !== avatarId)
            return;
        if (avatar.exists && !avatar.get('deletionReceipt')) {
            // A temporary interruption does not consume any impressions or
            // authorize a second charge. Surface it for operator review until a
            // valid chat reopens. Only a final deletion initiates settlement.
            if (offer.get('status') === 'active') {
                const paused = !await bookableChat(tx, avatar);
                if (paused !== (offer.get('chatPaused') === true))
                    tx.update(row.ref, { chatPaused: paused, chatCheckedAt: (0, campaignOffers_1.stamp)() });
            }
            return;
        }
        if (offer.get('status') === 'offered') {
            tx.update(row.ref, { status: 'unavailable' });
            return;
        }
        if (offer.get('status') !== 'active')
            return;
        const buyer = offer.get('buyer');
        if (!(0, mediaPricing_1.validMediaId)(buyer)) {
            tx.update(row.ref, { status: 'unavailable', reviewRequired: true });
            return;
        }
        const order = await tx.get(orders().doc((0, mediaPricing_1.mediaKey)(['sponsor', row.id, buyer])));
        if (order.get('uid') !== buyer || order.get('offerId') !== row.id || order.get('sponsor') !== true ||
            order.get('state') !== 'paid' || !order.get('intent')) {
            tx.update(row.ref, { status: 'unavailable', reviewRequired: true });
            return;
        }
        const state = offer.get('count') === 0 ? 'refundPending' : 'refundReview';
        tx.update(row.ref, { status: 'unavailable' });
        tx.update(order.ref, { state, reason: 'chat_deleted' });
    });
}
// Check active contracts even if the deletion event was missed. One bounded
// page per scheduler pass, independent of visits to the affected chats.
async function checkActiveSponsors() {
    const cursor = admin.firestore().doc('campaignMaintenance/activeSponsors');
    const after = (await cursor.get()).get('after'), limit = 25;
    const active = (0, exports.sponsors)().where('status', '==', 'active').orderBy(admin.firestore.FieldPath.documentId());
    const page = await (after ? active.startAfter(after) : active).limit(limit).get();
    const results = await Promise.allSettled(page.docs.map(row => {
        const id = row.get('avatarId');
        if ((0, mediaPricing_1.validMediaId)(id))
            return retireSponsor(row, id);
        return row.ref.update({ status: 'unavailable', reviewRequired: true }, { lastUpdateTime: row.updateTime });
    }));
    const next = page.size === limit ? page.docs[limit - 1].id : null;
    if ((after !== null && after !== void 0 ? after : null) !== next)
        await cursor.set({ after: next });
    for (const result of results)
        if (result.status === 'rejected')
            throw result.reason;
}
async function matchesPromotion(session, order, stripe) {
    var _a;
    if (((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'hauau_promotion' || session.metadata.orderId !== order.id ||
        session.metadata.attempt !== String(order.get('attempt')) || session.client_reference_id !== order.get('uid') ||
        (order.get('sessionId') && session.id !== order.get('sessionId')) ||
        (order.get('checkoutProject') && session.metadata.checkoutProject !== order.get('checkoutProject')))
        return false;
    const base = order.get('returnBase');
    if (!session.success_url || !base || !session.success_url.startsWith(base + '/'))
        return false;
    requirePromotionOrigin(session, order);
    return (0, stripeEnvironment_1.ownsStripeSession)(session, stripe);
}
function requirePromotionOrigin(session, order) {
    var _a;
    const base = order.get('returnBase');
    if (!base)
        return;
    if (session.success_url && !session.success_url.startsWith(base + '/'))
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    // An old custom domain can move between projects. An unbound legacy
    // session there must not be expired, charged or silently skipped.
    if (!order.get('sessionId') && !((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.checkoutProject) &&
        !/^https:\/\/hauau-(dev|prod)\.(web\.app|firebaseapp\.com)$/.test(base) &&
        !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(base))
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
}
async function promotionCheckout(uid, id, sponsor) {
    var _a;
    const c = sponsor ? (0, exports.sponsors)().doc((0, campaignOffers_1.campaignRef)(id).id) : (0, campaignOffers_1.campaignRef)(id);
    const ref = orders().doc((0, mediaPricing_1.mediaKey)([sponsor ? 'sponsor' : 'owner', id, uid]));
    const order = await ref.firestore.runTransaction(async (tx) => {
        var _a;
        const offer = await tx.get(c), old = await tx.get(ref);
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw (0, campaignOffers_1.problem)('Booking unavailable.');
        if (!offer.exists)
            throw (0, campaignOffers_1.problem)('Offer unavailable.');
        if (!sponsor && ((_a = offer.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length))
            throw (0, campaignOffers_1.problem)('Die Finanzierung dieser Kampagne wird geprüft.');
        if (old.exists && old.get('uid') !== uid)
            throw (0, campaignOffers_1.problem)('Booking already reserved.');
        if (offer.get('creatorLandingId') && !(0, creatorAdvertising_1.matchesAdPage)(offer, await tx.get((0, campaignOffers_1.campaignRef)(offer.get('creatorLandingId')))))
            throw (0, campaignOffers_1.problem)('Die beworbene Landingpage hat sich geändert.');
        if (sponsor) {
            if (offer.get('status') !== 'offered' || !await availableChat(tx, offer))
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
                if (seat.onDeadline) {
                    const recipients = await (0, campaignSeats_1.invitationRecipients)(tx, c.firestore, offer.get('owners'));
                    const now = Date.now();
                    if (!recipients.has(uid) || seat.until <= now)
                        throw (0, campaignOffers_1.problem)('Kein reservierter Platz verfügbar.');
                    (0, campaignSeats_1.writeSeats)(tx, offer, (0, campaignSeats_1.seatsOf)(offer, now), now, recipients);
                }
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
                state: 'open', returnBase: (0, exports.baseUrl)(), checkoutProject: (0, config_1.activeProjectId)() });
        return ref;
    });
    const o = await order.get();
    if (o.get('state') !== 'open')
        return { state: o.get('state') };
    const stripe = (0, mediaCheckout_1.getMediaStripe)(), project = o.get('checkoutProject');
    if (project && project !== (0, config_1.activeProjectId)())
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    // A retry of an existing attempt must keep its original idempotency key.
    const key = (project ? project + '_' : '') + 'promotion_' + ref.id + '_' + o.get('attempt');
    const line = (cents, name) => ({ quantity: 1, price_data: { currency: 'eur', unit_amount: cents, tax_behavior: 'exclusive', product_data: { name } } });
    const items = sponsor ? [line(o.get('fee'), 'hauau · 100 Sponsoreneinblendungen')] :
        [line(o.get('budget'), 'hauau · Werbebudget'), ...(o.get('fee') ? [line(o.get('fee'), 'hauau · Kampagnengebühr')] : [])];
    const returnUrl = o.get('returnBase') + (o.get('creatorLandingId') ? '/creator-landing.html?page=' + encodeURIComponent(o.get('creatorLandingId')) :
        '/promotion.html?' + (sponsor ? 'sponsor' : 'offer') + '=' + encodeURIComponent(id));
    const session = await (0, shopCheckoutRecovery_1.recoverShopCheckout)(stripe, o, { mode: 'payment', client_reference_id: uid, payment_method_types: ['card'],
        ...(o.get('seatUntil') && { expires_at: Math.min(o.get('started') + 86400, Math.max(o.get('started') + 1920, Math.floor(o.get('seatUntil') / 1000))) }),
        line_items: items, automatic_tax: { enabled: true }, billing_address_collection: 'required', tax_id_collection: { enabled: true },
        adaptive_pricing: { enabled: false }, success_url: returnUrl + '&session_id={CHECKOUT_SESSION_ID}', cancel_url: returnUrl,
        metadata: { type: 'hauau_promotion', orderId: ref.id, attempt: String(o.get('attempt')), ...(project && { checkoutProject: project }) } }, key, true, candidate => matchesPromotion(candidate, o, stripe));
    if (session && !await matchesPromotion(session, o, stripe))
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    if (!session || session.status === 'expired') {
        await ref.firestore.runTransaction(async (tx) => {
            const latest = await tx.get(ref);
            if (latest.get('attempt') === o.get('attempt') && latest.get('state') === 'open')
                tx.update(ref, { attempt: o.get('attempt') + 1, started: Math.floor(Date.now() / 1000), sessionId: admin.firestore.FieldValue.delete(),
                    ...(!project && { checkoutProject: (0, config_1.activeProjectId)(), projectFromAttempt: o.get('attempt') + 1 }) });
        });
        throw (0, campaignOffers_1.problem)('Checkout expired. Retry.');
    }
    if (session.status === 'complete') {
        return promotionResult(uid, id, session, sponsor, (_a = o.get('creatorLandingId')) !== null && _a !== void 0 ? _a : undefined);
    }
    await ref.firestore.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw (0, campaignOffers_1.problem)('Booking unavailable.');
        if (sponsor) {
            const current = await tx.get(c);
            if (current.get('status') !== 'offered' || !await availableChat(tx, current))
                throw (0, campaignOffers_1.problem)('Sponsorship unavailable.');
        }
        if (latest.get('state') === 'open' && latest.get('attempt') === o.get('attempt'))
            tx.update(ref, { sessionId: session.id });
    });
    return { url: session.url };
}
// A Stripe payment can be successful even though another person won the
// sponsorship. Resolve this exact session, including a second charge by the
// same buyer, instead of treating the global campaign status as a receipt.
async function promotionResult(uid, id, session, sponsor, creatorPage) {
    var _a, _b, _c, _d;
    const ref = orders().doc((0, mediaPricing_1.mediaKey)([sponsor ? 'sponsor' : 'owner', id, uid]));
    if (session.client_reference_id !== uid || ((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'hauau_promotion' ||
        session.metadata.orderId !== ref.id)
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    const original = await ref.get();
    if (original.get('uid') !== uid || original.get('sponsor') !== sponsor || original.get('offerId') !== id ||
        (!sponsor && ((_b = original.get('creatorLandingId')) !== null && _b !== void 0 ? _b : undefined) !== creatorPage))
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    const receipt = sponsor ? {} : { offerId: id, sessionId: session.id };
    if (session.payment_status !== 'paid')
        return { state: session.payment_status, ...receipt };
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_c = session.payment_intent) === null || _c === void 0 ? void 0 : _c.id;
    if (!intent)
        throw (0, campaignOffers_1.problem)('Payment missing.');
    await settlePromotion(session, true);
    const order = await ref.get();
    if (order.get('uid') !== uid || order.get('sponsor') !== sponsor || order.get('offerId') !== id ||
        (!sponsor && ((_d = order.get('creatorLandingId')) !== null && _d !== void 0 ? _d : undefined) !== creatorPage))
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    const duplicate = order.get('intent') !== intent;
    const payment = duplicate ? await orders().doc((0, mediaPricing_1.mediaKey)(['duplicate', ref.id, intent])).get() : order;
    if (payment.get('sessionId') !== session.id || payment.get('intent') !== intent ||
        (duplicate && payment.get('originalOrder') !== ref.id))
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    return { state: payment.get('state'), ...receipt, ...(duplicate && !sponsor && !creatorPage && { duplicate: true }) };
}
async function sponsorDetails(uid, id) {
    const ref = (0, exports.sponsors)().doc((0, campaignOffers_1.campaignRef)(id).id);
    const payment = orders().doc((0, mediaPricing_1.mediaKey)(['sponsor', ref.id, uid]));
    return ref.firestore.runTransaction(async (tx) => {
        const [offer, order] = await tx.getAll(ref, payment);
        if (!offer.exists)
            throw (0, campaignOffers_1.problem)('Offer unavailable.');
        const state = order.get('uid') === uid && order.get('offerId') === ref.id && order.get('sponsor') === true ?
            order.get('state') : null;
        const mine = state === 'paid' && offer.get('buyer') === uid;
        const visible = offer.get('status') === 'complete' || await availableChat(tx, offer);
        const status = !visible ? (mine && offer.get('status') === 'active' ? 'paused' : 'unavailable') :
            mine ? offer.get('status') : offer.get('status') === 'offered' ? 'offered' : 'unavailable';
        return { partner: offer.get('partner'), net: offer.get('amount'), limit: offer.get('limit'),
            status, paymentState: state, ...(mine && { count: offer.get('count') }) };
    }, { readOnly: true });
}
async function confirmPromotionReturn(uid, id, sponsor, creatorPage, offer) {
    var _a;
    if (typeof id !== 'string' || !/^cs_[A-Za-z0-9_]{1,240}$/.test(id))
        throw (0, campaignOffers_1.problem)('Invalid checkout.');
    const stripe = (0, mediaCheckout_1.getMediaStripe)(), session = await stripe.checkout.sessions.retrieve(id);
    if (session.id !== id || session.client_reference_id !== uid || ((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'hauau_promotion' ||
        !/^[a-f0-9]{64}$/.test(session.metadata.orderId) || !await (0, stripeEnvironment_1.ownsStripeSession)(session, stripe))
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    if ([sponsor, creatorPage, offer].filter(x => x !== undefined).length > 1)
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    if (sponsor !== undefined)
        return promotionResult(uid, (0, campaignOffers_1.campaignRef)(sponsor).id, session, true);
    if (offer !== undefined)
        return promotionResult(uid, (0, campaignOffers_1.campaignRef)(offer).id, session, false);
    const order = await orders().doc(session.metadata.orderId).get();
    if (creatorPage !== undefined || order.get('creatorLandingId'))
        return promotionResult(uid, order.get('offerId'), session, false, (0, campaignOffers_1.campaignRef)(creatorPage !== null && creatorPage !== void 0 ? creatorPage : order.get('creatorLandingId')).id);
    return promotionResult(uid, order.get('offerId'), session, order.get('sponsor') === true);
}
// Refunds can change after the campaign itself has closed. Wake only the
// original owner's live card. A duplicate has a separate session receipt.
async function notifyOwnerRefund(tx, order) {
    var _a;
    const uid = order.get('uid');
    if (!uid || order.get('sponsor') || order.get('originalOrder') || order.get('creatorLandingId'))
        return;
    const campaign = await tx.get((0, campaignOffers_1.campaignRef)(order.get('offerId')));
    const db = order.ref.firestore;
    if ((0, campaignOffers_1.isEditorialCampaign)(campaign) && ((_a = campaign.get('owners')) === null || _a === void 0 ? void 0 : _a.includes(uid)) &&
        (await (0, campaignSeats_1.invitationRecipients)(tx, db, [uid])).has(uid))
        tx.set(db.doc('users/' + uid + '/campaignInvitations/' + campaign.id), { paymentChange: (0, campaignOffers_1.stamp)() }, { merge: true });
}
// A change of coverage and the right to deliver must commit together. Once
// an external activation was possible, its pause requires provider confirmation.
async function updateFundedOffer(tx, order, hold, full) {
    var _a, _b;
    const sponsor = order.get('sponsor'), uid = order.get('uid'), id = order.get('offerId');
    const ref = sponsor ? (0, exports.sponsors)().doc(id) : (0, campaignOffers_1.campaignRef)(id);
    const c = await tx.get(ref);
    if (!c.exists)
        return null;
    if (sponsor) {
        if (c.get('buyer') !== uid)
            return null;
        if (c.get('status') === 'complete')
            return () => tx.update(ref, { paymentCheckedAt: (0, campaignOffers_1.stamp)() });
        if (hold && c.get('status') === 'active') {
            return () => tx.update(ref, { status: 'unavailable', paymentHold: order.id });
        }
        if (!hold && c.get('status') === 'unavailable' && c.get('paymentHold') === order.id) {
            // Reinstatement must neither reset impressions nor reopen deleted chats.
            const avatar = await tx.get(ref.firestore.doc('avatars/' + c.get('avatarId')));
            if (!avatar.exists || avatar.get('deletionReceipt') || await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
                return null;
            const chatPaused = !await bookableChat(tx, avatar);
            return () => tx.update(ref, { status: 'active', chatPaused, paymentHold: admin.firestore.FieldValue.delete() });
        }
        return null;
    }
    if (!c.get('paid') || !((_a = c.get('confirmed')) === null || _a === void 0 ? void 0 : _a.includes(uid)))
        return null;
    const holds = new Set((_b = c.get('fundingHolds')) !== null && _b !== void 0 ? _b : []);
    if (hold)
        holds.add(order.id);
    else
        holds.delete(order.id);
    const active = c.get('status') === 'submitted' || (0, adProvisionTypes_1.bookingChannels)(c).some(k => c.get(k + 'State'));
    if (full && !active && (0, campaignSeats_1.isRound)(c) && c.get('status') === 'recruiting' && !c.get('creatorLandingId')) {
        // The lineup is not final yet. Return only this paid position to the
        // existing waitlist. Do not clear other owners' holds or reservations.
        const seats = (0, campaignSeats_1.seatsOf)(c), seat = seats.find(s => s.uid === uid);
        if ((seat === null || seat === void 0 ? void 0 : seat.state) === 'paid') {
            const recipients = await (0, campaignSeats_1.invitationRecipients)(tx, ref.firestore, c.get('owners'));
            seat.state = 'expired';
            seat.until = 0;
            holds.delete(order.id);
            return () => {
                (0, campaignSeats_1.writeSeats)(tx, c, seats, Date.now(), recipients, true);
                tx.update(ref, { fundingHolds: holds.size ? [...holds] : admin.firestore.FieldValue.delete(),
                    ...(!holds.size && c.get('deliveryError') === 'Die Finanzierung der Kampagne wird geprüft.' && { deliveryError: admin.firestore.FieldValue.delete() }) });
            };
        }
    }
    if (full && !active && c.get('creatorLandingId') && c.get('status') === 'funded') {
        const page = await tx.get((0, campaignOffers_1.campaignRef)(c.get('creatorLandingId')));
        return () => {
            tx.update(ref, { status: 'expired', published: false, fundingHolds: [...holds] });
            if (page.get('creatorAdId') === id)
                tx.update(page.ref, { creatorAdUntil: Date.now() });
        };
    }
    const changes = {
        fundingHolds: holds.size ? [...holds] : admin.firestore.FieldValue.delete(),
    };
    if (hold) {
        changes.deliveryError = 'Die Finanzierung der Kampagne wird geprüft.';
        if (active)
            changes.published = false;
    }
    else if (!holds.size && !active && c.get('deliveryError') === 'Die Finanzierung der Kampagne wird geprüft.') {
        changes.deliveryError = admin.firestore.FieldValue.delete();
    }
    return () => tx.update(ref, changes);
}
async function reconcilePromotionEvent(event, stripe, session, charge) {
    var _a, _b;
    const md = session.metadata;
    if (event.account || (md === null || md === void 0 ? void 0 : md.type) !== 'hauau_promotion' || !/^[a-f0-9]{64}$/.test(md.orderId) ||
        session.livemode !== event.livemode || !await (0, stripeEnvironment_1.ownsStripeSession)(session, stripe))
        return;
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_a = session.payment_intent) === null || _a === void 0 ? void 0 : _a.id;
    if (!intent || session.mode !== 'payment' || session.currency !== 'eur' || !session.amount_total || session.payment_status !== 'paid')
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    const main = orders().doc(md.orderId), other = orders().doc((0, mediaPricing_1.mediaKey)(['duplicate', main.id, intent]));
    const [original, extra] = await main.firestore.getAll(main, other);
    if (!original.exists || original.get('uid') !== session.client_reference_id ||
        original.get('budget') + original.get('fee') !== session.amount_subtotal ||
        original.get('checkoutProject') && original.get('checkoutProject') !== md.checkoutProject &&
            !(Number(md.attempt) < original.get('projectFromAttempt')))
        return;
    requirePromotionOrigin(session, original);
    const duplicate = extra.exists || !!original.get('intent') && original.get('intent') !== intent ||
        !original.get('intent') && (!!original.get('sessionId') && original.get('sessionId') !== session.id ||
            original.get('attempt') != null && md.attempt !== String(original.get('attempt')));
    const receipt = duplicate ? extra : original;
    if (receipt.exists && (duplicate && receipt.get('originalOrder') !== main.id ||
        receipt.get('intent') && receipt.get('intent') !== intent ||
        receipt.get('sessionId') && receipt.get('sessionId') !== session.id ||
        receipt.get('gross') && receipt.get('gross') !== session.amount_total ||
        typeof receipt.get('livePayment') === 'boolean' && receipt.get('livePayment') !== event.livemode))
        throw (0, campaignOffers_1.problem)('Payment mismatch.');
    const coverage = await (0, promotionCoverage_1.promotionCoverage)(stripe, event, charge, intent, session.amount_total, Object.keys((_b = receipt.get('coverage.disputes')) !== null && _b !== void 0 ? _b : {}).length > 0);
    const retry = await main.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e;
        const [order, second] = await tx.getAll(main, other);
        // Do not write a stale Stripe result over a later webhook, checkout or
        // local refund. A retry rereads the charge and both sets of movements.
        if (!((_a = order.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(original.updateTime)) || second.exists !== extra.exists ||
            extra.exists && !((_b = second.updateTime) === null || _b === void 0 ? void 0 : _b.isEqual(extra.updateTime)))
            throw Error('Promotion changed during reconciliation');
        const target = duplicate ? second : order;
        const state = (_c = target.get('state')) !== null && _c !== void 0 ? _c : 'refundPending';
        const prior = (_d = target.get('beforePaymentHold')) !== null && _d !== void 0 ? _d : state;
        const covered = coverage.reason === 'covered', full = coverage.reason === 'full_refund';
        if (state === 'refunded')
            return false;
        // Keep an ordinary, internally requested refund on its existing retry
        // path. An external partial refund must never trigger a second refund.
        const internal = event.data.object.object === 'refund' && ((_e = event.data.object.metadata) === null || _e === void 0 ? void 0 : _e.hauauOrder) === target.ref.path;
        if (state === 'refundPending' && internal && coverage.reason === 'refund_pending' && target.exists)
            return false;
        let next = full ? 'refunded' : covered ? prior : 'refundReview';
        let delivery = null;
        if (!duplicate && prior === 'paid' && (!covered || target.get('beforePaymentHold'))) {
            delivery = await updateFundedOffer(tx, order, !covered, full);
            if (covered && !delivery)
                next = 'refundReview';
            if (covered && !order.get('sponsor')) {
                const c = await tx.get((0, campaignOffers_1.campaignRef)(order.get('offerId')));
                if (['closed', 'expired'].includes(c.get('status')))
                    next = 'refundPending';
            }
        }
        if (next !== state && !duplicate)
            await notifyOwnerRefund(tx, order);
        delivery === null || delivery === void 0 ? void 0 : delivery();
        const data = { state: next, coverage, coverageCheckedAt: (0, campaignOffers_1.stamp)(), sessionId: session.id, intent, gross: session.amount_total,
            livePayment: session.livemode, ...(!target.get('paidAt') && { paidAt: (0, campaignOffers_1.stamp)() }), ...(full && { refundedAt: (0, campaignOffers_1.stamp)() }) };
        if (target.exists)
            tx.update(target.ref, { ...data, beforePaymentHold: covered || full ? admin.firestore.FieldValue.delete() : prior });
        else
            tx.create(other, { ...data, originalOrder: main.id, sponsor: order.get('sponsor'), offerId: order.get('offerId'),
                ...(!covered && !full && { beforePaymentHold: prior }) });
        return covered && next === 'open';
    });
    if (retry)
        await settlePromotion(session);
}
async function refundPayment(order, intent) {
    var _a, _b, _c, _d;
    const stored = await order.get();
    if (stored.get('state') !== 'refundPending' || stored.get('intent') !== intent)
        return;
    const stripe = (0, mediaCheckout_1.getMediaStripe)();
    const known = stored.get('refundId');
    // Recover a successful refund even if the function stopped before saving its ID.
    let refund = known ? await stripe.refunds.retrieve(known) : undefined;
    if (!refund) {
        const page = await stripe.refunds.list({ payment_intent: intent, limit: 100 });
        const relevant = page.data.filter(r => { var _a; return (typeof r.payment_intent === 'string' ? r.payment_intent : (_a = r.payment_intent) === null || _a === void 0 ? void 0 : _a.id) === intent; });
        refund = relevant.find(r => { var _a; return ((_a = r.metadata) === null || _a === void 0 ? void 0 : _a.hauauOrder) === order.path; });
        if (!refund && (page.has_more || relevant.some(r => r.status !== 'failed' && r.status !== 'canceled'))) {
            // An unrecognized refund predates its webhook. Reconcile rather than
            // automatically refunding the remaining balance.
            await order.firestore.runTransaction(async (tx) => {
                const latest = await tx.get(order);
                if (latest.get('state') !== 'refundPending' || latest.get('intent') !== intent)
                    return;
                await notifyOwnerRefund(tx, latest);
                tx.update(order, { state: 'refundReview', beforePaymentHold: 'refundPending', reason: 'external_refund' });
            });
            return;
        }
    }
    if (!refund) {
        const current = await order.get();
        if (current.get('state') !== 'refundPending' || current.get('intent') !== intent)
            return;
        // Pin the original total. A concurrent external partial refund must make
        // this request fail, not turn it into a refund of the remaining balance.
        const amount = (_a = current.get('gross')) !== null && _a !== void 0 ? _a : (await stripe.paymentIntents.retrieve(intent)).amount_received;
        if (!Number.isSafeInteger(amount) || amount <= 0)
            throw (0, campaignOffers_1.problem)('Refund amount unavailable.');
        refund = await stripe.refunds.create({ payment_intent: intent, amount, metadata: { hauauOrder: order.path } }, { idempotencyKey: 'promotion-refund-' + intent });
    }
    const refundedIntent = typeof refund.payment_intent === 'string' ? refund.payment_intent : (_b = refund.payment_intent) === null || _b === void 0 ? void 0 : _b.id;
    if (((_c = refund.metadata) === null || _c === void 0 ? void 0 : _c.hauauOrder) !== order.path || refundedIntent !== intent || known && refund.id !== known ||
        stored.get('gross') && refund.amount !== stored.get('gross'))
        throw (0, campaignOffers_1.problem)('Refund mismatch.');
    const state = refund.status === 'succeeded' ? 'refunded' : refund.status === 'failed' || refund.status === 'canceled' ? 'refundReview' : 'refundPending';
    const result = { state, refundId: refund.id, refundStatus: (_d = refund.status) !== null && _d !== void 0 ? _d : 'pending', ...(state === 'refunded' && { refundedAt: (0, campaignOffers_1.stamp)() }) };
    await order.firestore.runTransaction(async (tx) => {
        const latest = await tx.get(order);
        if (latest.get('state') !== 'refundPending' || latest.get('intent') !== intent)
            return;
        if (latest.get('state') !== state)
            await notifyOwnerRefund(tx, latest);
        tx.update(order, result);
    });
}
async function settlePromotion(session, checkingReturn = false) {
    var _a, _b, _c;
    if (((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.type) !== 'hauau_promotion' || session.payment_status !== 'paid')
        return;
    const order = orders().doc(session.metadata.orderId);
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_b = session.payment_intent) === null || _b === void 0 ? void 0 : _b.id;
    if (!intent)
        throw (0, campaignOffers_1.problem)('Payment missing.');
    const before = await order.get();
    requirePromotionOrigin(session, before);
    if ((session.metadata.checkoutProject && session.metadata.checkoutProject !== (0, config_1.activeProjectId)()) ||
        (before.get('checkoutProject') && session.metadata.checkoutProject !== before.get('checkoutProject') &&
            !(Number(session.metadata.attempt) < before.get('projectFromAttempt'))))
        throw (0, campaignOffers_1.problem)('Payment unavailable.');
    let paidAt = before.get('intent') === intent ? (_c = before.get('coverage.paidAt')) !== null && _c !== void 0 ? _c : Date.now() : Date.now();
    if (before.get('seatUntil') && paidAt >= before.get('seatUntil') && !before.get('intent')) {
        const payment = await (0, mediaCheckout_1.getMediaStripe)().paymentIntents.retrieve(intent, { expand: ['latest_charge'] });
        const charge = payment.latest_charge;
        if (!charge || typeof charge === 'string')
            throw (0, campaignOffers_1.problem)('Zeitpunkt der Kartenzahlung wird geprüft.');
        paidAt = charge.created * 1000;
    }
    const refund = await order.firestore.runTransaction(async (tx) => {
        var _a;
        const o = await tx.get(order);
        if (!o.exists || o.get('uid') !== session.client_reference_id || session.mode !== 'payment' || session.currency !== 'eur' ||
            session.amount_subtotal !== o.get('budget') + o.get('fee') || session.automatic_tax.status !== 'complete')
            throw (0, campaignOffers_1.problem)('Payment mismatch.');
        if (o.get('intent') === intent && o.get('state') !== 'open')
            return o.get('state') === 'refundPending';
        if (o.get('intent') !== intent) {
            const duplicate = orders().doc((0, mediaPricing_1.mediaKey)(['duplicate', order.id, intent]));
            const saved = await tx.get(duplicate);
            if (saved.exists)
                return saved.get('state') === 'refundPending' ? duplicate : false;
            if (o.get('intent')) {
                tx.create(duplicate, { state: 'refundPending', originalOrder: order.id, offerId: o.get('offerId'), sponsor: o.get('sponsor'), sessionId: session.id, intent, gross: session.amount_total, paidAt: (0, campaignOffers_1.stamp)() });
                return duplicate;
            }
        }
        const sponsor = o.get('sponsor'), offer = sponsor ? (0, exports.sponsors)().doc(o.get('offerId')) : (0, campaignOffers_1.campaignRef)(o.get('offerId'));
        const c = await tx.get(offer), uid = o.get('uid');
        const round = !sponsor && c.exists && (0, campaignSeats_1.isRound)(c);
        const seat = round ? (0, campaignSeats_1.mySeat)(c, uid) : undefined;
        const available = round ? c.get('status') === 'recruiting' && (seat === null || seat === void 0 ? void 0 : seat.state) === 'reserved' && paidAt < seat.until :
            c.exists && c.get('status') === 'invited' && Date.now() < c.get('deadline');
        const landing = c.get('creatorLandingId') ? await tx.get((0, campaignOffers_1.campaignRef)(c.get('creatorLandingId'))) : null;
        const sameLanding = !landing || (0, creatorAdvertising_1.matchesAdPage)(c, landing);
        // Both the pre-Auth deletion reservation and the durable erasure marker
        // must conflict with accepting a new charge. Already settled orders above
        // keep their original result when a webhook arrives again after deletion.
        const accept = c.exists && !((_a = c.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length) && sameLanding && !await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid) && (sponsor ? c.get('status') === 'offered' && await availableChat(tx, c) :
            available && c.get('owners').includes(uid) && (await tx.get(offer.collection('consents').doc(uid))).get('signature') === c.get('signature'));
        const recipients = accept && round ? await (0, campaignSeats_1.invitationRecipients)(tx, c.ref.firestore, c.get('owners')) : new Set();
        if (!accept)
            await notifyOwnerRefund(tx, o);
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
            (0, campaignSeats_1.writeSeats)(tx, c, seats, Date.now(), recipients);
        }
        else {
            const confirmed = [...new Set([...c.get('confirmed'), uid])];
            tx.update(offer, { confirmed, ...(confirmed.length === 4 && { status: 'funded', published: true }) });
        }
        return false;
    });
    if (refund) {
        const target = refund === true ? order : refund;
        try {
            await refundPayment(target, intent);
        }
        catch (error) {
            // The buyer can see the committed pending state during an outage.
            // The webhook and scheduled reconciliation still retry the refund.
            if (!checkingReturn || (await target.get()).get('state') !== 'refundPending')
                throw error;
        }
    }
}
// Before reassigning a seat, reconcile Stripe even if its webhook or the write of the session ID was delayed.
async function advanceCampaign(ref, now = Date.now()) {
    const before = await ref.get();
    if (!before.exists || before.get('status') !== 'recruiting')
        return;
    const expired = (0, campaignSeats_1.seatsOf)(before, now).filter(s => s.state === 'reserved' && s.until <= now);
    const releasable = new Map();
    for (const seat of expired) {
        const order = await orders().doc((0, mediaPricing_1.mediaKey)(['owner', ref.id, seat.uid])).get();
        if (order.exists && order.get('state') === 'open') {
            const stripe = (0, mediaCheckout_1.getMediaStripe)(), sessions = stripe.checkout.sessions;
            let session;
            if (order.get('sessionId')) {
                session = await sessions.retrieve(order.get('sessionId'));
                if (!await matchesPromotion(session, order, stripe))
                    throw (0, campaignOffers_1.problem)('Payment unavailable.');
            }
            else {
                for await (const candidate of sessions.list({ created: { gte: order.get('started') - 5, lte: Math.ceil(now / 1000) }, limit: 100 })) {
                    if (await matchesPromotion(candidate, order, stripe)) {
                        session = candidate;
                        break;
                    }
                }
            }
            if ((session === null || session === void 0 ? void 0 : session.status) === 'open') {
                const id = session.id;
                try {
                    session = await sessions.expire(id);
                }
                catch (_a) {
                    session = await sessions.retrieve(id);
                }
                if (session.id !== id || !await matchesPromotion(session, order, stripe))
                    throw (0, campaignOffers_1.problem)('Payment unavailable.');
            }
            if ((session === null || session === void 0 ? void 0 : session.payment_status) === 'paid')
                await settlePromotion(session);
            else if (session && session.status !== 'expired')
                continue;
        }
        releasable.set(seat.uid, seat.until);
    }
    await ref.firestore.runTransaction(async (tx) => {
        const c = await tx.get(ref);
        if (c.get('status') !== 'recruiting')
            return;
        const recipients = await (0, campaignSeats_1.invitationRecipients)(tx, c.ref.firestore, c.get('owners'));
        // A provider lookup may take us beyond the last full payment day.
        const checkedAt = Math.max(now, Date.now()), seats = (0, campaignSeats_1.seatsOf)(c, checkedAt);
        for (const s of seats)
            if (s.state === 'reserved' && releasable.get(s.uid) === s.until) {
                s.state = 'expired';
                s.until = 0;
            }
        (0, campaignSeats_1.writeSeats)(tx, c, seats, checkedAt, recipients, true);
    });
}
async function expireOffer(ref, queueOnly = false) {
    const pending = await ref.firestore.runTransaction(async (tx) => {
        const c = await tx.get(ref);
        if (c.get('status') !== 'expired' && (c.get('status') !== 'invited' || Date.now() < c.get('deadline')))
            return null;
        // Queue every affected owner before contacting Stripe. A provider outage
        // on the first refund must not leave the other receipts marked paid.
        const ordersForOffer = await tx.get(orders().where('offerId', '==', ref.id));
        const affected = ordersForOffer.docs.filter(d => !d.get('sponsor') && ['paid', 'refundPending'].includes(d.get('state')));
        const paid = affected.filter(d => d.get('state') === 'paid');
        const owners = (0, campaignOffers_1.isEditorialCampaign)(c) ? paid.map(d => d.get('uid')).filter(uid => { var _a; return uid && ((_a = c.get('owners')) === null || _a === void 0 ? void 0 : _a.includes(uid)); }) : [];
        const recipients = await (0, campaignSeats_1.invitationRecipients)(tx, ref.firestore, owners);
        if (queueOnly && !affected.length)
            tx.update(ref, { status: 'closed', published: false });
        else if (c.get('status') !== 'expired')
            tx.update(ref, { status: 'expired', published: false });
        for (const doc of paid)
            tx.update(doc.ref, { state: 'refundPending' });
        for (const uid of recipients)
            tx.set(ref.firestore.doc('users/' + uid + '/campaignInvitations/' + ref.id), { paymentChange: (0, campaignOffers_1.stamp)() }, { merge: true });
        return affected;
    });
    if (!pending || queueOnly)
        return;
    for (const doc of pending)
        await refundPayment(doc.ref, doc.get('intent'));
    await ref.update({ status: 'closed' });
}
// Checkpoint before external work. A hard timeout leaves the affected rows in
// the source query and starts the next pass after them, wrapping once.
async function rotateCampaignWork(name, source, field, run) {
    const deadline = Date.now() + 180000;
    const cursor = source.firestore.doc('maintenanceJobs/' + name);
    const prior = await cursor.get();
    const key = field ? [prior.get('until'), prior.get('id')] : [prior.get('id')];
    const ordered = (field ? source.orderBy(field) : source).orderBy(admin.firestore.FieldPath.documentId());
    const ranges = prior.exists ? [ordered.startAfter(...key), ordered.endAt(...key)] : [ordered];
    let failure, checkpoint = prior.exists;
    for (let range of ranges) {
        for (;;) {
            const page = await range.limit(2).get();
            if (page.empty)
                break;
            const last = page.docs[page.size - 1];
            if (page.size === 2 || prior.exists) {
                await cursor.set({ ...(field && { until: last.get(field) }), id: last.id });
                checkpoint = true;
            }
            const results = await Promise.allSettled(page.docs.map(run));
            for (const result of results)
                if (result.status === 'rejected')
                    failure !== null && failure !== void 0 ? failure : (failure = result.reason);
            if (Date.now() >= deadline) {
                if (failure)
                    throw failure;
                return;
            }
            if (page.size < 2)
                break;
            range = range.startAfter(last);
        }
    }
    if (checkpoint)
        await cursor.delete();
    if (failure)
        throw failure;
}
async function reconcilePromotionRefunds() {
    const pending = orders().where('state', '==', 'refundPending').select('intent');
    await rotateCampaignWork('promotionRefunds', pending, null, async (payment) => {
        try {
            await refundPayment(payment.ref, payment.get('intent'));
        }
        catch (e) {
            await payment.ref.firestore.runTransaction(async (tx) => {
                const latest = await tx.get(payment.ref);
                if (latest.get('state') === 'refundPending' && latest.get('intent') === payment.get('intent'))
                    tx.update(payment.ref, { refundError: e instanceof Error ? e.name : 'StripeError', checkedAt: (0, campaignOffers_1.stamp)() });
            });
        }
    });
}
async function chatSponsor(uid, d) {
    if (!(0, mediaPricing_1.validMediaId)(d.avatarId))
        throw new https_1.HttpsError('invalid-argument', 'Invalid chat.');
    const db = admin.firestore(), avatar = db.collection('avatars').doc(d.avatarId);
    return db.runTransaction(async (tx) => {
        const a = await tx.get(avatar);
        if (a.get('userId') === uid)
            return {};
        // Both steps need a real chat, not just a public avatar with Premium.
        // Recheck the membership on acknowledgement after the visibility timer.
        const membership = await (0, circles_1.requireCircleChat)(tx, a, uid).catch(error => {
            if (error instanceof https_1.HttpsError && ['permission-denied', 'failed-precondition'].includes(error.code))
                return null;
            throw error;
        });
        if (!membership)
            return {};
        const circleId = membership.member.ref.parent.parent.id, revision = membership.member.get('revision');
        const mark = d.action === 'impression';
        const visit = db.collection('chatSponsorVisits').doc((0, mediaPricing_1.mediaKey)([uid, d.avatarId]));
        const previous = await tx.get(visit), now = Date.now();
        const sameCircle = previous.get('circleId') === circleId && previous.get('revision') === revision;
        if (mark) {
            if (!previous.exists || !sameCircle || previous.get('counted') || previous.get('sponsorId') !== d.id || previous.get('nonce') !== d.nonce ||
                now - previous.get('started') < 1000 || now - previous.get('started') > 30 * 60000)
                return {};
            const offer = await tx.get((0, exports.sponsors)().doc(previous.get('sponsorId')));
            if (!offer.exists || offer.get('avatarId') !== d.avatarId || offer.get('status') !== 'active' || offer.get('buyer') === uid || offer.get('count') >= offer.get('limit'))
                return {};
            if (offer.get('chatPaused') && !await (0, circles_1.availableCircleChat)(tx, a))
                return {};
            const count = offer.get('count') + 1;
            tx.update(offer.ref, { count, ...(offer.get('chatPaused') && { chatPaused: false }), ...(count === offer.get('limit') && { status: 'complete' }) });
            tx.update(visit, { counted: true });
            return {};
        }
        const recent = previous.exists && now - previous.get('started') < 30 * 60000;
        if (recent && previous.get('counted'))
            return {};
        if (recent && sameCircle) {
            const s = await tx.get((0, exports.sponsors)().doc(previous.get('sponsorId')));
            if (s.get('chatPaused') && !await (0, circles_1.availableCircleChat)(tx, a))
                return {};
            return s.get('avatarId') === d.avatarId && s.get('status') === 'active' && s.get('buyer') !== uid ? { id: s.id, partner: s.get('partner'), nonce: previous.get('nonce') } : {};
        }
        const candidates = await tx.get((0, exports.sponsors)().where('avatarId', '==', d.avatarId).where('status', '==', 'active').limit(10));
        const s = candidates.docs.find(doc => doc.get('buyer') !== uid);
        if (!s)
            return {};
        if (s.get('chatPaused') && !await (0, circles_1.availableCircleChat)(tx, a))
            return {};
        const nonce = visit.collection('nonces').doc().id;
        tx.set(visit, { started: now, counted: false, nonce, sponsorId: s.id, circleId, revision });
        return { id: s.id, partner: s.get('partner'), nonce };
    });
}
//# sourceMappingURL=campaignPayments.js.map