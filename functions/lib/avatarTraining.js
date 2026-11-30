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
exports.generateAvatarTraining = void 0;
exports.reconcileTraining = reconcileTraining;
const preparedContent_1 = require("./preparedContent");
const campaignPrices_1 = require("./campaignPrices");
const marketWallet_1 = require("./marketWallet");
const centWallet_1 = require("./centWallet");
const admin = __importStar(require("firebase-admin"));
const crypto_1 = require("crypto");
const https_1 = require("firebase-functions/v2/https");
const mediaPricing_1 = require("./mediaPricing");
const mediaDeletion_1 = require("./mediaDeletion");
const serviceCredits_1 = require("./serviceCredits");
const config_1 = require("./config");
const ownerStorage_1 = require("./ownerStorage");
const stamp = () => admin.firestore.FieldValue.serverTimestamp();
const voiceCloneCredits = 10;
const dynamicsCredits = 50;
const voiceConsentVersion = 'own-voice-v1';
const dynamicsUrl = 'https://romeo1971--sunriza-dynamics-api-generate-dynamics.modal.run';
const freeFlag = (service) => service + 'FreeUsed';
const status = (row) => {
    var _a, _b;
    return ({ status: row.get('state'), voiceId: (_a = row.get('voiceId')) !== null && _a !== void 0 ? _a : null,
        ...(row.get('state') === 'refunded' && { reason: (_b = row.get('reason')) !== null && _b !== void 0 ? _b : null }),
        ...(row.get('state') === 'ready' && row.get('previewPath') && { previewPath: row.get('previewPath') }) });
};
function mediaPath(url, avatarId, uid) {
    const path = (0, mediaDeletion_1.storageObjectPath)(url, admin.storage().bucket().name);
    if (!path || (!path.startsWith('avatars/' + avatarId + '/') && !path.startsWith('users/' + uid + '/'))) {
        throw new https_1.HttpsError('failed-precondition', 'Invalid training media.');
    }
    return path;
}
function slot(uid, avatarId, service) {
    // Only one generation per avatar and service can be in progress.
    return admin.firestore().collection('avatarTrainingSlots').doc((0, mediaPricing_1.mediaKey)([uid, avatarId, service]));
}
async function requireVoicePremium(tx, uid) {
    if (!await (0, ownerStorage_1.ownerHasPremium)(tx, uid))
        throw new https_1.HttpsError('failed-precondition', 'VOICE_PREMIUM_REQUIRED');
}
// Profiles may predate the server-owned clone record. A profile field alone
// cannot establish ownership of a private ElevenLabs voice.
async function isLegacyClone(voiceId, avatarId) {
    const response = await fetch('https://api.elevenlabs.io/v1/voices/' + encodeURIComponent(voiceId), {
        headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY }, signal: AbortSignal.timeout(8000),
    });
    if (!response.ok)
        throw new https_1.HttpsError('failed-precondition', 'Voice unavailable.');
    const voice = await response.json();
    if (voice.voice_id !== voiceId || !voice.category)
        throw new https_1.HttpsError('failed-precondition', 'Voice unavailable.');
    if (voice.category !== 'cloned')
        return false;
    if (voice.name !== 'avatar_' + avatarId)
        throw new https_1.HttpsError('permission-denied', 'Private voice.');
    return true;
}
async function finish(ref, voiceId, failure) {
    return ref.firestore.runTransaction(async (tx) => {
        var _a, _b, _c;
        const row = await tx.get(ref);
        if (row.get('state') !== 'trainingRunning')
            return status(row);
        const uid = ref.parent.parent.id, avatarId = row.get('avatarId'), service = row.get('service');
        const marker = slot(uid, avatarId, service);
        const avatar = await tx.get(ref.firestore.collection('avatars').doc(avatarId));
        const current = await tx.get(marker);
        if (current.get('active') !== ref.id)
            throw new Error('Training reservation mismatch');
        const staleRecording = service === 'voiceClonePreview' && row.get('renderKey') && !row.get('audition') &&
            avatar.exists && (0, preparedContent_1.speechSettings)(avatar).renderKey !== row.get('renderKey');
        const rejected = failure || (!avatar.exists || avatar.get('userId') !== uid || avatar.get('deleting') ? 'avatar_unavailable' :
            staleRecording ? 'voice_settings_changed' : null);
        if (rejected) {
            const credits = row.get('credits');
            if (credits > 0) {
                const user = ref.firestore.collection('users').doc(uid);
                const debit = await tx.get(user.collection('transactions').doc(row.get('transactionId')));
                if (debit.get('generationRequestId') !== ref.id || debit.get('service') !== service ||
                    debit.get('status') !== 'completed' || debit.get('credits') !== credits)
                    throw new Error('Invalid training debit');
                const centUnit = row.get('creditUnit') === 'cent';
                const profile = (await tx.get(user)).data();
                const restored = centUnit ? credits : credits * 10;
                const refund = user.collection('transactions').doc();
                tx.create(refund, { type: 'service_refund', userId: uid, avatarId, service, credits,
                    ...(centUnit && { creditUnit: 'cent' }), generationRequestId: ref.id, originalTransactionId: debit.id, status: 'completed', createdAt: stamp(), reason: rejected });
                tx.update(user, { redeemableCredits: admin.firestore.FieldValue.increment((_a = debit.get('earnedUsed')) !== null && _a !== void 0 ? _a : 0), ...(0, centWallet_1.walletChanges)(profile, { credits: restored, creditsSpent: -restored }) });
                tx.update(debit.ref, { status: 'refunded', refundTransactionId: refund.id });
            }
            if (service === 'voiceClone' && avatar.exists && avatar.get('userId') === uid && !avatar.get('deleting')) {
                tx.update(avatar.ref, { 'training.voice.lastCloneFailure': {
                        sampleKey: row.get('sample').split(/[?#]/, 1)[0], reason: rejected,
                    } });
            }
            tx.update(ref, { state: 'refunded', reason: rejected, completedAt: stamp() });
            tx.update(marker, { active: admin.firestore.FieldValue.delete() });
            return { status: 'refunded', voiceId: null, reason: rejected };
        }
        const patch = { ['training.' + freeFlag(service)]: true };
        if (service === 'voiceClone') {
            if (!voiceId)
                throw new Error('Missing voice confirmation');
            patch['training.voice.elevenVoiceId'] = voiceId;
            patch['training.voice.cloneVoiceId'] = voiceId;
            if (!avatar.get('training.voice.legacyPreparedVoice') && (0, preparedContent_1.preparedVoice)(avatar)) {
                patch['training.voice.legacyPreparedVoice'] = (0, preparedContent_1.preparedVoice)(avatar);
            }
            patch['training.voice.lastCloneFailure'] = admin.firestore.FieldValue.delete();
            patch['training.voice.activeUrl'] = row.get('sample');
            patch['training.voice.candidates'] = (_b = avatar.get('audioUrls')) !== null && _b !== void 0 ? _b : [];
        }
        const key = row.get('recordingKey');
        if (service === 'voiceClonePreview' && key) {
            const clip = { path: row.get('previewPath'), ...(row.get('renderKey') && { renderKey: row.get('renderKey') }) };
            tx.set(avatar.ref.collection('preparedAudio').doc(key), clip);
            if (!row.get('audition') && row.get('recordingText')) {
                tx.set((0, preparedContent_1.approvedRecordingRef)(avatar, row.get('answerId'), row.get('recordingText')), clip);
            }
            if (row.get('approveDefault') && !((_c = avatar.get('greetingText')) === null || _c === void 0 ? void 0 : _c.trim()) && (0, preparedContent_1.preparedVoice)(avatar) === row.get('recordingVoice')) {
                patch.greetingText = row.get('recordingText');
            }
        }
        tx.update(avatar.ref, patch);
        tx.update(marker, { used: true, active: admin.firestore.FieldValue.delete(), ...(voiceId && { voiceId }) });
        tx.update(ref, { state: 'ready', completedAt: stamp(), ...(voiceId && { voiceId }) });
        return { status: 'ready', voiceId: voiceId !== null && voiceId !== void 0 ? voiceId : null, ...(row.get('previewPath') && { previewPath: row.get('previewPath') }) };
    });
}
// The same transaction is used after a lost client connection. A crashed function/worker
// retains its reservation for longer than either runtime's maximum execution duration.
async function reconcileTraining(row, now) {
    const provider = row.get('providerStatus');
    if (provider === 'ready')
        return finish(row.ref);
    if (provider === 'failed')
        return finish(row.ref, undefined, 'provider_failed');
    if (now - row.createTime.toMillis() > 30 * 60000)
        return finish(row.ref, undefined, 'confirmation_expired');
    return status(row);
}
exports.generateAvatarTraining = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 300,
    secrets: ['ELEVENLABS_API_KEY', 'ELEVEN_TTS_MODEL'] }, async ({ auth, data }) => {
    var _a, _b, _c, _d, _e;
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in first.');
    const uid = auth.uid, { avatarId, service, requestId, sample, dynamicsId } = data !== null && data !== void 0 ? data : {};
    if (!(0, mediaPricing_1.validMediaId)(avatarId) || typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(requestId) ||
        !['voiceClone', 'dynamics', 'voiceClonePreview'].includes(service) || (service === 'dynamics' && !(0, mediaPricing_1.validMediaId)(dynamicsId))) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid training request.');
    }
    const db = admin.firestore(), marker = slot(uid, avatarId, service);
    const user = db.collection('users').doc(uid);
    const ref = db.collection('avatarTrainingPayments').doc(uid).collection('requests').doc(requestId);
    const ticket = (0, crypto_1.randomUUID)();
    let legacyClone;
    const claim = await db.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
        const avatar = await (0, serviceCredits_1.ownedAvatar)(tx, uid, avatarId);
        const answerId = (_b = (_a = data.parameters) === null || _a === void 0 ? void 0 : _a.answerId) !== null && _b !== void 0 ? _b : null;
        const audition = service === 'voiceClonePreview' && ((_c = data.parameters) === null || _c === void 0 ? void 0 : _c.audition) === true;
        const render = service === 'voiceClonePreview' ? (0, preparedContent_1.speechSettings)(avatar) : undefined;
        if (audition && (answerId || typeof data.parameters.renderKey !== 'string'))
            throw new https_1.HttpsError('invalid-argument', 'Invalid preview.');
        if (answerId !== null && (service !== 'voiceClonePreview' || !(0, mediaPricing_1.validMediaId)(answerId)))
            throw new https_1.HttpsError('invalid-argument', 'Invalid answer.');
        const previous = await tx.get(ref);
        if (previous.exists) {
            if (previous.get('avatarId') !== avatarId || previous.get('service') !== service || ((_d = previous.get('answerId')) !== null && _d !== void 0 ? _d : null) !== answerId ||
                (service === 'voiceClone' && previous.get('sample') && previous.get('sample') !== sample &&
                    mediaPath(previous.get('sample'), avatarId, uid) !== mediaPath(sample, avatarId, uid)) ||
                (!!previous.get('audition') !== audition) ||
                (previous.get('renderKey') && ((_e = data.parameters) === null || _e === void 0 ? void 0 : _e.renderKey) && previous.get('renderKey') !== data.parameters.renderKey) ||
                (previous.get('recordingKey') && previous.get('recordingKey') !== (audition ?
                    (0, preparedContent_1.auditionRef)(avatar, String(data.parameters.text), data.parameters.renderKey) :
                    (0, preparedContent_1.recordingRef)(avatar, answerId, String((_f = data.parameters) === null || _f === void 0 ? void 0 : _f.text), String((_g = data.parameters) === null || _g === void 0 ? void 0 : _g.voiceId))).id) ||
                previous.get('dynamicsId') !== (dynamicsId !== null && dynamicsId !== void 0 ? dynamicsId : null))
                throw new https_1.HttpsError('already-exists', 'Different training request.');
            return { previous };
        }
        let path = '';
        let price;
        let previewPath;
        let recordingKey;
        let assets;
        if (service === 'voiceClonePreview') {
            const { voiceId, text, stability, similarity } = (_h = data.parameters) !== null && _h !== void 0 ? _h : {};
            if (typeof voiceId !== 'string' || !voiceId.trim() || ![avatar.get('training.voice.cloneVoiceId'),
                avatar.get('training.voice.elevenVoiceId')].includes(voiceId) || typeof text !== 'string' || !text.trim() ||
                ![stability, similarity].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) {
                throw new https_1.HttpsError('failed-precondition', 'Select a saved voice and enter preview text');
            }
            const savedText = answerId ? (await tx.get(avatar.ref.collection('preparedAnswers').doc(answerId))).get('answer') : avatar.get('greetingText');
            if ((!audition && (answerId || (savedText === null || savedText === void 0 ? void 0 : savedText.trim())) && (savedText === null || savedText === void 0 ? void 0 : savedText.trim()) !== text.trim()) || voiceId !== (0, preparedContent_1.preparedVoice)(avatar) ||
                (audition && text.trim().length > 300) || (data.parameters.renderKey != null && data.parameters.renderKey !== render.renderKey)) {
                throw new https_1.HttpsError('failed-precondition', 'Save the current text and voice first.');
            }
            const audio = audition ? (0, preparedContent_1.auditionRef)(avatar, text, render.renderKey) : (0, preparedContent_1.recordingRef)(avatar, answerId, text, voiceId);
            recordingKey = audio.id;
            const ready = audition ? await tx.get(audio) : await (0, preparedContent_1.approvedRecording)(tx, avatar, answerId, text);
            if (ready.exists && (!data.parameters.replaceVersion || ready.get('renderKey') === render.renderKey || audition)) {
                return { savedPath: String(ready.get('path')) };
            }
            if (data.parameters.replaceVersion && (!data.parameters.renderKey || !ready.exists ||
                data.parameters.replaceVersion !== (0, mediaPricing_1.mediaKey)([avatar.id, ready.get('path')]))) {
                throw new https_1.HttpsError('aborted', 'Recording changed.');
            }
            const ownClone = await tx.get(slot(uid, avatarId, 'voiceClone'));
            if (ownClone.get('voiceId') === voiceId || await (legacyClone !== null && legacyClone !== void 0 ? legacyClone : (legacyClone = isLegacyClone(voiceId, avatarId)))) {
                await requireVoicePremium(tx, uid);
            }
            price = (0, campaignPrices_1.preparedAudioPrice)(text, answerId);
            previewPath = 'avatars/' + avatarId + '/voice_previews/' + (0, mediaPricing_1.mediaKey)([uid, requestId]) + '.mp3';
        }
        else if (service === 'voiceClone') {
            if (typeof sample !== 'string' || !((_j = avatar.get('audioUrls')) === null || _j === void 0 ? void 0 : _j.includes(sample))) {
                throw new https_1.HttpsError('failed-precondition', 'Select a saved voice sample.');
            }
            path = mediaPath(sample, avatarId, uid);
            await requireVoicePremium(tx, uid);
            if (data.voiceConsentVersion !== voiceConsentVersion)
                throw new https_1.HttpsError('failed-precondition', 'VOICE_CONSENT_REQUIRED');
            price = voiceCloneCredits;
        }
        else {
            price = dynamicsCredits;
            assets = { imagePath: mediaPath(avatar.get('avatarImageUrl'), avatarId, uid),
                videoPath: mediaPath(avatar.get('training.heroVideoUrl'), avatarId, uid) };
        }
        const previousSlot = await tx.get(marker);
        if (previousSlot.get('active'))
            throw new https_1.HttpsError('aborted', 'Generation in progress.');
        const used = previousSlot.get('used') === true || avatar.get('training.' + freeFlag(service)) === true;
        const credits = service === 'dynamics' && !used ? 0 : price;
        const accepted = data.creditUnit === 'cent' ? data.maxCredits :
            service === 'dynamics' && Number.isSafeInteger(data.maxCredits) ? data.maxCredits * 10 : 0;
        if (credits && accepted !== price)
            throw new https_1.HttpsError('failed-precondition', 'CONFIRM_CREDITS');
        const debit = user.collection('transactions').doc();
        if (credits) {
            const profile = await tx.get(user);
            const balance = (0, centWallet_1.walletAmount)(profile.data());
            if (balance < credits)
                throw new https_1.HttpsError('failed-precondition', 'NOT_ENOUGH_CREDITS');
            const debitFields = (0, marketWallet_1.debitWallet)(profile.data(), credits);
            tx.update(user, debitFields);
            tx.create(debit, { userId: uid, avatarId, service, credits, earnedUsed: (0, marketWallet_1.earnedBalance)(profile.data()) - debitFields.redeemableCredits, creditUnit: 'cent', type: 'service_spent', generationRequestId: requestId,
                status: 'completed', createdAt: stamp(), metadata: service === 'dynamics' ? { dynamicsId } : { reason: service === 'voiceClone' ? 'cloneVoice' : service } });
        }
        tx.set(marker, { used, active: requestId }, { merge: true });
        tx.create(ref, { avatarId, service, dynamicsId: dynamicsId !== null && dynamicsId !== void 0 ? dynamicsId : null, state: 'trainingRunning', createdAt: stamp(), credits, creditUnit: 'cent',
            ...(service === 'voiceClone' && { voiceConsent: { version: voiceConsentVersion, acceptedAt: stamp(), uid, samplePath: path } }),
            ticketHash: (0, mediaPricing_1.mediaKey)([ticket]), ...(credits && { transactionId: debit.id }), ...(path && { sample }), ...(previewPath && { previewPath, recordingKey, answerId,
                renderKey: render.renderKey, audition, approveDefault: !audition && !answerId && !((_k = avatar.get('greetingText')) === null || _k === void 0 ? void 0 : _k.trim()),
                recordingText: data.parameters.text.trim(), recordingVoice: data.parameters.voiceId }), ...assets });
        return { path, previewPath, render, oldVoice: previousSlot.get('voiceId'), dialect: avatar.get('training.voice.dialect') };
    });
    if (claim.savedPath)
        return { status: 'ready', previewPath: claim.savedPath };
    if (claim.previous)
        return reconcileTraining(claim.previous, Date.now());
    if (service === 'dynamics') {
        // Only the worker can confirm completion. An ambiguous handoff is polled until its lease expires.
        try {
            const response = await fetch(process.env.DYNAMICS_API_URL || dynamicsUrl, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(40000),
                body: JSON.stringify({ project: (0, config_1.activeProjectId)(), avatar_id: avatarId, user_id: uid, request_id: requestId, ticket,
                    dynamics_id: dynamicsId, parameters: (_a = data.parameters) !== null && _a !== void 0 ? _a : {} }),
            });
            if (response.status >= 400 && response.status < 500)
                return finish(ref, undefined, 'provider_rejected');
        }
        catch ( /* The worker may already be running. */_f) { /* The worker may already be running. */ }
        return { status: 'trainingRunning', voiceId: null };
    }
    if (claim.previewPath) {
        const { text, voiceId } = data.parameters;
        const { stability, similarity, speed, language } = claim.render;
        try {
            const response = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + encodeURIComponent(voiceId), {
                method: 'POST', headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
                body: JSON.stringify({ text: text.trim(), model_id: process.env.ELEVEN_TTS_MODEL || 'eleven_multilingual_v2',
                    ...(language && { language_code: language }), voice_settings: { stability, similarity_boost: similarity, speed } }), signal: AbortSignal.timeout(90000),
            });
            if (!response.ok || !((_b = response.headers.get('content-type')) === null || _b === void 0 ? void 0 : _b.startsWith('audio/')))
                throw new Error('No preview audio');
            const bytes = Buffer.from(await response.arrayBuffer());
            if (!bytes.length)
                throw new Error('Empty preview');
            await admin.storage().bucket().file(claim.previewPath).save(bytes, { resumable: false,
                metadata: { contentType: 'audio/mpeg', cacheControl: 'private,max-age=300', metadata: { firebaseStorageDownloadTokens: (0, crypto_1.randomUUID)() } } });
        }
        catch (_g) {
            return finish(ref, undefined, 'preview_unconfirmed');
        }
        return finish(ref);
    }
    let voiceId;
    const headers = { 'xi-api-key': process.env.ELEVENLABS_API_KEY };
    let failure = 'sample_unavailable';
    try {
        const [bytes] = await admin.storage().bucket().file(claim.path).download();
        if (!bytes.length)
            return finish(ref, undefined, 'sample_unavailable');
        const filename = claim.path.split('/').pop() || 'sample';
        const types = { m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav',
            aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm' };
        const type = types[filename.split('.').pop().toLowerCase()] || 'application/octet-stream';
        const body = new FormData();
        body.set('name', 'avatar_' + avatarId);
        body.set('files', new Blob([new Uint8Array(bytes)], { type }), filename);
        // The clone endpoint accepts language labels. Tempo and similarity are synthesis settings.
        const language = typeof claim.dialect === 'string' && claim.dialect.match(/^([a-z]{2,3})(?:[-_][a-zA-Z]{2,4})?$/);
        if (language)
            body.set('labels', JSON.stringify({ language: language[1] }));
        failure = 'provider_unconfirmed';
        const response = await fetch('https://api.elevenlabs.io/v1/voices/add', {
            method: 'POST', headers, body, signal: AbortSignal.timeout(120000),
        });
        if (!response.ok) {
            const error = await response.json().catch(() => null);
            const code = (_d = (_c = error === null || error === void 0 ? void 0 : error.detail) === null || _c === void 0 ? void 0 : _c.status) !== null && _d !== void 0 ? _d : (_e = error === null || error === void 0 ? void 0 : error.detail) === null || _e === void 0 ? void 0 : _e.code;
            // Store machine codes only. Provider messages can contain private filenames or account data.
            const suffix = typeof code === 'string' && /^[a-z][a-z_]{1,63}$/.test(code) ? '_' + code : '';
            return finish(ref, undefined, 'provider_http_' + response.status + suffix);
        }
        const result = await response.json();
        if (typeof result.voice_id !== 'string' || !result.voice_id.trim())
            return finish(ref, undefined, 'provider_unconfirmed');
        voiceId = result.voice_id;
    }
    catch (_h) {
        return finish(ref, undefined, failure);
    }
    const result = await finish(ref, voiceId);
    if (result.status === 'ready' && claim.oldVoice && claim.oldVoice !== voiceId) {
        // Only delete a previously server-recorded clone. Profile IDs can also denote shared catalogue voices.
        try {
            await fetch('https://api.elevenlabs.io/v1/voices/' + encodeURIComponent(claim.oldVoice), { method: 'DELETE', headers, signal: AbortSignal.timeout(10000) });
        }
        catch ( /* The new clone is committed and usable. */_j) { /* The new clone is committed and usable. */ }
    }
    return result;
});
//# sourceMappingURL=avatarTraining.js.map