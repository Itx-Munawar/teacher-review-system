// A lazily loaded part that cannot be downloaded (stale tab after a deploy,
// dropped connection) must not take the page down with it.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { vi } from 'vitest';
import App from './App';
import ErrorBoundary, { isChunkLoadError } from './components/ErrorBoundary';
import type { Teacher } from './types';

vi.mock('./utils/errorReporter', () => ({ reportError: vi.fn() }));

// The review form's chunk fails to download: the dynamic import rejects.
vi.mock('./components/ReviewFormModal', () => {
    throw new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/ReviewFormModal-old.js');
});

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
    getTeachers, getDepartments, getChatStatus, getStats, getRelatedTeachers,
    getTeacherDetail, getTeacherSummary, getTeacherQuestions, trackEvent,
} from './services/api';

const UMER: Teacher = { id: 917, name: 'Umer Usman', department: 'School of Systems and Technology', review_count: 0 };

describe('lazy parts that fail to load', () => {
    beforeEach(() => {
        window.localStorage.clear();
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
        if (typeof window.IntersectionObserver === 'undefined') {
            class IntersectionObserverStub {
                constructor(private callback: (entries: { isIntersecting: boolean; target: Element }[]) => void) {}
                observe(target: Element) { this.callback([{ isIntersecting: true, target }]); }
                unobserve() { /* no-op */ }
                disconnect() { /* no-op */ }
            }
            Object.defineProperty(window, 'IntersectionObserver', { writable: true, value: IntersectionObserverStub });
        }
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.mocked(getTeachers).mockResolvedValue({ data: { teachers: [UMER], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } } } as never);
        vi.mocked(getDepartments).mockResolvedValue({ data: [] } as never);
        vi.mocked(getChatStatus).mockResolvedValue({ data: { enabled: false } } as never);
        vi.mocked(getStats).mockResolvedValue({ data: { teachers: 1, departments: 1, reviews: 0, reviewed_teachers: 0 } } as never);
        vi.mocked(getRelatedTeachers).mockResolvedValue({ data: [] } as never);
        vi.mocked(getTeacherSummary).mockResolvedValue({ data: null } as never);
        vi.mocked(getTeacherQuestions).mockResolvedValue({ data: [] } as never);
        vi.mocked(trackEvent).mockResolvedValue({} as never);
        vi.mocked(getTeacherDetail).mockResolvedValue({
            data: {
                teacher: UMER, reviews: [], total_reviews: 0,
                review_pagination: { page: 1, limit: 50, total: 0, totalPages: 1 },
                filtered_reviews: 0, review_sort: 'helpful', review_course: null, course_counts: [],
            },
        } as never);
    });

    afterEach(() => vi.restoreAllMocks());

    it('recognises the stale-chunk errors browsers throw', () => {
        expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/x.js'))).toBe(true);
        expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true); // Firefox
        expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true); // Safari
        expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false);
    });

    it('the page-level boundary offers a reload for a stale chunk', () => {
        const Broken = () => { throw new TypeError('Failed to fetch dynamically imported module: /assets/old.js'); };
        render(<ErrorBoundary><Broken /></ErrorBoundary>);
        expect(screen.getByText('This part of the site could not load')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reload Page' })).toBeInTheDocument();
    });

    it('fallback={null} hides a broken part instead of showing the default card', () => {
        const Broken = () => { throw new Error('boom'); };
        const { container } = render(<div data-testid="host"><ErrorBoundary fallback={null}><Broken /></ErrorBoundary></div>);
        expect(container.textContent).toBe('');
    });

    it('a review form that cannot load shows a closable notice; the page stays usable', async () => {
        render(
            <MemoryRouter initialEntries={['/']}>
                <Routes><Route path="*" element={<App />} /></Routes>
            </MemoryRouter>
        );
        fireEvent.click(await screen.findByText('Umer Usman', {}, { timeout: 5000 }));
        const write = await screen.findByRole('button', { name: /Write a review/ }, { timeout: 5000 });
        fireEvent.click(write);

        expect(await screen.findByText('The review form could not load', {}, { timeout: 5000 })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reload Page' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        await waitFor(() => expect(screen.queryByText('The review form could not load')).not.toBeInTheDocument());
        // The rest of the page is still there.
        expect(screen.getAllByText('Umer Usman').length).toBeGreaterThan(0);
        expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    }, 15000);
});
