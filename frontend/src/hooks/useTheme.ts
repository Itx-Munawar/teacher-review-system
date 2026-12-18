import { useCallback, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'trs-theme';
const THEME_EVENT = 'trs-theme-change';

/** The user's saved choice, or null when they have never toggled. */
export function storedTheme(): Theme | null {
    try {
        const value = window.localStorage.getItem(THEME_STORAGE_KEY);
        return value === 'dark' || value === 'light' ? value : null;
    } catch {
        return null;
    }
}

export function systemTheme(): Theme {
    return typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
}

/**
 * Initial theme: saved choice first, then the value the no-flash inline
 * script in index.html already put on <html>, then the system preference.
 */
export function initialTheme(): Theme {
    const stored = storedTheme();
    if (stored) return stored;
    const painted = typeof document !== 'undefined'
        ? document.documentElement.dataset.theme
        : undefined;
    if (painted === 'dark' || painted === 'light') return painted;
    return systemTheme();
}

/** Reflect a theme on <html> (and the browser chrome colour) without saving it. */
export function applyTheme(theme: Theme): void {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0e1320' : '#182c5b');
}

export function useTheme(): { theme: Theme; toggleTheme: () => void; setTheme: (t: Theme) => void } {
    const [theme, setThemeState] = useState<Theme>(initialTheme);

    // Keep <html> in sync (also covers the first mount after the inline script).
    useEffect(() => { applyTheme(theme); }, [theme]);

    // Follow the OS while the user has not made an explicit choice.
    useEffect(() => {
        if (typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onChange = (e: MediaQueryListEvent) => {
            if (!storedTheme()) setThemeState(e.matches ? 'dark' : 'light');
        };
        mq.addEventListener?.('change', onChange);
        return () => mq.removeEventListener?.('change', onChange);
    }, []);

    // Stay in sync across tabs and if a second toggle is ever mounted.
    useEffect(() => {
        const onEvent = (e: Event) => {
            const next = (e as CustomEvent<Theme>).detail;
            if (next === 'dark' || next === 'light') setThemeState(next);
        };
        const onStorage = (e: StorageEvent) => {
            if (e.key === THEME_STORAGE_KEY && (e.newValue === 'dark' || e.newValue === 'light')) {
                setThemeState(e.newValue);
            }
        };
        window.addEventListener(THEME_EVENT, onEvent);
        window.addEventListener('storage', onStorage);
        return () => {
            window.removeEventListener(THEME_EVENT, onEvent);
            window.removeEventListener('storage', onStorage);
        };
    }, []);

    const setTheme = useCallback((next: Theme) => {
        try { window.localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* private mode */ }
        setThemeState(next);
        window.dispatchEvent(new CustomEvent<Theme>(THEME_EVENT, { detail: next }));
    }, []);

    const toggleTheme = useCallback(() => {
        setTheme(theme === 'dark' ? 'light' : 'dark');
    }, [theme, setTheme]);

    return { theme, toggleTheme, setTheme };
}

export default useTheme;
