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
exports.confirmedStillImageBytes = confirmedStillImageBytes;
exports.isVerifiedStillImage = isVerifiedStillImage;
const admin = __importStar(require("firebase-admin"));
const sharp_1 = __importDefault(require("sharp"));
const mediaPricing_1 = require("./mediaPricing");
const mediaMoment_1 = require("./mediaMoment");
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const pngChunks = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'bKGD', 'cHRM', 'gAMA', 'iCCP', 'pHYs', 'sRGB', 'sBIT', 'tIME']);
function standalonePng(data) {
    if (!data.subarray(0, 8).equals(pngSignature))
        return false;
    let at = 8, pixels = false;
    while (at + 12 <= data.length) {
        const length = data.readUInt32BE(at), tag = data.toString('ascii', at + 4, at + 8);
        if (!pngChunks.has(tag) || (at === 8) !== (tag === 'IHDR'))
            return false;
        at += 12 + length;
        if (at > data.length)
            return false;
        if (tag === 'IDAT')
            pixels = true;
        if (tag === 'IEND')
            return pixels && length === 0 && at === data.length;
    }
    return false;
}
function standaloneJpeg(data) {
    if (data.length < 4 || data.readUInt16BE() !== 0xffd8)
        return false;
    let at = 2, scan = false, pixels = false;
    while (at < data.length) {
        if (scan) {
            at = data.indexOf(255, at);
            if (at < 0)
                return false;
        }
        if (data[at++] !== 255)
            return false;
        while (at < data.length && data[at] === 255)
            at++;
        const marker = data[at++];
        if (scan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7)))
            continue;
        if (marker === 0xd9)
            return pixels && at === data.length;
        if (at + 2 > data.length)
            return false;
        const length = data.readUInt16BE(at);
        if (length < 2 || at + length > data.length)
            return false;
        // Whitelist image coding segments and established image-only application markers.
        // Other application payloads, motion photos and concatenated containers need a declaration.
        if (![0xc0, 0xc1, 0xc2, 0xc3, 0xc4, 0xda, 0xdb, 0xdd].includes(marker)) {
            const start = at + 2;
            if (!(marker === 0xe0 && data.toString('latin1', start, start + 5) === 'JFIF\0' ||
                marker === 0xe2 && data.toString('latin1', start, start + 12) === 'ICC_PROFILE\0' ||
                marker === 0xee && data.toString('latin1', start, start + 5) === 'Adobe'))
                return false;
        }
        scan = marker === 0xda;
        if (scan)
            pixels = true;
        at += length;
    }
    return false;
}
async function confirmedStillImageBytes(bytes) {
    var _a, _b;
    if (!(standalonePng(bytes) || standaloneJpeg(bytes)))
        return false;
    try {
        const image = (0, sharp_1.default)(bytes, { failOn: 'error', limitInputPixels: 50000000 });
        const metadata = await image.metadata();
        if (!['jpeg', 'png'].includes((_a = metadata.format) !== null && _a !== void 0 ? _a : '') || ((_b = metadata.pages) !== null && _b !== void 0 ? _b : 1) !== 1)
            return false;
        await image.resize(1, 1).raw().toBuffer();
        return true;
    }
    catch (_c) {
        return false;
    }
}
const pending = new Map();
let previousInspection = Promise.resolve();
async function isVerifiedStillImage(offer, expectedGeneration) {
    var _a;
    if (offer.mediaType !== 'image' || offer.musicRights)
        return false;
    const path = (0, mediaMoment_1.sourcePath)(offer, offer.mediaUrl);
    if (!path)
        return false;
    const bucket = admin.storage().bucket(), file = bucket.file(path);
    try {
        const [meta] = await file.getMetadata();
        const generation = String((_a = meta.generation) !== null && _a !== void 0 ? _a : ''), size = Number(meta.size);
        if (!generation || (expectedGeneration != null && generation !== expectedGeneration) ||
            !Number.isSafeInteger(size) || size <= 0 || size >= 50 * 1024 * 1024)
            return false;
        const id = (0, mediaPricing_1.mediaKey)(['still-image-v1', bucket.name, path]), key = id + ':' + generation;
        const busy = pending.get(key);
        if (busy)
            return busy;
        const cache = admin.firestore().collection('musicImageChecks').doc(id);
        const check = (async () => {
            const prior = await cache.get();
            if (prior.get('generation') === generation)
                return prior.get('stillImage') === true;
            // Only one original occupies memory at a time per function instance.
            const scan = previousInspection.then(async () => {
                const [bytes] = await bucket.file(path, { generation }).download();
                return confirmedStillImageBytes(bytes);
            });
            previousInspection = scan.then(() => undefined, () => undefined);
            const stillImage = await scan;
            if (String((await file.getMetadata())[0].generation) !== generation)
                return false;
            await cache.set({ generation, stillImage });
            return stillImage;
        })();
        pending.set(key, check);
        try {
            return await check;
        }
        finally {
            pending.delete(key);
        }
    }
    catch (error) {
        if (Number(error.code) === 404)
            return false;
        throw error;
    }
}
//# sourceMappingURL=verifiedStillImage.js.map