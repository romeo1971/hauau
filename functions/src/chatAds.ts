import * as admin from 'firebase-admin';
import {createHash, randomUUID} from 'node:crypto';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {mediaKey, validMediaId} from './mediaPricing';
import {chatMembership} from './circles';
import {AgentAdsBidError, reserveChatAd, reportDisplayedChatAd} from './chatAdProvider';

const months = () => admin.firestore().collection('agentAdsMonths');
const turnPattern = /^[a-zA-Z0-9_-]{16,80}$/;
const periodPattern = /^20\d\d-(0[1-9]|1[0-2])$/;

export const chatAdPlacement = onCall({region: 'us-central1', secrets: ['AGENTADS_PUBLISHER_KEY']}, async ({auth, data}) => {
  if (!auth) throw new HttpsError('unauthenticated', 'Sign in required');
  if (!validMediaId(data?.avatarId) || typeof data.turnId !== 'string' || !turnPattern.test(data.turnId) ||
      !['reserve', 'displayed'].includes(data.action)) throw new HttpsError('invalid-argument', 'Invalid chat turn');
  // Keep old clients and pending impression retries dormant during the pause.
  if (process.env.HAUAU_AGENTADS_ENABLED !== 'true') return {};
  const key = process.env.AGENTADS_PUBLISHER_KEY;
  if (!key || process.env.FUNCTIONS_EMULATOR === 'true') return {};
  const db = admin.firestore();
  const chat = db.collection('avatarUserChats').doc(auth.uid + '_' + data.avatarId);
  const displayed = data.action === 'displayed';
  if (displayed ? typeof data.ticket !== 'string' || data.ticket.length !== 36
    : typeof data.session !== 'string' || !turnPattern.test(data.session)) return {};
  const placement = await db.runTransaction(async tx => {
    const turn = await tx.get(chat.collection('turns').doc(data.turnId));
    if (turn.get('state') !== 'done' || !turn.createTime || !validMediaId(turn.get('revision'))) return null;
    if (!displayed && (!turn.updateTime || Date.now() - turn.updateTime.toMillis() > 10 * 60_000)) return null;
    const period = turn.createTime.toDate().toISOString().slice(0, 7);
    const row = months().doc(period).collection('turns').doc(mediaKey([auth.uid, data.avatarId, data.turnId]));
    const [previous, avatar, question, reply, guard] = await tx.getAll(row, db.collection('avatars').doc(data.avatarId),
      chat.collection('messages').doc('u-' + data.turnId), chat.collection('messages').doc('a-' + data.turnId),
      db.collection('creditPackageOrders').doc(auth.uid));
    if (guard.get('deletionUntil') > Date.now()) return null;
    if (displayed ? previous.get('ticket') !== data.ticket || previous.get('displayed') : previous.exists) return null;
    if (!question.exists || !reply.exists || question.get('sender') !== 'user' || reply.get('sender') !== 'avatar' ||
        question.get('user_id') !== auth.uid || question.get('avatar_id') !== data.avatarId ||
        reply.get('user_id') !== auth.uid || reply.get('avatar_id') !== data.avatarId ||
        typeof question.get('content') !== 'string' || typeof reply.get('content') !== 'string' ||
        createHash('sha256').update(question.get('content')).digest('hex') !== turn.get('digest') ||
        !reply.createTime?.isEqual(reply.updateTime!)) return null;
    const query: string = question.get('content');
    const response: string = reply.get('content');
    if (!query.trim() || !response.trim()) return null;
    // Both the bid and its later impression must still belong to the exact
    // Circle revision which authorized the completed chat turn.
    try {
      await chatMembership(tx, avatar, auth.uid, turn.get('circleId'), turn.get('revision'));
    } catch (error) {
      if (error instanceof HttpsError && ['permission-denied', 'failed-precondition'].includes(error.code)) return null;
      throw error;
    }
    if (displayed) {
      tx.update(row, {displayed: true, displayedAt: admin.firestore.FieldValue.serverTimestamp()});
      return {row, trackingId: previous.get('trackingId') as string | null};
    }
    tx.create(row, {requestedAt: admin.firestore.FieldValue.serverTimestamp(), delivered: false, displayed: false,
      providerAttempted: true});
    return {row, input: {query, response}};
  });
  if (!placement) return {};
  const {row, input, trackingId} = placement;
  if (!input) {
    if (trackingId) {
      // An ambiguous acknowledgement must not trigger another billable event.
      let eventStatus = 'unconfirmed';
      try { await reportDisplayedChatAd(key, trackingId); eventStatus = 'accepted'; } catch {}
      await row.update({eventStatus});
    }
    return {};
  }
  let bid: Awaited<ReturnType<typeof reserveChatAd>>;
  try { bid = await reserveChatAd(key, input, mediaKey([auth.uid, data.session])); }
  catch (error) {
    await row.update({bidStatus: 'unconfirmed', bidError: error instanceof AgentAdsBidError ? error.kind : 'unexpected',
      ...(error instanceof AgentAdsBidError && error.httpStatus ? {providerHttpStatus: error.httpStatus} : {})});
    return {};
  }
  const receipt = bid.receipt;
  if (!('creative' in bid)) {
    await row.update({...receipt, delivered: bid.delivered, bidStatus: bid.delivered ? 'unusable' : 'noFill'});
    return {};
  }
  const ticket = randomUUID();
  await row.update({...receipt, bidStatus: 'filled', delivered: true, ticket, trackingId: bid.trackingId});
  return {creative: bid.creative, ticket};
});

export async function chatAdReport(period: unknown) {
  if (typeof period !== 'string' || !periodPattern.test(period)) throw new HttpsError('invalid-argument', 'Invalid month');
  const month = months().doc(period), turns = month.collection('turns');
  const [requests, notAttempted, delivered, displayed, report] = await month.firestore.runTransaction(tx => Promise.all([
    tx.get(turns.count()), tx.get(turns.where('providerAttempted', '==', false).count()),
    tx.get(turns.where('delivered', '==', true).count()), tx.get(turns.where('displayed', '==', true).count()), tx.get(month),
  ]), {readOnly: true});
  return {period, configured: Boolean(process.env.AGENTADS_PUBLISHER_KEY),
    requests: requests.data().count - notAttempted.data().count, delivered: delivered.data().count,
    displayed: displayed.data().count, statement: report.get('statement') ?? null};
}

// Reconcile an explicit publisher statement. Keep the source and revision,
// including confirmed zero, distinct from the absence of a statement.
export async function reconcileChatAdReport(uid: string, data: Record<string, unknown>) {
  const {period, micros, reference, revision} = data;
  if (typeof period !== 'string' || !periodPattern.test(period) || typeof micros !== 'number' ||
      !Number.isSafeInteger(micros) || micros < 0 || typeof reference !== 'string' ||
      !reference.trim() || reference.length > 180 || !Number.isInteger(revision)) {
    throw new HttpsError('invalid-argument', 'Monat, USD-Betrag und Belegreferenz prüfen.');
  }
  const month = months().doc(period);
  await month.firestore.runTransaction(async tx => {
    const old = (await tx.get(month)).get('statement');
    if (old?.micros === micros && old?.reference === reference.trim()) return;
    if ((old?.revision ?? 0) !== revision) throw new HttpsError('aborted', 'Stand hat sich geändert. Bitte neu laden.');
    const statement = {micros, currency: 'USD', reference: reference.trim(), revision: Number(revision) + 1,
      recordedBy: uid, recordedAt: Date.now()};
    tx.set(month, {statement}, {merge: true});
    tx.create(month.collection('statements').doc(String(statement.revision)), statement);
  });
  return {ok: true};
}
