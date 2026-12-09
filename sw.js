// Offline-Zwischenspeicher: die App funktioniert nach dem ersten Aufruf auch ohne Internet.
const CACHE = "dsp-pdf-mobil-v2";
const FILES = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest",
  "vendor/pdf.min.mjs", "vendor/pdf.worker.min.mjs", "vendor/pdf-lib.min.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/dsp-logo.svg",
  ...["mouse-pointer-2","hand","square","circle","revcloud","minus","move-up-right","pen-tool","sticky-note",
      "distance","area","ruler","undo-2","trash","folder-open","share-2","calibrate","palette","x","check"]
      .map(n => `icons/${n}.svg`)];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks =>
  Promise.all(ks.filter(k => k !== CACHE && k !== "dsp-share").map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  // Android: PDF über «Teilen» an die App geschickt (Web Share Target)
  if (e.request.method === "POST" && url.pathname.endsWith("/share")) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const f = form.get("pdf");
      if (f && f.size) {
        const c = await caches.open("dsp-share");
        await c.put("shared.pdf", new Response(f, {headers: {"X-Name": encodeURIComponent(f.name || "Dokument.pdf")}}));
      }
      return Response.redirect("./?geteilt=1", 303);
    })());
    return;
  }
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(r => r || fetch(e.request)));
});
