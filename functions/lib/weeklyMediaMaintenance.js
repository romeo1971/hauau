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
exports.retryWeeklyMediaMaintenance = exports.advanceWeeklyMediaMaintenance = exports.scheduledStorageClean = void 0;
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const audioWaveform_1 = require("./audioWaveform");
const mediaMaintenance_1 = require("./mediaMaintenance");
const statePath = 'maintenanceJobs/weeklyMedia';
const region = functions.region('us-central1');
async function repairAvatar(avatar) {
    const rows = await (0, mediaMaintenance_1.mediaDocuments)(avatar);
    const bucket = admin.storage().bucket();
    await (0, mediaMaintenance_1.repairDocumentThumbs)(avatar, bucket, rows);
    let failure;
    for (const row of rows) {
        if (row.ref.parent.id === 'images') {
            try {
                await (0, mediaMaintenance_1.repairImageThumbnail)(row, bucket);
            }
            catch (error) {
                failure = error;
            }
            continue;
        }
        const url = row.get('url');
        if (typeof url !== 'string' || !url || row.get('thumbUrl'))
            continue;
        if (row.ref.parent.id === 'audios')
            await (0, audioWaveform_1.applyAudioThumbnail)(row, url, 16 / 9);
    }
    if (failure)
        throw failure;
}
// The run document is also the durable page cursor. A retried event can advance
// only the version it read. Repairs themselves compare the source version.
exports.scheduledStorageClean = region.pubsub.schedule('30 3 * * 0')
    .timeZone('Etc/UTC').onRun(async (context) => {
    const ref = admin.firestore().doc(statePath);
    const run = context.timestamp.slice(0, 10);
    await ref.firestore.runTransaction(async (tx) => {
        const previous = await tx.get(ref);
        if (previous.exists && previous.get('run') >= run)
            return;
        if (previous.exists && !previous.get('done')) {
            tx.update(ref, { run });
            return;
        }
        tx.set(ref, { run, after: null, done: false });
    });
});
exports.advanceWeeklyMediaMaintenance = region.runWith({
    timeoutSeconds: 540, memory: '1GB', failurePolicy: true,
}).firestore.document(statePath).onWrite(async (change) => {
    const step = change.after;
    if (!step.exists || step.get('done'))
        return;
    const db = step.ref.firestore;
    const current = await step.ref.get();
    if (!current.exists || !step.updateTime.isEqual(current.updateTime))
        return;
    let query = db.collection('avatars').orderBy(admin.firestore.FieldPath.documentId()).select();
    if (step.get('after'))
        query = query.startAfter(step.get('after'));
    const page = await query.limit(20).get();
    const deadline = Date.now() + 360000;
    let processed = 0;
    for (const avatar of page.docs) {
        try {
            await repairAvatar(avatar.ref);
        }
        catch (_a) {
            // Retry this avatar independently so one failing file cannot block all others.
            const retry = step.ref.collection('retries').doc(avatar.id);
            await retry.set({ run: step.get('run') });
        }
        processed++;
        if (Date.now() >= deadline)
            break;
    }
    await db.runTransaction(async (tx) => {
        var _a, _b;
        const latest = await tx.get(step.ref);
        if (latest.exists && step.updateTime.isEqual(latest.updateTime)) {
            tx.update(step.ref, {
                after: (_b = (_a = page.docs[processed - 1]) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : null,
                done: processed === page.size && page.size < 20,
            });
        }
    });
});
exports.retryWeeklyMediaMaintenance = region.runWith({
    timeoutSeconds: 540, memory: '1GB', failurePolicy: true,
}).firestore.document(statePath + '/retries/{avatarId}').onWrite(async (change) => {
    const item = change.after;
    if (!item.exists)
        return;
    const current = await item.ref.get();
    if (!current.exists || !current.updateTime.isEqual(item.updateTime))
        return;
    await repairAvatar(item.ref.firestore.collection('avatars').doc(item.id));
    await item.ref.firestore.runTransaction(async (tx) => {
        const latest = await tx.get(item.ref);
        if (latest.exists && latest.updateTime.isEqual(item.updateTime))
            tx.delete(item.ref);
    });
});
//# sourceMappingURL=weeklyMediaMaintenance.js.map