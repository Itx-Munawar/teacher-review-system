// Build-time precache injection for the service worker.
//
// public/sw.js is copied verbatim to build/sw.js by Vite, so it cannot know
// the hashed asset filenames (/assets/index-<hash>.js) that the same build
// just produced. The Vite plugin in vite.config.ts calls injectPrecache()
// after the bundle is written: it lists build/assets/*.js|css, stamps a
// content version, and rewrites the two placeholders in build/sw.js.
//
// Without this the worker only precached the shell; hashed JS/CSS reached
// the cache only if a later online visit happened under the worker's
// control, so going offline after the first visit showed a blank page.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const VERSION_PLACEHOLDER = "/*__PRECACHE_VERSION__*/'dev'";
export const ASSETS_PLACEHOLDER = '/*__PRECACHE_ASSETS__*/[]';

/**
 * Hashed build assets worth precaching, as root-relative URLs, sorted for a
 * stable version hash. Source maps are excluded (large, useless offline);
 * every JS chunk is included, lazy routes too, so any page works offline
 * after a single visit (~20 files, well under 1 MB total today).
 */
export function collectPrecacheUrls(fileNames) {
    return fileNames
        .filter((name) => /\.(?:js|css)$/.test(name))
        .sort()
        .map((name) => `/assets/${name}`);
}

/** Short content version for the precache cache name. */
export function precacheVersion(urls) {
    return createHash('sha256').update(urls.join('\n')).digest('hex').slice(0, 12);
}

/**
 * Replace the placeholders in the service-worker template. Throws if either
 * is missing: shipping a worker without the asset list is exactly the blank-
 * offline-page bug, so the build must fail loudly instead.
 */
export function renderServiceWorker(template, urls) {
    if (!template.includes(VERSION_PLACEHOLDER) || !template.includes(ASSETS_PLACEHOLDER)) {
        throw new Error('sw.js precache placeholders not found; refusing to ship a shell-only service worker');
    }
    if (urls.length === 0) {
        throw new Error('no hashed JS/CSS assets found to precache; refusing to ship a shell-only service worker');
    }
    return template
        .replace(VERSION_PLACEHOLDER, `'${precacheVersion(urls)}'`)
        .replace(ASSETS_PLACEHOLDER, JSON.stringify(urls));
}

/**
 * Inject the precache list into <buildDir>/sw.js in place.
 * Also cross-checks build/index.html: every /assets/* file the shell
 * references must be in the precache list.
 * Returns { urls, version }.
 */
export function injectPrecache(buildDir) {
    const assetsDir = join(buildDir, 'assets');
    const swPath = join(buildDir, 'sw.js');
    if (!existsSync(swPath)) throw new Error(`service worker not found at ${swPath}`);
    if (!existsSync(assetsDir)) throw new Error(`build assets not found at ${assetsDir}`);

    const urls = collectPrecacheUrls(readdirSync(assetsDir));

    const indexPath = join(buildDir, 'index.html');
    if (existsSync(indexPath)) {
        const referenced = [...readFileSync(indexPath, 'utf8').matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
            .map((m) => m[1]);
        const missing = referenced.filter((url) => !urls.includes(url));
        if (missing.length) {
            throw new Error(`index.html references assets missing from precache list: ${missing.join(', ')}`);
        }
    }

    writeFileSync(swPath, renderServiceWorker(readFileSync(swPath, 'utf8'), urls));
    return { urls, version: precacheVersion(urls) };
}
