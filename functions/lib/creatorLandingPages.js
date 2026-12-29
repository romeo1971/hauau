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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.landingThumbnail = landingThumbnail;
exports.creatorPages = creatorPages;
exports.creatorMedia = creatorMedia;
exports.creatorDraft = creatorDraft;
exports.saveCreatorDraft = saveCreatorDraft;
exports.publishCreator = publishCreator;
exports.withdrawCreator = withdrawCreator;
exports.creatorPreviewTranslation = creatorPreviewTranslation;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const campaignOffers_1 = require("./campaignOffers");
const campaignSeats_1 = require("./campaignSeats");
const mediaPricing_1 = require("./mediaPricing");
const mediaMoment_1 = require("./mediaMoment");
const preparedContent_1 = require("./preparedContent");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const campaignTranslation_1 = require("./campaignTranslation");
const mediaTimeline_1 = require("./mediaTimeline");
const sharp_1 = __importDefault(require("sharp"));
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const drafts = (uid) => admin.firestore().doc('users/' + uid).collection('creatorLandingPages');
const master = () => admin.firestore().doc('campaignTemplates/showcase-master-text-v1');
const revisionConflict = () => new https_1.HttpsError('aborted', 'Der Entwurf wurde inzwischen geändert. Bitte erneut öffnen.');
const denied = () => new https_1.HttpsError('permission-denied', 'Eigener Avatar erforderlich.');
function masterCopy(doc) {
    var _a, _b;
    const page = doc.get('page');
    return { lead: ((_a = page === null || page === void 0 ? void 0 : page.look) === null || _a === void 0 ? void 0 : _a.lead) || 'Exklusive Medien mit', accentText: ((_b = page === null || page === void 0 ? void 0 : page.look) === null || _b === void 0 ? void 0 : _b.accentText) || 'Geschichte, Stimme und Herz.',
        description: (page === null || page === void 0 ? void 0 : page.description) || 'Direkt vom Creator. Echt. Persönlich. Einzigartig.' };
}
function publishedDesign(page, defaults) {
    var _a, _b;
    return { ...page, description: page.description || defaults.description, look: { ...page.look,
            lead: ((_a = page.look) === null || _a === void 0 ? void 0 : _a.lead) || defaults.lead, accentText: ((_b = page.look) === null || _b === void 0 ? void 0 : _b.accentText) || defaults.accentText } };
}
async function ownAvatar(tx, uid, id) {
    if (!(0, mediaPricing_1.validMediaId)(id))
        throw denied();
    const avatar = await tx.get(admin.firestore().collection('avatars').doc(id));
    if (!avatar.exists || avatar.get('deleting') || avatar.get('userId') !== uid)
        throw denied();
    return avatar;
}
function presentation(row) {
    return { ...(row.caption && { caption: row.caption }), ...(row.poster && { poster: row.poster }) };
}
async function ownRows(uid, avatarId, rows, slotCount) {
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 4)
        throw (0, campaignOffers_1.problem)('Ein bis vier Plätze auswählen.');
    if (slotCount !== undefined && (!Number.isInteger(slotCount) || slotCount < 1 || slotCount > 4))
        throw (0, campaignOffers_1.problem)('Ein bis vier Plätze auswählen.');
    return Promise.all(rows.map(async (r, i) => {
        var _a;
        if (r === null)
            return null;
        if (!r || r.avatarId !== avatarId || !(0, mediaPricing_1.validMediaId)(r.mediaId) || !(0, mediaPricing_1.validMediaId)(r.documentId) ||
            !Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, r.mediaType) || typeof r.version !== 'string' || !/^[a-f0-9]{64}$/.test(r.version) ||
            (r.ownerId != null && r.ownerId !== uid))
            throw (0, campaignOffers_1.problem)('Bitte ein eigenes Medium aus der Liste auswählen.');
        if (r.caption !== undefined && (typeof r.caption !== 'string' || r.caption.length > 120))
            throw (0, campaignOffers_1.problem)('Kurztext prüfen.');
        if (slotCount !== undefined) {
            if (typeof r.enabled !== 'boolean' || !Array.isArray(r.faqIds) || r.faqIds.length > 5 ||
                !r.faqIds.every(mediaPricing_1.validMediaId) || new Set(r.faqIds).size !== r.faqIds.length)
                throw (0, campaignOffers_1.problem)('Medien- und FAQ-Freigaben prüfen.');
        }
        else if (r.enabled !== undefined || r.faqIds !== undefined)
            throw (0, campaignOffers_1.problem)('Anzahl der Plätze fehlt.');
        if (r.poster !== undefined) {
            if (r.mediaType === 'image' || typeof r.poster !== 'string' || r.poster.length > 100000 ||
                !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(r.poster))
                throw (0, campaignOffers_1.problem)('Vorschaubild prüfen.');
            const meta = await (0, sharp_1.default)(Buffer.from(r.poster.slice(23), 'base64'), { limitInputPixels: 640 * 640 }).metadata().catch(() => null);
            if ((meta === null || meta === void 0 ? void 0 : meta.format) !== 'jpeg' || !meta.width || !meta.height || Math.max(meta.width, meta.height) > 640)
                throw (0, campaignOffers_1.problem)('Vorschaubild prüfen.');
        }
        return { avatarId, documentId: r.documentId, mediaId: r.mediaId, mediaType: r.mediaType, version: r.version,
            ...(slotCount !== undefined && { enabled: i < slotCount && r.enabled, faqIds: [...r.faqIds].sort() }),
            ...presentation({ ...r, caption: (_a = r.caption) === null || _a === void 0 ? void 0 : _a.trim() }) };
    }));
}
function refFields(o) {
    return { avatarId: o.avatarId, mediaId: o.mediaId, documentId: o.documentId, mediaType: o.mediaType, name: o.mediaName, version: (0, campaignSeats_1.sourceVersion)(o) };
}
// Repeated positions refer to the same file. Share their reads within one
// transaction, but apply each position's selection separately.
function questionsByFile(tx, asOf) {
    const reads = new Map();
    return (offer) => {
        if (!reads.has(offer.key))
            reads.set(offer.key, (0, preparedContent_1.productQuestions)(tx, offer, asOf));
        return reads.get(offer.key);
    };
}
function activeRows(doc) {
    const rows = doc.get('items'), count = doc.get('slotCount');
    return count === undefined ? rows : rows.filter((row, i) => i < count && (row === null || row === void 0 ? void 0 : row.enabled) === true);
}
function selectedFaqs(row, questions) {
    const ids = row.faqIds;
    return ids === undefined ? questions : questions.filter(q => ids.includes(q.id));
}
// Legacy signatures also cover empty slots. Controlled drafts sign only the
// compact published order and only the questions enabled for each occurrence.
function faqSignature(rows, sets, controlled) {
    const versions = rows.map((row, i) => row && sets[i] ? selectedFaqs(row, sets[i]).map(q => { var _a; return [q.id, q.revision, (_a = q.audioVersion) !== null && _a !== void 0 ? _a : null]; }) : null);
    return (0, mediaPricing_1.mediaKey)([JSON.stringify(controlled ? versions.filter((_, i) => { var _a; return ((_a = rows[i]) === null || _a === void 0 ? void 0 : _a.enabled) === true; }) : versions)]);
}
async function landingThumbnail(tx, o) {
    const avatar = o.avatar;
    const covers = o.mediaType === 'audio' ? (await tx.get(avatar.ref.collection(mediaPricing_1.mediaFolders.audio).doc(o.documentId))).get('coverImages') : null;
    const firstCover = Array.isArray(covers) ? [...covers].filter(c => (c === null || c === void 0 ? void 0 : c.thumbUrl) || (c === null || c === void 0 ? void 0 : c.url)).sort((a, b) => { var _a, _b; return ((_a = a.index) !== null && _a !== void 0 ? _a : 0) - ((_b = b.index) !== null && _b !== void 0 ? _b : 0); })[0] : null;
    const url = (0, mediaTimeline_1.separatePreviewUrl)((firstCover === null || firstCover === void 0 ? void 0 : firstCover.thumbUrl) || (firstCover === null || firstCover === void 0 ? void 0 : firstCover.url), o.mediaUrl) || (0, mediaTimeline_1.separatePreviewUrl)(o.thumbUrl, o.mediaUrl);
    return (url === null || url === void 0 ? void 0 : url.startsWith('https://')) ? url : null;
}
async function ownerMediaRow(tx, o, withQuestions = true) {
    const avatar = o.avatar, thumbnail = await landingThumbnail(tx, o);
    return { ...refFields(o), ownerId: o.sellerId, publicName: (0, publicAvatarDirectory_1.releasedAvatarName)((0, publicAvatarDirectory_1.projectPublicAvatar)(avatar.id, avatar.data())),
        ...(thumbnail && { thumbnail }), cents: o.cents, currency: o.currency, creditPriceEurCents: o.credits, ...(o.bundleOnly && { bundleOnly: true }),
        questions: withQuestions ? await (0, preparedContent_1.productQuestions)(tx, o) : [] };
}
async function creatorPages(uid, after) {
    let q = drafts(uid).orderBy('updatedAt', 'desc').select('design.title', 'avatarId', 'revision', 'publishedRevision', 'paused').limit(25);
    if (after != null) {
        const cursor = await drafts(uid).doc((0, campaignOffers_1.campaignRef)(after).id).get();
        if (!cursor.exists)
            throw (0, campaignOffers_1.problem)('Unbekannte Seite.');
        q = q.startAfter(cursor);
    }
    const [docs, defaults] = await Promise.all([q.get(), master().get()]);
    return { items: docs.docs.map(d => ({ id: d.id, title: d.get('design.title'), avatarId: d.get('avatarId'),
            revision: d.get('revision'), publishedRevision: d.get('publishedRevision'), paused: d.get('paused') === true })),
        master: masterCopy(defaults), mediaDetails: true, slotControls: true, next: docs.size === 25 ? docs.docs[24].id : null };
}
async function creatorMedia(uid, data) {
    var _a, _b, _c;
    const kinds = Object.keys(mediaPricing_1.mediaFolders), group = (_b = (_a = data.cursor) === null || _a === void 0 ? void 0 : _a.group) !== null && _b !== void 0 ? _b : 0, after = (_c = data.cursor) === null || _c === void 0 ? void 0 : _c.after;
    if (!Number.isInteger(group) || group < 0 || group >= kinds.length || (after != null && !(0, mediaPricing_1.validMediaId)(after)))
        throw (0, campaignOffers_1.problem)('Ungültige Medienseite.');
    const uploaded = data.uploaded;
    if (uploaded !== undefined && (!Array.isArray(uploaded) || uploaded.length > 12 || uploaded.some(row => !row || !kinds.includes(row.mediaType) || !(0, mediaPricing_1.validMediaId)(row.documentId) || !(0, mediaPricing_1.validMediaId)(row.mediaId))))
        throw (0, campaignOffers_1.problem)('Ungültige Medienauswahl.');
    return admin.firestore().runTransaction(async (tx) => {
        const avatar = await ownAvatar(tx, uid, data.avatarId), mediaType = kinds[group];
        const resolve = async ({ mediaType, documentId, mediaId }) => {
            try {
                const o = await (0, mediaPricing_1.readMediaOffer)(tx, { avatarId: avatar.id, mediaType, documentId, mediaId });
                return (0, mediaMoment_1.sourcePath)(o, o.mediaUrl) ? await ownerMediaRow(tx, o, uploaded === undefined) : null;
            }
            catch (e) {
                if (['failed-precondition', 'not-found', 'invalid-argument'].includes(e.code))
                    return null;
                throw e;
            }
        };
        // New uploads have no file FAQs. Resolve exact document IDs in upload
        // order without walking the library or querying prepared answers.
        if (uploaded)
            return { items: (await Promise.all(uploaded.map(resolve))).filter(Boolean), next: null };
        let q = avatar.ref.collection(mediaPricing_1.mediaFolders[mediaType]).orderBy(admin.firestore.FieldPath.documentId()).limit(12);
        if (after)
            q = q.startAfter(after);
        const docs = await tx.get(q);
        const results = await Promise.all(docs.docs.map(doc => typeof doc.get('url') === 'string' && doc.get('url')
            ? resolve({ mediaType, documentId: doc.id, mediaId: doc.get('id') || doc.id }) : null));
        return { items: results.filter(Boolean), next: docs.size === 12 ? { group, after: docs.docs[11].id } : group + 1 < kinds.length ? { group: group + 1 } : null };
    }, { readOnly: true });
}
async function readDraft(tx, uid, id) {
    const doc = await tx.get(drafts(uid).doc((0, campaignOffers_1.campaignRef)(id).id));
    if (!doc.exists)
        throw new https_1.HttpsError('not-found', 'Entwurf nicht gefunden.');
    await ownAvatar(tx, uid, doc.get('avatarId'));
    return doc;
}
async function creatorDraft(uid, id) {
    return admin.firestore().runTransaction(async (tx) => {
        var _a, _b;
        const doc = await readDraft(tx, uid, id);
        const rows = doc.get('items'), controlled = doc.get('slotCount') !== undefined, slotCount = (_a = doc.get('slotCount')) !== null && _a !== void 0 ? _a : rows.length;
        const offers = new Map(), files = new Map();
        const loaded = await Promise.all(rows.map(async (r) => {
            if (!r)
                return null;
            try {
                const o = await (0, mediaPricing_1.readMediaOffer)(tx, r);
                if (o.sellerId === uid && (0, campaignSeats_1.sourceVersion)(o) === r.version) {
                    offers.set(r.version, o);
                    if (!files.has(o.key))
                        files.set(o.key, ownerMediaRow(tx, o));
                    return { ...await files.get(o.key), ...presentation(r) };
                }
            }
            catch (e) {
                if (!['not-found', 'failed-precondition'].includes(e.code))
                    throw e;
            }
            return { ...r, unavailable: true };
        }));
        const questions = loaded.map(i => i && 'questions' in i ? i.questions : null);
        const fileFaqChanged = doc.get('includeQuestions') === true && faqSignature(rows, questions, controlled) !== doc.get('faqSignature');
        // A legacy global opt-in is evidence for the saved questions only. Never
        // automatically enable new questions added to a file after that save.
        let legacy = [];
        if (!controlled && doc.get('includeQuestions') === true) {
            if (!fileFaqChanged)
                legacy = questions;
            else if (doc.get('updatedAt') && doc.get('faqSignature')) {
                const asSaved = questionsByFile(tx, doc.get('updatedAt'));
                const saved = await Promise.all(rows.map(r => r && offers.has(r.version) ? asSaved(offers.get(r.version)) : null));
                if (faqSignature(rows, saved, false) === doc.get('faqSignature'))
                    legacy = saved;
            }
        }
        const items = loaded.map((item, i) => {
            var _a, _b, _c, _d, _e;
            if (!item)
                return null;
            const enabled = i < slotCount && (!controlled || ((_a = rows[i]) === null || _a === void 0 ? void 0 : _a.enabled) === true);
            const ids = controlled ? (_c = (_b = rows[i]) === null || _b === void 0 ? void 0 : _b.faqIds) !== null && _c !== void 0 ? _c : [] : (_e = (_d = legacy[i]) === null || _d === void 0 ? void 0 : _d.map(q => q.id)) !== null && _e !== void 0 ? _e : [];
            return { ...item, enabled, faqIds: questions[i] ? ids.filter(id => questions[i].some(q => q.id === id)) : ids };
        });
        return { id: doc.id, revision: doc.get('revision'), publishedRevision: doc.get('publishedRevision'), avatarId: doc.get('avatarId'), fileFaqChanged,
            items, slotCount, design: doc.get('design'), includeQuestions: doc.get('includeQuestions'), paused: doc.get('paused') === true,
            publishedQuestions: (_b = doc.get('publishedQuestions')) !== null && _b !== void 0 ? _b : (doc.get('publishedRevision') === doc.get('revision') ? doc.get('includeQuestions') : null) };
    }, { readOnly: true });
}
async function saveCreatorDraft(uid, data) {
    var _a, _b, _c;
    const id = (0, campaignOffers_1.campaignRef)(data.id).id, ref = drafts(uid).doc(id), expected = data.revision;
    const language = (_b = (_a = data.design) === null || _a === void 0 ? void 0 : _a.language) !== null && _b !== void 0 ? _b : 'de', title = (_c = data.design) === null || _c === void 0 ? void 0 : _c.title;
    const controlled = data.slotCount !== undefined;
    if (typeof title !== 'string' || !(0, campaignTranslation_1.isLandingLocale)(language) || !Number.isSafeInteger(expected) || expected < 0 ||
        (!controlled && typeof data.includeQuestions !== 'boolean'))
        throw (0, campaignOffers_1.problem)('Ungültiger Entwurf.');
    const page = { ...(0, campaignOffers_1.design)({ ...data.design, title: title.trim() || 'Entwurf' }, 'creator'), title: title.trim().slice(0, 180), language };
    const rows = await ownRows(uid, data.avatarId, data.items, data.slotCount);
    const includeQuestions = controlled ? rows.some(row => { var _a; return (row === null || row === void 0 ? void 0 : row.enabled) && ((_a = row.faqIds) === null || _a === void 0 ? void 0 : _a.length); }) : data.includeQuestions;
    const signature = (0, mediaPricing_1.mediaKey)([data.avatarId, JSON.stringify(rows), JSON.stringify(page), String(includeQuestions), ...(controlled ? [String(data.slotCount)] : [])]);
    return ref.firestore.runTransaction(async (tx) => {
        var _a, _b, _c;
        const doc = await tx.get(ref);
        await ownAvatar(tx, uid, data.avatarId);
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw denied();
        if (doc.exists && doc.get('avatarId') !== data.avatarId)
            throw (0, campaignOffers_1.problem)('Der Avatar eines gespeicherten Entwurfs kann nicht gewechselt werden.');
        if (!controlled && doc.get('slotCount') !== undefined)
            throw revisionConflict();
        const revision = doc.get('revision') || 0, publishedRevision = doc.get('publishedRevision') || 0;
        const byFile = questionsByFile(tx);
        const selected = await Promise.all(rows.map(async (row) => {
            var _a;
            if (!row)
                return null;
            const o = await (0, mediaPricing_1.readMediaOffer)(tx, row);
            if (o.sellerId !== uid || (0, campaignSeats_1.sourceVersion)(o) !== row.version || !(0, mediaMoment_1.sourcePath)(o, o.mediaUrl))
                throw (0, campaignOffers_1.problem)('Medium geändert. Bitte erneut auswählen.');
            let questions = [];
            if (controlled ? (_a = row.faqIds) === null || _a === void 0 ? void 0 : _a.length : includeQuestions) {
                questions = await byFile(o);
                if (row.faqIds && selectedFaqs(row, questions).length !== row.faqIds.length)
                    throw (0, campaignOffers_1.problem)('FAQ gehört nicht zu diesem Medium oder wurde geändert.');
            }
            const item = { ...refFields(o), ...presentation(row), ...(controlled && { enabled: row.enabled, faqIds: row.faqIds }) };
            return { item, questions };
        }));
        const faq = includeQuestions ? faqSignature(rows, selected.map(row => { var _a; return (_a = row === null || row === void 0 ? void 0 : row.questions) !== null && _a !== void 0 ? _a : null; }), controlled) : null;
        const items = selected.map(row => { var _a; return (_a = row === null || row === void 0 ? void 0 : row.item) !== null && _a !== void 0 ? _a : null; });
        // Three WebPs and four posters can reach 940,000 bytes before text and
        // references. Reserve room for document metadata below Firestore's 1 MiB.
        if (((_a = page.look) === null || _a === void 0 ? void 0 : _a.landscapeBackground) && Buffer.byteLength(JSON.stringify({ design: page, items })) > 1024 * 1024 - 8192)
            throw (0, campaignOffers_1.problem)('Die Landingpage ist zu groß. Bitte kleinere Hintergrundbilder verwenden.');
        if (doc.get('signature') === signature && ((_b = doc.get('faqSignature')) !== null && _b !== void 0 ? _b : null) === faq && (revision === expected || revision === expected + 1))
            return { id, revision, publishedRevision };
        if (revision !== expected)
            throw revisionConflict();
        tx.set(ref, { avatarId: data.avatarId, items, signature, faqSignature: faq, design: page, includeQuestions, ...(controlled && { slotCount: data.slotCount }),
            revision: revision + 1, publishedRevision, paused: doc.get('paused') === true,
            publishedQuestions: (_c = doc.get('publishedQuestions')) !== null && _c !== void 0 ? _c : (publishedRevision && publishedRevision === revision ? doc.get('includeQuestions') : null), updatedAt: (0, campaignOffers_1.stamp)() });
        return { id, revision: revision + 1, publishedRevision };
    });
}
async function publishCreator(uid, data) {
    const ref = (0, campaignOffers_1.campaignRef)(data.id), url = '/promotion.html?campaign=' + encodeURIComponent(ref.id);
    return ref.firestore.runTransaction(async (tx) => {
        const doc = await readDraft(tx, uid, ref.id);
        if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid))
            throw denied();
        const revision = doc.get('revision'), rows = activeRows(doc), rawPage = doc.get('design'), controlled = doc.get('slotCount') !== undefined;
        if (revision !== data.revision)
            throw revisionConflict();
        if (!rows.length)
            throw (0, campaignOffers_1.problem)('Vor der Veröffentlichung mindestens ein Medium einschalten.');
        if (!rawPage.title || rows.some(r => !r))
            throw (0, campaignOffers_1.problem)('Titel und alle vorgesehenen Plätze vor der Veröffentlichung ausfüllen.');
        const [live, defaults] = await tx.getAll(ref, master());
        if (live.exists && (live.get('pageKind') !== 'creator' || live.get('creator') !== uid || live.get('avatarId') !== doc.get('avatarId') || live.get('status') === 'creatorDeleted'))
            throw (0, campaignOffers_1.problem)('Seitenadresse bereits vergeben.');
        const same = live.exists && live.get('publishedRevision') === revision && live.get('published') === true;
        if (!same && live.get('creatorAdUntil') > Date.now())
            throw (0, campaignOffers_1.problem)('Die veröffentlichte Version wird für einen laufenden Werbeauftrag verwendet.');
        const offers = await (0, campaignOffers_1.currentItems)(tx, live, true, rows, true);
        if (offers.some(o => o.sellerId !== uid || o.avatarId !== doc.get('avatarId') || !(0, mediaMoment_1.sourcePath)(o, o.mediaUrl)))
            throw denied();
        if (same)
            return { id: ref.id, revision, publishedRevision: revision, url };
        if (doc.get('includeQuestions')) {
            const byFile = questionsByFile(tx);
            const questions = await Promise.all(offers.map((offer, i) => {
                var _a, _b;
                if (controlled && !((_b = (_a = rows[i]) === null || _a === void 0 ? void 0 : _a.faqIds) === null || _b === void 0 ? void 0 : _b.length))
                    return [];
                return byFile(offer);
            }));
            if (faqSignature(rows, questions, controlled) !== doc.get('faqSignature'))
                throw revisionConflict();
        }
        const items = offers.map((o, i) => ({ ...refFields(o), ...presentation(rows[i]), ownerId: uid, owner: (0, publicAvatarDirectory_1.releasedAvatarName)((0, publicAvatarDirectory_1.projectPublicAvatar)(o.avatarId, o.avatar.data())) }));
        const page = publishedDesign(rawPage, masterCopy(defaults)), signature = (0, mediaPricing_1.mediaKey)([uid, doc.get('signature'), JSON.stringify(page), String(revision)]);
        // Self-published pages have no recruiting seats or expiry. Premium and seller
        // eligibility are checked against live data by the existing purchase flow.
        const publication = { pageKind: 'creator', creator: uid, avatarId: doc.get('avatarId'), signature, page, items, slotControls: controlled,
            publishedRevision: revision, published: true, status: 'creatorPublished', paid: false, owners: [], confirmed: [],
            start: Date.now(), end: 8640000000000000, updatedAt: (0, campaignOffers_1.stamp)() };
        // Replace page as a whole so removed artwork disappears. Preserve separate
        // campaign fields such as creatorAdUntil on the same document.
        tx.set(ref, publication, { mergeFields: Object.keys(publication) });
        // Keep consent private and indexed by published position, not by file.
        tx.set(ref.collection('consents').doc(uid), { uid, signature, includeQuestions: doc.get('includeQuestions'), acceptedAt: (0, campaignOffers_1.stamp)(),
            ...(controlled && { faqBySlot: rows.map(row => { var _a; return ({ ids: (_a = row === null || row === void 0 ? void 0 : row.faqIds) !== null && _a !== void 0 ? _a : [] }); }) }) });
        tx.update(doc.ref, { publishedRevision: revision, paused: false, publishedQuestions: doc.get('includeQuestions') });
        tx.set(ref.firestore.collection('creatorLandingStatus').doc(ref.id), { state: 'live', revision });
        return { id: ref.id, revision, publishedRevision: revision, url };
    });
}
async function withdrawCreator(uid, data, remove) {
    const ref = (0, campaignOffers_1.campaignRef)(data.id);
    return ref.firestore.runTransaction(async (tx) => {
        const doc = await readDraft(tx, uid, ref.id);
        const revision = doc.get('revision'), publishedRevision = doc.get('publishedRevision') || 0;
        if (data.revision !== revision || data.publishedRevision !== publishedRevision || (!remove && !publishedRevision))
            throw revisionConflict();
        if (publishedRevision || doc.get('paused')) {
            const live = await tx.get(ref);
            if (!live.exists || live.get('pageKind') !== 'creator' || live.get('creator') !== uid || live.get('avatarId') !== doc.get('avatarId'))
                throw denied();
            if (live.get('published') !== !!publishedRevision || publishedRevision && live.get('publishedRevision') !== publishedRevision)
                throw revisionConflict();
            if (live.get('creatorAdUntil') > Date.now())
                throw (0, campaignOffers_1.problem)('Die Landingpage wird für einen laufenden Werbeauftrag verwendet.');
            const ads = await tx.get(ref.firestore.collection('timelineAds').where('pageId', '==', ref.id).select('state', 'kind', 'remaining'));
            if (ads.docs.some(ad => ad.get('kind') !== 'circle' && ['active', 'paused', 'blocked'].includes(ad.get('state')) && ad.get('remaining') !== 0))
                throw (0, campaignOffers_1.problem)('Bitte den laufenden Timeline-Werbeauftrag zuerst beenden.');
            // Keep the address reserved and retain transaction records. The private draft owns all editable data.
            tx.update(ref, { published: false, status: remove ? 'creatorDeleted' : 'creatorPaused', items: [], page: admin.firestore.FieldValue.delete(), updatedAt: (0, campaignOffers_1.stamp)() });
            tx.set(ref.firestore.collection('creatorLandingStatus').doc(ref.id), { state: remove ? 'deleted' : 'paused', revision: revision + 1 });
        }
        if (remove)
            tx.delete(doc.ref);
        else
            tx.update(doc.ref, { publishedRevision: 0, publishedQuestions: null, paused: true, revision: revision + 1, updatedAt: (0, campaignOffers_1.stamp)() });
        return { id: ref.id, revision: revision + 1, publishedRevision: 0 };
    });
}
async function creatorPreviewTranslation(uid, data) {
    const scope = drafts(uid).doc((0, campaignOffers_1.campaignRef)(data.id).id);
    const allowed = await scope.firestore.runTransaction(async (tx) => {
        var _a;
        const doc = await readDraft(tx, uid, scope.id);
        if (doc.get('revision') !== data.revision || doc.get('avatarId') !== data.avatarId)
            throw revisionConflict();
        const page = publishedDesign(doc.get('design'), masterCopy(await tx.get(master())));
        const texts = new Set([page.title, page.look.lead, page.look.accentText, page.description]);
        const rows = activeRows(doc);
        if (!rows.some(Boolean))
            throw (0, campaignOffers_1.problem)('Bitte zuerst ein eigenes Medium belegen.');
        const byFile = questionsByFile(tx);
        for (const row of rows) {
            if (!row)
                continue;
            const o = await (0, mediaPricing_1.readMediaOffer)(tx, row);
            if (o.sellerId !== uid || (0, campaignSeats_1.sourceVersion)(o) !== row.version)
                throw revisionConflict();
            if (row.caption)
                texts.add(row.caption);
            if (doc.get('includeQuestions') && ((_a = row.faqIds) === null || _a === void 0 ? void 0 : _a.length) !== 0)
                for (const qa of selectedFaqs(row, await byFile(o))) {
                    texts.add(qa.question);
                    texts.add(qa.answer);
                }
        }
        return texts;
    }, { readOnly: true });
    return (0, campaignTranslation_1.translateLanding)(scope, data.language, data.texts, allowed);
}
//# sourceMappingURL=creatorLandingPages.js.map