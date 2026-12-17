import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ReviewSharePrompt from './ReviewSharePrompt';
import { SITE_URL } from '../utils/siteUrl';

beforeEach(() => {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    Object.assign(navigator, { clipboard: { writeText: vi.fn(() => Promise.resolve()) } });
});

describe('ReviewSharePrompt', () => {
    it('shows the success line and asks classmates to review', () => {
        render(<ReviewSharePrompt teacherId={53} teacherName="Ali Harris" message="Thank you. Your review of Ali Harris has been received." />);
        expect(screen.getByText(/Thank you\. Your review of Ali Harris/)).toBeTruthy();
        expect(screen.getByRole('heading', { name: 'Ask classmates to review' })).toBeTruthy();
    });

    it('WhatsApp link shares the teacher page with the review ask, encoded', () => {
        render(<ReviewSharePrompt teacherId={53} teacherName="Ali Harris" />);
        const link = screen.getByRole('link', { name: /Share on WhatsApp/ });
        const expected = `https://wa.me/?text=${encodeURIComponent(`Review Ali Harris on UMT Teacher Reviews ${SITE_URL}/teacher/53`)}`;
        expect(link.getAttribute('href')).toBe(expected);
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')).toContain('noopener');
    });

    it('copy-link copies the teacher URL and shows copied feedback', async () => {
        render(<ReviewSharePrompt teacherId={53} teacherName="Ali Harris" />);
        fireEvent.click(screen.getByRole('button', { name: /Copy link/ }));
        expect(await screen.findByRole('button', { name: /Copied!/ })).toBeTruthy();
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${SITE_URL}/teacher/53`);
        expect(screen.getByText('Link copied to clipboard.')).toBeTruthy();
    });

    it('is dismissible and notifies the parent', async () => {
        const onDismiss = vi.fn();
        render(<ReviewSharePrompt teacherId={53} teacherName="Ali Harris" message="Thank you." onDismiss={onDismiss} />);
        fireEvent.click(screen.getByRole('button', { name: 'Dismiss share prompt' }));
        await waitFor(() => expect(screen.queryByText('Ask classmates to review')).toBeNull());
        expect(onDismiss).toHaveBeenCalledTimes(1);
    });
});
