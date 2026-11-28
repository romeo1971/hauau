"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.provisionMetaCampaign = provisionMetaCampaign;
const node_crypto_1 = require("node:crypto");
const adProvisionTypes_1 = require("./adProvisionTypes");
const graphRoot = 'https://graph.facebook.com/v27.0/';
const numeric = /^\d+$/;
const imageHash = /^[0-9a-f]{32}$/i;
const fail = (text) => new Error('Meta: ' + text);
const digest = (text) => (0, node_crypto_1.createHash)('sha256').update(text).digest('hex').slice(0, 32);
async function graph(token, path, params = {}, body) {
    var _a;
    const url = new URL(graphRoot + path);
    for (const [key, value] of Object.entries(params))
        url.searchParams.set(key, value);
    const response = await fetch(url, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token },
        ...(body && { body }), redirect: 'error', signal: AbortSignal.timeout(body instanceof FormData ? 90000 : 20000) });
    const reply = await response.json();
    if (!response.ok || reply.error) {
        const { code, error_subcode, is_transient } = (_a = reply.error) !== null && _a !== void 0 ? _a : {};
        const message = 'Meta ' + response.status + (code ? ' (' + code + (error_subcode ? '/' + error_subcode : '') + ')' : '');
        // Only documented parameter/permission/authentication failures unambiguously
        // rejected the request. Any other failed POST is reconciled by reading.
        if (body && response.status >= 400 && response.status < 500 && !is_transient && [10, 100, 190, 200].includes(code !== null && code !== void 0 ? code : 0))
            throw new adProvisionTypes_1.RejectedAdWrite(message);
        throw fail(message);
    }
    return reply;
}
async function list(token, path, fields, params = {}) {
    var _a, _b, _c;
    let after;
    const seen = new Set(), rows = [];
    do {
        const page = await graph(token, path, { fields, limit: '100', ...params, ...(after && { after }) });
        if (!Array.isArray(page.data))
            throw fail('Liste konnte nicht verifiziert werden.');
        rows.push(...page.data);
        after = ((_a = page.paging) === null || _a === void 0 ? void 0 : _a.next) ? (_b = page.paging.cursors) === null || _b === void 0 ? void 0 : _b.after : undefined;
        if (((_c = page.paging) === null || _c === void 0 ? void 0 : _c.next) && (!after || seen.has(after)))
            throw fail('Unvollständige Liste.');
        if (after)
            seen.add(after);
    } while (after);
    return rows;
}
function createdId(value) {
    if (typeof value !== 'string' || !numeric.test(value))
        throw fail('Annahme noch nicht bestätigt.');
    return value;
}
async function findNamed(token, path, name, field = 'name', asset = 'id') {
    const filters = path.endsWith('/advideos') || path.endsWith('/adimages') ? { [field]: name } : {};
    const records = (await list(token, path, field + ',' + asset, filters)).filter(row => row[field] === name);
    if (records.length > 1)
        throw fail('Mehrere Objekte mit derselben Kampagnenkennung.');
    if (!records.length)
        return;
    const value = records[0][asset];
    if (asset === 'id')
        return createdId(value);
    if (!value || !imageHash.test(value))
        throw fail('Bildkennung ist ungültig.');
    return value;
}
// Meta schedules at second precision. Round inward to keep the advertised window inside the owner's booking.
const startSecond = (ms) => Math.ceil(ms / 1000) * 1000;
const endSecond = (ms) => Math.floor(ms / 1000) * 1000;
function assertPaused(row, name, accountId, budget) {
    if (row.name !== name || row.account_id !== accountId || row.status !== 'PAUSED' || row.objective !== 'OUTCOME_TRAFFIC' ||
        Number(row.lifetime_budget) !== budget || Number(row.daily_budget || 0) !== 0)
        throw fail('Die pausierte Kampagne oder ihr Laufzeitbudget wurde verändert.');
}
async function provisionMetaCampaign(plan, account, step) {
    var _a, _b, _c, _d, _e, _f;
    const { accountId, token, pageId, instagramId, countries, beneficiary, payor } = account;
    const landing = new URL(plan.landingUrl);
    if (!numeric.test(accountId) || !numeric.test(pageId) || !numeric.test(instagramId) || !token ||
        !Array.isArray(countries) || !countries.length || countries.some(c => !/^[A-Z]{2}$/.test(c)) ||
        !(beneficiary === null || beneficiary === void 0 ? void 0 : beneficiary.trim()) || !(payor === null || payor === void 0 ? void 0 : payor.trim()) || !Number.isSafeInteger(plan.budgetCents) || plan.budgetCents <= 0 ||
        !Number.isSafeInteger(plan.start) || !Number.isSafeInteger(plan.end) || endSecond(plan.end) <= startSecond(plan.start) || plan.end <= Date.now() ||
        landing.protocol !== 'https:' || landing.username || landing.password || landing.pathname !== '/promotion.html' ||
        !landing.searchParams.get('campaign') || !plan.key || !plan.assets.length || plan.assets.length > 4 ||
        new Set(plan.assets.map(a => a.key)).size !== plan.assets.length || plan.assets.some(a => !a.key || !a.cover.length || !a.video.length))
        throw fail('Kampagnendaten oder Anzeigenkonto sind unvollständig.');
    const platforms = plan.placement ? [plan.placement] : ['facebook', 'instagram'];
    const locations = {
        publisher_platforms: platforms,
        ...(platforms.includes('facebook') && { facebook_positions: ['feed'] }),
        ...(platforms.includes('instagram') && { instagram_positions: ['stream'] }),
    };
    const act = 'act_' + accountId, scope = 'Hauau ' + digest(plan.key);
    const billing = await graph(token, act, { fields: 'id,account_status,currency' });
    if (billing.id !== act || billing.currency !== 'EUR' || billing.account_status !== 1)
        throw fail('Ein aktives EUR-Werbekonto ist erforderlich.');
    const makeId = async (edge, data) => createdId((await graph(token, act + '/' + edge, {}, new URLSearchParams(data))).id);
    const campaign = createdId(await step('campaign', () => findNamed(token, act + '/campaigns', scope), () => makeId('campaigns', { name: scope, objective: 'OUTCOME_TRAFFIC', special_ad_categories: '[]', status: 'PAUSED',
        buying_type: 'AUCTION', bid_strategy: 'LOWEST_COST_WITHOUT_CAP', lifetime_budget: String(plan.budgetCents) })));
    const checkParent = async () => assertPaused(await graph(token, campaign, { fields: 'name,account_id,status,objective,lifetime_budget,daily_budget' }), scope, accountId, plan.budgetCents);
    await checkParent();
    const setName = scope + ' Feed';
    const adset = createdId(await step('adset', () => findNamed(token, campaign + '/adsets', setName), () => makeId('adsets', { name: setName, campaign_id: campaign, status: 'ACTIVE', destination_type: 'WEBSITE',
        billing_event: 'IMPRESSIONS', optimization_goal: 'LINK_CLICKS', start_time: new Date(startSecond(plan.start)).toISOString(), end_time: new Date(endSecond(plan.end)).toISOString(),
        dsa_beneficiary: beneficiary, dsa_payor: payor, targeting: JSON.stringify({
            geo_locations: { countries }, age_min: 18, ...locations,
        }) })));
    const checkSet = async () => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j;
        const set = await graph(token, adset, { fields: 'name,campaign_id,configured_status,start_time,end_time,targeting,dsa_payor,dsa_beneficiary' });
        const same = (a, b) => Array.isArray(a) && a.length === b.length && b.every(x => a.includes(x));
        if (set.name !== setName || set.campaign_id !== campaign || set.configured_status !== 'ACTIVE' ||
            Date.parse((_a = set.start_time) !== null && _a !== void 0 ? _a : '') !== startSecond(plan.start) || Date.parse((_b = set.end_time) !== null && _b !== void 0 ? _b : '') !== endSecond(plan.end) || !same((_d = (_c = set.targeting) === null || _c === void 0 ? void 0 : _c.geo_locations) === null || _d === void 0 ? void 0 : _d.countries, countries) ||
            !same((_e = set.targeting) === null || _e === void 0 ? void 0 : _e.publisher_platforms, platforms) || !same(((_f = set.targeting) === null || _f === void 0 ? void 0 : _f.facebook_positions) || [], locations.facebook_positions || []) ||
            !same(((_g = set.targeting) === null || _g === void 0 ? void 0 : _g.instagram_positions) || [], locations.instagram_positions || []) || ((_j = (_h = set.targeting) === null || _h === void 0 ? void 0 : _h.age_min) !== null && _j !== void 0 ? _j : 0) < 18 ||
            (set.dsa_beneficiary && set.dsa_beneficiary !== beneficiary) || (set.dsa_payor && set.dsa_payor !== payor))
            throw fail('Zeitplan, Zielgruppe oder Anzeigengruppe wurde verändert.');
    };
    await checkSet();
    const adIds = [];
    let encoding = false;
    for (const asset of plan.assets) {
        const marker = scope + ' ' + digest(asset.key), key = digest(asset.key), fileName = marker + '.jpg';
        const video = createdId(await step('video-' + key, () => findNamed(token, act + '/advideos', marker, 'title'), async () => {
            var _a;
            const form = new FormData();
            form.set('title', marker);
            form.set('name', marker);
            form.set('source', new Blob([new Uint8Array(asset.video)], { type: 'video/mp4' }), marker + '.mp4');
            const result = await graph(token, act + '/advideos', {}, form);
            return createdId((_a = result.id) !== null && _a !== void 0 ? _a : result.video_id);
        }));
        const remoteVideo = await graph(token, video, { fields: 'id,title,status' });
        if (remoteVideo.id !== video || remoteVideo.title !== marker)
            throw fail('Videokennung passt nicht zum gebuchten Medium.');
        if (typeof remoteVideo.status !== 'object' || ((_a = remoteVideo.status) === null || _a === void 0 ? void 0 : _a.video_status) !== 'ready') {
            if (typeof remoteVideo.status === 'object' && ((_b = remoteVideo.status) === null || _b === void 0 ? void 0 : _b.video_status) === 'error')
                throw fail('Videoverarbeitung fehlgeschlagen.');
            encoding = true;
            continue;
        }
        const cover = await step('cover-' + key, () => findNamed(token, act + '/adimages', fileName, 'name', 'hash'), async () => {
            var _a, _b;
            const form = new FormData();
            form.set('filename', new Blob([new Uint8Array(asset.cover)], { type: 'image/jpeg' }), fileName);
            const result = await graph(token, act + '/adimages', {}, form), hash = (_b = (_a = result.images) === null || _a === void 0 ? void 0 : _a[fileName]) === null || _b === void 0 ? void 0 : _b.hash;
            if (!hash || !imageHash.test(hash))
                throw fail('Bildannahme noch nicht bestätigt.');
            return hash;
        });
        if (!imageHash.test(cover))
            throw fail('Ungültige Bildkennung.');
        const text = [asset.owner, asset.title].filter(Boolean).join(' · ') + (plan.message ? '\n' + plan.message : '');
        const story = { page_id: pageId, instagram_user_id: instagramId, video_data: { video_id: video, image_hash: cover,
                title: plan.title, message: text, call_to_action: { type: 'LEARN_MORE', value: { link: plan.landingUrl } } } };
        const creative = createdId(await step('creative-' + key, () => findNamed(token, act + '/adcreatives', marker), () => makeId('adcreatives', { name: marker, object_story_spec: JSON.stringify(story) })));
        const spec = (await graph(token, creative, { fields: 'object_story_spec' })).object_story_spec;
        if ((spec === null || spec === void 0 ? void 0 : spec.page_id) !== pageId || spec.instagram_user_id !== instagramId || ((_c = spec.video_data) === null || _c === void 0 ? void 0 : _c.video_id) !== video ||
            spec.video_data.image_hash !== cover || spec.video_data.message !== text || ((_e = (_d = spec.video_data.call_to_action) === null || _d === void 0 ? void 0 : _d.value) === null || _e === void 0 ? void 0 : _e.link) !== plan.landingUrl)
            throw fail('Der Anzeigeninhalt stimmt nicht mit der Kampagne überein.');
        // Active children stay effectively paused under this verified paused parent.
        // Its activation is exclusively the scheduler's decision.
        await checkParent();
        const ad = createdId(await step('ad-' + key, () => findNamed(token, adset + '/ads', marker), () => makeId('ads', { name: marker, adset_id: adset, status: 'ACTIVE', creative: JSON.stringify({ creative_id: creative }) })));
        const saved = await graph(token, ad, { fields: 'adset_id,creative{id},configured_status' });
        if (saved.adset_id !== adset || ((_f = saved.creative) === null || _f === void 0 ? void 0 : _f.id) !== creative || saved.configured_status !== 'ACTIVE')
            throw fail('Anzeigenbindung wurde verändert.');
        adIds.push(ad);
    }
    if (encoding)
        throw fail('Die vorbereiteten Kampagnenvideos werden noch verarbeitet.');
    const [sets, ads] = await Promise.all([list(token, campaign + '/adsets', 'id'), list(token, campaign + '/ads', 'id')]);
    if (sets.length !== 1 || sets[0].id !== adset || ads.length !== adIds.length || ads.some(ad => !ad.id || !adIds.includes(ad.id)))
        throw fail('Die Kampagne enthält weitere oder noch nicht bestätigte Anzeigen.');
    await checkSet();
    await checkParent();
    return campaign;
}
//# sourceMappingURL=metaCampaignProvision.js.map