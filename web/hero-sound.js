// The feed owns the video. The speaker only controls its sound, never its
// source, playback position or autoplay policy.
window.hauauHeroSound = (() => {
  const mutedTracks = new WeakMap();
  let active, audible;

  // On Mac Safari a muted but selected soundtrack still stalls the video
  // at loop boundaries. Restore only tracks that we disabled on this clip.
  function prepare(video) {
    if (!avatarPlayback.desktopSafari || !video?.loop || !video.audioTracks || mutedTracks.has(video)) return;
    const tracks = video.audioTracks, disabled = new Set();
    function sync(muted = video.muted) {
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (muted && track.enabled) {
          disabled.add(track);
          track.enabled = false;
        } else if (!muted && disabled.delete(track)) {
          track.enabled = true;
        }
      }
    }
    mutedTracks.set(video,sync);
    tracks.addEventListener('addtrack',() => sync());
    tracks.addEventListener('removetrack',event => disabled.delete(event.track));
    video.addEventListener('loadedmetadata',() => sync());
    sync();
  }
  function silence(video,notify = true) {
    if (!audible || audible.video !== video) return;
    const {button,events} = audible;
    audible = null;
    events.abort();
    video.muted = true;
    mutedTracks.get(video)?.(true);
    if (notify && active === button) button.changed(false);
  }
  function bind(id,changed,video) {
    // Flutter may still be removing the outgoing button during this build.
    if (audible) silence(audible.video,false);
    const button = active = {id,changed,video};
    if (video) prepare(video);
    return () => {
      if (active !== button) return;
      active = null;
      if (audible) silence(audible.video,false);
    };
  }
  function toggle(id) {
    const button = active;
    if (!button || button.id !== id || document.hidden) return;
    if (audible) return silence(audible.video);
    const video = button.video || window.hauauPrivateGalleryStart?.soundVideo(id);
    if (!video?.isConnected || video.error || video.paused || video.ended || video.readyState < 2) return;
    prepare(video);
    if (video.audioTracks?.length === 0) return;
    const events = new AbortController();
    audible = {button,video,events};
    const stop = () => silence(video);
    for (const event of ['pause','emptied','ended','error'])
      video.addEventListener(event,stop,{signal:events.signal});
    video.addEventListener('volumechange',() => {
      if (video.muted || !video.volume) stop();
    },{signal:events.signal});
    window.addEventListener('pagehide',stop,{signal:events.signal});
    document.addEventListener('visibilitychange',() => {
      if (document.hidden) stop();
    },{signal:events.signal});
    // Both changes must run in the user's click, including on WebKit.
    mutedTracks.get(video)?.(false);
    video.muted = false;
    button.changed(true);
  }
  return {bind,toggle,prepare,silence};
})();
