"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TurnError = void 0;
exports.beginChatTurn = beginChatTurn;
const circles_1 = require("./circles");
const ghostWallet_1 = require("./ghostWallet");
const mediaPricing_1 = require("./mediaPricing");
const node_crypto_1 = require("node:crypto");
class TurnError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
exports.TurnError = TurnError;
// Keep in sync with backend/app/chat_turn.py. A dead worker loses its
// reservation inside the client's 90-second polling budget.
const leaseMs = 45000;
async function beginChatTurn(chat, userId, avatarId, id, message, circleId, revision) {
    if (typeof message !== 'string' || !message.trim() || /[\uD800-\uDFFF]/u.test(message))
        throw new TurnError(400, 'Invalid message');
    if (message.length > 16000)
        throw new TurnError(403, 'Message too long');
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(id))
        throw new TurnError(400, 'Invalid turn ID');
    const receipt = chat.collection('turns').doc(id);
    const question = chat.collection('messages').doc('u-' + id);
    const reply = chat.collection('messages').doc('a-' + id);
    const avatar = chat.firestore.collection('avatars').doc(avatarId);
    const digest = (0, node_crypto_1.createHash)('sha256').update(message, 'utf8').digest('hex');
    const claim = (0, node_crypto_1.randomUUID)();
    let context = '';
    const replay = await chat.firestore.runTransaction(async (tx) => {
        var _a, _b;
        const [current, profile] = await Promise.all([tx.get(receipt), tx.get(avatar)]);
        const access = await (0, circles_1.chatMembership)(tx, profile, userId, circleId, revision);
        const member = access.member;
        context = access.context;
        const now = Date.now();
        if (current.exists) {
            if (!(await tx.get(question)).exists)
                throw new TurnError(410, 'Question removed');
            if (current.get('digest') !== digest || current.get('circleId') !== circleId || current.get('revision') !== revision)
                throw new TurnError(409, 'Turn ID already used');
            if (current.get('state') === 'done') {
                if (current.get('speechPendingUntil') > now)
                    throw new TurnError(202, 'Confirming speech');
                const answer = await tx.get(reply);
                if (!answer.exists)
                    throw new TurnError(410, 'Answer removed');
                const stored = current.get('speechStatus');
                const speechStatus = stored !== null && stored !== void 0 ? stored : (current.get('speechConfirmed') === true ? 'accepted'
                    : current.get('speechPendingUntil') !== undefined ? 'unknown' : 'notRequested');
                return { answer: answer.get('content'), sources: (_a = answer.get('sources')) !== null && _a !== void 0 ? _a : [],
                    confidence: (_b = answer.get('confidence')) !== null && _b !== void 0 ? _b : 0,
                    speechStatus, speakTriggered: speechStatus === 'accepted' };
            }
            if (current.get('state') === 'processing' && current.get('leaseUntil') > now)
                throw new TurnError(202, 'Processing');
        }
        if (member.get('answers') >= 5)
            throw new TurnError(403, 'Circle complete');
        if (member.get('leaseUntil') > now)
            throw new TurnError(409, 'Another answer is pending');
        tx.update(member.ref, { lease: claim, leaseUntil: now + leaseMs });
        if (!current.exists) {
            tx.set(question, { sender: 'user', content: message, text: message, timestamp: now, user_id: userId,
                avatar_id: avatarId, message_id: question.id, isUser: true });
            const sharedName = /(?:^|[^\p{L}\p{N}_])(?:mein\s+name\s+ist|ich\s+hei(?:ss|ß)e?)\s+([A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß-]*[A-Za-zÄÖÜäöüß](?:\s+[A-Za-zÄÖÜäöüß][A-Za-zÄÖÜäöüß-]*[A-Za-zÄÖÜäöüß]){0,2})(?=$|[^\p{L}\p{N}_-])/iu.test(message);
            tx.set(chat, { userId, avatarId, circleId, updatedAt: now, ...(sharedName && { nameSource: question.id }) }, { merge: true });
        }
        tx.set(receipt, { digest, claim, circleId, revision, state: 'processing', leaseUntil: now + leaseMs });
        return null;
    });
    return {
        replay, context,
        async renew() {
            const ref = avatar.collection('circles').doc(circleId).collection('members').doc(userId);
            return chat.firestore.runTransaction(async (tx) => {
                const [row, member] = await tx.getAll(receipt, ref);
                const now = Date.now();
                if (row.get('claim') !== claim || row.get('state') !== 'processing' ||
                    member.get('lease') !== claim || row.get('leaseUntil') <= now ||
                    member.get('leaseUntil') <= now)
                    return false;
                const leaseUntil = now + leaseMs;
                tx.update(receipt, { leaseUntil });
                tx.update(ref, { leaseUntil });
                return true;
            });
        },
        async finish(answer, sources, confidence, pendingSpeech = false) {
            await chat.firestore.runTransaction(async (tx) => {
                const [current, profile] = await Promise.all([tx.get(receipt), tx.get(avatar)]);
                if (!(await tx.get(question)).exists)
                    throw new TurnError(410, 'Question removed');
                const { member } = await (0, circles_1.chatMembership)(tx, profile, userId, circleId, revision);
                const answers = member.get('answers') + 1;
                if (member.get('lease') !== claim || !answer.trim())
                    throw new TurnError(409, 'Circle changed');
                if (answers > 5)
                    throw new TurnError(403, 'Circle complete');
                const bonus = answers === 5 ? await (0, ghostWallet_1.prepareGhostEntry)(tx, userId, 'chat_' + (0, mediaPricing_1.mediaKey)([avatarId, circleId]), 25, 'chat', { avatarId, circleId }) : null;
                if (current.get('claim') !== claim || current.get('state') !== 'processing')
                    throw new TurnError(409, 'Turn was reclaimed');
                bonus === null || bonus === void 0 ? void 0 : bonus();
                tx.update(member.ref, { answers, lease: '', leaseUntil: 0 });
                tx.set(reply, { sender: 'avatar', content: answer, text: answer, timestamp: Date.now(),
                    avatar_id: avatarId, user_id: userId, message_id: reply.id, isUser: false, sources, confidence });
                tx.update(receipt, { state: 'done', speechStatus: pendingSpeech ? 'unknown' : 'notRequested',
                    ...(pendingSpeech ? { speechPendingUntil: Date.now() + 7000 } : {}) });
            });
        },
        async confirmSpeech(status) {
            await chat.firestore.runTransaction(async (tx) => {
                const row = await tx.get(receipt);
                if (row.exists && row.get('claim') === claim && row.get('state') === 'done' && row.get('speechPendingUntil') > 0) {
                    tx.update(receipt, { speechPendingUntil: 0, speechStatus: status });
                }
            });
        },
        async release() {
            await chat.firestore.runTransaction(async (tx) => {
                const doc = await tx.get(receipt);
                const ref = avatar.collection('circles').doc(circleId).collection('members').doc(userId);
                const member = await tx.get(ref);
                if (doc.exists && doc.get('claim') === claim && doc.get('state') === 'processing') {
                    tx.update(receipt, { state: 'retry' });
                    if (member.get('lease') === claim)
                        tx.update(ref, { lease: '', leaseUntil: 0 });
                }
            });
        },
    };
}
//# sourceMappingURL=chatTurn.js.map