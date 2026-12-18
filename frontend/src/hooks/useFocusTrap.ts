import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTORS = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'textarea:not([disabled])',
    'select:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

/** True when the element (or an ancestor) is removed from layout by CSS. */
function isHiddenByCss(el: HTMLElement): boolean {
    let node: HTMLElement | null = el;
    while (node) {
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') return true;
        node = node.parentElement;
    }
    return false;
}

/**
 * Focus trap for modal dialogs. While active: body scroll is locked, focus
 * moves to the container (tabIndex={-1} required), Tab/Shift+Tab cycle
 * inside, Escape calls `onEscape` when given, and focus returns to the
 * element that opened the dialog when the trap deactivates/unmounts.
 */
export function useFocusTrap(isActive: boolean, onEscape?: () => void) {
    const containerRef = useRef<HTMLDivElement>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);
    const onEscapeRef = useRef(onEscape);
    onEscapeRef.current = onEscape;

    useEffect(() => {
        if (!isActive) return;

        // Lock body scroll while modal is open (prevents background scrolling on mobile)
        document.body.style.overflow = 'hidden';
        document.body.style.touchAction = 'none';
        return () => {
            document.body.style.overflow = '';
            document.body.style.touchAction = '';
        };
    }, [isActive]);

    useEffect(() => {
        if (!isActive) return;

        // Store the element that had focus before the trap
        previousFocusRef.current = document.activeElement as HTMLElement;

        // Focus the container itself, NOT the first input. Auto-focusing an
        // input pops open the mobile keyboard before the user has chosen a
        // field. With the container focused, the keyboard stays hidden until
        // the user taps a field. (Container needs tabIndex={-1} to be focusable.)
        const timer = setTimeout(() => {
            containerRef.current?.focus();
        }, 50);

        return () => {
            clearTimeout(timer);
            // Restore focus when trap is deactivated (if the opener is gone,
            // focus simply falls back to <body>).
            if (previousFocusRef.current?.isConnected) {
                previousFocusRef.current.focus();
            }
        };
    }, [isActive]);

    useEffect(() => {
        if (!isActive) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (onEscapeRef.current) {
                    e.preventDefault();
                    onEscapeRef.current();
                }
                return;
            }
            if (e.key !== 'Tab' || !containerRef.current) return;

            // Skip controls CSS has hidden (e.g. the review form renders both
            // the mobile and desktop course pickers; only one is visible).
            // Focusing a display:none element silently fails and breaks the cycle.
            const focusable = Array.from(
                containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTORS),
            ).filter((el) => !isHiddenByCss(el));
            if (focusable.length === 0) {
                e.preventDefault();
                containerRef.current.focus();
                return;
            }

            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement as HTMLElement | null;
            const inside = active !== null && containerRef.current.contains(active);

            if (!inside) {
                // Focus somehow escaped the dialog: pull it back in.
                e.preventDefault();
                (e.shiftKey ? last : first).focus();
            } else if (e.shiftKey && (active === first || active === containerRef.current)) {
                // Shift+Tab from the first control, or from the container
                // itself (initial focus), wraps to the last control.
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && active === last) {
                e.preventDefault();
                first.focus();
            }
            // Otherwise let Tab move naturally: from the container it reaches
            // the first control, and between controls DOM order stays inside.
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isActive]);

    // Track the mobile keyboard via visualViewport and expose its height as a
    // CSS variable (--kb-height). Sticky bottom buttons use it to sit exactly
    // above the keyboard instead of being covered or floating mid-screen.
    useEffect(() => {
        if (!isActive || !window.visualViewport) return;
        const vv = window.visualViewport;
        const root = document.documentElement;
        const update = () => {
            const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
            root.style.setProperty('--kb-height', `${Math.round(kb)}px`);
        };
        update();
        vv.addEventListener('resize', update);
        vv.addEventListener('scroll', update);
        return () => {
            vv.removeEventListener('resize', update);
            vv.removeEventListener('scroll', update);
            root.style.setProperty('--kb-height', '0px');
        };
    }, [isActive]);

    return containerRef;
}
