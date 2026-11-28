import React from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { vi } from 'vitest';
import App from './App';
import type { Teacher } from './types';
import { resetSnapshotForTests, savePage, readSavedPage } from './services/teacherSnapshot';

vi.mock('./services/api', async () => {
    const actual = await vi.importActual<typeof import('./services/api')>('./services/api');
    return {
        ...actual,
        getTeachers: vi.fn(),
        getDepartments: vi.fn(),
        getChatStatus: vi.fn(),
        getStats: vi.fn(),
        getRelatedTeachers: vi.fn(),
        searchAllTeachers: vi.fn(),
        getTeacherDetail: vi.fn(),
        trackEvent: vi.fn(),
    };
});

import { getTeachers, getDepartments, getChatStatus, getStats, searchAllTeachers, trackEvent } from './services/api';

const SAVED: Teacher = { id: 1, name: 'Saved Teacher', department: 'SST', review_count: 3 };
const LIVE: Teacher = { id: 2, name: 'Live Teacher', department: 'SST', review_count: 4 };

/** `n` teachers named `${prefix} 1..n` (ids from `firstId`). */
const makeTeachers = (prefix: string, n: number, firstId = 100): Teacher[] =>
    Array.from({ length: n }, (_, i) => ({ id: firstId + i, name: `${prefix} ${i + 1}`, department: 'SST', review_count: n - i }));
/** A live API page: page 1 of `total` teachers (20 per page). */
const apiPage = (teachers: Teacher[], total: number, page = 1) => ({
    data: { teachers, pagination: { page, limit: 20, total, totalPages: Math.ceil(total / 20) } },
});
const livePage = { teachers: [LIVE], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } };

// 25 teachers: more than one page, so "Show more" is a real question.
const snapshotFile = {
    v: 1,
    generatedAt: '2026-11-28T00:00:00.000Z',
    stats: { teachers: 25, departments: 1, reviews: 5, reviewed_teachers: 2 },
    departments: [{ department: 'SST', teacher_count: 25 }],
    teachers: [
        [10, 'Snapshot Sana', 'SST', 90, ''],
        [11, 'Snapshot Bilal', 'SST', 80, ''],
        ...Array.from({ length: 23 }, (_, i) => [20 + i, `Snapshot Extra ${i + 1}`, 'SST', 0, '']),
    ],
};

/** A promise the test resolves or rejects by hand, standing in for a sleeping API. */
function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

const renderApp = () => render(
    <MemoryRouter initialEntries={['/']}>
        <Routes><Route path="*" element={<App />} /></Routes>
    </MemoryRouter>,
);

describe('App — instant list while the API wakes', () => {
    beforeEach(() => {
        window.localStorage.clear();
        resetSnapshotForTests();
        if (typeof window.matchMedia !== 'function') {
            Object.defineProperty(window, 'matchMedia', {
                writable: true,
                value: vi.fn().mockImplementation((query: string) => ({
                    matches: false, media: query, onchange: null,
                    addListener: vi.fn(), removeListener: vi.fn(),
                    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
                })),
            });
        }
        vi.clearAllMocks();
        vi.mocked(getDepartments).mockResolvedValue({ data: [] } as never);
        vi.mocked(getChatStatus).mockResolvedValue({ data: { enabled: false } } as never);
        vi.mocked(getStats).mockResolvedValue({ teachers: 966, departments: 27, reviews: 419, reviewed_teachers: 205 } as never);
        vi.mocked(trackEvent).mockResolvedValue({} as never);
        // No build snapshot unless a test provides one.
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        resetSnapshotForTests();
    });

    it('shows the last-seen list at once, then swaps in the live list and saves it', async () => {
        savePage('reviews', '', { teachers: [SAVED, ...makeTeachers('Saved Extra', 19)], pagination: { page: 1, limit: 20, total: 45, totalPages: 3 } });
        const live = deferred<unknown>();
        vi.mocked(getTeachers).mockReturnValue(live.promise as never);
        renderApp();

        expect(await screen.findByText('Saved Teacher')).toBeInTheDocument();
        expect(screen.getByText('Showing the saved list, updating…')).toBeInTheDocument();
        // More pages exist, but "Show more" waits for the live list so pages never mix.
        expect(screen.queryByText(/Show more teachers/)).not.toBeInTheDocument();

        live.resolve({ data: livePage });
        expect(await screen.findByText('Live Teacher')).toBeInTheDocument();
        expect(screen.queryByText('Saved Teacher')).not.toBeInTheDocument();
        expect(screen.queryByText(/Showing the saved list/)).not.toBeInTheDocument();
        expect(readSavedPage('reviews', '')?.teachers[0].name).toBe('Live Teacher');
    });

    it('requests the first page only once on load', async () => {
        vi.mocked(getTeachers).mockResolvedValue({ data: livePage } as never);
        renderApp();
        expect(await screen.findByText('Live Teacher')).toBeInTheDocument();
        // Let every pending effect and promise settle before counting.
        await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
        expect(getTeachers).toHaveBeenCalledTimes(1);
    });

    it('says how old a saved copy is when it is over a day old', async () => {
        savePage('reviews', '', { teachers: [SAVED], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }, Date.now() - 3 * 24 * 60 * 60 * 1000);
        vi.mocked(getTeachers).mockReturnValue(deferred<unknown>().promise as never);
        renderApp();
        expect(await screen.findByText('Saved Teacher')).toBeInTheDocument();
        expect(screen.getByText(/Showing the saved list \(as of \d{1,2} [A-Z][a-z]{2}\), updating/)).toBeInTheDocument();
    });

    it('first-time visitors get the build snapshot while the API wakes', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => snapshotFile })));
        const live = deferred<unknown>();
        vi.mocked(getTeachers).mockReturnValue(live.promise as never);
        renderApp();

        expect(await screen.findByText('Snapshot Sana')).toBeInTheDocument();
        expect(screen.getByText(/Showing the saved list/)).toBeInTheDocument();
        // 25 snapshot teachers = 2 pages, yet "Show more" waits for the live list so pages never mix.
        expect(screen.queryByText(/Show more teachers/)).not.toBeInTheDocument();

        live.resolve(apiPage([LIVE, ...makeTeachers('Live Extra', 19)], 30));
        expect(await screen.findByText('Live Teacher')).toBeInTheDocument();
        expect(screen.queryByText('Snapshot Sana')).not.toBeInTheDocument();
        expect(screen.getByText('Show more teachers (20 / 30)')).toBeInTheDocument();
    });

    it('keeps the saved list (marked not live) when the live request fails', async () => {
        savePage('reviews', '', { teachers: [SAVED, ...makeTeachers('Saved Extra', 20)], pagination: { page: 1, limit: 20, total: 21, totalPages: 2 } });
        const live = deferred<unknown>();
        vi.mocked(getTeachers).mockReturnValueOnce(live.promise as never);
        renderApp();
        expect(await screen.findByText('Saved Teacher')).toBeInTheDocument();

        live.reject(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
        expect(await screen.findByText(/the live list could not load/)).toBeInTheDocument();
        expect(screen.getByText('Saved Teacher')).toBeInTheDocument();
        expect(screen.queryByText(/Failed to load teachers/)).not.toBeInTheDocument();

        vi.mocked(getTeachers).mockResolvedValue({ data: livePage } as never);
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(await screen.findByText('Live Teacher')).toBeInTheDocument();
    });

    it('still shows the error when there is nothing saved and the API fails', async () => {
        vi.mocked(getTeachers).mockRejectedValue(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
        renderApp();
        expect(await screen.findByText(/Failed to load teachers/)).toBeInTheDocument();
    });

    it('a slow live search shows snapshot matches first, then the live results', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => snapshotFile })));
        vi.mocked(getTeachers).mockResolvedValue({ data: livePage } as never);
        const liveSearch = deferred<unknown>();
        vi.mocked(searchAllTeachers).mockReturnValue(liveSearch.promise as never);
        renderApp();
        expect(await screen.findByText('Live Teacher')).toBeInTheDocument();

        const input = screen.getByPlaceholderText('Search by teacher or department');
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Bilal' } });

        // The list itself (not only the dropdown) shows the snapshot match.
        const list = () => within(document.querySelector('.teacher-list') as HTMLElement);
        await waitFor(() => expect(list().getByText('Snapshot Bilal')).toBeInTheDocument(), { timeout: 5000 });
        expect(list().queryByText('Live Teacher')).not.toBeInTheDocument();

        const BILAL: Teacher = { id: 11, name: 'Bilal From Live', department: 'SST', review_count: 2 };
        liveSearch.resolve({ data: [BILAL] });
        await waitFor(() => expect(list().getByText('Bilal From Live')).toBeInTheDocument(), { timeout: 5000 });
        expect(screen.queryByText('Snapshot Bilal')).not.toBeInTheDocument();
    });
    const sortSelect = () => screen.getByRole('combobox', { name: 'Sort teachers' });
    const list = () => within(document.querySelector('.teacher-list') as HTMLElement);

    it('an older sort answering after a newer one is ignored', async () => {
        vi.mocked(getTeachers).mockResolvedValueOnce(apiPage([LIVE], 1) as never);
        renderApp();
        expect(await screen.findByText('Live Teacher')).toBeInTheDocument();

        const byName = deferred<unknown>();
        const backToReviews = deferred<unknown>();
        vi.mocked(getTeachers).mockReturnValueOnce(byName.promise as never).mockReturnValueOnce(backToReviews.promise as never);
        fireEvent.change(sortSelect(), { target: { value: 'name' } });
        await waitFor(() => expect(getTeachers).toHaveBeenCalledTimes(2));
        fireEvent.change(sortSelect(), { target: { value: 'reviews' } });
        await waitFor(() => expect(getTeachers).toHaveBeenCalledTimes(3));

        backToReviews.resolve(apiPage([{ id: 3, name: 'Newest Answer', department: 'SST', review_count: 1 }], 1));
        expect(await screen.findByText('Newest Answer')).toBeInTheDocument();
        await act(async () => { byName.resolve(apiPage([{ id: 4, name: 'Stale Name Sort', department: 'SST', review_count: 1 }], 1)); });
        await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
        expect(screen.queryByText('Stale Name Sort')).not.toBeInTheDocument();
        expect(screen.getByText('Newest Answer')).toBeInTheDocument();
    });

    it('a page 2 still loading for the old sort is not appended to the new list', async () => {
        vi.mocked(getTeachers).mockResolvedValueOnce(apiPage(makeTeachers('Reviews Page1', 20), 30) as never);
        renderApp();
        expect(await screen.findByText('Reviews Page1 1')).toBeInTheDocument();

        const page2 = deferred<unknown>();
        vi.mocked(getTeachers).mockReturnValueOnce(page2.promise as never);
        fireEvent.click(screen.getByText('Show more teachers (20 / 30)'));
        await waitFor(() => expect(getTeachers).toHaveBeenLastCalledWith(2, 'reviews', undefined));

        vi.mocked(getTeachers).mockResolvedValueOnce(apiPage(makeTeachers('Name Page1', 20, 500), 30) as never);
        fireEvent.change(sortSelect(), { target: { value: 'name' } });
        expect(await screen.findByText('Name Page1 1')).toBeInTheDocument();

        await act(async () => { page2.resolve(apiPage(makeTeachers('Old Reviews Page2', 10, 300), 30, 2)); });
        await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
        expect(screen.queryByText('Old Reviews Page2 1')).not.toBeInTheDocument();
        expect(list().getAllByText(/^Name Page1 \d+$/)).toHaveLength(20);
        expect(screen.getByText('Show more teachers (20 / 30)')).toBeInTheDocument();
    });

    it('reloading the live list keeps it on screen instead of the saved copy', async () => {
        vi.mocked(getTeachers).mockResolvedValueOnce(apiPage(makeTeachers('Live Row', 20), 30) as never);
        vi.mocked(searchAllTeachers).mockResolvedValue({ data: [{ id: 900, name: 'Found Teacher', department: 'SST', review_count: 0 }] } as never);
        renderApp();
        expect(await screen.findByText('Live Row 1')).toBeInTheDocument();

        // Searching and then clearing the box reloads page 1 of the live list.
        const input = screen.getByPlaceholderText('Search by teacher or department');
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Found' } });
        await waitFor(() => expect(list().getByText('Found Teacher')).toBeInTheDocument(), { timeout: 5000 });

        const reload = deferred<unknown>();
        vi.mocked(getTeachers).mockReturnValueOnce(reload.promise as never);
        fireEvent.change(input, { target: { value: '' } });
        await waitFor(() => expect(getTeachers).toHaveBeenCalledTimes(2), { timeout: 5000 });

        // While the reload runs: the same live list, still with "Show more", no "saved list" note.
        expect(list().getByText('Live Row 1')).toBeInTheDocument();
        expect(screen.queryByText(/Showing the saved list/)).not.toBeInTheDocument();
        expect(screen.getByText('Show more teachers (20 / 30)')).toBeInTheDocument();

        reload.resolve(apiPage(makeTeachers('Reloaded Row', 20, 700), 31));
        expect(await screen.findByText('Reloaded Row 1')).toBeInTheDocument();
        expect(screen.getByText('Show more teachers (20 / 31)')).toBeInTheDocument();
    });

    it('a slow search with no snapshot matches does not flash "No teachers match"', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => snapshotFile })));
        vi.mocked(getTeachers).mockResolvedValue({ data: livePage } as never);
        const liveSearch = deferred<unknown>();
        vi.mocked(searchAllTeachers).mockReturnValue(liveSearch.promise as never);
        renderApp();
        expect(await screen.findByText('Live Teacher')).toBeInTheDocument();

        const input = screen.getByPlaceholderText('Search by teacher or department');
        fireEvent.focus(input);
        // Matches no snapshot name or department; the live search may still
        // find it (similar-sounding names), so nothing is decided yet.
        fireEvent.change(input, { target: { value: 'Qqzzx' } });
        await waitFor(() => expect(searchAllTeachers).toHaveBeenCalled(), { timeout: 5000 });
        await act(async () => { await new Promise((r) => setTimeout(r, 1200)); }); // past the 700 ms grace
        expect(screen.queryByText(/No teachers match/)).not.toBeInTheDocument();

        liveSearch.resolve({ data: [{ id: 77, name: 'Qazi Sounds Alike', department: 'SST', review_count: 1 }] });
        await waitFor(() => expect(list().getByText('Qazi Sounds Alike')).toBeInTheDocument(), { timeout: 5000 });
    });
});
