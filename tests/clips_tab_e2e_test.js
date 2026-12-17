// E2E: the Clips sub-tab lists the clips folder's videos plus clips exported elsewhere (settings.savedClips), like
// Favorites does for starred files. Runs on its own user-data folder: the real settings are never touched.
const { _electron: electron } = require('playwright');
const assert = require('assert').strict;
const fs = require('fs');
const path = require('path');

async function run() {
    const dir = fs.mkdtempSync(path.join(__dirname, '_clips_e2e_'));
    const clipsFolder = path.join(dir, 'clips');
    const elsewhere = path.join(dir, 'elsewhere');
    fs.mkdirSync(clipsFolder); fs.mkdirSync(elsewhere);
    const src = path.resolve(__dirname, 'test_clip.mp4');
    fs.copyFileSync(src, path.join(clipsFolder, 'in_folder_clip.mp4'));
    const outside = path.join(elsewhere, 'exported_elsewhere.mp4');
    fs.copyFileSync(src, outside);
    const app = await electron.launch({ cwd: path.resolve(__dirname, '..'), args: ['.'],
        env: { ...process.env, VAULT_EXPLORER_E2E: '1', VAULT_EXPLORER_E2E_USER_DATA: path.join(dir, 'userdata') } });
    try {
        await app.context().waitForEvent('page');
        let win = null;
        for (let i = 0; i < 40 && !win; i++) {
            for (const w of app.windows()) if (await w.evaluate(() => typeof window.renderClips === 'function').catch(() => false)) { win = w; break; }
            if (!win) await new Promise(r => setTimeout(r, 500));
        }
        assert.ok(win, 'main window');
        assert.ok(await win.isVisible('#subtab-files-clips'), 'Clips pill next to Favorites');

        await win.evaluate(({ clipsFolder, outside }) => {
            window.appSettings.clipsFolder = clipsFolder;
            window.appSettings.savedClips = [];
            window.switchTab && window.switchTab('files');
            window.rememberSavedClip(outside);                   // what a finished export does
        }, { clipsFolder, outside });
        await win.click('#subtab-files-clips');
        await win.waitForFunction(() => document.querySelectorAll('#favorites-grid .file-card').length === 2, null, { timeout: 15000 });
        const names = await win.$$eval('#favorites-grid .file-card', els => els.map(e => e.dataset.path.split(/[\\/]/).pop()).sort());
        console.log('clips tab:', names);
        assert.deepEqual(names, ['exported_elsewhere.mp4', 'in_folder_clip.mp4']);
        assert.ok(await win.isVisible('#favorites-grid') && !(await win.isVisible('#file-grid')), 'list grid shown');

        // Favorites and back: each tab keeps its own list
        await win.click('#subtab-files-favorites');
        await win.waitForFunction(() => !document.querySelector('#favorites-grid .file-card[data-path*="in_folder_clip"]'), null, { timeout: 10000 });
        await win.click('#subtab-files-clips');
        await win.waitForFunction(() => document.querySelectorAll('#favorites-grid .file-card').length === 2, null, { timeout: 10000 });

        // a clip that is gone drops out of the list
        fs.unlinkSync(outside);
        await win.evaluate(() => { window.clipLocalItems = null; return window.renderClips(); });
        await win.waitForFunction(() => document.querySelectorAll('#favorites-grid .file-card').length === 1, null, { timeout: 10000 });
        const saved = await win.evaluate(() => window.appSettings.savedClips.length);
        assert.equal(saved, 0, 'missing clip pruned from savedClips');
        console.log('clips tab E2E: OK');
    } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
run().catch(e => { console.error(e); process.exit(1); });
