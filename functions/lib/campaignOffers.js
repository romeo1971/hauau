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
exports.sourceVersion = exports.problem = exports.stamp = exports.campaigns = void 0;
exports.campaignRef = campaignRef;
exports.design = design;
exports.createOffer = createOffer;
exports.inviteMore = inviteMore;
exports.currentItems = currentItems;
exports.isEditorialCampaign = isEditorialCampaign;
exports.isLandingLive = isLandingLive;
exports.mayPreview = mayPreview;
exports.campaignAccess = campaignAccess;
exports.accessibleCampaign = accessibleCampaign;
exports.summary = summary;
exports.ownerInvitation = ownerInvitation;
exports.consent = consent;
const admin = __importStar(require("firebase-admin"));
const mediaTimeline_1 = require("./mediaTimeline");
const sellerDisclosure_1 = require("./sellerDisclosure");
const avatarPublication_1 = require("./avatarPublication");
const https_1 = require("firebase-functions/v2/https");
const campaignCatalog_1 = require("./campaignCatalog");
const campaignPrices_1 = require("./campaignPrices");
const mediaPricing_1 = require("./mediaPricing");
const campaignApplications_1 = require("./campaignApplications");
const campaignSeats_1 = require("./campaignSeats");
const adConnections_1 = require("./adConnections");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const campaigns = () => admin.firestore().collection('ownerCampaigns');
exports.campaigns = campaigns;
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
exports.stamp = stamp;
const problem = (message) => new https_1.HttpsError('failed-precondition', message);
exports.problem = problem;
function campaignRef(id) {
    if (!(0, mediaPricing_1.validMediaId)(id) || !/^[\w-]{1,100}$/.test(id))
        throw new https_1.HttpsError('invalid-argument', 'Invalid campaign.');
    return (0, exports.campaigns)().doc(id);
}
function landingLook(input, creator) {
    var _a;
    if (input == null)
        return undefined;
    const invalid = () => new https_1.HttpsError('invalid-argument', 'Ungültige Gestaltung der Landingpage.');
    if (typeof input !== 'object' || Array.isArray(input) || (input.master != null && input.master !== 'showcase-v1'))
        throw invalid();
    const scene = (_a = input.scene) !== null && _a !== void 0 ? _a : 'coast';
    if (!['coast', 'forest', 'city', 'blossoms', 'countryside', 'studio', 'pop'].includes(scene))
        throw invalid();
    function headline(value) {
        if (typeof value !== 'string' || value.length > 120)
            throw invalid();
        return value.trim();
    }
    function raster(value) {
        if (typeof value !== 'string' || value.length > 180000 || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))
            throw invalid();
        const data = Buffer.from(value.slice(23), 'base64');
        if (data.length < 20 || data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP' || data.readUInt32LE(4) + 8 !== data.length)
            throw invalid();
        return value;
    }
    const colors = input.colors;
    if (colors !== undefined && (!Array.isArray(colors) || colors.length !== 6 || colors.some(c => typeof c !== 'string' || !/^#[a-f0-9]{6}$/i.test(c))))
        throw invalid();
    function textPalette(palette) {
        if (!palette || typeof palette !== 'object' || Array.isArray(palette))
            throw invalid();
        const result = {};
        const roles = ['lead', 'accent', 'subline'];
        if (creator)
            roles.push('accentEnd');
        for (const [key, value] of Object.entries(palette)) {
            if (creator && ['leadLightness', 'accentLightness', 'sublineLightness'].includes(key)) {
                if (typeof value !== 'number' || !Number.isInteger(value) || Math.abs(value) > 100)
                    throw invalid();
                result[key] = value;
                continue;
            }
            if (!roles.includes(key) || typeof value !== 'string' || !/^#[a-f0-9]{6}$/i.test(value))
                throw invalid();
            result[key] = value.toLowerCase();
        }
        if (result.accentEnd !== undefined && result.accent === undefined)
            throw invalid();
        return result;
    }
    const textColors = input.textColors === undefined ? {} : textPalette(input.textColors);
    return { master: 'showcase-v1', scene, ...(colors && { colors }), ...(input.lead !== undefined && { lead: headline(input.lead) }),
        ...(Object.keys(textColors).length && { textColors }),
        // Missing inherits portrait colors. An explicit {} restores the default landscape gradient.
        ...(creator && input.landscapeTextColors !== undefined && { landscapeTextColors: textPalette(input.landscapeTextColors) }),
        ...(input.accentText !== undefined && { accentText: headline(input.accentText) }), ...(input.artist && { artist: raster(input.artist) }),
        ...(input.background && { background: raster(input.background) }),
        ...(creator && input.landscapeBackground !== undefined && { landscapeBackground: raster(input.landscapeBackground) }) };
}
function design(input, pageKind) {
    const title = (0, campaignCatalog_1.clean)(input === null || input === void 0 ? void 0 : input.title), description = (0, campaignCatalog_1.clean)(input === null || input === void 0 ? void 0 : input.description, 1600);
    const color = (0, campaignCatalog_1.clean)(input === null || input === void 0 ? void 0 : input.color, 7), layout = input === null || input === void 0 ? void 0 : input.layout;
    if (!title || !/^#[0-9a-f]{6}$/i.test(color) || !['grid', 'editorial'].includes(layout))
        throw new https_1.HttpsError('invalid-argument', 'Invalid landing page.');
    const preset = input === null || input === void 0 ? void 0 : input.preset;
    const theme = typeof preset === 'string' && /^thema1~(sleeve|poster|notes|neon)~[a-f0-9]{8}(?:~[\p{L}\p{N}][\p{L}\p{N} -]{0,31}){1,8}$/u.test(preset);
    const genrePreset = typeof preset === 'string' && /^([a-z]+)-(sleeve|poster|notes)$/.exec(preset);
    if (preset != null && !theme && !(genrePreset && campaignSeats_1.campaignGenres.includes(genrePreset[1])))
        throw new https_1.HttpsError('invalid-argument', 'Unbekannte Landingpage-Vorlage.');
    const look = landingLook(input === null || input === void 0 ? void 0 : input.look, pageKind === 'creator');
    return { title, description, color, layout, ...(look && { look }), ...(preset && { preset }) };
}
var campaignSeats_2 = require("./campaignSeats");
Object.defineProperty(exports, "sourceVersion", { enumerable: true, get: function () { return campaignSeats_2.sourceVersion; } });
async function createOffer(uid, data, creativeVersions) {
    const ref = campaignRef(data.id), page = design(data.design), db = ref.firestore;
    const round = data.seatLimit !== undefined, limit = round ? (0, campaignSeats_1.capacity)(data.seatLimit) : 4;
    const preset = round ? (0, campaignSeats_1.randomPreset)(data.genre) : null;
    const separate = data.action === 'createWithPlatformBudgets';
    const positioned = separate || data.action === 'createWithPlacements';
    if (positioned && !round)
        throw (0, exports.problem)('Anzahl der Plätze fehlt.');
    if (!Array.isArray(data.items) || data.items.length < 1 || data.items.length > (positioned ? 10 + limit - 1 : round ? 10 : 4))
        throw (0, exports.problem)('Kandidatenauswahl prüfen.');
    const paid = data.paid === true;
    if (paid && (!round || data.meta || data.tiktok) && (!(creativeVersions === null || creativeVersions === void 0 ? void 0 : creativeVersions.meta) || !creativeVersions.tiktok))
        throw (0, exports.problem)('Verify advertisements before inviting owners.');
    if (separate && (!paid || !round || data.meta || data.tiktok || data.metaBudget != null))
        throw (0, exports.problem)('Separate Kanalbudgets benötigen eine automatische Werbebuchung.');
    const split = separate ? { facebookBudget: data.facebookBudget, instagramBudget: data.instagramBudget, tiktokBudget: data.tiktokBudget } : null;
    if (split && (!Object.values(split).every(n => Number.isSafeInteger(n) && n >= 0) || split.tiktokBudget === 0 || split.facebookBudget + split.instagramBudget === 0))
        throw (0, exports.problem)('Bitte die Budgets aller drei Kanäle prüfen.');
    const deadline = Number(data.deadline), start = Number(data.start), end = Number(data.end);
    if (![deadline, start, end].every(Number.isSafeInteger) || start < deadline || end <= start)
        throw (0, exports.problem)('Check the invitation deadline and campaign dates.');
    return db.runTransaction(async (tx) => {
        var _a, _b;
        const existing = await tx.get(ref);
        const signature = (0, mediaPricing_1.mediaKey)([JSON.stringify({ page, items: data.items, paid, start, end, deadline, meta: data.meta, tiktok: data.tiktok, metaBudget: data.metaBudget, ...split, creative: data.creative, feeDiscount: data.feeDiscount, ...(round && { limit, genre: data.genre }), ...(positioned && { positioned: true }) })]);
        if (existing.exists) {
            if (existing.get('creator') !== uid || existing.get('signature') !== signature)
                throw (0, exports.problem)('Campaign already exists.');
            return { id: ref.id };
        }
        if (deadline <= Date.now())
            throw (0, exports.problem)('Die Einladungsfrist ist abgelaufen.');
        let adConnections;
        if (round && paid && !creativeVersions) {
            const [meta, tiktok] = await Promise.all([(0, adConnections_1.getAutomaticRevision)('meta'), (0, adConnections_1.getAutomaticRevision)('tiktok')]);
            adConnections = { meta, tiktok };
        }
        if (round && paid && start - deadline < campaignSeats_1.reservationDay)
            throw (0, exports.problem)('Zwischen Zusagefrist und Start müssen mindestens 24 Stunden für die Zahlung liegen.');
        const offers = await Promise.all(data.items.map((item) => (0, mediaPricing_1.readMediaOffer)(tx, item)));
        if (new Set(offers.map(o => o.key)).size !== offers.length)
            throw (0, exports.problem)('Duplicate media.');
        const owners = [...new Set(offers.map(o => o.sellerId))];
        if (owners.length > 10)
            throw (0, exports.problem)('Bis zu zehn Owner pro Kampagne.');
        if (offers.some(o => o.avatar.get('deleting')) || (await (0, stripeAccountOwner_1.activeAccountOwners)(db, owners, tx)).size !== owners.length)
            throw (0, exports.problem)('Owner nicht mehr verfügbar.');
        if (round && !positioned && owners.length !== offers.length)
            throw (0, exports.problem)('Pro Owner ist ein Medium möglich.');
        if (!round && paid && owners.length !== 4)
            throw (0, exports.problem)('Four different owners are required.');
        const tariff = await (0, campaignPrices_1.prices)(tx);
        if (paid && data.priceRevision !== tariff.revision)
            throw (0, exports.problem)('Prices changed. Reload the offer before inviting owners.');
        const discount = data.feeDiscount == null ? tariff.values.feeDiscount : Number(data.feeDiscount);
        if (!Number.isInteger(discount) || discount < 0 || discount > 100)
            throw (0, exports.problem)('Invalid discount.');
        const budget = paid ? tariff.values.ownerBudget : 0, fee = paid ? (0, campaignPrices_1.discountCents)(tariff.values.ownerFee, discount) : 0;
        const meta = (0, campaignCatalog_1.clean)(data.meta), tiktok = (0, campaignCatalog_1.clean)(data.tiktok), metaBudget = split ? split.facebookBudget + split.instagramBudget : Number((_a = data.metaBudget) !== null && _a !== void 0 ? _a : 0);
        if (split && metaBudget + split.tiktokBudget !== budget * limit)
            throw (0, exports.problem)('Die Kanalbudgets müssen zusammen das Werbebudget ergeben.');
        const creative = (0, campaignCatalog_1.clean)(data.creative, 2000);
        if (paid && ((!round || meta || tiktok) && (!/^\d+$/.test(meta) || !/^\d+$/.test(tiktok)) || (!round || creative) && !/^https:\/\//.test(creative) ||
            !Number.isInteger(metaBudget) || metaBudget <= 0 || metaBudget >= budget * limit))
            throw (0, exports.problem)('Anzeigenvorschau, pausierte Anzeigen und Budgetaufteilung prüfen.');
        const items = offers.map((o, index) => {
            var _a;
            return ({ ...(positioned && { positions: data.items[index].positions }), avatarId: o.avatarId, mediaId: o.mediaId, mediaType: o.mediaType, documentId: o.documentId,
                name: o.mediaName, owner: (0, campaignCatalog_1.clean)(o.avatar.get('name')) || (0, campaignCatalog_1.clean)([o.avatar.get('firstName'), o.avatar.get('lastName')].filter(Boolean).join(' ')) || (0, campaignCatalog_1.clean)(o.avatar.get('nickname')) || o.avatarId,
                ownerId: o.sellerId, version: (0, campaignSeats_1.sourceVersion)(o), ...(round && { picture: (0, campaignCatalog_1.clean)(o.avatar.get('avatarImageUrl'), 3000) || (0, campaignCatalog_1.clean)((_a = o.avatar.get('imageUrls')) === null || _a === void 0 ? void 0 : _a[0], 3000), tags: o.tags.filter((t) => typeof t === 'string').slice(0, 20) }) });
        });
        if (positioned) {
            (0, campaignSeats_1.validatePositions)(items, limit);
            if (items.some((item, index) => {
                const selected = data.items[index];
                return selected.expectedOwnerId !== item.ownerId || (selected.expectedVersion != null && selected.expectedVersion !== item.version);
            }))
                throw (0, exports.problem)('Owner oder Medium hat sich geändert. Bitte die betroffenen Plätze erneut belegen.');
        }
        if (round) {
            const applications = await (0, campaignApplications_1.openApplications)(tx, offers, data.genre, data.items);
            const releases = [];
            for (const [n, item] of data.items.entries()) {
                if (!item.poolId)
                    continue;
                if (!(0, mediaPricing_1.validMediaId)(item.poolId))
                    throw (0, exports.problem)('Ungültiger Poolkandidat.');
                const row = await tx.get((0, campaignSeats_1.poolCollection)().doc(item.poolId));
                if (row.get('availableGenre') !== data.genre || row.get('item.version') !== items[n].version)
                    throw (0, exports.problem)('Poolauswahl inzwischen verwendet oder Medium geändert.');
                releases.push(row.ref);
            }
            (0, campaignApplications_1.inviteApplicants)(tx, applications, ref.id);
            for (const o of offers)
                tx.set(db.collection('campaignBookmarks').doc(uid).collection('media').doc(o.key), { available: false, usedBy: ref.id }, { merge: true });
            for (const row of releases)
                tx.update(row, { availableGenre: admin.firestore.FieldValue.delete(), usedBy: ref.id });
        }
        if (paid && creativeVersions)
            for (const [provider, id] of Object.entries({ meta, tiktok })) {
                tx.create(db.collection('campaignProviderBindings').doc(provider + '_' + id), { campaignId: ref.id });
            }
        for (const owner of owners) {
            // A prior withdrawal may have left a content-free inbox signal here.
            tx.set(db.collection('users').doc(owner).collection('campaignInvitations').doc(ref.id), {
                title: positioned ? page.title : round ? 'Hi ' + items.find(i => i.ownerId === owner).owner + ' – möchtest du einen Kampagnenplatz?' : page.title,
                media: (0, campaignSeats_1.invitationMedia)(items.filter(i => i.ownerId === owner)), deadline, createdAt: (0, exports.stamp)(),
            });
        }
        tx.create(ref, { creator: uid, signature, page, items: round ? [] : items, owners, paid, deadline, start, end, creative, ...(creativeVersions && { creativeVersions }),
            ...(adConnections && { adMode: 'automatic', adConnections, adBooking: 'waiting' }),
            ownerBudget: budget, ownerFee: fee, feeDiscount: discount, net: fee + budget, meta, tiktok, metaBudget, tiktokBudget: budget * limit - metaBudget, ...split,
            ...(positioned && { positioned: true }), ...(round && { seatLimit: limit, seats: owners.map(campaignSeats_1.initialSeat), candidates: items, genre: data.genre, finalPreset: ((_b = page.preset) === null || _b === void 0 ? void 0 : _b.startsWith('thema1~')) ? page.preset : preset, nextSeatAt: start }),
            status: round ? 'recruiting' : 'invited', confirmed: [], createdAt: (0, exports.stamp)(), priceRevision: tariff.revision });
        return { id: ref.id };
    });
}
async function inviteMore(uid, data) {
    const ref = campaignRef(data.id);
    if (!Array.isArray(data.items) || !data.items.length || data.items.length > 10)
        throw (0, exports.problem)('Ein bis zehn Kandidaten auswählen.');
    return ref.firestore.runTransaction(async (tx) => {
        const c = await tx.get(ref);
        if (!isEditorialCampaign(c) || !(0, campaignSeats_1.isRound)(c) || c.get('status') !== 'recruiting' || Date.now() >= c.get('deadline'))
            throw (0, exports.problem)('Einladungsrunde geschlossen.');
        const previous = (0, campaignSeats_1.candidatesOf)(c), seats = (0, campaignSeats_1.seatsOf)(c);
        const offers = await Promise.all(data.items.map((i) => (0, mediaPricing_1.readMediaOffer)(tx, i)));
        if (new Set(offers.map(o => o.sellerId)).size !== offers.length)
            throw (0, exports.problem)('Pro Owner ein Medium auswählen.');
        const additions = offers.filter(o => {
            const prior = previous.filter(p => p.ownerId === o.sellerId);
            if (prior.length && !prior.some(p => p.version === (0, campaignSeats_1.sourceVersion)(o)))
                throw (0, exports.problem)('Dieser Owner wurde mit einem anderen Medium eingeladen.');
            return !prior.length;
        });
        const applications = await (0, campaignApplications_1.openApplications)(tx, additions, c.get('genre'), additions.map(o => data.items[offers.indexOf(o)]));
        if (seats.length + additions.length > 10)
            throw (0, exports.problem)('Pro Kampagne sind bis zu zehn Kandidaten möglich.');
        const candidates = additions.map(campaignApplications_1.requestItem);
        if (additions.some(o => o.avatar.get('deleting')) ||
            (await (0, stripeAccountOwner_1.activeAccountOwners)(ref.firestore, candidates.map(item => item.ownerId), tx)).size !== candidates.length)
            throw (0, exports.problem)('Owner nicht mehr verfügbar.');
        (0, campaignApplications_1.inviteApplicants)(tx, applications, ref.id);
        for (const item of candidates) {
            tx.set(ref.firestore.doc('users/' + item.ownerId + '/campaignInvitations/' + ref.id), { title: 'Hi ' + item.owner + ' – möchtest du einen Kampagnenplatz?', media: [item.name], deadline: c.get('deadline'), createdAt: (0, exports.stamp)() });
            tx.set(ref.firestore.collection('campaignBookmarks').doc(uid).collection('media').doc((0, mediaPricing_1.mediaKey)([item.avatarId, item.mediaType, item.documentId])), { available: false, usedBy: ref.id }, { merge: true });
        }
        if (candidates.length)
            tx.update(ref, { candidates: previous.concat(candidates), owners: [...c.get('owners'), ...candidates.map(i => i.ownerId)], seats: [...seats, ...candidates.map(i => (0, campaignSeats_1.initialSeat)(i.ownerId))] });
        return { added: candidates.length };
    });
}
async function currentItems(tx, c, publicRelease = true, items = c.get('items'), checkSeller = false, displayPublished = false, publicLicenses) {
    const offers = await Promise.all(items.map(i => (0, mediaPricing_1.readMediaOffer)(tx, i, displayPublished ? 'published' : 'offer')));
    const available = offers.filter(o => (0, mediaPricing_1.currentMediaCurrency)(o.currency));
    if (offers.some((o, i) => (0, mediaPricing_1.currentMediaCurrency)(o.currency) && ((0, campaignSeats_1.sourceVersion)(o) !== items[i].version || o.avatar.get('deleting'))))
        throw (0, exports.problem)('Selected media changed.');
    if (publicRelease && available.some(o => !(0, avatarPublication_1.isLiveAvatar)(o.avatar)))
        throw (0, exports.problem)('Die ausgewählten Avatare müssen live sein.');
    if (publicRelease) {
        const rights = await Promise.all(available.map(o => (0, mediaMusicLicense_1.publicMusicOffer)(tx, o)));
        if (publicLicenses)
            available.forEach((offer, i) => publicLicenses.set(offer.key, rights[i]));
        else if (rights.some(r => !r))
            throw (0, exports.problem)('Die Musikrechte eines ausgewählten Angebots sind noch nicht für die Veröffentlichung geklärt.');
    }
    if (checkSeller) {
        for (const offer of offers.filter(o => o.cents > 0)) {
            const profile = (await tx.get(c.ref.firestore.doc('users/' + offer.sellerId))).data();
            (0, mediaTimeline_1.requireReadySeller)(profile, offer);
            if (!(0, sellerDisclosure_1.publicSeller)(profile === null || profile === void 0 ? void 0 : profile.sellerDisclosure))
                throw (0, exports.problem)('Für den Sofortkauf müssen die Verkäuferangaben vollständig sein.');
        }
    }
    return offers;
}
function isEditorialCampaign(c) {
    return c.exists && !c.get('creatorLandingId') && c.get('pageKind') !== 'creator';
}
function isLandingLive(c, now = Date.now()) {
    var _a;
    if (!c.exists || c.get('published') !== true || c.get('creatorLandingId') || ((_a = c.get('fundingHolds')) === null || _a === void 0 ? void 0 : _a.length))
        return false;
    if (c.get('pageKind') === 'creator') {
        const items = c.get('items');
        return c.get('status') === 'creatorPublished' && Array.isArray(items) && items.length >= 1 && items.length <= 4 &&
            items.every(i => i.ownerId === c.get('creator') && i.avatarId === c.get('avatarId'));
    }
    const start = c.get('start'), end = c.get('end');
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || now < start || now >= end)
        return false;
    const owners = c.get('owners'), confirmed = c.get('confirmed');
    return (c.get('paid') ? ['funded', 'submitted'] : ['published']).includes(c.get('status')) &&
        ((0, campaignSeats_1.isRound)(c) ? c.get('items').length === c.get('seatLimit') && (c.get('positioned') || confirmed.length === c.get('seatLimit')) && c.get('items').every((i) => confirmed.includes(i.ownerId)) :
            (!c.get('paid') || owners.length === 4) && owners.every(id => confirmed.includes(id)));
}
function mayPreview(c, uid, now = Date.now()) {
    if (!isEditorialCampaign(c))
        return false;
    if (uid && c.exists && (0, campaignSeats_1.isRound)(c) && c.get('status') === 'recruiting')
        return c.get('owners').includes(uid) && now < c.get('start');
    return !!uid && c.exists && ((0, campaignSeats_1.isRound)(c) ? c.get('confirmed') : c.get('owners')).includes(uid) &&
        ((c.get('status') === 'invited' && now < c.get('deadline')) ||
            (['funded', 'published', 'submitted'].includes(c.get('status')) && now < c.get('start')));
}
async function campaignAccess(tx, campaignId, offer, previewUid, position) {
    return !!await accessibleCampaign(tx, campaignId, offer, previewUid, position);
}
async function accessibleCampaign(tx, campaignId, offer, previewUid, position) {
    var _a;
    if (!campaignId || offer.avatar.get('deleting'))
        return null;
    const c = await tx.get(campaignRef(campaignId));
    if (!c.exists || !(mayPreview(c, previewUid) || (isLandingLive(c) && (0, avatarPublication_1.isLiveAvatar)(offer.avatar))))
        return null;
    const lineup = (0, campaignSeats_1.isRound)(c) && c.get('status') === 'recruiting' ? (0, campaignSeats_1.candidatesOf)(c).filter(i => i.ownerId === previewUid) : c.get('items');
    const version = (0, campaignSeats_1.sourceVersion)(offer);
    const found = position === undefined ? lineup.some((i) => i.version === version) :
        Number.isInteger(position) && position >= 1 && position <= 4 && ((_a = lineup[position - 1]) === null || _a === void 0 ? void 0 : _a.version) === version;
    return found ? c : null;
}
function summary(c) {
    var _a;
    const x = c.data();
    const covered = (uid) => { var _a; return !((_a = x.fundingHolds) === null || _a === void 0 ? void 0 : _a.includes((0, mediaPricing_1.mediaKey)(['owner', c.id, uid]))); };
    const confirmed = x.positioned ? (0, campaignSeats_1.seatsOf)(c).filter(s => s.state === 'paid' && covered(s.uid)).reduce((n, s) => { var _a; return n + (((_a = s.positions) === null || _a === void 0 ? void 0 : _a.length) || 0); }, 0) :
        x.confirmed.filter(covered).length;
    return { id: c.id, page: x.page, items: x.items.map(({ version, ownerId, picture, ...item }) => item), status: x.status,
        paid: x.paid, ownerBudget: x.ownerBudget, ownerFee: x.ownerFee, net: x.net, deadline: x.deadline, start: x.start, end: x.end,
        creative: x.creative, metaBudget: x.metaBudget, tiktokBudget: x.tiktokBudget, ...(x.facebookBudget != null && { facebookBudget: x.facebookBudget, instagramBudget: x.instagramBudget }), confirmed, ...(((_a = x.fundingHolds) === null || _a === void 0 ? void 0 : _a.length) && { fundingReview: true }), ...(x.positioned && { positioned: true }),
        ...((0, campaignSeats_1.isRound)(c) && { seatLimit: x.seatLimit, genre: x.genre, invitedCount: x.owners.length }) };
}
function ownerInvitation(c, uid) {
    var _a;
    if (!isEditorialCampaign(c) || !((_a = c.get('owners')) === null || _a === void 0 ? void 0 : _a.includes(uid)))
        return null;
    const confirmedByMe = c.get('confirmed').includes(uid);
    const common = { ...summary(c), signature: c.get('signature'), confirmedByMe };
    if (!(0, campaignSeats_1.isRound)(c))
        return { ...common, acceptedByMe: confirmedByMe };
    const seat = (0, campaignSeats_1.mySeat)(c, uid), own = (0, campaignSeats_1.candidatesOf)(c).filter(i => i.ownerId === uid);
    return { ...common, ...(0, campaignSeats_1.ownerQuote)(c, uid), items: own.map(i => { var _a; return ({ name: i.name, owner: i.owner, ...(c.get('positioned') && { positions: ((_a = i.positions) === null || _a === void 0 ? void 0 : _a.length) ? i.positions : seat.positions || [] }) }); }),
        seat: { state: seat.state, until: seat.until, nextRound: seat.nextRound }, acceptedByMe: seat.sequence > 0 };
}
async function consent(uid, id, signature, reply = 'accept', nextRound = false, withPlacements = false, includeQuestions = false) {
    const ref = campaignRef(id);
    return ref.firestore.runTransaction(async (tx) => {
        const c = await tx.get(ref);
        if (!isEditorialCampaign(c) || !c.get('owners').includes(uid))
            throw new https_1.HttpsError('permission-denied', 'Invitation required.');
        const recipients = await (0, campaignSeats_1.invitationRecipients)(tx, ref.firestore, c.get('owners'));
        if (!recipients.has(uid))
            throw new https_1.HttpsError('permission-denied', 'Invitation required.');
        if ((0, campaignSeats_1.isRound)(c)) {
            if (reply === 'accept' && c.get('positioned') === true && !withPlacements)
                throw (0, exports.problem)('Bitte die Einladung mit allen Plätzen neu öffnen.');
            if (c.get('signature') !== signature)
                throw (0, exports.problem)('Das Angebot hat sich geändert.');
            const now = Date.now(), seats = (0, campaignSeats_1.seatsOf)(c), seat = seats.find(s => s.uid === uid);
            if (seat.state === 'pool') {
                if (reply === 'accept')
                    throw (0, exports.problem)('Die Plätze sind inzwischen belegt. Bitte die Vormerkung wählen.');
                return (0, campaignSeats_1.updatePoolChoice)(uid, c, tx, reply === 'pool');
            }
            if (reply === 'accept' && ['paid', 'reserved', 'waiting'].includes(seat.state))
                return { state: seat.state, until: seat.until, paid: c.get('paid') };
            if (c.get('status') !== 'recruiting')
                throw (0, exports.problem)('Die Runde ist geschlossen.');
            if (reply === 'decline') {
                if (seat.state === 'declined')
                    return { state: 'declined' };
                if (!['invited', 'waiting'].includes(seat.state))
                    throw (0, exports.problem)('Dieser Platz ist bereits verbindlich reserviert.');
                seat.state = 'declined';
                seat.nextRound = false;
            }
            else {
                if (reply !== 'accept')
                    throw (0, exports.problem)('Ungültige Antwort.');
                if (seat.state !== 'invited' || now >= c.get('deadline'))
                    throw (0, exports.problem)('Die Zusagefrist ist abgelaufen.');
                await currentItems(tx, c, true, (0, campaignSeats_1.candidatesOf)(c).filter(i => i.ownerId === uid), true);
                seat.state = 'waiting';
                seat.sequence = 1 + Math.max(0, ...seats.map(s => s.sequence));
                seat.nextRound = nextRound;
                tx.create(ref.collection('consents').doc(uid), { uid, signature, includeQuestions, acceptedAt: (0, exports.stamp)(), net: (0, campaignSeats_1.ownerQuote)(c, uid).net, mediaVersion: (0, campaignSeats_1.candidatesOf)(c).find(i => i.ownerId === uid).version,
                    ...(c.get('positioned') && { placements: (0, campaignSeats_1.candidatesOf)(c).filter(i => i.ownerId === uid).map(i => ({ version: i.version, positions: i.positions || [] })) }), nextRound });
            }
            (0, campaignSeats_1.writeSeats)(tx, c, seats, now, recipients);
            return { state: seat.state, until: seat.until, paid: c.get('paid') };
        }
        if (reply !== 'accept')
            throw (0, exports.problem)('Für dieses Angebot nicht verfügbar.');
        if (c.get('status') !== 'invited' || Date.now() >= c.get('deadline') || c.get('signature') !== signature)
            throw (0, exports.problem)('Offer expired or changed.');
        await currentItems(tx, c);
        const receipt = ref.collection('consents').doc(uid), saved = await tx.get(receipt);
        if (!saved.exists)
            tx.create(receipt, { uid, signature, includeQuestions, acceptedAt: (0, exports.stamp)(), net: c.get('net') });
        if (!c.get('paid')) {
            const confirmed = [...new Set([...c.get('confirmed'), uid])];
            tx.update(ref, { confirmed, ...(confirmed.length === c.get('owners').length && { published: true, status: 'published' }) });
        }
        return { paid: c.get('paid') === true };
    });
}
const mediaMusicLicense_1 = require("./mediaMusicLicense");
//# sourceMappingURL=campaignOffers.js.map