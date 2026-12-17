// Teacher search ranking (lib/searchRank.js): tier order, fuzzy threshold,
// review_count tie-break. Pure functions, no database needed.
const { test } = require('node:test');
const assert = require('node:assert');
const { rankTeachers, scoreTeacherMatch, TIER } = require('./searchRank');

const TEACHERS = [
    { id: 1, name: 'Waqas Ahmad', department: 'Computer Science', review_count: 50 },
    { id: 2, name: 'Waqar Ashiq', department: 'Computer Science', review_count: 3 },
    { id: 3, name: 'Muhammad Waqar', department: 'Mathematics', review_count: 99 },
    { id: 4, name: 'Muhammad Ali', department: 'Computer Science', review_count: 7 },
    { id: 5, name: 'Ayesha Khan', department: 'Business', review_count: 20 },
    { id: 6, name: 'Zainab Tariq', department: 'Science', review_count: 10 }
];

const names = (rows) => rows.map((r) => r.name);

test('junk queries return zero results instead of SOUNDEX neighbours', () => {
    assert.deepStrictEqual(rankTeachers('zzzzqq', TEACHERS), []);
    assert.deepStrictEqual(rankTeachers('xyzabc', TEACHERS), []);
    assert.deepStrictEqual(rankTeachers('zz', TEACHERS), []);
    assert.deepStrictEqual(rankTeachers('%', TEACHERS), [], 'LIKE wildcards are literal');
    assert.deepStrictEqual(rankTeachers('_', TEACHERS), []);
    assert.deepStrictEqual(rankTeachers('', TEACHERS), []);
});

test('a one-typo query ranks the intended teacher first', () => {
    // Muhammad Waqar has far more reviews, but the typo matches Waqar
    // Ashiq's first name, so he wins the fuzzy tier.
    const results = rankTeachers('Waqr', TEACHERS);
    assert.strictEqual(results[0].name, 'Waqar Ashiq');
    assert.strictEqual(results[0].match_rank, TIER.FUZZY);
});

test('tier order: exact > prefix > word-prefix > substring > fuzzy', () => {
    assert.strictEqual(scoreTeacherMatch('Waqar Ashiq', TEACHERS[1]).tier, TIER.EXACT);
    assert.strictEqual(scoreTeacherMatch('waqar', TEACHERS[1]).tier, TIER.PREFIX);
    assert.strictEqual(scoreTeacherMatch('ashiq', TEACHERS[1]).tier, TIER.WORD_PREFIX);
    assert.strictEqual(scoreTeacherMatch('aqar', TEACHERS[1]).tier, TIER.SUBSTRING);
    assert.strictEqual(scoreTeacherMatch('waqr', TEACHERS[1]).tier, TIER.FUZZY);

    // One query, every tier present: prefix (Waqar Ashiq) before
    // word-prefix (Muhammad Waqar) before fuzzy (Waqas Ahmad).
    assert.deepStrictEqual(names(rankTeachers('waqar', TEACHERS)),
        ['Waqar Ashiq', 'Muhammad Waqar', 'Waqas Ahmad']);
});

test('review_count breaks ties within a tier', () => {
    // Both are name-prefix matches for "muhammad"; the reviewed one wins.
    assert.deepStrictEqual(names(rankTeachers('muhammad', TEACHERS)),
        ['Muhammad Waqar', 'Muhammad Ali']);
});

test('misspellings and transpositions still match', () => {
    assert.ok(names(rankTeachers('Muhamad', TEACHERS)).includes('Muhammad Ali'));
    assert.ok(names(rankTeachers('ail', TEACHERS)).includes('Muhammad Ali'), 'transposed letters');
    assert.ok(names(rankTeachers('aysha', TEACHERS)).includes('Ayesha Khan'));
});

test('word order does not matter, every token must match', () => {
    assert.deepStrictEqual(names(rankTeachers('khan ayesha', TEACHERS)), ['Ayesha Khan']);
    assert.deepStrictEqual(rankTeachers('ayesha waqar', TEACHERS), [],
        'no teacher matches both tokens');
});

test('department matches rank last, below name matches', () => {
    const results = rankTeachers('science', TEACHERS);
    assert.ok(results.length > 0);
    assert.ok(results.every((r) => r.match_rank === TIER.DEPARTMENT));
    // Zainab's department is exactly "Science" but that still loses to
    // any name match; here there are none, so review_count orders them.
    assert.strictEqual(results[0].name, 'Waqas Ahmad');
});

test('limit caps the result list after ranking', () => {
    const results = rankTeachers('muhammad', TEACHERS, 1);
    assert.deepStrictEqual(names(results), ['Muhammad Waqar']);
});

test('case, punctuation and extra spaces are ignored', () => {
    assert.strictEqual(rankTeachers('  WAQAR   Ashiq ', TEACHERS)[0].name, 'Waqar Ashiq');
    assert.strictEqual(rankTeachers('dr. waqar', [
        { id: 9, name: 'Dr Waqar Ashiq', department: 'CS', review_count: 0 }
    ])[0].name, 'Dr Waqar Ashiq');
});
