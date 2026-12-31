// Opens the page without network, and shows the notices the PC sends while it is closed.
// Only the page itself is kept (its code, its style, its fonts): never what the PC says, nor the code that leads to it.
const VERSION = 'VERSION', FILES = ['FILES']; // written by relay/build.mjs
const CACHE = `habillage-${VERSION}`;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', ...FILES.filter((f) => f !== 'index.html')].map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// The network first: a page online is always the last one. A page opened from what is kept takes all its files there, so that two versions never mix.
const offline = new Set();
self.addEventListener('fetch', (e) => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || /^\/(r|compte)\//.test(url.pathname)) return;
  const saved = () => caches.match(request.mode === 'navigate' ? '/' : request, { ignoreSearch: true });
  e.respondWith((async () => {
    if (offline.has(e.clientId)) { const hit = await saved(); if (hit) return hit; }
    try {
      const slow = request.mode === 'navigate' ? AbortSignal.timeout(6000) : undefined; // a network that says nothing is no network
      const answer = await fetch(request.mode === 'navigate' ? new Request('/', { cache: 'no-cache', signal: slow }) : request);
      // 3D is not in the list: kept once it was used.
      if (answer.ok && /^\/(three\/|viewer\.js|vfxsim\.js)/.test(url.pathname)) { const copy = answer.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy))); }
      if (answer.status < 500) return answer;
      return await saved() ?? answer;
    } catch (error) {
      const hit = await saved();
      if (!hit) throw error;
      if (request.mode === 'navigate' && e.resultingClientId) offline.add(e.resultingClientId);
      return hit;
    }
  })());
});

self.addEventListener('push', (e) => {
  const { title = 'BWO Vibe', body, tag, screen } = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(title, { body, tag, renotify: !!tag, icon: 'icon.png', badge: 'badge.png', data: screen }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const screen = e.notification.data ?? {};
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async ([page]) => {
    if (!page) return self.clients.openWindow(`/#voir=${encodeURIComponent(JSON.stringify(screen))}`);
    page.postMessage(screen);
    return page.focus();
  }));
});
