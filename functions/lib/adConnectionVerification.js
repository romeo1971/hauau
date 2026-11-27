"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.verifyAdConnection = verifyAdConnection;
const https_1 = require("firebase-functions/v2/https");
const failed = (message) => new https_1.HttpsError('failed-precondition', message);
function field(raw, name, pattern) {
    if (typeof raw !== 'string' || !pattern.test(raw.trim()))
        throw new https_1.HttpsError('invalid-argument', name + ' prüfen.');
    return raw.trim();
}
const digits = /^\d{1,32}$/;
function timezone(raw) {
    if (typeof raw === 'string' && raw) {
        try {
            new Intl.DateTimeFormat('en', { timeZone: raw });
            return raw;
        }
        catch ( /* Invalid provider time zone. */_a) { /* Invalid provider time zone. */ }
    }
    throw failed('Das Werbekonto meldet keine unterstützte Zeitzone.');
}
function platformReader(channel, token) {
    return async (path, params) => {
        const url = new URL(channel === 'meta' ? 'https://graph.facebook.com/v27.0/' + path :
            'https://business-api.tiktok.com/open_api/v1.3/' + path + '/');
        for (const [key, value] of Object.entries(params))
            url.searchParams.set(key, Array.isArray(value) ? JSON.stringify(value) : String(value));
        try {
            const headers = channel === 'meta' ? { Authorization: 'Bearer ' + token } : { 'Access-Token': token };
            const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
            if (response.ok) {
                const result = await response.json();
                if (channel === 'meta' && !result.error)
                    return result;
                if (channel === 'tiktok' && result.code === 0)
                    return result.data;
            }
        }
        catch ( /* Provider errors and OAuth parameters must not reach clients or logs. */_a) { /* Provider errors and OAuth parameters must not reach clients or logs. */ }
        throw failed((channel === 'meta' ? 'Meta' : 'TikTok') + ' konnte den Zugriff nicht bestätigen. Prüfe Zugang, Kontokennung und Berechtigungen.');
    };
}
async function hasInstagram(get, account, instagramId) {
    var _a, _b, _c, _d;
    let after;
    const seen = new Set();
    do {
        const row = await get('act_' + account + '/instagram_accounts', { fields: 'id', limit: 100, ...(after && { after }) });
        if ((_a = row.data) === null || _a === void 0 ? void 0 : _a.some((x) => x.id === instagramId))
            return true;
        after = ((_b = row.paging) === null || _b === void 0 ? void 0 : _b.next) && ((_d = (_c = row.paging) === null || _c === void 0 ? void 0 : _c.cursors) === null || _d === void 0 ? void 0 : _d.after);
        if (after && seen.has(after))
            break;
        if (after)
            seen.add(after);
    } while (after);
    return false;
}
async function metaConfig(input, accountId, countries, get) {
    var _a, _b, _c;
    const pageId = field(input.pageId, 'Facebook-Seiten-ID', digits), instagramId = field(input.instagramId, 'Instagram-Konto-ID', digits);
    const beneficiary = field(input.beneficiary, 'Begünstigter', /^[^\x00-\x1f]{1,100}$/), payor = field(input.payor, 'Zahlender', /^[^\x00-\x1f]{1,100}$/);
    const [account, permissions, page, instagram] = await Promise.all([
        get('act_' + accountId, { fields: 'account_id,name,currency,timezone_name,account_status,user_tasks' }),
        get('me/permissions', {}), get(pageId, { fields: 'id,instagram_business_account{id}' }), hasInstagram(get, accountId, instagramId),
    ]);
    if (account.account_id !== accountId || account.currency !== 'EUR' || account.account_status !== 1)
        throw failed('Für Meta ist ein aktives Werbekonto in EUR erforderlich.');
    if (!((_a = account.user_tasks) === null || _a === void 0 ? void 0 : _a.some((t) => t === 'ADVERTISE' || t === 'MANAGE')) ||
        !((_b = permissions.data) === null || _b === void 0 ? void 0 : _b.some((p) => p.permission === 'ads_management' && p.status === 'granted')))
        throw failed('Der Meta-Zugang benötigt ads_management und die Berechtigung zum Schalten von Anzeigen für dieses Konto.');
    if (page.id !== pageId || ((_c = page.instagram_business_account) === null || _c === void 0 ? void 0 : _c.id) !== instagramId || !instagram)
        throw failed('Facebook-Seite, professionelles Instagram-Konto und Werbekonto sind nicht miteinander verbunden.');
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    await Promise.all(countries.map(async (country) => {
        var _a;
        const result = await get('search', { type: 'adgeolocation', location_types: ['country'], q: names.of(country) || country });
        if (!((_a = result.data) === null || _a === void 0 ? void 0 : _a.some((r) => r.type === 'country' && r.country_code === country)))
            throw failed('Das Meta-Werbekonto unterstützt das gewählte Zielland nicht.');
    }));
    const config = { channel: 'meta', accountId, pageId, instagramId, beneficiary, payor, countries, timezone: timezone(account.timezone_name) };
    return { config, accountName: String(account.name || accountId) };
}
async function tiktokConfig(input, accountId, countries, get) {
    var _a, _b, _c, _d, _e;
    const identityId = field(input.identityId, 'TikTok-Identitäts-ID', /^[A-Za-z0-9_-]{1,128}$/);
    const identityType = input.identityType;
    if (identityType !== 'TT_USER' && identityType !== 'BC_AUTH_TT')
        throw new https_1.HttpsError('invalid-argument', 'TikTok-Identitätstyp auswählen.');
    const identityAuthorizedBcId = identityType === 'BC_AUTH_TT' ? field(input.identityAuthorizedBcId, 'Business-Center-ID', digits) : undefined;
    const appId = field(input.appId, 'TikTok-App-ID', digits), appSecret = field(input.appSecret, 'TikTok-App-Secret', /^\S{1,512}$/);
    const [grants, accounts, geo] = await Promise.all([
        get('oauth2/advertiser/get', { app_id: appId, secret: appSecret }),
        get('advertiser/info', { advertiser_ids: [accountId], fields: ['advertiser_id', 'name', 'currency', 'timezone', 'status'] }),
        get('tool/region', { advertiser_id: accountId, placements: ['PLACEMENT_TIKTOK'], objective_type: 'TRAFFIC', level_range: 'TO_COUNTRY' }),
        get('campaign/get', { advertiser_id: accountId, page_size: 1 }),
    ]);
    if (!((_a = grants.list) === null || _a === void 0 ? void 0 : _a.some((g) => g.advertiser_id === accountId)))
        throw failed('TikTok hat dieser App die Verwaltung dieses Werbekontos nicht freigegeben.');
    const account = (_b = accounts.list) === null || _b === void 0 ? void 0 : _b.find((a) => a.advertiser_id === accountId);
    if ((account === null || account === void 0 ? void 0 : account.currency) !== 'EUR' || account.status !== 'STATUS_ENABLE')
        throw failed('Für TikTok ist ein aktives Werbekonto in EUR erforderlich.');
    let identity;
    for (let page = 1;; page++) {
        const r = await get('identity/get', { advertiser_id: accountId, identity_type: identityType, ...(identityAuthorizedBcId && { identity_authorized_bc_id: identityAuthorizedBcId }), page, page_size: 100 });
        identity = (_c = r.identity_list) === null || _c === void 0 ? void 0 : _c.find((i) => i.identity_id === identityId && i.identity_type === identityType &&
            (!identityAuthorizedBcId || i.identity_authorized_bc_id === identityAuthorizedBcId));
        if (identity || page >= Number((_e = (_d = r.page_info) === null || _d === void 0 ? void 0 : _d.total_page) !== null && _e !== void 0 ? _e : 1))
            break;
    }
    if (!identity || identity.available_status !== 'AVAILABLE' || identity.can_push_video !== true || identity.is_gpppa === true)
        throw failed('Die TikTok-Identität muss für Videoanzeigen freigegeben und mit dem Werbekonto verbunden sein.');
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    const locationIds = countries.map(country => {
        var _a;
        const region = (_a = geo.region_info) === null || _a === void 0 ? void 0 : _a.find((r) => r.level === 'COUNTRY' && (typeof r.region_code === 'string' && r.region_code.toUpperCase() === country || r.name === names.of(country)));
        if (typeof (region === null || region === void 0 ? void 0 : region.location_id) !== 'string' || !digits.test(region.location_id))
            throw failed('Das TikTok-Werbekonto unterstützt das gewählte Zielland nicht.');
        return region.location_id;
    });
    const config = { channel: 'tiktok', accountId, identityId, identityType, ...(identityAuthorizedBcId && { identityAuthorizedBcId }), countries, locationIds, timezone: timezone(account.timezone) };
    return { config, accountName: String(account.name || accountId) };
}
async function verifyAdConnection(channel, input, token, get = platformReader(channel, token)) {
    const accountId = field(typeof input.accountId === 'string' && channel === 'meta' ? input.accountId.replace(/^act_/, '') : input.accountId, 'Werbekonto-ID', digits);
    const regions = input.countries;
    if (!Array.isArray(regions) || regions.length === 0 || regions.length > 10)
        throw new https_1.HttpsError('invalid-argument', 'Ein bis zehn Zielländer auswählen.');
    const countries = [...new Set(regions.map(r => field(r, 'ISO-Ländercode', /^[A-Za-z]{2}$/).toUpperCase()))].sort();
    return channel === 'meta' ? metaConfig(input, accountId, countries, get) : tiktokConfig(input, accountId, countries, get);
}
//# sourceMappingURL=adConnectionVerification.js.map