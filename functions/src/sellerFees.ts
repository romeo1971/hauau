import {createHash} from 'crypto';
import textHashes from './sellerFeeTextHashes.json';
import negotiatedHashes from './negotiatedSellerFeeHashes.json';

export const sellerFeeVersion = 'seller-fees-v5';
export const legacySellerFeeVersion = 'seller-fees-v4';

export function hasNegotiatedFeeConsent(profile:FirebaseFirestore.DocumentData|undefined){
  return profile?.sellerDeclaration?.feeVersion===sellerFeeVersion;
}

export function hasSellerFeeConsent(profile: FirebaseFirestore.DocumentData | undefined) {
  return hasNegotiatedFeeConsent(profile)||profile?.sellerDeclaration?.feeVersion===legacySellerFeeVersion;
}

// A receipt binds the confirmed wording to the current fee policy and language.
export function sellerFeeTextLocale(locale: unknown, text: unknown,version:string=sellerFeeVersion): string | undefined {
  if (typeof locale !== 'string' || !/^[a-z]{2}(?:-[a-zA-Z0-9]{2,8}){0,3}$/.test(locale) ||
      typeof text !== 'string' || text.length > 3000) return undefined;
  const digest = createHash('sha256').update(text).digest('hex');
  return [locale, locale.split('-')[0], 'en'].find(code =>{
    if(version===sellerFeeVersion)return negotiatedHashes[code as keyof typeof negotiatedHashes]===digest;
    return version===legacySellerFeeVersion&&Object.prototype.hasOwnProperty.call(textHashes, code)&&
      textHashes[code as keyof typeof textHashes].includes(digest);
  });
}
