// taste-wiring.js: what vault-explorer tells the taste tracker (js/player/taste-tracker.js): the playing item,
// favourites as explicit marks, and why a playback ended (next / previous).
(function () {
    const dirOf = (p) => String(p || '').replace(/[\\/][^\\/]*$/, '');
    const extOf = (p) => (String(p || '').match(/\.([^.\\/]+)$/) || [])[1] || null;

    function playing() {
        if (window.currentPlayingItem) return window.currentPlayingItem;
        if (window.currentPlayingIndex >= 0 && Array.isArray(window.currentPlaybackItems)) {
            return window.currentPlaybackItems[window.currentPlayingIndex] || null;
        }
        return null;
    }

    function itemOf(itm, context) {
        if (!itm || !itm.path) return null;
        const stream = Boolean(itm.isStreaming || itm.isDebrid || /^https?:/i.test(itm.path));
        if (stream) {
            // the template's ids: movie:<tmdb>, tv:<tmdb>:<season>:<episode> (as vault-streaming and the legacy import)
            const tv = itm.mediaType === 'tv';
            const id = !itm.tmdbId ? `stream:${itm.name || itm.path}`
                : tv ? `tv:${itm.tmdbId}:${itm.season || 1}:${itm.episode || 1}` : `movie:${itm.tmdbId}`;
            return { item_id: id, kind: tv ? 'episode' : 'movie', title: itm.name || itm.title || null,
                ext_ids: itm.tmdbId ? { tmdb: itm.tmdbId } : null,
                attrs: { source: 'stream', year: itm.year || null, series: tv && itm.tmdbId ? `tv:${itm.tmdbId}` : null },
                context: context || 'stream' };
        }
        return {
            item_id: itm.path, kind: 'video', title: itm.name || null, path: itm.path,
            size_bytes: typeof itm.size === 'number' ? itm.size : null,
            duration_s: typeof itm.duration === 'number' ? itm.duration : null,
            attrs: { folder: dirOf(itm.path), ext: extOf(itm.path), mtime: itm.mtime || null,
                     width: itm.width || null, height: itm.height || null, enhanced: !!itm.enhancedPath },
            context: context || itm.openedFrom || 'folder',
        };
    }

    function wire() {
        if (!window.tasteTracker || !window.electronAPI || !window.electronAPI.tasteEvents) return;
        window.tasteTracker.init({
            video: 'video-player',
            describe: () => {
                const auto = window.__tasteAutoNext; window.__tasteAutoNext = false;
                return itemOf(playing(), auto ? 'autoplay_next' : null);
            },
        });
        const vp = document.getElementById('video-player');
        if (vp) {  // the next item after a natural end is the app's autoplay
            vp.addEventListener('ended', () => { window.__tasteAutoNext = true; });
            vp.addEventListener('emptied', () => { if (!vp.getAttribute('src')) window.__tasteAutoNext = false; });
        }
        // next / previous: say why the current playback ends before the source changes
        document.addEventListener('click', (e) => {
            const b = e.target && e.target.closest && e.target.closest('#btn-next, #pip-btn-next, #btn-prev, #pip-btn-prev');
            if (b) window.tasteTracker.reason(/prev/.test(b.id) ? 'previous' : 'next');
        }, true);
        // favourites (files, folders): explicit marks
        const orig = window.toggleFavorite;
        if (typeof orig === 'function' && !orig.__taste) {
            const wrapped = function (filePath, ...rest) {
                const was = typeof window.isFavorite === 'function' ? window.isFavorite(filePath) : null;
                const out = orig.call(this, filePath, ...rest);
                Promise.resolve(out).then(() => {
                    const now = typeof window.isFavorite === 'function' ? window.isFavorite(filePath) : !was;
                    if (was === now) return;
                    const item = itemOf({ path: filePath, name: String(filePath).split(/[\\/]/).pop() });
                    if (item) delete item.context;
                    window.tasteTracker.mark(now ? 'favorite' : 'unfavorite', { item_id: filePath, item });
                }).catch(() => { });
                return out;
            };
            wrapped.__taste = true;
            window.toggleFavorite = wrapped;
        }
    }

    // after every deferred script (favorites.js defines toggleFavorite)
    if (document.readyState === 'complete') wire();
    else window.addEventListener('load', wire);
})();
