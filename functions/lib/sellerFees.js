"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.legacySellerFeeVersion = exports.sellerFeeVersion = void 0;
exports.hasNegotiatedFeeConsent = hasNegotiatedFeeConsent;
exports.hasSellerFeeConsent = hasSellerFeeConsent;
exports.sellerFeeTextLocale = sellerFeeTextLocale;
const crypto_1 = require("crypto");
const sellerFeeTextHashes_json_1 = __importDefault(require("./sellerFeeTextHashes.json"));
const negotiatedSellerFeeHashes_json_1 = __importDefault(require("./negotiatedSellerFeeHashes.json"));
exports.sellerFeeVersion = 'seller-fees-v5';
exports.legacySellerFeeVersion = 'seller-fees-v4';
function hasNegotiatedFeeConsent(profile) {
    var _a;
    return ((_a = profile === null || profile === void 0 ? void 0 : profile.sellerDeclaration) === null || _a === void 0 ? void 0 : _a.feeVersion) === exports.sellerFeeVersion;
}
function hasSellerFeeConsent(profile) {
    var _a;
    return hasNegotiatedFeeConsent(profile) || ((_a = profile === null || profile === void 0 ? void 0 : profile.sellerDeclaration) === null || _a === void 0 ? void 0 : _a.feeVersion) === exports.legacySellerFeeVersion;
}
// A receipt binds the confirmed wording to the current fee policy and language.
function sellerFeeTextLocale(locale, text, version = exports.sellerFeeVersion) {
    if (typeof locale !== 'string' || !/^[a-z]{2}(?:-[a-zA-Z0-9]{2,8}){0,3}$/.test(locale) ||
        typeof text !== 'string' || text.length > 3000)
        return undefined;
    const digest = (0, crypto_1.createHash)('sha256').update(text).digest('hex');
    return [locale, locale.split('-')[0], 'en'].find(code => {
        if (version === exports.sellerFeeVersion)
            return negotiatedSellerFeeHashes_json_1.default[code] === digest;
        return version === exports.legacySellerFeeVersion && Object.prototype.hasOwnProperty.call(sellerFeeTextHashes_json_1.default, code) &&
            sellerFeeTextHashes_json_1.default[code].includes(digest);
    });
}
//# sourceMappingURL=sellerFees.js.map