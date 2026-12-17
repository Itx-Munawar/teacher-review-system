import type { Teacher } from '../types';
import { isUsableImageUrl } from './imageThumb';

/**
 * Pick teachers for the homepage "Needs your review" section: only teachers
 * with zero reviews, mixed across departments (round-robin, so one big
 * department cannot fill the whole row), preferring teachers with a photo
 * (a face gets more clicks than initials).
 *
 * The pick is shuffled with a seed derived from the calendar day, so every
 * visitor sees the same set on a given day and the set rotates the next
 * day — over time the whole zero-review backlog gets exposure instead of
 * the same eight names forever.
 */

/** Local calendar day as YYYY-MM-DD; the seed that rotates the pick daily. */
export const daySeed = (date: Date = new Date()): string => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/** FNV-1a hash of the seed string, as an unsigned 32-bit integer. */
const hashSeed = (seed: string): number => {
    let h = 0x811c9dc5;
    for (let i = 0; i < seed.length; i += 1) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
};

/** Small deterministic PRNG (mulberry32) so a day's pick is stable. */
const mulberry32 = (seed: number): (() => number) => {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

const shuffled = <T>(items: T[], rng: () => number): T[] => {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
};

export const pickNeedsReview = (
    teachers: Teacher[],
    count: number = 8,
    seedDate: Date = new Date(),
): Teacher[] => {
    if (count <= 0) return [];
    const rng = mulberry32(hashSeed(daySeed(seedDate)));

    // Zero reviews only, one entry per teacher even if the pool repeats one.
    const seen = new Set<number>();
    const byDepartment = new Map<string, Teacher[]>();
    for (const teacher of teachers || []) {
        if (!teacher || typeof teacher.id !== 'number' || seen.has(teacher.id)) continue;
        if (Number(teacher.review_count) !== 0) continue;
        seen.add(teacher.id);
        const key = (teacher.department || '').trim().toLowerCase();
        const bucket = byDepartment.get(key);
        if (bucket) bucket.push(teacher);
        else byDepartment.set(key, [teacher]);
    }
    if (byDepartment.size === 0) return [];

    // Department order rotates daily too, so when there are more
    // departments than slots, different ones get the slots each day.
    const departments = shuffled(Array.from(byDepartment.keys()), rng);
    const queues = departments.map((key) => {
        const bucket = shuffled(byDepartment.get(key) as Teacher[], rng);
        // Photos first within the department; the shuffle order is kept
        // inside each group, so which photo teachers lead still rotates.
        return [
            ...bucket.filter((t) => isUsableImageUrl(t.image_url)),
            ...bucket.filter((t) => !isUsableImageUrl(t.image_url)),
        ];
    });

    // Round-robin: one teacher per department per round.
    const picks: Teacher[] = [];
    for (let round = 0; picks.length < count; round += 1) {
        let tookAny = false;
        for (const queue of queues) {
            if (picks.length >= count) break;
            if (round < queue.length) {
                picks.push(queue[round]);
                tookAny = true;
            }
        }
        if (!tookAny) break;
    }
    return picks;
};
