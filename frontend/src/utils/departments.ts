/**
 * Junk department names that exist in the teachers table but are not real
 * departments. Found in the live GET /api/departments list (2026-12-17):
 * "journals" (1 teacher), "No idea" (1), "Visiting" (1) and the institution
 * name itself, "University of Management and Technology" (1).
 *
 * These rows are data-entry placeholders, not departments: they must never
 * appear in the department filter, department listings or a teacher's
 * department line. The teachers themselves stay fully searchable — only the
 * bogus label is hidden. Nothing is deleted from the database.
 *
 * Conservative by design: only exact placeholder names and obvious
 * placeholder patterns match. Real units that merely sound unusual
 * ("UMT Sialkot Campus", "The Directorate of Knowledge and Research
 * Support Services", "The College of Arts Science and Technology") are kept.
 *
 * The backend mirrors this list in backend/lib/departments.js so
 * /api/departments is clean too; this frontend guard also covers the
 * build snapshot / saved copy, which can predate the backend filter.
 * Keep the two lists in sync.
 */

const normalize = (name: string): string =>
    name.trim().replace(/\s+/g, ' ').replace(/[.\s]+$/, '').toLowerCase();

/** Exact placeholder values (already normalized). */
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

/** Obvious placeholder patterns (matched against the normalized name). */
const JUNK_PATTERNS: RegExp[] = [
    /^visiting( faculty| lecturer| teacher)?$/,
    /^journals?$/,
    /^no (idea|department|dept)$/,
];

/** True when a department value is a placeholder that must not be shown. */
export const isJunkDepartment = (name: string | null | undefined): boolean => {
    if (name == null) return true;
    const normalized = normalize(String(name));
    return JUNK_EXACT.has(normalized) || JUNK_PATTERNS.some((p) => p.test(normalized));
};

/**
 * The department to display for a teacher, or null when it is junk/missing
 * (callers render "—" or hide the line). Real names are returned trimmed
 * but otherwise untouched.
 */
export const displayDepartment = (name: string | null | undefined): string | null => {
    if (isJunkDepartment(name)) return null;
    return String(name).trim().replace(/\s+/g, ' ');
};

/** Drop junk entries from a departments list (API, snapshot or saved copy). */
export const filterDepartments = <T extends { department: string }>(departments: T[]): T[] =>
    (departments || []).filter((d) => d && !isJunkDepartment(d.department));
