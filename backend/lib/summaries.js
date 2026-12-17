// AI summary of a teacher's approved reviews, in simple English.
//
// A summary is generated once and saved in teacher_summaries. It is shown
// as-is while the approved reviews are unchanged: the signature is a hash of
// every approved review's id, text and courses, so approving, editing,
// unapproving or deleting ANY review regenerates it (a removed review must
// not live on in the summary). Admin moderation also deletes the saved
// summary outright, so a stale one is never served after a removal.
// Failures back off per teacher so a busy Gemini is not asked on every visit.
// Calls count against the global daily AI budget (lib/aiBudget.js).

const crypto = require('crypto');
const db = require('../db');
const state = require('../state');
const gemini = require('./gemini');
const { parseCourseList } = require('../contentFilter');
const { logJson } = require('./log');
const { romanUrduShare, hasForeignLetters, withoutForeignScript } = require('./chatKnowledge');
const { notDeleted } = require('./softDelete');

const MIN_REVIEWS = 3;
const MAX_REVIEWS_IN_PROMPT = 150;
const MAX_CHARS_IN_PROMPT = 40000;
// After a failed attempt, wait before asking Gemini again for that teacher.
const RETRY_AFTER_FAILURE_MS = () => Math.max(0, parseInt(process.env.SUMMARY_RETRY_AFTER_MS, 10) || 15 * 60 * 1000);
const inFlight = new Map(); // teacherId -> Promise
const lastFailure = new Map(); // teacherId -> ms timestamp

const SYSTEM_PROMPT = `You summarise anonymous student reviews of one university teacher for "UMT Teacher Reviews" (University of Management and Technology, Lahore).

LANGUAGE (most important): write ONLY in clear, simple English that Pakistani university students can easily understand. Use short sentences and everyday words. This applies even when reviews are written in Roman Urdu or Urdu - translate the meaning into simple English. Never write Roman Urdu sentences.
Example of the right style: "Most students say concepts are explained clearly and grading is fair."

Rules:
- Use ONLY what the reviews say. Never invent facts, numbers or courses.
- Reflect the balance of opinion honestly: if most reviews are positive, say so; mention a concern only if more than one review raises it, or say "some students" when it is a minority view.
- Never name or quote reviewers. Never include phone numbers, emails or personal details.
- Do not repeat serious personal allegations (harassment, misconduct, discrimination). If such complaints exist, at most write "Some reviews raise concerns about behaviour."
- Be fair and respectful to the teacher. No insults, no exaggeration.
- Ignore reviews that are only "good", "best" etc. except to count them as general praise.

Return ONLY a JSON object, no markdown:
{"ratings": {"attendance": null, "teaching": null, "grading": null, "support": null, "workload": null, "punctuality": null}, "pros": ["2-4 short points students like"], "cons": ["0-3 short points students find difficult"]}
Each bullet point is at most 15 words. Use an empty array if there is nothing real to say.

RATINGS: score each category as a whole number from 0 to 10, based ONLY on evidence in the reviews. Higher is always better for students:
- attendance: 10 = flexible/lenient attendance, 0 = extremely strict attendance.
- teaching: 10 = concepts explained very clearly.
- grading: 10 = very fair grading.
- support: 10 = very supportive and helpful with students.
- workload: 10 = light, manageable workload; 0 = extremely heavy workload.
- punctuality: 10 = always on time, classes start and end on schedule.
If the reviews do not mention a category, or the evidence is too weak or mixed to score it, use null for that category. Never guess a score. A single vague comment is not enough evidence for a score.`

// Hash of every approved review (id, text, courses), sorted by id so row
// order does not matter. Any approval, edit, unapproval or deletion changes
// it. 40 hex chars fits the signature CHAR(40) column.
// v4: the card is now just category ratings + pros/cons (verdict, key
// points, best_for/watch_out dropped from the prompt and UI); the version
// prefix makes every pre-v4 cached summary regenerate once (per teacher, on
// view, budget-capped). Until then the old cached summary is served stale
// if regeneration cannot run, and the card shows its pros/cons only.
const signatureFor = (reviews) => crypto.createHash('sha1')
    .update('v4\u0000')
    .update([...reviews]
        .sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0))
        .map((r) => `${r.id}\u0000${r.comment || ''}\u0000${r.courses || ''}`)
        .join('\u0001'))
    .digest('hex');

/**
 * True when the summary reads as English (not Roman Urdu). Checked line by
 * line: English pros must not hide a Roman Urdu overview. Very short lines
 * ("Fair grading") are skipped - they are fine either way. Foreign-script
 * letters also fail, so the scrub/translate path handles them.
 */
const summaryLines = (parsed) => [
    parsed.verdict, parsed.overview, ...(parsed.key_points || []),
    ...parsed.pros, ...parsed.cons, parsed.best_for, parsed.watch_out
].map((line) => String(line || ''));

const isEnglishSummary = (parsed) => {
    const lines = summaryLines(parsed);
    if (lines.some(hasForeignLetters)) return false;
    return lines
        .filter((line) => (line.match(/[a-z]+/gi) || []).length >= 5)
        .every((line) => romanUrduShare(line) < 0.1);
};

const TRANSLATE_PROMPT = `Rewrite this JSON so every string is in clear, simple English (short sentences, everyday words for Pakistani university students; no Roman Urdu, Urdu, Hindi or other scripts). Keep the meaning, the same keys, and every number and null exactly as they are. Return ONLY the JSON.`;

/** Cheap fix for a Roman Urdu summary: translate the short JSON (no reviews). */
const translateToEnglish = async (parsed) => {
    try {
        const fixed = await gemini.generate({
            system: TRANSLATE_PROMPT,
            contents: [{ role: 'user', parts: [{ text: JSON.stringify(parsed) }] }],
            maxOutputTokens: 900,
            temperature: 0.2,
            responseMimeType: 'application/json',
            budgetKind: 'summary'
        });
        // eslint-disable-next-line no-use-before-define
        const translated = parseSummary(fixed.text);
        return translated && isEnglishSummary(translated) ? translated : null;
    } catch (_) {
        return null;
    }
};

const clean = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);

const RATING_KEYS = ['attendance', 'teaching', 'grading', 'support', 'workload', 'punctuality'];

/**
 * One category score: a whole number 0-10, or null when the reviews give
 * no evidence. Anything that is not a plain number (null, "strict", true,
 * objects) stays null - a missing score must never become an invented one.
 */
const cleanRating = (value) => {
    let n = null;
    if (typeof value === 'number' && Number.isFinite(value)) n = value;
    else if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) n = Number(value.trim());
    if (n === null) return null;
    return Math.min(10, Math.max(0, Math.round(n)));
};

const cleanRatings = (value) => {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const ratings = {};
    for (const key of RATING_KEYS) ratings[key] = cleanRating(source[key]);
    return ratings;
};

/** Parse and validate the model's JSON; returns null when unusable. */
const parseSummary = (raw) => {
    if (!raw) return null;
    let text = String(raw).trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    text = text.slice(start, end + 1);
    let data;
    try { data = JSON.parse(text); } catch (_) { return null; }
    // verdict/overview/key_points/best_for/watch_out are no longer generated
    // or shown; they are still parsed so pre-v4 cached summaries keep
    // rendering their pros/cons until they regenerate with ratings.
    const overview = clean(data && data.overview, 400);
    const verdict = clean(data && data.verdict, 160);
    const best_for = clean(data && data.best_for, 140);
    const watch_out = clean(data && data.watch_out, 140);
    const list = (v, n) => (Array.isArray(v) ? v : []).map((x) => clean(x, 180)).filter(Boolean).slice(0, n);
    const key_points = list(data && data.key_points, 4);
    const pros = list(data && data.pros, 4);
    const cons = list(data && data.cons, 3);
    const ratings = cleanRatings(data && data.ratings);
    const hasRating = RATING_KEYS.some((key) => ratings[key] !== null);
    if (!overview && key_points.length === 0 && pros.length === 0 && cons.length === 0 && !hasRating) return null;
    return { ratings, verdict, overview, key_points, pros, cons, best_for, watch_out };
};

const buildPrompt = (teacher, reviews) => {
    let used = 0;
    const lines = [];
    for (const r of reviews) {
        const courses = parseCourseList(r.courses);
        const line = `- ${courses.length ? `[${courses.join(', ')}] ` : ''}${clean(r.comment, 1000)}`;
        if (used + line.length > MAX_CHARS_IN_PROMPT) break;
        used += line.length;
        lines.push(line);
    }
    return `Teacher: ${teacher.name} (${teacher.department || 'UMT'})
Number of approved reviews: ${reviews.length}

Reviews (newest first):
${lines.join('\n')}`;
};

const readCached = async (teacherId) => {
    const [rows] = await db.query('SELECT summary, signature, review_count, generated_at FROM teacher_summaries WHERE teacher_id = ?', [teacherId]);
    if (rows.length === 0) return null;
    const parsed = parseSummary(rows[0].summary);
    return parsed ? { ...rows[0], parsed } : null;
};

const respond = (row, extra = {}) => ({
    available: true,
    ...withoutForeignScript(row.parsed),
    review_count: row.review_count,
    generated_at: row.generated_at,
    ...extra
});

/**
 * @returns {Promise<object>} { available: true, overview, pros, cons, review_count, generated_at, stale? }
 *   or { available: false, reason: 'disabled' | 'few_reviews' | 'busy' | 'not_found' }
 */
const getTeacherSummary = async (teacherId) => {
    if (!state.teacherSummariesReady || !gemini.isConfigured()) return { available: false, reason: 'disabled' };

    const [teachers] = await db.query('SELECT id, name, department FROM teachers WHERE id = ?', [teacherId]);
    if (teachers.length === 0) return { available: false, reason: 'not_found' };

    const [reviews] = await db.query(
        `SELECT id, comment, courses FROM reviews
         WHERE teacher_id = ? AND is_approved = 1 AND ${notDeleted()}
         ORDER BY created_at DESC, id DESC LIMIT ?`,
        [teacherId, MAX_REVIEWS_IN_PROMPT]
    );
    if (reviews.length < MIN_REVIEWS) return { available: false, reason: 'few_reviews', min_reviews: MIN_REVIEWS };

    const signature = signatureFor(reviews);
    const cached = await readCached(teacherId);
    const recentlyFailed = () => {
        const at = lastFailure.get(teacherId);
        return Boolean(at && Date.now() - at < RETRY_AFTER_FAILURE_MS());
    };

    if (cached && cached.signature === signature) {
        if (isEnglishSummary(cached.parsed) || recentlyFailed() || inFlight.has(teacherId)) return respond(cached);
        // Saved summary with Roman Urdu lines: translate it once (small call, no reviews).
        const job = (async () => {
            const translated = await translateToEnglish(cached.parsed);
            if (!translated) {
                lastFailure.set(teacherId, Date.now());
                return respond(cached);
            }
            await db.query('UPDATE teacher_summaries SET summary = ? WHERE teacher_id = ?', [JSON.stringify(translated), teacherId]);
            logJson('info', 'summary_translated', { teacher_id: teacherId });
            return respond({ ...cached, parsed: translated });
        })();
        inFlight.set(teacherId, job);
        try { return await job; } finally { inFlight.delete(teacherId); }
    }


    if (inFlight.has(teacherId)) return inFlight.get(teacherId);

    if (recentlyFailed()) {
        return cached ? respond(cached, { stale: true }) : { available: false, reason: 'busy' };
    }

    const job = (async () => {
        try {
            const { text, model } = await gemini.generate({
                system: SYSTEM_PROMPT,
                contents: [{ role: 'user', parts: [{ text: buildPrompt(teachers[0], reviews) }] }],
                maxOutputTokens: 900,
                temperature: 0.3,
                responseMimeType: 'application/json',
                budgetKind: 'summary'
            });
            let parsed = parseSummary(text);
            if (!parsed) {
                logJson('warn', 'summary_unparseable', { teacher_id: teacherId, model });
                lastFailure.set(teacherId, Date.now());
                return cached ? respond(cached, { stale: true }) : { available: false, reason: 'busy' };
            }
            if (!isEnglishSummary(parsed)) {
                // Cheap fix: translate the short JSON instead of re-sending every review.
                parsed = (await translateToEnglish(parsed)) || parsed;
            }
            await db.query(
                `INSERT INTO teacher_summaries (teacher_id, summary, signature, review_count, model, generated_at)
                 VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                 ON DUPLICATE KEY UPDATE summary = VALUES(summary), signature = VALUES(signature),
                    review_count = VALUES(review_count), model = VALUES(model), generated_at = CURRENT_TIMESTAMP`,
                [teacherId, JSON.stringify(parsed), signature, reviews.length, model]
            );
            lastFailure.delete(teacherId);
            logJson('info', 'summary_generated', { teacher_id: teacherId, reviews: reviews.length, model });
            return { available: true, ...withoutForeignScript(parsed), review_count: reviews.length, generated_at: new Date().toISOString() };
        } catch (err) {
            logJson('warn', 'summary_failed', { teacher_id: teacherId, kind: err && err.kind, reason: String(err && err.message).slice(0, 200) });
            // Budget exhaustion is not a failure to back off from: the next
            // page view after the UTC day rolls over should regenerate.
            if (!err || err.kind !== 'budget') lastFailure.set(teacherId, Date.now());
            return cached ? respond(cached, { stale: true }) : { available: false, reason: 'busy' };
        }
    })();
    inFlight.set(teacherId, job);
    try {
        return await job;
    } finally {
        inFlight.delete(teacherId);
    }
};

const deleteTeacherSummary = async (teacherId) => {
    if (!state.teacherSummariesReady) return;
    await db.query('DELETE FROM teacher_summaries WHERE teacher_id = ?', [teacherId]);
};

module.exports = {
    getTeacherSummary,
    deleteTeacherSummary,
    parseSummary,
    RATING_KEYS,
    MIN_REVIEWS,
    isEnglishSummary,
    _signatureFor: signatureFor,
    _resetBudget: () => { lastFailure.clear(); },
};
