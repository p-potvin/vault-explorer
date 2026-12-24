// Taste profiles (src/taste-profile.js, taste-catalog.js, taste-publish.js): the weights, the anti-taste, and above all
// that the general profile holds certain films and episodes only. A fake gateway answers; plain Node, no Electron.
const assert = require('assert').strict;
const fs = require('fs');
const os = require('os');
const path = require('path');
const history = require('../src/taste-history');
const { buildProfile } = require('../src/taste-profile');
const { certainTitle, lookupName, matchItems, ensureTable } = require('../src/taste-catalog');
const { createPublisher, isLoopback } = require('../src/taste-publish');

const film = (over = {}) => ({ catalog_id: 'imdb:tt1', category: 'movie', title: 'Dune', year: 2021, votes: 900000, runtime_mins: 155,
    genres: ['Adventure', 'Sci-Fi'], external_ids: { tmdb: 438631 },
    cast_or_credits: ['Denis Villeneuve (director)', 'Someone (writer)', 'Zendaya as Chani'], ...over });
const parsed = (over = {}) => ({ category: 'movie', year: 2021, season: null, episode: null, resolution: null, ...over });
const show = (over = {}) => film({ catalog_id: 'imdb:tt2', category: 'tv', title: 'A Show', year: 2019, genres: ['Drama'], external_ids: { tmdb: 77 }, ...over });
const episode = (over = {}) => parsed({ category: 'tv', year: null, season: 1, episode: 2, resolution: '1080p', ...over });

// -- only a certain match ----------------------------------------------------------------------------------------------
const full = { durationS: 155 * 60, checkedFile: true };
assert.ok(certainTitle({ item: film(), parsed: parsed() }, full));
assert.ok(certainTitle({ item: film(), parsed: parsed() }, { tmdb: 438631 }), 'a stream opened by its id needs no length');
const refusals = {
    'another title of that id': [{ item: film(), parsed: parsed() }, { tmdb: 5 }],
    'a year off': [{ item: film(), parsed: parsed({ year: 2020 }) }, full],
    'no year': [{ item: film(), parsed: parsed({ year: null }) }, full],
    'a three-minute file': [{ item: film(), parsed: parsed() }, { ...full, durationS: 180 }],
    'an unknown length': [{ item: film(), parsed: parsed() }, { checkedFile: true }],
    'a little known film': [{ item: film({ votes: 40 }), parsed: parsed({ resolution: '1080p' }) }, full],
    'a flagged title': [{ item: film({ is_restricted: 1 }), parsed: parsed() }, full],
    'an unusual genre': [{ item: film({ genres: ['Drama', 'Something else'] }), parsed: parsed() }, full],
    'no genre': [{ item: film({ genres: [] }), parsed: parsed() }, full],
    'a name read as another kind': [{ item: film(), parsed: parsed({ category: 'other' }) }, full],
    'an episode of a file the index does not have': [{ item: show(), parsed: episode() }, { durationS: 3000 }],
    'nothing found': [{ item: null, parsed: parsed() }, full],
    'no answer': [undefined, full],
};
for (const [why, [answer, opts]] of Object.entries(refusals)) assert.equal(certainTitle(answer, opts), false, why);
assert.ok(certainTitle({ item: show(), parsed: episode() }, full), 'a known file named like a release of a known series');
assert.equal(lookupName({ item_id: 'tv:1:2:3', title: 'A Show', ext_ids: '{"tmdb":1}', attrs: '{"year":"2019"}' }), 'A Show (2019) S02E03');
assert.equal(lookupName({ item_id: 'G:\\Home\\x.mp4', path: 'G:\\Home\\x.mp4' }), 'x.mp4', 'the name, never the path');
assert.ok(isLoopback('http://127.0.0.1:8750') && isLoopback('http://localhost:1') && !isLoopback('http://100.64.0.1:8750') && !isLoopback('x'));
console.log('✓ [PASS] general takes certain matches only');

// -- a history ---------------------------------------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-profile-'));
const db = history.open({ getPath: () => dir, getVersion: () => '0.0.0-test' }, 'test-app');
const now = Date.now();
const ago = (days) => new Date(now - days * 86400000).toISOString();
const HOME = 'G:\\Home\\birthday 2021.mp4';
const FILM = 'G:\\Films\\Dune (2021).mkv';
const local = (id, height, duration_s) => ({ item_id: id, kind: 'video', path: id, title: id.split('\\').pop(), duration_s,
    attrs: { folder: id.replace(/\\[^\\]*$/, ''), height } });
const play = (id, item_id, days, over = {}) => ({ play_id: id, item_id, started_at: ago(days), ended_at: ago(days), played_s: 600, coverage: 0.9,
    end_reason: 'ended', replays: 0, rate_max: 1, ...over });
history.record({
    items: [local(HOME, 1080, 400), local(FILM, 2160, 155 * 60), { item_id: 'name:birthday 2021.mp4', kind: 'video', title: 'birthday 2021.mp4' },
        { item_id: 'movie:438631', kind: 'movie', title: 'Dune', ext_ids: { tmdb: 438631 }, attrs: { year: '2021' } },
        { item_id: 'movie:9', kind: 'movie', title: 'Nobody Knows', ext_ids: { tmdb: 9 }, attrs: { year: '1978' } }],
    plays: [play('p1', HOME, 0), play('p2', 'name:birthday 2021.mp4', 180), play('p3', FILM, 0), play('p4', 'movie:438631', 0),
        play('p5', 'movie:9', 0, { end_reason: 'closed', coverage: 0.01, played_s: 5 })],
    events: [{ kind: 'favorite', target: 'item', value: HOME, item_id: HOME },
        { kind: 'seek', item_id: FILM, from_s: 100, to_s: 60 }, { kind: 'seek', item_id: HOME, from_s: 10, to_s: 90 }],
});

const calls = [];
let mode = 'up';
const answers = { 'birthday 2021.mp4': { item: film({ title: 'Birthday' }), parsed: parsed() }, 'Dune (2021).mkv': { item: film(), parsed: parsed() },
    'Dune (2021)': { item: film(), parsed: parsed() }, 'Nobody Knows (1978)': { item: null, parsed: parsed() } };
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
const fetchImpl = async (url, opts = {}) => {
    if (opts.method === 'PUT') assert.equal(opts.redirect, 'error');
    calls.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
    if (mode === 'down') throw new Error('ECONNREFUSED');
    if (url.endsWith('/v1/resolve/batch')) {
        const { items } = JSON.parse(opts.body);
        return reply(200, { results: Object.fromEntries(items.map((i) => [i.key, answers[i.name]])) });
    }
    if (url.includes('/v1/media/by-path')) return url.includes('birthday')
        ? reply(200, { scene: { studio: 'Home', performers: [{ name: 'Ann' }], tags: ['party'], date: '2021-05-01' }, identities: [] }) : reply(200, {});
    return reply(200, { group: url.endsWith('/general') ? 'general' : 'private' });
};
const waits = [];
const wait = async (ms) => { waits.push(ms); };
const base = 'http://127.0.0.1:1';

(async () => {
    const pub = createPublisher({ db, base, fetchImpl, wait });
    mode = 'down';
    assert.deepEqual((await pub.run()).sent, [], 'a gateway that is down: no throw, nothing sent');
    assert.equal(db.prepare('SELECT count(*) AS n FROM profiles').get().n, 0);
    mode = 'up';
    calls.length = 0;
    assert.deepEqual((await pub.run()).sent, ['general', 'default']);
    const puts = calls.filter((c) => c.url.includes('/v1/taste-profiles/'));
    assert.deepEqual(puts.map((c) => c.url), [`${base}/v1/taste-profiles/vault-explorer/general`, `${base}/v1/taste-profiles/vault-explorer/default`]);
    const [general, everything] = puts.map((c) => c.body);
    for (const p of [general, everything]) assert.equal(p.app, 'vault-explorer');
    assert.deepEqual([general.profile, everything.profile], ['general', 'default'], 'the body names the address it is put at');

    // general: the film alone, under its catalog id; the file named after a year and a title is known as something else
    assert.deepEqual(Object.keys(general.items), ['movie:438631']);
    assert.equal(general.counts.plays, 2);
    assert.equal(general.counts.favorites, 0);
    const text = JSON.stringify(general);
    for (const leak of ['birthday', 'Birthday', 'Home', 'Ann', 'party', 'G:', 'Nobody', 'movie:9', 'folder']) assert.ok(!text.includes(leak), `general says "${leak}"`);
    assert.deepEqual(general.affinity.decade, { '2020s': 4 });
    assert.deepEqual(Object.keys(general.affinity.person).sort(), ['Denis Villeneuve', 'Zendaya']);
    assert.deepEqual(general.moments, { 'movie:438631': { liked: [[60, 100]], skipped: [] } });
    console.log('✓ [PASS] nothing but the film reaches the general profile');

    // default: everything; the older history's name is the same item, half as heavy after 180 days
    assert.equal(everything.items[HOME], 2 + 1 + 4);
    assert.equal(everything.items['name:birthday 2021.mp4'], undefined);
    assert.equal(everything.items['movie:9'], -0.5, 'an early close');
    assert.equal(everything.affinity.studio.Home, 7);
    assert.equal(everything.affinity.folder['G:\\Home'], 7);
    assert.deepEqual([everything.counts.plays, everything.counts.favorites, everything.counts.early_closes], [5, 1, 1]);
    assert.deepEqual(everything.moments[HOME], { liked: [], skipped: [[10, 90]] });
    console.log('✓ [PASS] the full profile: weights, ageing, marks, moments');

    // paced, and quiet when nothing changed
    assert.ok(waits.includes(1000) && waits.filter((w) => w === 250).length === 2, 'waits between file lookups and between the two sends');
    calls.length = 0;
    assert.deepEqual((await pub.run()).sent, []);
    assert.equal(calls.length, 0, 'nothing played since: nothing asked, nothing sent');
    history.record({ events: [{ kind: 'dislike', target: 'item', value: 'movie:438631', item_id: 'movie:438631' }] });
    assert.deepEqual((await pub.run()).sent, ['general', 'default']);
    assert.equal(calls.length, 2, 'the matches are remembered');
    assert.equal(calls[0].body.anti_taste.genre['Sci-Fi'].explicit, 0.3);
    console.log('✓ [PASS] paced, quiet, sent again after a mark');

    // under-watched values count against a value once enough items carry it
    history.record({ items: Array.from({ length: 20 }, (_, i) => local(`G:\\Rare\\${i}.mp4`, 480, 60)) });
    history.record({ events: [{ kind: 'not_for_me', target: 'folder', value: 'G:\\Films' }] });
    ensureTable(db);
    const p = buildProfile(db);
    assert.deepEqual([p.anti_taste.folder['G:\\Rare'].inferred, p.anti_taste.folder['G:\\Rare'].score], [0.7, 0.28]);
    assert.equal(p.anti_taste.folder['G:\\Films'].score, 1);
    assert.deepEqual(p.hard_filters, [{ target: 'folder', value: 'G:\\Films' }]);
    assert.deepEqual(buildProfile(db, { profile: 'general' }).hard_filters, []);
    console.log('✓ [PASS] anti-taste: inferred is mild, "not for me" is final');

    // another file at an approved path is not that film until it is checked
    const films = () => Object.values(buildProfile(db, { profile: 'general' }).counts)[1];
    const before = films();
    history.record({ items: [{ ...local(FILM, 2160, 90), size_bytes: 5 }] });
    assert.equal(films(), before - 1);
    await matchItems(db, { base, wait, fetchImpl });
    assert.equal(films(), before - 1, 'ninety seconds is not the film');
    console.log('✓ [PASS] a replaced file loses the match');

    // a file the media index cannot answer for does not hold the others back, and is asked again
    history.record({ items: [local('G:\\Odd\\broken.mp4', 720, 60), local('G:\\Odd\\fine.mp4', 720, 60)] });
    const odd = () => db.prepare("SELECT count(*) AS n FROM catalog_matches WHERE item_id LIKE '%Odd%'").get().n;
    await matchItems(db, { base, wait, fetchImpl: async (url, o) => (url.includes('broken') ? reply(500, {}) : fetchImpl(url, o)) });
    assert.equal(odd(), 1);
    await matchItems(db, { base, wait, fetchImpl });
    assert.equal(odd(), 2);
    console.log('✓ [PASS] one unreadable file does not stop the round');

    // the gateway is on another machine, or files a profile under the wrong group: nothing (more) is sent
    calls.length = 0;
    await createPublisher({ db, base: 'http://100.64.0.1:8750', fetchImpl, wait }).run();
    assert.equal(calls.length, 0);
    const wrong = createPublisher({ db, base, wait, log: { warn: () => { } },
        fetchImpl: async (url, o) => (url.includes('/taste-profiles/') ? (calls.push(url), reply(200, { group: 'private' })) : fetchImpl(url, o)) });
    await wrong.run(); await wrong.run();
    assert.equal(calls.filter((c) => typeof c === 'string').length, 1);
    await assert.rejects(matchItems(db, { base, wait, now: now + 40 * 86400000, fetchImpl: async () => { throw new Error('down'); } }));
    console.log('✓ [PASS] loopback only; a wrong group stops the sending');
    history.close();
    fs.rmSync(dir, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });
