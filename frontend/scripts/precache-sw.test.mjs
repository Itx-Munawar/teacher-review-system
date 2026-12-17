// @vitest-environment node
// Unit tests for the build-time service-worker precache injection
// (scripts/precache-sw.mjs). The bug this guards: the worker precached only
// the shell, so an offline repeat visit after one online visit was blank
// because the hashed JS/CSS index.html points at were never cached.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    collectPrecacheUrls,
    precacheVersion,
    renderServiceWorker,
    injectPrecache,
    VERSION_PLACEHOLDER,
    ASSETS_PLACEHOLDER,
} from './precache-sw.mjs';

const template = `const BUILD_VERSION = ${VERSION_PLACEHOLDER};\nconst BUILD_ASSETS = ${ASSETS_PLACEHOLDER};\n`;

describe('collectPrecacheUrls', () => {
    it('keeps JS/CSS chunks (incl. lazy routes), drops source maps, sorts', () => {
        expect(collectPrecacheUrls([
            'index-abc123.js', 'index-abc123.js.map', 'vendor-def456.js',
            'index-xyz789.css', 'AdminPanel-ghi012.js', 'logo.png',
        ])).toEqual([
            '/assets/AdminPanel-ghi012.js',
            '/assets/index-abc123.js',
            '/assets/index-xyz789.css',
            '/assets/vendor-def456.js',
        ]);
    });

    it('returns an empty list when there are no JS/CSS assets', () => {
        expect(collectPrecacheUrls(['only.js.map'])).toEqual([]);
    });
});

describe('precacheVersion', () => {
    it('is stable for the same list and changes when an asset hash changes', () => {
        const urls = ['/assets/index-abc.js', '/assets/index-def.css'];
        expect(precacheVersion(urls)).toBe(precacheVersion([...urls]));
        expect(precacheVersion(urls)).not.toBe(precacheVersion(['/assets/index-zzz.js', '/assets/index-def.css']));
        expect(precacheVersion(urls)).toMatch(/^[0-9a-f]{12}$/);
    });
});

describe('renderServiceWorker', () => {
    it('stamps version and asset list, leaving no placeholders', () => {
        const urls = ['/assets/index-abc.js'];
        const out = renderServiceWorker(template, urls);
        expect(out).toContain(`const BUILD_VERSION = '${precacheVersion(urls)}';`);
        expect(out).toContain('const BUILD_ASSETS = ["/assets/index-abc.js"];');
        expect(out).not.toContain('__PRECACHE');
    });

    it('throws instead of shipping a shell-only worker', () => {
        expect(() => renderServiceWorker('const x = 1;', ['/assets/a.js'])).toThrow(/placeholders not found/);
        expect(() => renderServiceWorker(template, [])).toThrow(/no hashed JS\/CSS/);
    });

    it('the real public/sw.js carries both placeholders', () => {
        const sw = readFileSync(fileURLToPath(new URL('../public/sw.js', import.meta.url)), 'utf8');
        expect(sw).toContain(VERSION_PLACEHOLDER);
        expect(sw).toContain(ASSETS_PLACEHOLDER);
    });
});

describe('injectPrecache', () => {
    let dir;
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'precache-test-'));
        mkdirSync(join(dir, 'assets'));
        writeFileSync(join(dir, 'sw.js'), template);
        writeFileSync(join(dir, 'assets', 'index-abc.js'), 'js');
        writeFileSync(join(dir, 'assets', 'index-abc.js.map'), '{}');
        writeFileSync(join(dir, 'assets', 'index-def.css'), 'css');
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it('rewrites build/sw.js with the hashed assets found on disk', () => {
        writeFileSync(join(dir, 'index.html'),
            '<script type="module" src="/assets/index-abc.js"></script><link href="/assets/index-def.css">');
        const { urls, version } = injectPrecache(dir);
        expect(urls).toEqual(['/assets/index-abc.js', '/assets/index-def.css']);
        const sw = readFileSync(join(dir, 'sw.js'), 'utf8');
        expect(sw).toContain(JSON.stringify(urls));
        expect(sw).toContain(`'${version}'`);
    });

    it('fails the build if index.html references an asset not being precached', () => {
        writeFileSync(join(dir, 'index.html'), '<script src="/assets/missing-zzz.js"></script>');
        expect(() => injectPrecache(dir)).toThrow(/missing from precache list/);
    });

    it('fails the build if sw.js or assets are absent', () => {
        rmSync(join(dir, 'sw.js'));
        expect(() => injectPrecache(dir)).toThrow(/service worker not found/);
    });
});
