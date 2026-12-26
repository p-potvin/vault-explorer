// favorites.js — renders the local Explorer favorites collection and manages favorites state.

const _normFavPath = (p) => (p || '').replace(/\\/g, '/').toLowerCase();

window.isFavorite = function isFavorite(filePath) {
    if (!filePath || !window.appSettings || !Array.isArray(window.appSettings.favorites)) return false;
    const targetPath = _normFavPath(filePath);
    return window.appSettings.favorites.some(p => _normFavPath(p) === targetPath);
};

// Sub-tabs that show a list of paths in the shared list grid (#favorites-grid): Favorites (starred files) and
// Clips (exported clips: the clips folder plus every clip exported to another folder, settings.savedClips).
const LIST_SUBTABS = new Set(['favorites', 'clips']);
window.isListSubtab = (subtab = window.currentFilesSubtab) => LIST_SUBTABS.has(subtab);

window.renderFavorites = function renderFavorites(useCache = false) {
    if (window.currentFilesSubtab === 'clips') return window.renderClips(useCache);
    return renderFavoritesList(useCache);
};

/** Every exported clip: the clips folder's videos plus settings.savedClips (pruned of files that are gone). */
async function loadClipItems() {
    const settings = window.appSettings || {};
    const folder = typeof window.getClipsFolder === 'function' ? window.getClipsFolder() : null;
    let fromFolder = [];
    if (folder) {
        try { fromFolder = await window.electronAPI.scanDirectory(folder) || []; } catch (_) { fromFolder = []; }
    }
    let saved = Array.isArray(settings.savedClips) ? settings.savedClips.filter(p => typeof p === 'string' && p.trim()) : [];
    if (saved.length && window.electronAPI && typeof window.electronAPI.filterExistingPaths === 'function') {
        try {
            const present = new Set(await window.electronAPI.filterExistingPaths(saved));
            if (present.size !== saved.length) {
                saved = saved.filter(p => present.has(p));
                settings.savedClips = saved;
                if (typeof window.electronAPI.saveSettings === 'function') window.electronAPI.saveSettings(settings);
            }
        } catch (_) { /* keep the list as it is; scanSpecificFiles skips missing files */ }
    }
    const seen = new Set(fromFolder.map(i => _normFavPath(i.path)));
    const extra = saved.filter(p => !seen.has(_normFavPath(p)));
    let fromList = [];
    if (extra.length) {
        try { fromList = await window.electronAPI.scanSpecificFiles(extra) || []; } catch (_) { fromList = []; }
    }
    return fromFolder.concat(fromList).filter(i => i && i.type === 'video');
}

/** Remembers an exported clip for the Clips tab (called by the clip export). */
window.rememberSavedClip = function rememberSavedClip(filePath) {
    if (!filePath) return;
    const s = window.appSettings = window.appSettings || {};
    s.savedClips = Array.isArray(s.savedClips) ? s.savedClips : [];
    if (!s.savedClips.some(p => _normFavPath(p) === _normFavPath(filePath))) s.savedClips.unshift(filePath);
    if (window.electronAPI && typeof window.electronAPI.saveSettings === 'function') window.electronAPI.saveSettings(s);
    window.clipLocalItems = null;
    if (window.currentTab === 'files' && window.currentFilesSubtab === 'clips') window.renderClips();
};

window.renderClips = async function renderClips(useCache = false) {
    let items = window.clipLocalItems;
    if (!useCache || !Array.isArray(items)) {
        items = await loadClipItems();
        window.clipLocalItems = items;
    }
    return renderPathList('clips', items);
};

async function renderFavoritesList(useCache = false) {
    const grid = el('favorites-grid');
    if (!grid) return;
    const settings = window.appSettings || {};
    let favorites = Array.isArray(settings.favorites)
        ? settings.favorites.filter(pathValue => typeof pathValue === 'string' && pathValue.trim() && !pathValue.startsWith('virtual://'))
        : [];
    settings.favorites = favorites;

    if (favorites.length && (!useCache || !Array.isArray(window.favoriteLocalItems))) {
        const requested = favorites.slice();
        const present = new Set(await window.electronAPI.filterExistingPaths(requested));
        const gone = new Set(requested.filter(p => !present.has(p)).map(_normFavPath));
        if (gone.size) {
            favorites = (settings.favorites || []).filter(p => !gone.has(_normFavPath(p)));
            settings.favorites = (settings.favorites || []).filter(p => !gone.has(_normFavPath(p)));
            await window.electronAPI.saveSettings(settings);
        }
    }

    if (!favorites.length) {
        if (window.currentTab && window.currentTab !== 'files') return;
        if (window.currentFilesSubtab !== 'favorites') return;
        const renderToken = typeof window.beginFolderRender === 'function' ? window.beginFolderRender() : 0;
        const t = window.translations[window.currentLang] || {};
        grid.innerHTML = `<div class="empty-state"><h3>${t.noFavoritesYet || 'No Favorites Yet'}</h3><p>${t.noFavoritesYetDesc || 'Click the star icon on any local file to save it here.'}</p></div>`;
        window.displayedItems = [];
        if (typeof window.updateStatusBar === 'function') window.updateStatusBar();
        if (typeof window.finishFolderScrollRestore === 'function') {
            window.finishFolderScrollRestore('subtab:favorites', renderToken, { resetToTop: true, hasItems: false });
        }
        return;
    }

    let scanned = window.favoriteLocalItems;
    if (!useCache || !Array.isArray(scanned)) {
        try {
            scanned = await window.electronAPI.scanSpecificFiles(favorites) || [];
        } catch (error) {
            console.error('[favorites] scan failed:', error.message);
            scanned = [];
        }
        if (scanned && scanned.length > 0) {
            scanned.forEach(item => { item.isFavorited = true; });
            window.favoriteLocalItems = scanned;
        } else if (favorites.length > 0 && (!scanned || scanned.length === 0)) {
            scanned = [];
            window.favoriteLocalItems = scanned;
        }
    }

    return renderPathList('favorites', scanned || []);
}

/** Renders `items` (scanned file items) into the list grid for sub-tab `kind`, with the toolbar's search, type
 *  filter and sort. */
async function renderPathList(kind, scanned) {
    const grid = el('favorites-grid');
    if (!grid) return;
    const term = (el('search-box')?.value || '').toLowerCase();
    const filter = el('filter-type')?.value || 'all';
    const sortBy = el('sort-by')?.value || 'name';
    const descending = (el('btn-sort-order')?.dataset.order || 'desc') === 'desc';

    const exclusions = (window.appSettings && Array.isArray(window.appSettings.globExclusions))
        ? window.appSettings.globExclusions.filter(Boolean)
        : [];
    const exclusionRegexes = exclusions.map(pattern => 
        window.globToRegex ? window.globToRegex(pattern) : new RegExp('^' + pattern.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$', 'i')
    );

    const isGlobOrThumbsExcluded = (item) => {
        if (!item || !item.path) return false;
        const normP = item.path.replace(/\\/g, '/').toLowerCase();
        if (normP.includes('/.thumbs/') || normP.includes('/thumbs/')) return true;
        if (exclusionRegexes.length > 0) {
            const baseName = item.name || '';
            for (const rx of exclusionRegexes) {
                if (rx.test(baseName) || rx.test(normP)) return true;
            }
        }
        return false;
    };

    const isVideosTab = window.currentTab === 'files';

    const filtered = (scanned || []).filter(item => {
        if (isGlobOrThumbsExcluded(item)) return false;
        if (isVideosTab && item.type !== 'video' && item.type !== 'encrypted') return false;
        if (term && !(item.name || '').toLowerCase().includes(term)) return false;
        if (filter === 'video') return item.type === 'video' || item.type === 'encrypted';
        if (filter === 'image') return item.type === 'image';
        if (filter === 'audio') return item.type === 'audio';
        return true;
    }).sort((left, right) => {
        const a = sortBy === 'name' ? String(left[sortBy] || '').toLowerCase() : (left[sortBy] || 0);
        const b = sortBy === 'name' ? String(right[sortBy] || '').toLowerCase() : (right[sortBy] || 0);
        const result = a < b ? -1 : a > b ? 1 : 0;
        return descending ? -result : result;
    });

    if (window.currentTab && window.currentTab !== 'files') return;
    if (window.currentFilesSubtab !== kind) return;

    window.displayedItems = filtered;
    const renderToken = typeof window.beginFolderRender === 'function' ? window.beginFolderRender() : 0;
    grid.innerHTML = '';
    if (!filtered.length) {
        const t = window.translations[window.currentLang] || {};
        if (kind === 'clips' && !(scanned || []).length) {
            const folder = typeof window.getClipsFolder === 'function' ? window.getClipsFolder() : '';
            grid.innerHTML = `<div class="empty-state"><h3>${t.noClipsYet || 'No Clips Yet'}</h3><p>${(t.noClipsYetDesc || 'Clips you export from the player (C) show up here. They are saved to {folder}.').replace('{folder}', String(folder).replace(/[<>&]/g, ''))}</p></div>`;
        } else {
            grid.innerHTML = `<div class="empty-state"><h3>${t.noItemsFound || 'No Items Found'}</h3><p>${t.adjustFiltersFavorites || 'Adjust your search or filters.'}</p></div>`;
        }
    } else {
        const pageSize = window.PAGE_SIZE || 50;
        const savedRendered = (!term && typeof window.getSavedRenderedCount === 'function')
            ? window.getSavedRenderedCount(`subtab:${kind}`)
            : 0;
        const targetCount = Math.min(Math.max(pageSize, savedRendered), filtered.length);
        window.currentlyRendered = 0;
        while (window.currentlyRendered < targetCount) {
            const prevRendered = window.currentlyRendered;
            window.renderMore();
            if (window.currentlyRendered <= prevRendered) break;
        }
    }
    if (typeof window.updateStatusBar === 'function') window.updateStatusBar();
    if (typeof window.finishFolderScrollRestore === 'function') {
        window.finishFolderScrollRestore(`subtab:${kind}`, renderToken, {
            resetToTop: !!term || filtered.length === 0,
            hasItems: filtered.length > 0,
        });
    }
};

window.toggleFavorite = function toggleFavorite(filePath, btnEl, isSilent = false) {
    if (!filePath) return;
    window.appSettings = window.appSettings || {};
    window.appSettings.favorites = Array.isArray(window.appSettings.favorites) ? window.appSettings.favorites : [];
    
    const targetPath = _normFavPath(filePath);
    const idx = window.appSettings.favorites.findIndex(p => _normFavPath(p) === targetPath);
    let isNowStarred = false;
    const lang = window.currentLang === 'fr' ? 'fr' : 'en';
    
    if (idx !== -1) {
        window.appSettings.favorites.splice(idx, 1);
        if (!isSilent && typeof window.showToast === 'function') {
            window.showToast(lang === 'fr' ? 'Retiré des favoris' : 'Removed from Favorites', 'info');
        }
    } else {
        window.appSettings.favorites.push(filePath);
        isNowStarred = true;
        if (!isSilent && typeof window.showToast === 'function') {
            window.showToast(lang === 'fr' ? 'Ajouté aux favoris' : 'Added to Favorites', 'success');
        }
    }
    
    if (window.electronAPI && typeof window.electronAPI.saveSettings === 'function') {
        window.electronAPI.saveSettings(window.appSettings);
    }
    
    window.favoriteLocalItems = null;
    
    document.querySelectorAll('.file-card').forEach(card => {
        const cardPath = _normFavPath(card.dataset.path);
        if (cardPath === targetPath) {
            const svg = card.querySelector('.star-svg');
            if (svg) {
                svg.setAttribute('fill', isNowStarred ? 'var(--vwr-gold)' : 'none');
                svg.setAttribute('stroke', isNowStarred ? 'var(--vwr-gold)' : 'var(--vwr-on-media)');
                svg.style.transform = 'scale(1.3)';
                setTimeout(() => { svg.style.transform = 'scale(1.0)'; }, 200);
            }
        }
    });

    if (btnEl) {
        const svg = btnEl.querySelector('svg') || btnEl;
        if (svg && svg.classList.contains('star-svg')) {
            svg.setAttribute('fill', isNowStarred ? 'var(--vwr-gold)' : 'none');
            svg.setAttribute('stroke', isNowStarred ? 'var(--vwr-gold)' : 'var(--vwr-on-media)');
        }
    }

    if (!isSilent && window.currentTab === 'files' && window.currentFilesSubtab === 'favorites') {
        window.renderFavorites();
    }
};


