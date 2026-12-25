// Network first, cache only when the network fails. A signals page must never
// show yesterday's call because a cache answered first.
const CACHE = 'btcsig-v1';
const SHELL = ['./', 'index.html', 'engine.js', 'trade.js', 'journal.js', 'manifest.webmanifest', 'icon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(fetch(req).then(r => {
    const copy = r.clone();
    caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
    return r;
  }).catch(() => caches.match(req).then(r => r || caches.match('index.html'))));
});
