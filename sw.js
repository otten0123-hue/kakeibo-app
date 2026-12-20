// サービスワーカー: 同じオリジンの画面ファイルだけをキャッシュする（家計データはキャッシュしない）
// ネット優先・失敗時だけキャッシュを返す。更新したら CACHE の番号と、index.html・各 import の ?v= をそろえて上げる。
const CACHE = 'kakeibo-shell-v1.36';
const SHELL = [
  './',
  './index.html',
  './style.css?v=40',
  './js/app.js?v=40',
  './js/calc.js?v=40',
  './js/drive.js?v=40',
  './js/store.js?v=40',
  './js/payslip.js?v=40',
  './js/payslip-shapes.js?v=40',
  './js/xlsx.js?v=40',
  './config.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // Google API などは素通し
  e.respondWith(
    fetch(req, { cache: 'no-cache' }) // ブラウザのHTTPキャッシュも毎回サーバーに確認する
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
