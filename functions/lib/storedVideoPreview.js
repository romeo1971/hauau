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
exports.storedVideoPreview = storedVideoPreview;
exports.videoStart = videoStart;
const admin = __importStar(require("firebase-admin"));
const mediaMoment_1 = require("./mediaMoment");
const mediaPricing_1 = require("./mediaPricing");
// Deliver only the independently decodable start of each prepared video.
async function storedVideoPreview(avatar, video) {
    var _a;
    if (!(0, mediaPricing_1.validMediaId)(video.get('id') || video.id))
        return null;
    const path = (0, mediaMoment_1.sourcePath)({ avatarId: avatar.id, sellerId: avatar.get('userId') }, video.get('url'));
    if (!path)
        return null;
    const bucket = admin.storage().bucket();
    const clip = bucket.file((0, mediaPricing_1.offerPreviewPath)(avatar.id, 'video', video.id));
    try {
        (0, mediaPricing_1.mediaPrice)(video.data(), avatar.get('globalPricing.video'));
        const [[original], [preview]] = await Promise.all([bucket.file(path).getMetadata(), clip.getMetadata()]);
        if (!original.generation || !preview.generation || preview.contentType !== 'video/mp4')
            return null;
        const version = (0, mediaPricing_1.offerPreviewVersion)(path, original.generation, video.createTime.toMillis(), 'video');
        if (((_a = preview.metadata) === null || _a === void 0 ? void 0 : _a.previewVersion) !== version)
            return null;
        const head = await videoStart(bucket.file(clip.name, { generation: preview.generation }), preview, version);
        return head && { documentId: video.id, ...head };
    }
    catch (error) {
        if (Number(error.code) !== 404)
            console.warn('Prepared video unavailable', error.code);
        return null;
    }
}
async function videoStart(file, preview, version) {
    var _a, _b, _c;
    const start = Number((_a = preview.metadata) === null || _a === void 0 ? void 0 : _a.startBytes), duration = Number((_b = preview.metadata) === null || _b === void 0 ? void 0 : _b.duration), codecs = (_c = preview.metadata) === null || _c === void 0 ? void 0 : _c.codecs;
    if (!Number.isSafeInteger(start) || start <= 0 || start > Number(preview.size) || !codecs || !(duration > 0))
        return null;
    const [bytes] = await file.download({ start: 0, end: start - 1, validation: false });
    return { version, duration, mime: 'video/mp4; codecs="' + codecs + '"', head: bytes.toString('base64') };
}
//# sourceMappingURL=storedVideoPreview.js.map