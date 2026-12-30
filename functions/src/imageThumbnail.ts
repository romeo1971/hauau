import * as admin from 'firebase-admin';
import {https} from 'firebase-functions/v1';
import {assertAvatarViewer} from './avatarAccess';
import {validMediaId} from './mediaPricing';
import {activeProjectId} from './config';
import {galleryMediaUsable} from './galleryStorageTier';

// The stored URL is a locator. It never grants direct Storage access.
export function thumbnailUrl(avatar:string, image:string, file:string, generation:string, project=activeProjectId()) {
  const query = new URLSearchParams({avatar,image,file,generation});
  return `https://us-central1-${project}.cloudfunctions.net/imageThumbnail?${query}`;
}

export async function thumbnailFile(db:FirebaseFirestore.Firestore, query:Record<string,unknown>, project=activeProjectId(), authenticated?:string) {
  const {avatar,image,file,generation}=query;
  if (!validMediaId(avatar) || !validMediaId(image) || typeof file!=='string' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(file) ||
      typeof generation!=='string' || !/^\d+$/.test(generation)) return null;
  const url=thumbnailUrl(avatar,image,file,generation,project);
  return db.runTransaction(async tx=>{
    const ref=db.collection('avatars').doc(avatar);
    const [profile,row]=await tx.getAll(ref,ref.collection('images').doc(image));
    if (!profile.exists || !row.exists || row.get('thumbUrl')!==url || row.get('thumbnailLocator')!==url ||
        row.get('thumbnailSource')!==row.get('url') || row.get('rightsUid')!==profile.get('userId') ||
        row.get('saleSuspended')===true) return null;
    await assertAvatarViewer(tx,profile,authenticated ?? null);
    if(authenticated!==profile.get('userId') && !await galleryMediaUsable(row,tx))return null;
    return {path:`avatars/${avatar}/images/thumbs/${image}_${file}.jpg`,generation};
  },{readOnly:true});
}

export const imageThumbnail=https.onRequest(async(req,res)=>{
  res.set('Cache-Control','private,no-store');
  res.set('Access-Control-Allow-Origin','*');
  res.set('X-Content-Type-Options','nosniff');
  res.set('Access-Control-Allow-Headers','Authorization');
  if (req.method==='OPTIONS') {res.status(204).end();return;}
  if (req.method!=='GET' && req.method!=='HEAD') {res.sendStatus(405);return;}
  try {
    const header=req.get('Authorization');
    const login=header?.startsWith('Bearer ') ? await admin.auth().verifyIdToken(header.slice(7)).catch(()=>null) : null;
    if (header && !login) {res.sendStatus(401);return;}
    const file=await thumbnailFile(admin.firestore(),req.query,activeProjectId(),login?.uid);
    if (file) {
      const [bytes]=await admin.storage().bucket().file(file.path,{generation:file.generation}).download();
      res.type('image/jpeg').send(bytes);
      return;
    }
  } catch (error) {
    const code=(error as {code?:unknown}).code;
    if (code!==404 && code!=='permission-denied') {res.sendStatus(503);return;}
  }
  res.sendStatus(404);
});
