const child_process = require('child_process');
const { execFile, spawn } = child_process;
const fs = require('fs');
const path = require('path');
const os = require('os');

// Helper to get system memory info on Windows using Get-CimInstance Win32_OperatingSystem
function getSystemMemoryInfo() {
    if (process.platform !== 'win32') {
        return { total: 0, free: 0, usedPercent: 0 };
    }

    try {
        const result = child_process.execFileSync(
            'powershell.exe',
            ['-NoProfile', '-Command', '$m = Get-CimInstance Win32_OperatingSystem; "$($m.FreePhysicalMemory) $($m.TotalVisibleMemorySize)"'],
            { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
        );
        const parts = result.trim().split(/\s+/);
        if (parts.length >= 2) {
            const freeMem = parseInt(parts[0], 10);
            const totalMem = parseInt(parts[1], 10);
            if (totalMem > 0) {
                const used = totalMem - freeMem;
                const usedPercent = Math.round((used / totalMem) * 100);
                return { total: totalMem, free: freeMem, usedPercent, used };
            }
        }
    } catch (e) {
        console.warn('[memory] Could not get Windows memory info via Get-CimInstance:', e.message);
    }

    // Fallback: use Node.js os module (less accurate but works)
    const total = os.totalmem();
    const free = os.freemem();
    const used = total - free;
    const usedPercent = Math.round((used / total) * 100);
    return { total, free, used, usedPercent };
}

const activeSubprocesses = new Set();
const originalSpawn = child_process.spawn;
child_process.spawn = function () {
    const proc = originalSpawn.apply(this, arguments);
    activeSubprocesses.add(proc);
    const clean = () => { activeSubprocesses.delete(proc); };
    proc.on('close', clean);
    proc.on('exit', clean);
    proc.on('error', clean);
    return proc;
};

const originalExecFile = child_process.execFile;
child_process.execFile = function () {
    const proc = originalExecFile.apply(this, arguments);
    activeSubprocesses.add(proc);
    const clean = () => { activeSubprocesses.delete(proc); };
    proc.on('close', clean);
    proc.on('exit', clean);
    proc.on('error', clean);
    return proc;
};

const originalExec = child_process.exec;
child_process.exec = function () {
    const proc = originalExec.apply(this, arguments);
    activeSubprocesses.add(proc);
    const clean = () => { activeSubprocesses.delete(proc); };
    proc.on('close', clean);
    proc.on('exit', clean);
    proc.on('error', clean);
    return proc;
};

// On Windows proc.kill('SIGKILL') only signals the immediate child — any
// grandchild process (ffmpeg's helpers, Python's spawned workers) is left
// orphaned and shows up as "Vault Explorer is still running" zombies.
// taskkill /T /F walks the process tree and terminates every descendant.
function _killTree(proc) {
    if (!proc || !proc.pid || proc.killed) return;
    try {
        if (process.platform === 'win32') {
            originalSpawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
        } else {
            try { process.kill(-proc.pid, 'SIGKILL'); } catch (_) { proc.kill('SIGKILL'); }
        }
    } catch (e) {
        try { proc.kill('SIGKILL'); } catch (_) { }
    }
}

function killAllActiveSubprocesses() {
    console.log(`[main:cleanup] Killing ${activeSubprocesses.size} subprocess trees and ${activeFfmpegProcesses.size} FFmpeg trees...`);
    for (const proc of activeSubprocesses) _killTree(proc);
    activeSubprocesses.clear();
    for (const proc of activeFfmpegProcesses) _killTree(proc);
    activeFfmpegProcesses.clear();
    activeFfmpegCount = 0;
    ffmpegWaitQueue.length = 0;
}

function killAllFfmpegProcesses() {
    console.log(`[main:ffmpeg] Force killing ${activeFfmpegProcesses.size} FFmpeg process trees...`);
    for (const proc of activeFfmpegProcesses) {
        _killTree(proc);
        console.log(`[main:ffmpeg] Killed FFmpeg tree PID: ${proc.pid}`);
    }
    activeFfmpegProcesses.clear();
    activeFfmpegCount = 0;
    ffmpegWaitQueue.length = 0;
}

// Windows priority constants
const PRIORITY_BELOW_NORMAL = process.platform === 'win32' ? 16 : 0;

// Track all FFmpeg processes for cleanup
const activeFfmpegProcesses = new Set();

// Max concurrent FFmpeg threads
const MAX_FFMPEG_THREADS = 4;
let activeFfmpegCount = 0;
const ffmpegWaitQueue = [];

function runLowPriorityProcess(command, args) {
    return new Promise((resolve, reject) => {
        // Queue system for limiting concurrent FFmpeg processes
        if (command.toLowerCase().includes('ffmpeg') || command.toLowerCase().includes('ffprobe')) {
            // Check system memory before starting FFmpeg to prevent crashes
            const memInfo = getSystemMemoryInfo();
            if (memInfo.usedPercent > 80) {
                const errMsg = `Aborting FFmpeg process: System memory usage at ${memInfo.usedPercent}% (threshold: 80%)`;
                console.warn('[ffmpeg] ' + errMsg);

                // Kill all existing FFmpeg processes to free up memory
                killAllFfmpegProcesses();

                reject(new Error(errMsg));
                return;
            }

            // TODO: Future enhancement - use GPU acceleration (NVENC/QSV/AMF) when available
            // This would require detecting GPU hardware and modifying ffmpeg command arguments

            if (activeFfmpegCount >= MAX_FFMPEG_THREADS) {
                // Add to wait queue
                ffmpegWaitQueue.push({ command, args, resolve, reject });
                return;
            }
            activeFfmpegCount++;
        }

        // Auto-resolve full path if command is ffmpeg or ffprobe and they aren't on PATH
        let execCmd = command;
        if (command === 'ffmpeg') {
            execCmd = getFFmpegPath();
        } else if (command === 'ffprobe') {
            execCmd = getFFmpegPath().replace('ffmpeg.exe', 'ffprobe.exe').replace('ffmpeg', 'ffprobe');
        }

        const child = spawn(execCmd, args, { windowsHide: true });

        // Track FFmpeg processes
        if (command.toLowerCase().includes('ffmpeg') || command.toLowerCase().includes('ffprobe')) {
            activeFfmpegProcesses.add(child);
        }

        // Set priority to BELOW NORMAL
        try {
            if (process.platform === 'win32') {
                // Use below-normal priority (16) for better performance than idle (19)
                os.setPriority(child.pid, PRIORITY_BELOW_NORMAL);
            } else {
                // On Unix-like systems, use nice value
                child.unref(); // Allow process to exit if parent exits
            }
        } catch (e) {
            console.log("Failed to set process priority:", e.message);
        }

        let stderr = '';
        child.stderr.on('data', (data) => { stderr += data.toString(); });

        const cleanup = () => {
            if (command.toLowerCase().includes('ffmpeg') || command.toLowerCase().includes('ffprobe')) {
                activeFfmpegProcesses.delete(child);
                activeFfmpegCount--;
                // Process next in queue if available
                if (ffmpegWaitQueue.length > 0 && activeFfmpegCount < MAX_FFMPEG_THREADS) {
                    const next = ffmpegWaitQueue.shift();
                    runLowPriorityProcess(next.command, next.args).then(next.resolve).catch(next.reject);
                }
            }
        };

        child.on('close', (code) => {
            cleanup();
            if (code === 0) resolve();
            else reject(new Error(`Command ${command} failed with exit code ${code}. Stderr: ${stderr}`));
        });
        child.on('exit', () => {
            cleanup();
        });
        child.on('error', (err) => {
            cleanup();
            reject(err);
        });

        // Add timeout to prevent hanging processes (30 minutes max)
        const timeout = setTimeout(() => {
            cleanup();
            reject(new Error(`Command ${command} timed out after 30 minutes`));
            try {
                child.kill('SIGKILL');
            } catch (e) { }
        }, 30 * 60 * 1000);

        // Clear timeout on successful completion
        const clearTimeoutOnSuccess = () => clearTimeout(timeout);
        child.on('close', clearTimeoutOnSuccess);
        child.on('exit', clearTimeoutOnSuccess);
        child.on('error', clearTimeoutOnSuccess);
    });
}

function addNvidiaHwAccel(args) {
    const gpuArgs = [...args];
    // -hwaccel is an input option, so it must precede each -i for multi-input
    // preview concat jobs as well as ordinary single-input jobs.
    for (let index = gpuArgs.length - 1; index >= 0; index--) {
        if (gpuArgs[index] === '-i') gpuArgs.splice(index, 0, '-hwaccel', 'cuda');
    }
    return gpuArgs;
}

async function runFfmpegWithNvidiaFallback(args) {
    const gpuArgs = addNvidiaHwAccel(args);
    try {
        return await runLowPriorityProcess('ffmpeg', gpuArgs);
    } catch (gpuError) {
        console.warn('[ffmpeg] NVIDIA acceleration unavailable or unsupported; retrying on CPU:', gpuError.message);
        return runLowPriorityProcess('ffmpeg', args);
    }
}

function getVideoDuration(videoPath) {
    return new Promise((resolve) => {
        const ffprobe = getFFmpegPath().replace('ffmpeg.exe', 'ffprobe.exe').replace('ffmpeg', 'ffprobe');
        execFile(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath], (err, stdout) => {
            if (err) resolve(0);
            else {
                const dur = parseFloat(stdout.trim());
                resolve(isNaN(dur) ? 0 : dur);
            }
        });
    });
}

function checkAudioStream(videoPath) {
    return new Promise((resolve) => {
        const ffprobe = getFFmpegPath().replace('ffmpeg.exe', 'ffprobe.exe').replace('ffmpeg', 'ffprobe');
        execFile(ffprobe, ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath], (_err, stdout) => {
            resolve(!!stdout.trim());
        });
    });
}

function getVideoMetadata(videoPath) {
    return new Promise((resolve) => {
        const ffprobe = getFFmpegPath().replace('ffmpeg.exe', 'ffprobe.exe').replace('ffmpeg', 'ffprobe');
        execFile(ffprobe, [
            '-v', 'error',
            '-show_entries', 'format=duration',
            '-show_entries', 'stream=codec_type,duration',
            '-of', 'json',
            videoPath
        ], (err, stdout) => {
            let hasAudio = false;
            let hasVideo = false;
            let duration = 0;

            if (err) {
                resolve({ hasAudio, hasVideo, duration });
                return;
            }

            try {
                const data = JSON.parse(stdout);
                if (data.format && data.format.duration) {
                    duration = parseFloat(data.format.duration);
                }

                let videoDuration = 0;
                let audioDuration = 0;

                if (data.streams) {
                    for (const stream of data.streams) {
                        if (stream.codec_type === 'video') {
                            hasVideo = true;
                            if (stream.duration) {
                                videoDuration = parseFloat(stream.duration);
                            }
                        } else if (stream.codec_type === 'audio') {
                            hasAudio = true;
                            if (stream.duration) {
                                audioDuration = parseFloat(stream.duration);
                            }
                        }
                    }
                }

            } catch (e) {
                console.error("[main:metadata] Failed to parse ffprobe output:", e);
            }

            resolve({ hasAudio, hasVideo, duration });
        });
    });
}

function validateVideoSamples(videoPath, duration = 0) {
    const normalizedDuration = Number(duration) || 0;
    const sampleTimes = [...new Set([
        0,
        normalizedDuration > 2 ? normalizedDuration / 2 : 0,
        normalizedDuration > 2 ? normalizedDuration - 2 : 0,
    ].map((time) => Math.max(0, Number(time.toFixed(2)))))];
    const decodeSample = (sampleTime) => new Promise((resolve) => {
        runFfmpegWithNvidiaFallback([
            '-v', 'error', '-xerror',
            '-err_detect', 'crccheck+bitstream+buffer',
            '-ss', sampleTime.toFixed(2), '-i', videoPath,
            '-t', '2', '-map', '0:v:0', '-an', '-sn', '-dn',
            '-f', 'null', '-'
        ]).then(
            () => resolve({ isValid: true, reason: null, sampleTime }),
            (error) => resolve({ isValid: false, reason: String(error.message || 'Video sample decode failed').trim(), sampleTime })
        );
    });

    return (async () => {
        for (const sampleTime of sampleTimes) {
            const result = await decodeSample(sampleTime);
            if (!result.isValid) return { ...result, samplesChecked: sampleTimes.indexOf(sampleTime) + 1 };
        }
        return { isValid: true, reason: null, sampleTime: null, samplesChecked: sampleTimes.length };
    })();
}

function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

class PriorityQueue {
    constructor() {
        this.queue = [];
        this.running = false;
    }
    push(task) {
        this.queue.push(task);
        this.runNext();
    }
    async runNext() {
        if (this.running || this.queue.length === 0) return;
        this.running = true;
        const task = this.queue.shift();
        try {
            await task();
        } catch (e) {
            console.error("Queue task error:", e);
        }
        this.running = false;
        this.runNext();
    }
}

function resolveUnpackedPathFrom(baseDir, resourcesPath, ...segments) {
    const normalizedBase = String(baseDir || '');
    const isAsar = /(?:^|[\\/])app\.asar(?:[\\/]|$)/i.test(normalizedBase);
    if (isAsar) {
        if (resourcesPath) {
            const candidate = path.join(resourcesPath, 'app.asar.unpacked', ...segments);
            if (fs.existsSync(candidate)) return candidate;
        }
        const candidate = path.join(normalizedBase, '..', ...segments)
            .replace(/(app\.asar)(?=[\\/]|$)/i, 'app.asar.unpacked');
        if (fs.existsSync(candidate)) return candidate;
        // Never return an app.asar virtual path to an external OS process.
        return resourcesPath
            ? path.join(resourcesPath, 'app.asar.unpacked', ...segments)
            : candidate;
    }
    return path.join(normalizedBase, '..', ...segments);
}

function resolveUnpackedPath(...segments) {
    return resolveUnpackedPathFrom(__dirname, process.resourcesPath, ...segments);
}

function resolvePwshScriptPath(scriptName) {
    if (typeof scriptName === 'string' && path.isAbsolute(scriptName) && fs.existsSync(scriptName)) {
        return scriptName;
    }
    return resolveUnpackedPath('scripts', 'pwsh', scriptName);
}

function resolveScriptPath(scriptName) {
    const fs = require('fs');
    const path = require('path');
    if (typeof scriptName === 'string' && path.isAbsolute(scriptName) && fs.existsSync(scriptName)) {
        return scriptName;
    }
    return resolveUnpackedPath('python-scripts', scriptName);
}

function resolveToolsDir(...segments) {
    return resolveUnpackedPath('tools', ...segments);
}

function resolveToolPath(...segments) {
    const fs = require('fs');
    const path = require('path');
    const primary = resolveToolsDir(...segments);
    if (fs.existsSync(primary)) return primary;

    // Check process.resourcesPath
    if (process.resourcesPath) {
        const prod = path.join(process.resourcesPath, 'app.asar.unpacked', 'tools', ...segments);
        if (fs.existsSync(prod)) return prod;
        const resPath = path.join(process.resourcesPath, 'tools', ...segments);
        if (fs.existsSync(resPath)) return resPath;
    }

    // Check dev fallback
    const dev = path.join(__dirname, '..', 'tools', ...segments);
    if (fs.existsSync(dev)) return dev;

    return primary;
}

function getRobustPythonExe() {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');

    if (process.env.VW_PYTHON_EXE && fs.existsSync(process.env.VW_PYTHON_EXE)) {
        return process.env.VW_PYTHON_EXE;
    }
    if (process.env.PYTHON_PATH && fs.existsSync(process.env.PYTHON_PATH)) {
        return process.env.PYTHON_PATH;
    }

    const searchBases = [];

    // 1. Current workspace / repo venv
    searchBases.push(path.join(__dirname, '..', '.venv'));
    searchBases.push(path.join(__dirname, '..', 'venv'));

    // 2. Relative to process.resourcesPath or execPath in packaged apps
    if (process.resourcesPath) {
        searchBases.push(path.join(process.resourcesPath, 'app.asar.unpacked', '.venv'));
        searchBases.push(path.join(process.resourcesPath, '.venv'));
        searchBases.push(path.join(process.resourcesPath, '..', '.venv'));
        searchBases.push(path.join(process.resourcesPath, '..', '..', 'vault-explorer', '.venv'));
    }
    if (process.execPath) {
        const execDir = path.dirname(process.execPath);
        searchBases.push(path.join(execDir, '.venv'));
        searchBases.push(path.join(execDir, 'resources', '.venv'));
        searchBases.push(path.join(execDir, '..', '.venv'));
    }

    // 3. Sibling structure & clean base
    let baseDir = __dirname;
    if (baseDir.includes('app.asar')) {
        const cleanBase = baseDir.substring(0, baseDir.indexOf('app.asar'));
        searchBases.push(path.join(cleanBase, 'app.asar.unpacked', '.venv'));
        searchBases.push(path.join(cleanBase, '.venv'));
        searchBases.push(path.join(cleanBase, '..', 'vault-explorer', '.venv'));
        searchBases.push(path.join(cleanBase, '..', '.venv'));
    }

    // 4. Common system installs
    const homeDir = os.homedir();
    searchBases.push(path.join(homeDir, 'AppData', 'Local', 'Programs', 'Python', 'Python312'));
    searchBases.push(path.join(homeDir, 'AppData', 'Local', 'Python', 'bin'));
    searchBases.push('C:\\Python312');
    searchBases.push('C:\\Program Files\\Python312');

    for (const vPath of searchBases) {
        if (!vPath) continue;
        if (process.platform === 'win32') {
            const winVenv = path.join(vPath, 'Scripts', 'python.exe');
            if (fs.existsSync(winVenv)) return winVenv;
            const directWin = path.join(vPath, 'python.exe');
            if (fs.existsSync(directWin)) return directWin;
        } else {
            const unixVenv = path.join(vPath, 'bin', 'python');
            if (fs.existsSync(unixVenv)) return unixVenv;
            const directUnix = path.join(vPath, 'python');
            if (fs.existsSync(directUnix)) return directUnix;
        }
    }

    return 'python';
}

function getPythonEnv(extraEnv = {}) {
    const path = require('path');
    const os = require('os');
    const pythonScriptsDir = resolveUnpackedPath('python-scripts');
    const appUnpackedDir = path.resolve(pythonScriptsDir, '..');
    const toolsDir = resolveToolsDir();
    const ffmpegPath = getFFmpegPath();
    const ffmpegDir = path.dirname(ffmpegPath);

    const env = { ...process.env, ...extraEnv };

    // Build robust PYTHONPATH ensuring both python-scripts and root packages (like vault_explorer) are accessible
    const pyPaths = [
        pythonScriptsDir,
        appUnpackedDir,
        env.PYTHONPATH
    ].filter(Boolean);
    env.PYTHONPATH = pyPaths.join(path.delimiter);

    // Build robust PATH including tools and ffmpeg (preserve Windows `Path` key if present)
    const existingPath = env.PATH || env.Path || '';
    delete env.Path;
    const paths = [
        toolsDir,
        ffmpegDir,
        existingPath
    ].filter(Boolean);
    env.PATH = paths.join(path.delimiter);

    // Ensure UTF-8 & Protobuf compatibility
    env.PYTHONUTF8 = '1';
    env.PYTHONIOENCODING = 'utf-8';
    env.PROTOCOL_BUFFERS_PYTHON_IMPLEMENTATION = 'python';

    // Model directories
    let userData = null;
    try {
        const { app } = require('electron');
        if (app && typeof app.getPath === 'function') {
            userData = app.getPath('userData');
        }
    } catch (_) { }
    if (!userData) {
        userData = path.join(os.homedir(), 'AppData', 'Roaming', 'vault-explorer');
    }

    env.VAULT_MODEL_DIR = path.join(userData, 'models');
    env.VW_MODEL_STORE = path.join(toolsDir, 'models');

    return env;
}

function getFFmpegPath() {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');

    const homeDir = os.homedir();
    const searchPaths = [
        // WinGet shims (common on modern Windows installs)
        path.join(homeDir, 'AppData', 'Local', 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
        // Standard install locations
        'C:\\ffmpeg\\bin\\ffmpeg.exe',
        'C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe',
        'C:\\Program Files (x86)\\ffmpeg\\bin\\ffmpeg.exe',
        path.join(process.env['ProgramW6432'] || 'C:\\Program Files', 'ffmpeg', 'bin', 'ffmpeg.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'ffmpeg', 'bin', 'ffmpeg.exe'),
        // Scoop / Chocolatey common paths
        path.join(homeDir, 'scoop', 'shims', 'ffmpeg.exe'),
        path.join('C:\\ProgramData', 'chocolatey', 'bin', 'ffmpeg.exe'),
        // Portable / local project paths
        path.join(process.cwd(), 'ffmpeg.exe'),
        path.join(process.cwd(), 'bin', 'ffmpeg.exe'),
        path.join(__dirname, '..', 'ffmpeg.exe'),
        path.join(__dirname, '..', 'bin', 'ffmpeg.exe'),
        resolveToolsDir('ffmpeg.exe')
    ];

    for (const p of searchPaths) {
        if (fs.existsSync(p)) {
            return p;
        }
    }

    // Fallback: rely on PATH resolution (execFile will find it)
    return 'ffmpeg';
}

function cleanupTemp(tempPath) {
    try {
        if (fs.existsSync(tempPath)) {
            fs.rmSync(tempPath, { force: true });
        }
    } catch (e) {
        // ignore
    }
}

function promoteTempFile(tempPath, finalPath) {
    try {
        if (fs.existsSync(finalPath)) {
            fs.rmSync(finalPath, { force: true });
        }
        fs.renameSync(tempPath, finalPath);
        return true;
    } catch (e) {
        console.error('[utils:promote] Failed to promote temp file:', e.message);
        cleanupTemp(tempPath);
        return false;
    }
}

/**
 * python-zipper's playlists folder (the Debrids tab's default), or null when none exists.
 * Development runs find the sibling checkout from this file's place; installed builds (code inside
 * app.asar, no sibling repo) look in the user's checkout at ~/Desktop/Github Repos. A folder set in
 * Settings always wins over this (callers check it first).
 */
function resolveDebridsFolder() {
    const candidates = [
        path.resolve(__dirname, '..', '..', 'python-zipper', 'playlists'),
        path.join(os.homedir(), 'Desktop', 'Github Repos', 'python-zipper', 'playlists'),
    ];
    return candidates.find(dir => !dir.includes('app.asar') && fs.existsSync(dir)) || null;
}

module.exports = {
    resolveDebridsFolder,
    activeSubprocesses,
    killAllActiveSubprocesses,
    runLowPriorityProcess,
    runFfmpegWithNvidiaFallback,
    getVideoDuration,
    checkAudioStream,
    getVideoMetadata,
    validateVideoSamples,
    formatBytes,
    PriorityQueue,
    resolveUnpackedPathFrom,
    resolveUnpackedPath,
    resolveScriptPath,
    resolvePwshScriptPath,
    resolveToolsDir,
    resolveToolPath,
    getRobustPythonExe,
    getPythonEnv,
    getFFmpegPath,
    getSystemMemoryInfo,
    cleanupTemp,
    promoteTempFile
};
