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

// ---------------------------------------------------------------------------
// Submission ceilings (spam caps)
//
// The per-15-minute limiters above bound bursts from one visitor, but a
// patient spammer (or a botnet rotating addresses) could still queue
// hundreds of pending reviews/questions a day for a moderator to wade
// through. These ceilings bound the total damage:
//
//   - per visitor per day   (SUBMISSION_IP_DAILY_MAX,      default 20)
//   - per connecting address per day, coarse like the paired limiters
//     above so forged X-Forwarded-For values cannot rotate past it
//                           (SUBMISSION_CONNECTING_DAILY_MAX, default 500;
//                            generous because Vercel egress addresses are
//                            shared by many students)
//   - site-wide per hour    (SUBMISSION_SITE_HOURLY_MAX,   default 200)
//
// Reviews, questions and answers share one budget: they all land in the
// same moderation queue. A cap of 0 disables that ceiling. Windows are
// fixed (UTC day / hour) and counters live in memory, so a restart or a
// Render sleep-wake resets them — acceptable for a spam ceiling (the
// 15-minute limiters reset the same way), and it keeps this free of any
// schema change. Attempts that pass CSRF and the burst limiters count,
// including ones later rejected as duplicates/invalid: probing is spam
// too, and counting only successes would let a flooder retry for free.

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
// Bound the key maps even if every other ceiling is disabled and an
// attacker rotates keys all day: oldest entries are dropped first.
const MAX_TRACKED_KEYS = 50000;

const envCap = (env, name, fallback) => {
    const n = parseInt(env[name], 10);
    return Number.isFinite(n) && n >= 0 ? Math.min(n, 1000000) : fallback;
};

const submissionLimitsFromEnv = (env = process.env) => ({
    perIpDaily: envCap(env, 'SUBMISSION_IP_DAILY_MAX', 20),
    connectingDaily: envCap(env, 'SUBMISSION_CONNECTING_DAILY_MAX', 500),
    siteHourly: envCap(env, 'SUBMISSION_SITE_HOURLY_MAX', 200)
});

/**
 * Pure counter behind the middleware, exported for tests.
 * tryConsume({ ipKey, connectingKey }, limits, nowMs) either counts one
 * submission against every enabled ceiling and returns { allowed: true },
 * or counts nothing and returns { allowed: false, scope, retryAfterSeconds }
 * where scope is 'ip' | 'connecting' | 'site'. Checking all ceilings
 * before incrementing any means a site-wide block does not burn a
 * student's daily budget (and vice versa).
 */
const createSubmissionCounter = () => {
    let dayWindow = -1;
    let hourWindow = -1;
    let perIp = new Map();
    let perConnecting = new Map();
    let siteCount = 0;

    const prune = (map) => {
        while (map.size > MAX_TRACKED_KEYS) {
            map.delete(map.keys().next().value);
        }
    };

    const tryConsume = ({ ipKey, connectingKey: connecting }, limits, nowMs = Date.now()) => {
        const day = Math.floor(nowMs / DAY_MS);
        const hour = Math.floor(nowMs / HOUR_MS);
        if (day !== dayWindow) {
            dayWindow = day;
            perIp = new Map();
            perConnecting = new Map();
        }
        if (hour !== hourWindow) {
            hourWindow = hour;
            siteCount = 0;
        }
        const retryAfterDay = Math.max(1, Math.ceil(((day + 1) * DAY_MS - nowMs) / 1000));
        const retryAfterHour = Math.max(1, Math.ceil(((hour + 1) * HOUR_MS - nowMs) / 1000));

        if (limits.perIpDaily > 0 && (perIp.get(ipKey) || 0) >= limits.perIpDaily) {
            return { allowed: false, scope: 'ip', retryAfterSeconds: retryAfterDay };
        }
        if (limits.connectingDaily > 0 && (perConnecting.get(connecting) || 0) >= limits.connectingDaily) {
            return { allowed: false, scope: 'connecting', retryAfterSeconds: retryAfterDay };
        }
        if (limits.siteHourly > 0 && siteCount >= limits.siteHourly) {
            return { allowed: false, scope: 'site', retryAfterSeconds: retryAfterHour };
        }

        if (limits.perIpDaily > 0) {
            perIp.set(ipKey, (perIp.get(ipKey) || 0) + 1);
            prune(perIp);
        }
        if (limits.connectingDaily > 0) {
            perConnecting.set(connecting, (perConnecting.get(connecting) || 0) + 1);
            prune(perConnecting);
        }
        if (limits.siteHourly > 0) siteCount += 1;
        return { allowed: true, scope: null, retryAfterSeconds: 0 };
    };

    return { tryConsume };
};

const submissionCounter = createSubmissionCounter();

const submissionCapMessage = (scope, limits) => {
    if (scope === 'ip') {
        return `You have reached today's limit of ${limits.perIpDaily} submissions. Please try again tomorrow.`;
    }
    if (scope === 'connecting') {
        return 'Too many submissions from your network today. Please try again tomorrow.';
    }
    return 'We are receiving a lot of submissions right now. Please try again in a little while.';
};

/**
 * Express middleware enforcing the ceilings above. Runs after CSRF and
 * the per-endpoint burst limiter, so forged cross-site posts and burst
 * floods never spend the daily/hourly budget. Limits are read from the
 * environment per request (same pattern as lib/aiBudget.js).
 */
const submissionCap = (req, res, next) => {
    const limits = submissionLimitsFromEnv();
    const result = submissionCounter.tryConsume(
        { ipKey: clientKey(req), connectingKey: connectingKey(req) },
        limits
    );
    if (result.allowed) return next();
    res.set('Retry-After', String(result.retryAfterSeconds));
    return res.status(429).json({
        error: submissionCapMessage(result.scope, limits),
        code: 'SUBMISSION_LIMIT'
    });
};

module.exports = {
    rateLimit,
    submissionCap,
    submissionLimitsFromEnv,
    createSubmissionCounter,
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
