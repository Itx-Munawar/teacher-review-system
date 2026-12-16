// Global daily AI budget: DB-backed counter shared by chat + summaries.
// Fake DB emulates the two queries (insert-ignore day row, conditional
// increment) so the cap logic is tested without MySQL.
const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const state = require('./state');
const aiBudget = require('./lib/aiBudget');

const makeFakeDb = () => {
    const rows = new Map(); // day -> { calls, summary_calls }
    return {
        rows,
        query: async (sql, params) => {
            if (sql.startsWith('INSERT INTO ai_usage_daily')) {
                if (!rows.has(params[0])) rows.set(params[0], { calls: 0, summary_calls: 0 });
                return [{ affectedRows: 1 }];
            }
            if (sql.includes('UPDATE ai_usage_daily')) {
                const [summary, day, limit, summaryFlag, summaryLimit] = params;
                const row = rows.get(day);
                if (!row || row.calls >= limit || (summaryFlag && row.summary_calls >= summaryLimit)) {
                    return [{ affectedRows: 0 }];
                }
                row.calls += 1;
                row.summary_calls += summary;
                return [{ affectedRows: 1 }];
            }
            throw new Error(`unexpected SQL: ${sql}`);
        }
    };
};

describe('ai budget', () => {
    beforeEach(() => {
        state.aiBudgetReady = true;
        process.env.AI_DAILY_CALL_BUDGET = '3';
        process.env.SUMMARY_PER_DAY = '2';
    });
    after(() => {
        state.aiBudgetReady = false;
        aiBudget._setDbForTest(null);
        delete process.env.AI_DAILY_CALL_BUDGET;
        delete process.env.SUMMARY_PER_DAY;
    });

    it('counts chat and summary calls against one shared cap', async () => {
        aiBudget._setDbForTest(makeFakeDb());
        assert.equal(await aiBudget.takeAiCall('chat'), true);
        assert.equal(await aiBudget.takeAiCall('summary'), true);
        assert.equal(await aiBudget.takeAiCall('summary'), true);
        assert.equal(await aiBudget.takeAiCall('chat'), false, 'global cap of 3 reached');
        assert.equal(await aiBudget.takeAiCall('summary'), false);
    });

    it('summary sub-cap stops summaries but not chat', async () => {
        process.env.AI_DAILY_CALL_BUDGET = '10';
        aiBudget._setDbForTest(makeFakeDb());
        assert.equal(await aiBudget.takeAiCall('summary'), true);
        assert.equal(await aiBudget.takeAiCall('summary'), true);
        assert.equal(await aiBudget.takeAiCall('summary'), false, 'summary sub-cap of 2 reached');
        assert.equal(await aiBudget.takeAiCall('chat'), true, 'chat still has budget');
    });

    it('fails open before the table exists and on counter errors', async () => {
        state.aiBudgetReady = false;
        aiBudget._setDbForTest({ query: async () => { throw new Error('no table'); } });
        assert.equal(await aiBudget.takeAiCall('chat'), true);
        state.aiBudgetReady = true;
        assert.equal(await aiBudget.takeAiCall('chat'), true, 'DB error must not break chat');
    });

    it('defaults are sane when env is unset or invalid', () => {
        delete process.env.AI_DAILY_CALL_BUDGET;
        delete process.env.SUMMARY_PER_DAY;
        assert.equal(aiBudget.DAILY_LIMIT(), 600);
        assert.equal(aiBudget.SUMMARY_DAILY_LIMIT(), 150);
        process.env.AI_DAILY_CALL_BUDGET = 'nonsense';
        assert.equal(aiBudget.DAILY_LIMIT(), 600);
        process.env.AI_DAILY_CALL_BUDGET = '0';
        assert.equal(aiBudget.DAILY_LIMIT(), 0, 'explicit 0 disables AI calls');
    });
});
