// ask.js: the searches behind the Ask bar, over vault-raggae on this PC. One call per section, so a slow one never
// holds the others back; each resolves (never throws) to { items } or { items: [], state }:
//   offline      the gateway does not answer (not asked again for 30 s)
//   unavailable  it answers, but this search is missing or not ready there
//
//   moments      ten-second windows of videos by sound, look and speech   GET /v1/moments/search
//   transcripts  lines of subtitles, by words, then by meaning            GET /v1/transcripts/search
//   titles       films and series, by name and meaning                    GET /v1/find (newer gateways)

const fs = require('fs');
const path = require('path');

const HEADERS = { 'x-vw-project': 'vault-explorer' };
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm', '.ts', '.wmv', '.m4v']);
const OFFLINE_MS = 30000;
const MISSING_MS = 10 * 60000;
const LIMIT = 24;
const SAME_MOMENT_S = 15;
const LOOKUPS = 4;             // file lookups at a time

const videoExists = async (p) => {
    if (typeof p !== 'string' || !path.isAbsolute(p) || !VIDEO_EXT.has(path.extname(p).toLowerCase())) return false;
    return fs.promises.access(p).then(() => true, () => false);
};
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The best of each list in turn: their scores do not compare. */
function interleave(lists) {
    const out = [];
    for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
    return out;
}

/** One entry per moment: neighbouring windows of a video are the same scene. */
function distinct(items) {
    const kept = [];
    for (const it of items) {
        if (!kept.some((k) => k.path === it.path && Math.abs(k.at - it.at) < SAME_MOMENT_S)) kept.push(it);
    }
    return kept;
}

function createAsk({ base, fetchImpl = fetch, exists = videoExists } = {}) {
    base = String(base).replace(/\/+$/, '');
    let offlineUntil = 0;
    const missingUntil = new Map();

    async function get(route, params, timeout) {
        const res = await fetchImpl(`${base}${route}?${new URLSearchParams(params)}`, { headers: HEADERS, signal: AbortSignal.timeout(timeout) });
        if (!res.ok) throw Object.assign(new Error(`${route}: ${res.status}`), { status: res.status });
        return res.json();
    }

    /** Where a moved file is now, by its id in the media index (null: gone, or not known). Remembered. */
    const moved = new Map();
    async function currentPath(id) {
        if (!moved.has(id)) {
            const info = await get(`/v1/media/${encodeURIComponent(id)}`, {}, 3000).catch((err) => (err.status === 404 ? null : undefined));
            if (info === undefined) return;          // no answer: asked again next time
            moved.set(id, info && !info.missing_since && await exists(info.path) ? info.path : null);
        }
    }

    async function playable(items) {
        const there = await Promise.all(items.map((it) => exists(it.path)));
        // moments and subtitles keep the path a video had when it was read
        const lost = [...new Set(items.filter((it, i) => !there[i] && it.id).map((it) => it.id))].slice(0, LIMIT);
        for (let i = 0; i < lost.length; i += LOOKUPS) await Promise.all(lost.slice(i, i + LOOKUPS).map(currentPath));
        items.forEach((it, i) => { if (!there[i] && moved.get(it.id)) { it.path = moved.get(it.id); there[i] = true; } });
        return distinct(items.filter((_, i) => there[i])).slice(0, LIMIT);
    }

    async function moments({ words, phrases = [], mode = 'all' }) {
        const q = [words, ...phrases].filter(Boolean).join(' ');
        const wanted = ['said', 'sound', 'look'].includes(mode) ? mode : 'all';
        const answers = await Promise.allSettled(['local', 'visionlab'].map((source) =>
            get('/v1/moments/search', { q, mode: wanted, k: 40, source }, 15000)));
        if (answers.every((a) => a.status === 'rejected')) throw answers[0].reason;
        const lists = answers.map((a) => ((a.status === 'fulfilled' && a.value && a.value.hits) || []).map((h) => ({
            id: h.source === 'local' ? h.vw_id : null, path: h.path, at: Number(h.t0) || 0, until: Number(h.t1) || null, text: h.said || null,
            by: Object.keys(h.by || {}),
            frame: h.source === 'local' ? `${base}/v1/moments/frame/${encodeURIComponent(h.vw_id)}/${h.idx}?w=320` : null,
        })));
        return playable(interleave(lists));
    }

    async function transcripts({ words, phrases = [] }) {
        const asked = phrases.length ? phrases.map((q) => ({ q, phrase: true, limit: 60 })) : [{ q: words, limit: 60 }];
        const lists = [];
        for (const params of asked) {
            const body = await get('/v1/transcripts/search', params, 8000);
            if (!body || !Array.isArray(body.results)) throw Object.assign(new Error('no results in the answer'), { status: 501 });
            lists.push(body.results);
        }
        if (!phrases.length && lists[0].length < 5) {
            const near = await get('/v1/transcripts/search', { q: words, mode: 'semantic', limit: 20 }, 8000).catch(() => null);
            if (near && Array.isArray(near.results)) lists[0] = lists[0].concat(near.results);
        }
        return playable(interleave(lists).map((c) => ({ id: c.video_vw_id || null, path: c.video_path, at: Math.max(0, (Number(c.start_ms) || 0) / 1000),
            until: null, text: c.text || null, by: ['said'], frame: null })));
    }

    async function titles({ words, phrases = [] }) {
        const q = [words, ...phrases].filter(Boolean).join(' ');
        const body = await get('/v1/find', { q, in: 'movie,tv', limit: 12, scope: 'general' }, 4000);
        const found = (body && body.sections) || [];
        if (found.length && found.every((s) => s.error)) throw Object.assign(new Error('every section failed'), { status: 503 });
        return found.flatMap((s) => (Array.isArray(s.items) ? s.items : [])).map((it) => ({
            id: it.id, kind: it.kind, title: it.title, subtitle: it.subtitle || null, year: it.year || null,
            image: typeof it.image === 'string' && it.image.startsWith('/') ? base + it.image : null }));
    }

    const sections = { moments, transcripts, titles };

    async function section(name, query) {
        const run = Object.hasOwn(sections, name) ? sections[name] : null;
        if (!run || !query || !(query.words || (query.phrases || []).length)) return { items: [] };
        if (Date.now() < offlineUntil) return { items: [], state: 'offline' };
        if (Date.now() < (missingUntil.get(name) || 0)) return { items: [], state: 'unavailable' };
        try {
            return { items: await run(query) };
        } catch (err) {
            if (err.status) {
                if (err.status === 404) missingUntil.set(name, Date.now() + MISSING_MS);
                return { items: [], state: 'unavailable' };
            }
            if (err.name === 'TimeoutError') return { items: [], state: 'unavailable' };   // slow, not gone
            offlineUntil = Date.now() + OFFLINE_MS;
            return { items: [], state: 'offline' };
        }
    }

    /** The video files on this PC whose name carries a film's title: [{ path }]. */
    async function filesOf(title) {
        const want = fold(title);
        const word = want.split(' ').sort((a, b) => b.length - a.length)[0];
        if (!word) return [];
        try {
            const body = await get('/v1/media/files', { kind: 'video', q: word, limit: 500, previews: false }, 8000);
            const named = ((body && body.items) || []).filter((f) => ` ${fold(path.win32.basename(f.path || ''))} `.includes(` ${want} `));
            const there = await Promise.all(named.map((f) => exists(f.path)));
            return named.filter((_, i) => there[i]).slice(0, LIMIT).map((f) => ({ path: f.path, at: null, until: null, text: null, by: [], frame: null }));
        } catch { return []; }
    }

    return { section, filesOf };
}

function registerAskHandlers(ipcMain, options) {
    const ask = createAsk(options);
    ipcMain.handle('ask:section', (_e, name, query) => ask.section(name, query));
    ipcMain.handle('ask:title-files', (_e, title) => ask.filesOf(title));
}

module.exports = { createAsk, registerAskHandlers };
