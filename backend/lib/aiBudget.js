// Global daily AI budget, shared by chat and summaries and stored in the
// database so a Render restart/sleep-wake does not reset it (the old summary
// budget was in-memory and counted jobs, not calls: generate + translate is
// two Gemini calls).
//
// Every gemini.generate() call takes one unit before it runs. Summaries also
// have their own sub-cap (SUMMARY_PER_DAY, now counted in calls, not jobs)
// so page-view summaries cannot eat the whole budget and starve chat.
//
// Fails open while the table is still being created at boot, or if the
// counter query errors: the budget is a cost guard, and the per-IP limiters
// still apply. It never throws into a request.

const state = require('../state');
const { logJson } = require('./log');

let dbOverride = null;
const getDb = () => dbOverride || require('../db');

// Free tier is a few hundred requests/day per model across 4 models; 600
// leaves headroom for model fallback while capping a distributed-IP drain.
const DAILY_LIMIT = () => {
    const n = parseInt(process.env.AI_DAILY_CALL_BUDGET, 10);
    return Number.isFinite(n) && n >= 0 ? n : 600;
};
const SUMMARY_DAILY_LIMIT = () => {
    const n = parseInt(process.env.SUMMARY_PER_DAY, 10);
    return Number.isFinite(n) && n >= 0 ? n : 150;
};
// UTC day, matching the old in-memory budget's day boundary.
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Take one unit of today's budget. `kind` is 'chat' or 'summary'.
 * Resolves true when the call may proceed, false when the budget is spent.
 */
const takeAiCall = async (kind = 'chat') => {
    if (!state.aiBudgetReady) return true;
    const summary = kind === 'summary' ? 1 : 0;
    try {
        const db = getDb();
        const day = today();
        await db.query(
            'INSERT INTO ai_usage_daily (day, calls, summary_calls) VALUES (?, 0, 0) ON DUPLICATE KEY UPDATE day = day',
            [day]
        );
        // One conditional UPDATE: parallel callers cannot both take the
        // last unit, and a summary call must fit both caps.
        const [result] = await db.query(
            `UPDATE ai_usage_daily
                SET calls = calls + 1, summary_calls = summary_calls + ?
              WHERE day = ? AND calls < ? AND (? = 0 OR summary_calls < ?)`,
            [summary, day, DAILY_LIMIT(), summary, SUMMARY_DAILY_LIMIT()]
        );
        if (result.affectedRows === 0) {
            logJson('warn', 'ai_budget_exhausted', { kind, limit: DAILY_LIMIT(), summary_limit: SUMMARY_DAILY_LIMIT() });
            return false;
        }
        return true;
    } catch (err) {
        logJson('warn', 'ai_budget_check_failed', { kind, reason: String(err && err.message).slice(0, 200) });
        return true;
    }
};

module.exports = {
    takeAiCall,
    DAILY_LIMIT,
    SUMMARY_DAILY_LIMIT,
    _setDbForTest: (fake) => { dbOverride = fake; }
};
