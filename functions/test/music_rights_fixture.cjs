const assert = require('node:assert/strict');
const {manageMediaMusicRights} = require('../lib/mediaMusicRights');

async function declareFixtureMusicRights({avatarId, documentId, mediaType, expectedUrl, sellerId}, declaration) {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? '', /^127\.0\.0\.1:\d+$/);
  const auth = {uid: sellerId};
  const target = {avatarId, documentId, mediaType, expectedUrl};
  const current = await manageMediaMusicRights.run({auth, data: {...target, action: 'get'}});
  return manageMediaMusicRights.run({auth, data: {
    ...target, action: 'set', sourceVersion: current.sourceVersion, sourcePath: current.sourcePath, sourceGeneration:current.sourceGeneration,
    previousReceiptId: current.declaration?.receiptId ?? null,
    declaration:{...declaration,...(['noMusic','direct'].includes(declaration.kind)&&{societyRegistered:false})},
  }});
}

function silentWav(durationMs) {
  const rate = 1000, samples = durationMs;
  const data = Buffer.alloc(44 + samples + samples % 2, 128);
  data.write('RIFF',0); data.writeUInt32LE(data.length-8,4);
  data.write('WAVEfmt ',8); data.writeUInt32LE(16,16);
  data.writeUInt16LE(1,20); data.writeUInt16LE(1,22);
  data.writeUInt32LE(rate,24); data.writeUInt32LE(rate,28);
  data.writeUInt16LE(1,32); data.writeUInt16LE(8,34);
  data.write('data',36); data.writeUInt32LE(samples,40);
  return data;
}

module.exports = {declareFixtureMusicRights,silentWav};
