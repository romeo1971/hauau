import * as admin from 'firebase-admin';
import {randomInt} from 'crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {mediaKey,sourceVersion} from './mediaPricing';

export {sourceVersion};
export const reservationDay = 24 * 60 * 60 * 1000;
// Stable IDs are persisted on requests, seats and future-round candidates.
// Keep this set within one Firestore "in" query for the complete pool.
export const campaignGenreTerms: Record<string, string[]> = {
  pop: ['pop', 'synthpop', 'kpop', 'k pop'],
  hiphop: ['hip hop', 'hiphop', 'rap', 'trap'],
  electronic: ['elektro', 'electro', 'elektronik', 'electronic', 'electronica', 'edm', 'techno'],
  rock: ['rock', 'indie', 'alternative', 'hardrock'],
  jazz: ['jazz', 'soul', 'swing'],
  classical: ['klassik', 'classical', 'orchestra', 'orchester', 'kammermusik', 'symphony', 'sinfonie'],
  schlager: ['schlager', 'partyschlager'], disco: ['disco', 'nu disco', 'italodisco'],
  dance: ['dance', 'eurodance', 'dancepop'], house: ['house', 'deep house', 'tech house'],
  techno: ['techno', 'hardtechno'], trance: ['trance', 'psytrance'],
  drumandbass: ['drum and bass', 'drum bass', 'drum n bass', 'dnb', 'drumandbass'],
  metal: ['metal', 'heavy metal', 'metalcore'], punk: ['punk', 'punkrock'],
  blues: ['blues'], country: ['country', 'americana'], reggae: ['reggae', 'dub'],
  reggaeton: ['reggaeton'], latin: ['latin', 'latino', 'salsa', 'bachata', 'merengue'],
  afrobeat: ['afrobeat', 'afrobeats', 'afro beat'], rnb: ['rnb', 'r b', 'rhythm and blues'],
  funk: ['funk'], gospel: ['gospel'], folk: ['folk', 'folklore'],
  ambient: ['ambient', 'soundscape'], soundtrack: ['filmmusik', 'film score', 'soundtrack', 'ost'],
  other: [],
};
export const campaignGenres = Object.keys(campaignGenreTerms);
type State = 'invited'|'waiting'|'reserved'|'paid'|'declined'|'expired'|'pool';
export interface Seat {uid:string; state:State; until:number; sequence:number; nextRound:boolean; positions?:number[];
  onDeadline?:{at:number;position:number}}
export interface Candidate {avatarId:string; mediaId:string; documentId:string; mediaType:string; ownerId:string;
  name:string; owner:string; version:string; positions?:number[]; picture?:string; tags?:string[]}
export const initialSeat=(uid:string):Seat=>({uid,state:'invited',until:0,sequence:0,nextRound:false});
export const isRound=(c:FirebaseFirestore.DocumentSnapshot)=>Number.isInteger(c.get('seatLimit'));
export function seatsOf(c:FirebaseFirestore.DocumentSnapshot,now=Date.now()){
  const seats=(c.get('seats') as Seat[]).map(s=>({...s}));
  // The FIFO successor was fixed before the deadline. Invitations and
  // checkout can therefore use the entire day even before the next cron run.
  const deadline=c.get('deadline');
  if(c.get('status')==='recruiting'&&c.get('paid')&&c.get('positioned')&&
      deadline+reservationDay===c.get('start')&&now>=deadline){
    for(const seat of seats){
      const plan=seat.onDeadline;
      if(seat.state!=='waiting'||!plan||plan.at!==deadline)continue;
      const owner=candidatesOf(c).find(item=>item.positions?.includes(plan.position))?.ownerId;
      if(!seats.some(s=>s.uid===owner&&s.state==='invited')||
         seats.some(s=>['reserved','paid'].includes(s.state)&&s.positions?.includes(plan.position)))continue;
      seat.state='reserved';seat.positions=[plan.position];seat.until=deadline+reservationDay;
    }
  }
  return seats;
}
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
  const unanswered:number[]=[];
  const proposals=(uid:string)=>items.filter(i=>i.ownerId===uid).flatMap(i=>i.positions||[]);
  for(const seat of seats){
    if(seat.state==='paid'||seat.state==='reserved'){
      for(const n of seat.positions||[])free.delete(n);
    }else if(seat.state==='waiting'||(seat.state==='invited'&&now<deadline)){
      for(const n of proposals(seat.uid)){
        free.delete(n);
        if(seat.state==='invited'&&paid&&deadline+reservationDay===start)unanswered.push(n);
      }
    }
  }
  unanswered.sort((a,b)=>a-b);
  for(const seat of seats.filter(s=>s.state==='waiting').sort((a,b)=>a.sequence-b.sequence)){
    const assigned=proposals(seat.uid);
    if(!assigned.length){
      const next=free.values().next();
      if(next.done){
        const position=unanswered.shift();
        if(position!==undefined)seat.onDeadline={at:deadline,position};
        continue;
      }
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
// Only a confirmed erasure removes someone from an existing waitlist. A
// short-lived deletion reservation may still be cancelled by the applicant.
export async function invitationRecipients(tx:FirebaseFirestore.Transaction,db:FirebaseFirestore.Firestore,owners:string[]){
  const ids=[...new Set(owners)];
  const jobs=ids.length?await tx.getAll(...ids.map(uid=>db.collection('accountErasures').doc(uid)),{fieldMask:['phase']}):[];
  return new Set(ids.filter((_,i)=>!jobs[i].exists));
}
// One transaction owns availability, inbox updates, pool membership and the public lineup.
export function writeSeats(tx:FirebaseFirestore.Transaction,c:FirebaseFirestore.DocumentSnapshot,seats:Seat[],now:number,recipients:Set<string>,close=false){
  const limit=capacity(c.get('seatLimit')),items=candidatesOf(c),was=c.get('seats') as Seat[];
  const positioned=c.get('positioned')===true;
  // An erased applicant cannot move off the waitlist into a new reservation.
  // Keep paid seats and outstanding reservations for payment reconciliation.
  for(const seat of seats){
    // Recompute on every pre-deadline answer. A deleted standby owner
    // cannot acquire a new seat from a provisional assignment.
    if(seat.onDeadline&&seat.state==='reserved'&&!recipients.has(seat.uid)){
      seat.state='expired';seat.until=0;delete seat.positions;
    }
    delete seat.onDeadline;
    if(!recipients.has(seat.uid)&&['invited','waiting'].includes(seat.state))seat.state='expired';
  }
  if(positioned)occupyPositions(seats,items,limit,now,c.get('paid'),c.get('start'),c.get('deadline'));
  else occupy(seats,limit,now,c.get('paid'),c.get('start'));
  const confirmed=seats.filter(s=>s.state==='paid').sort((a,b)=>a.sequence-b.sequence).map(s=>s.uid);
  const lineup=positioned?confirmedLineup(seats,items,limit):confirmed.map(uid=>items.find(i=>i.ownerId===uid)!);
  const creatorOrder=!!c.get('creatorLandingId');
  const filled=lineup.length===limit, closed=!filled&&close&&(creatorOrder||now>=c.get('start'))&&!seats.some(s=>s.state==='reserved');
  for(const s of creatorOrder?[]:seats){
    if(!recipients.has(s.uid))continue;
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
