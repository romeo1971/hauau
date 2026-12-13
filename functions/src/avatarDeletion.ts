import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { Pinecone } from '@pinecone-database/pinecone';
import { mediaKey, validMediaId } from './mediaPricing';
import { copyPurchasedAsset, PurchasedAsset } from './mediaMoment';
import { storageObjectPath } from './mediaDeletion';

// Receipts survive a seller deletion. Finish any delivery that still depends
// on this avatar's Storage prefix before releasing that prefix.
async function protectPurchases(db: FirebaseFirestore.Firestore, id: string, owner: string) {
  const bucket = admin.storage().bucket();
  const receipts = await db.collectionGroup('purchased_media').where('avatarId', '==', id).get();
  for (const row of receipts.docs) {
    const buyer = row.ref.parent.parent;
    if (!buyer || buyer.parent.path !== 'users') continue;
    const data = row.data();
    const original = data.delivery?.mediaUrl ?? data.mediaUrl;
    const path = storageObjectPath(original, bucket.name);
    const linked = data.momentId ?? data.stripeSessionId ?? row.id;
    if (!validMediaId(linked)) throw new Error('Invalid purchased moment reference');
    const moment = await buyer.collection('moments').doc(linked).get();
    const buyerCopy = async (url: unknown) => {
      const path = storageObjectPath(url, bucket.name);
      return !!path?.startsWith('users/' + buyer.id + '/moments/' + id + '/') &&
        (await bucket.file(path).exists())[0];
    };
    if (await buyerCopy(data.storedUrl) || await buyerCopy(moment.get('storedUrl'))) continue;
    if (!path?.startsWith('avatars/' + id + '/')) {
      if (!original && !moment.get('storedUrl')) throw new Error('Historical delivery requires resolution');
      continue;
    }
    const asset: PurchasedAsset = data.delivery ?? {
      avatarId:id, sellerId:owner, mediaUrl:original, mediaName:data.mediaName || row.id,
      mediaId:data.mediaId || row.id, mediaType:data.type, price:data.price ?? 0, currency:data.currency || 'EUR',
    };
    if (asset.avatarId !== id || (asset.sellerId && asset.sellerId !== owner)) {
      throw new Error('Ambiguous purchased media source');
    }
    if (!data.stagedOrderKey) {
      const [meta] = await bucket.file(path).getMetadata();
      if (asset.sourceGeneration ? String(meta.generation) !== asset.sourceGeneration :
          Date.parse(meta.timeCreated || '') > row.createTime.toMillis()) {
        throw new Error('Purchased source generation changed');
      }
    }
    const ref = moment.exists && moment.get('avatarId') === id &&
      moment.get('originalUrl') === original ? moment.ref : row.ref;
    const url = await copyPurchasedAsset(ref, buyer.id, asset, data.stagedOrderKey);
    if (ref.path !== row.ref.path) await row.ref.update({storedUrl:url});
  }
}

async function removeMemory(uid: string, id: string, pinecone: Pinecone, indexes: Set<string>) {
  const base = process.env.PINECONE_INDEX || 'avatars-index';
  const part = (value: string) => value.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0,24);
  const perAvatar = [base, part(uid), part(id)].join('-').slice(0,45);
  const namespace = uid + '_' + id;
  for (const name of new Set([perAvatar, base, process.env.PINECONE_INDEX || 'sunriza',
      process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data'])) {
    if (!indexes.has(name)) continue;
    const index = pinecone.index(name);
    if ((await index.describeIndexStats()).namespaces?.[namespace]) {
      await index.namespace(namespace).deleteAll();
    }
  }
}

export const deleteOwnedAvatar = onCall({
  region:'us-central1', timeoutSeconds:540, secrets:['PINECONE_API_KEY'],
}, async ({auth, data}) => {
  const id = data?.avatarId, uid = auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (!validMediaId(id)) throw new HttpsError('invalid-argument', 'Invalid avatar.');
  return eraseOwnedAvatar(uid,id);
});

export async function removeChatMemory(uid:string, id:string) {
  const pc=new Pinecone({apiKey:process.env.PINECONE_API_KEY!});
  await removeMemory(uid,id,pc,new Set((await pc.listIndexes()).indexes?.map(index=>index.name)));
}

export async function eraseOwnedAvatar(uid:string,id:string,options:{retainComments?:boolean}={}) {
  const db = admin.firestore();
  const root = db.collection('avatars').doc(id);
  const done = await db.runTransaction(async tx => {
    const current = await tx.get(root);
    if (!current.get('userId') && current.get('deletionReceipt') === mediaKey([uid, id])) return true;
    if (!current.exists || current.get('userId') !== uid) throw new HttpsError('permission-denied', 'Owner required.');
    tx.update(root, {deleting:true, isPublic:false});
    return false;
  });
  if (done) return {deleted:true};
  await protectPurchases(db, id, uid);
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
  const indexes = new Set((await pc.listIndexes()).indexes?.map(index => index.name));
  for (const user of users) {
    await removeMemory(user, id, pc, indexes);
    const privateState = db.collection('users').doc(user).collection('avatars').doc(id);
    if (user === uid) await db.recursiveDelete(privateState);
    else {
      for (const name of ['dailySummaries', 'heroHighlights']) {
        await db.recursiveDelete(privateState.collection(name));
      }
    }
    // Keep the discoverable conversation until its other private data is gone.
    await db.recursiveDelete(chats.doc(user + '_' + id));
  }
  for (const fact of facts.docs) await fact.ref.delete();
  for (const collection of await root.listCollections()) {
    // Account erasure leaves discussions under the inaccessible avatar marker.
    // An explicitly requested avatar deletion still removes the entire tree.
    if (options.retainComments && collection.id === 'community') {
      for (const feed of await collection.listDocuments()) {
        await db.recursiveDelete(feed.collection('viewers'));
      }
    } else if (options.retainComments && collection.id === 'commentReports') {
      for (const report of (await collection.select('kind').get()).docs) {
        if (report.get('kind') !== 'text') await db.recursiveDelete(report.ref);
      }
    } else await db.recursiveDelete(collection);
  }
  const bucket = admin.storage().bucket();
  await bucket.deleteFiles({prefix:'avatars/' + id + '/'});
  await Promise.all(['fanMedia/','fanUploads/'].map(prefix=>bucket.deleteFiles({prefix:prefix+id+'/'})));
  // A minimal marker prevents a late retry or legacy mapping from claiming this ID.
  await root.set({deletionReceipt:mediaKey([uid, id])});
  return {deleted:true};
}
