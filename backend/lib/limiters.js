// Per-visitor rate limiters.
//
// Every limiter is a pair (an array of two middlewares, which Express runs
// in order): first a coarse limit `coarse` times larger, keyed on the
// connecting address, then the per-visitor limit keyed on clientKey (last,
// so its RateLimit headers are the ones the visitor sees). Behind Vercel the
// connecting address is a Vercel server shared by many students, so the
// coarse cap is generous; on direct calls it is the caller's real address,
// so made-up X-Forwarded-For values cannot get past it. See lib/clientIp.js.

const expressRateLimit = require('express-rate-limit');
const { clientKey, connectingKey } = require('./clientIp');

/**
 * Same options as express-rate-limit, plus `coarse` (multiplier for the
 * shared cap, default 6). Returns [perConnectingAddress, perVisitor].
 */
const rateLimit = ({ coarse = 6, ...options }) => [
    expressRateLimit({ ...options, max: options.max * coarse, keyGenerator: connectingKey }),
    expressRateLimit({ ...options, keyGenerator: clientKey }),
];

// Rate limiting
const reviewLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: { error: 'Too many reviews. Please try again later.' }
});

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: { error: 'Too many login attempts. Please try again later.' }
});

const searchLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    coarse: 20,
    message: { error: 'Too many search requests. Please try again later.' }
});

const resetLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 3,
    message: { error: 'Too many reset requests. Try again in an hour.' }
});

const questionLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: { error: 'Too many questions. Please try again later.' }
});

// Replies to reviews: every one is moderated, so keep the per-IP budget modest.
const replyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    message: { error: 'Too many replies. Please try again later.' }
});

// Admin account creation must not be reachable by a scanner. One attempt per
// hour per IP is plenty for a legitimate first-run setup.
const setupLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    message: { error: 'Too many setup attempts. Try again later.' }
});

// Consuming a reset token is bounded separately from requesting one, so a
// mistyped link does not burn the forgot-password budget while token guessing
// still stays expensive.
const resetUseLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    message: { error: 'Too many reset attempts. Try again later.' }
});

// Helpful votes are cheap and toggleable; generous but bounded per IP.
const voteLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 120,
    coarse: 20,
    message: { error: 'Too many votes. Please try again later.' }
});

// Analytics beacons: a busy browsing session sends a few dozen at most.
const trackLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 200,
    coarse: 20,
    standardHeaders: false,
    legacyHeaders: false,
    message: { error: 'Too many events' }
});

// Browser error reports: a broken page can loop, so cap it.
const clientErrorLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    coarse: 20,
    standardHeaders: false,
    legacyHeaders: false,
    message: { error: 'Too many error reports' }
});

// AI summary: a page view asks once, but the endpoint is unauthenticated and
// a cache miss spends AI quota, so enumeration across teachers is capped.
// Generous for real browsing (30 teachers / 15 min per visitor).
const summaryLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    coarse: 10,
    message: { error: 'Too many summary requests. Please try again later.' }
});

module.exports = {
    rateLimit,
    reviewLimiter,
    loginLimiter,
    searchLimiter,
    resetLimiter,
    questionLimiter,
    replyLimiter,
    voteLimiter,
    trackLimiter,
    clientErrorLimiter,
    setupLimiter,
    resetUseLimiter,
    summaryLimiter
};
