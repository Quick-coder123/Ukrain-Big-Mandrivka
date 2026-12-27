/* Офлайн-кеш: одиночна й локальна гра працюють без мережі після першого запуску. */
const CACHE = 'mandrivka-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/api/')) return;
  const fresh = () => fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; });
  // Зібрані файли мають хеш у назві — беремо з кешу; решту оновлюємо з мережі, а кеш лишаємо запасним.
  e.respondWith(u.pathname.includes('/bundle/') ? caches.match(e.request).then(h => h || fresh()) : fresh().catch(() => caches.match(e.request).then(h => h || (e.request.mode === 'navigate' ? caches.match('./') : undefined) || Response.error())));
});
