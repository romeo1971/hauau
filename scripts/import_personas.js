#!/usr/bin/env node
/*
  Importiert Persona-Texte als globale Pinecone-Dokumente via Cloud Function processDocument.
  - Chunkgröße ~700 Zeichen, Overlap 120 Zeichen
  - userId = 'global'
  - tags enthalten persona & scope=global_base
*/
const fs = require('fs');
const path = require('path');
const https = require('https');

const project = process.argv[2];
const token = process.env.HAUAU_ADMIN_ID_TOKEN;
const PERSONA_DIR = path.join(__dirname, '..', 'assets', 'personas');

function chunkText(text, size = 700, overlap = 120) {
  const chunks = [];
  let i = 0;
  for (let start = 0; start < text.length; start += (size - overlap)) {
    const end = Math.min(text.length, start + size);
    const slice = text.slice(start, end).trim();
    if (slice.length > 0) {
      chunks.push({ index: i++, text: slice });
    }
    if (end >= text.length) break;
  }
  return chunks;
}

function postJson(url, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const u = new URL(url);
    const req = https.request({
      method: 'POST',
      hostname: u.hostname,
      path: u.pathname + u.search,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer '+token,
        'Content-Length': data.length,
      },
    }, (res) => {
      const bufs = [];
      res.on('data', (c) => bufs.push(c));
      res.on('end', () => {
        const txt = Buffer.concat(bufs).toString('utf8');
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          try {
            const result = JSON.parse(txt);
            if (result.success !== true || result.count !== body.personas.length) throw Error();
            resolve(result);
          } catch { reject(new Error('Import wurde nicht bestätigt.')); }
        } else {
          reject(new Error(`HTTP ${res.statusCode}`));
        }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function personaMetaFromFilename(file) {
  const base = path.basename(file).toLowerCase();
  if (base.includes('psych_base')) {
    return { persona: ['psych_base','beziehung','trauer','suizid','empathie'], tags: ['rolle','haltung','empathie','safety'] };
  }
  if (base.includes('fitness')) {
    return { persona: ['fitness', 'coaching'], tags: ['fitness','motivation','coaching'] };
  }
  if (base.includes('sex') || base.includes('erotik') || base.includes('flirt')) {
    return { persona: ['sex','flirt','erotik'], tags: ['sex','flirt','erotik','kink','konsens'] };
  }
  return { persona: ['general'], tags: [] };
}

async function main() {
  if (!['hauau-dev','hauau-prod'].includes(project) || !token) {
    throw new Error('Zielprojekt als Argument und HAUAU_ADMIN_ID_TOKEN zur Laufzeit erforderlich.');
  }
  const CF_URL = 'https://us-central1-'+project+'.cloudfunctions.net/processDocument';
  if (!fs.existsSync(PERSONA_DIR)) {
    console.error('Persona-Verzeichnis fehlt:', PERSONA_DIR);
    process.exit(1);
  }
  const files = fs.readdirSync(PERSONA_DIR)
    .filter(f => f.endsWith('.txt'))
    .map(f => path.join(PERSONA_DIR, f));
  const personas = [];
  for (const file of files.sort()) {
    const text = fs.readFileSync(file, 'utf8');
    const chunks = chunkText(text, 750, 120); // ~750 Zeichen
    const meta = personaMetaFromFilename(file);
    for (const ch of chunks) {
      personas.push({
        documentId: `${path.basename(file)}#${ch.index}`,
        content: ch.text,
        tags: [...meta.tags, ...meta.persona.map(p => `persona:${p}`), 'scope:global_base'],
      });
    }
  }
  // Publish only a complete snapshot. A failed local read cannot truncate it.
  await postJson(CF_URL, {userId:'global',action:'replacePersonas',personas});
  console.log('DONE:', personas.length, 'chunks total.');
}

main().catch((e) => {
  console.error('Import-Fehler:', e.message);
  process.exit(1);
});
