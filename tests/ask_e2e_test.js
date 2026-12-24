// E2E: the Ask bar in the app, against a fake gateway: answers in place of the files, the video opens at the moment,
// chips, Escape, French, and a gateway without the newer routes. Its own user-data folder.
const { _electron: electron } = require('playwright');
const assert = require('assert').strict;
const fs = require('fs');
const http = require('http');
const path = require('path');

async function run() {
    const dir = fs.mkdtempSync(path.join(__dirname, '_ask_e2e_'));
    const clip = path.join(dir, 'holiday.mp4');
    fs.copyFileSync(path.resolve(__dirname, 'test_clip.mp4'), clip);
    const asked = [];
    const server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x');
        asked.push(u);
        const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
        if (u.pathname === '/v1/moments/search') return send(200, { hits: u.searchParams.get('source') === 'local'
            ? [{ vw_id: 'A', idx: 0, path: clip, t0: 2, t1: 3, by: { look: 1 }, said: null, source: 'local' }] : [] });
        if (u.pathname === '/v1/transcripts/search') return send(200, { results: [{ video_path: clip, start_ms: 1000, text: '<b>good morning</b>' }] });
        if (u.pathname === '/v1/media/files') return send(200, { items: [] });
        return send(404, {});
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const app = await electron.launch({ cwd: path.resolve(__dirname, '..'), args: ['.'], env: { ...process.env, VAULT_EXPLORER_E2E: '1',
        VAULT_EXPLORER_E2E_USER_DATA: path.join(dir, 'userdata'), RAGGAE_URL: `http://127.0.0.1:${server.address().port}` } });
    try {
        const win = await app.firstWindow();
        await win.waitForFunction(() => document.getElementById('ask-box')?.placeholder && window.vaultLoaded !== undefined, null, { timeout: 20000 });
        const shot = async (name) => { if (process.env.ASK_SHOTS) await win.screenshot({ path: path.join(process.env.ASK_SHOTS, `${name}.png`) }); };

        await win.fill('#ask-box', 'a beach "good morning"');
        await win.press('#ask-box', 'Enter');
        await win.waitForFunction(() => document.querySelectorAll('.ask-hit').length === 2, null, { timeout: 15000 });
        await win.waitForFunction(() => /2/.test(document.querySelector('.ask-status').textContent));
        assert.ok(!(await win.isVisible('#file-grid')), 'the answers take the place of the files');
        assert.equal(await win.locator('.ask-hit-text b').count(), 0, 'subtitle text is text');
        assert.match(await win.textContent('.ask-status'), /Not available right now: Films and series/);
        assert.equal(await win.locator('#ask-section-titles').count(), 0, 'no section for a missing route');
        assert.equal(await win.textContent('.ask-hit-time >> nth=0'), '0:02', 'the time stays when the picture is missing');
        await shot('ask-results');

        // arrows move between the answers; Enter opens the video at the moment
        await win.locator('.ask-hit').first().focus();
        await win.keyboard.press('ArrowDown');
        assert.equal(await win.evaluate(() => document.activeElement.closest('.ask-section').id), 'ask-section-transcripts');
        await win.keyboard.press('Enter');
        await win.waitForFunction(() => { const v = document.getElementById('video-player'); return v.readyState >= 2 && v.currentTime >= 0.99; }, null, { timeout: 10000 });
        assert.equal(await win.evaluate(() => document.getElementById('video-modal').style.display), 'flex');
        assert.equal(await win.evaluate(() => window.currentPlayingItem.openedFrom), 'search');
        await win.evaluate(() => { document.getElementById('video-player').pause(); document.getElementById('video-modal').style.display = 'none'; });

        // a chip is a part of the question: removing it searches again without it
        asked.length = 0;
        await win.click('.ask-chip');
        await win.waitForFunction(() => document.getElementById('ask-box').value === 'a beach' && !document.querySelector('.ask-chip') && document.querySelectorAll('.ask-hit').length === 2);
        assert.ok(asked.some((u) => u.pathname === '/v1/transcripts/search' && u.searchParams.get('q') === 'a beach'));

        // Delete does nothing to files while the answers are open; Escape brings the files back
        await win.locator('.ask-hit').first().focus();
        await win.keyboard.press('Delete');
        assert.ok(fs.existsSync(clip));
        await win.keyboard.press('Escape');
        assert.ok(await win.isVisible('#file-grid'));
        assert.equal(await win.inputValue('#ask-box'), '');

        // going to another sub-tab closes the answers
        await win.fill('#ask-box', 'sounds like waves');
        await win.press('#ask-box', 'Enter');
        await win.waitForSelector('.ask-chip');
        assert.match(await win.textContent('.ask-chip'), /Sounds like/);
        assert.equal(await win.locator('.ask-section').count(), 1, 'only the search asked for');
        await win.click('#subtab-files-favorites');
        assert.ok(await win.isVisible('#favorites-grid') && !(await win.isVisible('#ask-results')));

        await win.evaluate(() => window.setLanguage('fr'));
        assert.match(await win.getAttribute('#ask-box', 'placeholder'), /Demande/);
        console.log('ask bar E2E: OK');
    } finally {
        await app.close();
        server.close();
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }
}
run().catch((e) => { console.error(e); process.exit(1); });
