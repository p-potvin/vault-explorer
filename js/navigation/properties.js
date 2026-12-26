// properties.js — showPropertiesDialog, showLanguageModal, showVideoEnhancementDialog

async function showPropertiesDialog(item) {
    const res = await window.electronAPI.getFileProperties(item.path);
    if (!res || !res.success) { window.showToast('Failed to get properties', 'error'); return; }
    const stats = res.properties;

    let modal = document.getElementById('properties-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'properties-modal';
        modal.style.cssText = 'display:none; position:fixed; top:0; left:0; right:0; bottom:0; background:var(--vwr-scrim); z-index:10005; align-items:center; justify-content:center; font-family:var(--vwr-font-text); backdrop-filter:blur(4px);';
        modal.innerHTML = `
            <div style="background:var(--vwr-surface); border:1px solid var(--vwr-line); border-radius:var(--vwr-radius-control); width:420px; padding:24px; box-shadow:var(--vwr-shadow); color:var(--vwr-text);">
                <h3 style="font-family:var(--vwr-font-text); font-size:13px; font-weight:600; color:var(--vwr-violet); margin:0 0 16px 0; border-bottom:1px solid var(--vwr-line); padding-bottom:8px;">File Properties</h3>
                <div id="properties-details" style="font-size:13px; display:flex; flex-direction:column; gap:8px; font-family:var(--vwr-font-text); max-height:70vh; overflow-y:auto; overflow-wrap:anywhere; padding-right:8px;"></div>
                <div style="display:flex; justify-content:flex-end; margin-top:20px;">
                    <button id="close-properties" style="background:var(--vwr-raised); border:1px solid var(--vwr-line); color:var(--vwr-text); padding:6px 12px; border-radius:var(--vwr-radius-control); font-size:12px; font-weight:600; cursor:pointer;">Close</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        document.getElementById('close-properties').addEventListener('click', () => { modal.style.display = 'none'; });
        modal.addEventListener('click', (e) => { if (e.target === modal) modal.style.display = 'none'; });
    }

    const details = document.getElementById('properties-details');
    let rows = `<div><strong>Name:</strong> ${window.escapeHtml(stats.name)}</div>
        <div><strong>Path:</strong> ${window.escapeHtml(stats.path)}</div>
        <div><strong>Size:</strong> ${window.formatBytes(stats.size)}</div>
        <div><strong>Created:</strong> ${window.escapeHtml(String(stats.created))}</div>
        <div><strong>Modified:</strong> ${window.escapeHtml(String(stats.modified))}</div>`;
    if (stats.width && stats.height) rows += `<div><strong>Resolution:</strong> ${stats.width}x${stats.height}</div>`;
    if (stats.duration) rows += `<div><strong>Duration:</strong> ${window.formatDuration(stats.duration)}</div>`;
    if (stats.codec) rows += `<div><strong>Video Codec:</strong> ${window.escapeHtml(stats.codec)}</div>`;
    if (stats.fps) rows += `<div><strong>Frame Rate:</strong> ${stats.fps} FPS</div>`;
    if (stats.audioCodec) rows += `<div><strong>Audio Codec:</strong> ${window.escapeHtml(stats.audioCodec)}</div>`;
    if (stats.channels) rows += `<div><strong>Audio Channels:</strong> ${stats.channels} ch</div>`;
    if (stats.sampleRate) rows += `<div><strong>Sample Rate:</strong> ${stats.sampleRate} Hz</div>`;
    if (stats.bitrate) rows += `<div><strong>Bitrate:</strong> ${window.formatBytes(stats.bitrate)}/s</div>`;

    const rg = stats.raggae;              // vault-raggae's media index (src/ipc/media.ipc.js raggaeByPath)
    if (rg && (rg.vwId || rg.scene || (rg.identities && rg.identities.length))) {
        const esc = window.escapeHtml;
        rows += `<div style="height:1px; background:var(--vwr-line); margin:8px 0;"></div>
            <div style="color:var(--vwr-violet); font-weight:600; margin-bottom:4px;">Media Index (vault-raggae)</div>`;
        if (rg.vwId) rows += `<div><strong>ID:</strong> <span style="font-family:var(--vwr-font-text);">${esc(rg.vwId)}</span></div>`;
        for (const [type, value] of Object.entries(rg.fingerprints || {})) {
            rows += `<div><strong>${esc(type)}:</strong> <span style="font-family:var(--vwr-font-text);">${esc(String(value))}</span></div>`;
        }
        if (rg.scene) {
            if (rg.scene.title) rows += `<div><strong>Scene:</strong> ${esc(rg.scene.title)}</div>`;
            if (rg.scene.studio) rows += `<div><strong>Studio:</strong> ${esc(rg.scene.studio)}</div>`;
            if (rg.scene.date) rows += `<div><strong>Released:</strong> ${esc(rg.scene.date)}</div>`;
            if (rg.scene.performers.length) rows += `<div><strong>Performers:</strong> ${esc(rg.scene.performers.join(', '))}</div>`;
            if (rg.scene.tags.length) rows += `<div><strong>Tags:</strong> <span style="opacity:0.85;">${esc(rg.scene.tags.join(', '))}</span></div>`;
        }
        if (rg.identities && rg.identities.length) {
            rows += `<div><strong>Identities:</strong> ${esc(rg.identities.map(i => i.name + (i.exemplar ? ' ★' : '')).join(', '))}</div>`;
        }
    }

    details.innerHTML = rows;
    details.scrollTop = 0;
    modal.style.display = 'flex';
    showTitleInfo(item, details, rg);
}

// The film or series the file is, from vault-raggae's catalog (src/title-info.js), put on top once it answers.
// `details.dataset.path` names the file on show: a slow answer for a file closed meanwhile is dropped.
async function showTitleInfo(item, details, rg) {
    details.dataset.path = item.path;
    if (!window.electronAPI.getTitleInfo || (rg && rg.scene)) return;
    const t = await window.electronAPI.getTitleInfo(item.path).catch(() => null);
    if (!t || details.dataset.path !== item.path) return;
    const esc = window.escapeHtml;
    const episode = t.season != null ? ` · S${String(t.season).padStart(2, '0')}E${String(t.episode).padStart(2, '0')}` : '';
    const facts = [t.runtime ? `${t.runtime} min` : '', t.rating ? `★ ${t.rating}` : '', t.genres.join(', ')].filter(Boolean);
    const box = document.createElement('div');
    box.id = 'properties-title';
    box.style.cssText = 'display:flex; gap:12px; padding-bottom:12px; margin-bottom:4px; border-bottom:1px solid var(--vwr-line);';
    box.innerHTML = `${t.poster ? `<img src="${esc(t.poster)}" alt="" style="width:92px; height:138px; object-fit:cover; border-radius:var(--vwr-radius-control); flex:none;">` : ''}
        <div style="display:flex; flex-direction:column; gap:6px; min-width:0;">
            <div style="font-size:14px; font-weight:600;">${esc(t.title)}${t.year ? ` (${t.year})` : ''}${episode}</div>
            ${facts.length ? `<div style="opacity:0.8;">${esc(facts.join(' · '))}</div>` : ''}
            ${t.overview ? `<div style="display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden;" title="${esc(t.overview)}">${esc(t.overview)}</div>` : ''}
            ${t.cast.length ? `<div><strong>Cast:</strong> ${esc(t.cast.map(p => (p.character ? `${p.name} (${p.character})` : p.name)).join(', '))}</div>` : ''}
        </div>`;
    const img = box.querySelector('img');
    if (img) img.addEventListener('error', () => img.remove());
    details.prepend(box);
}

window.showLanguageModal = function (title, allowMultiple = true, selectedLanguages = []) {
    return new Promise((resolve) => {
        const backdrop = document.createElement('div');
        backdrop.className = 'vw-dynamic-modal-backdrop';
        backdrop.style = `
            position: fixed;
            top: 0; left: 0; width: 100vw; height: 100vh;
            background: var(--vwr-scrim);
            backdrop-filter: blur(4px);
            z-index: 15000;
            display: flex; align-items: center; justify-content: center;
            font-family: var(--vwr-font-text), system-ui;
        `;

        const modal = document.createElement('div');
        modal.className = 'vw-dialog';
        modal.style = `
            width: 380px;
            padding: 24px;
            border: 1px solid var(--vwr-line);
            box-shadow: var(--vwr-shadow);
            border-radius: var(--vwr-radius-card);
            color: var(--vwr-text);
            background: var(--vwr-surface);
        `;

        const header = document.createElement('h3');
        header.style = `
            margin: 0 0 16px 0;
            font-size: 15px;
            font-weight: 600;
            color: var(--vwr-violet);
            border-bottom: 1px solid var(--vwr-line);
            padding-bottom: 10px;
        `;
        header.innerText = title;
        modal.appendChild(header);

        const desc = document.createElement('p');
        desc.style = 'font-size:13px; opacity:0.8; margin-bottom:16px; line-height:1.4;';
        desc.innerText = allowMultiple
            ? 'Select target subtitle languages to extract and write (.srt):'
            : 'Select the target spoken translation audio synthesis track language:';
        modal.appendChild(desc);

        const listContainer = document.createElement('div');
        listContainer.style = 'display:flex; flex-direction:column; gap:8px; margin-bottom:20px; max-height:260px; overflow-y:auto; padding-right:6px;';

        const languages = [
            { code: 'en', name: 'English (EN)' },
            { code: 'qc', name: 'Québécois (QC)' },
            { code: 'es', name: 'Spanish (ES)' },
            { code: 'de', name: 'German (DE)' },
            { code: 'it', name: 'Italian (IT)' },
            { code: 'pt', name: 'Portuguese (PT)' },
            { code: 'nl', name: 'Dutch (NL)' },
            { code: 'ru', name: 'Russian (RU)' },
            { code: 'zh', name: 'Chinese (ZH)' },
            { code: 'ja', name: 'Japanese (JA)' },
            { code: 'ko', name: 'Korean (KO)' },
            { code: 'ar', name: 'Arabic (AR)' },
            { code: 'hi', name: 'Hindi (HI)' },
            { code: 'bn', name: 'Bengali (BN)' },
            { code: 'tr', name: 'Turkish (TR)' },
            { code: 'pl', name: 'Polish (PL)' },
            { code: 'sv', name: 'Swedish (SV)' },
            { code: 'no', name: 'Norwegian (NO)' },
            { code: 'da', name: 'Danish (DA)' },
            { code: 'fi', name: 'Finnish (FI)' },
            { code: 'cs', name: 'Czech (CS)' },
            { code: 'el', name: 'Greek (EL)' },
            { code: 'he', name: 'Hebrew (HE)' },
            { code: 'id', name: 'Indonesian (ID)' },
            { code: 'vi', name: 'Vietnamese (VI)' },
            { code: 'uk', name: 'Ukrainian (UK)' }
        ];

        const selections = new Set(selectedLanguages);

        languages.forEach(lang => {
            const row = document.createElement('label');
            row.style = `
                display: flex; align-items: center; gap: 10px;
                padding: 10px 12px;
                background: color-mix(in srgb, var(--vwr-raised) 50%, transparent);
                border: 1px solid var(--vwr-line);
                border-radius: var(--vwr-radius-control);
                cursor: pointer;
                font-size: 14px;
                font-weight: 500;
                transition: all 0.2s ease;
            `;

            const input = document.createElement('input');
            input.type = allowMultiple ? 'checkbox' : 'radio';
            input.name = 'lang-select-group';
            input.value = lang.code;
            input.checked = selections.has(lang.code) || (!allowMultiple && selections.size === 0 && lang.code === 'en');
            input.style = `
                accent-color: var(--vwr-violet);
                width: 16px; height: 16px;
            `;

            row.appendChild(input);
            const textSpan = document.createElement('span');
            textSpan.innerText = lang.name;
            row.appendChild(textSpan);

            row.addEventListener('mouseenter', () => { row.style.background = 'var(--vwr-raised)'; });
            row.addEventListener('mouseleave', () => { row.style.background = 'color-mix(in srgb, var(--vwr-raised) 50%, transparent)'; });

            listContainer.appendChild(row);
        });
        modal.appendChild(listContainer);

        const btnRow = document.createElement('div');
        btnRow.style = 'display:flex; justify-content:flex-end; gap:10px;';

        const cancelBtn = document.createElement('button');
        cancelBtn.style = `background: transparent; border: 1px solid var(--vwr-line); padding: 8px 16px; border-radius: var(--vwr-radius-control); font-size: 13px; font-weight: 600; color: var(--vwr-text); cursor: pointer; transition: all 0.2s;`;
        cancelBtn.innerText = 'Cancel';

        const confirmBtn = document.createElement('button');
        confirmBtn.style = `background: var(--ve-act); color: var(--vwr-on-violet); border: none; padding: 8px 16px; border-radius: var(--vwr-radius-control); font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.2s;`;
        confirmBtn.innerText = 'Apply';

        btnRow.appendChild(cancelBtn);
        btnRow.appendChild(confirmBtn);
        modal.appendChild(btnRow);

        backdrop.appendChild(modal);
        document.body.appendChild(backdrop);

        cancelBtn.addEventListener('click', () => { backdrop.remove(); resolve(null); });
        confirmBtn.addEventListener('click', () => {
            const chosen = [];
            modal.querySelectorAll('input').forEach(inp => { if (inp.checked) chosen.push(inp.value); });
            backdrop.remove();
            resolve(chosen);
        });
    });
};

window.showVideoEnhancementDialog = function (item) {
    return new Promise((resolve) => {
        const backdrop = document.createElement('div');
        backdrop.className = 'vw-dynamic-modal-backdrop';
        backdrop.style = `
            position: fixed;
            top: 0; left: 0; width: 100vw; height: 100vh;
            background: var(--vwr-scrim);
            backdrop-filter: blur(4px);
            z-index: 15000;
            display: flex; align-items: center; justify-content: center;
            font-family: var(--vwr-font-text), system-ui;
        `;

        const modal = document.createElement('div');
        modal.className = 'vw-dialog';
        modal.style = `
            width: 440px; padding: 24px; border: 1px solid var(--vwr-line);
            box-shadow: var(--vwr-shadow); border-radius: var(--vwr-radius-card);
            color: var(--vwr-text); background: var(--vwr-surface);
        `;

        const header = document.createElement('h3');
        header.style = `
            margin: 0 0 16px 0; font-size: 15px; font-weight: 600; color: var(--vwr-violet);
            display: flex; align-items: center; gap: 8px;
            border-bottom: 1px solid var(--vwr-line); padding-bottom: 10px;
        `;
        const t = window.translations[window.currentLang === 'fr' ? 'fr' : 'en'] || {};
        const svgIcon = window.icons ? window.icons.magic('', 'color:var(--vwr-violet); margin-right:4px; width:16px; height:16px;') : '';
        const magicIcon = window.icons ? window.icons.magic('', 'width: 14px; height: 14px; margin-left: 6px; display: inline-block; vertical-align: middle;') : '';
        header.innerHTML = `${svgIcon}<span style="vertical-align: middle;">${t.aiVideoCenter || 'AI Video Optimization Center'}</span>${magicIcon}`;
        modal.appendChild(header);

        const desc = document.createElement('p');
        desc.style = 'font-size:13px; opacity:0.8; margin-bottom:16px; line-height:1.4;';
        desc.innerText = t.aiVideoCenterDesc || 'Deploy high-performance ML models for super-resolution, denoising, and temporal reconstruction:';
        modal.appendChild(desc);

        const optionsContainer = document.createElement('div');
        optionsContainer.style = 'display:flex; flex-direction:column; gap:12px; margin-bottom:20px;';

        const options = [
            { id: 'cuda_tile', name: 'CUDA Tiling splits Super-Resolution (x4)', desc: 'Ultimate quality using localized tiles on Nvidia GPUs. Maximizes temporal detail.', badge: 'NVIDIA ONLY' },
            { id: 'realesrgan', name: 'Real-ESRGAN Vulkan (x2)', desc: 'Balanced upscaling using Vulkan APIs. Multi-platform hardware accelerated.', badge: 'BALANCED', checked: true },
            { id: 'denoise', name: 'Original Size Restoration & Denoise', desc: 'No upscale. Removes grain, compression artifacts, and fixes lighting issues.', badge: 'STABILIZE' }
        ];

        options.forEach(opt => {
            const card = document.createElement('label');
            card.style = `display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; background: color-mix(in srgb, var(--vwr-raised) 50%, transparent); border: 1px solid var(--vwr-line); border-radius: var(--vwr-radius-control); cursor: pointer; transition: all 0.2s ease;`;

            const firstRow = document.createElement('div');
            firstRow.style = 'display:flex; align-items:center; justify-content:space-between; width:100%;';

            const leftPart = document.createElement('div');
            leftPart.style = 'display:flex; align-items:center; gap:8px;';

            const radio = document.createElement('input');
            radio.type = 'radio'; radio.name = 'vsr-option-group'; radio.value = opt.id;
            radio.checked = !!opt.checked;
            radio.style = 'accent-color: var(--vwr-violet); width:16px; height:16px;';
            leftPart.appendChild(radio);

            const nameText = document.createElement('span');
            nameText.style = 'font-size:14px; font-weight:600;'; nameText.innerText = opt.name;
            leftPart.appendChild(nameText);
            firstRow.appendChild(leftPart);

            const badge = document.createElement('span');
            badge.style = `font-size: 12px; font-weight: 600; padding: 2px 6px; border-radius: var(--vwr-radius-control); background: var(--vwr-violet-soft); color: var(--vwr-violet); border: 1px solid var(--vwr-violet);`;
            badge.innerText = opt.badge;
            firstRow.appendChild(badge);
            card.appendChild(firstRow);

            const detail = document.createElement('span');
            detail.style = 'font-size:12px; opacity:0.65; margin-left:24px; line-height:1.3;'; detail.innerText = opt.desc;
            card.appendChild(detail);

            card.addEventListener('mouseenter', () => { card.style.background = 'color-mix(in srgb, var(--vwr-raised) 50%, transparent)'; card.style.borderColor = 'var(--vwr-violet)'; });
            card.addEventListener('mouseleave', () => { card.style.background = 'color-mix(in srgb, var(--vwr-raised) 50%, transparent)'; card.style.borderColor = 'var(--vwr-line)'; });

            optionsContainer.appendChild(card);
        });
        modal.appendChild(optionsContainer);

        const btnRow = document.createElement('div');
        btnRow.style = 'display:flex; justify-content:flex-end; gap:10px;';

        const cancelBtn = document.createElement('button');
        cancelBtn.style = `background: transparent; border: 1px solid var(--vwr-line); padding: 8px 16px; border-radius: var(--vwr-radius-control); font-size: 13px; font-weight: 600; color: var(--vwr-text); cursor: pointer; transition: all 0.2s;`;
        cancelBtn.innerText = 'Abort';

        const confirmBtn = document.createElement('button');
        confirmBtn.style = `background: var(--ve-act); color: var(--vwr-on-violet); border: none; padding: 8px 16px; border-radius: var(--vwr-radius-control); font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.2s; display: inline-flex; align-items: center; gap: 6px;`;
        const magicBtnIcon = window.icons ? window.icons.magic('', 'width:12px; height:12px; display:block;') : '';
        confirmBtn.innerHTML = `<span>Execute Enhancement</span>${magicBtnIcon}`;

        btnRow.appendChild(cancelBtn); btnRow.appendChild(confirmBtn);
        modal.appendChild(btnRow);
        backdrop.appendChild(modal);
        document.body.appendChild(backdrop);

        cancelBtn.addEventListener('click', () => { backdrop.remove(); resolve(null); });
        confirmBtn.addEventListener('click', () => {
            let selectedId = 'realesrgan';
            modal.querySelectorAll('input').forEach(inp => { if (inp.checked) selectedId = inp.value; });
            backdrop.remove();
            resolve({ execute: true, method: selectedId });
        });
    });
};

window.showPropertiesDialog = showPropertiesDialog;
