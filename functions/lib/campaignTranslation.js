"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isLandingLocale = void 0;
exports.translateLanding = translateLanding;
const node_crypto_1 = require("node:crypto");
const https_1 = require("firebase-functions/v2/https");
// Languages offered in the landing page picker, including Tamil.
const landingLocales = new Set('en de es fr it pt ro ru sv pl cs da fi nl no hu el he ar fa hi bn id ms ta te th tr uk vi ja ko pa mr tl zh-Hans zh-Hant'.split(' '));
const isLandingLocale = (language) => typeof language === 'string' && landingLocales.has(language);
exports.isLandingLocale = isLandingLocale;
async function translateLanding(scope, language, input, allowed) {
    if (!(0, exports.isLandingLocale)(language) || !Array.isArray(input) || input.length > 43 ||
        input.some(s => typeof s !== 'string' || !s.trim() || s.length > 20000))
        throw new https_1.HttpsError('invalid-argument', 'Invalid landing text.');
    const texts = [...new Set(input)];
    if (allowed && texts.some(s => !allowed.has(s)))
        throw new https_1.HttpsError('failed-precondition', 'The landing page has changed.');
    if (!texts.length)
        return { translations: [] };
    const db = scope.firestore, refs = texts.map(text => scope.collection('landingTranslations').doc(language + '-' + (0, node_crypto_1.createHash)('sha256').update(text).digest('hex')));
    // Older pages can still request an approved, already stored translation.
    // Never send text to a provider, reserve jobs or persist new copies.
    const docs = await db.getAll(...refs);
    const cached = docs.map(doc => doc.get('text'));
    if (cached.some(value => !value))
        throw new https_1.HttpsError('unavailable', 'Translation unavailable.');
    const translated = new Map(texts.map((text, i) => [text, cached[i]]));
    return { translations: input.map(text => translated.get(text)) };
}
//# sourceMappingURL=campaignTranslation.js.map