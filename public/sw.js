// Take over as soon as a new version is installed, instead of waiting until every
// app window is closed (an iOS PWA kept in the background could stay on the old
// worker for a long time). Safe because this worker caches nothing.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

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
  // Transparent pass-through — presence satisfies Chrome installability
  // (enables beforeinstallprompt). No caching / interception by design.
  return;
});
