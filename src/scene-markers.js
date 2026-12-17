/**
 * Scene markers in a media file's sidecar (the shared v2 record, src/sidecar-record.js).
 *
 * One list at the sidecar's root, shared by every app that marks scenes (vault-explorer, vision-lab, the catalog
 * app), so a marker placed in one shows up in the others:
 *
 *     "markers": [
 *       { "id": "mk_lx2f9a_k3j1", "seconds": 83.4, "frame": 2500, "fps": 29.97, "end": null,
 *         "label": "clean", "title": "myTitle", "tags": [],
 *         "source": "vault-explorer", "created": "2026-12-17T15:02:11Z", "updated": "2026-12-17T15:02:11Z" }
 *     ]
 *
 *   id       stable, never reused; how an edit or a delete finds its marker
 *   seconds  where the scene starts, in seconds from the start of the file (3 decimals)
 *   frame    the frame index at `seconds` (floor(seconds * fps)), with the `fps` it was counted at; null when the
 *            frame rate was unknown. Training data should trust frame + fps over seconds.
 *   label    one name from the shared label list (src/labels.js: vision-lab's vocabulary + custom labels), lower case
 *   end      where it ends, or null for a point marker
 *   title    free text; tags: free strings
 *   source   the app that created it; created / updated: UTC ISO, seconds, `Z`
 *
 * The list is kept sorted by `seconds`. Keys a marker carries that this module does not know (another app's) are
 * kept on edit. Every change re-reads the sidecar first (sidecarRecord.modify), so a marker another app added in
 * the meantime is never lost.
 */

const sidecarRecord = require('./sidecar-record');

const KEY = 'markers';
const SOURCE = 'vault-explorer';
const MAX_TITLE = 200;

function nowIso() {
    return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function newId() {
    return `mk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

// Only real numbers or numeric strings: Number(null), Number(''), Number(true) would pass as 0 or 1.
function numeric(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && v.trim() !== '') return Number(v);
    return NaN;
}

function cleanSeconds(v) {
    const n = numeric(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : null;
}

function cleanTitle(v) {
    return typeof v === 'string' ? v.trim().slice(0, MAX_TITLE) : '';
}

function cleanFps(v) {
    const n = numeric(v);
    return Number.isFinite(n) && n > 0 && n < 1000 ? Math.round(n * 1000) / 1000 : null;
}

function cleanLabel(v) {
    return typeof v === 'string' ? v.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80) : '';
}

/** frame index of `seconds` at `fps`, or null. A tiny epsilon so 2500/29.97*29.97 stays frame 2500. */
function frameOf(seconds, fps) {
    return fps ? Math.floor(seconds * fps + 1e-6) : null;
}

function cleanTags(v) {
    if (!Array.isArray(v)) return [];
    const out = [];
    for (const t of v) {
        const s = typeof t === 'string' ? t.trim() : '';
        if (s && !out.includes(s)) out.push(s);
    }
    return out;
}

/** The markers of a record, valid ones only, sorted. Never throws. */
function fromRecord(record) {
    const list = Array.isArray(record && record[KEY]) ? record[KEY] : [];
    return list
        .filter(m => m && typeof m === 'object' && typeof m.id === 'string' && cleanSeconds(m.seconds) !== null)
        .sort((a, b) => a.seconds - b.seconds);
}

function sortInPlace(record) {
    record[KEY] = fromRecord(record);
    if (record[KEY].length === 0) delete record[KEY];
}

/** `{ success, markers }` for `mediaPath`. */
function list(mediaPath) {
    return { success: true, markers: fromRecord(sidecarRecord.read(mediaPath).record) };
}

/** Adds a marker at `fields.seconds`; resolves `{ success, marker, markers }`. */
function add(mediaPath, fields = {}) {
    const seconds = cleanSeconds(fields.seconds);
    if (seconds === null) return { success: false, error: 'seconds must be a number >= 0' };
    const end = cleanSeconds(fields.end);
    const fps = cleanFps(fields.fps);
    const label = cleanLabel(fields.label);
    const at = nowIso();
    const marker = {
        id: newId(),
        seconds,
        frame: Number.isInteger(fields.frame) && fields.frame >= 0 ? fields.frame : frameOf(seconds, fps),
        fps,
        end: end !== null && end > seconds ? end : null,
        label,
        title: cleanTitle(fields.title) || label,
        tags: cleanTags(fields.tags),
        source: typeof fields.source === 'string' && fields.source ? fields.source : SOURCE,
        created: at,
        updated: at,
    };
    const record = sidecarRecord.modify(mediaPath, (r) => {
        r[KEY] = fromRecord(r).concat(marker);
        sortInPlace(r);
    });
    if (!record) return { success: false, error: 'could not write the sidecar' };
    return { success: true, marker, markers: fromRecord(record) };
}

/** Changes `title`, `tags`, `seconds` or `end` of marker `id`; other keys it carries are kept. */
function edit(mediaPath, id, fields = {}) {
    let found = null;
    const record = sidecarRecord.modify(mediaPath, (r) => {
        const markers = fromRecord(r);
        const m = markers.find(x => x.id === id);
        if (!m) return;
        if ('title' in fields) m.title = cleanTitle(fields.title);
        if ('label' in fields) m.label = cleanLabel(fields.label);
        const fps = 'fps' in fields ? cleanFps(fields.fps) : null;
        const fpsChanged = fps !== null && fps !== m.fps;
        if (fpsChanged) m.fps = fps;
        if ('tags' in fields) m.tags = cleanTags(fields.tags);
        const seconds = 'seconds' in fields ? cleanSeconds(fields.seconds) : null;
        if (seconds !== null) m.seconds = seconds;
        if (seconds !== null || fpsChanged) {      // a new fps moves the frame index too
            m.frame = Number.isInteger(fields.frame) && fields.frame >= 0 ? fields.frame : frameOf(m.seconds, m.fps);
        }
        if ('end' in fields) {
            const end = cleanSeconds(fields.end);
            m.end = end !== null && end > m.seconds ? end : null;
        }
        m.updated = nowIso();
        found = m;
        r[KEY] = markers;
        sortInPlace(r);
    });
    if (!record) return { success: false, error: 'could not write the sidecar' };
    if (!found) return { success: false, error: 'marker not found' };
    return { success: true, marker: found, markers: fromRecord(record) };
}

/** Removes marker `id`. */
function remove(mediaPath, id) {
    let removed = false;
    const record = sidecarRecord.modify(mediaPath, (r) => {
        const markers = fromRecord(r);
        const kept = markers.filter(x => x.id !== id);
        removed = kept.length !== markers.length;
        r[KEY] = kept;
        sortInPlace(r);
    });
    if (!record) return { success: false, error: 'could not write the sidecar' };
    if (!removed) return { success: false, error: 'marker not found' };
    return { success: true, markers: fromRecord(record) };
}

module.exports = { KEY, list, add, edit, remove, fromRecord };
