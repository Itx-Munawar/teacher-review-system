// Instant first paint for the teacher list while the API wakes up.
//
// The backend runs on Render's free tier, which sleeps after ~15 minutes
// without traffic; the first request after that can take 30-60 seconds. Two
// layers let the home page show real teachers immediately anyway:
//
// 1. Last-seen copy (localStorage): every successful first-page response is
//    saved per sort/department, so a returning visitor sees the list they saw
//    last time straight away.
// 2. Build snapshot (/teachers-snapshot.json): a compact copy of every
//    teacher, the departments and the headline stats, generated when the
//    site is deployed. First-time visitors get the list from it, and search
//    can match against it while the live search is still waiting.
//
// Both are provisional only: the live API is always requested, and its answer
// replaces the saved copy as soon as it arrives. Nothing here is ever shown
// as final data on its own.

import type { Teacher } from '../types';

export interface TeacherPage {
    teachers: Teacher[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
    /** When this copy was saved (ms since epoch); only set on saved/snapshot pages. */
    savedAt?: number;
}

export interface Department { department: string; teacher_count: number }
export interface SnapshotStats { teachers: number; departments: number; reviews: number; reviewed_teachers: number }

export interface TeacherSnapshot {
    generatedAt: string;
    stats: SnapshotStats | null;
    departments: Department[];
    teachers: Teacher[];
}

const STORE_PREFIX = 'trs-snap-v1:';
// Saved copies older than this are ignored: after a week the counts and the
// list order are likely to be misleading even as a placeholder.
export const MAX_SAVED_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Saved teacher pages kept besides the default view (most reviews, all
// departments): the most recently saved ones win, older ones are removed.
export const MAX_EXTRA_SAVED_PAGES = 10;
// Most teacher photos share this prefix; the snapshot stores only the rest.
const PHOTO_PREFIX = 'https://admin.umt.edu.pk/Media/UserProfile/';
export const SNAPSHOT_URL = '/teachers-snapshot.json';

// ========== LAST-SEEN COPY (localStorage) ==========

interface Saved<T> { savedAt: number; data: T }

const readEntry = <T>(key: string, now = Date.now()): Saved<T> | null => {
    try {
        const raw = localStorage.getItem(STORE_PREFIX + key);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Saved<T>;
        if (!parsed || typeof parsed.savedAt !== 'number' || parsed.data == null) return null;
        if (now - parsed.savedAt > MAX_SAVED_AGE_MS) return null;
        return parsed;
    } catch {
        return null; // storage blocked or corrupt entry: behave as if empty
    }
};

const readSaved = <T>(key: string, now = Date.now()): T | null => readEntry<T>(key, now)?.data ?? null;

const PAGE_KEY_PREFIX = 'teachers:';
const pageKey = (sort: string, department: string) => `${PAGE_KEY_PREFIX}${sort}:${department}`;
// The home page's first view; always kept so the common case stays instant.
const DEFAULT_PAGE_KEY = pageKey('reviews', '');

/** Every key this module owns in localStorage (without the prefix). */
const ownKeys = (): string[] => {
    const keys: string[] = [];
    try {
        for (let i = 0; i < localStorage.length; i += 1) {
            const k = localStorage.key(i);
            if (k && k.startsWith(STORE_PREFIX)) keys.push(k.slice(STORE_PREFIX.length));
        }
    } catch { /* storage blocked */ }
    return keys;
};

const removeKey = (key: string) => {
    try { localStorage.removeItem(STORE_PREFIX + key); } catch { /* storage blocked */ }
};

const savedAtOf = (key: string): number => {
    try {
        const parsed = JSON.parse(localStorage.getItem(STORE_PREFIX + key) || 'null') as Saved<unknown> | null;
        return parsed && typeof parsed.savedAt === 'number' ? parsed.savedAt : 0;
    } catch {
        return 0;
    }
};

/**
 * Keep saved teacher pages bounded: the default view plus the
 * MAX_EXTRA_SAVED_PAGES most recently saved others. `keepAtMost` lets the
 * quota fallback shrink further.
 */
const prunePages = (keepAtMost = MAX_EXTRA_SAVED_PAGES) => {
    const others = ownKeys()
        .filter((k) => k.startsWith(PAGE_KEY_PREFIX) && k !== DEFAULT_PAGE_KEY)
        .map((k) => ({ k, at: savedAtOf(k) }))
        .sort((a, b) => b.at - a.at);
    for (const { k } of others.slice(keepAtMost)) removeKey(k);
};

/** Startup cleanup: drop expired, corrupt and surplus saved copies. */
export const purgeSaved = (now = Date.now()) => {
    for (const k of ownKeys()) {
        const at = savedAtOf(k);
        if (!at || now - at > MAX_SAVED_AGE_MS) removeKey(k);
    }
    prunePages();
};

const writeSaved = <T>(key: string, data: T, now = Date.now()) => {
    const value = JSON.stringify({ savedAt: now, data });
    try {
        localStorage.setItem(STORE_PREFIX + key, value);
    } catch {
        // Quota full: free the other saved pages, and the old copy of this
        // same key (it is being replaced anyway; matters for the default
        // view, which prunePages always keeps), then try once more. If that
        // fails too (or storage is blocked), the live list still works; it
        // just won't be instant next time.
        try {
            prunePages(0);
            removeKey(key);
            localStorage.setItem(STORE_PREFIX + key, value);
        } catch { /* give up quietly */ }
    }
};

/** A saved teacher row, or null if it is not safe to render. */
const cleanTeacher = (v: unknown): Teacher | null => {
    const t = v as Teacher;
    if (!t || typeof t !== 'object' || typeof t.id !== 'number' || !Number.isFinite(t.id)) return null;
    if (typeof t.name !== 'string' || !t.name.trim()) return null;
    const out: Teacher = {
        ...t,
        department: typeof t.department === 'string' ? t.department : '',
        review_count: Number(t.review_count) || 0,
    };
    if (out.image_url != null && typeof out.image_url !== 'string') delete out.image_url;
    return out;
};

const isTeacherPage = (v: unknown): v is TeacherPage => {
    const p = v as TeacherPage;
    return Boolean(p && Array.isArray(p.teachers) && p.pagination && typeof p.pagination.total === 'number');
};

export const readSavedPage = (sort: string, department: string, now = Date.now()): TeacherPage | null => {
    const entry = readEntry<TeacherPage>(pageKey(sort, department), now);
    const page = entry?.data;
    if (!entry || !isTeacherPage(page)) return null;
    // One malformed row must not break the whole list: drop bad rows.
    const teachers = page.teachers.map(cleanTeacher).filter((t): t is Teacher => t !== null);
    if (teachers.length === 0) return null;
    const total = Number(page.pagination.total) || teachers.length;
    const totalPages = Number(page.pagination.totalPages) || 1;
    return {
        teachers,
        pagination: { page: 1, limit: Number(page.pagination.limit) || 20, total, totalPages },
        savedAt: entry.savedAt,
    };
};

export const savePage = (sort: string, department: string, page: TeacherPage, now = Date.now()) => {
    if (!isTeacherPage(page)) return;
    writeSaved(pageKey(sort, department), { teachers: page.teachers, pagination: page.pagination }, now);
    prunePages();
};

export const readSavedDepartments = (): Department[] | null => {
    const d = readSaved<Department[]>('departments');
    return Array.isArray(d) && d.length > 0 ? d : null;
};
export const saveDepartments = (departments: Department[]) => {
    if (Array.isArray(departments) && departments.length > 0) writeSaved('departments', departments);
};

export const readSavedStats = (): SnapshotStats | null => {
    const s = readSaved<SnapshotStats>('stats');
    return s && typeof s.teachers === 'number' ? s : null;
};
export const saveStats = (stats: SnapshotStats) => {
    if (stats && typeof stats.teachers === 'number') writeSaved('stats', stats);
};

// ========== BUILD SNAPSHOT (/teachers-snapshot.json) ==========

// Compact row: [id, name, department, review_count, photo, avg_quality?,
// rating_count?, avg_attendance?, avg_grading?]. A photo starting with "/" or "http" is a
// full URL; anything else is a file name under PHOTO_PREFIX; an empty string
// means no photo. Star fields were appended later; older snapshots lack them.
type CompactRow = [number, string, string, number, string, (number | null)?, number?, (number | null)?, (number | null)?];

interface CompactSnapshot {
    v: 1;
    generatedAt: string;
    stats: SnapshotStats | null;
    departments: Department[];
    teachers: CompactRow[];
}

export const decodeSnapshot = (raw: unknown): TeacherSnapshot | null => {
    const s = raw as CompactSnapshot;
    if (!s || s.v !== 1 || !Array.isArray(s.teachers) || s.teachers.length === 0) return null;
    const teachers: Teacher[] = [];
    for (const row of s.teachers) {
        if (!Array.isArray(row) || typeof row[0] !== 'number' || typeof row[1] !== 'string') continue;
        const [id, name, department, reviewCount, photo, avgQuality, ratingCount, avgAttendance, avgGrading] = row;
        const t: Teacher = { id, name, department: department || '', review_count: Number(reviewCount) || 0 };
        if (typeof avgQuality === 'number') t.avg_quality = avgQuality;
        if (typeof avgAttendance === 'number') t.avg_attendance = avgAttendance;
        if (typeof avgGrading === 'number') t.avg_grading = avgGrading;
        if (Number(ratingCount) > 0) t.rating_count = Number(ratingCount);
        if (photo) t.image_url = /^(https?:)?\//.test(photo) ? photo : PHOTO_PREFIX + photo;
        teachers.push(t);
    }
    return {
        generatedAt: String(s.generatedAt || ''),
        stats: s.stats && typeof s.stats.teachers === 'number' ? s.stats : null,
        departments: Array.isArray(s.departments) ? s.departments : [],
        teachers,
    };
};

let snapshotRequest: Promise<TeacherSnapshot | null> | null = null;

/** Fetch the build snapshot once per page load (null if missing or invalid). */
export const loadSnapshot = (): Promise<TeacherSnapshot | null> => {
    if (!snapshotRequest) {
        snapshotRequest = fetch(SNAPSHOT_URL, { credentials: 'omit' })
            .then((res) => (res.ok ? res.json() : null))
            .then(decodeSnapshot)
            .catch(() => null);
    }
    return snapshotRequest;
};

/** Test hook: forget the cached snapshot request. */
export const resetSnapshotForTests = () => { snapshotRequest = null; };

const byName = (a: Teacher, b: Teacher) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id - b.id;

/** One page of the list from the snapshot, ordered like GET /api/teachers. */
export const pageFromSnapshot = (
    snap: TeacherSnapshot, sort: string, department: string, page = 1, limit = 20,
): TeacherPage => {
    let rows = department ? snap.teachers.filter((t) => t.department === department) : snap.teachers.slice();
    if (sort === 'reviews') rows.sort((a, b) => b.review_count - a.review_count || byName(a, b));
    else if (sort === 'newest') rows.sort((a, b) => b.id - a.id); // ids grow with creation time
    else rows.sort(byName);
    const total = rows.length;
    rows = rows.slice((page - 1) * limit, page * limit);
    const generated = Date.parse(snap.generatedAt);
    return {
        teachers: rows,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
        ...(Number.isFinite(generated) ? { savedAt: generated } : {}),
    };
};

const normalize = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Name (and department) search over the snapshot, used only until the live
 * search answers. Name matches rank above department matches, like the API.
 */
export const searchSnapshot = (snap: TeacherSnapshot, query: string, limit = 50): Teacher[] => {
    const q = normalize(query);
    if (!q) return [];
    const words = q.split(' ');
    const scored: { t: Teacher; rank: number }[] = [];
    for (const t of snap.teachers) {
        const name = normalize(t.name);
        const parts = name.split(' ');
        // Every typed word must start one of the name's words (or appear inside it).
        if (words.every((w) => parts.some((p) => p.startsWith(w)) || name.includes(w))) {
            const rank = name.startsWith(q) ? 0 : words.every((w) => parts.some((p) => p.startsWith(w))) ? 1 : 2;
            scored.push({ t, rank });
            continue;
        }
        const department = normalize(t.department || '');
        if (department && words.every((w) => department.includes(w))) scored.push({ t, rank: 3 });
    }
    scored.sort((a, b) => a.rank - b.rank || b.t.review_count - a.t.review_count || byName(a.t, b.t));
    return scored.slice(0, limit).map((s) => s.t);
};

/**
 * Run the live search, and if it has not answered within `graceMs`, hand
 * snapshot matches to `onProvisional` so the user is not staring at nothing
 * while the API wakes. The returned promise is the live result (or its error).
 */
export const searchWithSnapshotFallback = async <P extends Promise<unknown>>(
    live: P,
    query: string,
    limit: number,
    onProvisional: (matches: Teacher[]) => void,
    graceMs = 700,
): Promise<Awaited<P>> => {
    let settled = false;
    const timer = setTimeout(() => {
        if (settled) return;
        loadSnapshot().then((snap) => {
            if (!settled && snap) onProvisional(searchSnapshot(snap, query, limit));
        });
    }, graceMs);
    try {
        return (await live) as Awaited<P>;
    } finally {
        settled = true;
        clearTimeout(timer);
    }
};
