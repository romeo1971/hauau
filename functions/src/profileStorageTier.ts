import * as admin from 'firebase-admin';
import {mediaKey} from './mediaPricing';
import {storageObjectPath} from './mediaDeletion';
import {premiumDeadline, StorageTier} from './galleryStorageTier';

type Doc = FirebaseFirestore.DocumentSnapshot;
type Tx = FirebaseFirestore.Transaction;
type Data = FirebaseFirestore.DocumentData;

const links = (values:unknown[]) => [...new Set(values.filter((v):v is string=>typeof v==='string' && !!v))].sort();
const marked = (data:Data) => links(Array.isArray(data.storagePremiumUrls) ? data.storagePremiumUrls : []);
function profileLinks(data:Data) {
  const images=links([data.avatarImageUrl,...(Array.isArray(data.imageUrls) ? data.imageUrls : [])]);
  const videos=links([data.training?.heroVideoUrl]);
  return {images,videos,revision:mediaKey([JSON.stringify(images),...videos])};
}

// A token rotation may change the URL without changing the underlying file.
function pathOf(url:string) {
  const bucket=admin.app().options.storageBucket;
  return bucket && storageObjectPath(url,bucket) || null;
}
const identity = (url:string) => pathOf(url) ?? url;

// Applied in the same transaction that moves gallery files between tiers.
export function profileStoragePatch(avatar:Doc,changes:readonly {url:string;storageTier:StorageTier}[]) {
  const data=avatar.data()!,{images,videos}=profileLinks(data);
  const previous=marked(data), stored=new Set(previous.map(identity));
  for(const {url,storageTier} of changes) {
    if(storageTier==='premium')stored.add(identity(url));
    else stored.delete(identity(url));
  }
  const next=links([...images,...videos]).filter(url=>stored.has(identity(url)));
  return JSON.stringify(previous)===JSON.stringify(next)?undefined:{storagePremiumUrls:next};
}

// Only inspect files referenced by this profile. A fresh upload and the
// profile write commit together, before the directory trigger runs.
async function premiumLinks(avatar:Doc,profile:ReturnType<typeof profileLinks>,tx?:Tx) {
  const premium=new Set<string>();
  async function check(table:string,field:string,keys:string[]) {
    for(let i=0;i<keys.length;i+=30) {
      const query=avatar.ref.collection(table).where(field,'in',keys.slice(i,i+30)).select('url','storagePath','storageTier');
      const page=tx ? await tx.get(query) : await query.get();
      for(const row of page.docs)if(row.get('storageTier')==='premium') {
        if(row.get('url'))premium.add(identity(row.get('url')));
        if(row.get('storagePath'))premium.add(row.get('storagePath'));
      }
    }
  }
  await Promise.all((['images','videos'] as const).flatMap(table=>{
    const urls=profile[table];
    return [check(table,'url',urls),check(table,'storagePath',links(urls.map(pathOf)))];
  }));
  return links([...profile.images,...profile.videos]).filter(url=>premium.has(identity(url)));
}

export async function syncProfileStorage(before:Doc,after:Doc) {
  if(!after.exists || after.get('deleting') || !after.get('userId'))return;
  const next=profileLinks(after.data()!);
  if(next.revision===profileLinks(before.data()??{}).revision)return;
  // Delayed or repeated events must never publish an older selection.
  await after.ref.firestore.runTransaction(async tx=>{
    const current=await tx.get(after.ref);
    if(!current.exists || current.get('deleting') || !current.get('userId'))return;
    const profile=profileLinks(current.data()!);
    if(profile.revision===current.get('storageProfileRevision'))return;
    const urls=await premiumLinks(current,profile,tx);
    tx.update(current.ref,{storagePremiumUrls:urls,storageProfileRevision:profile.revision});
  });
}

/** Project only media a visitor may see. The original owner document is unchanged. */
export async function profileForViewer(avatar:Doc,tx?:Tx,knownDeadline?:number):Promise<Data> {
  const data=avatar.data()??{}, profile=profileLinks(data);
  const restricted=marked(data);
  // Legacy non-gallery photos have no tier. If the selection changed, resolve
  // its source now instead of trusting a stale marker until the trigger runs.
  if(data.storageProfileRevision!==profile.revision &&
     (data.storageProfileRevision || [...profile.images,...profile.videos].some(url=>pathOf(url)?.startsWith(avatar.ref.path+'/')))) {
    restricted.push(...await premiumLinks(avatar,profile,tx));
  }
  if(!restricted.length)return data;
  const until=knownDeadline??await premiumDeadline(avatar,tx,data.userId);
  if(until>Date.now())return data;
  const locked=new Set(restricted.map(identity));
  const allowed=(url:string)=>!locked.has(identity(url));
  const images:string[]=Array.isArray(data.imageUrls)?data.imageUrls:[];
  const cover=data.avatarImageUrl||images[0];
  // Never promote a private second photo when the published cover expires.
  const visible=images.filter(url=>typeof url==='string' && allowed(url) &&
    (url===cover || data.imageTimeline?.explorerVisible?.[url]===true));
  const hero=data.training?.heroVideoUrl;
  return {...data,avatarImageUrl:cover && allowed(cover)?cover:null,imageUrls:visible,
    ...(hero && !allowed(hero) && {training:{...data.training,heroVideoUrl:null}})};
}
