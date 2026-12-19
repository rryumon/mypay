// Меняйте VERSION при каждой правке файлов: иначе телефон продолжит показывать старую версию.
const VERSION = 'traty-14';
const FILES = ['./', './style.css', './app.js', './core.js', './icons.js', './manifest.webmanifest', './malachite.jpg', './theme.js', './fonts/geist-latin.woff2', './fonts/geist-cyrillic.woff2', './fonts/geist-cyrillic-ext.woff2',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('traty-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; // сервер копий мимо кэша
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(VERSION).then((c) => c.match(key)).then((hit) => hit || fetch(e.request)));
});

// Уведомление от сервера. iOS требует показать каждое, иначе отключит подписку.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* пустое или чужое сообщение */ }
  e.waitUntil(self.registration.showNotification(d.title || 'MyPay', { body: d.body || '', tag: d.tag, icon: './icons/icon-192.png' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('./'))));
});
