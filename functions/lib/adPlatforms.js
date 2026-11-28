"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadAdAccount = loadAdAccount;
exports.readAd = readAd;
exports.creativeVersion = creativeVersion;
exports.changeAdState = changeAdState;
exports.adMetrics = adMetrics;
const adConnections_1 = require("./adConnections");
const campaignOffers_1 = require("./campaignOffers");
const campaignPayments_1 = require("./campaignPayments");
const mediaPricing_1 = require("./mediaPricing");
const config_1 = require("./config");
let client;
// Read credentials only for a specific advertising operation in the active project.
async function loadAdAccount(channel) {
    const prefix = channel === 'meta' ? 'META_ADS' : 'TIKTOK_ADS';
    const project = (0, config_1.activeProjectId)();
    const read = async (name) => {
        var _a, _b;
        if (process.env.FUNCTIONS_EMULATOR === 'true')
            return (_a = process.env[name]) === null || _a === void 0 ? void 0 : _a.trim();
        const { SecretManagerServiceClient } = await Promise.resolve().then(() => __importStar(require('@google-cloud/secret-manager')));
        client !== null && client !== void 0 ? client : (client = new SecretManagerServiceClient());
        const [version] = await client.accessSecretVersion({
            name: 'projects/' + project + '/secrets/' + name + '/versions/latest',
        });
        const data = (_b = version.payload) === null || _b === void 0 ? void 0 : _b.data;
        return typeof data === 'string' ? Buffer.from(data, 'base64').toString('utf8').trim() :
            data && Buffer.from(data).toString('utf8').trim();
    };
    try {
        const [accountId, token] = await Promise.all([read(prefix + '_ACCOUNT_ID'), read(prefix + '_ACCESS_TOKEN')]);
        if (accountId && token)
            return { channel, accountId, token };
    }
    catch (error) {
        const code = error.code;
        if (code !== 5 && code !== 7 && code !== 9)
            throw (0, campaignOffers_1.problem)('Werbezugang momentan nicht abrufbar. Bitte erneut versuchen.');
    }
    throw (0, campaignOffers_1.problem)((channel === 'meta' ? 'Meta' : 'TikTok') + ': Werbezugang für ' + project +
        ' fehlt oder ist für den Kampagnendienst nicht lesbar.');
}
async function request(url, options) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
    if (!response.ok)
        throw (0, campaignOffers_1.problem)('Ad platform HTTP ' + response.status);
    const result = await response.json();
    if (result.error || result.code && result.code !== 0)
        throw (0, campaignOffers_1.problem)('Ad platform rejected the request.');
    return result;
}
async function meta(token, path, query, write = false) {
    const url = new URL('https://graph.facebook.com/v27.0/' + path);
    const params = new URLSearchParams(query);
    if (!write)
        url.search = params.toString();
    return request(url, { method: write ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token }, ...(write && { body: params }) });
}
async function tiktok(token, path, data, write = false) {
    const url = new URL('https://business-api.tiktok.com/open_api/v1.3/' + path + '/');
    if (!write)
        for (const [k, v] of Object.entries(data))
            url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    return (await request(url, { method: write ? 'POST' : 'GET', headers: { 'Access-Token': token, 'Content-Type': 'application/json' },
        ...(write && { body: JSON.stringify(data) }) })).data;
}
async function readAd({ channel, accountId, token }, id) {
    var _a, _b, _c;
    if (!/^\d+$/.test(id))
        throw (0, campaignOffers_1.problem)('Invalid advertising campaign ID.');
    if (channel === 'meta') {
        const account = accountId.replace(/^act_/, '');
        const [c, a] = await Promise.all([meta(token, id, { fields: 'account_id,lifetime_budget,status' }), meta(token, 'act_' + account, { fields: 'currency' })]);
        if (c.account_id !== account || a.currency !== 'EUR')
            throw (0, campaignOffers_1.problem)('Meta account or currency mismatch.');
        return { budget: Number(c.lifetime_budget), state: c.status === 'ACTIVE' ? 'active' : c.status === 'PAUSED' ? 'paused' : 'unavailable' };
    }
    const advertiser = accountId;
    const [a, r] = await Promise.all([tiktok(token, 'advertiser/info', { advertiser_ids: [advertiser], fields: ['advertiser_id', 'currency'] }),
        tiktok(token, 'campaign/get', { advertiser_id: advertiser, filtering: { campaign_ids: [id] } })]);
    const c = (_a = r.list) === null || _a === void 0 ? void 0 : _a.find((x) => x.campaign_id === id);
    if (!c || ((_c = (_b = a.list) === null || _b === void 0 ? void 0 : _b.find((x) => x.advertiser_id === advertiser)) === null || _c === void 0 ? void 0 : _c.currency) !== 'EUR')
        throw (0, campaignOffers_1.problem)('TikTok account or currency mismatch.');
    return { budget: c.budget_mode === 'BUDGET_MODE_TOTAL' ? Math.round(Number(c.budget) * 100) : NaN,
        state: c.operation_status === 'ENABLE' ? 'active' : c.operation_status === 'DISABLE' ? 'paused' : 'unavailable' };
}
async function creativeVersion({ channel, accountId, token }, id, offerId, automatic = false, placement) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x, _y, _z, _0, _1, _2, _3, _4, _5, _6, _7, _8, _9, _10, _11, _12, _13, _14, _15, _16, _17, _18, _19, _20, _21;
    const expected = new URL('/promotion.html', (0, campaignPayments_1.baseUrl)());
    const check = (s) => {
        let url;
        try {
            url = new URL(typeof s === 'string' ? s : '');
        }
        catch (_a) {
            throw (0, campaignOffers_1.problem)('Missing campaign landing URL.');
        }
        if (url.origin !== expected.origin || url.pathname !== expected.pathname || url.searchParams.get('campaign') !== offerId)
            throw (0, campaignOffers_1.problem)('The ad must link to the agreed landing page.');
    };
    const parts = [];
    if (channel === 'meta') {
        let after;
        do {
            const r = await meta(token, id + '/ads', { fields: 'id,creative{id,object_story_spec,asset_feed_spec}', limit: '100', ...(after && { after }) });
            for (const ad of r.data) {
                const creative = ad.creative, spec = creative === null || creative === void 0 ? void 0 : creative.object_story_spec;
                const links = [(_a = spec === null || spec === void 0 ? void 0 : spec.link_data) === null || _a === void 0 ? void 0 : _a.link, (_d = (_c = (_b = spec === null || spec === void 0 ? void 0 : spec.link_data) === null || _b === void 0 ? void 0 : _b.call_to_action) === null || _c === void 0 ? void 0 : _c.value) === null || _d === void 0 ? void 0 : _d.link, (_g = (_f = (_e = spec === null || spec === void 0 ? void 0 : spec.video_data) === null || _e === void 0 ? void 0 : _e.call_to_action) === null || _f === void 0 ? void 0 : _f.value) === null || _g === void 0 ? void 0 : _g.link, ...((_j = (_h = spec === null || spec === void 0 ? void 0 : spec.link_data) === null || _h === void 0 ? void 0 : _h.child_attachments) !== null && _j !== void 0 ? _j : []).map((entry) => entry.link),
                    ...((_l = (_k = creative === null || creative === void 0 ? void 0 : creative.asset_feed_spec) === null || _k === void 0 ? void 0 : _k.link_urls) !== null && _l !== void 0 ? _l : []).map((entry) => entry.website_url)].filter(Boolean);
                if (!links.length || !(creative === null || creative === void 0 ? void 0 : creative.id))
                    throw (0, campaignOffers_1.problem)('Meta website ad creative required.');
                links.forEach(check);
                parts.push((0, mediaPricing_1.mediaKey)([String(ad.id), String(creative.id)]));
            }
            after = ((_m = r.paging) === null || _m === void 0 ? void 0 : _m.next) ? (_p = (_o = r.paging) === null || _o === void 0 ? void 0 : _o.cursors) === null || _p === void 0 ? void 0 : _p.after : undefined;
        } while (after);
    }
    else {
        let page = 1;
        for (;;) {
            const r = await tiktok(token, 'ad/get', { advertiser_id: accountId, filtering: { campaign_ids: [id] },
                fields: ['ad_id', 'campaign_id', 'landing_page_url', 'video_id', 'image_ids', 'ad_text', 'call_to_action', ...(automatic ? ['tiktok_item_id', 'identity_type', 'identity_id'] : [])], page, page_size: 100 });
            for (const ad of (_q = r.list) !== null && _q !== void 0 ? _q : []) {
                if (ad.campaign_id !== id)
                    throw (0, campaignOffers_1.problem)('Unexpected TikTok campaign.');
                check(ad.landing_page_url);
                parts.push((0, mediaPricing_1.mediaKey)([ad.ad_id, ad.landing_page_url, (_r = ad.video_id) !== null && _r !== void 0 ? _r : '', ...((_s = ad.image_ids) !== null && _s !== void 0 ? _s : []), (_t = ad.ad_text) !== null && _t !== void 0 ? _t : '', (_u = ad.call_to_action) !== null && _u !== void 0 ? _u : '', ...(automatic ? [(_v = ad.tiktok_item_id) !== null && _v !== void 0 ? _v : '', (_w = ad.identity_type) !== null && _w !== void 0 ? _w : '', (_x = ad.identity_id) !== null && _x !== void 0 ? _x : ''] : [])]));
            }
            if (page >= Number((_z = (_y = r.page_info) === null || _y === void 0 ? void 0 : _y.total_page) !== null && _z !== void 0 ? _z : 1))
                break;
            page++;
        }
    }
    if (!parts.length)
        throw (0, campaignOffers_1.problem)('Prepare ads on both platforms before inviting owners.');
    if (automatic) {
        // A provider user can edit the ad set after one channel was prepared while
        // the other channel is still processing. Recheck its delivery window at booking.
        if (channel === 'meta') {
            const r = await meta(token, id + '/adsets', { fields: 'id,start_time,end_time,configured_status,targeting,dsa_payor,dsa_beneficiary', limit: '2' });
            const group = (_0 = r.data) === null || _0 === void 0 ? void 0 : _0[0];
            if (((_1 = r.paging) === null || _1 === void 0 ? void 0 : _1.next) || ((_2 = r.data) === null || _2 === void 0 ? void 0 : _2.length) !== 1 || !(group === null || group === void 0 ? void 0 : group.start_time) || !group.end_time || group.configured_status !== 'ACTIVE')
                throw (0, campaignOffers_1.problem)('Die geplante Meta-Anzeigengruppe ist nicht verfügbar.');
            if (placement && (((_4 = (_3 = group.targeting) === null || _3 === void 0 ? void 0 : _3.publisher_platforms) === null || _4 === void 0 ? void 0 : _4.length) !== 1 || group.targeting.publisher_platforms[0] !== placement))
                throw (0, campaignOffers_1.problem)('Die Meta-Platzierung weicht von der freigegebenen Budgetaufteilung ab.');
            parts.push((0, mediaPricing_1.mediaKey)([group.id, group.start_time, group.end_time, ...((_7 = (_6 = (_5 = group.targeting) === null || _5 === void 0 ? void 0 : _5.geo_locations) === null || _6 === void 0 ? void 0 : _6.countries) !== null && _7 !== void 0 ? _7 : []).sort(),
                ...((_9 = (_8 = group.targeting) === null || _8 === void 0 ? void 0 : _8.publisher_platforms) !== null && _9 !== void 0 ? _9 : []).sort(), ...((_11 = (_10 = group.targeting) === null || _10 === void 0 ? void 0 : _10.facebook_positions) !== null && _11 !== void 0 ? _11 : []).sort(),
                ...((_13 = (_12 = group.targeting) === null || _12 === void 0 ? void 0 : _12.instagram_positions) !== null && _13 !== void 0 ? _13 : []).sort(), String((_14 = group.targeting) === null || _14 === void 0 ? void 0 : _14.age_min), (_15 = group.dsa_payor) !== null && _15 !== void 0 ? _15 : '', (_16 = group.dsa_beneficiary) !== null && _16 !== void 0 ? _16 : '']));
        }
        else {
            const r = await tiktok(token, 'adgroup/get', { advertiser_id: accountId, filtering: { campaign_ids: [id] }, page_size: 2 });
            const group = (_17 = r.list) === null || _17 === void 0 ? void 0 : _17[0];
            if (((_18 = r.list) === null || _18 === void 0 ? void 0 : _18.length) !== 1 || Number((_19 = r.page_info) === null || _19 === void 0 ? void 0 : _19.total_page) > 1 || !(group === null || group === void 0 ? void 0 : group.schedule_start_time) || !group.schedule_end_time || group.operation_status !== 'ENABLE')
                throw (0, campaignOffers_1.problem)('Die geplante TikTok-Anzeigengruppe ist nicht verfügbar.');
            parts.push((0, mediaPricing_1.mediaKey)([group.adgroup_id, group.schedule_start_time, group.schedule_end_time, group.schedule_type,
                group.budget_mode, String(group.budget), ...((_20 = group.location_ids) !== null && _20 !== void 0 ? _20 : []).sort(), ...((_21 = group.placements) !== null && _21 !== void 0 ? _21 : []).sort()]));
        }
    }
    return (0, mediaPricing_1.mediaKey)(parts.sort());
}
async function changeAdState({ channel, accountId, token }, id, enable) {
    if (channel === 'meta')
        await meta(token, id, { status: enable ? 'ACTIVE' : 'PAUSED' }, true);
    else
        await tiktok(token, 'campaign/status/update', { advertiser_id: accountId, campaign_ids: [id], operation_status: enable ? 'ENABLE' : 'DISABLE' }, true);
}
async function adMetrics(channel, id, start, end, revision) {
    var _a, _b, _c, _d, _e;
    if (Date.now() < start)
        return { reach: 0, spend: 0 };
    const { accountId, token } = revision ? await (0, adConnections_1.getAutomaticConnection)(channel, revision) : await loadAdAccount(channel);
    const day = (n) => new Date(n).toISOString().slice(0, 10);
    let row;
    if (channel === 'meta') {
        const r = await meta(token, id + '/insights', { fields: 'reach,spend', date_preset: 'maximum' });
        row = (_a = r.data) === null || _a === void 0 ? void 0 : _a[0];
    }
    else {
        const r = await tiktok(token, 'report/integrated/get', { advertiser_id: accountId, report_type: 'BASIC',
            data_level: 'AUCTION_CAMPAIGN', dimensions: ['campaign_id'], metrics: ['reach', 'spend'], start_date: day(start), end_date: day(Math.min(end, Date.now())),
            filtering: [{ field_name: 'campaign_ids', filter_type: 'IN', filter_value: JSON.stringify([id]) }] });
        row = (_c = (_b = r.list) === null || _b === void 0 ? void 0 : _b.find((s) => { var _a; return ((_a = s.dimensions) === null || _a === void 0 ? void 0 : _a.campaign_id) === id; })) === null || _c === void 0 ? void 0 : _c.metrics;
    }
    const reach = Number((_d = row === null || row === void 0 ? void 0 : row.reach) !== null && _d !== void 0 ? _d : 0), spend = Math.round(Number((_e = row === null || row === void 0 ? void 0 : row.spend) !== null && _e !== void 0 ? _e : 0) * 100);
    if (!Number.isSafeInteger(reach) || !Number.isSafeInteger(spend))
        throw (0, campaignOffers_1.problem)('Advertising metrics unavailable.');
    return { reach, spend };
}
//# sourceMappingURL=adPlatforms.js.map