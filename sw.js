// SeeDrops service worker: app shell offline + datos con "red primero, caché si no hay conexión".
const VERSION = 'seedrops-v7';
const SHELL = ['./', 'index.html', 'app.js?v=14', 'data/windguru.json', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== VERSION + '-data').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isData = /open-meteo\.com$/.test(url.hostname) || url.searchParams.has('id_spot') || url.searchParams.has('q');
  if (isData) {
    e.respondWith(fetch(req).then(r => { if (r.ok) { const copy = r.clone(); caches.open(VERSION + '-data').then(c => c.put(req, copy)); } return r; })
      .catch(() => caches.match(req)));
    return;
  }
  if (url.origin !== location.origin) return; // otras cosas externas: que las maneje el navegador
  // shell: red primero (así un cambio de app.js no queda pegado en el iPhone), caché sin conexión
  e.respondWith(fetch(req).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return r;
  }).catch(() => caches.match(req, {ignoreSearch: req.mode === 'navigate'})));
});
