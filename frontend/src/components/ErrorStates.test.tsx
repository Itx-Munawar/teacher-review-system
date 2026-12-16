import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import QASection from './QASection';
import DepartmentPage from './DepartmentPage';
import CoursePage from './CoursePage';
import TeacherSidebar from './TeacherSidebar';
import type { Teacher } from '../types';

const mockedApi = vi.hoisted(() => ({
    getTeachers: vi.fn(),
    getTeacherQuestions: vi.fn(),
    submitQuestion: vi.fn(),
    submitAnswer: vi.fn(),
}));
vi.mock('../services/api', () => mockedApi);

const TEACHER: Teacher = { id: 53, name: 'Ali Harris', department: 'School of Science', review_count: 2 };
const pageOf = (teachers: Teacher[]) => ({
    data: { teachers, pagination: { page: 1, limit: 20, total: teachers.length, totalPages: 1 } },
});

beforeEach(() => {
    vi.clearAllMocks();
    document.head.innerHTML = '<meta name="robots" content="index, follow">';
});

describe('Error states — sidebar search', () => {
    const baseProps = {
        hiddenOnMobile: false,
        searchTerm: 'Ali',
        handleSearch: vi.fn(),
        searchInputRef: { current: null } as React.RefObject<HTMLInputElement | null>,
        handleAutocompleteSelect: vi.fn(),
        handleCompareToggle: vi.fn(),
        compareList: [] as Teacher[],
        isSearching: true,
        searchResults: [] as Teacher[],
        sortBy: 'reviews',
        setSortBy: vi.fn(),
        departmentFilter: '',
        setDepartmentFilter: vi.fn(),
        departments: [],
        loading: false,
        error: null,
        loadTeachers: vi.fn(),
        handleTeacherClick: vi.fn(),
        loadingMore: false,
        hasMore: false,
        loadMore: vi.fn(),
        teachers: [] as Teacher[],
        totalTeachersCount: 966,
    };

    it('shows error + Retry instead of "no matches" when search fails', () => {
        const retrySearch = vi.fn();
        render(<TeacherSidebar {...baseProps} displayTeachers={[]} searchError="Search could not load." retrySearch={retrySearch} />);
        expect(screen.getByRole('alert')).toHaveTextContent('Search could not load.');
        expect(screen.queryByText(/No teachers match/)).toBeNull();
        expect(screen.queryByText(/Found 0 teachers/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(retrySearch).toHaveBeenCalledTimes(1);
    });

    it('keeps provisional results visible with an error note above them', () => {
        render(<TeacherSidebar {...baseProps} displayTeachers={[TEACHER]} searchResults={[TEACHER]} searchError="Search could not load." retrySearch={vi.fn()} />);
        expect(screen.getByRole('alert')).toHaveTextContent('Search could not load.');
        expect(screen.getByText('Ali Harris')).toBeTruthy();
    });

    it('genuine zero matches still show the empty copy, no error', () => {
        render(<TeacherSidebar {...baseProps} displayTeachers={[]} searchError={null} retrySearch={vi.fn()} />);
        expect(screen.getByText(/No teachers match your search/)).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('Error states — teacher Q&A', () => {
    it('shows error + Retry instead of "No questions yet", and retry recovers', async () => {
        mockedApi.getTeacherQuestions
            .mockRejectedValueOnce(new Error('down'))
            .mockResolvedValueOnce({ data: [] });
        render(<QASection teacherId={53} teacherName="Ali Harris" />);
        expect(await screen.findByRole('alert')).toHaveTextContent(/Questions could not load/);
        expect(screen.queryByText('No questions yet')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(await screen.findByText('No questions yet')).toBeTruthy();
        expect(mockedApi.getTeacherQuestions).toHaveBeenCalledTimes(2);
    });
});

const renderDept = () => render(
    <MemoryRouter initialEntries={['/department/School%20of%20Science']}>
        <Routes><Route path="/department/:name" element={<DepartmentPage />} /></Routes>
    </MemoryRouter>
);
const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute('content');

describe('Error states — department page', () => {
    it('fetch failure shows error + Retry and does NOT set noindex', async () => {
        mockedApi.getTeachers.mockRejectedValue(new Error('down'));
        renderDept();
        expect(await screen.findByRole('alert')).toHaveTextContent(/Teachers could not load/);
        expect(screen.queryByText(/No teachers found/)).toBeNull();
        await waitFor(() => expect(robots()).toBe('index, follow'));
    });

    it('retry recovers and lists teachers', async () => {
        mockedApi.getTeachers
            .mockRejectedValueOnce(new Error('down'))
            .mockResolvedValueOnce(pageOf([TEACHER]));
        renderDept();
        fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
        expect(await screen.findByText('Ali Harris')).toBeTruthy();
        expect(robots()).toBe('index, follow');
    });

    it('genuinely empty department still gets noindex', async () => {
        mockedApi.getTeachers.mockResolvedValue(pageOf([]));
        renderDept();
        expect(await screen.findByText(/No teachers found in this department/)).toBeTruthy();
        await waitFor(() => expect(robots()).toBe('noindex, nofollow'));
    });
});

describe('Error states — course page', () => {
    it('fetch failure shows error + Retry, retry recovers', async () => {
        mockedApi.getTeachers
            .mockRejectedValueOnce(new Error('down'))
            .mockResolvedValueOnce(pageOf([TEACHER]));
        render(
            <MemoryRouter initialEntries={['/course/Calculus']}>
                <Routes><Route path="/course/:name" element={<CoursePage />} /></Routes>
            </MemoryRouter>
        );
        expect(await screen.findByRole('alert')).toHaveTextContent(/Teachers could not load/);
        expect(screen.queryByText(/No teachers found for course/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
        expect(await screen.findByText('Ali Harris')).toBeTruthy();
    });
});
