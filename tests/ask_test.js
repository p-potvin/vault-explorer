// The Ask bar without its window: how a sentence is read (js/ask-parse.js) and the searches behind it (src/ask.js),
// against a fake gateway. Plain Node.
const assert = require('assert').strict;
const { parseAsk } = require('../js/ask-parse');
const { createAsk } = require('../src/ask');

const read = (s) => { const { mode, words, phrases } = parseAsk(s); return [mode, words, phrases]; };
assert.deepEqual(read('a red car'), ['all', 'a red car', []]);
assert.deepEqual(read('someone says "good  morning" in the rain'), ['said', 'in the rain', ['good morning']]);
assert.deepEqual(read('Sounds like thunder'), ['sound', 'thunder', []]);
assert.deepEqual(read('on voit une plage'), ['look', 'une plage', []]);
assert.deepEqual(read('quelqu’un'), ['all', 'quelqu’un', []]);
assert.deepEqual(read('films about space'), ['titles', 'space', []]);
assert.deepEqual(read('the seaside'), ['all', 'the seaside', []], 'a rule word inside a word, or not at the start, is a word');
assert.deepEqual(read('a crowd who says hello'), ['all', 'a crowd who says hello', []]);
assert.deepEqual(read('"  "'), ['all', '', []]);
const chips = parseAsk('someone says "good morning" in the rain').chips;
assert.deepEqual(chips.map((c) => [c.kind, c.without]), [['said', '"good morning" in the rain'], ['phrase', 'someone says in the rain']]);
console.log('✓ [PASS] how a sentence is read');

const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
function gateway(routes) {
    const asked = [];
    const ask = createAsk({ base: 'http://gw/', exists: async (p) => Boolean(p) && !p.includes('gone'), fetchImpl: async (url) => {
        const u = new URL(url);
        asked.push([u.pathname, Object.fromEntries(u.searchParams)]);
        const r = routes[u.pathname];
        return typeof r === 'function' ? r(Object.fromEntries(u.searchParams)) : r || reply(404, {});
    } });
    return { ask, asked };
}
const cue = (video_path, start_ms, text) => ({ video_path, start_ms, text });

(async () => {
    let gw = gateway({ '/v1/moments/search': ({ source }) => reply(200, { hits: source === 'local'
        ? [{ vw_id: 'A 1', idx: 3, path: 'G:\\a.mp4', t0: 30, t1: 40, by: { sound: 1 }, said: null, source },
            { vw_id: 'A 1', idx: 4, path: 'G:\\a.mp4', t0: 40, t1: 50, by: {}, source }, { vw_id: 'B', idx: 0, path: 'G:\\gone.mp4', t0: 0, by: {}, source }]
        : [{ vw_id: 'v:9', idx: 50, path: 'G:\\b.mkv', t0: 50, t1: 70, by: { look: 1 }, source }] }) });
    let r = await gw.ask.section('moments', { words: 'thunder', phrases: [], mode: 'sound' });
    assert.deepEqual(r.items.map((i) => [i.path, i.at, i.by[0], i.frame]),
        [['G:\\a.mp4', 30, 'sound', 'http://gw/v1/moments/frame/A%201/3?w=320'], ['G:\\b.mkv', 50, 'look', null]],
        'both sources in turn, neighbours merged, missing files left out');
    assert.ok(gw.asked.filter(([route]) => route === '/v1/moments/search').every(([, p]) => p.mode === 'sound' && p.q === 'thunder'));
    gw = gateway({ '/v1/moments/search': ({ source }) => (source === 'local' ? reply(503, {}) : reply(200, { hits: [] })) });
    assert.deepEqual(await gw.ask.section('moments', { words: 'x' }), { items: [] }, 'one source is enough');
    gw = gateway({ '/v1/moments/search': ({ source }) => reply(200, { hits: source === 'local'
        ? [1, 2].map((n) => ({ vw_id: 'M', idx: n, path: 'G:\\gone\\c.mp4', t0: n * 100, by: {}, source })).concat({ vw_id: 'N', idx: 0, path: 'G:\\gone\\d.mp4', t0: 0, by: {}, source }) : [] }),
        '/v1/media/M': reply(200, { path: 'H:\\new\\c.mp4' }), '/v1/media/N': reply(200, { path: 'G:\\gone\\d.mp4', missing_since: '2026' }) });
    for (let i = 0; i < 2; i++) {
        r = await gw.ask.section('moments', { words: 'x' });
        assert.deepEqual(r.items.map((it) => [it.path, it.at]), [['H:\\new\\c.mp4', 100], ['H:\\new\\c.mp4', 200]], 'a moved video is found by its id');
    }
    assert.equal(gw.asked.filter(([p]) => p.startsWith('/v1/media/')).length, 2, 'each file is looked up once');
    console.log('✓ [PASS] moments');

    gw = gateway({ '/v1/transcripts/search': ({ mode }) => reply(200, { results: mode === 'semantic'
        ? [cue('G:\\b.mp4', 9000, 'near')] : [cue('G:\\a.mp4', 61500, 'hello there'), cue(null, 0, 'no video')] }) });
    r = await gw.ask.section('transcripts', { words: 'hello' });
    assert.deepEqual(r.items.map((i) => [i.path, i.at, i.text]), [['G:\\a.mp4', 61.5, 'hello there'], ['G:\\b.mp4', 9, 'near']]);
    await gw.ask.section('transcripts', { words: 'in the rain', phrases: ['good morning'] });
    assert.deepEqual(gw.asked.at(-1)[1], { q: 'good morning', phrase: 'true', limit: '60' }, 'quoted words are searched as they are');
    gw = gateway({ '/v1/transcripts/search': reply(200, null) });
    assert.deepEqual(await gw.ask.section('transcripts', { words: 'hello' }), { items: [], state: 'unavailable' }, 'an empty answer');
    console.log('✓ [PASS] subtitles');

    gw = gateway({ '/v1/find': reply(200, { sections: [{ kind: 'movie', items: [{ id: 'm', kind: 'movie', title: 'Dune', year: 2021, image: '/v1/artwork/m' }] }, { kind: 'tv', items: [], error: 'late' }] }),
        '/v1/media/files': reply(200, { items: [{ path: 'G:\\Dune.Part.One.2021.mkv' }, { path: 'G:\\dunes.mp4' }, { path: 'G:\\gone dune.mp4' }] }) });
    r = await gw.ask.section('titles', { words: 'sand', mode: 'titles' });
    assert.deepEqual(r.items, [{ id: 'm', kind: 'movie', title: 'Dune', subtitle: null, year: 2021, image: 'http://gw/v1/artwork/m' }]);
    assert.deepEqual(gw.asked[0][1], { q: 'sand', in: 'movie,tv', limit: '12', scope: 'general' });
    assert.deepEqual((await gw.ask.filesOf('Dune')).map((f) => f.path), ['G:\\Dune.Part.One.2021.mkv']);
    gw = gateway({ '/v1/find': reply(200, { sections: [{ kind: 'movie', items: [], error: 'late' }, { kind: 'tv', items: [], error: 'late' }] }) });
    assert.equal((await gw.ask.section('titles', { words: 'x' })).state, 'unavailable', 'every section failed: not "nothing found"');
    console.log('✓ [PASS] films and series, and their files');

    gw = gateway({});
    for (let i = 0; i < 2; i++) assert.deepEqual(await gw.ask.section('titles', { words: 'x' }), { items: [], state: 'unavailable' });
    assert.equal(gw.asked.length, 1, 'a missing route is not asked again at once');
    gw = gateway({ '/v1/find': () => { throw new TypeError('fetch failed'); } });
    assert.equal((await gw.ask.section('titles', { words: 'x' })).state, 'offline');
    assert.equal((await gw.ask.section('moments', { words: 'x' })).state, 'offline');
    assert.equal(gw.asked.length, 1, 'a gateway that is down is left alone for a while');
    assert.deepEqual(await gw.ask.section('constructor', { words: 'x' }), { items: [] });
    assert.deepEqual(await gw.ask.filesOf('?'), []);
    console.log('✓ [PASS] missing route, gateway down');
})().catch((e) => { console.error(e); process.exit(1); });
