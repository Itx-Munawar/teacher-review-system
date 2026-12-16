// Summary fields: v4 category ratings + pros/cons (verdict / key_points /
// best_for / watch_out are legacy, parsed only so pre-v4 cached summaries
// keep rendering their pros/cons while regeneration waits on the budget).
require.cache[require.resolve('./db')] = { exports: { query: async () => [[]] } };

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseSummary, isEnglishSummary } = require('./lib/summaries');

describe('parseSummary v3 fields', () => {
    it('keeps verdict, best_for and watch_out', () => {
        const parsed = parseSummary(JSON.stringify({
            verdict: 'Clear concepts and fair grading.',
            overview: 'Most students are happy with the teaching.',
            key_points: ['Concepts are explained clearly', 'Grading is fair', 'Attendance is strict'],
            pros: ['Explains concepts clearly'],
            cons: ['Strict attendance'],
            best_for: 'Students who attend regularly',
            watch_out: 'Short attendance can cause problems'
        }));
        assert.equal(parsed.verdict, 'Clear concepts and fair grading.');
        assert.deepEqual(parsed.key_points, ['Concepts are explained clearly', 'Grading is fair', 'Attendance is strict']);
        assert.equal(parsed.best_for, 'Students who attend regularly');
        assert.equal(parsed.watch_out, 'Short attendance can cause problems');
    });

    it('old cached summaries without the fields still parse (empty strings)', () => {
        const parsed = parseSummary('{"overview":"Acha teacher hai.","pros":["Fair grading"],"cons":[]}');
        assert.equal(parsed.verdict, '');
        assert.deepEqual(parsed.key_points, []);
        assert.equal(parsed.best_for, '');
        assert.equal(parsed.watch_out, '');
        assert.equal(parsed.overview, 'Acha teacher hai.');
    });

    it('caps lengths and strips whitespace runs', () => {
        const parsed = parseSummary(JSON.stringify({
            verdict: `  ${'very '.repeat(60)}good  `,
            overview: 'All good.',
            key_points: ['One', 'Two', 'Three', 'Four', 'Five'], 
            pros: ['Fair'],
            cons: [],
            best_for: 'x'.repeat(300),
            watch_out: 42
        }));
        assert.ok(parsed.verdict.length <= 160);
        assert.equal(parsed.key_points.length, 4, 'key points capped at 4 bullets');
        assert.ok(!parsed.verdict.includes('  '));
        assert.equal(parsed.best_for.length, 140);
        assert.equal(parsed.watch_out, '42');
    });

    it('empty best_for/watch_out stay empty (model must not invent)', () => {
        const parsed = parseSummary('{"verdict":"All good.","overview":"All good.","pros":["Fair"],"cons":[],"best_for":"","watch_out":""}');
        assert.equal(parsed.best_for, '');
        assert.equal(parsed.watch_out, '');
    });

    it('isEnglishSummary accepts English and rejects Roman Urdu lines', () => {
        const english = parseSummary(JSON.stringify({
            verdict: 'This teacher explains every concept very clearly and grades fairly.',
            overview: 'Most students say the teaching is good and grading is fair.',
            key_points: ['Concepts are explained clearly in every lecture'],
            pros: ['Explains concepts clearly'],
            cons: [],
            best_for: '',
            watch_out: ''
        }));
        assert.equal(isEnglishSummary(english), true);
        const romanUrdu = parseSummary(JSON.stringify({
            verdict: 'Concepts clear hain aur grading bhi fair hai.',
            overview: 'Zyada tar students kehte hain ke parhai achi hai aur grading fair hai.',
            key_points: [],
            pros: ['Concepts clear karte hain'],
            cons: [],
            best_for: '',
            watch_out: ''
        }));
        assert.equal(isEnglishSummary(romanUrdu), false);
    });
});

describe('parseSummary v4 ratings', () => {
    it('keeps integer scores and nulls for unmentioned categories', () => {
        const parsed = parseSummary(JSON.stringify({
            ratings: { attendance: 4, teaching: 9, grading: 8, support: 7, workload: 5, punctuality: null },
            pros: ['Explains concepts clearly'],
            cons: ['Strict attendance']
        }));
        assert.deepEqual(parsed.ratings, { attendance: 4, teaching: 9, grading: 8, support: 7, workload: 5, punctuality: null });
        assert.deepEqual(parsed.pros, ['Explains concepts clearly']);
        assert.deepEqual(parsed.cons, ['Strict attendance']);
    });

    it('clamps, rounds and accepts plain numeric strings', () => {
        const parsed = parseSummary(JSON.stringify({
            ratings: { attendance: 14, teaching: -3, grading: 7.6, support: '8', workload: '5.4', punctuality: 0 },
            pros: ['Fair'],
            cons: []
        }));
        assert.deepEqual(parsed.ratings, { attendance: 10, teaching: 0, grading: 8, support: 8, workload: 5, punctuality: 0 });
    });

    it('non-numeric values stay null - never an invented score', () => {
        const parsed = parseSummary(JSON.stringify({
            ratings: { attendance: 'strict', teaching: true, grading: {}, support: [], workload: '8/10', punctuality: '' },
            pros: ['Fair'],
            cons: []
        }));
        assert.deepEqual(parsed.ratings, { attendance: null, teaching: null, grading: null, support: null, workload: null, punctuality: null });
    });

    it('old cached summaries without ratings parse with all-null ratings', () => {
        const parsed = parseSummary('{"overview":"Most students are happy.","pros":["Fair grading"],"cons":[]}');
        assert.deepEqual(parsed.ratings, { attendance: null, teaching: null, grading: null, support: null, workload: null, punctuality: null });
        assert.deepEqual(parsed.pros, ['Fair grading']);
    });

    it('ratings-only summary (no pros) is usable; empty everything is not', () => {
        const parsed = parseSummary('{"ratings":{"teaching":9},"pros":[],"cons":[]}');
        assert.equal(parsed.ratings.teaching, 9);
        assert.equal(parseSummary('{"ratings":{"teaching":null},"pros":[],"cons":[]}'), null);
        assert.equal(parseSummary('{"pros":[],"cons":[]}'), null);
    });
});
