import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { Errors, Pinecone } from '@pinecone-database/pinecone';
import { mediaKey, validMediaId } from './mediaPricing';
import { copyPurchasedAsset, PurchasedAsset, recoverPurchasedCopy, sourcePath } from './mediaMoment';
import { assertTrainingIdle, clearTrainingContent, removeOwnedClone } from './avatarTraining';
import {retireAvatarComments} from './commentErasure';
import { revokedPurchase } from './mediaBuyerAccess';
import { libraryRef, preserveHistoricalCopies, savedLibraryOriginal } from './libraryDelivery';
import { releaseAvatarUploads, storageObjectPath } from './mediaDeletion';
import {recordedIndexes} from './memorySourceVisibility';
import {removeKnowledge} from './knowledgeIndex';
import { checkExpiredBuyerCheckouts, openBuyerCheckouts } from './mediaCheckoutReservation';
import {isPrincipalAddress} from './campaignCatalog';

// Receipts survive a seller deletion. Finish any delivery that still depends
// on this avatar's Storage prefix before releasing that prefix.
async function protectPurchases(db: FirebaseFirestore.Firestore, id: string, owner: string) {
  const bucket = admin.storage().bucket();
  const receipts = await db.collectionGroup('purchased_media').where('avatarId', '==', id).get();
  for (const row of receipts.docs) {
    const buyer = row.ref.parent.parent;
    if (!buyer || buyer.parent.path !== 'users') continue;
    const data = row.data();
    const original = data.delivery?.mediaUrl || data.mediaUrl || data.originalUrl;
    const version = data.restoredSourceGeneration ?? data.delivery?.sourceGeneration;
    const path = sourcePath({avatarId:id, sellerId:owner}, original);
    const linked = data.momentId ?? data.stripeSessionId ?? row.id;
    if (!validMediaId(linked)) throw new Error('Invalid purchased moment reference');
    if (linked.startsWith('cs_') && await db.runTransaction(
      tx=>revokedPurchase(tx,data,linked,undefined,buyer.id),{readOnly:true})) continue;
    // The immutable purchase receipt outlives self-deletion. It must not
    // cause a later seller deletion to recreate the former buyer's files.
    const erasure=db.doc('accountErasures/'+buyer.id);
    const [moment,job] = await db.getAll(buyer.collection('moments').doc(linked),erasure);
    if (job.get('erasePersonalData')===true) continue;
    const buyerCopy = async (url: unknown) => {
      const path = storageObjectPath(url, bucket.name);
      return path?.startsWith('users/' + buyer.id + '/moments/' + id + '/') &&
        (await bucket.file(path).exists())[0] ? path : null;
    };
    const existing = await buyerCopy(data.storedUrl) || await buyerCopy(moment.get('storedUrl'));
    if (existing && path) {
      const library = await savedLibraryOriginal(buyer.id, linked);
      const [copy] = await bucket.file(existing).getMetadata();
      // A historical index can describe a file selected by the buyer. It is
      // not independent evidence that the seller's original can be released.
      const indexed = library?.basis === 'checkout_original' && library.uid === buyer.id &&
        library.momentId === linked && library.path === existing && library.generation === String(copy.generation);
      const proof = indexed ? library : (await bucket.file(path).getMetadata())[0];
      if (!indexed && (version
          ? String(proof.generation) !== String(version)
          : !(Date.parse(proof.timeCreated || '') <= row.createTime.toMillis()))) {
        throw Error('Purchased source generation changed');
      }
      if (!proof.crc32c || proof.crc32c !== copy.crc32c || Number(proof.size) !== Number(copy.size) ||
          proof.md5Hash && proof.md5Hash !== copy.md5Hash) {
        if (indexed || !proof.generation || !proof.crc32c ||
            data.delivery?.sellerId && data.delivery.sellerId !== owner ||
            data.delivery?.avatarId && data.delivery.avatarId !== id) {
          throw Error('Invalid purchased copy');
        }
        const target='users/'+buyer.id+'/moments/'+id+'/verified/'+mediaKey([row.id,path,String(proof.generation)]);
        const {meta,url}=await recoverPurchasedCopy(path,target,proof,String(data.mediaName||row.id));
        const keep=await db.runTransaction(async tx=>{
          const [current,active,record,deleted]=await tx.getAll(row.ref,moment.ref,libraryRef(buyer.id,linked),erasure);
          if(deleted.get('erasePersonalData')===true)return false;
          if(!current.updateTime?.isEqual(row.updateTime))throw Error('Purchase changed during recovery');
          const related=await tx.get(db.collection('mediaLibraryDeliveries')
            .where('uid','==',buyer.id).where('receiptId','==',row.id));
          const records=new Map<string,FirebaseFirestore.DocumentSnapshot>();
          for(const entry of [...related.docs,record])if(entry.exists)records.set(entry.id,entry);
          for(const entry of records.values()){
            const key=entry.get('momentId');
            if(entry.get('uid')!==buyer.id || !validMediaId(key) || entry.id!==libraryRef(buyer.id,key).id ||
                !['checkout_original','historical_copy'].includes(entry.get('basis')) ||
                entry.get('size')!==Number(meta.size) || entry.get('crc32c')!==meta.crc32c ||
                entry.get('md5Hash') && entry.get('md5Hash')!==meta.md5Hash) {
              throw Error('Historical buyer copy mismatch');
            }
            if(entry.get('path')===existing || entry.get('path')===path) {
              tx.update(entry.ref,{path:target,generation:String(meta.generation)});
            }
          }
          tx.update(row.ref,{storedUrl:url,copyPending:false});
          if(active.get('avatarId')===id && active.get('originalUrl')===original &&
              active.get('storedUrl')===moment.get('storedUrl'))tx.update(moment.ref,{storedUrl:url,copyPending:false});
          return true;
        });
        if(!keep) await bucket.file(target,{generation:meta.generation}).delete({ignoreNotFound:true});
        continue;
      }
      if (version) {
        await preserveHistoricalCopies(buyer.id, row.id, id, path, version, existing);
      }
      continue;
    }
    if (!path) {
      if (!original && !moment.get('storedUrl')) throw new Error('Historical delivery requires resolution');
      continue;
    }
    const asset: PurchasedAsset = data.delivery ? {...data.delivery, mediaUrl:original, sourceGeneration:version} : {
      avatarId:id, sellerId:owner, mediaUrl:original, mediaName:data.mediaName || row.id,
      mediaId:data.mediaId || row.id, mediaType:data.type, price:data.price ?? 0, currency:data.currency || 'EUR',
    };
    if (asset.avatarId !== id || (asset.sellerId && asset.sellerId !== owner)) {
      throw new Error('Ambiguous purchased media source');
    }
    const meta = data.stagedOrderKey ? undefined : (await bucket.file(path).getMetadata())[0];
    if (meta) {
      if (asset.sourceGeneration ? String(meta.generation) !== asset.sourceGeneration :
          !(Date.parse(meta.timeCreated || '') <= row.createTime.toMillis())) {
        throw new Error('Purchased source generation changed');
      }
    }
    const ref = moment.exists && moment.get('avatarId') === id &&
      moment.get('originalUrl') === original ? moment.ref : row.ref;
    const url = await copyPurchasedAsset(ref, buyer.id, {...asset,sellerId:owner}, data.stagedOrderKey, meta);
    const copy = await buyerCopy(url);
    if (!copy) throw new Error('Purchased copy unavailable');
    if (asset.sourceGeneration) {
      await preserveHistoricalCopies(buyer.id, row.id, id, path, asset.sourceGeneration, copy);
    }
    if (ref.path !== row.ref.path) await db.runTransaction(async tx=>{
      if((await tx.get(erasure)).get('erasePersonalData')!==true)tx.update(row.ref,{storedUrl:url});
    });
  }
}

// Apply the same legacy ownership test as Storage. Never remove a shared
// prefix on the basis of an ambiguous mapping or override a canonical owner.
async function legacyOwnership(db: FirebaseFirestore.Firestore, uid:string, id:string, lock:boolean) {
  const root = db.collection('avatars').doc(id);
  const legacy = db.doc('users/'+uid+'/avatars/'+id);
  return db.runTransaction(async tx => {
    const [existing, old] = await tx.getAll(root,legacy);
    if (old.get('userId') !== uid || old.get('id') !== id) return false;
    if (existing.exists) return lock && existing.get('userId') === uid;
    const matches = await tx.get(db.collectionGroup('avatars').where('id','==',id).select('userId'));
    const owners = matches.docs.filter(row => row.id === id && row.ref.parent.parent?.parent.path === 'users' &&
      row.get('userId') === row.ref.parent.parent.id);
    if (owners.length !== 1 || owners[0].ref.path !== legacy.path) throw Error('Ambiguous historical avatar');
    await assertTrainingIdle(tx,uid,id);
    if (lock) {
      if (!(await tx.get(db.doc('accountErasures/'+uid))).exists) throw Error('Missing erasure request');
      tx.create(root,{userId:uid,deleting:true,isPublic:false});
    }
    return true;
  });
}

// Already running jobs can reach the profile step without an earlier check.
// A deletion lock lets the normal avatar phase protect and release the files.
export async function checkLegacyAvatars(uid:string, lock=false) {
  const db = admin.firestore();
  const old = db.collection('users').doc(uid).collection('avatars').where('userId','==',uid).select('id');
  let found = false;
  for await (const row of old.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
    if (row.id !== row.get('id') || !await legacyOwnership(db,uid,row.id,lock)) continue;
    if (!lock) await protectPurchases(db,row.id,uid);
    found = true;
  }
  return found;
}

// Check the seller's existing deliveries before the client or dashboard
// removes sign-in. Repeat under the deletion marker for concurrent purchases.
export async function protectAccountPurchases(uid:string) {
  const db = admin.firestore();
  const owned = db.collection('avatars').where('userId','==',uid).select('deleting','buyerCopiesConfirmed');
  for await (const avatar of owned.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
    if (avatar.get('deleting') === true && avatar.get('buyerCopiesConfirmed') === mediaKey([uid,avatar.id])) continue;
    await db.runTransaction(tx => assertTrainingIdle(tx,uid,avatar.id));
    await protectPurchases(db, avatar.id, uid);
  }
  await checkLegacyAvatars(uid);
}

export async function checkPendingOrders(uid:string) {
  await (await import('./stripeCheckout')).checkCreditPackages(uid);
  await (await import('./ghostCash')).checkExpiredGhostOrders(uid);
  await checkExpiredBuyerCheckouts(uid,(await import('./mediaCheckout')).getMediaStripe);
}

// Both the administrator job and the self-service guard must conflict with
// a concurrent reservation. The client preflight alone cannot ensure that.
export async function assertDeletableAccount(tx:FirebaseFirestore.Transaction,uid:string) {
  const db=admin.firestore();
  const [principal,profile,credits,storage]=await tx.getAll(db.doc('campaignSettings/principal'),
    db.doc('users/'+uid),db.doc('creditSubscriptions/'+uid),db.doc('storageSubscriptions/'+uid));
  if (principal.get('uid')===uid) {
    throw new HttpsError('failed-precondition','Das Hauptkonto kann nicht gelöscht werden.');
  }
  const packages=await tx.get(db.collection('creditPackageOrders').doc(uid).collection('slots').limit(1));
  const ghost=await tx.get(db.collection('ghostCashOrders').where('uid','==',uid).where('state','==','pending').limit(1));
  if (!packages.empty || !ghost.empty || (await openBuyerCheckouts(uid,tx)).length || credits.exists || (storage.exists && storage.get('accountDeletionReady') !== true)) {
    throw new HttpsError('failed-precondition','Bitte zuerst offene Abonnements und Bestellungen klären.');
  }
  if (profile.get('creditsFrozen') || profile.get('payoutsFrozen') ||
      profile.get('pendingWithdrawal') != null || (profile.get('sellerDebtCents') ?? 0) !== 0) {
    throw new HttpsError('failed-precondition','Bitte zuerst die offenen Zahlungsvorgänge klären.');
  }
}

export const deletionLeaseMs=540000;
export const prepareAccountDeletion = onCall({region:'us-central1',timeoutSeconds:540}, async ({auth,data}) => {
  if (!auth || auth.uid==='global' || auth.uid !== data?.uid || auth.token.firebase.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied','Account confirmation required.');
  }
  const root = admin.firestore().collection('creditPackageOrders').doc(auth.uid);
  if (data.cancel === true) {
    await root.firestore.runTransaction(async tx => {
      const current = await tx.get(root);
      if (data.guard && current.get('deletionGuard') === data.guard) {
        // A lost Auth response can look like a failed deletion on the
        // device. A stale token must not revoke a completed confirmation.
        if(current.get('erasePersonalData')===true) await admin.auth().getUser(auth.uid);
        tx.update(root,{deletionUntil:admin.firestore.FieldValue.delete(),deletionGuard:admin.firestore.FieldValue.delete(),
          erasePersonalData:admin.firestore.FieldValue.delete()});
      }
    });
    return {ready:false};
  }
  const erasePersonalData=data.erasePersonalData===true;
  if ((auth.token.email && isPrincipalAddress(auth.token.email)) ||
      (erasePersonalData && isPrincipalAddress((await admin.auth().getUser(auth.uid)).email))) {
    throw new HttpsError('failed-precondition','Das Hauptkonto kann nicht gelöscht werden.');
  }
  await protectAccountPurchases(auth.uid);
  await checkPendingOrders(auth.uid);
  const guard = root.collection('requests').doc().id;
  await root.firestore.runTransaction(async tx => {
    const guardState = await tx.get(root);
    if (guardState.get('deletionUntil') > Date.now()) {
      throw new HttpsError('aborted','Account deletion already in progress');
    }
    if ((await tx.get(root.firestore.doc('accountErasures/'+auth.uid))).exists) {
      throw new HttpsError('aborted','Account deletion already in progress');
    }
    await assertDeletableAccount(tx,auth.uid);
    tx.set(root,{deletionGuard:guard,deletionUntil:Date.now()+deletionLeaseMs,
      erasePersonalData:erasePersonalData || admin.firestore.FieldValue.delete()},{merge:true});
  });
  return {ready:true,guard,...(erasePersonalData && {erasePersonalData:true})};
});

async function removeMemory(uid: string, id: string, pinecone: Pinecone, indexes: Set<string>,
    recorded:ReadonlySet<string> = new Set()) {
  const base = process.env.PINECONE_INDEX || 'avatars-index';
  const part = (value: string) => value.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0,24);
  const perAvatar = [base, part(uid), part(id)].join('-').slice(0,45);
  const namespace = uid + '_' + id;
  for (const name of new Set([perAvatar, base, process.env.PINECONE_INDEX || 'sunriza',
      process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data', ...recorded])) {
    if (!recorded.has(name) && !indexes.has(name)) continue;
    const index = pinecone.index(name);
    // Both inventory and namespace statistics can lag a partial write. For a
    // recorded target require a successful delete or explicit absence.
    if (!recorded.has(name) && !(await index.describeIndexStats()).namespaces?.[namespace]) continue;
    try {
      // Legacy avatar namespaces can also be another account's UID, or a
      // different UID/avatar pair. Both import formats record the owner.
      await index.namespace(namespace).deleteMany({$or:[
        {userId:{$eq:uid}},
        {$and:[{user_id:{$eq:uid}},{avatar_id:{$eq:id}}]},
      ]});
    } catch (error) {
      if (!(error instanceof Errors.PineconeNotFoundError)) throw error;
    }
  }
}

export const deleteOwnedAvatar = onCall({
  region:'us-central1', timeoutSeconds:540, secrets:['PINECONE_API_KEY'],
}, async ({auth, data}) => {
  const id = data?.avatarId, uid = auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (!validMediaId(id)) throw new HttpsError('invalid-argument', 'Invalid avatar.');
  const avatar = await admin.firestore().collection('avatars').doc(id).get();
  if (avatar.get('userId') === uid && !avatar.get('deleting')) {
    await protectPurchases(admin.firestore(), id, uid);
  }
  return eraseOwnedAvatar(uid,id);
});

export const chatFields=['userId','user_id','avatarId','avatar_id'];
export function compatibleChat(row:FirebaseFirestore.DocumentSnapshot,uid:string,id:string) {
  return chatFields.every((field,i)=>row.get(field)==null || row.get(field)===(i<2?uid:id));
}

// An underscore inside either ID makes the legacy document key ambiguous.
// Separate mixed messages by their recorded identities, never by key prefix.
export async function eraseChatDocuments(chat:FirebaseFirestore.DocumentReference,uid:string,id:string) {
  if(chat.id!==uid+'_'+id)throw Error('Chat identity mismatch');
  if(!uid.includes('_') && !id.includes('_'))return chat.firestore.recursiveDelete(chat);
  const parent=await chat.get();
  const matches=(row:FirebaseFirestore.DocumentSnapshot)=>compatibleChat(row,uid,id) &&
    chatFields.some(field=>row.get(field)!=null);
  const ownsParent=matches(parent);
  const messages=chat.collection('messages').select(...chatFields);
  let mixed=parent.exists && !ownsParent;
  for await (const row of messages.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
    if(matches(row) || (ownsParent && compatibleChat(row,uid,id))) {
      await row.ref.delete({lastUpdateTime:row.updateTime});
    } else mixed=true;
  }
  // An unrelated active account can write to the same path. Never recurse
  // through that path after inspection, or drop unassigned turn receipts.
  if(!ownsParent)return;
  if(!mixed) {
    for await (const turn of chat.collection('turns').select().stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
      await turn.ref.delete({lastUpdateTime:turn.updateTime});
    }
  }
  await chat.delete({lastUpdateTime:parent.updateTime});
}

export async function removeChatMemory(uid:string, id:string) {
  const pc=new Pinecone({apiKey:process.env.PINECONE_API_KEY!});
  const inventory=(await pc.listIndexes()).indexes;
  if (!Array.isArray(inventory) || inventory.some(index => !index?.name)) throw Error('Memory index list incomplete');
  await removeMemory(uid,id,pc,new Set(inventory.map(index=>index.name)));
}

// Explicit avatar deletion locks publication first. Retire only this owner's
// pages and signal existing guest tabs before potentially slow provider work.
async function retireAvatarPages(uid:string,id:string) {
  const db=admin.firestore();
  const pages=db.collection('ownerCampaigns').where('avatarId','==',id)
    .orderBy(admin.firestore.FieldPath.documentId()).select('pageKind','creator','status','publishedRevision').limit(100);
  let query=pages;
  for(;;){
    const page=await db.runTransaction(async tx=>{
      const rows=await tx.get(query);
      for(const row of rows.docs){
        if(row.get('pageKind')!=='creator'||row.get('creator')!==uid||row.get('status')==='creatorDeleted')continue;
        // Keep the address reserved and retain the separate paid booking records.
        tx.update(row.ref,{published:false,status:'creatorDeleted',items:[],page:admin.firestore.FieldValue.delete(),
          updatedAt:admin.firestore.FieldValue.serverTimestamp()});
        tx.set(db.collection('creatorLandingStatus').doc(row.id),{
          state:'deleted',revision:Number(row.get('publishedRevision')||0)+1,
        });
      }
      return rows;
    });
    for(const row of page.docs){
      if(row.get('pageKind')==='creator'&&row.get('creator')===uid){
        await db.recursiveDelete(row.ref.collection('landingTranslations'));
      }
    }
    if(page.size<100)break;
    query=pages.startAfter(page.docs[99]);
  }
  const drafts=db.collection('users').doc(uid).collection('creatorLandingPages').where('avatarId','==',id).select();
  for await (const row of drafts.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
    await db.recursiveDelete(row.ref.collection('landingTranslations'));
    // A concurrent retry may have removed this draft and freed its private ID.
    await db.runTransaction(async tx=>{
      if((await tx.get(row.ref)).get('avatarId')===id)tx.delete(row.ref);
    });
  }
}

export async function eraseOwnedAvatar(uid:string,id:string,accountRemoval?:{retainComments:boolean}) {
  const db = admin.firestore();
  const root = db.collection('avatars').doc(id);
  // Both account modes handle all pages, author identities and shared
  // uploads in the account job. Only standalone avatar removal does so here.
  const receipt = mediaKey([uid,id]);
  const phase = await db.runTransaction(async tx => {
    const current = await tx.get(root);
    if (!current.get('userId') && current.get('deletionReceipt') === receipt) return 'done';
    if (!current.exists || current.get('userId') !== uid) throw new HttpsError('permission-denied', 'Owner required.');
    if (current.get('deleting') === true && current.get('buyerCopiesConfirmed') === receipt) return 'release';
    await assertTrainingIdle(tx,uid,id);
    if (!(await tx.get(root.collection('imports').where('until','>',Date.now()).limit(1))).empty) {
      throw new HttpsError('failed-precondition','Document import pending');
    }
    // Account erasure releases uploads once, after all avatars and purchases.
    // Preserve the original cutoff if that job resumes an individual deletion.
    tx.update(root, {deleting:true, isPublic:false,
      ...(!current.get('deleting')&&{uploadCutoff:accountRemoval?null:current.updateTime!})});
    if (current.get('isPublic') === true) {
      tx.set(db.doc('publicAvatarDirectory/changes'), {revision:admin.firestore.FieldValue.serverTimestamp()});
    }
    return 'check';
  });
  if(!accountRemoval)await retireAvatarPages(uid,id);
  // A slug can be reassigned concurrently. Never delete its new binding or
  // replace a user's list with a stale snapshot.
  const slugs = db.collection('slugs').where('avatarId','==',id).select();
  for await (const row of slugs.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
    await db.runTransaction(async tx => {
      if ((await tx.get(row.ref)).get('avatarId') === id) tx.delete(row.ref);
    });
  }
  const favorites = db.collection('users').where('favoriteAvatarIds','array-contains',id).select();
  for await (const row of favorites.stream() as unknown as AsyncIterable<FirebaseFirestore.QueryDocumentSnapshot>) {
    await db.runTransaction(async tx => {
      const current = await tx.get(row.ref);
      if (current.get('favoriteAvatarIds')?.includes(id)) {
        tx.update(row.ref,{favoriteAvatarIds:admin.firestore.FieldValue.arrayRemove(id)});
      }
    });
  }
  // An individual deletion may predate the current cleanup. A matching
  // receipt reserves this ID permanently and proves that buyer deliveries
  // were already protected before the original files were released.
  if (phase === 'done' && accountRemoval?.retainComments!==false) return {deleted:true};
  if (phase === 'release') return releaseAvatarFiles(root,id,receipt);
  // A missing historical file must not strand the server-owned voice.
  await removeOwnedClone(uid, id);
  if(phase!=='done') await protectPurchases(db, id, uid);
  // Account erasure already walks all of the account's comments, including
  // those without an author avatar. A single avatar must never touch those.
  if (!accountRemoval) await retireAvatarComments(db,uid,id);
  await clearTrainingContent(uid,id);
  const chats = db.collection('avatarUserChats');
  const users = new Set([uid]);
  const [camel, snake, messages, facts] = await Promise.all([
    chats.where('avatarId', '==', id).get(), chats.where('avatar_id', '==', id).get(),
    db.collectionGroup('messages').where('avatar_id', '==', id).select('user_id').get(),
    db.collection('avatarFactsQueue').where('avatar_id', '==', id).get(),
  ]);
  for (const chat of [...camel.docs,...snake.docs]) {
    const user = chat.get('userId') ?? chat.get('user_id');
    if (validMediaId(user) && chat.id === user + '_' + id) users.add(user);
  }
  for (const msg of messages.docs) {
    const user = msg.get('user_id');
    if (validMediaId(user) && msg.ref.parent.parent?.path === chats.path + '/' + user + '_' + id) users.add(user);
  }
  for (const fact of facts.docs) {
    const user = fact.get('user_id');
    if (validMediaId(user)) users.add(user);
  }
  const pc = new Pinecone({apiKey:process.env.PINECONE_API_KEY!});
  const inventory = (await pc.listIndexes()).indexes;
  if (!Array.isArray(inventory) || inventory.some(index => !index?.name)) throw Error('Memory index list incomplete');
  const indexes = new Set(inventory.map(index => index.name));
  const recorded = await recordedIndexes(root,uid);
  await removeKnowledge(root,uid,pc,indexes,recorded,accountRemoval?.retainComments===false);
  for (const user of users) {
    await removeMemory(user, id, pc, indexes, user === uid ? recorded : undefined);
    const privateState = db.collection('users').doc(user).collection('avatars').doc(id);
    if (user === uid) await db.recursiveDelete(privateState);
    else {
      for (const name of ['dailySummaries', 'heroHighlights']) {
        await db.recursiveDelete(privateState.collection(name));
      }
    }
    // Keep the discoverable conversation until its other private data is gone.
    await eraseChatDocuments(chats.doc(user + '_' + id),user,id);
  }
  for (const fact of facts.docs) await fact.ref.delete();
  for (const collection of await root.listCollections()) {
    // Only the administrative retention policy preserves discussions.
    if (accountRemoval?.retainComments && collection.id === 'community') {
      for (const feed of await collection.listDocuments()) {
        await db.recursiveDelete(feed.collection('viewers'));
      }
    } else if (accountRemoval?.retainComments && collection.id === 'commentReports') {
      for (const report of (await collection.select('kind').get()).docs) {
        if (report.get('kind') !== 'text') await db.recursiveDelete(report.ref);
      }
    } else await db.recursiveDelete(collection);
  }
  if(phase==='done')return releaseAvatarFiles(root,id,receipt,true);
  // Commit only after checking every receipt under the deletion lock and
  // completing document cleanup. A partially deleted prefix cannot prove a
  // historical purchase again. Never re-create a concurrently finished job.
  const release = await db.runTransaction(async tx => {
    const current = await tx.get(root);
    if (!current.get('userId') && current.get('deletionReceipt') === receipt) return false;
    if (current.get('userId') !== uid || current.get('deleting') !== true) throw Error('Deletion changed');
    tx.update(root,{buyerCopiesConfirmed:receipt});
    return true;
  });
  return release ? releaseAvatarFiles(root,id,receipt) : {deleted:true};
}

async function releaseAvatarFiles(root:FirebaseFirestore.DocumentReference,id:string,receipt:string,recheck=false) {
  const bucket = admin.storage().bucket();
  const avatar=await root.get();
  const retired=avatar.get('deletionReceipt')===receipt&&!avatar.get('userId');
  if(retired && !recheck)return {deleted:true};
  if(!retired){
    if(recheck||!avatar.get('deleting')||avatar.get('buyerCopiesConfirmed')!==receipt||
        !validMediaId(avatar.get('userId'))||mediaKey([avatar.get('userId'),id])!==receipt)throw Error('Deletion changed');
    if(avatar.get('uploadCutoff')!==null)await releaseAvatarUploads(avatar,bucket);
  }
  await bucket.deleteFiles({prefix:'avatars/' + id + '/'});
  // Legacy chat uploads are keyed by this same avatar ID (storage.rules).
  // Keep the trailing slash so similarly named avatars cannot be matched.
  await Promise.all(['fanMedia/'+id+'/', 'fanUploads/'+id+'/', 'chats/'+id+'/files/']
    .map(prefix => bucket.deleteFiles({prefix})));
  // A minimal marker prevents a late retry or legacy mapping from claiming this ID.
  if(!retired)await root.set({deletionReceipt:receipt});
  return {deleted:true};
}
