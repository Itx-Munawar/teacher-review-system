/* UMT Teacher Reviews - Service Worker
 *
 * Offline model:
 * - Install precaches the app shell AND the hashed JS/CSS from this build
 *   (BUILD_ASSETS, injected at build time by scripts/precache-sw.mjs via the
 *   Vite plugin in vite.config.ts). This matters because registration happens
 *   on window load: on a first visit the page's own assets never pass through
 *   this worker, so runtime caching alone left an offline repeat visit with a
 *   cached index.html pointing at JS/CSS that was never cached (blank page).
 * - Navigations are network-first with the cached shell as offline fallback.
 * - Hashed /assets/* (and immutable /photos/*, /img/*) are cache-first.
 * - The teachers snapshot and unhashed statics are stale-while-revalidate.
 * - API calls are never intercepted or cached (any method, incl. admin/auth):
 *   review data stays fresh and no authenticated response lands in Cache
 *   Storage. Offline, the app falls back to the precached snapshot itself.
 * - Cross-origin requests (Google Fonts) are left to the browser HTTP cache.
 *
 * The two placeholders below are replaced in the built copy (build/sw.js).
 * Served raw (e.g. `vite preview` of an unbuilt tree) they stay valid JS and
 * the worker degrades to shell precache + runtime caching.
 */

const BUILD_VERSION = /*__PRECACHE_VERSION__*/'dev';
const BUILD_ASSETS = /*__PRECACHE_ASSETS__*/[];

// Shell + hashed assets + snapshot for exactly one build. The version is a
// hash of the asset list, so any deploy that changes JS/CSS gets a fresh
// cache and the old one is pruned on activate (one previous generation is
// kept, see activate, so a still-open old tab can load its lazy chunks).
const PRECACHE_CACHE = `umt-reviews-precache-${BUILD_VERSION}`;
// Immutable/unhashed statics (teacher photos, logos). Survives deploys:
// photo filenames never change content, so re-downloading them per release
// would waste the slow connections this is meant to help.
const RUNTIME_CACHE = 'umt-reviews-runtime-v6';

const SHELL_URLS = [
    '/',
    '/index.html',
    '/shell-route.js',
    '/manifest.json',
    '/logo192.png',
    '/logo512.png',
    '/favicon.ico',
    '/umt-logo.webp',
    '/teachers-snapshot.json',
];

const PRECACHE_URLS = [...SHELL_URLS, ...BUILD_ASSETS];

// Pages whose HTML must never be stored/served from a runtime cache entry.
// (Offline navigation fallback still serves the generic shell for them; the
// shell itself contains no user data.)
const NEVER_CACHE_PATHS = ['/admin', '/reset-password', '/forgot-password'];

const isImmutablePath = (pathname) =>
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/photos/') ||
    pathname.startsWith('/img/');

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(PRECACHE_CACHE).then(async (cache) => {
            // Per-URL instead of cache.addAll: one missing file (say the
            // snapshot on a partial deploy) must not fail the whole install
            // and leave the site with no worker at all. 'reload' bypasses
            // the HTTP cache so the precached index.html and asset list are
            // the ones from this deploy, not a stale shell naming old hashes.
            const results = await Promise.allSettled(
                PRECACHE_URLS.map((url) => cache.add(new Request(new URL(url, self.location.origin), { cache: 'reload' })))
            );
            const failed = PRECACHE_URLS.filter((_, i) => results[i].status === 'rejected');
            if (failed.length) console.warn('SW precache missed:', failed.join(', '));
        }).then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => {
            // Keep the current precache, the runtime cache, and the most
            // recent previous precache (caches.keys() is creation-ordered):
            // a tab still running the previous build lazy-loads its hashed
            // chunks by exact URL, and cache-first matching finds them there
            // even offline. Everything else (legacy v5/shell caches, older
            // generations) is deleted.
            const previousPrecache = keys
                .filter((key) => key.startsWith('umt-reviews-precache-') && key !== PRECACHE_CACHE)
                .pop();
            const keep = new Set([PRECACHE_CACHE, RUNTIME_CACHE, previousPrecache]);
            return Promise.all(keys.filter((key) => !keep.has(key)).map((key) => caches.delete(key)));
        }).then(() => self.clients.claim())
    );
});

// Cache-first; on a miss go to network and store successful responses in the
// runtime cache (covers assets from a deploy newer than this worker).
async function cacheFirst(request, event, { revalidate = false } = {}) {
    const cached = await caches.match(request);
    if (cached) {
        if (revalidate) {
            event.waitUntil(
                fetch(request).then(async (response) => {
                    if (response && response.ok) {
                        const cache = await caches.open(RUNTIME_CACHE);
                        await cache.put(request, response.clone());
                    }
                }).catch(() => {})
            );
        }
        return cached;
    }
    const response = await fetch(request);
    if (response && response.ok) {
        const copy = response.clone();
        event.waitUntil(caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy)));
    }
    return response;
}

async function navigationResponse(request, event) {
    try {
        const response = await fetch(request);
        if (response && response.ok) {
            // Refresh the offline shell. Stored under /index.html only, never
            // under the requested route, so no route-specific HTML is kept.
            const copy = response.clone();
            event.waitUntil(
                caches.open(PRECACHE_CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {})
            );
        }
        return response;
    } catch {
        const cache = await caches.open(PRECACHE_CACHE);
        return (await cache.match('/index.html')) ||
            (await cache.match('/')) ||
            (await caches.match('/index.html')) ||
            new Response('You are offline and this page has not been cached yet.', {
                status: 503,
                headers: { 'Content-Type': 'text/plain' },
            });
    }
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    // POST/PUT/DELETE (reviews, admin, auth, tracking) always hit network.
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    // API: network-only, never cached (fresh data, no auth responses stored).
    if (url.pathname.startsWith('/api/')) return;

    if (request.mode === 'navigate') {
        event.respondWith(navigationResponse(request, event));
        return;
    }

    if (NEVER_CACHE_PATHS.includes(url.pathname)) return;

    // Snapshot: serve the precached copy instantly, refresh it in the
    // background so the next visit (online or offline) has newer data.
    if (url.pathname === '/teachers-snapshot.json') {
        event.respondWith((async () => {
            const cache = await caches.open(PRECACHE_CACHE);
            const cached = await cache.match(request);
            const refresh = fetch(request).then(async (response) => {
                if (response && response.ok) await cache.put(request, response.clone());
                return response;
            });
            if (cached) {
                event.waitUntil(refresh.catch(() => {}));
                return cached;
            }
            return refresh;
        })());
        return;
    }

    // Same-origin statics: hashed/immutable cache-first with no network hop;
    // unhashed files (logos, manifest, shell-route.js) stale-while-revalidate.
    const isStatic =
        isImmutablePath(url.pathname) ||
        ['script', 'style', 'image', 'font', 'manifest'].includes(request.destination) ||
        SHELL_URLS.includes(url.pathname);
    if (isStatic) {
        event.respondWith(cacheFirst(request, event, { revalidate: !isImmutablePath(url.pathname) }));
    }
    // Anything else (sitemap, verification files, ...) goes to the network.
});
