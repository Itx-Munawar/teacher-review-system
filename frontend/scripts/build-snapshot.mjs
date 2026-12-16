#!/usr/bin/env node
// Refreshes public/teachers-snapshot.json from the live public API.
//
// The snapshot lets the home page show the teacher list instantly while the
// Render backend wakes from sleep (see src/services/teacherSnapshot.ts). It
// holds only public data: teacher id, name, department, approved review count,
// photo file name and star-rating aggregates (avg quality/attendance/grading, count), plus the department list and the headline stats.
//
// Runs before every build, but only talks to the API on Vercel (VERCEL=1) or
// when asked to (`npm run snapshot`, i.e. `--refresh`); CI and local builds
// keep the committed file.
// Any failure (API asleep for too long, network error, odd response, a list
// that suddenly shrank) keeps the existing file and exits 0, so a snapshot
// problem can never fail a deploy.
//
// Snapshot reset (after a deliberate large removal of teachers, e.g. a DB
// cleanup that drops more than 20% of them): the shrink guard below would keep
// refusing the smaller list, so allow it once on purpose:
//   - locally: `npm run snapshot:reset` (= --refresh --allow-shrink), check the
//     new public/teachers-snapshot.json, commit it; or
//   - on Vercel: set SNAPSHOT_ALLOW_SHRINK=1 for one deploy, then remove it.
// The other checks (non-empty list, every page came back) still apply.

import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

export const DEFAULT_OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'teachers-snapshot.json');
const DEFAULT_API = (process.env.SNAPSHOT_API || 'https://teacher-review-system.onrender.com/api').replace(/\/$/, '');
const PHOTO_PREFIX = 'https://admin.umt.edu.pk/Media/UserProfile/';
const PAGE_SIZE = 200; // the API's maximum page size
const FIRST_TIMEOUT_MS = 90_000; // first call may have to wake the free-tier instance
const NEXT_TIMEOUT_MS = 20_000;
// A new snapshot with fewer than this share of the committed one's teachers
// is treated as a bad answer (half-empty DB, API error page) and not written.
export const MIN_KEEP_RATIO = 0.8;

export const allowShrinkFrom = (argv = process.argv, env = process.env) =>
    env.SNAPSHOT_ALLOW_SHRINK === '1' || argv.includes('--allow-shrink');

export const shouldRefresh = (argv = process.argv, env = process.env) =>
    env.VERCEL === '1' || env.SNAPSHOT_REFRESH === '1' || argv.includes('--refresh');

const makeGetJson = (api, fetchImpl) => async (path, timeoutMs) => {
    const res = await fetchImpl(`${api}${path}`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': 'teacher-review-snapshot-build' },
    });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res.json();
};

const compactPhoto = (url) => {
    if (!url || typeof url !== 'string') return '';
    return url.startsWith(PHOTO_PREFIX) ? url.slice(PHOTO_PREFIX.length) : url;
};

export const buildSnapshot = async ({ api = DEFAULT_API, fetchImpl = fetch } = {}) => {
    const getJson = makeGetJson(api, fetchImpl);
    const first = await getJson(`/teachers?page=1&limit=${PAGE_SIZE}&sort=reviews`, FIRST_TIMEOUT_MS);
    const totalPages = Number(first?.pagination?.totalPages) || 1;
    const pages = [first];
    for (let p = 2; p <= Math.min(totalPages, 50); p += 1) {
        pages.push(await getJson(`/teachers?page=${p}&limit=${PAGE_SIZE}&sort=reviews`, NEXT_TIMEOUT_MS));
    }
    const [departments, stats] = await Promise.all([
        getJson('/departments', NEXT_TIMEOUT_MS),
        getJson('/stats', NEXT_TIMEOUT_MS).catch(() => null),
    ]);

    const seen = new Set();
    const teachers = [];
    for (const page of pages) {
        for (const t of page.teachers || []) {
            if (typeof t.id !== 'number' || seen.has(t.id)) continue;
            seen.add(t.id);
            // Tuple: [id, name, department, review_count, photo, avg_quality,
            // rating_count, avg_attendance, avg_grading] -
            // star fields appended so older
            // parsers reading the first five entries keep working.
            teachers.push([t.id, String(t.name || ''), String(t.department || ''), Number(t.review_count) || 0, compactPhoto(t.image_url),
                typeof t.avg_quality === 'number' ? t.avg_quality : null,
                Number(t.rating_count) || 0,
                typeof t.avg_attendance === 'number' ? t.avg_attendance : null,
                typeof t.avg_grading === 'number' ? t.avg_grading : null]);
        }
    }
    if (teachers.length === 0) throw new Error('API returned no teachers');
    // Paging consistency: every page the API said it had came back.
    const expected = Number(first?.pagination?.total) || teachers.length;
    if (teachers.length < expected * 0.9) throw new Error(`only ${teachers.length} of ${expected} teachers came back`);
    if (!Array.isArray(departments)) throw new Error('departments response is not a list');

    return {
        v: 1,
        generatedAt: new Date().toISOString(),
        stats: stats && typeof stats.teachers === 'number'
            ? { teachers: stats.teachers, departments: stats.departments, reviews: stats.reviews, reviewed_teachers: stats.reviewed_teachers }
            : null,
        departments: departments.map((d) => ({ department: String(d.department), teacher_count: Number(d.teacher_count) || 0 })),
        teachers,
    };
};

/** The committed snapshot at `out`, or null if missing/unreadable. */
export const readExisting = (out = DEFAULT_OUT) => {
    try {
        const s = JSON.parse(readFileSync(out, 'utf8'));
        return s && Array.isArray(s.teachers) ? s : null;
    } catch {
        return null;
    }
};

/**
 * Write `snapshot` to `out` unless it lost too many teachers compared with
 * the file already there (independent of the API's own totals, which a bad
 * deploy could report consistently wrong). Throws instead of writing.
 */
export const writeIfSane = (snapshot, out = DEFAULT_OUT, { allowShrink = false } = {}) => {
    const previous = readExisting(out);
    const previousCount = previous ? previous.teachers.length : 0;
    if (!allowShrink && previousCount > 0 && snapshot.teachers.length < previousCount * MIN_KEEP_RATIO) {
        throw new Error(`new snapshot has ${snapshot.teachers.length} teachers, the committed one ${previousCount} (below ${MIN_KEEP_RATIO * 100}%)`);
    }
    const json = JSON.stringify(snapshot);
    const tmp = `${out}.tmp`;
    try {
        writeFileSync(tmp, json);
        renameSync(tmp, out);
    } catch (err) {
        try { unlinkSync(tmp); } catch { /* nothing to clean up */ }
        throw err;
    }
    return { bytes: json.length, previousCount };
};

/** Build and write; never throws. Returns { written, reason?, teachers? }. */
export const refreshSnapshot = async ({ out = DEFAULT_OUT, build = () => buildSnapshot(), log = console, allowShrink = false } = {}) => {
    try {
        const started = Date.now();
        const snapshot = await build();
        const result = writeIfSane(snapshot, out, { allowShrink });
        if (allowShrink && result.previousCount > 0 && snapshot.teachers.length < result.previousCount * MIN_KEEP_RATIO) {
            log.warn(`[snapshot] shrink allowed on purpose: ${result.previousCount} -> ${snapshot.teachers.length} teachers`);
        }
        log.log(`[snapshot] wrote ${snapshot.teachers.length} teachers, ${snapshot.departments.length} departments (${(result.bytes / 1024).toFixed(1)} KB) in ${((Date.now() - started) / 1000).toFixed(1)}s`);
        return { written: true, teachers: snapshot.teachers.length };
    } catch (err) {
        const existing = readExisting(out);
        const age = existing ? `from ${existing.generatedAt}` : 'none on disk';
        log.warn(`[snapshot] refresh failed (${err.message}); keeping the existing snapshot (${age})`);
        return { written: false, reason: err.message };
    }
};

export const main = async (argv = process.argv, env = process.env) => {
    if (!shouldRefresh(argv, env)) {
        console.log('[snapshot] keeping the committed teachers-snapshot.json (run `npm run snapshot` to refresh)');
        return { written: false, reason: 'not requested' };
    }
    return refreshSnapshot({ allowShrink: allowShrinkFrom(argv, env) });
};

// Run only when executed directly (`node scripts/build-snapshot.mjs`), not
// when imported by the tests.
const invokedDirectly = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main();
