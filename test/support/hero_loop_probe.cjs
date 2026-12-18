// Optional HAUAU_LOOP=1 diagnostic. Runs in the guest page, on the actual
// visible video. Never seeks, changes audio or exports video content.
module.exports = function sampleHeroLoop() {
  return new Promise(resolve => {
    const video = [...document.querySelectorAll('video')].find(v => {
      const r = v.getBoundingClientRect();
      return !v.paused && v.loop && r.top < innerHeight/2 && r.bottom > innerHeight/2;
    });
    if (!video?.requestVideoFrameCallback) return resolve(null);
    const samples = [];
    let callbacks = 0;
    let last, wrap, handle;
    const finish = () => {
      clearTimeout(timeout);
      video.cancelVideoFrameCallback(handle);
      resolve({durationMs:Math.round(video.duration*1000),callbacks,samples});
    };
    const short = video.duration <= 4;
    const timeout = setTimeout(finish,short ? 9000 : Math.min(17000,1000*(video.duration+1)));
    function frame(t,{mediaTime}) {
      callbacks++;
      if (last && mediaTime < last.mediaTime) {
        wrap = {gapMs:Math.round(t-last.t),firstMs:Math.round(mediaTime*1000)};
      } else if (wrap && mediaTime > last.mediaTime) {
        samples.push({...wrap,nextMs:Math.round(t-last.t)});
        wrap = null;
        if (!short || samples.length === 2) return finish();
      }
      last = {t,mediaTime};
      handle = video.requestVideoFrameCallback(frame);
    }
    handle = video.requestVideoFrameCallback(frame);
  });
};
