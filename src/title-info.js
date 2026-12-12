// title-info.js — the film or series a video file is, from vault-raggae's catalog (for Properties).
//
// POST /v1/resolve/batch answers from the local catalog alone (no online lookup, no write), so opening Properties
// never costs an outside request or changes a catalog row; GET /v1/cast/title/{id} then gives its people and poster.

const VIDEO_EXT = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm', '.ts', '.wmv', '.m4v']);
/** A film known by fewer votes than this needs a release-like name (a resolution) as well as the right year. */
const KNOWN_VOTES = 1000;

/** Whether the catalog's answer for this name can be shown. A title alone is not enough: "Beach.mp4" and
 *  "Birthday 2019.mp4" are home videos that share their name with a film. */
function plausible(answer) {
    const { item, parsed } = answer || {};
    if (!item || !parsed) return false;
    if (item.category === 'tv') return parsed.season != null && parsed.episode != null;
    if (item.category !== 'movie') return false;
    if (!parsed.year || !item.year || Math.abs(parsed.year - item.year) > 1) return false;
    return !!parsed.resolution || (item.votes || 0) >= KNOWN_VOTES;
}

/** {catalogId, kind, title, year, season, episode, runtime, rating, genres, overview, poster, cast} or null.
 *  Throws when the gateway does not answer. */
async function titleInfo(filePath, { base, fetchImpl = fetch, timeout = 2500 } = {}) {
    const cut = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
    const name = filePath.slice(cut + 1);
    const dot = name.lastIndexOf('.');
    if (dot < 0 || !VIDEO_EXT.has(name.slice(dot).toLowerCase())) return null;
    const headers = { 'x-vw-project': 'vault-explorer' };
    const res = await fetchImpl(`${base}/v1/resolve/batch`, {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ items: [{ key: 'file', name }] }), signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) return null;
    const answer = ((await res.json()).results || {}).file;
    if (!plausible(answer)) return null;
    const { item, parsed } = answer;

    // The cast is an extra: without it (404: no credits stored) the title is still shown.
    let credits = null;
    try {
        const r = await fetchImpl(`${base}/v1/cast/title/${encodeURIComponent(item.catalog_id)}?kind=cast&limit=8`,
            { headers, signal: AbortSignal.timeout(timeout) });
        if (r.ok) credits = await r.json();
    } catch (_) { /* shown without its cast */ }

    const poster = item.poster_local_path ? `/v1/artwork/${encodeURIComponent(item.catalog_id)}`
        : (credits && credits.poster_img) || null;
    return {
        catalogId: item.catalog_id, kind: item.category, title: item.title, year: item.year || null,
        season: item.category === 'tv' ? parsed.season : null, episode: item.category === 'tv' ? parsed.episode : null,
        runtime: item.runtime_mins || null, rating: item.rating || null,
        genres: Array.isArray(item.genres) ? item.genres : [], overview: item.overview || null,
        poster: poster ? base + poster : null,
        cast: ((credits && credits.people) || []).map(p => ({ name: p.name, character: p.character || null })),
    };
}

module.exports = { titleInfo, plausible };
