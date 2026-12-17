import { describe, it, expect } from 'vitest';
import { pickNeedsReview, daySeed } from './needsReview';
import type { Teacher } from '../types';

const teacher = (id: number, department: string, reviewCount = 0, photo = true): Teacher => ({
    id,
    name: `Teacher ${id}`,
    department,
    review_count: reviewCount,
    ...(photo ? { image_url: `https://admin.umt.edu.pk/Media/UserProfile/${id}.JPG` } : {}),
});

const DAY = new Date(2026, 11, 17, 10, 30);

describe('pickNeedsReview', () => {
    it('only picks teachers with zero reviews, capped at the count', () => {
        const pool = [
            ...Array.from({ length: 20 }, (_, i) => teacher(i + 1, 'SST')),
            teacher(101, 'SST', 5),
            teacher(102, 'HSM', 1),
        ];
        const picks = pickNeedsReview(pool, 8, DAY);
        expect(picks).toHaveLength(8);
        expect(picks.every((t) => t.review_count === 0)).toBe(true);
        expect(picks.map((t) => t.id)).not.toContain(101);
        expect(picks.map((t) => t.id)).not.toContain(102);
    });

    it('mixes departments round-robin instead of letting one fill the row', () => {
        const pool = [
            ...Array.from({ length: 30 }, (_, i) => teacher(i + 1, 'Big Department')),
            teacher(201, 'Small A'),
            teacher(202, 'Small B'),
            teacher(203, 'Small C'),
        ];
        const picks = pickNeedsReview(pool, 8, DAY);
        const departments = picks.map((t) => t.department);
        // Every small department gets a slot in the first round.
        expect(departments).toContain('Small A');
        expect(departments).toContain('Small B');
        expect(departments).toContain('Small C');
        expect(departments.filter((d) => d === 'Big Department').length).toBeLessThanOrEqual(5);
    });

    it('prefers teachers with photos within a department', () => {
        const pool = [
            ...Array.from({ length: 10 }, (_, i) => teacher(i + 1, 'SST', 0, false)),
            teacher(50, 'SST'),
            teacher(51, 'SST'),
        ];
        const picks = pickNeedsReview(pool, 2, DAY);
        expect(picks.map((t) => t.id).sort()).toEqual([50, 51]);
    });

    it('is stable within a day and rotates on another day', () => {
        const pool = Array.from({ length: 80 }, (_, i) =>
            teacher(i + 1, `Dept ${i % 8}`));
        const morning = pickNeedsReview(pool, 8, new Date(2026, 11, 17, 8, 0)).map((t) => t.id);
        const evening = pickNeedsReview(pool, 8, new Date(2026, 11, 17, 23, 59)).map((t) => t.id);
        const tomorrow = pickNeedsReview(pool, 8, new Date(2026, 11, 18, 8, 0)).map((t) => t.id);
        expect(evening).toEqual(morning);
        expect(tomorrow).not.toEqual(morning);
    });

    it('returns what exists when fewer than the count qualify, and [] when none do', () => {
        expect(pickNeedsReview([teacher(1, 'SST'), teacher(2, 'HSM', 3)], 8, DAY).map((t) => t.id)).toEqual([1]);
        expect(pickNeedsReview([teacher(1, 'SST', 2)], 8, DAY)).toEqual([]);
        expect(pickNeedsReview([], 8, DAY)).toEqual([]);
        expect(pickNeedsReview([teacher(1, 'SST')], 0, DAY)).toEqual([]);
    });

    it('never repeats a teacher even if the pool does', () => {
        const pool = [teacher(1, 'SST'), teacher(1, 'SST'), teacher(2, 'SST')];
        const picks = pickNeedsReview(pool, 8, DAY);
        expect(new Set(picks.map((t) => t.id)).size).toBe(picks.length);
    });

    it('daySeed is the local calendar day', () => {
        expect(daySeed(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    });
});
