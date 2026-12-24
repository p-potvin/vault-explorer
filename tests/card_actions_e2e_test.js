// E2E: collections are offered to videos only (albums and playlists have no view here), and a streamed entry plays when
// its card is opened. Its own user-data folder.
const { _electron: electron } = require('playwright');
const assert = require('assert').strict;
const fs = require('fs');
const path = require('path');

async function run() {
    const dir = fs.mkdtempSync(path.join(__dirname, '_cards_e2e_'));
    const app = await electron.launch({ cwd: path.resolve(__dirname, '..'), args: ['.'],
        env: { ...process.env, VAULT_EXPLORER_E2E: '1', VAULT_EXPLORER_E2E_USER_DATA: path.join(dir, 'userdata') } });
    try {
        const win = await app.firstWindow();
        await win.waitForFunction(() => typeof window.createCardElement === 'function' && window.vf && window.vaultLoaded !== undefined, null, { timeout: 20000 });
        // the menu itself is native: keep what the app is about to show
        await app.evaluate(({ Menu }) => {
            global.menus = [];
            Menu.prototype.popup = function () { global.menus.push(this.items.map((i) => i.label)); };
        });
        const plus = await win.evaluate(() => {
            const has = (type) => Boolean(window.createCardElement({ type, name: `x.${type}`, path: `C:\\x.${type}`, ext: '.x' }, 0).querySelector('.add-to-folder-btn'));
            return Object.fromEntries(['video', 'image', 'audio'].map((t) => [t, has(t)]));
        });
        assert.deepEqual(plus, { video: true, image: false, audio: false });

        for (const type of ['video', 'image']) {
            await win.evaluate((t) => {
                const item = { type: t, name: 'x', path: 'C:\\x', ext: '.x' };
                window.displayedItems = [item];
                window.selectedIndices.clear();
                window.handleCardContextMenu(window.createCardElement(item, 0), item, 0);
            }, type);
            const seen = type === 'video' ? 1 : 2;
            for (let i = 0; i < 50 && await app.evaluate(() => global.menus.length) < seen; i++) await new Promise((r) => setTimeout(r, 100));
        }
        const [video, image] = await app.evaluate(() => global.menus);
        assert.ok(video.includes('Add to Collection'), video.join(' | '));
        assert.ok(!image.some((l) => /Album|Collection|Virtual Folder/.test(l)), image.join(' | '));

        const played = await win.evaluate(() => {
            const calls = [];
            const play = window.playItem;
            window.playItem = (i) => calls.push(i);
            const card = window.createCardElement({ type: 'video', isStreaming: true, name: 's', path: 'http://127.0.0.1:1/s.mp4', ext: '' }, 7);
            card.querySelector('.thumbnail-container').click();
            card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
            window.playItem = play;
            return calls;
        });
        assert.deepEqual(played, [7, 7]);
        console.log('card actions E2E: OK');
    } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }
}
run().catch((e) => { console.error(e); process.exit(1); });
