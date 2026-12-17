// E2E: the card context menu's Delete sends the file to the Recycle Bin when browsing a real folder. The vault
// folder loads as navPath 'root/<Name>', which used to be taken for a virtual folder: Delete asked "remove from
// this folder?" and then did nothing (no virtual folder id).
const { _electron: electron } = require('playwright');
const assert = require('assert').strict;
const fs = require('fs');
const path = require('path');

async function run() {
    const dir = fs.mkdtempSync(path.join(__dirname, '_delete_e2e_'));
    const file = path.join(dir, 'delete_me.mp4');
    fs.copyFileSync(path.resolve(__dirname, 'test_clip.mp4'), file);
    fs.writeFileSync(file + '.json', '{}');
    const app = await electron.launch({ cwd: path.resolve(__dirname, '..'), args: ['.'], env: { ...process.env, VAULT_EXPLORER_E2E: '1', VAULT_EXPLORER_E2E_USER_DATA: path.join(dir, 'userdata') } });
    try {
        await app.context().waitForEvent('page');
        let win = null;
        for (let i = 0; i < 40 && !win; i++) {
            for (const w of app.windows()) {
                if (await w.evaluate(() => typeof window.handleCardContextMenu === 'function').catch(() => false)) { win = w; break; }
            }
            if (!win) await new Promise(r => setTimeout(r, 500));
        }
        assert.ok(win, 'main window');

        // the native menu cannot be clicked from here: answer it with "Delete"
        await app.evaluate(({ ipcMain }) => {
            ipcMain.removeHandler('show-context-menu');
            ipcMain.handle('show-context-menu', async () => 'delete-item');
        });

        const res = await win.evaluate(async ({ file, dir }) => {
            window.currentNavPath = 'root/' + dir.split(/[\\/]/).pop();   // how a real vault folder is loaded
            window.currentFolderId = null;
            window.currentRealPath = dir;
            const item = { name: 'delete_me.mp4', path: file, type: 'video' };
            window.allItems = [item];
            window.displayedItems = [item];
            window.selectedIndices = new Set([0]);
            let asked = null;
            window.showConfirmDialog = async (msg) => { asked = msg; return true; };
            const card = document.createElement('div');
            await window.handleCardContextMenu(card, item, 0);
            return { asked, left: window.allItems.length };
        }, { file, dir });

        console.log('confirm asked:', res.asked);
        assert.match(res.asked, /Recycle Bin|corbeille/, 'asks about the Recycle Bin, not "remove from folder"');
        await new Promise(r => setTimeout(r, 500));
        assert.ok(!fs.existsSync(file), 'file is gone (Recycle Bin)');
        assert.ok(!fs.existsSync(file + '.json'), 'its sidecar went with it');
        assert.equal(res.left, 0, 'removed from the view');
        console.log('context menu delete E2E: OK');
    } finally {
        await app.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
run().catch(e => { console.error(e); process.exit(1); });
