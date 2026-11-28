// Schema bootstrap safety: Render's free tier boots the server on every
// wake-up, so the bootstrap must never destroy data or re-run one-time jobs.
// Every test builds its own database state, so they can run in any order.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { SKIP, BACKEND_DIR, dbEnv, resetDatabase, dbQuery, startServer, createClient, createAdminAndLogin } = require('../testing/apiHarness');
const { detectFlaggedText, moderationFlagFor } = require('../contentFilter');

const HAND_APPROVED_TEXT = 'Sir is pagal about deadlines but lectures are never bakwas, very clear.';
const FLAGGED_QUESTION = 'What is this bakwas pagal question?';
const SENSITIVE_TEXT = 'he touches girls in lab';

// Fresh schema.sql database with one teacher and three approved reviews:
// a clean one, one an admin approved by hand although the filter flags it,
// and one the sensitive-allegation backfill would mark.
const freshFixture = async () => {
    await resetDatabase();
    const t = await dbQuery("INSERT INTO teachers (name, department) VALUES ('Ayesha Khan', 'School of Science')");
    const insertReview = (comment) => dbQuery('INSERT INTO reviews (teacher_id, comment, is_approved) VALUES (?, ?, 1)', [t.insertId, comment]);
    const clean = await insertReview('Explains every concept clearly and fairly.');
    const hand = await insertReview(HAND_APPROVED_TEXT);
    const sensitive = await insertReview(SENSITIVE_TEXT);
    return { teacherId: t.insertId, reviewId: clean.insertId, handApprovedId: hand.insertId, sensitiveId: sensitive.insertId };
};

const oldAuditRow = (action, details) => dbQuery(
    "INSERT INTO audit_logs (action, details, ip_address, created_at) VALUES (?, ?, 'system', NOW() - INTERVAL 200 DAY)",
    [action, details]
);

// Boot the real server, wait for the background boot jobs, run fn, stop.
const withBoot = async (fn = async () => {}) => {
    const server = await startServer();
    try {
        await server.waitForBootJobs();
        return await fn(server);
    } finally {
        await server.stop();
    }
};

const isApproved = async (id) => Number((await dbQuery('SELECT is_approved FROM reviews WHERE id = ?', [id]))[0].is_approved);
const markerNames = async () => (await dbQuery('SELECT name FROM schema_migrations ORDER BY name')).map((r) => r.name);

describe('schema bootstrap', { skip: SKIP }, () => {
    it('the fixtures really trip the filters', () => {
        assert.equal(detectFlaggedText(HAND_APPROVED_TEXT).flagged, true);
        assert.equal(detectFlaggedText(FLAGGED_QUESTION).flagged, true);
        assert.equal(moderationFlagFor(SENSITIVE_TEXT), 'sensitive');
    });

    it('keeps helpful votes across restarts and re-syncs the counter once', async () => {
        const { reviewId } = await freshFixture();
        await withBoot();
        // The counter drifted to 5 under the old drop-on-boot bug, with one real vote.
        await dbQuery('INSERT INTO review_votes (review_id, voter_hash) VALUES (?, ?)', [reviewId, 'a'.repeat(64)]);
        await dbQuery('UPDATE reviews SET helpful_count = 5 WHERE id = ?', [reviewId]);
        await dbQuery("DELETE FROM schema_migrations WHERE name = 'recount_helpful_2026_11'");

        await withBoot(async () => {
            const votes = await dbQuery('SELECT COUNT(*) AS n FROM review_votes WHERE review_id = ?', [reviewId]);
            assert.equal(Number(votes[0].n), 1, 'boot must not drop review_votes');
            const [row] = await dbQuery('SELECT helpful_count FROM reviews WHERE id = ?', [reviewId]);
            assert.equal(Number(row.helpful_count), 1, 'counter re-synced with the real votes');
        });

        // Later boots: the vote is still there and the recount does not run again.
        await dbQuery('UPDATE reviews SET helpful_count = 3 WHERE id = ?', [reviewId]);
        await withBoot(async () => {
            const votes = await dbQuery('SELECT COUNT(*) AS n FROM review_votes WHERE review_id = ?', [reviewId]);
            assert.equal(Number(votes[0].n), 1);
            const [row] = await dbQuery('SELECT helpful_count FROM reviews WHERE id = ?', [reviewId]);
            assert.equal(Number(row.helpful_count), 3, 'recount is one-time only');
        });
    });

    it('adopts the old review-sweep marker, keeps sweep records through pruning, still prunes other old rows, and never re-runs', async () => {
        const { handApprovedId } = await freshFixture();
        // A database from before schema_migrations: the review sweep ran long
        // ago and only an old audit_logs row remembers it.
        await oldAuditRow('SWEEP_REVIEWS', '{"scanned":1,"queued":0}');
        await oldAuditRow('ADMIN_LOGIN', 'old login');
        await oldAuditRow('DELETE_REVIEW', 'old delete');

        await withBoot(async () => {
            assert.equal(await isApproved(handApprovedId), 1, 'hand-approved review stays published');
            assert.ok((await markerNames()).includes('sweep_reviews'), 'legacy marker adopted');
            const sweepRows = await dbQuery("SELECT id FROM audit_logs WHERE action = 'SWEEP_REVIEWS'");
            assert.equal(sweepRows.length, 1, 'the 200-day-old sweep record survives pruning');
            const otherOld = await dbQuery(
                "SELECT id FROM audit_logs WHERE action IN ('ADMIN_LOGIN', 'DELETE_REVIEW') AND created_at < NOW() - INTERVAL 100 DAY"
            );
            assert.equal(otherOld.length, 0, 'old non-sweep audit rows are still pruned');
        });

        // Even with the audit row gone entirely, the sweep stays done.
        await dbQuery("DELETE FROM audit_logs WHERE action = 'SWEEP_REVIEWS'");
        await withBoot(async () => {
            assert.equal(await isApproved(handApprovedId), 1, 'sweep must not run again');
            const sweepRows = await dbQuery("SELECT id FROM audit_logs WHERE action = 'SWEEP_REVIEWS'");
            assert.equal(sweepRows.length, 0, 'no second sweep record');
        });
    });

    it('adopts the old Q&A-sweep and sensitive-backfill markers without re-running them', async () => {
        const { teacherId, sensitiveId } = await freshFixture();
        const q = await dbQuery('INSERT INTO questions (teacher_id, question, is_approved) VALUES (?, ?, 1)', [teacherId, FLAGGED_QUESTION]);
        await oldAuditRow('SWEEP_QA', '{"questions":0,"answers":0,"courses":0}');
        await oldAuditRow('FLAG_SENSITIVE_REVIEWS', '{"version":2,"scanned":3,"flagged":0}');

        await withBoot(async () => {
            const names = await markerNames();
            assert.ok(names.includes('sweep_qa'), 'Q&A marker adopted');
            assert.ok(names.includes('flag_sensitive_reviews_v2'), 'sensitive marker adopted');
            const [question] = await dbQuery('SELECT is_approved FROM questions WHERE id = ?', [q.insertId]);
            assert.equal(Number(question.is_approved), 1, 'Q&A sweep did not re-run');
            const [review] = await dbQuery('SELECT moderation_flag FROM reviews WHERE id = ?', [sensitiveId]);
            assert.equal(review.moderation_flag, null, 'sensitive backfill did not re-run');
        });

        // An older lexicon version is NOT adopted: the v2 backfill runs once.
        await dbQuery("DELETE FROM schema_migrations WHERE name = 'flag_sensitive_reviews_v2'");
        await dbQuery("UPDATE audit_logs SET details = '{\"version\":1}' WHERE action = 'FLAG_SENSITIVE_REVIEWS'");
        await withBoot(async () => {
            const [review] = await dbQuery('SELECT moderation_flag FROM reviews WHERE id = ?', [sensitiveId]);
            assert.equal(review.moderation_flag, 'sensitive', 'v1 marker does not satisfy v2');
        });
    });

    it('a fresh database runs the sweep exactly once', async () => {
        const { handApprovedId } = await freshFixture();
        await withBoot(async () => {
            assert.equal(await isApproved(handApprovedId), 0, 'first-ever sweep queues the flagged review');
        });
        // Admin re-approves by hand; another boot must leave it alone.
        await dbQuery('UPDATE reviews SET is_approved = 1 WHERE id = ?', [handApprovedId]);
        await withBoot(async () => {
            assert.equal(await isApproved(handApprovedId), 1);
        });
    });

    it('if the marker cannot be written, the one-time jobs do not run at all', async () => {
        const { handApprovedId, sensitiveId } = await freshFixture();
        // schema_migrations exists but rejects every marker insert.
        await dbQuery('CREATE TABLE schema_migrations (name VARCHAR(100) NOT NULL PRIMARY KEY, required_col INT NOT NULL, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)');

        await withBoot(async (server) => {
            assert.equal(await isApproved(handApprovedId), 1, 'review sweep did not run without a marker');
            const [review] = await dbQuery('SELECT moderation_flag FROM reviews WHERE id = ?', [sensitiveId]);
            assert.equal(review.moderation_flag, null, 'sensitive backfill did not run without a marker');
            assert.match(server.log(), /Review filter sweep failed/);
        });

        // Once markers can be recorded, the sweep runs - once.
        await dbQuery('DROP TABLE schema_migrations');
        await withBoot(async () => {
            assert.equal(await isApproved(handApprovedId), 0);
        });
        await dbQuery('UPDATE reviews SET is_approved = 1 WHERE id = ?', [handApprovedId]);
        await withBoot(async () => {
            assert.equal(await isApproved(handApprovedId), 1);
        });
    });
});

// runOnce in its own process (db.js keeps a keep-alive timer running).
const RUN_ONCE_SCRIPT = `
const { runOnce } = require('./jobs/migrations');
const [, name, failName] = process.argv;
(async () => {
    let runs = 0;
    const slow = async () => { runs += 1; await new Promise((r) => setTimeout(r, 300)); return 'done'; };
    const outcomes = await Promise.all(Array.from({ length: 5 }, () => runOnce(name, slow)));
    let failRuns = 0;
    let threw = false;
    try { await runOnce(failName, async () => { failRuns += 1; throw new Error('boom'); }); } catch (e) { threw = true; }
    const retry = await runOnce(failName, async () => { failRuns += 1; return 'ok'; });
    console.log('RESULT ' + JSON.stringify({ runs, outcomes, threw, failRuns, retry }));
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
`;

const runOnceInChild = (name, failName) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', RUN_ONCE_SCRIPT, name, failName], {
        cwd: BACKEND_DIR,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, ...dbEnv() },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => {
        const line = out.split('\n').find((l) => l.startsWith('RESULT '));
        if (code !== 0 || !line) return reject(new Error(`runOnce child failed (${code}):\n${out}`));
        resolve(JSON.parse(line.slice(7)));
    });
});

describe('runOnce', { skip: SKIP }, () => {
    it('runs fn exactly once under concurrent calls and releases the claim when fn throws', async () => {
        await resetDatabase();
        const result = await runOnceInChild('test_concurrent_job', 'test_failing_job');
        assert.equal(result.runs, 1, 'five concurrent callers, one run');
        assert.equal(result.outcomes.filter((o) => o === 'ran').length, 1);
        assert.equal(result.outcomes.filter((o) => o === 'skipped').length, 4);
        assert.equal(result.threw, true, 'a failing job rethrows');
        assert.equal(result.failRuns, 2, 'after a failure the claim is released and the job can run again');
        assert.equal(result.retry, 'ran');
        const rows = await dbQuery("SELECT name, details FROM schema_migrations WHERE name LIKE 'test_%' ORDER BY name");
        assert.deepEqual(rows.map((r) => [r.name, r.details]), [['test_concurrent_job', 'done'], ['test_failing_job', 'ok']]);
    });
});

describe('teacher list cache and admin cookie', { skip: SKIP }, () => {
    let server;

    before(async () => {
        await resetDatabase();
        await dbQuery("INSERT INTO teachers (name, department) VALUES ('Ayesha Khan', 'School of Science')");
        server = await startServer();
    });

    after(async () => {
        if (server) await server.stop();
    });

    it('a forged admin_token cookie does not bypass the public cache', async () => {
        const res = await createClient(server.baseUrl).get('/api/teachers', {
            headers: { Cookie: 'admin_token=forged.not-a-real-session' }
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
    });

    it('a real admin session still gets a fresh, private list', async () => {
        const admin = await createAdminAndLogin(server.baseUrl);
        const res = await admin.get('/api/teachers');
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'private, no-store');
    });
});
