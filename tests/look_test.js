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
    accent: document.documentElement.dataset.accent,
    act: getComputedStyle(document.documentElement).getPropertyValue('--ve-act').trim(),
    seek: [getComputedStyle(document.getElementById('seek-bg')).backgroundColor, getComputedStyle(document.getElementById('seek-fill')).backgroundColor],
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
        assert.equal(tried.seek[1], 'rgb(234, 0, 19)', 'the played part of the seek bar wears the accent');
        assert.notEqual(tried.seek[0], tried.seek[1]);
        await win.selectOption('#settings-accent', 'sky');
        assert.equal((await state(win)).act, '#27b6f2', 'another accent shows at once');
        await win.evaluate(() => document.getElementById('settings-close').click());
        assert.equal((await state(win)).look, 'redesign', 'a look that was not saved goes back');

        await pick(win, 'vaultnoir');
        await win.selectOption('#settings-accent', 'violet');
        await win.evaluate(() => document.getElementById('settings-btn-save').click());
        await win.waitForFunction(() => window.appSettings.look === 'vaultnoir' && getComputedStyle(document.getElementById('settings-panel')).display === 'none');
        await app.close();

        ({ app, win } = await open(path.join(dir, 'userdata')));
        const next = await state(win);
        assert.equal(next.look, 'vaultnoir', 'the saved look is kept');
        assert.equal(next.address, 'vaultnoir', 'the page gets it before the first paint');
        assert.equal(next.accent, 'violet', 'so is the accent');
        assert.equal(next.act, '#8460c8');

        // a message leaves on a click, and by itself
        await win.evaluate(() => { window.showToast('one', 'success'); window.showToast('two', 'success'); });
        await win.click('.toast');
        await win.waitForFunction(() => document.querySelectorAll('.toast').length === 1, null, { timeout: 1500 });
        await win.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 5000 });
        console.log('look E2E: OK');
    } finally {
        await app.close().catch(() => { });
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
run().catch((e) => { console.error(e); process.exit(1); });
