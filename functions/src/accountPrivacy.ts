import * as admin from 'firebase-admin';
import {FieldValue} from 'firebase-admin/firestore';
import {retireTrainingSlots} from './avatarTraining';
import {projectArtistFavorites} from './campaignArtistIndex';
import {redactCreditGiftRecipients} from './creditGifts';
import {activeProjectId} from './config';
import {eraseUnsoldRights} from './accountRightsErasure';
import {erasePrivateDeliveries} from './accountDeliveryErasure';
import {mediaKey,validMediaId} from './mediaPricing';
import {eraseOwnerStorageInventory} from './ownerStorage';

type Ref = FirebaseFirestore.DocumentReference;
type Row = FirebaseFirestore.QueryDocumentSnapshot;

// Share/device documents are outside the avatar tree. In particular, a
// previously deleted avatar can still have devices after its link was removed.
export async function eraseAvatarInteractions(avatar:Ref,uid:string) {
  const db=avatar.firestore,id=avatar.id;
  const account=mediaKey(['account',id,uid]);
  await db.recursiveDelete(db.collection('ghostShareSources').doc(mediaKey([id,uid])));
  await db.collection('ghostShareVisits').doc(account).delete();
  await db.collection('chatSponsorVisits').doc(mediaKey([uid,id])).delete();
  const matches=db.collection('ghostShareVisits').where('account','==',account).select();
  for await (const row of matches.stream() as unknown as AsyncIterable<Row>) await db.recursiveDelete(row.ref);
}

export async function eraseRetiredAvatarData(avatar:Ref,uid:string,erasePersonalData=true) {
  const db=avatar.firestore,id=avatar.id;
  const current=await avatar.get();
  if (current.get('userId') || current.get('deletionReceipt')!==mediaKey([uid,id])) {
    throw Error('Missing matching avatar retirement receipt');
  }
  await eraseAvatarInteractions(avatar,uid);
  const links=db.collection('ghostShareLinks').where('avatarId','==',id).select('sender');
  for await (const link of links.stream() as unknown as AsyncIterable<Row>) {
    const sender=link.get('sender');
    if(validMediaId(sender) && sender!==uid) {
      // The exact destination/sender pair owns this device tree even if
      // an interrupted cleanup already removed the parent. Delete the link
      // last so that a retry can still find the pair.
      const source=db.collection('ghostShareSources').doc(mediaKey([id,sender]));
      await db.recursiveDelete(source);
    }
    await link.ref.delete({lastUpdateTime:link.updateTime});
  }
  if(!erasePersonalData)return;
  await retireTrainingSlots(uid,id);
  // Drop only the retired avatar's projection. Never delete the permanent
  // ID reservation used by delayed uploads and purchase protection.
  await db.recursiveDelete(db.collection('campaignArtistDirectory').doc(id));
}

// Final service receipts need the debit/refund and any recorded consent,
// never the recording, generation ticket, model input or callback payload.
async function eraseTrainingData(profile:Ref) {
  const db=profile.firestore;
  for (const type of ['avatarTrainingPayments','liveAvatarPayments']) {
    const requests=db.collection(type).doc(profile.id).collection('requests');
    for await (const row of requests.stream() as unknown as AsyncIterable<Row>) {
      if (!['ready','refunded'].includes(row.get('state'))) {
        // Live generations are refunded by their settlement worker. Don't
        // discard their wallet or mark erasure complete before that happens.
        throw Error('Unsettled avatar generation');
      }
      const consent=row.get('voiceConsent');
      const condition={lastUpdateTime:row.updateTime};
      if (row.get('credits')===0 && !row.get('transactionId') && !row.get('refundTransactionId') && !consent) {
        await row.ref.delete(condition);
        continue;
      }
      const fields=['avatarId','service','state','credits','creditUnit','transactionId','refundTransactionId',
        'createdAt','completedAt','readyAt','refundedAt','reason','voiceConsent'];
      const remove:FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>={};
      for (const key of Object.keys(row.data())) if (!fields.includes(key)) remove[key]=FieldValue.delete();
      if (consent && typeof consent==='object' && consent.samplePath!==undefined) {
        remove['voiceConsent.samplePath']=FieldValue.delete();
      }
      if (Object.keys(remove).length) await row.ref.update(remove,condition);
    }
  }
}

// Dev-only credit tests have no buyer, invoice or payout. Require the entire
// wallet to reconcile against admin grants and completed previews. An unknown
// entry, consent, real purchase or missing counterpart keeps the evidence.
async function retireTestCredits(tx:FirebaseFirestore.Transaction, user:FirebaseFirestore.DocumentSnapshot) {
  const profile=user.ref,db=profile.firestore,uid=profile.id;
  if (user.get('walletVersion')!==2 || user.get('stripeCustomerId') || user.get('isSeller') ||
      user.get('creditsPurchased')!==0 || user.get('creditsEarned')!==0 || user.get('redeemableCredits')!==0)return;
  const grants=await tx.get(db.collection('adminCreditGifts').where('userId','==',uid));
  if (grants.empty || activeProjectId()!=='hauau-dev')return;
  const [purchases,storage,ledger]=await Promise.all([
    tx.get(profile.collection('purchased_media').select().limit(1)),tx.get(db.doc('ownerStorage/'+uid)),
    tx.get(profile.collection('transactions')),
  ]);
  if(!purchases.empty || storage.exists)return;
  const credits=new Map<string,number>();
  const giftFields=['action','balanceAfter','createdAt','credits','days','giftUntil','issuer','months','replayProof','start','userId','weeks'];
  for(const grant of grants.docs) {
    if(Object.keys(grant.data()).some(k=>!giftFields.includes(k)))return;
    const action=grant.get('action')??'gift',n=grant.get('credits');
    if(action==='premium' && n===0)continue;
    if(action!=='gift' || !Number.isSafeInteger(n) || n<=0)return;
    credits.set('gift_'+grant.id,n);
  }
  let added=0,spent=0;
  const requests=new Map<string,Row>();
  const fields=['type','action','userId','credits','creditUnit','createdAt','status','service','avatarId','earnedUsed','generationRequestId'];
  for(const row of ledger.docs) {
    const n=row.get('credits');
    if(row.get('userId')!==uid || row.get('creditUnit')!=='cent' || row.get('status')!=='completed' ||
        !Number.isSafeInteger(n) || n<=0 || Object.keys(row.data()).some(k=>!fields.includes(k)))return;
    if(row.get('type')==='credit_gift' && credits.get(row.id)===n) {
      credits.delete(row.id);
      added+=n;
    } else {
      const request=row.get('generationRequestId');
      if(row.get('type')!=='service_spent' || row.get('service')!=='voiceClonePreview' ||
          row.get('earnedUsed')!==0 || !validMediaId(request) || requests.has(request) || !validMediaId(row.get('avatarId')))return;
      requests.set(request,row);
      spent+=n;
    }
  }
  if(credits.size || !Number.isSafeInteger(added) || !Number.isSafeInteger(spent) || added<spent ||
      user.get('credits')!==added-spent || user.get('creditsSpent')!==spent)return;
  const previews:Ref[]=[];
  if(requests.size) {
    const parent=db.collection('avatarTrainingPayments').doc(uid).collection('requests');
    const jobs=await tx.getAll(...Array.from(requests.keys(),id=>parent.doc(id)));
    const avatars=new Set<string>();
    for(const job of jobs) {
      const debit=requests.get(job.id)!;
      if(job.get('transactionId')!==debit.id || job.get('state')!=='ready' || job.get('service')!=='voiceClonePreview' ||
          job.get('voiceConsent') || job.get('refundTransactionId') || job.get('creditUnit')!=='cent' ||
          job.get('credits')!==debit.get('credits') || job.get('avatarId')!==debit.get('avatarId'))return;
      avatars.add(job.get('avatarId'));
      previews.push(job.ref);
    }
    const retired=await tx.getAll(...Array.from(avatars,id=>db.collection('avatars').doc(id)));
    if(retired.some(a=>a.get('userId') || a.get('deletionReceipt')!==mediaKey([uid,a.id])))return;
  }
  // The random gift number must never credit a subsequent holder of the
  // same address. No UID, recipient fingerprint, dates or amounts remain.
  for(const grant of grants.docs)tx.set(grant.ref,{retired:true});
  for(const row of ledger.docs)tx.delete(row.ref);
  for(const ref of previews)tx.delete(ref);
}

const financial=['stripeConnectAccountId','stripeDirectChargeAccountId','pendingEarnings','totalEarnings',
  'creditsPurchased','creditsEarned','redeemableCredits','creditsFrozen','payoutsFrozen','pendingWithdrawal',
  'sellerDebtCents','musicReserveSurplusMicros','creditsPurchasedRemainder','creditsEarnedRemainder',
  'sellerDisconnectRequested','sellerDisconnecting','sellerDisconnectRequestedAccountId'];
const billingKeys=[...financial,'walletVersion','stripeCustomerId','stripeConnectStatus','payoutsEnabled','isSeller',
  'credits','creditsSpent','creditsRemainder','creditsSpentRemainder','sellerDisconnectRequestedAt'];

// Historical sales still need a seller for chargebacks, including at a
// zero balance. A gift or consumption counter alone is not a paid wallet.
async function needsBillingProfile(tx:FirebaseFirestore.Transaction,user:FirebaseFirestore.DocumentSnapshot,
    settlingAd?:Ref) {
  const profile=user.ref;
  return financial.some(k=>!!user.get(k)) ||
    !(await tx.get(profile.collection('sales').select().limit(1))).empty ||
    !(await tx.get(profile.collection('transactions').where('type','in',
      ['credit_purchase','credit_earned','media_direct_sale','media_connect_sale']).select().limit(1))).empty ||
    // During settlement the current ad still has its pre-refund balance.
    // Other outstanding reservations still need this wallet.
    (await tx.get(profile.firestore.collection('timelineAds').where('owner','==',profile.id)
      .select('packageSize','reserved','spent','returned'))).docs.some(ad=>
        ad.id!==settlingAd?.id && ad.get('packageSize')!==1000 &&
        (ad.get('reserved')??0)-(ad.get('spent')??0)-(ad.get('returned')??0)>0);
}

// The profile phase can already have minimized the wallet just before the
// job commits "done". Check both phases without replaying account deletion.
export async function refundWalletAction(tx:FirebaseFirestore.Transaction,
    user:FirebaseFirestore.DocumentSnapshot,ad:FirebaseFirestore.DocumentSnapshot,earned:number) {
  const db=user.ref.firestore,uid=user.id;
  if(!user.exists || user.ref.parent.path!=='users' || uid==='global' ||
      ad.ref.parent.path!=='timelineAds' || ad.get('owner')!==uid)return 'hold';
  const job=await tx.get(db.collection('accountErasures').doc(uid));
  if(job.get('erasePersonalData')!==true)return 'credit';
  // A reused identity cannot receive the former owner's refund either.
  if(!job.createTime || !user.createTime || user.createTime.toMillis()>job.createTime.toMillis())return 'hold';
  try {
    await admin.auth().getUser(uid);
    return 'hold';
  } catch(error) {
    if((error as {code?:string}).code!=='auth/user-not-found')throw error;
  }
  // Earlier steps still need the wallet. Normal profile cleanup will see
  // the settled ad and can then drop the wallet without another run.
  if(!['profile','done'].includes(job.get('phase')) || earned!==0 ||
      Object.keys(user.data()!).some(key=>!billingKeys.includes(key)) ||
      (await tx.get(db.doc('campaignSettings/principal'))).get('uid')===uid ||
      await needsBillingProfile(tx,user,ad.ref))return 'credit';
  return 'remove';
}

export async function minimizeBillingProfile(profile:Ref,personal=true) {
  const db=profile.firestore;
  await db.runTransaction(async tx=>{
    const user=await tx.get(profile);
    if (!user.exists)return;
    const retain=personal ? await needsBillingProfile(tx,user) :
      billingKeys.some(k=>k!=='walletVersion' && !!user.get(k));
    if (!retain) {
      if(personal)await retireTestCredits(tx,user);
      tx.delete(profile);
      return;
    }
    tx.set(profile,Object.fromEntries(billingKeys.filter(k=>user.get(k)!=null).map(k=>[k,user.get(k)])));
  });
}

// Also used by the targeted recovery of a previously completed self-erasure.
// Never recurse through users/{uid}: payment, sales and consent records have
// their own retention requirements and can survive a missing parent.
export async function erasePrivateAccountData(profile:Ref) {
  const db=profile.firestore,uid=profile.id;
  const [job,principal]=await db.getAll(db.collection('accountErasures').doc(uid),db.doc('campaignSettings/principal'));
  if (profile.parent.path!=='users' || !['profile','done'].includes(job.get('phase')) || job.get('erasePersonalData')!==true ||
      principal.get('uid')===uid || uid==='global') throw Error('Unconfirmed erasure');
  await eraseUnsoldRights(profile);
  // A checkout basket only coordinates the UI. The signed orders, sale
  // items and confirmation snapshots are independent of this draft.
  const baskets=db.collection('mediaCheckoutBaskets').where('uid','==',uid).select();
  for await (const row of baskets.stream() as unknown as AsyncIterable<Row>) {
    await row.ref.delete({lastUpdateTime:row.updateTime});
  }
  await erasePrivateDeliveries(profile);
  await redactCreditGiftRecipients(db,uid);
  await eraseTrainingData(profile);
  for(const key of ['profile','recentCampaignPurchases','moments','videoTrimProgress','withdrawalQuotes']) {
    await db.recursiveDelete(profile.collection(key));
  }
  for(const key of ['ownerAvatarLists','ghostWallets'])await db.recursiveDelete(db.collection(key).doc(uid));
  await eraseOwnerStorageInventory(uid);
  await minimizeBillingProfile(profile);
  await projectArtistFavorites(uid);
}

// Replay only the Firestore part for a specific confirmed self-erasure.
// A historical "done" is not permission to erase a new or active identity.
export async function reconcileErasedAccount(uid:string) {
  if (!validMediaId(uid) || uid==='global')throw Error('Invalid erasure target');
  const db=admin.firestore(),profile=db.collection('users').doc(uid),job=db.collection('accountErasures').doc(uid);
  const [request,person,principal]=await db.getAll(job,profile,db.doc('campaignSettings/principal'));
  const completed=request.get('completedAt');
  if (request.get('erasePersonalData')!==true || request.get('phase')!=='done' ||
      !completed?.toMillis || principal.get('uid')===uid || person.get('email') || person.get('uid') ||
      person.createTime && person.createTime.toMillis()>completed.toMillis()) {
    throw Error('Not a completed personal erasure');
  }
  try {
    await admin.auth().getUser(uid);
    throw Error('Account still active');
  } catch (error) {
    if ((error as {code?:string}).code!=='auth/user-not-found')throw error;
  }
  const retired=db.collection('avatars').where('deletionReceipt','>','').select('deletionReceipt');
  for await (const row of retired.stream() as unknown as AsyncIterable<Row>) {
    if(row.get('deletionReceipt')===mediaKey([uid,row.id]))await eraseRetiredAvatarData(row.ref,uid);
  }
  await erasePrivateAccountData(profile);
}
