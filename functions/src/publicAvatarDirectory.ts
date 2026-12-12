import {searchGrams,overflowGram} from './searchGrams';
import {isLiveAvatar, privateChatDeadlines} from './avatarPublication';
import {guestGalleryCandidate, guestGalleryName, memberRef, allowsPasswordlessAvatarAccess, privateNames} from './avatarAccess';
import { liveVoiceChat } from './chatCapabilities';
import * as admin from 'firebase-admin';
import {FieldPath, FieldValue} from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

const region = 'us-central1';
const displayFields = ['ghostGallery','publishedCircleCount','userId','deleting','isPublic', 'firstName', 'firstNamePublic', 'lastName', 'lastNamePublic',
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

async function visibleProfiles(docs:FirebaseFirestore.DocumentSnapshot[], includeHeroDurations = false, includeFeedVideo = false) {
  const deadlines = await privateChatDeadlines(docs);
  return docs.flatMap(doc => {
    if (!isLiveAvatar(doc)) return [];
    const profile = projectPublicAvatar(doc.id, doc.data(), includeHeroDurations);
    const privateChatForMs = Math.max(0, (deadlines.get(doc.get('userId')) ?? 0) - Date.now());
    return profile ? [{...profile, privateChatForMs,
      ...(includeFeedVideo && profile.hasFeedVideo && {feedVideoUrl: doc.get('training.heroVideoUrl')}),
    }] : [];
  });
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
  const [published,open] = await Promise.all([visibleProfiles(profiles),openGalleryIds(profiles,uid)]);
  const byId = new Map(published.map(row=>[row.id,row]));
  const items = profiles.filter(doc=>directoryName(doc)?.includes(term)).map(doc =>
    open.has(doc.id) ? {...galleryReference(doc),firstName:guestGalleryName(doc),firstNamePublic:true} : byId.get(doc.id)
  ).filter(Boolean);
  return {items, next:hits.size === pageSize ? hits.docs[pageSize-1].id : coverage.complete ? null : coverage.through};
}

export const getPublicAvatars = onCall({region}, async ({data, auth}) => {
  const {id, slug, after, playback, feedVideo, search, discoverFrom} = data ?? {};
  const uid = auth?.token?.firebase?.sign_in_provider === 'anonymous' ? undefined : auth?.uid;
  if (playback && (!auth || auth.token?.firebase?.sign_in_provider === 'anonymous')) throw new HttpsError('unauthenticated', 'Sign in for live playback.');
  if ((playback || feedVideo) && (!validKey(id) || slug || after || (playback && feedVideo))) throw new HttpsError('invalid-argument', 'One avatar is required for playback.');
  if (id !== undefined && !validKey(id) || after !== undefined && !validKey(after) ||
      slug !== undefined && !validKey(slug)) throw new HttpsError('invalid-argument', 'Invalid avatar reference.');
  if (discoverFrom !== undefined) {
    if (!validKey(discoverFrom) || id || slug || playback || feedVideo || search !== undefined) {
      throw new HttpsError('invalid-argument', 'Invalid discovery cursor.');
    }
    const db = admin.firestore();
    const avatars = db.collection('avatars');
    const includeGuestGalleries = data.guestGalleries === true;
    const directory = (includeGuestGalleries ? avatars : avatars.where('isPublic', '==', true))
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
      const openGalleries = includeGuestGalleries ? await openGalleryIds(docs,uid) : new Set<string>();
      const items = docs.map(doc => {
        // Only a reference goes to the directory cache. The gallery authorizes
        // the actual profile and every media request against the current password.
        if (openGalleries.has(doc.id)) return galleryReference(doc);
        if (!isLiveAvatar(doc)) return null;
        const profile = projectPublicAvatar(doc.id, doc.data(), true)!;
        return profile.hasFeedVideo
          ? {...profile, feedVideoUrl: doc.get('training.heroVideoUrl')}
          : profile;
      }).filter(row => row !== null);
      return {items, next: docs.length === size ? docs[size - 1].id : null};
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
    if(data.favorite===true && !isLiveAvatar(doc) && source && !source.deleting && auth && uid){
      if (source.userId === auth.uid && source.isPublic !== true) {
        return {items:[{id, isPublic:false, userId:auth.uid,
          firstName:source.nickname || source.firstName || 'Avatar',
          avatarImageUrl:source.avatarImageUrl || (Array.isArray(source.imageUrls) && source.imageUrls.find(Boolean)) || null}], next:null};
      }
      const [membership, credential] = await doc.ref.firestore.getAll(memberRef(doc,auth.uid),doc.ref.collection('privateAccess').doc('password'));
      if (allowsPasswordlessAvatarAccess(doc,credential) && !membership.get('blocked')) {
        return {items:[{...galleryReference(doc),firstName:guestGalleryName(doc),firstNamePublic:true}],next:null};
      }
      if (membership.get('joined') === true) {
        const granted = !membership.get('blocked') && membership.get('version') === (credential.get('version') || 'initial');
        return {items:[{id,isPublic:false,firstName:granted ? source.nickname || source.firstName || 'Avatar' : 'Avatar'}],next:null};
      }
    }
    if (feedVideo) {
      const url = source?.training?.heroVideoUrl;
      return {items: isLiveAvatar(doc) && typeof url === 'string' && url.trim() ? [{id, feedVideoUrl: url}] : [], next: null};
    }
    if (!playback && !data.favorite && (await openGalleryIds([doc],uid)).has(id)) {
      return {items:[galleryReference(doc)],next:null};
    }
    const [profile] = await visibleProfiles([doc], true);
    return {items: profile && source && (!playback || profile.privateChatForMs > 0) ? [playback ? {...profile, playback: projectChatPlayback(source)} : profile] : [], next: null};
  }
  if (slug) query = query.where('slug', '==', slug);
  query = query.select(...displayFields).orderBy(FieldPath.documentId());
  const limit = slug ? 1 : memberHome ? 5 : 50;
  async function readPage(cursor?: string) {
    const range = cursor ? query.startAfter(cursor) : query;
    const page = await range.limit(limit).get();
    const [published,open] = await Promise.all([visibleProfiles(page.docs, memberHome, memberHome),
      memberHome || slug ? openGalleryIds(page.docs,uid) : Promise.resolve(new Set<string>())]);
    const profiles = new Map(published.map(row=>[row.id,row]));
    return {items:page.docs.map(doc=>open.has(doc.id) ? galleryReference(doc) : profiles.get(doc.id)).filter(Boolean),
      next: !slug && page.size === limit ? page.docs[limit - 1].id : null};
  }
  return memberHome ? skipEmptyDiscoveryPages(after,readPage) : readPage(after);
});

export const notifyPublicAvatarChange = onDocumentWritten({
  document: 'avatars/{avatarId}', region, retry: true,
}, async event => {
  const id = event.params.avatarId;
  const oldNames=privateNames(event.data?.before.data()), newNames=privateNames(event.data?.after.data());
  const sourceKeys=[...nameFields,'shortBio','greetingText','imageTimeline.explorerVisible','training.heroVideoUrl'];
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
  if (JSON.stringify(before) !== JSON.stringify(after) || playbackChanged || guestCandidateChanged || nameChanged) {
    const db = admin.firestore();
    const changes = db.doc('publicAvatarDirectory/changes');
    const revision = {revision:FieldValue.serverTimestamp()};
    if (!nameChanged) {
      await changes.set(revision);
      return;
    }
    await db.runTransaction(async tx => {
      // Firestore can deliver updates out of order. Index the latest source revision.
      const doc = await tx.get(db.collection('avatars').doc(id));
      const name = directoryName(doc);
      const target = db.collection(searchCollection).doc(id);
      if (name) tx.set(target,{grams:searchGrams(name)});
      else tx.delete(target);
      tx.set(changes,revision);
    });
  }
});
