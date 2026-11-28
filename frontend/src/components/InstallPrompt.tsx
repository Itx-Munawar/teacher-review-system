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

// Chrome can fire this before React mounts, so catch it as soon as the module loads.
let earlyPrompt: BeforeInstallPromptEvent | null = null;
if (typeof window !== 'undefined') {
    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        earlyPrompt = e as BeforeInstallPromptEvent;
    });
}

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
    const [visible, setVisible] = useState(false);
    const [isIOS] = useState(() => /iphone|ipad|ipod/i.test(navigator.userAgent));

    useEffect(() => {
        if (isStandalone() || snoozedOrInstalled()) return undefined;
        if (trigger === 'visit' && !isPhone()) return undefined;

        const handleBeforeInstallPrompt = (e: Event) => {
            e.preventDefault();
            earlyPrompt = e as BeforeInstallPromptEvent;
            setDeferredPrompt(earlyPrompt);
        };
        const handleAppInstalled = () => {
            try { localStorage.setItem(INSTALLED_KEY, '1'); } catch { /* ignore */ }
            setVisible(false);
            setDeferredPrompt(null);
        };
        window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
        window.addEventListener('appinstalled', handleAppInstalled);

        const show = window.setTimeout(() => setVisible(true), trigger === 'visit' ? INSTALL_VISIT_DELAY_MS : 0);
        return () => {
            window.clearTimeout(show);
            window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
            window.removeEventListener('appinstalled', handleAppInstalled);
        };
    }, [trigger]);

    if (!visible) return null;

    const snooze = () => {
        try { localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())); } catch { /* ignore */ }
        setVisible(false);
    };

    const handleInstall = async () => {
        if (!deferredPrompt) return;
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        earlyPrompt = null;
        setDeferredPrompt(null);
        if (choice.outcome === 'accepted') {
            try { localStorage.setItem(INSTALLED_KEY, '1'); } catch { /* ignore */ }
            setVisible(false);
        } else {
            snooze();
        }
    };

    return (
        <div className={`install-prompt install-prompt-${trigger}`} role="region" aria-label="Install the app">
            <div className="install-prompt-content">
                {isIOS ? (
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
                {!isIOS && deferredPrompt && (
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
