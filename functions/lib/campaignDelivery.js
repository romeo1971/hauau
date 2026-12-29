"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.retryCampaignAdBookings = exports.startCampaignAdBooking = exports.processPromotionCampaigns = exports.campaignWithdrawal = exports.paidPromotion = void 0;
exports.deliver = deliver;
exports.checkLateActivations = checkLateActivations;
exports.reconcileOffers = reconcileOffers;
const scheduler_1 = require("firebase-functions/v2/scheduler");
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const node_util_1 = require("node:util");
const campaignAdBooking_1 = require("./campaignAdBooking");
const mediaPricing_1 = require("./mediaPricing");
const adConnections_1 = require("./adConnections");
const campaignOffers_1 = require("./campaignOffers");
const campaignPayments_1 = require("./campaignPayments");
const adPlatforms_1 = require("./adPlatforms");
const https_1 = require("firebase-functions/v2/https");
const campaignCatalog_1 = require("./campaignCatalog");
const campaignOffers_2 = require("./campaignOffers");
const campaignPrices_1 = require("./campaignPrices");
const campaignSeats_1 = require("./campaignSeats");
const creatorAdvertising_1 = require("./creatorAdvertising");
const adProvisionTypes_1 = require("./adProvisionTypes");
exports.paidPromotion = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 120 }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    const ref = (0, campaignOffers_2.campaignRef)(data.id);
    if (data.action === 'creatorAdStatus')
        return (0, creatorAdvertising_1.creatorAdStatus)(auth.uid, ref.id);
    if (data.action === 'creatorAdBook') {
        const order = await (0, creatorAdvertising_1.reserveCreatorAd)(auth.uid, data);
        return (0, campaignPayments_1.promotionCheckout)(auth.uid, order.id, false);
    }
    if (data.action === 'creatorAdPay') {
        const { booking } = await (0, creatorAdvertising_1.creatorAdStatus)(auth.uid, ref.id);
        if (!(booking === null || booking === void 0 ? void 0 : booking.payable) || booking.id !== data.orderId)
            throw (0, campaignOffers_1.problem)('Dieser Auftrag ist nicht mehr zur Zahlung offen.');
        return (0, campaignPayments_1.promotionCheckout)(auth.uid, booking.id, false);
    }
    const role = await (0, campaignCatalog_1.campaignRole)(auth.uid);
    if (data.action === 'adPreview') {
        if (role === 'none')
            throw new https_1.HttpsError('permission-denied', 'Admin required.');
        return (0, campaignAdBooking_1.readCampaignClip)(ref, data.index, data.knownKey, data.offset, data.partKey);
    }
    const c = await ref.get();
    if (data.action === 'metrics') {
        if (!c.exists || !c.get('paid') || (role === 'none' && !c.get('owners').includes(auth.uid)))
            throw (0, campaignOffers_1.problem)('Campaign access required.');
        const channels = (0, adProvisionTypes_1.bookingChannels)(c);
        const result = await Promise.allSettled(channels.map(k => {
            const provider = (0, adProvisionTypes_1.bookingProvider)(k);
            return c.get(k) ? (0, adPlatforms_1.adMetrics)(provider, c.get(k), c.get('start'), c.get('end'), c.get('adConnections.' + provider)) : null;
        }));
        return Object.fromEntries(result.map((row, i) => [channels[i], row.status === 'fulfilled' ? row.value : null]));
    }
    const attaching = data.action === 'bindAds';
    if (role === 'none' || (!attaching && (!['create', 'createWithPlacements', 'createWithPlatformBudgets'].includes(data.action) || data.paid !== true)))
        throw new https_1.HttpsError('permission-denied', 'Admin required.');
    if (attaching) {
        if (!c.exists || !c.get('seatLimit') || !c.get('paid') || !['recruiting', 'funded'].includes(c.get('status')))
            throw (0, campaignOffers_1.problem)('Keine offene Anzeigenplanung.');
        if (c.get('adMode') === 'automatic')
            throw (0, campaignOffers_1.problem)('Für diese Kampagne bucht hauau die Anzeigen automatisch.');
        if (c.get('creativeVersions')) {
            if (c.get('meta') === data.meta && c.get('tiktok') === data.tiktok)
                return { ok: true };
            throw (0, campaignOffers_1.problem)('Die Anzeigen sind bereits verbunden.');
        }
    }
    else {
        if (c.exists)
            return (0, campaignOffers_2.createOffer)(auth.uid, data, c.get('creativeVersions'));
        if (data.action === 'createWithPlatformBudgets' || (data.seatLimit !== undefined && !data.meta && !data.tiktok))
            return (0, campaignOffers_2.createOffer)(auth.uid, data);
    }
    const seats = attaching ? (0, campaignSeats_1.capacity)(c.get('seatLimit')) : data.seatLimit === undefined ? 4 : (0, campaignSeats_1.capacity)(data.seatLimit);
    const metaBudget = attaching ? c.get('metaBudget') : data.metaBudget;
    const rest = attaching ? c.get('tiktokBudget') : (await (0, campaignPrices_1.prices)()).values.ownerBudget * seats - metaBudget;
    const [meta, tiktok] = await Promise.all(['meta', 'tiktok'].map(async (channel) => {
        const account = await (0, adPlatforms_1.loadAdAccount)(channel);
        const state = await (0, adPlatforms_1.readAd)(account, data[channel]);
        if (state.state !== 'paused' || state.budget !== (channel === 'meta' ? metaBudget : rest))
            throw (0, campaignOffers_1.problem)('Prepare both paused campaigns with the agreed lifetime budgets.');
        return (0, adPlatforms_1.creativeVersion)(account, data[channel], ref.id);
    }));
    if (attaching) {
        return ref.firestore.runTransaction(async (tx) => {
            const latest = await tx.get(ref);
            if (latest.get('creativeVersions') && latest.get('meta') === data.meta && latest.get('tiktok') === data.tiktok)
                return { ok: true };
            if (latest.get('adMode') === 'automatic' || latest.get('creativeVersions') || !['recruiting', 'funded'].includes(latest.get('status')) || Date.now() >= latest.get('end'))
                throw (0, campaignOffers_1.problem)('Die Anzeigenplanung hat sich geändert.');
            for (const channel of ['meta', 'tiktok'])
                tx.create(ref.firestore.doc('campaignProviderBindings/' + channel + '_' + data[channel]), { campaignId: ref.id });
            tx.update(ref, { meta: data.meta, tiktok: data.tiktok, creativeVersions: { meta, tiktok }, deliveryError: null });
            return { ok: true };
        });
    }
    return (0, campaignOffers_2.createOffer)(auth.uid, data, { meta, tiktok });
});
async function provider(c, channel, enable, forcePause = false) {
    var _a;
    const backend = (0, adProvisionTypes_1.bookingProvider)(channel);
    const id = c.get(channel);
    if (typeof id !== 'string' || !/^\d+$/.test(id))
        throw (0, campaignOffers_1.problem)('Invalid advertising campaign ID.');
    const account = c.get('adMode') === 'automatic' ? await (0, adConnections_1.getAutomaticConnection)(backend, c.get('adConnections.' + backend))
        : await (0, adPlatforms_1.loadAdAccount)(backend);
    if (!enable) {
        // Both manual and automatic bindings are exclusive and were created
        // after account verification. A failing read API (including the separate
        // currency lookup) must not prevent a pause of that exact bound ID.
        const binding = await c.ref.firestore.doc('campaignProviderBindings/' + backend + '_' + id).get();
        const placement = channel === 'facebook' || channel === 'instagram' ? channel : undefined;
        if (binding.exists && (binding.get('campaignId') !== c.id || binding.get('placement') !== placement))
            throw (0, campaignOffers_1.problem)('Diese Anzeigen gehören zu einer anderen Buchung.');
        const watching = c.get(channel + 'State') === 'stopped' && !forcePause;
        const inFlight = c.get(channel + 'ActivatingUntil') > Date.now();
        let activeBefore;
        if (!binding.exists || watching) {
            // Older records without a binding still require a matching remote account.
            const state = await (0, adPlatforms_1.readAd)(account, id).catch(error => { if (!binding.exists)
                throw error; return null; });
            if ((state === null || state === void 0 ? void 0 : state.state) === 'paused' && watching)
                return;
            if (!binding.exists && (state === null || state === void 0 ? void 0 : state.state) === 'unavailable')
                throw (0, campaignOffers_1.problem)('Platform campaign unavailable.');
            activeBefore = Promise.resolve((state === null || state === void 0 ? void 0 : state.state) === 'active');
        }
        // Send PAUSE now, even when an enable request is still in flight. Its
        // eventual response or timeout requires a second, ordered confirmation.
        if (inFlight)
            activeBefore !== null && activeBefore !== void 0 ? activeBefore : (activeBefore = (0, adPlatforms_1.readAd)(account, id).then(r => r.state === 'active', () => false));
        let pauseError;
        try {
            await (0, adPlatforms_1.changeAdState)(account, id, false);
        }
        catch (error) {
            pauseError = error;
        }
        // A lost POST response is ambiguous. A separate read may still confirm
        // completion and avoids depending on a second write being accepted.
        if ((await (0, adPlatforms_1.readAd)(account, id)).state !== 'paused')
            throw pauseError !== null && pauseError !== void 0 ? pauseError : (0, campaignOffers_1.problem)('Plattformstopp noch nicht bestätigt.');
        if (inFlight && !await activeBefore)
            throw (0, campaignOffers_1.problem)('Aktivierungsantwort steht noch aus.');
        return;
    }
    const remote = await (0, adPlatforms_1.readAd)(account, id);
    if (remote.state === 'unavailable')
        throw (0, campaignOffers_1.problem)('Platform campaign unavailable.');
    if (remote.budget !== c.get(channel + 'Budget') || await (0, adPlatforms_1.creativeVersion)(account, id, c.get('creatorLandingId') || c.id, c.get('adMode') === 'automatic', channel === 'facebook' || channel === 'instagram' ? channel : undefined) !== c.get('creativeVersions.' + channel))
        throw (0, campaignOffers_1.problem)('Approved budget or advertisement changed.');
    if (remote.state === 'active') {
        if (c.get(channel + 'State') !== 'submitting')
            throw (0, campaignOffers_1.problem)('Campaign was already active before booking.');
        return;
    }
    const until = await (0, campaignAdBooking_1.claimActivation)(c, channel);
    // A delayed transaction receipt can arrive after a withdrawal has already
    // stopped this claim. Never send an expired or superseded activation.
    const claim = await c.ref.get();
    if (claim.get(channel + 'ActivatingUntil') !== until || claim.get(channel + 'State') !== 'submitting' ||
        claim.get('status') !== 'funded' || claim.get('withdrawalPending') || ((_a = claim.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length) || claim.get('published') === false ||
        claim.get(channel) !== id || Date.now() >= Math.min(until, claim.get('end')))
        throw (0, campaignOffers_1.problem)('Anzeigenauftrag hat sich geändert.');
    await (0, adPlatforms_1.changeAdState)(account, id, true);
}
async function deliver(c) {
    if (process.env.FUNCTIONS_EMULATOR === 'true' || !['funded', 'submitted'].includes(c.get('status')))
        return;
    if (c.get('adMode') === 'automatic')
        return (0, campaignAdBooking_1.reviewAutomaticBooking)(c, provider);
    const now = Date.now();
    if (now >= c.get('end'))
        return (0, campaignAdBooking_1.finishWindow)(c, provider);
    if (c.get('withdrawalPending') || c.get('status') === 'submitted' || c.get('metaState') || c.get('tiktokState')) {
        if (!await (0, campaignAdBooking_1.continueBooking)(c, provider) || c.get('status') === 'submitted')
            return;
    }
    if (c.get('start') > now)
        return;
    if (c.get('seatLimit') && !c.get('creativeVersions'))
        return;
    // A manually linked provider ID can be real even for a test checkout.
    // Stopping a placement must remain possible without a payment lookup.
    if (!await (0, campaignAdBooking_1.verifyFunding)(c)) {
        if (c.get('adBooking') !== 'test' && !c.get('metaState') && !c.get('tiktokState'))
            await c.ref.update({ adBooking: 'test', deliveryError: null }, { lastUpdateTime: c.updateTime });
        return;
    }
    for (const channel of ['meta', 'tiktok']) {
        c = await c.ref.get();
        if (c.get(channel + 'State') === 'submitted')
            continue;
        if (c.get('status') !== 'funded' || Date.now() >= c.get('end') || !await (0, campaignAdBooking_1.continueBooking)(c, provider))
            return;
        // A retry sets the same status on the same bound, budget-capped provider ID.
        try {
            if (!await (0, campaignAdBooking_1.activateChannel)(c, channel, provider))
                return;
        }
        catch (e) {
            await c.ref.update({ [channel + 'Error']: e instanceof Error ? e.message : 'Delivery failed' });
        }
    }
    await (0, campaignAdBooking_1.confirmSubmission)(c.ref, false);
}
const stopOptions = { region: 'us-central1', retry: true, timeoutSeconds: 120 };
const lostSource = (before, after, fields) => before.exists &&
    (!after.exists || fields.some(key => !(0, node_util_1.isDeepStrictEqual)(before.get(key), after.get(key))));
async function checkSellerBookings(uid, avatarId, kind, documentId) {
    if (!uid)
        return;
    const rows = await (0, campaignOffers_1.campaigns)().where('confirmed', 'array-contains', uid).get();
    const affected = rows.docs.filter(c => {
        var _a;
        return ['funded', 'submitted'].includes(c.get('status')) && (!avatarId ||
            ((_a = c.get('items')) === null || _a === void 0 ? void 0 : _a.some((item) => item.avatarId === avatarId &&
                (!kind || item.mediaType === kind && item.documentId === documentId))));
    });
    const results = await Promise.allSettled(affected.map(c => (0, campaignAdBooking_1.stopIfWithdrawn)(c, provider)));
    for (const result of results)
        if (result.status === 'rejected')
            throw result.reason;
}
function mediaWithdrawal(kind) {
    return (0, firestore_2.onDocumentWritten)({ ...stopOptions, document: 'avatars/{avatarId}/' + mediaPricing_1.mediaFolders[kind] + '/{documentId}' }, async (event) => {
        if (!event.data || process.env.FUNCTIONS_EMULATOR === 'true')
            return;
        const { before, after } = event.data;
        if (!lostSource(before, after, ['id', 'url', 'downloadRotation', 'storagePath', 'musicRights', 'rightsMode', 'rightsReceipt',
            'rightsAt', 'rightsUid', 'saleSuspended', 'price', 'isFree', 'useGlobalPrice', 'currency', 'creditPriceEurCents']))
            return;
        const avatar = await before.ref.parent.parent.get();
        // Avatar removals and ownership changes have their own notification.
        await checkSellerBookings(avatar.get('userId'), avatar.id, kind, before.id);
    });
}
exports.campaignWithdrawal = {
    image: mediaWithdrawal('image'), video: mediaWithdrawal('video'), audio: mediaWithdrawal('audio'), document: mediaWithdrawal('document'),
    avatar: (0, firestore_2.onDocumentWritten)({ ...stopOptions, document: 'avatars/{avatarId}' }, async (event) => {
        if (!event.data || process.env.FUNCTIONS_EMULATOR === 'true')
            return;
        const { before, after } = event.data;
        const actions = [];
        if (lostSource(before, after, ['isPublic', 'userId', 'deleting', 'globalPricing']))
            actions.push(checkSellerBookings(before.get('userId'), before.id));
        if (before.exists && (!after.exists || after.get('deletionReceipt')))
            actions.push((0, campaignPayments_1.retireChatSponsors)(before.id));
        for (const result of await Promise.allSettled(actions))
            if (result.status === 'rejected')
                throw result.reason;
    }),
    seller: (0, firestore_2.onDocumentWritten)({ ...stopOptions, document: 'users/{uid}' }, async (event) => {
        if (!event.data || process.env.FUNCTIONS_EMULATOR === 'true')
            return;
        const { before, after } = event.data;
        if (lostSource(before, after, ['sellerDeclaration', 'payoutsEnabled', 'sellerDisconnecting', 'stripeConnectAccountId', 'sellerDisclosure']))
            await checkSellerBookings(before.id);
    }),
    page: (0, firestore_2.onDocumentWritten)({ ...stopOptions, document: 'ownerCampaigns/{id}' }, async (event) => {
        if (!event.data || process.env.FUNCTIONS_EMULATOR === 'true')
            return;
        const { before, after } = event.data;
        if (before.get('pageKind') === 'creator' && before.get('creatorAdId') &&
            lostSource(before, after, ['published', 'publishedRevision', 'creatorAdId', 'status', 'creator', 'avatarId', 'pageKind', 'items'])) {
            await (0, campaignAdBooking_1.stopIfWithdrawn)(await (0, campaignOffers_2.campaignRef)(before.get('creatorAdId')).get(), provider);
        }
        else if (before.get('paid') && after.exists && !after.get('withdrawalPending') &&
            (before.get('published') !== false && after.get('published') === false || lostSource(before, after, ['creatorLandingId', 'creatorLandingRevision', 'fundingHolds']))) {
            await (0, campaignAdBooking_1.stopIfWithdrawn)(await after.ref.get(), provider);
        }
    }),
};
// A real booking uses the credentials of this Firebase project only. Local
// emulators can exercise checkout and review without spending advertising funds.
exports.processPromotionCampaigns = (0, scheduler_1.onSchedule)({ schedule: 'every 5 minutes', region: 'us-central1', maxInstances: 1, concurrency: 1, timeoutSeconds: 270 }, async () => {
    if (process.env.FUNCTIONS_EMULATOR === 'true')
        return;
    // A slow refund provider must not block checking already running ads.
    const results = await Promise.allSettled([reviewBookings(), checkLateActivations(), reconcileOffers(), (0, campaignPayments_1.checkActiveSponsors)()]);
    for (const result of results)
        if (result.status === 'rejected')
            throw result.reason;
});
async function checkStoppedChannels(c) {
    if (c.get('adBooking') === 'test' || !(c.get('withdrawalPending') || c.get('status') === 'finished'))
        return;
    const final = c.get('status') === 'finished' && Date.now() >= c.get('withdrawalWatchUntil');
    const stopped = (0, adProvisionTypes_1.bookingChannels)(c).filter(k => c.get(k + 'State') === 'stopped');
    const checks = await Promise.allSettled(stopped.map(k => provider(c, k, false)));
    for (const result of checks)
        if (result.status === 'rejected')
            throw result.reason;
    // An outage or a late enable in the last minutes must survive the end
    // boundary. Retire the watch only after a successful final read of every
    // stopped channel, and never retire a newer watch from a stale snapshot.
    if (final && stopped.length)
        await c.ref.firestore.runTransaction(async (tx) => {
            var _a;
            const latest = await tx.get(c.ref);
            if ((_a = latest.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(c.updateTime))
                tx.update(c.ref, { withdrawalWatchUntil: firestore_1.FieldValue.delete() });
        });
}
async function checkLateActivations() {
    // Two campaigns at a time, each with at most three independently paused
    // placements. Reserve time for the last provider read, write and read-back.
    const watched = (0, campaignOffers_1.campaigns)().where('withdrawalWatchUntil', '>', 0)
        .select('withdrawalWatchUntil', 'withdrawalPending', 'adMode', 'adBooking', 'adConnections', 'status', ...['facebook', 'instagram', 'meta', 'tiktok'].flatMap(k => [k, k + 'Budget', k + 'State', k + 'ActivatingUntil']));
    await (0, campaignPayments_1.rotateCampaignWork)('campaignWithdrawalWatch', watched, 'withdrawalWatchUntil', checkStoppedChannels);
}
async function reconcileOffers() {
    const db = (0, campaignOffers_1.campaigns)(), now = Date.now();
    // Expiry only queues refunds. Neither it nor a new reservation waits on
    // unrelated Stripe calls. Each queue has its own persistent position.
    const expire = (c) => (0, campaignPayments_1.expireOffer)(c.ref, true);
    const results = await Promise.allSettled([
        (0, campaignPayments_1.rotateCampaignWork)('campaignSeats', db.where('nextSeatAt', '<=', now).select('nextSeatAt'), 'nextSeatAt', async (round) => {
            try {
                await (0, campaignPayments_1.advanceCampaign)(round.ref);
            }
            catch (e) {
                await round.ref.update({ deliveryError: e instanceof Error ? e.name : 'Reservierung wird geprüft.' });
            }
        }),
        (0, campaignPayments_1.rotateCampaignWork)('campaignExpiry', db.where('status', '==', 'invited').where('deadline', '<=', now).select('deadline'), 'deadline', expire),
        (0, campaignPayments_1.rotateCampaignWork)('campaignClosing', db.where('status', '==', 'expired').select(), null, expire),
        (0, campaignPayments_1.reconcilePromotionRefunds)(),
    ]);
    for (const result of results)
        if (result.status === 'rejected')
            throw result.reason;
}
async function reviewBookings() {
    const due = await (0, campaignOffers_1.campaigns)().where('status', 'in', ['funded', 'submitted']).get();
    for (const c of due.docs) {
        try {
            if (c.get('adMode') !== 'automatic' && c.get('status') === 'funded' && c.get('seatLimit') && !c.get('creativeVersions') && !c.get('meta') && !c.get('tiktok')) {
                await c.ref.firestore.runTransaction(async (tx) => {
                    const [latest, job] = await tx.getAll(c.ref, (0, campaignAdBooking_1.adJobs)().doc(c.id));
                    if (latest.get('status') !== 'funded' || latest.get('creativeVersions') || job.exists)
                        return;
                    tx.update(c.ref, { adMode: 'automatic', adBooking: 'preparing' });
                    tx.create(job.ref, { nextAttemptAt: Date.now(), attempt: 0 });
                });
            }
            else
                await deliver(c);
        }
        catch (e) {
            await c.ref.update({ deliveryError: e instanceof Error ? e.message : 'Campaign unavailable.' });
        }
    }
}
// The last paid seat writes the job in its transaction. A periodic read catches
// interrupted invocations as well as delayed platform media processing.
exports.startCampaignAdBooking = (0, firestore_2.onDocumentCreated)({
    document: 'campaignAdJobs/{id}', region: 'us-central1', memory: '2GiB', timeoutSeconds: 540, concurrency: 1, maxInstances: 4,
}, async (event) => { if (event.data)
    await (0, campaignAdBooking_1.runAdJob)(event.data.ref, provider); });
exports.retryCampaignAdBookings = (0, scheduler_1.onSchedule)({
    schedule: 'every 2 minutes', region: 'us-central1', memory: '2GiB', timeoutSeconds: 540, maxInstances: 1, concurrency: 1,
}, async () => {
    const due = await (0, campaignAdBooking_1.adJobs)().where('nextAttemptAt', '<=', Date.now()).orderBy('nextAttemptAt').limit(2).get();
    await Promise.all(due.docs.map(job => (0, campaignAdBooking_1.runAdJob)(job.ref, provider)));
});
//# sourceMappingURL=campaignDelivery.js.map