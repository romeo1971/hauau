import * as admin from 'firebase-admin';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {createHash} from 'crypto';
import {verifiedSellerEmail} from './sellerOnboarding';
import {hasSellerFeeConsent,legacySellerFeeVersion,sellerFeeVersion,sellerFeeTextLocale} from './sellerFees';

export type SellerDisclosure = {
  kind:'private'|'trader'; name:string; revision:string;
  street?:string; postalCode?:string; city?:string; country?:string; email?:string; phone?:string; register?:string;
};

// Only these deliberately published fields may leave the seller's profile.
export function publicSeller(value:unknown): SellerDisclosure | null {
  if(!value || typeof value!=='object')return null;
  const raw=value as Record<string,unknown>;
  const text=(key:string,max:number)=>{
    const v=raw[key];return typeof v==='string' && v.trim().length<=max && !/[\x00-\x1f\x7f]/.test(v)?v.trim():'';
  };
  const kind=raw.kind, name=text('name',150);
  if((kind!=='trader' && kind!=='private') || !name)return null;
  const party:Omit<SellerDisclosure,'revision'>={kind,name};
  if(kind==='trader'){
    const street=text('street',180),postalCode=text('postalCode',24),city=text('city',100),country=text('country',100);
    const email=text('email',254),phone=text('phone',50),register=text('register',220);
    if(!street||!postalCode||!city||!country||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\+?[0-9 ()/.-]{4,50}$/.test(phone)) return null;
    Object.assign(party,{street,postalCode,city,country,email,phone},register?{register}:{});
  }
  const revision=createHash('sha256').update(JSON.stringify(party)).digest('hex');
  return {...party,revision};
}

export function quotedSeller(profile:FirebaseFirestore.DocumentData|undefined,revision:unknown) {
  const party=publicSeller(profile?.sellerDisclosure);
  if (!party || party.revision!==revision) throw new HttpsError('failed-precondition','Seller details changed. Reopen the offer.',{reason:'seller_changed'});
  return party;
}

export const setSellerDisclosure=onCall({region:'us-central1'},async({auth,data})=>{
  if(!auth)throw new HttpsError('unauthenticated','Sign in.');
  const party=publicSeller(data?.party);
  if(party?.kind!=='trader' || data?.publish!==true) throw new HttpsError('invalid-argument','Confirm complete seller information.');
  const profile=admin.firestore().collection('users').doc(auth.uid);
  return profile.firestore.runTransaction(async tx=>{
    const current=await tx.get(profile);
    if(!current.exists) throw new HttpsError('not-found','Profile unavailable.');
    await verifiedSellerEmail(auth.uid,party.email);
    const previous=publicSeller(current.get('sellerDisclosure'));
    const stored=current.get('sellerDeclaration');
    const receipts=profile.collection('sellerDeclarations');
    // Restoring a profile document does not remove its declaration receipts.
    const declaration=stored ?? (await tx.get(receipts.orderBy('at','desc').limit(1))).docs[0]?.data();
    const sameParty=declaration?.version==='seller-professional-v1' &&
      declaration.name===party.name && (declaration.register??'')===(party.register??'');
    const previousFees=hasSellerFeeConsent(current.data())?stored.feeVersion:undefined;
    const feeVersion=previousFees===sellerFeeVersion||data.fees?.version===sellerFeeVersion?sellerFeeVersion:
      previousFees===legacySellerFeeVersion||data.fees?.version===legacySellerFeeVersion?legacySellerFeeVersion:sellerFeeVersion;
    const needsConsent=previousFees!==feeVersion;
    if(stored && sameParty && previous?.revision===party.revision && !needsConsent)return {revision:party.revision};
    if((previous?.revision??null)!==(data.previousRevision??null))throw new HttpsError('aborted','Seller details changed.');
    const at=admin.firestore.FieldValue.serverTimestamp();
    if(declaration && !sameParty)
      throw new HttpsError('failed-precondition','The confirmed legal seller cannot be changed.');
    const feeReceipt=profile.collection('sellerFeeDeclarations').doc(feeVersion);
    if(needsConsent && !(await tx.get(feeReceipt)).exists){
      const input=data.fees;
      const locale=sellerFeeTextLocale(input?.locale,input?.text,feeVersion);
      if(input?.version!==feeVersion || input.accepted!==true || !locale)
        throw new HttpsError('failed-precondition','Bitte bestätige die Verkaufsgebühren.');
      tx.create(feeReceipt,{uid:auth.uid,name:party.name,version:feeVersion,accepted:true,
        ...(feeVersion===sellerFeeVersion&&{negotiatedLicenseRates:'per_society_download_type_and_billing_country'}),
        commissionPercent:10,minimumCommissionCents:7,paymentFees:'allocated_actual_stripe_fee',gema:'as_applicable',
        commissionRounding:'ceil_minor_unit_per_seller_basket',minimumScope:'seller_subtotal',minimumFxRate:'pre_checkout_ecb',
        licenseRounding:'sum_exact_work_royalties_then_ceil_per_seller',
        roundingDifference:'additional_platform_fee',textHash:createHash('sha256').update(input.text).digest('hex'),
        statement:feeVersion===sellerFeeVersion?input.text:"Ich akzeptiere die folgenden Abzüge vom Verkaufserlös. hauau erhält 10 % der Bruttosumme der Artikel des jeweiligen Verkäufers im Warenkorb, mindestens 0,07 €. GEMA-Beträge und Mindestvergütungen werden je Werk berechnet. Pro Verkäufer werden Provision und Lizenzsumme jeweils einmal auf volle Cent aufgerundet. Die GEMA erhält den exakten Lizenzbetrag. Rundungsdifferenzen erhält hauau. Die tatsächliche Stripe-Zahlungsgebühr wird im Verhältnis der Verkaufssummen auf die Verkäufer verteilt. Für die Umrechnung des Mindestbetrags gilt der vor dem Checkout festgelegte EZB-Kurs.",
        locale,text:input.text,at});
    }
    if(!declaration){
      const input=data.declaration;
      if(input?.version!=='seller-professional-v1' || input.accepted!==true ||
        typeof input.text!=='string' || input.text.length<15 || input.text.length>1500 ||
        typeof input.locale!=='string' || !/^[a-z]{2}(-[A-Za-z]+)?$/.test(input.locale))
        throw new HttpsError('failed-precondition','Confirm the professional seller declaration.');
      const receipt=receipts.doc();
      const evidence={uid:auth.uid,accepted:true,version:input.version,locale:input.locale,text:input.text,
        statement:'Ich bestätige, dass ich auf hauau im Rahmen meiner selbstständigen beruflichen oder gewerblichen Tätigkeit verkaufe oder dazu berechtigt bin, für das angegebene Unternehmen zu verkaufen.',
        name:party.name,register:party.register??'',receipt:receipt.id,at};
      tx.create(receipt,evidence);
      tx.update(profile,{sellerDeclaration:{...evidence,feeVersion}});
    }else if(!stored || needsConsent){
      tx.update(profile,{sellerDeclaration:{...declaration,feeVersion}});
    }
    tx.update(profile,{sellerDisclosure:party,sellerDisclosureConfirmedAt:at});
    return {revision:party.revision};
  });
});
