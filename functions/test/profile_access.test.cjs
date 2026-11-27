const test = require('node:test');
const assert = require('node:assert/strict');
const {projectPublicAvatar, projectChatPlayback, getPublicAvatars} = require('../lib/publicAvatarDirectory');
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

test('signed-in single-profile playback exposes selected render inputs only', async () => {
  const source = {isPublic:true, liveAvatar:{agentId:'agent',model:'private model'},
    training:{heroVideoUrl:'hero.mp4',documents:['private notes'],voice:{elevenVoiceId:'voice',activeUrl:'voice recording'}},
    dynamics:{basic:{idleVideoUrl:'render',idleChunk1Url:'chunk',framesZipUrl:'source',latentsUrl:'latent'}}};
  assert.equal('playback' in projectPublicAvatar('avatar', source), false);
  assert.equal(projectPublicAvatar('avatar', {...source, deleting:true}),null);
  assert.deepEqual(projectChatPlayback(source),{video:{idleVideoUrl:'render',idleChunk1Url:'chunk'},
    heroVideoUrl:'hero.mp4',voiceId:null,agentId:null,dynamicsEnabled:true,voiceEnabled:false,lipsyncEnabled:false});
  assert.deepEqual(projectChatPlayback({...source,training:{voiceCloneChatEnabled:false,dynamicsEnabled:false,lipsyncEnabled:false}}),
    {video:{},heroVideoUrl:null,voiceId:null,agentId:null,dynamicsEnabled:false,voiceEnabled:false,lipsyncEnabled:false});
  await assert.rejects(getPublicAvatars.run({data:{id:'avatar',playback:true}}), {code:'unauthenticated'});
  await assert.rejects(getPublicAvatars.run({auth:{uid:'reader'},data:{playback:true}}), {code:'invalid-argument'});
});

test('Stripe verifies account ownership and card membership before granting access', async () => {
  const stripe = {
    accounts:{retrieve:async id => ({id,metadata:{userId:'owner'}})},
    paymentMethods:{retrieve:async id => ({id,customer:'customer',type:'card'})},
  };
  assert.equal((await ownedStripeAccount(stripe,'acct','owner')).id,'acct');
  await assert.rejects(ownedStripeAccount(stripe,'acct','other'), {code:'permission-denied'});
  await requireCard(stripe,{id:'customer'},'card');
  await assert.rejects(requireCard(stripe,{id:'other'},'card'), {code:'permission-denied'});
  await assert.rejects(requireCard(stripe,null,'card'), {code:'permission-denied'});
});
