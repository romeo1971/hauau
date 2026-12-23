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
  function bind(id,changed,video,enabled = false) {
    // Flutter may still be removing the outgoing button during this build.
    active?.watch?.abort();
    if (audible) silence(audible.video,false);
    const button = active = {id,changed,video,enabled};
    if (video) prepare(video);
    if (enabled) apply(button);
    return () => {
      if (active !== button) return;
      active = null;
      button.watch?.abort();
      if (audible) silence(audible.video,false);
    };
  }
  function toggle(id,enabled = !audible) {
    const button = active;
    if (!button || button.id !== id) return;
    button.enabled = enabled;
    if (enabled) return apply(button);
    button.watch?.abort();
    if (audible) silence(audible.video);
  }
  function privateMounted() {
    if (active && !active.video && active.enabled) apply(active);
  }
  function privateDetached(video) {
    if (active?.watched === video) active.watch.abort();
    silence(video);
  }
  function apply(button) {
    if (active !== button || !button.enabled) return;
    const video = button.video || window.hauauPrivateGalleryStart?.soundVideo(button.id);
    if (!video || document.hidden || audible?.video === video) return;
    if (audible) silence(audible.video,false);
    // A card can become current before its video or Safari audio track is
    // ready. Recheck the live grant on every attempt, including after a pause.
    if (button.watched !== video || button.watch.signal.aborted) {
      button.watch?.abort();
      button.watched = video;
      button.watch = new AbortController();
      const options = {signal:button.watch.signal};
      const retry = () => apply(button);
      video.addEventListener('playing',retry,options);
      video.addEventListener('canplay',retry,options);
      video.audioTracks?.addEventListener('addtrack',retry,options);
      // An already playing swipe preview may move into the DOM without
      // another playing event. Stop listening once it has arrived.
      if (!video.isConnected) {
        const attached = () => {
          if (!video.isConnected) return;
          video.removeEventListener('timeupdate',attached);
          retry();
        };
        video.addEventListener('timeupdate',attached,options);
      }
    }
    if (!video.isConnected || video.error || video.paused || video.ended || video.readyState < 2) return;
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
    // Keep an explicit tap synchronous on WebKit. If autoplay policy pauses
    // this particular clip, allow a fresh tap without toggling every card.
    mutedTracks.get(video)?.(false);
    video.muted = false;
    if (video.paused || video.muted) {
      button.watch.abort();
      stop();
      if (video.paused && !document.hidden && video.isConnected && !video.error) {
        video.play().catch(() => {});
      }
      return;
    }
    button.changed(true);
  }
  return {bind,toggle,prepare,silence:privateDetached,privateMounted};
})();
