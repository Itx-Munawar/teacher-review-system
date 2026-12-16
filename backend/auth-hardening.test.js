/**
 * Unit tests for 2FA/session hardening (lib/totp.js, lib/auth.js):
 * TOTP step reporting (replay protection) and the absolute session cap.
 * Run: cd backend && node --test auth-hardening.test.js
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-that-is-at-least-32-chars-long';
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';
process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_USER = process.env.DB_USER || 'test';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'test';
process.env.DB_NAME = process.env.DB_NAME || 'test';
process.env.EMAIL_USER = process.env.EMAIL_USER || 'test@example.com';
process.env.EMAIL_PASS = process.env.EMAIL_PASS || 'test';

// lib/auth pulls in db.js, which tries to connect on load; stub it out —
// these tests never touch the database.
require.cache[require.resolve('./db')] = { exports: { query: async () => [[]] } };

const { test } = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
const { generateTotpSecret, base32Decode, hotp, totpVerify, totpVerifyStep } = require('./lib/totp');
const { signAdminToken, sessionPastAbsoluteCap } = require('./lib/auth');
const { ADMIN_SESSION_ABSOLUTE_MS } = require('./config');

test('totpVerifyStep returns the matched step so replays can be rejected', () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    const step = Math.floor(now / 1000 / 30);
    const code = hotp(base32Decode(secret), step);
    assert.equal(totpVerifyStep(secret, code, now), step);
    // Previous/next step codes report their own step (clock-skew window).
    assert.equal(totpVerifyStep(secret, hotp(base32Decode(secret), step - 1), now), step - 1);
    assert.equal(totpVerifyStep(secret, hotp(base32Decode(secret), step + 1), now), step + 1);
    // Wrong / malformed codes match nothing.
    const wrong = code === '000000' ? '111111' : '000000';
    assert.equal(totpVerifyStep(secret, wrong, now), null);
    assert.equal(totpVerifyStep(secret, '12345x', now), null);
    assert.equal(totpVerify(secret, code), true);
});

test('signAdminToken stamps auth_time and renewal preserves it', () => {
    const before = Math.floor(Date.now() / 1000);
    const decoded = jwt.decode(signAdminToken({ id: 1, username: 'admin', token_version: 3 }));
    assert.ok(decoded.auth_time >= before && decoded.auth_time <= before + 2);
    assert.equal(decoded.tv, 3);
    // Sliding renewal re-signs the decoded payload: auth_time must not move.
    const renewed = jwt.decode(signAdminToken(decoded));
    assert.equal(renewed.auth_time, decoded.auth_time);
});

test('absolute cap rejects old auth_time however fresh the token is', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const capSec = Math.floor(ADMIN_SESSION_ABSOLUTE_MS / 1000);
    assert.equal(sessionPastAbsoluteCap({ auth_time: nowSec, iat: nowSec }), false);
    assert.equal(sessionPastAbsoluteCap({ auth_time: nowSec - capSec - 60, iat: nowSec }), true);
    // Legacy tokens without auth_time fall back to iat (not cut short, not immortal).
    assert.equal(sessionPastAbsoluteCap({ iat: nowSec }), false);
    assert.equal(sessionPastAbsoluteCap({ iat: nowSec - capSec - 60 }), true);
});
