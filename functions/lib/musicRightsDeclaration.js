"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.territoryCodes = exports.musicRightsSchema = void 0;
exports.musicClaim = musicClaim;
exports.currentMusicRights = currentMusicRights;
const https_1 = require("firebase-functions/v2/https");
exports.musicRightsSchema = 'music-rights-v1';
// ISO 3166-1 alpha-2, plus XK used by the app's country picker for Kosovo.
exports.territoryCodes = new Set(('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
    'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
    'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ ' +
    'TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(' '));
function invalid() {
    throw new https_1.HttpsError('invalid-argument', 'Invalid music rights declaration.');
}
function reference(value) {
    if (value == null || value === '')
        return undefined;
    if (typeof value !== 'string' || value.length > 1000 || /[\x00-\x1f\x7f]/.test(value))
        invalid();
    return value.trim() || undefined;
}
function musicClaim(input, mediaType) {
    var _a;
    if (!input || typeof input !== 'object' || Array.isArray(input))
        invalid();
    const raw = input, kind = raw.kind;
    const registered = raw.societyRegistered;
    if (registered !== undefined && (typeof registered !== 'boolean' || kind === 'unknown' ||
        registered !== (kind === 'gemaFull' || kind === 'gemaPartial' || kind === 'collective')))
        invalid();
    const registration = registered === undefined ? {} : { societyRegistered: registered };
    const names = (_a = raw.societies) !== null && _a !== void 0 ? _a : [];
    if (!Array.isArray(names) || names.length > 32)
        invalid();
    const societies = [...new Set(names.map((name) => {
            if (typeof name !== 'string' || !name.trim() || name.length > 120 || /[,;\x00-\x1f\x7f]/.test(name))
                invalid();
            return name.trim().normalize('NFC').replace(/\s+/g, ' ').toUpperCase();
        }))].sort();
    if (societies.length && !['gemaFull', 'gemaPartial', 'collective'].includes(String(kind)))
        invalid();
    if (kind === 'unknown' || kind === 'noMusic' && raw.territories == null)
        return { kind, ...registration };
    if (kind !== 'noMusic' && kind !== 'direct' && kind !== 'gemaFull' && kind !== 'gemaPartial' && kind !== 'collective')
        invalid();
    if (!Array.isArray(raw.territories) || !raw.territories.length)
        invalid();
    const territories = [...new Set(raw.territories.map((v) => {
            if (typeof v !== 'string' || !(v === 'WORLD' || exports.territoryCodes.has(v)))
                invalid();
            return v;
        }))].sort();
    if (territories.includes('WORLD') && territories.length !== 1)
        invalid();
    if (kind === 'noMusic')
        return { kind, ...registration, territories };
    if (kind === 'collective') {
        if (!societies.length)
            invalid();
        const workReference = reference(raw.workReference), evidenceReference = reference(raw.evidenceReference);
        return { kind, ...registration, territories, societies, ...(workReference && { workReference }), ...(evidenceReference && { evidenceReference }) };
    }
    if (kind === 'direct') {
        const evidenceReference = reference(raw.evidenceReference);
        return { kind, ...registration, territories, ...(evidenceReference && { evidenceReference }) };
    }
    const usage = raw.usage;
    if (usage !== 'other' && !(usage === 'musicTrack' && mediaType === 'audio') &&
        !(usage === 'musicVideo' && mediaType === 'video'))
        invalid();
    const workCount = raw.workCount;
    if (typeof workCount !== 'number' || !Number.isSafeInteger(workCount) || workCount < 1)
        invalid();
    const workReference = reference(raw.workReference);
    const durationMs = raw.durationMs;
    if (durationMs != null && (typeof durationMs !== 'number' || !Number.isSafeInteger(durationMs) || durationMs < 1))
        invalid();
    if (workCount !== 1 && (workReference || durationMs != null))
        invalid();
    return { kind, ...registration, territories, usage, workCount, ...(societies.length && { societies: [...new Set(['GEMA', ...societies])].sort() }), ...(workReference && { workReference }),
        ...(typeof durationMs === 'number' && { durationMs }) };
}
function currentMusicRights(raw, uid, version, mediaType, sourcePath) {
    if (!raw || raw.schema !== exports.musicRightsSchema || raw.uid !== uid || raw.sourceVersion !== version ||
        typeof raw.receiptId !== 'string' || !raw.receiptId || !raw.at || raw.sourcePath !== sourcePath)
        return undefined;
    try {
        return { ...musicClaim(raw, mediaType), schema: exports.musicRightsSchema, uid, sourceVersion: version, receiptId: raw.receiptId,
            ...(typeof raw.sourceGeneration === 'string' && /^\d+$/.test(raw.sourceGeneration) && { sourceGeneration: raw.sourceGeneration }) };
    }
    catch (_a) {
        return undefined;
    }
}
//# sourceMappingURL=musicRightsDeclaration.js.map