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
exports.generateAvatarTraining = exports.cleanupPrivateVoiceSample = exports.removePrivateVoiceSample = exports.retireAvatarVoices = void 0;
exports.assertTrainingIdle = assertTrainingIdle;
exports.clearTrainingContent = clearTrainingContent;
exports.removeOwnedClone = removeOwnedClone;
exports.retireTrainingSlots = retireTrainingSlots;
exports.verifyLiveVoice = verifyLiveVoice;
exports.stalledDynamicsDispatch = stalledDynamicsDispatch;
exports.reconcileTraining = reconcileTraining;
const preparedContent_1 = require("./preparedContent");
const campaignPrices_1 = require("./campaignPrices");
const marketWallet_1 = require("./marketWallet");
const centWallet_1 = require("./centWallet");
const admin = __importStar(require("firebase-admin"));
const crypto_1 = require("crypto");
const promises_1 = require("node:fs/promises");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const trackDuration_1 = require("./trackDuration");
const https_1 = require("firebase-functions/v2/https");
const firestore_1 = require("firebase-functions/v2/firestore");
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
const dispatchLeaseMs = 30000; // reserve_dispatch in modal_dynamics.py
const dispatchTimeoutMs = 40000;
const trainingExpiryMs = 30 * 60000;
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
// Claims read the same avatar and write their reservation in one transaction.
// Once deleting is set, no new training can start. Do not remove a prefix
// while an earlier worker is still allowed to upload to it.
async function assertTrainingIdle(tx, uid, avatarId) {
    const reservations = await tx.getAll(slot(uid, avatarId, 'voiceClonePreview'), slot(uid, avatarId, 'voiceClone'), slot(uid, avatarId, 'dynamics'));
    if (reservations.some(row => row.get('active'))) {
        throw new https_1.HttpsError('aborted', 'Generation in progress.');
    }
}
// After the deletion lock, remove private rendering inputs from completed
// orders. Keep the financial record, consent evidence and provider status.
async function clearTrainingContent(uid, avatarId) {
    const requests = admin.firestore().collection('avatarTrainingPayments').doc(uid).collection('requests');
    const fields = ['recordingText', 'recordingVoice', 'voiceId', 'sample', 'voiceSelection', 'imagePath', 'videoPath', 'previewPath', 'dynamicsSource', 'dynamicsSettings'];
    const orders = requests.where('avatarId', '==', avatarId).select('state', ...fields);
    for await (const row of orders.stream()) {
        if (row.get('state') === 'trainingRunning')
            throw new https_1.HttpsError('aborted', 'Generation in progress.');
        const present = fields.filter(key => row.get(key) !== undefined);
        if (present.length)
            await row.ref.update(Object.fromEntries(present.map(key => [key, admin.firestore.FieldValue.delete()])));
    }
}
// Only the server-owned slot establishes clone ownership. Retiring a voice
// and recording the provider cleanup are a single Firestore operation.
async function removeOwnedClone(uid, avatarId) {
    const marker = slot(uid, avatarId, 'voiceClone');
    await marker.firestore.runTransaction(async (tx) => {
        const saved = await tx.get(marker);
        const voice = saved.get('voiceId');
        if (voice)
            tx.update(marker, { voiceId: admin.firestore.FieldValue.delete(),
                retiredVoices: admin.firestore.FieldValue.arrayUnion(voice) });
    });
}
// Use an opaque, server-generated name to recognize a lost creation response.
// Never infer ownership from a display name, an avatar ID or a legacy order.
async function locateUnconfirmed(marker, names) {
    var _a;
    const current = await marker.get();
    const wanted = names.filter(name => {
        var _a;
        return /^hauau_[a-f0-9]{32}$/.test(name) &&
            ((_a = current.get('unconfirmedClones')) === null || _a === void 0 ? void 0 : _a.includes(name));
    });
    if (!wanted.length)
        return;
    if (!process.env.ELEVENLABS_API_KEY)
        throw Error('Voice lookup unavailable');
    const response = await fetch('https://api.elevenlabs.io/v1/voices', {
        headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY }, signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    if (!response.ok)
        throw Error('Voice lookup unavailable');
    const { voices } = await response.json();
    let unresolved = false;
    for (const name of wanted) {
        const matches = voices.filter(voice => voice.name === name);
        const voice = (_a = matches[0]) === null || _a === void 0 ? void 0 : _a.voice_id;
        if (matches.length !== 1 || matches[0].category !== 'cloned' ||
            typeof voice !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(voice)) {
            unresolved = true;
            continue;
        }
        await marker.firestore.runTransaction(async (tx) => {
            var _a;
            const row = await tx.get(marker);
            if (!((_a = row.get('unconfirmedClones')) === null || _a === void 0 ? void 0 : _a.includes(name)))
                return;
            if (row.get('voiceId') === voice)
                throw Error('Voice still active');
            tx.update(marker, { unconfirmedClones: admin.firestore.FieldValue.arrayRemove(name),
                retiredVoices: admin.firestore.FieldValue.arrayUnion(voice) });
        });
    }
    if (unresolved)
        throw Error('Voice lookup pending');
}
// A used-only slot is private avatar state. Keep the provider's retirement
// queue until its last operation has actually succeeded.
function hasPendingVoice(row) {
    var _a, _b;
    return row.get('voiceId') || ((_a = row.get('retiredVoices')) === null || _a === void 0 ? void 0 : _a.length) || ((_b = row.get('unconfirmedClones')) === null || _b === void 0 ? void 0 : _b.length);
}
async function retireTrainingSlots(uid, avatarId) {
    const refs = ['voiceClonePreview', 'voiceClone', 'dynamics'].map(service => slot(uid, avatarId, service));
    await refs[0].firestore.runTransaction(async (tx) => {
        const slots = await tx.getAll(...refs);
        for (const row of slots) {
            if (!row.exists)
                continue;
            if (row.get('active') || row.get('voiceId'))
                throw Error('Avatar retirement incomplete');
            if (!hasPendingVoice(row))
                tx.delete(row.ref);
            else if (!row.get('removeWhenEmpty'))
                tx.update(row.ref, { removeWhenEmpty: true });
        }
    });
}
// A failed provider request must not strand an avatar in the deleting state.
// The same cleanup covers replacement and a clone returned after deletion.
exports.retireAvatarVoices = (0, firestore_1.onDocumentWritten)({
    document: 'avatarTrainingSlots/{slot}', region: 'us-central1', retry: true,
    secrets: ['ELEVENLABS_API_KEY'],
}, async (event) => {
    var _a, _b, _c, _d, _e;
    const marker = (_a = event.data) === null || _a === void 0 ? void 0 : _a.after;
    if (!(marker === null || marker === void 0 ? void 0 : marker.exists))
        return;
    const before = (_b = event.data) === null || _b === void 0 ? void 0 : _b.before;
    const pending = ((_c = marker.get('unconfirmedClones')) !== null && _c !== void 0 ? _c : []).filter((name) => { var _a; return !((_a = before === null || before === void 0 ? void 0 : before.get('unconfirmedClones')) === null || _a === void 0 ? void 0 : _a.includes(name)); });
    let failed = false;
    if (pending.length) {
        try {
            await locateUnconfirmed(marker.ref, pending);
        }
        catch (_f) {
            failed = true;
        }
    }
    for (const voice of (_d = marker.get('retiredVoices')) !== null && _d !== void 0 ? _d : []) {
        try {
            if (typeof voice !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(voice) || !process.env.ELEVENLABS_API_KEY) {
                throw Error('Voice deletion unavailable');
            }
            const current = await marker.ref.get();
            if (!((_e = current.get('retiredVoices')) === null || _e === void 0 ? void 0 : _e.includes(voice)))
                continue;
            if (current.get('voiceId') === voice)
                throw Error('Voice still active');
            const response = await fetch('https://api.elevenlabs.io/v1/voices/' + encodeURIComponent(voice), {
                method: 'DELETE', headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY }, signal: AbortSignal.timeout(10000),
            });
            if (!response.ok && response.status !== 404)
                throw Error('Voice deletion not confirmed');
            await marker.ref.update({ retiredVoices: admin.firestore.FieldValue.arrayRemove(voice) });
        }
        catch (_g) {
            failed = true;
        }
    }
    if (failed)
        throw Error('Voice deletion pending');
    if (marker.get('removeWhenEmpty'))
        await marker.ref.firestore.runTransaction(async (tx) => {
            const current = await tx.get(marker.ref);
            if (current.get('removeWhenEmpty') && !current.get('active') && !hasPendingVoice(current))
                tx.delete(marker.ref);
        });
});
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
    if (!avatarId || voice.name !== 'avatar_' + avatarId)
        throw new https_1.HttpsError('permission-denied', 'Private voice.');
    return true;
}
// A profile can select a voice, but cannot prove ownership of a clone.
async function verifyLiveVoice(voice, owner, avatarId) {
    var _a;
    if (!/^[a-zA-Z0-9_-]+$/.test(voice))
        throw new https_1.HttpsError('permission-denied', 'Invalid voice.');
    if (owner && avatarId) {
        const saved = await slot(owner, avatarId, 'voiceClone').get();
        if ((_a = saved.get('retiredVoices')) === null || _a === void 0 ? void 0 : _a.includes(voice))
            throw new https_1.HttpsError('permission-denied', 'Retired voice.');
        if (saved.get('voiceId') === voice)
            return;
        if (saved.get('voiceId') || saved.get('used'))
            avatarId = undefined;
    }
    await isLegacyClone(voice, avatarId);
}
function selectedSample(avatar, sample) {
    const urls = avatar.get('audioUrls');
    if (!Array.isArray(urls) || typeof sample !== 'string' || !urls.includes(sample))
        return false;
    const selected = avatar.get('training.voice.activeUrl');
    return sample === (urls.includes(selected) ? selected : urls[0]);
}
function sampleDigest(path) {
    var _a;
    return (_a = /\/audio\/sample_([a-f0-9]{64})\.(?:mp3|wav|aac|ogg|flac|m4a|webm)$/.exec(path)) === null || _a === void 0 ? void 0 : _a[1];
}
// Private recordings have no gallery row whose deletion could trigger release.
// Commit the exact object version and the profile change together. Never delete
// a file inside a transaction callback, which Firestore can run more than once.
exports.removePrivateVoiceSample = (0, https_1.onCall)({ region: 'us-central1' }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in first.');
    const { avatarId, sample, generation } = data !== null && data !== void 0 ? data : {};
    if (!(0, mediaPricing_1.validMediaId)(avatarId) || typeof sample !== 'string')
        throw new https_1.HttpsError('invalid-argument', 'Invalid sample.');
    const uid = auth.uid, bucket = admin.storage().bucket(), path = mediaPath(sample, avatarId, uid);
    const prefix = path.startsWith('avatars/') ? 'avatars/' + avatarId + '/audio/' : 'users/' + uid + '/uploads/audio/';
    if (!path.startsWith(prefix) || !(0, mediaPricing_1.validMediaId)(path.slice(prefix.length))) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid sample.');
    }
    const digest = sampleDigest(path);
    const matches = (value) => (0, mediaDeletion_1.storageObjectPath)(value, bucket.name) === path;
    const changed = () => new https_1.HttpsError('failed-precondition', 'Recording changed.');
    // Legacy samples do not record a generation on the profile. Bind the first
    // observed version even if Firestore has to retry the transaction.
    let observed;
    await admin.firestore().runTransaction(async (tx) => {
        var _a, _b;
        const avatar = await (0, serviceCredits_1.ownedAvatar)(tx, uid, avatarId);
        const samples = (_a = avatar.get('audioUrls')) !== null && _a !== void 0 ? _a : [];
        if (!Array.isArray(samples))
            throw changed();
        if (!samples.includes(sample)) {
            if (samples.some(matches))
                throw changed();
            return; // A lost acknowledgement must not enqueue the same removal twice.
        }
        if (digest && (!generation || avatar.get('training.voice.sampleInfo.' + digest + '.generation') !== generation)) {
            throw changed();
        }
        const kept = samples.filter(value => !matches(value));
        const active = avatar.get('training.voice.activeUrl');
        const patch = {
            audioUrls: kept, 'training.voice.candidates': kept, updatedAt: Date.now(),
            'training.voice.activeUrl': kept.includes(active) ? active : (_b = kept[0]) !== null && _b !== void 0 ? _b : admin.firestore.FieldValue.delete(),
        };
        if (matches(avatar.get('training.voice.lastCloneFailure.sampleKey'))) {
            patch['training.voice.lastCloneFailure'] = admin.firestore.FieldValue.delete();
        }
        if (digest)
            patch['training.voice.sampleInfo.' + digest] = admin.firestore.FieldValue.delete();
        let version;
        try {
            const [meta] = await bucket.file(path).getMetadata();
            const tags = meta.metadata;
            if (!meta.generation || (generation && String(meta.generation) !== generation) ||
                (tags === null || tags === void 0 ? void 0 : tags.mediaId) || ((tags === null || tags === void 0 ? void 0 : tags.storageOwner) && tags.storageOwner !== uid) ||
                (digest && ((tags === null || tags === void 0 ? void 0 : tags.voiceSample) !== digest || (tags === null || tags === void 0 ? void 0 : tags.storageOwner) !== uid)))
                throw changed();
            version = String(meta.generation);
        }
        catch (error) {
            if (Number(error.code) !== 404)
                throw error;
        }
        if (observed !== undefined && observed !== (version !== null && version !== void 0 ? version : null))
            throw changed();
        observed = version !== null && version !== void 0 ? version : null;
        if (version) {
            const job = avatar.ref.collection('voiceSampleRemovals').doc();
            tx.create(job, { ownerUid: uid, path, generation: version });
            if (digest)
                patch['training.voice.removing.' + digest] = version;
        }
        tx.update(avatar.ref, patch);
    });
    return { status: 'removed' };
});
// A refunded FAQ or greeting may have uploaded bytes even if the save acknowledgement
// was lost. Pin only that upload's generation before running normal cleanup.
async function releaseRefundedRecording(job) {
    var _a, _b, _c;
    const avatar = job.ref.parent.parent, uid = job.get('ownerUid'), id = job.get('requestId');
    const path = job.get('path');
    if (path !== 'avatars/' + avatar.id + '/voice_previews/' + (0, mediaPricing_1.mediaKey)([uid, id]) + '.mp3')
        return;
    const [order, links, current] = await Promise.all([
        avatar.firestore.collection('avatarTrainingPayments').doc(uid).collection('requests').doc(id).get(),
        avatar.collection('preparedAudio').where('path', '==', path).limit(1).get(),
        job.ref.get(),
    ]);
    const sameJob = (_a = current.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(job.createTime);
    if (!sameJob || !links.empty || order.get('state') !== 'refunded' ||
        order.get('avatarId') !== avatar.id || order.get('previewPath') !== path ||
        order.get('answerUpload') !== job.get('answerUpload')) {
        // The creation event outlives both the order's previewPath and the job.
        // Sweep only this event's private backups, never start another removal.
        await (0, mediaDeletion_1.releasePrivateRecording)(sameJob ? current : job, admin.storage().bucket(), true);
        return;
    }
    const bucket = admin.storage().bucket();
    let pinned = current;
    if (!current.get('generation')) {
        const [meta] = await bucket.file(path).getMetadata().catch(error => {
            if (Number(error.code) !== 404)
                throw error;
            // An interrupted save can become visible after the refund. Keep the
            // existing retry job through the generation call's execution window.
            if (Date.now() < job.createTime.toMillis() + 300000)
                throw Error('Awaiting FAQ upload or greeting');
            return [undefined];
        });
        if (!(meta === null || meta === void 0 ? void 0 : meta.generation) || ((_b = meta.metadata) === null || _b === void 0 ? void 0 : _b.answerUpload) !== job.get('answerUpload'))
            return;
        await job.ref.update({ generation: String(meta.generation) }, { lastUpdateTime: current.updateTime });
        pinned = await job.ref.get();
    }
    // Redelivery must resume any backup cleanup after a partial release.
    if (((_c = pinned.createTime) === null || _c === void 0 ? void 0 : _c.isEqual(job.createTime)) && pinned.get('generation')) {
        await (0, mediaDeletion_1.releasePrivateRecording)(pinned, bucket);
    }
    else {
        await (0, mediaDeletion_1.releasePrivateRecording)(job, bucket, true);
    }
}
exports.cleanupPrivateVoiceSample = (0, firestore_1.onDocumentCreated)({
    document: 'avatars/{avatarId}/voiceSampleRemovals/{jobId}', region: 'us-central1', retry: true, timeoutSeconds: 540,
}, async (event) => {
    const job = event.data;
    if (!job)
        return;
    if (job.get('answerUpload'))
        await releaseRefundedRecording(job);
    else
        await (0, mediaDeletion_1.releasePrivateRecording)(job, admin.storage().bucket());
    const avatar = job.ref.parent.parent, digest = sampleDigest(job.get('path'));
    await avatar.firestore.runTransaction(async (tx) => {
        var _a;
        const [pending, current] = await tx.getAll(job.ref, avatar);
        if (!((_a = pending.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(job.createTime)))
            return;
        if (digest && current.get('userId') === job.get('ownerUid') &&
            current.get('training.voice.removing.' + digest) === job.get('generation')) {
            tx.update(avatar, { ['training.voice.removing.' + digest]: admin.firestore.FieldValue.delete() });
        }
        tx.delete(job.ref);
    });
});
function voiceSelection(avatar, path) {
    const digest = sampleDigest(path);
    return (0, mediaPricing_1.mediaKey)([avatar.get('training.voice.activeUrl'), avatar.get('training.voice.useOwnVoice'), avatar.get('training.voice.elevenVoiceId'),
        avatar.get('training.voice.cloneVoiceId'), digest && avatar.get('training.voice.sampleInfo.' + digest + '.generation')]);
}
// Private profile recordings are never gallery tracks. Check the reserved
// object, then decode the same generation that will be sent for cloning.
async function recordingBytes(path, uid, avatarId, info) {
    var _a, _b, _c, _d;
    const bucket = admin.storage().bucket(), digest = sampleDigest(path);
    if (!digest)
        return (await bucket.file(path).download())[0];
    if (!path.startsWith('avatars/' + avatarId + '/audio/') || !(info === null || info === void 0 ? void 0 : info.generation) || !Number.isSafeInteger(info.size) ||
        info.size <= 0 || info.size >= 50 * 1024 * 1024)
        throw Error('Invalid recording.');
    const file = bucket.file(path);
    const [meta] = await file.getMetadata();
    if (String(meta.generation) !== info.generation || Number(meta.size) !== info.size ||
        ((_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.voiceSample) !== digest || ((_b = meta.metadata) === null || _b === void 0 ? void 0 : _b.storageOwner) !== uid ||
        ((_c = meta.metadata) === null || _c === void 0 ? void 0 : _c.storageKey) !== (0, crypto_1.createHash)('sha256').update(path).digest('hex') || !((_d = meta.contentType) === null || _d === void 0 ? void 0 : _d.startsWith('audio/'))) {
        throw Error('Recording changed.');
    }
    const folder = await (0, promises_1.mkdtemp)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'hauau-sample-'));
    try {
        const destination = (0, node_path_1.join)(folder, 'sample');
        await bucket.file(path, { generation: info.generation }).download({ destination, decompress: false });
        await (0, trackDuration_1.inspectTrackFile)(destination, false);
        const bytes = await (0, promises_1.readFile)(destination);
        if ((0, crypto_1.createHash)('sha256').update(bytes).digest('hex') !== digest)
            throw Error('Recording changed.');
        return bytes;
    }
    finally {
        await (0, promises_1.rm)(folder, { recursive: true, force: true });
    }
}
// Check the same owner, scope and file incarnation as avatarPreparedContent.
// The Firestore update time also distinguishes deletion and reuse of the ID.
async function answerVersion(tx, avatar, id, text) {
    const answer = await tx.get(avatar.ref.collection('preparedAnswers').doc(id));
    if (!answer.exists || answer.get('ownerId') !== avatar.get('userId') ||
        answer.get('answer') !== text || !answer.updateTime)
        return null;
    let scope;
    try {
        scope = (0, preparedContent_1.parseScope)(answer.get('scope'));
    }
    catch (_a) {
        return null;
    }
    if (answer.get('scopeKey') !== (0, preparedContent_1.scopeKey)(scope))
        return null;
    if (scope) {
        const file = await tx.get(avatar.ref.collection(mediaPricing_1.mediaFolders[scope.mediaType]).doc(scope.documentId));
        if (!file.createTime || (file.get('id') || file.id) !== scope.mediaId ||
            answer.get('sourceVersion') !== file.createTime.seconds + '.' + file.createTime.nanoseconds)
            return null;
    }
    else if (answer.get('sourceVersion') !== 'avatar')
        return null;
    return answer.updateTime;
}
async function finish(ref, voiceId, reason, cancel) {
    return ref.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d;
        let failure = reason;
        const row = await tx.get(ref);
        if (cancel && (!row.exists || row.get('service') !== 'dynamics' ||
            row.get('avatarId') !== cancel.avatarId || row.get('dynamicsId') !== cancel.dynamicsId)) {
            throw new https_1.HttpsError('failed-precondition', 'Training request changed.');
        }
        if (row.get('state') !== 'trainingRunning')
            return status(row);
        const uid = ref.parent.parent.id, avatarId = row.get('avatarId'), service = row.get('service');
        const marker = slot(uid, avatarId, service);
        const [avatar, erasure] = await tx.getAll(ref.firestore.collection('avatars').doc(avatarId), ref.firestore.collection('accountErasures').doc(uid));
        // The reconciliation query can predate publication. Decide from the
        // transaction snapshot, including after a concurrent provider commit.
        if (service === 'dynamics' && row.get('providerStatus') === 'ready')
            failure = undefined;
        if (failure === 'provider_rejected' && (row.get('workerStarted') || row.get('dispatchAccepted') ||
            row.get('dispatchClaim') || row.get('dispatchRecoveredAt'))) {
            return status(row);
        }
        if (cancel) {
            if (avatar.get('userId') !== uid || avatar.get('deleting'))
                throw new https_1.HttpsError('permission-denied', 'Owner required.');
            // Only a worker with the atomic upload gate can safely be stopped.
            if (row.get('providerStatus') === 'ready')
                failure = undefined;
            else if (row.get('providerStatus') === 'failed')
                failure = 'provider_failed';
            else if ((row.get('workerStarted') && !row.get('cancelBeforeUpload')) || row.get('uploadStarted'))
                return status(row);
        }
        const current = await tx.get(marker);
        if (current.get('active') !== ref.id)
            throw new Error('Training reservation mismatch');
        const staleRecording = service === 'voiceClonePreview' && row.get('renderKey') && !row.get('audition') &&
            avatar.exists && (0, preparedContent_1.speechSettings)(avatar).renderKey !== row.get('renderKey');
        const available = !erasure.exists && avatar.get('userId') === uid && !avatar.get('deleting');
        if (!failure && available && !staleRecording && service === 'voiceClonePreview' && row.get('answerId')) {
            const currentAnswer = await answerVersion(tx, avatar, row.get('answerId'), row.get('recordingText'));
            const expected = row.get('answerVersion');
            if (!currentAnswer || (expected ? !currentAnswer.isEqual(expected) :
                currentAnswer.toMillis() > row.createTime.toMillis()))
                failure = 'answer_changed';
        }
        // Auditions have independent text. A saved greeting that was cleared while
        // synthesis ran must not be reinterpreted as a new default greeting.
        if (!failure && available && service === 'voiceClonePreview' && !row.get('answerId') &&
            !row.get('audition') && row.get('recordingText')) {
            const greeting = String((_a = avatar.get('greetingText')) !== null && _a !== void 0 ? _a : '').trim();
            if (greeting ? greeting !== row.get('recordingText') : !row.get('approveDefault'))
                failure = 'greeting_changed';
        }
        const changedSample = service === 'voiceClone' && (!selectedSample(avatar, row.get('sample')) ||
            (row.get('voiceSelection') && row.get('voiceSelection') !== voiceSelection(avatar, row.get('voiceConsent.samplePath'))));
        const rejected = failure || (!available ? 'avatar_unavailable' :
            staleRecording || changedSample ? 'voice_settings_changed' : null);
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
                const { changes, debtOffsetCents } = (0, marketWallet_1.serviceRefundPosting)(profile, restored, (_b = debit.get('earnedUsed')) !== null && _b !== void 0 ? _b : 0);
                tx.create(refund, { type: 'service_refund', userId: uid, avatarId, service, credits, debtOffsetCents,
                    ...(centUnit && { creditUnit: 'cent' }), generationRequestId: ref.id, originalTransactionId: debit.id, status: 'completed', createdAt: stamp(), reason: rejected });
                tx.update(user, changes);
                tx.update(debit.ref, { status: 'refunded', refundTransactionId: refund.id });
            }
            if (service === 'voiceClone' && available && !changedSample) {
                tx.update(avatar.ref, { 'training.voice.lastCloneFailure': {
                        sampleKey: row.get('sample').split(/[?#]/, 1)[0], reason: rejected,
                    } });
            }
            if (service === 'voiceClonePreview' && row.get('answerUpload')) {
                tx.create(avatar.ref.collection('voiceSampleRemovals').doc(), {
                    ownerUid: uid, requestId: ref.id, path: row.get('previewPath'), answerUpload: row.get('answerUpload'),
                });
            }
            tx.update(ref, { state: 'refunded', reason: rejected, completedAt: stamp() });
            const name = row.get('providerCloneName');
            const unknown = rejected === 'provider_unconfirmed' || rejected === 'confirmation_expired' ||
                /^provider_http_(408|5\d\d)(_|$)/.test(rejected);
            tx.update(marker, { active: admin.firestore.FieldValue.delete(),
                ...(service === 'voiceClone' && name && !voiceId && unknown &&
                    { unconfirmedClones: admin.firestore.FieldValue.arrayUnion(name) }),
                ...(voiceId && service === 'voiceClone' && { retiredVoices: admin.firestore.FieldValue.arrayUnion(voiceId) }) });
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
            patch['training.voice.candidates'] = (_c = avatar.get('audioUrls')) !== null && _c !== void 0 ? _c : [];
        }
        const key = row.get('recordingKey');
        if (service === 'voiceClonePreview' && key) {
            const clip = { path: row.get('previewPath'), ...(row.get('renderKey') && { renderKey: row.get('renderKey') }) };
            tx.set(avatar.ref.collection('preparedAudio').doc(key), clip);
            if (!row.get('audition') && row.get('recordingText')) {
                tx.set((0, preparedContent_1.approvedRecordingRef)(avatar, row.get('answerId'), row.get('recordingText')), clip);
            }
            if (row.get('approveDefault') && !((_d = avatar.get('greetingText')) === null || _d === void 0 ? void 0 : _d.trim()) && (0, preparedContent_1.preparedVoice)(avatar) === row.get('recordingVoice')) {
                patch.greetingText = row.get('recordingText');
            }
        }
        tx.update(avatar.ref, patch);
        const oldVoice = current.get('voiceId');
        tx.update(marker, { used: true, active: admin.firestore.FieldValue.delete(), ...(voiceId && { voiceId }),
            ...(service === 'voiceClone' && voiceId && oldVoice && oldVoice !== voiceId &&
                { retiredVoices: admin.firestore.FieldValue.arrayUnion(oldVoice) }) });
        tx.update(ref, { state: 'ready', completedAt: stamp(), ...(voiceId && { voiceId }) });
        return { status: 'ready', voiceId: voiceId !== null && voiceId !== void 0 ? voiceId : null, ...(row.get('previewPath') && { previewPath: row.get('previewPath') }) };
    });
}
async function dispatchDynamics(uid, requestId, avatarId, dynamicsId, parameters, ticket) {
    const body = JSON.stringify({ project: (0, config_1.activeProjectId)(), avatar_id: avatarId, user_id: uid, request_id: requestId,
        ticket, dynamics_id: dynamicsId, parameters });
    try {
        return await fetch(process.env.DYNAMICS_API_URL || dynamicsUrl, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(dispatchTimeoutMs), body,
        });
    }
    catch (_a) {
        return undefined; // A lost response does not establish that the worker failed.
    }
}
function stalledDynamicsDispatch(row, now) {
    var _a, _b;
    if (row.get('state') !== 'trainingRunning' || row.get('service') !== 'dynamics' ||
        !row.get('dispatchClaim') || row.get('dispatchAccepted') || row.get('workerStarted') ||
        row.get('providerStatus') || row.get('dispatchRecoveredAt') || !row.get('dynamicsSettings'))
        return false;
    const claimed = (_b = (_a = row.get('dispatchAt')) === null || _a === void 0 ? void 0 : _a.toMillis) === null || _b === void 0 ? void 0 : _b.call(_a);
    // Leave the worker its full 900 s runtime before the original refund deadline.
    return Number.isFinite(claimed) && now - claimed >= dispatchLeaseMs &&
        now - row.createTime.toMillis() + dispatchTimeoutMs + 900000 < trainingExpiryMs;
}
async function recoverDynamicsDispatch(ref, now) {
    const uid = ref.parent.parent.id, ticket = (0, crypto_1.randomUUID)();
    const order = await ref.firestore.runTransaction(async (tx) => {
        var _a, _b, _c;
        const current = await tx.get(ref);
        if (!stalledDynamicsDispatch(current, now))
            return;
        const avatarId = current.get('avatarId'), dynamicsId = current.get('dynamicsId');
        const marker = await tx.get(slot(uid, avatarId, 'dynamics'));
        if (marker.get('active') !== ref.id)
            return;
        let avatar;
        try {
            avatar = await (0, serviceCredits_1.ownedAvatar)(tx, uid, avatarId);
        }
        catch (error) {
            if (error instanceof https_1.HttpsError)
                return;
            throw error;
        }
        const previous = (_a = avatar.get('dynamics')) === null || _a === void 0 ? void 0 : _a[dynamicsId];
        if (current.get('dynamicsSource') !== (0, mediaPricing_1.mediaKey)([avatar.get('avatarImageUrl'), avatar.get('training.heroVideoUrl'), (_c = (_b = previous === null || previous === void 0 ? void 0 : previous.idleVideoUrl) !== null && _b !== void 0 ? _b : previous === null || previous === void 0 ? void 0 : previous.video_url) !== null && _c !== void 0 ? _c : '']))
            return;
        // Only the hash was persisted. Rotate it once on this same debit and
        // supersede the expired claim. Modal still gates execution on workerStarted.
        tx.update(ref, { ticketHash: (0, mediaPricing_1.mediaKey)([ticket]), dispatchRecoveredAt: stamp(),
            dispatchClaim: admin.firestore.FieldValue.delete(), dispatchAt: admin.firestore.FieldValue.delete() });
        return current;
    });
    if (order)
        await dispatchDynamics(uid, ref.id, order.get('avatarId'), order.get('dynamicsId'), order.get('dynamicsSettings'), ticket);
}
// The same transaction is used after a lost client connection. A crashed function/worker
// retains its reservation for longer than either runtime's maximum execution duration.
async function reconcileTraining(row, now) {
    const provider = row.get('providerStatus');
    if (provider === 'ready')
        return finish(row.ref);
    if (provider === 'failed')
        return finish(row.ref, undefined, 'provider_failed');
    if (now - row.createTime.toMillis() > trainingExpiryMs)
        return finish(row.ref, undefined, 'confirmation_expired');
    if (stalledDynamicsDispatch(row, now)) {
        await recoverDynamicsDispatch(row.ref, now);
        return status(await row.ref.get());
    }
    return status(row);
}
exports.generateAvatarTraining = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 300,
    secrets: ['ELEVENLABS_API_KEY', 'ELEVEN_TTS_MODEL'] }, async ({ auth, data }) => {
    var _a, _b, _c, _d;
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
    if (data.cancel === true) {
        if (service !== 'dynamics')
            throw new https_1.HttpsError('invalid-argument', 'Invalid cancellation.');
        return finish(ref, undefined, 'cancelled', { avatarId, dynamicsId });
    }
    const ticket = (0, crypto_1.randomUUID)();
    const providerCloneName = 'hauau_' + (0, mediaPricing_1.mediaKey)(['voiceClone', ticket]).slice(0, 32);
    let legacyClone;
    const claim = await db.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t;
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
            if (service === 'voiceClone' && previous.get('state') === 'ready' &&
                (!selectedSample(avatar, previous.get('sample')) || avatar.get('training.voice.elevenVoiceId') !== previous.get('voiceId'))) {
                return { superseded: true };
            }
            return { previous };
        }
        let path = '';
        let price;
        let previewPath;
        let recordingKey;
        let version = null;
        let assets;
        if (service === 'voiceClonePreview') {
            const { voiceId, text, stability, similarity } = (_h = data.parameters) !== null && _h !== void 0 ? _h : {};
            if (typeof voiceId !== 'string' || !voiceId.trim() || ![avatar.get('training.voice.cloneVoiceId'),
                avatar.get('training.voice.elevenVoiceId')].includes(voiceId) || typeof text !== 'string' || !text.trim() ||
                ![stability, similarity].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) {
                throw new https_1.HttpsError('failed-precondition', 'Select a saved voice and enter preview text');
            }
            if (answerId)
                version = await answerVersion(tx, avatar, answerId, text.trim());
            const greeting = answerId ? null : (_j = avatar.get('greetingText')) === null || _j === void 0 ? void 0 : _j.trim();
            if (!answerId && !audition && !greeting && data.parameters.defaultGreetingUsed === false)
                throw new https_1.HttpsError('failed-precondition', 'Greeting changed.');
            if ((!audition && (answerId ? !version : greeting && greeting !== text.trim())) || voiceId !== (0, preparedContent_1.preparedVoice)(avatar) ||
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
            if ((_k = ownClone.get('retiredVoices')) === null || _k === void 0 ? void 0 : _k.includes(voiceId))
                throw new https_1.HttpsError('permission-denied', 'Retired voice.');
            const current = ownClone.get('voiceId') === voiceId;
            const allowLegacy = !ownClone.get('voiceId') && !ownClone.get('used');
            if (!current && (legacyClone === null || legacyClone === void 0 ? void 0 : legacyClone.allowLegacy) !== allowLegacy) {
                legacyClone = { allowLegacy, result: isLegacyClone(voiceId, allowLegacy ? avatarId : undefined) };
            }
            if (current || await legacyClone.result) {
                await requireVoicePremium(tx, uid);
            }
            price = (0, campaignPrices_1.preparedAudioPrice)(text, answerId);
            previewPath = 'avatars/' + avatarId + '/voice_previews/' + (0, mediaPricing_1.mediaKey)([uid, requestId]) + '.mp3';
        }
        else if (service === 'voiceClone') {
            if (!selectedSample(avatar, sample)) {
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
            if (data.expectedHero != null && data.expectedHero !==
                (0, mediaPricing_1.mediaKey)([avatar.get('avatarImageUrl'), avatar.get('training.heroVideoUrl')])) {
                throw new https_1.HttpsError('failed-precondition', 'Training source changed.');
            }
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
        const answerUpload = previewPath && !audition ? (0, crypto_1.randomUUID)() : undefined;
        tx.set(marker, { used, active: requestId }, { merge: true });
        tx.create(ref, { avatarId, service, dynamicsId: dynamicsId !== null && dynamicsId !== void 0 ? dynamicsId : null, state: 'trainingRunning', createdAt: stamp(), credits, creditUnit: 'cent',
            ...(assets && { dynamicsSource: (0, mediaPricing_1.mediaKey)([avatar.get('avatarImageUrl'), avatar.get('training.heroVideoUrl'), (_r = (_o = (_m = (_l = avatar.get('dynamics')) === null || _l === void 0 ? void 0 : _l[dynamicsId]) === null || _m === void 0 ? void 0 : _m.idleVideoUrl) !== null && _o !== void 0 ? _o : (_q = (_p = avatar.get('dynamics')) === null || _p === void 0 ? void 0 : _p[dynamicsId]) === null || _q === void 0 ? void 0 : _q.video_url) !== null && _r !== void 0 ? _r : '']),
                dynamicsSettings: (_s = data.parameters) !== null && _s !== void 0 ? _s : {} }),
            ...(service === 'voiceClone' && { providerCloneName, voiceSelection: voiceSelection(avatar, path),
                voiceConsent: { version: voiceConsentVersion, acceptedAt: stamp(), uid, samplePath: path } }),
            ticketHash: (0, mediaPricing_1.mediaKey)([ticket]), ...(credits && { transactionId: debit.id }), ...(path && { sample }), ...(previewPath && { previewPath, recordingKey, answerId,
                renderKey: render.renderKey, audition, approveDefault: !audition && !answerId && !((_t = avatar.get('greetingText')) === null || _t === void 0 ? void 0 : _t.trim()),
                recordingText: data.parameters.text.trim(), recordingVoice: data.parameters.voiceId,
                ...(answerUpload && { answerUpload }), ...(version && { answerVersion: version }) }), ...assets });
        return { path, previewPath, answerUpload, render, dialect: avatar.get('training.voice.dialect'),
            selection: service === 'voiceClone' ? voiceSelection(avatar, path) : undefined,
            sampleInfo: sampleDigest(path) ? avatar.get('training.voice.sampleInfo.' + sampleDigest(path)) : undefined };
    });
    if (claim.superseded)
        return { status: 'superseded', voiceId: null };
    if (claim.savedPath)
        return { status: 'ready', previewPath: claim.savedPath };
    if (claim.previous) {
        const saved = claim.previous.get('dynamicsSettings');
        if (service === 'dynamics' && saved && data.parameters != null &&
            JSON.stringify(Object.entries(saved).sort()) !== JSON.stringify(Object.entries(data.parameters).sort())) {
            throw new https_1.HttpsError('already-exists', 'Different training settings.');
        }
        return reconcileTraining(claim.previous, Date.now());
    }
    if (service === 'dynamics') {
        // Reuse the same reservation and ticket. A lost acknowledgement must not cause another debit.
        const send = () => { var _a; return dispatchDynamics(uid, requestId, avatarId, dynamicsId, (_a = data.parameters) !== null && _a !== void 0 ? _a : {}, ticket); };
        const response = await send();
        if (!(response === null || response === void 0 ? void 0 : response.ok)) {
            const current = await ref.get();
            // Do not spend the retry on a live Modal lease. A later poll or the
            // scheduled reconciliation will take over an abandoned claim.
            if (current.get('state') !== 'trainingRunning' || current.get('dispatchClaim') || current.get('workerStarted') ||
                current.get('dispatchAccepted') || current.get('providerStatus') || current.get('dispatchRecoveredAt')) {
                return reconcileTraining(current, Date.now());
            }
            if (response && response.status >= 400 && response.status < 500 && response.status !== 408) {
                return finish(ref, undefined, 'provider_rejected');
            }
            await send();
        }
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
            if (!response.ok || !((_a = response.headers.get('content-type')) === null || _a === void 0 ? void 0 : _a.startsWith('audio/')))
                throw new Error('No preview audio');
            const bytes = Buffer.from(await response.arrayBuffer());
            if (!bytes.length)
                throw new Error('Empty preview');
            // Avoid uploading a delayed response for an erased owner. finish()
            // rechecks the marker transactionally if deletion starts during save.
            if ((await db.collection('accountErasures').doc(uid).get()).exists) {
                return finish(ref, undefined, 'avatar_unavailable');
            }
            await admin.storage().bucket().file(claim.previewPath).save(bytes, { resumable: false,
                ...(claim.answerUpload && { preconditionOpts: { ifGenerationMatch: 0 } }),
                metadata: { contentType: 'audio/mpeg', cacheControl: 'private,max-age=300', metadata: { firebaseStorageDownloadTokens: (0, crypto_1.randomUUID)(),
                        ...(claim.answerUpload && { answerUpload: claim.answerUpload }) } } });
        }
        catch (_e) {
            return finish(ref, undefined, 'preview_unconfirmed');
        }
        return finish(ref);
    }
    let voiceId;
    const headers = { 'xi-api-key': process.env.ELEVENLABS_API_KEY };
    let failure = 'sample_unavailable';
    try {
        const bytes = await recordingBytes(claim.path, uid, avatarId, claim.sampleInfo);
        if (!bytes.length)
            return finish(ref, undefined, 'sample_unavailable');
        const [current, erasure] = await db.getAll(db.collection('avatars').doc(avatarId), db.collection('accountErasures').doc(uid));
        if (erasure.exists || current.get('userId') !== uid || current.get('deleting') ||
            !selectedSample(current, sample) || voiceSelection(current, claim.path) !== claim.selection) {
            return finish(ref, undefined, 'voice_settings_changed');
        }
        const filename = claim.path.split('/').pop() || 'sample';
        const types = { m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav',
            aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac', webm: 'audio/webm' };
        const type = types[filename.split('.').pop().toLowerCase()] || 'application/octet-stream';
        const body = new FormData();
        body.set('name', providerCloneName);
        body.set('files', new Blob([new Uint8Array(bytes)], { type }), filename);
        // The clone endpoint accepts language labels. Tempo and similarity are synthesis settings.
        const language = typeof claim.dialect === 'string' && claim.dialect.match(/^([a-z]{2,3})(?:[-_][a-zA-Z]{2,4})?$/);
        if (language)
            body.set('labels', JSON.stringify({ language: language[1] }));
        failure = 'provider_unconfirmed';
        const response = await fetch('https://api.elevenlabs.io/v1/voices/add', {
            method: 'POST', headers, body, signal: AbortSignal.timeout(120000), redirect: 'error',
        });
        if (!response.ok) {
            const error = await response.json().catch(() => null);
            const code = (_c = (_b = error === null || error === void 0 ? void 0 : error.detail) === null || _b === void 0 ? void 0 : _b.status) !== null && _c !== void 0 ? _c : (_d = error === null || error === void 0 ? void 0 : error.detail) === null || _d === void 0 ? void 0 : _d.code;
            // Store machine codes only. Provider messages can contain private filenames or account data.
            const suffix = typeof code === 'string' && /^[a-z][a-z_]{1,63}$/.test(code) ? '_' + code : '';
            return finish(ref, undefined, 'provider_http_' + response.status + suffix);
        }
        const result = await response.json();
        if (typeof result.voice_id !== 'string' || !result.voice_id.trim())
            return finish(ref, undefined, 'provider_unconfirmed');
        voiceId = result.voice_id;
    }
    catch (_f) {
        return finish(ref, undefined, failure);
    }
    return finish(ref, voiceId);
});
//# sourceMappingURL=avatarTraining.js.map