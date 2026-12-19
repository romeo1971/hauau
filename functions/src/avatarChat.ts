import {speechRoom} from './liveSpeech';
import { authorizeAvatar } from './avatarHttpAccess';
import {avatarProfileFacts} from './avatarProfileFacts';
import { projectChatPlayback } from './publicAvatarDirectory';
import { HttpsError,onRequest } from 'firebase-functions/v2/https';
import {onDocumentDeleted} from 'firebase-functions/v2/firestore';
import {Errors, Pinecone} from '@pinecone-database/pinecone';
import {validMediaId} from './mediaPricing';
import { RAGService } from './rag_service';
import * as admin from 'firebase-admin';
import {beginChatTurn, SpeechStatus, TurnError} from './chatTurn';

// Admin init (idempotent)
if (!admin.apps.length) {
  try {
    admin.initializeApp();
  } catch (_) {}
}

export const removeChatMessageMemory = onDocumentDeleted({
  document: 'avatarUserChats/{chatId}/messages/{messageId}', region: 'us-central1',
  secrets: ['PINECONE_API_KEY'], retry: true,
}, async event => {
  const removed = event.data;
  if (!removed) return;
  const uid = removed.get('user_id');
  const chat = removed.ref.parent.parent, id = removed.id;
  if (!validMediaId(uid) || !chat || (removed.get('message_id') ?? id) !== id) return;
  const db = chat.firestore;
  const facts = db.collection('avatarFactsQueue').where('source_message_id', '==', id)
    .where('source_chat_id', '==', chat.id);
  const aid = await db.runTransaction(async tx => {
    const [current, parent] = await tx.getAll(removed.ref, chat);
    if (current.exists) return; // a delayed delivery after recreation
    const owner = parent.get('userId') ?? parent.get('user_id');
    const avatar = parent.get('avatarId') ?? parent.get('avatar_id');
    // Older rows can lack avatar_id. Resolve it only from this user's
    // server-written parent, never by splitting a composite ID on '_'.
    const aid = removed.get('avatar_id') ?? (owner === uid ? avatar : undefined);
    if (!validMediaId(aid) || chat.id !== uid + '_' + aid ||
        (owner != null && owner !== uid) || (avatar != null && avatar !== aid)) return;
    const summaries = db.collection('users').doc(uid).collection('avatars').doc(aid).collection('dailySummaries');
    const [days, candidates] = await Promise.all([
      tx.get(summaries.where('source_message_ids', 'array-contains', id)),
      tx.get(facts),
    ]);
    if (parent.get('nameSource') === id && owner === uid && avatar === aid) {
      tx.update(chat, {nameSource: admin.firestore.FieldValue.delete()});
    }
    for (const day of days.docs) {
      const position = day.get('source_message_ids').indexOf(id);
      const version = day.get('source_created')?.[position];
      if (!version || version.isEqual(removed.createTime)) tx.delete(day.ref);
    }
    // A confirmed review is an independent owner decision. Never remove it
    // because of a delayed delete of the original conversation.
    for (const item of candidates.docs) {
      if (item.get('user_id') === uid && item.get('avatar_id') === aid && item.get('status') === 'pending') {
        tx.delete(item.ref);
      }
    }
    return aid;
  });
  if (!aid) return;

  // The provider cleanup can be retried after Firestore has already been
  // cleared. Never target a whole date, an entire chat or an unrelated index.
  const pc = new Pinecone({apiKey: process.env.PINECONE_API_KEY!});
  const indexes = new Set((await pc.listIndexes()).indexes?.map(index => index.name));
  const base = process.env.PINECONE_INDEX || 'avatars-index';
  const part = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24);
  const historical = [base, part(uid), part(aid)].join('-').slice(0, 45);
  const filter = {$and: [{user_id: {$eq: uid}}, {avatar_id: {$eq: aid}}, {$or: [
    {$and: [{type: {$eq: 'chat_conversation'}}, {$or: [{question_id: {$eq: id}}, {reply_id: {$eq: id}}]}]},
    {$and: [{type: {$eq: 'user_daily_summary'}}, {source_message_ids: {$in: [id]}}]},
  ]}]};
  for (const name of new Set([base, historical, process.env.PINECONE_INDEX || 'sunriza',
    process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data'])) {
    if (!indexes.has(name)) continue;
    try {
      await pc.index(name).namespace(chat.id).deleteMany(filter);
    } catch (error) {
      if (!(error instanceof Errors.PineconeNotFoundError)) throw error;
    }
  }
});

// A lost acknowledgement leaves delivery uncertain even if the agent already spoke.
export async function confirmChatSpeech(url: string, payload: {text: string; room: string; voice_id: string; turn_id?:string},
  timeoutMs = 4500, authorization?:string): Promise<SpeechStatus> {
  try {
    const response = await fetch(url, {
      method:'POST', redirect:'error', headers:{'Content-Type':'application/json',...(authorization && {Authorization:authorization})},
      body:JSON.stringify(payload), signal:AbortSignal.timeout(timeoutMs),
    });
    if ([400,401,403,404,405,415,422,429].includes(response.status)) return 'rejected';
    if (!response.ok) return 'unknown';
    const result = await response.json() as {status?:string};
    if (result?.status === 'ok') return 'accepted';
    if (result?.status === 'ignored' || result?.status === 'rejected') return 'rejected';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

export const avatarChat = onRequest({ 
  region: 'us-central1', 
  cors: true,
  invoker: 'public',
  secrets: ['PINECONE_API_KEY', 'MISTRAL_API_KEY']
}, async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  let turn: Awaited<ReturnType<typeof beginChatTurn>> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  try {
    const { message, avatarId, userId, room, turnId } = (req.body || {}) as {
      turnId?: string;
      message?: string;
      avatarId?: string;
      userId?: string;
      voiceId?: string;
      room?: string;
    };

    if (typeof message !== 'string' || !message.trim() || !avatarId || !userId || (turnId !== undefined && typeof turnId !== 'string')) {
      res.status(400).json({ error: 'message, avatarId und userId erforderlich' });
      return;
    }

    const access = await authorizeAvatar(req, res, userId, avatarId, true);
    if (!access) return;
    const {circleId,revision}=req.body;
    if (!turnId || typeof circleId!=='string' || typeof revision!=='string' || message.length>16000) {res.sendStatus(403);return;}
    const avatar = access.avatar.data()!;
    const playback = projectChatPlayback(avatar);
    const voiceId = playback.lipsyncEnabled ? playback.voiceId : null;

    // Persistiere Chat serverseitig in Firestore
    const db = admin.firestore();
    const chatId = `${userId}_${avatarId}`;
    const chatRef = db.collection('avatarUserChats').doc(chatId);
    turn = await beginChatTurn(chatRef,userId,avatarId,turnId,message,circleId,revision);
    if (turn.replay) {
      res.status(200).json({...turn.replay,avatarId,turnId});
      return;
    }
    const active = turn;
    let renewing = false;
    const deadline = Date.now() + 15 * 60_000;
    heartbeat = setInterval(async () => {
      if (renewing) return;
      renewing = true;
      try {
        if (Date.now() >= deadline || !await active.renew()) clearInterval(heartbeat);
      } catch {
        // A failed refresh cannot grant a claim. Finish rechecks both owners.
      } finally { renewing = false; }
    }, 15_000);
    const rag = new RAGService();
    const response = await rag.generateAvatarResponse({
      query: message,
      userId,
      avatarId,
      avatarProfile: avatarProfileFacts(avatar),
      avatarOwner: avatar.userId === userId,
      async requireQuestion() {
        const row = await chatRef.collection('messages').doc('u-' + turnId).get();
        if (row.get('sender') !== 'user' || row.get('content') !== message || row.get('user_id') !== userId ||
            row.get('avatar_id') !== avatarId) throw new TurnError(410, 'Question removed');
      },
      context:turn.context,
    });

    // Avatar-Antwort speichern
    const answerText = response.response;
    const speech = voiceId && room === speechRoom(userId,avatarId,circleId,revision)
      ? {text:answerText,room,voice_id:voiceId,turn_id:turnId,avatar_id:avatarId,circle_id:circleId,revision} : null;
    await turn.finish(answerText,response.sources,response.confidence,!!speech);
    let speechStatus:SpeechStatus = 'notRequested';
    if (speech) {
      const base = (process.env.ORCHESTRATOR_HTTP_BASE || 'https://romeo1971--lipsync-orchestrator-asgi.modal.run').replace(/\/$/,'');
      speechStatus = base === 'https://romeo1971--lipsync-orchestrator-asgi.modal.run'
        ? await confirmChatSpeech(base + '/speak',speech,4500,req.get('authorization')) : 'rejected';
      if (turn) await turn.confirmSpeech(speechStatus);
    }

    res.status(200).json({
      answer: response.response,
      ...(turnId ? {turnId} : {}),
      sources: response.sources,
      confidence: response.confidence,
      avatarId,
      voiceId: access.avatar.get('userId') === userId ? voiceId || null : null,
      room: room || null,
      speechStatus,
      speakTriggered:speechStatus === 'accepted',
    });
  } catch (e: any) {
    if (turn) await turn.release().catch(() => {});
    if(e instanceof HttpsError){res.status(e.httpErrorCode.status).json({error:e.message});return;}
    if (e instanceof TurnError) {
      res.status(e.status).json({error:e.message});
      return;
    }
    console.warn('Chat generation failed');
    res.status(500).json({ error: 'Chat-Verarbeitung fehlgeschlagen' });
  } finally {
    clearInterval(heartbeat);
  }
});
