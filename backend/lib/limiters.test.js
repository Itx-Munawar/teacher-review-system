// Submission ceilings (lib/limiters.js): per-IP daily cap, coarse
// connecting-address cap, site-wide hourly cap. The counter is pure and
// clock-injected; the middleware test uses a tiny in-process Express app
// like test/clientIp.test.js. No database needed.
const { test, describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { createSubmissionCounter, submissionLimitsFromEnv, submissionCap } = require('./limiters');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// A fixed instant safely inside a UTC day/hour window.
const T0 = Date.UTC(2026, 11, 17, 12, 30, 0);

const limits = (overrides = {}) => ({ perIpDaily: 20, connectingDaily: 500, siteHourly: 200, ...overrides });

test('env limits: sane defaults, overrides, junk falls back, 0 disables', () => {
    assert.deepStrictEqual(submissionLimitsFromEnv({}),
        { perIpDaily: 20, connectingDaily: 500, siteHourly: 200 });
    assert.deepStrictEqual(submissionLimitsFromEnv({
        SUBMISSION_IP_DAILY_MAX: '5',
        SUBMISSION_CONNECTING_DAILY_MAX: '50',
        SUBMISSION_SITE_HOURLY_MAX: '0'
    }), { perIpDaily: 5, connectingDaily: 50, siteHourly: 0 });
    assert.deepStrictEqual(submissionLimitsFromEnv({
        SUBMISSION_IP_DAILY_MAX: 'lots',
        SUBMISSION_SITE_HOURLY_MAX: '-3'
    }), { perIpDaily: 20, connectingDaily: 500, siteHourly: 200 });
});

test('per-IP daily cap blocks the 21st submission and resets next day', () => {
    const counter = createSubmissionCounter();
    const keys = { ipKey: '1.2.3.4', connectingKey: '1.2.3.4' };
    for (let i = 0; i < 20; i += 1) {
        assert.strictEqual(counter.tryConsume(keys, limits(), T0).allowed, true, `submission ${i + 1}`);
    }
    const blocked = counter.tryConsume(keys, limits(), T0);
    assert.strictEqual(blocked.allowed, false);
    assert.strictEqual(blocked.scope, 'ip');
    assert.ok(blocked.retryAfterSeconds > 0 && blocked.retryAfterSeconds <= DAY / 1000);

    // Another visitor is unaffected; the same visitor is fine tomorrow.
    assert.strictEqual(counter.tryConsume(
        { ipKey: '5.6.7.8', connectingKey: '5.6.7.8' }, limits(), T0).allowed, true);
    assert.strictEqual(counter.tryConsume(keys, limits(), T0 + DAY).allowed, true);
});

test('site-wide hourly cap blocks everyone, then resets next hour', () => {
    const counter = createSubmissionCounter();
    const small = limits({ perIpDaily: 0, connectingDaily: 0, siteHourly: 3 });
    for (let i = 0; i < 3; i += 1) {
        const keys = { ipKey: `10.0.0.${i}`, connectingKey: `10.0.0.${i}` };
        assert.strictEqual(counter.tryConsume(keys, small, T0).allowed, true);
    }
    const blocked = counter.tryConsume({ ipKey: '10.0.0.99', connectingKey: '10.0.0.99' }, small, T0);
    assert.strictEqual(blocked.allowed, false);
    assert.strictEqual(blocked.scope, 'site');
    assert.ok(blocked.retryAfterSeconds <= HOUR / 1000);
    assert.strictEqual(counter.tryConsume(
        { ipKey: '10.0.0.99', connectingKey: '10.0.0.99' }, small, T0 + HOUR).allowed, true);
});

test('coarse connecting cap bounds forged per-visitor keys', () => {
    const counter = createSubmissionCounter();
    const small = limits({ perIpDaily: 1, connectingDaily: 2, siteHourly: 0 });
    // Same connecting address, rotating made-up visitor keys.
    assert.strictEqual(counter.tryConsume(
        { ipKey: '9.9.9.9>1.1.1.1', connectingKey: '9.9.9.9' }, small, T0).allowed, true);
    assert.strictEqual(counter.tryConsume(
        { ipKey: '9.9.9.9>2.2.2.2', connectingKey: '9.9.9.9' }, small, T0).allowed, true);
    const blocked = counter.tryConsume(
        { ipKey: '9.9.9.9>3.3.3.3', connectingKey: '9.9.9.9' }, small, T0);
    assert.strictEqual(blocked.allowed, false);
    assert.strictEqual(blocked.scope, 'connecting');
});

test('a blocked attempt burns no budget on the other ceilings', () => {
    const counter = createSubmissionCounter();
    // Site cap of 1: first submission fills it, second (new IP) is
    // site-blocked and must not spend that IP's daily budget.
    const small = limits({ perIpDaily: 1, connectingDaily: 0, siteHourly: 1 });
    assert.strictEqual(counter.tryConsume(
        { ipKey: '1.1.1.1', connectingKey: '1.1.1.1' }, small, T0).allowed, true);
    assert.strictEqual(counter.tryConsume(
        { ipKey: '2.2.2.2', connectingKey: '2.2.2.2' }, small, T0).scope, 'site');
    // Next hour the site window resets and 2.2.2.2 still has its 1/day.
    assert.strictEqual(counter.tryConsume(
        { ipKey: '2.2.2.2', connectingKey: '2.2.2.2' }, small, T0 + HOUR).allowed, true);
});

test('a cap of 0 disables that ceiling entirely', () => {
    const counter = createSubmissionCounter();
    const off = limits({ perIpDaily: 0, connectingDaily: 0, siteHourly: 0 });
    for (let i = 0; i < 50; i += 1) {
        assert.strictEqual(counter.tryConsume(
            { ipKey: '1.2.3.4', connectingKey: '1.2.3.4' }, off, T0).allowed, true);
    }
});

describe('submissionCap middleware', () => {
    let server;
    let base;
    const savedEnv = {};

    before(async () => {
        for (const name of ['SUBMISSION_IP_DAILY_MAX', 'SUBMISSION_CONNECTING_DAILY_MAX', 'SUBMISSION_SITE_HOURLY_MAX']) {
            savedEnv[name] = process.env[name];
        }
        process.env.SUBMISSION_IP_DAILY_MAX = '2';
        process.env.SUBMISSION_CONNECTING_DAILY_MAX = '500';
        process.env.SUBMISSION_SITE_HOURLY_MAX = '200';
        const app = express();
        app.set('trust proxy', 1);
        // Reviews and Q&A share one budget in production; two routes
        // sharing the middleware prove the counter is shared too.
        app.post('/reviews', submissionCap, (req, res) => res.json({ ok: true }));
        app.post('/questions', submissionCap, (req, res) => res.json({ ok: true }));
        await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
        base = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
        for (const [name, value] of Object.entries(savedEnv)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
        await new Promise((resolve) => server.close(resolve));
    });

    const post = (path, ip) => fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'x-forwarded-for': ip }
    });

    it('shares one daily budget across endpoints and 429s with a friendly message', async () => {
        const ip = '10.9.9.9';
        assert.strictEqual((await post('/reviews', ip)).status, 200);
        assert.strictEqual((await post('/questions', ip)).status, 200);
        const blocked = await post('/reviews', ip);
        assert.strictEqual(blocked.status, 429);
        const body = await blocked.json();
        assert.strictEqual(body.code, 'SUBMISSION_LIMIT');
        assert.match(body.error, /today's limit of 2 submissions/);
        assert.ok(Number(blocked.headers.get('retry-after')) > 0);
        // A different visitor still gets through.
        assert.strictEqual((await post('/reviews', '10.9.9.10')).status, 200);
    });
});
