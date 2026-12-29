// Localhost uses the public guest handlers with current Firestore data.
// Run from the Hauau project after compiling functions, with a signed-in gcloud CLI.
const express = require('express');
const admin = require('firebase-admin');
const {OAuth2Client} = require('google-auth-library');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');

const [webPort, apiPort] = process.argv.slice(2).map(Number);
if (![webPort, apiPort].every(p => Number.isInteger(p) && p > 0 && p <= 65535)) {
  throw Error('Usage: node functions/scripts/local_guest_media.cjs WEB_PORT API_PORT');
}
process.env.HAUAU_LOCAL_GUEST_READ_ONLY = '1';
const firebaseConfig = {projectId:'hauau-dev', storageBucket:'hauau-dev.firebasestorage.app'};
process.env.FIREBASE_CONFIG = JSON.stringify(firebaseConfig);
process.env.GCLOUD_PROJECT = firebaseConfig.projectId;
admin.initializeApp(firebaseConfig);
const cli = promisify(execFile);
const client = new OAuth2Client();
client.refreshHandler = async () => {
  const {stdout} = await cli('gcloud', ['config','config-helper','--quiet',
    '--project='+firebaseConfig.projectId,'--format=json(credential.access_token,credential.token_expiry)']);
  const {access_token,token_expiry} = JSON.parse(stdout).credential;
  return {access_token,expiry_date:Date.parse(token_expiry)};
};
// Both SDKs use the active local CLI login. Credentials remain in memory.
admin.firestore().settings({authClient:client});
admin.storage().bucket().storage.authClient.cachedCredential = client;
const {getMediaTimelineOffers} = require('../lib/mediaTimeline');
const {getMediaOfferPreview} = require('../lib/mediaOfferPreview');
const {promotionAction} = require('../lib/promotions');
const app = express();
app.disable('x-powered-by');
const origins = ['127.0.0.1','localhost'].map(host => 'http://' + host + ':' + webPort);
app.use((req,res,next) => {
  if (!origins.includes(req.get('origin')) || !['localhost','127.0.0.1'].includes(req.hostname)) return res.sendStatus(403);
  res.set({'Access-Control-Allow-Origin':req.get('origin'),'Vary':'Origin','Cache-Control':'no-store',
    'Access-Control-Allow-Headers':'Content-Type, X-Firebase-AppCheck, Firebase-Instance-ID-Token',
    'Access-Control-Allow-Methods':'POST, OPTIONS'});
  if(req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({limit:'8kb'}));
function guestRead(path, handler, fields, valid = () => true) {
  app.post('/'+path, async (req,res) => {
    const data = req.body?.data;
    if(!data || typeof data !== 'object' || Array.isArray(data) || req.get('authorization') ||
        Object.keys(data).some(field => !fields.includes(field)) || !valid(data)) return res.sendStatus(400);
    try {
      const result = await handler.run(data, {});
      res.json({result});
    } catch (err) {
      const code = err.httpErrorCode;
      console.error('%s: %s', path, code?.canonicalName || err.code || 'INTERNAL');
      res.status(code?.status || 500).json({error:{status:code?.canonicalName || 'INTERNAL',message:'Gastabruf fehlgeschlagen.'}});
    }
  });
}
guestRead('getMediaTimelineOffers',getMediaTimelineOffers,['avatarId','utcOffsetMinutes','paged','after']);
// Only the public landing read from the v2 callable, never another action.
guestRead('promotionAction',{run:data=>promotionAction.run({data})},
  ['action','id','includeDraftSlots','knownPhotos'],
  data=>data.action==='landing'&&typeof data.id==='string'&&data.includeDraftSlots===true);
guestRead('getMediaOfferPreview',getMediaOfferPreview,
  ['avatarId','mediaType','mediaId','documentId','utcOffsetMinutes','currency','playlistId','itemId','knownVersion','campaignId'],
  data => data.mediaType === 'audio' && !data.campaignId && typeof data.playlistId === 'string' && typeof data.itemId === 'string' ||
    data.mediaType === 'image' && typeof data.campaignId === 'string' && !!data.campaignId && !data.playlistId && !data.itemId);
app.listen(apiPort,'127.0.0.1',() => console.log('Lokaler Gast-Lesezugriff auf Port %d bereit.',apiPort));
