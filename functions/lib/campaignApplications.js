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
exports.requestItem = requestItem;
exports.applyForCampaign = applyForCampaign;
exports.openApplications = openApplications;
exports.inviteApplicants = inviteApplicants;
exports.listApplications = listApplications;
exports.withdrawApplication = withdrawApplication;
exports.participation = participation;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const campaignSeats_1 = require("./campaignSeats");
const campaignCatalog_1 = require("./campaignCatalog");
const mediaPricing_1 = require("./mediaPricing");
const requests = () => admin.firestore().collection('campaignApplications');
const refFor = (offer, genre) => requests().doc((0, mediaPricing_1.mediaKey)([offer.sellerId, (0, campaignSeats_1.sourceVersion)(offer), genre]));
function requestItem(offer) {
    var _a;
    const a = offer.avatar;
    return { avatarId: a.id, mediaType: offer.mediaType, mediaId: offer.mediaId, documentId: offer.documentId,
        ownerId: offer.sellerId, owner: (0, campaignCatalog_1.clean)(a.get('name')) || (0, campaignCatalog_1.clean)([a.get('firstName'), a.get('lastName')].filter(Boolean).join(' ')) || (0, campaignCatalog_1.clean)(a.get('nickname')) || 'Avatar',
        name: offer.mediaName, version: (0, campaignSeats_1.sourceVersion)(offer), tags: offer.tags.filter((t) => typeof t === 'string').slice(0, 20),
        picture: (0, campaignCatalog_1.clean)(a.get('avatarImageUrl'), 3000) || (0, campaignCatalog_1.clean)((_a = a.get('imageUrls')) === null || _a === void 0 ? void 0 : _a[0], 3000) };
}
async function applyForCampaign(uid, genre, input) {
    if (!campaignSeats_1.campaignGenres.includes(genre))
        throw new https_1.HttpsError('invalid-argument', 'Musikstil auswählen.');
    return admin.firestore().runTransaction(async (tx) => {
        const offer = await (0, mediaPricing_1.readMediaOffer)(tx, input);
        if (offer.sellerId !== uid || offer.avatar.get('deleting'))
            throw new https_1.HttpsError('permission-denied', 'Wähle ein eigenes Medium.');
        const ref = refFor(offer, genre), prior = await tx.get(ref);
        if (prior.get('state') === 'open')
            return { id: ref.id, state: 'open' };
        if (prior.get('state') === 'invited') {
            const c = await tx.get(ref.firestore.doc('ownerCampaigns/' + prior.get('campaignId')));
            if (c.exists && c.get('end') > Date.now() && !['expired', 'closed', 'finished'].includes(c.get('status')))
                return { id: ref.id, state: 'invited' };
        }
        tx.set(ref, { uid, genre, item: requestItem(offer), state: 'open', requestedAt: admin.firestore.FieldValue.serverTimestamp() });
        return { id: ref.id, state: 'open' };
    });
}
async function openApplications(tx, offers, genre, items) {
    const refs = offers.map(o => refFor(o, genre));
    const docs = refs.length ? await tx.getAll(...refs) : [];
    for (const [n, row] of docs.entries()) {
        if (items[n].requestId && (items[n].requestId !== row.id || row.get('state') !== 'open'))
            throw new https_1.HttpsError('failed-precondition', 'Die Kampagnenanfrage ist nicht mehr offen.');
    }
    return docs.filter(d => d.get('state') === 'open').map(d => d.ref);
}
function inviteApplicants(tx, refs, campaignId) {
    for (const ref of refs) {
        tx.update(ref, { state: 'invited', campaignId });
        tx.create(ref.collection('invitations').doc(campaignId), { campaignId, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    }
}
async function listApplications(uid, after) {
    if (after && !(0, mediaPricing_1.validMediaId)(after))
        throw new https_1.HttpsError('invalid-argument', 'Ungültige Seite.');
    let q = (uid ? requests().where('uid', '==', uid) : requests().where('state', '==', 'open')).orderBy(admin.firestore.FieldPath.documentId()).limit(40);
    if (after)
        q = q.startAfter(after);
    const page = await q.get();
    return { items: page.docs.map(d => {
            var _a, _b;
            return ({ ...d.get('item'), requestId: d.id, genre: d.get('genre'), state: d.get('state'),
                at: (_a = d.get('requestedAt')) === null || _a === void 0 ? void 0 : _a.toMillis(), campaignId: (_b = d.get('campaignId')) !== null && _b !== void 0 ? _b : null });
        }), next: page.size === 40 ? page.docs[39].id : null };
}
async function withdrawApplication(uid, id) {
    if (!(0, mediaPricing_1.validMediaId)(id))
        throw new https_1.HttpsError('invalid-argument', 'Ungültige Anfrage.');
    return requests().firestore.runTransaction(async (tx) => {
        const ref = requests().doc(id), row = await tx.get(ref);
        if (row.get('uid') !== uid)
            throw new https_1.HttpsError('permission-denied', 'Eigene Anfrage erforderlich.');
        if (row.get('state') === 'withdrawn')
            return { ok: true };
        if (row.get('state') !== 'open')
            throw new https_1.HttpsError('failed-precondition', 'Zu dieser Anfrage liegt bereits eine Einladung vor.');
        tx.update(ref, { state: 'withdrawn', withdrawnAt: admin.firestore.FieldValue.serverTimestamp() });
        return { ok: true };
    });
}
async function participation(rows) {
    var _a;
    const owners = [...new Set(rows.map(i => i.ownerId))], byMedium = new Map();
    for (let offset = 0; offset < owners.length; offset += 30) {
        const group = owners.slice(offset, offset + 30);
        const page = await admin.firestore().collection('ownerCampaigns').where('confirmed', 'array-contains-any', group).select('page.title', 'start', 'end', 'items', 'confirmed', 'published', 'status').get();
        for (const c of page.docs) {
            if (c.get('published') !== true || !['published', 'funded', 'submitted', 'finished'].includes(c.get('status')))
                continue;
            const lineup = c.get('items'), seen = new Set();
            for (const i of lineup) {
                if (!group.includes(i.ownerId) || !c.get('confirmed').includes(i.ownerId))
                    continue;
                const k = (0, mediaPricing_1.mediaKey)([i.ownerId, i.avatarId, i.mediaType, i.documentId, i.version]);
                if (seen.has(k))
                    continue;
                seen.add(k);
                const history = (_a = byMedium.get(k)) !== null && _a !== void 0 ? _a : [];
                history.push({ title: c.get('page').title, start: c.get('start'), end: c.get('end') });
                byMedium.set(k, history);
            }
        }
    }
    return rows.map(i => { var _a; return ({ ...i, history: ((_a = byMedium.get((0, mediaPricing_1.mediaKey)([i.ownerId, i.avatarId, i.mediaType, i.documentId, i.version || '']))) !== null && _a !== void 0 ? _a : []).sort((a, b) => b.start - a.start) }); });
}
//# sourceMappingURL=campaignApplications.js.map