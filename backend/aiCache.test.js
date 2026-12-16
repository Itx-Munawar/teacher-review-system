// AI cache invalidation keys: the summary signature and the chat knowledge
// version must change when ANY approved review/Q&A is edited or removed,
// not only when a new one arrives (the old count/max-id scheme missed edits,
// so removed text lived on in summaries and saved chat answers).
require.cache[require.resolve('./db')] = { exports: { query: async () => [[]] } };

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { _signatureFor } = require('./lib/summaries');
const { buildKnowledge } = require('./lib/chatKnowledge');

const reviews = [
    { id: 1, teacher_id: 9, comment: 'Grading fair hai.', courses: '["Calculus I"]' },
    { id: 2, teacher_id: 9, comment: 'Attendance strict hai.', courses: null },
    { id: 3, teacher_id: 9, comment: 'Concepts clear karte hain.', courses: null }
];

describe('summary signature', () => {
    it('is stable for the same reviews in any row order and fits CHAR(40)', () => {
        const sig = _signatureFor(reviews);
        assert.match(sig, /^[0-9a-f]{40}$/);
        assert.equal(_signatureFor([...reviews].reverse()), sig);
    });

    it('changes when an older review is edited, unapproved or deleted', () => {
        const sig = _signatureFor(reviews);
        const edited = reviews.map((r) => (r.id === 1 ? { ...r, comment: 'Grading bohat sakht hai.' } : r));
        assert.notEqual(_signatureFor(edited), sig, 'edit of a non-newest review');
        assert.notEqual(_signatureFor(reviews.slice(1)), sig, 'oldest review removed');
        assert.notEqual(_signatureFor(reviews.slice(0, 2)), sig, 'newest review removed');
        const retagged = reviews.map((r) => (r.id === 2 ? { ...r, courses: '["OOP"]' } : r));
        assert.notEqual(_signatureFor(retagged), sig, 'course tag change');
    });
});

describe('chat knowledge version', () => {
    const teachers = [{ id: 9, name: 'Waqar Ashiq', department: 'SST' }];
    const qa = [{ question_id: 5, teacher_id: 9, question: 'Curve hai?', answer_id: 7, answer: 'Haan, thora sa.' }];
    const version = (r, q) => buildKnowledge(teachers, r, q).version;

    it('changes on review edit/removal and Q&A edit/removal', () => {
        const base = version(reviews, qa);
        assert.equal(version(reviews, qa), base, 'stable when nothing changed');
        const edited = reviews.map((r) => (r.id === 1 ? { ...r, comment: 'Changed.' } : r));
        assert.notEqual(version(edited, qa), base, 'review edited');
        assert.notEqual(version(reviews.slice(1), qa), base, 'review removed');
        assert.notEqual(version(reviews, [{ ...qa[0], answer: 'Nahi.' }]), base, 'answer edited');
        assert.notEqual(version(reviews, []), base, 'Q&A removed');
    });
});
