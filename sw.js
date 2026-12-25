'use strict';
// 把整個網頁存一份在裝置上，沒網路也能打開。改了任何檔案後執行 node stamp.mjs，會換掉下面的版本。
const VERSION = '38fddb57e1';
const FILES = ['./', 'config.js', 'backend.js', 'logic.js', 'scan.js', 'near.js', 'app.js', 'vendor/zxing-reader.js', 'vendor/zxing_reader.wasm', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const NAME = 'jizhang-' + VERSION;
self.addEventListener('install', ev => { self.skipWaiting(); ev.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', ev => ev.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('jizhang-') && k !== NAME).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', ev => {
  const u = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || u.origin !== location.origin) return; // GitHub 的紀錄不經過這裡
  ev.respondWith(caches.open(NAME).then(c => c.match(ev.request.mode === 'navigate' ? './' : ev.request, { ignoreSearch: true })).then(r => r || fetch(ev.request)));
});
