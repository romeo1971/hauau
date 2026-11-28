import {createHash,randomUUID} from 'node:crypto';
import * as admin from 'firebase-admin';
import {HttpsError} from 'firebase-functions/v2/https';
import {activeProjectId} from './config';

// Language codes match lib/main.dart. The provider aliases follow the existing
// translation catalogue tooling, including separate Chinese scripts.
const landingLocales=new Set('en de es fr it pt ro ru sv pl cs da fi nl no hu el he ar fa hi bn id ms ta te th tr uk vi ja ko pa mr tl zh-Hans zh-Hant'.split(' '));
export const isLandingLocale=(language:unknown):language is string=>typeof language==='string'&&landingLocales.has(language);
const targets:Record<string,string>={'zh-Hans':'zh-CN','zh-Hant':'zh-TW',he:'iw'};

export async function translateLanding(scope:FirebaseFirestore.DocumentReference,language:unknown,input:unknown,allowed?:Set<string>){
  if(!isLandingLocale(language)||!Array.isArray(input)||input.length>43||
    input.some(s=>typeof s!=='string'||!s.trim()||s.length>20000))throw new HttpsError('invalid-argument','Invalid landing text.');
  const texts=[...new Set<string>(input)];
  if(allowed&&texts.some(s=>!allowed.has(s)))throw new HttpsError('failed-precondition','The landing page has changed.');
  if(!texts.length)return {translations:[]};
  const db=scope.firestore,refs=texts.map(text=>scope.collection('landingTranslations').doc(language+'-'+createHash('sha256').update(text).digest('hex')));
  const claim=randomUUID();
  // Validate visibility and the approved source before every cache lookup.
  const cached=await db.runTransaction(async tx=>{
    const docs=await tx.getAll(...refs);
    if(docs.some(d=>!d.get('text')&&d.get('until')>Date.now()))throw new HttpsError('aborted','Translation in progress.');
    for(const doc of docs)if(!doc.get('text'))tx.set(doc.ref,{claim,until:Date.now()+55000});
    return docs.map(d=>d.get('text') as string|undefined);
  });
  const pending=texts.map((_,i)=>i).filter(i=>!cached[i]);
  if(pending.length){
    try{
      const token=await admin.app().options.credential!.getAccessToken();
      const url='https://translation.googleapis.com/v3/projects/'+activeProjectId()+'/locations/global:translateText';
      const batches:number[][]=[];
      let batch:number[]=[],size=0;
      for(const i of pending){
        if(size+texts[i].length>28000){batches.push(batch);batch=[];size=0;}
        batch.push(i);size+=texts[i].length;
      }
      if(batch.length)batches.push(batch);
      const timeout=AbortSignal.timeout(35000);
      await Promise.all(batches.map(async indices=>{
        const response=await fetch(url,{method:'POST',signal:timeout,headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},
          body:JSON.stringify({contents:indices.map(i=>texts[i]),targetLanguageCode:targets[language]||language,mimeType:'text/plain'})});
        if(!response.ok)throw Error('Translation unavailable');
        const data=await response.json() as {translations?:{translatedText:string}[]};
        if(data.translations?.length!==indices.length)throw Error('Incomplete translation');
        for(const [n,i] of indices.entries()){
          const value=data.translations[n]?.translatedText;
          if(typeof value!=='string'||!value.trim())throw Error('Missing translation');
          cached[i]=value;
        }
      }));
    }finally{
      await db.runTransaction(async tx=>{
        const docs=await tx.getAll(...pending.map(i=>refs[i]));
        docs.forEach((doc,n)=>{
          if(doc.get('claim')!==claim)return;
          const value=cached[pending[n]];
          if(value)tx.set(doc.ref,{text:value});else tx.delete(doc.ref);
        });
      });
    }
  }
  const translated=new Map(texts.map((text,i)=>[text,cached[i]]));
  return {translations:input.map(text=>translated.get(text))};
}
