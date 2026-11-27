import {parseScope} from './preparedContent';
import { authorizeAvatar } from './avatarHttpAccess';
import { projectChatPlayback } from './publicAvatarDirectory';
import { onRequest } from 'firebase-functions/v2/https';
import { RAGService } from './rag_service';
import * as admin from 'firebase-admin';
import {beginChatTurn, SpeechStatus, TurnError} from './chatTurn';

// Admin init (idempotent)
if (!admin.apps.length) {
  try {
    admin.initializeApp();
  } catch (_) {}
}

// A lost acknowledgement leaves delivery uncertain even if the agent already spoke.
export async function confirmChatSpeech(url: string, payload: {text: string; room: string; voice_id: string; turn_id?:string},
  timeoutMs = 4500): Promise<SpeechStatus> {
  try {
    const response = await fetch(url, {
      method:'POST', headers:{'Content-Type':'application/json'},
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
    const playback = projectChatPlayback(access.avatar.data()!);
    const voiceId = playback.lipsyncEnabled ? playback.voiceId : null;

    // Persistiere Chat serverseitig in Firestore
    const db = admin.firestore();
    const chatId = `${userId}_${avatarId}`;
    const now = Date.now();
    const chatRef = db.collection('avatarUserChats').doc(chatId);
    const messagesRef = chatRef.collection('messages');

    if (turnId !== undefined) {
      turn = await beginChatTurn(chatRef, userId, avatarId, turnId, message);
      if (turn.replay) {
        res.status(200).json({...turn.replay, avatarId, turnId});
        return;
      }
    } else {
      // Legacy API clients have no stable key. Preserve their existing history format.
      await chatRef.set({userId, avatarId, updatedAt:now}, {merge:true});
      await messagesRef.add({sender:'user', content:message, text:message, timestamp:now});
    }

    const rag = new RAGService();
    const response = await rag.generateAvatarResponse({
      query: message,
      mediaScope:parseScope(req.body.mediaScope), utcOffsetMinutes:req.body.utcOffsetMinutes,
      userId,
      avatarId,
    });

    // Avatar-Antwort speichern
    const answerText = response.response;
    const speech = voiceId && typeof room === 'string' && (room === ('user_' + userId + '_avatar_' + avatarId).slice(0,128)
        || (room.startsWith('mt-' + userId + '-') && /^\d+$/.test(room.slice(userId.length + 4))))
      ? {text:answerText,room,voice_id:voiceId,...(turnId ? {turn_id:turnId} : {})} : null;
    if (turn) {
      await turn.finish(answerText, response.sources, response.confidence, !!speech);
    } else {
      await messagesRef.add({sender:'avatar', content:answerText, text:answerText, timestamp:Date.now(),
        confidence:response.confidence, sources:response.sources});
    }

    // Orchestrator-Hook (serverseitiges Lipsync): nur wenn voiceId & room vorhanden
    let speechStatus:SpeechStatus = 'notRequested';
    if (speech) {
      const base = (process.env.ORCHESTRATOR_HTTP_BASE || 'https://romeo1971--lipsync-orchestrator-asgi.modal.run').replace(/\/$/,'');
      speechStatus = await confirmChatSpeech(base + '/speak',speech);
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
    if (e instanceof TurnError) {
      res.status(e.status).json({error:e.message});
      return;
    }
    if (turn) await turn.release().catch(() => {});
    console.warn('Chat generation failed');
    res.status(500).json({ error: 'Chat-Verarbeitung fehlgeschlagen' });
  }
});
