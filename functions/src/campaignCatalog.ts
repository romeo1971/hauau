import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import {accountDeletionPending} from './stripeAccountOwner';
import {isLiveAvatar} from './avatarPublication';
import {sourceVersion} from './campaignSeats';
import {identityUrl,mediaKey,mediaFolders, MediaType, validMediaId} from './mediaPricing';
import {usableGalleryMedia} from './galleryStorageTier';

const rootEmail = 'struppilog@gmail.com';
const roles = () => admin.firestore().collection('campaignAdmins');

export function isPrincipalAddress(email: string | undefined) {
  return email?.toLowerCase() === rootEmail;
}

export async function requirePrincipal(tx:FirebaseFirestore.Transaction,uid:string) {
  if(!uid || await accountDeletionPending(tx,uid) || await campaignRole(uid,tx)!=='principal')
    throw new HttpsError('permission-denied','principal-required');
}

export async function campaignRole(uid: string, tx?: FirebaseFirestore.Transaction) {
  const user = await admin.auth().getUser(uid);
  if (user.disabled || !user.emailVerified) return 'none';
  if (isPrincipalAddress(user.email)) {
    const binding = admin.firestore().doc('campaignSettings/principal');
    // A recheck inside a write must read the existing binding in that
    // transaction. Only the normal entry point can establish a new one.
    const isRoot = tx ? (await tx.get(binding)).get('uid')===uid : await binding.firestore.runTransaction(async tx => {
      const saved = await tx.get(binding);
      if (saved.exists) return saved.get('uid') === uid;
      tx.create(binding, {uid});
      return true;
    });
    if (isRoot) return 'principal';
  }
  const role=roles().doc(uid);
  return (tx ? await tx.get(role) : await role.get()).exists ? 'admin' : 'none';
}

export async function appointAdmin(uid: string, email: unknown) {
  if (await campaignRole(uid) !== 'principal') throw new HttpsError('permission-denied','Principal required.');
  if (typeof email !== 'string' || !email.trim()) throw new HttpsError('invalid-argument','Email required.');
  const user = await admin.auth().getUserByEmail(email.trim());
  if (!user.emailVerified || user.disabled) throw new HttpsError('failed-precondition','Verified account required.');
  const role=roles().doc(user.uid);
  await role.firestore.runTransaction(async tx=>{
    await requirePrincipal(tx,uid);
    if(await accountDeletionPending(tx,user.uid))throw new HttpsError('failed-precondition','Account unavailable.');
    tx.set(role,{appointedBy:uid,email:user.email,appointedAt:admin.firestore.FieldValue.serverTimestamp()});
  });
  return {ok:true};
}

const types = Object.keys(mediaFolders) as MediaType[];
export const clean = (s: unknown, limit=180) => typeof s === 'string' ? s.trim().slice(0,limit) : '';

export async function catalogPage(input: any) {
  const selected = input.kind === 'all' ? types : types.filter(t=>t===input.kind);
  const index = input.cursor?.group ?? 0;
  if (!selected.length || !Number.isInteger(index) || index < 0 || index >= selected.length)
    throw new HttpsError('invalid-argument','Invalid page.');
  const db = admin.firestore(), kind = selected[index];
  let query = db.collectionGroup(mediaFolders[kind]).orderBy(admin.firestore.FieldPath.documentId()).limit(80);
  const after = input.cursor?.after;
  if (after) {
    if (typeof after !== 'string' || after.split('/').length % 2 !== 0 || after.length > 2000)
      throw new HttpsError('invalid-argument','Invalid cursor.');
    query = query.startAfter(db.doc(after));
  }
  const page = await query.get();
  const rows = await usableGalleryMedia(page.docs.filter(d=>d.ref.path.split('/').length===4 && d.ref.path.startsWith('avatars/')));
  const parents = [...new Set(rows.map(d=>d.ref.parent.parent!.id))];
  const avatars = parents.length ? await db.getAll(...parents.map(id=>db.collection('avatars').doc(id))) : [];
  const byId = new Map(avatars.filter(a=>input.publicOnly!==true || isLiveAvatar(a)).map(a=>[a.id,a]));
  const search = clean(input.query).toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const tag = clean(input.tag).toLocaleLowerCase();
  const items = rows.flatMap(d=>{
    const a = byId.get(d.ref.parent.parent!.id);
    if (!a?.exists || !clean(d.get('url'),3000)||a.get('deleting') || !validMediaId(a.get('userId'))) return [];
    const title = clean(d.get('originalFileName')) || d.id;
    const tags: string[] = Array.isArray(d.get('tags')) ? d.get('tags').filter((t:unknown)=>typeof t==='string') : [];
    const owner = clean(a.get('name')) || clean([a.get('firstName'),a.get('lastName')].filter(Boolean).join(' ')) || a.id;
    const category = clean(d.get('category'));
    const words = [title,owner,category,kind,...tags].join(' ').toLocaleLowerCase();
    if (!search.every(word=>words.includes(word)) || (tag && ![category,...tags].some(t=>t.toLocaleLowerCase()===tag))) return [];
    return [{avatarId:a.id, mediaId:d.get('id') || d.id, documentId:d.id, mediaType:kind, name:title, owner, ownerId:a.get('userId'), tags,category,
      version:sourceVersion({key:mediaKey([a.id,kind,d.id]),sellerId:a.get('userId'),mediaUrl:identityUrl(d.data()),sourceCreatedAt:d.createTime})}];
  });
  const next = page.size===80 ? {group:index,after:page.docs[79].ref.path} : index+1<selected.length ? {group:index+1} : null;
  return {items,next};
}
