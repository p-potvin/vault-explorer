// taste-catalog.js: which played items are a film or an episode, and what the taste profile groups them by (genres,
// decade, people, studio, series). Asked of vault-raggae on this PC and kept in the taste database
// (`catalog_matches`, a cache that can be rebuilt), a few requests at a time.
//
// `general = 1` lets an item into the general profile, so it is only given to a certain match (certainTitle). A
// doubtful one stays 0, and so does any file the media index already knows as something else.

const { plausible } = require('./title-info');

const RULE = '1';                    // raise it when certainTitle changes: every item is then checked again
const RECHECK_DAYS = 30;
const BATCH = 200;                   // names in one request
const BATCH_WAIT_MS = 1000;
const FILE_WAIT_MS = 250;            // between two single-file lookups
const KNOWN_VOTES = 1000;
const HEADERS = { 'x-vw-project': 'vault-explorer' };
const FILM_GENRES = new Set(['action', 'adventure', 'animation', 'biography', 'comedy', 'crime', 'documentary', 'drama',
    'family', 'fantasy', 'film-noir', 'history', 'horror', 'music', 'musical', 'mystery', 'romance', 'sci-fi',
    'science fiction', 'sport', 'thriller', 'tv movie', 'war', 'western', 'action & adventure', 'kids', 'reality',
    'reality-tv', 'game-show', 'talk-show', 'news', 'sci-fi & fantasy', 'soap', 'talk', 'war & politics', 'short']);

const SCHEMA = `CREATE TABLE IF NOT EXISTS catalog_matches (
  item_id TEXT PRIMARY KEY, version TEXT NOT NULL, checked_at TEXT NOT NULL, general INTEGER NOT NULL DEFAULT 0, key TEXT, attrs TEXT);`;

const parse = (s) => { try { return JSON.parse(s) || {}; } catch { return {}; } };
const sleep = (ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); if (t.unref) t.unref(); });

/** The file a match was made for: another file put at the same path is another item, and is checked again. */
function fileVersion(row) {
    return row.path ? `${row.size_bytes || ''}|${parse(row.attrs).mtime || ''}` : '';
}

/** Whether the catalog's answer is this item beyond doubt. `tmdb`: the id a streamed title was opened with.
 *  `checkedFile`: the media index has the file and does not identify it as anything else. */
function certainTitle(answer, { tmdb = null, durationS = null, checkedFile = false } = {}) {
    if (!plausible(answer)) return false;
    const { item, parsed } = answer;
    if (parsed.category !== item.category) return false;
    if (Object.entries(item).some(([k, v]) => k.startsWith('is_') && v)) return false;      // flagged by the catalog
    if ((item.votes || 0) < KNOWN_VOTES) return false;
    const genres = Array.isArray(item.genres) ? item.genres : [];
    if (!genres.length || !genres.every((g) => FILM_GENRES.has(String(g).toLowerCase()))) return false;
    const theirs = item.external_ids && item.external_ids.tmdb;
    if (tmdb && theirs) return String(tmdb) === String(theirs);
    const sameYear = Boolean(parsed.year) && parsed.year === item.year;
    if (tmdb) return sameYear;
    if (!sameYear && !(item.category === 'tv' && !parsed.year && parsed.resolution && checkedFile)) return false;
    // a file that does not last as long as the film is something else (a trailer, a home video of that name)
    const runtime = (item.runtime_mins || 0) * 60;
    return item.category !== 'movie' || Boolean(runtime && durationS && durationS > runtime * 0.85 && durationS < runtime * 1.25);
}

/** The name the catalog is asked about: never a path. */
function lookupName(row) {
    const ids = parse(row.ext_ids), attrs = parse(row.attrs);
    if (ids.tmdb && row.title) {
        const episode = row.item_id.match(/^tv:[^:]+:(\d+):(\d+)$/);
        const n = (s) => String(s).padStart(2, '0');
        const year = attrs.year ? ` (${attrs.year})` : '';
        return episode ? `${row.title}${year} S${n(episode[1])}E${n(episode[2])}` : `${row.title}${year}`;
    }
    if (row.path) return String(row.path).split(/[\\/]/).pop();
    return row.item_id.startsWith('name:') ? row.item_id.slice(5) : null;
}

function titleAttrs(item) {
    const credits = Array.isArray(item.cast_or_credits) ? item.cast_or_credits.map(String) : [];
    const cast = credits.filter((c) => c.includes(' as ')).slice(0, 8).map((c) => c.split(' as ')[0].trim());
    const directors = item.category === 'movie'
        ? credits.filter((c) => c.endsWith('(director)')).slice(0, 2).map((c) => c.replace(/\s*\(director\)$/, '')) : [];
    return {
        genre: item.genres || [],
        decade: item.year ? `${Math.floor(item.year / 10) * 10}s` : null,
        language: item.original_language || item.language || null,
        person: [...directors, ...cast],
        studio: item.studio || null,
        series: item.category === 'tv' ? item.title : null,
    };
}

function titleKey(item) {
    const tmdb = item.external_ids && item.external_ids.tmdb;
    return tmdb ? `${item.category}:${tmdb}` : item.catalog_id;
}

const names = (list) => (Array.isArray(list) ? list.map((x) => (typeof x === 'string' ? x : x && x.name)).filter(Boolean) : []);

/** What the media index says of a file: { attrs, known, other } (`other`: it is identified as something else). */
async function fileInfo(path, { base, fetchImpl }) {
    const res = await fetchImpl(`${base}/v1/media/by-path?path=${encodeURIComponent(path)}`,
        { headers: HEADERS, signal: AbortSignal.timeout(4000) });
    if (res.status === 404) return { attrs: {}, known: false, other: false };
    if (!res.ok) throw Object.assign(new Error(`media index: ${res.status}`), { status: res.status });
    const info = await res.json();
    const scene = info.scene || null;
    const people = [...names(scene && scene.performers), ...names(info.identities)];
    return {
        known: true,
        other: Boolean(scene) || people.length > 0,
        attrs: {
            studio: (scene && (typeof scene.studio === 'string' ? scene.studio : scene.studio && scene.studio.name)) || null,
            person: [...new Set(people)].slice(0, 12),
            keyword: names(scene && scene.tags).slice(0, 40),
            decade: scene && /^\d{4}/.test(scene.date || '') ? `${String(scene.date).slice(0, 3)}0s` : null,
        },
    };
}

function ensureTable(db) {
    db.exec(SCHEMA);
    const rule = db.prepare("SELECT value FROM meta WHERE key = 'catalog_rule'").get();
    if (rule && rule.value === RULE) return;
    db.exec('DELETE FROM catalog_matches');
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('catalog_rule', ?)").run(RULE);
}

/** Looks up the items that have no recent answer. Throws when the gateway does not answer; what was found is kept. */
async function matchItems(db, { base, fetchImpl = fetch, wait = sleep, stopped = () => false, now = Date.now() } = {}) {
    ensureTable(db);
    const since = new Date(now - RECHECK_DAYS * 86400000).toISOString();
    const rows = db.prepare(`SELECT i.item_id, i.title, i.path, i.duration_s, i.size_bytes, i.ext_ids, i.attrs, m.version, m.checked_at
        FROM items i LEFT JOIN catalog_matches m ON m.item_id = i.item_id`).all()
        .filter((r) => r.version === null || r.checked_at < since || r.version !== fileVersion(r));
    const save = db.prepare(`INSERT OR REPLACE INTO catalog_matches (item_id, version, checked_at, general, key, attrs) VALUES (?, ?, ?, ?, ?, ?)`);
    let checked = 0;
    for (let i = 0; i < rows.length && !stopped(); i += BATCH) {
        if (i) await wait(BATCH_WAIT_MS);
        const batch = rows.slice(i, i + BATCH).map((row) => ({ row, name: lookupName(row) }));
        const asked = batch.filter((b) => b.name);
        let results = {};
        if (asked.length) {
            const res = await fetchImpl(`${base}/v1/resolve/batch`, { method: 'POST',
                headers: { ...HEADERS, 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000),
                body: JSON.stringify({ items: asked.map((b, n) => ({ key: String(n), name: b.name })) }) });
            if (!res.ok) throw new Error(`catalog: ${res.status}`);
            results = (await res.json()).results || {};
        }
        for (const [n, { row }] of asked.entries()) results[row.item_id] = results[String(n)];
        for (const { row } of batch) {
            if (stopped()) break;
            let file = null;
            if (row.path) {
                try {
                    file = await fileInfo(row.path, { base, fetchImpl });
                } catch (err) {
                    if (!err.status) throw err;      // no gateway: the round ends here
                    continue;                        // it cannot answer for this file: the others go on, this one next round
                } finally { await wait(FILE_WAIT_MS); }
            }
            const answer = results[row.item_id];
            const general = !(file && file.other) && certainTitle(answer, {
                tmdb: parse(row.ext_ids).tmdb || null, durationS: row.duration_s, checkedFile: Boolean(file && file.known) });
            save.run(row.item_id, fileVersion(row), new Date(now).toISOString(), general ? 1 : 0, general ? titleKey(answer.item) : null,
                JSON.stringify(general ? titleAttrs(answer.item) : file ? file.attrs : {}));
            checked += 1;
        }
    }
    return checked;
}

module.exports = { matchItems, certainTitle, lookupName, titleAttrs, titleKey, ensureTable, fileVersion };
