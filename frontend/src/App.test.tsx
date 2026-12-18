import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { vi, afterEach } from 'vitest';
import App from './App';
import { INSTALL_VISIT_DELAY_MS, __resetInstallPromptForTests } from './components/InstallPrompt';
import type { Teacher } from './types';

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
        getTeacherSummary: vi.fn(),
        getTeacherQuestions: vi.fn(),
        trackEvent: vi.fn(),
    };
});

import {
    getTeachers,
    getDepartments,
    getChatStatus,
    getStats,
    getRelatedTeachers,
    searchAllTeachers,
    getTeacherDetail,
    getTeacherSummary,
    getTeacherQuestions,
    trackEvent,
} from './services/api';

const UMER: Teacher = { id: 917, name: 'Umer Usman', department: 'School of Systems and Technology', review_count: 11 };
const WAQAR: Teacher = { id: 918, name: 'Waqar Ashiq', department: 'School of Systems and Technology', review_count: 11 };
const ALI_HARRIS: Teacher = { id: 53, name: 'Ali Harris', department: 'School of Systems and Technology', review_count: 2 };
const ALI_RAZA: Teacher = { id: 54, name: 'Ali Raza', department: 'School of Systems and Technology', review_count: 0 };

/** Renders the current route path so tests can see navigations. */
const LocationSpy: React.FC = () => {
    const location = useLocation();
    return <div data-testid="location">{location.pathname}{location.search}</div>;
};

function renderApp(path = '/') {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="*" element={<><LocationSpy /><App /></>} />
            </Routes>
        </MemoryRouter>
    );
}

describe('App — search (regression)', () => {
    beforeEach(() => {
        // The compare list persists in localStorage: start each test clean so
        // one test's picks never leak into the next.
        window.localStorage.clear();
        // jsdom has no matchMedia; PullToRefresh (rendered by App) calls it.
        if (typeof window.matchMedia !== 'function') {
            Object.defineProperty(window, 'matchMedia', {
                writable: true,
                value: vi.fn().mockImplementation((query: string) => ({
                    matches: false,
                    media: query,
                    onchange: null,
                    addListener: vi.fn(),
                    removeListener: vi.fn(),
                    addEventListener: vi.fn(),
                    removeEventListener: vi.fn(),
                    dispatchEvent: vi.fn(),
                })),
            });
        }
        // jsdom has no IntersectionObserver; LazySection (in the detail
        // view) constructs one, so the stub must be a class, not an arrow
        // function — and it must report elements as visible, or lazy
        // sections never render their children in tests.
        if (typeof window.IntersectionObserver === 'undefined') {
            class IntersectionObserverStub {
                constructor(private callback: (entries: { isIntersecting: boolean; target: Element }[]) => void) {}
                observe(target: Element) {
                    this.callback([{ isIntersecting: true, target }]);
                }
                unobserve() { /* no-op */ }
                disconnect() { /* no-op */ }
            }
            Object.defineProperty(window, 'IntersectionObserver', {
                writable: true,
                value: IntersectionObserverStub,
            });
        }
        vi.clearAllMocks();
        vi.mocked(getTeachers).mockResolvedValue({
            data: { teachers: [UMER, WAQAR], pagination: { page: 1, limit: 20, total: 2, totalPages: 1 } },
        } as never);
        vi.mocked(getDepartments).mockResolvedValue({ data: [] } as never);
        vi.mocked(getChatStatus).mockResolvedValue({ data: { enabled: false } } as never);
        vi.mocked(getStats).mockResolvedValue({
            teachers: 966, departments: 27, reviews: 414, reviewed_teachers: 204,
        } as never);
        vi.mocked(getRelatedTeachers).mockResolvedValue({ data: [] } as never);
        vi.mocked(searchAllTeachers).mockResolvedValue({ data: [ALI_HARRIS, ALI_RAZA] } as never);
        vi.mocked(getTeacherSummary).mockResolvedValue({ data: null } as never);
        vi.mocked(getTeacherQuestions).mockResolvedValue({ data: [] } as never);
        vi.mocked(trackEvent).mockResolvedValue({} as never);
    });

    it('typing a query filters the teacher list to the matches', async () => {
        vi.mocked(getTeacherDetail).mockResolvedValue({ data: {} } as never);
        renderApp();

        await waitFor(() => expect(screen.getByText('Umer Usman')).toBeInTheDocument());

        const input = screen.getByPlaceholderText('Search by teacher or department');
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Ali' } });

        // The list — not just the dropdown — shows the matches, and the
        // "Found N teachers" line appears. (Each name appears twice: once
        // in the dropdown suggestion, once in the filtered list card.)
        await waitFor(() => expect(screen.getByText(/Found 2 teachers matching/)).toBeInTheDocument(), { timeout: 5000 });
        expect(screen.queryByText('Umer Usman')).not.toBeInTheDocument();
        expect(screen.getAllByText('Ali Harris').length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText('Ali Raza').length).toBeGreaterThanOrEqual(1);
    });

    it('a failed search shows an error with Retry, not "no matches", and retry recovers', async () => {
        let listSearchCalls = 0;
        vi.mocked(searchAllTeachers).mockImplementation(((_q: string, limit?: number) => {
            if (limit === 50) {
                listSearchCalls += 1;
                return listSearchCalls === 1
                    ? Promise.reject(new Error('API down'))
                    : Promise.resolve({ data: [ALI_HARRIS] });
            }
            return Promise.resolve({ data: [] });
        }) as never);
        renderApp();
        await waitFor(() => expect(screen.getByText('Umer Usman')).toBeInTheDocument());
        const input = screen.getByPlaceholderText('Search by teacher or department');
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Ali' } });

        expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(/Search could not load/);
        expect(screen.queryByText(/No teachers match/)).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        await waitFor(() => expect(screen.getByText(/Found 1 teacher matching/)).toBeInTheDocument(), { timeout: 5000 });
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('the sidebar search shows matches only in the list, with no duplicate suggestion dropdown', async () => {
        renderApp();
        await waitFor(() => expect(screen.getByText('Umer Usman')).toBeInTheDocument());
        const input = screen.getByPlaceholderText('Search by teacher or department');
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Ali' } });
        await waitFor(() => expect(document.querySelector('.teacher-card h3[title="Ali Harris"]')).not.toBeNull(), { timeout: 5000 });
        // Wait for the search box's own suggestion lookup (limit 8) to answer,
        // then let React apply it: a dropdown would render at that point.
        await waitFor(() => expect(vi.mocked(searchAllTeachers).mock.calls.some((c) => c[0] === 'Ali' && c[1] === 8)).toBe(true), { timeout: 5000 });
        const idx = vi.mocked(searchAllTeachers).mock.calls.findIndex((c) => c[0] === 'Ali' && c[1] === 8);
        await act(async () => {
            await vi.mocked(searchAllTeachers).mock.results[idx].value;
            await new Promise((r) => setTimeout(r, 0)); // drain the wrapper's microtasks
        });
        expect(screen.queryByRole('option', { name: /Ali Harris/ })).toBeNull();
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('clicking a matching teacher navigates immediately, before the detail API answers', async () => {
        let resolveDetail!: (value: unknown) => void;
        const detailPending = new Promise((resolve) => { resolveDetail = resolve; });
        vi.mocked(getTeacherDetail).mockReturnValue(detailPending as never);
        renderApp();

        await waitFor(() => expect(screen.getByText('Umer Usman')).toBeInTheDocument());

        const input = screen.getByPlaceholderText('Search by teacher or department');
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'Ali' } });

        const row = await waitFor(() => {
            const h = document.querySelector('.teacher-card h3[title="Ali Harris"]');
            if (!h) throw new Error('not yet');
            return h.closest('.teacher-card') as HTMLElement;
        }, { timeout: 5000 });
        fireEvent.click(row);

        // Navigation + skeleton happen synchronously on the click, while the
        // detail request is still pending: the click must never look dead.
        expect(screen.getByTestId('location')).toHaveTextContent('/teacher/53');
        expect(document.querySelector('.skeleton-detail')).not.toBeNull();
        expect(vi.mocked(getTeacherDetail)).toHaveBeenCalledWith(53);

        resolveDetail({
            data: {
                teacher: ALI_HARRIS,
                reviews: [{
                    id: 386, teacher_id: 53, comment: 'Bht achy teacher h',
                    user_name: 'Anonymous', courses: null, is_approved: 1,
                    created_at: '2026-09-15T04:26:00.000Z', helpful_count: 0,
                    voted: false, replies: [],
                }],
                total_reviews: 2,
                review_pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
                filtered_reviews: 2,
                review_sort: 'helpful',
                review_course: null,
                course_counts: [],
            },
        });
        // The review text may be split across elements by the detail view,
        // so match against the rendered text as a whole.
        await waitFor(() => expect(document.body.textContent).toContain('Bht achy teacher h'), { timeout: 5000 });
    }, 15000);

    describe('phone install popup', () => {
        const ORIGINAL_UA = navigator.userAgent;
        const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
        const offerInstall = () => {
            const ev = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt?: unknown; userChoice?: unknown };
            ev.prompt = vi.fn().mockResolvedValue(undefined);
            ev.userChoice = Promise.resolve({ outcome: 'dismissed' });
            window.dispatchEvent(ev);
        };
        beforeEach(() => {
            Object.defineProperty(navigator, 'userAgent', { value: ANDROID, configurable: true });
            __resetInstallPromptForTests();
            offerInstall();
        });
        afterEach(() => {
            Object.defineProperty(navigator, 'userAgent', { value: ORIGINAL_UA, configurable: true });
            __resetInstallPromptForTests();
        });

        it('shows on the home page', async () => {
            renderApp('/');
            expect(await screen.findByRole('region', { name: /install/i }, { timeout: INSTALL_VISIT_DELAY_MS + 3000 })).toBeInTheDocument();
        });

        it('does not cover a teacher page opened from a shared link', async () => {
            renderApp('/teacher/53');
            await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/teacher/53'));
            await act(async () => { await new Promise((r) => setTimeout(r, INSTALL_VISIT_DELAY_MS + 300)); });
            expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
        });
    });

    it('restores a saved compare list after a reload', async () => {
        vi.mocked(getTeacherDetail).mockResolvedValue({
            data: {
                teacher: UMER, reviews: [], total_reviews: 0,
                review_pagination: { page: 1, limit: 50, total: 0, totalPages: 1 },
                filtered_reviews: 0, review_sort: 'helpful', review_course: null, course_counts: [],
            },
        } as never);
        window.localStorage.setItem('trs-compare-list', JSON.stringify([UMER, WAQAR]));
        renderApp();

        await waitFor(() => expect(screen.getByText('2/3 selected')).toBeInTheDocument());
        expect(screen.getByRole('button', { name: /Remove Umer Usman from comparison/ })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Remove Waqar Ashiq from comparison/ })).toBeInTheDocument();
    });

    it('has a skip link to the main landmark', () => {
        renderApp();
        const skip = screen.getByRole('link', { name: 'Skip to main content' });
        expect(skip).toHaveAttribute('href', '#main-content');
        const main = screen.getByRole('main');
        expect(main).toHaveAttribute('id', 'main-content');
        expect(main).toHaveAttribute('tabindex', '-1');
    });
});
