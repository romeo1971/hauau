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
exports.chatAdPlacement = void 0;
exports.chatAdReport = chatAdReport;
exports.reconcileChatAdReport = reconcileChatAdReport;
const admin = __importStar(require("firebase-admin"));
const node_crypto_1 = require("node:crypto");
const https_1 = require("firebase-functions/v2/https");
const mediaPricing_1 = require("./mediaPricing");
const circles_1 = require("./circles");
const chatAdProvider_1 = require("./chatAdProvider");
const months = () => admin.firestore().collection('agentAdsMonths');
const turnPattern = /^[a-zA-Z0-9_-]{16,80}$/;
const periodPattern = /^20\d\d-(0[1-9]|1[0-2])$/;
exports.chatAdPlacement = (0, https_1.onCall)({ region: 'us-central1', secrets: ['AGENTADS_PUBLISHER_KEY'] }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in required');
    if (!(0, mediaPricing_1.validMediaId)(data === null || data === void 0 ? void 0 : data.avatarId) || typeof data.turnId !== 'string' || !turnPattern.test(data.turnId) ||
        !['reserve', 'displayed'].includes(data.action))
        throw new https_1.HttpsError('invalid-argument', 'Invalid chat turn');
    // Keep old clients and pending impression retries dormant during the pause.
    if (process.env.HAUAU_AGENTADS_ENABLED !== 'true')
        return {};
    const key = process.env.AGENTADS_PUBLISHER_KEY;
    if (!key || process.env.FUNCTIONS_EMULATOR === 'true')
        return {};
    const db = admin.firestore();
    const chat = db.collection('avatarUserChats').doc(auth.uid + '_' + data.avatarId);
    const displayed = data.action === 'displayed';
    if (displayed ? typeof data.ticket !== 'string' || data.ticket.length !== 36
        : typeof data.session !== 'string' || !turnPattern.test(data.session))
        return {};
    const placement = await db.runTransaction(async (tx) => {
        var _a;
        const turn = await tx.get(chat.collection('turns').doc(data.turnId));
        if (turn.get('state') !== 'done' || !turn.createTime || !(0, mediaPricing_1.validMediaId)(turn.get('revision')))
            return null;
        if (!displayed && (!turn.updateTime || Date.now() - turn.updateTime.toMillis() > 10 * 60000))
            return null;
        const period = turn.createTime.toDate().toISOString().slice(0, 7);
        const row = months().doc(period).collection('turns').doc((0, mediaPricing_1.mediaKey)([auth.uid, data.avatarId, data.turnId]));
        const [previous, avatar, question, reply, guard] = await tx.getAll(row, db.collection('avatars').doc(data.avatarId), chat.collection('messages').doc('u-' + data.turnId), chat.collection('messages').doc('a-' + data.turnId), db.collection('creditPackageOrders').doc(auth.uid));
        if (guard.get('deletionUntil') > Date.now())
            return null;
        if (displayed ? previous.get('ticket') !== data.ticket || previous.get('displayed') : previous.exists)
            return null;
        if (!question.exists || !reply.exists || question.get('sender') !== 'user' || reply.get('sender') !== 'avatar' ||
            question.get('user_id') !== auth.uid || question.get('avatar_id') !== data.avatarId ||
            reply.get('user_id') !== auth.uid || reply.get('avatar_id') !== data.avatarId ||
            typeof question.get('content') !== 'string' || typeof reply.get('content') !== 'string' ||
            (0, node_crypto_1.createHash)('sha256').update(question.get('content')).digest('hex') !== turn.get('digest') ||
            !((_a = reply.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(reply.updateTime)))
            return null;
        const query = question.get('content');
        const response = reply.get('content');
        if (!query.trim() || !response.trim())
            return null;
        // Both the bid and its later impression must still belong to the exact
        // Circle revision which authorized the completed chat turn.
        try {
            await (0, circles_1.chatMembership)(tx, avatar, auth.uid, turn.get('circleId'), turn.get('revision'));
        }
        catch (error) {
            if (error instanceof https_1.HttpsError && ['permission-denied', 'failed-precondition'].includes(error.code))
                return null;
            throw error;
        }
        if (displayed) {
            tx.update(row, { displayed: true, displayedAt: admin.firestore.FieldValue.serverTimestamp() });
            return { row, trackingId: previous.get('trackingId') };
        }
        tx.create(row, { requestedAt: admin.firestore.FieldValue.serverTimestamp(), delivered: false, displayed: false,
            providerAttempted: true });
        return { row, input: { query, response } };
    });
    if (!placement)
        return {};
    const { row, input, trackingId } = placement;
    if (!input) {
        if (trackingId) {
            // An ambiguous acknowledgement must not trigger another billable event.
            let eventStatus = 'unconfirmed';
            try {
                await (0, chatAdProvider_1.reportDisplayedChatAd)(key, trackingId);
                eventStatus = 'accepted';
            }
            catch (_a) { }
            await row.update({ eventStatus });
        }
        return {};
    }
    let bid;
    try {
        bid = await (0, chatAdProvider_1.reserveChatAd)(key, input, (0, mediaPricing_1.mediaKey)([auth.uid, data.session]));
    }
    catch (error) {
        await row.update({ bidStatus: 'unconfirmed', bidError: error instanceof chatAdProvider_1.AgentAdsBidError ? error.kind : 'unexpected',
            ...(error instanceof chatAdProvider_1.AgentAdsBidError && error.httpStatus ? { providerHttpStatus: error.httpStatus } : {}) });
        return {};
    }
    const receipt = bid.receipt;
    if (!('creative' in bid)) {
        await row.update({ ...receipt, delivered: bid.delivered, bidStatus: bid.delivered ? 'unusable' : 'noFill' });
        return {};
    }
    const ticket = (0, node_crypto_1.randomUUID)();
    await row.update({ ...receipt, bidStatus: 'filled', delivered: true, ticket, trackingId: bid.trackingId });
    return { creative: bid.creative, ticket };
});
async function chatAdReport(period) {
    var _a;
    if (typeof period !== 'string' || !periodPattern.test(period))
        throw new https_1.HttpsError('invalid-argument', 'Invalid month');
    const month = months().doc(period), turns = month.collection('turns');
    const [requests, notAttempted, delivered, displayed, report] = await month.firestore.runTransaction(tx => Promise.all([
        tx.get(turns.count()), tx.get(turns.where('providerAttempted', '==', false).count()),
        tx.get(turns.where('delivered', '==', true).count()), tx.get(turns.where('displayed', '==', true).count()), tx.get(month),
    ]), { readOnly: true });
    return { period, configured: Boolean(process.env.AGENTADS_PUBLISHER_KEY),
        requests: requests.data().count - notAttempted.data().count, delivered: delivered.data().count,
        displayed: displayed.data().count, statement: (_a = report.get('statement')) !== null && _a !== void 0 ? _a : null };
}
// Reconcile an explicit publisher statement. Keep the source and revision,
// including confirmed zero, distinct from the absence of a statement.
async function reconcileChatAdReport(uid, data) {
    const { period, micros, reference, revision } = data;
    if (typeof period !== 'string' || !periodPattern.test(period) || typeof micros !== 'number' ||
        !Number.isSafeInteger(micros) || micros < 0 || typeof reference !== 'string' ||
        !reference.trim() || reference.length > 180 || !Number.isInteger(revision)) {
        throw new https_1.HttpsError('invalid-argument', 'Monat, USD-Betrag und Belegreferenz prüfen.');
    }
    const month = months().doc(period);
    await month.firestore.runTransaction(async (tx) => {
        var _a;
        const old = (await tx.get(month)).get('statement');
        if ((old === null || old === void 0 ? void 0 : old.micros) === micros && (old === null || old === void 0 ? void 0 : old.reference) === reference.trim())
            return;
        if (((_a = old === null || old === void 0 ? void 0 : old.revision) !== null && _a !== void 0 ? _a : 0) !== revision)
            throw new https_1.HttpsError('aborted', 'Stand hat sich geändert. Bitte neu laden.');
        const statement = { micros, currency: 'USD', reference: reference.trim(), revision: Number(revision) + 1,
            recordedBy: uid, recordedAt: Date.now() };
        tx.set(month, { statement }, { merge: true });
        tx.create(month.collection('statements').doc(String(statement.revision)), statement);
    });
    return { ok: true };
}
//# sourceMappingURL=chatAds.js.map