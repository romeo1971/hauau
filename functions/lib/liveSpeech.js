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
exports.authorizeLiveSpeech = void 0;
exports.speechRoom = speechRoom;
exports.speechAudio = speechAudio;
exports.speechAccess = speechAccess;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const avatarHttpAccess_1 = require("./avatarHttpAccess");
const avatarTraining_1 = require("./avatarTraining");
const circles_1 = require("./circles");
const chatCapabilities_1 = require("./chatCapabilities");
const serviceCredits_1 = require("./serviceCredits");
const config_1 = require("./config");
const mediaPricing_1 = require("./mediaPricing");
const publicAvatarDirectory_1 = require("./publicAvatarDirectory");
const textToSpeech_1 = require("./textToSpeech");
function speechRoom(uid, avatar, circle, revision) {
    return 'hauau-' + (0, mediaPricing_1.mediaKey)([(0, config_1.activeProjectId)(), uid, avatar, circle, revision]);
}
// Only an explicit rejection permits a second paid synthesis attempt.
async function speechAudio(response) {
    if ([400, 401, 403, 404, 405, 415, 422, 429].includes(response.status))
        return null;
    if (response.status !== 200)
        throw Error('Audio delivery unconfirmed');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length)
        throw Error('Empty audio response');
    return bytes;
}
const deny = () => { throw Error('Speech unavailable'); };
// Each provider entry point verifies the same signed-in participant, Circle
// revision and server-written reply. A fifth answer can still be played.
async function speechAccess(uid, data, action, maintenance = false) {
    var _a, _b, _c;
    const avatar = (_a = data.avatar_id) !== null && _a !== void 0 ? _a : data.avatarId, circle = (_b = data.circle_id) !== null && _b !== void 0 ? _b : data.circleId;
    const { revision, text, room } = data;
    const voice = (_c = data.voice_id) !== null && _c !== void 0 ? _c : data.voiceId;
    const db = admin.firestore();
    if (!(0, chatCapabilities_1.liveVoiceChat)() || !(0, mediaPricing_1.validMediaId)(uid) ||
        !['token', 'start', 'stop', 'join', 'speak', 'audio'].includes(action) ||
        (data.user_id != null && data.user_id !== uid) ||
        (data.userId != null && data.userId !== uid))
        return deny();
    const audio = action === 'audio' || action === 'speak';
    if (audio && (typeof text !== 'string' || !(0, textToSpeech_1.validateTextLength)(text).isValid))
        return deny();
    if (!avatar && action === 'audio' && !room && !circle && !revision) {
        if (!maintenance || typeof voice !== 'string' || (await db.doc('accountErasures/' + uid).get()).exists)
            return deny();
        await (0, avatarTraining_1.verifyLiveVoice)(voice);
        return { uid, room: null, agent_id: null, voice_id: voice };
    }
    if (!(0, mediaPricing_1.validMediaId)(avatar) || !(0, mediaPricing_1.validMediaId)(circle) || typeof revision !== 'string' || !revision)
        return deny();
    const expected = speechRoom(uid, avatar, circle, revision);
    if (room != null ? room !== expected : action !== 'token' && action !== 'audio')
        return deny();
    // Closing one's own exact room must also work after a membership ends.
    if (action === 'stop')
        return { uid, room: expected, agent_id: null, voice_id: null };
    let verified;
    const result = await db.runTransaction(async (tx) => {
        var _a;
        const row = await tx.get(db.collection('avatars').doc(avatar));
        const { member } = await (0, circles_1.chatMembership)(tx, row, uid, circle, revision);
        const owner = row.get('userId');
        if (!(0, mediaPricing_1.validMediaId)(owner) || (await tx.get(db.doc('accountErasures/' + owner))).exists)
            return deny();
        const settings = (0, publicAvatarDirectory_1.projectChatPlayback)(row.data());
        if (!settings.voiceEnabled)
            return deny();
        const agent = action === 'join' || action === 'speak' || (action === 'start' && data.agent_id);
        if (agent) {
            if (!settings.agentId || (data.agent_id != null && settings.agentId !== data.agent_id))
                return deny();
            const grants = await tx.get(db.collection('liveAvatarPayments').doc(owner).collection('requests')
                .where('agentId', '==', settings.agentId));
            const models = grants.docs.filter(g => g.get('avatarId') === avatar && g.get('state') === 'ready').map(g => g.get('model'));
            if (!(0, serviceCredits_1.livePlaybackModel)(row.get('liveAvatar.model'), models))
                return deny();
        }
        const turn = data.turn_id;
        let delivery = member;
        if (audio && turn != null) {
            if (typeof turn !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(turn))
                return deny();
            const chat = db.collection('avatarUserChats').doc(uid + '_' + avatar);
            const [receipt, reply] = await tx.getAll(chat.collection('turns').doc(turn), chat.collection('messages').doc('a-' + turn));
            delivery = receipt;
            if (receipt.get('state') !== 'done' || receipt.get('circleId') !== circle || receipt.get('revision') !== revision ||
                reply.get('user_id') !== uid || reply.get('avatar_id') !== avatar || reply.get('sender') !== 'avatar' ||
                typeof text !== 'string' || ((_a = reply.get('content')) === null || _a === void 0 ? void 0 : _a.trim()) !== text.trim())
                return deny();
        }
        else if (member.get('answers') >= 5 || (audio && text !== row.get('greetingText')))
            return deny();
        if (audio && voice != null && voice !== settings.voiceId)
            return deny();
        const selected = audio ? settings.voiceId || '21m00Tcm4TlvDq8ikWAM' : null;
        if (selected) {
            // The audio track and the animation each have one provider dispatch
            // per saved answer. A rejected animation can still fall back to audio.
            const field = (turn == null ? 'greeting' : 'reply') + (action === 'audio' ? 'AudioIssued' : 'AgentIssued');
            if (delivery.get(field) === revision)
                return deny();
            const key = (0, mediaPricing_1.mediaKey)([owner, avatar, selected]);
            if (verified !== key) {
                await (0, avatarTraining_1.verifyLiveVoice)(selected, owner, avatar);
                verified = key;
            }
            tx.update(delivery.ref, { [field]: revision });
        }
        return { agent: agent ? settings.agentId : null, voice: selected };
    });
    return { uid, room: expected, agent_id: result.agent, voice_id: result.voice };
}
exports.authorizeLiveSpeech = (0, https_1.onRequest)({ region: 'us-central1', invoker: 'public', secrets: ['ELEVENLABS_API_KEY'] }, async (req, res) => {
    var _a, _b;
    if (req.method !== 'POST' || !(0, chatCapabilities_1.liveVoiceChat)()) {
        res.sendStatus(404);
        return;
    }
    const caller = await (0, avatarHttpAccess_1.verifiedToken)(req, res);
    if (!caller)
        return;
    if (caller.firebase.sign_in_provider === 'anonymous') {
        res.sendStatus(403);
        return;
    }
    const maintenance = !((_a = req.body) === null || _a === void 0 ? void 0 : _a.avatar_id) && !((_b = req.body) === null || _b === void 0 ? void 0 : _b.avatarId);
    if (maintenance && !await (0, avatarHttpAccess_1.authorizedMaintenance)(req, res))
        return;
    try {
        res.json(await speechAccess(caller.uid, req.body, req.body.action, maintenance));
    }
    catch (_c) {
        res.sendStatus(403);
    }
});
//# sourceMappingURL=liveSpeech.js.map