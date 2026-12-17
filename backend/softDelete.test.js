// Soft-delete reviews: SQL predicates (incl. pre-migration degradation),
// audit snapshot payload, aggregate exclusion and sweep behaviour.
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const state = require('./state');
const {
    notDeleted, deletedOnly, parentReviewNotDeleted,
    isDeletedReview, reviewSnapshot, reviewAuditDetails
} = require('./lib/softDelete');
const { aggregateSelect, computeAggregates } = require('./lib/ratings');
const { sweepExistingReviews, sweepExistingQa } = require('./contentFilter');

describe('soft-delete predicates', () => {
    let saved;
    beforeEach(() => { saved = state.reviewDeletedAtReady; });
    afterEach(() => { state.reviewDeletedAtReady = saved; });

    it('exclude deleted rows once the column exists', () => {
        state.reviewDeletedAtReady = true;
        assert.equal(notDeleted(), 'deleted_at IS NULL');
        assert.equal(notDeleted('r'), 'r.deleted_at IS NULL');
        assert.equal(deletedOnly('r'), 'r.deleted_at IS NOT NULL');
        assert.match(parentReviewNotDeleted('rp'), /NOT EXISTS \(SELECT 1 FROM reviews _sd WHERE _sd\.id = rp\.review_id AND _sd\.deleted_at IS NOT NULL\)/);
    });

    it('degrade to no-ops before the boot migration (no missing-column SQL)', () => {
        state.reviewDeletedAtReady = false;
        assert.equal(notDeleted(), '1=1');
        assert.equal(notDeleted('r'), '1=1');
        assert.equal(deletedOnly('r'), '1=0', 'deleted view matches nothing pre-migration');
        assert.equal(parentReviewNotDeleted('rp'), '1=1');
    });

    it('isDeletedReview mirrors the row state', () => {
        assert.equal(isDeletedReview({ deleted_at: '2026-12-17 10:00:00' }), true);
        assert.equal(isDeletedReview({ deleted_at: null }), false);
        assert.equal(isDeletedReview({}), false);
        assert.equal(isDeletedReview(null), false);
    });
});

describe('audit snapshot', () => {
    const row = {
        id: 42, teacher_id: 7, user_name: 'Ali', comment: 'Strict but fair in every exam.',
        courses: '["Calculus"]', is_approved: 1, quality_rating: 4, attendance_rating: 2,
        grading_rating: 5, moderation_flag: null, helpful_count: 3,
        created_at: new Date('2026-12-01T10:00:00Z'), deleted_at: null
    };

    it('keeps comment, ratings, teacher and reviewer', () => {
        assert.deepEqual(reviewSnapshot(row), {
            review_id: 42, teacher_id: 7, user_name: 'Ali',
            comment: 'Strict but fair in every exam.', courses: '["Calculus"]',
            is_approved: 1, quality_rating: 4, attendance_rating: 2, grading_rating: 5,
            moderation_flag: null, helpful_count: 3,
            created_at: '2026-12-01T10:00:00.000Z', deleted_at: null
        });
    });

    it('serialises to a JSON audit payload and tolerates pre-migration rows', () => {
        const parsed = JSON.parse(reviewAuditDetails(row, { softDelete: true }));
        assert.equal(parsed.soft_delete, true);
        assert.equal(parsed.review.comment, row.comment);
        assert.equal(parsed.review.quality_rating, 4);

        const legacy = JSON.parse(reviewAuditDetails(
            { id: 1, teacher_id: 2, comment: 'old row', user_name: 'Anonymous', is_approved: 0 },
            { softDelete: false }
        ));
        assert.equal(legacy.soft_delete, false);
        assert.equal(legacy.review.quality_rating, null);
        assert.equal(legacy.review.deleted_at, null);
    });
});

describe('rating aggregates exclude soft-deleted reviews', () => {
    it('aggregateSelect adds the deleted predicate only when ready', () => {
        const withDeleted = aggregateSelect('t', true, true);
        assert.equal((withDeleted.match(/r\.deleted_at IS NULL/g) || []).length, 4);
        assert.ok(!aggregateSelect('t', true, false).includes('deleted_at'));
        assert.ok(!aggregateSelect('t', true).includes('deleted_at'), 'default keeps old SQL');
    });

    it('computeAggregates ignores deleted rows', () => {
        const agg = computeAggregates([
            { quality_rating: 5, attendance_rating: 5, grading_rating: 5, is_approved: 1, deleted_at: '2026-12-17' },
            { quality_rating: 3, attendance_rating: 3, grading_rating: 3, is_approved: 1, deleted_at: null }
        ]);
        assert.deepEqual(agg, { avg_quality: 3, avg_attendance: 3, avg_grading: 3, rating_count: 1 });
    });
});

describe('sweeps and soft delete / Q&A flags', () => {
    const pageRows = (rows, params) => rows
        .filter((row) => Number(row.id) > Number(params[0]))
        .slice(0, Number(params[1]));

    it('review sweep skips soft-deleted rows in scan and update', async () => {
        const rows = [
            { id: 1, comment: 'fucking terrible', user_name: 'A', courses: null, is_approved: 1 }
        ];
        const queries = [];
        const db = {
            query: async (sql, params = []) => {
                queries.push(sql);
                if (sql.startsWith('SELECT')) return [pageRows(rows, params), []];
                return [{ affectedRows: 1 }, []];
            }
        };
        const result = await sweepExistingReviews(db, { excludeDeleted: true });
        assert.equal(result.toQueue, 1);
        assert.ok(queries[0].includes('deleted_at IS NULL'), 'scan excludes deleted');
        assert.ok(queries[1].includes('deleted_at IS NULL'), 'update excludes deleted');

        queries.length = 0;
        await sweepExistingReviews(db);
        assert.ok(!queries.some((q) => q.includes('deleted_at')), 'pre-migration SQL unchanged');
    });

    it('Q&A sweep persists moderation flags when the columns exist', async () => {
        const data = {
            questions: [
                { id: 11, question: 'call me on 0300 1234567 for notes?', is_approved: 0 },
                { id: 12, question: 'is the final cumulative?', is_approved: 1 }
            ],
            answers: [
                { id: 21, answer: 'see https://example.com/notes', is_approved: 1 }
            ],
            courses: []
        };
        const updates = [];
        const db = {
            query: async (sql, params = []) => {
                if (sql.startsWith('SELECT')) {
                    if (sql.includes('question_answers')) return [pageRows(data.answers, params), []];
                    if (sql.includes('FROM questions')) return [pageRows(data.questions, params), []];
                    return [pageRows(data.courses, params), []];
                }
                updates.push({ sql, params });
                return [{ affectedRows: 1 }, []];
            }
        };
        const result = await sweepExistingQa(db, { persistModerationFlag: true });
        assert.equal(result.questions.alreadyQueued, 1, 'contact-info question stays queued');
        assert.equal(result.answers.toQueue, 1, 'contact-info answer queued');
        const flagUpdates = updates.filter((u) => u.sql.includes('SET moderation_flag = ?'));
        assert.equal(flagUpdates.length, 2, 'one flag update per Q&A table');
        assert.ok(flagUpdates.some((u) => u.sql.includes('UPDATE questions') && u.params[0] === 'contact-info' && u.params.includes(11)));
        assert.ok(flagUpdates.some((u) => u.sql.includes('UPDATE question_answers') && u.params[0] === 'contact-info' && u.params.includes(21)));

        updates.length = 0;
        await sweepExistingQa(db);
        assert.ok(!updates.some((u) => u.sql.includes('moderation_flag')), 'no flag writes pre-migration');
    });
});
