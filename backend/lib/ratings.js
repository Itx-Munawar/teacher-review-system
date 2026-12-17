// Star ratings on reviews: quality (teaching), attendance and grading,
// each an integer 1-5 or NULL (old reviews, or a student who skipped the
// stars). Higher is better for students: attendance 5 = very flexible /
// lenient, 1 = very strict; grading 5 = very fair / generous, 1 = very
// strict / unfair.
// Aggregates are computed from APPROVED, not soft-deleted reviews only
// (deleted_at IS NULL once that column exists). rating_count counts
// approved reviews that carry a quality rating; the averages are null when
// no approved review rated that dimension.

const STAR_FIELDS = ['quality_rating', 'attendance_rating', 'grading_rating'];

/**
 * Validate one star-rating input.
 * Absent/null means "no rating" and is always fine; anything present must be
 * an integer 1-5 (a numeric string from a form post is accepted, floats,
 * booleans and out-of-range values are not).
 * @returns {{ ok: true, value: number|null } | { ok: false }}
 */
const parseStarRating = (value) => {
    if (value === undefined || value === null) return { ok: true, value: null };
    if (typeof value === 'boolean') return { ok: false };
    const num = typeof value === 'string' && /^-?\d+$/.test(value.trim())
        ? Number(value.trim())
        : value;
    if (typeof num !== 'number' || !Number.isInteger(num) || num < 1 || num > 5) {
        return { ok: false };
    }
    return { ok: true, value: num };
};

/**
 * SQL select-list fragment adding avg_quality / avg_attendance /
 * avg_grading / rating_count
 * for the teacher row aliased `alias`. Before the boot migration has added
 * the columns (ready=false) it selects honest NULL/0 constants instead, so
 * list/search/detail keep working during the first seconds after deploy.
 */
const aggregateSelect = (alias = 't', ready = true, deletedReady = false) => {
    if (!ready) return 'NULL AS avg_quality, NULL AS avg_attendance, NULL AS avg_grading, 0 AS rating_count';
    const live = deletedReady ? ' AND r.deleted_at IS NULL' : '';
    const sub = (expr) => `(SELECT ${expr} FROM reviews r WHERE r.teacher_id = ${alias}.id AND r.is_approved = 1${live}`;
    return [
        `${sub('ROUND(AVG(r.quality_rating), 1)')} AND r.quality_rating IS NOT NULL) AS avg_quality`,
        `${sub('ROUND(AVG(r.attendance_rating), 1)')} AND r.attendance_rating IS NOT NULL) AS avg_attendance`,
        `${sub('ROUND(AVG(r.grading_rating), 1)')} AND r.grading_rating IS NOT NULL) AS avg_grading`,
        `${sub('COUNT(*)')} AND r.quality_rating IS NOT NULL) AS rating_count`,
    ].join(', ');
};

const round1 = (value) => {
    if (value === null || value === undefined) return null;
    const num = Number(value);
    return Number.isFinite(num) ? Math.round(num * 10) / 10 : null;
};

/** Coerce a teacher row's aggregate fields to numbers/null in place. */
const normalizeAggregates = (row) => {
    if (!row || typeof row !== 'object') return row;
    row.avg_quality = round1(row.avg_quality);
    row.avg_attendance = round1(row.avg_attendance);
    row.avg_grading = round1(row.avg_grading);
    row.rating_count = Number(row.rating_count) || 0;
    return row;
};

/** Ensure a review row always carries all star fields (null when absent). */
const normalizeReviewRatings = (row) => {
    if (!row || typeof row !== 'object') return row;
    for (const field of STAR_FIELDS) {
        const num = Number(row[field]);
        row[field] = row[field] === null || row[field] === undefined || !Number.isInteger(num) ? null : num;
    }
    return row;
};

/**
 * Aggregate math over review rows, mirroring aggregateSelect. Used where the
 * rows are already loaded (SEO page) and by the unit tests.
 */
const computeAggregates = (reviews) => {
    const approved = (reviews || []).filter((r) => r && Number(r.is_approved) === 1 && !r.deleted_at);
    const avg = (field) => {
        const values = approved
            .map((r) => r[field])
            .filter((v) => v !== null && v !== undefined && Number.isInteger(Number(v)))
            .map(Number);
        if (values.length === 0) return null;
        return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
    };
    return {
        avg_quality: avg('quality_rating'),
        avg_attendance: avg('attendance_rating'),
        avg_grading: avg('grading_rating'),
        rating_count: approved.filter((r) => r.quality_rating !== null && r.quality_rating !== undefined).length,
    };
};

module.exports = {
    STAR_FIELDS,
    parseStarRating,
    aggregateSelect,
    normalizeAggregates,
    normalizeReviewRatings,
    computeAggregates,
};
