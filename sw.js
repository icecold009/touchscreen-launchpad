const CACHE_NAME = "touchscreen-launchpad-v85";
const CACHE_PREFIX = "touchscreen-launchpad-";
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css?version=83",
  "./src/bootstrap.js?version=78",
  "./app.js?version=78",
  "./src/history.js?version=78",
  "./src/input-adapter.js?version=78",
  "./src/migrations.js?version=78",
  "./src/pointer-state.js?version=78",
  "./src/storage-request.js?version=78",
  "./src/storage/indexed-db.js?version=78",
  "./src/storage/local-settings.js?version=78",
  "./src/download.js?version=78",
  "./src/effects.js?version=78",
  "./src/midi.js?version=78",
  "./src/midi-file.js?version=78",
  "./src/audio-lifecycle.js?version=78",
  "./src/clocked-sequencer.js?version=78",
  "./src/performance-engine.js?version=78",
  "./src/recording.js?version=78",
  "./src/sample-editor.js?version=78",
  "./src/sequencer.js?version=78",
  "./src/slices.js?version=78",
  "./src/transport.js?version=78",
  "./src/voice-registry.js?version=78",
  "./src/wav.js?version=78",
  "./src/sample-library.js?version=78",
  "./src/performance-export.js?version=78",
  "./src/arrangement.js?version=78",
  // Some modules import these paths without a version query.
  "./src/transport.js",
  "./src/sequencer.js",
  "./src/slices.js",
  "./src/sample-library.js",
  "./src/sample-editor.js",
  "./manifest.webmanifest",
  "./icon.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(
        cacheNames
          .filter((cacheName) => cacheName.startsWith(CACHE_PREFIX) && cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName)),
      ))
      .then(() => self.clients.claim()),
  );
});

async function fetchNavigation(request) {
  try {
    const response = await fetch(request, { cache: "no-store" });
    if (response?.ok) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(request)) || cache.match("./index.html") || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const isNavigationRequest = event.request.mode === "navigate" || event.request.destination === "document";

  event.respondWith(
    isNavigationRequest
      ? fetchNavigation(event.request)
      : caches.open(CACHE_NAME)
        .then((cache) => cache.match(event.request))
        .then((cachedResponse) => cachedResponse || fetch(event.request))
        .catch(() => Response.error()),
  );
});
