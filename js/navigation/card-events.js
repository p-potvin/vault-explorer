// card-events.js — handles card context menu triggers, file copy/cut/paste/delete pipelines, subtitles, VSR upscaling, and the decrypt prompt.

const normCardPath = (p) => (p || '').replace(/\\/g, '/').toLowerCase();

/**
 * Attach a progress overlay to the card for `videoPath`, if it is on screen.
 * Returns null when the card is not rendered (batch runs, filtered views).
 */
function attachEnhancementOverlay(videoPath, initialLabel) {
    const card = Array.from(document.querySelectorAll('.file-card'))
        .find(c => normCardPath(c.dataset.path) === normCardPath(videoPath));
    if (!card) return null;

    let overlay = card.querySelector('.webm-loading-overlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.className = 'webm-loading-overlay';

    const spinner = document.createElement('div');
    spinner.className = 'spinner-small';
    spinner.style.borderTopColor = 'var(--vwr-violet)';

    const percent = document.createElement('div');
    percent.className = 'webm-percent';
    percent.style.cssText = 'margin-top:4px; font-size:12px; color:var(--vwr-danger);';
    percent.textContent = '0%';

    const label = document.createElement('div');
    label.className = 'normalize-lbl';
    label.style.cssText = 'font-size:12px; opacity:0.8; text-align:center; padding:0 4px; margin-top:2px;';
    label.textContent = initialLabel;

    overlay.append(spinner, percent, label);
    const thumb = card.querySelector('.thumbnail-container');
    if (thumb) thumb.appendChild(overlay);
    return overlay;
}

/**
 * Run one enhancement across a set of videos.
 *
 * A single progress listener serves the whole batch and is removed when it
 * finishes — registering one per file (as the four copies of this code used to)
 * leaked a listener on every run.
 *
 * `invoke(item)` performs the IPC call for one item and resolves with the
 * handler's result.
 */
async function runEnhancementBatch(targetItems, { prefix, initialLabel, invoke, successMsg, failMsg, sequential = false }) {
    const overlays = new Map();
    for (const target of targetItems) {
        const overlay = attachEnhancementOverlay(target.path, initialLabel);
        if (overlay) overlays.set(normCardPath(target.path), overlay);
    }

    const onProgress = (data) => {
        const overlay = overlays.get(normCardPath(data && data.videoPath));
        if (!overlay) return;
        const percent = overlay.querySelector('.webm-percent');
        if (percent) percent.textContent = `${data.percent}%`;
        const label = overlay.querySelector('.normalize-lbl');
        if (label) label.textContent = prefix ? `${prefix}: ${data.label || 'Processing...'}` : (data.label || 'Processing...');
    };
    window.electronAPI.onNormalizeProgress(onProgress);

    let succeeded = 0;
    const runOne = async (target) => {
        let res;
        try {
            res = await invoke(target);
        } catch (err) {
            res = { success: false, error: err && err.message };
        }
        const overlay = overlays.get(normCardPath(target.path));
        if (overlay) overlay.remove();

        if (res && (res.success || res.status === 'SUCCESS' || res.status === 'EXISTS')) {
            succeeded++;
            window.showToast(`${target.name}: ${successMsg}`, 'success');
        } else {
            window.showToast(`${target.name}: ${failMsg}: ${(res && res.error) || 'Unknown error'}`, 'error');
        }
    };
    try {
        if (sequential) {
            for (const target of targetItems) {
                await runOne(target);
            }
        } else {
            await Promise.all(targetItems.map(runOne));
        }
    } finally {
        window.electronAPI.offNormalizeProgress();
    }

    // The sidecars changed, so the menu's applied-enhancement checkboxes need
    // a fresh scan of these files (not of the whole folder) to stay truthful.
    await refreshItems(targetItems.map(t => t.path));
    return succeeded;
}

// Helper to update a single video card after AI processing
async function updateSingleVideoCard(videoPath) {
    const normPath = (p) => (p || '').replace(/\\/g, '/').toLowerCase();
    const normalizedPath = normPath(videoPath);

    // Find the card by path
    const card = Array.from(document.querySelectorAll('.file-card'))
        .find(c => normPath(c.dataset.path) === normalizedPath);

    if (card) {
        const index = parseInt(card.dataset.index);
        // Re-scan this specific file to get updated metadata
        try {
            const newItems = await window.electronAPI.scanSpecificFiles([videoPath]);
            if (newItems && newItems.length > 0) {
                const newItem = newItems[0];

                // Update window.allItems
                const existingIndex = window.allItems.findIndex(i => normPath(i.path) === normalizedPath);
                if (existingIndex !== -1) {
                    window.allItems[existingIndex] = newItem;
                } else {
                    window.allItems.push(newItem);
                }

                // Update window.displayedItems
                const displayedIndex = window.displayedItems.findIndex(i => normPath(i.path) === normalizedPath);
                if (displayedIndex !== -1) {
                    window.displayedItems[displayedIndex] = newItem;
                    // Re-render just this card
                    card.replaceWith(window.createCardElement(newItem, displayedIndex));
                } else {
                    // If not in displayed items, trigger a filter refresh
                    window.applyFilters();
                }
            }
        } catch (e) {
            console.error('[AI] Failed to update card:', e);
            // Fallback to full refresh
            refreshDirectoryWithScrollPreservation();
        }
    } else {
        // Card not found, fallback to full refresh
        refreshDirectoryWithScrollPreservation();
    }
}

/**
 * Re-read only the given files and redraw their cards, instead of reloading the whole folder.
 * For actions that change files in place (enhancements, subtitles, translations, reverts):
 * one scanSpecificFiles call for all of them; a file no longer shown only re-runs the filters;
 * the full folder reload is kept for when the scan itself fails.
 */
async function refreshItems(paths) {
    const list = (Array.isArray(paths) ? paths : [paths]).filter(p => typeof p === 'string' && p);
    if (!list.length) return;
    const norm = (p) => (p || '').replace(/\\/g, '/').toLowerCase();
    let scanned;
    try {
        scanned = await window.electronAPI.scanSpecificFiles(list);
    } catch (e) {
        console.error('[refreshItems] scan failed, reloading the folder:', e);
        refreshDirectoryWithScrollPreservation();
        return;
    }
    if (!Array.isArray(scanned)) { refreshDirectoryWithScrollPreservation(); return; }
    let needFilters = false;
    for (const newItem of scanned) {
        if (!newItem || !newItem.path) continue;
        const n = norm(newItem.path);
        const ai = (window.allItems || []).findIndex(i => norm(i.path) === n);
        if (ai !== -1) window.allItems[ai] = newItem;
        if (window._vfItemCache && window._vfItemCache.has(n)) window._vfItemCache.set(n, newItem);
        const di = (window.displayedItems || []).findIndex(i => norm(i.path) === n);
        const card = di !== -1 ? document.querySelector(`.file-card[data-index="${di}"]`) : null;
        if (di !== -1 && card) {
            window.displayedItems[di] = newItem;
            const fresh = window.createCardElement(newItem, di);
            if (card.classList.contains('selected')) {
                fresh.classList.add('selected');
                const cb = fresh.querySelector('.file-checkbox');
                if (cb) cb.checked = true;
            }
            card.replaceWith(fresh);
        } else {
            needFilters = true;
        }
    }
    if (needFilters) window.applyFilters();
}

// Helper to save and restore scroll position during directory refresh
function refreshDirectoryWithScrollPreservation() {
    if (typeof window.saveCurrentFolderScroll === 'function') {
        window.saveCurrentFolderScroll();
    }
    window.loadDirectory(window.currentNavPath, window.currentRealPath, false);
}

async function handleCardContextMenu(card, item, index) {
    if (!window.selectedIndices.has(index)) {
        window.selectedIndices.clear();
        window.selectedIndices.add(index);
        document.querySelectorAll('.file-card').forEach(c => {
            const isSel = window.selectedIndices.has(parseInt(c.dataset.index));
            c.classList.toggle('selected', isSel);
            c.querySelector('.file-checkbox').checked = isSel;
        });
        window.updateStatusBar();
    }

    const selectedItems = [];
    window.selectedIndices.forEach(idx => {
        const si = window.displayedItems[idx];
        if (si) selectedItems.push(si);
    });
    const isMulti = selectedItems.length > 1;

    const hasClip = !!(window._clipboard && window._clipboard.paths.length > 0);
    const isStarred = (typeof window.isFavorite === 'function')
        ? window.isFavorite(item.path)
        : !!(window.appSettings && window.appSettings.favorites && window.appSettings.favorites.some(p => (p || '').replace(/\\/g, '/').toLowerCase() === (item.path || '').replace(/\\/g, '/').toLowerCase()));
    // Project the collections into the {name, parent, type} shape the native menu expects; null: the menu has no entry
    // for them (images and audio go into none)
    const targets = isMulti ? selectedItems : [item];
    const folderMenuList = !targets.some(window.canAddToFolder) ? null : (window.vf ? window.vf.list({ type: 'collection' }) : []).map(f => ({
        id: f.id,
        name: f.name,
        type: f.type,
        parent: f.parentId ? window.buildNavPath(f.parentId) : 'root',
        label: f.parentId
            ? `${window.buildNavPath(f.parentId).replace(/^root\/?/, '')}/${f.name}`
            : f.name,
    }));
    const action = await window.electronAPI.showContextMenu({
        ...item,
        _hasClipboard: hasClip,
        isFavorite: isStarred,
        isMultiSelect: isMulti,
        selectedItems: selectedItems.map(({ path, name, type, enhancedPath, enhancements }) => ({ path, name, type, enhancedPath, enhancements })),
        folders: folderMenuList
    });
    console.log('[ctx-menu] action:', action, 'item:', item.name);

    if (action && action.startsWith('add-to-folder:')) {
        const folderId = action.substring('add-to-folder:'.length);
        const folder = window.vf.get(folderId);
        if (!folder) { window.showToast('Folder not found', 'error'); return; }
        const res = window.vf.addItems(folderId, selectedItems);
        if (res.added > 0) {
            if (typeof window.cacheVirtualFolderItems === 'function') window.cacheVirtualFolderItems(selectedItems);
            window.showToast(`Added ${res.added} item(s) to "${folder.name}"`, 'success');
            const viewing = typeof window.getTargetFolder === 'function' ? window.getTargetFolder() : null;
            if (viewing && viewing.id === folderId) {
                const keepPaths = new Set(selectedItems.map(si => si.path));
                window.applyFilters();
                window.selectedIndices.clear();
                window.displayedItems.forEach((si, idx) => { if (keepPaths.has(si.path)) window.selectedIndices.add(idx); });
                document.querySelectorAll('.file-card').forEach(c => {
                    const isSel = window.selectedIndices.has(parseInt(c.dataset.index));
                    c.classList.toggle('selected', isSel);
                    const cb = c.querySelector('.file-checkbox');
                    if (cb) cb.checked = isSel;
                });
                window.updateStatusBar();
            }
        } else if (res.rejected > 0) {
            const want = folder.type === 'album' ? 'images' : folder.type === 'playlist' ? 'audio files' : 'videos';
            window.showToast(`"${folder.name}" only accepts ${want}`, 'error');
        } else {
            window.showToast('Selected item(s) already in this folder', 'info');
        }
        return;
    }

    if (action === 'toggle-favorite') {
        if (isMulti) {
            selectedItems.forEach(si => {
                if (si && si.path) window.toggleFavorite(si.path, null, true);
            });
            window.showToast('Favorites updated for selection', 'success');
            if (window.currentTab === 'files' && window.currentFilesSubtab === 'favorites' && typeof window.renderFavorites === 'function') {
                window.renderFavorites();
            }
        } else {
            window.toggleFavorite(item.path);
        }
    } else if (action === 'open-photo-editor') {
        if (typeof window.openPhotoEditor === 'function') {
            const allImages = (window.displayedItems || []).filter(i => i.type === 'image');
            window.openPhotoEditor(item, allImages.length ? allImages : [item]);
        }
    } else if (action === 'generate-webm') {
        const targetVideos = isMulti ? selectedItems.filter(s => s.type === 'video') : [item];
        if (targetVideos.length === 0) {
            window.showToast('No videos selected', 'error');
            return;
        }

        targetVideos.forEach(v => {
            const normPath = (p) => (p || '').replace(/\\/g, '/').toLowerCase();
            const cardElement = Array.from(document.querySelectorAll('.file-card'))
                .find(c => normPath(c.dataset.path) === normPath(v.path));
            if (cardElement) {
                let overlay = cardElement.querySelector('.webm-loading-overlay');
                if (!overlay) {
                    overlay = document.createElement('div');
                    overlay.className = 'webm-loading-overlay';
                    overlay.innerHTML = `<div class="spinner-small"></div><div class="webm-percent" style="margin-top:4px; font-size:12px;">Queue...</div>`;
                    const thumbCont = cardElement.querySelector('.thumbnail-container');
                    if (thumbCont) thumbCont.appendChild(overlay);
                }
            }
        });

        if (isMulti) {
            window.showToast(`Queued ${targetVideos.length} previews for background generation`, 'success');
            window.electronAPI.scheduleIdlePreviews(targetVideos, { force: true });
        } else {
            console.log('[ctx-menu:generate-webm] Generating preview for:', item.path);
            window.electronAPI.generateWebm(item.path, window.currentRealPath).then(async res => {
                const normPath = (p) => (p || '').replace(/\\/g, '/').toLowerCase();
                const cardElement = Array.from(document.querySelectorAll('.file-card'))
                    .find(c => normPath(c.dataset.path) === normPath(item.path));
                if (cardElement) {
                    const overlay = cardElement.querySelector('.webm-loading-overlay');
                    if (overlay) overlay.remove();
                }
                if (!res.success) {
                    window.showToast('Preview failed: ' + res.error, 'error');
                } else {
                    await updateSingleVideoCard(item.path);
                }
            });
        }
    } else if (action === 'open-video-studio') {
        if (typeof window.openVideoEnhancerModal === 'function') {
            window.openVideoEnhancerModal(item && item.path);
        }
    } else if (action === 'normalize-audio') {
        const targetItems = isMulti ? selectedItems.filter(s => s.type === 'video') : [item];
        if (targetItems.length === 0) { window.showToast('No videos selected', 'error'); return; }

        window.showToast(`Vocal isolation & normalization started for ${targetItems.length} video(s)...`, 'success');

        const volumeBoost = Number(window.appSettings && window.appSettings.asrVolumeBoost) || 1.5;
        await runEnhancementBatch(targetItems, {
            prefix: '',
            initialLabel: 'Initializing...',
            invoke: (target) => window.electronAPI.enhanceAudio(
                target.path, window.currentRealPath, { volumeBoost }),
            successMsg: 'Audio enhanced successfully!',
            failMsg: 'Audio enhancement failed',
        });
    } else if (action === 'upscale-video') {
        const targetItems = isMulti ? selectedItems.filter(s => s.type === 'video') : [item];
        if (targetItems.length === 0) { window.showToast('No videos selected', 'error'); return; }
        const missingPath = targetItems.find(t => !t || !t.path);
        if (missingPath) {
            console.error('[ctx-menu:upscale] Missing target item path:', missingPath);
            window.showToast('Cannot upscale: missing file path', 'error');
            return;
        }
        console.log('[ctx-menu:upscale] Upscaling paths:', targetItems.map(t => t.path));

        window.showToast(`AI Video Upscaling started in background for ${targetItems.length} video(s)...`, 'success');

        const vsrQuality = (window.appSettings && window.appSettings.vsrQuality) || 'HIGH';
        const vsrScale = (window.appSettings && window.appSettings.vsrScale) || '2';
        const vsrChroma = (window.appSettings && window.appSettings.vsrChroma) || 'yuv420p';
        await runEnhancementBatch(targetItems, {
            prefix: '',
            initialLabel: 'Upscaling...',
            invoke: (target) => window.electronAPI.upscaleVideo({
                path: target.path,
                vaultRoot: window.currentRealPath,
                quality: vsrQuality,
                scale: vsrScale,
                chroma: vsrChroma,
            }),
            successMsg: 'Upscaling complete!',
            failMsg: 'Upscale failed',
        });
    } else if (action === 'revert-enhancements' || action.startsWith('revert-enhancement:')) {
        const targetItems = isMulti ? selectedItems.filter(s => s.type === 'video') : [item];
        if (targetItems.length === 0) { window.showToast('No videos selected', 'error'); return; }

        // 'revert-enhancements' clears everything; 'revert-enhancement:<key>'
        // undoes one action.
        const which = action.startsWith('revert-enhancement:') ? action.split(':')[1] : null;
        const WHAT = {
            audio: { name: 'audio enhancement', warns: 'This deletes the enhanced copy.' },
            video: { name: 'video enhancement', warns: 'This deletes the enhanced copy.' },
            subtitles: { name: 'generated subtitles', warns: 'This deletes the generated .srt files.' },
            translation: { name: 'translated subtitles', warns: 'This deletes the translated .srt files.' },
        };
        const detail = which ? WHAT[which] : null;
        if (which && !detail) { window.showToast(`Unknown enhancement: ${which}`, 'error'); return; }

        const subject = detail ? detail.name : 'all enhancements';
        const warning = detail ? detail.warns : 'This deletes the enhanced copy and every generated subtitle file.';
        const scope = targetItems.length > 1
            ? `the ${targetItems.length} selected video(s)`
            : `"${item.name}"`;

        if (await window.showConfirmDialog(
            `Revert ${subject} for ${scope}? ${warning}`, 'Revert Video Enhancements')) {
            let count = 0;
            for (const targetItem of targetItems) {
                const res = await window.electronAPI.revertEnhancements(targetItem.path, which);
                if (res && res.success) count++;
            }
            window.showToast(`Reverted ${subject} for ${count}/${targetItems.length} video(s)`, 'success');
            await refreshItems(targetItems.map(t => t.path));
        }
    } else if (action === 'generate-subtitles-prompt') {
        const targetItems = isMulti ? selectedItems.filter(s => s.type === 'video') : [item];
        if (targetItems.length === 0) { window.showToast('No videos selected', 'error'); return; }

        let subConfig = null;
        if (typeof window.showAiSubtitlesSubmenu === 'function') {
            subConfig = await window.showAiSubtitlesSubmenu(null, { title: 'Generate Subtitles' });
        } else {
            const sep = typeof window.getSubtitleSeparator === 'function' ? window.getSubtitleSeparator() : 'rnnoise';
            const defFrom = ((window.appSettings && (window.appSettings.translateFrom || (window.appSettings.preferredASRLangs && window.appSettings.preferredASRLangs[0]))) || 'en').slice(0, 2).toLowerCase();
            const defTo = ((window.appSettings && (window.appSettings.translateTo || (window.appSettings.defaultSubLang && window.appSettings.defaultSubLang !== 'original' ? window.appSettings.defaultSubLang : 'fr'))) || 'fr').slice(0, 2).toLowerCase();
            subConfig = { separator: sep, translateTo: defTo, translateFrom: defFrom, translateEngine: 'hf' };
        }
        if (!subConfig) return;

        const transSummary = subConfig.translateTo ? ` → ${subConfig.translateTo.toUpperCase()}` : '';
        const modelLabel = subConfig.model || 'parakeet-tdt';
        window.showToast(`Generating subtitles for ${targetItems.length} video(s) (${modelLabel}, ${subConfig.separator}${transSummary})`, 'success');
        await runEnhancementBatch(targetItems, {
            prefix: 'Subs',
            initialLabel: 'Subs: Init...',
            sequential: true,
            invoke: (target) => window.electronAPI.generateSubtitles(
                target.path, window.currentRealPath, {
                    model: subConfig.model,
                    separator: subConfig.separator,
                    translateTo: subConfig.translateTo,
                    translateFrom: subConfig.translateFrom,
                    translateEngine: subConfig.translateEngine || 'hf',
                }),
            successMsg: 'Subtitles generated successfully!',
            failMsg: 'Subtitles failed',
        });
    } else if (action === 'translate-video-prompt') {
        const targetItems = isMulti ? selectedItems.filter(s => s.type === 'video') : [item];
        if (targetItems.length === 0) { window.showToast('No videos selected', 'error'); return; }

        const defaultTransLangs = (window.appSettings && window.appSettings.preferredTransLang) ? [window.appSettings.preferredTransLang] : [];
        const lang = await window.showLanguageModal('Translate Video Track', false, defaultTransLangs);
        if (lang && lang.length > 0) {
            if (!window.appSettings) window.appSettings = {};
            window.appSettings.preferredTransLang = lang[0];
            window.electronAPI.saveSettings(window.appSettings);

            window.showToast(`Translating subtitles to ${lang[0].toUpperCase()} for ${targetItems.length} video(s)...`, 'success');
            const sourceLanguage = ((window.appSettings && window.appSettings.preferredASRLangs) || ['en'])[0];
            await runEnhancementBatch(targetItems, {
                prefix: 'Trans',
                initialLabel: 'Trans: Init...',
                invoke: (target) => window.electronAPI.translateVideo(
                    target.path, window.currentRealPath, lang[0], { sourceLanguage }),
                successMsg: 'Translation complete!',
                failMsg: 'Translation failed',
            });
        }
    } else if (action === 'enhance-video-prompt') {
        const targetItems = isMulti ? selectedItems.filter(s => s.type === 'video') : [item];
        if (targetItems.length === 0) { window.showToast('No videos selected', 'error'); return; }
        const targetItem = targetItems[0];
        if (!targetItem || !targetItem.path) {
            console.error('[ctx-menu:enhance] Missing target item path:', targetItem);
            window.showToast('Cannot enhance: missing file path', 'error');
            return;
        }

        const config = await window.showVideoEnhancementDialog(targetItem);
        if (config && config.execute) {
            let vsrQuality = (window.appSettings && window.appSettings.vsrQuality) || 'HIGH';
            let vsrScale = (window.appSettings && window.appSettings.vsrScale) || '2';
            if (config.method === 'cuda_tile') {
                vsrQuality = 'ULTRA';
                vsrScale = '4';
            } else if (config.method === 'denoise') {
                vsrQuality = 'LOW';
                vsrScale = '1';
            } else if (config.method === 'realesrgan') {
                vsrQuality = 'HIGH';
                vsrScale = '2';
            }

            const vsrChroma = (window.appSettings && window.appSettings.vsrChroma) || 'yuv420p';
            const vsrBitrate = (window.appSettings && window.appSettings.vsrBitrate) || '12M';

            window.showToast(`AI Video Optimization pipeline started for ${targetItems.length} video(s)...`, 'success');
            await runEnhancementBatch(targetItems, {
                prefix: 'VSR',
                initialLabel: 'VSR: Init...',
                invoke: (target) => window.electronAPI.upscaleVideo({
                    path: target.path,
                    vaultRoot: window.currentRealPath,
                    quality: vsrQuality,
                    scale: vsrScale,
                    chroma: vsrChroma,
                    bitrate: vsrBitrate,
                }),
                successMsg: 'Super-Resolution complete!',
                failMsg: 'Super-Resolution failed',
            });
        }
    } else if (action === 'enhance-image-realesrgan') {
        const targetItems = isMulti ? selectedItems.filter(s => s.type === 'image') : [item];
        if (targetItems.length === 0) { window.showToast('No images selected', 'error'); return; }
        window.showToast(`Enhancing ${targetItems.length} image(s) with Real-ESRGAN...`, 'info');
        let count = 0;
        for (const target of targetItems) {
            try {
                const res = await window.electronAPI.enhanceImageRealESRGAN(target.path);
                if (res && res.success) count++;
            } catch (e) {
                console.error('[enhance-image] error:', e);
            }
        }
        if (count > 0) {
            window.showToast(`Enhanced ${count}/${targetItems.length} image(s)`, 'success');
            await refreshItems(targetItems.map(t => t.path));
        } else {
            window.showToast('Image enhancement failed', 'error');
        }
    } else if (action === 'decrypt-prompt') {
        window.triggerCryptoPrompt(action);
    } else if (action === 'open-folder') {
        window.navigateTo(item.id, window.currentRealPath);
    } else if (action === 'paste-into-folder') {
        if (!window._clipboard || window._clipboard.paths.length === 0) { window.showToast('Nothing to paste', 'error'); return; }
        if (!item.id) { window.showToast('Virtual folder not found', 'error'); return; }
        const res = window.vf.addItems(item.id, window._clipboard.paths);
        if (res.added) window.showToast(`Pasted ${res.added} file(s) into "${item.name}"`, 'success');
        else if (res.rejected) {
            const want = item.folderType === 'album' ? 'images' : item.folderType === 'playlist' ? 'audio files' : 'videos';
            window.showToast(`"${item.name}" only accepts ${want}`, 'error');
        } else window.showToast('Already in this folder', 'info');
        if (window._clipboard.mode === 'cut') window._clipboard = { paths: [], mode: 'copy' };
        window.applyFilters();
    } else if (action === 'remove-folder') {
        if (await window.showConfirmDialog(`Remove folder "${item.name}"?`, 'Confirm Folder Removal')) {
            const n = window.vf.remove(item.id);
            window.showToast(n > 1 ? `Removed folder and ${n - 1} sub-folder(s)` : 'Folder removed', 'success');
            window.applyFilters();
        }
    } else if (action === 'delete-item') {
        const targetItems = isMulti ? selectedItems : [item];
        if (targetItems.length === 0) { window.showToast('No items selected', 'error'); return; }

        const isVirtual = !!window.currentFolderId; // a real folder loads as 'root/<Name>': only a virtual folder id means "remove from folder"
        const confirmTitle = isVirtual
            ? (window.currentLang === 'fr' ? 'Confirmer le retrait' : 'Confirm Removal')
            : (window.currentLang === 'fr' ? 'Confirmer la suppression' : 'Confirm Deletion');
        const confirmMsg = isVirtual
            ? (targetItems.length > 1
                ? (window.currentLang === 'fr' ? `Retirer les ${targetItems.length} éléments sélectionnés de ce dossier ?` : `Remove the ${targetItems.length} selected item(s) from this folder?`)
                : (window.currentLang === 'fr' ? `Retirer "${item.name}" de ce dossier ?` : `Remove "${item.name}" from this folder?`))
            : (targetItems.length > 1
                ? (window.currentLang === 'fr' ? `Envoyer les ${targetItems.length} éléments sélectionnés à la corbeille (avec leurs fichiers liés) ?` : `Move the ${targetItems.length} selected item(s) to the Recycle Bin, with their sidecars and previews?`)
                : (window.currentLang === 'fr' ? `Envoyer « ${item.name} » à la corbeille ?` : `Move "${item.name}" to the Recycle Bin?`));

        if (await window.showConfirmDialog(confirmMsg, confirmTitle)) {
            if (isVirtual) {
                const fid = window.currentFolderId;
                if (fid) {
                    const removed = window.vf.removeItems(fid, targetItems.map(i => i.path).filter(Boolean));
                    window.showToast(removed > 1
                        ? (window.currentLang === 'fr' ? `${removed} éléments retirés` : `${removed} items removed`)
                        : (window.currentLang === 'fr' ? `Retiré: ${item.name}` : `Removed: ${item.name}`), 'success');
                    window.applyFilters();
                }
            } else {
                let deletedCount = 0, firstError = null;
                for (const targetItem of targetItems) {
                    if (!targetItem.path || targetItem.type === 'fakeFolder' || targetItem.isStream) continue;
                    const res = await window.electronAPI.deleteItem(targetItem.path);
                    if (res.success) {
                        deletedCount++;
                        window.allItems = window.allItems.filter(i => i.path !== targetItem.path);
                    } else if (!firstError) {
                        firstError = res.error;
                        console.warn('[delete] failed:', targetItem.path, res.error);
                    }
                }
                if (deletedCount > 0) {
                    window.clipLocalItems = null; window.favoriteLocalItems = null; // list tabs re-scan
                    window.showToast(targetItems.length > 1 ? `Deleted ${deletedCount} item(s)` : `Deleted: ${item.name}`, 'success');
                    if (typeof window.invalidateRootCache === 'function') {
                        window.invalidateRootCache();
                    }
                    window.applyFilters();
                } else {
                    window.showToast('Delete failed' + (firstError ? ': ' + firstError : ''), 'error');
                }
            }
        }
    } else if (action === 'rename') {
        const inp = card.querySelector('.rename-input');
        const fn = card.querySelector('.filename');
        if (inp && fn) {
            inp.style.display = 'block'; fn.style.display = 'none';
            inp.focus(); inp.select();
        }
    } else if (action === 'copy') {
        window._clipboard = { paths: [], mode: 'copy' };
        window.selectedIndices.forEach(idx => {
            const si = window.displayedItems[idx];
            if (si && si.path) window._clipboard.paths.push(si.path);
        });
        window.showToast(`Copied ${window._clipboard.paths.length} item(s)`, 'success');
    } else if (action === 'cut') {
        window._clipboard = { paths: [], mode: 'cut' };
        window.selectedIndices.forEach(idx => {
            const si = window.displayedItems[idx];
            if (si && si.path) window._clipboard.paths.push(si.path);
        });
        window.showToast(`Cut ${window._clipboard.paths.length} item(s)`, 'success');
    } else if (action === 'paste') {
        if (!window._clipboard || window._clipboard.paths.length === 0) {
            window.showToast('Nothing to paste', 'error');
        } else {
            const res = await window.electronAPI.pasteFiles({ paths: window._clipboard.paths, mode: window._clipboard.mode, destination: window.currentRealPath });
            if (res.success) {
                window.showToast(`Pasted ${res.count} file(s)`, 'success');
                if (window.currentFolderId && Array.isArray(res.pastedPaths)) {
                    window.vf.addItems(window.currentFolderId, res.pastedPaths);
                }
                if (window._clipboard.mode === 'cut') window._clipboard = { paths: [], mode: 'copy' };
                if (window.currentFolderId) window.navigateTo(window.currentFolderId, window.currentRealPath);
                else window.loadDirectory(window.currentNavPath, window.currentRealPath, false);
            } else {
                window.showToast('Paste failed: ' + res.error, 'error');
            }
        }
    } else if (action === 'zip-selection') {
        const zipPaths = [];
        window.selectedIndices.forEach(idx => {
            const si = window.displayedItems[idx];
            if (si && si.path) zipPaths.push(si.path);
        });
        if (zipPaths.length === 0) { window.showToast('No files selected for zip', 'error'); return; }
        window.showToast('Preparing zip of ' + zipPaths.length + ' file(s)...', 'success');
        const res = await window.electronAPI.zipSelection({ paths: zipPaths });
        if (res.success) {
            window.showToast('Zip created successfully: ' + res.path.split(/[\\/]/).pop(), 'success');
            window.loadDirectory(window.currentNavPath, window.currentRealPath, true);
        } else if (!res.canceled) {
            window.showToast('Zip failed: ' + res.error, 'error');
        }
    } else if (action === 'properties') {
        window.showPropertiesDialog(item);
    } else if (action === 'opened') {
        window.showToast('Opening in default app...', 'success');
    } else if (action === 'open-error') {
        window.showToast('Failed to open — check default app config', 'error');
    } else if (action === 'show') {
        window.showToast('Opened in Windows Explorer', 'success');
    } else if (action === 'copied') {
        window.showToast('Path copied to clipboard', 'success');
    }
}

// Decrypt only: encrypting was removed on Sat 12 Dec 2026 (weak, no integrity check; see src/crypto.js).
async function triggerCryptoPrompt(action) {
    if (action !== 'decrypt-prompt') return;
    const pathsToProcess = [];
    window.selectedIndices.forEach(idx => {
        const si = window.displayedItems[idx];
        if (si && si.path && si.type !== 'fakeFolder') pathsToProcess.push(si.path);
    });

    if (pathsToProcess.length === 0) {
        window.showToast('No valid files selected', 'error');
        return;
    }

    const dialogEl = el('crypto-dialog');
    const passwordInput = el('crypto-password');
    const labelEl = el('crypto-dialog-label');

    labelEl.innerText = `Decrypt ${pathsToProcess.length} file(s):`;
    passwordInput.value = '';
    dialogEl.style.display = 'block';
    passwordInput.focus();

    const onCancel = () => {
        dialogEl.style.display = 'none';
        cleanup();
    };

    const onConfirm = async () => {
        const password = passwordInput.value;
        if (!password) {
            window.showToast('Password cannot be empty', 'error');
            return;
        }
        dialogEl.style.display = 'none';
        cleanup();

        el('loading-text').innerText = 'Decrypting files...';
        el('loading').style.display = 'flex';

        const res = await window.electronAPI.decryptFiles({ paths: pathsToProcess, password });
        el('loading').style.display = 'none';
        el('loading-text').innerText = window.translations[window.currentLang].scanning;
        if (res.success) {
            window.showToast('Files decrypted. The .enc copies were kept.', 'success');
        } else if (res.error) {
            window.showToast('Decryption failed: ' + res.error, 'error');
        } else {
            window.showToast(`Decrypted ${res.count || 0}/${pathsToProcess.length} files. A wrong password, or a file already at the same name, skips a file.`, 'error');
        }
        window.loadDirectory(window.currentNavPath, window.currentRealPath, true);
    };

    const onKeydown = (e) => {
        if (e.key === 'Enter') onConfirm();
        else if (e.key === 'Escape') onCancel();
    };

    const cleanup = () => {
        el('btn-cancel-crypto').removeEventListener('click', onCancel);
        el('btn-confirm-crypto').removeEventListener('click', onConfirm);
        passwordInput.removeEventListener('keydown', onKeydown);
    };

    el('btn-cancel-crypto').addEventListener('click', onCancel);
    el('btn-confirm-crypto').addEventListener('click', onConfirm);
    passwordInput.addEventListener('keydown', onKeydown);
}

// Bind to globals
window.handleCardContextMenu = handleCardContextMenu;
window.refreshItems = refreshItems;
window.triggerCryptoPrompt = triggerCryptoPrompt;
