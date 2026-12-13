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
  function localize(page, code) {
    if (!code || code === page.lang) return;
    const copy = labels[code] || labels.en;
    for (const el of page.querySelectorAll('[data-copy]')) {
      el.textContent = copy[el.dataset.copy] || labels.en[el.dataset.copy];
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
    const scroll = page.querySelector('.guest-scroll');
    const offset = scroll.scrollTop;
    const focused = page.contains(document.activeElement) ? document.activeElement : null;
    slot.append(page);
    page.removeAttribute('id');
    page.querySelector('video').removeAttribute('id');
    landingStart = null;
    scroll.scrollTop = offset;
    if (focused) focused.focus({preventScroll:true});
    const state = pageState.get(page);
    state.dispatch = dispatch;
    if (state.pending) {
      const action = state.pending;
      state.pending = null;
      queueMicrotask(() => {
        // Flutter can be moving the landing page into its slot on first click.
        if (action === 'discover') {
          page.querySelector('[data-action="discover"]').removeAttribute('aria-busy');
        } else if (!page.isConnected) return;
        if (!page.inert) dispatch(action);
      });
    }
    return page;
  };
  window.updateGuestLanding = (page, code, active) => {
    localize(page, supported(code));
    page.inert = !active;
    const video = page.querySelector('video');
    if (!active) video.pause();
    else if (video.paused) video.play().catch(() => {});
  };
})();
