// Junk department names that exist in the teachers table but are not real
// departments. Found in the live GET /api/departments list (2026-12-17):
// "journals" (1 teacher), "No idea" (1), "Visiting" (1) and the institution
// name itself, "University of Management and Technology" (1).
//
// These are data-entry placeholders: /api/departments hides them so they
// never reach the site filter or department listings. The teachers
// themselves stay searchable and no rows are deleted.
//
// Conservative by design: only exact placeholder names and obvious
// placeholder patterns match; real units ("UMT Sialkot Campus", "The
// Directorate of Knowledge and Research Support Services") are kept.
//
// Mirrored on the frontend in frontend/src/utils/departments.ts (which also
// guards snapshot-fed lists). Keep the two lists in sync.

const normalize = (name) =>
    String(name).trim().replace(/\s+/g, ' ').replace(/[.\s]+$/, '').toLowerCase();

const JUNK_EXACT = new Set([
    '',
    '-',
    '—',
    'journals',
    'journal',
    'no idea',
    'visiting',
    'unknown',
    'unassigned',
    'not assigned',
    'no department',
    'no dept',
    'n/a',
    'na',
    'none',
    'null',
    'undefined',
    'tbd',
    'test',
    'testing',
    // The institution's own name used as a department placeholder.
    'umt',
    'university of management and technology',
]);

const JUNK_PATTERNS = [
    /^visiting( faculty| lecturer| teacher)?$/,
    /^journals?$/,
    /^no (idea|department|dept)$/,
];

/** True when a department value is a placeholder that must not be listed. */
const isJunkDepartment = (name) => {
    if (name == null) return true;
    const normalized = normalize(name);
    return JUNK_EXACT.has(normalized) || JUNK_PATTERNS.some((p) => p.test(normalized));
};

/** Drop junk rows from a [{ department, teacher_count }] list. */
const filterDepartmentRows = (rows) =>
    (rows || []).filter((row) => row && !isJunkDepartment(row.department));

module.exports = { isJunkDepartment, filterDepartmentRows };
