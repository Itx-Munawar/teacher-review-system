import React from 'react';
import TeacherAutocomplete from './TeacherAutocomplete';
import SwipeableCards from './SwipeableCards';
import Avatar from './Avatar';
import EmptyState from './EmptyState';
import Icon from './Icon';
import { StarRating } from './StarRating';
import { timeAgo } from '../utils/timeAgo';
import type { Teacher, TeacherDetail } from '../types';
import { displayDepartment } from '../utils/departments';

interface CompareViewProps {
    compareDetails: TeacherDetail[];
    compareList: Teacher[];
    compareSearchTerm: string;
    setCompareSearchTerm: (v: string) => void;
    compareSearchInputRef: React.RefObject<HTMLInputElement | null>;
    handleCompareAdd: (teacher: Teacher) => void;
    setIsComparing: (v: boolean) => void;
    restoreListScroll: () => void;
    handleTeacherClick: (teacher: Teacher) => void;
    setCompareList: React.Dispatch<React.SetStateAction<Teacher[]>>;
    setCompareDetails: React.Dispatch<React.SetStateAction<TeacherDetail[]>>;
}

const CompareView: React.FC<CompareViewProps> = ({
    compareDetails,
    compareList,
    compareSearchTerm,
    setCompareSearchTerm,
    compareSearchInputRef,
    handleCompareAdd,
    setIsComparing,
    restoreListScroll,
    handleTeacherClick,
    setCompareList,
    setCompareDetails,
}) => {
    const handleRemove = (id: number) => {
        setCompareList(prev => prev.filter(x => x.id !== id));
        setCompareDetails(prev => prev.filter(x => x.id !== id));
    };

    return (
        <div className="compare-view page-enter">
            <div className="compare-view-header">
                <button onClick={() => { setIsComparing(false); restoreListScroll(); }} className="back-button">
                    ← Back to list
                </button>
                <h1 className="gradient-text compare-title"><Icon name="compare" size={26} /> Compare Teachers</h1>
            </div>

            <div className="compare-search">
                <TeacherAutocomplete
                    value={compareSearchTerm}
                    onQueryChange={setCompareSearchTerm}
                    inputRef={compareSearchInputRef}
                    onSelect={(teacher) => {
                        setCompareSearchTerm('');
                        handleCompareAdd(teacher);
                    }}
                    placeholder="Search and add a teacher to compare..."
                />
                <p className="compare-search-hint">
                    {compareList.length >= 3
                        ? '3/3 selected — remove one below to add a different teacher.'
                        : `${compareList.length}/3 selected — tap a result to add it to the comparison.`}
                </p>
            </div>

            {compareDetails.length < 2 ? (
                <div className="compare-selected-preview">
                    {compareList.length > 0 && (
                        <div className="compare-selected-teachers">
                            {compareList.map((teacher) => (
                                <div key={teacher.id} className="compare-selected-card">
                                    <div className="compare-selected-header">
                                        <div className="compare-selected-avatar">
                                            <Avatar
                                                name={teacher.name}
                                                imageUrl={teacher.image_url}
                                                department={teacher.department}
                                                className="compare-selected-photo"
                                                size={56}
                                            />
                                        </div>
                                        <div className="compare-selected-info">
                                            <span className="compare-selected-name">{teacher.name}</span>
                                            <span className="compare-selected-dept">{displayDepartment(teacher.department) || '—'}</span>
                                        </div>
                                        <button
                                            className="compare-selected-remove"
                                            onClick={() => handleRemove(teacher.id)}
                                            aria-label={`Remove ${teacher.name} from comparison`}
                                        >
                                            ✕
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                    <EmptyState
                        icon="compare"
                        title={compareList.length === 0 ? "Start comparing teachers" : "Add one more teacher"}
                        message={
                            compareList.length === 0
                                ? "Search above to add at least 2 teachers, then their reviews appear side by side."
                                : "Search above to add 1 more teacher to start comparing."
                        }
                        compact
                    />
                </div>
            ) : (
                <>
                    <div className="compare-table-wrap">
                        <table className="compare-table">
                            <thead>
                                <tr>
                                    <th className="compare-metric-cell">Attribute</th>
                                    {compareDetails.map((t) => (
                                        <th key={t.id} className="compare-teacher-cell">
                                            <div className="compare-table-teacher">
                                                <Avatar name={t.name} imageUrl={t.image_url} department={t.department} className="compare-table-avatar" size={68} />
                                                <div className="compare-table-teacher-info">
                                                    <span className="compare-table-name">{t.name}</span>
                                                    <span className="compare-table-dept">{displayDepartment(t.department) || '—'}</span>
                                                </div>
                                                <button
                                                    onClick={() => handleRemove(t.id)}
                                                    className="compare-table-remove"
                                                    aria-label={`Remove ${t.name} from comparison`}
                                                >
                                                    ✕
                                                </button>
                                            </div>
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                <tr>
                                    <td className="compare-metric-cell">Reviews</td>
                                    {compareDetails.map((t) => (
                                        <td key={t.id} className="compare-value-cell">
                                            <span className="compare-count-badge">{t.review_count || 0}</span>
                                            <span className="compare-count-label">
                                                {t.review_count === 1 ? 'review' : 'reviews'}
                                            </span>
                                        </td>
                                    ))}
                                </tr>
                                <tr>
                                    <td className="compare-metric-cell">Teaching quality</td>
                                    {compareDetails.map((t) => (
                                        <td key={t.id} className="compare-value-cell">
                                            {(t.rating_count || 0) > 0 && t.avg_quality != null ? (
                                                <span className="compare-rating">
                                                    <StarRating value={t.avg_quality} size={15} label={`Teaching quality ${t.avg_quality.toFixed(1)} out of 5 from ${t.rating_count} ratings`} />
                                                    <span className="compare-rating-text">{t.avg_quality.toFixed(1)} ({t.rating_count})</span>
                                                </span>
                                            ) : '—'}
                                        </td>
                                    ))}
                                </tr>
                                <tr>
                                    <td className="compare-metric-cell">Attendance</td>
                                    {compareDetails.map((t) => (
                                        <td key={t.id} className="compare-value-cell">
                                            {t.avg_attendance != null ? `${t.avg_attendance.toFixed(1)}/5` : '—'}
                                        </td>
                                    ))}
                                </tr>
                                <tr>
                                    <td className="compare-metric-cell">Grading</td>
                                    {compareDetails.map((t) => (
                                        <td key={t.id} className="compare-value-cell">
                                            {t.avg_grading != null ? `${t.avg_grading.toFixed(1)}/5` : '—'}
                                        </td>
                                    ))}
                                </tr>
                                <tr>
                                    <td className="compare-metric-cell">Last review</td>
                                    {compareDetails.map((t) => (
                                        <td key={t.id} className="compare-value-cell">
                                            {t.reviews && t.reviews.length > 0
                                                ? timeAgo(t.reviews[0].created_at)
                                                : '—'}
                                        </td>
                                    ))}
                                </tr>
                                <tr className="compare-review-row">
                                    <td className="compare-metric-cell">Recent review</td>
                                    {compareDetails.map((t) => (
                                        <td key={t.id} className="compare-value-cell">
                                            {t.reviews && t.reviews.length > 0 ? (
                                                <blockquote className="compare-snippet">
                                                    <p className="compare-snippet-text">"{t.reviews[0].comment}"</p>
                                                    <footer className="compare-snippet-author">
                                                        — {t.reviews[0].user_name || 'Anonymous'}
                                                    </footer>
                                                </blockquote>
                                            ) : (
                                                <span className="compare-no-reviews">No reviews yet</span>
                                            )}
                                        </td>
                                    ))}
                                </tr>
                                <tr>
                                    <td className="compare-metric-cell">Profile</td>
                                    {compareDetails.map((t) => (
                                        <td key={t.id} className="compare-value-cell">
                                            <button
                                                onClick={() => {
                                                    setIsComparing(false);
                                                    handleTeacherClick({ ...t } as Teacher);
                                                }}
                                                className="compare-view-btn"
                                            >
                                                View full profile
                                            </button>
                                        </td>
                                    ))}
                                </tr>
                            </tbody>
                        </table>
                        <p className="compare-swipe-hint">← Swipe the table sideways to compare →</p>
                    </div>

                    <SwipeableCards
                        teachers={compareDetails}
                        onRemove={handleRemove}
                        onTeacherClick={(t) => {
                            setIsComparing(false);
                            handleTeacherClick(t);
                        }}
                    />
                </>
            )}
        </div>
    );
};

export default CompareView;
