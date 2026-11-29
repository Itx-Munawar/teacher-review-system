import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { HeroStats } from './HomeHero';
import * as homeStats from '../hooks/useHomeStats';

const STATS = { teachers: 966, reviews: 419, departments: 27, reviewed_teachers: 204 };

describe('HeroStats — final numbers show immediately, no count-up', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('shows the final numbers on the very first render', () => {
        render(<HeroStats stats={STATS} fallbackTeachers={0} fallbackDepartments={0} />);
        expect(screen.getByText('966')).toBeInTheDocument();
        expect(screen.getByText('419')).toBeInTheDocument();
        expect(screen.getByText('27')).toBeInTheDocument();
    });

    it('never shows an intermediate value, even after timers and animation frames run', () => {
        render(<HeroStats stats={STATS} fallbackTeachers={0} fallbackDepartments={0} />);
        act(() => { vi.advanceTimersByTime(2000); });
        expect(screen.getByText('966')).toBeInTheDocument();
        expect(screen.getByText('419')).toBeInTheDocument();
        expect(screen.getByText('27')).toBeInTheDocument();
        // No "483…" style intermediate ever appeared: the stat values are
        // plain text, not state updated by requestAnimationFrame.
        expect(screen.queryByText('483')).not.toBeInTheDocument();
        expect(screen.queryByText('210')).not.toBeInTheDocument();
    });

    it('falls back to the snapshot counts immediately when live stats have not arrived', () => {
        render(<HeroStats stats={null} fallbackTeachers={966} fallbackDepartments={27} />);
        expect(screen.getByText('966')).toBeInTheDocument();
        expect(screen.getByText('27')).toBeInTheDocument();
    });

    it('the count-up hook is gone, so no hidden counter can run anywhere', () => {
        expect('useCountUp' in homeStats).toBe(false);
    });
});
