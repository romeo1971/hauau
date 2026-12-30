import * as admin from 'firebase-admin';
import { https } from 'firebase-functions/v1';
import { createHash } from 'crypto';
import {currentMusicRights} from './musicRightsDeclaration';
import {revokedPurchase} from './mediaBuyerAccess';
import {galleryMediaUsable} from './galleryStorageTier';

export const mediaFolders = {image: 'images', video: 'videos', audio: 'audios', document: 'documents'} as const;
export type MediaType = keyof typeof mediaFolders;

export function releaseDetails(media: FirebaseFirestore.DocumentData) {
  const date = media.releaseDate;
  const validDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  return {
    ...(validDate && {releaseDate: date as string}),
    ...(media.explicitContent === true && {explicitContent: true}),
  };
}

export function hasSaleRights(media:FirebaseFirestore.DocumentData, owner:unknown){
  return media.rightsMode==='paid' && !!media.rightsReceipt && media.rightsUid===owner &&
    !!media.rightsAt && media.saleSuspended!==true;
}

export function isBundleOnly(media:FirebaseFirestore.DocumentData){
  return Array.isArray(media.bundleOnlyIds) && media.bundleOnlyIds.length>0;
}

export function requireSingleOffer(offer:{bundleOnly?:boolean}){
  if(offer.bundleOnly)throw new https.HttpsError('failed-precondition','Dieses Medium ist nur im Bundle erhältlich.');
}

type CurrencyUse='offer'|'historical';
export function currentMediaCurrency(currency:unknown){return currency==='eur'||currency==='usd';}
export function mediaCurrency(value: unknown, use:CurrencyUse='offer'): string {
  switch (String(value ?? '').trim().toUpperCase()) {
    case '': case '€': case 'EUR': return 'eur';
    case '$': case 'US$': case 'USD': return 'usd';
    case '£': case 'GBP': if(use==='historical')return 'gbp';break;
    case '¥': case 'JPY': if(use==='historical')return 'jpy';break;
    case 'CHF': if(use==='historical')return 'chf';break;
    default: if(use==='historical'&&typeof value==='string'&&/^[a-z]{3}$/i.test(value.trim()))return value.trim().toLowerCase();
  }
  throw new https.HttpsError('failed-precondition','Medienangebote sind nur in EUR oder USD verfügbar.',{reason:'unsupported_media_currency'});
}

function configuredCredits(media: FirebaseFirestore.DocumentData): number | null {
  const value=media.creditPriceEurCents;
  return Number.isSafeInteger(value)&&value>0?value:null;
}

export function mediaPrice(media: FirebaseFirestore.DocumentData, standard?: FirebaseFirestore.DocumentData,use:CurrencyUse='offer') {
  const global = standard?.enabled === true && (media.useGlobalPrice === true || media.price == null);
  const price = media.isFree === true ? 0 : (global ? standard?.price : media.price) ?? 0;
  if (typeof price !== 'number' || !Number.isFinite(price) || price < 0 || !Number.isSafeInteger(Math.round(price * 100))) {
    throw new https.HttpsError('failed-precondition', 'Invalid stored media price');
  }
  const cents = Math.round(price * 100);
  if (price > 0 && cents === 0) throw new https.HttpsError('failed-precondition', 'Invalid sub-cent price');
  const currency = mediaCurrency(media.isFree === true ? media.currency ?? standard?.currency :
    global ? standard?.currency : media.price == null ? standard?.currency ?? media.currency : media.currency,use);
  // Hauau credits are denominated in EUR cents. A foreign cash price is independent.
  const credits = !currentMediaCurrency(currency) ? null : cents === 0 ? 0 : configuredCredits(media) ?? (currency === 'eur' ? cents : null);
  return {price: cents / 100, cents, currency, credits};
}

export function validMediaId(input: unknown): input is string {
  return typeof input === 'string' && input.length > 0 && !input.includes('/') &&
    input !== '.' && input !== '..' && Buffer.byteLength(input) <= 1500;
}

export function mediaKey(parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

// Existing rights, bundles and campaign versions include the first URL. A
// server-only token replacement is not an edit of the underlying material.
export function identityUrl(row:FirebaseFirestore.DocumentData) {
  const link=row.downloadRotation;
  return typeof row.url==='string' && link?.current===row.url && typeof link.original==='string' && link.original &&
    link.original.split('?')[0]===row.url.split('?')[0] ? link.original : row.url;
}

export function sourceVersion(o:{key:string;sellerId:string;mediaUrl:string;sourceIdentityUrl?:string;sourceCreatedAt:FirebaseFirestore.Timestamp}){
  return mediaKey([o.key,o.sellerId,o.sourceIdentityUrl ?? o.mediaUrl,o.sourceCreatedAt.seconds.toString(),o.sourceCreatedAt.nanoseconds.toString()]);
}

export function campaignSampleVersion(path:string,generation:string,version:string){
  return mediaKey(['campaign-audio-20-v1',path,generation,version]);
}

export function offerPreviewVersion(path: string, generation: string | number, created: number, type?: MediaType) {
  return mediaKey([type === 'video' ? 'fragmented-video-v2' : 'v1', path, String(generation), String(created)]);
}

export function offerPreviewPath(avatarId: string, type: string, documentId: string, variant: 'preview' | 'admin-image' | 'admin-display-image' | 'campaign-audio' = 'preview') {
  return 'mediaOfferPreviews/' + mediaKey([avatarId, type, documentId]) + '/' + variant;
}

// Firestore's emulator marks some expired concurrent transactions as "invalid or closed".
// The SDK automatically retries the production spelling of the same condition.
export async function runMediaTransaction<T>(db: FirebaseFirestore.Firestore,
    update: (tx: FirebaseFirestore.Transaction) => Promise<T>): Promise<T> {
  try {
    return await db.runTransaction(update);
  } catch (error) {
    const failure = error as {code?: number; details?: string};
    if (failure.code !== 3 || failure.details !== 'Transaction is invalid or closed.') throw error;
    return db.runTransaction(update);
  }
}

export async function mediaCandidates(tx: FirebaseFirestore.Transaction, avatar: FirebaseFirestore.DocumentReference,
    type: MediaType, key: string, exact: boolean) {
  const collection = avatar.collection(mediaFolders[type]);
  const direct = await tx.get(collection.doc(key));
  const rows = direct.exists ? [direct] : [];
  if (!exact) {
    const aliases = await tx.get(collection.where('id', '==', key).limit(2));
    rows.push(...aliases.docs.filter(doc => doc.id !== key));
  }
  return rows;
}

// Direct checkout must recover an existing receipt or reservation before
// requiring a new sale. Keep the source snapshot out of the stored offer.
export async function readMediaSource(tx: FirebaseFirestore.Transaction, input: any,use:CurrencyUse='historical') {
  const {avatarId, mediaId, documentId} = input;
  const mediaType = input.mediaType as MediaType;
  if (!validMediaId(avatarId) || !validMediaId(mediaId) || (documentId != null && !validMediaId(documentId)) ||
      !Object.prototype.hasOwnProperty.call(mediaFolders, mediaType)) {
    throw new https.HttpsError('invalid-argument', 'Invalid media reference');
  }
  const avatarRef = admin.firestore().collection('avatars').doc(avatarId);
  const [avatar, matches] = await Promise.all([tx.get(avatarRef), mediaCandidates(tx, avatarRef, mediaType, documentId ?? mediaId, documentId != null)]);
  if (matches.length > 1) throw new https.HttpsError('failed-precondition', 'Ambiguous media reference');
  const snap = matches[0];
  if (!snap || (documentId && (snap.get('id') || snap.id) !== mediaId) || !avatar.exists) {
    throw new https.HttpsError('not-found', 'Media not found');
  }
  const offer=storedMediaOffer(avatar,snap,mediaType,mediaPrice(snap.data()!,avatar.get('globalPricing')?.[mediaType],use));
  return {offer,medium:snap};
}

export async function requireGalleryMedia(tx: FirebaseFirestore.Transaction,medium:FirebaseFirestore.DocumentSnapshot) {
  if(!await galleryMediaUsable(medium,tx))
    throw new https.HttpsError('failed-precondition','Media is not available',{reason:'gallery_media_unavailable'});
}

export async function readMediaOffer(tx: FirebaseFirestore.Transaction, input: any,use:CurrencyUse|'published'|'reserved'='offer') {
  const {offer,medium}=await readMediaSource(tx,input,use==='published'||use==='historical'?'historical':'offer');
  if(use==='offer'||use==='published')await requireGalleryMedia(tx,medium);
  return offer;
}

export function storedMediaOffer(avatar:FirebaseFirestore.DocumentSnapshot,snap:FirebaseFirestore.DocumentSnapshot,mediaType:MediaType,quoted?:ReturnType<typeof mediaPrice>){
  const avatarId=avatar.id;
  const sellerId = avatar.get('userId');
  const media = snap.data()!;
  if (!validMediaId(sellerId) || typeof media.url !== 'string' || !media.url) {
    throw new https.HttpsError('failed-precondition', 'Incomplete stored media');
  }
  const key=mediaKey([avatarId,mediaType,snap.id]);
  const original=identityUrl(media);
  const version=sourceVersion({key,sellerId,mediaUrl:original,sourceCreatedAt:snap.createTime!});
  const musicRights=currentMusicRights(media.musicRights,sellerId,version,mediaType,media.storagePath || original);
  return {
    ...(quoted??mediaPrice(media, avatar.data()?.globalPricing?.[mediaType])),
    ...releaseDetails(media),
    ...(musicRights && {musicRights}),
    durationMs: typeof media.durationMs === 'number' && media.durationMs > 0 ? media.durationMs : null,
    saleRights:hasSaleRights(media,sellerId),
    releaseRights:['free','paid'].includes(media.rightsMode)&&media.rightsUid===sellerId&&!!media.rightsReceipt&&!!media.rightsAt&&media.saleSuspended!==true,
    ...(isBundleOnly(media)&&{bundleOnly:true}),
    avatar,
    avatarId, mediaId: media.id || snap.id, documentId: snap.id, mediaType, sellerId, mediaUrl: media.url as string,
    mediaName: String(media.originalFileName || 'Media'),
    tags: Array.isArray(media.tags) ? media.tags : [],
    thumbUrl: typeof media.thumbUrl === 'string' ? media.thumbUrl : null,
    ...(original!==media.url && {sourceIdentityUrl:original as string}),
    historicalUrls: [original!==media.url && original,media.trimOriginalUrl, media.trimSourceUrl, media.cropOriginalUrl, media.cropSourceUrl].filter((url): url is string => typeof url === 'string' && !!url),
    key, sourceCreated: snap.createTime!.toMillis(), sourceCreatedAt:snap.createTime!,
  };
}

export type MediaOffer = Awaited<ReturnType<typeof readMediaOffer>>;


// An older purchase can predate a new document which reuses its logical ID.
export function historicalMatch(row: FirebaseFirestore.DocumentData, documentId: string, created: number | undefined,
    urls: string[], createdAt?: FirebaseFirestore.Timestamp): boolean | undefined {
  if (row.documentId && row.documentId !== documentId) return false;
  const priorAt = row.sourceCreatedAt ?? row.delivery?.sourceCreatedAt;
  if (priorAt && createdAt) return createdAt.isEqual(priorAt);
  const priorCreated = row.sourceCreated ?? row.delivery?.sourceCreated;
  if (typeof priorCreated === 'number' && created != null && priorCreated !== created) return false;
  const time = row.purchasedAt ?? row.acquiredAt ?? row.recordedAt;
  const purchased = typeof time === 'number' ? time : time?.toMillis?.();
  if (createdAt && typeof time?.seconds === 'number' &&
      (time.seconds < createdAt.seconds || (time.seconds === createdAt.seconds && time.nanoseconds < createdAt.nanoseconds))) return false;
  if (created != null && purchased != null && purchased < created) return false;
  if (typeof priorCreated === 'number' && priorCreated === created) return true;
  const source = row.mediaUrl || row.originalUrl || row.delivery?.mediaUrl;
  if (row.documentId) return true;
  if (source && urls.includes(source)) return true;
  return undefined;
}

export async function scopedReceipt(tx: FirebaseFirestore.Transaction, purchases: FirebaseFirestore.CollectionReference,
    key: string, documentId: string, created: number | undefined, urls: string[], createdAt?: FirebaseFirestore.Timestamp) {
  let primary = await tx.get(purchases.doc('media_' + key));
  // Keep the earlier receipt and its durable Moment. A recreated document can be purchased independently.
  if(primary.exists&&created!=null&&historicalMatch({...primary.data(),recordedAt:primary.createTime},documentId,created,urls,createdAt)===false){
    const incarnation = createdAt ? [String(createdAt.seconds), String(createdAt.nanoseconds)] : [String(created)];
    primary=await tx.get(purchases.doc('media_' + mediaKey([key, ...incarnation])));
  }
  if(!primary.exists||!await revokedPurchase(tx,primary.data()!,primary.id,undefined,purchases.parent?.id))return primary;
  // A refunded canonical receipt must not hide a second, still-owned copy.
  const copies=await tx.get(purchases.where('avatarId','==',primary.get('avatarId'))
    .where('documentId','==',documentId).where('type','==',primary.get('type')));
  for(const copy of copies.docs){
    if(copy.id===primary.id||historicalMatch({...copy.data(),recordedAt:copy.createTime},documentId,created,urls,createdAt)===false)continue;
    if(!await revokedPurchase(tx,copy.data(),copy.id,undefined,purchases.parent?.id))return copy;
  }
  // Deterministic new slot, preserving each historical receipt and copy.
  return tx.get(purchases.doc('media_'+mediaKey(['repurchase',primary.id,...copies.docs.map(doc=>doc.id).sort()])));
}

export async function legacyOwnership(tx: FirebaseFirestore.Transaction,
    receipt: FirebaseFirestore.DocumentSnapshot, offer: MediaOffer, allowEditedOffer = false) {
  const row = receipt.data();
  if (!row || row.avatarId !== offer.avatarId || row.type !== offer.mediaType ||
      await revokedPurchase(tx,row,receipt.id,undefined,receipt.ref.parent.parent?.id)) return false;
  const identity = historicalMatch({...row, recordedAt:receipt.createTime}, offer.documentId, offer.sourceCreated,
    [offer.mediaUrl, ...(offer.historicalUrls || [])], offer.sourceCreatedAt);
  if (identity !== undefined) return identity;
  const source = row.mediaUrl || row.originalUrl;
  if (source && (!allowEditedOffer || row.purchasedAt == null)) return false;
  const matches = await mediaCandidates(tx, offer.avatar.ref, offer.mediaType, offer.mediaId, false);
  if (matches.length !== 1) {
    if (source && matches.some(doc => doc.get('url') === source)) return false;
    throw new https.HttpsError('failed-precondition', 'Ambiguous historical purchase');
  }
  return matches[0].id === offer.documentId;
}

export function checkMediaQuote(offer: Pick<MediaOffer,'cents'|'currency'>, expectedCents: unknown, currency: unknown) {
  mediaCurrency(offer.currency);
  if (typeof expectedCents !== 'number' || !Number.isSafeInteger(expectedCents) ||
      offer.cents !== expectedCents || offer.currency !== mediaCurrency(currency)) {
    throw new https.HttpsError('failed-precondition', 'MEDIA_PRICE_CHANGED');
  }
}

export function checkedCreditPrice(offer: Pick<MediaOffer,'cents'|'credits'|'currency'>, expected: unknown): number {
  mediaCurrency(offer.currency);
  if (offer.credits === null) {
    throw new https.HttpsError('failed-precondition', 'MEDIA_CREDIT_PRICE_UNAVAILABLE');
  }
  if ((expected != null || (offer.cents > 0 && (offer.currency !== 'eur' || offer.credits !== offer.cents))) && expected !== offer.credits) {
    throw new https.HttpsError('failed-precondition', 'MEDIA_PRICE_CHANGED');
  }
  return offer.credits;
}

export function stripeUnitAmount(offer: Pick<MediaOffer,'cents'|'currency'>, minimum = 200) {
  mediaCurrency(offer.currency);
  if (offer.cents < minimum) {
    throw new https.HttpsError('failed-precondition', 'Card payment unavailable for this amount');
  }
  return offer.cents;
}
