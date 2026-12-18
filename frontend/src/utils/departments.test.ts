import { describe, it, expect } from 'vitest';
import { isJunkDepartment, displayDepartment, filterDepartments } from './departments';

// Live /api/departments values seen 2026-12-17.
const LIVE_JUNK = ['journals', 'No idea', 'Visiting', 'University of Management and Technology'];
const LIVE_REAL = [
    'Dr Hasan Murad School of Management (HSM)',
    'Institute of Aviation Studies',
    'School of Systems and Technology',
    'School of Science',
    'The College of Arts Science and Technology',
    'The Directorate of Knowledge and Research Support Services',
    'UMT Sialkot Campus',
    'Khurshid Ahmad Institute of Islamic Economics and Finance (KAIIEF)',
];

describe('isJunkDepartment', () => {
    it('flags the junk values found in the live departments list', () => {
        LIVE_JUNK.forEach((d) => expect(isJunkDepartment(d), d).toBe(true));
    });

    it('keeps every real live department, including unusual-sounding units', () => {
        LIVE_REAL.forEach((d) => expect(isJunkDepartment(d), d).toBe(false));
    });

    it('is case/whitespace/punctuation tolerant for placeholders', () => {
        ['  VISITING ', 'No Idea.', 'Journals', 'visiting faculty', 'unknown', 'N/A', 'TBD', 'test', '', '  ', null, undefined]
            .forEach((d) => expect(isJunkDepartment(d as string), String(d)).toBe(true));
    });

    it('does not flag real names that merely contain a junk word', () => {
        expect(isJunkDepartment('School of Visiting Scholars')).toBe(false);
        expect(isJunkDepartment('Journalism and Media Studies')).toBe(false);
    });
});

describe('displayDepartment', () => {
    it('returns null for junk so callers can hide the line / show a dash', () => {
        LIVE_JUNK.forEach((d) => expect(displayDepartment(d)).toBeNull());
        expect(displayDepartment(null)).toBeNull();
        expect(displayDepartment(undefined)).toBeNull();
    });

    it('returns real departments trimmed but otherwise untouched', () => {
        expect(displayDepartment('  School of Science ')).toBe('School of Science');
    });
});

describe('filterDepartments', () => {
    it('drops junk rows from API/snapshot lists and keeps counts', () => {
        const rows = [
            { department: 'School of Science', teacher_count: 76 },
            { department: 'journals', teacher_count: 1 },
            { department: 'No idea', teacher_count: 1 },
            { department: 'Visiting', teacher_count: 1 },
            { department: 'UMT Sialkot Campus', teacher_count: 137 },
        ];
        expect(filterDepartments(rows)).toEqual([rows[0], rows[4]]);
    });
});
