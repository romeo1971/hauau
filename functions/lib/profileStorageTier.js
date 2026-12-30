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
exports.profileStoragePatch = profileStoragePatch;
exports.syncProfileStorage = syncProfileStorage;
exports.profileForViewer = profileForViewer;
const admin = __importStar(require("firebase-admin"));
const mediaPricing_1 = require("./mediaPricing");
const mediaDeletion_1 = require("./mediaDeletion");
const galleryStorageTier_1 = require("./galleryStorageTier");
const links = (values) => [...new Set(values.filter((v) => typeof v === 'string' && !!v))].sort();
const marked = (data) => links(Array.isArray(data.storagePremiumUrls) ? data.storagePremiumUrls : []);
function profileLinks(data) {
    var _a;
    const images = links([data.avatarImageUrl, ...(Array.isArray(data.imageUrls) ? data.imageUrls : [])]);
    const videos = links([(_a = data.training) === null || _a === void 0 ? void 0 : _a.heroVideoUrl]);
    return { images, videos, revision: (0, mediaPricing_1.mediaKey)([JSON.stringify(images), ...videos]) };
}
// A token rotation may change the URL without changing the underlying file.
function pathOf(url) {
    const bucket = admin.app().options.storageBucket;
    return bucket && (0, mediaDeletion_1.storageObjectPath)(url, bucket) || null;
}
const identity = (url) => { var _a; return (_a = pathOf(url)) !== null && _a !== void 0 ? _a : url; };
// Applied in the same transaction that moves gallery files between tiers.
function profileStoragePatch(avatar, changes) {
    const data = avatar.data(), { images, videos } = profileLinks(data);
    const previous = marked(data), stored = new Set(previous.map(identity));
    for (const { url, storageTier } of changes) {
        if (storageTier === 'premium')
            stored.add(identity(url));
        else
            stored.delete(identity(url));
    }
    const next = links([...images, ...videos]).filter(url => stored.has(identity(url)));
    return JSON.stringify(previous) === JSON.stringify(next) ? undefined : { storagePremiumUrls: next };
}
// Only inspect files referenced by this profile. A fresh upload and the
// profile write commit together, before the directory trigger runs.
async function premiumLinks(avatar, profile, tx) {
    const premium = new Set();
    async function check(table, field, keys) {
        for (let i = 0; i < keys.length; i += 30) {
            const query = avatar.ref.collection(table).where(field, 'in', keys.slice(i, i + 30)).select('url', 'storagePath', 'storageTier');
            const page = tx ? await tx.get(query) : await query.get();
            for (const row of page.docs)
                if (row.get('storageTier') === 'premium') {
                    if (row.get('url'))
                        premium.add(identity(row.get('url')));
                    if (row.get('storagePath'))
                        premium.add(row.get('storagePath'));
                }
        }
    }
    await Promise.all(['images', 'videos'].flatMap(table => {
        const urls = profile[table];
        return [check(table, 'url', urls), check(table, 'storagePath', links(urls.map(pathOf)))];
    }));
    return links([...profile.images, ...profile.videos]).filter(url => premium.has(identity(url)));
}
async function syncProfileStorage(before, after) {
    var _a;
    if (!after.exists || after.get('deleting') || !after.get('userId'))
        return;
    const next = profileLinks(after.data());
    if (next.revision === profileLinks((_a = before.data()) !== null && _a !== void 0 ? _a : {}).revision)
        return;
    // Delayed or repeated events must never publish an older selection.
    await after.ref.firestore.runTransaction(async (tx) => {
        const current = await tx.get(after.ref);
        if (!current.exists || current.get('deleting') || !current.get('userId'))
            return;
        const profile = profileLinks(current.data());
        if (profile.revision === current.get('storageProfileRevision'))
            return;
        const urls = await premiumLinks(current, profile, tx);
        tx.update(current.ref, { storagePremiumUrls: urls, storageProfileRevision: profile.revision });
    });
}
/** Project only media a visitor may see. The original owner document is unchanged. */
async function profileForViewer(avatar, tx, knownDeadline) {
    var _a, _b;
    const data = (_a = avatar.data()) !== null && _a !== void 0 ? _a : {}, profile = profileLinks(data);
    const restricted = marked(data);
    // Legacy non-gallery photos have no tier. If the selection changed, resolve
    // its source now instead of trusting a stale marker until the trigger runs.
    if (data.storageProfileRevision !== profile.revision &&
        (data.storageProfileRevision || [...profile.images, ...profile.videos].some(url => { var _a; return (_a = pathOf(url)) === null || _a === void 0 ? void 0 : _a.startsWith(avatar.ref.path + '/'); }))) {
        restricted.push(...await premiumLinks(avatar, profile, tx));
    }
    if (!restricted.length)
        return data;
    const until = knownDeadline !== null && knownDeadline !== void 0 ? knownDeadline : await (0, galleryStorageTier_1.premiumDeadline)(avatar, tx, data.userId);
    if (until > Date.now())
        return data;
    const locked = new Set(restricted.map(identity));
    const allowed = (url) => !locked.has(identity(url));
    const images = Array.isArray(data.imageUrls) ? data.imageUrls : [];
    const cover = data.avatarImageUrl || images[0];
    // Never promote a private second photo when the published cover expires.
    const visible = images.filter(url => {
        var _a, _b;
        return typeof url === 'string' && allowed(url) &&
            (url === cover || ((_b = (_a = data.imageTimeline) === null || _a === void 0 ? void 0 : _a.explorerVisible) === null || _b === void 0 ? void 0 : _b[url]) === true);
    });
    const hero = (_b = data.training) === null || _b === void 0 ? void 0 : _b.heroVideoUrl;
    return { ...data, avatarImageUrl: cover && allowed(cover) ? cover : null, imageUrls: visible,
        ...(hero && !allowed(hero) && { training: { ...data.training, heroVideoUrl: null } }) };
}
//# sourceMappingURL=profileStorageTier.js.map