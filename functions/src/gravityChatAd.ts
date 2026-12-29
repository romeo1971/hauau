import {Gravity} from '@gravity-ai/api';
import {createHash} from 'node:crypto';
import * as admin from 'firebase-admin';
import {onRequest} from 'firebase-functions/v2/https';
import {authorizeAvatar} from './avatarHttpAccess';
import {activeProjectId} from './config';

const placement = 'hauau-web-chat-unter-eingabe';
const gravity = new Gravity({production: false, alwaysReturn: true, supportsSpec: false, enableFrames: false});

function landingPage(value: unknown, ...measurements:unknown[]): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return;
    // Never use a tracking redirect as the destination of a test click.
    for (const raw of measurements) {
      if (typeof raw !== 'string' || !URL.canParse(raw)) continue;
      const link = new URL(raw);
      if (link.hostname === url.hostname && link.pathname === url.pathname) return;
    }
    url.search = '';
    url.hash = '';
    return url.href;
  } catch { /* A text-only test ad can still be displayed. */ }
  return undefined;
}

export const gravityChatAd = onRequest({region: 'us-central1', cors: true, invoker: 'public',
  secrets: ['GRAVITY_API_KEY']}, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (activeProjectId() !== 'hauau-dev') { res.sendStatus(404); return; }
  if (req.method !== 'POST') { res.sendStatus(405); return; }
  const {userId, avatarId, turnId, action = 'reserve'} = req.body ?? {};
  if (action !== 'reserve' && action !== 'displayed') { res.sendStatus(400); return; }
  if (typeof turnId !== 'string' || !/^[\w-]{16,80}$/.test(turnId)) { res.sendStatus(400); return; }
  const access = await authorizeAvatar(req, res, userId, avatarId, true);
  if (!access) return;
  if (!process.env.GRAVITY_API_KEY) { res.status(503).json({status: 'unconfigured'}); return; }
  const db = admin.firestore();
  const chat = db.collection('avatarUserChats').doc(access.uid + '_' + avatarId);
  const turn = chat.collection('turns').doc(turnId);
  const reservation = turn.collection('ads').doc('gravity');
  // Both Hauau chat backends claim the turn before starting their LLM call.
  const input = await db.runTransaction(async tx => {
    const [receipt, question, previous] = await tx.getAll(turn, chat.collection('messages').doc('u-' + turnId), reservation);
    if (action === 'displayed') {
      if (previous.exists && !previous.get('displayedAt') && receipt.get('state') === 'done')
        tx.update(reservation, {displayedAt: admin.firestore.FieldValue.serverTimestamp()});
      return null;
    }
    if (!receipt.exists) return {pending: true} as const;
    if (!['processing','done'].includes(receipt.get('state')) || previous.exists ||
        !receipt.createTime || Date.now() - receipt.createTime.toMillis() > 10 * 60_000) return null;
    const content = question.get('content');
    if (typeof content !== 'string' || createHash('sha256').update(content).digest('hex') !== receipt.get('digest')) return null;
    tx.create(reservation, {requestedAt: admin.firestore.FieldValue.serverTimestamp()});
    return {pending:false} as const;
  });
  if (!input) { res.sendStatus(204); return; }
  if (input.pending) { res.status(202).json({status: 'pending'}); return; }
  // Authorize and deduplicate internally. The test provider sees only
  // fixtures, never the incoming socket, headers, chat or identity.
  const result = await gravity.getAds({
    ip: '192.0.2.1',
    body: {gravity_context: {
      user: {id: 'hauau-test-user'},
      sessionId: 'hauau-test-session',
      device: {ua: 'Hauau-Test/1.0', locale: 'en-US', timezone: 'UTC'},
    }},
  }, [{role: 'user', content: 'hauau test'}], [{placement: 'below_response', placement_id: placement}]);
  const ad = result.ads[0];
  const destination = landingPage(ad?.url, ad?.clickUrl, ad?.impUrl);
  const headline = ad?.title?.trim() || ad?.brandName?.trim() || ad?.adText?.trim();
  console.info('Gravity test ad', {providerStatus: result.status, ads: result.ads.length});
  if (!headline) {
    res.status(200).json({providerStatus: result.status}); return;
  }
  res.json({providerStatus: result.status, creative: {headline, description: ad.adText ?? '', cta: ad.cta ?? '',
    brand: ad.brandName ?? '', ...(destination && {destination})}});
});
