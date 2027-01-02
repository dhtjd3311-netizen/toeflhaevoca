/* 토플해보카 PWA Service Worker — Offline shell + cache-first audio/images */
const CACHE_NAME = "toeflhaevoca-v20270103-v18";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json?v=20270103-v18",
  "./css/styles.css?v=20270103-v18",
  "./js/app.js?v=20270103-v18",
  "./data/bundle_data.js?v=20261231-unslop",
  "./data/audio_manifest.js?v=20261231-unslop",
  "./assets/img/brand-mark.png?v=20270103-v18",
  "./assets/img/favicon-64.png?v=20270103-v18",
  "./assets/img/favicon-32.png?v=20270103-v18",
  "./assets/img/apple-touch-icon.png?v=20270103-v18",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/api/")) return;

  const isMedia = /\.(mp3|svg|png|jpg|jpeg|webp|woff2?)$/i.test(url.pathname);
  if (isMedia) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        });
      })
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match("./index.html")))
  );
});
