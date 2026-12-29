import {documentLanguage, landingCatalog, landingDirection} from './campaign-language.js?aurora=20';

export const labels = {};
const form = document.getElementById('declaration');
const embedded = document.querySelector('[data-copy]')?.textContent;
const language = documentLanguage();
if (language !== 'de' || !embedded) {
  // The German form stays usable when a catalogue is unavailable.
  try {
    Object.assign(labels, await landingCatalog(language));
    if (form) {
      document.documentElement.lang = language;
      document.documentElement.dir = landingDirection(language);
    }
  } catch {
    if (!embedded) Object.assign(labels, await landingCatalog('de'));
  }
}
for (const node of document.querySelectorAll('[data-copy]')) {
  const key = node.dataset.copy;
  labels[key] ??= node.textContent;
  node.textContent = labels[key];
  if (!form) {
    node.lang = labels['contract.keep'] ? language : 'de';
    node.dir = landingDirection(node.lang);
  }
}
if (new URLSearchParams(location.search).has('lang') || language !== 'de') {
  for (const link of document.querySelectorAll('a[data-route], #another, a[data-copy][href]')) {
    const url = new URL(link.href);
    url.searchParams.set('lang', language);
    link.href = url.href;
  }
}
