// E2E: in the real app, M adds a scene marker at the playback time, it shows as a tick on the seek bar, the editor
// names it, and the sidecar on disk holds it. Also checks the clip export dialog's text is readable (not the
// light-theme #161320 on a dark surface).
const { _electron: electron } = require('playwright');
const assert = require('assert').strict;
const fs = require('fs');
const os = require('os');
const path = require('path');

async function run() {
    const dir = fs.mkdtempSync(path.join(__dirname, '_markers_e2e_'));
    const clip = path.join(dir, 'marker_clip.mp4');
    fs.copyFileSync(path.resolve(__dirname, 'test_clip.mp4'), clip);
    // labels: a copy of the real vocabulary when there is one, so a created label never lands in G:\TubeLab\vocab
    const labelsDir = path.join(dir, 'vocab');
    fs.mkdirSync(labelsDir);
    const realVocab = require('../src/labels').vocabFile();
    if (realVocab) fs.copyFileSync(realVocab, path.join(labelsDir, path.basename(realVocab)));
    else fs.writeFileSync(path.join(labelsDir, 'vocab-2.json'), JSON.stringify({ labels: [{ name: 'doggy style', count: 9 }, { name: 'blowjob', count: 8 }] }));
    const app = await electron.launch({ cwd: path.resolve(__dirname, '..'), args: ['.'], env: { ...process.env, VAULT_EXPLORER_E2E: '1', VW_LABELS_DIR: labelsDir, VAULT_EXPLORER_E2E_USER_DATA: path.join(dir, 'userdata') } });
    try {
        await app.context().waitForEvent('page');
        await new Promise(r => setTimeout(r, 3000));
        // the first window can be a splash: take the one whose player is up
        let win = null;
        for (let i = 0; i < 40 && !win; i++) {
            for (const w of app.windows()) {
                if (await w.evaluate(() => typeof window.playItem === 'function' && !!window.sceneMarkers).catch(() => false)) { win = w; break; }
            }
            if (!win) await new Promise(r => setTimeout(r, 500));
        }
        assert.ok(win, 'main window with the player');

        const played = await win.evaluate(async (p) => {
            const item = { id: 'mk', name: 'marker_clip.mp4', path: p, type: 'video', folder: 'tests' };
            window.displayedItems = [item];
            const vp = document.getElementById('video-player');
            await window.playItem(0, [item]);
            await new Promise(res => { if (vp.readyState >= 1) res(); else vp.addEventListener('loadedmetadata', res, { once: true }); setTimeout(res, 8000); });
            vp.pause();
            vp.currentTime = Math.min(1.5, vp.duration / 2);
            await new Promise(r => setTimeout(r, 500));
            return { duration: vp.duration, t: vp.currentTime, modal: document.getElementById('video-modal').style.display };
        }, clip);
        assert.equal(played.modal, 'flex', 'player open');
        assert.ok(played.duration > 0, 'video loaded');

        // bulk entry: M opens the bar, type part of a label, Enter takes the suggestion and adds the marker
        await win.keyboard.press('m');
        await win.waitForSelector('#marker-bar #mb-label', { timeout: 5000 });
        await win.type('#mb-label', 'dog');
        await win.waitForSelector('#mb-suggest .mb-sug.hi', { timeout: 3000 });
        assert.match(await win.textContent('#mb-suggest .mb-sug.hi'), /doggy style/);
        await win.press('#mb-label', 'Enter');
        await win.waitForFunction(() => window.sceneMarkers._state.markers.length === 1, null, { timeout: 5000 });

        // two frames forward, empty Enter repeats the last label
        await win.press('#mb-label', 'Alt+ArrowRight');
        await win.press('#mb-label', 'Alt+ArrowRight');
        await new Promise(r => setTimeout(r, 300));
        await win.press('#mb-label', 'Enter');
        await win.waitForFunction(() => window.sceneMarkers._state.markers.length === 2, null, { timeout: 5000 });

        // a label that does not exist: first Enter highlights Create, second creates it and adds the marker
        await win.type('#mb-label', 'e2e test label');
        await win.press('#mb-label', 'Enter');
        assert.match(await win.textContent('#mb-suggest .mb-sug.hi'), /Create label/);
        await win.press('#mb-label', 'Enter');
        await win.waitForFunction(() => window.sceneMarkers._state.markers.length === 3, null, { timeout: 5000 });

        // undo removes the last one
        await win.press('#mb-label', 'Control+z');
        await win.waitForFunction(() => window.sceneMarkers._state.markers.length === 2, null, { timeout: 5000 });

        // typed time goes to that frame
        await win.fill('#mb-time', 'f10');
        await win.press('#mb-time', 'Enter');
        await new Promise(r => setTimeout(r, 400));
        await win.type('#mb-label', 'blowjob');
        await win.press('#mb-label', 'Enter');
        await win.waitForFunction(() => window.sceneMarkers._state.markers.length === 3, null, { timeout: 5000 });

        const ticks = await win.$$eval('.scene-marker-tick', els => els.length);
        assert.equal(ticks, 3, 'three ticks on the seek bar');

        const side = JSON.parse(fs.readFileSync(clip + '.json', 'utf8'));
        const ms = side.markers;
        console.log('markers written:', JSON.stringify(ms.map(m => ({ label: m.label, seconds: m.seconds, frame: m.frame, fps: m.fps }))));
        assert.equal(ms.length, 3, 'three markers in the sidecar');
        const fps = ms[0].fps;
        assert.ok(fps > 0, 'fps recorded');
        const byFrame = [...ms].sort((a, b) => a.frame - b.frame);
        assert.deepEqual(byFrame.map(m => m.label), ['blowjob', 'doggy style', 'doggy style']);
        assert.equal(byFrame[0].frame, 10, 'typed f10 → frame 10');
        assert.equal(byFrame[2].frame - byFrame[1].frame, 2, 'two frames apart');
        assert.equal(Math.floor(byFrame[1].seconds * fps + 1e-6), byFrame[1].frame, 'seconds is the frame start');
        assert.ok(Math.abs(byFrame[1].frame - played.t * fps) <= 1, 'first marker on the paused frame');
        const custom = JSON.parse(fs.readFileSync(path.join(labelsDir, 'custom-labels.json'), 'utf8'));
        assert.deepEqual(custom.labels.map(l => l.name), ['e2e test label'], 'created label stored');

        const reread = await win.evaluate(async (p) => (await window.electronAPI.sceneMarkers.list(p)).markers.length, clip);
        assert.equal(reread, 3);

        // clip export dialog: text colour must differ clearly from the surface
        const colours = await win.evaluate(() => {
            window.showClipExportDialog && window.showClipExportDialog({ startTime: 0, endTime: 1, duration: 1 });
            const d = document.querySelector('#clip-export-dialog > div');
            if (!d) return null;
            const cs = getComputedStyle(d);
            const r = { fg: cs.color, bg: cs.backgroundColor };
            document.getElementById('clip-export-dialog').remove();
            return r;
        });
        console.log('clip export dialog colours:', colours);
        assert.ok(colours, 'clip export dialog opened');
        const lum = (c) => { const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const [hi, lo] = [lum(colours.fg), lum(colours.bg)].sort((a, b) => b - a);
        const ratio = (hi + 0.05) / (lo + 0.05);
        console.log('clip export dialog contrast:', ratio.toFixed(2));
        assert.ok(ratio >= 4.5, `clip export dialog text contrast ${ratio.toFixed(2)} < 4.5`);
        // edit clip modal: the option labels (Trim, Crop…) were dark on the dark card
        const btn = await win.evaluate(() => {
            window.showClipEditingDialog({ startTime: 0, endTime: 1, duration: 1 });
            const b = [...document.querySelectorAll('#clip-editing-dialog button')].find(x => /Rotate/i.test(x.textContent));
            const c = getComputedStyle(b).color;
            document.getElementById('clip-editing-dialog').remove();
            return c;
        });
        const btnLum = lum(btn);
        console.log('edit clip button text:', btn);
        assert.ok(btnLum > 0.5, `edit clip button text too dark: ${btn}`);
        console.log('scene markers E2E: OK');
    } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
run().catch(e => { console.error(e); process.exit(1); });
