import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    readSavedPage, savePage, decodeSnapshot, pageFromSnapshot, searchSnapshot,
    searchWithSnapshotFallback, loadSnapshot, resetSnapshotForTests, readSavedStats, saveStats,
    purgeSaved, MAX_SAVED_AGE_MS, MAX_EXTRA_SAVED_PAGES, type TeacherPage,
} from './teacherSnapshot';

const raw = {
    v: 1,
    generatedAt: '2026-11-28T00:00:00.000Z',
    stats: { teachers: 4, departments: 2, reviews: 9, reviewed_teachers: 3 },
    departments: [{ department: 'SST', teacher_count: 3 }, { department: 'HSM', teacher_count: 1 }],
    teachers: [
        [1, 'Waqar Ashiq', 'SST', 5, '111.jpg'],
        [2, 'Ali Harris', 'SST', 2, ''],
        [3, 'Zahoor Ahmad Khan', 'HSM', 5, 'https://example.org/z.png'],
        [4, 'Amna Ali', 'SST', 0, '/photos/4.webp'],
    ],
};

const page = (names: string[]): TeacherPage => ({
    teachers: names.map((name, i) => ({ id: i + 1, name, department: 'SST', review_count: i })),
    pagination: { page: 1, limit: 20, total: names.length, totalPages: 1 },
});

describe('teacherSnapshot: last-seen copy', () => {
    beforeEach(() => localStorage.clear());

    it('round-trips a page per sort and department', () => {
        savePage('reviews', '', page(['A', 'B']));
        savePage('name', 'SST', page(['C']));
        expect(readSavedPage('reviews', '')?.teachers.map((t) => t.name)).toEqual(['A', 'B']);
        expect(readSavedPage('name', 'SST')?.teachers.map((t) => t.name)).toEqual(['C']);
        expect(readSavedPage('newest', '')).toBeNull();
    });

    it('ignores copies older than the maximum age', () => {
        const now = Date.now();
        savePage('reviews', '', page(['Old']), now - MAX_SAVED_AGE_MS - 1000);
        expect(readSavedPage('reviews', '', now)).toBeNull();
        savePage('reviews', '', page(['Fresh']), now - 1000);
        expect(readSavedPage('reviews', '', now)?.teachers[0].name).toBe('Fresh');
    });

    it('treats corrupt or wrongly shaped entries as missing', () => {
        localStorage.setItem('trs-snap-v1:teachers:reviews:', '{not json');
        expect(readSavedPage('reviews', '')).toBeNull();
        localStorage.setItem('trs-snap-v1:teachers:reviews:', JSON.stringify({ savedAt: Date.now(), data: { teachers: 'x' } }));
        expect(readSavedPage('reviews', '')).toBeNull();
    });

    it('keeps saved copies for a week, not a month', () => {
        expect(MAX_SAVED_AGE_MS).toBe(7 * 24 * 60 * 60 * 1000);
    });

    it('returns when the copy was saved, for the "as of" note', () => {
        savePage('reviews', '', page(['A']), 1_700_000_000_000);
        expect(readSavedPage('reviews', '', 1_700_000_000_000 + 1000)?.savedAt).toBe(1_700_000_000_000);
    });

    it('drops malformed rows instead of letting one break the list', () => {
        localStorage.setItem('trs-snap-v1:teachers:reviews:', JSON.stringify({
            savedAt: Date.now(),
            data: {
                teachers: [
                    { id: 1, name: 'Good One', department: 'SST', review_count: 2 },
                    null,
                    { id: '2', name: 'String id' },
                    { id: 3, name: 42 },
                    { id: 4, name: '   ' },
                    { id: 5, name: 'No department', department: { x: 1 }, review_count: 'many', image_url: 7 },
                ],
                pagination: { page: 1, limit: 20, total: 6, totalPages: 1 },
            },
        }));
        const saved = readSavedPage('reviews', '')!;
        expect(saved.teachers.map((t) => t.id)).toEqual([1, 5]);
        expect(saved.teachers[1]).toEqual({ id: 5, name: 'No department', department: '', review_count: 0 });
        localStorage.setItem('trs-snap-v1:teachers:name:', JSON.stringify({ savedAt: Date.now(), data: { teachers: [null, { id: 'x' }], pagination: { total: 2 } } }));
        expect(readSavedPage('name', '')).toBeNull();
    });

    it('keeps the default view plus the 10 most recently saved others', () => {
        const t0 = Date.now() - 60_000;
        savePage('reviews', '', page(['Default']), t0);
        for (let i = 0; i < MAX_EXTRA_SAVED_PAGES + 3; i += 1) savePage('name', `Dept ${i}`, page([`D${i}`]), t0 + 1000 * (i + 1));
        const keys = Object.keys(localStorage).filter((k) => k.startsWith('trs-snap-v1:teachers:'));
        expect(keys).toHaveLength(MAX_EXTRA_SAVED_PAGES + 1);
        expect(readSavedPage('reviews', '')?.teachers[0].name).toBe('Default');
        expect(readSavedPage('name', 'Dept 0')).toBeNull(); // oldest ones went first
        expect(readSavedPage('name', 'Dept 2')).toBeNull();
        expect(readSavedPage('name', 'Dept 3')?.teachers[0].name).toBe('D3');
    });

    it('purges expired and corrupt entries at startup, leaving other keys alone', () => {
        const now = Date.now();
        savePage('reviews', '', page(['Fresh']), now - 1000);
        savePage('name', 'SST', page(['Old']), now - MAX_SAVED_AGE_MS - 1000);
        localStorage.setItem('trs-snap-v1:teachers:name:HSM', '{broken');
        localStorage.setItem('trs-visit-at', '123');
        purgeSaved(now);
        expect(Object.keys(localStorage).sort()).toEqual(['trs-snap-v1:teachers:reviews:', 'trs-visit-at']);
    });

    it('on a full storage quota frees other saved pages, retries once, and never throws', () => {
        savePage('name', 'Other', page(['Other']));
        const real = Storage.prototype.setItem;
        let calls = 0;
        const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
            calls += 1;
            if (calls === 1) throw new DOMException('full', 'QuotaExceededError');
            return real.call(this, k, v);
        });
        expect(() => savePage('reviews', '', page(['After quota']))).not.toThrow();
        expect(readSavedPage('reviews', '')?.teachers[0].name).toBe('After quota');
        expect(readSavedPage('name', 'Other')).toBeNull();
        spy.mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
        expect(() => savePage('reviews', '', page(['Never']))).not.toThrow();
        spy.mockRestore();
    });

    it('on a full quota while replacing the default view, drops its old copy before retrying', () => {
        savePage('reviews', '', page(['Old default with a big payload']));
        const real = Storage.prototype.setItem;
        const key = 'trs-snap-v1:teachers:reviews:';
        // Storage is "full" for as long as the old default copy is still there.
        const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
            if (k === key && localStorage.getItem(key) !== null) throw new DOMException('full', 'QuotaExceededError');
            return real.call(this, k, v);
        });
        expect(() => savePage('reviews', '', page(['New default']))).not.toThrow();
        spy.mockRestore();
        expect(readSavedPage('reviews', '')?.teachers[0].name).toBe('New default');
    });

    it('keeps stats only when they look valid', () => {
        saveStats({ teachers: 966, departments: 27, reviews: 419, reviewed_teachers: 205 });
        expect(readSavedStats()?.teachers).toBe(966);
        localStorage.setItem('trs-snap-v1:stats', JSON.stringify({ savedAt: Date.now(), data: { nope: 1 } }));
        expect(readSavedStats()).toBeNull();
    });
});

describe('teacherSnapshot: build snapshot', () => {
    it('decodes compact rows and photo paths', () => {
        const snap = decodeSnapshot(raw)!;
        expect(snap.teachers).toHaveLength(4);
        expect(snap.teachers[0]).toEqual({ id: 1, name: 'Waqar Ashiq', department: 'SST', review_count: 5, image_url: 'https://admin.umt.edu.pk/Media/UserProfile/111.jpg' });
        expect(snap.teachers[1].image_url).toBeUndefined();
        expect(snap.teachers[2].image_url).toBe('https://example.org/z.png');
        expect(snap.teachers[3].image_url).toBe('/photos/4.webp');
        expect(snap.stats?.reviews).toBe(9);
    });

    it('rejects unknown versions and empty lists', () => {
        expect(decodeSnapshot({ ...raw, v: 2 })).toBeNull();
        expect(decodeSnapshot({ ...raw, teachers: [] })).toBeNull();
        expect(decodeSnapshot(null)).toBeNull();
    });

    it('orders and filters pages like the API', () => {
        const snap = decodeSnapshot(raw)!;
        // reviews: count desc, then name
        expect(pageFromSnapshot(snap, 'reviews', '').teachers.map((t) => t.id)).toEqual([1, 3, 2, 4]);
        expect(pageFromSnapshot(snap, 'name', '').teachers.map((t) => t.name)).toEqual(['Ali Harris', 'Amna Ali', 'Waqar Ashiq', 'Zahoor Ahmad Khan']);
        expect(pageFromSnapshot(snap, 'newest', '').teachers.map((t) => t.id)).toEqual([4, 3, 2, 1]);
        const sst = pageFromSnapshot(snap, 'reviews', 'SST', 1, 2);
        expect(sst.teachers.map((t) => t.id)).toEqual([1, 2]);
        expect(sst.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    });

    it('also matches departments (after name matches), like the live search', () => {
        const snap = decodeSnapshot(raw)!;
        expect(searchSnapshot(snap, 'hsm').map((t) => t.id)).toEqual([3]);
        const both = decodeSnapshot({ ...raw, teachers: [...raw.teachers, [5, 'Hsm Named', 'SST', 0, '']] })!;
        expect(searchSnapshot(both, 'hsm').map((t) => t.id)).toEqual([5, 3]);
    });

    it('pages from the snapshot carry its generation time', () => {
        const snap = decodeSnapshot(raw)!;
        expect(pageFromSnapshot(snap, 'reviews', '').savedAt).toBe(Date.parse('2026-11-28T00:00:00.000Z'));
    });

    it('searches names by word prefixes, best matches first', () => {
        const snap = decodeSnapshot(raw)!;
        expect(searchSnapshot(snap, 'ali').map((t) => t.name)).toEqual(['Ali Harris', 'Amna Ali']);
        expect(searchSnapshot(snap, 'zah kh').map((t) => t.id)).toEqual([3]);
        expect(searchSnapshot(snap, '  WAQAR ')).toHaveLength(1);
        expect(searchSnapshot(snap, 'nobody')).toEqual([]);
        expect(searchSnapshot(snap, '')).toEqual([]);
    });
});

describe('teacherSnapshot: fetching and search fallback', () => {
    beforeEach(() => {
        resetSnapshotForTests();
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => raw })));
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
        resetSnapshotForTests();
    });

    it('fetches the snapshot once per page load', async () => {
        const [a, b] = await Promise.all([loadSnapshot(), loadSnapshot()]);
        expect(a).toBe(b);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('returns null when the snapshot file is missing', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
        expect(await loadSnapshot()).toBeNull();
    });

    it('does not show snapshot matches when live search answers quickly', async () => {
        vi.useFakeTimers();
        const onProvisional = vi.fn();
        const res = await searchWithSnapshotFallback(Promise.resolve({ data: ['live'] }), 'ali', 5, onProvisional, 50);
        expect(res).toEqual({ data: ['live'] });
        await vi.advanceTimersByTimeAsync(1000);
        expect(onProvisional).not.toHaveBeenCalled();
    });

    it('shows snapshot matches while a slow live search is still running', async () => {
        vi.useFakeTimers();
        let resolveLive!: (v: { data: string[] }) => void;
        const live = new Promise<{ data: string[] }>((r) => { resolveLive = r; });
        const onProvisional = vi.fn();
        const pending = searchWithSnapshotFallback(live, 'ali', 5, onProvisional, 700);
        await vi.advanceTimersByTimeAsync(699);
        expect(onProvisional).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(onProvisional).toHaveBeenCalledTimes(1);
        expect(onProvisional.mock.calls[0][0].map((t: { name: string }) => t.name)).toEqual(['Ali Harris', 'Amna Ali']);
        resolveLive({ data: ['live'] });
        await expect(pending).resolves.toEqual({ data: ['live'] });
    });

    it('passes a live search failure through to the caller', async () => {
        await expect(searchWithSnapshotFallback(Promise.reject(new Error('down')), 'ali', 5, () => {}, 10)).rejects.toThrow('down');
    });
});
