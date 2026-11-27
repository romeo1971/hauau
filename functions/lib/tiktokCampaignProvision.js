"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.provisionTikTokCampaign = provisionTikTokCampaign;
const node_crypto_1 = require("node:crypto");
const adProvisionTypes_1 = require("./adProvisionTypes");
const total = 'BUDGET_MODE_TOTAL';
const disabled = 'DISABLE';
const enabled = 'ENABLE';
const digest = (value, algorithm = 'sha256') => (0, node_crypto_1.createHash)(algorithm).update(value).digest('hex');
function requireState(condition, reason) {
    if (!condition)
        throw new Error('TikTok: ' + reason);
}
function providerId(value, material = false) {
    requireState(typeof value === 'string' && (material ?
        /^[!-~]{1,1024}$/.test(value) : /^\d+$/.test(value)), 'provider ID unavailable');
    return value;
}
function sameMembers(value, expected) {
    return Array.isArray(value) && value.length === expected.length &&
        new Set(value).size === expected.length && expected.every(id => value.includes(id));
}
// TikTok v1.3 expects the actual start/end instants in UTC+0, irrespective
// of the timezone used by the advertiser's reporting or the admin's browser.
const scheduleTime = (milliseconds) => new Date(milliseconds).toISOString().slice(0, 19).replace('T', ' ');
async function request(account, path, data, write = false) {
    const url = new URL('https://business-api.tiktok.com/open_api/v1.3/' + path + '/');
    const headers = { 'Access-Token': account.token };
    let body;
    if (data instanceof FormData) {
        body = data;
    }
    else if (write) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(data);
    }
    else {
        for (const [key, value] of Object.entries(data)) {
            url.searchParams.set(key, typeof value === 'string' ? value : JSON.stringify(value));
        }
    }
    let response;
    let result;
    try {
        response = await fetch(url, { method: write ? 'POST' : 'GET', headers, body,
            redirect: 'error', signal: AbortSignal.timeout(data instanceof FormData ? 90000 : 25000) });
        result = await response.json();
    }
    catch (_a) {
        throw new Error('TikTok: ' + path + ' response unavailable');
    }
    if (!response.ok || (result === null || result === void 0 ? void 0 : result.code) !== 0) {
        const code = Number.isSafeInteger(result === null || result === void 0 ? void 0 : result.code) ? result.code : undefined;
        const message = 'TikTok: ' + path + ' HTTP ' + response.status + (code === undefined ? '' : ' (' + code + ')');
        // Validation / authorization failures cannot have created this single object.
        // For timeouts, server errors and unknown vendor codes the journal must reconcile.
        if (write && response.status < 500 && (code === 40002 || code === 40105 ||
            response.status === 401 || response.status === 403))
            throw new adProvisionTypes_1.RejectedAdWrite(message);
        throw new Error(message);
    }
    requireState(result.data && typeof result.data === 'object', 'provider response incomplete');
    return result.data;
}
async function list(account, path, filtering) {
    var _a;
    const all = [];
    for (let page = 1;; page++) {
        const data = await request(account, path, { advertiser_id: account.accountId, ...(filtering && { filtering }),
            page, page_size: 100 });
        requireState(Array.isArray(data.list), 'provider list unavailable');
        all.push(...data.list);
        const pages = (_a = data.page_info) === null || _a === void 0 ? void 0 : _a.total_page;
        requireState(Number.isSafeInteger(pages) && pages >= 0, 'provider pagination unavailable');
        if (page >= pages)
            return all;
    }
}
function unique(rows, key, name) {
    const matching = rows.filter(row => row[key] === name);
    requireState(matching.length <= 1, 'duplicate provider objects require review');
    return matching[0];
}
async function uploadMaterial(account, step, key, kind, bytes) {
    const video = kind === 'video';
    const name = 'hauau-' + digest(bytes).slice(0, 40) + (video ? '.mp4' : '.jpg');
    const signature = digest(bytes, 'md5');
    const idField = kind + '_id';
    const path = 'file/' + kind + '/ad/';
    return step(key, async () => {
        // Image search offers filters for IDs and dimensions only; file names are local matches.
        const rows = await list(account, path + 'search', video ? { video_name: name } : undefined);
        const row = unique(rows, 'file_name', name);
        if (!row)
            return undefined;
        requireState(row.signature === signature, 'material signature changed');
        return providerId(row[idField], true);
    }, async () => {
        const form = new FormData();
        form.set('advertiser_id', account.accountId);
        form.set('upload_type', 'UPLOAD_BY_FILE');
        form.set('file_name', name);
        form.set(kind + '_signature', signature);
        form.set(kind + '_file', new Blob([new Uint8Array(bytes)], { type: video ? 'video/mp4' : 'image/jpeg' }), name);
        const data = await request(account, path + 'upload', form, true);
        const row = Array.isArray(data) && data.length === 1 ? data[0] : data;
        requireState(row && (!row.signature || row.signature === signature), 'uploaded material signature changed');
        return providerId(row[idField], true);
    });
}
function caption(plan, assetTitle) {
    for (const source of [plan.message, plan.title, assetTitle]) {
        const value = source.trim().replace(/\s+/gu, ' ');
        if (!value || /[{}\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(value))
            continue;
        const units = Array.from(value).reduce((count, char) => count +
            (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\uFF01-\uFF60]/u.test(char) ? 2 : 1), 0);
        if (units <= 100)
            return value;
    }
    return 'Auf Hauau entdecken';
}
function verifyAd(ad, expected, plan, account, campaign, group) {
    requireState(ad.advertiser_id === account.accountId && ad.campaign_id === campaign &&
        ad.adgroup_id === group && ad.ad_name === expected.name && ad.ad_format === 'SINGLE_VIDEO' &&
        ad.landing_page_url === plan.landingUrl && ad.identity_type === account.identityType &&
        ad.identity_id === account.identityId && (ad.ad_text === expected.text || (ad.tiktok_item_id && !ad.ad_text)) &&
        (ad.call_to_action === 'LEARN_MORE') && [enabled, disabled].includes(ad.operation_status), 'ad identity, content or destination changed');
    // Spark ads may expose the post ID rather than the asset-library IDs.
    requireState(ad.video_id ? ad.video_id === expected.video : typeof ad.tiktok_item_id === 'string' &&
        /^\d+$/.test(ad.tiktok_item_id), 'ad video changed');
    if (Array.isArray(ad.image_ids) && ad.image_ids.length) {
        requireState(sameMembers(ad.image_ids, [expected.cover]), 'ad cover changed');
    }
    if (ad.identity_authorized_bc_id) {
        requireState(ad.identity_authorized_bc_id === account.identityAuthorizedBcId, 'ad identity authorization changed');
    }
}
async function provisionTikTokCampaign(plan, account, step) {
    var _a, _b;
    const start = Math.ceil(plan.start / 1000) * 1000;
    const end = Math.floor(plan.end / 1000) * 1000;
    requireState(account.channel === 'tiktok' && /^\d+$/.test(account.accountId) && !!account.identityId &&
        ['TT_USER', 'BC_AUTH_TT'].includes(account.identityType) &&
        (account.identityType !== 'BC_AUTH_TT' || !!account.identityAuthorizedBcId) &&
        account.locationIds.length > 0 && Number.isSafeInteger(plan.budgetCents) && plan.budgetCents > 0 &&
        Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start && end > Date.now() &&
        plan.assets.length > 0 && new Set(plan.assets.map(a => a.key)).size === plan.assets.length &&
        plan.assets.every(a => a.key && a.cover.length && a.video.length) && plan.landingUrl.startsWith('https://'), 'incomplete advertising plan');
    const common = { advertiser_id: account.accountId };
    const campaignKey = digest(JSON.stringify([account.accountId, plan.key])).slice(0, 28);
    const name = 'Hauau ' + campaignKey;
    const groupName = name + ' | TikTok';
    const budget = plan.budgetCents / 100;
    const identity = { identity_id: account.identityId, identity_type: account.identityType };
    if (account.identityType === 'BC_AUTH_TT')
        identity.identity_authorized_bc_id = account.identityAuthorizedBcId;
    const [advertiser, identityData] = await Promise.all([
        request(account, 'advertiser/info', { advertiser_ids: [account.accountId], fields: ['advertiser_id', 'currency'] }),
        request(account, 'identity/info', { ...common, ...identity }),
    ]);
    requireState(((_b = (_a = advertiser.list) === null || _a === void 0 ? void 0 : _a.find((r) => r.advertiser_id === account.accountId)) === null || _b === void 0 ? void 0 : _b.currency) === 'EUR', 'advertiser currency or account changed');
    const authorized = identityData.identity_info;
    requireState((authorized === null || authorized === void 0 ? void 0 : authorized.identity_id) === account.identityId && authorized.identity_type === account.identityType &&
        authorized.available_status === 'AVAILABLE' && authorized.can_push_video === true && authorized.is_gpppa !== true, 'selected identity cannot publish ads');
    const campaign = await step('campaign', async () => {
        const row = unique(await list(account, 'campaign/get', { campaign_name: name }), 'campaign_name', name);
        return row && providerId(row.campaign_id);
    }, async () => providerId((await request(account, 'campaign/create', { ...common, campaign_name: name,
        objective_type: 'TRAFFIC', budget_mode: total, budget, operation_status: disabled,
        request_id: digest(name + '/campaign').slice(0, 32) }, true)).campaign_id));
    const verifyParent = async () => {
        const row = unique(await list(account, 'campaign/get', { campaign_ids: [campaign] }), 'campaign_id', campaign);
        requireState((row === null || row === void 0 ? void 0 : row.advertiser_id) === account.accountId && row.campaign_name === name &&
            row.objective_type === 'TRAFFIC' && row.operation_status === disabled && row.budget_mode === total &&
            Math.round(Number(row.budget) * 100) === plan.budgetCents, 'parent must be paused with the agreed lifetime budget');
    };
    await verifyParent();
    const group = await step('group', async () => {
        const row = unique(await list(account, 'adgroup/get', { campaign_ids: [campaign] }), 'adgroup_name', groupName);
        return row && providerId(row.adgroup_id);
    }, async () => providerId((await request(account, 'adgroup/create', { ...common, campaign_id: campaign,
        adgroup_name: groupName, promotion_type: 'WEBSITE', placement_type: 'PLACEMENT_TYPE_NORMAL',
        placements: ['PLACEMENT_TIKTOK'], location_ids: account.locationIds, budget_mode: total, budget,
        schedule_type: 'SCHEDULE_START_END', schedule_start_time: scheduleTime(start), schedule_end_time: scheduleTime(end),
        optimization_goal: 'CLICK', billing_event: 'CPC', bid_type: 'BID_TYPE_NO_BID', pacing: 'PACING_MODE_SMOOTH',
        operation_status: disabled, request_id: digest(name + '/group').slice(0, 32) }, true)).adgroup_id));
    const ads = [];
    for (const asset of plan.assets) {
        const marker = digest(asset.key).slice(0, 20);
        const video = await uploadMaterial(account, step, 'video_' + marker, 'video', asset.video);
        const cover = await uploadMaterial(account, step, 'cover_' + marker, 'image', asset.cover);
        const adName = name + ' | ' + marker;
        const text = caption(plan, asset.title);
        const adId = await step('ad_' + marker, async () => {
            const row = unique(await list(account, 'ad/get', { adgroup_ids: [group] }), 'ad_name', adName);
            return row && providerId(row.ad_id);
        }, async () => {
            const result = await request(account, 'ad/create', { ...common, adgroup_id: group, creatives: [{
                        ...identity, dark_post_status: 'ON', ad_name: adName, ad_format: 'SINGLE_VIDEO', video_id: video,
                        image_ids: [cover], ad_text: text, call_to_action: 'LEARN_MORE', landing_page_url: plan.landingUrl,
                        operation_status: disabled,
                    }] }, true);
            requireState(Array.isArray(result.ad_ids) && result.ad_ids.length === 1, 'ad creation response incomplete');
            return providerId(result.ad_ids[0]);
        });
        ads.push({ id: adId, key: marker, name: adName, text, video, cover });
    }
    const verifyChildren = async () => {
        const [groups, remoteAds] = await Promise.all([
            list(account, 'adgroup/get', { campaign_ids: [campaign] }),
            list(account, 'ad/get', { campaign_ids: [campaign] }),
        ]);
        const g = groups[0];
        requireState(groups.length === 1 && g.adgroup_id === group && g.adgroup_name === groupName &&
            g.advertiser_id === account.accountId && g.campaign_id === campaign && g.budget_mode === total &&
            Math.round(Number(g.budget) * 100) === plan.budgetCents && g.schedule_type === 'SCHEDULE_START_END' &&
            g.schedule_start_time === scheduleTime(start) && g.schedule_end_time === scheduleTime(end) &&
            g.promotion_type === 'WEBSITE' && g.optimization_goal === 'CLICK' && g.billing_event === 'CPC' &&
            sameMembers(g.placements, ['PLACEMENT_TIKTOK']) && sameMembers(g.location_ids, account.locationIds) &&
            [enabled, disabled].includes(g.operation_status), 'ad group, budget, targeting or schedule changed');
        requireState(sameMembers(remoteAds.map(r => r.ad_id), ads.map(a => a.id)), 'unexpected ads in parent');
        for (const ad of ads) {
            const remote = remoteAds.find(r => r.ad_id === ad.id);
            verifyAd(remote, ad, plan, account, campaign, group);
            // Spark Push can replace library IDs with the immutable TikTok post ID.
            // Pin that material on first observation, including across interrupted jobs.
            if (remote.tiktok_item_id) {
                const post = providerId(remote.tiktok_item_id);
                const observe = async () => post;
                requireState(await step('post_' + ad.key, observe, observe) === post, 'published ad material changed');
            }
        }
        return { groupEnabled: g.operation_status === enabled, disabledAds: remoteAds.filter(r => r.operation_status === disabled).map(r => r.ad_id) };
    };
    const children = await verifyChildren();
    await verifyParent();
    if (children.disabledAds.length) {
        await request(account, 'ad/status/update', { ...common, ad_ids: children.disabledAds, operation_status: enabled }, true);
    }
    if (!children.groupEnabled) {
        await request(account, 'adgroup/status/update', { ...common, adgroup_ids: [group], operation_status: enabled }, true);
    }
    const armed = await verifyChildren();
    requireState(armed.groupEnabled && !armed.disabledAds.length, 'ad delivery is not armed');
    await verifyParent();
    return campaign;
}
//# sourceMappingURL=tiktokCampaignProvision.js.map