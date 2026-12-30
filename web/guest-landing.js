// This same public view lives in the startup document and in Flutter's platform view.
(() => {
  const flags = ['ar','bn','cs','da','de','el','en','es','fa','fi','fr','hi mr pa ta te',
    'hu','id','it','he','ja','ko','ms','nl','no','pl','pt','ro','ru','sv','th','tl','tr','uk','vi','zh-Hans zh-Hant'];
  const flagRow = new Map(flags.flatMap((group, row) => group.split(' ').map(code => [code, row])));
  const labels = JSON.parse(document.getElementById('guest-landing-labels').textContent);
  const template = document.getElementById('guest-landing-template');
  const pageState = new WeakMap();

  function supported(tag) {
    if (!tag) return null;
    try {
      const locale = new Intl.Locale(tag.replaceAll('_','-'));
      const code = locale.language === 'zh' ? 'zh-' + locale.maximize().script :
        ({nb:'no', nn:'no', fil:'tl'})[locale.language] || locale.language;
      return flagRow.has(code) ? code : null;
    } catch { return null; }
  }
  function initialLocale() {
    try {
      const project = JSON.parse(document.getElementById('hauau-firebase-release')?.textContent || 'null')?.options.projectId;
      const login = project && JSON.parse(localStorage.getItem('hauau.profile.login.' + project));
      const guest = login?.project === project && login?.uid && login.member === false;
      const forGuest = guest && supported(JSON.parse(localStorage.getItem('flutter.language_code.' + project + '.' + login.uid)));
      const saved = forGuest || supported(JSON.parse(localStorage.getItem('flutter.language_code')));
      if (saved) return saved;
    } catch { /* Browser preferences still work when storage is unavailable. */ }
    return Array.from(navigator.languages || [navigator.language], supported).find(Boolean) || 'en';
  }
  // The profile header can paint before Flutter and the full catalog load.
  window.hauauProfileStartLabels = () => {
    let code;
    try { code = supported(sessionStorage.getItem('hauau.avatarListLocale')); } catch {}
    const copy = labels[code || initialLocale()];
    return copy?.profile ? copy : labels.en;
  };
  function localize(page, code) {
    if (!code || code === page.lang) return;
    const copy = labels[code] || labels.en;
    for (const el of page.querySelectorAll('[data-copy]')) {
      el.textContent = copy[el.dataset.copy] || labels.en[el.dataset.copy] || el.textContent;
      if (el.dataset.copy === 'privacy') el.search = '?lang=' + encodeURIComponent(code);
    }
    page.lang = code;
    page.dir = ['ar','fa','he'].includes(code) ? 'rtl' : 'ltr';
    page.querySelector('[data-action="language"]').setAttribute('aria-label', copy['language.chooseTitle']);
    page.querySelector('.guest-flag').style.backgroundPosition = '0 ' + (-24 * flagRow.get(code)) + 'px';
  }
  function createPage(video) {
    const page = template.content.firstElementChild.cloneNode(true);
    page.prepend(video);
    const state = { dispatch:null, pending:null };
    pageState.set(page, state);
    localize(page, initialLocale());
    page.addEventListener('click', event => {
      const control = event.target.closest('button[data-action]');
      if (!control || page.inert) return;
      const action = control.dataset.action;
      if (action === 'sound') {
        video.muted = !video.muted;
        control.setAttribute('aria-pressed', String(!video.muted));
        if (video.paused) video.play().catch(() => {});
      } else if (state.dispatch) {
        state.dispatch(action);
      } else if (!state.pending) {
        state.pending = action;
        // A click can precede Flutter's first frame. Acknowledge it immediately.
        if (action === 'discover') control.setAttribute('aria-busy', 'true');
      }
    });
    return page;
  }
  if (landingStart) {
    const early = createPage(landingStart);
    early.id = 'guest-landing-start';
    document.body.append(early);
  }
  window.mountGuestLanding = (slot, dispatch) => {
    const page = document.getElementById('guest-landing-start') || createPage(createLandingVideo());
    // WebKit can lose the entire slotted surface behind the Flutter canvas.
    // Leave the active page and its playing video in their original layer.
    if (!page.isConnected) document.body.append(page);
    page.removeAttribute('id');
    page.querySelector('video').removeAttribute('id');
    landingStart = null;
    const state = pageState.get(page);
    state.slot = slot;
    state.dispatch = action => {
      if (action === 'discover') page.querySelector('[data-action="discover"]').setAttribute('aria-busy', 'true');
      dispatch(action);
    };
    if (state.pending) {
      const action = state.pending;
      state.pending = null;
      queueMicrotask(() => {
        if (action !== 'discover' && !page.isConnected) return;
        if (!page.inert) state.dispatch(action);
      });
    }
    return page;
  };
  window.updateGuestLanding = (page, code, active) => {
    localize(page, supported(code));
    page.inert = !active;
    if (!active) page.querySelector('[data-action="discover"]').removeAttribute('aria-busy');
    // Keep an inactive landing behind Flutter dialogs. Reuse the same nodes
    // and scroll position when the visitor comes back.
    const host = active ? document.body : pageState.get(page).slot;
    if (page.parentNode !== host) {
      const scroll = page.querySelector('.guest-scroll');
      const offset = scroll.scrollTop;
      if (host.moveBefore && page.isConnected && host.isConnected) host.moveBefore(page, null);
      else host.append(page);
      scroll.scrollTop = offset;
    }
    const video = page.querySelector('video');
    if (!active) video.pause();
    else if (video.paused) video.play().catch(() => {});
  };
})();
