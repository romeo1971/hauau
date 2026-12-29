import {FieldValue} from 'firebase-admin/firestore';
import {randomBytes} from 'node:crypto';
import * as admin from 'firebase-admin';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {assertAvatarViewer,assertCanParticipate} from './avatarAccess';
import {prepareGhostEntry} from './ghostWallet';
import {mediaKey, runMediaTransaction, validMediaId} from './mediaPricing';

const tokenPattern = /^[A-Za-z0-9_-]{32}$/;

export const ghostAvatarShare = onCall({region: 'us-central1'}, async ({auth, data}) => {
  const {action, avatarId, browser, token} = data ?? {};
  const member = auth && auth.token.firebase?.sign_in_provider !== 'anonymous' ? auth.uid : null;
  const guestLink = action === 'previewLink';
  if (!validMediaId(avatarId) || (!guestLink && (typeof browser !== 'string' || !tokenPattern.test(browser))) ||
      (!guestLink && action !== 'link' && action !== 'open') || (action === 'open' &&
      (typeof token !== 'string' || !tokenPattern.test(token)))) {
    throw new HttpsError('invalid-argument', 'Invalid avatar share.');
  }
  if (data.viewer !== member || (action === 'link' && !member) || (guestLink && member)) {
    throw new HttpsError('unauthenticated', 'Account changed.');
  }
  const db = admin.firestore();
  const browserKey = guestLink ? '' : mediaKey(['browser', avatarId, browser]);
  const links = db.collection('ghostShareLinks');
  const source = (uid: string) => db.collection('ghostShareSources').doc(mediaKey([avatarId, uid]));
  const visits = db.collection('ghostShareVisits');

  return runMediaTransaction(db, async tx => {
    const avatar = await tx.get(db.collection('avatars').doc(avatarId));
    if (member) await assertCanParticipate(tx,avatar,member);
    else await assertAvatarViewer(tx,avatar,null);

    if (action === 'link' || guestLink) {
      // One opaque address per destination. Neither account nor sender token
      // belongs in crawler requests, cached image URLs or link metadata.
      const route = avatar.ref.collection('avatarShareRoutes').doc('current');
      const saved = await tx.get(route);
      const code = saved.exists ? saved.get('code') : randomBytes(24).toString('base64url');
      const stamp = avatar.updateTime!;
      const version = mediaKey([code,String(stamp.seconds),String(stamp.nanoseconds)]).slice(0,16);
      const preview = {path:'/s/'+code+'/'+version,public:avatar.get('isPublic')===true};
      if (!member) {
        if (!saved.exists) tx.create(route,{code});
        return preview;
      }
      const owner = source(member);
      const device = owner.collection('devices').doc(browserKey);
      const [prior, knownDevice] = await tx.getAll(owner, device);
      const share = prior.exists ? prior.get('token') as string : randomBytes(24).toString('base64url');
      if (!saved.exists) tx.create(route,{code});
      if (!prior.exists) {
        tx.create(owner, {token: share});
        tx.create(links.doc(share), {avatarId, sender: member});
      }
      if (!knownDevice.exists) tx.create(device, {createdAt: FieldValue.serverTimestamp()});
      return {...preview,token: share};
    }

    const link = await tx.get(links.doc(token));
    if (!link.exists || link.get('avatarId') !== avatarId) {
      throw new HttpsError('not-found', 'Unknown avatar share.');
    }
    const sender = link.get('sender') as string;
    if (member === sender) return {credited: false};
    const accountKey = member ? mediaKey(['account', avatarId, member]) : null;
    const browserVisit = visits.doc(browserKey);
    const accountVisit = accountKey ? visits.doc(accountKey) : null;
    const [ownDevice, browserRow] = await tx.getAll(source(sender).collection('devices').doc(browserKey), browserVisit);
    if (!member && ownDevice.exists) return {credited: false};
    const accountRow = accountVisit ? await tx.get(accountVisit) : null;
    // A signed-in recipient can use another device. A guest who signs in keeps their first visit.
    const seen = accountRow?.exists || (browserRow.exists &&
      (!member || browserRow.get('account') == null || browserRow.get('account') === accountKey));
    if (!seen) {
      const receipt = 'share_' + (accountKey ?? browserKey);
      const award = await prepareGhostEntry(tx, sender, receipt, 5, 'share', {avatarId});
      award();
    }
    if (!browserRow.exists) tx.create(browserVisit, {account: accountKey});
    else if (accountKey && browserRow.get('account') == null) tx.update(browserVisit, {account: accountKey});
    if (accountVisit && !accountRow?.exists) tx.create(accountVisit, {opened: true});
    return {credited: !seen};
  });
});
