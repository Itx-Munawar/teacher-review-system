import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { StarRating, StarRatingInput, TeacherRatingLine } from './StarRating';

describe('StarRating display', () => {
    it('renders with an accessible label and half-star clip width', () => {
        const { container } = render(<StarRating value={4.5} />);
        expect(screen.getByRole('img', { name: 'Rated 4.5 out of 5' })).toBeTruthy();
        const clip = container.querySelector('.star-rating-clip') as HTMLElement;
        expect(clip.style.width).toBe('90%');
    });

    it('clamps out-of-range values', () => {
        const { container } = render(<StarRating value={7} label="x" />);
        expect((container.querySelector('.star-rating-clip') as HTMLElement).style.width).toBe('100%');
    });
});

describe('TeacherRatingLine', () => {
    it('shows avg and count when ratings exist', () => {
        render(<TeacherRatingLine avgQuality={4.5} ratingCount={12} />);
        expect(screen.getByText('4.5')).toBeTruthy();
        expect(screen.getByText('(12)')).toBeTruthy();
        expect(screen.getByLabelText(/Teaching quality 4\.5 out of 5 from 12 ratings/)).toBeTruthy();
    });

    it('renders nothing without ratings (snapshot/old data)', () => {
        const { container, rerender } = render(<TeacherRatingLine avgQuality={null} ratingCount={0} />);
        expect(container.firstChild).toBeNull();
        rerender(<TeacherRatingLine />);
        expect(container.firstChild).toBeNull();
        rerender(<TeacherRatingLine avgQuality={4.5} ratingCount={0} />);
        expect(container.firstChild).toBeNull();
    });
});

describe('StarRatingInput', () => {
    const words = ['Poor', 'Below average', 'Average', 'Good', 'Excellent'] as const;
    const setup = (value: number | null = null) => {
        const onChange = vi.fn();
        render(
            <StarRatingInput
                label="Teaching quality"
                name="quality-rating"
                value={value}
                onChange={onChange}
                words={[...words]}
            />
        );
        return { onChange };
    };

    it('picking a star reports it and marks it checked', () => {
        const { onChange } = setup();
        fireEvent.click(screen.getByRole('radio', { name: /4 stars — Good/ }));
        expect(onChange).toHaveBeenCalledWith(4);
    });

    it('tapping the selected star again clears it', () => {
        const { onChange } = setup(3);
        expect(screen.getByRole('radio', { name: /3 stars/ }).getAttribute('aria-checked')).toBe('true');
        fireEvent.click(screen.getByRole('radio', { name: /3 stars/ }));
        expect(onChange).toHaveBeenCalledWith(null);
    });

    it('arrow keys move the selection', () => {
        const { onChange } = setup(2);
        fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowRight' });
        expect(onChange).toHaveBeenCalledWith(3);
        fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'End' });
        expect(onChange).toHaveBeenCalledWith(5);
    });

    it('shows the word for the selected value', () => {
        setup(5);
        expect(screen.getByText('Excellent')).toBeTruthy();
    });
});
