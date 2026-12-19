// Benchmark: open real folders in the real app and time where it waits.
//
//   node scripts/bench-folder-load.js [folder ...] [--json out.json]
//
// A copy of the real settings + scan cache goes into a scratch profile (G:\Temp\ve-bench, deleted afterwards), so
// the numbers include the real cache size but nothing is written to the real profile. Measured:
//   main process  every ipcMain.handle call (count, total, max), event-loop stalls (> 50 ms)
//   renderer      long tasks (> 50 ms) during: cached open, full scan, sort change, each next page, a scroll pass;
//                 how many scrollable boxes show a vertical scrollbar after each step.
const { _electron: electron } = require('playwright');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const folders = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--json');
if (!folders.length) folders.push('F:\\amd\\Models\\July 2026', 'F:\\amd\\Models\\2025', 'F:\\amd\\Models\\F-L');

const realProfile = path.join(process.env.APPDATA, 'vault-explorer');
const scratch = path.join(fs.existsSync('G:\\') ? 'G:\\Temp' : require('os').tmpdir(), 've-bench');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function prepareProfile() {
    fs.rmSync(scratch, { recursive: true, force: true });
    fs.mkdirSync(scratch, { recursive: true });
    for (const f of ['vault-settings.json', 'vault-cache.json']) {
        const src = path.join(realProfile, f);
        if (fs.existsSync(src)) fs.copyFileSync(src, path.join(scratch, f));
    }
    const s = path.join(scratch, 'vault-settings.json');
    if (fs.existsSync(s)) {             // boot into nothing, so the first open we time is ours
        const settings = JSON.parse(fs.readFileSync(s, 'utf8'));
        delete settings.lastPath;
        fs.writeFileSync(s, JSON.stringify(settings));
    }
    const cache = path.join(scratch, 'vault-cache.json');
    return fs.existsSync(cache) ? fs.statSync(cache).size : 0;
}

async function findMainWindow(app) {
    for (let i = 0; i < 120; i++) {
        for (const w of app.windows()) {
            const ok = await w.evaluate(() => typeof window.loadDirectory === 'function' && typeof window.applyFilters === 'function').catch(() => false);
            if (ok) return w;
        }
        await sleep(250);
    }
    throw new Error('main window never exposed loadDirectory');
}

async function instrumentMain(app) {
    return app.evaluate(({ ipcMain }) => {
        const stats = (global.__bench = { ipc: {}, stalls: [] });
        const map = ipcMain._invokeHandlers;
        if (!map || typeof map.forEach !== 'function') return 'no _invokeHandlers';
        for (const [channel, fn] of [...map.entries()]) {
            map.set(channel, async (...a) => {
                const t = performance.now();
                try { return await fn(...a); } finally {
                    const d = performance.now() - t, s = (stats.ipc[channel] = stats.ipc[channel] || { n: 0, total: 0, max: 0 });
                    s.n++; s.total += d; s.max = Math.max(s.max, d);
                }
            });
        }
        let last = performance.now();
        setInterval(() => { const now = performance.now(), lag = now - last - 20; if (lag > 50) stats.stalls.push(Math.round(lag)); last = now; }, 20).unref();
        return `wrapped ${map.size} handlers`;
    });
}

const takeMain = (app) => app.evaluate(() => { const s = global.__bench; const out = JSON.parse(JSON.stringify(s)); s.ipc = {}; s.stalls = []; return out; });

async function instrumentRenderer(win) {
    await win.evaluate(() => {
        window.__bench = { long: [] };
        new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__bench.long.push(Math.round(e.duration)); })
            .observe({ type: 'longtask', buffered: false });
        window.__benchScrollbars = () => {
            const out = [];
            for (const el of document.querySelectorAll('body *')) {
                const cs = getComputedStyle(el);
                if (!/(auto|scroll)/.test(cs.overflowY) || el.scrollHeight <= el.clientHeight + 1) continue;
                if (el.offsetWidth - el.clientWidth <= 0 || !el.offsetParent) continue;   // no visible vertical bar
                out.push(el.id ? '#' + el.id : el.className ? '.' + String(el.className).split(' ')[0] : el.tagName.toLowerCase());
            }
            return out;
        };
    });
}

const takeRenderer = (win) => win.evaluate(() => { const l = window.__bench.long; window.__bench.long = []; return l; });

async function idle(win, quietMs = 600, maxMs = 120000) {
    // wait until the loading overlay is gone and no long task for quietMs
    const t0 = Date.now();
    let lastCount = -1, quietSince = Date.now();
    while (Date.now() - t0 < maxMs) {
        const s = await win.evaluate(() => ({ n: window.__bench.long.length, loading: (document.getElementById('loading') || {}).style?.display === 'flex' }));
        if (s.n !== lastCount || s.loading) { lastCount = s.n; quietSince = Date.now(); }
        if (Date.now() - quietSince >= quietMs) return Date.now() - t0 - quietMs;
        await sleep(50);
    }
    return Date.now() - t0;
}

function summarize(label, ms, long, main, extra = {}) {
    const ipc = Object.entries(main.ipc).sort((a, b) => b[1].total - a[1].total).slice(0, 6)
        .map(([k, v]) => `${k} ×${v.n} ${Math.round(v.total)}ms (max ${Math.round(v.max)})`);
    return {
        step: label, wallMs: Math.round(ms),
        longTasks: long.length, longTotalMs: long.reduce((a, b) => a + b, 0), longMaxMs: long.length ? Math.max(...long) : 0,
        mainStalls: main.stalls.length, mainStallMaxMs: main.stalls.length ? Math.max(...main.stalls) : 0,
        topIpc: ipc, ...extra,
    };
}

(async () => {
    const cacheBytes = prepareProfile();
    console.log(`profile ${scratch} (scan cache ${(cacheBytes / 1e6).toFixed(1)} MB)`);
    const app = await electron.launch({ cwd: path.resolve(__dirname, '..'), args: ['.'], env: { ...process.env, VAULT_EXPLORER_E2E_USER_DATA: scratch } });
    const results = [];
    try {
        console.log(await instrumentMain(app));
        const win = await findMainWindow(app);
        await instrumentRenderer(win);
        await sleep(3000); await takeRenderer(win); await takeMain(app);

        for (const folder of folders) {
            if (!fs.existsSync(folder)) { console.log(`skip (missing): ${folder}`); continue; }
            for (const pass of ['first open', 'reopen (cache warm)']) {
                if (pass !== 'first open') {   // leave, then come back
                    await win.evaluate(() => window.loadDirectory('root', '', false)); await sleep(500); await takeRenderer(win); await takeMain(app);
                }
                const t0 = Date.now();
                const firstPaint = await win.evaluate(async (f) => {
                    const t = performance.now();
                    await window.loadDirectory('root', f, true);      // returns after cached render; scan continues
                    return { cachedRenderMs: Math.round(performance.now() - t), cards: document.querySelectorAll('#file-grid .file-card').length };
                }, folder);
                const wall = await idle(win);
                const items = await win.evaluate(() => (window.allItems || []).length);
                results.push(summarize(`${path.basename(folder)}: ${pass}`, Date.now() - t0 - 600, await takeRenderer(win), await takeMain(app),
                    { items, ...firstPaint, settleMs: wall, scrollbars: await win.evaluate(() => window.__benchScrollbars()) }));
            }

            // sort change (name, then back to date)
            for (const field of ['name', 'mtime']) {
                const t0 = Date.now();
                const sync = await win.evaluate((fld) => {
                    const opt = document.querySelector(`.sort-option[data-field="${fld}"]`);
                    const t = performance.now(); if (opt) opt.click(); return { found: !!opt, syncMs: Math.round(performance.now() - t) };
                }, field);
                await idle(win, 400);
                results.push(summarize(`${path.basename(folder)}: sort ${field}`, Date.now() - t0 - 400, await takeRenderer(win), await takeMain(app),
                    { ...sync, scrollbars: await win.evaluate(() => window.__benchScrollbars()) }));
            }

            // paging: scroll to the bottom until everything is rendered (max 30 pages)
            const pages = [];
            for (let p = 0; p < 30; p++) {
                const r = await win.evaluate(async () => {
                    const main = document.getElementById('main-area');
                    const before = window.currentlyRendered, t = performance.now();
                    main.scrollTop = main.scrollHeight;
                    await new Promise(r => setTimeout(r, 250));
                    return { before, after: window.currentlyRendered, total: window.displayedItems.length, ms: Math.round(performance.now() - t),
                             bars: window.__benchScrollbars() };
                });
                await idle(win, 300);
                pages.push({ ...r, long: await takeRenderer(win) });
                if (r.after >= r.total || r.after === r.before) break;
            }
            const m = await takeMain(app);
            const allLong = pages.flatMap(p => p.long);
            results.push(summarize(`${path.basename(folder)}: paging`, pages.reduce((a, p) => a + p.ms, 0), allLong, m,
                { pages: pages.length, rendered: pages.length ? pages[pages.length - 1].after : 0,
                  perPageLongMax: pages.map(p => (p.long.length ? Math.max(...p.long) : 0)),
                  scrollbarsSeen: [...new Set(pages.flatMap(p => p.bars))] }));
        }
    } finally {
        await app.close().catch(() => {});
        fs.rmSync(scratch, { recursive: true, force: true });
    }
    for (const r of results) console.log(JSON.stringify(r));
    if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });
