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
exports.adJobs = void 0;
exports.readCampaignClip = readCampaignClip;
exports.provisionJournal = provisionJournal;
exports.verifyFunding = verifyFunding;
exports.continueBooking = continueBooking;
exports.claimActivation = claimActivation;
exports.activateChannel = activateChannel;
exports.confirmSubmission = confirmSubmission;
exports.stopIfWithdrawn = stopIfWithdrawn;
exports.reviewAutomaticBooking = reviewAutomaticBooking;
exports.finishWindow = finishWindow;
exports.runAdJob = runAdJob;
const admin = __importStar(require("firebase-admin"));
const node_crypto_1 = require("node:crypto");
const adConnections_1 = require("./adConnections");
const adPlatforms_1 = require("./adPlatforms");
const adProvisionTypes_1 = require("./adProvisionTypes");
const campaignAdMedia_1 = require("./campaignAdMedia");
const creatorAdvertising_1 = require("./creatorAdvertising");
const campaignOffers_1 = require("./campaignOffers");
const campaignPayments_1 = require("./campaignPayments");
const campaignSeats_1 = require("./campaignSeats");
const config_1 = require("./config");
const mediaCheckout_1 = require("./mediaCheckout");
const mediaPricing_1 = require("./mediaPricing");
const metaCampaignProvision_1 = require("./metaCampaignProvision");
const tiktokCampaignProvision_1 = require("./tiktokCampaignProvision");
const minutes = (n) => n * 60000;
const del = () => admin.firestore.FieldValue.delete();
const adJobs = () => admin.firestore().collection('campaignAdJobs');
exports.adJobs = adJobs;
async function checkedAdItems(tx, c, items = c.get('items')) {
    if (c.get('creatorLandingId') && !(0, creatorAdvertising_1.matchesAdPage)(c, await tx.get((0, campaignOffers_1.campaignRef)(c.get('creatorLandingId')))))
        throw (0, campaignOffers_1.problem)('Die beworbene Landingpage wurde geändert oder zurückgezogen.');
    return (0, campaignOffers_1.currentItems)(tx, c, true, items, true);
}
// Only the admin callable serves the private rendition. No public Storage token is issued.
async function readCampaignClip(ref, index, knownKey, offset = 0, partKey) {
    const job = (0, exports.adJobs)().doc(ref.id);
    const key = await ref.firestore.runTransaction(async (tx) => {
        var _a;
        const [c, state] = await tx.getAll(ref, job);
        if (!c.exists || c.get('adMode') !== 'automatic' || !c.get('paid') ||
            !['funded', 'submitted'].includes(c.get('status')) || Date.now() >= c.get('end'))
            throw (0, campaignOffers_1.problem)('Für diese Kampagne ist keine Videoanzeige verfügbar.');
        const items = c.get('items'), item = items[index];
        if (!Number.isInteger(index) || !item || !c.get('confirmed').includes(item.ownerId))
            throw (0, campaignOffers_1.problem)('Unbekannter Kampagnenplatz.');
        await checkedAdItems(tx, c, [item]);
        const clip = (_a = state.get('clips')) === null || _a === void 0 ? void 0 : _a[index];
        if (!clip) {
            if (c.get('adBooking') === 'attention')
                throw (0, campaignOffers_1.problem)(c.get('deliveryError') || 'Die Vorbereitung der Videoanzeigen ist noch offen.');
            if (c.get('status') === 'submitted')
                throw (0, campaignOffers_1.problem)('Für diese frühere Buchung ist keine Videokopie hinterlegt.');
            // Test rounds processed by the previous worker were parked until their end without a render.
            if (c.get('adBooking') === 'test' && state.get('nextAttemptAt') === c.get('end') && !(state.get('leaseUntil') > Date.now()))
                tx.update(job, { nextAttemptAt: Date.now() });
            return null;
        }
        if (clip.version !== item.version || !/^[0-9a-f]{64}$/.test(clip.key))
            throw (0, campaignOffers_1.problem)('Die Videoanzeige passt nicht mehr zum bestätigten Medium.');
        return String(clip.key);
    });
    if (!key)
        return { preparing: true };
    if (knownKey === key)
        return { key, unchanged: true };
    if (!Number.isSafeInteger(offset) || offset < 0 || (offset > 0 && partKey !== key))
        throw (0, campaignOffers_1.problem)('Ungültiger Videoabschnitt.');
    const file = admin.storage().bucket().file('campaignAdRenditions/' + ref.id + '/' + key + '/clip.mp4');
    const [metadata] = await file.getMetadata();
    const size = Number(metadata.size);
    if (!Number.isSafeInteger(size) || offset >= size || metadata.contentType !== 'video/mp4')
        throw (0, campaignOffers_1.problem)('Videoanzeige nicht lesbar.');
    // Bound each callable response, including previously created high-bitrate clips.
    const end = Math.min(size, offset + 2 * 1024 * 1024) - 1;
    const [bytes] = await file.bucket.file(file.name, { generation: metadata.generation }).download({ start: offset, end });
    if (bytes.length !== end - offset + 1)
        throw (0, campaignOffers_1.problem)('Videoanzeige unvollständig geladen.');
    return { key, data: bytes.toString('base64'), next: end + 1 < size ? end + 1 : null };
}
function requireLease(job, lease) {
    if (job.get('lease') !== lease || job.get('leaseUntil') <= Date.now())
        throw (0, campaignOffers_1.problem)('Anzeigenbuchung wird bereits verarbeitet.');
}
// Persist an intent before every POST. An ambiguous result permits only a lookup
// by the same provider object name. Even a lost HTTP response cannot double-book a budget.
function provisionJournal(job, lease, channel) {
    return async (key, find, create) => {
        const ref = job.collection('operations').doc((0, mediaPricing_1.mediaKey)([channel, key]));
        const initial = await ref.get();
        if (initial.get('remoteId'))
            return String(initial.get('remoteId'));
        const found = await find();
        const claim = await job.firestore.runTransaction(async (tx) => {
            const [lock, op] = await tx.getAll(job, ref);
            requireLease(lock, lease);
            if (op.get('remoteId'))
                return String(op.get('remoteId'));
            if (found) {
                tx.set(ref, { key, channel, remoteId: found, state: 'done', updatedAt: (0, campaignOffers_1.stamp)() });
                return found;
            }
            if (op.get('state') === 'pending')
                throw (0, campaignOffers_1.problem)('Die Plattformbestätigung steht aus. hauau gleicht die bestehende Buchung erneut ab.');
            tx.set(ref, { key, channel, state: 'pending', updatedAt: (0, campaignOffers_1.stamp)() });
            return null;
        });
        if (claim)
            return claim;
        let remoteId;
        try {
            remoteId = await create();
        }
        catch (error) {
            if (error instanceof adProvisionTypes_1.RejectedAdWrite)
                await ref.update({ state: 'rejected', updatedAt: (0, campaignOffers_1.stamp)() });
            throw error;
        }
        if (!remoteId)
            throw (0, campaignOffers_1.problem)('Plattformbestätigung ausstehend.');
        await ref.update({ remoteId, state: 'done', updatedAt: (0, campaignOffers_1.stamp)() });
        return remoteId;
    };
}
async function verifyFunding(c) {
    var _a, _b, _c;
    const items = c.get('items'), confirmed = c.get('confirmed');
    // The original manually linked format always had four different owners.
    const seats = (_a = c.get('seatLimit')) !== null && _a !== void 0 ? _a : (c.get('adMode') !== 'automatic' ? 4 : undefined);
    if (c.get('paid') !== true || ((_b = c.get('fundingHolds')) === null || _b === void 0 ? void 0 : _b.length) || !Array.isArray(items) || !Array.isArray(confirmed) || items.length !== seats ||
        items.length < 1 || items.length > 4 || new Set(confirmed).size !== confirmed.length || new Set(items.map(i => i.ownerId)).size !== confirmed.length ||
        !confirmed.every(uid => items.some(i => i.ownerId === uid)))
        throw (0, campaignOffers_1.problem)('Die bezahlte Besetzung ist unvollständig.');
    const db = c.ref.firestore, orders = await db.getAll(...confirmed.map(uid => db.doc('promotionPayments/' + (0, mediaPricing_1.mediaKey)(['owner', c.id, uid]))));
    const consents = await db.getAll(...confirmed.map(uid => c.ref.collection('consents').doc(uid)));
    const modes = new Set();
    for (const [i, o] of orders.entries()) {
        const quote = (0, campaignSeats_1.ownerQuote)(c, confirmed[i]);
        if (o.get('state') !== 'paid' || o.get('uid') !== confirmed[i] || o.get('offerId') !== c.id || o.get('sponsor') === true ||
            o.get('budget') !== quote.ownerBudget || (c.get('positioned') && (o.get('fee') !== quote.ownerFee || consents[i].get('net') !== quote.net)) || !o.get('intent') || consents[i].get('signature') !== c.get('signature'))
            throw (0, campaignOffers_1.problem)('Zahlung oder Werbefreigabe eines Platzes fehlt.');
        let live = o.get('livePayment');
        if (typeof live !== 'boolean') {
            // Orders settled before this release did not record Stripe's mode.
            const session = await (0, mediaCheckout_1.getMediaStripe)().checkout.sessions.retrieve(o.get('sessionId'));
            if (session.id !== o.get('sessionId') || ((_c = session.metadata) === null || _c === void 0 ? void 0 : _c.orderId) !== o.id || session.payment_status !== 'paid' ||
                session.payment_intent !== o.get('intent') || typeof session.livemode !== 'boolean')
                throw (0, campaignOffers_1.problem)('Zahlung konnte bei Stripe nicht zugeordnet werden.');
            live = session.livemode;
            await o.ref.update({ livePayment: live });
        }
        modes.add(live);
    }
    const meta = c.get('metaBudget'), tiktok = c.get('tiktokBudget');
    if (c.get('facebookBudget') != null) {
        const amounts = [c.get('facebookBudget'), c.get('instagramBudget')];
        if (!amounts.every(n => Number.isSafeInteger(n) && n >= 0) || amounts[0] + amounts[1] !== meta)
            throw (0, campaignOffers_1.problem)('Die Budgets für Facebook und Instagram stimmen nicht mit der Finanzierung überein.');
    }
    if (![meta, tiktok].every(n => Number.isSafeInteger(n) && (c.get('creatorLandingId') ? n >= 0 : n > 0)) || meta + tiktok !== items.length * c.get('ownerBudget') || modes.size !== 1)
        throw (0, campaignOffers_1.problem)('Budgetaufteilung oder Zahlungsmodus ist inkonsistent.');
    return modes.has(true);
}
// All new rounds pin their advertising accounts before sending invitations.
// An unbound edition already collecting payments pins them upon first delivery.
async function pinnedAccounts(c) {
    if (c.get('adConnections'))
        return c.get('adConnections');
    const [meta, tiktok] = await Promise.all([(0, adConnections_1.getAutomaticRevision)('meta'), (0, adConnections_1.getAutomaticRevision)('tiktok')]);
    await c.ref.update({ adConnections: { meta, tiktok } });
    return { meta, tiktok };
}
async function prepareClips(c, job, lease) {
    const freshItems = () => c.ref.firestore.runTransaction(tx => checkedAdItems(tx, c), { readOnly: true });
    const offers = await freshItems(), items = c.get('items');
    const assets = [];
    for (const [i, offer] of offers.entries()) {
        const prior = items.findIndex(item => item.version === items[i].version);
        assets.push(prior < i ? assets[prior] : await (0, campaignAdMedia_1.adAsset)(c.id, items[i], offer, c.get('page.color'), async () => (await freshItems())[i]));
    }
    await job.firestore.runTransaction(async (tx) => {
        var _a;
        const [lock, latest] = await tx.getAll(job, c.ref);
        requireLease(lock, lease);
        const lineup = latest.get('items');
        if (latest.get('status') !== 'funded' || ((_a = latest.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length) || latest.get('signature') !== c.get('signature') || Date.now() >= latest.get('end') ||
            lineup.length !== items.length || lineup.some((item, i) => item.version !== items[i].version))
            throw (0, campaignOffers_1.problem)('Die bestätigte Besetzung hat sich geändert.');
        await checkedAdItems(tx, latest, lineup);
        const clips = assets.map((asset, i) => ({ key: asset.key, version: items[i].version }));
        const prior = lock.get('clips');
        if (prior && clips.some((clip, i) => { var _a; return ((_a = prior[i]) === null || _a === void 0 ? void 0 : _a.key) !== clip.key; }))
            throw (0, campaignOffers_1.problem)('Die freigegebenen Anzeigenmedien haben sich geändert.');
        tx.update(job, { clips });
    });
    return [...new Map(assets.map(asset => [asset.key, asset])).values()];
}
async function supply(c, job, lease, assets) {
    const revisions = await pinnedAccounts(c);
    const landingId = c.get('creatorLandingId') || c.id;
    const landing = new URL('/promotion.html', (0, campaignPayments_1.baseUrl)());
    landing.searchParams.set('campaign', landingId);
    if (landing.protocol !== 'https:')
        throw (0, campaignOffers_1.problem)('Eine öffentliche HTTPS-Onepager-URL ist erforderlich.');
    const planKey = (0, mediaPricing_1.mediaKey)([(0, config_1.activeProjectId)(), c.id, c.get('signature'), landing.href, revisions.meta || '', revisions.tiktok || '', ...assets.map(a => a.key)]);
    await job.firestore.runTransaction(async (tx) => {
        const lock = await tx.get(job);
        requireLease(lock, lease);
        if (lock.get('planKey') && lock.get('planKey') !== planKey)
            throw (0, campaignOffers_1.problem)('Die freigegebenen Anzeigenmedien haben sich während der Buchung geändert.');
        tx.update(job, { planKey });
    });
    const prepared = await Promise.allSettled((0, adProvisionTypes_1.bookingChannels)(c).map(async (channel) => {
        if (c.get(channel) && c.get('creativeVersions.' + channel))
            return;
        const provider = (0, adProvisionTypes_1.bookingProvider)(channel);
        const placement = channel === 'facebook' || channel === 'instagram' ? channel : undefined;
        const plan = { key: placement ? (0, mediaPricing_1.mediaKey)([planKey, placement]) : planKey, placement, title: c.get('page.title'), message: c.get('page.description') || c.get('page.title'),
            landingUrl: landing.href, start: c.get('start'), end: c.get('end'), budgetCents: c.get(channel + 'Budget'), assets };
        if (Date.now() >= plan.end)
            throw (0, campaignOffers_1.problem)('Die Kampagnenlaufzeit ist beendet.');
        const journal = provisionJournal(job, lease, channel);
        const account = await (0, adConnections_1.getAutomaticConnection)(provider, revisions[provider]);
        const id = account.channel === 'meta' ? await (0, metaCampaignProvision_1.provisionMetaCampaign)(plan, account, journal) : await (0, tiktokCampaignProvision_1.provisionTikTokCampaign)(plan, account, journal);
        const remote = await (0, adPlatforms_1.readAd)(account, id);
        if (remote.state !== 'paused' || remote.budget !== plan.budgetCents)
            throw (0, campaignOffers_1.problem)('Anzeigenbudget oder Plattformstatus weicht vom Auftrag ab.');
        const version = await (0, adPlatforms_1.creativeVersion)(account, id, landingId, true, placement);
        await job.firestore.runTransaction(async (tx) => {
            var _a;
            const binding = c.ref.firestore.doc('campaignProviderBindings/' + provider + '_' + id);
            const [lock, latest, prior] = await tx.getAll(job, c.ref, binding);
            requireLease(lock, lease);
            if (latest.get('status') !== 'funded' || ((_a = latest.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length) || (latest.get(channel) && latest.get(channel) !== id) || (prior.exists && (prior.get('campaignId') !== c.id || (placement && prior.get('placement') !== placement))))
                throw (0, campaignOffers_1.problem)('Diese Anzeigen gehören zu einer anderen Buchung.');
            tx.set(binding, { campaignId: c.id, ...(placement && { placement }) });
            tx.update(c.ref, { [channel]: id, ['creativeVersions.' + channel]: version, [channel + 'Error']: null });
        });
    }));
    for (const result of prepared)
        if (result.status === 'rejected')
            throw result.reason;
}
// A lost acknowledgement can conceal spend. Reconcile 'submitting' as well
// as confirmed placements, including older bookings with only a global state.
function bookedChannels(c) {
    return (0, adProvisionTypes_1.bookingChannels)(c).filter(ch => c.get('status') === 'submitted' || c.get(ch + 'State'));
}
async function stopBooked(c, switchAd) {
    const booked = bookedChannels(c);
    const results = await Promise.allSettled(booked.map(async (channel) => {
        if (c.get(channel + 'State') === 'stopped') {
            // Another placement may still be blocking completion of this stop.
            if (c.get('withdrawalWatchUntil') > Date.now())
                await switchAd(c, channel, false);
            return;
        }
        await switchAd(c, channel, false);
        await c.ref.update({ [channel + 'State']: 'stopped', [channel + 'Error']: null, [channel + 'ActivatingUntil']: del() });
    }));
    for (const result of results)
        if (result.status === 'rejected')
            throw result.reason;
    return booked.length;
}
// Only an actual withdrawal, version change or loss of eligibility triggers a
// stop. A transient Firestore error must not be interpreted as a withdrawal.
async function approved(c) {
    var _a;
    if (c.get('withdrawalPending') || ((_a = c.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length))
        return false;
    try {
        if (c.get('published') === false)
            throw (0, campaignOffers_1.problem)('Die beworbene Seite wurde zurückgezogen.');
        await c.ref.firestore.runTransaction(tx => checkedAdItems(tx, c), { readOnly: true });
        return true;
    }
    catch (error) {
        if (!['failed-precondition', 'not-found', 'permission-denied'].includes(String(error.code)) ||
            !bookedChannels(c).length)
            throw error;
        return false;
    }
}
const withdrawal = { withdrawalPending: true, published: false, adBooking: 'attention' };
function freezeBooking(c) {
    // An activation that the provider hasn't acknowledged can surface after an
    // apparently successful stop. Keep checking those IDs for the booked window.
    const uncertain = bookedChannels(c).some(k => c.get(k + 'State') === 'submitting');
    return { ...withdrawal, ...(uncertain && { withdrawalWatchUntil: Math.max(c.get('end'), Date.now() + 30000) }) };
}
// The event handler can interrupt an active worker. Freeze the campaign first,
// then include every channel claimed up to that write, even on a stale read.
async function continueBooking(c, switchAd) {
    var _a;
    if (!['funded', 'submitted'].includes(c.get('status')))
        return false;
    if (((_a = c.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length) && !bookedChannels(c).length && !c.get('withdrawalPending'))
        return false;
    if (await approved(c))
        return true;
    if (!c.get('withdrawalPending'))
        await c.ref.firestore.runTransaction(async (tx) => {
            const latest = await tx.get(c.ref);
            if (['funded', 'submitted'].includes(latest.get('status')) && !latest.get('withdrawalPending'))
                tx.update(c.ref, freezeBooking(latest));
        });
    c = await c.ref.get();
    if (!c.get('withdrawalPending'))
        return false;
    await stopBooked(c, switchAd);
    await c.ref.update({ status: 'finished', published: false, withdrawalPending: del(), adBooking: 'attention',
        deliveryError: 'Ein gebuchtes Angebot ist nicht mehr verfügbar. Anzeigen gestoppt. Abrechnung prüfen.' });
    return false;
}
// Read the actual sources in the same transaction that authorizes the POST.
// A change while the provider was validating the creative invalidates the claim.
async function claimActivation(c, channel) {
    return c.ref.firestore.runTransaction(async (tx) => {
        var _a, _b;
        const current = await tx.get(c.ref);
        if (!((_a = current.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(c.updateTime)) || current.get('status') !== 'funded' || current.get('withdrawalPending') || ((_b = current.get('fundingHolds')) === null || _b === void 0 ? void 0 : _b.length) ||
            current.get('published') === false || current.get(channel + 'ActivatingUntil') > Date.now() || Date.now() >= current.get('end'))
            throw (0, campaignOffers_1.problem)('Anzeigenauftrag hat sich geändert.');
        await checkedAdItems(tx, current);
        // The provider request has a 15 second timeout. Keep a recovery margin.
        const until = Date.now() + 30000;
        tx.update(c.ref, { [channel + 'State']: 'submitting', [channel + 'ActivatingUntil']: until });
        return until;
    });
}
async function activateChannel(c, channel, switchAd) {
    let failure, accepted = false;
    try {
        await switchAd(c, channel, true);
        accepted = true;
    }
    catch (error) {
        failure = error;
    }
    const late = await c.ref.firestore.runTransaction(async (tx) => {
        var _a, _b;
        const current = await tx.get(c.ref);
        if (!current.exists || !((_a = current.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(c.createTime)) || current.get(channel) !== c.get(channel))
            return null;
        const ended = Date.now() >= current.get('end');
        if ((current.get('status') === 'finished' || current.get('withdrawalPending') || ended) && current.get(channel + 'State') === 'stopped') {
            // The stop may already have finished (even the final scheduled check).
            // Re-arm the durable watch before sending a corrective pause, including
            // after a transport failure that hid an accepted activation.
            tx.update(c.ref, { withdrawalWatchUntil: Math.max(current.get('end'), Date.now() + 30000) });
            return current;
        }
        const allowed = !ended && current.get('status') === 'funded' && !current.get('withdrawalPending') && !((_b = current.get('fundingHolds')) === null || _b === void 0 ? void 0 : _b.length) && current.get('published') !== false;
        if (accepted && allowed)
            tx.update(c.ref, { [channel + 'State']: 'submitted', [channel + 'Error']: null,
                [channel + 'ActivatingUntil']: del(), deliveryError: null });
        // A timeout is not proof of rejection. Leave the claim in place until the
        // provider confirms the transition or recovery can re-read the placement.
        else if (accepted && current.get(channel + 'ActivatingUntil'))
            tx.update(c.ref, { [channel + 'ActivatingUntil']: del() });
        return null;
    });
    if (late) {
        await switchAd(late, channel, false, true);
        return false;
    }
    // This includes a lost HTTP response after the platform accepted the POST.
    const latest = await c.ref.get();
    if (Date.now() >= latest.get('end')) {
        await finishWindow(latest, switchAd);
        return false;
    }
    if (!await continueBooking(latest, switchAd))
        return false;
    if (!accepted)
        throw failure;
    return true;
}
async function confirmSubmission(ref, automatic) {
    return ref.firestore.runTransaction(async (tx) => {
        var _a;
        const c = await tx.get(ref);
        if (c.get('status') !== 'funded' || c.get('withdrawalPending') || ((_a = c.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length) || c.get('published') === false ||
            !(0, adProvisionTypes_1.bookingChannels)(c).every(k => c.get(k + 'State') === 'submitted'))
            return false;
        tx.update(ref, { status: 'submitted', ...(automatic && { adBooking: 'scheduled', deliveryError: null, updatedAt: (0, campaignOffers_1.stamp)() }) });
        return true;
    });
}
// Event handlers must never enter a path capable of activating an ad or wait
// for the scheduled worker's lease. A failed stop is retried by Firestore.
async function stopIfWithdrawn(c, switchAd) {
    if (!c.exists || !c.get('paid') || !['funded', 'submitted'].includes(c.get('status')) ||
        c.get('adBooking') === 'test' || !bookedChannels(c).length)
        return;
    const job = c.get('adMode') === 'automatic' ? (0, exports.adJobs)().doc(c.id) : null;
    if (job && (await job.get()).get('testOnly'))
        return;
    if (!await continueBooking(c, switchAd) && job) {
        // Wake the existing worker for rendition cleanup only.
        await job.firestore.runTransaction(async (tx) => {
            const state = await tx.get(job);
            if (state.exists && !(state.get('leaseUntil') > Date.now()))
                tx.update(job, { nextAttemptAt: Date.now() });
        });
    }
}
// Native schedules otherwise sleep until launch or the end of the campaign.
// Wake only withdrawn bookings, without bypassing a running provider job.
async function reviewAutomaticBooking(c, switchAd) {
    if (c.get('adBooking') === 'test' || !bookedChannels(c).length || await approved(c))
        return;
    const job = (0, exports.adJobs)().doc(c.id);
    const wake = await c.ref.firestore.runTransaction(async (tx) => {
        const [latest, lock] = await tx.getAll(c.ref, job);
        if (latest.get('adMode') !== 'automatic' || !['funded', 'submitted'].includes(latest.get('status')) ||
            latest.get('adBooking') === 'test' || lock.get('testOnly'))
            return 'skip';
        if (!latest.get('withdrawalPending'))
            tx.update(c.ref, freezeBooking(latest));
        if (lock.get('leaseUntil') > Date.now())
            return 'stop';
        tx.set(job, { nextAttemptAt: Date.now() }, { merge: true });
        return 'wake';
    });
    if (wake === 'wake')
        await runAdJob(job, switchAd);
    if (wake === 'stop')
        await continueBooking(await c.ref.get(), switchAd);
}
async function finishWindow(c, switchAd) {
    // A scheduler snapshot can predate an activation claim made just before the
    // deadline. Decide "never submitted" in the same transaction that expires
    // the booking. Otherwise an active placement could be refunded and forgotten.
    const closing = await c.ref.firestore.runTransaction(async (tx) => {
        var _a;
        const latest = await tx.get(c.ref);
        if (!((_a = latest.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(c.createTime)) || !['funded', 'submitted'].includes(latest.get('status')) ||
            Date.now() < latest.get('end') || latest.get('adMode') !== c.get('adMode'))
            return null;
        const booked = bookedChannels(latest);
        // At normal expiry we may never get another activation callback. Persist
        // the final check before the first pause can overwrite "submitting".
        if (booked.some(k => latest.get(k + 'State') === 'submitting')) {
            tx.update(c.ref, { withdrawalWatchUntil: Math.max(latest.get('withdrawalWatchUntil') || 0, Date.now() + 30000) });
        }
        if (booked.length || latest.get('withdrawalPending'))
            return latest;
        tx.update(c.ref, { status: 'expired', published: false, adBooking: 'attention',
            deliveryError: 'Ohne bestätigte Anzeigenbuchung abgelaufen. Die Erstattung wird abgeglichen.' });
        return 'refund';
    });
    if (!closing)
        return;
    if (closing === 'refund') {
        await (0, campaignPayments_1.expireOffer)(c.ref);
        return;
    }
    if (closing.get('withdrawalPending')) {
        await continueBooking(closing, switchAd);
        return;
    }
    await stopBooked(closing, switchAd);
    await c.ref.firestore.runTransaction(async (tx) => {
        var _a;
        const latest = await tx.get(c.ref);
        if (!((_a = latest.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(c.createTime)) || !['funded', 'submitted'].includes(latest.get('status')) ||
            latest.get('withdrawalPending') || !bookedChannels(latest).every(k => latest.get(k + 'State') === 'stopped'))
            return;
        const partial = latest.get('status') !== 'submitted';
        tx.update(c.ref, { status: 'finished', published: false, adBooking: partial ? 'attention' : 'finished',
            deliveryError: partial ? 'Teilweise oder unbestätigte Schaltung. Plattformabrechnungen prüfen.' : null });
    });
}
async function processJob(job, lease, switchAd) {
    var _a;
    const ref = (0, campaignOffers_1.campaigns)().doc(job.id);
    let c = await ref.get();
    if (!c.exists || c.get('adMode') !== 'automatic')
        return null;
    if (c.get('status') === 'expired') {
        if (process.env.FUNCTIONS_EMULATOR !== 'true')
            await (0, campaignPayments_1.expireOffer)(ref);
        return null;
    }
    if (!['funded', 'submitted'].includes(c.get('status')))
        return null;
    const end = c.get('end');
    const jobState = await job.get();
    const testOnly = c.get('adBooking') === 'test' || jobState.get('testOnly') === true || process.env.FUNCTIONS_EMULATOR === 'true';
    if (testOnly && Date.now() >= end) {
        await ref.update({ status: 'finished', published: false, adBooking: 'test' });
        return null;
    }
    if (c.get('adBooking') === 'test' && jobState.get('clips'))
        return end;
    if (!testOnly && c.get('withdrawalPending')) {
        await continueBooking(c, switchAd);
        return null;
    }
    if (Date.now() >= end) {
        await finishWindow(c, switchAd);
        return null;
    }
    if (((_a = c.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length) && !bookedChannels(c).length)
        return Math.min(Date.now() + minutes(5), end);
    if (!testOnly && bookedChannels(c).length && !await continueBooking(c, switchAd))
        return null;
    if (c.get('status') === 'submitted') {
        return Date.now() < c.get('start') ? c.get('start') : end;
    }
    const live = await verifyFunding(c);
    if (!live || testOnly) {
        await job.update({ testOnly: true });
        if (!jobState.get('clips'))
            await prepareClips(c, job, lease);
        await ref.update({ adBooking: 'test', deliveryError: null });
        return end;
    }
    if (!(0, adProvisionTypes_1.bookingChannels)(c).every(ch => c.get(ch) && c.get('creativeVersions.' + ch))) {
        await supply(c, job, lease, await prepareClips(c, job, lease));
        c = await ref.get();
    }
    for (const channel of (0, adProvisionTypes_1.bookingChannels)(c)) {
        c = await ref.get();
        if (Date.now() >= end)
            throw (0, campaignOffers_1.problem)('Die Kampagnenlaufzeit ist beendet.');
        if (c.get(channel + 'State') === 'submitted')
            continue;
        if (!await continueBooking(c, switchAd))
            return null;
        if (!await activateChannel(c, channel, switchAd))
            return null;
    }
    if (!await confirmSubmission(ref, true))
        return Date.now();
    return Date.now() < c.get('start') ? c.get('start') : end;
}
async function runAdJob(job, switchAd) {
    const lease = (0, node_crypto_1.randomUUID)(), now = Date.now(), leaseUntil = now + minutes(12);
    const attempt = await job.firestore.runTransaction(async (tx) => {
        const prior = await tx.get(job);
        if (!prior.exists || prior.get('nextAttemptAt') == null || prior.get('nextAttemptAt') > now || prior.get('leaseUntil') > now)
            return 0;
        const next = Number(prior.get('attempt') || 0) + 1;
        tx.update(job, { lease, leaseUntil, nextAttemptAt: leaseUntil, attempt: next });
        return next;
    });
    if (!attempt)
        return;
    let next, failure = null;
    try {
        next = await processJob(job, lease, switchAd);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : '';
        // Native encoders, HTTP libraries and storage errors can include sensitive paths.
        failure = error instanceof adProvisionTypes_1.RejectedAdWrite || /^(Meta[: ]|TikTok[: ])/i.test(message) || ('code' in Object(error) && error.code === 'failed-precondition')
            ? message.slice(0, 350) : 'Die Anzeigenbuchung ist noch offen. hauau gleicht sie erneut ab.';
        next = Date.now() + minutes(Math.min(30, 2 ** Math.min(attempt, 5)));
    }
    if (!failure && next === null && (await job.get()).get('renditionsStored')) {
        try {
            await (0, campaignAdMedia_1.releaseAdAssets)(job.id);
            await job.update({ renditionsStored: del(), clips: del() });
        }
        catch (_a) {
            // Media cleanup must not change an already accepted advertising booking.
            next = Math.min(next !== null && next !== void 0 ? next : Infinity, Date.now() + minutes(30));
        }
    }
    await job.firestore.runTransaction(async (tx) => {
        var _a;
        const current = await tx.get(job);
        if (current.get('lease') !== lease)
            return;
        const campaign = (0, campaignOffers_1.campaigns)().doc(job.id);
        const latest = await tx.get(campaign);
        const withdrawn = latest.get('withdrawalPending') || next !== null && latest.get('status') === 'finished' && current.get('renditionsStored');
        if (!withdrawn && latest.get('status') === 'funded' && ((_a = latest.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length) && latest.get('end') > Date.now())
            next = Math.min(Date.now() + minutes(5), latest.get('end'));
        if (failure && latest.get('status') !== 'finished')
            tx.update(campaign, { adBooking: 'attention', deliveryError: failure });
        tx.update(job, { nextAttemptAt: withdrawn ? Date.now() : next !== null && next !== void 0 ? next : del(), lease: del(), leaseUntil: del(), checkedAt: (0, campaignOffers_1.stamp)() });
    });
}
//# sourceMappingURL=campaignAdBooking.js.map