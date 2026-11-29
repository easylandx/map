/* EasyLandX Map service worker — scope = its own folder (relative paths only) */
const VER = 'elx-map-v1';
const SHELL = VER + '-shell';
const LIBS = VER + '-libs';
const PRECACHE = ['./', './index.html', './elx-map.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon-32.png'];
const LIB_HOSTS = ['unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(PRECACHE.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.indexOf('elx-map-') === 0 && k !== SHELL && k !== LIBS).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scopePath = new URL(self.registration.scope).pathname;

  // Map libs + fonts: stale-while-revalidate
  if (LIB_HOSTS.indexOf(url.hostname) > -1) {
    e.respondWith(caches.open(LIBS).then(c => c.match(req).then(hit => {
      const net = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    })));
    return;
  }

  if (url.origin !== self.location.origin) return; // Overpass, Nominatim, map tiles, WhatsApp… always live

  // The app page itself: network first, cached copy offline
  if (req.mode === 'navigate') {
    const p = url.pathname;
    const isApp = p === scopePath || p === scopePath + 'index.html';
    if (!isApp) return; // p.html and other pages are never touched
    e.respondWith(fetch(req).then(r => {
      if (r && r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put('./index.html', copy)); }
      return r;
    }).catch(() => caches.match('./index.html', { ignoreSearch: true }).then(h => h || caches.match('./'))));
    return;
  }

  // Own static files (icons, manifest): cache first
  if (url.pathname.indexOf(scopePath) === 0 && /\.(png|webmanifest|ico)$/.test(url.pathname)) {
    e.respondWith(caches.match(req).then(h => h || fetch(req).then(r => { if (r.ok) { const copy = r.clone(); caches.open(SHELL).then(c => c.put(req, copy)); } return r; })));
  }
});
