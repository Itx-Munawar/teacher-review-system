// Who is the client? Rate-limit keys that survive the real request path.
//
// Production request path (checked against the live site, 2026-11-28):
//
//   browser -> Vercel (rewrite /api/*) -> Cloudflare -> Render proxy -> app
//   (anyone hitting teacher-review-system.onrender.com directly skips Vercel)
//
// What each hop does to the headers:
// - Vercel overwrites X-Forwarded-For with the visitor's address (it does not
//   forward a client-supplied value), then connects onwards from its own
//   server address.
// - Cloudflare sets CF-Connecting-IP to the address that connected to it
//   (Vercel's server, or the visitor on a direct call) and appends that same
//   address to X-Forwarded-For. A request that already carries
//   CF-Connecting-IP is rejected by Cloudflare with 403 (verified live), so
//   the app only ever sees the value Cloudflare wrote.
// - Render's proxy appends the Cloudflare server it received from.
//
// So `trust proxy` = 1 makes req.ip the *Cloudflare server*, and every
// student whose requests pass the same Cloudflare server shares one
// rate-limit bucket (seen live: the counter did not follow the caller).
//
// The keys below instead use:
// - connecting: CF-Connecting-IP, which nobody can fake. On a direct call it
//   is the visitor; through Vercel it is a Vercel server shared by many.
// - client: the X-Forwarded-For entry just left of the connecting address,
//   i.e. the visitor as Vercel recorded it. On a direct call that entry, if
//   present, was written by the caller, so it is only ever used *together
//   with* the connecting address, and every per-client limiter is paired with
//   a coarser one keyed on the connecting address alone (see limiters.js):
//   making up X-Forwarded-For values can at most move a caller between their
//   own fine buckets, never past the coarse cap for their real address.
//
// Without CF-Connecting-IP: in production (an unexpected path) both keys use
// only the last X-Forwarded-For hop written by Render's proxy, else the socket
// address, never caller-written entries; in local runs and tests they fall
// back to req.ip, which is exactly the old behaviour. The admin-only GET /api/admin/ip-check shows
// what the app sees, to re-verify this after any hosting change.

const net = require('node:net');
const { ipKeyGenerator } = require('express-rate-limit');

const cleanIp = (value) => {
    const s = String(value || '').trim();
    return net.isIP(s) ? s : '';
};

const forwardedChain = (req) => String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** { connecting, client, source } for a request; see the comment above. */
const clientAddresses = (req) => {
    const connecting = cleanIp(req.headers['cf-connecting-ip']);
    if (!connecting) {
        if (process.env.NODE_ENV === 'production') {
            // Unexpected path: every live request so far (even direct
            // *.onrender.com calls) came through Cloudflare. Fail closed and
            // never depend on `trust proxy` or on caller-written entries:
            // use only the LAST X-Forwarded-For hop, which Render's own proxy
            // appends for whoever actually connected to it, else the raw
            // socket address. Anything a caller puts further left is ignored,
            // so forging X-Forwarded-For cannot buy a fresh bucket.
            const chain = forwardedChain(req);
            const lastHop = chain.length ? cleanIp(chain[chain.length - 1]) : '';
            const ip = lastHop || cleanIp(req.socket?.remoteAddress) || 'unknown';
            return { connecting: ip, client: ip, source: 'no-cf-last-hop' };
        }
        const ip = req.ip || req.socket?.remoteAddress || 'unknown';
        return { connecting: ip, client: ip, source: 'req.ip' };
    }
    const chain = forwardedChain(req);
    const at = chain.lastIndexOf(connecting);
    const client = at > 0 ? cleanIp(chain[at - 1]) : '';
    if (!client || client === connecting) return { connecting, client: connecting, source: 'cf-connecting-ip' };
    return { connecting, client, source: 'forwarded-for' };
};

// ipKeyGenerator groups IPv6 addresses by /56, so one IPv6 user cannot get a
// fresh bucket per address.
const keyPart = (ip) => (net.isIP(ip) ? ipKeyGenerator(ip) : String(ip));

/** Per-visitor key (fine limiter). */
const clientKey = (req) => {
    const { connecting, client } = clientAddresses(req);
    return client === connecting ? keyPart(connecting) : `${keyPart(connecting)}>${keyPart(client)}`;
};

/** Per-connecting-address key (coarse limiter). */
const connectingKey = (req) => keyPart(clientAddresses(req).connecting);

module.exports = { clientAddresses, clientKey, connectingKey };
