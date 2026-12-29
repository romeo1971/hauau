import {isDeepStrictEqual} from 'node:util';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {isEditorialCampaign,ownerInvitation} from './campaignOffers';
import {isRound,invitationRecipients} from './campaignSeats';

const source='ownerCampaigns/{campaignId}';
const options={region:'us-central1',retry:true};
const owners=(c:FirebaseFirestore.DocumentSnapshot):string[]=>isEditorialCampaign(c)?c.get('owners')||[]:[];
const inbox=(c:FirebaseFirestore.DocumentSnapshot,uid:string)=>c.ref.firestore.collection('users').doc(uid).collection('campaignInvitations').doc(c.id);

// Signals carry no offer data. Even a delayed delivery makes the client read
// current authorized details. Older campaigns may have no inbox entry at all.
export const notifyCampaignInvitationChange=onDocumentWritten({...options,document:source},async event=>{
  if(!event.data)return;
  const {before,after}=event.data;
  const changed=[...new Set([...owners(before),...owners(after)])].filter(uid=>
    !isDeepStrictEqual(ownerInvitation(before,uid),ownerInvitation(after,uid)));
  if(!changed.length)return;
  await after.ref.firestore.runTransaction(async tx=>{
    const [current,...messages]=await tx.getAll(after.ref,...changed.map(uid=>inbox(after,uid)));
    const recipients=await invitationRecipients(tx,after.ref.firestore,changed);
    const allowed=new Set(owners(current));
    for(const [i,uid] of changed.entries()){
      if(!recipients.has(uid))continue;
      const message=messages[i],member=allowed.has(uid);
      // A notification created/updated with the original campaign write
      // already woke this listener. Compare at Firestore timestamp precision.
      const changedAt=after.updateTime||(member?current.updateTime:undefined);
      const signaled=message.get('offerChange')===event.id||
        (changedAt&&message.updateTime&&message.updateTime.valueOf()>=changedAt.valueOf());
      if(member){
        if(!signaled)tx.set(message.ref,{offerChange:event.id},{merge:true});
      }else{
        // Clearing even a historically absent inbox must wake a detail listener.
        // The marker has no createdAt, so it disappears from the Flutter inbox.
        const cleared=message.exists&&Object.keys(message.data()!).every(key=>key==='offerChange');
        if(!cleared||!signaled)tx.set(message.ref,{offerChange:event.id});
      }
    }
  });
});

// Legacy paid offers record approval separately, before payment changes the
// campaign itself. Only this recipient's receipt existence affects the card.
export const notifyCampaignConsentChange=onDocumentWritten({...options,document:source+'/consents/{uid}'},async event=>{
  if(!event.data||event.data.before.exists===event.data.after.exists)return;
  const ref=event.data.after.ref.parent.parent!,uid=event.params.uid;
  await ref.firestore.runTransaction(async tx=>{
    const campaign=await tx.get(ref);
    if(!owners(campaign).includes(uid)||isRound(campaign)||campaign.get('status')!=='invited'||campaign.get('confirmed').includes(uid))return;
    if((await invitationRecipients(tx,ref.firestore,[uid])).has(uid))
      tx.set(inbox(campaign,uid),{consentChange:event.id},{merge:true});
  });
});
