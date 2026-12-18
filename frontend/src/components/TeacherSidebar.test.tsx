import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import TeacherSidebar from './TeacherSidebar';
import type { Teacher } from '../types';

const baseProps = {
    hiddenOnMobile: false,
    searchTerm: '',
    handleSearch: vi.fn(),
    searchInputRef: { current: null } as React.RefObject<HTMLInputElement | null>,
    handleAutocompleteSelect: vi.fn(),
    handleCompareToggle: vi.fn(),
    compareList: [] as Teacher[],
    isSearching: false,
    searchResults: [] as Teacher[],
    sortBy: 'reviews',
    setSortBy: vi.fn(),
    departmentFilter: '',
    setDepartmentFilter: vi.fn(),
    loading: false,
    error: null,
    loadTeachers: vi.fn(),
    handleTeacherClick: vi.fn(),
    loadingMore: false,
    hasMore: false,
    loadMore: vi.fn(),
    totalTeachersCount: 2,
};

describe('TeacherSidebar — junk departments', () => {
    it('excludes junk departments from the filter dropdown (snapshot-fed lists included)', () => {
        const departments = [
            { department: 'School of Science', teacher_count: 76 },
            { department: 'journals', teacher_count: 1 },
            { department: 'No idea', teacher_count: 1 },
            { department: 'Visiting', teacher_count: 1 },
            { department: 'University of Management and Technology', teacher_count: 1 },
            { department: 'UMT Sialkot Campus', teacher_count: 137 },
        ];
        render(
            <TeacherSidebar
                {...baseProps}
                departments={departments}
                displayTeachers={[]}
                teachers={[]}
            />,
        );
        const select = screen.getByLabelText('Filter by department') as HTMLSelectElement;
        const options = Array.from(select.options).map((o) => o.textContent);
        expect(options).toEqual([
            'All departments',
            'School of Science (76)',
            'UMT Sialkot Campus (137)',
        ]);
    });

    it('shows a dash instead of a junk department on the teacher card', () => {
        const displayTeachers: Teacher[] = [
            { id: 1, name: 'Ali Raza', department: 'Visiting', review_count: 0 },
            { id: 2, name: 'Sara Khan', department: 'School of Science', review_count: 2 },
        ];
        render(
            <TeacherSidebar
                {...baseProps}
                departments={[]}
                displayTeachers={displayTeachers}
                teachers={displayTeachers}
            />,
        );
        expect(screen.queryByText('Visiting')).toBeNull();
        expect(screen.getByText('—')).toBeTruthy();
        expect(screen.getByText('School of Science')).toBeTruthy();
    });
});
