/* Service worker: lets the app install, shows the cached shell if the network drops,
   and shows background order alerts (Web Push). API and socket traffic is never cached. */
const CACHE = 'krishna-dine-shell-v4';
const API = new URL(self.location).searchParams.get('api') || '';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return;
  e.respondWith(fetch(req).catch(() => caches.match('/')));
});

// Shown even when the screen is off or another app is open. The sound is the phone's own
// notification sound (browsers do not let a website play its own sound in the background).
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'New order', body: e.data && e.data.text() }; }
  const tell = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((list) => list.forEach((c) => c.postMessage({ type: d.type || 'new-order', orderId: d.orderId })))
    .catch(() => {});
  // "info" = a plain update for the owner (e.g. a WhatsApp bill went to a customer): no long buzz.
  const info = d.type === 'info';
  const show = self.registration.showNotification(d.title || 'New order', {
    body: d.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: d.tag || 'order',
    renotify: true,
    requireInteraction: !info,
    silent: false,
    timestamp: Date.now(),
    vibrate: info ? [200] : [800, 300, 800, 300, 800, 300, 800, 300, 800],
    data: { url: d.url || '/kitchen' },
    actions: [{ action: 'open', title: info ? 'Open' : 'Open order' }],
  });
  e.waitUntil(Promise.all([tell, show]));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/kitchen';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          if ('navigate' in c) c.navigate(url).catch(() => {});
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});

// The browser replaced the subscription by itself (expired or rotated). Re-register it with the
// server straight away, so alerts keep coming without anyone opening the app.
self.addEventListener('pushsubscriptionchange', (e) => {
  const old = e.oldSubscription;
  e.waitUntil(
    (async () => {
      const sub = e.newSubscription || (old && (await self.registration.pushManager.subscribe(old.options)));
      if (!sub || !old || !API) return;
      await fetch(`${API}/api/push/renew`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldEndpoint: old.endpoint, subscription: sub.toJSON() }),
      });
    })().catch(() => {})
  );
});
