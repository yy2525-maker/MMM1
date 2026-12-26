'use strict';
// 把整個網頁存一份在裝置上，沒網路也能打開。改了任何檔案後執行 node stamp.mjs，會換掉下面的版本。
const VERSION = 'e0984c3d36';
const FILES = ['./', 'config.js', 'backend.js', 'logic.js', 'scan.js', 'near.js', 'notify.js', 'app.js', 'vendor/zxing-reader.js', 'vendor/zxing_reader.wasm', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const NAME = 'jizhang-' + VERSION;
self.addEventListener('install', ev => { self.skipWaiting(); ev.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', ev => ev.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('jizhang-') && k !== NAME).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', ev => {
  const u = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || u.origin !== location.origin) return; // GitHub 的紀錄不經過這裡
  ev.respondWith(caches.open(NAME).then(c => c.match(ev.request.mode === 'navigate' ? './' : ev.request, { ignoreSearch: true })).then(r => r || fetch(ev.request)));
});
// 手機通知（內容由 reminder/push.js 傳來）。iPhone 規定收到就一定要跳出來
self.addEventListener('push', ev => {
  let m = {}; try { m = ev.data.json(); } catch { }
  ev.waitUntil(self.registration.showNotification(m.title || '記帳提醒', { body: m.body || '點一下記帳', tag: m.tag, icon: 'icons/icon-192.png' }));
});
self.addEventListener('notificationclick', ev => {
  ev.notification.close();
  ev.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => l[0] ? l[0].focus() : self.clients.openWindow('./')));
});
