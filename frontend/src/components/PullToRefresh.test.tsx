import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import PullToRefresh from './PullToRefresh';

const matchMediaTouch = (query: string) => ({
    matches: query === '(pointer: coarse)',
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
});

let addSpy: ReturnType<typeof vi.spyOn>;
let removeSpy: ReturnType<typeof vi.spyOn>;

function setScrollY(y: number) {
    Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
}

function touchStart(y: number) {
    fireEvent.touchStart(screen.getByText('content'), { touches: [{ clientY: y }] });
}
function touchMove(y: number) {
    fireEvent.touchMove(screen.getByText('content'), { touches: [{ clientY: y }] });
}
function touchEnd() {
    fireEvent.touchEnd(screen.getByText('content'));
}

describe('PullToRefresh — blocking listener only while pulling at the top', () => {
    beforeEach(() => {
        Object.defineProperty(window, 'matchMedia', { writable: true, value: vi.fn(matchMediaTouch) });
        setScrollY(0);
        addSpy = vi.spyOn(window, 'addEventListener');
        removeSpy = vi.spyOn(window, 'removeEventListener');
    });

    afterEach(() => {
        addSpy.mockRestore();
        removeSpy.mockRestore();
        vi.clearAllMocks();
    });

    it('registers no touchmove listener while idle; touchstart/touchend/touchcancel are passive', () => {
        render(<PullToRefresh onRefresh={vi.fn()}><div>content</div></PullToRefresh>);
        expect(addSpy).toHaveBeenCalledWith('touchstart', expect.any(Function), { passive: true });
        expect(addSpy).toHaveBeenCalledWith('touchend', expect.any(Function), { passive: true });
        expect(addSpy).toHaveBeenCalledWith('touchcancel', expect.any(Function), { passive: true });
        expect(addSpy.mock.calls.filter(([type]) => type === 'touchmove')).toHaveLength(0);
    });

    it('a swipe while the page is scrolled down never attaches touchmove and never pulls', () => {
        const onRefresh = vi.fn();
        render(<PullToRefresh onRefresh={onRefresh}><div>content</div></PullToRefresh>);
        setScrollY(900);
        act(() => { touchStart(500); touchMove(300); touchEnd(); });
        expect(addSpy.mock.calls.filter(([type]) => type === 'touchmove')).toHaveLength(0);
        expect(onRefresh).not.toHaveBeenCalled();
        expect(document.querySelector('.ptr-content')?.getAttribute('style') || '').not.toContain('translateY');
    });

    it('a pull at the top still refreshes once released past the threshold', async () => {
        const onRefresh = vi.fn().mockResolvedValue(undefined);
        render(<PullToRefresh onRefresh={onRefresh}><div>content</div></PullToRefresh>);
        act(() => {
            touchStart(200);
            // touchmove is only attached after a touchstart at scrollY 0
            expect(addSpy.mock.calls.filter(([type]) => type === 'touchmove')).toHaveLength(1);
            expect(addSpy.mock.calls.find(([type]) => type === 'touchmove')?.[2]).toEqual({ passive: false });
            touchMove(400); // delta 200 → damped 100 ≥ threshold 80
        });
        expect(screen.getByText('Release to refresh')).toBeInTheDocument();
        await act(async () => { touchEnd(); });
        expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    it('the touchmove listener is removed on touchend, so later moves cannot pull', () => {
        const onRefresh = vi.fn().mockResolvedValue(undefined);
        render(<PullToRefresh onRefresh={onRefresh}><div>content</div></PullToRefresh>);
        act(() => { touchStart(200); touchMove(250); touchEnd(); });
        expect(removeSpy).toHaveBeenCalledWith('touchmove', expect.any(Function));
        expect(onRefresh).not.toHaveBeenCalled(); // short pull, below threshold
        act(() => { touchMove(500); });
        expect(document.querySelector('.ptr-content')?.getAttribute('style') || '').not.toContain('translateY');
    });

    it('a short pull at the top does not refresh', async () => {
        const onRefresh = vi.fn().mockResolvedValue(undefined);
        render(<PullToRefresh onRefresh={onRefresh}><div>content</div></PullToRefresh>);
        act(() => { touchStart(200); touchMove(230); });
        expect(screen.getByText('Pull to refresh')).toBeInTheDocument();
        await act(async () => { touchEnd(); });
        expect(onRefresh).not.toHaveBeenCalled();
    });
});
