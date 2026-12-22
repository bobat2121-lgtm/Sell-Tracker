// Shows alerts when the app is closed. Holds no portfolio data.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  const n = e.data?.json()?.notification || { title: 'Sell Tracker', body: 'Open the app to see your signal.' };
  e.waitUntil(self.registration.showNotification(n.title, { body: n.body, icon: '/icon-192.png', badge: '/icon-192.png', tag: n.title, renotify: true, data: n.navigate }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((c) => (c[0] ? c[0].focus() : self.clients.openWindow('/'))));
});
