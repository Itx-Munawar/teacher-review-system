import React from 'react';
import TiltCard from './TiltCard';
import TeacherAutocomplete from './TeacherAutocomplete';
import Avatar from './Avatar';
import { TeacherRatingLine } from './StarRating';
import { TeacherCardSkeleton } from './Skeleton';
import type { Teacher } from '../types';
import { displayDepartment, filterDepartments } from '../utils/departments';

interface TeacherSidebarProps {
    /** Detail/compare/Q&A is open on a phone, where the list is its own page. */
    hiddenOnMobile: boolean;
    /** Optional block above the search box (the compact home intro on phones). */
    intro?: React.ReactNode;
    searchTerm: string;
    handleSearch: (value: string) => void;
    searchInputRef: React.RefObject<HTMLInputElement | null>;
    handleAutocompleteSelect: (teacher: Teacher) => void;
    handleCompareToggle: (teacher: Teacher) => void;
    compareList: Teacher[];
    isSearching: boolean;
    searchResults: Teacher[];
    /** Search fetch failed (distinct from zero matches); shows error + Retry. */
    searchError?: string | null;
    retrySearch?: () => void;
    sortBy: string;
    setSortBy: (value: string) => void;
    departmentFilter: string;
    setDepartmentFilter: (value: string) => void;
    departments: { department: string; teacher_count: number }[];
    loading: boolean;
    error: string | null;
    loadTeachers: (page?: number) => unknown;
    displayTeachers: Teacher[];
    handleTeacherClick: (teacher: Teacher) => void;
    loadingMore: boolean;
    hasMore: boolean;
    loadMore: () => void;
    teachers: Teacher[];
    totalTeachersCount: number;
    /** Where the list came from: a saved copy is shown until the live API answers. */
    listSource?: 'live' | 'updating' | 'offline';
    /** When the saved copy on screen was saved (ms); shown if it is over a day old. */
    listAsOf?: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** " (as of 21 Nov)" for saved copies older than a day, otherwise "". */
export const asOfLabel = (asOf: number | null | undefined, now = Date.now()): string => {
    if (!asOf || !Number.isFinite(asOf) || now - asOf <= DAY_MS) return '';
    return ` (as of ${new Date(asOf).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})`;
};

/** Left column: teacher search, sort/department filters and the paginated teacher list. */
const TeacherSidebar: React.FC<TeacherSidebarProps> = ({
    hiddenOnMobile,
    intro,
    searchTerm,
    handleSearch,
    searchInputRef,
    handleAutocompleteSelect,
    handleCompareToggle,
    compareList,
    isSearching,
    searchResults,
    searchError = null,
    retrySearch,
    sortBy,
    setSortBy,
    departmentFilter,
    setDepartmentFilter,
    departments,
    loading,
    error,
    loadTeachers,
    displayTeachers,
    handleTeacherClick,
    loadingMore,
    hasMore,
    loadMore,
    teachers,
    totalTeachersCount,
    listSource = 'live',
    listAsOf = null,
}) => (
    <div className={`sidebar${hiddenOnMobile ? ' sidebar-hidden-mobile' : ''}${intro ? ' sidebar-with-intro' : ''}`}>
        {intro}
        {/* Search + sort/filter stick together at the top on phones
            (see .sidebar-tools in App.css); display:contents on desktop. */}
        <div className="sidebar-tools">
        <div className="search-box">
            <TeacherAutocomplete
                value={searchTerm}
                onQueryChange={handleSearch}
                inputRef={searchInputRef}
                hideSuggestions
                onSelect={handleAutocompleteSelect}
                onCompare={handleCompareToggle}
                isInCompare={(teacher) => compareList.some(t => t.id === teacher.id)}
            />
            {isSearching && searchTerm && !searchError && (
                <div className="search-info">
                    Found {searchResults.length} teacher{searchResults.length !== 1 ? 's' : ''} matching "{searchTerm}"
                </div>
            )}
        </div>

        {!isSearching && (
            <div className="filter-bar">
                <select
                    className="filter-select"
                    aria-label="Sort teachers"
                    value={sortBy}
                    onChange={(e) => { setSortBy(e.target.value); }}
                >
                    <option value="reviews">Most reviews</option>
                    <option value="name">Name A–Z</option>
                </select>
                <select
                    className="filter-select"
                    aria-label="Filter by department"
                    value={departmentFilter}
                    onChange={(e) => { setDepartmentFilter(e.target.value); }}
                >
                    <option value="">All departments</option>
                    {filterDepartments(departments).map((d) => (
                        <option key={d.department} value={d.department}>
                            {d.department} ({d.teacher_count})
                        </option>
                    ))}
                </select>
            </div>
        )}
        </div>

        <div className="teacher-list">
            {loading ? (
                <>
                    {[...Array(5)].map((_, i) => (
                        <TeacherCardSkeleton key={i} />
                    ))}
                </>
            ) : isSearching && searchError && displayTeachers.length === 0 ? (
                <div className="error-message" role="alert">
                    {searchError} <button onClick={() => retrySearch?.()} className="retry-btn">Retry</button>
                </div>
            ) : error ? (
                <div className="error-message">
                    {error} <button onClick={() => loadTeachers(1)} className="retry-btn">Retry</button>
                </div>
            ) : displayTeachers.length === 0 ? (
                <div className="no-results">No teachers match your search. Try a shorter name or a department.</div>
            ) : (
                <>
                    {isSearching && searchError && (
                        <div className="error-message" role="alert">
                            {searchError} <button onClick={() => retrySearch?.()} className="retry-btn">Retry</button>
                        </div>
                    )}
                    {listSource !== 'live' && (
                        <div className={`list-source-note list-source-${listSource}`} role="status">
                            {listSource === 'updating' ? (
                                <><span className="list-source-dot" aria-hidden="true" /> Showing the saved list{asOfLabel(listAsOf)}, updating…</>
                            ) : (
                                <>Showing the saved list{asOfLabel(listAsOf)}, the live list could not load. <button onClick={() => loadTeachers(1)} className="retry-btn">Retry</button></>
                            )}
                        </div>
                    )}
                    {displayTeachers.map((teacher: Teacher, index: number) => (
                        <div
                            key={teacher.id}
                            className="teacher-card-enter"
                            style={{ animationDelay: `${Math.min(index * 0.06, 0.6)}s` }}
                        >
                            <TiltCard
                                className="teacher-card"
                                maxTilt={6}
                                onClick={() => handleTeacherClick(teacher)}
                            >
                                <Avatar name={teacher.name} imageUrl={teacher.image_url} department={teacher.department} className="teacher-card-image" size={56} priority={index < 6} />
                                <div className="teacher-card-info">
                                    <h3 title={teacher.name}>{teacher.name}</h3>
                                    <p className="department" title={displayDepartment(teacher.department) || undefined}>{displayDepartment(teacher.department) || '—'}</p>
                                    <span className="teacher-card-meta">
                                        <TeacherRatingLine avgQuality={teacher.avg_quality} ratingCount={teacher.rating_count} />
                                        <span className={`reviews-count${teacher.review_count === 0 ? ' reviews-count-zero' : ''}`}>
                                            {teacher.review_count} {teacher.review_count === 1 ? 'review' : 'reviews'}
                                        </span>
                                    </span>
                                </div>
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleCompareToggle(teacher);
                                    }}
                                    className={`compare-toggle-btn ${compareList.some(t => t.id === teacher.id) ? 'compare-toggle-btn-active' : ''}`}
                                    aria-label={`Compare ${teacher.name}`}
                                    title="Add to comparison"
                                >
                                    <span className="compare-check">{compareList.some(t => t.id === teacher.id) ? '✓' : '+'}</span>
                                </button>
                            </TiltCard>
                        </div>
                    ))}
                    {loadingMore && <div className="loading-more">Loading more teachers...</div>}
                    {!isSearching && hasMore && !loadingMore && listSource === 'live' && (
                        <div className="load-more-container">
                            <button onClick={loadMore} className="load-more-btn">
                                Show more teachers ({teachers.length} / {totalTeachersCount})
                            </button>
                        </div>
                    )}
                    {!isSearching && !hasMore && listSource === 'live' && teachers.length > 0 && (
                <div className="end-of-list">You've seen all {totalTeachersCount} teachers</div>
                    )}
                </>
            )}
        </div>
    </div>
);

export default TeacherSidebar;
