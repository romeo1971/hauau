"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.matchesAdPage = matchesAdPage;
exports.creatorAdStatus = creatorAdStatus;
exports.reserveCreatorAd = reserveCreatorAd;
const https_1 = require("firebase-functions/v2/https");
const campaignOffers_1 = require("./campaignOffers");
const campaignSeats_1 = require("./campaignSeats");
const campaignPrices_1 = require("./campaignPrices");
const adConnections_1 = require("./adConnections");
const mediaPricing_1 = require("./mediaPricing");
const channels = ['facebookBudget', 'instagramBudget', 'tiktokBudget'];
function matchesAdPage(order, page) {
    return (0, campaignOffers_1.isLandingLive)(page) && page.get('pageKind') === 'creator' && page.get('creator') === order.get('creator') &&
        page.get('creatorAdId') === order.id && page.get('publishedRevision') === order.get('creatorLandingRevision');
}
function ownPublishedPage(page, uid) {
    if (!page.exists || page.get('pageKind') !== 'creator' || page.get('creator') !== uid)
        throw new https_1.HttpsError('permission-denied', 'Nur eigene veröffentlichte Landingpages können beworben werden.');
    if (!(0, campaignOffers_1.isLandingLive)(page))
        throw (0, campaignOffers_1.problem)('Bitte die Landingpage zuerst veröffentlichen.');
}
function tariffFor(page, tariff) {
    const count = (0, campaignSeats_1.capacity)(page.get('items').length);
    const ownerFee = (0, campaignPrices_1.discountCents)(tariff.values.ownerFee, tariff.values.feeDiscount);
    return { count, budget: count * tariff.values.ownerBudget, fee: count * ownerFee, net: count * (tariff.values.ownerBudget + ownerFee),
        revision: tariff.revision, ownerBudget: tariff.values.ownerBudget, ownerFee, discount: tariff.values.feeDiscount };
}
async function creatorAdStatus(uid, pageId) {
    const pageRef = (0, campaignOffers_1.campaignRef)(pageId);
    return pageRef.firestore.runTransaction(async (tx) => {
        const page = await tx.get(pageRef);
        ownPublishedPage(page, uid);
        const price = tariffFor(page, await (0, campaignPrices_1.prices)(tx));
        const prior = page.get('creatorAdId') ? await tx.get((0, campaignOffers_1.campaignRef)(page.get('creatorAdId'))) : null;
        const order = (prior === null || prior === void 0 ? void 0 : prior.exists) ? await tx.get(pageRef.firestore.doc('promotionPayments/' + (0, mediaPricing_1.mediaKey)(['owner', prior.id, uid]))) : null;
        const active = !!(prior === null || prior === void 0 ? void 0 : prior.exists) && page.get('creatorAdUntil') > Date.now();
        return { price, publishedRevision: page.get('publishedRevision'), booking: (prior === null || prior === void 0 ? void 0 : prior.exists) ? {
                id: prior.id, status: prior.get('status'), payment: (order === null || order === void 0 ? void 0 : order.get('state')) || 'open', delivery: prior.get('adBooking'),
                net: prior.get('net') * prior.get('seatLimit'), start: prior.get('start'), end: prior.get('end'),
                budgets: channels.map(key => prior.get(key)), active,
                payable: active && prior.get('status') === 'recruiting' && prior.get('deadline') > Date.now()
            } : null };
    }, { readOnly: true });
}
async function revisionForBooking(channel) {
    try {
        return await (0, adConnections_1.getAutomaticRevision)(channel);
    }
    catch (error) {
        if (error instanceof https_1.HttpsError && error.code === 'failed-precondition')
            throw (0, campaignOffers_1.problem)('Hauaus Werbekonto für ' + (channel === 'meta' ? 'Facebook und Instagram' : 'TikTok') + ' ist derzeit nicht verfügbar.');
        throw error;
    }
}
// The paid order owns its own schedule and payment. Anonymous shares keep using the creator page ID.
async function reserveCreatorAd(uid, data) {
    const parent = (0, campaignOffers_1.campaignRef)(data.id);
    if (data.confirmed !== true || typeof data.requestId !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(data.requestId))
        throw (0, campaignOffers_1.problem)('Werbeauftrag bitte ausdrücklich bestätigen.');
    const ref = (0, campaignOffers_1.campaignRef)((0, mediaPricing_1.mediaKey)(['creator-ad', parent.id, uid, data.requestId]));
    const start = data.start, end = data.end, budgets = channels.map(key => data[key]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || !budgets.every(n => Number.isSafeInteger(n) && n >= 0))
        throw (0, campaignOffers_1.problem)('Zeitraum und Kanalbudgets prüfen.');
    const signature = (0, mediaPricing_1.mediaKey)([parent.id, uid, JSON.stringify([data.publishedRevision, data.priceRevision, data.net, start, end, ...budgets])]);
    return parent.firestore.runTransaction(async (tx) => {
        const [page, existing] = await tx.getAll(parent, ref);
        ownPublishedPage(page, uid);
        if (existing.exists) {
            if (existing.get('signature') !== signature || existing.get('creatorLandingId') !== page.id)
                throw (0, campaignOffers_1.problem)('Dieser Werbeauftrag wurde bereits mit anderen Konditionen angelegt.');
            return { id: ref.id };
        }
        const now = Date.now(), deadline = now + campaignSeats_1.reservationDay;
        if (page.get('creatorAdUntil') > now)
            throw (0, campaignOffers_1.problem)('Für diese Landingpage besteht bereits ein offener Werbeauftrag.');
        if (page.get('publishedRevision') !== data.publishedRevision)
            throw (0, campaignOffers_1.problem)('Die veröffentlichte Landingpage wurde geändert. Bitte das Angebot neu öffnen.');
        if (start < deadline)
            throw (0, campaignOffers_1.problem)('Der Anzeigenstart muss mindestens 24 Stunden in der Zukunft liegen.');
        const price = tariffFor(page, await (0, campaignPrices_1.prices)(tx));
        if (data.priceRevision !== price.revision || data.net !== price.net || budgets.reduce((a, b) => a + b, 0) !== price.budget)
            throw (0, campaignOffers_1.problem)('Budget oder Tarif wurde geändert. Bitte das Angebot erneut prüfen.');
        const lineup = page.get('items');
        const offers = await (0, campaignOffers_1.currentItems)(tx, page, true, lineup, true);
        if (offers.some(o => o.sellerId !== uid || o.avatarId !== page.get('avatarId')) || lineup.some(i => i.ownerId !== uid))
            throw (0, campaignOffers_1.problem)('Die Auswahl muss zum eigenen Avatar gehören.');
        const candidates = [];
        lineup.forEach((file, i) => {
            const prior = candidates.find(row => row.version === file.version);
            if (prior)
                prior.positions.push(i + 1);
            else
                candidates.push({ ...file, positions: [i + 1] });
        });
        const [facebookBudget, instagramBudget, tiktokBudget] = budgets, metaBudget = facebookBudget + instagramBudget;
        const [meta, tiktok] = await Promise.all([metaBudget ? revisionForBooking('meta') : null, tiktokBudget ? revisionForBooking('tiktok') : null]);
        const positions = lineup.map((_, i) => i + 1);
        tx.create(ref, { creatorLandingId: page.id, creatorLandingRevision: data.publishedRevision, creator: uid, owners: [uid], confirmed: [], signature,
            page: page.get('page'), items: [], candidates, seats: [{ uid, state: 'reserved', until: deadline, sequence: 1, nextRound: false, positions }],
            seatLimit: price.count, positioned: true, paid: true, status: 'recruiting', published: false, start, end, deadline, nextSeatAt: deadline,
            adMode: 'automatic', adBooking: 'waiting', adConnections: { ...(meta && { meta }), ...(tiktok && { tiktok }) },
            facebookBudget, instagramBudget, metaBudget, tiktokBudget, priceRevision: price.revision, ownerBudget: price.ownerBudget, ownerFee: price.ownerFee,
            feeDiscount: price.discount, net: price.ownerBudget + price.ownerFee, creatorAdCreatedAt: (0, campaignOffers_1.stamp)() });
        tx.create(ref.collection('consents').doc(uid), { uid, signature, net: price.net, placements: candidates.map(c => ({ version: c.version, positions: c.positions })),
            landingId: page.id, publishedRevision: data.publishedRevision, facebookBudget, instagramBudget, tiktokBudget, start, end, acceptedAt: (0, campaignOffers_1.stamp)() });
        tx.update(parent, { creatorAdId: ref.id, creatorAdUntil: deadline });
        return { id: ref.id };
    });
}
//# sourceMappingURL=creatorAdvertising.js.map