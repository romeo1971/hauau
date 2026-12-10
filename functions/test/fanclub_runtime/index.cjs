// Only the feature's callables are loaded in the local browser integration suite.
if(process.env.GCLOUD_PROJECT!=='demo-hauau-circles')throw new Error('Local demo project required');
const admin=require('firebase-admin');
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8081';
process.env.FIREBASE_STORAGE_EMULATOR_HOST='127.0.0.1:9199';
admin.initializeApp({projectId:'demo-hauau-circles',storageBucket:'demo-hauau-circles.appspot.com'});
exports.circleAction=require('../../lib/circles').circleAction;
exports.fanVideoAction=require('../../lib/fanVideos').fanVideoAction;
exports.timelineAdAction=require('../../lib/timelineAds').timelineAdAction;
exports.ghostCreditOverview=require('../../lib/ghostWallet').ghostCreditOverview;
