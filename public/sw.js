self.addEventListener('push', event => {
  const data = event.data?.json() ?? {};
  event.waitUntil(
    self.registration.showNotification(data.title ?? 'Plant Care', {
      body:  data.body  ?? '',
      icon:  data.icon  ?? '/icons/plant-care-icon-192.png',
      badge: data.badge ?? '/icons/plant-care-icon-192.png',
      data:  data.url   ?? '/',
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          // #370: tell the foregrounded PWA to refresh its activity feed so the
          // tapped entry is visible without a manual close/reopen.
          client.postMessage({ type: 'notification-tapped' });
          return client.focus();
        }
      }
      return clients.openWindow(event.notification.data ?? '/');
    })
  );
});

self.addEventListener('fetch', (event) => {
  // Transparent pass-through — presence satisfies Chrome installability
  // (enables beforeinstallprompt). No caching / interception by design.
  return;
});
