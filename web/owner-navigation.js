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
  window.hauauOwnerShell = {
    mount(bar) {
      const button = bar.querySelector('.owner-menu-toggle');
      button.removeAttribute('aria-controls');
      button.removeAttribute('aria-expanded');
      button.onclick = () => notify('menu');
      requestAnimationFrame(() => notify('mounted'));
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
        if (event.source === parent && event.origin === location.origin && event.data === 'owner-pause') {
          document.querySelectorAll('video,audio').forEach(media => media.pause());
          window.dispatchEvent(new Event('owner-inactive'));
        }
      });
    },
    editFileFaq(item) {
      ownerFrame.dispatchEvent(new parent.CustomEvent('hauau-owner-file-faq', {detail: JSON.stringify(item)}));
    },
    ready(labels) {
      document.body.classList.add('owner-ready');
      const button = document.querySelector('.owner-menu-toggle');
      if (labels['navigation.menu']) button.setAttribute('aria-label', labels['navigation.menu']);
    },
    locationChanged() { notify('location', location); },
  };
})();
