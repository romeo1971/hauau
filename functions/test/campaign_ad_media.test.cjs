const {test}=require('node:test');
const assert=require('node:assert/strict');
const {promises:fs}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const ffmpeg=require('ffmpeg-static');
const sharp=require('sharp');
process.env.FIREBASE_CONFIG=JSON.stringify({projectId:'demo-ad-media',storageBucket:'demo-ad-media.appspot.com'});
const {renderAdVideo}=require('../lib/campaignAdMedia');

test('paid media previews become short vertical H.264/AAC ads, including silent video and document cards',async t=>{
  const dir=await fs.mkdtemp(join(tmpdir(),'hauau-ad-media-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const jacket=await sharp({create:{width:720,height:1280,channels:3,background:'#31251d'}}).jpeg().toBuffer();
  const sound=join(dir,'audio.mp3'),silent=join(dir,'silent.mp4'),clip=join(dir,'video.mp4');
  await exec(ffmpeg,['-f','lavfi','-i','sine=frequency=523:duration=1',sound]);
  await exec(ffmpeg,['-f','lavfi','-i','color=c=blue:size=240x320:duration=1','-c:v','libx264',silent]);
  await exec(ffmpeg,['-i',silent,'-i',sound,'-c:v','copy','-c:a','aac',clip]);
  for(const [type,source] of [['audio',sound],['video',silent],['video',clip],['document',undefined],['image',undefined]]){
    const {video,cover}=await renderAdVideo(dir,jacket,source,type);
    assert.ok(video.length>1000);
    assert.equal((await sharp(cover).metadata()).height,1280);
    const result=await exec(ffmpeg,['-hide_banner','-i',join(dir,'clip.mp4'),'-f','null','-']);
    assert.match(result.stderr,/Duration: 00:00:08/);
    assert.match(result.stderr,/Video: h264[^\n]*720x1280/);
    assert.match(result.stderr,/Audio: aac/);
  }
});
