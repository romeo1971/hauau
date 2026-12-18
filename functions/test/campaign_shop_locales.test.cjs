const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');

const project = path.join(__dirname, '../..');
const source = file => readFile(path.join(project, file), 'utf8').then(JSON.parse);
const placeholders = text => (text.match(/\{[\w]+\}/g) || []).sort();

test('a free file carries no extra currency into the cart total', async () => {
  const {cartPrices} = await import('../../web/campaign-cart.js');
  const free = {cents:0, currency:'usd'};
  const paid = {cents:1, currency:'eur'};
  const labels = {locale:'fr', 'campaignShop.free':'Gratuit'};

  assert.equal(cartPrices([free, {...free, currency:'eur'}], labels), 'Gratuit');
  // Historical currencies cannot enter a current checkout, even at zero.
  assert.equal(cartPrices([free, {...free, currency:'jpy'}], labels), '');
  assert.equal(cartPrices([paid, {...paid, currency:'jpy'}], labels), '');
  const cent = new Intl.NumberFormat('fr', {style:'currency',currency:'EUR'}).format(0.01);
  assert.equal(cartPrices([paid], labels), cent);
  assert.equal(cartPrices([free, paid], labels), cent);
  assert.equal(cartPrices([free, {currency:'eur'}], labels), '');
});

test('fallback previews accept a real zero or one cent and reject missing and invalid product amounts', async () => {
  const {productPriceCents} = await import('../../web/campaign-euro-price.js');
  assert.equal(productPriceCents(0), 0);
  assert.equal(productPriceCents(0.01), 1);
  for(const amount of [null, undefined, '0', 0.001, -1, Infinity])
    assert.equal(productPriceCents(amount), null);
});

test('every language offered by the landing page serves complete local shop copy with matching placeholders', async t => {
  const {fillLandingLanguages, landingCatalog} = await import('../../web/campaign-language.js');
  const locales = [];
  const previous = global.Option;
  global.Option = class { constructor(text, value) { this.value = value; } };
  t.after(() => {
    if (previous === undefined) delete global.Option;
    else global.Option = previous;
  });
  fillLandingLanguages({replaceChildren() {}, add(option) { locales.push(option.value); }});

  assert.ok(locales.includes('en') && locales.includes('de'));
  assert.equal(new Set(locales).size, locales.length);

  t.mock.method(global, 'fetch', async resource => {
    const {pathname} = new URL(resource, 'http://localhost/');
    const file = pathname.startsWith('/assets/assets/lang/')
      ? pathname.replace('/assets/assets/lang/', 'assets/lang/')
      : path.join('web', pathname);
    const catalog = await source(file);
    return {ok: true, json: async () => catalog};
  });

  const template = await source('assets/lang/lang.template.json');
  const keys = Object.keys(template).filter(key => key.startsWith('campaignShop.')).sort();
  assert.ok(keys.includes('campaignShop.deliveryConsent'));
  assert.ok(keys.includes('campaignShop.previewCreditResult'));
  for (const locale of locales) {
    const labels = await landingCatalog(locale);
    assert.deepEqual(Object.keys(labels).filter(key => key.startsWith('campaignShop.')).sort(), keys, locale);
    for (const key of keys) {
      const label = labels[key];
      assert.ok(typeof label === 'string' && label.trim(), locale + ' ' + key);
      assert.deepEqual(placeholders(label), placeholders(template[key]), locale + ' ' + key);
    }
  }
});
