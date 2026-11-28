import React, { useEffect, useState } from 'react';
import Icon from './Icon';

interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const INSTALL_DISMISS_KEY = 'trs_install_dismissed_at';
export const INSTALLED_KEY = 'trs_installed';
/** After "Not now", stay quiet for this long. */
export const INSTALL_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
/** Phones: show almost straight away (just after the first paint). */
export const INSTALL_VISIT_DELAY_MS = 1200;
/** The card hides itself after this long. That is not a "Not now": it can come back next visit. */
export const INSTALL_AUTO_HIDE_MS = 15000;
/** Class on <body> while the card is on screen, so other floating bits (the cat's hello bubble) can step aside. */
export const INSTALL_OPEN_BODY_CLASS = 'install-prompt-open';

const markInstalled = () => {
    try { localStorage.setItem(INSTALLED_KEY, '1'); } catch { /* ignore */ }
};

// Chrome can fire these before React mounts (or while the card is not
// mounted at all), so listen as soon as the module loads.
let earlyPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<(e: BeforeInstallPromptEvent | null) => void>();
const setEarlyPrompt = (e: BeforeInstallPromptEvent | null) => {
    earlyPrompt = e;
    promptListeners.forEach((fn) => fn(e));
};
if (typeof window !== 'undefined') {
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        setEarlyPrompt(e as BeforeInstallPromptEvent);
    });
    // Installed from the browser menu or from our button: remember it for good,
    // even when this card is not on screen.
    window.addEventListener('appinstalled', () => {
        markInstalled();
        setEarlyPrompt(null);
    });
}

/** Test-only: forget any captured install event. */
export const __resetInstallPromptForTests = () => { earlyPrompt = null; };

const isStandalone = () => {
    try {
        if (window.matchMedia?.('(display-mode: standalone)').matches) return true;
        if (window.matchMedia?.('(display-mode: minimal-ui)').matches) return true;
    } catch { /* ignore */ }
    return Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
};

const isPhone = () => {
    if (/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)) return true;
    try { return Boolean(window.matchMedia?.('(pointer: coarse)').matches) && window.innerWidth <= 768; } catch { return false; }
};

/** WhatsApp / Facebook / Instagram in-app browsers and Android WebViews have no install option. */
export const isInAppBrowser = (ua = navigator.userAgent) => /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|; wv\)/i.test(ua);

const isIOS = (ua = navigator.userAgent) => /iphone|ipad|ipod/i.test(ua);
/** Real iOS Safari: the browser whose Share sheet has "Add to Home Screen". */
const isIOSSafari = (ua = navigator.userAgent) => isIOS(ua) && /safari/i.test(ua) && !/crios|fxios|edgios|opios|gsa\//i.test(ua) && !isInAppBrowser(ua);

const snoozedOrInstalled = () => {
    try {
        if (localStorage.getItem(INSTALLED_KEY)) return true;
        const at = Number(localStorage.getItem(INSTALL_DISMISS_KEY) || 0);
        return at > 0 && Date.now() - at < INSTALL_SNOOZE_MS;
    } catch { return false; }
};

interface InstallPromptProps {
    /** 'review': right after a review is sent (any device). 'visit': phones that haven't installed yet. */
    trigger?: 'review' | 'visit';
}

const InstallPrompt: React.FC<InstallPromptProps> = ({ trigger = 'review' }) => {
    const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(earlyPrompt);
    const [timeUp, setTimeUp] = useState(false);
    const [hidden, setHidden] = useState(false);
    const [eligible] = useState(() => {
        if (isStandalone() || snoozedOrInstalled() || isInAppBrowser()) return false;
        if (trigger === 'visit' && !isPhone()) return false;
        return true;
    });
    const ios = isIOS();

    useEffect(() => {
        if (!eligible) return undefined;
        const onPrompt = (e: BeforeInstallPromptEvent | null) => {
            setDeferredPrompt(e);
            try { if (localStorage.getItem(INSTALLED_KEY)) setHidden(true); } catch { /* ignore */ }
        };
        promptListeners.add(onPrompt);
        const show = window.setTimeout(() => setTimeUp(true), trigger === 'visit' ? INSTALL_VISIT_DELAY_MS : 0);
        return () => {
            window.clearTimeout(show);
            promptListeners.delete(onPrompt);
        };
    }, [eligible, trigger]);

    // On a visit, only show when there is something real to offer: Chrome's
    // one-tap install, or Safari's Share > Add to Home Screen on iPhone.
    const hasOffer = trigger === 'review' || Boolean(deferredPrompt) || isIOSSafari();
    const visible = eligible && timeUp && !hidden && hasOffer;

    // Hide by itself after a while, without counting as "Not now".
    useEffect(() => {
        if (!visible) return undefined;
        const t = window.setTimeout(() => setHidden(true), INSTALL_AUTO_HIDE_MS);
        return () => window.clearTimeout(t);
    }, [visible]);

    useEffect(() => {
        if (!visible) return undefined;
        document.body.classList.add(INSTALL_OPEN_BODY_CLASS);
        return () => document.body.classList.remove(INSTALL_OPEN_BODY_CLASS);
    }, [visible]);

    if (!visible) return null;

    const snooze = () => {
        try { localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())); } catch { /* ignore */ }
        setHidden(true);
    };

    const handleInstall = async () => {
        if (!deferredPrompt) return;
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        setEarlyPrompt(null);
        setDeferredPrompt(null);
        if (choice.outcome === 'accepted') {
            markInstalled();
            setHidden(true);
        } else {
            snooze();
        }
    };

    return (
        <div className={`install-prompt install-prompt-${trigger}`} role="region" aria-label="Install the app">
            <div className="install-prompt-content">
                {ios ? (
                    <p className="install-prompt-text">
                        <Icon name="download" size={18} />
                        <span>Add <strong>UMT Teacher Reviews</strong> to your home screen: tap the Share button, then
                        "Add to Home Screen".</span>
                    </p>
                ) : deferredPrompt ? (
                    <p className="install-prompt-text">
                        <Icon name="download" size={18} />
                        <span>Install <strong>UMT Teacher Reviews</strong> on your phone. It opens like an app, no Play Store needed.</span>
                    </p>
                ) : (
                    <p className="install-prompt-text">
                        <Icon name="download" size={18} />
                        <span>Install <strong>UMT Teacher Reviews</strong>: open your browser menu (⋮) and tap "Install app" or "Add to Home screen".</span>
                    </p>
                )}
                {!ios && deferredPrompt && (
                    <button type="button" onClick={handleInstall} className="install-prompt-btn">
                        Install
                    </button>
                )}
                <button type="button" onClick={snooze} className="install-prompt-close" aria-label="Not now">
                    Not now
                </button>
            </div>
        </div>
    );
};

export default InstallPrompt;
