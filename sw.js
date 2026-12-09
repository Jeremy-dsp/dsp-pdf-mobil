// Offline-Zwischenspeicher: die App funktioniert nach dem ersten Aufruf auch ohne Internet.
const CACHE = "dsp-pdf-mobil-v1";
const FILES = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest",
  "vendor/pdf.min.mjs", "vendor/pdf.worker.min.mjs", "vendor/pdf-lib.min.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/dsp-logo.svg",
  ...["mouse-pointer-2","hand","square","circle","revcloud","minus","move-up-right","pen-tool","sticky-note",
      "distance","area","ruler","undo-2","trash","folder-open","share-2","calibrate","palette","x","check"]
      .map(n => `icons/${n}.svg`)];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks =>
  Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
