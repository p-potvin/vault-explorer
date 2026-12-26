/**
 * Scene markers in the player, for labelling frames in bulk (training data). Read from and written to the file's
 * sidecar (src/scene-markers.js: the shared `markers` list that vision-lab and the catalog app read too); labels come
 * from vision-lab's vocabulary plus custom labels (src/labels.js).
 *
 * Marker bar (M opens it, focus in the label field):
 *   Enter            add a marker at the frame shown in the time field, labelled with the picked label; the bar
 *                    stays open and empty for the next one. Empty label + Enter = the previous label again.
 *   ↑ / ↓, Tab       move in / take a suggestion. No match: Enter highlights "Create label", Enter again creates it.
 *   Alt+← / Alt+→    one frame back / forward;  Alt+Shift+← / →  one second
 *   time field       type 1:23.456, 83.4 or f2500 and press Enter to go there
 *   Ctrl+Z           remove the marker just added;  Esc  close the bar
 * Anywhere in the player: , / . one frame, [ / ] previous / next marker. Ticks on the seek bar: click jumps,
 * right-click or double-click edits.
 *
 * Local files only: a stream has no sidecar.
 */
(function () {
    const el = (id) => document.getElementById(id);
    const state = {
        path: null, markers: [], loadGen: 0,
        fps: null, fpsSource: null,          // 'probe' | 'measured' | null
        labels: [], labelsLoaded: false,
        lastLabel: '', undo: [],
    };

    const api = () => (window.electronAPI && window.electronAPI.sceneMarkers) || null;
    const toast = (msg, kind = 'info') => window.showToast && window.showToast(msg, kind);
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const video = () => el('video-player');

    function fmtPrecise(sec) {
        if (!isFinite(sec) || sec < 0) return '0:00.000';
        // Whole milliseconds first, so 59.9999 reads 1:00.000 and never 0:60.000.
        const ms = Math.round(sec * 1000);
        const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
        const ss = `${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
        return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
    }
    const fmt = (s) => (typeof window.formatDuration === 'function' ? window.formatDuration(s) : fmtPrecise(s));

    function localPathOf(item) {
        if (!item || !item.path || item.isStreaming || item.isDebrid) return null;
        return /^https?:/i.test(item.path) ? null : item.path;
    }

    // ── frames ───────────────────────────────────────────────────────────────
    const fpsOrDefault = () => state.fps || 30;
    const frameAt = (t) => Math.floor(t * fpsOrDefault() + 1e-6);
    /** Show frame n: seek to the middle of its interval so the decoder lands on it, not on its neighbour. */
    function showFrame(n) {
        const vp = video();
        if (!vp) return;
        const max = isFinite(vp.duration) ? Math.floor(vp.duration * fpsOrDefault()) : Infinity;
        n = Math.max(0, Math.min(max, n));
        if (!vp.paused) vp.pause();
        vp.currentTime = (n + 0.5) / fpsOrDefault();
    }
    const stepFrames = (d) => { const vp = video(); if (vp) showFrame(frameAt(vp.currentTime) + d); };
    const stepSeconds = (d) => { const vp = video(); if (vp) { if (!vp.paused) vp.pause(); vp.currentTime = Math.max(0, vp.currentTime + d); } };

    /** 1:23.456 | 1:02:03.5 | 83.4 | f2500 → seconds (frame start for f…), or null */
    function parseTime(text) {
        const s = String(text || '').trim().toLowerCase();
        let m = /^f\s*(\d+)$/.exec(s);
        if (m) return (Number(m[1]) + 0.5) / fpsOrDefault();
        if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
        m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s);
        if (m) return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]);
        return null;
    }

    async function loadFps(p, gen) {
        state.fps = null; state.fpsSource = null;
        try {
            const res = await window.electronAPI.getFileProperties(p);
            const fps = res && res.properties && Number(res.properties.fps);
            if (gen === state.loadGen && fps > 0 && fps < 1000) { state.fps = fps; state.fpsSource = 'probe'; }
        } catch (_) { /* measured below */ }
        if (gen === state.loadGen && !state.fps) measureFps(gen);
        updateBar();
    }

    /** No probe: measure from presented frames while it plays (requestVideoFrameCallback media times). */
    function measureFps(gen) {
        const vp = video();
        if (!vp || typeof vp.requestVideoFrameCallback !== 'function') return;
        const times = [];
        const cb = (_now, meta) => {
            if (gen !== state.loadGen || state.fps) return;
            times.push(meta.mediaTime);
            if (times.length >= 12) {
                const d = [];
                for (let i = 1; i < times.length; i++) if (times[i] > times[i - 1]) d.push(times[i] - times[i - 1]);
                d.sort((a, b) => a - b);
                const med = d[Math.floor(d.length / 2)];
                if (med > 0) { state.fps = Math.round((1 / med) * 1000) / 1000; state.fpsSource = 'measured'; updateBar(); }
                return;
            }
            vp.requestVideoFrameCallback(cb);
        };
        vp.requestVideoFrameCallback(cb);
    }

    // ── labels ───────────────────────────────────────────────────────────────
    async function loadLabels(force = false) {
        if (state.labelsLoaded && !force) return;
        const a = api();
        if (!a || !a.labels) return;
        try {
            const res = await a.labels();
            if (res && res.success) { state.labels = res.labels; state.labelsLoaded = true; state.vocab = res.vocab; }
        } catch (err) { console.warn('[scene-markers] labels failed:', err && err.message); }
    }

    function rankLabels(q, limit = 8) {
        q = q.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!q) return [];
        const buckets = [[], [], [], []];
        for (const l of state.labels) {
            const n = l.name;
            if (n === q) buckets[0].push(l);
            else if (n.startsWith(q)) buckets[1].push(l);
            else if (n.split(/[\s/-]+/).some(w => w.startsWith(q))) buckets[2].push(l);
            else if (n.includes(q) || (l.aliases || []).some(a => String(a).toLowerCase().includes(q))) buckets[3].push(l);
        }
        return buckets.flatMap(b => b.sort((x, y) => y.count - x.count)).slice(0, limit);
    }

    /**
     * Autocomplete on `input`: a dropdown of labels, with a "Create label" row when nothing matches exactly.
     * `handleKey(e)` returns 'pick' (Enter on a label or an exact match: the value is in the input), 'created',
     * 'handled' (consumed), or null.
     */
    function attachSuggest(input, box) {
        let items = [], hi = -1;
        const render = () => {
            const q = input.value.trim().toLowerCase();
            items = rankLabels(q).map(l => ({ kind: 'label', name: l.name, count: l.count, custom: l.custom }));
            if (q && !items.some(i => i.name === q)) items.push({ kind: 'create', name: q.replace(/\s+/g, ' ') });
            if (hi >= items.length) hi = items.length - 1;
            if (hi < 0 && items.length && items[0].kind === 'label') hi = 0;
            box.innerHTML = items.map((it, i) => it.kind === 'label'
                ? `<div class="mb-sug${i === hi ? ' hi' : ''}" data-i="${i}"><span>${esc(it.name)}</span><span class="mb-sug-n">${it.custom ? 'custom' : it.count.toLocaleString()}</span></div>`
                : `<div class="mb-sug mb-create${i === hi ? ' hi' : ''}" data-i="${i}">＋ Create label “${esc(it.name)}”</div>`).join('');
            box.style.display = items.length ? 'block' : 'none';
        };
        const hide = () => { box.style.display = 'none'; hi = -1; };
        async function create(name) {
            const a = api();
            const res = a && a.addLabel ? await a.addLabel(name) : null;
            if (!res || !res.success) { toast('Label not created: ' + ((res && res.error) || 'unknown error'), 'error'); return false; }
            await loadLabels(true);
            input.value = res.name;
            if (res.created) toast(`Label “${res.name}” created`, 'success');
            return true;
        }
        box.addEventListener('mousedown', async (e) => {
            const row = e.target.closest('.mb-sug');
            if (!row) return;
            e.preventDefault();
            const it = items[Number(row.dataset.i)];
            if (!it) return;
            if (it.kind === 'create') { if (await create(it.name)) { hide(); input.dispatchEvent(new CustomEvent('label-picked')); } }
            else { input.value = it.name; hide(); input.dispatchEvent(new CustomEvent('label-picked')); }
            input.focus();
        });
        input.addEventListener('input', () => { hi = -1; render(); });
        input.addEventListener('focus', render);
        input.addEventListener('blur', () => setTimeout(hide, 150));
        return {
            hide,
            async handleKey(e) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    if (!items.length) return null;
                    e.preventDefault();
                    hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
                    render();
                    return 'handled';
                }
                if (e.key === 'Tab' && hi >= 0 && items[hi] && items[hi].kind === 'label') {
                    e.preventDefault();
                    input.value = items[hi].name; hide();
                    return 'handled';
                }
                if (e.key !== 'Enter') return null;
                e.preventDefault();
                const q = input.value.trim().toLowerCase().replace(/\s+/g, ' ');
                const it = hi >= 0 ? items[hi] : null;
                if (it && it.kind === 'create') { if (await create(it.name)) { hide(); return 'created'; } return 'handled'; }
                if (it && it.kind === 'label') { input.value = it.name; hide(); return 'pick'; }
                if (!q) return 'pick';                                   // empty: the caller decides (repeat label)
                if (state.labels.some(l => l.name === q)) { input.value = q; hide(); return 'pick'; }
                // no match: highlight the Create row; the next Enter creates it
                render();
                hi = items.findIndex(i => i.kind === 'create');
                render();
                return 'handled';
            },
        };
    }

    // ── seek bar ticks ───────────────────────────────────────────────────────
    function container() {
        let c = el('scene-markers-container');
        const seek = el('seek-area');
        if (!seek) return null;
        if (!c) {
            c = document.createElement('div');
            c.id = 'scene-markers-container';
            c.style.cssText = 'position:absolute; left:0; right:0; top:0; bottom:0; pointer-events:none; z-index:5;';
            seek.appendChild(c);
        }
        return c;
    }

    function render() {
        const c = container();
        if (!c) return;
        c.innerHTML = '';
        const vp = video();
        const dur = vp && isFinite(vp.duration) ? vp.duration : 0;
        if (!dur || !state.path) { updateBar(); return; }
        for (const m of state.markers) {
            const pct = Math.min(100, Math.max(0, (m.seconds / dur) * 100));
            if (m.end != null && m.end > m.seconds) {
                const band = document.createElement('div');
                const w = Math.min(100 - pct, ((m.end - m.seconds) / dur) * 100);
                band.style.cssText = `position:absolute; top:50%; height:6px; transform:translateY(-50%); left:${pct}%; width:${w}%; background:color-mix(in srgb, var(--vwr-info) 35%, transparent); border-radius:var(--vwr-radius-control); pointer-events:none;`;
                c.appendChild(band);
            }
            const tick = document.createElement('div');
            tick.className = 'scene-marker-tick';
            tick.dataset.id = m.id;
            tick.title = `${m.label || m.title || 'marker'} — ${fmtPrecise(m.seconds)}${m.frame != null ? ` (f ${m.frame})` : ''}\nClick: jump · Right-click: edit`;
            tick.style.cssText = `position:absolute; top:50%; left:${pct}%; width:3px; height:14px; transform:translate(-50%,-50%); background:var(--vwr-info); border:1px solid var(--vwr-line-strong); border-radius:var(--vwr-radius-control); cursor:pointer; pointer-events:auto; box-shadow:0 0 4px rgba(0,0,0,0.5);`;
            tick.addEventListener('click', (e) => { e.stopPropagation(); goToMarker(m); });
            tick.addEventListener('dblclick', (e) => { e.stopPropagation(); openEditor(m.id); });
            tick.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); openEditor(m.id); });
            c.appendChild(tick);
        }
        updateBar();
    }

    function setMarkers(list) {
        state.markers = Array.isArray(list) ? list : [];
        render();
    }

    // ── data ─────────────────────────────────────────────────────────────────
    async function load(item) {
        const gen = ++state.loadGen;
        state.path = localPathOf(item);
        state.markers = [];
        state.undo = [];
        render();
        const a = api();
        if (!state.path || !a) { closeBar(); return; }
        loadFps(state.path, gen);
        loadLabels();
        try {
            const res = await a.list(state.path);
            if (gen !== state.loadGen) return;              // another file started meanwhile
            if (res && res.success) setMarkers(res.markers);
        } catch (err) {
            console.warn('[scene-markers] list failed:', err && err.message);
        }
    }

    function clear() {
        state.loadGen++;
        state.path = null;
        state.markers = [];
        state.undo = [];
        render();
        closeEditor();
        closeBar();
    }

    /** Adds a marker at `seconds` (snapped to the start of its frame) labelled `label`. */
    async function addMarker(seconds, label) {
        const a = api();
        if (!state.path || !a) { toast('Scene markers need a local file', 'error'); return null; }
        const frame = frameAt(seconds);
        const start = state.fps ? frame / state.fps : seconds;
        const res = await a.add(state.path, { seconds: start, frame: state.fps ? frame : undefined, fps: state.fps, label });
        if (!res || !res.success) { toast('Marker not saved: ' + ((res && res.error) || 'unknown error'), 'error'); return null; }
        setMarkers(res.markers);
        state.undo.push(res.marker.id);
        if (label) state.lastLabel = label;
        return res.marker;
    }

    async function removeMarker(id) {
        const a = api();
        if (!a || !state.path) return false;
        const res = await a.remove(state.path, id);
        if (!res || !res.success) { toast('Marker not deleted: ' + ((res && res.error) || 'unknown error'), 'error'); return false; }
        setMarkers(res.markers);
        return true;
    }

    function goToMarker(m) {
        if (m.frame != null && m.fps) { state.fps = state.fps || m.fps; showFrame(m.frame); }
        else seekTo(m.seconds);
    }

    function seekTo(seconds) {
        const vp = video();
        if (vp && isFinite(seconds)) vp.currentTime = Math.max(0, seconds);
    }

    function jump(dir) {
        const vp = video();
        if (!vp || !state.markers.length) return;
        const t = vp.currentTime;
        const slack = 1 / fpsOrDefault();
        const target = dir < 0
            ? [...state.markers].reverse().find(m => m.seconds < t - slack)
            : state.markers.find(m => m.seconds > t + slack);
        if (target) goToMarker(target);
    }

    // ── marker bar ───────────────────────────────────────────────────────────
    let bar = null, barSuggest = null;

    function ensureStyles() {
        if (el('scene-markers-style')) return;
        const st = document.createElement('style');
        st.id = 'scene-markers-style';
        st.textContent = `
#marker-bar { position:absolute; left:50%; bottom:96px; transform:translateX(-50%); z-index:130; width:min(680px, 92vw);
  background:var(--vwr-surface); color:var(--vwr-text); border:1px solid var(--vwr-line); border-radius:var(--vwr-radius-card);
  box-shadow:var(--vwr-shadow); padding:10px 12px; font-family:var(--vwr-font-text); font-size:13px; }
#marker-bar .mb-row { display:flex; gap:8px; align-items:center; }
#marker-bar input { background:var(--vwr-bg); color:var(--vwr-text); border:1px solid var(--vwr-line); border-radius:var(--vwr-radius-control);
  padding:7px 9px; font-size:14px; outline:none; }
#marker-bar input:focus { border-color:var(--vwr-violet); }
#marker-bar #mb-time { width:118px; font-family:var(--vwr-font-text); }
#marker-bar #mb-label { flex:1; min-width:0; }
#marker-bar .mb-frame { font-family:var(--vwr-font-text); font-size:12px; color:var(--vwr-muted); white-space:nowrap; min-width:118px; }
#marker-bar .mb-frame.warn { color:var(--vwr-violet); }
#marker-bar button { padding:6px 12px; font-size:12px; }
#marker-bar .mb-add { background:var(--ve-act); color:var(--vwr-on-violet); border-color:var(--vwr-violet); }
#marker-bar .mb-help { margin-top:6px; font-size:12px; color:var(--vwr-muted); display:flex; justify-content:space-between; gap:10px; }
#marker-bar .mb-flash { color:var(--vwr-info); font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.mb-suggest { position:absolute; bottom:calc(100% + 4px); left:0; right:0; max-height:260px; overflow-y:auto; display:none;
  background:var(--vwr-surface); border:1px solid var(--vwr-line); border-radius:var(--vwr-radius-card); box-shadow:var(--vwr-shadow); z-index:140; }
.mb-sug { display:flex; justify-content:space-between; gap:10px; padding:6px 10px; cursor:pointer; color:var(--vwr-text); font-size:13px; }
.mb-sug.hi, .mb-sug:hover { background:color-mix(in srgb, var(--vwr-violet) 22%, transparent); }
.mb-sug-n { color:var(--vwr-muted); font-size:12px; font-family:var(--vwr-font-text); }
.mb-create { color:var(--vwr-violet); font-weight:600; border-top:1px solid var(--vwr-line); }
`;
        document.head.appendChild(st);
    }

    function openBar() {
        const modal = el('video-modal');
        if (!modal) return;
        if (!state.path) { toast('Scene markers need a local file', 'error'); return; }
        ensureStyles();
        loadLabels();
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'marker-bar';
            bar.innerHTML = `
                <div class="mb-row">
                    <input id="mb-time" title="Time of the marker. Type 1:23.456, 83.4 or f2500 and press Enter to go there" spellcheck="false" />
                    <span class="mb-frame" id="mb-frame"></span>
                    <div style="position:relative; flex:1; display:flex;">
                        <input id="mb-label" placeholder="Label…" spellcheck="false" autocomplete="off" />
                        <div class="mb-suggest" id="mb-suggest"></div>
                    </div>
                    <button class="mb-add" id="mb-add" title="Add marker (Enter)">Add</button>
                    <button id="mb-close" title="Close (Esc)">×</button>
                </div>
                <div class="mb-help"><span class="mb-flash" id="mb-flash"></span>
                    <span>Enter add · Alt+←/→ frame · Alt+Shift+←/→ 1 s · Ctrl+Z undo · Esc close</span></div>`;
            ['click', 'mousedown', 'dblclick', 'contextmenu'].forEach(t => bar.addEventListener(t, (e) => e.stopPropagation()));
            modal.appendChild(bar);
            const time = bar.querySelector('#mb-time');
            const label = bar.querySelector('#mb-label');
            barSuggest = attachSuggest(label, bar.querySelector('#mb-suggest'));
            bar.querySelector('#mb-close').addEventListener('click', closeBar);
            bar.querySelector('#mb-add').addEventListener('click', () => submitBar());
            label.addEventListener('label-picked', () => submitBar());
            const commonKeys = async (e) => {
                e.stopPropagation();                         // the player's own keys must not fire while typing
                if (e.key === 'Escape') { e.preventDefault(); barSuggest.hide(); closeBar(); return true; }
                if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                    e.preventDefault();
                    const d = e.key === 'ArrowLeft' ? -1 : 1;
                    if (e.shiftKey) stepSeconds(d); else stepFrames(d);
                    return true;
                }
                if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undoLast(); return true; }
                return false;
            };
            time.addEventListener('keydown', async (e) => {
                if (await commonKeys(e)) return;
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const t = parseTime(time.value);
                    if (t === null) { toast('Time not understood: use 1:23.456, 83.4 or f2500', 'error'); return; }
                    if (/^f/i.test(time.value.trim())) showFrame(Math.floor(t * fpsOrDefault())); else showFrame(frameAt(t));
                    label.focus();
                }
            });
            time.addEventListener('blur', () => syncTime(true));
            label.addEventListener('keydown', async (e) => {
                if (await commonKeys(e)) return;
                const r = await barSuggest.handleKey(e);
                if (r === 'pick' || r === 'created') submitBar();
            });
        }
        bar.style.display = 'block';
        syncTime(true);
        updateBar();
        const vp = video();
        if (vp && !vp.paused) vp.pause();                   // a frame to label holds still
        bar.querySelector('#mb-label').focus();
    }

    function closeBar() {
        if (bar) bar.style.display = 'none';
        const vp = video();
        if (vp && vp.focus) try { el('video-modal').focus(); } catch (_) { /* ok */ }
    }

    const barOpen = () => !!(bar && bar.style.display !== 'none');

    function syncTime(force = false) {
        if (!bar) return;
        const time = bar.querySelector('#mb-time');
        const vp = video();
        if (!vp || (!force && document.activeElement === time)) return;
        time.value = fmtPrecise(state.fps ? frameAt(vp.currentTime) / state.fps : vp.currentTime);
        updateBar();
    }

    function updateBar() {
        if (!bar) return;
        const vp = video();
        const f = bar.querySelector('#mb-frame');
        if (!vp || !f) return;
        const n = frameAt(vp.currentTime || 0);
        f.textContent = state.fps ? `f ${n} @ ${state.fps}` : `f ${n} @ 30?`;
        f.className = 'mb-frame' + (state.fps ? '' : ' warn');
        f.title = state.fps ? `Frame rate from the ${state.fpsSource === 'probe' ? 'file' : 'playback'}` : 'Frame rate unknown: play a second of video to measure it';
        const label = bar.querySelector('#mb-label');
        label.placeholder = state.lastLabel ? `Label… (Enter = “${state.lastLabel}” again)` : 'Label…';
        const flash = bar.querySelector('#mb-flash');
        if (flash && !flash.dataset.keep) flash.textContent = `${state.markers.length} marker${state.markers.length === 1 ? '' : 's'} in this file`;
    }

    async function submitBar() {
        if (!bar) return;
        const vp = video();
        const time = bar.querySelector('#mb-time');
        const label = bar.querySelector('#mb-label');
        let name = label.value.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!name) name = state.lastLabel;
        if (!name) { toast('Pick a label first', 'error'); label.focus(); return; }
        if (!state.labels.some(l => l.name === name)) {
            // typed but not picked: make the Create row the answer instead of saving an unknown label
            label.value = name;
            label.dispatchEvent(new Event('input'));
            label.focus();
            return;
        }
        const typed = parseTime(time.value);
        const at = typed !== null && document.activeElement === time ? typed : (vp ? vp.currentTime : typed);
        const m = await addMarker(at || 0, name);
        if (!m) return;
        label.value = '';
        barSuggest && barSuggest.hide();
        const flash = bar.querySelector('#mb-flash');
        flash.dataset.keep = '1';
        flash.textContent = `✓ ${m.label} @ ${fmtPrecise(m.seconds)}${m.frame != null ? ` (f ${m.frame})` : ''} · ${state.markers.length} in this file`;
        clearTimeout(flash._t);
        flash._t = setTimeout(() => { delete flash.dataset.keep; updateBar(); }, 2500);
        updateBar();
        label.focus();
    }

    async function undoLast() {
        const id = state.undo.pop();
        if (!id) { toast('Nothing to undo', 'info'); return; }
        const m = state.markers.find(x => x.id === id);
        if (await removeMarker(id)) toast(`Removed ${m ? `“${m.label || m.title}” @ ${fmtPrecise(m.seconds)}` : 'marker'}`, 'success');
    }

    // ── editor popover (one marker) ──────────────────────────────────────────
    function closeEditor() {
        const p = el('scene-marker-editor');
        if (p) p.remove();
    }

    function openEditor(id) {
        const m = state.markers.find(x => x.id === id);
        const seek = el('seek-area');
        if (!m || !seek) return;
        ensureStyles();
        loadLabels();
        closeEditor();
        const vp = video();
        const dur = vp && isFinite(vp.duration) ? vp.duration : 0;
        const pct = dur ? Math.min(92, Math.max(8, (m.seconds / dur) * 100)) : 50;

        const p = document.createElement('div');
        p.id = 'scene-marker-editor';
        p.style.cssText = `position:absolute; bottom:28px; left:${pct}%; transform:translateX(-50%); z-index:120; width:280px; background:var(--vwr-surface); color:var(--vwr-text); border:1px solid var(--vwr-line); border-radius:var(--vwr-radius-card); padding:12px; box-shadow:var(--vwr-shadow); font-family:var(--vwr-font-text); font-size:13px; display:flex; flex-direction:column; gap:8px; cursor:default;`;
        const inputCss = 'width:100%; box-sizing:border-box; background:var(--vwr-bg); color:var(--vwr-text); border:1px solid var(--vwr-line); border-radius:var(--vwr-radius-control); padding:6px 8px; font-family:var(--vwr-font-text); font-size:13px; outline:none;';
        const btnCss = 'padding:5px 10px; font-size:12px;';
        p.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; font-weight:600; color:var(--vwr-muted);">
                <span>Marker · ${fmtPrecise(m.seconds)}${m.frame != null ? ` · f ${m.frame}` : ''}</span>
                <span style="font-weight:400; text-transform:none;">${m.source && m.source !== 'vault-explorer' ? 'from ' + esc(m.source) : ''}</span>
            </div>
            <div style="position:relative;"><input id="sme-label" placeholder="Label" style="${inputCss}" autocomplete="off" spellcheck="false" />
                <div class="mb-suggest" id="sme-suggest"></div></div>
            <input id="sme-tags" placeholder="Extra tags, comma-separated" style="${inputCss}" />
            <div style="display:flex; gap:6px; align-items:center;">
                <button id="sme-here" style="${btnCss}" title="Move this marker to the frame on screen">Move here</button>
                <span style="flex:1"></span>
                <button id="sme-delete" style="${btnCss} color:var(--vwr-danger);">Delete</button>
                <button id="sme-save" style="${btnCss} background:var(--ve-act); color:var(--vwr-on-violet); border-color:var(--vwr-violet);">Save</button>
            </div>`;
        ['click', 'mousedown'].forEach(t => p.addEventListener(t, (e) => e.stopPropagation()));
        seek.appendChild(p);

        const label = p.querySelector('#sme-label');
        const tags = p.querySelector('#sme-tags');
        const sug = attachSuggest(label, p.querySelector('#sme-suggest'));
        label.value = m.label || m.title || '';
        tags.value = (m.tags || []).join(', ');
        label.focus();
        label.select();

        const save = async (extra = {}) => {
            const a = api();
            if (!a) return;
            const name = label.value.trim().toLowerCase().replace(/\s+/g, ' ');
            if (name && !state.labels.some(l => l.name === name)) { label.dispatchEvent(new Event('input')); label.focus(); return; }
            const res = await a.edit(state.path, m.id, {
                label: name, title: name,
                tags: tags.value.split(',').map(s => s.trim()).filter(Boolean),
                ...extra,
            });
            if (!res || !res.success) { toast('Marker not saved: ' + ((res && res.error) || 'unknown error'), 'error'); return; }
            setMarkers(res.markers);
            closeEditor();
        };
        p.querySelector('#sme-save').addEventListener('click', () => save());
        p.querySelector('#sme-here').addEventListener('click', () => {
            const t = (video() || {}).currentTime || 0;
            const n = frameAt(t);
            save(state.fps ? { seconds: n / state.fps, frame: n, fps: state.fps } : { seconds: t });
        });
        p.querySelector('#sme-delete').addEventListener('click', async () => {
            if (await removeMarker(m.id)) { closeEditor(); toast('Marker deleted', 'success'); }
        });
        label.addEventListener('keydown', async (e) => {
            e.stopPropagation();
            if (e.key === 'Escape') { e.preventDefault(); closeEditor(); return; }
            const r = await sug.handleKey(e);
            if (r === 'pick' || r === 'created') save();
        });
        tags.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Enter') { e.preventDefault(); save(); }
            else if (e.key === 'Escape') { e.preventDefault(); closeEditor(); }
        });
    }

    // ── wiring ───────────────────────────────────────────────────────────────
    function init() {
        const vp = video();
        if (!vp || vp._sceneMarkersWired) return;
        vp._sceneMarkersWired = true;
        vp.addEventListener('loadedmetadata', () => load(window.currentPlayingItem));
        vp.addEventListener('emptied', () => { if (!vp.getAttribute('src')) clear(); });
        vp.addEventListener('seeked', () => syncTime());
        vp.addEventListener('timeupdate', () => { if (barOpen()) syncTime(); });
        window.addEventListener('resize', render);

        document.addEventListener('keydown', (e) => {
            const modal = el('video-modal');
            if (!modal || modal.style.display !== 'flex') return;
            const tag = e.target && e.target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
            if (e.ctrlKey || e.altKey || e.metaKey) return;
            const k = e.key;
            if (k === 'm' || k === 'M') { e.preventDefault(); e.stopImmediatePropagation(); openBar(); }
            else if (k === '[') { e.preventDefault(); jump(-1); }
            else if (k === ']') { e.preventDefault(); jump(1); }
            else if (k === ',') { e.preventDefault(); stepFrames(-1); }
            else if (k === '.') { e.preventDefault(); stepFrames(1); }
            else if (k === 'Escape' && el('scene-marker-editor')) { e.preventDefault(); e.stopImmediatePropagation(); closeEditor(); }
            else if (k === 'Escape' && barOpen()) { e.preventDefault(); e.stopImmediatePropagation(); closeBar(); }
        }, true);

        document.addEventListener('mousedown', (e) => {
            const p = el('scene-marker-editor');
            if (p && !p.contains(e.target)) closeEditor();
        });
    }

    window.sceneMarkers = {
        init,
        load,
        clear,
        openBar,
        closeBar,
        addMarker,
        /** Adds a marker at the current frame with the last label, or opens the bar to pick one. */
        addAtCurrentTime: () => openBar(),
        jump,
        seekTo,
        stepFrames,
        edit: openEditor,
        parseTime,
        rankLabels,
        /** For the player context menu: what it needs to list them. */
        current: () => state.markers.map(m => ({ id: m.id, seconds: m.seconds, title: m.label || m.title || '', label: `${m.label || m.title || 'marker'} (${fmt(m.seconds)})` })),
        hasFile: () => !!state.path,
        _state: state,
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
