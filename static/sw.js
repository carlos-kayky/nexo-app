/* Service Worker — NEXO (PWA)
 *
 * Política de cache e sincronização:
 * - Apenas arquivos estáticos do App Shell ficam em cache para abertura rápida.
 * - Dados comerciais são sempre sincronizados diretamente com o Supabase.
 */

const CACHE_SHELL = "nexo-shell-v5";

const APP_SHELL_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/styles/design-system.css",
  "/styles/app.css",
  "/assets/brand/nexo-symbol.svg",
  "/assets/brand/nexo-symbol-dark.svg",
  "/assets/brand/nexo-logo-primary.svg",
  "/assets/brand/nexo-logo-dark.svg",
  "/assets/brand/nexo-favicon.svg",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-512.png",
  "/assets/icons/apple-touch-icon.png",
  "/js/app.js",
  "/js/api.js",
  "/js/icons.js",
  "/js/charts.js",
  "/js/supabase_config.js",
  "/js/supabase_adapter.js",
  "/js/finance_local.js",
  "/js/assistant_local.js",
  "/js/views/dashboard.js",
  "/js/views/crm.js",
  "/js/views/kanban.js",
  "/js/views/messages.js",
  "/js/views/simulator.js",
  "/js/views/agenda.js",
  "/js/views/sales.js",
  "/js/views/assistant.js",
  "/js/views/knowledge.js",
  "/js/views/reports.js",
  "/js/views/more.js",
  "/js/views/settings.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_SHELL).then((cache) => cache.addAll(APP_SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_SHELL)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_API_CACHE") {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith("nexo-api-")).map((k) => caches.delete(k)))
      )
    );
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((networkResp) => {
        if (networkResp.ok && req.method === "GET") {
          const copy = networkResp.clone();
          caches.open(CACHE_SHELL).then((cache) => cache.put(req, copy));
        }
        return networkResp;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === "navigate") {
          return caches.match("/index.html");
        }
        return new Response("Offline", { status: 503 });
      })
  );
});
