// Soft-deleted reviews: an admin "delete" stamps reviews.deleted_at instead
// of removing the row, so a mistaken delete can be undone from the admin
// panel (POST /api/admin/reviews/:id/restore). The row, its replies and its
// helpful votes all stay in place; every read path must therefore exclude
// deleted rows explicitly.
//
// The column is added by the boot DDL in jobs/schema.js. Until that has run
// (state.reviewDeletedAtReady === false) these helpers degrade to no-ops
// ('1=1' / '1=0') so no query ever references a column that does not exist
// yet, and the admin delete endpoint falls back to the old hard DELETE.

const state = require('../state');

/**
 * SQL predicate keeping only live (not soft-deleted) reviews.
 * @param {string} [alias] table alias used in the query ('' = unqualified)
 * @returns {string} e.g. 'r.deleted_at IS NULL', or '1=1' pre-migration
 */
const notDeleted = (alias = '') => (state.reviewDeletedAtReady
    ? `${alias ? `${alias}.` : ''}deleted_at IS NULL`
    : '1=1');

/**
 * SQL predicate keeping only soft-deleted reviews (the admin Deleted view).
 * Pre-migration there can be no deleted rows, so it matches nothing.
 */
const deletedOnly = (alias = '') => (state.reviewDeletedAtReady
    ? `${alias ? `${alias}.` : ''}deleted_at IS NOT NULL`
    : '1=0');

/**
 * Predicate for rows that hang off a review (review_replies, review_votes):
 * hide the ones whose parent review is soft-deleted, but keep orphans whose
 * parent is gone entirely (legacy rows) visible/actionable as before.
 * @param {string} alias alias of the child table (must have review_id)
 */
const parentReviewNotDeleted = (alias) => (state.reviewDeletedAtReady
    ? `NOT EXISTS (SELECT 1 FROM reviews _sd WHERE _sd.id = ${alias}.review_id AND _sd.deleted_at IS NOT NULL)`
    : '1=1');

/** True when a loaded review row is soft-deleted (JS-side mirror). */
const isDeletedReview = (row) => Boolean(row && row.deleted_at);

const numOrNull = (value) => {
    if (value === null || value === undefined) return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
};

const isoOrNull = (value) => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
};

/**
 * Content snapshot of a review for the audit log, so what was deleted (or
 * restored) stays on record even if the row is later hard-deleted with its
 * teacher. Fields that do not exist yet on a pre-migration row come out null.
 */
const reviewSnapshot = (row) => ({
    review_id: numOrNull(row && row.id),
    teacher_id: numOrNull(row && row.teacher_id),
    user_name: row && row.user_name != null ? String(row.user_name) : null,
    comment: row && row.comment != null ? String(row.comment) : null,
    courses: row && row.courses != null ? String(row.courses) : null,
    is_approved: numOrNull(row && row.is_approved),
    quality_rating: numOrNull(row && row.quality_rating),
    attendance_rating: numOrNull(row && row.attendance_rating),
    grading_rating: numOrNull(row && row.grading_rating),
    moderation_flag: row && row.moderation_flag != null ? String(row.moderation_flag) : null,
    helpful_count: numOrNull(row && row.helpful_count),
    created_at: isoOrNull(row && row.created_at),
    deleted_at: isoOrNull(row && row.deleted_at)
});

/**
 * audit_logs.details payload for a review delete/restore: JSON carrying the
 * full snapshot (audit_logs.details is TEXT; see jobs/schema.js).
 */
const reviewAuditDetails = (row, { softDelete = true } = {}) => JSON.stringify({
    soft_delete: Boolean(softDelete),
    review: reviewSnapshot(row)
});

module.exports = {
    notDeleted,
    deletedOnly,
    parentReviewNotDeleted,
    isDeletedReview,
    reviewSnapshot,
    reviewAuditDetails
};
