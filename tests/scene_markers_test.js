#!/usr/bin/env node
// Scene markers in the sidecar (src/scene-markers.js): add / edit / remove keep the rest of the sidecar, keep
// markers another app wrote, stay sorted, and survive an edit the other app made between two writes.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const markers = require('../src/scene-markers');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 've-markers-'));
const video = path.join(dir, 'clip.mp4');
const sidecar = video + '.json';
fs.writeFileSync(video, 'not really a video');
fs.writeFileSync(sidecar, JSON.stringify({
    schema: 2, vw: { id: 'vw_keep', kind: 'video' }, duration: 120,
    vision: { tubevision: { tags: ['x'] } },
    markers: [{ id: 'mk_other', seconds: 50, title: 'From vision-lab', tags: [], source: 'vision-lab', score: 0.9 }],
}));

try {
    assert.deepStrictEqual(markers.list(video).markers.map(m => m.id), ['mk_other'], 'reads existing markers');

    const a = markers.add(video, { seconds: 10.12345, title: '  Intro ', tags: ['a', 'a', ' b '] });
    assert.ok(a.success, 'add succeeds');
    assert.strictEqual(a.marker.seconds, 10.123, 'seconds rounded to ms');
    assert.strictEqual(a.marker.title, 'Intro');
    assert.deepStrictEqual(a.marker.tags, ['a', 'b']);
    assert.strictEqual(a.marker.source, 'vault-explorer');
    assert.deepStrictEqual(a.markers.map(m => m.id), [a.marker.id, 'mk_other'], 'sorted by seconds');

    // another app adds one between our writes
    const onDisk = JSON.parse(fs.readFileSync(sidecar, 'utf8'));
    onDisk.markers.push({ id: 'mk_catalog', seconds: 90, title: 'Catalog', source: 'catalog' });
    fs.writeFileSync(sidecar, JSON.stringify(onDisk));

    const e = markers.edit(video, 'mk_other', { title: 'Renamed' });
    assert.ok(e.success, 'edit succeeds');
    assert.strictEqual(e.marker.score, 0.9, 'unknown keys of another app are kept');
    assert.deepStrictEqual(e.markers.map(m => m.id), [a.marker.id, 'mk_other', 'mk_catalog'], 'concurrent marker kept');

    assert.ok(!markers.add(video, { seconds: -1 }).success, 'negative time refused');
    for (const bad of [null, '', ' ', true, false, []]) {
        assert.ok(!markers.add(video, { seconds: bad }).success, `seconds ${JSON.stringify(bad)} refused`);
    }
    const f = markers.add(video, { seconds: 2, fps: 25, title: 'fps' }).marker;
    assert.strictEqual(f.frame, 50);
    assert.strictEqual(markers.add(video, { seconds: 3, fps: true }).marker.fps, null, 'fps true is not 1');
    const f2 = markers.edit(video, f.id, { fps: 50 }).marker;
    assert.strictEqual(f2.frame, 100, 'a new fps moves the frame index');
    assert.strictEqual(f2.seconds, 2);
    for (const m of markers.list(video).markers.filter(m => m.seconds === 2 || m.seconds === 3)) markers.remove(video, m.id);
    assert.ok(!markers.edit(video, 'mk_nope', { title: 'x' }).success, 'unknown id refused');

    const r = markers.remove(video, a.marker.id);
    assert.ok(r.success, 'remove succeeds');
    assert.deepStrictEqual(r.markers.map(m => m.id), ['mk_other', 'mk_catalog']);

    const final = JSON.parse(fs.readFileSync(sidecar, 'utf8'));
    assert.strictEqual(final.vw.id, 'vw_keep', 'vw.id kept');
    assert.deepStrictEqual(final.vision, { tubevision: { tags: ['x'] } }, 'other producers kept');
    assert.strictEqual(final.duration, 120, 'probe fields kept');

    markers.remove(video, 'mk_other');
    markers.remove(video, 'mk_catalog');
    assert.ok(!('markers' in JSON.parse(fs.readFileSync(sidecar, 'utf8'))), 'empty list removed from the sidecar');

    console.log('scene markers: all assertions passed');
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}
