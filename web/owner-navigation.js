(() => {
  const query = new URLSearchParams(location.search);
  if (location.pathname === '/promotion.html' &&
      ['campaign', 'basket', 'order', 'purchases', 'template'].some(key => query.has(key))) return;
  const ownerFrame = window.frameElement;
  if (!ownerFrame?.hasAttribute('data-hauau-owner-tool')) {
    const route = location.origin + '/#' + location.pathname + location.search + location.hash;
    // An unmarked same-origin embed is an entry to the app, just like a direct link.
    // A foreign host owns its own top-level navigation.
    if (window !== window.top) {
      try {
        if (window.top.location.origin === location.origin) {
          window.top.location.replace(route);
          return;
        }
      } catch { /* A sandboxed frame may also lack permission to navigate its host. */ }
    }
    location.replace(route);
    return;
  }
  document.documentElement.classList.add('owner-page', 'owner-embedded');
  // The same-origin frame element belongs to the Flutter host's document.
  const notify = (action, url) => ownerFrame.dispatchEvent(
    new parent.CustomEvent('hauau-owner-' + action, {detail: url?.href})
  );
  const headingKey = location.pathname === '/promotion.html' ? 'campaign.offers' : 'creatorLanding.heading';
  window.hauauOwnerShell = {
    mount(bar) {
      const button = bar.querySelector('.owner-menu-toggle');
      try {
        const saved = JSON.parse(sessionStorage.getItem('hauau.start.labels.v2'));
        const code = query.get('lang') || sessionStorage.getItem('hauau.avatarListLocale');
        if (saved?.code === code && saved?.labels?.[headingKey]) {
          document.documentElement.lang = code;
          document.documentElement.dir = ['ar', 'fa', 'he'].includes(code) ? 'rtl' : 'ltr';
          ownerFrame.title = bar.querySelector('h1').textContent = saved.labels[headingKey];
          if (saved.labels['navigation.menu']) button.setAttribute('aria-label', saved.labels['navigation.menu']);
        }
      } catch { /* The full catalog follows when storage is disabled. */ }
      button.removeAttribute('aria-controls');
      button.removeAttribute('aria-expanded');
      button.onclick = () => notify('menu');
      // Flutter can release the cover on either load or the first frame.
      // Move the existing controls before whichever event comes first.
      const transfer = () => {
        const start = location.pathname === '/promotion.html' && parent.hauauOfferStart;
        if (!start || !start.valid() || start.box.ownerDocument === document ||
            document.body.classList.contains('owner-ready')) return;
        const scroll = start.box.parentElement?.scrollTop ?? start.saved.scroll;
        bar.after(start.box);
        window.scrollTo(0,scroll);
      };
      if (location.pathname === '/promotion.html') window.addEventListener('load',transfer,{once:true});
      requestAnimationFrame(() => { transfer(); notify('mounted'); });
      document.addEventListener('click', event => {
        const link = event.target.closest('a[href]');
        if (!link || link.target || event.defaultPrevented || event.button ||
            event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        const url = new URL(link.href);
        if (url.origin === location.origin &&
            ['/creator-landing.html', '/promotion.html'].includes(url.pathname) &&
            !['campaign', 'basket', 'order', 'purchases', 'template'].some(key => url.searchParams.has(key))) {
          event.preventDefault(); notify('open', url);
        } else {
          link.target = '_top';
        }
      });
      window.addEventListener('message', event => {
        if (event.source !== parent || event.origin !== location.origin) return;
        if (event.data === 'owner-pause') {
          document.querySelectorAll('video,audio').forEach(media => media.pause());
          window.dispatchEvent(new Event('owner-inactive'));
        } else if (event.data?.type === 'owner-media-return' && location.pathname === '/creator-landing.html') {
          const {uid, avatarId, items} = event.data;
          if (Array.isArray(items) && items.length) {
            const {mediaType, mediaId, documentId} = items[0];
            window.dispatchEvent(new CustomEvent('owner-media-return', {detail: {uid, avatarId, mediaType, mediaId, documentId, items}}));
          }
        }
      });
    },
    editFileFaq(item) {
      ownerFrame.dispatchEvent(new parent.CustomEvent('hauau-owner-file-faq', {detail: JSON.stringify(item)}));
    },
    uploadMedia({uid, avatarId}) {
      ownerFrame.dispatchEvent(new parent.CustomEvent('hauau-owner-upload', {detail: JSON.stringify({uid, avatarId})}));
    },
    ready(labels) {
      ownerFrame.title = labels[headingKey] || document.title;
      document.body.classList.add('owner-ready');
      const button = document.querySelector('.owner-menu-toggle');
      if (labels['navigation.menu']) button.setAttribute('aria-label', labels['navigation.menu']);
    },
    locationChanged() { notify('location', location); },
  };
})();
