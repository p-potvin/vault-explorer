// Regression (THOUGHTS 14-Dec): the clip export dialog defaults to MP4 at source quality, remembers the last
// format/quality, saves into the clips folder from Settings, and is readable on the dark shell; adding to a
// virtual folder from the context menu caches the items like the + button does (no re-scan when opened).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function sandbox() {
    const store = new Map();
    const win = {
        appSettings: {},
        localStorage: {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v)),
        },
    };
    win.window = win;
    win.document = { getElementById: () => null, querySelectorAll: () => [], addEventListener() {} };
    win.console = { log() {}, warn() {}, error() {} };
    return vm.createContext(win);
}

// --- clip export choices -------------------------------------------------------------------------------
{
    const ctx = sandbox();
    vm.runInContext(read('js/player/clip.js'), ctx, { filename: 'clip.js' });
    const w = ctx.window;

    assert.deepStrictEqual({ ...w.getLastClipExportChoice() }, { format: 'mp4', quality: 'original' },
        'first export: MP4 at source quality');
    w.rememberClipExportChoice({ format: 'webm' });
    w.rememberClipExportChoice({ quality: '720p' });
    assert.deepStrictEqual({ ...w.getLastClipExportChoice() }, { format: 'webm', quality: '720p' },
        'the last format and quality are remembered');
    w.localStorage.setItem('vault-explorer.clipExport', '{"format":"exe","quality":"8k"}');
    assert.deepStrictEqual({ ...w.getLastClipExportChoice() }, { format: 'mp4', quality: 'original' },
        'an unknown stored value falls back to the defaults');

    assert.strictEqual(w.getClipsFolder(), 'D:\\VaultExplorer-Clips', 'default clips folder');
    w.appSettings.clipsFolder = 'E:\\Clips';
    assert.strictEqual(w.getClipsFolder(), 'E:\\Clips', 'the Settings folder wins');

    const src = read('js/player/clip.js');
    assert.ok(!src.includes('background: var(--vault-warm-bg'),
        'clip dialogs no longer paint a fixed light background under the theme text colour');
    assert.ok(/outputDir: getClipsFolder\(\)/.test(src), 'the export asks main to save into the clips folder');
    assert.ok(/outputDir: wantedDir/.test(read('main.js')), 'main accepts the clips folder');
}

// --- virtual folder add caches the items -----------------------------------------------------------------
{
    const ctx = sandbox();
    vm.runInContext(read('js/navigation/directory.js'), ctx, { filename: 'directory.js' });
    const w = ctx.window;
    const item = { path: 'F:\\Videos\\A.mp4', name: 'A.mp4', type: 'video' };
    w.cacheVirtualFolderItems([item]);
    assert.strictEqual(w._vfItemCache.get('f:/videos/a.mp4'), item, 'the added item is cached by its normalised path');

    const menu = read('js/navigation/card-events.js');
    const at = menu.indexOf("action.startsWith('add-to-folder:')");
    assert.ok(at > 0 && menu.slice(at, at + 800).includes('cacheVirtualFolderItems(selectedItems)'),
        'the context-menu add caches its items, like the + button');
}

// --- per-file actions refresh their own cards, not the folder --------------------------------------------
{
    const player = read('js/player/player.js');
    assert.ok(!player.includes('refreshDirectoryWithScrollPreservation()'), 'player actions no longer reload the folder');
    assert.ok(/action === 'rename'/.test(player), 'the player menu has Rename');
    assert.ok(/label: 'Rename…', click: \(\) => once\('rename'\)/.test(read('src/ipc/system.ipc.js')),
        'the native player menu offers Rename');
}

console.log('clip export choices, clips folder, virtual folder cache, targeted refresh: OK');
