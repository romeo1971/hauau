const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash, webcrypto} = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');

const script = fs.readFileSync(require.resolve('../web/private-gallery-authorization.js'), 'utf8');
const posterScript = fs.readFileSync(require.resolve('../web/owner-video-poster.js'), 'utf8');
const options = {projectId:'demo', appId:'owner-test', storageBucket:'demo.test'};
const id = 'private', uid = 'owner', version = 'v3', generation = '21';
const scope = JSON.stringify([options.projectId, uid, 1000, id, version]);
const path = name => 'avatars/' + id + '/' + name;
const url = name => 'gs://' + options.storageBucket + '/' + path(name);
const digest = parts => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const key = digest([path('clip')]);
const source = {revision:version, sourceRevision:{seconds:4,nanoseconds:17}};
const confirmed = {fromCache:false, hasPendingWrites:false};
const flush = () => new Promise(resolve => setImmediate(resolve));

function ownerFixture() {
  const calls = {gets:[], subscriptions:[], storage:[], fallbacks:[]};
  const changes = new Map(), accounts = new Set();
  const state = {
    row:{userId:uid,isPublic:false,nickname:'Owner avatar',shortBio:'Bio',greetingText:'Hello',
      avatarImageUrl:url('cover'),imageUrls:[url('cover'),url('hidden'),url('visible')],
      imageTimeline:{explorerVisible:{[url('visible')]:true}},training:{heroVideoUrl:url('clip')}},
    profile:{favoriteAvatarIds:[id]}, rowMetadata:confirmed, profileMetadata:confirmed, generation,
    fallback:{state:'blocked'}
  };
  const initialAccount = {uid,metadata:{lastSignInTime:new Date(1000).toUTCString()}};
  const auth = {currentUser:initialAccount, onAuthStateChanged(fn) {
    accounts.add(fn);
    queueMicrotask(() => { if (accounts.has(fn)) fn(auth.currentUser); });
    return () => accounts.delete(fn);
  }};
  const document = name => ({
    collection: collection => ({doc: part => document(name+'/'+collection+'/'+part),
      where: (field,op,value) => ({limit:count=>({get:async options=>{
        calls.gets.push([name,collection,field,op,value,count,options.source]);
        return {size:1,docs:[{id:'one',metadata:state.posterMetadata || confirmed,data:()=>state.movie}]};
      }})})}),
    async get() {
      calls.gets.push(name);
      throw new Error('one-shot document read');
    },
    onSnapshot(request, accept, fail) {
      assert.equal(request.includeMetadataChanges,true);
      assert.ok(!changes.has(name),'only one current listener for '+name);
      changes.set(name,{accept,fail});
      calls.subscriptions.push(name);
      const isRow = name === 'avatars/'+id;
      if (isRow || name === 'users/'+uid) {
        const ready = isRow ? state.waitForRow : null;
        Promise.resolve(ready).then(() => {
          if (changes.get(name)?.accept !== accept) return;
          const data = structuredClone(isRow ? state.row : state.profile);
          accept({data:()=>data,metadata:isRow ? state.rowMetadata : state.profileMetadata});
        });
      }
      return () => changes.delete(name);
    }
  });
  const app = {
    options,auth:()=>auth,firestore:()=>({collection:name=>({doc:part=>document(name+'/'+part)})}),
    storage:()=>({ref(name) {
      return this.refFromURL(state.overrideHint || 'gs://'+options.storageBucket+'/'+name);
    },refFromURL(raw) {
      const file = new URL(raw);
      return {bucket:file.hostname, fullPath:file.pathname.slice(1), async getMetadata() {
        calls.storage.push(raw);
        state.onStorage?.();
        if (state.waitForStorage) await state.waitForStorage;
        if (state.metadataError) throw state.metadataError;
        return {generation:state.generation};
      }};
    }}),
    functions(region) {
      assert.equal(region,'us-central1');
      return {httpsCallable(name) {
        assert.equal(name,'avatarAccess');
        return async request => {
          calls.fallbacks.push({...request});
          if (state.waitForOpen) await state.waitForOpen;
          return {data:state.fallback};
        };
      }};
    }
  };
  const self = {};
  const timers = new Map();
  const clock = {
    setTimeout(fn,delay) { timers.set(fn,delay); return fn; },
    clearTimeout(id) { timers.delete(id); }
  };
  vm.runInNewContext(posterScript+'\n'+script,{self,URL,firebase:{initializeApp:()=>app},importScripts(){},crypto:webcrypto,TextEncoder,...clock});
  const newGuard = () => self.hauauGalleryAuthorization({scope,options,sdk:'12.0.0'});
  const guard = newGuard();
  const results = [];
  function resume() {
    return guard.resume(key,generation,(profile,stamp)=>results.push({profile,stamp}),false,true);
  }
  function emit(channel,data,metadata=confirmed) {
    const names = {member:'avatars/'+id+'/avatarMembers/'+uid,source:'avatars/'+id+'/accessState/current',
      row:'avatars/'+id,user:'users/'+uid};
    const value = structuredClone(data);
    changes.get(names[channel])?.accept({data:()=>value, metadata});
  }
  function signIn(user) {
    auth.currentUser = user;
    for (const fn of [...accounts]) fn(user);
  }
  return {state, calls, results, emit, resume, signIn, initialAccount, guard, newGuard, timers, changes};
}

const navigationVideo = () => ({
  state:'granted',version,confirmedKey:key,generation,media:[{key,type:'video'}],
});

test('only a confirmed owner video receives its own stored thumbnail', async () => {
  const sourceUrl = url('videos/one_clip.mp4');
  const thumbUrl = 'https://storage.googleapis.com/'+options.storageBucket+'/'+path('videos/thumbs/one_uuid.jpg');
  const videoKey = digest([path('videos/one_clip.mp4')]);
  for (const mode of ['current','changed','unconfirmed','another upload']) {
    const {guard,state,emit,calls} = ownerFixture();
    state.row.training.heroVideoUrl = sourceUrl;
    state.movie = {url:sourceUrl,thumbUrl};
    if (mode === 'changed') state.movie.url += '.new';
    if (mode === 'unconfirmed') state.posterMetadata = {fromCache:true};
    if (mode === 'another upload') state.movie.thumbUrl = thumbUrl.replace('one_', 'other_');
    let profile;
    await guard.resume(videoKey,generation,value=>{profile=value;},false,true);
    assert.equal(profile,undefined);
    emit('source',source);
    emit('member',{});
    assert.equal(profile.media.find(m=>m.key===videoKey).poster,mode === 'current' ? thumbUrl : undefined);
    assert.deepEqual(calls.gets,[['avatars/'+id,'videos','url','==',sourceUrl,2,'server']]);
    emit('member',{blocked:true});
    assert.equal(profile,null);
  }
});

test('only the live owner guard exposes the confirmed path until revocation', async () => {
  const {calls,guard,newGuard,resume,emit,results} = ownerFixture();
  await resume();
  assert.equal(guard.ownerPath(key),null);
  emit('source',source);
  assert.equal(guard.ownerPath(key),null);
  emit('member',{});
  assert.equal(results[0].profile.isOwner,true);
  assert.equal(guard.ownerPath(key),path('clip'));
  assert.equal(guard.ownerPath('other'),null);
  const other = newGuard();
  other.warm();
  assert.equal(other.ownerPath(key),null);
  assert.deepEqual(calls.storage,[url('clip')]);
  assert.deepEqual(calls.fallbacks,[]);
  emit('member',{blocked:true});
  assert.equal(results.at(-1).profile,null);
  assert.equal(guard.ownerPath(key),null);
});

function incomingHome(hint = path('clip')) {
  const fixture = ownerFixture();
  const send = (profile,stamp) => fixture.results.push({profile,stamp});
  return {...fixture,resume:(ownerHint = true,neighbor = true,home = true) =>
    fixture.guard.resume(key,generation,send,neighbor,ownerHint,home,hint)};
}

test('a fresh worker checks Storage while the owner row is still pending', async () => {
  const {guard,state,calls,results,resume,emit} = incomingHome();
  const row = Promise.withResolvers(), storage = Promise.withResolvers();
  state.waitForRow = row.promise;
  state.onStorage = storage.resolve;
  const done = resume();
  await storage.promise;
  assert.equal(calls.subscriptions.length,4);
  emit('source',source);
  emit('member',{});
  assert.equal(guard.ownerPath(key),null);
  assert.deepEqual(results,[]);
  row.resolve();
  await done;
  assert.equal(results.length,1);
  assert.equal(guard.ownerPath(key),path('clip'));
  assert.deepEqual(calls.storage,[url('clip')]);
  assert.deepEqual(calls.fallbacks,[]);
  guard.end();
  assert.equal(guard.ownerPath(key),null);
});

test('a signed-out viewer cannot prefetch metadata', async () => {
  const {guard,calls,signIn,resume,results} = incomingHome();
  signIn(null);
  await resume();
  assert.equal(guard.ownerPath(key),null);
  assert.deepEqual(calls.storage,[]);
  assert.deepEqual(calls.fallbacks,[]);
  assert.deepEqual(results,[{profile:null,stamp:undefined}]);
});

for (const event of ['end','another user','new login','live revocation','failed request']) {
  test('Home discards late metadata after '+event, async () => {
    const {state,guard,calls,signIn,initialAccount,resume,emit,results} = incomingHome();
    const storage = Promise.withResolvers(), started = Promise.withResolvers();
    state.waitForStorage = storage.promise;
    state.onStorage = started.resolve;
    const pending = resume();
    await started.promise;
    emit('source',source);
    emit('member',{});
    assert.deepEqual(results,[]);
    if (event === 'end') guard.end();
    if (event === 'another user') signIn({...initialAccount,uid:'other'});
    if (event === 'new login') signIn({...initialAccount,metadata:{lastSignInTime:new Date(7000).toUTCString()}});
    if (event === 'live revocation') emit('member',{blocked:true});
    if (event === 'failed request') storage.reject(Error('unavailable'));
    else storage.resolve();
    await pending;
    assert.equal(guard.ownerPath(key),null);
    assert.deepEqual(results,event === 'end' ? [] : [{profile:null,stamp:undefined}]);
    assert.equal(calls.fallbacks.length,event === 'failed request' ? 1 : 0);
    assert.deepEqual(calls.storage,[url('clip')]);
  });
}

for (const [label,ownerHint,prior] of [
  ['favorite',false,{isOwner:false,favorite:true}],
  ['passwordless visitor',false,{isOwner:false,passwordless:true}],
  ['visitor with an owner hint',true,{isOwner:false,favorite:true}],
  ['owner without an owner hint',false,{isOwner:true}],
]) {
  test('Home requests the current server profile: '+label, async () => {
    const {state,calls,results,resume,emit,guard} = incomingHome();
    if (!prior.isOwner) state.row.userId = 'other';
    const server = Promise.withResolvers();
    state.waitForOpen = server.promise;
    state.fallback = {...navigationVideo(),...prior,name:'Current name'};
    const done = resume(ownerHint);
    await flush();
    emit('member',{joined:true,version});
    emit('source',{...source,sourceRevision:'current'});
    assert.deepEqual(results,[]);
    server.resolve();
    await done;
    assert.deepEqual(calls.fallbacks,[{avatarId:id,action:'open',key,knownGeneration:generation,version}]);
    assert.deepEqual(results,[{profile:state.fallback,stamp:'current'}]);
    assert.equal(guard.ownerPath(key),null);
    if (!ownerHint) assert.deepEqual(calls.storage,[]);
    emit('member',{blocked:true});
    assert.equal(results.at(-1).profile,null);
  });
}

test('Home rejects a fresh visitor check when the server now denies access', async () => {
  const {calls,results,resume,emit} = incomingHome();
  await resume(false);
  emit('member',{joined:true,version});
  emit('source',source);
  assert.equal(calls.fallbacks.length,1);
  assert.deepEqual(results,[{profile:null,stamp:undefined}]);
});

for (const late of ['row','user','source','member']) {
  test('Home waits for a live '+late+' snapshot even with the correct path', async () => {
    const {state,calls,results,emit,resume} = incomingHome();
    if (late === 'row') state.rowMetadata = {fromCache:true};
    if (late === 'user') state.profileMetadata = {hasPendingWrites:true};
    const done = resume();
    await flush();
    emit('member',{},late === 'member' ? {fromCache:true} : confirmed);
    emit('source',source,late === 'source' ? {hasPendingWrites:true} : confirmed);
    if (late === 'member' || late === 'source') await done;
    else await flush();
    assert.deepEqual(results,[]);
    emit(late,{row:state.row,user:state.profile,source,member:{}}[late]);
    await done;
    assert.equal(results.length,1);
    assert.equal(results[0].stamp,'4.17');
    assert.equal(results[0].profile.name,state.row.nickname);
    assert.equal(results[0].profile.isOwner,true);
    assert.equal(results[0].profile.confirmedKey,key);
    assert.equal(results[0].profile.generation,generation);
    assert.deepEqual(calls.storage,[url('clip')]);
    assert.deepEqual(calls.fallbacks,[]);
    emit('member',{blocked:true});
    assert.equal(results.at(-1).profile,null);
  });
}

for (const replacement of ['generation','video','bucket']) {
  test('a valid owner path cannot authorize a changed '+replacement, async () => {
    const {state,calls,results,resume,emit,guard} = incomingHome();
    const row = Promise.withResolvers(), storage = Promise.withResolvers();
    state.waitForRow = row.promise;
    state.onStorage = storage.resolve;
    if (replacement === 'generation') state.generation = '22';
    const done = resume();
    await storage.promise;
    emit('member',{});
    emit('source',source);
    if (replacement === 'video') state.row.training.heroVideoUrl = url('different');
    if (replacement === 'bucket') state.row.training.heroVideoUrl = 'gs://other.test/'+path('clip');
    row.resolve();
    await done;
    assert.deepEqual(calls.storage,[url('clip')]);
    assert.deepEqual(calls.fallbacks,[{avatarId:id,action:'open',key,knownGeneration:generation,version}]);
    assert.deepEqual(results,[{profile:null,stamp:undefined}]);
    assert.equal(guard.ownerPath(key),null);
  });
}

for (const [label,hint,override] of [
  ['wrong digest',path('hidden')],
  ['different avatar','avatars/other/clip'],
  ['noncanonical path',path('../other/clip')],
  ['Storage URL',url('clip')],
  ['old confirmation object',{at:Date.now(),profile:{...navigationVideo(),isOwner:true}}],
  ['foreign bucket',path('clip'),'gs://another.test/'+path('clip')],
  ['different Storage reference',path('clip'),url('cover')],
]) {
  test('Home ignores a path hint with '+label, async () => {
    const {state,calls,results,resume,emit,guard} = incomingHome(hint);
    state.overrideHint = override;
    state.generation = '22';
    await resume();
    emit('member',{});
    emit('source',source);
    assert.deepEqual(calls.storage,[url('clip')]);
    assert.equal(guard.ownerPath(key),null);
    assert.deepEqual(results,[{profile:null,stamp:undefined}]);
  });
}

for (const [neighbor,home] of [[false,true],[true,false]]) {
  test('only a Home transfer can prefetch a path, neighbor='+neighbor+' home='+home, async () => {
    const {state,calls,results,resume,emit} = incomingHome();
    state.row.training.heroVideoUrl = url('different');
    await resume(true,neighbor,home);
    emit('member',{});
    emit('source',source);
    assert.deepEqual(calls.storage,[]);
    assert.deepEqual(results,[{profile:null,stamp:undefined}]);
  });
}

for (const event of ['account','login','source','blocked membership']) {
  test('Home rejects a pending grant after a change to '+event, async () => {
    const {calls,results,resume,emit,initialAccount,signIn} = incomingHome();
    await resume();
    assert.deepEqual(results,[]);
    if (event === 'account') signIn({...initialAccount,uid:'other'});
    if (event === 'login') signIn({...initialAccount,metadata:{lastSignInTime:new Date(7000).toUTCString()}});
    emit('source',source);
    if (event === 'source') emit('source',{...source,sourceRevision:'changed'});
    emit('member',{blocked:event === 'blocked membership'});
    assert.deepEqual(results,[{profile:null,stamp:undefined}]);
    assert.deepEqual(calls.storage,[url('clip')]);
    assert.deepEqual(calls.fallbacks,[]);
  });
}

test('a transferred owner path grants only the current visitor rights after an ownership change', async () => {
  const {state,calls,results,resume,emit} = incomingHome();
  state.row.userId = 'new-owner';
  state.fallback = {...navigationVideo(),isOwner:false,favorite:true};
  await resume();
  emit('source',source);
  assert.deepEqual(results,[]);
  emit('member',{joined:true,version});
  assert.deepEqual(calls.fallbacks,[{avatarId:id,action:'open',key,knownGeneration:generation,version}]);
  assert.deepEqual(results,[{profile:state.fallback,stamp:'4.17'}]);
  assert.equal(results[0].profile.isOwner,false);
  emit('member',{joined:false,version});
  assert.equal(results.at(-1).profile,null);
});

for (const order of ['owner first', 'access first']) {
  test('the native owner grant waits for current owner, member and source: '+order, async () => {
    const {state,calls,results,emit,resume} = ownerFixture();
    let release;
    if (order === 'access first') state.waitForRow = new Promise(resolve => { release = resolve; });
    const check = resume();
    await flush();
    if (release) {
      emit('source',source);
      emit('member',{});
      assert.deepEqual(results,[]);
      release();
    } else {
      await check;
      emit('source',source,{fromCache:true});
      emit('member',{},{hasPendingWrites:true});
      assert.deepEqual(results,[]);
      emit('source',source);
      assert.deepEqual(results,[]);
      emit('member',{});
    }
    await check;
    const [{profile,stamp}] = results;
    assert.equal(stamp,'4.17');
    assert.deepEqual(JSON.parse(JSON.stringify(profile)),{
      state:'granted',isOwner:true,version,media:[
        {key:digest([path('cover')]),type:'image'},
        {key:digest([path('visible')]),type:'image'},
        {key,type:'video'}],
      confirmedKey:key,generation,ownerPortraitRevision:digest([id,url('cover')]),
      name:'Owner avatar',bio:'Bio',greeting:'Hello',favorite:true
    });
    assert.deepEqual(calls.gets,[]);
    assert.equal(calls.subscriptions.length,4);
    assert.deepEqual(calls.storage,[url('clip')]);
    assert.deepEqual(calls.fallbacks,[]);
    emit('source',{...source,sourceRevision:'new-owner-or-media'});
    assert.equal(results.at(-1).profile,null);
  });
}

for (const [label,mutate] of [
  ['foreign owner', s=>{s.row.userId='another';}],
  ['removed owner document', s=>{s.row=null;}],
  ['deleting row', s=>{s.row.deleting=true;}],
  ['public row', s=>{s.row.isPublic=true;}],
  ['foreign Storage bucket', s=>{s.row.training.heroVideoUrl='gs://other.test/'+path('clip');}],
  ['another avatar folder', s=>{s.row.training.heroVideoUrl='gs://demo.test/avatars/other/clip';}],
  ['replaced Storage generation', s=>{s.generation='22';}],
  ['uncertain Storage metadata', s=>{s.metadataError=new Error('unavailable');}],
]) {
  test('owner hint cannot authorize a private file with '+label, async () => {
    const {state,calls,results,emit,resume} = ownerFixture();
    mutate(state);
    const check = resume();
    await flush();
    emit('source',source);
    emit('member',{});
    await check;
    assert.deepEqual(results,[{profile:null,stamp:undefined}]);
    assert.deepEqual(calls.fallbacks,[{avatarId:id,action:'open',key,knownGeneration:generation,version}]);
  });
}

test('the legacy fallback uses the actual visitor grant and the requested file generation',async () => {
  const {state,results,emit,resume} = ownerFixture();
  state.row.userId='another';
  state.fallback={state:'granted',isOwner:false,version,confirmedKey:key,generation,media:[{key,type:'video'}]};
  const check=resume();
  await check;
  assert.deepEqual(results,[]);
  emit('member',{joined:true,version});
  emit('source',source);
  assert.deepEqual(results,[{profile:state.fallback,stamp:'4.17'}]);
  state.fallback={...state.fallback,generation:'stale'};
  await resume();
  assert.equal(results.at(-1).profile,null);
});

test('Home keeps passwordless visitors eligible and withdraws a protected membership or a changed password', async () => {
  for (const passwordless of [true,false]) {
    const {state,guard,emit,results} = ownerFixture();
    state.row.userId = 'another';
    state.profile.favoriteAvatarIds = passwordless ? [] : [id];
    state.fallback = {state:'granted',isOwner:false,passwordless,version,
      confirmedKey:key,generation,media:[{key,type:'video'}]};
    await guard.resume(key,generation,profile=>results.push(profile),true,false,true);
    emit('member',passwordless ? {} : {joined:true,version});
    assert.deepEqual(results,[]);
    emit('source',source);
    assert.equal(results[0]?.state,'granted');
    if (passwordless) emit('source',{...source,revision:'new password'});
    else emit('member',{joined:false,version});
    assert.equal(results.at(-1),null);
    guard.clear();
  }
});

test('a favorite reload with legacy visibility gets the current portrait in the first owner grant', async () => {
  for (const supplied of [undefined, null, digest(['replacement'])]) {
    const {state,calls,results,emit,resume} = ownerFixture();
    delete state.row.isPublic;
    state.fallback = {state:'granted',isOwner:true,version,confirmedKey:key,generation,
      media:[{key,type:'video'}],...(supplied !== undefined && {ownerPortraitRevision:supplied})};
    await resume();
    assert.equal(calls.fallbacks.length,1);
    assert.deepEqual(results,[]);
    emit('member',{});
    assert.deepEqual(results,[]);
    emit('source',source);
    assert.equal(results.length,1);
    assert.equal(results[0].profile.confirmedKey,key);
    assert.equal(results[0].profile.ownerPortraitRevision,supplied === undefined ? digest([id,url('cover')]) : supplied);
    emit('row',{...state.row,avatarImageUrl:url('changed')});
    assert.equal(results.at(-1).profile,null);
  }
});

for (const event of ['blocked','source replaced','cache after confirmation','pending after confirmation','login replaced','temporary logout']) {
  test('late native owner metadata cannot republish after '+event, async () => {
    const {state,results,emit,resume,signIn,initialAccount} = ownerFixture();
    let release;
    state.waitForRow = new Promise(resolve=>{release=resolve;});
    const check=resume();
    await flush();
    emit('member',{});
    emit('source',source);
    if (event === 'blocked') emit('member',{blocked:true});
    else if (event === 'source replaced') emit('source',{...source,sourceRevision:'new source'});
    else if (event === 'cache after confirmation') emit('member',{},{fromCache:true});
    else if (event === 'pending after confirmation') emit('source',source,{hasPendingWrites:true});
    else if (event === 'login replaced') signIn({...initialAccount,metadata:{lastSignInTime:new Date(7000).toUTCString()}});
    else {signIn(null);signIn(initialAccount);}
    assert.deepEqual(results,[{profile:null,stamp:undefined}]);
    release();
    await check;
    assert.equal(results.length,1);
  });
}

test('warm Storage metadata cannot authorize a row transferred to a different owner', async () => {
  const {state,calls,results,emit,resume} = ownerFixture();
  const first = resume();
  await flush();
  emit('member',{});
  emit('source',source);
  await first;
  assert.equal(results.at(-1).profile.isOwner,true);
  state.row.userId = 'new-owner';
  emit('row',state.row);
  emit('source',{...source,sourceRevision:'new-owner'});
  assert.equal(results.at(-1).profile,null);
  const reopened = resume();
  await flush();
  emit('member',{});
  emit('source',{...source,sourceRevision:'new-owner'});
  await reopened;
  assert.equal(results.at(-1).profile,null);
  assert.equal(calls.storage.length,2,'a previous generation response is never reused as authorization');
  assert.equal(calls.fallbacks.length,1);
});

for (const [channel, initial, metadata] of [
  ['row','rowMetadata',{fromCache:true}], ['row','rowMetadata',{hasPendingWrites:true}],
  ['user','profileMetadata',{fromCache:true}], ['user','profileMetadata',{hasPendingWrites:true}]
]) {
  test('warm '+channel+' waits for its server snapshot after '+JSON.stringify(metadata),async () => {
    const {state,guard,resume,emit,results,calls} = ownerFixture();
    state[initial] = metadata;
    guard.warm();
    await flush();
    emit('member',{});
    emit('source',source);
    const done = resume();
    await flush();
    assert.deepEqual(results,[]);
    assert.deepEqual(calls.storage,[]);
    assert.deepEqual(calls.fallbacks,[]);
    emit(channel,channel === 'row' ? state.row : state.profile);
    await done;
    assert.equal(results.at(-1).profile.isOwner,true);
  });
}

test('two documents share the owner watches across reload and check each Storage generation afresh',async () => {
  const {state,guard,newGuard,resume,emit,calls,changes,timers,results} = ownerFixture();
  guard.warm();
  guard.warm();
  await flush();
  emit('member',{});
  emit('source',source);
  assert.deepEqual(calls.storage,[]);
  assert.deepEqual(results,[],'warming alone does not grant or publish anything');
  await resume();
  assert.equal(results.at(-1).profile.isOwner,true);
  guard.end();
  assert.equal(timers.size,1);
  assert.equal(changes.size,4);
  const reopened = newGuard();
  emit('user',{favoriteAvatarIds:[]});
  const next=[];
  await reopened.resume(key,generation,(profile,stamp)=>next.push([profile,stamp]),false,true);
  assert.equal(timers.size,0);
  assert.equal(next[0][0].favorite,false);
  assert.equal(next[0][1],'4.17');
  assert.equal(calls.subscriptions.length,4,'same four active subscriptions');
  assert.deepEqual(calls.gets,[]);
  assert.deepEqual(calls.storage,[url('clip'),url('clip')]);
  assert.deepEqual(calls.fallbacks,[]);
  const another = newGuard();
  another.warm();
  reopened.end();
  assert.equal(timers.size,0,'second port still needs the watches');
  another.end();
  assert.equal(timers.size,1);
  const [expire,interval] = [...timers][0];
  assert.ok(interval > 0 && interval < 5000);
  expire();
  assert.equal(changes.size,0);
  state.generation='22';
  const afterExpiry = newGuard();
  const last=[];
  const done=afterExpiry.resume(key,generation,p=>last.push(p),false,true);
  await flush();
  assert.equal(calls.subscriptions.length,8,'expired snapshots are never reused');
  emit('member',{});
  emit('source',source);
  await done;
  assert.deepEqual(last,[null]);
});

for (const reason of ['owner','source','blocked','account','permissions','pending','cache','clear']) {
  test('a warm port cancels in-flight metadata immediately after '+reason,async () => {
    const {state,guard,newGuard,emit,changes,calls,signIn} = ownerFixture();
    guard.warm();
    await flush();
    emit('member',{});
    emit('source',source);
    const visible = newGuard();
    let release, started;
    const metadataStarted = new Promise(resolve=>{started=resolve;});
    state.waitForStorage = new Promise(resolve=>{release=resolve;});
    state.onStorage = started;
    const results=[];
    const done=visible.resume(key,generation,p=>results.push(p),false,true);
    await metadataStarted;
    if (reason === 'owner') emit('row',{...state.row,userId:'other'});
    if (reason === 'source') emit('source',{...source,sourceRevision:'replaced'});
    if (reason === 'blocked') emit('member',{blocked:true});
    if (reason === 'account') signIn(null);
    if (reason === 'permissions') changes.get('avatars/'+id).fail(Error('permission denied'));
    if (reason === 'pending') emit('row',state.row,{hasPendingWrites:true});
    if (reason === 'cache') emit('source',source,{fromCache:true});
    if (reason === 'clear') guard.clear();
    assert.deepEqual(results,[null]);
    release();
    await done;
    assert.deepEqual(results,[null]);
    assert.deepEqual(calls.fallbacks,[]);
  });
}
