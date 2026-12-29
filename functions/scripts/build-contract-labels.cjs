// Firebase packages only functions/. Include the receipt strings from the
// same catalogues as Flutter without shipping unrelated UI text to the API.
const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(__dirname, '../../assets/lang');
const result = {};
function add(language, file) {
  const labels = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entries = Object.entries(labels).filter(([key]) => key.startsWith('contract.'));
  result[language] = Object.fromEntries(entries.map(([key, text]) => [key.slice('contract.'.length), text]));
}
for (const file of fs.readdirSync(directory)) {
  if (/^[a-z]{2}(?:-Han[st])?\.json$/.test(file)) add(path.basename(file, '.json'), path.join(directory, file));
}
add('ta', path.resolve(__dirname, '../../web/campaign-i18n/ta.json'));
for (const [language, catalog] of Object.entries(result)) {
  for (const key of Object.keys(result.de)) {
    if (!catalog[key]?.trim()) throw Error('Missing contract.' + key + ' in ' + language);
  }
}
const output = path.resolve(__dirname, '../lib');
fs.mkdirSync(output, {recursive: true});
fs.writeFileSync(path.join(output, 'contract-labels.json'), JSON.stringify(result));
