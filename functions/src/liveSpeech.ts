import * as admin from 'firebase-admin';
import {onRequest} from 'firebase-functions/v2/https';
import {authorizedMaintenance,verifiedToken} from './avatarHttpAccess';
import {verifyLiveVoice} from './avatarTraining';
import {chatMembership} from './circles';
import {liveVoiceChat} from './chatCapabilities';
import {livePlaybackModel} from './serviceCredits';
import {activeProjectId} from './config';
import {mediaKey,validMediaId} from './mediaPricing';
import {projectChatPlayback} from './publicAvatarDirectory';
import {validateTextLength} from './textToSpeech';

export function speechRoom(uid:string, avatar:string, circle:string, revision:string) {
  return 'hauau-'+mediaKey([activeProjectId(),uid,avatar,circle,revision]);
}

// Only an explicit rejection permits a second paid synthesis attempt.
export async function speechAudio(response: Response): Promise<Buffer | null> {
  if ([400,401,403,404,405,415,422,429].includes(response.status)) return null;
  if (response.status !== 200) throw Error('Audio delivery unconfirmed');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw Error('Empty audio response');
  return bytes;
}

const deny = ():never => { throw Error('Speech unavailable'); };

// Each provider entry point verifies the same signed-in participant, Circle
// revision and server-written reply. A fifth answer can still be played.
export async function speechAccess(uid:string, data:Record<string,unknown>, action:string, maintenance=false) {
  const avatar = data.avatar_id ?? data.avatarId, circle = data.circle_id ?? data.circleId;
  const {revision,text,room} = data;
  const voice = data.voice_id ?? data.voiceId;
  const db = admin.firestore();
  if (!liveVoiceChat() || !validMediaId(uid) ||
      !['token','start','stop','join','speak','audio'].includes(action) ||
      (data.user_id != null && data.user_id !== uid) ||
      (data.userId != null && data.userId !== uid)) return deny();
  const audio = action === 'audio' || action === 'speak';
  if (audio && (typeof text !== 'string' || !validateTextLength(text).isValid)) return deny();
  if (!avatar && action === 'audio' && !room && !circle && !revision) {
    if (!maintenance || typeof voice !== 'string' || (await db.doc('accountErasures/'+uid).get()).exists) return deny();
    await verifyLiveVoice(voice);
    return {uid,room:null,agent_id:null,voice_id:voice};
  }
  if (!validMediaId(avatar) || !validMediaId(circle) || typeof revision !== 'string' || !revision) return deny();
  const expected = speechRoom(uid,avatar,circle,revision);
  if (room != null ? room !== expected : action !== 'token' && action !== 'audio') return deny();
  // Closing one's own exact room must also work after a membership ends.
  if (action === 'stop') return {uid,room:expected,agent_id:null,voice_id:null};
  let verified: string | undefined;
  const result = await db.runTransaction(async tx => {
    const row = await tx.get(db.collection('avatars').doc(avatar));
    const {member} = await chatMembership(tx,row,uid,circle,revision);
    const owner = row.get('userId');
    if (!validMediaId(owner) || (await tx.get(db.doc('accountErasures/'+owner))).exists) return deny();
    const settings = projectChatPlayback(row.data()!);
    if (!settings.voiceEnabled) return deny();
    const agent = action === 'join' || action === 'speak' || (action === 'start' && data.agent_id);
    if (agent) {
      if (!settings.agentId || (data.agent_id != null && settings.agentId !== data.agent_id)) return deny();
      const grants = await tx.get(db.collection('liveAvatarPayments').doc(owner).collection('requests')
        .where('agentId','==',settings.agentId));
      const models = grants.docs.filter(g => g.get('avatarId') === avatar && g.get('state') === 'ready').map(g => g.get('model'));
      if (!livePlaybackModel(row.get('liveAvatar.model'),models)) return deny();
    }
    const turn = data.turn_id;
    let delivery = member;
    if (audio && turn != null) {
      if (typeof turn !== 'string' || !/^[a-zA-Z0-9_-]{16,80}$/.test(turn)) return deny();
      const chat = db.collection('avatarUserChats').doc(uid+'_'+avatar);
      const [receipt,reply] = await tx.getAll(chat.collection('turns').doc(turn),chat.collection('messages').doc('a-'+turn));
      delivery = receipt;
      if (receipt.get('state') !== 'done' || receipt.get('circleId') !== circle || receipt.get('revision') !== revision ||
          reply.get('user_id') !== uid || reply.get('avatar_id') !== avatar || reply.get('sender') !== 'avatar' ||
          typeof text !== 'string' || reply.get('content')?.trim() !== text.trim()) return deny();
    } else if (member.get('answers') >= 5 || (audio && text !== row.get('greetingText'))) return deny();
    if (audio && voice != null && voice !== settings.voiceId) return deny();
    const selected = audio ? settings.voiceId || '21m00Tcm4TlvDq8ikWAM' : null;
    if (selected) {
      // The audio track and the animation each have one provider dispatch
      // per saved answer. A rejected animation can still fall back to audio.
      const field = (turn == null ? 'greeting' : 'reply') + (action === 'audio' ? 'AudioIssued' : 'AgentIssued');
      if (delivery.get(field) === revision) return deny();
      const key = mediaKey([owner, avatar, selected]);
      if (verified !== key) {
        await verifyLiveVoice(selected,owner,avatar);
        verified = key;
      }
      tx.update(delivery.ref,{[field]:revision});
    }
    return {agent:agent ? settings.agentId : null,voice:selected};
  });
  return {uid,room:expected,agent_id:result.agent,voice_id:result.voice};
}

export const authorizeLiveSpeech = onRequest({region:'us-central1',invoker:'public',secrets:['ELEVENLABS_API_KEY']}, async (req,res) => {
  if (req.method !== 'POST' || !liveVoiceChat()) { res.sendStatus(404); return; }
  const caller = await verifiedToken(req,res);
  if (!caller) return;
  if (caller.firebase.sign_in_provider === 'anonymous') { res.sendStatus(403); return; }
  const maintenance = !req.body?.avatar_id && !req.body?.avatarId;
  if (maintenance && !await authorizedMaintenance(req,res)) return;
  try {
    res.json(await speechAccess(caller.uid,req.body,req.body.action,maintenance));
  } catch {
    res.sendStatus(403);
  }
});
