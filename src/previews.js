const fs = require('fs');
const path = require('path');
const sidecarRecord = require('./sidecar-record');
const { BrowserWindow } = require('electron');
const utils = require('./utils');
const { isOfflineCloudFile } = require('./cloud-files');

let totalBatchCount = 0;
let completedBatchCount = 0;

class PreviewQueue {
    constructor(concurrency) {
        this.concurrency = concurrency;
        this.running = 0;
        this.queue = [];
    }

    push(task) {
        return new Promise((resolve, reject) => {
            this.queue.push({ task, resolve, reject });
            this.drain();
        });
    }

    drain() {
        while (this.running < this.concurrency && this.queue.length > 0) {
            const next = this.queue.shift();
            this.running++;
            Promise.resolve().then(next.task).then(next.resolve, next.reject).finally(() => {
                this.running--;
                this.drain();
            });
        }
    }
}

// A preview includes validation, thumbnail extraction, and WebM generation.
// Two workers keep it responsive without admitting a large FFmpeg burst.
const backgroundFfmpegQueue = new PreviewQueue(2);
const activeQueuePaths = new Set();
const benchmarkPath = path.join(__dirname, '..', 'BENCHMARKS.md');

function writeBenchmark(entry) {
    // Best effort: the app directory is read-only inside a packaged asar.
    try {
        const header = `| Timestamp | Video Name | Size | Duration | Thumb Time | WebM Time | Status \n| --- | --- | --- | --- | --- | --- | --- |`;
        if (!fs.existsSync(benchmarkPath)) {
            fs.writeFileSync(benchmarkPath, header, 'utf8');
        }
        const row = `\n| ${new Date().toISOString()} | ${entry.name} | ${entry.size} | ${(entry.duration || 0).toFixed(1)}s | ${entry.thumbTime ? entry.thumbTime.toFixed(0) + 'ms' : 'N/A'} | ${entry.webmTime ? entry.webmTime.toFixed(0) + 'ms' : 'N/A'} | ${entry.status} |`;
        fs.appendFileSync(benchmarkPath, row, 'utf8');
    } catch (e) {
        console.warn(`[main:preview] Benchmark write skipped: ${e.message}`);
    }
}

/** Rename a non-empty `.tmp` output over its final path; otherwise discard it. */
function promoteTemp(tmpPath, finalPath, label) {
    let ok = false;
    try { ok = fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0; } catch (_) { }
    if (ok) {
        try {
            fs.renameSync(tmpPath, finalPath);
            return true;
        } catch (e) {
            console.warn(`[preview] ${label} rename failed: ${e.message}`);
        }
    }
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) { }
    return false;
}

async function generateThumbAndPreview(videoPath, thumbPath, hoverWebmPath, sender = null, force = false, silent = false) {
    const activeWindow = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    const finalSender = silent ? null : (sender || (activeWindow ? activeWindow.webContents : null));

    const isHttp = typeof videoPath === 'string' && (videoPath.startsWith('http://') || videoPath.startsWith('https://'));

    if (thumbPath) {
        try { fs.mkdirSync(path.dirname(thumbPath), { recursive: true }); } catch (_) {}
    }
    if (hoverWebmPath) {
        try { fs.mkdirSync(path.dirname(hoverWebmPath), { recursive: true }); } catch (_) {}
    }

    if (!isHttp && await isOfflineCloudFile(videoPath)) {
        throw new Error('File is not available offline; preview generation was skipped');
    }

    if (finalSender && !finalSender.isDestroyed()) {
        finalSender.send('generate-webm-progress', {
            videoPath,
            percent: 5,
            label: `Initiating preview...`
        });
    }

    // The http branch keeps its own rule: there is no local master to resolve
    // against, so the sidecar sits beside the thumbnail instead.
    const metaPath = isHttp && thumbPath ? thumbPath.replace(/\.[^.]+$/, '.meta.json') : null;

    let meta = {};
    if (!isHttp) {
        meta = sidecarRecord.read(videoPath).record;
    } else if (metaPath && fs.existsSync(metaPath)) {
        try {
            meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        } catch (e) { }
    }

    let hasAudio = meta.hasAudio;
    let hasVideo = meta.hasVideo;
    let isValid = meta.isValid;
    let isValidCheckedAt = meta.isValidCheckedAt;
    let duration = 0;

    // Audio is optional for a preview. Probe only stream metadata first; the
    // cached validity flag below is based on up to three video-only samples.
    if (force || hasAudio === undefined || hasVideo === undefined) {
        const info = await utils.getVideoMetadata(videoPath);
        hasAudio = info.hasAudio;
        hasVideo = info.hasVideo;
        duration = info.duration;

        meta.hasAudio = hasAudio;
        meta.hasVideo = hasVideo;
    } else {
        duration = await utils.getVideoDuration(videoPath);
    }

    if (force || typeof isValid !== 'boolean' || !isValidCheckedAt) {
        const validation = hasVideo
            ? await utils.validateVideoSamples(videoPath, duration)
            : { isValid: false, reason: 'No video stream found', sampleTime: null };
        isValid = validation.isValid;
        isValidCheckedAt = new Date().toISOString();
        meta.isValid = isValid;
        meta.isValidCheckedAt = isValidCheckedAt;
        meta.isValidReason = validation.reason;
        meta.isValidSampleTime = validation.sampleTime;
        meta.isValidSamplesChecked = validation.samplesChecked;
    }
    meta.duration = duration;
    if (!isHttp) {
        sidecarRecord.update(videoPath, meta);                    // v2 record, this app's keys only
    } else if (metaPath) {
        try {
            fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
        } catch (e) {
            console.error(`[main:preview] Failed to write sidecar metadata: ${e.message}`);
        }
    }

    console.log(`[main:preview] Input: ${videoPath} -> thumb: ${thumbPath}, webm: ${hoverWebmPath}, force=${force}`);

    if (!isValid && !(force && hasVideo)) {
        console.log(`[main:preview] Skipping invalid video: ${videoPath} (hasVideo=${hasVideo}, hasAudio=${hasAudio}, checkedAt=${isValidCheckedAt})`);
        if (finalSender && !finalSender.isDestroyed()) {
            finalSender.send('generate-webm-progress', {
                videoPath,
                percent: 100,
                label: `Invalid video file.`,
                status: 'invalid'
            });
        }
        writeBenchmark({
            name: isHttp ? path.basename(thumbPath || videoPath) : path.basename(videoPath),
            size: (!isHttp && fs.existsSync(videoPath)) ? utils.formatBytes(fs.statSync(videoPath).size) : '0 B',
            duration: duration || 0,
            thumbTime: null,
            webmTime: null,
            status: 'Invalid'
        });
        return;
    }
    if (!isValid && force && hasVideo) {
        console.warn(`[main:preview] Force retry: proceeding despite sample validation failure (${meta.isValidReason || 'unknown'}) for ${videoPath}`);
    }

    const bothExist = fs.existsSync(thumbPath) && fs.existsSync(hoverWebmPath);
    if (bothExist && !force) {
        console.log(`[main:preview] Skipping: both thumbnail and preview exist for ${videoPath}`);
        if (finalSender && !finalSender.isDestroyed()) {
            finalSender.send('generate-webm-progress', {
                videoPath,
                percent: 100,
                label: `Completed!`,
                thumbnail: thumbPath,
                hoverWebm: hoverWebmPath
            });
        }
        return;
    }

    // Atomic-write strategy: ffmpeg writes to .tmp paths so a failed run
    // can NEVER destroy a pre-existing thumbnail or webm preview. Only at
    // the very end do we rename .tmp -> final. Any prior versions stay
    // intact until the rename succeeds, and on failure we clean up the
    // temp files only.
    const thumbWritePath = thumbPath + '.tmp';
    const webmWritePath = hoverWebmPath + '.tmp';
    try { if (fs.existsSync(thumbWritePath)) fs.unlinkSync(thumbWritePath); } catch (e) { }
    try { if (fs.existsSync(webmWritePath)) fs.unlinkSync(webmWritePath); } catch (e) { }

    let thumbStart = Date.now();
    let thumbTimeMs = null;
    const middleTime = duration > 0 ? (duration / 2).toFixed(2) : '5.00';
    try {
        await utils.runFfmpegWithNvidiaFallback([
            '-y',
            '-ss', middleTime,
            '-i', videoPath,
            '-vf', "select='eq(pict_type,I)'",
            '-vframes', '1',
            '-update', '1',
            '-q:v', '2',
            '-strict', '-2',
            '-f', 'image2',
            thumbWritePath,
            '-loglevel', 'error'
        ]);
        if (!fs.existsSync(thumbWritePath)) {
            console.log(`[main:preview] Keyframe select produced no file, falling back to simple frame capture at ${middleTime}`);
            await utils.runFfmpegWithNvidiaFallback([
                '-y',
                '-ss', middleTime,
                '-i', videoPath,
                '-vframes', '1',
                '-update', '1',
                '-q:v', '2',
                '-strict', '-2',
                '-f', 'image2',
                thumbWritePath,
                '-loglevel', 'error'
            ]);
        }
        thumbTimeMs = Date.now() - thumbStart;
    } catch (e) {
        console.error("Failed to generate keyframe thumbnail:", e.message);
        try {
            await utils.runFfmpegWithNvidiaFallback([
                '-y',
                '-ss', middleTime,
                '-i', videoPath,
                '-vframes', '1',
                '-update', '1',
                '-q:v', '2',
                '-strict', '-2',
                '-f', 'image2',
                thumbWritePath,
                '-loglevel', 'error'
            ]);
            thumbTimeMs = Date.now() - thumbStart;
        } catch (err) {
            console.error("Fallback thumbnail generation also failed:", err.message);
        }
    }

    // Promote the thumbnail before the WebM encode starts. It used to wait
    // for the WebM, so a WebM failure deleted a perfectly good poster frame.
    const thumbPromoted = promoteTemp(thumbWritePath, thumbPath, 'thumb');

    let webmStart = Date.now();
    let webmTimeMs = null;
    try {
        console.log(`[main:webm-preview] Generating preview: ${path.basename(videoPath)}`);

        // Use runLowPriorityProcess which handles priority, thread limiting, and cleanup
        const runFfmpegPromise = (args) => {
            return utils.runFfmpegWithNvidiaFallback(args);
        };

        if (duration <= 100) {
            if (finalSender && !finalSender.isDestroyed()) {
                finalSender.send('generate-webm-progress', {
                    videoPath,
                    percent: 50,
                    label: `Creating preview...`
                });
            }
            // duration is 0 when the probe failed; without a cap this branch
            // would re-encode an entire feature-length file as the "preview".
            const clipLimit = (duration > 0 ? duration : 24).toFixed(2);
            let success = false;
            if (hasAudio) {
                try {
                    await runFfmpegPromise([
                        '-y',
                        '-threads', '2',
                        '-t', clipLimit,
                        '-i', videoPath,
                        '-vf', 'scale=320:-2',
                        '-c:v', 'libvpx',
                        '-b:v', '1M',
                        '-speed', '4',
                        '-ac', '2',
                        '-c:a', 'libvorbis',
                        '-b:a', '64k',
                        '-f', 'webm',
                        webmWritePath,
                        '-loglevel', 'error'
                    ]);
                    success = true;
                } catch (e) {
                    console.warn(`[main:webm-preview] VP8 + Vorbis failed, falling back to silent VP8:`, e.message);
                }
            }
            if (!success) {
                await runFfmpegPromise([
                    '-y',
                    '-threads', '2',
                    '-t', clipLimit,
                    '-i', videoPath,
                    '-vf', 'scale=320:-2',
                    '-c:v', 'libvpx',
                    '-b:v', '1M',
                    '-speed', '4',
                    '-an',
                    '-f', 'webm',
                    webmWritePath,
                    '-loglevel', 'error'
                ]);
            }
        } else {
            const numClips = 8; // 8 clips for compact size & faster processing
            const interval = duration / numClips;
            const clipDuration = 3.0; // 3 seconds each, total 24s preview

            if (finalSender && !finalSender.isDestroyed()) {
                finalSender.send('generate-webm-progress', {
                    videoPath,
                    percent: 40,
                    label: `Compiling preview...`
                });
            }

            let success = false;
            if (hasAudio) {
                try {
                    const audioArgs = ['-y', '-threads', '2'];
                    let filterStr = '';
                    for (let i = 0; i < numClips; i++) {
                        const seekTime = interval * i;
                        audioArgs.push('-ss', seekTime.toFixed(2), '-t', clipDuration.toFixed(2), '-i', videoPath);
                        filterStr += `[${i}:v][${i}:a]`;
                    }
                    filterStr += `concat=n=${numClips}:v=1:a=1[outv][outa];[outv]scale=320:-2[outv_scaled]`;
                    audioArgs.push('-filter_complex', filterStr);
                    audioArgs.push('-map', '[outv_scaled]', '-map', '[outa]');
                    audioArgs.push(
                        '-c:v', 'libvpx',
                        '-b:v', '1M',
                        '-speed', '4',
                        '-ac', '2',
                        '-c:a', 'libvorbis',
                        '-b:a', '64k'
                    );
                    audioArgs.push('-f', 'webm', webmWritePath, '-loglevel', 'error');

                    await runFfmpegPromise(audioArgs);
                    success = true;
                } catch (e) {
                    console.warn(`[main:webm-preview] Multi-clip with Vorbis audio failed, falling back to silent VP8:`, e.message);
                }
            }

            if (!success) {
                try {
                    const silentArgs = ['-y', '-threads', '2'];
                    let filterStr = '';
                    for (let i = 0; i < numClips; i++) {
                        const seekTime = interval * i;
                        silentArgs.push('-ss', seekTime.toFixed(2), '-t', clipDuration.toFixed(2), '-i', videoPath);
                        filterStr += `[${i}:v]`;
                    }
                    filterStr += `concat=n=${numClips}:v=1:a=0[outv];[outv]scale=320:-2[outv_scaled]`;
                    silentArgs.push('-filter_complex', filterStr);
                    silentArgs.push('-map', '[outv_scaled]');
                    silentArgs.push(
                        '-c:v', 'libvpx',
                        '-b:v', '1M',
                        '-speed', '4',
                        '-an'
                    );
                    silentArgs.push('-f', 'webm', webmWritePath, '-loglevel', 'error');

                    await runFfmpegPromise(silentArgs);
                    success = true;
                } catch (e) {
                    console.warn(`[main:webm-preview] Multi-clip concat failed, falling back to single-clip preview:`, e.message);
                }
            }

            // Last-resort fallback: a single continuous clip from ~30% in. The
            // 8-clip concat filter is fragile on live-captured / variable-format
            // MP4s (broken timestamps, open-GOP), which is why those previews
            // failed every cycle. A single-segment encode has no concat graph to
            // trip over and almost always succeeds.
            if (!success) {
                const seek = Math.max(1, duration * 0.3);
                await runFfmpegPromise([
                    '-y',
                    '-threads', '2',
                    '-ss', seek.toFixed(2),
                    '-t', '8',
                    '-i', videoPath,
                    '-an',
                    '-vf', 'scale=320:-2',
                    '-c:v', 'libvpx',
                    '-b:v', '1M',
                    '-speed', '4',
                    '-f', 'webm',
                    webmWritePath,
                    '-loglevel', 'error'
                ]);
            }
        }

        webmTimeMs = Date.now() - webmStart;

        // Evaluate temp files independently: accept valid outputs even if one candidate fails.
        const webmPromoted = promoteTemp(webmWritePath, hoverWebmPath, 'webm');

        const anyPromoted = thumbPromoted || webmPromoted || fs.existsSync(thumbPath) || fs.existsSync(hoverWebmPath);
        if (!anyPromoted) {
            throw new Error('FFmpeg produced incomplete output: neither thumbnail nor video preview was valid');
        }

        const finalThumb = fs.existsSync(thumbPath) ? thumbPath : null;
        const finalWebm = fs.existsSync(hoverWebmPath) ? hoverWebmPath : null;

        if (!isValid && (finalThumb || finalWebm)) {
            meta.isValid = true;
            meta.isValidReason = null;
            meta.isValidCheckedAt = new Date().toISOString();
            if (!isHttp) {
                sidecarRecord.update(videoPath, meta);
            } else if (metaPath) {
                try {
                    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
                } catch (_) { }
            }
        }

        if (finalSender && !finalSender.isDestroyed()) {
            finalSender.send('generate-webm-progress', {
                videoPath,
                percent: 100,
                label: `Preview completed!`,
                thumbnail: finalThumb,
                hoverWebm: finalWebm
            });
        }

        try {
            writeBenchmark({
                name: path.basename(videoPath),
                size: utils.formatBytes(fs.statSync(videoPath).size),
                duration,
                thumbTime: thumbTimeMs,
                webmTime: webmTimeMs,
                status: (thumbPromoted && webmPromoted) ? 'SUCCESS' : 'PARTIAL_SUCCESS'
            });
        } catch (e) { }
    } catch (e) {
        console.error("Failed to generate WebM preview:", e.message);
        // Discard any partial temp output so we don't leave orphan .tmp files.
        try { if (fs.existsSync(webmWritePath)) fs.unlinkSync(webmWritePath); } catch (_) { }

        // The thumbnail already landed; the card can use it, so this is a
        // partial result rather than a failure.
        if (thumbPromoted) {
            if (finalSender && !finalSender.isDestroyed()) {
                finalSender.send('generate-webm-progress', {
                    videoPath,
                    percent: 100,
                    label: 'Thumbnail only (preview failed)',
                    thumbnail: thumbPath,
                    hoverWebm: fs.existsSync(hoverWebmPath) ? hoverWebmPath : null,
                    error: e.message || 'FFmpeg error'
                });
            }
            writeBenchmark({
                name: path.basename(videoPath),
                size: fs.existsSync(videoPath) ? utils.formatBytes(fs.statSync(videoPath).size) : '0 B',
                duration,
                thumbTime: thumbTimeMs,
                webmTime: null,
                status: 'PARTIAL_SUCCESS'
            });
            return;
        }
        // Tell the renderer the job is over so the toolbar spinner clears.
        // Without a terminal event the spinner sat at the last reported %
        // forever, masking the failure.
        if (finalSender && !finalSender.isDestroyed()) {
            finalSender.send('generate-webm-progress', {
                videoPath,
                percent: 100,
                label: 'Preview failed',
                error: e.message || 'FFmpeg error'
            });
        }
        try {
            writeBenchmark({
                name: path.basename(videoPath),
                size: utils.formatBytes(fs.statSync(videoPath).size),
                duration,
                thumbTime: thumbTimeMs,
                webmTime: webmTimeMs,
                status: 'FAILED'
            });
        } catch (e) { }
        // Re-throw so the IPC handler returns success=false to the renderer.
        throw e;
    }
}

function schedulePreviewGeneration(videoPath, thumbPath, hoverWebmPath, force = false) {
    if (activeQueuePaths.has(videoPath)) return;
    activeQueuePaths.add(videoPath);

    backgroundFfmpegQueue.push(async () => {
        try {
            await generateThumbAndPreview(videoPath, thumbPath, hoverWebmPath, null, force);
        } catch (e) {
            console.error(`Preview generation failed for ${videoPath}:`, e.message);
        } finally {
            activeQueuePaths.delete(videoPath);
            completedBatchCount++;
            const activeWin = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
            if (activeWin && !activeWin.webContents.isDestroyed()) {
                activeWin.webContents.send('generate-webm-progress', {
                    isBatchProgress: true,
                    total: totalBatchCount,
                    completed: completedBatchCount
                });
            }
            if (completedBatchCount >= totalBatchCount) {
                // Send one final completion event with the actual totals before resetting
                if (activeWin && !activeWin.webContents.isDestroyed()) {
                    activeWin.webContents.send('generate-webm-progress', {
                        isBatchComplete: true,
                        total: totalBatchCount,
                        completed: completedBatchCount
                    });
                }
                totalBatchCount = 0;
                completedBatchCount = 0;
            }
        }
    });
}


function getCleanPreviewBase(input) {
    if (!input) return 'stream';
    let str = String(input).split('?')[0];
    if (str.includes('/') || str.includes('\\')) {
        str = str.split(/[\\\/]/).pop();
    }
    try {
        let prev;
        let count = 0;
        do {
            prev = str;
            str = decodeURIComponent(str);
            count++;
        } while (str !== prev && str.includes('%') && count < 5);
    } catch (_) {}

    str = str.replace(/\.[^.]+$/, '');
    str = str.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
    return str || 'stream';
}

function registerPreviewHandlers(ipcMain) {
    ipcMain.handle('generate-webm', async (event, videoPath, vaultRoot, customFilename) => {
        if (typeof videoPath !== 'string' || !videoPath) {
            return { success: false, error: 'Missing video path' };
        }
        const isHttp = videoPath.startsWith('http://') || videoPath.startsWith('https://');
        if (!isHttp && !fs.existsSync(videoPath)) {
            console.error('[main:generate-webm] Input video does not exist:', videoPath);
            return { success: false, error: 'Video not found: ' + videoPath };
        }
        const ext = isHttp ? (videoPath.match(/\.([a-z0-9]+)(\?|$)/i) ? `.${videoPath.match(/\.([a-z0-9]+)(\?|$)/i)[1]}` : '.mp4') : path.extname(videoPath);
        const base = isHttp ? getCleanPreviewBase(customFilename || videoPath) : path.basename(videoPath, ext);
        let baseDir = isHttp ? (vaultRoot || utils.resolveDebridsFolder()) : path.dirname(videoPath);
        let thumbsDir = baseDir ? path.join(baseDir, '.thumbs') : null;
        try {
            if (!thumbsDir) throw new Error('no playlists folder');
            if (!fs.existsSync(thumbsDir)) {
                fs.mkdirSync(thumbsDir, { recursive: true });
            }
        } catch (e) {
            // Http previews only: no playlists folder, or one we cannot write to → a temp folder.
            if (!isHttp) throw e;
            baseDir = path.join(require('os').tmpdir(), 'vault-explorer-previews');
            thumbsDir = path.join(baseDir, '.thumbs');
            fs.mkdirSync(thumbsDir, { recursive: true });
        }
        const thumbPath = path.join(thumbsDir, `${base}.jpg`);
        const webmPath = path.join(thumbsDir, `${base}.webm`);

        console.log(`[main:generate-webm] Manual extraction requested for: ${base}`);
        try {
            await backgroundFfmpegQueue.push(() =>
                generateThumbAndPreview(videoPath, thumbPath, webmPath, event.sender, true)
            );
            const success = fs.existsSync(thumbPath) && fs.existsSync(webmPath);
            if (success) {
                return { success: true, thumbnail: thumbPath, hoverWebm: webmPath };
            } else {
                return { success: false, error: 'FFmpeg failed to create thumbnail or preview webm.' };
            }
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('schedule-idle-previews', (event, items, options = {}) => {
        if (!items || items.length === 0) return false;
        const force = Boolean(options && options.force);

        // Skip automatic preview scheduling for cloud-backed directories to prevent freezing and crashes
        const firstPath = (items[0] && items[0].path) ? items[0].path.toLowerCase() : '';
        if (firstPath.includes('icloud photos') || firstPath.includes('onedrive') ||
            firstPath.includes('icloud drive') || firstPath.includes('dropbox') ||
            firstPath.includes('google drive') || firstPath.includes('creative cloud')) {
            console.log(`[main:previews] Skipping background preview scheduling for cloud-backed folder: ${path.dirname(items[0].path)}`);
            return false;
        }

        // Queue every requested item. PreviewQueue is the actual resource bound
        // and runs at most two preview jobs concurrently.
        const candidateItems = items;
        let added = 0;

        for (const item of candidateItems) {
            try {
                if (item.type === 'video') {
                    const ext = path.extname(item.path);
                    const base = path.basename(item.path, ext);
                    const thumbsDir = path.join(path.dirname(item.path), '.thumbs');
                    if (!fs.existsSync(thumbsDir)) {
                        try { fs.mkdirSync(thumbsDir, { recursive: true }); } catch (e) { }
                    }
                    const thumbPath = path.join(thumbsDir, `${base}.jpg`);
                    const webmPath = path.join(thumbsDir, `${base}.webm`);
                    if (force || !fs.existsSync(thumbPath) || !fs.existsSync(webmPath)) {
                        if (!activeQueuePaths.has(item.path)) {
                            added++;
                            schedulePreviewGeneration(item.path, thumbPath, webmPath, force);
                        }
                    }
                }
            } catch (e) {
                console.error('[main:previews] Failed to schedule item preview:', item.path, e.message);
            }
        }
        if (added > 0) {
            totalBatchCount += added;
            const activeWin = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
            if (activeWin && !activeWin.webContents.isDestroyed()) {
                activeWin.webContents.send('generate-webm-progress', {
                    isBatchStart: true,
                    total: totalBatchCount,
                    completed: completedBatchCount
                });
            }
        }
        return true;
    });

    // Idle auto-generation batch: unlike schedule-idle-previews (fire-and-forget
    // into the background queue), this awaits each of the (up to 10) targeted
    // videos and returns a per-file success summary. The renderer's idle runner
    // uses that summary to (a) refresh ONLY these cards and (b) stop generating
    // the moment a whole batch produces nothing — instead of re-spamming the
    // same unprocessable files every cycle.
    ipcMain.handle('generate-idle-preview-batch', async (event, items) => {
        const empty = { succeeded: 0, failed: 0, skipped: false, results: [] };
        if (!Array.isArray(items) || items.length === 0) return empty;

        // Reuse the cloud-backed skip guard.
        const firstPath = (items[0] && items[0].path) ? items[0].path.toLowerCase() : '';
        if (firstPath.includes('icloud photos') || firstPath.includes('onedrive') ||
            firstPath.includes('icloud drive') || firstPath.includes('dropbox') ||
            firstPath.includes('google drive') || firstPath.includes('creative cloud')) {
            console.log(`[main:previews] Skipping idle batch for cloud-backed folder: ${path.dirname(items[0].path)}`);
            return { ...empty, skipped: true };
        }

        const batch = items.slice(0, 10).filter(i => i && i.type === 'video' && i.path);
        const results = [];
        let succeeded = 0;
        let failed = 0;

        for (const item of batch) {
            const ext = path.extname(item.path);
            const base = path.basename(item.path, ext);
            const thumbsDir = path.join(path.dirname(item.path), '.thumbs');
            const thumbPath = path.join(thumbsDir, `${base}.jpg`);
            const webmPath = path.join(thumbsDir, `${base}.webm`);

            if (!fs.existsSync(item.path)) {
                console.warn(`[main:previews] idle skip (source missing): ${base}`);
                failed++;
                results.push({ path: item.path, success: false, reason: 'source-missing' });
                continue;
            }
            // Already generated — count as success so the card can refresh, no re-encode.
            const existingThumb = fs.existsSync(thumbPath);
            const existingWebm = fs.existsSync(webmPath);
            if (existingThumb && existingWebm) {
                console.log(`[main:previews] idle already-exists: ${base}`);
                succeeded++;
                results.push({ path: item.path, success: true, thumbnail: thumbPath, hoverWebm: webmPath });
                continue;
            }

            try {
                if (!fs.existsSync(thumbsDir)) fs.mkdirSync(thumbsDir, { recursive: true });
                console.log(`[main:previews] idle generating: ${base}`);
                await generateThumbAndPreview(item.path, thumbPath, webmPath, event.sender, false, true);
                const hasThumb = fs.existsSync(thumbPath);
                const hasWebm = fs.existsSync(webmPath);
                if (hasThumb || hasWebm) {
                    console.log(`[main:previews] idle OK (thumb=${hasThumb}, webm=${hasWebm}): ${base}`);
                    succeeded++;
                    results.push({ path: item.path, success: true, thumbnail: hasThumb ? thumbPath : null, hoverWebm: hasWebm ? webmPath : null });
                } else {
                    console.warn(`[main:previews] idle incomplete output: ${base}`);
                    failed++;
                    results.push({ path: item.path, success: false, reason: 'incomplete-output' });
                }
            } catch (e) {
                console.error(`[main:previews] idle FAILED: ${base} — ${e.message}`);
                failed++;
                results.push({ path: item.path, success: false, reason: e.message });
            }
        }

        console.log(`[main:previews] Idle batch done — ${succeeded} ok, ${failed} failed of ${batch.length}.`);
        return { succeeded, failed, skipped: false, results };
    });
}

const activeImageEnhanceQueue = new Set();

async function enhanceImageThumbnail(imagePath, sender) {
    const ext = path.extname(imagePath).toLowerCase();
    const base = path.basename(imagePath, ext);
    const dir = path.dirname(imagePath);
    const thumbsDir = path.join(dir, '.thumbs');
    const outPath = path.join(thumbsDir, `${base}_enhanced.jpg`);
    const tempPath = outPath + '.tmp';

    if (fs.existsSync(outPath)) {
        utils.cleanupTemp(tempPath);
        if (sender && !sender.isDestroyed()) {
            sender.send('image-enhanced', { original: imagePath, enhanced: outPath });
        }
        return;
    }

    try {
        if (!fs.existsSync(thumbsDir)) {
            fs.mkdirSync(thumbsDir, { recursive: true });
        }
    } catch (e) {
        console.error(`[previews:enhance] Failed to create .thumbs dir: ${e.message}`);
        return;
    }
    utils.cleanupTemp(tempPath);

    // ImageMagick pipeline: adaptive-sharpen → saturation +20% → sigmoidal contrast
    const args = [
        imagePath,
        '-adaptive-sharpen', '1.25x0.75',
        '-modulate', '100,120',
        '-sigmoidal-contrast', '3x50%',
        '-quality', '88',
        tempPath
    ];

    try {
        await utils.runLowPriorityProcess('magick', args);
        if (fs.existsSync(tempPath) && fs.statSync(tempPath).size > 0) {
            if (utils.promoteTempFile(tempPath, outPath) && sender && !sender.isDestroyed()) {
                sender.send('image-enhanced', { original: imagePath, enhanced: outPath });
            }
        }
    } catch (e) {
        utils.cleanupTemp(tempPath);
        console.warn(`[previews:enhance] magick failed for ${base}: ${e.message}. Is ImageMagick installed?`);
    }
}

const IMAGE_THUMB_CONCURRENCY = 3;
const imageThumbQueue = [];
const imageThumbInFlight = new Map();
let imageThumbActive = 0;

function imageThumbPath(imagePath) {
    const base = path.basename(imagePath, path.extname(imagePath));
    return path.join(path.dirname(imagePath), '.thumbs', `${base}_thumb.jpg`);
}

async function makeImageThumb(imagePath, outPath) {
    const tempPath = outPath + '.tmp';
    try {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        utils.cleanupTemp(tempPath);
        await utils.runLowPriorityProcess('magick', [`${imagePath}[0]`, '-auto-orient', '-thumbnail', '320x320>', '-quality', '80', `jpg:${tempPath}`]);
        return utils.promoteTempFile(tempPath, outPath) ? outPath : null;
    } catch (e) {
        utils.cleanupTemp(tempPath);
        console.warn(`[previews:thumb] magick failed for ${path.basename(imagePath)}: ${e.message}`);
        return null;
    }
}

function drainImageThumbQueue() {
    while (imageThumbActive < IMAGE_THUMB_CONCURRENCY && imageThumbQueue.length) {
        const job = imageThumbQueue.shift();
        imageThumbActive++;
        job().finally(() => {
            imageThumbActive--;
            drainImageThumbQueue();
        });
    }
}

function ensureImageThumb(imagePath) {
    const outPath = imageThumbPath(imagePath);
    if (fs.existsSync(outPath)) return Promise.resolve(outPath);
    if (!imageThumbInFlight.has(imagePath)) {
        const job = new Promise((resolve) => {
            imageThumbQueue.push(() => makeImageThumb(imagePath, outPath).then(resolve));
        }).finally(() => imageThumbInFlight.delete(imagePath));
        imageThumbInFlight.set(imagePath, job);
        drainImageThumbQueue();
    }
    return imageThumbInFlight.get(imagePath);
}

function registerImageEnhanceHandler(ipcMain) {
    ipcMain.handle('ensure-image-thumb', async (_event, imagePath) => {
        if (typeof imagePath !== 'string' || !imagePath) return null;
        return ensureImageThumb(imagePath);
    });
    ipcMain.handle('enhance-image-thumbnails', async (event, imagePaths) => {
        if (!Array.isArray(imagePaths) || imagePaths.length === 0) return false;
        const candidates = imagePaths.slice(0, 60); // cap batch size
        for (const p of candidates) {
            if (activeImageEnhanceQueue.has(p)) continue;
            activeImageEnhanceQueue.add(p);
            backgroundFfmpegQueue.push(async () => {
                try {
                    await enhanceImageThumbnail(p, event.sender);
                } catch (e) {
                    console.error('[previews:enhance] Queue error:', e.message);
                } finally {
                    activeImageEnhanceQueue.delete(p);
                }
            });
        }
        return true;
    });
}

module.exports = {
    generateThumbAndPreview,
    schedulePreviewGeneration,
    registerPreviewHandlers,
    registerImageEnhanceHandler
};
