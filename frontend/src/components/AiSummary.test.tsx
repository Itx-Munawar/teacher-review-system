import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import AiSummary from './AiSummary';

const mockedApi = vi.hoisted(() => ({ getTeacherSummary: vi.fn() }));
vi.mock('../services/api', () => mockedApi);

const summary = (overrides: Record<string, unknown> = {}) => ({
    data: {
        available: true,
        ratings: { attendance: 4, teaching: 9, grading: 8, support: 7, workload: 5, punctuality: null },
        pros: ['Explains concepts clearly', 'Fair grading', 'Repeats the topic if students ask'],
        cons: ['Strict attendance', 'Assignments are frequent and tough'],
        review_count: 12,
        generated_at: '2026-12-16T10:00:00.000Z',
        ...overrides,
    },
});

beforeEach(() => { vi.clearAllMocks(); });

describe('AiSummary minimal card', () => {
    it('renders only header, ratings, pros/cons and footer', async () => {
        mockedApi.getTeacherSummary.mockResolvedValue(summary());
        const { container } = render(<div className="teacher-detail"><AiSummary teacherId={937} reviewCount={12} /></div>);
        expect(await screen.findByText('AI Summary')).toBeTruthy();
        expect(screen.getByText('Based on 12 reviews')).toBeTruthy();
        // Ratings with scores; null category (punctuality) is hidden.
        expect(screen.getByText('Attendance')).toBeTruthy();
        expect(screen.getByText('4/10')).toBeTruthy();
        expect(screen.getByText('Teaching clarity')).toBeTruthy();
        expect(screen.getByText('9/10')).toBeTruthy();
        expect(screen.getByText('Grading fairness')).toBeTruthy();
        expect(screen.getByText('Supportiveness')).toBeTruthy();
        expect(screen.getByText('Manageable workload')).toBeTruthy();
        expect(screen.queryByText('Punctuality')).toBeNull();
        expect(screen.getByRole('meter', { name: 'Attendance: 4 out of 10' })).toBeTruthy();
        // Pros / cons panels with counts.
        expect(screen.getByText('What students like')).toBeTruthy();
        expect(screen.getByText('Explains concepts clearly')).toBeTruthy();
        expect(screen.getByText('Concerns')).toBeTruthy();
        expect(screen.getByText('Strict attendance')).toBeTruthy();
        // Dropped info stays dropped.
        expect(screen.queryByText(/Strong data|Moderate data|Limited data/)).toBeNull();
        expect(screen.queryByText('What students say')).toBeNull();
        expect(screen.queryByText(/16 Dec 2026/)).toBeNull();
        expect(container.querySelector('.ai-summary-verdict')).toBeNull();
        expect(container.querySelector('.ai-summary-key-points')).toBeNull();
        expect(container.querySelector('.ai-summary-fit')).toBeNull();
        expect(screen.getByText(/AI-generated from student reviews/)).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Read reviews' }).getAttribute('href')).toBe('#student-reviews');
    });

    it('old cached summaries without ratings show pros/cons only', async () => {
        mockedApi.getTeacherSummary.mockResolvedValue(summary({
            ratings: undefined,
            verdict: 'Clear concepts and fair grading.',
            overview: 'Most students are happy with the teaching.',
            key_points: ['Concepts are explained clearly'],
            best_for: 'Students who attend regularly',
            watch_out: 'Short attendance can cause problems',
        }));
        const { container } = render(<AiSummary teacherId={1} reviewCount={12} />);
        expect(await screen.findByText('What students like')).toBeTruthy();
        expect(screen.getByText('Concerns')).toBeTruthy();
        expect(container.querySelector('.ai-summary-ratings')).toBeNull();
        expect(screen.queryByText('Clear concepts and fair grading.')).toBeNull();
        expect(screen.queryByText('Most students are happy with the teaching.')).toBeNull();
        expect(screen.queryByText('Best for')).toBeNull();
        expect(screen.queryByText('Watch out')).toBeNull();
    });

    it('all-null ratings hide the ratings block; out-of-range scores clamp', async () => {
        mockedApi.getTeacherSummary.mockResolvedValue(summary({
            ratings: { attendance: null, teaching: null, grading: null, support: null, workload: null, punctuality: null },
        }));
        const { container, unmount } = render(<AiSummary teacherId={1} reviewCount={12} />);
        expect(await screen.findByText('What students like')).toBeTruthy();
        expect(container.querySelector('.ai-summary-ratings')).toBeNull();
        unmount();
        mockedApi.getTeacherSummary.mockResolvedValue(summary({ ratings: { teaching: 14, grading: -2 } }));
        render(<AiSummary teacherId={1} reviewCount={12} />);
        expect(await screen.findByText('10/10')).toBeTruthy();
        expect(screen.getByText('0/10')).toBeTruthy();
    });

    it('shows the loading skeleton with the minimal header', () => {
        mockedApi.getTeacherSummary.mockReturnValue(new Promise(() => undefined));
        render(<AiSummary teacherId={1} reviewCount={5} />);
        expect(screen.getByLabelText('AI summary loading')).toBeTruthy();
        expect(screen.getByText('AI Summary')).toBeTruthy();
        expect(screen.queryByText('What students say')).toBeNull();
    });

    it('renders nothing below the minimum review count', () => {
        const { container } = render(<AiSummary teacherId={1} reviewCount={2} />);
        expect(container.firstChild).toBeNull();
        expect(mockedApi.getTeacherSummary).not.toHaveBeenCalled();
    });
});
