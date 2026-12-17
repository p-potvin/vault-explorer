/**
 * Marker labels: the visual vocabulary that shared-tube's plan and vision-lab train on, plus the labels the
 * operator created by hand while marking scenes.
 *
 *   <dir>\vocab-<n>.json      built by vision-lab tools/tag_vocab.py (`labels: [{name, count, aliases}]`); the one
 *                             with the highest <n> is current (vocab-437 on Thu 17 Dec 2026). Read only.
 *   <dir>\custom-labels.json  labels created from a marker field (vault-explorer, the catalog app, TubeLab):
 *                             `{ "labels": [{ "name", "created", "source" }] }`. A vocabulary rebuild never touches it.
 *
 * <dir> is G:\TubeLab\vocab (vision-lab's data folder), or VW_LABELS_DIR. Names are compared lower-cased and trimmed,
 * as tag_vocab.normalise does.
 */

const fs = require('fs');
const path = require('path');

const CUSTOM = 'custom-labels.json';

function labelsDir() {
    return process.env.VW_LABELS_DIR || 'G:\\TubeLab\\vocab';
}

function norm(name) {
    return typeof name === 'string' ? name.trim().toLowerCase().replace(/\s+/g, ' ') : '';
}

function nowIso() {
    return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The current vocabulary file (highest vocab-<n>.json), or null. */
function vocabFile(dir = labelsDir()) {
    let best = null;
    try {
        for (const f of fs.readdirSync(dir)) {
            const m = /^vocab-(\d+)\.json$/i.exec(f);
            if (m && (!best || Number(m[1]) > best.n)) best = { n: Number(m[1]), file: path.join(dir, f) };
        }
    } catch (_) { /* folder missing (another PC): no vocabulary */ }
    return best ? best.file : null;
}

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

let cache = { key: '', value: null };

/** `{ success, labels: [{ name, count, aliases, custom }], vocab, dir }`, vocabulary first by count, then custom. */
function list() {
    const dir = labelsDir();
    const vf = vocabFile(dir);
    const cf = path.join(dir, CUSTOM);
    const stamp = (f) => { try { return f ? fs.statSync(f).mtimeMs : 0; } catch (_) { return 0; } };
    const key = `${vf}|${stamp(vf)}|${stamp(cf)}`;
    if (cache.key === key && cache.value) return cache.value;

    const out = [];
    const seen = new Set();
    const vocab = vf ? readJson(vf) : null;
    for (const l of (vocab && Array.isArray(vocab.labels) ? vocab.labels : [])) {
        const n = norm(l && l.name);
        if (!n || seen.has(n)) continue;
        seen.add(n);
        out.push({ name: n, count: Number(l.count) || 0, aliases: Array.isArray(l.aliases) ? l.aliases : [], custom: false });
    }
    const custom = readJson(cf);
    for (const l of (custom && Array.isArray(custom.labels) ? custom.labels : [])) {
        const n = norm(l && l.name);
        if (!n || seen.has(n)) continue;
        seen.add(n);
        out.push({ name: n, count: 0, aliases: [], custom: true });
    }
    const value = { success: true, labels: out, vocab: vf ? path.basename(vf) : null, dir };
    cache = { key, value };
    return value;
}

/** Adds `name` to custom-labels.json (no-op when the vocabulary or the file already has it). */
function add(name, source = 'vault-explorer') {
    const n = norm(name);
    if (!n) return { success: false, error: 'empty label' };
    if (n.length > 80) return { success: false, error: 'label too long (80 max)' };
    const dir = labelsDir();
    if (list().labels.some(l => l.name === n)) return { success: true, created: false, name: n };
    if (!fs.existsSync(dir)) return { success: false, error: `labels folder not found: ${dir}` };
    const cf = path.join(dir, CUSTOM);
    const data = readJson(cf) || {};
    const labels = Array.isArray(data.labels) ? data.labels : [];
    if (!labels.some(l => norm(l && l.name) === n)) labels.push({ name: n, created: nowIso(), source });
    data.labels = labels;
    const tmp = `${cf}.tmp_${process.pid}`;
    try {
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, cf);
    } catch (err) {
        try { fs.unlinkSync(tmp); } catch (_) { /* nothing */ }
        return { success: false, error: err.message };
    }
    cache = { key: '', value: null };
    return { success: true, created: true, name: n };
}

module.exports = { list, add, norm, vocabFile, labelsDir, CUSTOM };
