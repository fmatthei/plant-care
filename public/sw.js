// P2b: caches the app's own files so a reopen doesn't wait on the network.
//   - The page (navigations): the saved copy is used immediately, and a fresh
//     copy is fetched in the background for next time ("stale while
//     revalidate"). Waiting for the network first (up to 1.5 s) showed a blank
//     screen on phones whose connection was slow to wake. Consequence: a new
//     deploy takes effect on the second launch after it, not the first.
//     Without a saved copy (first visit) it's a normal network load.
//   - /assets/*: Vite puts a content hash in every file name, so a file never
//     changes — served from the cache, fetched once.
//   - Everything else (Supabase, PostHog, icons…) passes through untouched.
const CACHE = 'app-shell-v2';

// Take over as soon as a new version is installed, instead of waiting until every
// app window is closed (an iOS PWA kept in the background could stay on the old
// worker for a long time).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

const assetRefs = html => [...html.matchAll(/\/assets\/[^"'\s)]+/g)].map(m => m[0]);

// After saving a new copy of the page, drop cached assets that neither the new
// copy nor the previous one uses. The previous one's are kept because the page
// on screen right now may be that previous copy, still loading its files.
async function pruneAssets(cache, newHtml, oldHtml) {
  const keep = new Set([...assetRefs(newHtml), ...assetRefs(oldHtml ?? '')]);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/assets/') && !keep.has(path)) await cache.delete(req);
  }
}

async function handleNavigation(event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match('/', { ignoreVary: true });
  const oldHtml = cached ? await cached.clone().text() : null;
  const network = fetch(event.request).then(async res => {
    if (res.ok) {
      const html = await res.clone().text();
      // Save the new page only once every file it needs is saved too, so the
      // saved copy can always start offline. If any file fails, the previous
      // copy stays (and is tried again next launch).
      try {
        for (const path of new Set(assetRefs(html))) {
          if (await cache.match(path, { ignoreVary: true })) continue;
          const assetRes = await fetch(path);
          if (!assetRes.ok) throw new Error(`asset ${path}: ${assetRes.status}`);
          await cache.put(path, assetRes);
        }
        await cache.put('/', res.clone());
        await pruneAssets(cache, html, oldHtml);
      } catch (_) { /* keep the previous saved copy */ }
    }
    return res;
  });
  if (!cached) return network;
  // Use the saved copy now; keep the network request going to refresh it.
  event.waitUntil(network.catch(() => {}));
  return cached;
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
