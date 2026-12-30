import {searchGrams,overflowGram} from './searchGrams';
import {isLiveAvatar, privateChatDeadlines} from './avatarPublication';
import {guestGalleryCandidate, guestGalleryName, memberRef, allowsPasswordlessAvatarAccess, privateNames} from './avatarAccess';
import { liveVoiceChat } from './chatCapabilities';
import {activeAccountOwners} from './stripeAccountOwner';
import {deliverySettings,embedMedia} from './mediaDelivery';
import {heroPosters} from './heroPoster';
import {profileForViewer,syncProfileStorage} from './profileStorageTier';
import * as admin from 'firebase-admin';
import {FieldPath, FieldValue} from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const region = 'us-central1';
const displayFields = ['storagePremiumUrls','storageProfileRevision','publicationEpoch','ghostGallery','publishedCircleCount','userId','deleting','isPublic', 'firstName', 'firstNamePublic', 'lastName', 'lastNamePublic',
  'nickname', 'nicknamePublic', 'role', 'shortBio', 'greetingText', 'avatarImageUrl', 'imageUrls', 'imageTimeline', 'training.heroVideoUrl'];

/** This is the complete public schema, including for avatars created before the projection existed. */
export function projectPublicAvatar(id: string, data?: FirebaseFirestore.DocumentData, includeHeroDurations = false) {
  if (data?.isPublic !== true || data.deleting === true) return null;
  const urls: string[] = Array.isArray(data.imageUrls) ? data.imageUrls.filter((s: unknown) => typeof s === 'string' && s) : [];
  const hero = (typeof data.avatarImageUrl === 'string' && data.avatarImageUrl) || urls[0] || null;
  const images = [...new Set([...(hero ? [hero] : []), ...urls.filter(url => data.imageTimeline?.explorerVisible?.[url] === true)])];
  const heroImageDurations: Record<string, number> = {};
  if (includeHeroDurations) {
    for (const url of images) {
      const seconds = data.imageTimeline?.durations?.[url];
      if (Number.isSafeInteger(seconds) && seconds >= 10 && seconds !== 60) {
        heroImageDurations[url] = seconds;
      }
    }
  }
  return {
    id, isPublic: true, firstNamePublic: data.firstNamePublic === true,
    ...(Number.isSafeInteger(data.publicationEpoch) && data.publicationEpoch >= 0 && {publicationEpoch:data.publicationEpoch}),
    ...(data.publishedCircleCount > 0 && {hasCircles:true}),
    ...(data.ghostGallery === true && {ghostGallery:true}),
    firstName: data.firstNamePublic === true && typeof data.firstName === 'string' && data.firstName ? data.firstName : 'Avatar',
    nicknamePublic: data.nicknamePublic === true,
    nickname: data.nicknamePublic === true && typeof data.nickname === 'string' ? data.nickname : null,
    lastNamePublic: data.lastNamePublic === true,
    lastName: data.lastNamePublic === true && typeof data.lastName === 'string' ? data.lastName : null,
    role: typeof data.role === 'string' ? data.role : null,
    ...(typeof data.shortBio === 'string' && data.shortBio.trim() ? {shortBio: Array.from(data.shortBio.trim()).slice(0,2500).join('')} : {}),
    greetingText: typeof data.greetingText === 'string' ? data.greetingText : null,
    avatarImageUrl: hero, imageUrls: images,
    ...(typeof data.training?.heroVideoUrl === 'string' && data.training.heroVideoUrl.trim() ? {hasFeedVideo:true} : {}),
    ...(Object.keys(heroImageDurations).length ? {heroImageDurations} : {}),
  };
}

export function releasedAvatarName(profile:ReturnType<typeof projectPublicAvatar>){
  const first=profile?.firstNamePublic?profile.firstName.trim():'',last=profile?.lastName?.trim(),nick=profile?.nickname?.trim();
  return [first,nick&&(first||last?'„'+nick+'“':nick),last].filter(Boolean).join(' ')||'Avatar';
}

const playbackFields = [
  'liveAvatar.agentId', 'dynamics.basic.idleVideoUrl', 'dynamics.basic.heroImageChunkUrl',
  'dynamics.basic.idleChunk1Url', 'dynamics.basic.idleChunk2Url', 'dynamics.basic.idleChunk3Url',
  'training.heroVideoUrl', 'training.dynamicsEnabled', 'training.lipsyncEnabled', 'training.voiceCloneChatEnabled',
  'training.voice.elevenVoiceId', 'training.voice.cloneVoiceId', 'training.elevenVoiceId', 'training.cloneVoiceId',
];

export function projectChatPlayback(data: FirebaseFirestore.DocumentData) {
  const training = data.training ?? {};
  const dynamicsEnabled = training.dynamicsEnabled !== false;
  const lipsyncEnabled = liveVoiceChat() && training.lipsyncEnabled !== false;
  const voiceEnabled = liveVoiceChat() && training.voiceCloneChatEnabled !== false;
  const source = data.dynamics?.basic ?? {};
  const video: Record<string, string> = {};
  if (dynamicsEnabled) {
    for (const field of ['idleVideoUrl', 'idleChunk1Url', 'idleChunk2Url', 'idleChunk3Url', 'heroImageChunkUrl']) {
      if (typeof source[field] === 'string' && source[field]) video[field] = source[field];
    }
  }
  const voiceId = [training.voice?.elevenVoiceId, training.voice?.cloneVoiceId,
    training.elevenVoiceId, training.cloneVoiceId].find(value => typeof value === 'string' && value.trim());
  return {video, heroVideoUrl: typeof training.heroVideoUrl === 'string' ? training.heroVideoUrl : null, dynamicsEnabled, lipsyncEnabled, voiceEnabled,
    voiceId: voiceEnabled && voiceId ? voiceId : null,
    agentId: lipsyncEnabled && typeof data.liveAvatar?.agentId === 'string' ? data.liveAvatar.agentId : null};
}

function validKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1500 && !value.includes('/');
}

const searchCollection = 'publicAvatarNameSearch';
const nameFields = ['isPublic','deleting','firstName','firstNamePublic','lastName','lastNamePublic','nickname','nicknamePublic','userId','imageUrls','avatarImageUrl'];
const pageSize = 50;

type Profile = NonNullable<ReturnType<typeof projectPublicAvatar>>;

// A fresh directory read still authorizes each row. Reuse bytes only for
// the same Firestore document version, even if a different avatar changed.
function mediaVersion(doc: FirebaseFirestore.DocumentSnapshot) {
  const stamp = doc.updateTime;
  return stamp ? {mediaVersion:`${stamp.seconds}:${stamp.nanoseconds}`} : {};
}

async function withVideoPosters<T extends {id:string; feedVideoUrl?:string}>(
  rows:T[], tx?:FirebaseFirestore.Transaction,
) {
  const posters = await heroPosters(rows,tx).catch(() => null);
  return rows.map(row => {
    const poster = posters?.get(row.id);
    return poster && /^https?:\/\//.test(poster.url)
      ? {...row,feedVideoPoster:{source:row.feedVideoUrl,url:poster.url}} : row;
  });
}

async function visibleProfiles(docs:FirebaseFirestore.DocumentSnapshot[], includeHeroDurations = false, includeFeedVideo = false) {
  const deadlines = await privateChatDeadlines(docs);
  return Promise.all(docs.filter(isLiveAvatar).map(async doc => {
    const deadline=deadlines.get(doc.get('userId'))??0;
    const data=await profileForViewer(doc,undefined,deadline);
    const profile = projectPublicAvatar(doc.id, data, includeHeroDurations)!;
    const privateChatForMs = Math.max(0, deadline - Date.now());
    return {...profile, privateChatForMs, ...(includeFeedVideo && mediaVersion(doc)),
      ...(includeFeedVideo && profile.hasFeedVideo && {feedVideoUrl: data.training.heroVideoUrl}),
    };
  }));
}

async function discoveryProfile(doc:FirebaseFirestore.DocumentSnapshot,tx?:FirebaseFirestore.Transaction){
  const data=await profileForViewer(doc,tx);
  const row={...projectPublicAvatar(doc.id,data,true)!, ...mediaVersion(doc)};
  return row.hasFeedVideo ? {...row,feedVideoUrl:data.training.heroVideoUrl} : row;
}

function searchableName(profile: Profile) {
  return [profile.firstName, profile.lastName ?? '', profile.nickname ?? ''].join(' ').toLowerCase();
}

function directoryName(doc:FirebaseFirestore.DocumentSnapshot) {
  const profile = projectPublicAvatar(doc.id,doc.data());
  if (profile) return searchableName(profile);
  return guestGalleryCandidate(doc) ? guestGalleryName(doc).toLowerCase() : null;
}

async function openGalleryIds(docs:FirebaseFirestore.DocumentSnapshot[], uid?:string) {
  const candidates = docs.filter(guestGalleryCandidate);
  if (!candidates.length) return new Set<string>();
  const db = candidates[0].ref.firestore;
  const [credentials, members] = await Promise.all([
    db.getAll(...candidates.map(doc=>doc.ref.collection('privateAccess').doc('password')), {fieldMask:['hash']}),
    uid ? db.getAll(...candidates.map(doc => memberRef(doc,uid)), {fieldMask:['blocked']}) : Promise.resolve([]),
  ]);
  return new Set(candidates.filter((doc,i) => allowsPasswordlessAvatarAccess(doc,credentials[i]) && members[i]?.get('blocked') !== true).map(doc=>doc.id));
}

function galleryReference(doc:FirebaseFirestore.DocumentSnapshot) {
  return {id:doc.id,isPublic:false,guestVisible:true};
}

// Each discovery source page contains at most five roots. Keep the existing
// source cursor and stop as soon as one page has any visible cards.
async function skipEmptyDiscoveryPages<T>(
  after: string | undefined,
  read: (cursor?: string) => Promise<{items: T[], next: string | null}>,
) {
  const maxSourcePages = 3;
  let page = await read(after);
  for (let scanned = 1; scanned < maxSourcePages && !page.items.length && page.next !== null; scanned++) {
    page = await read(page.next);
  }
  return page;
}

export {searchGrams as publicNameGrams} from './searchGrams';

async function searchCoverage(db: FirebaseFirestore.Firestore, after?:string) {
  const progress = db.doc('publicAvatarDirectory/nameSearchCoverage');
  const current = (await progress.get()).data();
  const ahead = (state?: FirebaseFirestore.DocumentData) => state?.schema === 2 && (state.complete ||
    (state.through && (!after || Buffer.compare(Buffer.from(after), Buffer.from(state.through)) < 0)));
  if (ahead(current)) return current!;
  return db.runTransaction(async tx => {
    const state = (await tx.get(progress)).data();
    if (ahead(state)) return state!;
    let roots = db.collection('avatars')
      .select(...nameFields).orderBy(FieldPath.documentId()).limit(pageSize);
    if (state?.schema === 2 && state.through) roots = roots.startAfter(state.through);
    const page = await tx.get(roots);
    for (const doc of page.docs) {
      const name = directoryName(doc);
      const ref = db.collection(searchCollection).doc(doc.id);
      if (name) tx.set(ref,{grams:searchGrams(name)});
      else tx.delete(ref);
    }
    const next = {schema:2,through: page.docs[page.size - 1]?.id ?? state?.through ?? null, complete: page.size < pageSize};
    tx.set(progress,next);
    return next;
  });
}

export async function searchPublicNames(db: FirebaseFirestore.Firestore, term:string, after?:string, uid?:string) {
  const coverage = await searchCoverage(db,after);
  const gram = Array.from(term).slice(0,3).join('');
  let names = db.collection(searchCollection).where('grams','array-contains-any',[gram,overflowGram])
    .orderBy(FieldPath.documentId()).select().limit(pageSize);
  if (after) names = names.startAfter(after);
  if (!coverage.complete) names = names.endAt(coverage.through);
  const hits = await names.get();
  const avatars = db.collection('avatars');
  // Resolve every candidate against the current publication and field visibility.
  const profiles = hits.empty ? [] : await db.getAll(...hits.docs.map(doc=>avatars.doc(doc.id)), {fieldMask:displayFields});
  const [published,open,owners] = await Promise.all([
    visibleProfiles(profiles),openGalleryIds(profiles,uid),activeAccountOwners(db,profiles.map(doc=>doc.get('userId'))),
  ]);
  const byId = new Map(published.map(row=>[row.id,row]));
  const items = profiles.filter(doc=>owners.has(doc.get('userId')) && directoryName(doc)?.includes(term)).map(doc =>
    open.has(doc.id) ? {...galleryReference(doc),firstName:guestGalleryName(doc),firstNamePublic:true} : byId.get(doc.id)
  ).filter(Boolean);
  return {items, next:hits.size === pageSize ? hits.docs[pageSize-1].id : coverage.complete ? null : coverage.through};
}

// Only for an explicit filter/sort across pages. Do not fetch chat, credits or
// media for the other pages. The labels follow the single favorite's visibility.
export async function favoriteLabels(db: FirebaseFirestore.Firestore, uid: string, ids: string[]) {
  const avatars = db.collection('avatars');
  const docs = await db.getAll(...ids.map(id => avatars.doc(id)), {fieldMask: nameFields});
  const candidates = docs.filter(doc => doc.exists && !doc.get('deleting') &&
    doc.get('isPublic') !== true && doc.get('userId') !== uid);
  const [members, credentials, owners] = await Promise.all([
    candidates.length ? db.getAll(...candidates.map(doc => memberRef(doc, uid)), {fieldMask: ['joined', 'blocked', 'version']}) : [],
    candidates.length ? db.getAll(...candidates.map(doc => doc.ref.collection('privateAccess').doc('password')), {fieldMask: ['hash', 'version']}) : [],
    activeAccountOwners(db,[...docs.map(doc=>doc.get('userId')),uid]),
  ]);
  // Membership cleanup can lag behind the reader's deletion request.
  if (!owners.has(uid)) return [];
  const labels: {id:string, isPublic:boolean, name:string}[] = [];
  for (const doc of docs) {
    if (!doc.exists || doc.get('deleting') || !owners.has(doc.get('userId'))) continue;
    if (doc.get('isPublic') === true) {
      if (!isLiveAvatar(doc)) continue;
      const profile = projectPublicAvatar(doc.id, doc.data())!;
      labels.push({id: doc.id, isPublic: true, name: profile.nickname || profile.firstName});
      continue;
    }
    const name = doc.get('nickname') || doc.get('firstName') || 'Avatar';
    if (doc.get('userId') === uid) {
      labels.push({id: doc.id, isPublic: false, name});
      continue;
    }
    const i = candidates.indexOf(doc);
    const member = members[i], credential = credentials[i];
    if (!member.get('blocked') && allowsPasswordlessAvatarAccess(doc, credential)) {
      labels.push({id: doc.id, isPublic: false, name: guestGalleryName(doc)});
    } else if (member.get('joined') === true) {
      const granted = !member.get('blocked') && member.get('version') === (credential.get('version') || 'initial');
      labels.push({id: doc.id, isPublic: false, name: granted ? name : 'Avatar'});
    }
  }
  return labels;
}

export const getPublicAvatars = onCall({region}, async ({data, auth}) => {
  const {id, slug, after, playback, feedVideo, search, discoverFrom} = data ?? {};
  const embed = data?.embed === true;
  if (embed && (!validKey(id) || Object.keys(data).length !== 2)) {
    throw new HttpsError('invalid-argument', 'One avatar is required for embedding.');
  }
  const uid = auth?.token?.firebase?.sign_in_provider === 'anonymous' ? undefined : auth?.uid;
  if (data?.checkpointIds !== undefined) {
    const ids = data.checkpointIds;
    if (!Array.isArray(ids) || !ids.length || ids.length>5 || !ids.every(validKey) ||
        new Set(ids).size!==ids.length || Object.keys(data).length!==1) {
      throw new HttpsError('invalid-argument','Invalid discovery checkpoint.');
    }
    const db = admin.firestore();
    return db.runTransaction(async tx => {
      const [changes,...docs] = await tx.getAll(db.doc('publicAvatarDirectory/changes'),
        ...ids.map(id=>db.collection('avatars').doc(id)),{fieldMask:['revision',...displayFields]});
      const stamp = changes.get('revision');
      const live = docs.filter(isLiveAvatar);
      const owners = await activeAccountOwners(db,live.map(doc=>doc.get('userId')),tx);
      const items = await Promise.all(live.filter(doc=>owners.has(doc.get('userId'))).map(doc=>discoveryProfile(doc,tx)));
      return {revision:stamp ? stamp.seconds+':'+stamp.nanoseconds : null,items:await withVideoPosters(items,tx)};
    },{readOnly:true});
  }
  if (data?.favorite === true && Array.isArray(id)) {
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in for favorites.');
    if (!id.length || id.length > pageSize || !id.every(validKey) || slug || after || playback ||
        feedVideo || search !== undefined || discoverFrom !== undefined) {
      throw new HttpsError('invalid-argument', 'Invalid favorite selection.');
    }
    return {labels: await favoriteLabels(admin.firestore(), uid, [...new Set<string>(id)])};
  }
  if (playback && (!auth || auth.token?.firebase?.sign_in_provider === 'anonymous')) throw new HttpsError('unauthenticated', 'Sign in for live playback.');
  if ((playback || feedVideo) && (!validKey(id) || slug || after || (playback && feedVideo))) throw new HttpsError('invalid-argument', 'One avatar is required for playback.');
  if (id !== undefined && !validKey(id) || after !== undefined && !validKey(after) ||
      slug !== undefined && !validKey(slug)) throw new HttpsError('invalid-argument', 'Invalid avatar reference.');
  if (discoverFrom !== undefined) {
    if (!validKey(discoverFrom) || id || slug || playback || feedVideo || search !== undefined) {
      throw new HttpsError('invalid-argument', 'Invalid discovery cursor.');
    }
    const db = admin.firestore();
    // Random discovery is public-only, including requests from older clients.
    const directory = db.collection('avatars').where('isPublic', '==', true)
      .select(...displayFields).orderBy(FieldPath.documentId());
    const size = 5;
    return skipEmptyDiscoveryPages(after, async cursor => {
      const wrapped = cursor !== undefined && Buffer.compare(Buffer.from(cursor), Buffer.from(discoverFrom)) <= 0;
      const range = wrapped ? directory.endAt(discoverFrom) : directory;
      const docs = (await range.startAfter(cursor ?? discoverFrom).limit(size).get()).docs;
      // Visit each side of the random starting point once, including on a short first page.
      if (!wrapped && docs.length < size) {
        docs.push(...(await directory.endAt(discoverFrom).limit(size - docs.length).get()).docs);
      }
      const owners = await activeAccountOwners(db,docs.map(doc=>doc.get('userId')));
      const items = await Promise.all(docs.filter(doc=>isLiveAvatar(doc) && owners.has(doc.get('userId')))
        .map(doc=>discoveryProfile(doc)));
      return {items:await withVideoPosters(items), next: docs.length === size ? docs[size - 1].id : null,
        ...(data.checkpointVersion===1 && {checkpointVersion:1})};
    });
  }
  if (search !== undefined) {
    if (typeof search !== 'string' || !search.trim() || id || slug || playback || feedVideo) {
      throw new HttpsError('invalid-argument','Invalid name search.');
    }
    return searchPublicNames(admin.firestore(), search.trim().toLowerCase(), after,uid);
  }
  const avatars = admin.firestore().collection('avatars');
  const memberHome = !slug && data?.memberHome === true;
  let query: FirebaseFirestore.Query = memberHome || slug ? avatars : avatars.where('isPublic', '==', true);
  if (id) {
    const fields = playback ? [...new Set([...displayFields, ...playbackFields])] : displayFields;
    const [doc] = await admin.firestore().getAll(avatars.doc(id), {fieldMask: fields});
    const source = doc.data();
    const checkpoint = !playback && !feedVideo && data.checkpointVersion===1 ? {checkpointVersion:1} : {};
    if (!source || source.deleting) return {items:[],next:null,...checkpoint};
    const favoriteReader = data.favorite === true ? uid : undefined;
    const privateFavorite = data.favorite === true && source.isPublic !== true;
    const [owners, access, open, [profile]] = await Promise.all([
      activeAccountOwners(avatars.firestore,[source.userId,favoriteReader]),
      privateFavorite && uid && source.userId !== uid
        ? avatars.firestore.getAll(memberRef(doc,uid),doc.ref.collection('privateAccess').doc('password')) : null,
      !embed && !feedVideo && !playback && !data.favorite ? openGalleryIds([doc],uid) : null,
      feedVideo ? [] : visibleProfiles([doc],true, embed || (!playback && !data.favorite && data.checkpointVersion === 1)),
    ]);
    if (!owners.has(source.userId) || (favoriteReader && !owners.has(favoriteReader))) {
      return {items:[],next:null,...checkpoint};
    }
    // An embed needs a live public avatar and the owner's current subscription.
    // Never fall back to a gallery, even for members or the owner.
    if (embed) {
      if (!profile || profile.privateChatForMs <= 0) return {items:[],next:null};
      const deadline = Date.now()+profile.privateChatForMs;
      const [items,config] = await Promise.all([withVideoPosters([profile]),deliverySettings()]);
      if (config) embedMedia(config,items[0],source.userId,deadline);
      items[0].privateChatForMs = Math.max(0,deadline-Date.now());
      return {items:items[0].privateChatForMs>0 ? items : [],next:null};
    }
    if (privateFavorite && uid && source.userId === uid) {
      return {items:[{id, isPublic:false, userId:uid,
        firstName:source.nickname || source.firstName || 'Avatar',
        avatarImageUrl:source.avatarImageUrl || (Array.isArray(source.imageUrls) && source.imageUrls.find(Boolean)) || null}], next:null};
    }
    if (access) {
      const [membership, credential] = access;
      if (allowsPasswordlessAvatarAccess(doc,credential) && !membership.get('blocked')) {
        return {items:[{...galleryReference(doc),firstName:guestGalleryName(doc),firstNamePublic:true}],next:null};
      }
      if (membership.get('joined') === true) {
        const granted = !membership.get('blocked') && membership.get('version') === (credential.get('version') || 'initial');
        return {items:[{id,isPublic:false,firstName:granted ? source.nickname || source.firstName || 'Avatar' : 'Avatar'}],next:null};
      }
    }
    if (feedVideo) {
      const url = isLiveAvatar(doc) ? (await profileForViewer(doc)).training?.heroVideoUrl : null;
      return {items: isLiveAvatar(doc) && typeof url === 'string' && url.trim()
        ? await withVideoPosters([{id, feedVideoUrl: url}]) : [], next: null};
    }
    if (open?.has(id)) {
      return {items:[galleryReference(doc)],next:null};
    }
    return {items: profile && (!playback || profile.privateChatForMs > 0) ? [playback ? {...profile, playback: projectChatPlayback(source)} : (await withVideoPosters([profile]))[0]] : [], next: null,
      ...checkpoint};
  }
  if (slug) query = query.where('slug', '==', slug);
  query = query.select(...displayFields).orderBy(FieldPath.documentId());
  const limit = slug ? 1 : memberHome ? 5 : 50;
  async function readPage(cursor?: string) {
    const range = cursor ? query.startAfter(cursor) : query;
    const page = await range.limit(limit).get();
    const [published,open,owners] = await Promise.all([visibleProfiles(page.docs, memberHome, memberHome),
      memberHome || slug ? openGalleryIds(page.docs,uid) : Promise.resolve(new Set<string>()),
      activeAccountOwners(avatars.firestore,page.docs.map(doc=>doc.get('userId')))]);
    const profiles = new Map(published.map(row=>[row.id,row]));
    const items = page.docs.filter(doc=>owners.has(doc.get('userId')))
      .map(doc=>open.has(doc.id) ? galleryReference(doc) : profiles.get(doc.id)).filter(row=>row !== undefined);
    return {items:memberHome ? await withVideoPosters(items) : items,
      ...(memberHome && data.checkpointVersion===1 && {checkpointVersion:1}),
      next: !slug && page.size === limit ? page.docs[limit - 1].id : null};
  }
  return memberHome ? skipEmptyDiscoveryPages(after,readPage) : readPage(after);
});

// Only a server-issued, completed run owns this prefix. An older reset
// event must never touch a current run, an uploaded original or a legacy URL.
async function releaseDynamics(before:FirebaseFirestore.DocumentSnapshot,after:FirebaseFirestore.DocumentSnapshot) {
  const previous = before.get('dynamics');
  if (!previous || !validKey(before.get('userId'))) return;
  for (const [id,output] of Object.entries(previous)) {
    const run = (output as {generationRequestId?:unknown}|null)?.generationRequestId;
    if (!validKey(id) || typeof run!=='string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(run) ||
        after.get('dynamics')?.[id]?.generationRequestId===run) continue;
    const db = before.ref.firestore;
    const ref = db.collection('avatarTrainingPayments').doc(before.get('userId')).collection('requests').doc(run);
    const [order,current] = await db.getAll(ref,before.ref);
    if (order.get('avatarId')!==before.id || order.get('dynamicsId')!==id ||
        order.get('service')!=='dynamics' || order.get('providerStatus')!=='ready' ||
        current.get('dynamics')?.[id]?.generationRequestId===run) continue;
    const prefix = 'avatars/'+before.id+'/dynamics/'+id+'/runs/'+run+'/';
    const bucket = admin.storage().bucket();
    for (const file of ['idle.mp4','frames.zip','latents.pt','idle_chunks/heroImage_chunk.jpg',
      'idle_chunks/idle_chunk1.mp4','idle_chunks/idle_chunk2.mp4','idle_chunks/idle_chunk3.mp4']) {
      await bucket.file(prefix+file).delete({ignoreNotFound:true});
    }
  }
}

// The directory marker is publicly readable. Group public profile edits
// without publishing an avatar id or any details about private profiles.
function profileGroup(id:string) {
  let group=0;
  for(let i=0;i<id.length;i++)group=(31*group+id.charCodeAt(i))&255;
  return group;
}

export const notifyPublicAvatarChange = onDocumentWritten({
  document: 'avatars/{avatarId}', region, retry: true,
}, async event => {
  const id = event.params.avatarId;
  if(event.data)await syncProfileStorage(event.data.before,event.data.after);
  const oldNames=privateNames(event.data?.before.data()), newNames=privateNames(event.data?.after.data());
  const sourceKeys=[...nameFields,'shortBio','greetingText','imageTimeline.explorerVisible','training.heroVideoUrl','storagePremiumUrls'];
  const sourceChanged=sourceKeys.some(k=>JSON.stringify(event.data?.before.get(k))!==JSON.stringify(event.data?.after.get(k)));
  if(JSON.stringify(oldNames)!==JSON.stringify(newNames) || (sourceChanged && (event.data?.before.get('isPublic')!==true || event.data?.after.get('isPublic')!==true))){
    const db=admin.firestore();
    await db.runTransaction(async tx=>{
      const avatar=await tx.get(db.collection('avatars').doc(id));
      const names=privateNames(avatar.data()), index=db.collection('privateAvatarNames').doc(id);
      if(names.length)tx.set(index,{names});else tx.delete(index);
      tx.set(avatar.ref.collection('accessState').doc('current'),{sourceRevision:avatar.updateTime??null},{merge:true});
    });
  }
  const before = projectPublicAvatar(id, event.data?.before.data(), true);
  const after = projectPublicAvatar(id, event.data?.after.data(), true);
  const playbackChanged = before && after && JSON.stringify(projectChatPlayback(event.data!.before.data()!)) !==
    JSON.stringify(projectChatPlayback(event.data!.after.data()!));
  const guestCandidateChanged = !!event.data && guestGalleryCandidate(event.data.before) !== guestGalleryCandidate(event.data.after);
  const nameChanged = !!event.data && directoryName(event.data.before) !== directoryName(event.data.after);
  const tierChanged = before && after && JSON.stringify(event.data?.before.get('storagePremiumUrls')??[])!==
    JSON.stringify(event.data?.after.get('storagePremiumUrls')??[]);
  if (JSON.stringify(before) !== JSON.stringify(after) || playbackChanged || guestCandidateChanged || nameChanged || tierChanged) {
    const db = admin.firestore();
    const changes = db.doc('publicAvatarDirectory/changes');
    const group = before && after && event.data?.before.get('userId')===event.data?.after.get('userId')
      ? profileGroup(id) : null;
    await db.runTransaction(async tx => {
      const current = await tx.get(changes);
      const stamp = current.get('revision');
      // Other writers can merge a new global revision into the same marker.
      // Only a group stamped in this exact commit is specific to one profile.
      const scoped = stamp && current.get('profileRevision') && stamp.isEqual(current.get('profileRevision'));
      const revision = {revision:FieldValue.serverTimestamp(),
        ...(stamp && group!==null && {previousRevision:stamp,profileGroup:group,profileRevision:FieldValue.serverTimestamp()})};
      const update = event.data?.after.updateTime;
      const covered = update && stamp && (!scoped || group===current.get('profileGroup')) && (stamp.seconds>update.seconds ||
        (stamp.seconds===update.seconds && stamp.nanoseconds>=update.nanoseconds));
      if (!nameChanged) {
        if (!covered) tx.set(changes,revision);
        return;
      }
      // Firestore can deliver updates out of order. Index the latest source revision.
      const doc = await tx.get(db.collection('avatars').doc(id));
      const name = directoryName(doc);
      const target = db.collection(searchCollection).doc(id);
      if (name) tx.set(target,{grams:searchGrams(name)});
      else tx.delete(target);
      if (!covered) tx.set(changes,revision);
    });
  }
  if (event.data?.before.exists && event.data.after.exists && !event.data.after.get('deletionReceipt')) {
    await releaseDynamics(event.data.before,event.data.after);
  }
});
