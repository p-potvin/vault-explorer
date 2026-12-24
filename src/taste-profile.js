// taste-profile.js: builds the app's Taste Profiles (template v1: vaultwares-docs docs-content/software/
// taste-profile-template.mdx) from the taste history (src/taste-history.js). Reads the database, changes nothing.
//
//   default   everything the app played or marked
//   general   only the items that are, for certain, a film or an episode of the catalog (src/taste-catalog.js), under
//             their catalog id: no path, no folder and no file name ever goes into it
//
// Weights, half-life and the anti-taste formula are the template's. "Available" is what the app has opened: a value
// needs MIN_EXPOSURE items before low watching counts against it.

const { fileVersion } = require('./taste-catalog');

const HALF_LIFE_DAYS = 180;
const MIN_EXPOSURE = 15;
const WEIGHTS = {
    completed: 2, partial: 0.5, early_close: -0.5, sampled: 0.25, replay: 0.25, replay_max: 1,
    favorite: 4, like: 2.5, rating_step: 1.25, dislike: -2, not_for_me: -3,
};
const SHARED_FIELDS = ['genre', 'decade', 'language', 'person', 'studio', 'series', 'keyword'];
const LOCAL_FIELDS = ['folder', 'resolution', 'length'];
const DAY_MS = 86400000;

const round = (n) => Math.round(n * 1000) / 1000;
const parse = (s, fallback) => { try { return JSON.parse(s) || fallback; } catch { return fallback; } };
const values = (attrs, field) => [...new Set([].concat((attrs && attrs[field]) || []).filter(Boolean).map(String))];
const baseName = (p) => String(p || '').split(/[\\/]/).pop().toLowerCase();
const bump = (map, key, by) => map.set(key, (map.get(key) || 0) + by);

function resolutionOf(height) {
    if (!height) return null;
    return height >= 2000 ? '2160p' : height >= 1400 ? '1440p' : height >= 1000 ? '1080p' : height >= 700 ? '720p' : 'sd';
}

function lengthOf(seconds) {
    if (!seconds) return null;
    return seconds < 300 ? 'under 5 min' : seconds < 1200 ? '5-20 min' : seconds < 3600 ? '20-60 min' : 'over 1 h';
}

function mergeRanges(ranges) {
    const out = [];
    for (const [from, to] of ranges.filter((r) => r[1] > r[0]).sort((a, b) => a[0] - b[0])) {
        const last = out[out.length - 1];
        if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
        else out.push([from, to]);
    }
    return out;
}

/** The older history knew a file by its name only (`name:<file>`): the one opened file of that name is that item. */
function legacyAliases(items) {
    const byName = new Map();
    for (const it of items) {
        if (!it.path) continue;
        const name = baseName(it.path);
        byName.set(name, byName.has(name) ? null : it.item_id);     // two files of one name: neither
    }
    const alias = new Map();
    for (const it of items) {
        if (!it.item_id.startsWith('name:')) continue;
        const target = byName.get(it.item_id.slice(5).toLowerCase());
        if (target) alias.set(it.item_id, target);
    }
    return alias;
}

function isEarlyClose(play) {
    return /^(closed|next|replaced)$/.test(play.end_reason || '') && (play.played_s || 0) < 30 && (play.coverage || 0) < 0.1;
}

/** The weight one playback gives its item, before ageing. `resumed`: the item was played again later that day. */
function playWeight(play, resumed) {
    const coverage = play.coverage || 0;
    const played = play.played_s || 0;
    let w = 0;
    if (play.end_reason === 'ended' || coverage >= 0.7) w = WEIGHTS.completed;
    else if (isEarlyClose(play) && !resumed) w = WEIGHTS.early_close;
    else if (coverage >= 0.25 || played >= 120) w = WEIGHTS.partial + coverage;
    else if (played >= 15) w = WEIGHTS.sampled;
    return w + Math.min(WEIGHTS.replay_max, WEIGHTS.replay * (play.replays || 0));
}

function markWeight(mark) {
    if (mark.mark === 'rating') return ((mark.score || 3) - 3) * WEIGHTS.rating_step;
    return WEIGHTS[mark.mark] || 0;
}

/**
 * @param {import('node:sqlite').DatabaseSync} db the taste history
 * @param {{profile?: 'default'|'general', now?: number}} [options]
 */
function buildProfile(db, { profile = 'default', now = Date.now() } = {}) {
    const general = profile === 'general';
    const fields = general ? SHARED_FIELDS : [...SHARED_FIELDS, ...LOCAL_FIELDS];
    const rows = db.prepare('SELECT item_id, path, duration_s, size_bytes, attrs FROM items').all();
    const matches = new Map(db.prepare('SELECT item_id, version, general, key, attrs FROM catalog_matches').all().map((m) => [m.item_id, m]));
    const alias = legacyAliases(rows);
    const canonical = (id) => alias.get(id) || id;

    // Which items the profile covers, and the id each one goes by in it.
    const known = new Map();       // canonical item id -> { key, attrs }
    for (const row of rows) {
        const id = canonical(row.item_id);
        if (id !== row.item_id) continue;
        const found = matches.get(id);
        const match = found && found.version === fileVersion(row) ? found : null;     // another file at that path since
        if (general && !(match && match.general === 1 && match.key)) continue;
        const attrs = { ...(match ? parse(match.attrs, {}) : {}) };
        if (!general) {
            const own = parse(row.attrs, {});
            attrs.folder = own.folder || null;
            attrs.resolution = resolutionOf(own.height);
            attrs.length = lengthOf(row.duration_s);
        }
        known.set(id, { key: general ? match.key : id, attrs });
    }
    const keyOf = (itemId) => { const it = known.get(canonical(itemId)); return it ? it.key : null; };
    const attrsOf = new Map([...known.values()].map((it) => [it.key, it.attrs]));

    const counts = { items: 0, plays: 0, completes: 0, early_closes: 0, replays: 0, hours: 0, favorites: 0, likes: 0, dislikes: 0, not_for_me: 0 };
    const weight = new Map();
    const early = new Map();       // key -> early closes
    const starts = new Map();      // key -> playbacks
    const hours = new Array(168).fill(0);
    const sessions = new Map();
    let rateSum = 0, fullscreen = 0;

    const plays = db.prepare('SELECT * FROM plays').all().map((p) => ({ ...p, key: keyOf(p.item_id) })).filter((p) => p.key);
    const lastOfDay = new Map();
    for (const p of plays) {
        const day = `${p.key}|${String(p.started_at).slice(0, 10)}`;
        if (!lastOfDay.has(day) || p.started_at > lastOfDay.get(day)) lastOfDay.set(day, p.started_at);
    }
    for (const p of plays) {
        const at = Date.parse(p.started_at) || now;
        const resumed = lastOfDay.get(`${p.key}|${String(p.started_at).slice(0, 10)}`) > p.started_at;
        bump(weight, p.key, playWeight(p, resumed) * Math.pow(0.5, Math.max(0, now - at) / (HALF_LIFE_DAYS * DAY_MS)));
        bump(starts, p.key, 1);
        counts.plays += 1;
        counts.hours += (p.played_s || 0) / 3600;
        counts.replays += p.replays || 0;
        if (p.end_reason === 'ended' || (p.coverage || 0) >= 0.7) counts.completes += 1;
        else if (isEarlyClose(p) && !resumed) { counts.early_closes += 1; bump(early, p.key, 1); }
        const when = new Date(at);
        hours[when.getDay() * 24 + when.getHours()] += 1;
        if (p.session !== 'legacy') bump(sessions, p.session, (p.played_s || 0) / 60);
        rateSum += p.rate_max || 1;
        fullscreen += p.fullscreen ? 1 : 0;
    }

    // Explicit marks: not aged. A mark on a value (a studio, a folder) belongs to the full profile only.
    const hardFilters = [];
    const disliked = new Map();    // key -> true
    const valueMarks = [];
    const countOf = { favorite: 'favorites', like: 'likes', dislike: 'dislikes', not_for_me: 'not_for_me' };
    for (const m of db.prepare('SELECT * FROM marks WHERE cleared_at IS NULL').all()) {
        const onItem = m.target === 'item';
        const value = onItem ? keyOf(m.value) : general ? null : m.value;
        if (!value) continue;
        if (countOf[m.mark]) counts[countOf[m.mark]] += 1;
        if (onItem) bump(weight, value, markWeight(m)); else valueMarks.push(m);
        if (onItem && (m.mark === 'dislike' || m.mark === 'not_for_me')) disliked.set(value, true);
        if (m.mark === 'not_for_me') hardFilters.push({ target: m.target, value });
    }

    const affinity = {};
    const antiTaste = {};
    for (const field of fields) {
        const score = new Map(), exposure = new Map(), positive = new Map(), dislikes = new Map(), played = new Map(), closed = new Map();
        for (const [key, attrs] of attrsOf) {
            const vals = values(attrs, field);
            const w = weight.get(key) || 0;
            for (const v of vals) {
                bump(exposure, v, 1);
                if (w) bump(score, v, w / Math.sqrt(vals.length));
                if (w > 0) bump(positive, v, w);
                if (disliked.has(key)) bump(dislikes, v, 1);
                bump(played, v, starts.get(key) || 0);
                bump(closed, v, early.get(key) || 0);
            }
        }
        const refused = new Set();
        for (const m of valueMarks.filter((x) => x.target === field)) {
            bump(score, m.value, markWeight(m));
            if (m.mark === 'not_for_me') refused.add(m.value);
        }
        const sum = (map) => [...map.values()].reduce((a, b) => a + b, 0);
        const totalExposure = sum(exposure), totalPositive = sum(positive);
        const anti = {};
        for (const v of new Set([...exposure.keys(), ...refused])) {
            const seen = exposure.get(v) || 0;
            const closeRate = played.get(v) ? closed.get(v) / played.get(v) : 0;
            let inferred = 0;
            if (seen >= MIN_EXPOSURE && totalPositive > 0) {
                const watchShare = (positive.get(v) || 0) / totalPositive;
                inferred = 0.7 * Math.max(0, 1 - watchShare / (seen / totalExposure)) + 0.3 * closeRate;
            }
            const n = dislikes.get(v) || 0;
            const explicit = refused.has(v) ? 1 : n >= 2 ? 0.6 : 0.3 * n;
            const total = 1 - (1 - 0.4 * inferred) * (1 - explicit);
            if (total >= 0.01) {
                anti[v] = { score: round(total), inferred: round(inferred), explicit: round(explicit), exposure: seen,
                    watched: round(positive.get(v) || 0), early_close_rate: round(closeRate) };
            }
        }
        if (score.size) affinity[field] = Object.fromEntries([...score].sort((a, b) => b[1] - a[1]).map(([v, w]) => [v, round(w)]));
        if (Object.keys(anti).length) antiTaste[field] = anti;
    }

    const moments = {};
    for (const e of db.prepare("SELECT item_id, from_s, to_s FROM events WHERE kind = 'seek' AND from_s IS NOT NULL AND to_s IS NOT NULL").all()) {
        const key = keyOf(e.item_id);
        const back = e.from_s - e.to_s;
        if (!key || (back < 5 && back > -30)) continue;
        const m = moments[key] || (moments[key] = { liked: [], skipped: [] });
        if (back >= 5) m.liked.push([Math.round(e.to_s), Math.round(e.from_s)]);
        else m.skipped.push([Math.round(e.from_s), Math.round(e.to_s)]);
    }
    for (const m of Object.values(moments)) { m.liked = mergeRanges(m.liked); m.skipped = mergeRanges(m.skipped); }

    counts.items = weight.size;
    counts.hours = Math.round(counts.hours * 10) / 10;
    const minutes = [...sessions.values()].sort((a, b) => a - b);
    return {
        template_version: '1', app: 'vault-explorer', profile, built_at: new Date(now).toISOString(),
        params: { half_life_days: HALF_LIFE_DAYS, min_exposure: MIN_EXPOSURE, exposure: 'opened items', weights: WEIGHTS },
        counts,
        items: Object.fromEntries([...weight].map(([k, w]) => [k, round(w)])),
        clusters: [],
        affinity,
        anti_taste: antiTaste,
        hard_filters: hardFilters,
        moments,
        rhythm: { hour_of_week: hours, median_session_min: minutes.length ? round(minutes[Math.floor(minutes.length / 2)]) : 0,
            rate_mean: plays.length ? round(rateSum / plays.length) : 1, fullscreen_share: plays.length ? round(fullscreen / plays.length) : 0 },
    };
}

module.exports = { buildProfile, legacyAliases, playWeight, SHARED_FIELDS };
