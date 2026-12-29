import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';

// Languages offered in the landing page picker, including Tamil.
const landingLocales=new Set('en de es fr it pt ro ru sv pl cs da fi nl no hu el he ar fa hi bn id ms ta te th tr uk vi ja ko pa mr tl zh-Hans zh-Hant'.split(' '));
export const isLandingLocale=(language:unknown):language is string=>typeof language==='string'&&landingLocales.has(language);

export async function translateLanding(scope:FirebaseFirestore.DocumentReference,language:unknown,input:unknown,allowed?:Set<string>){
  if(!isLandingLocale(language)||!Array.isArray(input)||input.length>43||
    input.some(s=>typeof s!=='string'||!s.trim()||s.length>20000))throw new HttpsError('invalid-argument','Invalid landing text.');
  const texts=[...new Set<string>(input)];
  if(allowed&&texts.some(s=>!allowed.has(s)))throw new HttpsError('failed-precondition','The landing page has changed.');
  if(!texts.length)return {translations:[]};
  const db=scope.firestore,refs=texts.map(text=>scope.collection('landingTranslations').doc(language+'-'+createHash('sha256').update(text).digest('hex')));
  // Older pages can still request an approved, already stored translation.
  // Never send text to a provider, reserve jobs or persist new copies.
  const docs=await db.getAll(...refs);
  const cached=docs.map(doc=>doc.get('text') as string|undefined);
  if(cached.some(value=>!value))throw new HttpsError('unavailable','Translation unavailable.');
  const translated=new Map(texts.map((text,i)=>[text,cached[i]]));
  return {translations:input.map(text=>translated.get(text))};
}
