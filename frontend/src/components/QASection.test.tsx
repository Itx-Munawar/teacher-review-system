import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import QASection from './QASection';

const mockedApi = vi.hoisted(() => ({
    getTeacherQuestions: vi.fn(),
    submitQuestion: vi.fn(),
    submitAnswer: vi.fn(),
}));
vi.mock('../services/api', () => mockedApi);

const unanswered = {
    id: 1,
    question: 'Is attendance strict?',
    created_at: '2026-12-01T10:00:00.000Z',
    answers: [],
};
const answered = {
    id: 2,
    question: 'How is the grading?',
    created_at: '2026-12-02T10:00:00.000Z',
    answers: [{ id: 9, answer: 'Fair, mostly from quizzes.', created_at: '2026-12-03T10:00:00.000Z' }],
};

beforeEach(() => {
    vi.clearAllMocks();
});

describe('QASection collapse', () => {
    it('with only unanswered questions, hides the list behind a compact ask entry', async () => {
        mockedApi.getTeacherQuestions.mockResolvedValue({ data: [unanswered] });
        const { container } = render(<QASection teacherId={53} teacherName="Ali Harris" />);

        const ask = await screen.findByRole('button', { name: /Ask a question/ });
        expect(container.querySelector('.qa-section-compact')).toBeTruthy();
        expect(screen.queryByText('Is attendance strict?')).toBeNull();
        expect(container.querySelector('.qa-list')).toBeNull();

        // The entry expands the ask form.
        fireEvent.click(ask);
        expect(screen.getByRole('textbox', { name: 'Your question' })).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Send question' })).toBeTruthy();
    });

    it('with no questions at all, shows the compact entry and a short note', async () => {
        mockedApi.getTeacherQuestions.mockResolvedValue({ data: [] });
        const { container } = render(<QASection teacherId={53} teacherName="Ali Harris" />);
        expect(await screen.findByText('No questions yet')).toBeTruthy();
        expect(container.querySelector('.qa-section-compact')).toBeTruthy();
        expect(screen.getByRole('button', { name: /Ask a question/ })).toBeTruthy();
    });

    it('with an answered question, shows answered and unanswered as before', async () => {
        mockedApi.getTeacherQuestions.mockResolvedValue({ data: [answered, unanswered] });
        const { container } = render(<QASection teacherId={53} teacherName="Ali Harris" />);
        expect(await screen.findByText('How is the grading?')).toBeTruthy();
        expect(screen.getByText('Fair, mostly from quizzes.')).toBeTruthy();
        expect(screen.getByText('Is attendance strict?')).toBeTruthy();
        expect(container.querySelector('.qa-section-compact')).toBeNull();
        expect(screen.getAllByRole('button', { name: /Answer/ }).length).toBeGreaterThan(0);
    });

    it('keeps the loading state while questions load', () => {
        mockedApi.getTeacherQuestions.mockReturnValue(new Promise(() => {}));
        render(<QASection teacherId={53} teacherName="Ali Harris" />);
        expect(screen.getByLabelText('Loading questions')).toBeTruthy();
    });

    it('keeps the load-error state with Retry, not the compact entry', async () => {
        mockedApi.getTeacherQuestions.mockRejectedValue(new Error('down'));
        const { container } = render(<QASection teacherId={53} teacherName="Ali Harris" />);
        expect(await screen.findByRole('alert')).toHaveTextContent(/Questions could not load/);
        expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
        expect(container.querySelector('.qa-section-compact')).toBeNull();
    });

    it('asking from the compact entry posts and keeps the success line visible', async () => {
        mockedApi.getTeacherQuestions.mockResolvedValue({ data: [unanswered] });
        mockedApi.submitQuestion.mockResolvedValue({ data: { pending: false } });
        render(<QASection teacherId={53} teacherName="Ali Harris" />);
        fireEvent.click(await screen.findByRole('button', { name: /Ask a question/ }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Your question' }), { target: { value: 'Are quizzes announced?' } });
        fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
        expect(await screen.findByText(/Question posted/)).toBeTruthy();
        expect(mockedApi.submitQuestion).toHaveBeenCalledWith({ teacher_id: 53, question: 'Are quizzes announced?' });
    });
});
