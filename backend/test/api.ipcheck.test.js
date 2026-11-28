// GET /api/admin/ip-check: admin-only view of the rate-limit keys.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { SKIP, resetDatabase, startServer, createClient, createAdminAndLogin } = require('../testing/apiHarness');

describe('admin ip-check', { skip: SKIP }, () => {
    let server;
    let admin;

    before(async () => {
        await resetDatabase();
        server = await startServer();
        admin = await createAdminAndLogin(server.baseUrl);
    });
    after(async () => {
        if (server) await server.stop();
    });

    it('is not available without an admin session', async () => {
        const res = await createClient(server.baseUrl).get('/api/admin/ip-check');
        assert.equal(res.status, 401);
    });

    it('shows the keys the rate limiters use for this request', async () => {
        const res = await admin.get('/api/admin/ip-check', {
            headers: { 'X-Forwarded-For': '39.45.10.1, 3.120.5.5, 172.70.1.1', 'CF-Connecting-IP': '3.120.5.5' },
        });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(res.body.reqIp, '172.70.1.1');
        assert.ok('socketAddress' in res.body, 'ip-check shows the raw socket address');
        assert.deepEqual(res.body.clientAddresses, { connecting: '3.120.5.5', client: '39.45.10.1', source: 'forwarded-for' });
        assert.equal(res.body.clientKey, '3.120.5.5>39.45.10.1');
        assert.equal(res.body.connectingKey, '3.120.5.5');
        assert.equal(res.body.headers['cf-connecting-ip'], '3.120.5.5');
    });
});
