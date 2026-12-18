import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
// react-dom/test-utils (Simulate) is gone in React 19; a real DOM event does the same job.
import { fireEvent } from '@testing-library/dom';
import Avatar, { PHOTO_STALL_MS, AVATAR_PALETTE, avatarPaletteFor, getInitials } from './Avatar';
import { isUsableImageUrl } from '../utils/imageThumb';

// React 18 wants this flag set around act() in tests
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const UMT_PHOTO = 'https://admin.umt.edu.pk/Media/UserProfile/636753931581232459123.JPG';
const BROKEN_DIR = 'https://admin.umt.edu.pk/Media/UserProfile/';
const OTHER_HOST = 'https://some-other-site.com/photo.jpg';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

const render = (ui: React.ReactElement) => act(() => { root.render(ui); });
const img = () => container.querySelector('img');
const srcOf = () => img()?.getAttribute('src') || '';
const FILE = '636753931581232459123.JPG';
const LOCAL = (size: number) => `/photos/${size <= 80 ? 's' : 'l'}/636753931581232459123.webp`;

/** Every avatar configuration actually used across the app's screens. */
const SCREENS = [
    { screen: 'Teacher list card (App.tsx / DepartmentPage.tsx)', className: 'teacher-card-image', size: undefined, expected: 80 },
    { screen: 'Teacher detail hero (TeacherDetailView.tsx)', className: 'teacher-detail-image', size: 130, expected: 130 },
    { screen: 'Search autocomplete (TeacherAutocomplete.tsx)', className: 'autocomplete-avatar', size: 48, expected: 48 },
    { screen: 'Compare table header (CompareView.tsx)', className: 'compare-table-avatar', size: 72, expected: 72 },
    { screen: 'Compare selected card (CompareView.tsx)', className: 'compare-selected-photo', size: 112, expected: 112 },
    { screen: 'Swipeable compare card (SwipeableCards.tsx)', className: 'swipe-card-avatar', size: undefined, expected: 80 },
    { screen: 'Admin teacher details (AdminPanel.tsx)', className: 'admin-detail-photo', size: 64, expected: 64 },
];

describe('Avatar — thumbnail loading across every screen', () => {
    SCREENS.forEach(({ screen, className, size, expected }) => {
        describe(screen, () => {
            it('uses the copy stored with the site first', () => {
                render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className={className} size={size} />);

                const el = img();
                expect(el).not.toBeNull();
                // Sizing class sits on the wrapper; the photo fills it and
                // stays transparent until loaded (initials behind it).
                expect(el!.parentElement!.classList.contains(className)).toBe(true);
                expect(el!.classList.contains('avatar-photo-img')).toBe(true);
                expect((el as HTMLImageElement).style.opacity).toBe('0');
                expect(el!.parentElement!.querySelector('.avatar-fallback--designed')!.textContent).toBe('DJ');
                expect(el!.getAttribute('loading')).toBe('lazy');
                expect(el!.getAttribute('decoding')).toBe('async');
                expect(el!.getAttribute('alt')).toBe('Dr Jane Doe');

                expect(srcOf()).toBe(LOCAL(expected));
                expect(el!.getAttribute('srcset')).toBeNull();
            });

            it('falls back to a proxied thumbnail with a 2x variant', () => {
                render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className={className} size={size} />);
                act(() => { fireEvent.error(img()!); }); // not synced yet
                expect(srcOf()).toBe(`/img/t/${expected}/${FILE}`);
                const srcSet = img()!.getAttribute('srcset') || '';
                expect(srcSet).toContain(`/img/t/${expected}/${FILE} 1x`);
                expect(srcSet).toContain(`/img/t/${expected * 2}/${FILE} 2x`);
                expect(srcSet).toContain('2x');
            });

            it('falls back to the original via our domain, then straight from UMT', () => {
                render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className={className} size={size} />);
                act(() => { fireEvent.error(img()!); }); // stored copy
                act(() => { fireEvent.error(img()!); }); // proxied thumbnail
                expect(srcOf()).toBe(`/img/o/${FILE}`);
                expect(img()!.getAttribute('srcset')).toBeNull();

                act(() => { fireEvent.error(img()!); });
                expect(srcOf()).toBe(UMT_PHOTO);
            });

            it('falls back to initials if both the thumbnail and the original fail', () => {
                render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className={className} size={size} />);
                act(() => { fireEvent.error(img()!); }); // stored copy failed
                act(() => { fireEvent.error(img()!); }); // thumbnail failed
                act(() => { fireEvent.error(img()!); }); // original via our domain failed
                act(() => { fireEvent.error(img()!); }); // original from UMT failed

                expect(img()).toBeNull();
                // Initials come from the first two words (pre-existing behaviour)
                expect(container.textContent).toBe('DJ');
                const div = container.querySelector('div')!;
                expect(div.classList.contains(className)).toBe(true);
                expect(div.classList.contains('avatar-fallback--designed')).toBe(true);
                expect(div.getAttribute('aria-hidden')).toBe('true');
            });
        });
    });
});

describe('Avatar — perceived speed', () => {
    it('is lazy and not high-priority by default (off-screen photos must not compete with the page)', () => {
        render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className="teacher-card-image" />);
        expect(img()!.getAttribute('loading')).toBe('lazy');
        expect(img()!.hasAttribute('fetchpriority')).toBe(false);
    });

    it('loads immediately at high priority when marked as on-screen', () => {
        render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className="teacher-card-image" priority />);
        expect(img()!.getAttribute('loading')).toBe('eager');
        expect(img()!.getAttribute('fetchpriority')).toBe('high');
    });

    it('paints the designed initials behind the photo while it downloads', () => {
        const { TextEncoder: NodeTextEncoder } = require('util');
        (globalThis as any).TextEncoder = (globalThis as any).TextEncoder || NodeTextEncoder;
        const { renderToStaticMarkup } = require('react-dom/server');
        const html = renderToStaticMarkup(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className="teacher-card-image" />);
        expect(html).toContain('<img');
        // Initials circle behind a still-transparent photo: no broken flash.
        expect(html).toContain('avatar-fallback--designed');
        expect(html).toContain('opacity:0');
        expect(html).toContain('--avatar-bg1:');
    });

    it('keeps list thumbnails small: a ~60px circle must not request more than 80px (1x) / 160px (2x)', () => {
        render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className="teacher-card-image" />);
        expect(srcOf()).toBe(LOCAL(80)); // the 160 px file
        act(() => { fireEvent.error(img()!); });
        expect(srcOf()).toBe(`/img/t/80/${FILE}`);
        expect(img()!.getAttribute('srcset')).toContain('/img/t/160/');
        expect(img()!.getAttribute('srcset')).not.toContain('/img/t/320/');
    });
});

describe('Avatar — data the app really contains', () => {
    it('shows initials (not a broken image) for truncated directory URLs', () => {
        expect(isUsableImageUrl(BROKEN_DIR)).toBe(false);
        SCREENS.forEach(({ className, size }) => {
            render(<Avatar name="Ms Rushda" imageUrl={BROKEN_DIR} className={className} size={size} />);
            expect(img()).toBeNull();
            expect(container.textContent).toBe('MR');
            act(() => root.unmount());
            root = createRoot(container);
        });
    });

    it('shows initials when there is no image_url at all', () => {
        render(<Avatar name="Muhammad Ali" imageUrl={null} className="teacher-card-image" />);
        expect(img()).toBeNull();
        expect(container.textContent).toBe('MA');
    });

    it('handles blank/whitespace image URLs', () => {
        render(<Avatar name="Sara Khan" imageUrl="   " className="teacher-card-image" />);
        expect(img()).toBeNull();
        expect(container.textContent).toBe('SK');
    });

    it('leaves images on hosts we do not proxy untouched (no open proxy)', () => {
        render(<Avatar name="Dr Jane Doe" imageUrl={OTHER_HOST} className="teacher-card-image" />);
        expect(srcOf()).toBe(OTHER_HOST);
        expect(img()!.getAttribute('srcset')).toBeNull();
    });

    it('recovers the thumbnail when the avatar is reused for a different teacher', () => {
        render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className="teacher-card-image" />);
        act(() => { fireEvent.error(img()!); });
        expect(srcOf()).toBe(`/img/t/80/${FILE}`);

        // Same component instance, new teacher (e.g. autocomplete list reuse)
        render(<Avatar name="Dr John Roe" imageUrl={UMT_PHOTO.replace('636753931581232459123.JPG', '639015873261646639164.jpg')} className="teacher-card-image" />);
        expect(srcOf()).toBe('/photos/s/639015873261646639164.webp');
    });

    it('uses a sensible single initial for a one-word name', () => {
        render(<Avatar name="Anonymous" imageUrl={null} className="teacher-card-image" />);
        expect(container.textContent).toBe('A');
    });
});

describe('Avatar — stalled photos', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('moves on when a source neither loads nor errors (blocked networks stall)', () => {
        vi.useFakeTimers();
        render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className="teacher-card-image" priority />);
        expect(srcOf()).toBe(LOCAL(80));
        act(() => { vi.advanceTimersByTime(PHOTO_STALL_MS + 10); });
        expect(srcOf()).toBe(`/img/t/80/${FILE}`);
        act(() => { vi.advanceTimersByTime(PHOTO_STALL_MS + 10); });
        expect(srcOf()).toBe(`/img/o/${FILE}`);
        act(() => { vi.advanceTimersByTime(PHOTO_STALL_MS + 10); });
        expect(srcOf()).toBe(UMT_PHOTO);
        // The last source is never abandoned for being slow.
        act(() => { vi.advanceTimersByTime(PHOTO_STALL_MS * 3); });
        expect(srcOf()).toBe(UMT_PHOTO);
    });

    it('keeps a photo that has loaded', () => {
        vi.useFakeTimers();
        render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className="teacher-card-image" priority />);
        Object.defineProperty(img()!, 'complete', { value: true, configurable: true });
        Object.defineProperty(img()!, 'naturalWidth', { value: 80, configurable: true });
        act(() => { vi.advanceTimersByTime(PHOTO_STALL_MS * 2); });
        expect(srcOf()).toBe(LOCAL(80));
    });

    it('waits for an off-screen lazy photo to scroll into view before counting', () => {
        vi.useFakeTimers();
        let trigger: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
        const original = (globalThis as any).IntersectionObserver;
        (globalThis as any).IntersectionObserver = class {
            constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { trigger = cb; }
            observe() {}
            disconnect() {}
        };
        try {
            render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} className="teacher-card-image" />);
            act(() => { vi.advanceTimersByTime(PHOTO_STALL_MS * 3); });
            expect(srcOf()).toBe(LOCAL(80)); // never scrolled into view
            act(() => { trigger!([{ isIntersecting: true }]); });
            act(() => { vi.advanceTimersByTime(PHOTO_STALL_MS + 10); });
            expect(srcOf()).toBe(`/img/t/80/${FILE}`);
        } finally {
            (globalThis as any).IntersectionObserver = original;
        }
    });
});

describe('Avatar — designed initials fallback', () => {
    const luminance = (hex: string) => {
        const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
            .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const contrast = (a: string, b: string) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
    };

    it('has eight palette variants, each AA (≥4.5:1) against both gradient stops', () => {
        expect(AVATAR_PALETTE).toHaveLength(8);
        AVATAR_PALETTE.forEach(({ from, to, fg }) => {
            expect(contrast(fg, from)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(fg, to)).toBeGreaterThanOrEqual(4.5);
        });
    });

    it('picks the colour deterministically from the department', () => {
        const dept = 'School of Systems and Technology';
        expect(avatarPaletteFor(dept, 'Ali Raza')).toBe(avatarPaletteFor(dept, 'Sara Khan'));
        expect(avatarPaletteFor(dept, 'Ali Raza')).toBe(avatarPaletteFor(` ${dept.toLowerCase()} `, 'Ali Raza'));
        // Real departments spread across the palette rather than one colour.
        const live = [
            'Dr Hasan Murad School of Management (HSM)', 'Institute of Aviation Studies',
            'School of Architecture and Planning', 'School of Engineering',
            'School of Health Sciences', 'School of Law and Policy', 'School of Liberal Arts',
            'School of Pharmacy', 'School of Science', 'School of Systems and Technology',
            'UMT Sialkot Campus', 'School of Professional Psychology',
        ];
        const variants = new Set(live.map((d) => AVATAR_PALETTE.indexOf(avatarPaletteFor(d, 'X Y'))));
        expect(variants.size).toBeGreaterThanOrEqual(5);
    });

    it('hashes the name when the department is junk or missing', () => {
        expect(avatarPaletteFor('Visiting', 'Ali Raza')).toBe(avatarPaletteFor(null, 'Ali Raza'));
        expect(avatarPaletteFor('No idea', 'Ali Raza')).toBe(avatarPaletteFor(undefined, 'Ali Raza'));
    });

    it('renders initials with the department colour and size-scaled type', () => {
        render(<Avatar name="Sara Khan" imageUrl={null} department="School of Science" className="teacher-card-image" size={56} />);
        const div = container.querySelector('.avatar-fallback--designed') as HTMLDivElement;
        expect(div.textContent).toBe('SK');
        const palette = avatarPaletteFor('School of Science', 'Sara Khan');
        expect(div.style.getPropertyValue('--avatar-bg1')).toBe(palette.from);
        expect(div.style.getPropertyValue('--avatar-fg')).toBe(palette.fg);
        expect(div.style.fontSize).toBe('20px');
        expect(getInitials('Sara Khan')).toBe('SK');
    });

    it('keeps the photo transparent until loaded, then fades it in over the initials', () => {
        render(<Avatar name="Dr Jane Doe" imageUrl={UMT_PHOTO} department="School of Science" className="teacher-card-image" size={56} />);
        expect(img()!.style.opacity).toBe('0');
        expect(container.querySelector('.avatar-fallback--behind')!.textContent).toBe('DJ');
        act(() => { fireEvent.load(img()!); });
        expect(img()!.style.opacity).toBe('1');
        expect(img()!.classList.contains('avatar-photo-img--loaded')).toBe(true);
    });

    it('on error advances sources immediately with initials already behind, ending on initials', () => {
        render(<Avatar name="Dr Jane Doe" imageUrl={OTHER_HOST} department="School of Science" className="teacher-card-image" size={56} />);
        // Single source: one error goes straight to the designed fallback.
        act(() => { fireEvent.error(img()!); });
        expect(img()).toBeNull();
        const div = container.querySelector('.avatar-fallback--designed')!;
        expect(div.textContent).toBe('DJ');
        expect(div.classList.contains('teacher-card-image')).toBe(true);
    });
});
