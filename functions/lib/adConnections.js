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
exports.manageAdConnections = void 0;
exports.getAutomaticRevision = getAutomaticRevision;
exports.getAutomaticConnection = getAutomaticConnection;
exports.saveAdConnection = saveAdConnection;
const admin = __importStar(require("firebase-admin"));
const node_crypto_1 = require("node:crypto");
const https_1 = require("firebase-functions/v2/https");
const secret_manager_1 = require("@google-cloud/secret-manager");
const config_1 = require("./config");
const campaignCatalog_1 = require("./campaignCatalog");
const stripeAccountOwner_1 = require("./stripeAccountOwner");
const adConnectionVerification_1 = require("./adConnectionVerification");
const ref = (channel) => admin.firestore().collection('campaignAdConnections').doc(channel);
const missing = (channel) => new https_1.HttpsError('failed-precondition', (channel === 'meta' ? 'Meta' : 'TikTok') + ' ist noch nicht eingerichtet. Öffne im Adminbereich „Werbekonten“.');
const conflict = () => new https_1.HttpsError('aborted', 'Das Werbekonto wurde inzwischen geändert. Lade den aktuellen Stand und prüfe deine Eingaben.');
let secretClient;
function vault() {
    if (process.env.FUNCTIONS_EMULATOR === 'true') {
        if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''))
            throw new https_1.HttpsError('failed-precondition', 'Für lokale Werbezugänge wird der Firestore-Emulator benötigt.');
        const local = (channel, version) => ref(channel).collection('emulatorTokens').doc(version);
        return {
            async add(channel, token) {
                const version = (0, node_crypto_1.randomUUID)();
                await local(channel, version).create({ token });
                return version;
            },
            async discard(channel, version) { await local(channel, version).delete(); },
            async read(channel, version) {
                const token = (await local(channel, version).get()).get('token');
                if (typeof token !== 'string' || !token)
                    throw missing(channel);
                return token;
            },
        };
    }
    const name = (channel) => 'projects/' + (0, config_1.activeProjectId)() + '/secrets/HAUAU_AD_' + channel.toUpperCase() + '_TOKEN';
    secretClient !== null && secretClient !== void 0 ? secretClient : (secretClient = new secret_manager_1.SecretManagerServiceClient());
    return {
        async add(channel, token) {
            var _a;
            try {
                const [version] = await secretClient.addSecretVersion({ parent: name(channel), payload: { data: Buffer.from(token) } });
                const id = (_a = version.name) === null || _a === void 0 ? void 0 : _a.split('/').pop();
                if (id && /^\d+$/.test(id))
                    return id;
            }
            catch ( /* Credential and provider details stay server-side. */_b) { /* Credential and provider details stay server-side. */ }
            throw new https_1.HttpsError('failed-precondition', 'Der Projektspeicher für ' + channel + ' ist nicht schreibbar. Richte die Werbekonto-Secrets und die IAM-Rechte des Kampagnendienstes ein.');
        },
        async discard(channel, version) {
            if (!/^\d+$/.test(version))
                throw missing(channel);
            try {
                await secretClient.disableSecretVersion({ name: name(channel) + '/versions/' + version });
            }
            catch (_a) {
                throw new https_1.HttpsError('internal', 'Werbezugang konnte nicht deaktiviert werden.');
            }
        },
        async read(channel, version) {
            var _a;
            if (!/^\d+$/.test(version))
                throw missing(channel);
            try {
                const [row] = await secretClient.accessSecretVersion({ name: name(channel) + '/versions/' + version });
                const bytes = (_a = row.payload) === null || _a === void 0 ? void 0 : _a.data;
                if (bytes)
                    return (typeof bytes === 'string' ? Buffer.from(bytes, 'base64') : Buffer.from(bytes)).toString('utf8');
            }
            catch ( /* Never expose the provider error or secret resource. */_b) { /* Never expose the provider error or secret resource. */ }
            throw new https_1.HttpsError('failed-precondition', 'Der Werbezugang für ' + channel + ' ist momentan nicht lesbar. Prüfe die Secret-Version und die IAM-Rechte des Kampagnendienstes.');
        },
    };
}
// The Secret Manager write and the Firestore commit cannot be atomic. A
// version created just before a crash must be unusable without the commit.
// A space distinguishes the envelope from all accepted legacy tokens.
const sealedPrefix = 'hauau-ad-v1 ';
function sealToken(channel, token) {
    const key = (0, node_crypto_1.randomBytes)(32);
    const nonce = (0, node_crypto_1.randomBytes)(12);
    const cipher = (0, node_crypto_1.createCipheriv)('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(channel));
    const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return {
        key: key.toString('base64'),
        payload: sealedPrefix + Buffer.concat([nonce, cipher.getAuthTag(), body]).toString('base64'),
    };
}
async function readToken(storage, channel, row) {
    const payload = await storage.read(channel, row.secretVersion);
    if (row.sealKey === undefined && payload && !/\s/.test(payload))
        return payload;
    if (!row.sealKey || !payload.startsWith(sealedPrefix))
        throw missing(channel);
    try {
        const bytes = Buffer.from(payload.slice(sealedPrefix.length), 'base64');
        if (bytes.length <= 28)
            throw missing(channel);
        const decipher = (0, node_crypto_1.createDecipheriv)('aes-256-gcm', Buffer.from(row.sealKey, 'base64'), bytes.subarray(0, 12));
        decipher.setAAD(Buffer.from(channel));
        decipher.setAuthTag(bytes.subarray(12, 28));
        return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    }
    catch (_a) {
        throw missing(channel);
    }
}
const summary = (row) => ({ ...row.config, accountName: row.accountName, currency: 'EUR', revision: row.revision, version: row.version, updatedAt: row.updatedAt });
async function getAutomaticRevision(channel) {
    const revision = (await ref(channel).get()).get('revision');
    if (typeof revision !== 'string')
        throw missing(channel);
    return revision;
}
async function getAutomaticConnection(channel, revision) {
    if (revision !== undefined && !/^[a-f0-9]{64}$/.test(revision))
        throw missing(channel);
    const doc = revision ? ref(channel).collection('revisions').doc(revision) : ref(channel);
    const saved = (await doc.get()).data();
    if (!saved || saved.config.channel !== channel || (revision && saved.revision !== revision))
        throw missing(channel);
    return { ...saved.config, revision: saved.revision, token: await readToken(vault(), channel, saved) };
}
async function requireCurrentAdmin(tx, uid) {
    if (await (0, stripeAccountOwner_1.accountDeletionPending)(tx, uid) || await (0, campaignCatalog_1.campaignRole)(uid, tx) === 'none')
        throw new https_1.HttpsError('permission-denied', 'Adminberechtigung erforderlich.');
}
async function saveAdConnection(uid, channel, input, storage = vault(), verify = adConnectionVerification_1.verifyAdConnection) {
    var _a, _b;
    const doc = ref(channel);
    const current = await doc.firestore.runTransaction(async (tx) => {
        await requireCurrentAdmin(tx, uid);
        return (await tx.get(doc)).data();
    }, { readOnly: true });
    if (((_a = current === null || current === void 0 ? void 0 : current.version) !== null && _a !== void 0 ? _a : null) !== input.previousVersion)
        throw conflict();
    if (input.token !== undefined && typeof input.token !== 'string')
        throw new https_1.HttpsError('invalid-argument', 'Ungültiger Zugangstoken.');
    const entered = (_b = input.token) === null || _b === void 0 ? void 0 : _b.trim();
    if (entered && (entered.length > 8192 || /\s/.test(entered)))
        throw new https_1.HttpsError('invalid-argument', 'Ungültiger Zugangstoken.');
    const token = entered || (current && await readToken(storage, channel, current));
    if (!token)
        throw new https_1.HttpsError('invalid-argument', 'Zugangstoken erforderlich.');
    const { config, accountName } = await verify(channel, input, token);
    const revision = (0, node_crypto_1.createHash)('sha256').update(JSON.stringify(config, Object.keys(config).sort())).digest('hex');
    const version = (0, node_crypto_1.randomUUID)(), rotation = doc.collection('locks').doc('rotation');
    const abandoned = await doc.firestore.runTransaction(async (tx) => {
        var _a;
        await requireCurrentAdmin(tx, uid);
        const [latest, lock] = await tx.getAll(doc, rotation);
        if (((_a = latest.get('version')) !== null && _a !== void 0 ? _a : null) !== input.previousVersion)
            throw conflict();
        if (lock.exists && lock.get('until') > Date.now())
            throw new https_1.HttpsError('aborted', 'Eine Werbekonto-Änderung wird bereits gespeichert.');
        // A published revision deletes its lock atomically. Only an expired,
        // uncommitted rotation can leave an outstanding version here.
        const orphan = lock.get('unpublished');
        tx.set(rotation, { version, until: Date.now() + 180000, ...(orphan && { unpublished: orphan }) });
        return orphan;
    });
    let added;
    try {
        if (abandoned) {
            if (abandoned === (current === null || current === void 0 ? void 0 : current.secretVersion))
                throw conflict();
            await storage.discard(channel, abandoned);
            await doc.firestore.runTransaction(async (tx) => {
                if ((await tx.get(rotation)).get('version') !== version)
                    throw conflict();
                tx.update(rotation, { unpublished: admin.firestore.FieldValue.delete() });
            });
        }
        let sealKey = current === null || current === void 0 ? void 0 : current.sealKey;
        if (entered) {
            const sealed = sealToken(channel, token);
            sealKey = sealed.key;
            added = await storage.add(channel, sealed.payload);
            if (added !== (current === null || current === void 0 ? void 0 : current.secretVersion))
                await doc.firestore.runTransaction(async (tx) => {
                    if ((await tx.get(rotation)).get('version') !== version)
                        throw conflict();
                    tx.update(rotation, { unpublished: added });
                });
        }
        const secretVersion = added !== null && added !== void 0 ? added : current.secretVersion;
        const row = { config, accountName, revision, version, secretVersion, ...(sealKey && { sealKey }), updatedAt: Date.now() };
        await doc.firestore.runTransaction(async (tx) => {
            var _a;
            await requireCurrentAdmin(tx, uid);
            const [latest, lock] = await tx.getAll(doc, rotation);
            if ((entered && added === (current === null || current === void 0 ? void 0 : current.secretVersion)) || lock.get('version') !== version || lock.get('until') <= Date.now() ||
                ((_a = latest.get('version')) !== null && _a !== void 0 ? _a : null) !== input.previousVersion)
                throw conflict();
            tx.set(doc, { ...row, updatedBy: uid });
            tx.set(doc.collection('revisions').doc(revision), { ...row, updatedBy: uid });
            tx.delete(rotation);
        });
        return summary(row);
    }
    catch (error) {
        // A timeout may follow a successful commit. Never disable a version
        // referenced by the live account or by a previously booked campaign.
        const orphan = await doc.firestore.runTransaction(async (tx) => {
            const lock = await tx.get(rotation);
            if (added && added !== (current === null || current === void 0 ? void 0 : current.secretVersion)) {
                const active = await tx.get(doc);
                const linked = await tx.get(doc.collection('revisions').where('secretVersion', '==', added).limit(1));
                if (active.get('secretVersion') === added || !linked.empty)
                    return false;
            }
            if (lock.get('version') === version && !lock.get('unpublished'))
                tx.delete(rotation);
            return true;
        });
        if (orphan && added && added !== (current === null || current === void 0 ? void 0 : current.secretVersion)) {
            await storage.discard(channel, added);
            await doc.firestore.runTransaction(async (tx) => {
                if ((await tx.get(rotation)).get('version') === version)
                    tx.delete(rotation);
            });
        }
        throw error;
    }
}
exports.manageAdConnections = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 120 }, async ({ auth, data }) => {
    if (!auth || await (0, campaignCatalog_1.campaignRole)(auth.uid) === 'none')
        throw new https_1.HttpsError('permission-denied', 'Adminberechtigung erforderlich.');
    if ((data === null || data === void 0 ? void 0 : data.action) === 'list') {
        return admin.firestore().runTransaction(async (tx) => {
            await requireCurrentAdmin(tx, auth.uid);
            const docs = await tx.getAll(ref('meta'), ref('tiktok'));
            return { connections: docs.map(d => d.exists ? summary(d.data()) : null) };
        }, { readOnly: true });
    }
    if ((data === null || data === void 0 ? void 0 : data.action) !== 'save' || (data.channel !== 'meta' && data.channel !== 'tiktok'))
        throw new https_1.HttpsError('invalid-argument', 'Ungültiges Werbekonto.');
    return saveAdConnection(auth.uid, data.channel, data);
});
//# sourceMappingURL=adConnections.js.map