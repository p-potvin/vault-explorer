// ask.js: the Ask bar. A sentence instead of a file name: it finds moments of videos (by sound, look and speech), lines
// of their subtitles, and films or series, then opens the video at that moment. The searches run in the main process
// (src/ask.js), each section on its own; js/ask-parse.js reads the sentence.
(function () {
    const SECTIONS = ['moments', 'transcripts', 'titles'];
    const SECTIONS_OF = { all: SECTIONS, said: ['transcripts', 'moments'], sound: ['moments'], look: ['moments'], titles: ['titles'] };
    let turn = 0;                  // the search on screen; an answer to an older one is dropped
    const t = (key) => (window.translations[window.currentLang] || {})[key] || window.translations.en[key] || key;
    const isOpen = () => document.body.classList.contains('ask-open');

    function node(tag, className, text) {
        const n = document.createElement(tag);
        if (className) n.className = className;
        if (text !== undefined && text !== null) n.textContent = text;
        return n;
    }

    function show() {
        if (!isOpen()) {
            // the files behind the answers are out of sight: nothing there may stay selected (Delete, Ctrl+X)
            if (window.selectedIndices) window.selectedIndices.clear();
            document.querySelectorAll('.file-card.selected').forEach((c) => c.classList.remove('selected'));
            document.querySelectorAll('.file-card .file-checkbox').forEach((c) => { c.checked = false; });
            if (typeof window.updateStatusBar === 'function') window.updateStatusBar();
        }
        document.body.classList.add('ask-open');
        el('ask-results').hidden = false;
        el('main-area').scrollTop = 0;
    }

    /** Back to the files. */
    function close({ clear = true } = {}) {
        turn += 1;
        if (clear) { el('ask-box').value = ''; el('ask-clear-btn').hidden = true; }
        if (!isOpen()) return;
        document.body.classList.remove('ask-open');
        el('ask-results').hidden = true;
        el('ask-results').replaceChildren();
        window.dispatchEvent(new Event('resize'));
    }

    function play(hit) {
        const item = { path: hit.path, name: hit.path.split(/[\\/]/).pop(), type: 'video', openedFrom: 'search' };
        window.playItem(0, [item], hit.at === null ? {} : { startAt: hit.at });
        window.hydratePlaybackFolderContext(item).catch(() => { });      // next / previous: the video's own folder
    }

    /** The files' own thumbnails (path -> picture), read once and only when a moment has no frame to show. */
    function thumbnailsOf(hits) {
        let asked = null;
        return (filePath) => {
            asked = asked || window.electronAPI.scanSpecificFiles([...new Set(hits.map((h) => h.path))])
                .then((files) => new Map(files.map((f) => [f.path.toLowerCase(), f.thumbnail])), () => new Map());
            return asked.then((map) => map.get(filePath.toLowerCase()) || null);
        };
    }

    /** `src`, else what `other()` finds, else an icon. */
    function picture(src, other) {
        const box = node('span', 'ask-hit-picture');
        const icon = document.createRange().createContextualFragment(window.icons.video('', 'width:28px; height:28px;')).firstElementChild;
        const load = (url, instead) => {
            const img = node('img');
            img.loading = 'lazy';
            img.alt = '';
            img.addEventListener('error', () => { img.replaceWith(icon); instead(); }, { once: true });
            img.src = url;
            return img;
        };
        const fallback = () => {
            if (other) other().then((url) => { if (url) icon.replaceWith(load(window.sanitizePath(url), () => { })); });
        };
        if (src) box.append(load(src, fallback)); else { box.append(icon); fallback(); }
        return box;
    }

    function hitButton(hit, thumbnail) {
        const name = hit.path.split(/[\\/]/).pop();
        const when = hit.at === null ? null : window.formatDuration(hit.at) || '0:00';
        const b = node('button', 'ask-hit');
        b.type = 'button';
        b.dataset.path = hit.path;
        if (hit.at !== null) b.dataset.at = String(hit.at);
        b.title = hit.path;
        const box = picture(hit.frame, () => thumbnail(hit.path));
        if (when) box.append(node('span', 'ask-hit-time', when));
        const body = node('span', 'ask-hit-body');
        body.append(node('span', 'ask-hit-name', name.replace(/\.[^.]+$/, '')));
        if (hit.text) body.append(node('span', 'ask-hit-text', hit.text));
        const why = hit.by.map((k) => t(`askBy_${k}`)).join(' · ');
        if (why) body.append(node('span', 'ask-hit-why', why));
        b.setAttribute('aria-label', [when ? `${t('askPlayAt')} ${when}` : t('askPlay'), name, hit.text].filter(Boolean).join(', '));
        b.append(box, body);
        b.addEventListener('click', () => play(hit));
        return b;
    }

    function hitButtons(hits) {
        const thumbnail = thumbnailsOf(hits);
        return hits.map((hit) => hitButton(hit, thumbnail));
    }

    function titleButton(item) {
        const b = node('button', 'ask-hit');
        b.type = 'button';
        b.title = t('askFindFiles');
        const body = node('span', 'ask-hit-body');
        body.append(node('span', 'ask-hit-name', item.year ? `${item.title} (${item.year})` : item.title));
        if (item.subtitle) body.append(node('span', 'ask-hit-text', item.subtitle));
        body.append(node('span', 'ask-hit-why', t(item.kind === 'tv' ? 'askKindTv' : 'askKindMovie')));
        const box = picture(item.image);
        box.classList.add('ask-hit-poster');
        b.append(box, body);
        b.addEventListener('click', async () => {
            const mine = turn;
            const files = await window.electronAPI.askTitleFiles(item.title);
            if (mine !== turn) return;
            if (!files.length) { window.showToast(t('askNoFile').replace('{title}', item.title), 'info'); return; }
            if (files.length === 1) { play(files[0]); return; }
            const section = sectionBox('files', t('askFilesOf').replace('{title}', item.title));
            const old = el('ask-section-files');
            if (old) old.remove();
            el('ask-section-titles').before(section);
            fill(section, hitButtons(files));
            section.querySelector('.ask-hit').focus();
        });
        return b;
    }

    function sectionBox(name, label) {
        const section = node('section', 'ask-section');
        section.id = `ask-section-${name}`;
        const heading = node('h2', 'ask-section-title', label);
        heading.id = `ask-heading-${name}`;
        section.setAttribute('aria-labelledby', heading.id);
        section.append(heading, node('p', 'ask-note', t('askSearching')));
        return section;
    }

    function fill(section, buttons, note) {
        section.querySelector('.ask-note').remove();
        if (buttons.length) {
            const list = node('div', 'ask-hits');
            list.append(...buttons);
            section.append(list);
        } else section.append(node('p', 'ask-note', note));
    }

    function readAs(query) {
        const row = node('div', 'ask-read-as');
        if (!query.chips.length) return row;
        row.append(node('span', 'ask-read-as-label', t('askReadAs')));
        for (const chip of query.chips) {
            const label = chip.kind === 'phrase' ? `“${chip.label}”` : t(`askMode_${chip.kind}`);
            const b = node('button', 'ask-chip', label);
            b.type = 'button';
            b.append(node('span', 'ask-chip-x', '×'));
            b.setAttribute('aria-label', `${t('askDrop')} ${label}`);
            b.title = t('askDrop');
            b.addEventListener('click', () => {
                el('ask-box').value = chip.without;
                el('ask-box').focus();
                if (chip.without) search(); else close();
            });
            row.append(b);
        }
        return row;
    }

    async function search() {
        const query = window.parseAsk(el('ask-box').value);
        el('ask-clear-btn').hidden = !el('ask-box').value;
        if (!query.words && !query.phrases.length) {
            if (!query.chips.length) close({ clear: false });
            return;
        }
        const mine = ++turn;
        show();
        const names = SECTIONS_OF[query.mode];
        const status = node('p', 'ask-status', t('askSearching'));
        status.setAttribute('role', 'status');
        const boxes = new Map(names.map((n) => [n, sectionBox(n, t(`askSection_${n}`))]));
        el('ask-results').replaceChildren(readAs(query), status, ...boxes.values());

        const asked = { mode: query.mode, words: query.words, phrases: query.phrases };
        const answers = await Promise.all(names.map(async (name) => {
            const answer = await window.electronAPI.askSection(name, asked).catch(() => ({ items: [], state: 'unavailable' }));
            if (mine !== turn) return answer;
            const box = boxes.get(name);
            if (answer.state && names.length > 1) box.remove();        // the other sections still answer
            else fill(box, name === 'titles' ? answer.items.map(titleButton) : hitButtons(answer.items), t(answer.state ? `ask_${answer.state}` : 'askNothing'));
            return answer;
        }));
        if (mine !== turn) return;
        const found = answers.reduce((n, a) => n + a.items.length, 0);
        const down = answers.every((a) => a.state);
        const missing = names.filter((_, i) => answers[i].state).map((n) => t(`askSection_${n}`));
        status.textContent = down ? t(`ask_${answers[0].state}`)
            : [t('askFound').replace('{n}', found), missing.length ? t('askMissing').replace('{what}', missing.join(', ')) : ''].filter(Boolean).join(' ');
    }

    function onKey(e) {
        if (!isOpen()) return;
        const modal = el('video-modal');
        if (modal && modal.style.display === 'flex') return;           // the player's keys
        const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
        if (e.key === 'Escape' && (!typing || e.target.id === 'ask-box')) {
            e.preventDefault(); e.stopImmediatePropagation();
            close(); el('ask-box').focus();
            return;
        }
        if (typing) return;
        const key = e.key.toLowerCase();
        if (e.key.startsWith('Arrow')) {
            const hits = [...document.querySelectorAll('#ask-results .ask-hit')];
            if (!hits.length) return;
            e.preventDefault(); e.stopImmediatePropagation();
            const at = hits.indexOf(document.activeElement);
            const here = at < 0 ? null : hits[at].getBoundingClientRect();
            let next = at < 0 ? hits[0] : hits[at + ({ ArrowLeft: -1, ArrowRight: 1 }[e.key] || 0)];
            if (here && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {      // the nearest one in the row above / below
                const down = e.key === 'ArrowDown';
                const rows = hits.map((h) => ({ h, r: h.getBoundingClientRect() }))
                    .filter(({ r }) => (down ? r.top >= here.bottom : r.bottom <= here.top))
                    .sort((a, b) => Math.abs(a.r.top - here.top) - Math.abs(b.r.top - here.top) || Math.abs(a.r.left - here.left) - Math.abs(b.r.left - here.left));
                next = rows.length ? rows[0].h : null;
            }
            if (next) next.focus();
        } else if (['delete', 'f2'].includes(key) || ((e.ctrlKey || e.metaKey) && ['a', 'c', 'x', 'v', 'n'].includes(key))) {
            e.stopImmediatePropagation();                               // file actions: no file is on screen
        }
    }

    window.initAsk = function initAsk() {
        const box = el('ask-box');
        box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); search(); } });
        box.addEventListener('input', () => { el('ask-clear-btn').hidden = !box.value; if (!box.value) close(); });
        el('ask-clear-btn').addEventListener('click', () => { close(); box.focus(); });
        window.addEventListener('keydown', onKey, true);
        // going anywhere else in the app leaves the answers
        el('search-box').addEventListener('input', () => close());
        for (const name of ['switchTab', 'switchFilesSubtab', 'loadDirectory', 'navigateTo']) {
            const original = window[name];
            window[name] = function (...args) { close(); return original.apply(this, args); };
        }
        window.askLanguage();
    };

    window.askLanguage = function askLanguage() {
        const box = el('ask-box');
        if (!box) return;
        box.placeholder = t('askPlaceholder');
        box.setAttribute('aria-label', t('askLabel'));
        el('ask-wrapper').title = t('askHint');
        el('ask-clear-btn').title = t('askClear');
        el('ask-clear-btn').setAttribute('aria-label', t('askClear'));
    };
    window.closeAsk = close;
})();
