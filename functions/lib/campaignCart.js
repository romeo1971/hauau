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
exports.settleCampaignCart = settleCampaignCart;
exports.claimCart = claimCart;
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const config_1 = require("./config");
const campaignOffers_1 = require("./campaignOffers");
const campaignSeats_1 = require("./campaignSeats");
const mediaPricing_1 = require("./mediaPricing");
const marketWallet_1 = require("./marketWallet");
const sellerDisclosure_1 = require("./sellerDisclosure");
const mediaTimeline_1 = require("./mediaTimeline");
const sellerOnboarding_1 = require("./sellerOnboarding");
const mediaCheckout_1 = require("./mediaCheckout");
const mediaCheckoutReservation_1 = require("./mediaCheckoutReservation");
const mediaMoment_1 = require("./mediaMoment");
const invoiceBasis_1 = require("./invoiceBasis");
const campaignCartAmounts_1 = require("./campaignCartAmounts");
const campaignInvoices_1 = require("./campaignInvoices");
const db = () => admin.firestore(), now = () => admin.firestore.FieldValue.serverTimestamp();
const fail = (msg) => new functions.https.HttpsError('failed-precondition', msg);
const cartRef = (id) => db().collection('campaignMediaOrders').doc(id);
const userRef = (uid) => db().collection('users').doc(uid);
const mailHash = (email) => (0, mediaPricing_1.mediaKey)(['checkout-email', email.trim().toLowerCase()]);
const validKey = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
async function receiptFor(tx, uid, item) {
    return (0, mediaPricing_1.scopedReceipt)(tx, userRef(uid).collection('purchased_media'), item.key, item.documentId, item.sourceCreated, [], item.sourceCreatedAt);
}
async function checkRecent(tx, uid, line, receipt, confirmed) {
    var _a;
    if (confirmed)
        return;
    const recent = await tx.get(userRef(uid).collection('recentCampaignPurchases').doc((0, campaignSeats_1.sourceVersion)(line)));
    const purchase = receipt === null || receipt === void 0 ? void 0 : receipt.get('purchasedAt');
    const time = Math.max(Number(recent.get('paidAt')) || 0, typeof purchase === 'number' ? purchase : ((_a = purchase === null || purchase === void 0 ? void 0 : purchase.toMillis) === null || _a === void 0 ? void 0 : _a.call(purchase)) || 0);
    if (time > Date.now() - 300000)
        throw new functions.https.HttpsError('already-exists', 'Vor weniger als fünf Minuten gekauft.', { reason: 'recent_purchase', name: line.mediaName });
}
function checkoutBase() {
    return (process.env.APP_URL || 'https://' + (0, config_1.activeProjectId)() + '.web.app').replace(/\/$/, '');
}
async function startCampaignCart(uid, data, client = mediaCheckout_1.getMediaStripe, ip = 'local', origin) {
    var _a, _b;
    const avatarCheckout = (data === null || data === void 0 ? void 0 : data.action) === 'startAvatarGuest';
    if (avatarCheckout && (uid || data.method !== 'stripe' || data.campaignId))
        throw fail('Gastzahlung nur für öffentliche Avatar-Angebote möglich.');
    if (!/^[\da-f-]{36}$/.test(data === null || data === void 0 ? void 0 : data.requestId) || !Array.isArray(data.items) || !data.items.length || data.items.length > 4 ||
        !['stripe', 'credits'].includes(data.method))
        throw fail('Ungültiger Warenkorb.');
    const method = data.method;
    if (method === 'credits' && !uid)
        throw new functions.https.HttpsError('unauthenticated', 'Für Credits bitte anmelden.');
    const campaign = avatarCheckout ? null : (0, campaignOffers_1.campaignRef)(data.campaignId);
    const ref = cartRef((0, mediaPricing_1.mediaKey)(['cart', uid || 'guest', data.requestId]));
    const positioned = data.items.some((i) => (i === null || i === void 0 ? void 0 : i.position) !== undefined);
    if (avatarCheckout && (positioned || data.items.some((i) => !(i === null || i === void 0 ? void 0 : i.playlistId) || !i.itemId || i.campaignId)))
        throw fail('Veröffentlichter Titel fehlt.');
    if (data.items.some((i) => !i || typeof i !== 'object' || (positioned &&
        (!Number.isInteger(i.position) || i.position < 1 || i.position > 4 || !validKey(i.version)))))
        throw fail('Ungültige Platzzuordnung.');
    if (positioned && new Set(data.items.map((i) => i.position)).size !== data.items.length)
        throw fail('Platz mehrfach ausgewählt.');
    const inputs = [...data.items].sort((a, b) => positioned ? a.position - b.position : String(a.documentId).localeCompare(String(b.documentId)));
    // Keep the original signature for clients resuming an existing checkout without positions.
    const signature = (0, mediaPricing_1.mediaKey)([(_a = campaign === null || campaign === void 0 ? void 0 : campaign.id) !== null && _a !== void 0 ? _a : 'avatar-guest', method, ...inputs.map(i => JSON.stringify([i.avatarId, i.documentId, i.mediaType, i.mediaId,
            i.amount, i.currency, i.expectedCredits, i.sellerRevision, i.deliveryConsent, ...(positioned ? [i.position, i.version] : []), ...(avatarCheckout ? [i.playlistId, i.itemId] : [])]))]);
    const cart = await db().runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e;
        const old = (await tx.get(ref)).data();
        if (old) {
            if (old.signature !== signature || old.campaign !== ((_a = campaign === null || campaign === void 0 ? void 0 : campaign.id) !== null && _a !== void 0 ? _a : null) || old.uid !== (uid || null) ||
                (method === 'stripe' && old.currency === 'eur' && (data.expectedTotal !== undefined || old.processingCents) && data.expectedTotal !== old.total))
                throw fail('Warenkorb wurde geändert.');
            if (['expired', 'review'].includes(old.state) || (old.state === 'open' && Date.now() / 1000 >= old.expires))
                throw fail('Checkout abgelaufen. Warenkorb erneut öffnen.');
            return old;
        }
        const limitRef = db().collection('campaignCheckoutThrottle').doc((0, mediaPricing_1.mediaKey)(['cart', uid || ip]));
        const limit = await tx.get(limitRef);
        const hour = Math.floor(Date.now() / 3600000), count = limit.get('hour') === hour ? limit.get('count') : 0;
        if (count >= 30)
            throw new functions.https.HttpsError('resource-exhausted', 'Bitte später erneut versuchen.');
        const expiresTomorrow = Date.now() + 86400000;
        const deadline = campaign ? Math.min(expiresTomorrow, ((_b = (await tx.get(campaign)).data()) === null || _b === void 0 ? void 0 : _b.end) || 0) : expiresTomorrow;
        const lines = [], keys = new Set();
        for (const input of inputs) {
            const current = await (0, mediaPricing_1.readMediaOffer)(tx, input);
            const offer = campaign ? (0, mediaPricing_1.campaignPrice)(current) : current;
            if (positioned ? input.version !== (0, campaignSeats_1.sourceVersion)(offer) : keys.has(offer.key))
                throw fail('Medium geändert oder mehrfach ausgewählt.');
            if (campaign) {
                if (!await (0, campaignOffers_1.campaignAccess)(tx, campaign.id, offer, undefined, input.position))
                    throw fail('Angebot an diesem Platz nicht verfügbar.');
            }
            else if (!(await (0, mediaTimeline_1.publishedItems)(tx, null, offer.avatar, input, offer)).length) {
                throw fail('Dieses Angebot ist im öffentlichen Avatar-Profil nicht mehr verfügbar.');
            }
            keys.add(offer.key);
            (0, mediaPricing_1.checkMediaQuote)(offer, input.amount, input.currency);
            if (uid && offer.sellerId === uid && offer.cents)
                throw fail('Keine Eigenkäufe.');
            const profile = (await tx.get(userRef(offer.sellerId))).data();
            if (offer.cents)
                (0, mediaTimeline_1.requireReadySeller)(profile);
            const consent = offer.cents ? (0, marketWallet_1.digitalConsent)(input, (0, sellerDisclosure_1.quotedSeller)(profile, input.sellerRevision)) : null;
            const unit = method === 'credits' ? (0, mediaPricing_1.checkedCreditPrice)(offer, input.expectedCredits) : offer.cents ? (0, mediaPricing_1.stripeUnitAmount)(offer, campaign && offer.currency === 'eur' ? 1 : 200) : 0;
            const original = (0, mediaMoment_1.creditSourcePath)(offer);
            if (!original)
                throw fail('Die Datei steht für einen geschützten Download nicht bereit.');
            const existing = lines.find(l => l.key === offer.key);
            const generation = (_c = existing === null || existing === void 0 ? void 0 : existing.generation) !== null && _c !== void 0 ? _c : String((await (0, mediaMoment_1.creditSourceMetadata)(original)).generation);
            const { avatar, ...rest } = offer;
            const line = { ...rest, ...(positioned && { position: input.position }),
                ...(method === 'stripe' && unit > 0 && { issuer: profile.stripeConnectAccountId }),
                stage: (0, mediaPricing_1.mediaKey)([ref.id, offer.key]), generation, unit, consent };
            if (uid && !existing) {
                const owned = await receiptFor(tx, uid, line), legacy = await tx.get(userRef(uid).collection('purchased_media').doc(line.mediaId));
                const purchase = owned.exists ? owned : await (0, mediaPricing_1.legacyOwnership)(tx, legacy, offer, true) ? legacy : undefined;
                await checkRecent(tx, uid, line, purchase, data.confirmRepeat === true);
                if (await (0, mediaCheckoutReservation_1.currentOrder)(tx, uid, offer))
                    throw fail('Für dieses Medium ist bereits ein Checkout offen.');
            }
            lines.push(line);
        }
        const currency = method === 'credits' ? 'eur' : (((_d = lines.find(l => l.unit)) === null || _d === void 0 ? void 0 : _d.currency) || lines[0].currency);
        if (method === 'stripe' && lines.some(l => l.unit && l.currency !== currency))
            throw fail('Für eine Kartenzahlung müssen die Medien dieselbe Währung haben.');
        const subtotal = lines.reduce((sum, l) => sum + l.unit, 0), expires = Math.floor(deadline / 1000);
        if (method === 'stripe' && currency === 'eur' && subtotal < 50)
            throw fail('Kartenzahlung ist ab 0,50 € Warenwert möglich.');
        const processingCents = campaign && method === 'stripe' ? (0, campaignCartAmounts_1.euroProcessingCents)(subtotal, currency) : 0;
        const total = subtotal + processingCents;
        if ((processingCents || avatarCheckout) && data.expectedTotal !== total)
            throw fail('Der Gesamtpreis hat sich geändert. Bitte die Kasse neu laden.');
        if (!Number.isSafeInteger(total) || method === 'stripe' && (!total || expires <= Date.now() / 1000 + 1810))
            throw fail('Kartenzahlung für diese Auswahl nicht verfügbar.');
        const result = { minimumFeeCents: marketWallet_1.mediaMinimumFeeCents, uid: uid || null, method, campaign: (_e = campaign === null || campaign === void 0 ? void 0 : campaign.id) !== null && _e !== void 0 ? _e : null, signature, lines, total, currency, base: checkoutBase(),
            ...(avatarCheckout && { returnBase: (0, sellerOnboarding_1.appOrigin)(data.origin, origin) }), expires, state: 'open' };
        if (processingCents)
            result.processingCents = processingCents;
        tx.create(ref, { ...result, createdAt: now() });
        if (uid && method === 'stripe')
            for (const key of keys) {
                tx.set(db().collection('campaignBuyerReservations').doc((0, mediaPricing_1.mediaKey)([uid, key])), { order: ref.id, expires });
            }
        tx.set(limitRef, { count: count + 1, hour }, { merge: true });
        return result;
    });
    const purchasePage = (cart.returnBase || cart.base) + '/promotion.html?order=' + ref.id;
    if (cart.state === 'paid')
        return { ok: true, order: ref.id, ...(avatarCheckout && { purchasePage }), ...(cart.method === 'stripe' && { quotedTotal: cart.total }) };
    for (const line of new Map(cart.lines.map(l => [l.stage, l])).values()) {
        const original = (0, mediaMoment_1.creditSourcePath)(line);
        await (0, mediaMoment_1.stageCheckoutOriginal)(line, line.stage, await (0, mediaMoment_1.creditSourceMetadata)(original, line.generation));
    }
    if (method === 'credits') {
        await db().runTransaction(async (tx) => {
            var _a;
            const state = (await tx.get(ref)).data(), buyer = await tx.get(userRef(uid));
            if (state.state === 'paid')
                return;
            if (!buyer.exists || state.state !== 'open' || Date.now() / 1000 >= state.expires)
                throw fail('Konto oder Angebot nicht verfügbar.');
            for (const [i, line] of state.lines.entries()) {
                const offer = (0, mediaPricing_1.campaignPrice)(await (0, mediaPricing_1.readMediaOffer)(tx, line));
                if ((0, campaignSeats_1.sourceVersion)(offer) !== (0, campaignSeats_1.sourceVersion)(line) || !await (0, campaignOffers_1.campaignAccess)(tx, state.campaign, offer, undefined, line.position))
                    throw fail('Angebot geändert.');
                (0, mediaPricing_1.checkMediaQuote)(offer, line.cents, line.currency);
                (0, mediaPricing_1.checkedCreditPrice)(offer, line.unit);
                if (offer.sellerId !== line.sellerId || await (0, mediaCheckoutReservation_1.currentOrder)(tx, uid, offer))
                    throw fail('Angebot geändert.');
                const seller = await tx.get(userRef(line.sellerId));
                if (line.unit) {
                    (0, mediaTimeline_1.requireReadySeller)(seller.data());
                    (0, sellerDisclosure_1.quotedSeller)(seller.data(), inputs[i].sellerRevision);
                }
            }
            const receipts = await Promise.all(state.lines.map(l => receiptFor(tx, uid, l)));
            for (const [i, line] of state.lines.entries())
                await checkRecent(tx, uid, line, receipts[i], data.confirmRepeat === true);
            const sellers = await tx.getAll(...[...new Set(state.lines.map(l => l.sellerId))].map(userRef));
            const balances = new Map();
            if (state.total)
                tx.update(buyer.ref, (0, marketWallet_1.debitWallet)(buyer.data(), state.total));
            for (const [i, line] of state.lines.entries()) {
                const sale = ref.id + '_' + i, seller = sellers.find(s => s.id === line.sellerId);
                if (line.unit)
                    (0, marketWallet_1.bookMediaSale)(tx, seller, { id: sale, buyerId: uid, avatarId: line.avatarId, mediaId: line.mediaId,
                        mediaName: line.mediaName, position: line.position, gross: line.unit, minimumFeeCents: (_a = state.minimumFeeCents) !== null && _a !== void 0 ? _a : 0, stripeFee: 0, method }, balances);
                grant(tx, ref, state, uid, i, receipts[i], buyer.data());
                if (line.unit)
                    recordSale(tx, state, line, sale, line.unit, 'eur');
            }
            tx.update(ref, { state: 'paid', claimedBy: uid, paidAt: Date.now() });
        });
        return { ok: true, order: ref.id };
    }
    const stripe = client(), base = cart.returnBase || cart.base;
    const landing = base + '/promotion.html?' + (cart.campaign ? 'campaign=' + encodeURIComponent(cart.campaign) + '&' : '');
    const session = cart.session ? await stripe.checkout.sessions.retrieve(cart.session) : await stripe.checkout.sessions.create({
        ...(0, campaignInvoices_1.invoiceOptions)(cart.lines),
        mode: 'payment', payment_method_types: ['card'], expires_at: cart.expires,
        line_items: [...cart.lines.map(l => ({ quantity: 1, price_data: { currency: cart.currency, unit_amount: l.unit, product_data: { name: l.position ? 'Platz ' + l.position + ' · ' + l.mediaName : l.mediaName } } })),
            ...(cart.processingCents ? [{ quantity: 1, price_data: { currency: cart.currency, unit_amount: cart.processingCents, product_data: { name: campaignCartAmounts_1.processingDescription } } }] : [])],
        metadata: { type: 'campaign_cart', orderKey: ref.id },
        success_url: landing + 'order=' + ref.id + '&checkout={CHECKOUT_SESSION_ID}',
        cancel_url: cart.campaign ? landing + 'cancelled=true' : base + '/#/feed/' + encodeURIComponent(cart.lines[0].avatarId)
    }, { idempotencyKey: ref.id });
    if (session.currency !== cart.currency || session.amount_total !== cart.total || ((_b = session.metadata) === null || _b === void 0 ? void 0 : _b.orderKey) !== ref.id)
        throw fail('Der Zahlungsbetrag stimmt nicht mit der Bestellung überein.');
    await ref.update({ session: session.id });
    if (session.payment_status === 'paid') {
        await settleCampaignCart(session, stripe);
        return { ok: true, order: ref.id, quotedTotal: cart.total, ...(avatarCheckout && { purchasePage }) };
    }
    if (!session.url || session.status !== 'open')
        throw fail('Der Checkout ist abgelaufen.');
    return { url: session.url, order: ref.id, quotedTotal: cart.total };
}
function recordSale(tx, cart, line, id, cents, currency) {
    if (!cart.campaign)
        return;
    tx.create((0, campaignOffers_1.campaignRef)(cart.campaign).collection('sales').doc(id), { item: line.key, ...(line.position && { position: line.position }), ownerId: line.sellerId, cents, currency, at: now() });
}
function grant(tx, ref, cart, uid, i, receipt, buyer) {
    var _a;
    const l = cart.lines[i], id = ref.id + '_' + i, u = userRef(uid), amount = cart.method === 'credits' ? l.unit : l.cents;
    const gateway = cart.base + '/promotion.html?order=' + ref.id + '&file=' + i;
    const method = l.unit ? cart.method : 'free', date = (_a = cart.paidAt) !== null && _a !== void 0 ? _a : Date.now();
    const fields = { mediaId: l.mediaId, mediaType: l.mediaType, avatarId: l.avatarId, documentId: l.documentId, mediaName: l.mediaName,
        ...(l.position && { position: l.position }), currency: cart.currency, amount, price: amount / 100, sourceCreatedAt: l.sourceCreatedAt, ...(l.consent && { deliveryConsent: l.consent }) };
    const invoice = (0, invoiceBasis_1.invoiceBasis)(fields, 'D-' + id.slice(-24), date, uid, buyer);
    // The first purchase of a file populates its canonical receipt. Other copies
    // in this order get individual receipts, moments, invoices and download limits.
    const repeated = cart.lines.slice(0, i).some(other => other.key === l.key);
    const receiptRef = receipt.exists || repeated ? receipt.ref.parent.doc('cart_' + id) : receipt.ref;
    if (!repeated)
        tx.set(u.collection('recentCampaignPurchases').doc((0, campaignSeats_1.sourceVersion)(l)), { paidAt: date });
    tx.create(receiptRef, { ...fields, type: l.mediaType, purchasedAt: now(), paymentMethod: method, transactionId: id, momentId: id,
        cartOrder: ref.id, storedUrl: gateway, mediaUrl: gateway });
    tx.create(u.collection('moments').doc(id), { ...fields, id, userId: uid, originalUrl: gateway, storedUrl: gateway, receiptId: receiptRef.id,
        originalFileName: l.mediaName, acquiredAt: date, downloadCount: 0, maxDownloads: 5, type: l.mediaType, sellerId: l.sellerId, paymentMethod: method, tags: l.tags });
    tx.create(u.collection('transactions').doc(id), { ...fields, userId: uid, sellerId: l.sellerId, receiptId: receiptRef.id,
        ...(cart.method === 'credits' ? { credits: l.unit, creditUnit: 'cent', creditPayoutVersion: 2 } : { stripeSessionId: cart.session, paymentIntent: cart.intent }),
        type: method === 'credits' ? 'credit_spent' : 'media_purchase', priceIncludesVat: true, status: 'completed', createdAt: now(), invoiceBasis: invoice, invoiceNumber: invoice.invoiceNumber });
}
async function settleCampaignCart(session, stripe, prepareInvoices = true) {
    var _a, _b, _c, _d, _e;
    const key = (_a = session.metadata) === null || _a === void 0 ? void 0 : _a.orderKey;
    if (((_b = session.metadata) === null || _b === void 0 ? void 0 : _b.type) !== 'campaign_cart' || !validKey(key))
        throw fail('Ungültige Bestellung.');
    const ref = cartRef(key);
    if (session.status === 'expired') {
        const lines = await db().runTransaction(async (tx) => {
            const c = (await tx.get(ref)).data();
            if (c.session && c.session !== session.id || c.state !== 'open' && c.state !== 'expired')
                return [];
            tx.update(ref, { state: 'expired', session: session.id });
            return c.lines;
        });
        await Promise.all([...new Set(lines.map(l => l.stage))].map(mediaMoment_1.releaseCheckoutFiles));
        return;
    }
    if (session.payment_status !== 'paid')
        return;
    const order = (await ref.get()).data();
    async function finishInvoices() {
        if (!prepareInvoices || order.sellerInvoices || !order.lines.some(l => l.issuer) || new Set(order.lines.filter(l => l.unit).map(l => l.sellerId)).size < 2)
            return;
        const paid = (await ref.get()).data();
        if (paid.state !== 'paid' || paid.session !== session.id || paid.sellerInvoices)
            return;
        const invoices = await (0, campaignInvoices_1.prepareSellerInvoices)(stripe, session, key, paid.lines, paid.processingCents);
        if (invoices)
            await ref.update({ sellerInvoices: invoices });
    }
    if (order.state === 'review')
        return;
    if (order.state === 'paid') {
        await finishInvoices();
        return;
    }
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (_c = session.payment_intent) === null || _c === void 0 ? void 0 : _c.id;
    if (!intent || (!order.uid && !((_d = session.customer_details) === null || _d === void 0 ? void 0 : _d.email)))
        throw fail('Zahlungsbestätigung unvollständig.');
    let buyerId = order.uid;
    if (!buyerId && ((_e = session.customer_details) === null || _e === void 0 ? void 0 : _e.email)) {
        try {
            const account = await admin.auth().getUserByEmail(session.customer_details.email);
            if (account.emailVerified && !account.disabled)
                buyerId = account.uid;
        }
        catch (error) {
            if (error.code !== 'auth/user-not-found')
                throw error;
        }
    }
    const payment = await stripe.paymentIntents.retrieve(intent, { expand: ['latest_charge.balance_transaction'] });
    const charge = payment.latest_charge, bal = charge && typeof charge === 'object' ? charge.balance_transaction : null;
    if (!charge || typeof charge === 'string' || !charge.paid || charge.amount !== session.amount_total || charge.currency !== session.currency ||
        !bal || typeof bal === 'string' || bal.currency !== 'eur')
        throw Error('Awaiting confirmed cart settlement');
    await db().runTransaction(async (tx) => {
        var _a, _b;
        const c = (await tx.get(ref)).data();
        if (c.session && c.session !== session.id || c.total !== session.amount_total || c.currency !== session.currency || c.method !== 'stripe')
            throw fail('Zahlung stimmt nicht mit der Bestellung überein.');
        if (c.state === 'paid' || c.state === 'review')
            return;
        const receipts = buyerId ? await Promise.all(c.lines.map(line => receiptFor(tx, buyerId, line))) : [];
        const buyer = buyerId ? await tx.get(userRef(buyerId)) : null;
        if (buyerId && c.lines.some(line => line.sellerId === buyerId && line.unit > 0)) {
            tx.update(ref, { state: 'review', session: session.id, intent, reason: 'seller_purchase' });
            return;
        }
        const sellers = await tx.getAll(...[...new Set(c.lines.map(l => l.sellerId))].map(userRef));
        if (c.processingCents && (c.currency !== 'eur' || bal.amount !== c.total))
            throw fail('Abrechnungsbetrag stimmt nicht mit dem Europreis überein.');
        const weights = c.lines.map(l => l.unit), gross = (0, campaignCartAmounts_1.splitCartAmount)(bal.amount - (c.processingCents || 0), weights);
        const fees = (0, campaignCartAmounts_1.splitCartAmount)(c.processingCents ? 0 : bal.fee, weights);
        const route = db().collection('mediaChargeSettlements').doc(charge.id), balances = new Map();
        const parts = [];
        for (const [i, l] of c.lines.entries()) {
            if (buyerId)
                grant(tx, ref, { ...c, session: session.id, intent, paidAt: charge.created * 1000 }, buyerId, i, receipts[i], buyer === null || buyer === void 0 ? void 0 : buyer.data());
            if (!l.unit)
                continue;
            const id = key + '_' + i, seller = sellers.find(s => s.id === l.sellerId);
            (0, marketWallet_1.bookMediaSale)(tx, seller, { id, buyerId: buyerId || 'guest_' + key, avatarId: l.avatarId, mediaId: l.mediaId, mediaName: l.mediaName,
                position: l.position, gross: gross[i], minimumFeeCents: (_a = c.minimumFeeCents) !== null && _a !== void 0 ? _a : 0, stripeFee: fees[i], method: 'stripe', balanceTransaction: bal.id, chargeId: charge.id }, balances, route.collection('lines').doc(id));
            parts.push({ id, weight: l.unit });
            recordSale(tx, c, l, id, l.cents, c.currency);
        }
        tx.create(route, { cartLines: parts, ...(c.processingCents && { processingCents: c.processingCents, actualStripeFeeCents: bal.fee }) });
        tx.update(ref, { state: 'paid', session: session.id, intent, paidAt: charge.created * 1000, ...(buyerId && { claimedBy: buyerId }), ...(((_b = session.customer_details) === null || _b === void 0 ? void 0 : _b.email) && { emailKey: mailHash(session.customer_details.email) }) });
    });
    await finishInvoices();
}
async function claimCart(uid, key, email) {
    if (!validKey(key))
        throw fail('Ungültige Bestellung.');
    const ref = cartRef(key);
    return db().runTransaction(async (tx) => {
        const cart = (await tx.get(ref)).data();
        const bound = (cart === null || cart === void 0 ? void 0 : cart.claimedBy) || (cart === null || cart === void 0 ? void 0 : cart.uid);
        if (!cart || cart.state !== 'paid' || (bound ? bound !== uid : !email || cart.emailKey !== mailHash(email)))
            throw new functions.https.HttpsError('permission-denied', 'Für den Abruf ist das zugehörige Hauau-Konto erforderlich.');
        if (!cart.claimedBy) {
            const buyer = await tx.get(userRef(uid));
            const receipts = await Promise.all(cart.lines.map(line => receiptFor(tx, uid, line)));
            for (const [i, receipt] of receipts.entries()) {
                grant(tx, ref, cart, uid, i, receipt, buyer.data());
            }
            tx.update(ref, { claimedBy: uid });
        }
        return { order: key, ...(cart.method === 'stripe' && { stripeDocuments: true }), items: cart.lines.map((l, i) => ({ index: i, name: l.mediaName, ...(l.position && { position: l.position }) })) };
    });
}
exports.campaignMediaCheckout = functions.runWith({ timeoutSeconds: 240 }).https.onCall(async (data, ctx) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
    if ((data === null || data === void 0 ? void 0 : data.action) === 'documents') {
        if (!validKey(data.order))
            throw fail('Ungültige Bestellung.');
        const cart = (await cartRef(data.order).get()).data();
        const uid = (_a = ctx.auth) === null || _a === void 0 ? void 0 : _a.uid, owner = (cart === null || cart === void 0 ? void 0 : cart.claimedBy) || (cart === null || cart === void 0 ? void 0 : cart.uid);
        const fromGuestBrowser = cart && !cart.uid && (!uid || !owner || uid === owner) && typeof data.requestId === 'string' && /^[\da-f-]{36}$/.test(data.requestId) &&
            (0, mediaPricing_1.mediaKey)(['cart', 'guest', data.requestId]) === data.order && data.session === cart.session;
        if (!cart || cart.state !== 'paid' || cart.method !== 'stripe' || !cart.session || !(uid && owner === uid || fromGuestBrowser))
            throw new functions.https.HttpsError('permission-denied', 'Kein Zugriff auf diesen Beleg.');
        const stripe = (0, mediaCheckout_1.getMediaStripe)();
        const session = await stripe.checkout.sessions.retrieve(cart.session, { expand: campaignInvoices_1.documentExpansions });
        if (((_b = session.metadata) === null || _b === void 0 ? void 0 : _b.orderKey) !== data.order || ((_c = session.metadata) === null || _c === void 0 ? void 0 : _c.type) !== 'campaign_cart' || session.payment_status !== 'paid' ||
            session.status !== 'complete' || cart.total !== session.amount_total || cart.currency !== session.currency)
            throw fail('Zahlung nicht bestätigt.');
        const billed = { amountTotal: session.amount_total, currency: session.currency };
        if (cart.sellerInvoices) {
            const documents = [];
            for (const { id, seller } of cart.sellerInvoices) {
                const invoice = await stripe.invoices.retrieve(id);
                if (((_d = invoice.metadata) === null || _d === void 0 ? void 0 : _d.checkout) !== session.id || invoice.status !== 'paid' || !invoice.invoice_pdf)
                    return { ...billed, pending: true };
                documents.push({ kind: 'invoice', url: invoice.invoice_pdf, seller });
            }
            return { ...billed, documents };
        }
        if (cart.lines.some(l => l.issuer) && new Set(cart.lines.filter(l => l.unit).map(l => l.sellerId)).size > 1)
            return { ...billed, pending: true };
        const doc = (0, campaignInvoices_1.sessionDocument)(session);
        return { ...billed, documents: doc ? [doc] : [], pending: !doc && Boolean(session.invoice || ((_e = session.invoice_creation) === null || _e === void 0 ? void 0 : _e.enabled)) };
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
        const owned = await orders.where('claimedBy', '==', user.uid).get();
        const signed = await orders.where('uid', '==', user.uid).get();
        const guest = user.emailVerified && user.email ? await orders.where('emailKey', '==', mailHash(user.email)).get() : null;
        const docs = new Map([...owned.docs, ...signed.docs, ...((guest === null || guest === void 0 ? void 0 : guest.docs) || [])].map(doc => [doc.id, doc]));
        const result = [];
        for (const doc of docs.values()) {
            const bound = doc.get('claimedBy') || doc.get('uid');
            if (doc.get('state') === 'paid' && (!bound || bound === user.uid))
                result.push(await claimCart(user.uid, doc.id, user.emailVerified ? user.email : undefined));
        }
        return { orders: result };
    }
    if ((data === null || data === void 0 ? void 0 : data.action) === 'claim') {
        if (!ctx.auth)
            throw new functions.https.HttpsError('unauthenticated', 'Bitte im Hauau-Konto anmelden.');
        const user = await admin.auth().getUser(ctx.auth.uid);
        return claimCart(user.uid, data.order, user.emailVerified ? user.email : undefined);
    }
    if ((data === null || data === void 0 ? void 0 : data.action) === 'return') {
        if (!validKey(data.order) || typeof data.session !== 'string' || !/^cs_[\w]{8,240}$/.test(data.session))
            throw fail('Ungültige Rückkehr.');
        const stripe = (0, mediaCheckout_1.getMediaStripe)(), session = await stripe.checkout.sessions.retrieve(data.session);
        if (((_f = session.metadata) === null || _f === void 0 ? void 0 : _f.orderKey) !== data.order || ((_g = session.metadata) === null || _g === void 0 ? void 0 : _g.type) !== 'campaign_cart')
            throw fail('Ungültiger Checkout.');
        await settleCampaignCart(session, stripe, false);
        const status = (await cartRef(data.order).get()).get('state');
        return { paid: status === 'paid', review: status === 'review' };
    }
    if ((data === null || data === void 0 ? void 0 : data.action) !== 'start' && (data === null || data === void 0 ? void 0 : data.action) !== 'startAvatarGuest')
        throw fail('Unbekannte Aktion.');
    const anonymous = ((_k = (_j = (_h = ctx.auth) === null || _h === void 0 ? void 0 : _h.token) === null || _j === void 0 ? void 0 : _j.firebase) === null || _k === void 0 ? void 0 : _k.sign_in_provider) === 'anonymous';
    const uid = data.action === 'startAvatarGuest' && anonymous ? undefined : (_l = ctx.auth) === null || _l === void 0 ? void 0 : _l.uid;
    return startCampaignCart(uid, data, mediaCheckout_1.getMediaStripe, ctx.rawRequest.ip, ctx.rawRequest.get('origin'));
});
//# sourceMappingURL=campaignCart.js.map