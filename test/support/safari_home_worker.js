// Loaded only in the temporary diagnostic scope. Counts Storage attempts,
// not transferred bytes. Native cache hits can also satisfy those attempts.
function probeCount(key) {
  self.clients.matchAll({type:'window'}).then(clients => {
    for (const client of clients) {
      if (client.url.startsWith(self.registration.scope)) client.postMessage({hauauTest:key});
    }
  }).catch(()=>{});
}
const probeFetch = self.fetch.bind(self);
self.fetch = function(request,...options) {
  if (String(request.url || request).startsWith('https://firebasestorage.googleapis.com/')) {
    probeCount('storageFetch');
  }
  return probeFetch(request,...options);
};
self.addEventListener('fetch',event => {
  if (event.request.destination === 'video' && event.request.url.startsWith('https://firebasestorage.googleapis.com/')) {
    probeCount('mediaRequest');
  }
});
