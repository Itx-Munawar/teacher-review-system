import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ThemeToggle from './ThemeToggle';
import { initialTheme, THEME_STORAGE_KEY } from '../hooks/useTheme';

function mockSystemDark(dark: boolean) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: dark && query.includes('dark'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
    }));
}

describe('theme toggle', () => {
    beforeEach(() => {
        window.localStorage.clear();
        delete document.documentElement.dataset.theme;
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it('starts from the system preference when nothing is saved', () => {
        mockSystemDark(true);
        expect(initialTheme()).toBe('dark');
        render(<ThemeToggle />);
        expect(document.documentElement.dataset.theme).toBe('dark');
        expect(screen.getByRole('button', { name: 'Switch to light mode' })).toBeInTheDocument();
        // Merely following the system must not write a saved choice.
        expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    });

    it('starts light when the system prefers light', () => {
        mockSystemDark(false);
        render(<ThemeToggle />);
        expect(document.documentElement.dataset.theme).toBe('light');
        expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('toggling persists the choice and flips data-theme', () => {
        mockSystemDark(false);
        render(<ThemeToggle />);
        fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }));
        expect(document.documentElement.dataset.theme).toBe('dark');
        expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
        expect(screen.getByRole('button', { name: 'Switch to light mode' })).toHaveAttribute('aria-pressed', 'true');

        fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
        expect(document.documentElement.dataset.theme).toBe('light');
        expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    });

    it('a saved choice beats the system preference', () => {
        mockSystemDark(true);
        window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
        expect(initialTheme()).toBe('light');
        render(<ThemeToggle />);
        expect(document.documentElement.dataset.theme).toBe('light');
    });
});
