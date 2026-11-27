const {test}=require('node:test');
const assert=require('node:assert/strict');
const admin=require('firebase-admin');
const {artistPage,advanceArtistIndex,projectArtistFavorites,projectArtistMedium,startCampaignArtistIndex}=require('../lib/campaignArtistIndex');

test('admin facets count avatars, page without overlap and use avatar names and distinct current favorites',async t=>{
  assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
  const app=admin.initializeApp({projectId:'demo-hauau-artist-search'});
  t.after(()=>app.delete());
  const db=app.firestore(),batch=db.batch(),day=Date.UTC(2026,0,1);
  for(let n=0;n<103;n++){
    const id=String(n).padStart(3,'0');
    batch.set(db.doc('avatars/'+id),{userId:'owner'+id,firstName:'Anna',lastName:'Mai',nickname:'Stage'+id,tags:['Klassik']});
    batch.set(db.doc('users/owner'+id),{firstName:'Privat',lastName:'Owner',email:id+'@example.invalid',lastLoginAt:day+n,
      favoriteAvatarIds:n<3?['002']:[]});
  }
  const artist=db.doc('avatars/002'),image=artist.collection('images').doc('cover'),song=artist.collection('audios').doc('song');
  for(const medium of [image,song])batch.set(medium,{url:'gs://fixture/media',tags:['Blau']});
  await batch.commit();
  const query=(options={})=>artistPage({facets:{tag:'klassik'},...options});
  assert.equal((await query({facets:{}})).total,0);
  assert.equal((await query()).needsIndex,true);
  assert.equal((await db.doc('campaignArtistIndex/coverage').get()).exists,false);
  await startCampaignArtistIndex();
  while(!(await db.doc('campaignArtistIndex/coverage').get()).get('ready'))await advanceArtistIndex();
  for(const pageSize of [25,50,100]){
    let page=await query({pageSize});
    assert.equal(page.total,103);
    const ids=page.items.map(a=>a.avatarId);
    while(ids.length<103){
      page=await query({pageSize,cursor:page.last,edge:'after'});
      assert.ok(page.items.length);ids.push(...page.items.map(a=>a.avatarId));
    }
    assert.equal(new Set(ids).size,103);
    const end=await query({pageSize,edge:'last'});
    assert.deepEqual(end.items,page.items);
    const before=await query({pageSize,edge:'before',cursor:end.first});
    assert.deepEqual(before.items.map(a=>a.avatarId),ids.slice(103-end.items.length-pageSize,103-end.items.length));
  }
  const facets={tag:'blau',first:'Ann',last:'Ma',nick:'Stage0',email:'002@'};
  const filtered=await query({facets,minHearts:3,loginSince:day+2});
  assert.equal(filtered.total,1);assert.equal(filtered.items[0].avatarId,'002');
  assert.equal((await query({facets:{first:'Privat'}})).total,0);
  assert.equal((await query({facets:{last:'Owner'}})).total,0);
  await db.doc('users/owner000').update({favoriteAvatarIds:[]});
  await projectArtistFavorites('owner000');await projectArtistFavorites('owner000');
  assert.equal((await query({facets,minHearts:3})).total,0);
  assert.equal((await query({facets})).items[0].hearts,2);
  await image.delete();await projectArtistMedium(image);
  assert.equal((await query({facets})).total,1);
  await song.update({tags:['Rot']});await projectArtistMedium(song);
  assert.equal((await query({facets})).total,0);
});
