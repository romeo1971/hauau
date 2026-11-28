const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');

const project = path.join(__dirname, '../..');
const source = file => readFile(path.join(project, file), 'utf8').then(JSON.parse);
const placeholders = text => (text.match(/\{[\w]+\}/g) || []).sort();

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
