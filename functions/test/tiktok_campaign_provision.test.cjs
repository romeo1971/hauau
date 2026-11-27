const {test} = require('node:test');
const assert = require('node:assert/strict');
const {provisionTikTokCampaign} = require('../lib/tiktokCampaignProvision');
const {RejectedAdWrite} = require('../lib/adProvisionTypes');

const connection = {
  channel: 'tiktok', accountId: '9000000000000000001', token: 'mock-token', revision: 'test',
  timezone: 'Europe/Berlin', countries: ['DE'], locationIds: ['2921044'],
  identityId: '123', identityType: 'BC_AUTH_TT', identityAuthorizedBcId: '345',
};
function input() {
  const year = new Date().getUTCFullYear() + 2;
  return {
    key: 'offer', title: 'Ausgewählte Medien', message: 'Entdecke unsere Musik',
    landingUrl: 'https://example.test/promotion.html?campaign=offer', budgetCents: 31125,
    start: Date.UTC(year, 2, 27, 12), end: Date.UTC(year, 3, 2, 12),
    assets: ['a', 'b'].map(key => ({key, title: key, owner: key, video: Buffer.from('video'+key), cover: Buffer.from('image'+key)})),
  };
}
function fixture(t) {
  const f = {campaigns: [], groups: [], ads: [], videos: [], images: [], calls: [], currency: 'EUR', push: true,
    fail: undefined, afterCreateAd: undefined, cache: new Map(), pending: new Set()};
  let id = 200;
  const json = (data, code = 0) => Response.json({code, data});
  const paginate = rows => json({list: rows, page_info: {page: 1, total_page: 1}});
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url.hostname, 'business-api.tiktok.com');
    assert.equal(options.headers['Access-Token'], connection.token);
    const path = url.pathname.replace('/open_api/v1.3/', '').replace(/\/$/, '');
    const post = options.method === 'POST';
    const form = options.body instanceof FormData;
    const data = post ? (form ? Object.fromEntries(options.body) : JSON.parse(options.body)) : Object.fromEntries(url.searchParams);
    f.calls.push({path, data, post});
    if (f.fail) {
      const failure = f.fail(path);
      if (failure) return failure;
    }
    if (path === 'advertiser/info') return json({list: [{advertiser_id: connection.accountId, currency: f.currency}]});
    if (path === 'identity/info') return json({identity_info: {...data, available_status: 'AVAILABLE', can_push_video: f.push, is_gpppa: false}});
    if (path === 'campaign/get') return paginate(f.campaigns);
    if (path === 'adgroup/get') return paginate(f.groups);
    if (path === 'ad/get') return paginate(f.ads);
    if (path === 'campaign/create') {
      assert.equal(data.operation_status, 'DISABLE');
      const row = {...data, campaign_id: String(++id)};
      f.campaigns.push(row);
      return json(row);
    }
    if (path === 'adgroup/create') {
      assert.equal(data.operation_status, 'DISABLE');
      const row = {...data, adgroup_id: String(++id)};
      f.groups.push(row);
      return json(row);
    }
    if (path === 'ad/create') {
      assert.equal(data.creatives.length, 1);
      const creative = data.creatives[0];
      assert.equal(creative.operation_status, 'DISABLE');
      assert.equal(creative.dark_post_status, 'ON');
      assert.equal(creative.identity_authorized_bc_id, connection.identityAuthorizedBcId);
      const ad = {...creative, ad_id: String(++id), adgroup_id: data.adgroup_id,
        advertiser_id: data.advertiser_id, campaign_id: f.groups[0].campaign_id};
      f.ads.push(ad);
      if (f.afterCreateAd) await f.afterCreateAd(ad);
      return json({ad_ids: [ad.ad_id]});
    }
    if (path === 'ad/status/update' || path === 'adgroup/status/update') {
      assert.equal(f.campaigns[0].operation_status, 'DISABLE');
      const isAd = path === 'ad/status/update';
      const key = isAd ? 'ad_id' : 'adgroup_id';
      for (const row of isAd ? f.ads : f.groups) {
        if (data[key+'s'].includes(row[key])) row.operation_status = data.operation_status;
      }
      return json({});
    }
    const match = /^file\/(image|video)\/ad\/(search|upload)$/.exec(path);
    assert.ok(match, 'unhandled relative API path: '+path);
    const kind = match[1], files = kind === 'video' ? f.videos : f.images;
    if (match[2] === 'search') return paginate(files);
    assert.ok(form);
    assert.equal(data.upload_type, 'UPLOAD_BY_FILE');
    const bytes = await data[kind+'_file'].arrayBuffer();
    assert.equal(data[kind+'_signature'], require('node:crypto').createHash('md5').update(Buffer.from(bytes)).digest('hex'));
    const file = {file_name: data.file_name, signature: data[kind+'_signature'], [kind+'_id']: 'asset/'+String(++id)};
    files.push(file);
    return json(kind === 'video' ? [file] : file);
  });
  f.step = async (key, find, create) => {
    if (!f.cache.has(key)) {
      const known = await find();
      if (known) f.cache.set(key, known);
      else {
        if (f.pending.has(key)) throw Error('requires read-back');
        f.pending.add(key);
        try { f.cache.set(key, await create()); }
        catch (e) { if (e instanceof RejectedAdWrite) f.pending.delete(key); throw e; }
      }
    }
    return f.cache.get(key);
  };
  return f;
}

test('complete TikTok campaign uses approved media, native UTC dates, lifetime EUR caps and arms children only', async t => {
  const f = fixture(t), plan = input();
  const campaign = await provisionTikTokCampaign(plan, connection, f.step);
  assert.equal(campaign, f.campaigns[0].campaign_id);
  assert.equal(f.campaigns[0].operation_status, 'DISABLE');
  assert.equal(f.campaigns[0].budget, 311.25);
  assert.equal(f.groups[0].budget, 311.25);
  assert.equal(f.campaigns[0].budget_mode, 'BUDGET_MODE_TOTAL');
  assert.equal(f.groups[0].schedule_type, 'SCHEDULE_START_END');
  assert.equal(f.groups[0].schedule_start_time, new Date(plan.start).getUTCFullYear()+'-03-27 12:00:00');
  assert.equal(f.groups[0].schedule_end_time, new Date(plan.end).getUTCFullYear()+'-04-02 12:00:00');
  assert.deepEqual(f.groups[0].location_ids, connection.locationIds);
  assert.equal(f.groups[0].operation_status, 'ENABLE');
  assert.equal(f.ads.length, 2);
  assert.ok(f.ads.every(ad => ad.operation_status === 'ENABLE' && ad.landing_page_url === plan.landingUrl));
  assert.equal(f.images.length, 2);
  assert.equal(f.videos.length, 2);
  const writes = f.calls.filter(c => c.post).length;
  assert.equal(await provisionTikTokCampaign(plan, connection, f.step), campaign);
  assert.equal(f.calls.filter(c => c.post).length, writes);
});

test('Spark read-back binds the post ID, and an oversized description uses the complete approved title', async t => {
  const f = fixture(t), plan = input();
  plan.message = 'A'.repeat(101);
  f.afterCreateAd = ad => {
    ad.tiktok_item_id = '1000' + ad.ad_id;
    ad.video_id = null;
    ad.image_ids = [];
  };
  await provisionTikTokCampaign(plan, connection, f.step);
  assert.ok(f.ads.every(ad => ad.ad_text === plan.title));
  f.ads[0].tiktok_item_id = '9999';
  f.groups[0].operation_status = 'DISABLE';
  await assert.rejects(provisionTikTokCampaign(plan, connection, f.step), /material changed/);
  assert.equal(f.groups[0].operation_status, 'DISABLE');
});

test('a lost response after ad creation reconciles the same ad on retry, with no additional purchases or uploads', async t => {
  const f = fixture(t), plan = input();
  f.afterCreateAd = () => { f.afterCreateAd = undefined; throw new Error('unknown network result'); };
  await assert.rejects(provisionTikTokCampaign(plan, connection, f.step), /response unavailable/);
  assert.equal(f.ads.length, 1);
  assert.equal(f.groups[0].operation_status, 'DISABLE');
  await provisionTikTokCampaign(plan, connection, f.step);
  assert.equal(f.campaigns.length, 1);
  assert.equal(f.groups.length, 1);
  assert.equal(f.ads.length, 2);
  assert.equal(f.calls.filter(c => c.path === 'ad/create').length, 2);
});

test('ineligible identities, wrong currencies and expired schedules prevent all writes', async t => {
  const f = fixture(t), plan = input();
  f.push = false;
  await assert.rejects(provisionTikTokCampaign(plan, connection, f.step), /identity/);
  f.push = true;
  f.currency = 'USD';
  await assert.rejects(provisionTikTokCampaign(plan, connection, f.step), /currency/);
  f.currency = 'EUR';
  await assert.rejects(provisionTikTokCampaign({...plan, end: 0}, connection, f.step), /incomplete/);
  assert.equal(f.calls.filter(c => c.post).length, 0);
});

test('changed destination, extra ad, increased budget or active parent are rejected before arming', async t => {
  const f = fixture(t), plan = input();
  await provisionTikTokCampaign(plan, connection, f.step);
  const writes = f.calls.filter(c => c.post).length;
  f.groups[0].operation_status = 'DISABLE';
  f.ads[0].landing_page_url = 'https://example.test/other';
  await assert.rejects(provisionTikTokCampaign(plan, connection, f.step), /destination/);
  f.ads[0].landing_page_url = plan.landingUrl;
  f.ads.push({...f.ads[0], ad_id: '012345'});
  await assert.rejects(provisionTikTokCampaign(plan, connection, f.step), /unexpected ads/);
  f.ads.pop();
  f.groups[0].budget += 1;
  await assert.rejects(provisionTikTokCampaign(plan, connection, f.step), /budget/);
  f.campaigns[0].operation_status = 'ENABLE';
  await assert.rejects(provisionTikTokCampaign(plan, connection, f.step), /paused/);
  assert.equal(f.calls.filter(c => c.post).length, writes);
});

test('only definitive parameter rejection is retryable, and provider error bodies stay private', async t => {
  const f = fixture(t), plan = input();
  for (const [code, status, rejected] of [[40002,200,true], [50002,200,false], [40002,503,false]]) {
    f.pending.clear();
    f.fail = path => path === 'campaign/create' && Response.json({code, message:'sensitive payload'}, {status});
    await assert.rejects(provisionTikTokCampaign(plan, connection, f.step), e =>
      !e.message.includes('sensitive') && (e instanceof RejectedAdWrite) === rejected);
  }
});

