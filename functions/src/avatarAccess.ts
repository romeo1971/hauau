import * as admin from 'firebase-admin';
import {FieldValue} from 'firebase-admin/firestore';
import {HttpsError, onCall} from 'firebase-functions/v2/https';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual} from 'crypto';
import {promisify} from 'util';
import {validMediaId, mediaKey} from './mediaPricing';
import {storageObjectPath} from './mediaDeletion';
import {privateHeroPoster} from './heroPoster';
import {stageRevocation,finishRevocation} from './avatarMediaRevocation';
import {accountDeletionPending,activeAccountOwners} from './stripeAccountOwner';
import {profileForViewer} from './profileStorageTier';

type Doc = FirebaseFirestore.DocumentSnapshot;
type Tx = FirebaseFirestore.Transaction;
const derive = promisify(scrypt);
const denied = () => new HttpsError('permission-denied', 'Access denied.');
const invalid = () => new HttpsError('invalid-argument', 'Invalid avatar request.');
const time = FieldValue.serverTimestamp;
export function memberRef(avatar: Doc, uid: string) {
  return avatar.ref.collection('avatarMembers').doc(uid);
}
export function normalizeAvatarName(value: string) {
  return value.trim().normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ');
}
export function privateNames(data?:FirebaseFirestore.DocumentData) {
  if (!data || !validMediaId(data.userId) || data.isPublic === true || data.deleting) return [];
  return [...new Set([data.nickname,data.firstName,[data.firstName,data.lastName].filter(Boolean).join(' '),data.slug]
    .filter((name):name is string => typeof name === 'string' && !!name.trim()).map(normalizeAvatarName))];
}
async function assertActiveOwner(tx:Tx, avatar:Doc) {
  const owner=avatar.get('userId');
  if (!avatar.exists || avatar.get('deleting') || !validMediaId(owner) || await accountDeletionPending(tx,owner)) {
    throw denied();
  }
}
export async function assertCanParticipate(tx:Tx, avatar:Doc, uid:string) {
  await assertActiveOwner(tx,avatar);
  const needsGrant = avatar.get('isPublic') !== true && avatar.get('userId') !== uid;
  const [member, deletion, credential] = await tx.getAll(memberRef(avatar, uid), avatar.ref.firestore.doc('accountErasures/'+uid),
    ...(needsGrant ? [avatar.ref.collection('privateAccess').doc('password')] : []));
  if (member.get('blocked') === true || deletion.exists) throw denied();
  if (!needsGrant) return 'granted';
  if (allowsPasswordlessAvatarAccess(avatar, credential)) return 'passwordless';
  if (!hasCurrentGrant(member, credential)) throw denied();
  return 'granted';
}
function hasCurrentGrant(member:Doc, credential:Doc) {
  return member.get('joined') === true && member.get('version') === (credential.get('version') || 'initial');
}
/** Public browsing stays anonymous. A private read uses the same grant as the hero. */
export async function assertAvatarViewer(tx:Tx, avatar:Doc, uid:string|null) {
  if (uid && avatar.get('isPublic')!==true) return assertCanParticipate(tx, avatar, uid);
  await assertActiveOwner(tx,avatar);
  if (avatar.get('isPublic') === true) return 'public';
  if (guestGalleryCandidate(avatar) && allowsPasswordlessAvatarAccess(avatar, await tx.get(avatar.ref.collection('privateAccess').doc('password')))) {
    return 'passwordless';
  }
  throw denied();
}
export async function changeMemberBlock(tx:Tx, avatar:Doc, uid:string, blocked:boolean, actor:string) {
  const ref = memberRef(avatar,uid);
  const old = await tx.get(ref);
  if (uid === actor) throw denied();
  if ((old.get('blocked') === true) === blocked) return;
  tx.set(ref,{uid,blocked,updatedAt:time(),...(!old.get('joined') && {passwordJoined:false})},{merge:true});
  tx.create(ref.collection('history').doc(),{blocked,actor,at:time()});
}
const socialProviders=['instagram','linkedin','tiktok','x'];
// Never pass an account row, arbitrary provider labels, embedded HTML, or
// query credentials to another user. Only canonical profile/post paths leave.
function socialLink(provider:string, raw:unknown) {
  if (typeof raw!=='string' || raw.length>4096) return;
  const value=raw.trim();
  const candidate=provider==='linkedin' && value.startsWith('<')
    ? value.match(/\b(?:src|href)=["'](https?:\/\/(?:www\.)?linkedin\.com\/[^"'<>\s]+)["']/i)?.[1] : value;
  if (!candidate || !/^https?:\/\//i.test(candidate) || /[\s\\<>"']/.test(candidate)) return;
  let url:URL;
  try {url=new URL(candidate);} catch {return;}
  if (url.username || url.password || url.port) return;
  const host=url.hostname.replace(/^www\./,''), path=url.pathname;
  if (provider==='instagram' && host==='instagram.com' && /^\/[a-z\d_.]{1,30}\/?$/i.test(path)) {
    return 'https://www.instagram.com'+path.replace(/\/?$/,'/');
  }
  if (provider==='x' && ['x.com','twitter.com'].includes(host) && /^\/\w{1,32}\/status\/\d+\/?$/.test(path)) {
    return 'https://x.com'+path;
  }
  if (provider==='tiktok' && host==='tiktok.com' && /^\/@[\w.]+\/(?:video|photo)\/\d+\/?$/.test(path)) {
    return 'https://www.tiktok.com'+path;
  }
  if (provider==='linkedin' && host==='linkedin.com' &&
      /^\/(?:embed\/)?(?:feed\/update\/urn:li:(?:activity|share|ugcPost):\d+|posts\/[\w.-]+)\/?$/.test(path)) {
    return 'https://www.linkedin.com'+path;
  }
  return undefined;
}

async function socialLinks(tx:Tx,avatar:Doc,provider?:unknown) {
  if (provider!==undefined && (typeof provider!=='string' || !socialProviders.includes(provider))) throw invalid();
  const ids=typeof provider==='string' ? [provider] : socialProviders;
  const rows=await tx.getAll(...ids.map(id=>avatar.ref.collection('social_accounts').doc(id)),
    {fieldMask:['connected','manualUrls','profileUrl']});
  const links:Record<string,string[]>={};
  for (const row of rows) {
    if (row.get('connected')!==true) continue;
    const raw=row.id==='instagram' ? [row.get('profileUrl')] : row.get('manualUrls');
    if (!Array.isArray(raw)) continue;
    const safe=raw.slice(0,20).map(value=>socialLink(row.id,value)).filter((value):value is string=>!!value);
    if (safe.length) links[row.id]=[...new Set(safe)];
  }
  return links;
}

function label(avatar:Doc) {
  return avatar.get('nickname') || avatar.get('firstName') || 'Avatar';
}
function hasProfilePhoto(avatar: Doc): boolean {
  const photo = avatar.get('avatarImageUrl'), images = avatar.get('imageUrls');
  return (typeof photo === 'string' && !!photo.trim()) ||
    (Array.isArray(images) && typeof images[0] === 'string' && !!images[0].trim());
}

export function guestGalleryCandidate(avatar: Doc): boolean {
  if (!avatar.exists || avatar.get('deleting') || !validMediaId(avatar.get('userId'))) return false;
  const visibility = avatar.get('isPublic');
  // The creation wizard saves an unfinished document before the first photo.
  if (visibility != null) return visibility === false;
  // Legacy drafts have no visibility decision. Only the cover slot is
  // published, matching visibleMedia and passwordlessFeed in the rules.
  return hasProfilePhoto(avatar);
}

export function allowsPasswordlessAvatarAccess(avatar: Doc, credential: Doc) {
  return guestGalleryCandidate(avatar) && credential.get('hash') == null;
}

export function guestGalleryName(avatar: Doc): string {
  const names = ['firstName', 'nickname', 'lastName']
    .filter(field => avatar.get(field + 'Public') === true)
    .map(field => avatar.get(field))
    .filter((name): name is string => typeof name === 'string' && !!name.trim());
  return names.join(' ') || 'Avatar';
}
function visibleMedia(avatar:Doc,data:FirebaseFirestore.DocumentData) {
  const images: string[] = Array.isArray(data.imageUrls) ? data.imageUrls : [];
  const cover = data.avatarImageUrl || images[0];
  const hero = data.training?.heroVideoUrl;
  const visible = images.filter(url => data.imageTimeline?.explorerVisible?.[url] === true);
  const media = new Map<string, {path:string; key:string; type:'image'|'video'}>();
  for (const url of new Set([cover,...visible,hero])) {
    if (typeof url !== 'string' || !url) continue;
    const path = storageObjectPath(url,admin.storage().bucket().name);
    if (!path?.startsWith('avatars/'+avatar.id+'/')) continue;
    // HTTPS and gs:// can name the same object. Match the file identity
    // used by mediaKey, retaining the video's role and the original order.
    if (!media.has(path) || url === hero) {
      media.set(path,{path,key:mediaKey([path]),type:url === hero ? 'video' : 'image'});
    }
  }
  return [...media.values()];
}
function selectedMedium(media: ReturnType<typeof visibleMedia>, key: unknown, version?: string) {
  const item = media.find(row => row.key === key);
  if (!item) throw denied();
  return {state:'media' as const, path:item.path, cacheVersion:item.type==='video' ? version : undefined};
}

// Firestore rules deny all client access to this project-local root.
// Share only the root lookup across requests, never the media grant or derived key.
const videoRoots = new WeakMap<FirebaseFirestore.Firestore, Promise<Buffer>>();
function videoRoot(db:FirebaseFirestore.Firestore) {
  const cached = videoRoots.get(db);
  if (cached) return cached;
  const ref = db.doc('serverSecrets/privateVideoCacheV1');
  const pending = db.runTransaction(async tx => {
    const doc = await tx.get(ref);
    if (!doc.exists) {
      const root = randomBytes(32);
      tx.create(ref,{root});
      return root;
    }
    const root = doc.get('root');
    if (!Buffer.isBuffer(root) || root.length !== 32) throw new Error('Invalid video cache root');
    return root;
  }).catch(error => {
    videoRoots.delete(db);
    throw error;
  });
  videoRoots.set(db,pending);
  return pending;
}
export async function privateSearch(db:FirebaseFirestore.Firestore, query:string, uid?:string) {
  const term=normalizeAvatarName(query);
  if (!term || term.length>200) throw invalid();
  const progress=db.doc('avatarAccessIndex/privateNames');
  const [indexed,coverage]=await Promise.all([
    db.collection('privateAvatarNames').where('names','array-contains',term).limit(25).get(),progress.get()]);
  if(!coverage.exists) await db.runTransaction(async tx=>{
    if(!(await tx.get(progress)).exists)tx.create(progress,{after:null,ready:false});
  });
  const refs=new Map(indexed.docs.map(row=>[row.id,db.collection('avatars').doc(row.id)]));
  // Existing avatars may predate the name index. Exact name fields are already indexed.
  const text=query.trim();
  const values=[...new Set([text,text.split(/\s+/u)[0],text.charAt(0).toUpperCase()+text.slice(1).toLowerCase(),text.toLowerCase()])];
  const legacy=coverage.get('ready')?[]:await Promise.all(['firstName','nickname','slug'].map(field=>
    db.collection('avatars').where(field,'in',values).select('userId','nickname','firstName','lastName','slug','deleting','isPublic').limit(25).get()));
  for (const page of legacy) for (const doc of page.docs) refs.set(doc.id,doc.ref);
  if (!refs.size) return [];
  const matches = (await db.getAll(...refs.values(),{fieldMask:['userId','nickname','firstName','lastName','slug','deleting','isPublic']}))
    .filter(doc=>privateNames(doc.data()).includes(term));
  const [members,active]=await Promise.all([
    uid && matches.length ? db.getAll(...matches.map(doc=>memberRef(doc,uid)),{fieldMask:['blocked']}) : [],
    activeAccountOwners(db,matches.map(doc=>doc.get('userId'))),
  ]);
  return matches.filter((doc,i)=>members[i]?.get('blocked') !== true && active.has(doc.get('userId')))
    .map(doc=>({id:doc.id,name:text}));
}
// Index existing avatars in bounded batches. Re-read each source in the write transaction
// so a simultaneous rename or visibility change cannot install an obsolete name.
export const indexPrivateAvatarNames=onDocumentWritten({document:'avatarAccessIndex/privateNames',region:'us-central1',retry:true},async event=>{
  const state=event.data?.after;
  if(!state?.exists || state.get('ready'))return;
  const db=state.ref.firestore;
  let page=db.collection('avatars').orderBy(admin.firestore.FieldPath.documentId()).limit(75).select();
  if(state.get('after'))page=page.startAfter(state.get('after'));
  const ids=(await page.get()).docs.map(row=>row.ref);
  await db.runTransaction(async tx=>{
    const now=await tx.get(state.ref);
    if(now.get('ready') || now.get('after')!==state.get('after'))return;
    const docs=ids.length?await tx.getAll(...ids,{fieldMask:['userId','nickname','firstName','lastName','slug','deleting','isPublic']}):[];
    for(const avatar of docs){
      const names=privateNames(avatar.data()), ref=db.collection('privateAvatarNames').doc(avatar.id);
      if(names.length)tx.set(ref,{names});else tx.delete(ref);
    }
    tx.set(state.ref,{ready:ids.length<75,after:ids[ids.length-1]?.id??null});
  });
});
export const avatarAccess=onCall({region:'us-central1'},async({auth,data})=>{
  const db=admin.firestore();
  const uid=auth?.token.firebase?.sign_in_provider!=='anonymous'?auth?.uid:undefined;
  const action=data?.action;
  if(action==='resolveSlug'){
    if(!validMediaId(data.slug))throw invalid();
    const matches=await db.collection('avatars').where('slug','==',data.slug).select('userId','deleting').limit(2).get();
    const [match]=matches.docs;
    if (matches.size!==1 || !validMediaId(match.get('userId')) || match.get('deleting')) return {id:null};
    const active=await activeAccountOwners(db,[match.get('userId')]);
    return {id:active.has(match.get('userId'))?match.id:null};
  }
  if (action==='search') {
    if (!uid || typeof data.name!=='string' || (await db.doc('accountErasures/'+uid).get()).exists) throw denied();
    return {items:await privateSearch(db,data.name,uid)};
  }
  if (!validMediaId(data?.avatarId)) throw invalid();
  const ref=db.collection('avatars').doc(data.avatarId);
  const secret=ref.collection('privateAccess').doc('password');
  const signal=ref.collection('accessState').doc('current');
  const password=data.password;
  if (password!==undefined && (typeof password!=='string' || Buffer.byteLength(password)>1024)) throw invalid();
  let hero:string|undefined;
  const result=await db.runTransaction(async tx=>{
    const avatar=await tx.get(ref);
    if (!avatar.exists || avatar.get('deleting') || !validMediaId(avatar.get('userId'))) return {state:'missing'};
    if (action==='social') {
      await assertAvatarViewer(tx,avatar,uid??null);
      if (auth && (await tx.get(db.doc('accountErasures/'+auth.uid))).exists) throw denied();
      const links=await socialLinks(tx,avatar,data.provider);
      return {state:'social',providers:Object.keys(links),...(data.provider && {urls:links[data.provider]??[]})};
    }
    if (await accountDeletionPending(tx,avatar.get('userId'))) throw denied();
    if (action === 'visibility') {
      if (!auth || avatar.get('userId') !== auth.uid ||
          (await tx.get(db.doc('accountErasures/'+auth.uid))).exists) throw denied();
      if (typeof data.visible !== 'boolean') throw invalid();
      if (data.visible && !hasProfilePhoto(avatar)) {
        throw new HttpsError('failed-precondition', 'A profile photo is required.');
      }
      if (avatar.get('isPublic') !== data.visible) {
        await stageRevocation(tx,avatar,!data.visible);
        const previous = avatar.get('publicationEpoch');
        const epoch = Math.max(Date.now(), Number.isSafeInteger(previous) ? previous + 1 : 0);
        tx.update(ref, {isPublic:data.visible, publicationEpoch:epoch, updatedAt:Date.now()});
        tx.set(db.doc('publicAvatarDirectory/changes'), {revision:time()});
      }
      return {state:'saved'};
    }
    if (!uid) {
      if (avatar.get('isPublic') === true) return {state:'public'};
      if (!guestGalleryCandidate(avatar) || (action !== 'open' && action !== 'media')) return {state:'guest'};
      const credential = await tx.get(secret);
      if (!allowsPasswordlessAvatarAccess(avatar, credential)) {
        if (action === 'media') throw denied();
        return {state:'guest'};
      }
      const version = credential.get('version') || 'initial';
      if (action === 'open' && data.statusOnly === true) return {state:'guestGallery', version};
      const source=await profileForViewer(avatar,tx);
      const media = visibleMedia(avatar,source);
      if (action === 'media') {
        if (data.accessVersion !== version) throw denied();
        return selectedMedium(media, data.key);
      }
      hero = source.training?.heroVideoUrl;
      return {state:'granted', guest:true, isOwner:false, version, name:guestGalleryName(avatar),
        bio:avatar.get('shortBio') || '', greeting:avatar.get('greetingText') || '',
        media:media.map(({key,type}) => ({key,type}))};
    }
    const owner=avatar.get('userId')===uid;
    const [credential,member,erasure]=await tx.getAll(secret,memberRef(avatar,uid),db.doc('accountErasures/'+uid));
    if(erasure.exists) throw denied();
    const version=credential.get('version') || 'initial';
    if(action==='indexMembers') {
      if(!owner) throw denied();
      const marker=ref.collection('memberIndex').doc('favorites');
      if(!(await tx.get(marker)).exists) tx.create(marker,{ready:false,stage:'favorites',after:null});
      return {ok:true};
    }
    if(action==='setPassword' || action==='settings' || action==='retryLinks') {
      if(!owner || avatar.get('isPublic')===true) throw denied();
      if(action==='settings'||action==='retryLinks'){
        const job=await tx.get(ref.collection('privateAccess').doc('mediaRevocation'));
        return {version,protected:!!credential.get('hash'),linksPending:job.exists};
      }
      if(typeof password!=='string' || data.version!==version)throw new HttpsError('failed-precondition','Reload the current password settings.');
      if (!password && !credential.get('hash')) return {version};
      if (password && credential.get('hash') && timingSafeEqual(await derive(password,credential.get('salt'),64) as Buffer,Buffer.from(credential.get('hash'),'hex'))) return {version};
      const salt=randomBytes(16).toString('hex'), next=randomUUID();
      const hash=password?(await derive(password,salt,64) as Buffer).toString('hex'):null;
      await stageRevocation(tx,avatar,!!hash);
      if(credential.get('hash')) tx.set(ref.collection('passwordVersions').doc(version),{protected:true});
      tx.set(secret,{version:next,salt,hash});
      tx.set(signal,{revision:next});
      if (!!credential.get('hash') !== !!hash) {
        tx.set(db.doc('publicAvatarDirectory/changes'), {revision:time()});
      }
      return {version:next};
    }
    if(action==='block') {
      if(!owner || !validMediaId(data.uid) || typeof data.blocked!=='boolean') throw denied();
      const target=await tx.get(memberRef(avatar,data.uid));
      if(!target.get('joined') && !target.get('following') && !target.get('moderated') && !target.get('blocked'))throw denied();
      await changeMemberBlock(tx,avatar,data.uid,data.blocked,uid);
      return {ok:true};
    }
    if(!['open','unlock','media'].includes(action)) throw invalid();
    if(member.get('blocked')===true) return {state:'blocked'};
    if(avatar.get('isPublic')===true) return {state:'public'};
    const granted=hasCurrentGrant(member,credential);
    const passwordless = allowsPasswordlessAvatarAccess(avatar,credential);
    let source:FirebaseFirestore.DocumentData|undefined;
    if(!owner && !granted && (!passwordless || action === 'unlock')){
      if(action==='media') throw denied();
      if(action!=='unlock') return {state:credential.get('hash')?'password':'join'};
      const profile=db.collection('users').doc(uid);
      const person=await tx.get(profile);
      const oldVersion=member.get('version');
      const earlierPassword=member.get('joined') && member.get('passwordJoined') !== true &&
        typeof oldVersion === 'string' && oldVersion !== 'initial' && !credential.get('hash') &&
        (await tx.get(ref.collection('passwordVersions').doc(oldVersion))).exists;
      if(credential.get('hash')){
        const attempt=ref.collection('accessAttempts').doc(uid);
        const previous=await tx.get(attempt);
        const recent=previous.get('version')===version && Number(previous.get('since'))>Date.now()-60000;
        const count=recent?Number(previous.get('count')):0;
        if(count>=8)throw new HttpsError('resource-exhausted','Try again later.');
        if(typeof password!=='string' || !timingSafeEqual(await derive(password,credential.get('salt'),64) as Buffer,Buffer.from(credential.get('hash'),'hex'))){
          tx.set(attempt,{uid,version,count:count+1,since:recent?previous.get('since'):Date.now()});
          return {state:'wrong'};
        }
        tx.delete(attempt);
      }
      source=await profileForViewer(avatar,tx);
      tx.set(member.ref,{uid,version,joined:true,following:true,
        passwordJoined: !!credential.get('hash') || !!earlierPassword || member.get('passwordJoined') === true,name:String(person.get('displayName') || auth?.token.name || uid),blocked:false,updatedAt:time()},{merge:true});
      tx.set(profile,{favoriteAvatarIds:FieldValue.arrayUnion(ref.id)},{merge:true});
    }
    if (action === 'open' && data.statusOnly === true) return {state:'granted',...(passwordless && {passwordless:true})};
    source??=owner ? avatar.data()! : await profileForViewer(avatar,tx);
    const media=visibleMedia(avatar,source);
    if(action==='media') return selectedMedium(media, data.key, version);
    hero = source.training?.heroVideoUrl;
    const gallery = {state:'granted' as const,name:passwordless && !owner ? guestGalleryName(avatar) : label(avatar),
      bio:avatar.get('shortBio')||'',greeting:avatar.get('greetingText')||'',
      media:media.map(({key,type})=>({key,type})),version,isOwner:owner,...(passwordless && {passwordless:true})};
    const selected = action === 'open' && data.version === version && typeof data.knownGeneration === 'string'
      ? media.find(item => item.key === data.key) : undefined;
    if (selected) {
      const profile = await tx.get(db.doc('users/'+uid));
      const favorites = profile.get('favoriteAvatarIds');
      const images = avatar.get('imageUrls');
      const photo = avatar.get('avatarImageUrl') ||
        (Array.isArray(images) && images.find(url => typeof url === 'string' && url.length > 0));
      // The owner list already keys its thumbnail by SHA-256 of [avatar ID, URL].
      // Only a verified owner resume needs this local-cache lookup.
      const portrait = owner ? {ownerPortraitRevision: typeof photo === 'string' && photo ? mediaKey([ref.id,photo]) : null} : {};
      return {state:'verify', gallery:{...gallery, ...portrait, favorite:Array.isArray(favorites) && favorites.includes(ref.id)},
        key:selected.key, path:selected.path};
    }
    return gallery;
  });
  if (auth && ((action==='visibility' && data.visible===false && result.state==='saved') ||
      (action==='setPassword' && result.state!=='missing' && uid && password) ||
      (action==='retryLinks' && result.linksPending))) {
    // The visibility/password transaction already committed. A Storage
    // interruption must not ask the owner to submit that change again.
    try {
      const done=await finishRevocation(ref,auth.uid,undefined,Date.now()+8000);
      if(!done || action==='retryLinks')return {...result,linksPending:!done};
    }catch{
      return {...result,linksPending:true};
    }
  }
  const gallery = result.state === 'verify' ? result.gallery : result.state === 'granted' ? result : null;
  const clip = gallery?.media?.find((item:{type:string}) => item.type === 'video');
  if (gallery) {
    const [file,poster] = await Promise.all([
      result.state === 'verify' && result.path ? admin.storage().bucket().file(result.path).getMetadata() : undefined,
      clip && hero ? privateHeroPoster(ref.id,hero).catch(() => undefined) : undefined,
    ]);
    if (clip && poster) Object.assign(clip,{poster});
    return file && result.state === 'verify' && String(file[0].generation) === data.knownGeneration
      ? {...gallery, confirmedKey:result.key, generation:String(file[0].generation)}
      : gallery;
  }
  if(result.state==='media' && result.path){
    const file=admin.storage().bucket().file(result.path);
    const [meta]=await file.getMetadata();
    const offset=data.offset??0,length=Number(meta.size);
    if(!Number.isSafeInteger(offset)||offset<0||offset>=length || (offset>0 && data.generation!==meta.generation)) throw invalid();
    const info: {length:number; generation:typeof meta.generation; mime?:string; videoCacheKey?:string} =
      {length,generation:meta.generation,mime:meta.contentType};
    if (offset === 0 && data.videoCache === true && uid && result.cacheVersion &&
        meta.contentType?.startsWith('video/') && meta.generation) {
      try {
        const scope = ['private-video-v1',file.bucket.name,uid,ref.id,file.name,data.key,
          String(meta.generation),result.cacheVersion];
        info.videoCacheKey = createHmac('sha256',await videoRoot(db)).update(JSON.stringify(scope)).digest('base64');
      } catch {
        // Keep playback available. Do not log the key, media path or viewer.
        console.warn('avatarAccess: private video cache key unavailable');
      }
    }
    if (offset === 0 && typeof data.knownGeneration === 'string' && data.knownGeneration === String(meta.generation)) {
      return {unchanged:true,...info};
    }
    const [chunk]=await file.bucket.file(file.name,{generation:meta.generation}).download({start:offset,end:Math.min(length-1,offset+1024*1024-1),validation:false});
    return {bytes:chunk.toString('base64'),...info};
  }
  return result;
});

