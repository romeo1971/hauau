const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../web/hero-sound.js'),'utf8');

function gallery(desktopSafari) {
  const window = new EventTarget(), document = new EventTarget();
  vm.runInNewContext(source,{window,document,AbortController,avatarPlayback:{desktopSafari}});
  const audioTracks = Object.assign(new EventTarget(),{0:{enabled:true},1:{enabled:false},length:2});
  const video = Object.assign(new EventTarget(),{
    isConnected:true, readyState:4, loop:true, paused:false, muted:true, volume:1, audioTracks,
    currentTime:1.75, src:'blob:original',
  });
  return {window,document,video,sound:window.hauauHeroSound,audioTracks};
}

for (const safari of [true,false]) {
  test('speaker controls the playing original, desktopSafari='+safari,()=>{
    const {sound,video,audioTracks} = gallery(safari);
    const changes = [];
    sound.prepare(video);
    const dispose = sound.bind('current',on=>changes.push(on),video);
    assert.equal(audioTracks[0].enabled,!safari);
    sound.toggle('neighbor');
    assert.equal(video.muted,true);
    sound.toggle('current');
    assert.equal(video.muted,false);
    assert.equal(audioTracks[0].enabled,true);
    assert.equal(audioTracks[1].enabled,false);
    sound.toggle('current');
    assert.equal(audioTracks[0].enabled,!safari);
    assert.equal(video.muted,true);
    assert.deepEqual(changes,[true,false]);
    assert.equal(video.currentTime,1.75);
    assert.equal(video.src,'blob:original');
    assert.equal(video.paused,false);
    dispose();
    sound.toggle('current');
    assert.equal(video.muted,true);
  });
}

test('Safari late track and a private element attached after its button',()=>{
  const {window,video,sound,audioTracks} = gallery(true);
  audioTracks.length=0;
  sound.prepare(video);
  let live;
  window.hauauPrivateGalleryStart = {soundVideo:id=>id==='private' && live};
  const dispose = sound.bind('private',()=>{});
  sound.toggle('private');
  assert.equal(video.muted,true);
  live=video;
  audioTracks.length=2;
  audioTracks.dispatchEvent(new Event('addtrack'));
  assert.equal(audioTracks[0].enabled,false);
  sound.toggle('private');
  assert.equal(video.muted,false);
  assert.equal(audioTracks[0].enabled,true);
  dispose();
  assert.equal(video.muted,true);
  assert.equal(audioTracks[0].enabled,false);
});

for (const event of ['pause','emptied','error','visibilitychange','pagehide','replacement']) {
  test('sound cannot leak to a swipe preview after '+event,()=>{
    const {sound,video,window,document} = gallery(true);
    const calls = [];
    const release = sound.bind('one',on=>calls.push(on),video);
    sound.toggle('one');
    assert.equal(video.muted,false);
    if (event === 'replacement') {
      const next = gallery(true).video;
      sound.bind('two',()=>{},next);
      sound.toggle('two');
      release();
      assert.equal(next.muted,false,'stale dispose cannot mute the new card');
    } else if (event === 'visibilitychange') {
      document.hidden=true;
      document.dispatchEvent(new Event(event));
      sound.toggle('one');
    } else if (event === 'pagehide') window.dispatchEvent(new Event(event));
    else video.dispatchEvent(new Event(event));
    assert.equal(video.muted,true);
    assert.deepEqual(calls,event==='replacement'?[true]:[true,false]);
  });
}
