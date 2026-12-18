import {privateChatDeadline} from './avatarPublication';
import * as admin from 'firebase-admin';
import type { Request, Response } from 'express';

export async function verifiedToken(req: Request, res: Response) {
  const token = /^Bearer (\S+)$/i.exec(req.get('authorization') || '')?.[1];
  const user = token ? await admin.auth().verifyIdToken(token,true).catch(() => null) : null;
  if (!user) { res.sendStatus(401); return null; }
  return user;
}

export async function authorizedMaintenance(req: Request, res: Response) {
  const user = await verifiedToken(req, res);
  if (!user) return false;
  if (user.isAdmin !== true) { res.sendStatus(403); return false; }
  const [record, erased] = await Promise.all([
    admin.auth().getUser(user.uid).catch(() => null),
    admin.firestore().doc('accountErasures/'+user.uid).get(),
  ]);
  if (!record || record.disabled || record.customClaims?.isAdmin !== true || erased.exists) {
    res.sendStatus(403); return false;
  }
  return true;
}

export async function verifiedCaller(req: Request, res: Response, claimedUid: unknown) {
  const user = await verifiedToken(req, res);
  if (!user) return null;
  if (user.uid !== claimedUid) { res.sendStatus(403); return null; }
  return user;
}

export async function authorizeAvatar(req: Request, res: Response, claimedUid: unknown, id: unknown, publicChat = false) {
  const user = await verifiedCaller(req, res, claimedUid);
  if (!user) return null;
  if (typeof id !== 'string' || !id || id.includes('/')) {
    res.sendStatus(403); return null;
  }
  const db=admin.firestore(),root=db.collection('avatars').doc(id);
  const [avatar,member,erasure]=await db.getAll(root,root.collection('avatarMembers').doc(user.uid),db.doc('accountErasures/'+user.uid));
  if (member.get('blocked') === true || erasure.exists) {
    res.sendStatus(403); return null;
  }
  if (!avatar.exists || avatar.get('deleting') === true ||
      (avatar.get('userId') !== user.uid && !(publicChat && user.firebase?.sign_in_provider !== 'anonymous' && await privateChatDeadline(avatar)))) {
    res.sendStatus(403); return null;
  }
  return {uid: user.uid, avatar};
}
