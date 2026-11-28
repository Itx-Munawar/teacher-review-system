// Rate-limit keys behind Vercel + Cloudflare + Render (lib/clientIp.js) and
// the paired per-visitor / per-connecting-address limiters (lib/limiters.js).
// No database needed: a tiny in-process Express app stands in for the API.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { clientAddresses, clientKey, connectingKey } = require('../lib/clientIp');
const { rateLimit } = require('../lib/limiters');

const STUDENT_A = '39.45.10.1';
const STUDENT_B = '39.45.10.2';
const VERCEL = '3.120.5.5';
const CF_EDGE = '172.70.1.1';
const ATTACKER = '203.0.113.9';

// The headers as they reach the app on each path (see lib/clientIp.js).
const viaVercel = (student) => ({ 'x-forwarded-for': `${student}, ${VERCEL}, ${CF_EDGE}`, 'cf-connecting-ip': VERCEL });
const direct = (caller, forged) => ({
    'x-forwarded-for': [forged, caller, CF_EDGE].filter(Boolean).join(', '),
    'cf-connecting-ip': caller,
});
const fakeReq = (headers, ip = CF_EDGE) => ({ headers, ip, socket: { remoteAddress: '10.0.0.1' } });

describe('clientIp: who is the client', () => {
    it('through Vercel: the student, paired with the Vercel server', () => {
        assert.deepEqual(clientAddresses(fakeReq(viaVercel(STUDENT_A))), { connecting: VERCEL, client: STUDENT_A, source: 'forwarded-for' });
        assert.notEqual(clientKey(fakeReq(viaVercel(STUDENT_A))), clientKey(fakeReq(viaVercel(STUDENT_B))));
        assert.equal(connectingKey(fakeReq(viaVercel(STUDENT_A))), connectingKey(fakeReq(viaVercel(STUDENT_B))));
    });

    it('a direct call: the caller itself (Cloudflare wrote CF-Connecting-IP)', () => {
        assert.deepEqual(clientAddresses(fakeReq(direct(ATTACKER))), { connecting: ATTACKER, client: ATTACKER, source: 'cf-connecting-ip' });
        assert.equal(clientKey(fakeReq(direct(ATTACKER))), ATTACKER);
    });

    it('a forged X-Forwarded-For on a direct call stays tied to the real address', () => {
        const forged = clientKey(fakeReq(direct(ATTACKER, '1.2.3.4')));
        assert.ok(forged.startsWith(`${ATTACKER}>`), forged);
        assert.equal(connectingKey(fakeReq(direct(ATTACKER, '1.2.3.4'))), ATTACKER);
        assert.equal(connectingKey(fakeReq(direct(ATTACKER, '5.6.7.8'))), ATTACKER);
    });

    it('without CF-Connecting-IP (local runs) falls back to req.ip, the old behaviour', () => {
        const req = fakeReq({ 'x-forwarded-for': '10.0.0.7' }, '10.0.0.7');
        assert.deepEqual(clientAddresses(req), { connecting: '10.0.0.7', client: '10.0.0.7', source: 'req.ip' });
        assert.equal(clientKey(req), '10.0.0.7');
    });

    it('production without CF-Connecting-IP: forged X-Forwarded-For never buys a fresh bucket', () => {
        const prev = process.env.NODE_ENV;
        process.env.NODE_ENV = 'production';
        try {
            const RENDER_HOP = '198.51.100.7';
            // trust proxy could hand req.ip a caller-written value; it must be ignored.
            const a = fakeReq({ 'x-forwarded-for': `1.2.3.4, ${RENDER_HOP}` }, '1.2.3.4');
            const b = fakeReq({ 'x-forwarded-for': `5.6.7.8, 9.9.9.9, ${RENDER_HOP}` }, '9.9.9.9');
            assert.deepEqual(clientAddresses(a), { connecting: RENDER_HOP, client: RENDER_HOP, source: 'no-cf-last-hop' });
            assert.equal(clientKey(a), clientKey(b));
            assert.equal(connectingKey(a), connectingKey(b));
            assert.equal(clientKey(a), RENDER_HOP);
            // no X-Forwarded-For at all: the raw socket address, not req.ip
            const c = fakeReq({}, '1.2.3.4');
            assert.equal(clientKey(c), '10.0.0.1');
            // junk last hop falls back to the socket address
            assert.equal(clientKey(fakeReq({ 'x-forwarded-for': '1.2.3.4, junk' }, '1.2.3.4')), '10.0.0.1');
        } finally {
            if (prev === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prev;
        }
    });

    it('ignores a CF-Connecting-IP that is not an IP, and junk in the chain', () => {
        assert.equal(clientAddresses(fakeReq({ 'cf-connecting-ip': 'not-an-ip' })).source, 'req.ip');
        const req = fakeReq({ 'x-forwarded-for': `<script>, ${VERCEL}, ${CF_EDGE}`, 'cf-connecting-ip': VERCEL });
        assert.deepEqual(clientAddresses(req), { connecting: VERCEL, client: VERCEL, source: 'cf-connecting-ip' });
    });

    it('groups IPv6 visitors by /56 so new addresses do not mean new buckets', () => {
        const a = clientKey(fakeReq({ 'cf-connecting-ip': '2001:db8:abcd:1200::1' }));
        const b = clientKey(fakeReq({ 'cf-connecting-ip': '2001:db8:abcd:12ff::99' }));
        assert.equal(a, b);
    });
});

describe('limiters: per-visitor limit plus a coarse cap', () => {
    let server;
    let base;

    before(async () => {
        const app = express();
        app.set('trust proxy', 1);
        // max 2 per visitor, coarse cap 2 x 3 = 6 per connecting address.
        app.get('/limited', rateLimit({ windowMs: 60_000, max: 2, coarse: 3, message: { error: 'slow down' } }), (req, res) => res.json({ ok: true }));
        await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
        base = `http://127.0.0.1:${server.address().port}`;
    });
    after(() => new Promise((resolve) => server.close(resolve)));

    const hit = (headers) => fetch(`${base}/limited`, { headers }).then((r) => r.status);

    it('students behind the same Vercel server get separate limits', async () => {
        assert.equal(await hit(viaVercel('39.45.20.1')), 200);
        assert.equal(await hit(viaVercel('39.45.20.1')), 200);
        assert.equal(await hit(viaVercel('39.45.20.1')), 429, 'third request from the same student is limited');
        assert.equal(await hit(viaVercel('39.45.20.2')), 200, 'another student is not affected');
    });

    it('made-up X-Forwarded-For values cannot get past the cap for the real address', async () => {
        const statuses = [];
        for (let i = 0; i < 10; i += 1) statuses.push(await hit(direct('198.51.100.7', `9.9.9.${i}`)));
        assert.deepEqual(statuses.filter((s) => s === 200).length, 6, statuses.join(','));
        assert.equal(statuses.slice(6).every((s) => s === 429), true, statuses.join(','));
    });

    it('production without CF-Connecting-IP: forging X-Forwarded-For gets no fresh bucket', async () => {
        const prev = process.env.NODE_ENV;
        process.env.NODE_ENV = 'production';
        try {
            // Last hop as Render's proxy would write it; everything left of it is forged.
            const statuses = [];
            for (let i = 0; i < 4; i += 1) statuses.push(await hit({ 'x-forwarded-for': `9.8.7.${i}, 192.0.2.44` }));
            assert.deepEqual(statuses, [200, 200, 429, 429]);
        } finally {
            if (prev === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prev;
        }
    });

    it('the RateLimit headers the visitor sees are their own', async () => {
        const res = await fetch(`${base}/limited`, { headers: viaVercel('39.45.30.1') });
        assert.equal(res.headers.get('x-ratelimit-limit'), '2');
        assert.equal(res.headers.get('x-ratelimit-remaining'), '1');
    });
});
