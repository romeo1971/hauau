import * as admin from 'firebase-admin';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {onRequest} from 'firebase-functions/v2/https';
import {activeProjectId} from './config';
import {activeAccountOwners} from './stripeAccountOwner';
import {isLiveAvatar,privateChatDeadline} from './avatarPublication';
import {avatarShareImage,avatarShareImageVersion} from './avatarShareImage';
import {deliverySettings,embedPosterUrl,evictMedia} from './mediaDelivery';
import {validMediaId} from './mediaPricing';

// Do not send profile data, the full original, a private placeholder or feed
// cursors to an idle frame. Flutter checks the same grant again on activation.
export async function embedPoster(id:string, version?:string) {
  if (!validMediaId(id) || (version!==undefined && !/^[a-f0-9]{64}$/.test(version))) return null;
  const db=admin.firestore();
  const doc=await db.collection('avatars').doc(id).get();
  if (!isLiveAvatar(doc)) return null;
  const owner=doc.get('userId');
  const [expiresAt,owners]=await Promise.all([privateChatDeadline(doc),activeAccountOwners(db,[owner])]);
  if (expiresAt<=Date.now() || !owners.has(owner)) return null;
  if (version!==undefined) {
    const jpeg=await avatarShareImage(doc,version);
    return expiresAt>Date.now()?jpeg:null;
  }
  const image=await avatarShareImageVersion(doc);
  if (!image) return {id,expiresAt};
  const config=await deliverySettings();
  if (expiresAt<=Date.now()) return null;
  const poster=config ? embedPosterUrl(config,id,image,expiresAt)
    : 'https://us-central1-'+activeProjectId()+'.cloudfunctions.net/avatarEmbedPoster?id='+encodeURIComponent(id)+'&version='+image;
  return {id,expiresAt,poster};
}

export const avatarEmbedPoster=onRequest({region:'us-central1',memory:'512MiB',cors:true},async (req,res)=>{
  res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  const {id,version}=req.query;
  if (req.method!=='GET' || typeof id!=='string' || (version!==undefined && typeof version!=='string')) {
    res.status(400).end();
    return;
  }
  try {
    const result=await embedPoster(id,version);
    if (!result) res.status(403).end();
    else if (Buffer.isBuffer(result)) res.type('image/jpeg').send(result);
    else res.json(result);
  } catch {
    res.status(503).end();
  }
});

// Share previews are Firestore derivatives, so a Storage delete event will
// never cover them. A delayed event addresses only the old image version.
export const evictAvatarPoster=onDocumentWritten({
  region:'us-central1',document:'avatars/{avatarId}/sharePreview/hero',retry:true,
},async event=>{
  const version=event.data?.before.get('version');
  if (typeof version==='string' && version!==event.data?.after.get('version')) {
    await evictMedia('poster/'+event.params.avatarId,version);
  }
});
