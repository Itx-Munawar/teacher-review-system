import { act, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InstallPrompt, { INSTALL_DISMISS_KEY, INSTALLED_KEY, INSTALL_VISIT_DELAY_MS } from './InstallPrompt';

const setUA = (ua: string) => Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';

const mockMatchMedia = (standalone: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
        matches: standalone && q.includes('standalone'), media: q,
        addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn(),
    }));
};

describe('InstallPrompt on phones', () => {
    beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); mockMatchMedia(false); });
    afterEach(() => { vi.useRealTimers(); });

    it('shows to a phone visitor who has not installed, after a short wait', () => {
        setUA(ANDROID);
        render(<InstallPrompt trigger="visit" />);
        expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS); });
        expect(screen.getByRole('region', { name: /install/i })).toBeTruthy();
    });

    it('offers a one-tap Install button when the browser allows it', () => {
        setUA(ANDROID);
        render(<InstallPrompt trigger="visit" />);
        const ev = new Event('beforeinstallprompt') as Event & { prompt?: unknown; userChoice?: unknown };
        ev.prompt = vi.fn().mockResolvedValue(undefined);
        ev.userChoice = Promise.resolve({ outcome: 'accepted' });
        act(() => { window.dispatchEvent(ev); vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS); });
        expect(screen.getByRole('button', { name: 'Install' })).toBeTruthy();
    });

    it('never shows on desktop for the visit trigger', () => {
        setUA(DESKTOP);
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
    });

    it('never shows when already opened as the installed app', () => {
        setUA(ANDROID); mockMatchMedia(true);
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
    });

    it('"Not now" keeps it away for a week', () => {
        setUA(ANDROID);
        const { unmount } = render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS); });
        fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
        expect(localStorage.getItem(INSTALL_DISMISS_KEY)).toBeTruthy();
        unmount();
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
    });

    it('stays away once installed', () => {
        setUA(ANDROID); localStorage.setItem(INSTALLED_KEY, '1');
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(screen.queryByRole('region', { name: /install/i })).toBeNull();
    });
});
