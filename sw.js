// Lets the site open without internet. The network always comes first, so nobody is left on an old version.
// It never touches records or sign-in: those go straight to the database.
const NAME = 'getcheckam-1', FONTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(NAME).then(c => c.addAll(['/', '/icons/icon.svg', '/icons/icon-96.png', '/manifest.webmanifest'])).catch(() => {})); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== NAME) await caches.delete(k); // also clears the old CheckAm product check
  await self.clients.claim();
})()));
const keep = async (key, r) => { try { await (await caches.open(NAME)).put(key, r); } catch {} };
const within = (p, ms) => new Promise((ok, no) => { const t = setTimeout(() => no(0), ms); p.then(r => { clearTimeout(t); ok(r); }, e => { clearTimeout(t); no(e); }); });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url); if (r.method !== 'GET') return;
  if (FONTS.test(r.url)) return e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(x => { if (x.ok || x.type === 'opaque') keep(r, x.clone()); return x; })));
  if (u.origin !== location.origin || /\.mp4$/.test(u.pathname)) return; // videos go straight to the network, so they can skip ahead and never fill the phone
  const page = r.mode === 'navigate', key = page ? (u.pathname === '/index.html' ? '/' : u.pathname) : r;
  if (!page && /^\/lang\//.test(u.pathname) && u.search) return e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(x => { if (x.ok) keep(r, x.clone()); return x; })));
  const net = fetch(page ? new Request(r.url, { cache: 'no-cache', credentials: 'same-origin' }) : r).then(x => { if (x.ok && !x.redirected && (!page || !u.search)) keep(key, x.clone()); return x; });
  e.respondWith((async () => { const hit = await caches.match(key); try { return await (hit ? within(net, 6000) : net); } catch (err) { if (hit) return hit; if (page) { const h = await caches.match('/'); if (h && u.pathname === '/') return h; } throw err; } })());
});
