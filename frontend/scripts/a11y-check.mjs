#!/usr/bin/env node
/**
 * Phone accessibility check: serves the production build (frontend/build)
 * with a small fake API (no network, no real reviews), opens it at 390px in
 * headless Chromium and runs axe-core over:
 *   1. the home page,
 *   2. a teacher page,
 *   3. the open chat panel after one question and answer.
 * Fails (exit 1) on any color-contrast violation (axe) or icon-only button
 * whose icon is under 3:1 against the button, and also prints any other
 * serious/critical axe findings.
 *
 * Usage:  npm run build && npm run a11y
 * Needs:  devDependencies playwright + @axe-core/playwright and a Chromium
 *         for Playwright (`npx playwright install chromium-headless-shell`).
 * Options: A11Y_SHOTS=<dir> also saves a screenshot of each page.
 *          `npm run a11y -- --serve 4173` only serves the build + fake API
 *          (handy for opening the preview by hand).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const buildDir = path.resolve(here, '..', 'build');
const snapshot = JSON.parse(fs.readFileSync(path.resolve(here, '..', 'public', 'teachers-snapshot.json'), 'utf8'));

if (!fs.existsSync(path.join(buildDir, 'index.html'))) {
    console.error('[a11y] frontend/build is missing: run `npm run build` first.');
    process.exit(2);
}

// ---------------- fake API (shapes match the real backend) ----------------
const teachers = snapshot.teachers.map(([id, name, department, review_count]) => ({
    id, name, department, review_count, image_url: null, created_at: '2026-05-20T04:30:00.000Z',
}));
const byId = new Map(teachers.map((t) => [t.id, t]));
const sample = teachers[0];
const fakeReviews = (teacherId) => [
    {
        id: 1, teacher_id: teacherId, comment: 'Explains every topic slowly with examples. Quizzes are fair if you attend the classes.',
        user_name: 'Anonymous', courses: 'Operating Systems', is_approved: 1, created_at: '2026-09-15T04:26:00.000Z',
        helpful_count: 3, voted: false,
        replies: [{ id: 11, review_id: 1, reply: 'Agreed, the slides help a lot.', user_name: 'Anonymous', created_at: '2026-09-16T10:00:00.000Z' }],
    },
    {
        id: 2, teacher_id: teacherId, comment: 'Strict about attendance but marks generously in the final.',
        user_name: 'Anonymous', courses: null, is_approved: 1, created_at: '2026-10-02T08:10:00.000Z',
        helpful_count: 0, voted: false, replies: [],
    },
];

const api = (method, pathname, query) => {
    if (method !== 'GET' && pathname === '/chat') {
        return { reply: 'Students say **' + sample.name + '** explains clearly and grades fairly.', teachers: [{ id: sample.id, name: sample.name, department: sample.department }], replyToken: '1790000000.test' };
    }
    if (method !== 'GET') return { success: true };
    if (pathname === '/chat/status') return { enabled: true };
    if (pathname === '/stats') return snapshot.stats;
    if (pathname === '/departments') return snapshot.departments;
    if (pathname === '/custom-courses') return { courses: [] };
    if (pathname === '/teachers/search') {
        const q = (query.get('q') || '').toLowerCase();
        return teachers.filter((t) => t.name.toLowerCase().includes(q)).slice(0, Number(query.get('limit') || 8));
    }
    if (pathname === '/teachers') {
        const page = Number(query.get('page') || 1);
        const limit = Number(query.get('limit') || 20);
        const list = [...teachers].sort((a, b) => b.review_count - a.review_count);
        return { teachers: list.slice((page - 1) * limit, page * limit), pagination: { page, limit, total: list.length, totalPages: Math.ceil(list.length / limit) } };
    }
    let m = pathname.match(/^\/teachers\/(\d+)$/);
    if (m) {
        const t = byId.get(Number(m[1])) || sample;
        const reviews = fakeReviews(t.id);
        return {
            teacher: t, reviews, total_reviews: reviews.length, filtered_reviews: reviews.length, review_sort: 'helpful',
            review_course: null, course_counts: [], review_pagination: { page: 1, limit: 10, total: reviews.length, totalPages: 1 },
        };
    }
    if ((m = pathname.match(/^\/teachers\/(\d+)\/summary$/))) return { available: false, reason: 'few_reviews', min_reviews: 3 };
    if ((m = pathname.match(/^\/teachers\/(\d+)\/related$/))) return teachers.slice(1, 5);
    if ((m = pathname.match(/^\/teachers\/(\d+)\/questions$/))) return [];
    if (pathname === '/questions') return { questions: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } };
    return null;
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
        const body = api(req.method, url.pathname.slice(4), url.searchParams);
        res.writeHead(body === null ? 404 : 200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body ?? { error: 'not found' }));
        return;
    }
    let file = path.join(buildDir, decodeURIComponent(url.pathname));
    if (!file.startsWith(buildDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(buildDir, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
});

// ---------------- the check ----------------
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const shotsDir = process.env.A11Y_SHOTS;

const serveAt = process.argv.indexOf('--serve');
if (serveAt !== -1) {
    const port = Number(process.argv[serveAt + 1] || 4173);
    server.listen(port, '127.0.0.1', () => console.log(`[a11y] serving build + fake API on http://127.0.0.1:${port}`));
    await new Promise(() => {});
}
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
let failed = false;
try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: ANDROID_UA });
    // Offline: block anything that is not this server (fonts, teacher photos).
    await context.route('**/*', (route) => (route.request().url().startsWith(base) ? route.continue() : route.abort()));
    // Pretend Chrome offers an install, so the install card (and its button) is checked too.
    // The cat's hello bubble is skipped so it does not cover the page.
    await context.addInitScript(() => {
        try { sessionStorage.setItem('trs_cat_hint', '1'); } catch { /* ignore */ }
        const offer = () => {
            const ev = new Event('beforeinstallprompt', { cancelable: true });
            ev.prompt = () => Promise.resolve();
            ev.userChoice = new Promise(() => {});
            window.dispatchEvent(ev);
        };
        window.addEventListener('DOMContentLoaded', () => setTimeout(offer, 50));
    });
    const page = await context.newPage();

    const check = async (label) => {
        await page.waitForTimeout(400); // let fade-ins finish
        const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        const contrast = result.violations.filter((v) => v.id === 'color-contrast');
        const serious = result.violations.filter((v) => v.id !== 'color-contrast' && ['serious', 'critical'].includes(v.impact));
        // axe skips icon-only buttons (an SVG has no text to measure), so check
        // their icon colour against the button itself: WCAG 1.4.11 asks 3:1.
        const icons = await page.evaluate(() => {
            const parse = (c) => { const m = c.match(/[\d.]+/g) || []; return { rgb: m.slice(0, 3).map(Number), a: m[3] === undefined ? 1 : Number(m[3]) }; };
            const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
            const out = [];
            for (const btn of document.querySelectorAll('button')) {
                const r = btn.getBoundingClientRect();
                if (!r.width || !r.height || (btn.textContent || '').trim() || !btn.querySelector('svg')) continue;
                const bg = parse(getComputedStyle(btn).backgroundColor);
                if (bg.a < 0.9) continue; // transparent: the page behind is what counts, axe-like logic is overkill here
                const fg = parse(getComputedStyle(btn).color);
                const [a, b] = [lum(fg.rgb), lum(bg.rgb)].sort((x, y) => y - x);
                const ratio = (a + 0.05) / (b + 0.05);
                if (ratio < 3) out.push(`${btn.className || btn.tagName} (${btn.getAttribute('aria-label') || ''}) icon ${ratio.toFixed(2)}:1`);
            }
            return out;
        });
        for (const i of icons) { failed = true; console.log(`   icon-contrast  ${i}`); }
        if (shotsDir) { fs.mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: path.join(shotsDir, `a11y-${label}.png`) }); }
        console.log(`[a11y] ${label}: ${contrast.reduce((n, v) => n + v.nodes.length, 0)} contrast problem(s), ${icons.length} icon-contrast, ${serious.length} other serious rule(s)`);
        for (const v of contrast) for (const n of v.nodes) { failed = true; console.log(`   contrast  ${n.target.join(' ')}  ${n.any[0]?.message || ''}`); }
        for (const v of serious) console.log(`   ${v.impact}  ${v.id}: ${v.help} (${v.nodes.length})`);
    };

    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.locator('.teacher-card').first().waitFor();
    await page.locator('.install-prompt').waitFor();
    await check('home');
    // Close it the way a student would, so it cannot cover later pages.
    const notNow = page.getByRole('button', { name: 'Not now' });
    if (await notNow.isVisible()) await notNow.click();

    await page.goto(`${base}/teacher/${sample.id}`, { waitUntil: 'networkidle' });
    await page.getByText(fakeReviews(sample.id)[0].comment).waitFor();
    await check('teacher');

    await page.locator('.bottom-nav-item[data-key="ai"]').click();
    await page.getByRole('dialog', { name: 'Review assistant' }).waitFor();
    await page.locator('.chat-input').fill('Who explains clearly?');
    await page.locator('.chat-send-btn').click();
    await page.locator('.chat-teacher-chip').first().waitFor();
    await page.locator('.chat-input').fill('and attendance?'); // send button enabled
    await check('chat');
} finally {
    await browser.close();
    server.close();
}
if (failed) { console.error('[a11y] FAILED: color-contrast violations found.'); process.exit(1); }
console.log('[a11y] OK: no color-contrast violations.');
