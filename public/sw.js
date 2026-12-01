// P2b: caches the app's own files so a reopen doesn't wait on the network.
//   - The page (navigations): network first, but if the network hasn't
//     answered within NAV_TIMEOUT_MS (weak signal) or fails (offline), the last
//     saved copy is used. A good connection therefore always gets the newest
//     version, exactly as before.
//   - /assets/*: Vite puts a content hash in every file name, so a file never
//     changes — served from the cache, fetched once.
//   - Everything else (Supabase, PostHog, icons…) passes through untouched.
const CACHE = 'app-shell-v2';
const NAV_TIMEOUT_MS = 1500;

// Take over as soon as a new version is installed, instead of waiting until every
// app window is closed (an iOS PWA kept in the background could stay on the old
// worker for a long time).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

// After saving a new copy of the page, drop cached assets it no longer uses.
async function pruneAssets(cache, html) {
  const keep = new Set([...html.matchAll(/\/assets\/[^"'\s)]+/g)].map(m => m[0]));
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/assets/') && !keep.has(path)) await cache.delete(req);
  }
}

async function handleNavigation(event) {
  const cache = await caches.open(CACHE);
  const network = fetch(event.request).then(async res => {
    if (res.ok) {
      await cache.put('/', res.clone());
      pruneAssets(cache, await res.clone().text()).catch(() => {});
    }
    return res;
  });
  const cached = await cache.match('/', { ignoreVary: true });
  if (!cached) return network;
  // Keep the network request going (to refresh the cache) even if the cached
  // copy is used.
  event.waitUntil(network.catch(() => {}));
  const timeout = new Promise(resolve => setTimeout(() => resolve(null), NAV_TIMEOUT_MS));
  const winner = await Promise.race([network.catch(() => null), timeout]);
  return winner ?? cached;
}

async function handleAsset(request) {
  const cache = await caches.open(CACHE);
  // ignoreVary: the server sends "Vary: Origin", which made cache.match() miss
  // for module scripts. Hashed assets never change, so the header is irrelevant.
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

self.addEventListener('push', event => {
  const data = event.data?.json() ?? {};
  event.waitUntil(
    self.registration.showNotification(data.title ?? 'Plant Care', {
      body:  data.body  ?? '',
      icon:  data.icon  ?? '/icons/plant-care-icon-192.png',
      badge: data.badge ?? '/icons/plant-care-icon-192.png',
      // B9: keep the household the notification came from, so a tap opens it.
      data:  { url: data.url ?? '/', householdId: data.household_id ?? null },
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  // Notifications shown before B9 stored the URL string directly as data.
  const nd = event.notification.data;
  const url = typeof nd === 'string' ? nd : (nd?.url ?? '/');
  const householdId = typeof nd === 'object' && nd ? (nd.householdId ?? null) : null;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          // #370: tell the foregrounded PWA to refresh its activity feed so the
          // tapped entry is visible without a manual close/reopen. B9: it also
          // switches to the notification's household.
          client.postMessage({ type: 'notification-tapped', householdId });
          return client.focus();
        }
      }
      return clients.openWindow(url);
    })
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase, PostHog, …
  if (req.mode === 'navigate') { event.respondWith(handleNavigation(event)); return; }
  if (url.pathname.startsWith('/assets/')) { event.respondWith(handleAsset(req)); return; }
  // Anything else (sw.js itself, icons, manifest): normal network behaviour.
});
