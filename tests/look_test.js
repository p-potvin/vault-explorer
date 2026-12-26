// E2E: Settings > Look. A look that is tried and not saved goes back, a saved one is there from the first paint of the
// next start, and what lies over a picture stays dark in the light look. Own user-data folder: the real settings are
// never touched.
const { _electron: electron } = require('playwright');
const assert = require('assert').strict;
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

async function open(userData) {
    const app = await electron.launch({ cwd: ROOT, args: ['.'], env: { ...process.env, VAULT_EXPLORER_E2E: '1', VAULT_EXPLORER_E2E_USER_DATA: userData } });
    await app.context().waitForEvent('page').catch(() => { });
    for (let i = 0; i < 60; i++) {
        for (const w of app.windows()) if (await w.evaluate(() => Boolean(window.appSettings && window.applyLook && document.querySelector('#settings-look'))).catch(() => false)) return { app, win: w };
        await new Promise((r) => setTimeout(r, 500));
    }
    await app.close();
    throw new Error('no main window');
}
const state = (win) => win.evaluate(() => ({
    look: document.documentElement.dataset.look,
    page: getComputedStyle(document.body).backgroundColor,
    player: getComputedStyle(document.getElementById('video-modal')).getPropertyValue('--vwr-text').trim(),
    address: new URLSearchParams(location.search).get('look'),
}));
const pick = async (win, look) => {
    await win.evaluate(() => document.getElementById('settings-trigger').click());
    await win.selectOption('#settings-look', look);
};

async function run() {
    // the committed file is what the generator writes from the design system
    const file = path.join(ROOT, 'css', 'look-vaultnoir.css');
    const before = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'gen-look.js')]);
    assert.equal(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), before, 'css/look-vaultnoir.css is out of date: node scripts/gen-look.js');

    const dir = fs.mkdtempSync(path.join(__dirname, '_look_e2e_'));
    let { app, win } = await open(path.join(dir, 'userdata'));
    try {
        assert.equal((await state(win)).look, 'redesign', 'the Redesign is the default');

        await pick(win, 'vaultnoir');
        const tried = await state(win);
        assert.equal(tried.look, 'vaultnoir');
        assert.equal(tried.page, 'rgb(244, 245, 247)');
        assert.equal(tried.player, '#e8eaef', 'the player stays dark');
        await win.evaluate(() => document.getElementById('settings-close').click());
        assert.equal((await state(win)).look, 'redesign', 'a look that was not saved goes back');

        await pick(win, 'vaultnoir');
        await win.evaluate(() => document.getElementById('settings-btn-save').click());
        await win.waitForFunction(() => window.appSettings.look === 'vaultnoir' && getComputedStyle(document.getElementById('settings-panel')).display === 'none');
        await app.close();

        ({ app, win } = await open(path.join(dir, 'userdata')));
        const next = await state(win);
        assert.equal(next.look, 'vaultnoir', 'the saved look is kept');
        assert.equal(next.address, 'vaultnoir', 'the page gets it before the first paint');
        console.log('look E2E: OK');
    } finally {
        await app.close().catch(() => { });
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
run().catch((e) => { console.error(e); process.exit(1); });
