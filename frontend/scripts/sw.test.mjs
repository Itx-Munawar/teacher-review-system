// @vitest-environment node
// Behaviour tests for public/sw.js, run in a vm with mocked Cache Storage /
// fetch. Covers the offline-blank-page fix: install must precache the shell
// plus the build's hashed assets (injected by scripts/precache-sw.mjs), and
// the fetch strategies must serve them offline without ever caching API,
// admin/auth, or non-GET traffic.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { renderServiceWorker } from './precache-sw.mjs';

const ORIGIN = 'https://reviews.example';
const rawSw = readFileSync(fileURLToPath(new URL('../public/sw.js', import.meta.url)), 'utf8');
const ASSETS = ['/assets/index-abc123.js', '/assets/index-def456.css', '/assets/AdminPanel-ghi789.js'];
const builtSw = renderServiceWorker(rawSw, ASSETS);

const keyOf = (req) => {
    const url = typeof req === 'string' ? new URL(req, ORIGIN) : new URL(req.url);
    return url.pathname + url.search;
};

function makeWorker(source = builtSw) {
    const stores = new Map(); // cache name -> Map(key -> Response)
    const handlers = {};
    // Programmable network: pathname -> body string, or throw when offline.
    const network = { offline: false, bodies: new Map(), calls: [] };
    const fetchMock = vi.fn(async (req) => {
        const path = keyOf(req);
        network.calls.push(path);
        if (network.offline) throw new TypeError('offline');
        return new Response(network.bodies.get(path) ?? `body:${path}`, { status: 200 });
    });

    const openCache = async (name) => {
        if (!stores.has(name)) stores.set(name, new Map());
        const store = stores.get(name);
        return {
            add: async (req) => { store.set(keyOf(req), await fetchMock(req)); },
            put: async (req, res) => { store.set(keyOf(req), res); },
            match: async (req) => store.get(keyOf(req))?.clone(),
        };
    };
    const caches = {
        open: openCache,
        keys: async () => [...stores.keys()],
        delete: async (name) => stores.delete(name),
        match: async (req) => {
            for (const store of stores.values()) {
                const hit = store.get(keyOf(req));
                if (hit) return hit.clone();
            }
            return undefined;
        },
    };

    const sandbox = {
        console: { warn: vi.fn(), log: vi.fn() },
        URL, Request, Response,
        location: { origin: ORIGIN },
        caches,
        fetch: fetchMock,
        skipWaiting: vi.fn(async () => {}),
        clients: { claim: vi.fn(async () => {}) },
        addEventListener: (type, fn) => { handlers[type] = fn; },
    };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox);

    const fire = async (type, event = {}) => {
        event.waits = [];
        event.waitUntil = (p) => event.waits.push(Promise.resolve(p));
        handlers[type](event);
        await Promise.all(event.waits);
        return event;
    };
    const fireFetch = async (path, { method = 'GET', mode = 'cors', destination = '' } = {}) => {
        const request = { url: new URL(path, ORIGIN).href, method, mode, destination };
        let responded;
        const event = { request, respondWith: (p) => { responded = Promise.resolve(p); } };
        await fire('fetch', event);
        if (responded) await responded.catch(() => {});
        // Background work (revalidation, shell refresh) registers waitUntil
        // from inside the respondWith chain; drain it before asserting.
        await Promise.all(event.waits);
        return responded; // undefined => worker left it to the network
    };

    return { stores, network, fetchMock, sandbox, fire, fireFetch };
}

const precacheName = (stores) => [...stores.keys()].find((k) => k.startsWith('umt-reviews-precache-'));

describe('service worker install', () => {
    it('precaches shell, snapshot, icons AND the hashed build assets', async () => {
        const w = makeWorker();
        await w.fire('install');
        const cached = [...w.stores.get(precacheName(w.stores)).keys()];
        for (const url of ['/', '/index.html', '/shell-route.js', '/manifest.json',
            '/logo192.png', '/umt-logo.webp', '/teachers-snapshot.json', ...ASSETS]) {
            expect(cached).toContain(url);
        }
        expect(w.sandbox.skipWaiting).toHaveBeenCalled();
    });

    it('one missing precache file does not fail the whole install', async () => {
        const w = makeWorker();
        const realFetch = w.fetchMock.getMockImplementation();
        w.fetchMock.mockImplementation(async (req) => {
            if (keyOf(req) === '/teachers-snapshot.json') throw new TypeError('404-ish');
            return realFetch(req);
        });
        await expect(w.fire('install')).resolves.toBeDefined();
        const cached = [...w.stores.get(precacheName(w.stores)).keys()];
        expect(cached).toContain('/assets/index-abc123.js');
        expect(cached).not.toContain('/teachers-snapshot.json');
    });
});

describe('service worker activate', () => {
    it('deletes legacy and older-generation caches, keeps current + previous precache + runtime', async () => {
        const w = makeWorker();
        await w.fire('install');
        const current = precacheName(w.stores);
        // Simulate caches left by earlier deploys (insertion order = age).
        w.stores.set('umt-reviews-v5', new Map());
        w.stores.set('umt-reviews-shell-v3', new Map());
        const older = new Map(); w.stores.set('umt-reviews-precache-older0000000', older);
        const previous = new Map(); w.stores.set('umt-reviews-precache-previous0000', previous);
        w.stores.set('umt-reviews-runtime-v6', new Map());
        // Reorder so current is newest, as in a real upgrade.
        const entries = [...w.stores.entries()].filter(([k]) => k !== current);
        w.stores.clear();
        for (const [k, v] of entries) w.stores.set(k, v);
        w.stores.set(current, new Map());

        await w.fire('activate');
        expect([...w.stores.keys()].sort()).toEqual(
            [current, 'umt-reviews-precache-previous0000', 'umt-reviews-runtime-v6'].sort());
        expect(w.sandbox.clients.claim).toHaveBeenCalled();
    });
});

describe('service worker fetch strategies', () => {
    it('offline repeat visit: navigation falls back to cached shell, hashed assets served from cache', async () => {
        const w = makeWorker();
        await w.fire('install');
        w.network.offline = true;
        w.network.calls.length = 0;

        const nav = await w.fireFetch('/teacher/53', { mode: 'navigate', destination: 'document' });
        expect(await (await nav).text()).toBe('body:/index.html');

        const js = await w.fireFetch('/assets/index-abc123.js', { destination: 'script' });
        expect(await (await js).text()).toBe('body:/assets/index-abc123.js');
        const css = await w.fireFetch('/assets/index-def456.css', { destination: 'style' });
        expect(await (await css).text()).toBe('body:/assets/index-def456.css');
        // Cache-first: no network attempt for the hashed assets.
        expect(w.network.calls).not.toContain('/assets/index-abc123.js');
        expect(w.network.calls).not.toContain('/assets/index-def456.css');
    });

    it('navigation is network-first online and refreshes the cached shell', async () => {
        const w = makeWorker();
        await w.fire('install');
        w.network.bodies.set('/', 'fresh-shell');
        const nav = await w.fireFetch('/', { mode: 'navigate', destination: 'document' });
        expect(await (await nav).text()).toBe('fresh-shell');
        w.network.offline = true;
        const offlineNav = await w.fireFetch('/', { mode: 'navigate', destination: 'document' });
        expect(await (await offlineNav).text()).toBe('fresh-shell');
    });

    it('snapshot is stale-while-revalidate', async () => {
        const w = makeWorker();
        await w.fire('install');
        w.network.bodies.set('/teachers-snapshot.json', 'newer-snapshot');
        const first = await w.fireFetch('/teachers-snapshot.json');
        expect(await (await first).text()).toBe('body:/teachers-snapshot.json'); // cached copy now
        const second = await w.fireFetch('/teachers-snapshot.json');
        expect(await (await second).text()).toBe('newer-snapshot'); // refreshed in background
    });

    it('runtime-caches a hashed asset that was not precached, then serves it offline', async () => {
        const w = makeWorker();
        await w.fire('install');
        const online = await w.fireFetch('/assets/NewChunk-zzz999.js', { destination: 'script' });
        expect(await (await online).text()).toBe('body:/assets/NewChunk-zzz999.js');
        w.network.offline = true;
        const offline = await w.fireFetch('/assets/NewChunk-zzz999.js', { destination: 'script' });
        expect(await (await offline).text()).toBe('body:/assets/NewChunk-zzz999.js');
    });

    it('never intercepts API, admin/auth, non-GET, or cross-origin requests', async () => {
        const w = makeWorker();
        await w.fire('install');
        expect(await w.fireFetch('/api/teachers')).toBeUndefined();
        expect(await w.fireFetch('/api/admin/analytics')).toBeUndefined();
        expect(await w.fireFetch('/api/reviews', { method: 'POST' })).toBeUndefined();
        expect(await w.fireFetch('/api/auth/login', { method: 'POST' })).toBeUndefined();
        expect(await w.fireFetch('/admin')).toBeUndefined();
        expect(await w.fireFetch('/reset-password')).toBeUndefined();
        expect(await w.fireFetch('https://fonts.googleapis.com/css2?family=X', { destination: 'style' }))
            .toBeUndefined();
    });
});
