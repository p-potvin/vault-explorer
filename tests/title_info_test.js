// title-info: the film or series shown in Properties comes from vault-raggae's catalog alone, and only when the
// file's name really says so (a home video sharing a film's title shows nothing). No gateway needed: fetch is faked.
const assert = require('assert').strict;
const { titleInfo, plausible } = require('../src/title-info');

const film = (over = {}) => ({ catalog_id: 'imdb:tt1', category: 'movie', title: 'Dune', year: 2021, votes: 1100000, genres: ['Sci-Fi'], ...over });
const parsed = (over = {}) => ({ year: null, season: null, episode: null, resolution: null, ...over });

function gateway(answer, credits) {
    const asked = [];
    const fetchImpl = async (url, opts) => {
        asked.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
        if (url.endsWith('/v1/resolve/batch')) return { ok: true, json: async () => ({ results: { file: answer } }) };
        if (credits instanceof Error) throw credits;
        return credits ? { ok: true, json: async () => credits } : { ok: false, status: 404 };
    };
    return { asked, opts: { base: 'http://gw', fetchImpl } };
}

(async () => {
    assert.ok(plausible({ item: film(), parsed: parsed({ year: 2021 }) }), 'a known film with its year');
    assert.ok(plausible({ item: film({ votes: 5 }), parsed: parsed({ year: 2020, resolution: '1080p' }) }), 'an obscure one, release-like name');
    assert.ok(!plausible({ item: film(), parsed: parsed() }), 'Beach.mp4: no year');
    assert.ok(!plausible({ item: film({ votes: 650 }), parsed: parsed({ year: 2021 }) }), 'Birthday 2019.mp4');
    assert.ok(!plausible({ item: film(), parsed: parsed({ year: 1984 }) }), 'another film of that name');
    assert.ok(!plausible({ item: film({ category: 'tv' }), parsed: parsed({ year: 2021 }) }), 'a series without an episode');
    assert.ok(!plausible({ item: film({ category: 'music' }), parsed: parsed({ year: 2021, resolution: '1080p' }) }));
    assert.ok(!plausible({ item: null, parsed: parsed() }) && !plausible(undefined));
    console.log('✓ [PASS] only names that say which title they are');

    let gw = gateway({ item: film({ poster_local_path: 'G:\\x.jpg' }), parsed: parsed({ year: 2021 }) },
        { poster_img: '/v1/img?u=x', people: [{ name: 'A', character: 'B' }, { name: 'C' }] });
    let t = await titleInfo('G:\\Films\\Dune (2021).mkv', gw.opts);
    assert.deepEqual(gw.asked[0].body, { items: [{ key: 'file', name: 'Dune (2021).mkv' }] }, 'the name only, never the path');
    assert.equal(gw.asked[1].url, 'http://gw/v1/cast/title/imdb%3Att1?kind=cast&limit=8');
    assert.equal(t.poster, 'http://gw/v1/artwork/imdb%3Att1');
    assert.deepEqual(t.cast, [{ name: 'A', character: 'B' }, { name: 'C', character: null }]);
    assert.equal(t.season, null);
    console.log('✓ [PASS] film: local poster, cast');

    gw = gateway({ item: film({ category: 'tv' }), parsed: parsed({ season: 2, episode: 5 }) }, { poster_img: '/v1/img?u=x', people: [] });
    t = await titleInfo('/shows/Dune S02E05.mkv', gw.opts);
    assert.deepEqual([t.season, t.episode, t.poster], [2, 5, 'http://gw/v1/img?u=x']);
    for (const credits of [null, new Error('timeout')]) {
        t = await titleInfo('Dune (2021).mkv', gateway({ item: film(), parsed: parsed({ year: 2021 }) }, credits).opts);
        assert.deepEqual([t.title, t.poster, t.cast], ['Dune', null, []]);
    }
    console.log('✓ [PASS] series: episode, catalog poster; a title without credits is still shown');

    gw = gateway({ item: film(), parsed: parsed() });
    assert.equal(await titleInfo('G:\\a\\song.mp3', gw.opts), null);
    assert.equal(await titleInfo('G:\\a.b\\noext', gw.opts), null);
    assert.equal(gw.asked.length, 0, 'nothing asked for a file that is not a video');
    assert.equal(await titleInfo('G:\\a\\Beach.mp4', gw.opts), null);
    assert.equal(gw.asked.length, 1, 'no cast asked for a title that is not shown');
    await assert.rejects(titleInfo('a.mkv', { base: 'http://gw', fetchImpl: async () => { throw new Error('down'); } }));
    console.log('✓ [PASS] nothing asked when there is nothing to show; a gateway that is down is the caller\'s to note');
})().catch(e => { console.error(e); process.exit(1); });
