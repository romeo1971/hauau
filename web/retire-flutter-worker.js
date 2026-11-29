// Replace the old Flutter worker even while a user has a draft open.
// Existing documents keep running. Future navigations use the network.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.registration.unregister()));
