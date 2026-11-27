import * as admin from 'firebase-admin';
import {randomInt} from 'crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {mediaKey,MediaOffer} from './mediaPricing';

export const sourceVersion=(o:Pick<MediaOffer,'key'|'sellerId'|'mediaUrl'|'sourceCreatedAt'>)=>mediaKey([o.key,o.sellerId,o.mediaUrl,o.sourceCreatedAt.seconds.toString(),o.sourceCreatedAt.nanoseconds.toString()]);
export const reservationDay = 24 * 60 * 60 * 1000;
export const campaignGenres = ['pop','hiphop','electronic','rock','jazz','classical'];
type State = 'invited'|'waiting'|'reserved'|'paid'|'declined'|'expired'|'pool';
export interface Seat {uid:string; state:State; until:number; sequence:number; nextRound:boolean}
export interface Candidate {avatarId:string; mediaId:string; documentId:string; mediaType:string; ownerId:string;
  name:string; owner:string; version:string; picture?:string; tags?:string[]}
export const initialSeat=(uid:string):Seat=>({uid,state:'invited',until:0,sequence:0,nextRound:false});
export const isRound=(c:FirebaseFirestore.DocumentSnapshot)=>Number.isInteger(c.get('seatLimit'));
export const seatsOf=(c:FirebaseFirestore.DocumentSnapshot)=>(c.get('seats') as Seat[]).map(s=>({...s}));
export const candidatesOf=(c:FirebaseFirestore.DocumentSnapshot)=>c.get('candidates') as Candidate[];
export const poolKey=(campaign:string,uid:string)=>mediaKey([campaign,uid]);
export const poolCollection=()=>admin.firestore().collection('campaignCandidatePool');
export const seatError=(s:string)=>new HttpsError('failed-precondition',s);

export function capacity(n:unknown):number{
  if(typeof n!=='number'||!Number.isInteger(n)||n<1||n>4)throw seatError('Wähle ein bis vier Plätze.');
  return n;
}
export function randomPreset(genre:string){
  if(!campaignGenres.includes(genre))throw seatError('Musikstil auswählen.');
  return genre+'-'+['sleeve','poster','notes'][randomInt(3)];
}
export function mySeat(c:FirebaseFirestore.DocumentSnapshot,uid:string){return seatsOf(c).find(s=>s.uid===uid);}
export function occupy(seats:Seat[],limit:number,now:number,paid:boolean,start:number){
  let free=limit-seats.filter(s=>s.state==='paid'||s.state==='reserved').length;
  for(const s of seats.filter(s=>s.state==='waiting').sort((a,b)=>a.sequence-b.sequence)){
    if(free<=0 || now>=start || (paid && now+reservationDay>start))break;
    s.state=paid?'reserved':'paid';s.until=paid?now+reservationDay:0;free--;
  }
}
function writePool(tx:FirebaseFirestore.Transaction,c:FirebaseFirestore.DocumentSnapshot,seat:Seat,item:Candidate){
  tx.set(poolCollection().doc(poolKey(c.id,seat.uid)),{source:c.id,item,genre:c.get('genre'),availableGenre:c.get('genre'),
    interested:seat.nextRound,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
}
// One transaction owns availability, inbox updates, pool membership and the public lineup.
export function writeSeats(tx:FirebaseFirestore.Transaction,c:FirebaseFirestore.DocumentSnapshot,seats:Seat[],now:number,close=false){
  const limit=capacity(c.get('seatLimit')),items=candidatesOf(c),was=seatsOf(c);
  occupy(seats,limit,now,c.get('paid'),c.get('start'));
  const confirmed=seats.filter(s=>s.state==='paid').sort((a,b)=>a.sequence-b.sequence).map(s=>s.uid);
  const filled=confirmed.length===limit, closed=!filled&&close&&now>=c.get('start')&&!seats.some(s=>s.state==='reserved');
  for(const s of seats){
    const item=items.find(i=>i.ownerId===s.uid)!;
    if((filled||closed)&&s.state!=='declined'&&s.state!=='paid'){
      s.state='pool';s.until=0;writePool(tx,c,s,item);
    }
    const before=was.find(prior=>prior.uid===s.uid);
    if(before?.state!==s.state||before?.until!==s.until){
      const title=s.state==='reserved'?'Dein Platz ist 24 Stunden reserviert':s.state==='pool'?'Kampagnenauswahl abgeschlossen':c.get('page').title;
      tx.set(c.ref.firestore.doc('users/'+s.uid+'/campaignInvitations/'+c.id),{
        title,media:[item.name],state:s.state,reservedUntil:s.until,createdAt:admin.firestore.FieldValue.serverTimestamp()
      },{merge:true});
    }
  }
  const update:FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>={seats,confirmed,
    nextSeatAt:filled||closed?admin.firestore.FieldValue.delete():Math.min(c.get('start'),...seats.filter(s=>s.state==='reserved').map(s=>s.until))};
  if(filled){
    update.items=confirmed.map(uid=>items.find(i=>i.ownerId===uid)!);
    update.page={...c.get('page'),preset:c.get('finalPreset')};
    update.status=c.get('paid')?'funded':'published';update.published=true;
    if(c.get('paid') && !c.get('creativeVersions') && !c.get('meta') && !c.get('tiktok')){
      update.adMode='automatic';update.adBooking='preparing';
      tx.create(c.ref.firestore.collection('campaignAdJobs').doc(c.id),{nextAttemptAt:now,attempt:0});
    }
  }else if(closed){update.status='expired';update.published=false;}
  tx.update(c.ref,update);
}
export async function updatePoolChoice(uid:string,c:FirebaseFirestore.DocumentSnapshot,tx:FirebaseFirestore.Transaction,interested:boolean){
  const ref=poolCollection().doc(poolKey(c.id,uid)), row=await tx.get(ref);
  if(!row.exists||!row.get('availableGenre'))throw seatError('Diese Vormerkung wurde bereits für eine weitere Einladung verwendet.');
  const seats=seatsOf(c),s=seats.find(v=>v.uid===uid);
  if(!s||s.state!=='pool')throw seatError('Kein verfügbarer Poolplatz.');
  s.nextRound=interested;
  if(!interested)s.state='declined';
  tx.update(ref,{interested,...(!interested&&{availableGenre:admin.firestore.FieldValue.delete()})});
  tx.update(c.ref,{seats});
  tx.set(c.ref.firestore.doc('users/'+uid+'/campaignInvitations/'+c.id),{state:s.state},{merge:true});
  return {state:s.state};
}
