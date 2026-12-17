import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NeedsReviewSection, { FALLBACK_DELAY_MS } from './NeedsReviewSection';
import type { Teacher } from '../types';

const mocked = vi.hoisted(() => ({
    getTeachers: vi.fn(),
    loadSnapshot: vi.fn(),
}));
vi.mock('../services/api', () => ({ getTeachers: mocked.getTeachers }));
vi.mock('../services/teacherSnapshot', () => ({ loadSnapshot: mocked.loadSnapshot }));

const teacher = (id: number, department: string, reviewCount = 0): Teacher => ({
    id,
    name: `Teacher ${id}`,
    department,
    review_count: reviewCount,
    image_url: `https://admin.umt.edu.pk/Media/UserProfile/${id}.JPG`,
});

const pool = [
    ...Array.from({ length: 12 }, (_, i) => teacher(i + 1, i % 2 ? 'SST' : 'HSM')),
    teacher(99, 'SST', 7),
];

const renderSection = (props: Partial<React.ComponentProps<typeof NeedsReviewSection>> = {}) =>
    render(
        <MemoryRouter>
            <NeedsReviewSection {...props} />
        </MemoryRouter>,
    );

beforeEach(() => {
    vi.clearAllMocks();
    // Run the idle-deferred load immediately in tests.
    (window as unknown as { requestIdleCallback: unknown }).requestIdleCallback =
        (cb: () => void) => { cb(); return 1; };
});

describe('NeedsReviewSection', () => {
    it('renders up to 8 zero-review cards linking to the teacher page with a review CTA', () => {
        renderSection({ teachers: pool });
        expect(screen.getByRole('heading', { name: 'Needs your review' })).toBeTruthy();
        const cards = screen.getAllByRole('link', { name: /Write a review for Teacher/ });
        expect(cards).toHaveLength(8);
        expect(cards[0].getAttribute('href')).toMatch(/^\/teacher\/\d+$/);
        expect(cards.every((c) => c.textContent?.includes('Write a review'))).toBe(true);
        expect(screen.queryByText('Teacher 99')).toBeNull();
    });

    it('opens the teacher in-app when a click handler is given', () => {
        const onTeacherClick = vi.fn();
        renderSection({ teachers: pool, onTeacherClick });
        fireEvent.click(screen.getAllByRole('link', { name: /Write a review for/ })[0]);
        expect(onTeacherClick).toHaveBeenCalledTimes(1);
        expect(onTeacherClick.mock.calls[0][0].review_count).toBe(0);
    });

    it('hides itself when no teacher needs a review', () => {
        const { container } = renderSection({ teachers: [teacher(1, 'SST', 3)] });
        expect(container.querySelector('.needs-review')).toBeNull();
        expect(screen.queryByText('Needs your review')).toBeNull();
    });

    it('loads from the snapshot without touching the list API', async () => {
        mocked.loadSnapshot.mockResolvedValue({ teachers: pool, departments: [], stats: null, generatedAt: '' });
        renderSection();
        expect(await screen.findByRole('heading', { name: 'Needs your review' })).toBeTruthy();
        expect(mocked.getTeachers).not.toHaveBeenCalled();
    });

    it('falls back to the list API when there is no snapshot', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            mocked.loadSnapshot.mockResolvedValue(null);
            mocked.getTeachers.mockResolvedValue({ data: { teachers: pool } });
            renderSection();
            // The fallback waits, so it never competes with the main list load.
            await act(async () => { await Promise.resolve(); });
            expect(mocked.getTeachers).not.toHaveBeenCalled();
            await act(async () => { await vi.advanceTimersByTimeAsync(FALLBACK_DELAY_MS + 100); });
            expect(mocked.getTeachers).toHaveBeenCalledWith(1, 'name', undefined, 100);
            expect(screen.getByRole('heading', { name: 'Needs your review' })).toBeTruthy();
        } finally {
            vi.useRealTimers();
        }
    });

    it('stays hidden when both snapshot and API fail', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            mocked.loadSnapshot.mockResolvedValue(null);
            mocked.getTeachers.mockRejectedValue(new Error('down'));
            const { container } = renderSection();
            await act(async () => { await vi.advanceTimersByTimeAsync(FALLBACK_DELAY_MS + 100); });
            expect(mocked.getTeachers).toHaveBeenCalled();
            expect(container.querySelector('.needs-review')).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });
});
