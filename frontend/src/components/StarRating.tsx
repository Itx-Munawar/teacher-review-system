import React, { useRef, useState } from 'react';
import Icon from './Icon';

const STARS = [1, 2, 3, 4, 5];

/**
 * Read-only 5-star display with half-star support. The filled row is
 * clipped to the value's fraction over an empty row, so 4.5 renders as
 * four full stars and one half star.
 */
export const StarRating: React.FC<{
    value: number;
    size?: number;
    /** Accessible name; defaults to "Rated X out of 5". */
    label?: string;
    className?: string;
}> = ({ value, size = 15, label, className = '' }) => {
    const clamped = Math.max(0, Math.min(5, value));
    const row = (filled: boolean) => (
        <span className={`star-rating-row${filled ? ' star-rating-row-filled' : ''}`} aria-hidden="true">
            {STARS.map((s) => (
                <Icon key={s} name="star" size={size} filled={filled} strokeWidth={1.6} />
            ))}
        </span>
    );
    return (
        <span
            className={`star-rating ${className}`}
            role="img"
            aria-label={label || `Rated ${clamped.toFixed(1)} out of 5`}
        >
            {row(false)}
            <span className="star-rating-clip" style={{ width: `${(clamped / 5) * 100}%` }} aria-hidden="true">
                {row(true)}
            </span>
        </span>
    );
};

/** Compact "★ 4.5 (12)" line for teacher cards; renders nothing without ratings. */
export const TeacherRatingLine: React.FC<{
    avgQuality?: number | null;
    ratingCount?: number | null;
    className?: string;
}> = ({ avgQuality, ratingCount, className = '' }) => {
    if (!ratingCount || ratingCount <= 0 || avgQuality == null || !Number.isFinite(avgQuality)) return null;
    return (
        <span
            className={`teacher-rating-line ${className}`}
            aria-label={`Teaching quality ${avgQuality.toFixed(1)} out of 5 from ${ratingCount} ${ratingCount === 1 ? 'rating' : 'ratings'}`}
        >
            <Icon name="star" size={13} filled strokeWidth={1.6} />
            <span className="teacher-rating-avg">{avgQuality.toFixed(1)}</span>
            <span className="teacher-rating-count">({ratingCount})</span>
        </span>
    );
};

interface StarRatingInputProps {
    /** Visible label, e.g. "Teaching quality". */
    label: string;
    value: number | null;
    onChange: (value: number | null) => void;
    /** Word for each star 1..5, shown next to the row once picked/hovered. */
    words: [string, string, string, string, string];
    /** Form field name for the radio group semantics. */
    name: string;
}

/**
 * Big tap-friendly star picker with radio-group keyboard semantics:
 * arrows move the selection, Home/End jump, tapping the selected star
 * again clears it (ratings are optional).
 */
export const StarRatingInput: React.FC<StarRatingInputProps> = ({ label, value, onChange, words, name }) => {
    const [hover, setHover] = useState<number | null>(null);
    const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const shown = hover ?? value;

    const pick = (star: number) => onChange(value === star ? null : star);

    const onKeyDown = (e: React.KeyboardEvent) => {
        const current = value ?? 0;
        let next: number | null = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(5, current + 1);
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(1, current - 1);
        else if (e.key === 'Home') next = 1;
        else if (e.key === 'End') next = 5;
        if (next !== null) {
            e.preventDefault();
            onChange(next);
            btnRefs.current[next - 1]?.focus();
        }
    };

    return (
        <div className="star-input">
            <span className="star-input-label" id={`${name}-label`}>{label}</span>
            <div
                className="star-input-row"
                role="radiogroup"
                aria-labelledby={`${name}-label`}
                onMouseLeave={() => setHover(null)}
                onKeyDown={onKeyDown}
            >
                {STARS.map((star) => {
                    const active = shown !== null && star <= shown;
                    return (
                        <button
                            key={star}
                            ref={(el) => { btnRefs.current[star - 1] = el; }}
                            type="button"
                            role="radio"
                            aria-checked={value === star}
                            aria-label={`${star} ${star === 1 ? 'star' : 'stars'} — ${words[star - 1]}`}
                            tabIndex={value === star || (value === null && star === 1) ? 0 : -1}
                            className={`star-input-btn${active ? ' star-input-btn-active' : ''}`}
                            onClick={() => pick(star)}
                            onMouseEnter={() => setHover(star)}
                            onFocus={() => setHover(star)}
                            onBlur={() => setHover(null)}
                        >
                            <Icon name="star" size={30} filled={active} strokeWidth={1.5} />
                        </button>
                    );
                })}
                <span className="star-input-word" aria-hidden="true">
                    {shown ? words[shown - 1] : ''}
                </span>
            </div>
        </div>
    );
};

export default StarRating;
