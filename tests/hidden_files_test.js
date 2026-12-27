/** Sidecars, thumbnails and subtitles are hidden in Windows (vault-raggae's hide.py): the writers must still replace them. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

if (process.platform !== 'win32') { console.log('skipped: Windows only'); process.exit(0); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 've-hidden-'));
const hidden = (name, text) => {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    execFileSync('attrib', ['+h', file]);
    assert.throws(() => fs.writeFileSync(file, 'x'), /EPERM/, 'Windows refuses a plain write on a hidden file');
    return file;
};

try {
    const { convertSrtToVtt } = require('../src/ipc/subtitles.ipc');
    const srt = path.join(dir, 'clip.srt');
    fs.writeFileSync(srt, '1\n00:00:01,250 --> 00:00:02,500\nHello\n');
    const vtt = hidden('.subtitles/clip.vtt', 'old');
    assert.strictEqual(convertSrtToVtt(srt), vtt, 'the converted copy is used, not the .srt it falls back to');
    assert.match(fs.readFileSync(vtt, 'utf8'), /^WEBVTT[\s\S]*00:00:01\.250[\s\S]*Hello/);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(vtt)), ['clip.vtt']);

    const video = path.join(dir, 'clip.mp4');
    fs.writeFileSync(video, 'x');
    const side = hidden('clip.mp4.json', '{"vw":{"id":"kept"}}');
    const record = require('../src/sidecar-record').update(video, { isValid: true });
    assert.ok(record, 'the app saves a hidden sidecar');
    execFileSync('attrib', ['+h', side]);
    execFileSync('python', ['-c', [
        'import sys; sys.path.insert(0, sys.argv[1])',
        'from vw_media import state',
        'meta = state.load(sys.argv[2]); meta["enhancements"]["audio"] = True',
        'sys.exit(0 if state.save(sys.argv[2], meta) else 1)',
    ].join('\n'), path.join(__dirname, '..', 'python-scripts'), video]);
    const saved = JSON.parse(fs.readFileSync(side, 'utf8'));
    assert.strictEqual(saved.enhancements.audio, true);
    assert.strictEqual(saved.isValid, true);
    assert.strictEqual(saved.vw.id, 'kept');
    console.log('hidden files: ok');
} finally {
    fs.rmSync(dir, { recursive: true, force: true });
}
