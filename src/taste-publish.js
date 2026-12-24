// taste-publish.js: builds the Taste Profiles (src/taste-profile.js) in the background and gives them to the shared
// store of vault-raggae on this PC (PUT /v1/taste-profiles/vault-explorer/{default,general}).
//
// Never in the way: it starts minutes after the app, asks a few things at a time, sends at most two profiles per round
// and only when something was played or marked since. A gateway that is down is tried again next round, without a word.

const { buildProfile } = require('./taste-profile');
const { matchItems, ensureTable } = require('./taste-catalog');

const FIRST_MS = 2 * 60000;
const EVERY_MS = 30 * 60000;
const RESEND_MS = 24 * 3600000;      // unchanged history: weights still age, so once a day
const KEEP = 20;                     // builds kept in the app's own `profiles` table
const SEND_WAIT_MS = 1000;
const PROFILES = ['general', 'default'];

/** The history never leaves this PC: only a gateway on loopback is sent anything. */
function isLoopback(base) {
    try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname); } catch { return false; }
}

function createPublisher({ db, base, fetchImpl = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = console } = {}) {
    let running = null;
    let stopped = false;
    let refused = false;
    const timers = [];

    const getMeta = (key) => { const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(key); return r ? r.value : null; };
    const setMeta = (key, value) => db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);

    function store(profile) {
        db.prepare('INSERT INTO profiles (profile, built_at, template_version, params, profile_json) VALUES (?, ?, ?, ?, ?)')
            .run(profile.profile, profile.built_at, profile.template_version, JSON.stringify(profile.params), JSON.stringify(profile));
        db.prepare('DELETE FROM profiles WHERE profile = ? AND id NOT IN (SELECT id FROM profiles WHERE profile = ? ORDER BY id DESC LIMIT ?)')
            .run(profile.profile, profile.profile, KEEP);
    }

    async function send(profile) {
        const res = await fetchImpl(`${base}/v1/taste-profiles/${profile.app}/${profile.profile}`, { method: 'PUT',
            headers: { 'content-type': 'application/json', 'x-vw-project': 'vault-explorer' },
            redirect: 'error',            // it goes to this PC or nowhere
            body: JSON.stringify(profile), signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw new Error(`taste store: ${res.status}`);
        const { group } = await res.json().catch(() => ({}));
        // the gateway says which group it filed the profile under (an older one does not); the full profile is private
        if (group && group !== (profile.profile === 'general' ? 'general' : 'private')) {
            refused = true;
            log.warn(`[taste] the store filed ${profile.profile} under ${group}: nothing more is sent this session`);
        }
    }

    async function round() {
        if (stopped || refused || !isLoopback(base)) return { sent: [] };
        ensureTable(db);
        await matchItems(db, { base, fetchImpl, wait, stopped: () => stopped });
        const sent = [];
        const last = db.prepare('SELECT coalesce(max(id), 0) AS id FROM events').get().id;
        const matched = db.prepare('SELECT coalesce(max(checked_at), 0) AS at, sum(general) AS n FROM catalog_matches').get();
        const state = `${last}|${matched.at}|${matched.n}`;
        for (const name of PROFILES) {
            if (stopped || refused) break;
            const [was, at] = String(getMeta(`profile_sent:${name}`) || '').split('@');
            if (was === state && Date.now() - Date.parse(at) < RESEND_MS) continue;
            if (sent.length) await wait(SEND_WAIT_MS);
            if (stopped) break;
            const profile = buildProfile(db, { profile: name });
            await send(profile);
            if (stopped) break;
            store(profile);
            setMeta(`profile_sent:${name}`, `${state}@${new Date().toISOString()}`);
            sent.push(name);
        }
        return { sent };
    }

    /** One round; a second call while one runs gets the same one. Never throws. */
    function run() {
        if (!running) running = round().catch((err) => ({ sent: [], error: err.message })).finally(() => { running = null; });
        return running;
    }

    function start() {
        timers.push(setTimeout(run, FIRST_MS), setInterval(run, EVERY_MS));
        timers.forEach((t) => t.unref && t.unref());
    }

    function stop() {
        stopped = true;
        timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
    }

    return { run, start, stop };
}

module.exports = { createPublisher, isLoopback };
