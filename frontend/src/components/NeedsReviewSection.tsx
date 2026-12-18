import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Avatar from './Avatar';
import Icon from './Icon';
import { getTeachers } from '../services/api';
import { loadSnapshot } from '../services/teacherSnapshot';
import { pickNeedsReview } from '../utils/needsReview';
import type { Teacher } from '../types';
import { displayDepartment } from '../utils/departments';

/** Wait before the list-API fallback fires (snapshot path is immediate). */
export const FALLBACK_DELAY_MS = 2500;

interface NeedsReviewSectionProps {
    /** Pool to pick from; when omitted the section loads it itself. */
    teachers?: Teacher[];
    /** Opens the teacher in-app; without it the card is a plain link. */
    onTeacherClick?: (teacher: Teacher) => void;
    count?: number;
}

/**
 * Homepage growth section: a rotating handful of teachers who still have
 * zero reviews, each card asking the visitor to write the first one.
 *
 * It never blocks first paint: it renders nothing until its data arrives,
 * the load is deferred to idle time, and it reuses the build snapshot the
 * teacher list already fetches (no extra request in the common case). The
 * list API is only a fallback for when the snapshot is missing.
 */
const NeedsReviewSection: React.FC<NeedsReviewSectionProps> = ({ teachers, onTeacherClick, count = 8 }) => {
    const [pool, setPool] = useState<Teacher[] | null>(teachers ?? null);

    useEffect(() => {
        if (teachers) {
            setPool(teachers);
            return undefined;
        }
        let cancelled = false;
        const load = async () => {
            const snap = await loadSnapshot().catch(() => null);
            if (cancelled) return;
            if (snap && snap.teachers.length > 0) {
                setPool(snap.teachers);
                return;
            }
            // No snapshot: fall back to the list API, but only after a beat.
            // This is an extra request for a below-the-fold section; it must
            // never compete with (or be mistaken for) the main list load.
            await new Promise((resolve) => window.setTimeout(resolve, FALLBACK_DELAY_MS));
            if (cancelled) return;
            try {
                // One wide list page still holds plenty of zero-review
                // teachers to pick from.
                const res = await getTeachers(1, 'name', undefined, 100);
                if (!cancelled) setPool(res.data?.teachers || []);
            } catch {
                if (!cancelled) setPool([]);
            }
        };
        // Idle time, so this below-the-fold section never competes with the
        // hero and teacher list for the first paint.
        const ric = (window as Window & {
            requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
            cancelIdleCallback?: (id: number) => void;
        }).requestIdleCallback;
        if (typeof ric === 'function') {
            const id = ric(() => { void load(); }, { timeout: 2000 });
            return () => {
                cancelled = true;
                (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id);
            };
        }
        const timer = window.setTimeout(() => { void load(); }, 0);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [teachers]);

    const picks = useMemo(() => (pool ? pickNeedsReview(pool, count) : []), [pool, count]);

    // Nothing to ask for (or data still on its way): no empty shell.
    if (picks.length === 0) return null;

    return (
        <section className="needs-review" aria-labelledby="needs-review-title">
            <div className="needs-review-head">
                <h3 id="needs-review-title">Needs your review</h3>
                <p>These teachers have no reviews yet. Be the first to help your classmates pick a class.</p>
            </div>
            <ul className="needs-review-grid">
                {picks.map((teacher) => (
                    <li key={teacher.id}>
                        <Link
                            className="needs-review-card"
                            to={`/teacher/${teacher.id}`}
                            aria-label={`Write a review for ${teacher.name}`}
                            onClick={onTeacherClick ? (e) => { e.preventDefault(); onTeacherClick(teacher); } : undefined}
                        >
                            <Avatar name={teacher.name} imageUrl={teacher.image_url} department={teacher.department} className="needs-review-avatar" size={56} />
                            <span className="needs-review-name">{teacher.name}</span>
                            {displayDepartment(teacher.department) && <span className="needs-review-dept">{displayDepartment(teacher.department)}</span>}
                            <span className="needs-review-cta">
                                <Icon name="edit" size={14} />
                                Write a review
                            </span>
                        </Link>
                    </li>
                ))}
            </ul>
        </section>
    );
};

export default NeedsReviewSection;
