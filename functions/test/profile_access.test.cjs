const test = require('node:test');
const assert = require('node:assert/strict');
const {projectPublicAvatar, projectChatPlayback, getPublicAvatars, favoriteLabels} = require('../lib/publicAvatarDirectory');
const {ownedStripeAccount, requireCard} = require('../lib/stripeAccountOwner');

test('private profiles and unpublished fields stay outside the public directory', () => {
  const profile = {
    userId:'owner', firstName:'Private name', nickname:'Visible name', nicknamePublic:true,
    lastName:'Private surname', writtenTexts:['memory'], training:{voice:'sample'}, textFileUrls:['document'],
    avatarImageUrl:'hero', imageUrls:['hero','hidden','shown'], imageTimeline:{explorerVisible:{shown:true}},
  };
  assert.equal(projectPublicAvatar('profile', profile),null);
  const view = projectPublicAvatar('profile', {...profile,isPublic:true});
  assert.deepEqual(view, {id:'profile',isPublic:true,firstNamePublic:false,firstName:'Avatar',
    nicknamePublic:true,nickname:'Visible name',lastNamePublic:false,lastName:null,role:null,greetingText:null,
    avatarImageUrl:'hero',imageUrls:['hero','shown']});
});

test('favorite selections require a member and a bounded list of ids', async () => {
  const request = (id, auth) => getPublicAvatars.run({auth, data: {favorite:true, id}});
  await assert.rejects(request(['a']), {code: 'unauthenticated'});
  await assert.rejects(request(['a'], {uid:'visitor', token:{firebase:{sign_in_provider:'anonymous'}}}),
    {code: 'unauthenticated'});
  for (const ids of [[], ['bad/id'], Array(51).fill('a')]) {
    await assert.rejects(request(ids, {uid:'member'}), {code:'invalid-argument'});
  }
});

test('favorite labels batch public, owned, granted and locked rows without returning media or protected names', async () => {
  const roots = {
    visible: {isPublic:true, nickname:'Shown', nicknamePublic:true},
    hidden: {isPublic:true},
    owned: {userId:'viewer'},
    guest: {firstNamePublic:true},
    member: {}, expired: {}, blocked: {}, unknown: {}, removed: {deleting:true},
    erasing: {isPublic:true,userId:'erasing'}, reserved: {userId:'reserved'},
  };
  const batches = [];
  const ref = path => ({path, collection: name => ({doc: id => ref(path+'/'+name+'/'+id)})});
  const db = {
    collection: name => ref('').collection(name),
    async getAll(...refs) {
      const options = refs.pop();
      assert.ok(options.fieldMask.length);
      batches.push(refs.length);
      if (options.fieldMask.includes('deletionUntil')) {
        assert.deepEqual(refs.map(row => row.path), ['author','viewer','erasing','reserved'].flatMap(id =>
          ['/accountErasures/'+id,'/creditPackageOrders/'+id]));
        return refs.map(row => ({
          exists: row.path === '/accountErasures/erasing' || row.path === '/creditPackageOrders/reserved',
          get: key => key === 'deletionUntil' && row.path === '/creditPackageOrders/reserved' ? Date.now()+60000 : undefined,
        }));
      }
      return refs.map(doc => {
        const [, , id, kind] = doc.path.split('/');
        const fields = kind === 'avatarMembers'
          ? {joined: id !== 'unknown', version: id === 'expired' ? 'old' : 'v', blocked: id === 'blocked'}
          : kind === 'privateAccess' ? {hash: id === 'guest' ? null : 'protected', version:'v'}
          : {userId:'author', firstName:'Example', isPublic:false, avatarImageUrl:'photo', ...roots[id]};
        return {id, ref:doc, exists:!!roots[id], data:()=>fields, get: k => fields[k]};
      });
    },
  };
  const labels = await favoriteLabels(db, 'viewer', [...Object.keys(roots), 'missing']);
  assert.deepEqual(batches, [12, 6, 6, 8]);
  assert.deepEqual(labels, [
    {id:'visible', isPublic:true, name:'Shown'},
    {id:'hidden', isPublic:true, name:'Avatar'},
    {id:'owned', isPublic:false, name:'Example'},
    {id:'guest', isPublic:false, name:'Example'},
    {id:'member', isPublic:false, name:'Example'},
    {id:'expired', isPublic:false, name:'Avatar'},
    {id:'blocked', isPublic:false, name:'Avatar'},
  ]);
});

test('signed-in single-profile playback exposes selected render inputs only', async t => {
  const prior = process.env.LIVE_VOICE_CHAT;
  t.after(() => {
    if (prior === undefined) delete process.env.LIVE_VOICE_CHAT;
    else process.env.LIVE_VOICE_CHAT = prior;
  });
  delete process.env.LIVE_VOICE_CHAT;
  const source = {isPublic:true, liveAvatar:{agentId:'agent',model:'private model'},
    training:{heroVideoUrl:'hero.mp4',documents:['private notes'],voice:{elevenVoiceId:'voice',activeUrl:'voice recording'}},
    dynamics:{basic:{idleVideoUrl:'render',idleChunk1Url:'chunk',framesZipUrl:'source',latentsUrl:'latent'}}};
  assert.equal('playback' in projectPublicAvatar('avatar', source), false);
  assert.equal(projectPublicAvatar('avatar', {...source, deleting:true}),null);
  assert.deepEqual(projectChatPlayback(source),{video:{idleVideoUrl:'render',idleChunk1Url:'chunk'},
    heroVideoUrl:'hero.mp4',voiceId:null,agentId:null,dynamicsEnabled:true,voiceEnabled:false,lipsyncEnabled:false});
  process.env.LIVE_VOICE_CHAT = '1';
  assert.deepEqual(projectChatPlayback(source),{video:{idleVideoUrl:'render',idleChunk1Url:'chunk'},
    heroVideoUrl:'hero.mp4',voiceId:'voice',agentId:'agent',dynamicsEnabled:true,voiceEnabled:true,lipsyncEnabled:true});
  assert.equal('playback' in projectPublicAvatar('avatar',source),false);
  assert.deepEqual(projectChatPlayback({...source,training:{voiceCloneChatEnabled:false,dynamicsEnabled:false,lipsyncEnabled:false}}),
    {video:{},heroVideoUrl:null,voiceId:null,agentId:null,dynamicsEnabled:false,voiceEnabled:false,lipsyncEnabled:false});
  await assert.rejects(getPublicAvatars.run({data:{id:'avatar',playback:true}}), {code:'unauthenticated'});
  await assert.rejects(getPublicAvatars.run({auth:{uid:'reader'},data:{playback:true}}), {code:'invalid-argument'});
});

test('Stripe ownership needs an authoritative binding even when metadata matches', {
  skip: !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || ''),
}, async t => {
  const app = require('firebase-admin').initializeApp({projectId:'demo-ownership-'+crypto.randomUUID().slice(0,8)});
  t.after(() => app.delete());
  const stripe = {accounts:{retrieve:async id => ({id,metadata:{userId:'owner'}})}};
  await assert.rejects(ownedStripeAccount(stripe,'acct','owner'), {code:'permission-denied'});
  await app.firestore().doc('stripeSellerBindings/acct').set({uid:'owner',status:'active'});
  assert.equal((await ownedStripeAccount(stripe,'acct','owner')).id,'acct');
  await assert.rejects(ownedStripeAccount(stripe,'acct','other'), {code:'permission-denied'});
  await app.firestore().doc('stripeSellerBindings/acct').update({uid:'other'});
  await assert.rejects(ownedStripeAccount(stripe,'acct','owner'), {code:'permission-denied'});
});

test('Stripe verifies card membership before granting access', async () => {
  const stripe = {
    paymentMethods:{retrieve:async id => ({id,customer:'customer',type:'card'})},
  };
  await requireCard(stripe,{id:'customer'},'card');
  await assert.rejects(requireCard(stripe,{id:'other'},'card'), {code:'permission-denied'});
  await assert.rejects(requireCard(stripe,null,'card'), {code:'permission-denied'});
});
