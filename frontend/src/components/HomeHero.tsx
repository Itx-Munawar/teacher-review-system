import React from 'react';
import { useCountUp } from '../hooks/useHomeStats';
import type { SiteStats } from '../services/api';
import type { Teacher } from '../types';

/** Splits a line into words so each one can blur in on its own beat. */
const Words: React.FC<{ text: string; start: number; className?: string }> = ({ text, start, className }) => (
    <>
        {text.split(' ').map((word, i) => (
            <span key={`${word}-${i}`} className={`home-word${className ? ` ${className}` : ''}`} style={{ '--i': start + i } as React.CSSProperties}>
                {word}{' '}
            </span>
        ))}
    </>
);

/** "Reviews from / UMT students, / for UMT students." set in one weight and colour. */
export const HeroTitle: React.FC<{ as?: 'h1' | 'h2'; className?: string }> = ({ as: Tag = 'h2', className = '' }) => (
    <Tag className={`home-title ${className}`.trim()}>
        <span className="home-title-line"><Words text="Reviews from" start={0} /></span>
        <span className="home-title-line"><Words text="UMT students," start={2} /></span>
        <span className="home-title-line"><Words text="for UMT students." start={4} /></span>
    </Tag>
);

const Stat: React.FC<{ value: number; label: string }> = ({ value, label }) => {
    const shown = useCountUp(value);
    return (
        <div className="home-stat">
            <dt className="home-stat-label">{label}</dt>
            <dd className="home-stat-value">{shown.toLocaleString('en-US')}</dd>
        </div>
    );
};

/** Teachers · Reviews · Departments, counting up once the numbers arrive. */
export const HeroStats: React.FC<{ stats: SiteStats | null; fallbackTeachers: number; fallbackDepartments: number }> = ({ stats, fallbackTeachers, fallbackDepartments }) => {
    const teachers = stats?.teachers || fallbackTeachers;
    const departments = stats?.departments || fallbackDepartments;
    if (!teachers) return null;
    return (
        <dl className="home-stats" aria-label="Site numbers">
            <Stat value={teachers} label="Teachers" />
            {stats?.reviews ? <Stat value={stats.reviews} label="Reviews" /> : null}
            {departments ? <Stat value={departments} label="Departments" /> : null}
        </dl>
    );
};

/** One plain line with the real count of reviewed teachers. */
export const ProofCluster: React.FC<{ teachers: Teacher[]; reviewedTeachers?: number }> = ({ reviewedTeachers }) => {
    if (!reviewedTeachers) return null;
    return (
        <p className="home-proof">
            {reviewedTeachers.toLocaleString('en-US')} teachers have at least one student review so far.
        </p>
    );
};
