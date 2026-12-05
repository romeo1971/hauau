import * as admin from 'firebase-admin';
import {randomUUID} from 'node:crypto';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {isLiveAvatar,privateChatDeadline} from './avatarPublication';
import {legacyOwnership,mediaFolders,mediaKey,scopedReceipt,storedMediaOffer,validMediaId} from './mediaPricing';
import {permitsMusicSample} from './mediaMusicLicense';
import {ghostWallet,prepareGhostEntry} from './ghostWallet';
import {circleMediaDuration} from './mediaOfferPreview';
import {sourcePath} from './mediaMoment';

type Tx = FirebaseFirestore.Transaction;
type Doc = FirebaseFirestore.DocumentSnapshot;
type Ref = FirebaseFirestore.DocumentReference;
type Post = {type:'video'|'audio'|'image'|'document'; documentId:string; title:string; caption:string; points:number; redeemPoints:number};
type PublishedPost = Post & {mediaId:string; key:string; version:string; duration:number};
const denied = () => new HttpsError('permission-denied','Circle unavailable.');
const changed = () => new HttpsError('failed-precondition','Circle changed. Open it again.');
const invalid = () => new HttpsError('invalid-argument','Invalid Circle.');
const points = (v:unknown,min:number,max:number) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
function draftPosts(data:any):Post[] {
  if (!Array.isArray(data.posts) || !data.posts.length || data.posts.length > 5) throw invalid();
  const seen = new Set<string>();
  return data.posts.map((p:any) => {
    if (!p || !['video','audio','image','document'].includes(p.type) || !validMediaId(p.documentId) ||
        !points(p.points,5,10) || !points(p.redeemPoints ?? 0,0,Number.MAX_SAFE_INTEGER) ||
        typeof p.title !== 'string' || !p.title.trim() || p.title.length>180 ||
        typeof p.caption !== 'string' || p.caption.length>1600) throw invalid();
    const key = mediaKey([p.type,p.documentId]);
    if (seen.has(key)) throw invalid();
    seen.add(key);
    return {type:p.type,documentId:p.documentId,title:p.title.trim(),caption:p.caption.trim(),
      points:p.points,redeemPoints:p.redeemPoints ?? 0};
  });
}
async function source(tx:Tx, avatar:Doc, post:Post) {
  const doc = await tx.get(avatar.ref.collection(mediaFolders[post.type]).doc(post.documentId));
  if (!doc.exists) throw changed();
  const offer = storedMediaOffer(avatar,doc,post.type);
  if (!offer.releaseRights || offer.bundleOnly || !await permitsMusicSample(offer)) throw denied();
  let generation=offer.musicRights?.sourceGeneration;
  if (!generation && post.type==='image') {
    const path=sourcePath(offer,offer.mediaUrl);
    if (!path) throw changed();
    generation=String((await admin.storage().bucket().file(path).getMetadata())[0].generation);
    if (!await permitsMusicSample(offer,generation)) throw changed();
  }
  const version = mediaKey([offer.key,offer.mediaUrl,String(offer.sourceCreatedAt.seconds),
    String(offer.sourceCreatedAt.nanoseconds),generation ?? '',doc.get('rightsReceipt')]);
  return {offer,version,generation};
}
// A large file can take longer to probe than Firestore permits an idle transaction.
async function publicationDurations(avatar:Ref, circle:Ref, uid:string, data:any) {
  const posts = draftPosts(data);
  const files = await avatar.firestore.runTransaction(async tx => {
    const [owner,draft,live] = await tx.getAll(avatar,avatar.collection('circleDrafts').doc(circle.id),circle);
    if (owner.get('userId') !== uid || owner.get('deleting')) throw denied();
    if ((draft.get('edit') ?? 0) !== data.edit) throw changed();
    return Promise.all(posts.map(async p => {
      const {offer,version,generation} = await source(tx,owner,p);
      const path = sourcePath(offer,offer.mediaUrl);
      if (!path || !generation) throw new HttpsError('failed-precondition','Verified gallery file required.');
      const prior = (live.get('posts') as PublishedPost[]|undefined)?.find(x => x.version === version);
      return {path,generation,version,type:p.type,duration:prior?.duration};
    }));
  },{readOnly:true});
  const durations = new Map<string,number>();
  for (const file of files) {
    if(file.type==='image'||file.type==='document'){durations.set(file.version,0);continue;}
    const duration = file.duration ?? await circleMediaDuration(admin.storage().bucket().file(file.path,{generation:file.generation}),file.type);
    if (!points(duration,1,Number.MAX_SAFE_INTEGER)) throw changed();
    durations.set(file.version,duration);
  }
  return durations;
}
async function manage(tx:Tx, avatar:Doc, circle:Ref, uid:string, data:any, durations?:Map<string,number>) {
  if (!avatar.exists || avatar.get('deleting') || avatar.get('userId') !== uid) throw denied();
  const ref = avatar.ref.collection('circleDrafts').doc(circle.id);
  const [draft,live] = await tx.getAll(ref,circle);
  if ((draft.get('edit') ?? 0) !== data.edit) throw changed();
  const active = live.get('active') === true;
  const edit = data.edit+1;
  if (data.action === 'withdraw') {
    if (!active) throw changed();
    tx.update(circle,{active:false});
    tx.update(ref,{active:false,edit});
    tx.update(avatar.ref,{publishedCircleCount:admin.firestore.FieldValue.increment(-1)});
    return {id:circle.id,edit};
  }
  const posts = draftPosts(data);
  if (typeof data.title !== 'string' || !data.title.trim() || data.title.length>180) throw invalid();
  const title = data.title.trim();
  const publish = data.action === 'publish';
  if (publish) {
    const published:PublishedPost[]=[];
    for(const p of posts) {
      const {offer,version} = await source(tx,avatar,p);
      const duration=durations?.get(version);
      if (duration === undefined) throw changed();
      published.push({...p,key:offer.key,version,mediaId:offer.mediaId,duration});
    }
    const revision = mediaKey([title,JSON.stringify(published)]);
    tx.set(circle,{title,posts:published,revision,ownerId:uid,active:true});
    if (!active) tx.update(avatar.ref,{publishedCircleCount:admin.firestore.FieldValue.increment(1)});
  }
  tx.set(ref,{title,posts,edit,active:publish || active});
  return {id:circle.id,edit};
}
function membership(circle:Ref, uid:string) { return circle.collection('members').doc(uid); }
export function checkedCircle(avatar:Doc,circle:Doc,revision:unknown) {
  if (!isLiveAvatar(avatar) || circle.get('active') !== true || circle.get('ownerId') !== avatar.get('userId')) throw denied();
  if (circle.get('revision') !== revision) throw changed();
  return circle.get('posts') as PublishedPost[];
}
export async function chatMembership(tx:Tx,avatar:Doc,uid:string,id:unknown,revision:unknown) {
  if (!validMediaId(id)) throw denied();
  const ref=avatar.ref.collection('circles').doc(id);
  const [circle,member] = await tx.getAll(ref,membership(ref,uid));
  const posts=checkedCircle(avatar,circle,revision);
  if (member.get('revision') !== revision || member.get('next') !== posts.length ||
      !(await privateChatDeadline(avatar,tx))) throw denied();
  return {member,context:JSON.stringify({circle:circle.get('title'),posts:posts.map(p=>({title:p.title,caption:p.caption}))})};
}

export async function requireCircleChat(tx:Tx,avatar:Doc,uid:string) {
  const chat=await tx.get(avatar.ref.firestore.collection('avatarUserChats').doc(uid+'_'+avatar.id));
  const id=chat.get('circleId');
  if(!validMediaId(id))throw denied();
  const circle=await tx.get(avatar.ref.collection('circles').doc(id));
  return chatMembership(tx,avatar,uid,id,circle.get('revision'));
}

async function playbackUrl(offer:ReturnType<typeof storedMediaOffer>, duration:number,generation?:string) {
  const path=sourcePath(offer,offer.mediaUrl);
  if(!path || !generation)throw changed();
  const file=admin.storage().bucket().file(path,{generation});
  const emulator=process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if(emulator && /^(localhost|127\.0\.0\.1):\d+$/.test(emulator)){
    const [metadata]=await file.getMetadata();
    const token=String(metadata.metadata?.firebaseStorageDownloadTokens ?? '').split(',')[0];
    if(!token) throw changed();
    return {url:'http://'+emulator+'/v0/b/'+file.bucket.name+'/o/'+encodeURIComponent(path)+'?alt=media&token='+encodeURIComponent(token),validForMs:duration+600_000};
  }
  const validForMs=Math.min(duration+600_000,6*86400_000);
  const [url]=await file.getSignedUrl({version:'v4',action:'read',expires:Date.now()+validForMs, queryParams:{generation}});
  return {url,validForMs};
}

async function participate(tx:Tx,avatar:Doc,circle:Doc,uid:string,data:any) {
  const posts=checkedCircle(avatar,circle,data.revision);
  const ref=membership(circle.ref,uid);
  const member=await tx.get(ref);
  const current=member.get('revision') === data.revision;
  const next:number=current ? member.get('next') : 0;
  const count:number=member.get('answers') ?? 0;
  const index=Math.min(next,posts.length-1);
  const post=posts[index];
  const priorPosition:number=current ? member.get('position') ?? 0 : 0;
  const staticPost=post.type==='image'||post.type==='document';
  const presented=current && member.get('presentedVersion')===post.version;
  const rewardId='post_'+mediaKey([avatar.id,post.key]);
  const media=data.action==='progress' ? null : await source(tx,avatar,post);
  if(media && media.version!==post.version)throw changed();
  if(data.action==='open' && media) {
    const offer=media.offer;
    let owned=false;
    if(post.redeemPoints>0){
      const purchases=avatar.ref.firestore.collection('users').doc(uid).collection('purchased_media');
      const receipt=await scopedReceipt(tx,purchases,offer.key,offer.documentId,offer.sourceCreated,[offer.mediaUrl,...offer.historicalUrls],offer.sourceCreatedAt);
      owned=receipt.exists || await legacyOwnership(tx,await tx.get(purchases.doc(offer.mediaId)),offer,true);
    }
    const earned=next>=posts.length || (await tx.get(ghostWallet(uid).collection('entries').doc(rewardId))).exists;
    const info={index,next,total:posts.length,title:post.title,caption:post.caption,type:post.type,explicitContent:offer.explicitContent===true,
      duration:post.duration,position:priorPosition,points:earned?0:post.points,answers:count,mediaId:post.mediaId,
      documentId:post.documentId,redeemPoints:offer.sellerId===uid?0:post.redeemPoints,revision:data.revision,owned,
      chatReady:next===posts.length && !!await privateChatDeadline(avatar,tx)};
    if(info.chatReady) tx.set(avatar.ref.firestore.collection('avatarUserChats').doc(uid+'_'+avatar.id),
      {userId:uid,avatarId:avatar.id,circleId:circle.id},{merge:true});
    if(!current) tx.set(ref,{revision:data.revision,next:0,position:0,answers:count,lease:'',leaseUntil:0,play:'',presentedVersion:null},{merge:true});
    return {...info,readyAt:presented ? member.get('presentedAt')+10_000 : null,serverNow:Date.now(),version:post.version,...(data.knownVersion===post.version ? {} : await playbackUrl(offer,post.duration,media.generation))};
  }
  if(!current || data.index!==next || next>=posts.length) throw changed();
  if(data.action==='claim') {
    if(staticPost ? !presented || !Number.isSafeInteger(member.get('presentedAt')) || Date.now()-member.get('presentedAt')<10_000 : priorPosition!==post.duration) throw denied();
    const record=await prepareGhostEntry(tx,uid,rewardId,post.points,'post',
      {avatarId:avatar.id,circleId:circle.id,postId:post.key});
    record();
    tx.update(ref,{next:next+1,position:0,play:'',lastAt:0,presentedVersion:null,presentedAt:null});
    return {next:next+1};
  }
  if(staticPost){
    if(data.action!=='presented'||data.version!==post.version)throw denied();
    const at=presented?member.get('presentedAt'):Date.now();
    if(!presented)tx.update(ref,{presentedVersion:post.version,presentedAt:at});
    return {readyAt:at+10_000,serverNow:Date.now()};
  }
  const now=Date.now();
  if(data.action==='start') {
    const play=randomUUID();
    tx.update(ref,{play,lastAt:now,startedAt:now,startedPosition:priorPosition});
    return {play,position:priorPosition};
  }
  if(data.action!=='progress' || !data.play || data.play!==member.get('play')) throw changed();
  const delta=data.position-priorPosition;
  if(now-member.get('lastAt')>30_000 || !Number.isSafeInteger(data.position) || data.position>post.duration || delta<0 ||
      delta>15_000 || delta>now-member.get('lastAt')+1000 ||
      data.position-member.get('startedPosition')>now-member.get('startedAt')+1000) throw changed();
  if(data.position-member.get('startedPosition')>now-member.get('startedAt')) return {position:priorPosition};
  if(delta>0)tx.update(ref,{position:data.position,lastAt:now});
  return {position:data.position};
}

export const circleAction=onCall({region:'us-central1',memory:'1GiB',timeoutSeconds:300,concurrency:2},async ({auth,data})=>{
  if(!validMediaId(data?.avatarId))throw invalid();
  const avatar=admin.firestore().collection('avatars').doc(data.avatarId);
  const uid=auth?.token?.firebase?.sign_in_provider !== 'anonymous' ? auth?.uid : undefined;
  if(!uid)throw new HttpsError('unauthenticated','Sign in.');
  if(data.action==='list'||data.action==='manageList'){
    const owner=data.action==='manageList';
    return avatar.firestore.runTransaction(async tx=>{
      const row=await tx.get(avatar);
      if(owner ? !uid || !row.exists || row.get('userId')!==uid || row.get('deleting') : !isLiveAvatar(row))throw denied();
      let q:FirebaseFirestore.Query=avatar.collection(owner?'circleDrafts':'circles');
      if(!owner)q=q.where('active','==',true);
      q=q.orderBy(admin.firestore.FieldPath.documentId());
      if(data.after!=null){if(!validMediaId(data.after))throw invalid();q=q.startAfter(data.after);}
      const page=await tx.get(q.limit(21));
      const rows=page.docs.slice(0,20);
      return {items:rows.map(c=>owner ? {id:c.id,...c.data()} :
        {id:c.id,title:c.get('title'),total:c.get('posts').length,revision:c.get('revision')}),
        after:page.size>20?rows[19].id:null};
    });
  }
  if(!validMediaId(data.circleId))throw invalid();
  const circle=avatar.collection('circles').doc(data.circleId);
  const durations=data.action==='publish' ? await publicationDurations(avatar,circle,uid,data) : undefined;
  return avatar.firestore.runTransaction(async tx=>{
    const owner=await tx.get(avatar);
    if(data.action==='voice'){
      const {member}=await chatMembership(tx,owner,uid,circle.id,data.revision);
      if(uid!==data.userId || member.get('answers')>=5) throw denied();
      return {uid,avatarId:owner.id};
    }
    if(['draft','publish','withdraw'].includes(data.action))return manage(tx,owner,circle,uid,data,durations);
    if(!['open','start','progress','claim','presented'].includes(data.action))throw invalid();
    return participate(tx,owner,await tx.get(circle),uid,data);
  });
});

export async function ghostOffer(tx:Tx,uid:string,offer:ReturnType<typeof storedMediaOffer>,data:any){
  if(!validMediaId(data.circleId))throw denied();
  const circle=await tx.get(offer.avatar.ref.collection('circles').doc(data.circleId));
  const posts=checkedCircle(offer.avatar,circle,data.revision);
  const index=posts.findIndex(p=>p.key===offer.key), post=posts[index];
  if(!post || !post.redeemPoints || post.redeemPoints!==data.expectedGhostPoints)throw changed();
  const member=await tx.get(membership(circle.ref,uid));
  if(member.get('revision')!==data.revision || !(member.get('next')>=index))throw denied();
  const {version}=await source(tx,offer.avatar,post);
  if(version!==post.version || offer.sellerId===uid)throw denied();
  return post.redeemPoints;
}

