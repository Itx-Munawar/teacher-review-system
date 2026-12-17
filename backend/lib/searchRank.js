// Teacher search ranking: exact > prefix > word-prefix > substring > fuzzy.
//
// The old SQL ranked with SOUNDEX, which has no notion of "how close": any
// name sharing a 4-character code matched at the same rank, so q=zzzzqq
// returned junk and q=Waqr buried Waqar Ashiq under every other W2xx name
// in alphabetical order. Ranking here is a pure function over the (small)
// teacher list so it can be unit-tested without a database; the route
// fetches lightweight candidates, ranks them, then loads full rows for the
// winners only.
//
// Tiers (lower is better):
//   0 exact full name        "waqar ashiq" = "Waqar Ashiq"
//   1 name prefix            "waqar"       -> "Waqar Ashiq"
//   2 word prefix            "ashiq"       -> "Waqar Ashiq"
//                            (an exact word counts here too)
//   3 substring              "aqar"        -> "Waqar Ashiq"
//   4 fuzzy (typo)           "waqr"        -> "Waqar Ashiq"
//   5 department substring   "science"     -> department match only
// Within a tier: better fuzzy similarity first, then review_count desc
// (the tie-break students actually care about), then name A-Z so the
// order is stable.

const TIER = { EXACT: 0, PREFIX: 1, WORD_PREFIX: 2, SUBSTRING: 3, FUZZY: 4, DEPARTMENT: 5 };

// Lowercase, drop accents and punctuation, collapse whitespace. Keeps
// letters/digits from any script so a name stored with diacritics still
// matches a plain query.
const normalizeSearchText = (value) => String(value || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const wordsOf = (normalized) => (normalized ? normalized.split(' ') : []);

// Optimal string alignment distance (Levenshtein + adjacent transposition
// at cost 1, so "ail" -> "ali" is one typo, not two).
const editDistance = (a, b) => {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    let prevPrev = null;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i += 1) {
        const cur = [i];
        for (let j = 1; j <= n; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let best = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                best = Math.min(best, prevPrev[j - 2] + 1);
            }
            cur[j] = best;
        }
        prevPrev = prev;
        prev = cur;
    }
    return prev[n];
};

// How many typos a query word may carry. Short words get none/one: at
// length 2 a single edit matches half the alphabet, which is how the old
// SOUNDEX search filled results with junk. The similarity floor is the
// second guard: "zzzzqq" is within 2 edits of nothing real, and anything
// that distant also scores under 0.6.
const maxFuzzyDistance = (len) => {
    if (len <= 2) return 0;
    if (len <= 5) return 1;
    if (len <= 8) return 2;
    return 3;
};
const MIN_FUZZY_SIMILARITY = 0.6;

/** Similarity 0..1 when `word` is a plausible typo of `token`, else null. */
const fuzzySimilarity = (token, word) => {
    const allowed = maxFuzzyDistance(token.length);
    if (allowed === 0) return null;
    // Length alone can already put the pair out of reach; skip the DP.
    if (Math.abs(token.length - word.length) > allowed) return null;
    const distance = editDistance(token, word);
    if (distance === 0 || distance > allowed) return null;
    const similarity = 1 - distance / Math.max(token.length, word.length);
    return similarity >= MIN_FUZZY_SIMILARITY ? similarity : null;
};

// Best match of one query token against the words of a name. The score
// carries a small penalty for matching a later word, so within a tier a
// first-name match ("Waqr" -> "Waqar Ashiq") beats a surname match
// ("Muhammad Waqar") before review_count gets to break the tie.
const matchToken = (token, nameWords) => {
    let best = null;
    const consider = (tier, score) => {
        if (!best || tier < best.tier || (tier === best.tier && score > best.score)) {
            best = { tier, score };
        }
    };
    nameWords.forEach((word, index) => {
        const positionPenalty = index * 0.02;
        if (word.startsWith(token)) {
            consider(TIER.WORD_PREFIX, 1 - positionPenalty);
            return;
        }
        const at = word.indexOf(token);
        if (at > 0) {
            consider(TIER.SUBSTRING, 1 - positionPenalty - at * 0.001);
            return;
        }
        const similarity = fuzzySimilarity(token, word);
        if (similarity !== null) consider(TIER.FUZZY, similarity - positionPenalty);
    });
    return best;
};

/**
 * Score one teacher row ({ name, department }) against a raw query.
 * Returns { tier, score } or null when the row is not a match at all
 * (below the fuzzy threshold, so junk queries return zero results).
 */
const scoreTeacherMatch = (query, row) => {
    const q = normalizeSearchText(query);
    if (!q || !row) return null;
    const name = normalizeSearchText(row.name);
    if (!name) return null;

    if (name === q) return { tier: TIER.EXACT, score: 1 };
    if (name.startsWith(q)) return { tier: TIER.PREFIX, score: 1 };

    const nameWords = wordsOf(name);
    const tokens = wordsOf(q);

    // A multi-word phrase found verbatim inside the name ("waqar ash"
    // typed with a space) is a substring match even though no single
    // word contains it.
    let phrase = null;
    if (tokens.length > 1 && name.includes(q)) {
        phrase = { tier: TIER.SUBSTRING, score: 1 };
    }

    // Every query token must match some name word; the worst token sets
    // the tier ("muhamad ali" is fuzzy overall), scores average out.
    let tier = TIER.WORD_PREFIX;
    let scoreTotal = 0;
    let matched = true;
    for (const token of tokens) {
        const m = matchToken(token, nameWords);
        if (!m) { matched = false; break; }
        tier = Math.max(tier, m.tier);
        scoreTotal += m.score;
    }
    if (matched) {
        const tokenMatch = { tier, score: scoreTotal / tokens.length };
        if (!phrase || tokenMatch.tier <= phrase.tier) return tokenMatch;
        return phrase;
    }
    if (phrase) return phrase;

    // Department is a last resort, substring only: fuzzy department
    // matching is another junk-result machine.
    const department = normalizeSearchText(row.department);
    if (department && (department.includes(q)
        || tokens.every((token) => department.includes(token)))) {
        return { tier: TIER.DEPARTMENT, score: 1 };
    }
    return null;
};

/**
 * Rank candidate rows for a query: drop non-matches, sort by tier, then
 * fuzzy similarity, then review_count desc, then name. Returns copies
 * annotated with match_rank (the field the search API has always sent),
 * capped at `limit` when a positive limit is given.
 */
const rankTeachers = (query, rows, limit = 0) => {
    const ranked = [];
    for (const row of rows || []) {
        const match = scoreTeacherMatch(query, row);
        if (!match) continue;
        ranked.push({ row, tier: match.tier, score: match.score });
    }
    ranked.sort((a, b) => a.tier - b.tier
        || b.score - a.score
        || (Number(b.row.review_count) || 0) - (Number(a.row.review_count) || 0)
        || String(a.row.name).localeCompare(String(b.row.name))
        || (Number(a.row.id) || 0) - (Number(b.row.id) || 0));
    const capped = limit > 0 ? ranked.slice(0, limit) : ranked;
    return capped.map(({ row, tier }) => ({ ...row, match_rank: tier }));
};

module.exports = {
    TIER,
    normalizeSearchText,
    editDistance,
    fuzzySimilarity,
    scoreTeacherMatch,
    rankTeachers
};
