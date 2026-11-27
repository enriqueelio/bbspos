// Service worker de la PWA del cajero.
// Estrategia conservadora: SOLO cachea estáticos con nombre versionado
// (/_next/static, íconos, fuentes, imágenes). NUNCA cachea HTML, RSC, API ni
// respuestas autenticadas, para evitar datos viejos o de otra sesión.
const CACHE_PREFIX = "bbspos-cajero-static-";
const CACHE = `${CACHE_PREFIX}v1`;
const STATIC_RE = /^\/(?:_next\/static\/)|\.(?:png|svg|ico|webp|woff2?)$/i;

self.addEventListener("install", () => {
  // No forzamos skipWaiting: la actualización espera a que el usuario la aplique.
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Nunca interceptar contenido dinámico ni autenticado.
  if (url.pathname.startsWith("/api/")) return;
  if (req.headers.get("RSC") === "1") return;
  if (req.mode === "navigate") return;
  if (!STATIC_RE.test(url.pathname)) return;

  event.respondWith(cacheFirst(req));
});

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;

  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const fallback = await cache.match(req);
    if (fallback) return fallback;
    throw err;
  }
}
