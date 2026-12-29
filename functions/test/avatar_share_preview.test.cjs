const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes,randomUUID}=require('node:crypto');
const {runInNewContext}=require('node:vm');
const admin=require('firebase-admin');
const sharp=require('sharp');
const {ghostAvatarShare}=require('../lib/ghostAvatarShare');
const {prepareAvatarShareImage}=require('../lib/avatarShareImage');
const {shareResponse,shareOrigin}=require('../lib/avatarSharePage');

test('avatar share preview keeps sender attribution in the browser and serves only the current public photo',async t=>{
  const projectId=process.env.GCLOUD_PROJECT;
  assert.match(projectId??'',/^demo-hauau-[a-z0-9-]+$/);
  for(const host of [process.env.FIRESTORE_EMULATOR_HOST,process.env.FIREBASE_STORAGE_EMULATOR_HOST]){
    assert.match(host??'',/^127\.0\.0\.1:\d+$/);
  }
  const app=admin.initializeApp({projectId,storageBucket:projectId+'.appspot.com'});
  t.after(()=>app.delete());
  const db=app.firestore(),bucket=admin.storage().bucket();
  const owner=randomUUID(),sender=randomUUID(),avatar=db.collection('avatars').doc();
  const cache=avatar.collection('sharePreview').doc('hero');
  const wallet=db.doc('ghostWallets/'+sender+'/avatars/'+avatar.id);
  const device=()=>randomBytes(24).toString('base64url');
  const share=(viewer,action,browser,token)=>ghostAvatarShare.run({
    auth:viewer?{uid:viewer,token:{firebase:{sign_in_provider:'password'}}}:undefined,
    data:{viewer,action,avatarId:avatar.id,browser,token},
  });
  const origin=shareOrigin('hauau-dev','invalid.example');
  assert.equal(origin,'https://hauau-dev.web.app');
  assert.equal(shareOrigin('hauau-dev','hauau.de'),origin);
  assert.equal(shareOrigin('hauau-prod','www.hauau.de'),'https://www.hauau.de');
  const fetchPreview=path=>shareResponse(db,path,origin);
  async function photo(parent,name,color){
    const file=bucket.file(parent.path+'/images/'+name+'.jpg');
    const bytes=await sharp({create:{width:850,height:420,channels:3,background:color}})
      .withMetadata({orientation:6}).jpeg().toBuffer();
    await file.save(bytes,{metadata:{contentType:'image/jpeg'}});
    return 'gs://'+bucket.name+'/'+file.name;
  }
  async function edit(patch){
    const before=await avatar.get();
    await avatar.set(patch,{merge:true});
    const event={params:{avatarId:avatar.id},data:{before,after:await avatar.get()}};
    await prepareAvatarShareImage.run(event);
    return event;
  }
  function redirect(html,hash){
    const script=html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    let target;
    runInNewContext(script,{location:{hash,replace(value){target=value;}}},{timeout:1000});
    return target;
  }
  async function image(html,channel){
    const url=new URL(html.match(/property="og:image" content="([^"]+)"/)[1]);
    assert.equal(url.origin,origin);
    assert.equal(url.search+url.hash,'');
    assert.match(url.pathname,/^\/s\/[\w-]{32}\/[a-f0-9]{64}\.jpg$/);
    const result=await fetchPreview(url.pathname);
    assert.equal(result.type,'image/jpeg');
    assert.ok(Buffer.isBuffer(result.body)&&result.body.length<=300000);
    const jpeg=sharp(result.body);
    const metadata=await jpeg.metadata();
    assert.deepEqual([metadata.format,metadata.width,metadata.height,metadata.exif],['jpeg',600,600,undefined]);
    assert.ok((await jpeg.stats()).channels[channel].mean>240);
    return url.pathname;
  }
  const first=await photo(avatar,'first','#ff0000');
  const created=await edit({userId:owner,isPublic:true,avatarImageUrl:first,
    firstName:'Public & <Name>',firstNamePublic:true,lastName:'Unreleased',lastNamePublic:false});
  assert.ok(Buffer.isBuffer((await cache.get()).get('jpeg')));
  const link=await share(sender,'link',device());
  const guest=await share(null,'previewLink');
  assert.equal(guest.token,undefined);
  assert.equal(guest.path,link.path);
  assert.equal(guest.public,true);
  const page=await fetchPreview(link.path);
  assert.match(page.body,/Public &amp; &lt;Name&gt;/);
  for(const hidden of [sender,owner,link.token,first,'Unreleased'])assert.ok(!page.body.includes(hidden));
  const oldImage=await image(page.body,0);
  const route='/#/feed/'+avatar.id;
  assert.equal(redirect(page.body,''),route);
  assert.equal(redirect(page.body,'#share='+link.token+'&next=elsewhere'),route);
  const actual=redirect(page.body,'#share='+link.token);
  assert.equal(actual,route+'?share='+link.token);
  assert.equal((await wallet.get()).exists,false);
  const visitor=device(),token=actual.split('?share=')[1];
  // Even from a separate browser the link creator must never earn points
  // for opening their own link. A second account can qualify exactly once.
  const member=randomUUID(),otherBrowser=device();
  assert.equal((await share(sender,'open',device(),token)).credited,false);
  assert.equal((await share(sender,'open',otherBrowser,token)).credited,false);
  assert.equal((await wallet.get()).exists,false);
  assert.equal((await share(member,'open',otherBrowser,token)).credited,true);
  assert.equal((await share(member,'open',device(),token)).credited,false);
  assert.equal((await wallet.get()).get('balance'),5);
  assert.equal((await db.doc('ghostWallets/'+member+'/avatars/'+avatar.id).get()).exists,false);
  assert.equal((await share(null,'open',visitor,token)).credited,true);
  assert.equal((await share(null,'open',visitor,token)).credited,false);
  assert.equal((await share(randomUUID(),'open',visitor,token)).credited,false);
  assert.equal((await wallet.get()).get('balance'),10);

  const second=await photo(avatar,'second','#0000ff');
  await edit({avatarImageUrl:second});
  await prepareAvatarShareImage.run(created); // delayed event must not resurrect the first picture
  assert.equal(await fetchPreview(oldImage),null);
  const changed=await share(null,'previewLink');
  assert.notEqual(changed.path,guest.path);
  const currentImage=await image((await fetchPreview(changed.path)).body,2);
  await cache.delete();
  assert.equal((await fetchPreview(currentImage)).type,'image/jpeg');
  assert.equal((await cache.get()).exists,true);

  const foreign=await photo(db.collection('avatars').doc(),'foreign','#00ff00');
  await edit({avatarImageUrl:foreign});
  assert.doesNotMatch((await fetchPreview(link.path)).body,/og:image/);
  assert.equal((await cache.get()).exists,false);
  await edit({avatarImageUrl:second});
  await edit({isPublic:false});
  assert.equal((await cache.get()).exists,false);
  assert.equal(await fetchPreview(currentImage),null);
  assert.doesNotMatch((await fetchPreview(link.path)).body,/og:image|Public|Unreleased/);
  await edit({isPublic:true,publicationEpoch:2});
  const republished=await image((await fetchPreview(link.path)).body,2);
  assert.notEqual(republished,currentImage);
  await edit({deleting:true});
  assert.equal(await fetchPreview(link.path),null);
  assert.equal(await fetchPreview(republished),null);
  assert.equal((await cache.get()).exists,false);
  assert.equal((await wallet.get()).get('balance'),10);
});
