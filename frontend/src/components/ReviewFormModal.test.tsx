import React, { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ReviewFormModal from './ReviewFormModal';
import type { TeacherDetail } from '../types';

vi.mock('../services/api', () => ({
    getApprovedCustomCourses: vi.fn().mockResolvedValue({ data: { courses: [] } }),
    suggestCustomCourse: vi.fn().mockResolvedValue({}),
}));

const teacher = {
    id: 937,
    name: 'Waqar Ashiq',
    department: 'School of Systems and Technology',
    review_count: 12,
    reviews: [],
    total_reviews: 12,
} as TeacherDetail;

/** Stateful harness mirroring how App owns the form state. */
const Harness: React.FC<{ onSubmit: (e: React.FormEvent) => void }> = ({ onSubmit }) => {
    const [comment, setComment] = useState('');
    const [name, setName] = useState('');
    const [courses, setCourses] = useState<string[]>([]);
    const [quality, setQuality] = useState<number | null>(null);
    const [attendance, setAttendance] = useState<number | null>(null);
    const [grading, setGrading] = useState<number | null>(null);
    return (
        <ReviewFormModal
            selectedTeacher={teacher}
            reviewComment={comment}
            setReviewComment={setComment}
            reviewUserName={name}
            setReviewUserName={setName}
            reviewCourses={courses}
            setReviewCourses={setCourses}
            qualityRating={quality}
            setQualityRating={setQuality}
            attendanceRating={attendance}
            setAttendanceRating={setAttendance}
            gradingRating={grading}
            setGradingRating={setGrading}
            reviewError=""
            submitting={false}
            onSubmit={(e) => {
                e.preventDefault();
                (onSubmit as (payload: unknown) => void)({ quality, attendance, grading, comment });
            }}
            onClose={() => {}}
        />
    );
};

describe('ReviewFormModal fast flow', () => {
    it('shows three star rows first with rating words', () => {
        render(<Harness onSubmit={vi.fn()} />);
        expect(screen.getByText('Rate this teacher')).toBeTruthy();
        expect(screen.getByText('Teaching quality')).toBeTruthy();
        expect(screen.getByRole('radiogroup', { name: 'Attendance' })).toBeTruthy();
        expect(screen.getByRole('radiogroup', { name: 'Grading' })).toBeTruthy();
        expect(screen.getByRole('radio', { name: /5 stars — Very flexible/ })).toBeTruthy();
        expect(screen.getByRole('radio', { name: /5 stars — Very generous/ })).toBeTruthy();
        expect(screen.getByRole('radio', { name: /5 stars — Excellent/ })).toBeTruthy();
        expect(screen.getByText(/Takes about a minute/)).toBeTruthy();
    });

    it('submit carries the picked ratings', () => {
        const onSubmit = vi.fn();
        render(<Harness onSubmit={onSubmit} />);
        fireEvent.click(screen.getByRole('radio', { name: /5 stars — Excellent/ }));
        fireEvent.click(screen.getByRole('radio', { name: /2 stars — Strict/ }));
        fireEvent.click(screen.getByRole('radio', { name: /4 stars — Generous/ }));
        fireEvent.change(screen.getByPlaceholderText(/One or two lines is enough/), {
            target: { value: 'Clear lectures, fair grading.' },
        });
        fireEvent.click(screen.getByRole('button', { name: /Submit for review/ }));
        expect(onSubmit).toHaveBeenCalledWith({
            quality: 5,
            attendance: 2,
            grading: 4,
            comment: 'Clear lectures, fair grading.',
        });
    });

    it('submit still works without stars (ratings optional)', () => {
        const onSubmit = vi.fn();
        render(<Harness onSubmit={onSubmit} />);
        fireEvent.change(screen.getByPlaceholderText(/One or two lines is enough/), {
            target: { value: 'Good teacher overall.' },
        });
        fireEvent.click(screen.getByRole('button', { name: /Submit for review/ }));
        expect(onSubmit).toHaveBeenCalledWith({ quality: null, attendance: null, grading: null, comment: 'Good teacher overall.' });
    });
});
