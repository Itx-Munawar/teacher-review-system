import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isUsableImageUrl, thumbUrl, thumbSrcSet, originalViaSite, localPhotoUrl } from '../utils/imageThumb';
import { displayDepartment } from '../utils/departments';

/**
 * A photo source that has neither loaded nor errored after this long (counted
 * from when it scrolls into view) is treated as failed. Blocked hosts often
 * stall instead of erroring, which used to leave an empty circle forever.
 */
export const PHOTO_STALL_MS = 10000;

export const getInitials = (name: string) =>
    name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase() || '?';

/**
 * Designed initials fallback: eight harmonious navy/gold-family variants.
 * The variant is a deterministic hash of the teacher's department, so every
 * teacher from one school shares a colour and the same teacher looks the
 * same on every screen. Foregrounds are warm cream / pale gold; every
 * variant clears WCAG AA (≥4.5:1) against both gradient stops — the worst
 * pair (bronze + cream) is 5.8:1.
 */
export interface AvatarPaletteVariant {
    /** Gradient start (darker). */
    from: string;
    /** Gradient end (lighter). */
    to: string;
    /** Initials colour. */
    fg: string;
}

export const AVATAR_PALETTE: AvatarPaletteVariant[] = [
    { from: '#16233F', to: '#244082', fg: '#F3D9A4' }, // navy + gold
    { from: '#232946', to: '#3A4470', fg: '#F8EFD8' }, // indigo navy
    { from: '#263645', to: '#3D5A73', fg: '#F8EFD8' }, // slate blue
    { from: '#123B3C', to: '#1F5C5A', fg: '#F3D9A4' }, // deep teal
    { from: '#1E3A2F', to: '#2F5D46', fg: '#F8EFD8' }, // deep green
    { from: '#4A3418', to: '#7A551F', fg: '#F8EFD8' }, // bronze
    { from: '#3F1D2B', to: '#63304A', fg: '#F3D9A4' }, // burgundy
    { from: '#2E2340', to: '#4B3A6B', fg: '#F8EFD8' }, // plum navy
];

/** FNV-1a — small, stable across sessions and devices (unlike Math.random). */
const hashString = (value: string): number => {
    let hash = 0x811c9dc5;
    for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    // Murmur-style finalizer: plain FNV mod 8 left one palette variant
    // unused across the 23 real UMT departments; mixing spreads them 1–5
    // per variant.
    hash ^= hash >>> 13;
    hash = Math.imul(hash, 0x5bd1e995);
    hash ^= hash >>> 15;
    return hash >>> 0;
};

/**
 * Palette variant for a teacher. Keyed on the real department; when the
 * department is missing/junk ("Visiting", "No idea", …) the teacher's name
 * is hashed instead so the circle still gets a designed colour.
 */
export const avatarPaletteFor = (
    department?: string | null,
    name?: string,
): AvatarPaletteVariant => {
    const key = (displayDepartment(department) || name || 'UMT Faculty').trim().toLowerCase();
    return AVATAR_PALETTE[hashString(key) % AVATAR_PALETTE.length];
};

interface AvatarProps {
    name: string;
    imageUrl?: string | null;
    className?: string;
    alt?: string;
    /**
     * Teacher's department — picks the initials-fallback colour. Pass it
     * everywhere (list, cards, detail, compare, needs-review) so a teacher
     * keeps one colour across screens.
     */
    department?: string | null;
    /**
     * Display width in CSS pixels — drives how large a thumbnail we request
     * and how large the fallback initials are set. The 2x srcset candidate
     * covers high-DPI phones, so this should be about the CSS size of the
     * circle, not double it.
     */
    size?: number;
    /**
     * Set for photos that are on screen at first paint (top of a list, the
     * detail hero). They load immediately at high priority instead of being
     * deferred by lazy loading, which on mobile waits for layout first.
     */
    priority?: boolean;
}

/**
 * Teacher photo with a graceful fallback chain:
 * copy stored with the site → resized thumbnail (via our domain) →
 * original (via our domain) → original straight from UMT → initials.
 *
 * The designed initials circle is always rendered behind the photo and the
 * <img> stays transparent until it has actually loaded, so a slow or broken
 * photo never shows a broken-image icon or an empty gap — on error the next
 * source is tried, and when sources run out the initials are already there.
 * Styling lives in frontend/src/styles-avatar.css.
 */
const Avatar: React.FC<AvatarProps> = ({ name, imageUrl, className = '', alt, department, size = 80, priority = false }) => {
    // Candidate sources, best first. Fewer than two means nothing to proxy.
    const sources = useMemo(() => {
        if (!isUsableImageUrl(imageUrl)) return [];
        const original = (imageUrl as string).trim();
        const local = localPhotoUrl(original, size);
        return Array.from(new Set([...(local ? [local] : []), thumbUrl(original, size), originalViaSite(original), original]));
    }, [imageUrl, size]);

    const [index, setIndex] = useState(0);
    const [loaded, setLoaded] = useState(false);
    const imgRef = useRef<HTMLImageElement>(null);

    const palette = avatarPaletteFor(department, name);
    const initials = getInitials(name);
    // CSS custom properties consumed by styles-avatar.css.
    const paletteStyle = {
        '--avatar-bg1': palette.from,
        '--avatar-bg2': palette.to,
        '--avatar-fg': palette.fg,
        fontSize: `${Math.max(11, Math.round(size * 0.36))}px`,
    } as React.CSSProperties;

    // Start from the best source again whenever the teacher/image changes
    useEffect(() => {
        setIndex(0);
        setLoaded(false);
    }, [sources]);

    // A cached photo can finish before React attaches onLoad; check once the
    // current source is on screen so it is not stuck transparent.
    useEffect(() => {
        const el = imgRef.current;
        if (el && el.complete && el.naturalWidth > 0) setLoaded(true);
    }, [index, sources]);

    // Stall watchdog: move on if the current source hangs. The last source has
    // no watchdog — a slow photo is still better than initials.
    useEffect(() => {
        const el = imgRef.current;
        if (!el || index >= sources.length - 1) return undefined;
        const isLoaded = () => el.complete && el.naturalWidth > 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const arm = () => {
            if (timer !== undefined || isLoaded()) return;
            timer = setTimeout(() => {
                if (!isLoaded()) setIndex(i => (i === index ? i + 1 : i));
            }, PHOTO_STALL_MS);
        };
        let observer: IntersectionObserver | undefined;
        if (priority || typeof IntersectionObserver === 'undefined') {
            arm();
        } else {
            // Lazy photos below the fold haven't started loading yet: only
            // start counting once they are (nearly) on screen.
            observer = new IntersectionObserver((entries) => {
                if (entries.some(e => e.isIntersecting)) { arm(); observer?.disconnect(); }
            }, { rootMargin: '200px' });
            observer.observe(el);
        }
        return () => {
            if (timer !== undefined) clearTimeout(timer);
            observer?.disconnect();
        };
    }, [index, sources, priority]);

    if (sources.length === 0 || index >= sources.length) {
        return (
            <div
                className={`${className} avatar-fallback avatar-fallback--designed`}
                style={paletteStyle}
                aria-hidden="true"
                data-avatar-variant={AVATAR_PALETTE.indexOf(palette)}
            >
                {initials}
            </div>
        );
    }

    // React 18 doesn't know the camelCase `fetchPriority` prop (it logs a warning); the
    // lowercase attribute is what the browser reads and what React tells us to spell.
    const priorityAttrs = priority ? { fetchPriority: 'high' as const } : {};

    return (
        <div className={`${className} avatar-photo-wrap`} style={paletteStyle}>
            {/* Designed initials behind the photo: visible while it loads and
                the instant it errors — never a broken-image flash. */}
            <span
                className="avatar-fallback avatar-fallback--designed avatar-fallback--behind"
                aria-hidden="true"
                data-avatar-variant={AVATAR_PALETTE.indexOf(palette)}
            >
                {initials}
            </span>
            <img
                ref={imgRef}
                src={sources[index]}
                srcSet={sources[index].startsWith('/img/t/') ? thumbSrcSet((imageUrl as string).trim(), size) : undefined}
                alt={alt || name}
                className={`avatar-photo-img${loaded ? ' avatar-photo-img--loaded' : ''}`}
                style={{ opacity: loaded ? 1 : 0 }}
                loading={priority ? 'eager' : 'lazy'}
                {...priorityAttrs}
                decoding="async"
                onLoad={() => setLoaded(true)}
                onError={() => { setLoaded(false); setIndex(i => i + 1); }}
            />
        </div>
    );
};

export default Avatar;
