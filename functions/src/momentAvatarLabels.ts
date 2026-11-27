import * as admin from 'firebase-admin';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {publicTerms} from './avatarPublication';
import {projectPublicAvatar} from './publicAvatarDirectory';

export function momentAvatarLabel(uid:string, id:string, avatar?:FirebaseFirestore.DocumentData) {
  if (!avatar || avatar.deleting === true) return null;
  const profile = avatar.userId === uid ? avatar : projectPublicAvatar(id, avatar);
  if (!profile) return null;
  const name = [profile.nickname, profile.firstName, profile.lastName]
    .find(value => typeof value === 'string' && value.trim());
  return {id, name: typeof name === 'string' ? name.trim() : 'Avatar',
    image: typeof profile.avatarImageUrl === 'string' ? profile.avatarImageUrl : null};
}

export const getMomentAvatarLabels = onCall({region:'us-central1'}, async ({auth,data}) => {
  if (!auth) throw new HttpsError('unauthenticated','Login required');
  if (!Array.isArray(data?.ids) || data.ids.length > 30 ||
      data.ids.some((id:unknown) => typeof id !== 'string' || !id || id.includes('/') || id.length > 1500)) {
    throw new HttpsError('invalid-argument','Invalid avatar IDs');
  }
  const ids = [...new Set<string>(data.ids)];
  if (!ids.length) return [];
  const db = admin.firestore();
  const docs = await db.getAll(...ids.map(id => db.collection('avatars').doc(id)), {
    fieldMask:['userId','deleting','isPublic','publicationEpoch','nickname','firstName','lastName','nicknamePublic',
      'firstNamePublic','lastNamePublic','avatarImageUrl','imageUrls'],
  });
  const terms=await publicTerms(docs.filter(d=>d.get('userId')!==auth.uid));
  return docs.filter(d=>d.get('userId')===auth.uid||terms.has(d.id))
    .map(doc=>momentAvatarLabel(auth.uid,doc.id,doc.data())).filter(Boolean);
});
