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
exports.heroPosters = heroPosters;
exports.privateHeroPoster = privateHeroPoster;
const admin = __importStar(require("firebase-admin"));
const mediaDeletion_1 = require("./mediaDeletion");
const mediaPricing_1 = require("./mediaPricing");
// GalleryMediaUpload puts the document ID before the first underscore.
// Always verify the actual object too. A trim can keep the document ID.
async function heroPosters(rows, tx) {
    const found = new Map();
    const bucket = admin.app().options.storageBucket;
    if (!bucket)
        return found;
    const db = admin.firestore();
    const sources = rows.flatMap(row => {
        var _a;
        const url = row.feedVideoUrl;
        const path = (0, mediaDeletion_1.storageObjectPath)(url, bucket);
        const prefix = 'avatars/' + row.id + '/videos/';
        if (!url || !(path === null || path === void 0 ? void 0 : path.startsWith(prefix)) || path.startsWith(prefix + 'thumbs/'))
            return [];
        const name = path.slice(prefix.length);
        const id = (_a = /^([^/]+?)_[^/]+$/.exec(name)) === null || _a === void 0 ? void 0 : _a[1];
        const videos = db.collection('avatars').doc(row.id).collection('videos');
        return [{ row, url, path, prefix, videos, ref: (0, mediaPricing_1.validMediaId)(id) ? videos.doc(id) : null }];
    });
    const refs = sources.flatMap(source => source.ref ? [source.ref] : []);
    const fields = ['url', 'thumbUrl'];
    const docs = refs.length ? await (tx !== null && tx !== void 0 ? tx : db).getAll(...refs, { fieldMask: fields }) : [];
    await Promise.all(sources.map(async ({ row, url, path, prefix, videos, ref }) => {
        let doc = docs.find(item => item.ref.path === (ref === null || ref === void 0 ? void 0 : ref.path));
        if (!(doc === null || doc === void 0 ? void 0 : doc.exists)) {
            // Revisions and older uploads may have an independent document ID.
            const query = videos.where('url', '==', url).select(...fields).limit(2);
            const matches = tx ? await tx.get(query) : await query.get();
            if (matches.size !== 1)
                return;
            doc = matches.docs[0];
        }
        if ((0, mediaDeletion_1.storageObjectPath)(doc.get('url'), bucket) !== path)
            return;
        const thumb = doc.get('thumbUrl');
        const object = (0, mediaDeletion_1.storageObjectPath)(thumb, bucket);
        const base = prefix + 'thumbs/' + doc.id + '_';
        if (!(object === null || object === void 0 ? void 0 : object.startsWith(base)) || !/^[\w-]+\.jpe?g$/i.test(object.slice(base.length)))
            return;
        found.set(row.id, { url: thumb, path: object });
    }));
    return found;
}
// A protected gallery never returns the thumbnail's reusable download URL.
// Only its granted video item may carry the JPEG, in memory with the grant.
async function privateHeroPoster(id, url) {
    const poster = (await heroPosters([{ id, feedVideoUrl: url }])).get(id);
    if (!poster)
        return;
    // Keep the base64-encoded response within the callable's payload budget.
    const limit = 6 * 1024 * 1024;
    const [jpeg] = await admin.storage().bucket().file(poster.path).download({ start: 0, end: limit, validation: false });
    if (jpeg.length > limit || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff)
        return;
    return 'data:image/jpeg;base64,' + jpeg.toString('base64');
}
//# sourceMappingURL=heroPoster.js.map