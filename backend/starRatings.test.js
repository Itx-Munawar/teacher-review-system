// Star ratings: input validation and aggregate math (approved reviews only).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
    parseStarRating,
    aggregateSelect,
    normalizeAggregates,
    normalizeReviewRatings,
    computeAggregates,
} = require('./lib/ratings');

describe('parseStarRating', () => {
    it('accepts integers 1-5 and numeric strings', () => {
        for (const [input, value] of [[1, 1], [5, 5], [3, 3], ['4', 4], [' 2 ', 2]]) {
            assert.deepEqual(parseStarRating(input), { ok: true, value });
        }
    });

    it('treats absent/null as no rating', () => {
        assert.deepEqual(parseStarRating(undefined), { ok: true, value: null });
        assert.deepEqual(parseStarRating(null), { ok: true, value: null });
    });

    it('rejects out-of-range, floats, booleans and junk', () => {
        for (const input of [0, 6, -1, 3.5, '3.5', 'five', '', true, false, {}, [], NaN]) {
            assert.equal(parseStarRating(input).ok, false, `expected reject: ${String(input)}`);
        }
    });
});

describe('computeAggregates', () => {
    const review = (quality, approved = 1, attendance = null, grading = null) => ({
        quality_rating: quality,
        attendance_rating: attendance, grading_rating: grading, is_approved: approved,
    });

    it('averages approved rated reviews to 1 decimal and counts quality ratings', () => {
        const agg = computeAggregates([review(5, 1, 1, 5), review(4, 1, 2, 4), review(4)]);
        assert.deepEqual(agg, {
            avg_quality: 4.3, avg_attendance: 1.5, avg_grading: 4.5, rating_count: 3,
        });
    });

    it('ignores pending reviews and unrated approved reviews', () => {
        const agg = computeAggregates([review(1, 0), review(null), review(2)]);
        assert.deepEqual(agg, { avg_quality: 2, avg_attendance: null, avg_grading: null, rating_count: 1 });
    });

    it('returns null averages and zero count when nothing is rated', () => {
        assert.deepEqual(computeAggregates([]), {
            avg_quality: null, avg_attendance: null, avg_grading: null, rating_count: 0,
        });
        assert.deepEqual(
            computeAggregates([review(null)]),
            { avg_quality: null, avg_attendance: null, avg_grading: null, rating_count: 0 }
        );
    });
});

describe('aggregateSelect / normalizers', () => {
    it('selects NULL constants before the columns exist', () => {
        assert.equal(
            aggregateSelect('t', false),
            'NULL AS avg_quality, NULL AS avg_attendance, NULL AS avg_grading, 0 AS rating_count'
        );
    });

    it('aggregates approved reviews only when ready', () => {
        const sql = aggregateSelect('t', true);
        assert.match(sql, /AVG\(r\.quality_rating\)/);
        assert.match(sql, /AVG\(r\.attendance_rating\)/);
        assert.match(sql, /AVG\(r\.grading_rating\)/);
        assert.equal((sql.match(/r\.is_approved = 1/g) || []).length, 4);
    });

    it('coerces driver strings to numbers and keeps nulls', () => {
        const row = normalizeAggregates({
            avg_quality: '4.30', avg_attendance: '1.50', avg_grading: 5, rating_count: '7',
        });
        assert.deepEqual(row, {
            avg_quality: 4.3, avg_attendance: 1.5, avg_grading: 5, rating_count: 7,
        });
        assert.deepEqual(
            normalizeAggregates({}),
            { avg_quality: null, avg_attendance: null, avg_grading: null, rating_count: 0 }
        );
    });

    it('fills missing review star fields with null', () => {
        assert.deepEqual(
            normalizeReviewRatings({ id: 1 }),
            { id: 1, quality_rating: null, attendance_rating: null, grading_rating: null }
        );
        assert.deepEqual(
            normalizeReviewRatings({ quality_rating: 5, attendance_rating: 1, grading_rating: '4' }),
            { quality_rating: 5, attendance_rating: 1, grading_rating: 4 }
        );
    });
});
