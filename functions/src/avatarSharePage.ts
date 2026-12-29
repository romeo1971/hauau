import * as admin from 'firebase-admin';
import {onRequest} from 'firebase-functions/v2/https';
import {randomBytes} from 'node:crypto';
import {activeProjectId} from './config';
import {isLiveAvatar} from './avatarPublication';
import {activeAccountOwners} from './stripeAccountOwner';
import {projectPublicAvatar,releasedAvatarName} from './publicAvatarDirectory';
import {avatarShareImage,avatarShareImageVersion} from './avatarShareImage';

// Firebase forwards the complete Hosting path. No fragment or referrer
// participates in the lookup and preview fetches never call the reward API.
const route = /^\/s\/([A-Za-z0-9_-]{32})\/(?:([a-f0-9]{16})|([a-f0-9]{64})\.jpg)$/;
const escape = (text:string) => text.replace(/&/g,'&amp;').replace(/"/g,'&quot;')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/'/g,'&#39;');

export function shareOrigin(project:string,host:string) {
  const allowed=[project+'.web.app',project+'.firebaseapp.com'];
  if(project==='hauau-prod')allowed.push('hauau.de','www.hauau.de');
  return 'https://'+(allowed.includes(host)?host:allowed[0]);
}

async function destination(db:FirebaseFirestore.Firestore,code:string) {
  return db.runTransaction(async tx=>{
    const matches=await tx.get(db.collectionGroup('avatarShareRoutes').where('code','==',code).limit(2));
    if(matches.size!==1)return null;
    const link=matches.docs[0], ref=link.ref.parent.parent;
    if(link.id!=='current'||ref?.parent.path!=='avatars')return null;
    const avatar=await tx.get(ref);
    const owner=avatar.get('userId');
    if(!avatar.exists||avatar.get('deleting')||!(await activeAccountOwners(db,[owner],tx)).has(owner))return null;
    return avatar;
  },{readOnly:true});
}

export async function shareResponse(db:FirebaseFirestore.Firestore,path:string,origin:string) {
  const match=route.exec(path);
  if(!match)return null;
  const [,code,,photo]=match;
  const avatar=await destination(db,code);
  if(!avatar)return null;
  const live=isLiveAvatar(avatar);
  if(photo){
    if(!live)return null;
    const jpeg=await avatarShareImage(avatar,photo);
    return jpeg?{type:'image/jpeg',body:jpeg}:null;
  }
  const profile=live?projectPublicAvatar(avatar.id,avatar.data()):null;
  const title=profile?releasedAvatarName(profile):'hauau';
  const description=profile?.shortBio?Array.from(profile.shortBio).slice(0,80).join(''):'hauau · HOW•ARE•U';
  const version=live?await avatarShareImageVersion(avatar):null;
  const image=version?origin+'/s/'+code+'/'+version+'.jpg':null;
  // Use the existing visitor route. The only accepted fragment value is
  // the existing optional attribution token, never a caller-provided path.
  const target='/#/feed/'+encodeURIComponent(avatar.id);
  const nonce=randomBytes(18).toString('base64');
  const html=`<!doctype html><html><head><meta charset="utf-8">
<title>${escape(title)}</title>
<meta property="og:type" content="website">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:url" content="${escape(origin+path)}">
${image?`<meta property="og:image" content="${escape(image)}">
<meta property="og:image:secure_url" content="${escape(image)}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="600">
<meta property="og:image:height" content="600">
<meta property="og:image:alt" content="${escape(title)}">`:''}
<meta name="viewport" content="width=device-width,initial-scale=1">
</head><body><a href="${escape(target)}">${escape(title)}</a>
<script nonce="${nonce}">const token=/^#share=([A-Za-z0-9_-]{32})$/.exec(location.hash);
location.replace(${JSON.stringify(target)}+(token?'?share='+token[1]:''));</script></body></html>`;
  return {type:'text/html; charset=utf-8',body:html,nonce};
}

export const avatarSharePage=onRequest({
  region:'us-central1',invoker:'public',memory:'512MiB',concurrency:4,timeoutSeconds:30,
},async(req,res)=>{
  res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
  if(!['GET','HEAD'].includes(req.method)){res.set('Allow','GET, HEAD').status(405).end();return;}
  try{
    const origin=shareOrigin(activeProjectId(),req.hostname);
    const response=await shareResponse(admin.firestore(),req.path,origin);
    if(!response){res.status(404).end();return;}
    if(response.nonce)res.set('Content-Security-Policy',
      "default-src 'none'; script-src 'nonce-"+response.nonce+"'; base-uri 'none'; frame-ancestors 'none'");
    res.set('Content-Type',response.type).status(200).send(response.body);
  }catch{
    res.status(503).end();
  }
});
