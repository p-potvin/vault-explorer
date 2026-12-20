const fs = require('fs');
const fsPromises = fs.promises;
const path = require('path');
const sidecarNames = require('./sidecar-names');
const { app } = require('electron');
const { getOfflineCloudPaths } = require('./cloud-files');

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.webm', '.m4v', '.mpg', '.mpeg', '.3gp', '.ts', '.m2ts']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.heic', '.heif', '.avif', '.tiff', '.tif', '.svg', '.ico']);
const AUDIO_EXTENSIONS = new Set(['.mp3', '.flac', '.wav', '.aac', '.ogg', '.m4a', '.opus', '.wma', '.aiff', '.ape']);
const SKIPPED_DIRECTORIES = new Set([
    '.thumbs', '.enhanced', '.git', '.normalized', 'node_modules', 'bower_components',
    'jspm_packages', 'web_modules', '.venv', 'venv', 'env', 'virtualenv', '.conda', '.github',
    '.svn', '.hg', '.npm', '.yarn', '.pnpm-store', '.cache', '.sass-cache', '.eslintcache',
    '__pycache__', '.parcel-cache', '.next', '.nuxt', 'dist', 'build', 'out', 'target', 'tmp',
    'temp', '$recycle.bin', 'recycler', '.trashes', 'system volume information', 'appdata',
    'local settings', '.access', '.subtitles',
]);
const SKIPPED_FILES = new Set([
    '.ds_store', 'thumbs.db', 'desktop.ini', 'ehthumbs.db', 'package-lock.json', 'yarn.lock',
    'pnpm-lock.yaml', 'bun.lockb', 'ntuser.dat', '.gitignore', '.gitmodules', '.gitattributes',
    '.srt', '.vtt', '.ass', '.ssa', '.sub',
]);

function globToRegex(pattern) {
    let regexStr = '^';
    for (let i = 0; i < pattern.length; i++) {
        const char = pattern[i];
        if (char === '*') {
            if (pattern[i + 1] === '*') { regexStr += '.*'; i++; }
            else regexStr += '[^/\\\\]*';
        } else if (char === '?') regexStr += '[^/\\\\]';
        else if ('./+^${}()|[\\]'.includes(char)) regexStr += `\\${char}`;
        else regexStr += char;
    }
    return new RegExp(`${regexStr}$`, 'i');
}

function isSkippedDirectory(name) {
    const lower = name.toLowerCase();
    return SKIPPED_DIRECTORIES.has(lower) || lower.startsWith('.') || lower.startsWith('$') ||
        ['google drive', 'onedrive', 'dropbox', 'proton drive', 'icloud photos', 'icloud drive',
            'mega', 'nextcloud', 'pcloud', 'yandex disk', 'yandexdisk'].some(part => lower.includes(part));
}

function isSkippedFile(name) {
    const lower = name.toLowerCase();
    return SKIPPED_FILES.has(lower) || ['.srt', '.vtt', '.ass', '.ssa', '.sub'].includes(path.extname(lower)) ||
        lower.endsWith('_p.mp4') || lower.endsWith('_p.webm') || lower.endsWith('-preview.mp4') ||
        lower.endsWith('-preview.webm') || lower.endsWith('.meta.json');
}

async function findVideosAsync(dir, exclusionRegexes = [], rootDir = dir, visitedPaths = new Set(), depth = 0) {
    if (depth > 12) return [];
    let realDir;
    try {
        realDir = (await fsPromises.realpath(dir)).toLowerCase();
        if (visitedPaths.has(realDir)) return [];
        visitedPaths.add(realDir);
    } catch (_) { return []; }

    let entries;
    try { entries = await fsPromises.readdir(dir, { withFileTypes: true }); }
    catch (_) { return []; }

    if (dir !== rootDir && entries.some(entry => entry.name === '.git')) return [];
    const results = [];
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        const relativePath = path.relative(rootDir, fullPath);
        if (exclusionRegexes.some(regex => regex.test(relativePath) || regex.test(entry.name))) continue;

        let isDirectory = entry.isDirectory();
        if (entry.isSymbolicLink()) {
            try { isDirectory = (await fsPromises.stat(fullPath)).isDirectory(); } catch (_) { isDirectory = false; }
        }
        if (isDirectory) {
            if (!isSkippedDirectory(entry.name)) {
                results.push(...await findVideosAsync(fullPath, exclusionRegexes, rootDir, visitedPaths, depth + 1));
            }
        } else if (!isSkippedFile(entry.name)) {
            results.push(fullPath);
        }
    }
    return results;
}

// Scan cache: one file per scanned folder (<userData>/scan-cache/<sha1 of the folder key>.json), so opening a folder
// reads and writes only that folder. It used to be one vault-cache.json for every folder ever scanned (163 MB, 200k
// items on Thu 17 Dec 2026), parsed and rewritten pretty-printed on every open: ~500 ms of blocked main process per
// open, and every IPC call waited behind it. The old file is split once on first use, then renamed *.migrated.
const crypto = require('crypto');
const userDir = app ? app.getPath('userData') : path.join(__dirname, '..');
const legacyCachePath = path.join(userDir, 'vault-cache.json');
const cacheDir = path.join(userDir, 'scan-cache');
const cacheKey = (dirPath) => dirPath.toLowerCase().replace(/\\/g, '/');
const cacheFile = (key) => path.join(cacheDir, `${crypto.createHash('sha1').update(key).digest('hex')}.json`);

let migration = null;
function migrateLegacyCache() {
    if (!migration) migration = (async () => {
        let legacy;
        try { legacy = JSON.parse(await fsPromises.readFile(legacyCachePath, 'utf8')); } catch (_) { return; }
        await fsPromises.mkdir(cacheDir, { recursive: true });
        for (const [key, entry] of Object.entries(legacy || {})) {
            if (!entry || !Array.isArray(entry.items)) continue;
            const file = cacheFile(key);
            if (await exists(file)) continue;            // a newer scan already wrote this folder
            await writeAtomic(file, JSON.stringify({ dir: key, ...entry }));
        }
        await fsPromises.rename(legacyCachePath, `${legacyCachePath}.migrated`).catch(() => {});
    })().catch((error) => console.error('[scanner:cache] legacy cache split failed:', error.message));
    return migration;
}

async function writeAtomic(file, text) {
    const tmp = `${file}.${process.pid}.tmp`;
    await fsPromises.writeFile(tmp, text, 'utf8');
    await fsPromises.rename(tmp, file);
}

async function loadFolderCache(dirPath) {
    await migrateLegacyCache();
    try { return JSON.parse(await fsPromises.readFile(cacheFile(cacheKey(dirPath)), 'utf8')); }
    catch (_) { return null; }
}

async function saveFolderCache(dirPath, items) {
    try {
        await fsPromises.mkdir(cacheDir, { recursive: true });
        const key = cacheKey(dirPath);
        await writeAtomic(cacheFile(key), JSON.stringify({ dir: key, timestamp: Date.now(), items }));
    } catch (error) { console.error('[scanner:cache] Failed to save scan cache:', error.message); }
}

function classifyFile(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    if (VIDEO_EXTENSIONS.has(ext)) return 'video';
    if (IMAGE_EXTENSIONS.has(ext)) return 'image';
    if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
    if (ext === '.enc') return 'encrypted';
    return 'other';
}

async function readSidecar(filePath) {
    // Any of the four historical names, not just `.meta.json` — the library is
    // mid-rename to the canonical `<file.ext>.json` form.
    const { path: metaPath, exists } = await sidecarNames.resolveAsync(filePath);
    if (!exists) return null;
    try { return JSON.parse(await fsPromises.readFile(metaPath, 'utf8')); }
    catch (_) { return null; }
}

async function exists(filePath) {
    try { await fsPromises.access(filePath); return true; } catch (_) { return false; }
}

async function _processFileNodes(filesArray, allFilesSet, vaultRoot) {
    const output = [];
    const globalThumbsDir = vaultRoot ? path.join(vaultRoot, '.thumbs') : null;
    const offlinePaths = await getOfflineCloudPaths(filesArray);

    async function processFile(filePath) {
        try {
            if (offlinePaths.has(filePath)) return;
            const type = classifyFile(filePath);
            const ext = path.extname(filePath).toLowerCase();
            const dir = path.dirname(filePath);
            const name = path.basename(filePath);
            const baseName = path.basename(filePath, ext);
            if (filePath.split(/[\\/]/).some(part => part.toLowerCase() === '.thumbs' || part.toLowerCase() === '.enhanced')) return;

            if (ext === '.ts') {
                try { if ((await fsPromises.stat(filePath)).size < 2 * 1024 * 1024) return; }
                catch (_) { return; }
            }

            const isDerivedPreview = type === 'image' || ext === '.webm' || name.toLowerCase().endsWith('_p.mp4') || name.toLowerCase().endsWith('-preview.mp4');
            if (isDerivedPreview && allFilesSet) {
                const checkName = name.toLowerCase().endsWith('_p.mp4') ? baseName.slice(0, -2) : baseName.replace(/-preview$/i, '');
                const hasParent = ['.mp4', '.mkv', '.avi', '.mov', '.ts', '.wmv'].some(videoExt =>
                    allFilesSet.has(path.join(dir, `${checkName}${videoExt}`).toLowerCase()));
                if (hasParent) return;
            }

            const meta = await readSidecar(filePath);
            let poster = null;
            let hoverWebm = null;
            const localThumbsDir = path.join(dir, '.thumbs');
            if (type === 'video') {
                const localThumb = path.join(localThumbsDir, `${baseName}.jpg`);
                const localWebm = path.join(localThumbsDir, `${baseName}.webm`);
                const globalThumb = globalThumbsDir ? path.join(globalThumbsDir, `${baseName}.jpg`) : null;
                const globalWebm = globalThumbsDir ? path.join(globalThumbsDir, `${baseName}.webm`) : null;
                if (await exists(localThumb)) poster = localThumb;
                else if (globalThumb && await exists(globalThumb)) poster = globalThumb;
                if (await exists(localWebm)) hoverWebm = localWebm;
                else if (globalWebm && await exists(globalWebm)) hoverWebm = globalWebm;
            } else if (type === 'image') {
                const enhancedThumb = path.join(localThumbsDir, `${baseName}_enhanced.jpg`);
                const generatedThumb = path.join(localThumbsDir, `${baseName}_thumb.jpg`);
                poster = await exists(enhancedThumb) ? enhancedThumb : (await exists(generatedThumb) ? generatedThumb : null);
            }

            const stat = await fsPromises.stat(filePath);
            let enhancedPath = null;
            if ((type === 'video' || type === 'encrypted') && meta && meta.enhancedPath && await exists(meta.enhancedPath)) {
                enhancedPath = meta.enhancedPath;
            }
            if (!enhancedPath && meta && meta.enhancements && (meta.enhancements.video || meta.enhancements.audio)) {
                // The enhanced copy keeps the original filename; the `_enhanced`
                // suffix is the older upscaler's naming, still checked so
                // pre-existing libraries keep resolving.
                for (const candidate of [
                    path.join(dir, '.enhanced', `${baseName}${ext}`),
                    path.join(dir, '.enhanced', `${baseName}_enhanced${ext}`),
                ]) {
                    if (await exists(candidate)) { enhancedPath = candidate; break; }
                }
            }

            output.push({
                name, path: filePath, type, poster, thumbnail: poster, hoverWebm,
                size: stat.size, mtime: stat.mtimeMs, created: stat.birthtimeMs || stat.ctimeMs,
                mtimeFormatted: new Date(stat.mtimeMs).toISOString().slice(0, 16).replace('T', ' '),
                ext, duration: meta?.duration || 0, width: meta?.width || null, height: meta?.height || null,
                codec: meta?.codec || null, fps: meta?.fps || null, audioCodec: meta?.audioCodec || null,
                channels: meta?.channels || null, sampleRate: meta?.sampleRate || null, bitrate: meta?.bitrate || null,
                hasAudio: meta?.hasAudio ?? null, hasVideo: meta?.hasVideo ?? null,
                enhancements: meta?.enhancements || null, enhancedPath,
            });
        } catch (error) { console.error('[scanner:process] Skipping file:', filePath, error.message); }
    }

    for (let i = 0; i < filesArray.length; i += 32) {
        await Promise.all(filesArray.slice(i, i + 32).map(processFile));
    }
    return output;
}

function registerScannerHandlers(ipcMain) {
    ipcMain.handle('get-cached-directory', async (_event, dirPath) => {
        if (!dirPath) return [];
        const entry = await loadFolderCache(dirPath);
        const items = (entry && Array.isArray(entry.items)) ? entry.items : [];
        const offlinePaths = await getOfflineCloudPaths(items.map((item) => item.path));
        return items.filter((item) => !offlinePaths.has(item.path));
    });

    ipcMain.handle('scan-directory', async (_event, dirPath) => {
        if (!dirPath || !fs.existsSync(dirPath)) return [];
        try {
            const settingsPath = path.join(app.getPath('userData'), 'vault-settings.json');
            let settings = {};
            try { settings = JSON.parse(await fsPromises.readFile(settingsPath, 'utf8')); } catch (_) { }
            const exclusions = (settings.globExclusions || []).map(globToRegex);
            const files = await findVideosAsync(dirPath, exclusions, dirPath);
            const items = await _processFileNodes(files, new Set(files.map(file => file.toLowerCase())), dirPath);
            await saveFolderCache(dirPath, items);
            return items;
        } catch (error) {
            console.error('[scanner] Scan failed:', error.message);
            return [];
        }
    });

    ipcMain.handle('scan-specific-files', async (_event, pathsArray) => {
        const safe = Array.isArray(pathsArray) ? pathsArray.filter(file => typeof file === 'string' && file.trim()) : [];
        return safe.length ? _processFileNodes(safe, new Set(safe.map(file => file.toLowerCase())), null) : [];
    });

    ipcMain.handle('filter-existing-paths', async (_event, pathsArray) => {
        const safe = Array.isArray(pathsArray) ? pathsArray.filter(file => typeof file === 'string' && file.trim()) : [];
        // A file is only treated as gone when its drive or share root is reachable;
        // an unmounted volume must not erase its favorites.
        const present = await Promise.all(safe.map(async (file) =>
            (await exists(file)) || !(await exists(path.parse(file).root))));
        return safe.filter((_, index) => present[index]);
    });
}

module.exports = { findVideosAsync, _processFileNodes, globToRegex, registerScannerHandlers };
