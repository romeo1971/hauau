import {publicationDeadline} from './avatarPublication';
import {createHash, randomUUID} from 'node:crypto';
import type {DocumentReference} from 'firebase-admin/firestore';

// Both HTTP chat backends share these Firestore receipts. Only a winning
// claim may publish the two messages or trigger answer-dependent effects.
export type SpeechStatus = 'notRequested' | 'accepted' | 'rejected' | 'unknown';

export class TurnError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function beginChatTurn(chat: DocumentReference, userId: string, avatarId: string,
  id: string, message: string) {
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(id)) throw new TurnError(400, 'Invalid turn ID');
  const receipt = chat.collection('turns').doc(id);
  const question = chat.collection('messages').doc('u-' + id);
  const reply = chat.collection('messages').doc('a-' + id);
  const avatar = chat.firestore.collection('avatars').doc(avatarId);
  const digest = createHash('sha256').update(message, 'utf8').digest('hex');
  const claim = randomUUID();
  const requireAccess = async (doc: FirebaseFirestore.DocumentSnapshot, tx: FirebaseFirestore.Transaction) => {
    if (!doc.exists || doc.get('deleting') || (doc.get('userId') !== userId && !(await publicationDeadline(doc,tx))))
      throw new TurnError(403, 'Avatar unavailable');
  };
  const replay = await chat.firestore.runTransaction(async tx => {
    const [current, profile] = await Promise.all([tx.get(receipt), tx.get(avatar)]);
    await requireAccess(profile,tx);
    const now = Date.now();
    if (current.exists) {
      if (current.get('digest') !== digest) throw new TurnError(409, 'Turn ID already used');
      if (current.get('state') === 'done') {
        if (current.get('speechPendingUntil') > now) throw new TurnError(202, 'Confirming speech');
        const answer = await tx.get(reply);
        if (!answer.exists) throw new TurnError(410, 'Answer removed');
        const stored = current.get('speechStatus');
        const speechStatus: SpeechStatus = stored ?? (current.get('speechConfirmed') === true ? 'accepted'
          : current.get('speechPendingUntil') !== undefined ? 'unknown' : 'notRequested');
        return {answer: answer.get('content') as string, sources: answer.get('sources') ?? [],
          confidence: answer.get('confidence') ?? 0,
          speechStatus, speakTriggered:speechStatus === 'accepted'};
      }
      if (current.get('state') === 'processing' && current.get('leaseUntil') > now)
        throw new TurnError(202, 'Processing');
    } else {
      tx.set(question, {sender:'user', content:message, text:message, timestamp:now, user_id:userId,
        avatar_id:avatarId, message_id:question.id, isUser:true});
      tx.set(chat, {userId, avatarId, updatedAt:now}, {merge:true});
    }
    tx.set(receipt, {digest, claim, state:'processing', leaseUntil:now + 15 * 60_000});
    return null;
  });
  return {
    replay,
    async finish(answer: string, sources: string[], confidence: number, pendingSpeech = false) {
      await chat.firestore.runTransaction(async tx => {
        const [current, profile] = await Promise.all([tx.get(receipt), tx.get(avatar)]);
        await requireAccess(profile,tx);
        if (current.get('claim') !== claim || current.get('state') !== 'processing')
          throw new TurnError(409, 'Turn was reclaimed');
        tx.set(reply, {sender:'avatar', content:answer, text:answer, timestamp:Date.now(),
          avatar_id:avatarId, user_id:userId, message_id:reply.id, isUser:false, sources, confidence});
        tx.update(receipt, {state:'done', speechStatus:pendingSpeech ? 'unknown' : 'notRequested',
          ...(pendingSpeech ? {speechPendingUntil:Date.now() + 7000} : {})});
      });
    },
    async confirmSpeech(status:SpeechStatus) {
      await chat.firestore.runTransaction(async tx => {
        const row = await tx.get(receipt);
        if (row.exists && row.get('claim') === claim && row.get('state') === 'done' && row.get('speechPendingUntil') > 0) {
          tx.update(receipt,{speechPendingUntil:0,speechStatus:status});
        }
      });
    },
    async release() {
      await chat.firestore.runTransaction(async tx => {
        const doc = await tx.get(receipt);
        if (doc.exists && doc.get('claim') === claim && doc.get('state') === 'processing')
          tx.update(receipt, {state:'retry'});
      });
    },
  };
}
