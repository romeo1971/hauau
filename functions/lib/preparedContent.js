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
exports.avatarPreparedContent = exports.preparedVoice = exports.scopeKey = void 0;
exports.parseScope = parseScope;
exports.speechSettings = speechSettings;
exports.recordingRef = recordingRef;
exports.approvedRecordingRef = approvedRecordingRef;
exports.auditionRef = auditionRef;
exports.approvedRecording = approvedRecording;
exports.readableScope = readableScope;
exports.productQuestions = productQuestions;
const circles_1 = require("./circles");
const campaignSeats_1 = require("./campaignSeats");
const ownerStorage_1 = require("./ownerStorage");
const admin = __importStar(require("firebase-admin"));
const campaignPrices_1 = require("./campaignPrices");
const https_1 = require("firebase-functions/v2/https");
const mediaPricing_1 = require("./mediaPricing");
const mediaMoment_1 = require("./mediaMoment");
const mediaTimeline_1 = require("./mediaTimeline");
function parseScope(input) {
    if (input == null)
        return null;
    const s = input;
    if (!(0, mediaPricing_1.validMediaId)(s.mediaId) || !(0, mediaPricing_1.validMediaId)(s.documentId) || !Object.hasOwnProperty.call(mediaPricing_1.mediaFolders, s.mediaType))
        throw new https_1.HttpsError('invalid-argument', 'Invalid media.');
    return { documentId: s.documentId, mediaType: s.mediaType, mediaId: s.mediaId };
}
const scopeKey = (s) => s ? (0, mediaPricing_1.mediaKey)([s.mediaType, s.documentId]) : 'avatar';
exports.scopeKey = scopeKey;
const preparedVoice = (avatar) => avatar.get('training.voice.elevenVoiceId') || avatar.get('training.voice.cloneVoiceId') || '';
exports.preparedVoice = preparedVoice;
function speechSettings(avatar) {
    var _a, _b, _c, _d;
    const voice = avatar.get('training.voice') || {};
    const bounded = (value, fallback, min, max) => {
        const n = typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN;
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    const stability = bounded(voice.stability, 0.25, 0, 1);
    const similarity = bounded((_a = voice.similarity) !== null && _a !== void 0 ? _a : voice.similarityBoost, 0.9, 0, 1);
    const speed = bounded(voice.tempo, 1, 0.7, 1.2);
    const language = (_d = (_c = /^([a-z]{2})(?:-|$)/.exec((_b = voice.dialect) !== null && _b !== void 0 ? _b : '')) === null || _c === void 0 ? void 0 : _c[1]) !== null && _d !== void 0 ? _d : '';
    const renderKey = (0, mediaPricing_1.mediaKey)([(0, exports.preparedVoice)(avatar), String(stability), String(similarity), String(speed), language]);
    return { stability, similarity, speed, language, renderKey };
}
function recordingRef(avatar, answerId, text, voice) {
    return avatar.ref.collection('preparedAudio').doc((0, mediaPricing_1.mediaKey)([avatar.get('userId'), answerId || '', text.trim(), voice]));
}
function approvedRecordingRef(avatar, answerId, text) {
    return avatar.ref.collection('preparedAudio').doc((0, mediaPricing_1.mediaKey)(['approved', avatar.get('userId'), answerId || '', text.trim(), 'v1']));
}
function auditionRef(avatar, text, renderKey) {
    return avatar.ref.collection('preparedAudio').doc((0, mediaPricing_1.mediaKey)(['audition', avatar.get('userId'), text.trim(), renderKey, 'v1']));
}
async function approvedRecording(tx, avatar, answerId, text) {
    const approved = await tx.get(approvedRecordingRef(avatar, answerId, text));
    if (approved.exists)
        return approved;
    const voice = (0, exports.preparedVoice)(avatar);
    const current = await tx.get(recordingRef(avatar, answerId, text, voice));
    const legacy = avatar.get('training.voice.legacyPreparedVoice') || avatar.get('training.voice.cloneVoiceId');
    return current.exists || !legacy || legacy === voice ? current : tx.get(recordingRef(avatar, answerId, text, legacy));
}
// The media document's creation time distinguishes a replacement with a reused ID.
async function readableScope(tx, avatar, uid, s, offset = 0, expectedFile) {
    const owner = avatar.get('userId') === uid;
    if (!s) {
        if (!owner)
            await (0, circles_1.requireCircleChat)(tx, avatar, uid);
        return { version: 'avatar', name: null };
    }
    const offer = await (0, mediaPricing_1.readMediaOffer)(tx, { avatarId: avatar.id, ...s }, 'historical');
    if (expectedFile != null && (0, campaignSeats_1.sourceVersion)(offer) !== expectedFile)
        throw new https_1.HttpsError('aborted', 'File changed.');
    const source = { version: offer.sourceCreatedAt.seconds + '.' + offer.sourceCreatedAt.nanoseconds, name: offer.mediaName };
    if (owner)
        return source;
    const purchases = admin.firestore().collection('users').doc(uid).collection('purchased_media');
    const receipt = await (0, mediaPricing_1.scopedReceipt)(tx, purchases, offer.key, offer.documentId, offer.sourceCreated, [offer.mediaUrl, ...offer.historicalUrls], offer.sourceCreatedAt);
    if (receipt.exists || await (0, mediaPricing_1.legacyOwnership)(tx, await tx.get(purchases.doc(offer.mediaId)), offer))
        return source;
    return (0, mediaPricing_1.currentMediaCurrency)(offer.currency) && (await (0, mediaTimeline_1.publishedItems)(tx, uid, avatar, { utcOffsetMinutes: offset }, s)).length ? source : null;
}
async function productQuestions(tx, offer, approvedAt) {
    const key = (0, exports.scopeKey)(offer), version = offer.sourceCreatedAt.seconds + '.' + offer.sourceCreatedAt.nanoseconds;
    const beforeApproval = (row) => !approvedAt || !!row.updateTime &&
        (row.updateTime.seconds < approvedAt.seconds || row.updateTime.seconds === approvedAt.seconds && row.updateTime.nanoseconds <= approvedAt.nanoseconds);
    const rows = await tx.get(offer.avatar.ref.collection('preparedAnswers').where('scopeKey', '==', key));
    const valid = rows.docs.filter(row => row.get('ownerId') === offer.sellerId && beforeApproval(row) &&
        row.get('sourceVersion') === version &&
        typeof row.get('question') === 'string' && row.get('question').trim() && typeof row.get('answer') === 'string' && row.get('answer').trim());
    valid.sort((a, b) => a.createTime.toMillis() - b.createTime.toMillis() || a.id.localeCompare(b.id));
    const voice = (0, exports.preparedVoice)(offer.avatar);
    return Promise.all(valid.slice(0, 5).map(async (row) => {
        const clip = voice ? await approvedRecording(tx, offer.avatar, row.id, row.get('answer')) : undefined;
        const path = clip === null || clip === void 0 ? void 0 : clip.get('path');
        const audio = !!(clip === null || clip === void 0 ? void 0 : clip.exists) && beforeApproval(clip) && typeof path === 'string' && path.startsWith('avatars/' + offer.avatarId + '/voice_previews/');
        return { id: row.id, question: row.get('question'),
            answer: row.get('answer'), revision: row.get('revision'), audio, ...(audio && { audioVersion: (0, mediaPricing_1.mediaKey)([path]) }) };
    }));
}
async function responseAttachment(tx, avatar, source) {
    const offer = await (0, mediaPricing_1.readMediaOffer)(tx, { avatarId: avatar.id, ...source });
    // Reply media are playable with the product description. A paid original must
    // stay in the normal purchase flow even when its owner changes the price later.
    const path = (0, mediaMoment_1.sourcePath)({ avatarId: avatar.id, sellerId: avatar.get('userId') }, offer.mediaUrl);
    if (offer.cents || !path)
        throw new https_1.HttpsError('failed-precondition', 'Select a free gallery file.');
    return { source, name: offer.mediaName, version: offer.sourceCreatedAt.seconds + '.' + offer.sourceCreatedAt.nanoseconds, path };
}
exports.avatarPreparedContent = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    var _a;
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId))
        throw new https_1.HttpsError('invalid-argument', 'Invalid avatar.');
    const db = admin.firestore(), uid = auth.uid, scope = parseScope(data.scope);
    const result = await db.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
        const avatar = await tx.get(db.collection('avatars').doc(data.avatarId));
        if (!avatar.exists || avatar.get('deleting'))
            throw new https_1.HttpsError('not-found', 'Avatar unavailable.');
        const owner = avatar.get('userId') === uid;
        if (!scope && !owner && ((_b = (_a = auth.token) === null || _a === void 0 ? void 0 : _a.firebase) === null || _b === void 0 ? void 0 : _b.sign_in_provider) === 'anonymous') {
            throw new https_1.HttpsError('unauthenticated', 'Sign in for private chat.');
        }
        const audition = data.audition === true;
        if (audition && (!owner || data.answerId != null || scope || !['status', 'audio'].includes(data.action))) {
            throw new https_1.HttpsError('permission-denied', 'Private voice preview.');
        }
        const source = await readableScope(tx, avatar, uid, scope, data.utcOffsetMinutes, data.fileVersion);
        if (!source)
            throw new https_1.HttpsError('permission-denied', 'Unavailable.');
        const version = source.version;
        if (data.expectedSourceVersion != null && data.expectedSourceVersion !== version)
            throw new https_1.HttpsError('aborted', 'File changed.');
        const answers = avatar.ref.collection('preparedAnswers'), voice = (0, exports.preparedVoice)(avatar);
        const id = data.answerId;
        if (id != null && !(0, mediaPricing_1.validMediaId)(id))
            throw new https_1.HttpsError('invalid-argument', 'Invalid answer.');
        if (data.action === 'list') {
            const docs = await tx.get(answers.where('scopeKey', '==', (0, exports.scopeKey)(scope)));
            const items = await Promise.all(docs.docs.filter(row => row.get('sourceVersion') === version && row.get('ownerId') === avatar.get('userId'))
                .sort((a, b) => a.createTime.toMillis() - b.createTime.toMillis() || a.id.localeCompare(b.id)).map(async (row) => {
                var _a;
                return ({
                    id: row.id, question: row.get('question'), answer: row.get('answer'), revision: row.get('revision'), attachment: (_a = row.get('attachment')) !== null && _a !== void 0 ? _a : null,
                    audio: !!voice && (await approvedRecording(tx, avatar, row.id, row.get('answer'))).exists,
                });
            }));
            return { items, canRecord: owner && !!voice, ...(owner && { sourceVersion: version, hasOwnVoice: !!avatar.get('training.voice.cloneVoiceId') }) };
        }
        const row = id ? await tx.get(answers.doc(id)) : null;
        if ((row === null || row === void 0 ? void 0 : row.exists) && (row.get('scopeKey') !== (0, exports.scopeKey)(scope) || row.get('sourceVersion') !== version || row.get('ownerId') !== avatar.get('userId')))
            throw new https_1.HttpsError('permission-denied', 'Invalid scope.');
        if (data.action === 'delete') {
            if (!owner || !scope || !row)
                throw new https_1.HttpsError('permission-denied', 'File owner only.');
            if (row.exists) {
                if (row.get('revision') !== data.revision)
                    throw new https_1.HttpsError('aborted', 'Answer changed.');
                tx.delete(row.ref);
            }
            return { deleted: true };
        }
        if (data.action === 'save') {
            if (!owner)
                throw new https_1.HttpsError('permission-denied', 'Owner only.');
            const retained = row === null || row === void 0 ? void 0 : row.get('attachment');
            const retainAttachment = data.attachment === undefined && !!retained;
            const selected = parseScope(retainAttachment ? retained.source : data.attachment);
            const media = selected && !retainAttachment ? await responseAttachment(tx, avatar, selected) : null;
            const attachment = retainAttachment ? retained : media ? { source: media.source, name: media.name, version: media.version } : null;
            if (!id || typeof data.question !== 'string' || typeof data.answer !== 'string' ||
                !data.question.trim() || (!data.answer.trim() && !attachment) || data.question.length + data.answer.length > 20000)
                throw new https_1.HttpsError('invalid-argument', 'Enter a question and answer.');
            const question = data.question.trim(), answer = data.answer.trim();
            const revision = (_c = row === null || row === void 0 ? void 0 : row.get('revision')) !== null && _c !== void 0 ? _c : 0;
            if ((row === null || row === void 0 ? void 0 : row.exists) && row.get('question') === question && row.get('answer') === answer &&
                ((_e = (_d = row.get('attachment')) === null || _d === void 0 ? void 0 : _d.version) !== null && _e !== void 0 ? _e : null) === ((_f = attachment === null || attachment === void 0 ? void 0 : attachment.version) !== null && _f !== void 0 ? _f : null) &&
                (0, exports.scopeKey)((_h = (_g = row.get('attachment')) === null || _g === void 0 ? void 0 : _g.source) !== null && _h !== void 0 ? _h : null) === (0, exports.scopeKey)(selected))
                return { revision };
            if (revision !== data.revision)
                throw new https_1.HttpsError('aborted', 'Answer changed.');
            if (scope && !(row === null || row === void 0 ? void 0 : row.exists)) {
                // Serialize additions even when two tabs start with the same four entries.
                const lock = avatar.ref.collection('fileFaqLocks').doc((0, exports.scopeKey)(scope));
                await tx.get(lock);
                const current = await tx.get(answers.where('scopeKey', '==', (0, exports.scopeKey)(scope)));
                if (current.docs.filter(doc => doc.get('ownerId') === uid && doc.get('sourceVersion') === version).length >= 5)
                    throw new https_1.HttpsError('resource-exhausted', 'FILE_FAQ_FULL');
                tx.set(lock, { updatedAt: admin.firestore.FieldValue.serverTimestamp() });
            }
            tx.set(answers.doc(id), { scope, scopeKey: (0, exports.scopeKey)(scope), sourceVersion: version, mediaName: source.name, question, answer, attachment, revision: revision + 1,
                ownerId: uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
            return { revision: revision + 1 };
        }
        if (id && !(row === null || row === void 0 ? void 0 : row.exists))
            throw new https_1.HttpsError('not-found', 'Answer unavailable.');
        if (data.action === 'attachment' && (row === null || row === void 0 ? void 0 : row.exists)) {
            const saved = row.get('attachment');
            if (!saved)
                throw new https_1.HttpsError('not-found', 'No attachment.');
            const asset = await responseAttachment(tx, avatar, parseScope(saved.source));
            if (asset.version !== saved.version)
                throw new https_1.HttpsError('not-found', 'Attachment changed.');
            return { path: asset.path, type: asset.source.mediaType, name: asset.name };
        }
        const text = audition ? String((_j = data.defaultGreeting) !== null && _j !== void 0 ? _j : '').trim() :
            id ? row.get('answer') : String(avatar.get('greetingText') || (owner ? data.defaultGreeting || '' : '')).trim();
        if (audition && (!text || text.length > 300))
            throw new https_1.HttpsError('invalid-argument', 'Invalid voice preview.');
        const settings = speechSettings(avatar);
        const audio = text && voice ? (audition ? await tx.get(auditionRef(avatar, text, settings.renderKey)) :
            await approvedRecording(tx, avatar, id, text)) : null;
        if (data.action === 'status' || data.action === 'audio') {
            const canRegenerate = owner && !audition && !!(audio === null || audio === void 0 ? void 0 : audio.exists) && audio.get('renderKey') !== settings.renderKey;
            const needsPremium = owner && (!(audio === null || audio === void 0 ? void 0 : audio.exists) || canRegenerate) && !!voice &&
                avatar.get('training.voice.cloneVoiceId') === voice && !await (0, ownerStorage_1.ownerHasPremium)(tx, uid);
            const price = text && owner ? (0, campaignPrices_1.preparedAudioPrice)(text, id) : 0;
            return { text, available: !!(audio === null || audio === void 0 ? void 0 : audio.exists), ...((audio === null || audio === void 0 ? void 0 : audio.exists) && { version: (0, mediaPricing_1.mediaKey)([avatar.id, audio.get('path')]) }),
                ...(owner && !id && !audition && data.action === 'status' && { defaultGreetingUsed: !((_k = avatar.get('greetingText')) === null || _k === void 0 ? void 0 : _k.trim()) }),
                ...(owner && { voice, ...settings, ...(audition && { audition: true }), ...(canRegenerate && { canRegenerate: true, regenerationCredits: price }),
                    credits: (audio === null || audio === void 0 ? void 0 : audio.exists) ? 0 : price, ...(needsPremium && { needsPremium: true }) }),
                ...(data.action === 'audio' && (audio === null || audio === void 0 ? void 0 : audio.exists) && { path: audio.get('path') }) };
        }
        // Prior Guide previews had no text fingerprint. Only the owner can audition
        // one and explicitly associate it with the approved greeting.
        if (owner && !id && !scope && ['legacy', 'adopt'].includes(data.action) && voice && text && !(audio === null || audio === void 0 ? void 0 : audio.exists)) {
            const history = await tx.get(db.collection('avatarTrainingPayments').doc(uid).collection('requests').where('avatarId', '==', avatar.id));
            const old = history.docs.filter(r => r.get('state') === 'ready' && r.get('service') === 'voiceClonePreview' &&
                !r.get('recordingKey') && r.get('previewPath') === 'avatars/' + avatar.id + '/voice_previews/' + (0, mediaPricing_1.mediaKey)([uid, r.id]) + '.mp3')
                .sort((a, b) => b.createTime.toMillis() - a.createTime.toMillis())[0];
            if (!old)
                return { available: false };
            if (data.action === 'adopt') {
                if (data.requestId !== old.id || data.text !== text || data.voice !== voice)
                    throw new https_1.HttpsError('aborted', 'Greeting changed.');
                const recording = recordingRef(avatar, null, text, voice);
                tx.set(recording, { path: old.get('previewPath') });
                tx.set(approvedRecordingRef(avatar, null, text), { path: old.get('previewPath') });
                tx.update(old.ref, { recordingKey: recording.id });
                if (!((_l = avatar.get('greetingText')) === null || _l === void 0 ? void 0 : _l.trim()))
                    tx.update(avatar.ref, { greetingText: text });
            }
            return { available: true, version: (0, mediaPricing_1.mediaKey)([avatar.id, old.get('previewPath')]), requestId: old.id, text, voice,
                ...(data.action === 'legacy' && { path: old.get('previewPath') }) };
        }
        throw new https_1.HttpsError('invalid-argument', 'Invalid action.');
    });
    if ('path' in result && typeof result.path === 'string') {
        const { path, ...response } = result;
        if (data.action === 'audio' || data.action === 'legacy') {
            const version = 'version' in response ? response.version : undefined;
            if (data.expectedVersion != null && data.expectedVersion !== version)
                throw new https_1.HttpsError('aborted', 'Recording changed.');
            if (data.metadataOnly === true || data.cachedVersion === version)
                return response;
            const file = admin.storage().bucket().file(path);
            const [metadata] = await file.getMetadata();
            const size = Number(metadata.size);
            const start = (_a = data.offset) !== null && _a !== void 0 ? _a : 0;
            if (!Number.isSafeInteger(size) || size < 1)
                throw new https_1.HttpsError('failed-precondition', 'Empty recording.');
            if (!Number.isSafeInteger(start) || start < 0 || start >= size ||
                (start > 0 && data.expectedVersion !== version))
                throw new https_1.HttpsError('invalid-argument', 'Invalid recording offset.');
            // Three-byte alignment lets clients join the base64 parts without padding.
            // Older clients expect a single URL. Keep their original delivery path for
            // unusually large files that cannot fit in one callable response.
            if (data.chunked === true || size <= 15 * 1024 * 1024) {
                const end = data.chunked === true ? Math.min(start + 3 * 1024 * 1024, size) : size;
                const [bytes] = await file.download({ start, end: end - 1 });
                if (bytes.length !== end - start)
                    throw new https_1.HttpsError('data-loss', 'Incomplete recording.');
                return { ...response, url: 'data:audio/mpeg;base64,' + bytes.toString('base64'),
                    ...(end < size && { nextOffset: end }) };
            }
        }
        const file = admin.storage().bucket().file(path);
        const expires = (Math.floor(Date.now() / 300000) + 2) * 300000;
        const [url] = await file.getSignedUrl({ action: 'read', expires, accessibleAt: expires - 600000, version: 'v4' });
        return { ...response, url };
    }
    return result;
});
//# sourceMappingURL=preparedContent.js.map