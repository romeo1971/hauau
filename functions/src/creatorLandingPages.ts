import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import {campaignRef,currentItems,design,problem,stamp} from './campaignOffers';
import {sourceVersion} from './campaignSeats';
import {MediaOffer,MediaType,mediaFolders,mediaKey,readMediaOffer,validMediaId} from './mediaPricing';
import {sourcePath} from './mediaMoment';
import {productQuestions} from './preparedContent';
import {projectPublicAvatar,releasedAvatarName} from './publicAvatarDirectory';
import {isLandingLocale,translateLanding} from './campaignTranslation';
import {separatePreviewUrl} from './mediaTimeline';
import sharp from 'sharp';
import {accountDeletionPending} from './stripeAccountOwner';

type Tx=FirebaseFirestore.Transaction;
type Doc=FirebaseFirestore.DocumentSnapshot;
type Item={avatarId:string;mediaId:string;documentId:string;mediaType:MediaType;version:string;caption?:string;poster?:string;enabled?:boolean;faqIds?:string[]};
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
function presentation(row:Item){
  return {...(row.caption&&{caption:row.caption}),...(row.poster&&{poster:row.poster})};
}
async function ownRows(uid:string,avatarId:string,rows:unknown,slotCount?:number){
  if(!Array.isArray(rows)||rows.length<1||rows.length>4)throw problem('Ein bis vier Plätze auswählen.');
  if(slotCount!==undefined&&(!Number.isInteger(slotCount)||slotCount<1||slotCount>4))throw problem('Ein bis vier Plätze auswählen.');
  return Promise.all(rows.map(async(r,i):Promise<Item|null>=>{
    if(r===null)return null;
    if(!r||r.avatarId!==avatarId||!validMediaId(r.mediaId)||!validMediaId(r.documentId)||
      !Object.prototype.hasOwnProperty.call(mediaFolders,r.mediaType)||typeof r.version!=='string'||!/^[a-f0-9]{64}$/.test(r.version)||
      (r.ownerId!=null&&r.ownerId!==uid))throw problem('Bitte ein eigenes Medium aus der Liste auswählen.');
    if(r.caption!==undefined&&(typeof r.caption!=='string'||r.caption.length>120))throw problem('Kurztext prüfen.');
    if(slotCount!==undefined){
      if(typeof r.enabled!=='boolean'||!Array.isArray(r.faqIds)||r.faqIds.length>5||
        !r.faqIds.every(validMediaId)||new Set(r.faqIds).size!==r.faqIds.length)throw problem('Medien- und FAQ-Freigaben prüfen.');
    }else if(r.enabled!==undefined||r.faqIds!==undefined)throw problem('Anzahl der Plätze fehlt.');
    if(r.poster!==undefined){
      if(r.mediaType==='image'||typeof r.poster!=='string'||r.poster.length>100000||
          !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(r.poster))throw problem('Vorschaubild prüfen.');
      const meta=await sharp(Buffer.from(r.poster.slice(23),'base64'),{limitInputPixels:640*640}).metadata().catch(()=>null);
      if(meta?.format!=='jpeg'||!meta.width||!meta.height||Math.max(meta.width,meta.height)>640)throw problem('Vorschaubild prüfen.');
    }
    return {avatarId,documentId:r.documentId,mediaId:r.mediaId,mediaType:r.mediaType,version:r.version,
      ...(slotCount!==undefined&&{enabled:i<slotCount&&r.enabled,faqIds:[...r.faqIds].sort()}),
      ...presentation({...r,caption:r.caption?.trim()})};
  }));
}
function refFields(o:MediaOffer){
  return {avatarId:o.avatarId,mediaId:o.mediaId,documentId:o.documentId,mediaType:o.mediaType,name:o.mediaName,version:sourceVersion(o)};
}
type FileQuestions=Awaited<ReturnType<typeof productQuestions>>;
// Repeated positions refer to the same file. Share their reads within one
// transaction, but apply each position's selection separately.
function questionsByFile(tx:Tx,asOf?:FirebaseFirestore.Timestamp){
  const reads=new Map<string,Promise<FileQuestions>>();
  return (offer:MediaOffer)=>{
    if(!reads.has(offer.key))reads.set(offer.key,productQuestions(tx,offer,asOf));
    return reads.get(offer.key)!;
  };
}
function activeRows(doc:Doc){
  const rows=doc.get('items') as Slot[],count=doc.get('slotCount');
  return count===undefined?rows:rows.filter((row,i)=>i<count&&row?.enabled===true);
}
function selectedFaqs(row:Item,questions:FileQuestions){
  const ids=row.faqIds;
  return ids===undefined?questions:questions.filter(q=>ids.includes(q.id));
}
// Legacy signatures also cover empty slots. Controlled drafts sign only the
// compact published order and only the questions enabled for each occurrence.
function faqSignature(rows:(Item|null)[],sets:(FileQuestions|null)[],controlled:boolean){
  const versions=rows.map((row,i)=>row&&sets[i]?selectedFaqs(row,sets[i]!).map(q=>[q.id,q.revision,q.audioVersion??null]):null);
  return mediaKey([JSON.stringify(controlled?versions.filter((_,i)=>rows[i]?.enabled===true):versions)]);
}
export async function landingThumbnail(tx:Tx,o:MediaOffer){
  const avatar=o.avatar;
  const covers=o.mediaType==='audio'?(await tx.get(avatar.ref.collection(mediaFolders.audio).doc(o.documentId))).get('coverImages'):null;
  const firstCover=Array.isArray(covers)?[...covers].filter(c=>c?.thumbUrl||c?.url).sort((a,b)=>(a.index??0)-(b.index??0))[0]:null;
  const url=separatePreviewUrl(firstCover?.thumbUrl||firstCover?.url,o.mediaUrl)||separatePreviewUrl(o.thumbUrl,o.mediaUrl);
  return url?.startsWith('https://')?url:null;
}
async function ownerMediaRow(tx:Tx,o:MediaOffer,withQuestions=true){
  const avatar=o.avatar,thumbnail=await landingThumbnail(tx,o);
  return {...refFields(o),ownerId:o.sellerId,publicName:releasedAvatarName(projectPublicAvatar(avatar.id,avatar.data())),
    ...(thumbnail&&{thumbnail}),cents:o.cents,currency:o.currency,creditPriceEurCents:o.credits,...(o.bundleOnly&&{bundleOnly:true}),
    questions:withQuestions?await productQuestions(tx,o):[]};
}

export async function creatorPages(uid:string,after:unknown){
  let q=drafts(uid).orderBy('updatedAt','desc').select('design.title','avatarId','revision','publishedRevision','paused').limit(25);
  if(after!=null){
    const cursor=await drafts(uid).doc(campaignRef(after).id).get();
    if(!cursor.exists)throw problem('Unbekannte Seite.');
    q=q.startAfter(cursor);
  }
  const [docs,defaults]=await Promise.all([q.get(),master().get()]);
  return {items:docs.docs.map(d=>({id:d.id,title:d.get('design.title'),avatarId:d.get('avatarId'),
    revision:d.get('revision'),publishedRevision:d.get('publishedRevision'),paused:d.get('paused')===true})),
    master:masterCopy(defaults),mediaDetails:true,slotControls:true,next:docs.size===25?docs.docs[24].id:null};
}

export async function creatorMedia(uid:string,data:any){
  const kinds=Object.keys(mediaFolders) as MediaType[],group=data.cursor?.group??0,after=data.cursor?.after;
  if(!Number.isInteger(group)||group<0||group>=kinds.length||(after!=null&&!validMediaId(after)))throw problem('Ungültige Medienseite.');
  const uploaded:Pick<Item,'mediaType'|'documentId'|'mediaId'>[]|undefined=data.uploaded;
  if(uploaded!==undefined&&(!Array.isArray(uploaded)||uploaded.length>12||uploaded.some(row=>
    !row||!kinds.includes(row.mediaType)||!validMediaId(row.documentId)||!validMediaId(row.mediaId))))throw problem('Ungültige Medienauswahl.');
  return admin.firestore().runTransaction(async tx=>{
    const avatar=await ownAvatar(tx,uid,data.avatarId),mediaType=kinds[group];
    const resolve=async({mediaType,documentId,mediaId}:Pick<Item,'mediaType'|'documentId'|'mediaId'>)=>{
      try{
        const o=await readMediaOffer(tx,{avatarId:avatar.id,mediaType,documentId,mediaId});
        return sourcePath(o,o.mediaUrl)?await ownerMediaRow(tx,o,uploaded===undefined):null;
      }catch(e){
        if(['failed-precondition','not-found','invalid-argument'].includes((e as HttpsError).code))return null;
        throw e;
      }
    };
    // New uploads have no file FAQs. Resolve exact document IDs in upload
    // order without walking the library or querying prepared answers.
    if(uploaded)return {items:(await Promise.all(uploaded.map(resolve))).filter(Boolean),next:null};
    let q=avatar.ref.collection(mediaFolders[mediaType]).orderBy(admin.firestore.FieldPath.documentId()).limit(12);
    if(after)q=q.startAfter(after);
    const docs=await tx.get(q);
    const results=await Promise.all(docs.docs.map(doc=>typeof doc.get('url')==='string'&&doc.get('url')
      ?resolve({mediaType,documentId:doc.id,mediaId:doc.get('id')||doc.id}):null));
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
    const rows=doc.get('items') as Slot[],controlled=doc.get('slotCount')!==undefined,slotCount=doc.get('slotCount')??rows.length;
    const offers=new Map<string,MediaOffer>(),files=new Map<string,ReturnType<typeof ownerMediaRow>>();
    const loaded=await Promise.all(rows.map(async r=>{
      if(!r)return null;
      try{
        const o=await readMediaOffer(tx,r);
        if(o.sellerId===uid&&sourceVersion(o)===r.version){
          offers.set(r.version,o);
          if(!files.has(o.key))files.set(o.key,ownerMediaRow(tx,o));
          return {...await files.get(o.key)!,...presentation(r)};
        }
      }catch(e){
        if(!['not-found','failed-precondition'].includes((e as HttpsError).code))throw e;
      }
      return {...r,unavailable:true};
    }));
    const questions=loaded.map(i=>i&&'questions' in i?i.questions:null);
    const fileFaqChanged=doc.get('includeQuestions')===true&&faqSignature(rows,questions,controlled)!==doc.get('faqSignature');
    // A legacy global opt-in is evidence for the saved questions only. Never
    // automatically enable new questions added to a file after that save.
    let legacy:(FileQuestions|null)[]=[];
    if(!controlled&&doc.get('includeQuestions')===true){
      if(!fileFaqChanged)legacy=questions;
      else if(doc.get('updatedAt')&&doc.get('faqSignature')){
        const asSaved=questionsByFile(tx,doc.get('updatedAt'));
        const saved=await Promise.all(rows.map(r=>r&&offers.has(r.version)?asSaved(offers.get(r.version)!):null));
        if(faqSignature(rows,saved,false)===doc.get('faqSignature'))legacy=saved;
      }
    }
    const items=loaded.map((item,i)=>{
      if(!item)return null;
      const enabled=i<slotCount&&(!controlled||rows[i]?.enabled===true);
      const ids=controlled?rows[i]?.faqIds??[]:legacy[i]?.map(q=>q.id)??[];
      return {...item,enabled,faqIds:questions[i]?ids.filter(id=>questions[i]!.some(q=>q.id===id)):ids};
    });
    return {id:doc.id,revision:doc.get('revision'),publishedRevision:doc.get('publishedRevision'),avatarId:doc.get('avatarId'),fileFaqChanged,
      items,slotCount,design:doc.get('design'),includeQuestions:doc.get('includeQuestions'),paused:doc.get('paused')===true,
      publishedQuestions:doc.get('publishedQuestions')??(doc.get('publishedRevision')===doc.get('revision')?doc.get('includeQuestions'):null)};
  },{readOnly:true});
}

export async function saveCreatorDraft(uid:string,data:any){
  const id=campaignRef(data.id).id,ref=drafts(uid).doc(id),expected=data.revision;
  const language=data.design?.language??'de',title=data.design?.title;
  const controlled=data.slotCount!==undefined;
  if(typeof title!=='string'||!isLandingLocale(language)||!Number.isSafeInteger(expected)||expected<0||
    (!controlled&&typeof data.includeQuestions!=='boolean'))throw problem('Ungültiger Entwurf.');
  const page={...design({...data.design,title:title.trim()||'Entwurf'},'creator'),title:title.trim().slice(0,180),language};
  const rows=await ownRows(uid,data.avatarId,data.items,data.slotCount);
  const includeQuestions=controlled?rows.some(row=>row?.enabled&&row.faqIds?.length):data.includeQuestions;
  const signature=mediaKey([data.avatarId,JSON.stringify(rows),JSON.stringify(page),String(includeQuestions),...(controlled?[String(data.slotCount)]:[])]);
  return ref.firestore.runTransaction(async tx=>{
    const doc=await tx.get(ref);
    await ownAvatar(tx,uid,data.avatarId);
    if(await accountDeletionPending(tx,uid))throw denied();
    if(doc.exists&&doc.get('avatarId')!==data.avatarId)throw problem('Der Avatar eines gespeicherten Entwurfs kann nicht gewechselt werden.');
    if(!controlled&&doc.get('slotCount')!==undefined)throw revisionConflict();
    const revision=doc.get('revision')||0,publishedRevision=doc.get('publishedRevision')||0;
    const byFile=questionsByFile(tx);
    const selected=await Promise.all(rows.map(async row=>{
      if(!row)return null;
      const o=await readMediaOffer(tx,row);
      if(o.sellerId!==uid||sourceVersion(o)!==row.version||!sourcePath(o,o.mediaUrl))throw problem('Medium geändert. Bitte erneut auswählen.');
      let questions:FileQuestions=[];
      if(controlled?row.faqIds?.length:includeQuestions){
        questions=await byFile(o);
        if(row.faqIds&&selectedFaqs(row,questions).length!==row.faqIds.length)throw problem('FAQ gehört nicht zu diesem Medium oder wurde geändert.');
      }
      const item={...refFields(o),...presentation(row),...(controlled&&{enabled:row.enabled,faqIds:row.faqIds})};
      return {item,questions};
    }));
    const faq=includeQuestions?faqSignature(rows,selected.map(row=>row?.questions??null),controlled):null;
    const items=selected.map(row=>row?.item??null);
    // Three WebPs and four posters can reach 940,000 bytes before text and
    // references. Reserve room for document metadata below Firestore's 1 MiB.
    if(page.look?.landscapeBackground&&Buffer.byteLength(JSON.stringify({design:page,items}))>1024*1024-8192)
      throw problem('Die Landingpage ist zu groß. Bitte kleinere Hintergrundbilder verwenden.');
    if(doc.get('signature')===signature&&(doc.get('faqSignature')??null)===faq&&(revision===expected||revision===expected+1))return {id,revision,publishedRevision};
    if(revision!==expected)throw revisionConflict();
    tx.set(ref,{avatarId:data.avatarId,items,signature,faqSignature:faq,design:page,includeQuestions,...(controlled&&{slotCount:data.slotCount}),
      revision:revision+1,publishedRevision,paused:doc.get('paused')===true,
      publishedQuestions:doc.get('publishedQuestions')??(publishedRevision&&publishedRevision===revision?doc.get('includeQuestions'):null),updatedAt:stamp()});
    return {id,revision:revision+1,publishedRevision};
  });
}

export async function publishCreator(uid:string,data:any){
  const ref=campaignRef(data.id),url='/promotion.html?campaign='+encodeURIComponent(ref.id);
  return ref.firestore.runTransaction(async tx=>{
    const doc=await readDraft(tx,uid,ref.id);
    if(await accountDeletionPending(tx,uid))throw denied();
    const revision=doc.get('revision'),rows=activeRows(doc),rawPage=doc.get('design'),controlled=doc.get('slotCount')!==undefined;
    if(revision!==data.revision)throw revisionConflict();
    if(!rows.length)throw problem('Vor der Veröffentlichung mindestens ein Medium einschalten.');
    if(!rawPage.title||rows.some(r=>!r))throw problem('Titel und alle vorgesehenen Plätze vor der Veröffentlichung ausfüllen.');
    const [live,defaults]=await tx.getAll(ref,master());
    if(live.exists&&(live.get('pageKind')!=='creator'||live.get('creator')!==uid||live.get('avatarId')!==doc.get('avatarId')||live.get('status')==='creatorDeleted'))throw problem('Seitenadresse bereits vergeben.');
    const same=live.exists&&live.get('publishedRevision')===revision&&live.get('published')===true;
    if(!same&&live.get('creatorAdUntil')>Date.now())throw problem('Die veröffentlichte Version wird für einen laufenden Werbeauftrag verwendet.');
    const offers=await currentItems(tx,live,true,rows,true);
    if(offers.some(o=>o.sellerId!==uid||o.avatarId!==doc.get('avatarId')||!sourcePath(o,o.mediaUrl)))throw denied();
    if(same)return {id:ref.id,revision,publishedRevision:revision,url};
    if(doc.get('includeQuestions')){
      const byFile=questionsByFile(tx);
      const questions=await Promise.all(offers.map((offer,i)=>{
        if(controlled&&!rows[i]?.faqIds?.length)return [];
        return byFile(offer);
      }));
      if(faqSignature(rows,questions,controlled)!==doc.get('faqSignature'))throw revisionConflict();
    }
    const items=offers.map((o,i)=>({...refFields(o),...presentation(rows[i]!),ownerId:uid,owner:releasedAvatarName(projectPublicAvatar(o.avatarId,o.avatar.data()))}));
    const page=publishedDesign(rawPage,masterCopy(defaults)),signature=mediaKey([uid,doc.get('signature'),JSON.stringify(page),String(revision)]);
    // Self-published pages have no recruiting seats or expiry. Premium and seller
    // eligibility are checked against live data by the existing purchase flow.
    const publication={pageKind:'creator',creator:uid,avatarId:doc.get('avatarId'),signature,page,items,slotControls:controlled,
      publishedRevision:revision,published:true,status:'creatorPublished',paid:false,owners:[],confirmed:[],
      start:Date.now(),end:8_640_000_000_000_000,updatedAt:stamp()};
    // Replace page as a whole so removed artwork disappears. Preserve separate
    // campaign fields such as creatorAdUntil on the same document.
    tx.set(ref,publication,{mergeFields:Object.keys(publication)});
    // Keep consent private and indexed by published position, not by file.
    tx.set(ref.collection('consents').doc(uid),{uid,signature,includeQuestions:doc.get('includeQuestions'),acceptedAt:stamp(),
      ...(controlled&&{faqBySlot:rows.map(row=>({ids:row?.faqIds??[]}))})});
    tx.update(doc.ref,{publishedRevision:revision,paused:false,publishedQuestions:doc.get('includeQuestions')});
    tx.set(ref.firestore.collection('creatorLandingStatus').doc(ref.id),{state:'live',revision});
    return {id:ref.id,revision,publishedRevision:revision,url};
  });
}

export async function withdrawCreator(uid:string,data:any,remove:boolean){
  const ref=campaignRef(data.id);
  return ref.firestore.runTransaction(async tx=>{
    const doc=await readDraft(tx,uid,ref.id);
    const revision=doc.get('revision'),publishedRevision=doc.get('publishedRevision')||0;
    if(data.revision!==revision||data.publishedRevision!==publishedRevision||(!remove&&!publishedRevision))throw revisionConflict();
    if(publishedRevision||doc.get('paused')){
      const live=await tx.get(ref);
      if(!live.exists||live.get('pageKind')!=='creator'||live.get('creator')!==uid||live.get('avatarId')!==doc.get('avatarId'))throw denied();
      if(live.get('published')!==!!publishedRevision||publishedRevision&&live.get('publishedRevision')!==publishedRevision)throw revisionConflict();
      if(live.get('creatorAdUntil')>Date.now())throw problem('Die Landingpage wird für einen laufenden Werbeauftrag verwendet.');
      const ads=await tx.get(ref.firestore.collection('timelineAds').where('pageId','==',ref.id).select('state','kind','remaining'));
      if(ads.docs.some(ad=>ad.get('kind')!=='circle'&&['active','paused','blocked'].includes(ad.get('state'))&&ad.get('remaining')!==0))
        throw problem('Bitte den laufenden Timeline-Werbeauftrag zuerst beenden.');
      // Keep the address reserved and retain transaction records. The private draft owns all editable data.
      tx.update(ref,{published:false,status:remove?'creatorDeleted':'creatorPaused',items:[],page:admin.firestore.FieldValue.delete(),updatedAt:stamp()});
      tx.set(ref.firestore.collection('creatorLandingStatus').doc(ref.id),{state:remove?'deleted':'paused',revision:revision+1});
    }
    if(remove)tx.delete(doc.ref);
    else tx.update(doc.ref,{publishedRevision:0,publishedQuestions:null,paused:true,revision:revision+1,updatedAt:stamp()});
    return {id:ref.id,revision:revision+1,publishedRevision:0};
  });
}

export async function creatorPreviewTranslation(uid:string,data:any){
  const scope=drafts(uid).doc(campaignRef(data.id).id);
  const allowed=await scope.firestore.runTransaction(async tx=>{
    const doc=await readDraft(tx,uid,scope.id);
    if(doc.get('revision')!==data.revision||doc.get('avatarId')!==data.avatarId)throw revisionConflict();
    const page=publishedDesign(doc.get('design'),masterCopy(await tx.get(master())));
    const texts=new Set<string>([page.title,page.look.lead,page.look.accentText,page.description]);
    const rows=activeRows(doc);
    if(!rows.some(Boolean))throw problem('Bitte zuerst ein eigenes Medium belegen.');
    const byFile=questionsByFile(tx);
    for(const row of rows){
      if(!row)continue;
      const o=await readMediaOffer(tx,row);
      if(o.sellerId!==uid||sourceVersion(o)!==row.version)throw revisionConflict();
      if(row.caption)texts.add(row.caption);
      if(doc.get('includeQuestions')&&row.faqIds?.length!==0)
        for(const qa of selectedFaqs(row,await byFile(o))){texts.add(qa.question);texts.add(qa.answer);}
    }
    return texts;
  },{readOnly:true});
  return translateLanding(scope,data.language,data.texts,allowed);
}
