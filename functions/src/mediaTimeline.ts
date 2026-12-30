import {publicSeller} from './sellerDisclosure';
import {readPurchaseAccess,revokedPurchase} from './mediaBuyerAccess';
import {isDirectChargeProfile} from './directChargeAccount';
import {hasSellerFeeConsent} from './sellerFees';
import {projectPublicAvatar} from './publicAvatarDirectory';
import {assertAvatarViewer, guestGalleryName} from './avatarAccess';
import * as admin from 'firebase-admin';
import { https } from 'firebase-functions/v1';
import { hasSaleRights,historicalMatch, isBundleOnly, mediaCandidates, mediaFolders, mediaKey, mediaPrice, MediaOffer, MediaType, releaseDetails,storedMediaOffer, validMediaId as validKey } from './mediaPricing';
import {permitsMusicSample, publicMusicOffer} from './mediaMusicLicense';
import { storageObjectPath } from './mediaDeletion';
import {sourcePath} from './mediaMoment';
import {deliverySettings,publicMediaUrl} from './mediaDelivery';
import {isLiveAvatar,privateChatDeadline} from './avatarPublication';
import {premiumDeadline} from './galleryStorageTier';

// The avatar publishes a bounded audio sample by scheduling this exact file.
// Sale and campaign permissions are evaluated independently.
export function hasTimelineAudioSource(offer: MediaOffer): boolean {
  return offer.mediaType === 'audio' && !!admin.app().options.storageBucket &&
    !!sourcePath(offer, offer.mediaUrl);
}

export function separatePreviewUrl(value: unknown, original: string): string | null {
  if (typeof value !== 'string' || !value || value === original) return null;
  const bucket = admin.storage().bucket().name;
  const originalPath = storageObjectPath(original, bucket);
  if (originalPath && originalPath === storageObjectPath(value, bucket)) return null;
  try {
    const a = new URL(original), b = new URL(value);
    return a.origin === b.origin && a.pathname === b.pathname ? null : value;
  } catch { return null; }
}

export function timelineCoverImages(covers: unknown, original: string, restricted: boolean) {
  if (!Array.isArray(covers)) return [];
  return covers.flatMap(c => {
    if (!c) return [];
    if (!restricted) return [c];
    const url = separatePreviewUrl(c.url, original), thumbUrl = separatePreviewUrl(c.thumbUrl, original);
    return url || thumbUrl ? [{url:url ?? thumbUrl, thumbUrl:thumbUrl ?? url, aspectRatio:c.aspectRatio ?? 1, index:c.index ?? 0}] : [];
  });
}

function epoch(value: any): number {
  if (typeof value === 'number') return value;
  if (typeof value?.toMillis === 'function') return value.toMillis();
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

export function timelineScheduleActive(p: FirebaseFirestore.DocumentData, profile: FirebaseFirestore.DocumentData, offset: number, now = Date.now()) {
  const local = new Date(now + offset * 60000);
  const hour = local.getUTCHours();
  const slot = hour < 3 || hour >= 23 ? 5 : hour < 6 ? 0 : hour < 11 ? 1 : hour < 14 ? 2 : hour < 18 ? 3 : 4;
  const inSlot = (entry: any) => !entry.timeSlots?.length || entry.timeSlots.map(Number).includes(slot);
  const specials = (Array.isArray(p.specialSchedules) ? p.specialSchedules : [])
    .filter((e: any) => e && epoch(e.startDate) <= now && now <= epoch(e.endDate));
  const scheduled = specials.length ? specials.some(inSlot) : p.scheduleMode !== 'special' &&
    Array.isArray(p.weeklySchedules) && p.weeklySchedules.some((e: any) => e &&
      Number(e.weekday) === (local.getUTCDay() || 7) && inSlot(e));
  if (!scheduled) return false;
  const target = p.targeting ?? {};
  if (target.gender && target.gender !== 'any' && target.gender !== profile.gender) return false;
  if (target.matchUserDob) {
    // Keep historical instants unchanged. Only a tag for this exact write
    // records the calendar day picked in the original local timezone.
    const tag = profile.dobCalendar;
    const tagged = Number.isSafeInteger(profile.dob) && tag?.source === profile.dob &&
      Number.isSafeInteger(tag.utcDay) && tag.utcDay % 86400000 === 0;
    const dob = new Date(tagged ? tag.utcDay : epoch(profile.dob ?? profile.birthDate ?? profile.dateOfBirth));
    if (dob.getUTCMonth() !== local.getUTCMonth() || dob.getUTCDate() !== local.getUTCDate()) return false;
  }
  const recent = (days: unknown, date: unknown) => days == null ||
    (typeof days === 'number' && epoch(date) >= now - days * 86400000 && epoch(date) <= now);
  return recent(target.activeWithinDays, profile.lastActiveAt ?? profile.lastLoginAt ?? profile.updatedAt) &&
    recent(target.newUserWithinDays, profile.createdAt);
}

async function linkedMedia(tx: FirebaseFirestore.Transaction, avatar: FirebaseFirestore.DocumentReference,
    type: unknown, id: string, exact: boolean) {
  const types = (Object.keys(mediaFolders) as MediaType[]).filter(t => type == null || t === type);
  const groups = await Promise.all(types.map(async type => {
    const docs = await mediaCandidates(tx, avatar, type, id, exact);
    return docs.map(doc => ({doc, type}));
  }));
  const matches = groups.flat();
  return matches.length === 1 ? matches[0] : null;
}

async function readDocuments(tx: FirebaseFirestore.Transaction, refs: Map<string, FirebaseFirestore.DocumentReference>) {
  const pending = [...refs.values()];
  const documents: FirebaseFirestore.DocumentSnapshot[] = [];
  for (let start = 0; start < pending.length; start += 100) {
    documents.push(...await tx.getAll(...pending.slice(start, start + 100)));
  }
  return documents;
}

function mediaLink(item: FirebaseFirestore.DocumentData, asset?: FirebaseFirestore.DocumentData) {
  const types = [item.type, item.mediaType, asset?.type, asset?.mediaType].filter(t => t != null);
  const type = types[0];
  if (types.some(t => t !== type)) return null;
  const documentId = asset?.mediaDocumentId ?? item.mediaDocumentId;
  const id = documentId ?? asset?.mediaId ?? item.mediaId ?? item.assetId;
  if (!validKey(id)) return null;
  const exact = documentId != null;
  return {type, id, exact, key: JSON.stringify([type, id, exact])};
}

export function sellerReadyForSales(profile: FirebaseFirestore.DocumentData | undefined) {
  if (!hasSellerFeeConsent(profile)) return false;
  if (profile?.sellerDeclaration?.version!=='seller-professional-v1' || !profile.payoutsEnabled || profile.sellerDisconnecting || !profile.stripeConnectAccountId) return false;
  return publicSeller(profile.sellerDisclosure)?.kind==='trader';
}

export function requireReadySeller(profile: FirebaseFirestore.DocumentData | undefined, offer:{saleRights:boolean}) {
  if(!offer.saleRights)throw new https.HttpsError('failed-precondition','Die Verkaufsrechte für diese Datei müssen bestätigt werden.');
  if (!sellerReadyForSales(profile)) {
    throw new https.HttpsError('failed-precondition', 'Der Anbieter muss zuerst sein Auszahlungskonto und seine Verkäuferdaten vervollständigen.');
  }
}

type TimelineCursor = {order:number; playlistId:string; itemId:string};
type TimelinePage = {after?:TimelineCursor; next?:TimelineCursor};
const pageSize = 8;
const listConcurrency = 8;

async function timelineRows(tx: FirebaseFirestore.Transaction, query: FirebaseFirestore.Query) {
  const rows: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  const batchSize = 100;
  for (;;) {
    const batch = await tx.get(query.limit(batchSize));
    rows.push(...batch.docs);
    if (batch.size < batchSize) return rows;
    query = query.startAfter(batch.docs[batch.size - 1]);
  }
}
const compareId = (a:string, b:string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

// Resolve the cursor's playlist from the same snapshot as the items. Keep
// targeting data off the public cursor, including for older callers.
function timelineOrder(lists: FirebaseFirestore.DocumentSnapshot[]) {
  const priorities = new Map(lists.map(list => {
    const raw = list.get('priority');
    const value = typeof raw === 'string' && /^[+-]?\d+$/.test(raw.trim()) ? Number(raw) : raw;
    return [list.id, Number.isFinite(value) ? Math.trunc(value) : 0];
  }));
  const compareLists = (a: string, b: string) =>
    (priorities.get(b) ?? 0) - (priorities.get(a) ?? 0) || compareId(a, b);
  const compareItems = (a: TimelineCursor, b: TimelineCursor) =>
    a.order - b.order || compareLists(a.playlistId, b.playlistId) || compareId(a.itemId, b.itemId);
  return {compareLists, compareItems};
}

async function firstOccurrences(tx:FirebaseFirestore.Transaction, lists:FirebaseFirestore.DocumentSnapshot[], page:TimelinePage,
    order: ReturnType<typeof timelineOrder>) {
  const after = page.after;
  async function candidates(list:FirebaseFirestore.DocumentSnapshot) {
    let query = list.ref.collection('timelineItems').orderBy('order').orderBy(admin.firestore.FieldPath.documentId());
    if (after) {
      const side = order.compareLists(list.id, after.playlistId);
      if (side === 0) query = query.startAfter(after.order, after.itemId);
      else if (side < 0) query = query.startAfter(after.order);
      else query = query.startAt(after.order);
    }
    return (await tx.get(query.limit(pageSize + 1))).docs.map(doc => ({
      doc, cursor:{order:doc.get('order'), playlistId:list.id, itemId:doc.id},
    }));
  }
  const ordered: Awaited<ReturnType<typeof candidates>> = [];
  for (let i=0; i<lists.length; i+=listConcurrency) {
    const groups = await Promise.all(lists.slice(i,i+listConcurrency).map(candidates));
    ordered.push(...groups.flat());
    ordered.sort((a,b) => order.compareItems(a.cursor, b.cursor));
    // Keep one extra occurrence across all batches to detect the next page.
    ordered.splice(pageSize+1);
  }
  if (ordered.length > pageSize) page.next = ordered[pageSize - 1].cursor;
  const byList = new Map<string, FirebaseFirestore.DocumentSnapshot[]>();
  for (const {doc,cursor} of ordered.slice(0,pageSize)) {
    const docs = byList.get(cursor.playlistId) ?? [];
    docs.push(doc);
    byList.set(cursor.playlistId, docs);
  }
  return byList;
}

/** Only currently published occurrences can expose an offer to a buyer. */
export async function publishedItems(tx: FirebaseFirestore.Transaction, uid: string | null, avatar: FirebaseFirestore.DocumentSnapshot,
    input: any, wanted?: {documentId: string; mediaType: string}, page?:TimelinePage, use?:'reserved') {
  const owner = !!uid && avatar.exists && avatar.get('userId') === uid;
  const access = await assertAvatarViewer(tx, avatar, uid);
  const named=owner || avatar.get('isPublic') !== true ? avatar.data() : projectPublicAvatar(avatar.id,avatar.data());
  const avatarName = access === 'passwordless' ? guestGalleryName(avatar) : named?.nickname || named?.firstName || 'Avatar';
  const offset = input.utcOffsetMinutes ?? 0;
  if (!Number.isInteger(offset) || Math.abs(offset) > 14 * 60) throw new https.HttpsError('invalid-argument', 'Invalid timezone offset');
  const specified = input.playlistId != null || input.itemId != null;
  if (specified && (!validKey(input.playlistId) || !validKey(input.itemId))) throw new https.HttpsError('invalid-argument', 'Invalid publication reference');
  const users = avatar.ref.firestore.collection('users');
  const buyer = uid ? users.doc(uid) : null;
  const collection = avatar.ref.collection('playlists');
  const [buyerDoc, lists] = await Promise.all([
    buyer ? tx.get(buyer) : null,
    specified ? tx.get(collection.doc(input.playlistId)).then(p => [p]) :
      timelineRows(tx,collection.orderBy(admin.firestore.FieldPath.documentId()).select(
        'priority','timelineEnabled','weeklySchedules','specialSchedules','scheduleMode','targeting','timelineLoop','timelineShowAsDuration')),
  ]);
  const profile = buyerDoc?.data() ?? {};
  const now = Date.now();
  const day = new Date(now + offset * 60000).getUTCDay() || 7;
  const eligible = lists.filter(playlist => {
    const p = playlist.data();
    if (!p || p.timelineEnabled === false) return false;
    return owner ? Array.isArray(p.weeklySchedules) && p.weeklySchedules.some((e: any) => Number(e?.weekday) === day)
      : timelineScheduleActive(p, profile, offset, now);
  });
  if (!eligible.length) return [];
  const order = timelineOrder(lists);
  const window = page ? await firstOccurrences(tx, eligible, page, order) : null;
  if (window?.size === 0) return [];
  const historical = new Map<string, FirebaseFirestore.DocumentData[]>();
  const orderAccess = new Map<string, FirebaseFirestore.DocumentSnapshot>();
  const addedReceipts:FirebaseFirestore.DocumentData[]=[];
  function remember(row: FirebaseFirestore.DocumentData, fallbackId?: string) {
    const id = row.mediaId || fallbackId;
    if (!id) return;
    const key = JSON.stringify([row.type ?? row.mediaType ?? '', id]);
    const records = historical.get(key) ?? [];
    records.push(row);
    addedReceipts.push(row);
    historical.set(key, records);
  }
  const sellerId = avatar.get('userId');
  const seller = !wanted && validKey(sellerId) && sellerId !== uid ? tx.get(users.doc(sellerId)) : buyerDoc;
  const history = !wanted && !page && buyer ? ['purchased_media', 'moments'].map(async table => {
    const records = await timelineRows(tx,buyer.collection(table).where('avatarId', '==', avatar.id));
    for (const doc of records) remember({...doc.data(), ...(table==='moments'&&{momentId:doc.id}), recordedAt:doc.createTime,recordId:doc.id}, table === 'purchased_media' ? doc.id : undefined);
  }) : [];
  const sellerTerms = Promise.resolve(seller).then(doc => {
    const data = !wanted && validKey(sellerId) ? doc?.data() : undefined;
    const sellerDisclosure = publicSeller(data?.sellerDisclosure);
    return {sellerDisclosure, sellerReady: !!sellerDisclosure && sellerReadyForSales(data),
      directReady:isDirectChargeProfile(data) && data?.stripeConnectStatus==='active'};
  });
  const details = Promise.all([sellerTerms, ...history] as const);
  const result: any[] = [];
  const sources = new Map<string, Awaited<ReturnType<typeof linkedMedia>>>();
  const deadlines = new Map<string, Promise<number>>();
  const aliases = new Map<string, FirebaseFirestore.DocumentSnapshot[]>();
  const confirmationLists: FirebaseFirestore.DocumentReference[] = [];
  async function readConfirmations() {
    while (confirmationLists.length) {
      const confirmed = await Promise.all(confirmationLists.splice(0,listConcurrency).map(ref =>
        timelineRows(tx,ref.collection('confirmedItems').where('userId', '==', uid))));
      for (const docs of confirmed) {
        docs.forEach(doc => remember({...doc.data(), recordedAt:doc.createTime}));
      }
    }
  }
  for (const playlist of eligible) {
    if (!wanted && buyer) confirmationLists.push(playlist.ref);
    const pageItems = window?.get(playlist.id);
    if (window && !pageItems) continue;
    const p = playlist.data()!;
    const occurrences = playlist.ref.collection('timelineItems');
    const [[{sellerDisclosure, sellerReady,directReady}], , items] = await Promise.all([details,
      readConfirmations(),
      pageItems ?? (specified ? tx.get(occurrences.doc(input.itemId)).then(doc => [doc]) : timelineRows(tx,occurrences.orderBy('order'))),
    ]);
    const assetRefs = new Map<string, FirebaseFirestore.DocumentReference>();
    for (const snap of items) {
      const item = snap.data();
      if (!item || item.activity === false || !validKey(item.assetId)) continue;
      assetRefs.set(item.assetId, playlist.ref.collection('timelineAssets').doc(item.assetId));
    }
    const assets = new Map((wanted ? [] : await readDocuments(tx, assetRefs)).map(doc => [doc.id, doc.data()]));
    const mediaRefs = new Map<string, FirebaseFirestore.DocumentReference>();
    const links = new Map<string, ReturnType<typeof mediaLink>>();
    if (!wanted) for (const snap of items) {
      const item = snap.data();
      if (!item || item.activity === false || !assetRefs.has(item.assetId)) continue;
      const asset = assets.get(item.assetId);
      const link = asset || owner ? mediaLink(item, asset) : null;
      links.set(snap.id, link);
      if (link?.exact && Object.prototype.hasOwnProperty.call(mediaFolders, link.type) && !sources.has(link.key)) {
        mediaRefs.set(link.key, avatar.ref.collection(mediaFolders[link.type as MediaType]).doc(link.id));
      }
    }
    const direct = new Map((await readDocuments(tx, mediaRefs)).map(doc => [doc.ref.path, doc]));
    async function resolve(link:NonNullable<ReturnType<typeof mediaLink>>) {
      if (!sources.has(link.key)) {
        const ref = mediaRefs.get(link.key);
        const doc = ref && direct.get(ref.path);
        const found = doc ? (doc.exists ? {doc, type:link.type as MediaType} : null)
          : await linkedMedia(tx, avatar.ref, link.type, link.id, link.exact);
        sources.set(link.key, found);
      }
      const found=sources.get(link.key);
      if (!found || (wanted && (found.type !== wanted.mediaType || found.doc.id !== wanted.documentId))) return null;
      // Only a server-side reservation may bypass the storage check on a sale.
      if ((wanted ? use === 'reserved' : owner) || found.doc.get('storageTier') !== 'premium') return found;
      const account=found.doc.get('storageTierOwner');
      if (!deadlines.has(account)) deadlines.set(account,premiumDeadline(found.doc,tx));
      return await deadlines.get(account)! > Date.now() ? found : null;
    }
    if (page && buyer) {
      const unique = new Map([...links.values()].filter(link => !!link).map(link => [link!.key, link!]));
      const found = await Promise.all([...unique.values()].map(resolve));
      const ids = [...new Set(found.flatMap(media => media ? [media.doc.get('id') || media.doc.id] : []))];
      if (ids.length) {
        const owned = buyer.collection('purchased_media');
        const oldIds = ids.filter(validKey);
        const receipts = await Promise.all([
          tx.get(owned.where('mediaId','in',ids)),
          tx.get(buyer.collection('moments').where('mediaId','in',ids)),
          oldIds.length ? tx.get(owned.where(admin.firestore.FieldPath.documentId(),'in',oldIds)) : null,
        ]);
        const seen = new Set<string>();
        for (const q of receipts) for (const doc of q?.docs ?? []) {
          if (doc.get('avatarId') !== avatar.id || seen.has(doc.ref.path)) continue;
          seen.add(doc.ref.path);
          remember({...doc.data(), ...(doc.ref.parent.id==='moments'&&{momentId:doc.id}), recordedAt:doc.createTime,recordId:doc.id}, doc.ref.parent.id === 'purchased_media' ? doc.id : undefined);
        }
      }
    }
    if(uid&&addedReceipts.length)await readPurchaseAccess(tx,addedReceipts.splice(0),orderAccess,uid);
    for (const snap of items) {
      const item = snap.data();
      if (!item || item.activity === false || !assetRefs.has(item.assetId)) continue;
      let link = links.get(snap.id);
      if (wanted) {
        if (!assets.has(item.assetId)) assets.set(item.assetId, (await tx.get(assetRefs.get(item.assetId)!)).data());
        const asset = assets.get(item.assetId);
        link = asset || owner ? mediaLink(item, asset) : null;
      }
      if (!link) continue;
      const found = await resolve(link);
      if (!found) continue;
      if (wanted) return [true];
      const m = found.doc.data()!;
      const logical = m.id || found.doc.id;
      const receipts = [...(historical.get(JSON.stringify([found.type, logical])) ?? []),
        ...(historical.get(JSON.stringify(['', logical])) ?? [])];
      let purchased = false;
      for (const receipt of receipts) {
        if(await revokedPurchase(tx,receipt,receipt.recordId,orderAccess))continue;
        const known = historicalMatch(receipt, found.doc.id, found.doc.createTime?.toMillis(),
          [m.url, ...(m.downloadRotation?.current===m.url ? [m.downloadRotation?.original] : []),
            m.trimOriginalUrl, m.trimSourceUrl, m.cropOriginalUrl, m.cropSourceUrl], found.doc.createTime);
        if (known === true) { purchased = true; break; }
        if (known === false) continue;
        const source = receipt.mediaUrl || receipt.originalUrl;
        if (source && receipt.purchasedAt == null && receipt.acquiredAt == null) continue;
        const key = JSON.stringify([found.type, logical]);
        if (!aliases.has(key)) aliases.set(key, await mediaCandidates(tx, avatar.ref, found.type, logical, false));
        if (!source || !aliases.get(key)!.some(doc => doc.id !== found.doc.id && doc.get('url') === source)) {
          purchased = true; break;
        }
      }
      if (purchased) continue;
      let price;
      try { price = mediaPrice(m, avatar.data()?.globalPricing?.[found.type]); }
      catch (error) {
        if (error instanceof https.HttpsError && error.code === 'failed-precondition') continue;
        throw error;
      }
      const bundleOnly=isBundleOnly(m);
      let rights = {musicTdmReserved:false, licensedDownload:false};
      let previewOnly = false;
      let metadataOnly = false;
      if (!owner) {
        if (typeof m.url !== 'string' || !m.url) continue;
        const offer = storedMediaOffer(avatar, found.doc, found.type, price);
        const publicRights = await publicMusicOffer(tx, offer, bundleOnly);
        if (publicRights) {
          rights = publicRights;
        } else {
          const sample = hasTimelineAudioSource(offer) ||
            (found.type !== 'document' && !!admin.app().options.storageBucket && !!sourcePath(offer, offer.mediaUrl) &&
             (m.musicRights == null || !!offer.musicRights) && await permitsMusicSample(offer));
          if (!sample && !page) continue;
          metadataOnly = !sample;
          previewOnly = true;
        }
      }
      const restricted = !owner && (price.cents > 0 || bundleOnly || previewOnly);
      const thumb = metadataOnly ? null : restricted ? separatePreviewUrl(m.thumbUrl, m.url) : m.thumbUrl ?? null;
      const covers = metadataOnly ? [] : timelineCoverImages(m.coverImages, m.url, restricted);
      const url = !restricted ? m.url : found.type === 'image' ? thumb : '';
      result.push({playlistId: playlist.id, itemId: snap.id, order: item.order ?? 0,
        avatarName,sellerKey:mediaKey(['storefront',sellerId]),...(rights.licensedDownload&&{licensedDownload:true}),...(rights.musicTdmReserved&&{musicTdmReserved:true}),
        ...(metadataOnly && {metadataOnly:true}),
        ...(bundleOnly&&{bundleOnly}),...(previewOnly&&{previewOnly}),sellerReady:!previewOnly && !bundleOnly && (!price.cents || (sellerReady && hasSaleRights(m,sellerId))),
        cardSellerReady:!previewOnly && !bundleOnly && sellerReady && directReady && hasSaleRights(m,sellerId),...(price.cents>0 && sellerDisclosure && {sellerDisclosure}),
        minDropdown: (typeof item.delaySec === 'number' && item.delaySec > 0
          ? Math.max(1, Math.round(item.delaySec / 60)) : item.minDropdown ?? item.minutes ?? 1), timelineLoop: p.timelineLoop !== false,
        timelineShowAsDuration: p.timelineShowAsDuration === true, documentId: found.doc.id,
        media: {id: m.id || found.doc.id, avatarId: avatar.id, type: found.type,
          ...releaseDetails(m),...(bundleOnly&&{bundleOnly}),...(rights.musicTdmReserved&&{musicTdmReserved:true}),
          url: url || '', thumbUrl: thumb, originalFileName: m.originalFileName ?? null,
          aspectRatio: m.aspectRatio ?? null, durationMs: m.durationMs ?? null,
          coverImages: covers, price: price.price, currency: price.currency, creditPriceEurCents:rights.licensedDownload?null:price.credits,
          isFree: price.cents === 0}});
    }
  }
  return result.sort(order.compareItems);
}

export const getMediaTimelineOffers = https.onCall(async (data, context) => {
  if (!validKey(data?.avatarId)) throw new https.HttpsError('invalid-argument', 'Invalid avatar');
  const uid = data.embed===true || context.auth?.token?.firebase?.sign_in_provider === 'anonymous' ? null : context.auth?.uid ?? null;
  const db = admin.firestore();
  const after = data.after;
  if (data.paged === true && (data.playlistId != null || data.itemId != null ||
      (after != null && (!Number.isFinite(after.order) || !validKey(after.playlistId) || !validKey(after.itemId))))) {
    throw new https.HttpsError('invalid-argument', 'Invalid timeline page');
  }
  const {items,next,publicOwner,deadline} = await db.runTransaction(async tx => {
    const avatar = await tx.get(db.collection('avatars').doc(data.avatarId));
    const deadline = data.embed===true ? await privateChatDeadline(avatar,tx) : undefined;
    if (deadline!==undefined && deadline<=Date.now()) {
      throw new https.HttpsError('permission-denied','Avatar unavailable.');
    }
    const page:TimelinePage | undefined = data.paged === true ? {after} : undefined;
    const items = await publishedItems(tx, uid, avatar, data, undefined, page);
    const publicOwner = isLiveAvatar(avatar) && avatar.get('userId')!==uid ? avatar.get('userId') : null;
    return {items,next:page?.next ?? null,publicOwner,deadline};
  }, {readOnly: true});
  // Only rewrite the final visitor response, never the canonical offer used for
  // eligibility, receipts or fulfillment. Restricted rows have no public source.
  if (publicOwner) {
    const rows = items.filter(({media})=>media.isFree && !media.bundleOnly && media.url &&
      (media.type==='audio' || media.type==='video'));
    const config = rows.length && await deliverySettings();
    if (config) for (const {media} of rows) {
      media.url = publicMediaUrl(config,data.avatarId,publicOwner,media.type,media.url,deadline);
    }
  }
  return data.paged === true ? {items,next} : items;
});
