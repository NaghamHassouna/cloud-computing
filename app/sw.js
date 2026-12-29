// Service worker: keeps a copy of the app's files so it opens without internet.
// Network first, so a new version is used as soon as the phone is online; the copy is only a fallback.
// The API and sign-in pages are never cached: their answers always come from the cloud.
const CACHE = 'syf-app-v1';
const FILES = ['/', '/style.css', '/app.js', '/transport.js', '/report.js', '/photos.js', '/offline.js', '/logo.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.auth/')) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request)
        .then((hit) => hit || (event.request.mode === 'navigate' ? caches.match('/') : Response.error())))
  );
});
