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
exports.creatorPages = creatorPages;
exports.creatorMedia = creatorMedia;
exports.creatorDraft = creatorDraft;
exports.saveCreatorDraft = saveCreatorDraft;
exports.publishCreator = publishCreator;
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
function ownRows(uid, avatarId, rows) {
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 4)
        throw (0, campaignOffers_1.problem)('Ein bis vier Plätze auswählen.');
    return rows.map((r) => {
        if (r === null)
            return null;
        if (!r || r.avatarId !== avatarId || !(0, mediaPricing_1.validMediaId)(r.mediaId) || !(0, mediaPricing_1.validMediaId)(r.documentId) ||
            !Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, r.mediaType) || typeof r.version !== 'string' || !/^[a-f0-9]{64}$/.test(r.version) ||
            (r.ownerId != null && r.ownerId !== uid))
            throw (0, campaignOffers_1.problem)('Bitte ein eigenes Medium aus der Liste auswählen.');
        return { avatarId, documentId: r.documentId, mediaId: r.mediaId, mediaType: r.mediaType, version: r.version };
    });
}
function refFields(o) {
    return { avatarId: o.avatarId, mediaId: o.mediaId, documentId: o.documentId, mediaType: o.mediaType, name: o.mediaName, version: (0, campaignSeats_1.sourceVersion)(o) };
}
function faqSignature(sets) {
    return (0, mediaPricing_1.mediaKey)([JSON.stringify(sets.map(rows => { var _a; return (_a = rows === null || rows === void 0 ? void 0 : rows.map(q => { var _a; return [q.id, q.revision, (_a = q.audioVersion) !== null && _a !== void 0 ? _a : null]; })) !== null && _a !== void 0 ? _a : null; }))]);
}
async function ownerMediaRow(tx, offer, withQuestions = true) {
    const avatar = offer.avatar, o = (0, mediaPricing_1.campaignPrice)(offer);
    const covers = o.mediaType === 'audio' ? (await tx.get(avatar.ref.collection(mediaPricing_1.mediaFolders.audio).doc(o.documentId))).get('coverImages') : null;
    const firstCover = Array.isArray(covers) ? [...covers].filter(c => (c === null || c === void 0 ? void 0 : c.thumbUrl) || (c === null || c === void 0 ? void 0 : c.url)).sort((a, b) => { var _a, _b; return ((_a = a.index) !== null && _a !== void 0 ? _a : 0) - ((_b = b.index) !== null && _b !== void 0 ? _b : 0); })[0] : null;
    const thumbnail = (0, mediaTimeline_1.separatePreviewUrl)((firstCover === null || firstCover === void 0 ? void 0 : firstCover.thumbUrl) || (firstCover === null || firstCover === void 0 ? void 0 : firstCover.url), o.mediaUrl) || (0, mediaTimeline_1.separatePreviewUrl)(o.thumbUrl, o.mediaUrl);
    return { ...refFields(o), ownerId: o.sellerId, publicName: (0, publicAvatarDirectory_1.releasedAvatarName)((0, publicAvatarDirectory_1.projectPublicAvatar)(avatar.id, avatar.data())),
        ...((thumbnail === null || thumbnail === void 0 ? void 0 : thumbnail.startsWith('https://')) && { thumbnail }), cents: o.cents, currency: o.currency, creditPriceEurCents: o.credits,
        questions: withQuestions ? await (0, preparedContent_1.productQuestions)(tx, o) : [] };
}
async function creatorPages(uid, after) {
    let q = drafts(uid).orderBy('updatedAt', 'desc').select('design.title', 'avatarId', 'revision', 'publishedRevision').limit(25);
    if (after != null) {
        const cursor = await drafts(uid).doc((0, campaignOffers_1.campaignRef)(after).id).get();
        if (!cursor.exists)
            throw (0, campaignOffers_1.problem)('Unbekannte Seite.');
        q = q.startAfter(cursor);
    }
    const [docs, defaults] = await Promise.all([q.get(), master().get()]);
    return { items: docs.docs.map(d => ({ id: d.id, title: d.get('design.title'), avatarId: d.get('avatarId'),
            revision: d.get('revision'), publishedRevision: d.get('publishedRevision') })),
        master: masterCopy(defaults), next: docs.size === 25 ? docs.docs[24].id : null };
}
async function creatorMedia(uid, data) {
    var _a, _b, _c;
    const kinds = Object.keys(mediaPricing_1.mediaFolders), group = (_b = (_a = data.cursor) === null || _a === void 0 ? void 0 : _a.group) !== null && _b !== void 0 ? _b : 0, after = (_c = data.cursor) === null || _c === void 0 ? void 0 : _c.after;
    if (!Number.isInteger(group) || group < 0 || group >= kinds.length || (after != null && !(0, mediaPricing_1.validMediaId)(after)))
        throw (0, campaignOffers_1.problem)('Ungültige Medienseite.');
    return admin.firestore().runTransaction(async (tx) => {
        const avatar = await ownAvatar(tx, uid, data.avatarId), mediaType = kinds[group];
        let q = avatar.ref.collection(mediaPricing_1.mediaFolders[mediaType]).orderBy(admin.firestore.FieldPath.documentId()).limit(12);
        if (after)
            q = q.startAfter(after);
        const docs = await tx.get(q);
        const results = await Promise.all(docs.docs.map(async (doc) => {
            if (typeof doc.get('url') !== 'string' || !doc.get('url'))
                return null;
            try {
                const o = await (0, mediaPricing_1.readMediaOffer)(tx, { avatarId: avatar.id, mediaType, documentId: doc.id, mediaId: doc.get('id') || doc.id });
                return (0, mediaMoment_1.sourcePath)(o, o.mediaUrl) ? await ownerMediaRow(tx, o) : null;
            }
            catch (e) {
                if (['failed-precondition', 'not-found', 'invalid-argument'].includes(e.code))
                    return null;
                throw e;
            }
        }));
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
        const doc = await readDraft(tx, uid, id);
        const rows = doc.get('items'), items = await Promise.all(rows.map(async (r) => {
            if (!r)
                return null;
            try {
                const o = await (0, mediaPricing_1.readMediaOffer)(tx, r);
                if (o.sellerId === uid && (0, campaignSeats_1.sourceVersion)(o) === r.version)
                    return await ownerMediaRow(tx, o);
            }
            catch (e) {
                if (!['not-found', 'failed-precondition'].includes(e.code))
                    throw e;
            }
            return { ...r, unavailable: true };
        }));
        const fileFaqChanged = doc.get('includeQuestions') === true && faqSignature(items.map(i => i && 'questions' in i ? i.questions : null)) !== doc.get('faqSignature');
        return { id: doc.id, revision: doc.get('revision'), publishedRevision: doc.get('publishedRevision'), avatarId: doc.get('avatarId'), fileFaqChanged,
            items, design: doc.get('design'), includeQuestions: doc.get('includeQuestions') };
    }, { readOnly: true });
}
async function saveCreatorDraft(uid, data) {
    var _a, _b, _c;
    const id = (0, campaignOffers_1.campaignRef)(data.id).id, ref = drafts(uid).doc(id), expected = data.revision;
    const language = (_b = (_a = data.design) === null || _a === void 0 ? void 0 : _a.language) !== null && _b !== void 0 ? _b : 'de', title = (_c = data.design) === null || _c === void 0 ? void 0 : _c.title;
    if (typeof title !== 'string' || !(0, campaignTranslation_1.isLandingLocale)(language) || !Number.isSafeInteger(expected) || expected < 0 ||
        typeof data.includeQuestions !== 'boolean')
        throw (0, campaignOffers_1.problem)('Ungültiger Entwurf.');
    const page = { ...(0, campaignOffers_1.design)({ ...data.design, title: title.trim() || 'Entwurf' }), title: title.trim().slice(0, 180), language };
    const rows = ownRows(uid, data.avatarId, data.items);
    const signature = (0, mediaPricing_1.mediaKey)([data.avatarId, JSON.stringify(rows), JSON.stringify(page), String(data.includeQuestions)]);
    return ref.firestore.runTransaction(async (tx) => {
        var _a;
        const doc = await tx.get(ref);
        await ownAvatar(tx, uid, data.avatarId);
        if (doc.exists && doc.get('avatarId') !== data.avatarId)
            throw (0, campaignOffers_1.problem)('Der Avatar eines gespeicherten Entwurfs kann nicht gewechselt werden.');
        const revision = doc.get('revision') || 0, publishedRevision = doc.get('publishedRevision') || 0;
        const selected = await Promise.all(rows.map(async (row) => {
            if (!row)
                return null;
            const o = await (0, mediaPricing_1.readMediaOffer)(tx, row);
            if (o.sellerId !== uid || (0, campaignSeats_1.sourceVersion)(o) !== row.version || !(0, mediaMoment_1.sourcePath)(o, o.mediaUrl))
                throw (0, campaignOffers_1.problem)('Medium geändert. Bitte erneut auswählen.');
            return { item: refFields(o), questions: data.includeQuestions ? await (0, preparedContent_1.productQuestions)(tx, o) : null };
        }));
        const faq = data.includeQuestions ? faqSignature(selected.map(row => { var _a; return (_a = row === null || row === void 0 ? void 0 : row.questions) !== null && _a !== void 0 ? _a : null; })) : null;
        const items = selected.map(row => { var _a; return (_a = row === null || row === void 0 ? void 0 : row.item) !== null && _a !== void 0 ? _a : null; });
        if (doc.get('signature') === signature && ((_a = doc.get('faqSignature')) !== null && _a !== void 0 ? _a : null) === faq && (revision === expected || revision === expected + 1))
            return { id, revision, publishedRevision };
        if (revision !== expected)
            throw revisionConflict();
        tx.set(ref, { avatarId: data.avatarId, items, signature, faqSignature: faq, design: page, includeQuestions: data.includeQuestions,
            revision: revision + 1, publishedRevision, updatedAt: (0, campaignOffers_1.stamp)() });
        return { id, revision: revision + 1, publishedRevision };
    });
}
async function publishCreator(uid, data) {
    const ref = (0, campaignOffers_1.campaignRef)(data.id), url = '/promotion.html?campaign=' + encodeURIComponent(ref.id);
    return ref.firestore.runTransaction(async (tx) => {
        const doc = await readDraft(tx, uid, ref.id);
        const revision = doc.get('revision'), rows = doc.get('items'), rawPage = doc.get('design');
        if (revision !== data.revision)
            throw revisionConflict();
        if (!rawPage.title || rows.some(r => !r))
            throw (0, campaignOffers_1.problem)('Titel und alle vorgesehenen Plätze vor der Veröffentlichung ausfüllen.');
        const [live, defaults] = await tx.getAll(ref, master());
        if (live.exists && (live.get('pageKind') !== 'creator' || live.get('creator') !== uid || live.get('avatarId') !== doc.get('avatarId')))
            throw (0, campaignOffers_1.problem)('Seitenadresse bereits vergeben.');
        const same = live.exists && live.get('publishedRevision') === revision && live.get('published') === true;
        if (!same && live.get('creatorAdUntil') > Date.now())
            throw (0, campaignOffers_1.problem)('Die veröffentlichte Version wird für einen laufenden Werbeauftrag verwendet.');
        const offers = await (0, campaignOffers_1.currentItems)(tx, live, true, rows, true);
        if (offers.some(o => o.sellerId !== uid || o.avatarId !== doc.get('avatarId') || !(0, mediaMoment_1.sourcePath)(o, o.mediaUrl)))
            throw denied();
        if (same)
            return { id: ref.id, revision, publishedRevision: revision, url };
        if (doc.get('includeQuestions') && doc.get('faqSignature') &&
            faqSignature(await Promise.all(offers.map(o => (0, preparedContent_1.productQuestions)(tx, o)))) !== doc.get('faqSignature'))
            throw revisionConflict();
        const items = offers.map(o => ({ ...refFields(o), ownerId: uid, owner: (0, publicAvatarDirectory_1.releasedAvatarName)((0, publicAvatarDirectory_1.projectPublicAvatar)(o.avatarId, o.avatar.data())) }));
        const page = publishedDesign(rawPage, masterCopy(defaults)), signature = (0, mediaPricing_1.mediaKey)([uid, doc.get('signature'), JSON.stringify(page), String(revision)]);
        // Self-published pages have no recruiting seats or expiry. Premium and seller
        // eligibility are checked against live data by the existing purchase flow.
        tx.set(ref, { pageKind: 'creator', creator: uid, avatarId: doc.get('avatarId'), signature, page, items,
            publishedRevision: revision, published: true, status: 'creatorPublished', paid: false, owners: [], confirmed: [],
            start: Date.now(), end: 8640000000000000, updatedAt: (0, campaignOffers_1.stamp)() }, { merge: true });
        tx.set(ref.collection('consents').doc(uid), { uid, signature, includeQuestions: doc.get('includeQuestions'), acceptedAt: (0, campaignOffers_1.stamp)() });
        tx.update(doc.ref, { publishedRevision: revision });
        return { id: ref.id, revision, publishedRevision: revision, url };
    });
}
async function creatorPreviewTranslation(uid, data) {
    const scope = drafts(uid).doc((0, campaignOffers_1.campaignRef)(data.id).id);
    const allowed = await scope.firestore.runTransaction(async (tx) => {
        const doc = await readDraft(tx, uid, scope.id);
        if (doc.get('revision') !== data.revision || doc.get('avatarId') !== data.avatarId)
            throw revisionConflict();
        const page = publishedDesign(doc.get('design'), masterCopy(await tx.get(master())));
        const texts = new Set([page.title, page.look.lead, page.look.accentText, page.description]);
        const rows = doc.get('items');
        if (!rows.some(Boolean))
            throw (0, campaignOffers_1.problem)('Bitte zuerst ein eigenes Medium belegen.');
        for (const row of rows) {
            if (!row)
                continue;
            const o = await (0, mediaPricing_1.readMediaOffer)(tx, row);
            if (o.sellerId !== uid || (0, campaignSeats_1.sourceVersion)(o) !== row.version)
                throw revisionConflict();
            if (doc.get('includeQuestions'))
                for (const qa of await (0, preparedContent_1.productQuestions)(tx, o)) {
                    texts.add(qa.question);
                    texts.add(qa.answer);
                }
        }
        return texts;
    }, { readOnly: true });
    return (0, campaignTranslation_1.translateLanding)(scope, data.language, data.texts, allowed);
}
//# sourceMappingURL=creatorLandingPages.js.map