// One-time job markers (schema_migrations).
//
// One-time jobs (retroactive filter sweeps, data fixes) used to remember that
// they had run through a row in audit_logs. audit_logs is pruned after 90
// days, so once the marker aged out the "one-time" job ran again on the next
// boot. This table is never pruned.

const db = require('../db');
const state = require('../state');

// schema_migrations names for the one-time jobs.
const REVIEW_SWEEP_MARKER = 'sweep_reviews';
const QA_SWEEP_MARKER = 'sweep_qa';
const HELPFUL_RECOUNT_MARKER = 'recount_helpful_2026_11';
const sensitiveBackfillMarker = (version) => `flag_sensitive_reviews_v${version}`;

const clipDetails = (details) => (details == null ? null : String(details).slice(0, 500));

const ensureMigrationsTable = async () => {
    await db.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            name VARCHAR(100) NOT NULL,
            details VARCHAR(500) DEFAULT NULL,
            applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (name)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    state.migrationsReady = true;
};

// Fail closed: a one-time job must never run without a place to record that
// it ran. If the table could not be created at boot, try once more here and
// throw if it is still unavailable.
const requireMigrationsTable = async () => {
    if (state.migrationsReady) return;
    await ensureMigrationsTable();
};

const hasMigration = async (name) => {
    await requireMigrationsTable();
    const [rows] = await db.query('SELECT 1 FROM schema_migrations WHERE name = ? LIMIT 1', [name]);
    return rows.length > 0;
};

const markMigration = async (name, details = null) => {
    await requireMigrationsTable();
    await db.query('INSERT IGNORE INTO schema_migrations (name, details) VALUES (?, ?)', [name, clipDetails(details)]);
};

// Runs fn at most once per database, even when two instances boot at the
// same time (overlapping Render deploys): the marker row is claimed FIRST with
// INSERT IGNORE, and only the caller whose insert actually landed runs fn.
// If fn throws, the claim is released so a later attempt can retry. (A process
// killed mid-job leaves the 'running' claim behind; the job then stays
// skipped, which fails closed - delete the row to re-run it.)
//
// options.adoptLegacy: async () => details|null. For databases that ran the
// job before schema_migrations existed: when it returns a value, the claim is
// kept as the marker and fn is skipped.
//
// Resolves to 'ran', 'adopted' or 'skipped' (already done, or another
// instance holds the claim). Throws if the marker cannot be written, in which
// case fn has not run.
const runOnce = async (name, fn, { adoptLegacy } = {}) => {
    await requireMigrationsTable();
    const [claim] = await db.query(
        "INSERT IGNORE INTO schema_migrations (name, details) VALUES (?, 'running')",
        [name]
    );
    if (claim.affectedRows !== 1) return 'skipped';

    let outcome = 'ran';
    let details;
    try {
        const legacy = adoptLegacy ? await adoptLegacy() : null;
        if (legacy != null) {
            outcome = 'adopted';
            details = legacy;
        } else {
            details = await fn();
        }
    } catch (error) {
        await db.query("DELETE FROM schema_migrations WHERE name = ? AND details = 'running'", [name])
            .catch((releaseErr) => console.error(`⚠️ Could not release migration claim ${name}:`, releaseErr.message));
        throw error;
    }
    // The claim row already marks the job done; this only records details.
    await db.query('UPDATE schema_migrations SET details = ? WHERE name = ?', [clipDetails(details ?? outcome), name])
        .catch((detailsErr) => console.error(`⚠️ Could not record details for ${name}:`, detailsErr.message));
    return outcome;
};

module.exports = {
    REVIEW_SWEEP_MARKER,
    QA_SWEEP_MARKER,
    HELPFUL_RECOUNT_MARKER,
    sensitiveBackfillMarker,
    ensureMigrationsTable,
    hasMigration,
    markMigration,
    runOnce
};
