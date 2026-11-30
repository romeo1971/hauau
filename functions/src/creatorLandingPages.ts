import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import {campaignRef,currentItems,design,problem,stamp} from './campaignOffers';
import {sourceVersion} from './campaignSeats';
import {MediaOffer,MediaType,campaignPrice,mediaFolders,mediaKey,readMediaOffer,validMediaId} from './mediaPricing';
import {sourcePath} from './mediaMoment';
import {productQuestions} from './preparedContent';
import {projectPublicAvatar,releasedAvatarName} from './publicAvatarDirectory';
import {isLandingLocale,translateLanding} from './campaignTranslation';
import {separatePreviewUrl} from './mediaTimeline';

type Tx=FirebaseFirestore.Transaction;
type Doc=FirebaseFirestore.DocumentSnapshot;
type Item={avatarId:string;mediaId:string;documentId:string;mediaType:MediaType;version:string};
type Slot=(Item&{name:string})|null;
const drafts=(uid:string)=>admin.firestore().doc('users/'+uid).collection('creatorLandingPages');
const master=()=>admin.firestore().doc('campaignTemplates/showcase-master-text-v1');
const revisionConflict=()=>new HttpsError('aborted','Der Entwurf wurde inzwischen geändert. Bitte erneut öffnen.');
const denied=()=>new HttpsError('permission-denied','Eigener Avatar erforderlich.');

function masterCopy(doc:Doc){
  const page=doc.get('page');
  return {lead:page?.look?.lead||'Exklusive Medien mit',accentText:page?.look?.accentText||'Geschichte, Stimme und Herz.',
    description:page?.description||'Direkt vom Creator. Echt. Persönlich. Einzigartig.'};
}
function publishedDesign(page:FirebaseFirestore.DocumentData,defaults:ReturnType<typeof masterCopy>):FirebaseFirestore.DocumentData{
  return {...page,description:page.description||defaults.description,look:{...page.look,
    lead:page.look?.lead||defaults.lead,accentText:page.look?.accentText||defaults.accentText}};
}
async function ownAvatar(tx:Tx,uid:string,id:unknown){
  if(!validMediaId(id))throw denied();
  const avatar=await tx.get(admin.firestore().collection('avatars').doc(id));
  if(!avatar.exists||avatar.get('deleting')||avatar.get('userId')!==uid)throw denied();
  return avatar;
}
function ownRows(uid:string,avatarId:string,rows:unknown){
  if(!Array.isArray(rows)||rows.length<1||rows.length>4)throw problem('Ein bis vier Plätze auswählen.');
  return rows.map((r):Item|null=>{
    if(r===null)return null;
    if(!r||r.avatarId!==avatarId||!validMediaId(r.mediaId)||!validMediaId(r.documentId)||
      !Object.prototype.hasOwnProperty.call(mediaFolders,r.mediaType)||typeof r.version!=='string'||!/^[a-f0-9]{64}$/.test(r.version)||
      (r.ownerId!=null&&r.ownerId!==uid))throw problem('Bitte ein eigenes Medium aus der Liste auswählen.');
    return {avatarId,documentId:r.documentId,mediaId:r.mediaId,mediaType:r.mediaType,version:r.version};
  });
}
function refFields(o:MediaOffer){
  return {avatarId:o.avatarId,mediaId:o.mediaId,documentId:o.documentId,mediaType:o.mediaType,name:o.mediaName,version:sourceVersion(o)};
}
type FileQuestions=Awaited<ReturnType<typeof productQuestions>>;
function faqSignature(sets:(FileQuestions|null)[]){
  return mediaKey([JSON.stringify(sets.map(rows=>rows?.map(q=>[q.id,q.revision,q.audioVersion??null])??null))]);
}
async function ownerMediaRow(tx:Tx,offer:MediaOffer,withQuestions=true){
  const avatar=offer.avatar,o=campaignPrice(offer);
  const covers=o.mediaType==='audio'?(await tx.get(avatar.ref.collection(mediaFolders.audio).doc(o.documentId))).get('coverImages'):null;
  const firstCover=Array.isArray(covers)?[...covers].filter(c=>c?.thumbUrl||c?.url).sort((a,b)=>(a.index??0)-(b.index??0))[0]:null;
  const thumbnail=separatePreviewUrl(firstCover?.thumbUrl||firstCover?.url,o.mediaUrl)||separatePreviewUrl(o.thumbUrl,o.mediaUrl);
  return {...refFields(o),ownerId:o.sellerId,publicName:releasedAvatarName(projectPublicAvatar(avatar.id,avatar.data())),
    ...(thumbnail?.startsWith('https://')&&{thumbnail}),cents:o.cents,currency:o.currency,creditPriceEurCents:o.credits,
    questions:withQuestions?await productQuestions(tx,o):[]};
}

export async function creatorPages(uid:string,after:unknown){
  let q=drafts(uid).orderBy('updatedAt','desc').select('design.title','avatarId','revision','publishedRevision').limit(25);
  if(after!=null){
    const cursor=await drafts(uid).doc(campaignRef(after).id).get();
    if(!cursor.exists)throw problem('Unbekannte Seite.');
    q=q.startAfter(cursor);
  }
  const [docs,defaults]=await Promise.all([q.get(),master().get()]);
  return {items:docs.docs.map(d=>({id:d.id,title:d.get('design.title'),avatarId:d.get('avatarId'),
    revision:d.get('revision'),publishedRevision:d.get('publishedRevision')})),
    master:masterCopy(defaults),next:docs.size===25?docs.docs[24].id:null};
}

export async function creatorMedia(uid:string,data:any){
  const kinds=Object.keys(mediaFolders) as MediaType[],group=data.cursor?.group??0,after=data.cursor?.after;
  if(!Number.isInteger(group)||group<0||group>=kinds.length||(after!=null&&!validMediaId(after)))throw problem('Ungültige Medienseite.');
  return admin.firestore().runTransaction(async tx=>{
    const avatar=await ownAvatar(tx,uid,data.avatarId),mediaType=kinds[group];
    let q=avatar.ref.collection(mediaFolders[mediaType]).orderBy(admin.firestore.FieldPath.documentId()).limit(12);
    if(after)q=q.startAfter(after);
    const docs=await tx.get(q);
    const results=await Promise.all(docs.docs.map(async doc=>{
      if(typeof doc.get('url')!=='string'||!doc.get('url'))return null;
      try{
        const o=await readMediaOffer(tx,{avatarId:avatar.id,mediaType,documentId:doc.id,mediaId:doc.get('id')||doc.id});
        return sourcePath(o,o.mediaUrl)?await ownerMediaRow(tx,o):null;
      }catch(e){
        if(['failed-precondition','not-found','invalid-argument'].includes((e as HttpsError).code))return null;
        throw e;
      }
    }));
    return {items:results.filter(Boolean),next:docs.size===12?{group,after:docs.docs[11].id}:group+1<kinds.length?{group:group+1}:null};
  },{readOnly:true});
}

async function readDraft(tx:Tx,uid:string,id:unknown){
  const doc=await tx.get(drafts(uid).doc(campaignRef(id).id));
  if(!doc.exists)throw new HttpsError('not-found','Entwurf nicht gefunden.');
  await ownAvatar(tx,uid,doc.get('avatarId'));
  return doc;
}
export async function creatorDraft(uid:string,id:unknown){
  return admin.firestore().runTransaction(async tx=>{
    const doc=await readDraft(tx,uid,id);
    const rows=doc.get('items') as Slot[],items=await Promise.all(rows.map(async r=>{
      if(!r)return null;
      try{
        const o=await readMediaOffer(tx,r);
        if(o.sellerId===uid&&sourceVersion(o)===r.version)return await ownerMediaRow(tx,o);
      }catch(e){
        if(!['not-found','failed-precondition'].includes((e as HttpsError).code))throw e;
      }
      return {...r,unavailable:true};
    }));
    const fileFaqChanged=doc.get('includeQuestions')===true&&faqSignature(items.map(i=>i&&'questions' in i?i.questions:null))!==doc.get('faqSignature');
    return {id:doc.id,revision:doc.get('revision'),publishedRevision:doc.get('publishedRevision'),avatarId:doc.get('avatarId'),fileFaqChanged,
      items,design:doc.get('design'),includeQuestions:doc.get('includeQuestions')};
  },{readOnly:true});
}

export async function saveCreatorDraft(uid:string,data:any){
  const id=campaignRef(data.id).id,ref=drafts(uid).doc(id),expected=data.revision;
  const language=data.design?.language??'de',title=data.design?.title;
  if(typeof title!=='string'||!isLandingLocale(language)||!Number.isSafeInteger(expected)||expected<0||
    typeof data.includeQuestions!=='boolean')throw problem('Ungültiger Entwurf.');
  const page={...design({...data.design,title:title.trim()||'Entwurf'}),title:title.trim().slice(0,180),language};
  const rows=ownRows(uid,data.avatarId,data.items);
  const signature=mediaKey([data.avatarId,JSON.stringify(rows),JSON.stringify(page),String(data.includeQuestions)]);
  return ref.firestore.runTransaction(async tx=>{
    const doc=await tx.get(ref);
    await ownAvatar(tx,uid,data.avatarId);
    if(doc.exists&&doc.get('avatarId')!==data.avatarId)throw problem('Der Avatar eines gespeicherten Entwurfs kann nicht gewechselt werden.');
    const revision=doc.get('revision')||0,publishedRevision=doc.get('publishedRevision')||0;
    const selected=await Promise.all(rows.map(async row=>{
      if(!row)return null;
      const o=await readMediaOffer(tx,row);
      if(o.sellerId!==uid||sourceVersion(o)!==row.version||!sourcePath(o,o.mediaUrl))throw problem('Medium geändert. Bitte erneut auswählen.');
      return {item:refFields(o),questions:data.includeQuestions?await productQuestions(tx,o):null};
    }));
    const faq=data.includeQuestions?faqSignature(selected.map(row=>row?.questions??null)):null;
    const items=selected.map(row=>row?.item??null);
    if(doc.get('signature')===signature&&(doc.get('faqSignature')??null)===faq&&(revision===expected||revision===expected+1))return {id,revision,publishedRevision};
    if(revision!==expected)throw revisionConflict();
    tx.set(ref,{avatarId:data.avatarId,items,signature,faqSignature:faq,design:page,includeQuestions:data.includeQuestions,
      revision:revision+1,publishedRevision,updatedAt:stamp()});
    return {id,revision:revision+1,publishedRevision};
  });
}

export async function publishCreator(uid:string,data:any){
  const ref=campaignRef(data.id),url='/promotion.html?campaign='+encodeURIComponent(ref.id);
  return ref.firestore.runTransaction(async tx=>{
    const doc=await readDraft(tx,uid,ref.id);
    const revision=doc.get('revision'),rows=doc.get('items') as Slot[],rawPage=doc.get('design');
    if(revision!==data.revision)throw revisionConflict();
    if(!rawPage.title||rows.some(r=>!r))throw problem('Titel und alle vorgesehenen Plätze vor der Veröffentlichung ausfüllen.');
    const [live,defaults]=await tx.getAll(ref,master());
    if(live.exists&&(live.get('pageKind')!=='creator'||live.get('creator')!==uid||live.get('avatarId')!==doc.get('avatarId')))throw problem('Seitenadresse bereits vergeben.');
    const same=live.exists&&live.get('publishedRevision')===revision&&live.get('published')===true;
    if(!same&&live.get('creatorAdUntil')>Date.now())throw problem('Die veröffentlichte Version wird für einen laufenden Werbeauftrag verwendet.');
    const offers=await currentItems(tx,live,true,rows,true);
    if(offers.some(o=>o.sellerId!==uid||o.avatarId!==doc.get('avatarId')||!sourcePath(o,o.mediaUrl)))throw denied();
    if(same)return {id:ref.id,revision,publishedRevision:revision,url};
    if(doc.get('includeQuestions')&&doc.get('faqSignature')&&
        faqSignature(await Promise.all(offers.map(o=>productQuestions(tx,o))))!==doc.get('faqSignature'))throw revisionConflict();
    const items=offers.map(o=>({...refFields(o),ownerId:uid,owner:releasedAvatarName(projectPublicAvatar(o.avatarId,o.avatar.data()))}));
    const page=publishedDesign(rawPage,masterCopy(defaults)),signature=mediaKey([uid,doc.get('signature'),JSON.stringify(page),String(revision)]);
    // Self-published pages have no recruiting seats or expiry. Premium and seller
    // eligibility are checked against live data by the existing purchase flow.
    tx.set(ref,{pageKind:'creator',creator:uid,avatarId:doc.get('avatarId'),signature,page,items,
      publishedRevision:revision,published:true,status:'creatorPublished',paid:false,owners:[],confirmed:[],
      start:Date.now(),end:8_640_000_000_000_000,updatedAt:stamp()},{merge:true});
    tx.set(ref.collection('consents').doc(uid),{uid,signature,includeQuestions:doc.get('includeQuestions'),acceptedAt:stamp()});
    tx.update(doc.ref,{publishedRevision:revision});
    return {id:ref.id,revision,publishedRevision:revision,url};
  });
}

export async function creatorPreviewTranslation(uid:string,data:any){
  const scope=drafts(uid).doc(campaignRef(data.id).id);
  const allowed=await scope.firestore.runTransaction(async tx=>{
    const doc=await readDraft(tx,uid,scope.id);
    if(doc.get('revision')!==data.revision||doc.get('avatarId')!==data.avatarId)throw revisionConflict();
    const page=publishedDesign(doc.get('design'),masterCopy(await tx.get(master())));
    const texts=new Set<string>([page.title,page.look.lead,page.look.accentText,page.description]);
    const rows=doc.get('items') as Slot[];
    if(!rows.some(Boolean))throw problem('Bitte zuerst ein eigenes Medium belegen.');
    for(const row of rows){
      if(!row)continue;
      const o=await readMediaOffer(tx,row);
      if(o.sellerId!==uid||sourceVersion(o)!==row.version)throw revisionConflict();
      if(doc.get('includeQuestions'))for(const qa of await productQuestions(tx,o)){texts.add(qa.question);texts.add(qa.answer);}
    }
    return texts;
  },{readOnly:true});
  return translateLanding(scope,data.language,data.texts,allowed);
}
