// @vitest-environment node
// Unit tests for the build-time snapshot refresher (scripts/build-snapshot.mjs).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { shouldRefresh, allowShrinkFrom, writeIfSane, refreshSnapshot, buildSnapshot, main, MIN_KEEP_RATIO } from './build-snapshot.mjs';

const rows = (n) => Array.from({ length: n }, (_, i) => [i + 1, `Teacher ${i + 1}`, 'SST', 0, '']);
const snap = (n, generatedAt = '2026-11-28T00:00:00.000Z') => ({ v: 1, generatedAt, stats: null, departments: [], teachers: rows(n) });
const quiet = { log: vi.fn(), warn: vi.fn() };

describe('build-snapshot script', () => {
    let dir;
    let out;
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'snap-test-'));
        out = join(dir, 'teachers-snapshot.json');
        quiet.log.mockClear();
        quiet.warn.mockClear();
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it('importing the script does not run it; running it directly does', () => {
        const cwd = fileURLToPath(new URL('..', import.meta.url));
        const env = { ...process.env, VERCEL: '', SNAPSHOT_REFRESH: '' };
        const imported = execFileSync(process.execPath, ['--input-type=module', '-e', "await import('./scripts/build-snapshot.mjs')"], { cwd, env, encoding: 'utf8' });
        expect(imported).toBe('');
        const direct = execFileSync(process.execPath, ['scripts/build-snapshot.mjs'], { cwd, env, encoding: 'utf8' });
        expect(direct).toMatch(/keeping the committed teachers-snapshot.json/);
    });

    it('refreshes only on Vercel, on --refresh or SNAPSHOT_REFRESH=1', () => {
        expect(shouldRefresh(['node', 's.mjs'], {})).toBe(false);
        expect(shouldRefresh(['node', 's.mjs', '--refresh'], {})).toBe(true);
        expect(shouldRefresh(['node', 's.mjs'], { VERCEL: '1' })).toBe(true);
        expect(shouldRefresh(['node', 's.mjs'], { SNAPSHOT_REFRESH: '1' })).toBe(true);
    });

    it('main() without a refresh request leaves the file alone', async () => {
        writeFileSync(out, JSON.stringify(snap(100)));
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        expect(await main(['node', 's.mjs'], {})).toEqual({ written: false, reason: 'not requested' });
        log.mockRestore();
    });

    it('refuses a snapshot that shrank below 80% of the committed one and keeps the old file', async () => {
        writeFileSync(out, JSON.stringify(snap(100, 'old')));
        const shrunk = Math.ceil(100 * MIN_KEEP_RATIO) - 1; // 79
        const result = await refreshSnapshot({ out, build: async () => snap(shrunk, 'new'), log: quiet });
        expect(result.written).toBe(false);
        expect(result.reason).toMatch(/below 80%/);
        const kept = JSON.parse(readFileSync(out, 'utf8'));
        expect(kept.generatedAt).toBe('old');
        expect(kept.teachers).toHaveLength(100);
        expect(existsSync(`${out}.tmp`)).toBe(false);
    });

    it('writes a snapshot at or above the threshold', async () => {
        writeFileSync(out, JSON.stringify(snap(100, 'old')));
        const result = await refreshSnapshot({ out, build: async () => snap(80, 'new'), log: quiet });
        expect(result).toEqual({ written: true, teachers: 80 });
        expect(JSON.parse(readFileSync(out, 'utf8')).generatedAt).toBe('new');
    });

    it('writes the first snapshot when none exists yet', () => {
        writeIfSane(snap(5), out);
        expect(JSON.parse(readFileSync(out, 'utf8')).teachers).toHaveLength(5);
    });

    it('a failing API keeps the existing file and does not throw', async () => {
        writeFileSync(out, JSON.stringify(snap(100, 'old')));
        const failingFetch = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }));
        const result = await refreshSnapshot({ out, build: () => buildSnapshot({ api: 'http://api.test', fetchImpl: failingFetch }), log: quiet });
        expect(result.written).toBe(false);
        expect(result.reason).toMatch(/503/);
        expect(JSON.parse(readFileSync(out, 'utf8')).generatedAt).toBe('old');
        expect(quiet.warn).toHaveBeenCalledWith(expect.stringMatching(/keeping the existing snapshot \(from old\)/));
    });

    it('buildSnapshot pages through the API and compacts photo URLs', async () => {
        const pages = {
            '/teachers?page=1&limit=200&sort=reviews': { teachers: [{ id: 1, name: 'A', department: 'SST', review_count: 2, image_url: 'https://admin.umt.edu.pk/Media/UserProfile/1.jpg' }], pagination: { total: 2, totalPages: 2 } },
            '/teachers?page=2&limit=200&sort=reviews': { teachers: [{ id: 2, name: 'B', department: 'HSM', review_count: 0, image_url: null }], pagination: { total: 2, totalPages: 2 } },
            '/departments': [{ department: 'SST', teacher_count: 1 }, { department: 'HSM', teacher_count: 1 }],
            '/stats': { teachers: 2, departments: 2, reviews: 2, reviewed_teachers: 1 },
        };
        const fetchImpl = vi.fn(async (url) => {
            const body = pages[url.replace('http://api.test', '')];
            return { ok: Boolean(body), status: body ? 200 : 404, json: async () => body };
        });
        const s = await buildSnapshot({ api: 'http://api.test', fetchImpl });
        expect(s.teachers).toEqual([[1, 'A', 'SST', 2, '1.jpg', null, 0, null, null], [2, 'B', 'HSM', 0, '', null, 0, null, null]]);
        expect(s.stats.teachers).toBe(2);
        expect(s.departments).toHaveLength(2);
    });
    it('a deliberate reset (--allow-shrink / SNAPSHOT_ALLOW_SHRINK=1) may shrink the list; default still refuses', async () => {
        expect(allowShrinkFrom(['node', 's.mjs'], {})).toBe(false);
        expect(allowShrinkFrom(['node', 's.mjs', '--allow-shrink'], {})).toBe(true);
        expect(allowShrinkFrom(['node', 's.mjs'], { SNAPSHOT_ALLOW_SHRINK: '1' })).toBe(true);
        writeFileSync(out, JSON.stringify(snap(100)));
        const refused = await refreshSnapshot({ out, build: async () => snap(50), log: quiet });
        expect(refused.written).toBe(false);
        expect(JSON.parse(readFileSync(out, 'utf8')).teachers).toHaveLength(100);
        const reset = await refreshSnapshot({ out, build: async () => snap(50), log: quiet, allowShrink: true });
        expect(reset.written).toBe(true);
        expect(JSON.parse(readFileSync(out, 'utf8')).teachers).toHaveLength(50);
        expect(quiet.warn).toHaveBeenCalledWith(expect.stringMatching(/shrink allowed on purpose: 100 -> 50/));
        // An empty answer is still refused even on a reset.
        const empty = await refreshSnapshot({ out, build: async () => { throw new Error('API returned no teachers'); }, log: quiet, allowShrink: true });
        expect(empty.written).toBe(false);
    });
});
