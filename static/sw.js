// MODE is set by server.py (--worker):
//   cache    page loads and the app's own files are answered from the cache, like a precached app shell
//   network  page loads are fetched by the worker
//   token    page loads are left alone; API calls get the auth token, which only the worker has
//   ignore   no request is touched
const CACHE = 'depot-v2';
const FILES = ['/app.js', '/app.css'];
self.addEventListener('install', (e) => {
  self.skipWaiting();
  if (MODE === 'cache') e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/index-shell', ...FILES])));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

let token;
async function withToken(request) {
  if (!token) {
    const r = await fetch('/api/session', { credentials: 'include' });
    if (r.ok) token = (await r.json()).token;
  }
  const headers = new Headers(request.headers);
  headers.set('X-Via-Worker', MODE);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(new Request(request.url, { headers, credentials: 'include' }));
  if (response.status === 401) token = undefined;
  return response;
}

self.addEventListener('fetch', (e) => {
  const { pathname } = new URL(e.request.url);
  const isApi = pathname.startsWith('/api/');
  if (e.request.mode === 'navigate' && !isApi) {
    if (MODE === 'cache') e.respondWith(caches.match('/index-shell').then((r) => r || fetch(e.request)));
    if (MODE === 'network') e.respondWith(fetch(e.request));
  } else if (MODE === 'cache' && FILES.includes(pathname)) {
    e.respondWith(caches.match(pathname).then((r) => r || fetch(e.request)));
  } else if (MODE === 'token' && isApi && e.request.method === 'GET' && !['/api/config', '/api/session'].includes(pathname)) {
    e.respondWith(withToken(e.request));
  }
});
