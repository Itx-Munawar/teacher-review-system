// Junk-department filtering for GET /api/departments (no DB needed: the
// route applies filterDepartmentRows to the grouped rows).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { isJunkDepartment, filterDepartmentRows } = require('./departments');

describe('departments junk filter', () => {
    it('flags the junk values found in the live departments list', () => {
        ['journals', 'No idea', 'Visiting', 'University of Management and Technology']
            .forEach((d) => assert.equal(isJunkDepartment(d), true, d));
    });

    it('keeps real departments, including unusual-sounding units', () => {
        [
            'School of Systems and Technology',
            'UMT Sialkot Campus',
            'The Directorate of Knowledge and Research Support Services',
            'The College of Arts Science and Technology',
        ].forEach((d) => assert.equal(isJunkDepartment(d), false, d));
    });

    it('is case/whitespace tolerant and handles missing values', () => {
        assert.equal(isJunkDepartment('  VISITING '), true);
        assert.equal(isJunkDepartment('No Idea.'), true);
        assert.equal(isJunkDepartment(null), true);
        assert.equal(isJunkDepartment(''), true);
    });

    it('filters grouped department rows, preserving counts and order', () => {
        const rows = [
            { department: 'journals', teacher_count: 1 },
            { department: 'School of Science', teacher_count: 76 },
            { department: 'Visiting', teacher_count: 1 },
            { department: 'UMT Sialkot Campus', teacher_count: 137 },
        ];
        assert.deepEqual(filterDepartmentRows(rows), [rows[1], rows[3]]);
    });
});
