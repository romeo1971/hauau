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
    var _a;
    const items = c.get('items'), confirmed = c.get('confirmed');
    if (c.get('paid') !== true || !Array.isArray(items) || items.length !== c.get('seatLimit') ||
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
            if (((_a = session.metadata) === null || _a === void 0 ? void 0 : _a.orderId) !== o.id || session.payment_status !== 'paid' || session.payment_intent !== o.get('intent'))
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
        const [lock, latest] = await tx.getAll(job, c.ref);
        requireLease(lock, lease);
        const lineup = latest.get('items');
        if (latest.get('status') !== 'funded' || latest.get('signature') !== c.get('signature') || Date.now() >= latest.get('end') ||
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
            const binding = c.ref.firestore.doc('campaignProviderBindings/' + provider + '_' + id);
            const [lock, latest, prior] = await tx.getAll(job, c.ref, binding);
            requireLease(lock, lease);
            if (latest.get('status') !== 'funded' || (latest.get(channel) && latest.get(channel) !== id) || (prior.exists && (prior.get('campaignId') !== c.id || (placement && prior.get('placement') !== placement))))
                throw (0, campaignOffers_1.problem)('Diese Anzeigen gehören zu einer anderen Buchung.');
            tx.set(binding, { campaignId: c.id, ...(placement && { placement }) });
            tx.update(c.ref, { [channel]: id, ['creativeVersions.' + channel]: version, [channel + 'Error']: null });
        });
    }));
    for (const result of prepared)
        if (result.status === 'rejected')
            throw result.reason;
}
async function finishWindow(c, switchAd) {
    let activated = 0;
    for (const channel of (0, adProvisionTypes_1.bookingChannels)(c)) {
        if (!c.get(channel + 'State'))
            continue;
        // A lost acknowledgement can conceal spend. Keep its payment for review.
        activated++;
        if (c.get(channel + 'State') !== 'stopped') {
            await switchAd(c, channel, false);
            await c.ref.update({ [channel + 'State']: 'stopped' });
        }
    }
    if (!activated) {
        await c.ref.update({ status: 'expired', published: false, adBooking: 'attention', deliveryError: 'Ohne bestätigte Anzeigenbuchung abgelaufen. Die Erstattung wird abgeglichen.' });
        await (0, campaignPayments_1.expireOffer)(c.ref);
    }
    else {
        const partial = c.get('status') !== 'submitted';
        await c.ref.update({ status: 'finished', published: false, adBooking: partial ? 'attention' : 'finished',
            deliveryError: partial ? 'Teilweise oder unbestätigte Schaltung. Plattformabrechnungen prüfen.' : null });
    }
}
async function processJob(job, lease, switchAd) {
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
    if (Date.now() >= end) {
        await finishWindow(c, switchAd);
        return null;
    }
    if (c.get('status') === 'submitted') {
        if (Date.now() < c.get('start'))
            return c.get('start');
        // Native scheduling was accepted before launch. Check that a medium or
        // seller has not been withdrawn in the intervening days.
        try {
            await ref.firestore.runTransaction(tx => checkedAdItems(tx, c), { readOnly: true });
        }
        catch (error) {
            if (!['failed-precondition', 'not-found', 'permission-denied'].includes(String(error.code)))
                throw error;
            for (const channel of (0, adProvisionTypes_1.bookingChannels)(c)) {
                await switchAd(c, channel, false);
                await ref.update({ [channel + 'State']: 'stopped' });
            }
            await ref.update({ status: 'finished', published: false, adBooking: 'attention',
                deliveryError: 'Ein gebuchtes Angebot ist zum Start nicht mehr verfügbar. Anzeigen gestoppt. Abrechnung prüfen.' });
            return null;
        }
        return end;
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
    await ref.firestore.runTransaction(tx => checkedAdItems(tx, c), { readOnly: true });
    for (const channel of (0, adProvisionTypes_1.bookingChannels)(c)) {
        c = await ref.get();
        if (Date.now() >= end)
            throw (0, campaignOffers_1.problem)('Die Kampagnenlaufzeit ist beendet.');
        if (c.get(channel + 'State') === 'submitted')
            continue;
        await switchAd(c, channel, true);
        await ref.update({ [channel + 'State']: 'submitted', [channel + 'Error']: null });
    }
    await ref.update({ status: 'submitted', adBooking: 'scheduled', deliveryError: null, updatedAt: (0, campaignOffers_1.stamp)() });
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
        const current = await tx.get(job);
        if (current.get('lease') !== lease)
            return;
        if (failure)
            tx.update((0, campaignOffers_1.campaigns)().doc(job.id), { adBooking: 'attention', deliveryError: failure });
        tx.update(job, { nextAttemptAt: next !== null && next !== void 0 ? next : del(), lease: del(), leaseUntil: del(), checkedAt: (0, campaignOffers_1.stamp)() });
    });
}
//# sourceMappingURL=campaignAdBooking.js.map