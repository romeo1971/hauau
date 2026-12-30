import {FieldValue,Filter} from 'firebase-admin/firestore';
import {releaseCheckoutFiles} from './mediaMoment';
import {mediaKey} from './mediaPricing';

const links=['url','mediaUrl','originalUrl','storedUrl','sourceIdentityUrl','historicalUrls','thumbUrl',
  'thumbnailUrl','previewUrl','signedUrl','downloadUrl','downloadPage','officialPage','previewStoragePath',
  'storagePath','downloadToken','firebaseStorageDownloadTokens','recoveryKey'];
const deliveryFields=[...links,...links.map(key=>'delivery.'+key),'delivery.tags'];
const orderCollections=['campaignMediaOrders','mediaCheckoutOrders','mediaLibraryDeliveries'];

// These files live outside users/<uid>. The stage must be private to this
// completed order. Never derive a deletion path from an uploaded URL or a
// library pointer, which can refer to an edition shared by other buyers.
async function releaseBuyerStages(db:FirebaseFirestore.Firestore,uid:string) {
  const singles=db.collection('mediaCheckoutOrders').where('userId','==',uid)
    .select('orderKey','staged','fulfilled','settlementReview');
  for await (const row of singles.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
    if(row.get('fulfilled')===true && row.get('staged')===true && !row.get('settlementReview') &&
        row.id===row.get('orderKey') && /^[a-f0-9]{64}$/.test(row.id))await releaseCheckoutFiles(row.id);
  }
  const carts=db.collection('campaignMediaOrders')
    .where(Filter.or(Filter.where('claimedBy','==',uid),Filter.where('uid','==',uid)))
    .select('claimedBy','uid','state','lines');
  for await(const row of carts.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
    const lines=row.get('lines');
    if(row.get('state')!=='paid' || !Array.isArray(lines) ||
       (row.get('uid') && row.get('uid')!==uid) || (row.get('claimedBy') && row.get('claimedBy')!==uid))continue;
    const keys=new Set<string>();
    for(const line of lines) {
      if(!line?.externalOriginal && typeof line?.key==='string' && line.key &&
         line.stage===mediaKey([row.id,line.key]))keys.add(line.stage);
    }
    for(const key of keys)await releaseCheckoutFiles(key);
  }
}

// Keep financial, licensing and download evidence. A link can point to another
// person's original or a shared edition, so never follow it into Storage.
export async function erasePrivateDeliveries(profile:FirebaseFirestore.DocumentReference) {
  const db=profile.firestore,uid=profile.id;
  const job=await db.collection('accountErasures').doc(uid).get();
  if(profile.parent.path!=='users'||job.get('erasePersonalData')!==true) {
    throw Error('Personal erasure not confirmed');
  }
  // Historical Firestore-only repairs cannot authorize Storage operations.
  if(job.get('phase')==='profile')await releaseBuyerStages(db,uid);
  async function scrub(query:FirebaseFirestore.Query,fields:string[],kind:'library'|'downloads'|'receipts'|'purchase'|'transaction') {
    const projection=kind==='library'?[...fields,'basis','musicLicense']:
      kind==='purchase'?[...fields,'stagedOrderKey','delivery.sourceGeneration']:
      kind==='transaction'?[...fields,'type','metadata']:fields;
    const rows=query.select(...projection).stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>;
    let batch=db.batch(),writes=0;
    for await(const row of rows) {
      if(kind==='downloads'||kind==='receipts') {
        // Other collections with these names include comments and music usage.
        // A download receipt may outlive either parent document.
        const path=row.ref.path.split('/');
        if(!orderCollections.includes(path[0])||path[2]!=='downloads'||path.length!==(kind==='receipts'?6:4))continue;
      }
      const version={lastUpdateTime:row.updateTime};
      if(kind==='library'&&!row.get('musicLicense')&&
        ['checkout_original','historical_copy','ghost_neutral','ghost_official'].includes(row.get('basis'))) {
        batch.delete(row.ref,version);
      } else {
        const remove=fields.filter(key=>row.get(key)!==undefined);
        // Service metadata can include arbitrary client input. The amount,
        // service and settlement references live in separate ledger fields.
        if(kind==='transaction' && row.get('type')==='service_spent' && row.get('metadata')!==undefined)remove.push('metadata');
        // A crash between a credit purchase and copy completion can leave
        // a private stage. Its server-issued UUID is unique to this receipt.
        const key=row.get('stagedOrderKey');
        if(kind==='purchase' && job.get('phase')==='profile' && row.get('delivery.sourceGeneration') &&
            typeof key==='string' && /^credit-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key)) {
          const stage=await db.collection('creditMediaStages').doc(key).get();
          if(!stage.exists || stage.get('receipt')?.isEqual?.(row.ref)) {
            await releaseCheckoutFiles(key);
            remove.push('stagedOrderKey');
            if(stage.exists)await stage.ref.delete({lastUpdateTime:stage.updateTime});
          }
        }
        if(!remove.length)continue;
        batch.update(row.ref,Object.fromEntries(remove.map(key=>[key,FieldValue.delete()])),version);
      }
      if(++writes===100) {
        await batch.commit();
        batch=db.batch();
        writes=0;
      }
    }
    if(writes)await batch.commit();
  }
  await scrub(profile.collection('purchased_media'),deliveryFields,'purchase');
  await scrub(profile.collection('transactions'),links,'transaction');
  const privateFile=[...links,'path','sourcePath','name','fileName','originalFileName','mediaName','token'];
  for(const kind of ['downloads','receipts'] as const) {
    await scrub(db.collectionGroup(kind).where('uid','==',uid),privateFile,kind);
  }
  await scrub(db.collection('mediaLibraryDeliveries').where('uid','==',uid),privateFile,'library');
}
