import {publicSeller, SellerDisclosure} from './sellerDisclosure';
import {projectPublicAvatar} from './publicAvatarDirectory';
import {isLiveAvatar} from './avatarPublication';
import * as admin from 'firebase-admin';
import { https } from 'firebase-functions/v1';
import { historicalMatch, mediaCandidates, mediaFolders, mediaPrice, MediaType, validMediaId as validKey } from './mediaPricing';
import { storageObjectPath } from './mediaDeletion';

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

function epoch(value: any): number {
  if (typeof value === 'number') return value;
  if (typeof value?.toMillis === 'function') return value.toMillis();
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

function active(p: FirebaseFirestore.DocumentData, profile: FirebaseFirestore.DocumentData, offset: number, now = Date.now()) {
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
    const dob = new Date(epoch(profile.dob ?? profile.birthDate ?? profile.dateOfBirth));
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

export function sellerReadyForSales(profile: FirebaseFirestore.DocumentData | undefined) {
  if (!profile?.payoutsEnabled || profile.sellerDisconnecting || !profile.stripeConnectAccountId) return false;
  const address = profile.address ?? {};
  const fullName = [profile.firstName,profile.lastName].filter(Boolean).join(' ');
  const fields = [(profile.businessType==='company' && (profile.businessName || profile.companyName)) || fullName || profile.displayName || profile.name,
    ...['street', 'postalCode', 'city', 'country'].map(key =>
      (profile.businessType==='company' && profile['business'+key[0].toUpperCase()+key.slice(1)]) || address[key] || profile[key])];
  return fields.every(value => typeof value === 'string' && value.trim().length > 0);
}

export function requireReadySeller(profile: FirebaseFirestore.DocumentData | undefined) {
  if (!sellerReadyForSales(profile)) {
    throw new https.HttpsError('failed-precondition', 'Der Anbieter muss zuerst sein Auszahlungskonto und seine Verkäuferdaten vervollständigen.');
  }
}

/** Only exact, currently published playlist occurrences can expose an offer to a buyer. */
export async function publishedItems(tx: FirebaseFirestore.Transaction, uid: string | null, avatar: FirebaseFirestore.DocumentSnapshot,
    input: any, wanted?: {documentId: string; mediaType: string}) {
  const owner = !!uid && avatar.exists && avatar.get('userId') === uid;
  if (avatar.get('deleting') || (!owner && !isLiveAvatar(avatar))) throw new https.HttpsError('permission-denied', 'Avatar is private');
  const named=owner?avatar.data():projectPublicAvatar(avatar.id,avatar.data());
  const avatarName = named?.nickname || named?.firstName || 'Avatar';
  const offset = input.utcOffsetMinutes ?? 0;
  if (!Number.isInteger(offset) || Math.abs(offset) > 14 * 60) throw new https.HttpsError('invalid-argument', 'Invalid timezone offset');
  const specified = input.playlistId != null || input.itemId != null;
  if (specified && (!validKey(input.playlistId) || !validKey(input.itemId))) throw new https.HttpsError('invalid-argument', 'Invalid publication reference');
  const users = avatar.ref.firestore.collection('users');
  const buyer = uid ? users.doc(uid) : null;
  const profile = buyer ? (await tx.get(buyer)).data() ?? {} : {};
  let sellerReady = false;
  let sellerDisclosure:SellerDisclosure|null=null;
  if (!wanted) {
    const sellerId = avatar.get('userId');
    if (validKey(sellerId)) {
      const seller = sellerId === uid ? profile : (await tx.get(users.doc(sellerId))).data() ?? {};
      sellerDisclosure = publicSeller(seller.sellerDisclosure);
      sellerReady = sellerReadyForSales(seller) && !!sellerDisclosure;
    }
  }
  const historical = new Map<string, FirebaseFirestore.DocumentData[]>();
  function remember(row: FirebaseFirestore.DocumentData, fallbackId?: string) {
    const id = row.mediaId || fallbackId;
    if (!id) return;
    const key = JSON.stringify([row.type ?? row.mediaType ?? '', id]);
    const records = historical.get(key) ?? [];
    records.push(row);
    historical.set(key, records);
  }
  if (!wanted && buyer) {
    for (const table of ['purchased_media', 'moments']) {
      const records = await tx.get(buyer.collection(table).where('avatarId', '==', avatar.id));
      records.docs.forEach(doc => remember({...doc.data(), recordedAt:doc.createTime}, table === 'purchased_media' ? doc.id : undefined));
    }
  }
  const collection = avatar.ref.collection('playlists');
  const lists = specified ? [await tx.get(collection.doc(input.playlistId))] : (await tx.get(collection)).docs;
  const result: any[] = [];
  const assets = new Map<string, FirebaseFirestore.DocumentData | undefined>();
  const sources = new Map<string, Awaited<ReturnType<typeof linkedMedia>>>();
  const aliases = new Map<string, FirebaseFirestore.DocumentSnapshot[]>();
  for (const playlist of lists) {
    const p = playlist.data();
    if (!p || p.timelineEnabled === false) continue;
    if (owner) {
      const day = new Date(Date.now() + offset * 60000).getUTCDay() || 7;
      if (!Array.isArray(p.weeklySchedules) || !p.weeklySchedules.some((e: any) => Number(e?.weekday) === day)) continue;
    } else if (!active(p, profile, offset)) continue;
    if (!wanted && buyer) {
      const confirmed = await tx.get(playlist.ref.collection('confirmedItems').where('userId', '==', uid));
      confirmed.docs.forEach(doc => remember({...doc.data(), recordedAt:doc.createTime}));
    }
    const occurrences = playlist.ref.collection('timelineItems');
    const items = specified ? [await tx.get(occurrences.doc(input.itemId))] : (await tx.get(occurrences.orderBy('order'))).docs;
    for (const snap of items) {
      const item = snap.data();
      if (!item || item.activity === false || !validKey(item.assetId)) continue;
      const assetRef = playlist.ref.collection('timelineAssets').doc(item.assetId);
      if (!assets.has(assetRef.path)) assets.set(assetRef.path, (await tx.get(assetRef)).data());
      const asset = assets.get(assetRef.path);
      if (!asset && !owner) continue;
      const declaredTypes = [item.type, item.mediaType, asset?.type, asset?.mediaType].filter(t => t != null);
      const type = declaredTypes[0];
      if (declaredTypes.some(t => t !== type)) continue;
      const documentId = asset?.mediaDocumentId ?? item.mediaDocumentId;
      const id = documentId ?? asset?.mediaId ?? item.mediaId ?? item.assetId;
      if (!validKey(id)) continue;
      const exact = documentId != null;
      const sourceKey = JSON.stringify([type, id, exact]);
      if (!sources.has(sourceKey)) sources.set(sourceKey, await linkedMedia(tx, avatar.ref, type, id, exact));
      const found = sources.get(sourceKey);
      if (!found || (wanted && (found.type !== wanted.mediaType || found.doc.id !== wanted.documentId))) continue;
      if (wanted) return [true];
      const m = found.doc.data()!;
      const logical = m.id || found.doc.id;
      const receipts = [...(historical.get(JSON.stringify([found.type, logical])) ?? []),
        ...(historical.get(JSON.stringify(['', logical])) ?? [])];
      let purchased = false;
      for (const receipt of receipts) {
        const known = historicalMatch(receipt, found.doc.id, found.doc.createTime?.toMillis(),
          [m.url, m.trimOriginalUrl, m.trimSourceUrl, m.cropOriginalUrl, m.cropSourceUrl], found.doc.createTime);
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
      const restricted = !owner && price.cents > 0;
      const thumb = restricted ? separatePreviewUrl(m.thumbUrl, m.url) : m.thumbUrl ?? null;
      const covers = (Array.isArray(m.coverImages) ? m.coverImages : []).flatMap(c => {
        if (!c) return [];
        if (!restricted) return [c];
        const url = separatePreviewUrl(c.url, m.url), thumbUrl = separatePreviewUrl(c.thumbUrl, m.url);
        return url || thumbUrl ? [{url:url ?? thumbUrl, thumbUrl:thumbUrl ?? url, aspectRatio:c.aspectRatio ?? 1, index:c.index ?? 0}] : [];
      });
      const url = owner || !price.cents ? m.url : found.type === 'image' ? thumb : '';
      result.push({playlistId: playlist.id, itemId: snap.id, order: item.order ?? 0,
        avatarName,
        sellerReady,...(price.cents>0 && sellerDisclosure && {sellerDisclosure}),
        minDropdown: (typeof item.delaySec === 'number' && item.delaySec > 0
          ? Math.max(1, Math.round(item.delaySec / 60)) : item.minDropdown ?? item.minutes ?? 1), timelineLoop: p.timelineLoop === true,
        timelineShowAsDuration: p.timelineShowAsDuration === true, documentId: found.doc.id,
        media: {id: m.id || found.doc.id, avatarId: avatar.id, type: found.type,
          url: url || '', thumbUrl: thumb, originalFileName: m.originalFileName ?? null,
          aspectRatio: m.aspectRatio ?? null, durationMs: m.durationMs ?? null,
          coverImages: covers, price: price.price, currency: price.currency, creditPriceEurCents:price.credits,
          isFree: price.cents === 0}});
    }
  }
  return result.sort((a, b) => a.order - b.order);
}

export const getMediaTimelineOffers = https.onCall(async (data, context) => {
  if (!validKey(data?.avatarId)) throw new https.HttpsError('invalid-argument', 'Invalid avatar');
  const uid = context.auth?.token?.firebase?.sign_in_provider === 'anonymous' ? null : context.auth?.uid ?? null;
  const db = admin.firestore();
  return db.runTransaction(async tx => publishedItems(tx, uid, await tx.get(db.collection('avatars').doc(data.avatarId)), data), {readOnly: true});
});
