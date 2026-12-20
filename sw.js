// AUPB2 – keeps the website on this computer so it opens without internet.
// Network first (so a new version on GitHub is used at once); the saved copy only when there is no internet.
const CACHE = "aupb2-app-v5";
const FILES = ["./", "index.html", "config.js", "css/app.css", "AUPB2_Day_Workbook.xlsx", "AUPB2_Summary.xlsx",
  "js/app.js", "js/db.js", "js/offline.js", "js/calc.js", "js/serials.js", "js/pdfparse.js", "js/reports.js", "js/excel.js",
  "js/vendor/supabase.js", "js/vendor/xlsx.full.min.js", "js/vendor/jszip.min.js", "js/vendor/pdf.min.mjs", "js/vendor/pdf.worker.min.mjs"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;   // database calls are never cached
  e.respondWith(fetch(req, { cache: "no-cache" }).then((res) => {   // always ask GitHub whether the file changed (quick 304 if not)
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("index.html"))));
});
