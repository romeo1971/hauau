import * as admin from 'firebase-admin';
import {randomInt} from 'crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {mediaKey,MediaOffer} from './mediaPricing';

export const sourceVersion=(o:Pick<MediaOffer,'key'|'sellerId'|'mediaUrl'|'sourceCreatedAt'>)=>mediaKey([o.key,o.sellerId,o.mediaUrl,o.sourceCreatedAt.seconds.toString(),o.sourceCreatedAt.nanoseconds.toString()]);
export const reservationDay = 24 * 60 * 60 * 1000;
export const campaignGenres = ['pop','hiphop','electronic','rock','jazz','classical'];
type State = 'invited'|'waiting'|'reserved'|'paid'|'declined'|'expired'|'pool';
export interface Seat {uid:string; state:State; until:number; sequence:number; nextRound:boolean; positions?:number[]}
export interface Candidate {avatarId:string; mediaId:string; documentId:string; mediaType:string; ownerId:string;
  name:string; owner:string; version:string; positions?:number[]; picture?:string; tags?:string[]}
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
export function validatePositions(items:{ownerId:string;positions?:number[]}[],limit:number){
  const used=new Set<number>(),standby=new Set<string>(),planned=new Set<string>();
  for(const item of items){
    if(!Array.isArray(item.positions)||item.positions.length>limit)throw seatError('Platzzuordnung prüfen.');
    if(!item.positions.length){
      if(standby.has(item.ownerId))throw seatError('Ein Nachrückmedium je Owner auswählen.');
      standby.add(item.ownerId);
    }else planned.add(item.ownerId);
    for(const n of item.positions){
      if(!Number.isInteger(n)||n<1||n>limit||used.has(n))throw seatError('Jeder Platz benötigt genau eine gültige Zuordnung.');
      used.add(n);
    }
  }
  if([...standby].some(uid=>planned.has(uid)))throw seatError('Owner mit fest eingeplanten Medien benötigen keinen Nachrückplatz.');
}

export function ownerQuote(c:FirebaseFirestore.DocumentSnapshot,uid:string){
  const files=c.get('positioned')?candidatesOf(c).filter(i=>i.ownerId===uid):[];
  const quantity=Math.max(1,files.reduce((n,i)=>n+(i.positions?.length||0),0));
  const ownerBudget=c.get('ownerBudget')*quantity,ownerFee=c.get('ownerFee')*quantity;
  return {quantity,ownerBudget,ownerFee,net:ownerBudget+ownerFee};
}
export function invitationMedia(items:Candidate[]){
  return items.map(i=>i.name+(i.positions?.length?' · '+i.positions.map(n=>'Platz '+n).join(', '):''));
}

// Keep numbered invitations together. Standby owners may take an unassigned position
// or a position released by a decline, expired reservation or unanswered invitation.
export function occupyPositions(seats:Seat[],items:Candidate[],limit:number,now:number,paid:boolean,start:number,deadline:number){
  if(now>=start||(paid&&now+reservationDay>start))return;
  const free=new Set(Array.from({length:limit},(_,n)=>n+1));
  const proposals=(uid:string)=>items.filter(i=>i.ownerId===uid).flatMap(i=>i.positions||[]);
  for(const seat of seats){
    if(seat.state==='paid'||seat.state==='reserved'){
      for(const n of seat.positions||[])free.delete(n);
    }else if(seat.state==='waiting'||(seat.state==='invited'&&now<deadline)){
      for(const n of proposals(seat.uid))free.delete(n);
    }
  }
  for(const seat of seats.filter(s=>s.state==='waiting').sort((a,b)=>a.sequence-b.sequence)){
    const assigned=proposals(seat.uid);
    if(!assigned.length){
      const next=free.values().next();
      if(next.done)continue;
      assigned.push(next.value);free.delete(next.value);
    }
    seat.positions=assigned.sort((a,b)=>a-b);
    seat.state=paid?'reserved':'paid';seat.until=paid?now+reservationDay:0;
  }
}

export function confirmedLineup(seats:Seat[],items:Candidate[],limit:number):Candidate[]{
  const lineup=Array<Candidate|null>(limit).fill(null);
  for(const seat of seats.filter(s=>s.state==='paid')){
    const own=items.filter(i=>i.ownerId===seat.uid);
    for(const n of seat.positions||[]){
      const file=own.find(i=>i.positions?.includes(n))||own.find(i=>!i.positions?.length);
      if(!file||n<1||n>limit||lineup[n-1])throw seatError('Ungültige bestätigte Platzzuordnung.');
      lineup[n-1]=file;
    }
  }
  return lineup.filter((item):item is Candidate=>item!==null);
}
function poolEntries(c:FirebaseFirestore.DocumentSnapshot,uid:string){
  return candidatesOf(c).filter(i=>i.ownerId===uid).map((item,n)=>({
    item,ref:poolCollection().doc(n?mediaKey([c.id,uid,item.version]):poolKey(c.id,uid))
  }));
}
function writePool(tx:FirebaseFirestore.Transaction,c:FirebaseFirestore.DocumentSnapshot,seat:Seat){
  for(const {ref,item} of poolEntries(c,seat.uid)){
    tx.set(ref,{source:c.id,item,genre:c.get('genre'),availableGenre:c.get('genre'),
      interested:seat.nextRound,updatedAt:admin.firestore.FieldValue.serverTimestamp()});
  }
}
// One transaction owns availability, inbox updates, pool membership and the public lineup.
export function writeSeats(tx:FirebaseFirestore.Transaction,c:FirebaseFirestore.DocumentSnapshot,seats:Seat[],now:number,close=false){
  const limit=capacity(c.get('seatLimit')),items=candidatesOf(c),was=seatsOf(c);
  const positioned=c.get('positioned')===true;
  if(positioned)occupyPositions(seats,items,limit,now,c.get('paid'),c.get('start'),c.get('deadline'));
  else occupy(seats,limit,now,c.get('paid'),c.get('start'));
  const confirmed=seats.filter(s=>s.state==='paid').sort((a,b)=>a.sequence-b.sequence).map(s=>s.uid);
  const lineup=positioned?confirmedLineup(seats,items,limit):confirmed.map(uid=>items.find(i=>i.ownerId===uid)!);
  const creatorOrder=!!c.get('creatorLandingId');
  const filled=lineup.length===limit, closed=!filled&&close&&(creatorOrder||now>=c.get('start'))&&!seats.some(s=>s.state==='reserved');
  for(const s of creatorOrder?[]:seats){
    if((filled||closed)&&s.state!=='declined'&&s.state!=='paid'){
      s.state='pool';s.until=0;writePool(tx,c,s);
    }
    const before=was.find(prior=>prior.uid===s.uid);
    if(before?.state!==s.state||before?.until!==s.until){
      const title=s.state==='reserved'?(s.positions&&s.positions.length>1?'Deine '+s.positions.length+' Plätze sind 24 Stunden reserviert':'Dein Platz ist 24 Stunden reserviert'):s.state==='pool'?'Kampagnenauswahl abgeschlossen':c.get('page').title;
      tx.set(c.ref.firestore.doc('users/'+s.uid+'/campaignInvitations/'+c.id),{
        title,media:invitationMedia(items.filter(i=>i.ownerId===s.uid)),state:s.state,reservedUntil:s.until,createdAt:admin.firestore.FieldValue.serverTimestamp()
      },{merge:true});
    }
  }
  const update:FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>={seats,confirmed,
    nextSeatAt:filled||closed?admin.firestore.FieldValue.delete():Math.min(c.get('start'),...(positioned&&now<c.get('deadline')?[c.get('deadline')]:[]),...seats.filter(s=>s.state==='reserved').map(s=>s.until))};
  if(filled){
    update.items=lineup;
    if(!creatorOrder)update.page={...c.get('page'),preset:c.get('finalPreset')};
    update.status=c.get('paid')?'funded':'published';update.published=true;
    if(c.get('paid') && !c.get('creativeVersions') && !c.get('meta') && !c.get('tiktok')){
      update.adMode='automatic';update.adBooking='preparing';
      tx.create(c.ref.firestore.collection('campaignAdJobs').doc(c.id),{nextAttemptAt:now,attempt:0});
    }
  }else if(closed){update.status='expired';update.published=false;}
  tx.update(c.ref,update);
}
export async function updatePoolChoice(uid:string,c:FirebaseFirestore.DocumentSnapshot,tx:FirebaseFirestore.Transaction,interested:boolean){
  const entries=poolEntries(c,uid);
  const rows=entries.length?await tx.getAll(...entries.map(e=>e.ref)):[];
  const available=rows.filter(row=>row.exists&&row.get('availableGenre'));
  if(!available.length)throw seatError('Diese Vormerkung wurde bereits für eine weitere Einladung verwendet.');
  const seats=seatsOf(c),s=seats.find(v=>v.uid===uid);
  if(!s||s.state!=='pool')throw seatError('Kein verfügbarer Poolplatz.');
  s.nextRound=interested;
  if(!interested)s.state='declined';
  for(const row of available)tx.update(row.ref,{interested,...(!interested&&{availableGenre:admin.firestore.FieldValue.delete()})});
  tx.update(c.ref,{seats});
  tx.set(c.ref.firestore.doc('users/'+uid+'/campaignInvitations/'+c.id),{state:s.state},{merge:true});
  return {state:s.state};
}
