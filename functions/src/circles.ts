import * as admin from 'firebase-admin';
import {FieldPath} from 'firebase-admin/firestore';
import {randomUUID} from 'node:crypto';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {isLiveAvatar,privateChatDeadline} from './avatarPublication';
import {assertCanParticipate} from './avatarAccess';
import {legacyOwnership,mediaFolders,mediaKey,scopedReceipt,storedMediaOffer,validMediaId} from './mediaPricing';
import {permitsMusicSample} from './mediaMusicLicense';
import {ghostWallet,prepareGhostEntry} from './ghostWallet';
import {circleMediaDuration} from './mediaOfferPreview';
import {sourcePath} from './mediaMoment';
import {separatePreviewUrl} from './mediaTimeline';
import {timelineCoverImages} from './mediaTimeline';
import {projectPublicAvatar} from './publicAvatarDirectory';
import sharp from 'sharp';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {extractFrame} from './videoPoster';
import {galleryMediaUsable} from './galleryStorageTier';
import {profileForViewer} from './profileStorageTier';

type Tx = FirebaseFirestore.Transaction;
type Doc = FirebaseFirestore.DocumentSnapshot;
type Ref = FirebaseFirestore.DocumentReference;
type Post = {type:'video'|'audio'|'image'|'document'; documentId:string; title:string; caption:string; points:number; redeemPoints:number};
type PublishedPost = Post & {mediaId:string; key:string; version:string; duration:number; cover?:string|null};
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
function checkLegacyAudio(posts:Post[], draft:Doc, live:Doc) {
  for (const post of posts) {
    if (post.type !== 'audio') continue;
    const alreadySaved = [draft, live].some(row =>
      (row.get('posts') as Post[] | undefined)?.some(p => p.type === 'audio' && p.documentId === post.documentId));
    if (!alreadySaved) throw invalid();
  }
}
async function source(tx:Tx, avatar:Doc, post:Post, use?:'reserved') {
  const doc = await tx.get(avatar.ref.collection(mediaFolders[post.type]).doc(post.documentId));
  if (!doc.exists || (use !== 'reserved' && !await galleryMediaUsable(doc,tx))) throw changed();
  const offer = storedMediaOffer(avatar,doc,post.type);
  if (!offer.releaseRights || offer.bundleOnly || !await permitsMusicSample(offer)) throw denied();
  let generation=offer.musicRights?.sourceGeneration;
  if (!generation && post.type==='image') {
    const path=sourcePath(offer,offer.mediaUrl);
    if (!path) throw changed();
    generation=String((await admin.storage().bucket().file(path).getMetadata())[0].generation);
    if (!await permitsMusicSample(offer,generation)) throw changed();
  }
  const version = mediaKey([offer.key,offer.sourceIdentityUrl ?? offer.mediaUrl,String(offer.sourceCreatedAt.seconds),
    String(offer.sourceCreatedAt.nanoseconds),generation ?? '',doc.get('rightsReceipt')]);
  const cover=separatePreviewUrl(offer.thumbUrl,offer.mediaUrl) ??
    timelineCoverImages(doc.get('coverImages'),offer.mediaUrl,true)[0]?.thumbUrl ?? null;
  return {offer,version,generation,cover};
}
async function postCover(media:Awaited<ReturnType<typeof source>>,tx:Tx){
  if(media.cover)return media.cover as string;
  const {offer,generation,version}=media;
  if(offer.mediaType!=='video'&&offer.mediaType!=='image')return projectPublicAvatar(offer.avatarId,await profileForViewer(offer.avatar,tx))?.avatarImageUrl??null;
  const cache=offer.avatar.ref.collection('circlePostCovers').doc(version);
  const saved=await cache.get();
  if(saved.exists)return saved.get('cover') as string;
  const path=sourcePath(offer,offer.mediaUrl);
  if(!path||!generation)throw changed();
  const dir=await mkdtemp(join(tmpdir(),'hauau-circle-cover-'));
  try{
    const input=join(dir,'original'),still=join(dir,'frame.jpg');
    await admin.storage().bucket().file(path,{generation}).download({destination:input});
    if(offer.mediaType==='video')await extractFrame(input,still,0,true);
    const bytes=await sharp(offer.mediaType==='video'?await readFile(still):input).rotate().resize(216,384,{fit:'inside',withoutEnlargement:true}).jpeg({quality:72}).toBuffer();
    const cover='data:image/jpeg;base64,'+bytes.toString('base64');
    await cache.set({cover});
    return cover;
  }finally{await rm(dir,{recursive:true,force:true});}
}
// A large file can take longer to probe than Firestore permits an idle transaction.
async function publicationDurations(avatar:Ref, circle:Ref, uid:string, data:any) {
  const posts = draftPosts(data);
  const files = await avatar.firestore.runTransaction(async tx => {
    const [owner,draft,live] = await tx.getAll(avatar,avatar.collection('circleDrafts').doc(circle.id),circle);
    if (owner.get('userId') !== uid || owner.get('deleting')) throw denied();
    if ((draft.get('edit') ?? 0) !== data.edit) throw changed();
    checkLegacyAudio(posts,draft,live);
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
  checkLegacyAudio(posts,draft,live);
  const title = data.title.trim();
  const publish = data.action === 'publish';
  if (publish) {
    const published:PublishedPost[]=[];
    for(const p of posts) {
      const {offer,version} = await source(tx,avatar,p);
      const duration=durations?.get(version);
      if (duration === undefined) throw changed();
      published.push({...p,key:offer.key,version,mediaId:offer.mediaId,duration,cover:separatePreviewUrl(offer.thumbUrl,offer.mediaUrl)});
    }
    const revision = mediaKey([title,JSON.stringify(published.map(({cover,...p})=>p))]);
    tx.set(circle,{title,posts:published,revision,ownerId:uid,active:true});
    tx.create(ref.collection('publicationRights').doc(String(edit)),{
      uid, revision, terms:data.rightsTerms, acceptedAt:admin.firestore.FieldValue.serverTimestamp(),
    });
    if (!active) tx.update(avatar.ref,{publishedCircleCount:admin.firestore.FieldValue.increment(1)});
  }
  tx.set(ref,{title,posts,edit,active:publish || active});
  return {id:circle.id,edit};
}
function membership(circle:Ref, uid:string) { return circle.collection('members').doc(uid); }
function circleListing(circle:Doc,member:Doc){
  const posts=circle.get('posts') as PublishedPost[],revision=circle.get('revision');
  const current=member.get('revision')===revision;
  const next=current ? member.get('next') : 0;
  // Legacy claims advance next before the following post is actually opened.
  const opened=current && (member.get('openedIndex')===next || next===0 || member.get('position')>0 ||
    !!member.get('play') || !!member.get('presentedVersion'));
  return {id:circle.id,title:circle.get('title'),revision,total:posts.length,seen:Math.min(posts.length,next+Number(opened)),
    // History needs only titles. fanListing resolves current covers from authorized sources.
    posts:posts.slice(0,next+1).map((p,index)=>({index,title:p.title,version:p.version,cover:null,
      count:0}))};
}
async function fanListing(tx:Tx,avatar:Doc,circle:Doc,member:Doc,knownCovers?:unknown){
  const listing=circleListing(circle,member);
  const posts=checkedCircle(avatar,circle,listing.revision);
  const feeds=listing.posts.map(p=>mediaKey([circle.get('ownerId'),circle.id,listing.revision,String(p.index),p.version]));
  const counts=await tx.getAll(...feeds.map(feed=>avatar.ref.collection('fanFeeds').doc(feed)));
  const available=await Promise.all(listing.posts.map(async(p,i)=>{
    try{
      const media=await source(tx,avatar,posts[p.index]);
      if(media.version!==p.version)return null;
      // The source identity survives link rotation. Its displayed cover does not.
      const generated=!media.cover&&(media.offer.mediaType==='image'||media.offer.mediaType==='video');
      const link=generated?null:await postCover(media,tx);
      const coverVersion=mediaKey([p.version,generated?'frame':'link',link??'']);
      const cached=Array.isArray(knownCovers)&&knownCovers.length<=5&&knownCovers.includes(coverVersion);
      return {...p,coverVersion,count:counts[i].get('count')??0,cover:cached?null:generated?await postCover(media,tx):link};
    }catch(error){
      if(Number((error as any).code)===404||error instanceof HttpsError&&['failed-precondition','permission-denied','not-found'].includes(error.code))return null;
      throw error;
    }
  }));
  return {...listing,posts:available.filter((p):p is NonNullable<typeof p>=>p!==null)};
}
export async function fanPostAccess(tx:Tx,avatar:Doc,uid:string,circleId:unknown,index:unknown,revision:unknown) {
  if(!validMediaId(circleId)||!points(index,0,4))throw denied();
  const ref=avatar.ref.collection('circles').doc(circleId);
  const [circle,member]=await tx.getAll(ref,membership(ref,uid));
  const posts=checkedCircle(avatar,circle,revision);
  const i=index as number,next=member.get('revision')===revision ? member.get('next') : 0;
  if(i>next || !posts[i])throw denied();
  const media=await source(tx,avatar,posts[i]);
  if(media.version!==posts[i].version)throw changed();
  return posts[i];
}
// A participant must be able to advance through every post of this exact
// publication. Return the first source for the creative without reading it twice.
async function playablePublication(tx:Tx,avatar:Doc,circle:Doc,revision:unknown){
  const posts=checkedCircle(avatar,circle,revision);
  if(!validMediaId(revision)||!Array.isArray(posts)||!posts.length||posts.length>5||
      posts.some(p=>!p||!validMediaId(p.documentId)||!['video','audio','image','document'].includes(p.type)))throw changed();
  const sources=await Promise.all(posts.map(async post=>{
    const current=await source(tx,avatar,post);
    if(current.version!==post.version||!current.generation||!sourcePath(current.offer,current.offer.mediaUrl))throw changed();
    return current;
  })).catch(error=>{
    if(Number(error?.code)===404)throw changed();
    throw error;
  });
  return {posts,media:sources[0]};
}
export async function circleCreative(tx:Tx,avatar:Doc,id:unknown,uid:string,revision?:string,knownCover?:string){
  if(!validMediaId(id)||!isLiveAvatar(avatar)||avatar.get('userId')!==uid)throw denied();
  const circle=await tx.get(avatar.ref.collection('circles').doc(id));
  const {posts,media}=await playablePublication(tx,avatar,circle,revision??circle.get('revision'));
  const cover=media.cover??(knownCover?.startsWith('data:image/jpeg;base64,')?knownCover:await postCover(media,tx));
  return {circle:{avatarId:avatar.id,id,title:circle.get('title'),revision:circle.get('revision')},
    postTitles:posts.map(p=>p.title),
    cover,name:circle.get('title'),artist:String(avatar.get('displayName')||avatar.get('name')||''),version:media.version};
}
export function checkedCircle(avatar:Doc,circle:Doc,revision:unknown) {
  if (!avatar.exists || avatar.get('deleting') || !validMediaId(avatar.get('userId')) ||
      circle.get('active') !== true || circle.get('ownerId') !== avatar.get('userId')) throw denied();
  if (circle.get('revision') !== revision) throw changed();
  return circle.get('posts') as PublishedPost[];
}
// A sponsor needs at least one path a new participant can complete, even
// when an older Circle still says active after losing a media source.
export async function availableCircleChat(tx:Tx,avatar:Doc):Promise<boolean>{
  if(!isLiveAvatar(avatar))return false;
  const query=avatar.ref.collection('circles').where('active','==',true).orderBy(FieldPath.documentId());
  let page=await tx.get(query.limit(10));
  for(;;){
    for(const circle of page.docs){
      const revision=circle.get('revision');
      if(!validMediaId(revision)||circle.get('ownerId')!==avatar.get('userId'))continue;
      try{
        await playablePublication(tx,avatar,circle,revision);
        return true;
      }catch(error){
        if(Number((error as any).code)!==404&&!(error instanceof HttpsError&&
          ['failed-precondition','permission-denied','not-found'].includes(error.code)))throw error;
      }
    }
    if(page.size<10)return false;
    page=await tx.get(query.startAfter(page.docs[9]).limit(10));
  }
}
export async function chatMembership(tx:Tx,avatar:Doc,uid:string,id:unknown,revision:unknown) {
  if (!validMediaId(id)) throw denied();
  await assertCanParticipate(tx,avatar,uid);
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
  const chosen=data.action==='open' ? data.postIndex : undefined;
  if(chosen!==undefined && !points(chosen,0,Math.min(next,posts.length-1)))throw denied();
  const index=chosen ?? Math.min(next,posts.length-1);
  const replay=index<next && chosen!==undefined;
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
    const earned=replay || next>=posts.length || (await tx.get(ghostWallet(uid).collection('entries').doc(rewardId))).exists;
    const chatUntil=!replay && next===posts.length ? await privateChatDeadline(avatar,tx) : 0;
    const privateChatForMs=Math.max(0,chatUntil-Date.now());
    const info={index,next,total:posts.length,title:post.title,caption:post.caption,type:post.type,explicitContent:offer.explicitContent===true,
      duration:post.duration,position:replay?0:priorPosition,replay,points:earned?0:post.points,answers:count,mediaId:post.mediaId,
      documentId:post.documentId,redeemPoints:offer.sellerId===uid?0:post.redeemPoints,revision:data.revision,owned,
      chatReady:privateChatForMs>0,privateChatForMs};
    if(info.chatReady) tx.set(avatar.ref.firestore.collection('avatarUserChats').doc(uid+'_'+avatar.id),
      {userId:uid,avatarId:avatar.id,circleId:circle.id},{merge:true});
    if(!current) tx.set(ref,{revision:data.revision,next:0,openedIndex:0,position:0,answers:count,lease:'',leaseUntil:0,play:'',presentedVersion:null},{merge:true});
    else if(!replay && member.get('openedIndex')!==index)tx.update(ref,{openedIndex:index});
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
  if(data.action==='list'||data.action==='fanList'||data.action==='manageList'){
    const owner=data.action==='manageList';
    return avatar.firestore.runTransaction(async tx=>{
      const row=await tx.get(avatar);
      if(!owner) await assertCanParticipate(tx,row,uid);
      if(owner && (!row.exists || row.get('userId')!==uid || row.get('deleting')))throw denied();
      let q:FirebaseFirestore.Query=avatar.collection(owner?'circleDrafts':'circles');
      if(!owner)q=q.where('active','==',true);
      q=q.orderBy(FieldPath.documentId());
      if(data.after!=null){if(!validMediaId(data.after))throw invalid();q=q.startAfter(data.after);}
      const limit=data.action==='fanList'?4:20;
      const page=await tx.get(q.limit(limit+1));
      const rows=page.docs.slice(0,limit);
      const members=!owner && rows.length ? await tx.getAll(...rows.map(c=>membership(c.ref,uid))) : [];
      const items=await Promise.all(rows.map(async(c,i)=>{
        if(owner)return {id:c.id,...c.data()};
        if(c.get('ownerId')!==row.get('userId'))return null;
        return data.action==='fanList'?fanListing(tx,row,c,members[i]):circleListing(c,members[i]);
      }));
      return {items:items.filter(Boolean),after:page.size>limit?rows[limit-1].id:null};
    });
  }
  if(!validMediaId(data.circleId))throw invalid();
  const circle=avatar.collection('circles').doc(data.circleId);
  if(data.action==='publish' && data.rightsTerms!=='circle-post-rights-v1') throw invalid();
  const durations=data.action==='publish' ? await publicationDurations(avatar,circle,uid,data) : undefined;
  return avatar.firestore.runTransaction(async tx=>{
    const owner=await tx.get(avatar);
    if(owner.get('userId')!==uid)await assertCanParticipate(tx,owner,uid);
    if(data.action==='detail'||data.action==='fanDetail'){
      const [row,member]=await tx.getAll(circle,membership(circle,uid));
      checkedCircle(owner,row,data.revision);
      return data.action==='fanDetail'?fanListing(tx,owner,row,member,data.knownCovers):circleListing(row,member);
    }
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

export async function ghostOffer(tx:Tx,uid:string,offer:ReturnType<typeof storedMediaOffer>,data:any,use?:'reserved'){
  if(!validMediaId(data.circleId))throw denied();
  await assertCanParticipate(tx,offer.avatar,uid);
  const circle=await tx.get(offer.avatar.ref.collection('circles').doc(data.circleId));
  const posts=checkedCircle(offer.avatar,circle,data.revision);
  const index=posts.findIndex(p=>p.key===offer.key), post=posts[index];
  if(!post || !post.redeemPoints || post.redeemPoints!==data.expectedGhostPoints)throw changed();
  const member=await tx.get(membership(circle.ref,uid));
  if(member.get('revision')!==data.revision || !(member.get('next')>=index))throw denied();
  const {version}=await source(tx,offer.avatar,post,use);
  if(version!==post.version || offer.sellerId===uid)throw denied();
  return post.redeemPoints;
}

