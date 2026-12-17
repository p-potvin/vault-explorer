// media.ipc.js — handles VSR upscaling subprocess wrappers, enhancements tracking, and ffprobe stream introspection.

const path = require('path');
const sidecarRecord = require('../sidecar-record');
const sceneMarkers = require('../scene-markers');
const markerLabels = require('../labels');
const { titleInfo } = require('../title-info');
const fs = require('fs');
const child_process = require('child_process');
const utils = require('../utils');
const { cleanupTemp, promoteTempFile } = utils;

function getFullProbeMetadata(filePath) {
    return new Promise((resolve) => {
        child_process.execFile('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath], (err, stdout) => {
            if (err) {
                // Not every probed file is real media (e.g. a TypeScript .ts that
                // slipped through classification) — log one quiet line, not a stack.
                console.warn(`[media.ipc:ffprobe] Not probeable: ${filePath}`);
                resolve(null);
            } else {
                try {
                    resolve(JSON.parse(stdout.trim()));
                } catch (e) {
                    resolve(null);
                }
            }
        });
    });
}

const enhancements = require('../enhancements');

function registerMediaIpc(ipcMain) {
    // Check NVEncC status & capabilities
    ipcMain.handle('nvencc-status', async () => {
        const nvencc = require('../nvencc');
        const available = nvencc.isNvenccAvailable();
        const exePath = nvencc.resolveNvenccPath();
        return { available, path: exePath };
    });

    // Scene markers: the shared `markers` list in the sidecar (src/scene-markers.js). Local files only.
    const markerPathOk = (p) => typeof p === 'string' && p && !/^https?:/i.test(p) && fs.existsSync(p);
    ipcMain.handle('scene-markers-list', async (_e, p) =>
        markerPathOk(p) ? sceneMarkers.list(p) : { success: false, error: 'not a local file', markers: [] });
    ipcMain.handle('scene-markers-add', async (_e, p, fields) =>
        markerPathOk(p) ? sceneMarkers.add(p, fields) : { success: false, error: 'not a local file' });
    ipcMain.handle('scene-markers-edit', async (_e, p, id, fields) =>
        markerPathOk(p) ? sceneMarkers.edit(p, id, fields) : { success: false, error: 'not a local file' });
    // Marker labels: vision-lab's vocabulary + custom labels (src/labels.js)
    ipcMain.handle('marker-labels-list', async () => markerLabels.list());
    ipcMain.handle('marker-labels-add', async (_e, name) => markerLabels.add(name, 'vault-explorer'));
    ipcMain.handle('scene-markers-remove', async (_e, p, id) =>
        markerPathOk(p) ? sceneMarkers.remove(p, id) : { success: false, error: 'not a local file' });

    // Detailed enhancement status / sidecar breakdown
    ipcMain.handle('get-video-enhancement-details', async (_event, filePath) => {
        if (typeof filePath !== 'string' || !filePath) {
            return { success: false, error: 'Invalid file path' };
        }
        const meta = enhancements.readSidecar(filePath);
        const state = enhancements.getState(filePath);
        return {
            success: true,
            state,
            details: meta.enhancementDetails || {},
            enhancements: meta.enhancements || {},
            enhancedPath: meta.enhancedPath || null
        };
    });

    // Custom multi-effect NVEnc enhancement pipeline
    ipcMain.handle('enhance-video-custom', async (event, opts) => {
        const filePath = typeof opts === 'string' ? opts : (opts && (opts.videoPath || opts.path));
        if (typeof filePath !== 'string' || !filePath) {
            return { success: false, error: 'Invalid file path' };
        }
        if (!fs.existsSync(filePath)) {
            return { success: false, error: `File not found: ${filePath}` };
        }

        const options = (typeof opts === 'object' && opts) ? opts : {};
        return enhancements.runAction(event, 'enhance-video', {
            videoPath: filePath,
            ...options
        });
    });

    // RTX VSR video upscaling.
    ipcMain.handle('upscale-video', async (event, opts) => {
        const filePath = typeof opts === 'string' ? opts : (opts && opts.path);
        if (typeof filePath !== 'string' || !filePath) {
            return { success: false, error: 'Invalid file path' };
        }
        if (!fs.existsSync(filePath)) {
            return { success: false, error: `File not found: ${filePath}` };
        }

        // Skip work already recorded in the sidecar.
        const state = enhancements.getState(filePath);
        if (state.video && state.enhancedPath) {
            console.log('[media.ipc:upscale] Already enhanced, skipping:', filePath);
            return { success: true, path: state.enhancedPath, skipped: true, state };
        }

        const options = (typeof opts === 'object' && opts) ? opts : {};
        return enhancements.runAction(event, 'enhance-video', {
            videoPath: filePath,
            vaultRoot: options.vaultRoot,
            quality: options.quality || 'HIGH',
            scale: options.scale || 2,
            chroma: options.chroma || 'yuv420p',
            output: options.output,
        });
    });

    // Revert enhancements — all of them, or a single named action.
    ipcMain.handle('revert-enhancements', async (_event, arg) => {
        const filePath = typeof arg === 'string' ? arg : (arg && arg.path);
        const action = (typeof arg === 'object' && arg) ? arg.action : null;
        if (typeof filePath !== 'string' || !filePath) {
            return { success: false, error: 'Invalid file path' };
        }
        return enhancements.revert(filePath, action);
    });

    // Get File Properties
    // What vault-raggae's media index knows about a file (its id, fingerprints, the scene or KFC identities it was
    // matched to): GET /v1/media/by-path on the gateway. Shown in Properties, never written into the sidecar.
    // null when the gateway is down (then skipped for 30 s) or the file is not indexed yet.
    const RAGGAE_URL = process.env.RAGGAE_URL || 'http://127.0.0.1:8750';
    let raggaeOfflineUntil = 0;
    async function raggaeByPath(filePath) {
        if (Date.now() < raggaeOfflineUntil) return null;
        try {
            const res = await fetch(`${RAGGAE_URL}/v1/media/by-path?path=${encodeURIComponent(filePath)}`,
                { headers: { 'x-vw-project': 'vault-explorer' }, signal: AbortSignal.timeout(2000) });
            if (!res.ok) return null;
            const d = await res.json();
            const names = v => (Array.isArray(v) ? v.map(x => (typeof x === 'string' ? x : x && x.name)).filter(Boolean) : []);
            return {
                vwId: d.vw_id || null,
                fingerprints: d.fingerprints || {},
                scene: d.scene ? {
                    title: d.scene.title || null, date: d.scene.date || null, studio: d.scene.studio || null,
                    performers: names(d.scene.performers), tags: names(d.scene.tags).slice(0, 12),
                } : null,
                identities: Array.isArray(d.identities) ? d.identities : [],
            };
        } catch (_) {
            raggaeOfflineUntil = Date.now() + 30000;
            return null;
        }
    }

    ipcMain.handle('get-file-properties', async (_event, filePath) => {
        const out = await readFileProperties(filePath);
        if (out && out.success && out.properties) {
            out.properties = { ...out.properties, raggae: await raggaeByPath(filePath) };
        }
        return out;
    });

    // The film or series the file is (poster, plot, cast), asked for once Properties is open so it never delays it.
    ipcMain.handle('get-title-info', async (_event, filePath) => {
        if (typeof filePath !== 'string' || !filePath || Date.now() < raggaeOfflineUntil) return null;
        try {
            return await titleInfo(filePath, { base: RAGGAE_URL });
        } catch (_) {
            raggaeOfflineUntil = Date.now() + 30000;
            return null;
        }
    });

    async function readFileProperties(filePath) {
        if (typeof filePath !== 'string' || !fs.existsSync(filePath)) {
            return { success: false, error: 'File not found' };
        }
        try {
            const stats = fs.statSync(filePath);
            const ext = path.extname(filePath).toLowerCase();
            // what the file itself says: never stored (a sidecar's absolute path was wrong after any move)
            const fromFile = {
                name: path.basename(filePath), path: filePath, size: stats.size,
                created: stats.birthtime, modified: stats.mtime, type: ext,
            };

            // 1. The sidecar already holds the probe (a v2 record written by vault-raggae alone has only its
            //    envelope: probe then)
            const cached = sidecarRecord.read(filePath).record;
            if (cached.hasVideo !== undefined || cached.duration) {
                return { success: true, properties: { ...cached, ...fromFile } };
            }

            // 2. Fetch fresh properties
            const baseProps = {
                name: path.basename(filePath),
                path: filePath,
                size: stats.size,
                created: stats.birthtime,
                modified: stats.mtime,
                type: ext,
                width: null,
                height: null,
                duration: null,
                codec: null,
                bitrate: null,
                audioCodec: null,
                channels: null,
                sampleRate: null,
                fps: null,
                hasAudio: false,
                hasVideo: false,
                enhancements: { audio: false, video: false, subtitles: [], translation: [] }
            };

            if (['.mp4', '.mkv', '.avi', '.mov', '.webm', '.ts', '.wmv'].includes(ext)) {
                const probeData = await getFullProbeMetadata(filePath);
                if (probeData) {
                    if (probeData.format) {
                        baseProps.duration = parseFloat(probeData.format.duration) || null;
                        baseProps.bitrate = parseInt(probeData.format.bit_rate) || null;
                    }
                    if (Array.isArray(probeData.streams)) {
                        const videoStream = probeData.streams.find(s => s.codec_type === 'video');
                        baseProps.hasVideo = !!videoStream;
                        if (videoStream) {
                            baseProps.width = videoStream.width || null;
                            baseProps.height = videoStream.height || null;
                            baseProps.codec = videoStream.codec_name || null;
                            if (videoStream.r_frame_rate) {
                                const parts = videoStream.r_frame_rate.split('/');
                                if (parts.length === 2 && parseFloat(parts[1]) > 0) {
                                    baseProps.fps = Math.round((parseFloat(parts[0]) / parseFloat(parts[1])) * 100) / 100;
                                } else {
                                    baseProps.fps = parseFloat(videoStream.r_frame_rate) || null;
                                }
                            }
                        }
                        const audioStream = probeData.streams.find(s => s.codec_type === 'audio');
                        baseProps.hasAudio = !!audioStream;
                        if (audioStream) {
                            baseProps.audioCodec = audioStream.codec_name || null;
                            baseProps.channels = audioStream.channels || null;
                            baseProps.sampleRate = parseInt(audioStream.sample_rate) || null;
                        }
                    }

                    // Save the probe in the v2 record (this app's keys only; the rest of the sidecar is kept)
                    sidecarRecord.update(filePath, baseProps);
                }
            }

            return { success: true, properties: baseProps };
        } catch (e) {
            return { success: false, error: e.message };
        }
    }

    // Streaming Upscale (Real-time AI upscaling with MediaSource)
    let upscaleStreamProcess = null;
    let upscaleStreamEvent = null;

    ipcMain.handle('upscale-stream-start', async (event, { videoPath, startTime, quality, scale, bitrate, chroma }) => {
        console.log('[media.ipc:upscale-stream] Starting RTX VSR real-time stream for:', videoPath, 'from time:', startTime);

        // Kill any existing process
        if (upscaleStreamProcess) {
            try { upscaleStreamProcess.kill('SIGKILL'); } catch (e) { }
            upscaleStreamProcess = null;
        }
        upscaleStreamEvent = event;

        if (typeof videoPath !== 'string' || !fs.existsSync(videoPath)) {
            return { success: false, error: 'File not found' };
		}
		
        const pythonPath = utils.getRobustPythonExe();
        const scriptPath = utils.resolveScriptPath('rtx_vsr_stream.py');

        const args = [
            scriptPath,
            'stream',
            videoPath,
            '--start-time', String(startTime || 0),
            '--quality', quality || 'HIGH',
            '--scale', scale || '2',
            '--bitrate', bitrate || '12M',
            '--chroma', chroma || 'yuv420p',
        ];

        console.log(`[media.ipc:upscale-stream] Spawning: ${pythonPath} ${args.join(' ')}`);

        try {
            const env = utils.getPythonEnv({ PYTHONUNBUFFERED: '1' });
            const proc = child_process.spawn(pythonPath, args, {
                windowsHide: true,
                // Ensure binary stdout is not mangled
                env,
            });
            upscaleStreamProcess = proc;

            const sendStatus = (type, data = {}) => {
                if (event.sender && !event.sender.isDestroyed()) {
                    event.sender.send('upscale-status', { type, ...data });
                }
            };

            // Send initial status with source dimensions
            const probe = await getFullProbeMetadata(videoPath);
            let srcW = 0, srcH = 0;
            if (probe && Array.isArray(probe.streams)) {
                const vStream = probe.streams.find(s => s.codec_type === 'video');
                if (vStream) {
                    srcW = vStream.width || 0;
                    srcH = vStream.height || 0;
                }
            }
            sendStatus('init', {
                width: srcW,
                height: srcH,
                fps: probe && probe.streams ? 30 : 0,
                label: 'RTX VSR initializing…',
            });

            let frameCount = 0;

            // Forward MP4 chunks from Python stdout to renderer
            proc.stdout.on('data', (data) => {
                if (event.sender && !event.sender.isDestroyed()) {
                    frameCount++;
                    // Send the chunk as a Node Buffer (will be serialized to ArrayBuffer)
                    event.sender.send('upscale-chunk', {
                        chunk: frameCount,
                        buffer: data,
                    });
                }
            });

            let stderrBuffer = '';
            proc.stderr.on('data', (data) => {
                const str = data.toString();
                stderrBuffer += str;
                // Log VSR progress lines to console
                const lines = str.split(/\r?\n/);
                for (const line of lines) {
                    if (line.trim()) {
                        console.log(`[rtx-vsr] ${line.trim()}`);
                    }
                }
                // Report processing status based on frame count in stderr
                const match = str.match(/Processed (\d+) frames/);
                if (match) {
                    const frames = parseInt(match[1], 10);
                    sendStatus('processing', { chunk: frames, label: `RTX VSR · ${frames} frames` });
                }
            });

            proc.on('close', (code) => {
                console.log(`[media.ipc:upscale-stream] RTX VSR stream exited with code ${code}`);
                upscaleStreamProcess = null;
                upscaleStreamEvent = null;
                if (code === 0 || code === null) {
                    sendStatus('done');
                } else {
                    sendStatus('chunk-error', { error: stderrBuffer.trim() || `RTX VSR exited with code ${code}` });
                }
            });

            proc.on('error', (err) => {
                console.error('[media.ipc:upscale-stream] Process error:', err);
                sendStatus('chunk-error', { error: err.message });
            });

            return { success: true };
        } catch (err) {
            console.error('[media.ipc:upscale-stream] Failed to start:', err);
            return { success: false, error: err.message };
        }
    });

    ipcMain.handle('upscale-stream-stop', async () => {
        console.log('[media.ipc:upscale-stream] Stopping RTX VSR stream...');

        if (upscaleStreamProcess) {
            try {
                // On Windows SIGKILL doesn't exist; use kill() which terminates the tree
                upscaleStreamProcess.kill('SIGKILL');
            } catch (e) {
                try { upscaleStreamProcess.kill(); } catch (e2) { }
            }
            upscaleStreamProcess = null;
            upscaleStreamEvent = null;
        }

        return { success: true };
    });

    // ---------------------------------------------------------------------------
    // YouTube direct stream extraction (replaces fragile iframe embedding)
    // Uses yt-dlp to get the actual video file URL, bypassing all embedding
    // restrictions, CORS issues, and error 152/150/101.
    // ---------------------------------------------------------------------------
    const ytUrlCache = new Map();

    ipcMain.handle('retired-media-url', async (_event, videoId) => {
        if (!videoId || typeof videoId !== 'string') {
            return { success: false, error: 'Invalid video ID' };
        }
        if (ytUrlCache.has(videoId)) {
            console.log(`[media.ipc:youtube] Returning cached stream URL for ${videoId}`);
            return { success: true, url: ytUrlCache.get(videoId) };
        }
        const ytDlp = utils.resolveToolPath('yt-dlp.exe') || 'yt-dlp';
        const url = `https://www.youtube.com/watch?v=${videoId}`;
        // Request progressive combined formats (22 for 720p, 18 for 360p) for native <video> tag playback
        const args = ['--format', '22/18/best', '--no-playlist', '--no-warnings', '--no-check-certificates', '--extractor-args', 'youtube:player_client=android,web', '--get-url', url];
        console.log(`[media.ipc:youtube] Extracting stream URL via yt-dlp for ${videoId}`);
        return new Promise((resolve) => {
            const proc = child_process.spawn(ytDlp, args, {
                windowsHide: true,
                env: { ...process.env },
            });
            let stdout = '';
            let stderr = '';
            proc.stdout.on('data', (d) => { stdout += d.toString(); });
            proc.stderr.on('data', (d) => { stderr += d.toString(); });
            proc.on('close', (code) => {
                const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
                const streamUrl = lines[lines.length - 1];
                if (code === 0 && streamUrl && streamUrl.startsWith('http')) {
                    console.log(`[media.ipc:youtube] Extracted stream URL for ${videoId}`);
                    if (ytUrlCache.size > 100) {
                        const firstKey = ytUrlCache.keys().next().value;
                        ytUrlCache.delete(firstKey);
                    }
                    ytUrlCache.set(videoId, streamUrl);
                    resolve({ success: true, url: streamUrl });
                } else {
                    console.warn(`[media.ipc:youtube] yt-dlp failed for ${videoId}:`, stderr.trim() || `exit ${code}`);
                    resolve({ success: false, error: stderr.trim() || `yt-dlp exited ${code}` });
                }
            });
            proc.on('error', (err) => {
                console.error(`[media.ipc:youtube] yt-dlp spawn error:`, err.message);
                resolve({ success: false, error: err.message });
            });
        });
    });

    // ---------------------------------------------------------------------------
    // AI Image Enhancement — RealESRGAN super-resolution (ncnn-vulkan)
    //
    // The engine and its models are vault-commander's (cli/utils), the same ones
    // `vw realesrgan-enhance` runs. Nothing AI is bundled with Vault Explorer.
    // ---------------------------------------------------------------------------
    function findUpscaler() {
        const cliDirs = [
            process.env.VW_CLI,
            path.join(__dirname, '..', '..', '..', 'vault-commander', 'cli'),
            path.join(require('os').homedir(), 'Desktop', 'Github Repos', 'vault-commander', 'cli'),
        ].filter(Boolean);
        for (const cliDir of cliDirs) {
            const exe = path.join(cliDir, 'utils', 'realesrgan-ncnn-vulkan.exe');
            if (fs.existsSync(exe)) {
                return { exe, modelsDir: path.join(cliDir, 'utils', 'models', 'upscalers') };
            }
        }
        return null;
    }

    // ncnn loads a <name>.param + <name>.bin pair. The upscalers folder also
    // holds .safetensors checkpoints (Nomos DAT, RealWebPhoto) that ncnn cannot
    // read, so those are never picked.
    function pickNcnnModel(modelsDir) {
        let files = [];
        try { files = fs.readdirSync(modelsDir); } catch (_) { return null; }
        const pairs = files
            .filter((f) => f.endsWith('.param') && files.includes(f.replace(/\.param$/, '.bin')))
            .map((f) => f.replace(/\.param$/, ''));
        return pairs.includes('realesrgan-x4plus') ? 'realesrgan-x4plus' : (pairs[0] || null);
    }

    ipcMain.handle('enhance-image-realesrgan', async (_event, filePath) => {
        if (typeof filePath !== 'string' || !fs.existsSync(filePath)) {
            return { success: false, error: 'File not found' };
        }

        const ext = path.extname(filePath);
        const baseName = path.basename(filePath, ext);
        const dir = path.dirname(filePath);
        const enhancedDir = path.join(dir, '.enhanced');
        const outputPath = path.join(enhancedDir, `${baseName}_realesrgan${ext}`);
        // realesrgan-ncnn-vulkan picks the output format from the extension and
        // rejects `.png.tmp` ("invalid outputpath extension type"), so the temp
        // file keeps the real extension.
        const tempPath = path.join(enhancedDir, `${baseName}_realesrgan.partial${ext}`);

        if (fs.existsSync(outputPath)) {
            cleanupTemp(tempPath);
            return { success: true, path: outputPath, skipped: true };
        }

        const upscaler = findUpscaler();
        if (!upscaler) {
            return { success: false, error: 'Real-ESRGAN not found: clone vault-commander beside Vault Explorer, or set VW_CLI to its cli folder' };
        }
        const modelName = pickNcnnModel(upscaler.modelsDir);
        if (!modelName) {
            return { success: false, error: `No ncnn upscaler model (.param + .bin) in ${upscaler.modelsDir}` };
        }
        const toolPath = upscaler.exe;
        const modelsDir = upscaler.modelsDir;
        const toolsDir = path.dirname(toolPath);

        if (!fs.existsSync(enhancedDir)) {
            fs.mkdirSync(enhancedDir, { recursive: true });
        }
        cleanupTemp(tempPath);

        try {
            await new Promise((resolve, reject) => {
                const args = ['-i', filePath, '-o', tempPath, '-n', modelName, '-g', '0', '-m', modelsDir];
                const proc = child_process.spawn(toolPath, args, { cwd: toolsDir, windowsHide: true });
                let stderr = '';
                proc.stderr.on('data', (d) => { stderr += d.toString(); });
                proc.on('close', (code) => {
                    if (code === 0 && fs.existsSync(tempPath) && fs.statSync(tempPath).size > 0) {
                        resolve();
                    } else {
                        reject(new Error(stderr.trim() || `realesrgan exited with code ${code}`));
                    }
                });
                proc.on('error', reject);
            });
            if (!promoteTempFile(tempPath, outputPath)) {
                return { success: false, error: 'Failed to promote RealESRGAN temp output to final path' };
            }
            return { success: true, path: outputPath };
        } catch (e) {
            cleanupTemp(tempPath);
            return { success: false, error: e.message };
        }
    });

    // ---------------------------------------------------------------------------
    // AI Image Enhancement — ImageMagick effects (denoise, edge-detect)
    // ---------------------------------------------------------------------------
    ipcMain.handle('enhance-image-magick', async (_event, { path: filePath, operation }) => {
        if (typeof filePath !== 'string' || !fs.existsSync(filePath)) {
            return { success: false, error: 'File not found' };
        }
        if (!operation || typeof operation !== 'string') {
            return { success: false, error: 'Missing operation parameter' };
        }

        const ext = path.extname(filePath);
        const baseName = path.basename(filePath, ext);
        const dir = path.dirname(filePath);
        const enhancedDir = path.join(dir, '.enhanced');
        const opLabel = operation === 'edge' ? 'edge' : 'denoise';
        const outputPath = path.join(enhancedDir, `${baseName}_${opLabel}${ext}`);
        const tempPath = outputPath + '.tmp';

        if (fs.existsSync(outputPath)) {
            cleanupTemp(tempPath);
            return { success: true, path: outputPath, skipped: true };
        }

        if (!fs.existsSync(enhancedDir)) {
            fs.mkdirSync(enhancedDir, { recursive: true });
        }
        cleanupTemp(tempPath);

        let magickArgs;
        if (operation === 'denoise') {
            magickArgs = [filePath, '-statistic', 'Median', '3', tempPath];
        } else if (operation === 'edge') {
            magickArgs = [filePath, '-edge', '1', tempPath];
        } else {
            return { success: false, error: `Unknown operation: ${operation}` };
        }

        try {
            await new Promise((resolve, reject) => {
                const proc = child_process.spawn('magick', magickArgs, { windowsHide: true });
                let stderr = '';
                proc.stderr.on('data', (d) => { stderr += d.toString(); });
                proc.on('close', (code) => {
                    if (code === 0 && fs.existsSync(tempPath) && fs.statSync(tempPath).size > 0) {
                        resolve();
                    } else {
                        reject(new Error(stderr.trim() || `magick exited with code ${code}`));
                    }
                });
                proc.on('error', reject);
            });
            if (!promoteTempFile(tempPath, outputPath)) {
                return { success: false, error: 'Failed to promote ImageMagick temp output to final path' };
            }
            return { success: true, path: outputPath };
        } catch (e) {
            cleanupTemp(tempPath);
            return { success: false, error: e.message };
        }
    });

}

module.exports = {
    registerMediaIpc
};
