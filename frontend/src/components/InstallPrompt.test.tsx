import { act, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InstallPrompt, {
    INSTALL_AUTO_HIDE_MS, INSTALL_DISMISS_KEY, INSTALL_OPEN_BODY_CLASS, INSTALLED_KEY, INSTALL_VISIT_DELAY_MS,
    __resetInstallPromptForTests, isInAppBrowser,
} from './InstallPrompt';

const ORIGINAL_UA = navigator.userAgent;
const setUA = (ua: string) => Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36';
const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const WHATSAPP_ANDROID = 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 WhatsApp/2.24';
const FACEBOOK_ANDROID = 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/480.0]';
const INSTAGRAM_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0';

const mockMatchMedia = (standalone: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
        matches: standalone && q.includes('standalone'), media: q,
        addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn(),
    }));
};

type FakePromptEvent = Event & { prompt: ReturnType<typeof vi.fn>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
const firePrompt = (outcome: 'accepted' | 'dismissed' = 'accepted') => {
    const ev = new Event('beforeinstallprompt', { cancelable: true }) as FakePromptEvent;
    ev.prompt = vi.fn().mockResolvedValue(undefined);
    ev.userChoice = Promise.resolve({ outcome });
    act(() => { window.dispatchEvent(ev); });
    return ev;
};
const region = () => screen.queryByRole('region', { name: /install/i });

describe('InstallPrompt on phones', () => {
    beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); mockMatchMedia(false); __resetInstallPromptForTests(); });
    afterEach(() => { vi.useRealTimers(); setUA(ORIGINAL_UA); __resetInstallPromptForTests(); document.body.classList.remove(INSTALL_OPEN_BODY_CLASS); });

    it('on Android, shows only once Chrome actually offers an install', () => {
        setUA(ANDROID);
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        // No beforeinstallprompt: no card with wrong "tap the menu" steps.
        expect(region()).toBeNull();
        firePrompt();
        expect(region()).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Install' })).toBeTruthy();
    });

    it('waits a moment before showing', () => {
        setUA(ANDROID);
        firePrompt();
        render(<InstallPrompt trigger="visit" />);
        expect(region()).toBeNull();
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS); });
        expect(region()).toBeTruthy();
    });

    it('on iPhone Safari, shows the Add to Home Screen steps', () => {
        setUA(IPHONE_SAFARI);
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS); });
        expect(screen.getByText(/Add to Home Screen/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Install' })).toBeNull();
    });

    it.each([
        ['WhatsApp', WHATSAPP_ANDROID],
        ['Facebook', FACEBOOK_ANDROID],
        ['Instagram', INSTAGRAM_IPHONE],
    ])('never shows inside the %s in-app browser', (_name, ua) => {
        setUA(ua);
        expect(isInAppBrowser(ua)).toBe(true);
        firePrompt();
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(region()).toBeNull();
    });

    it('Install → accepted: remembers it is installed and goes away', async () => {
        setUA(ANDROID);
        const ev = firePrompt('accepted');
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS); });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Install' })); });
        expect(ev.prompt).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(INSTALLED_KEY)).toBe('1');
        expect(localStorage.getItem(INSTALL_DISMISS_KEY)).toBeNull();
        expect(region()).toBeNull();
    });

    it('Install → dismissed: counts as "Not now"', async () => {
        setUA(ANDROID);
        firePrompt('dismissed');
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS); });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Install' })); });
        expect(localStorage.getItem(INSTALLED_KEY)).toBeNull();
        expect(localStorage.getItem(INSTALL_DISMISS_KEY)).toBeTruthy();
        expect(region()).toBeNull();
    });

    it('remembers an install from the browser menu even when the card is not on screen', () => {
        setUA(ANDROID);
        act(() => { window.dispatchEvent(new Event('appinstalled')); });
        expect(localStorage.getItem(INSTALLED_KEY)).toBe('1');
        firePrompt();
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(region()).toBeNull();
    });

    it('hides itself after a while without counting as "Not now"', () => {
        setUA(ANDROID);
        firePrompt();
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS); });
        expect(region()).toBeTruthy();
        expect(document.body.classList.contains(INSTALL_OPEN_BODY_CLASS)).toBe(true);
        act(() => { vi.advanceTimersByTime(INSTALL_AUTO_HIDE_MS); });
        expect(region()).toBeNull();
        expect(document.body.classList.contains(INSTALL_OPEN_BODY_CLASS)).toBe(false);
        expect(localStorage.getItem(INSTALL_DISMISS_KEY)).toBeNull();
    });

    it('never shows on desktop for the visit trigger', () => {
        setUA(DESKTOP);
        firePrompt();
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(region()).toBeNull();
    });

    it('never shows when already opened as the installed app', () => {
        setUA(ANDROID); mockMatchMedia(true);
        firePrompt();
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(region()).toBeNull();
    });

    it('"Not now" keeps it away for a week', () => {
        setUA(ANDROID);
        firePrompt();
        const { unmount } = render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS); });
        fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
        expect(localStorage.getItem(INSTALL_DISMISS_KEY)).toBeTruthy();
        unmount();
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(region()).toBeNull();
    });

    it('stays away once installed', () => {
        setUA(ANDROID); localStorage.setItem(INSTALLED_KEY, '1');
        firePrompt();
        render(<InstallPrompt trigger="visit" />);
        act(() => { vi.advanceTimersByTime(INSTALL_VISIT_DELAY_MS * 2); });
        expect(region()).toBeNull();
    });

    it('after a review, still shows straight away on any device', () => {
        setUA(DESKTOP);
        render(<InstallPrompt />);
        act(() => { vi.advanceTimersByTime(0); });
        expect(region()).toBeTruthy();
    });
});
