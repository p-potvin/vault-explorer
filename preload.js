const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  openDirectory: () => ipcRenderer.invoke('dialog:openDirectory'),
  scanDirectory: (dirPath) => ipcRenderer.invoke('scan-directory', dirPath),
  getCachedDirectory: (dirPath) => ipcRenderer.invoke('get-cached-directory', dirPath),
  scanSpecificFiles: (arr) => ipcRenderer.invoke('scan-specific-files', arr),
  filterExistingPaths: (arr) => ipcRenderer.invoke('filter-existing-paths', arr),
  getFileSize: (p) => ipcRenderer.invoke('get-file-size', p),
  openFile: (filePath) => ipcRenderer.invoke('open-file', filePath),
  showInFolder: (filePath) => ipcRenderer.invoke('show-in-folder', filePath),
  saveEditedImage: (data) => ipcRenderer.invoke('save-edited-image', data),
  copyToClipboard: (text) => ipcRenderer.invoke('copy-to-clipboard', text),
  showContextMenu: (item) => ipcRenderer.invoke('show-context-menu', item),
  generateWebm: (p, vaultRoot, customFilename) => ipcRenderer.invoke('generate-webm', p, vaultRoot, customFilename),
  upscaleVideo: (p) => ipcRenderer.invoke('upscale-video', p),
  renameFile: (oldPath, newName) => ipcRenderer.invoke('rename-file', oldPath, newName),
  deleteItem: (p) => ipcRenderer.invoke('delete-item', p),
  getFolderSizeBackground: (dirPath) => ipcRenderer.invoke('get-folder-size-background', dirPath),
  getIndexedFolderSize: (dirPath) => ipcRenderer.invoke('get-indexed-folder-size', dirPath),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  getLaunchIntent: () => ipcRenderer.invoke('get-launch-intent'),
  saveSettings: (s) => ipcRenderer.invoke('save-settings', s),
  getTheme: () => ipcRenderer.invoke('get-theme'),
  setTheme: (t) => ipcRenderer.invoke('set-theme', t),
  setWindowFullScreen: (on) => ipcRenderer.invoke('set-window-fullscreen', !!on),
  scheduleIdlePreviews: (items, options = {}) => ipcRenderer.invoke('schedule-idle-previews', items, options),
  generateIdlePreviewBatch: (items) => ipcRenderer.invoke('generate-idle-preview-batch', items),
  pasteFiles: (data) => ipcRenderer.invoke('paste-files', data),
  zipSelection: (data) => ipcRenderer.invoke('zip-selection', data),
  getFileProperties: (p) => ipcRenderer.invoke('get-file-properties', p),
  // Ask bar (src/ask.js): one call per section
  askSection: (name, query) => ipcRenderer.invoke('ask:section', name, query),
  askTitleFiles: (title) => ipcRenderer.invoke('ask:title-files', title),
  getTitleInfo: (p) => ipcRenderer.invoke('get-title-info', p),
  raggaeUrl: process.env.RAGGAE_URL || 'http://127.0.0.1:8750',
  getFolderSizeSmart: (dirPath, fileCount) => ipcRenderer.invoke('get-folder-size-smart', dirPath, fileCount),
  decryptFiles: (data) => ipcRenderer.invoke('decrypt-files', data),
  startUpscaleStream: (data) => ipcRenderer.invoke('upscale-stream-start', data),
  stopUpscaleStream: () => ipcRenderer.invoke('upscale-stream-stop'),
  onUpscaleChunk: (cb) => ipcRenderer.on('upscale-chunk', (_, data) => cb(data)),
  offUpscaleChunk: () => ipcRenderer.removeAllListeners('upscale-chunk'),
  onUpscaleStatus: (cb) => ipcRenderer.on('upscale-status', (_, data) => cb(data)),
  offUpscaleStatus: () => ipcRenderer.removeAllListeners('upscale-status'),
  findSubtitles: (videoPath) => ipcRenderer.invoke('find-subtitles', videoPath),
  prepareSubtitleFile: (subtitlePath) => ipcRenderer.invoke('prepare-subtitle-file', subtitlePath),
  chooseSubtitleFile: (videoPath) => ipcRenderer.invoke('choose-subtitle-file', videoPath),
  onWebmProgress: (cb) => ipcRenderer.on('generate-webm-progress', (_, data) => cb(data)),
  offWebmProgress: () => ipcRenderer.removeAllListeners('generate-webm-progress'),
  // One call per menu action. Each starts only its own pipeline: asking for
  // subtitles no longer runs Demucs and a full re-encode.
  enhanceAudio: (videoPath, vaultRoot, options = {}) =>
    ipcRenderer.invoke('enhance-audio', { videoPath, vaultRoot, ...options }),
  generateSubtitles: (videoPath, vaultRoot, options = {}) =>
    ipcRenderer.invoke('generate-subtitles', { videoPath, vaultRoot, ...options }),
  translateVideo: (videoPath, vaultRoot, translateTo, options = {}) =>
    ipcRenderer.invoke('translate-video', { videoPath, vaultRoot, translateTo, ...options }),
  enhanceVideo: (videoPath, vaultRoot, options = {}) =>
    ipcRenderer.invoke('enhance-video', { videoPath, vaultRoot, ...options }),
  getEnhancementState: (videoPath) => ipcRenderer.invoke('get-enhancement-state', videoPath),
  // Scene markers in the sidecar (src/scene-markers.js)
  sceneMarkers: {
    list: (p) => ipcRenderer.invoke('scene-markers-list', p),
    add: (p, fields) => ipcRenderer.invoke('scene-markers-add', p, fields),
    edit: (p, id, fields) => ipcRenderer.invoke('scene-markers-edit', p, id, fields),
    remove: (p, id) => ipcRenderer.invoke('scene-markers-remove', p, id),
    labels: () => ipcRenderer.invoke('marker-labels-list'),
    addLabel: (name) => ipcRenderer.invoke('marker-labels-add', name),
  },
  // Deprecated alias, kept so older call sites keep working.
  normalizeAudio: (videoPath, vaultRoot, _transcribe, _translateTo, options = {}) =>
    ipcRenderer.invoke('enhance-audio', { videoPath, vaultRoot, volumeBoost: options.volumeBoost }),
  onNormalizeProgress: (cb) => ipcRenderer.on('normalize-progress', (_, data) => cb(data)),
  offNormalizeProgress: () => ipcRenderer.removeAllListeners('normalize-progress'),
  onUpscaleProgress: (cb) => ipcRenderer.on('upscale-progress', (_, data) => cb(data)),
  offUpscaleProgress: () => ipcRenderer.removeAllListeners('upscale-progress'),
  getNvenccStatus: () => ipcRenderer.invoke('nvencc-status'),
  enhanceVideoCustom: (options) => ipcRenderer.invoke('enhance-video-custom', options),
  getVideoEnhancementDetails: (videoPath) => ipcRenderer.invoke('get-video-enhancement-details', videoPath),
  // Omit `action` to revert everything, or pass 'audio' | 'video' | 'subtitles'
  // | 'translation' to undo a single enhancement.
  revertEnhancements: (p, action) => ipcRenderer.invoke('revert-enhancements', { path: p, action }),

  // AI subtitles (vw better-subtitles)
  startLiveSubtitles: (data) => ipcRenderer.invoke('start-live-subtitles', data),
  stopLiveSubtitles: () => ipcRenderer.invoke('stop-live-subtitles'),
  onLiveSubtitleStatus: (cb) => ipcRenderer.on('live-subtitle-status', (_, data) => cb(data)),
  offLiveSubtitleStatus: () => ipcRenderer.removeAllListeners('live-subtitle-status'),

  openExternalURL: (url) => ipcRenderer.invoke('open-external-url', url),

  // Watch History API
  setWatchProgress: (data) => ipcRenderer.invoke('watch-history:set-progress', data),
  getWatchProgress: (data) => ipcRenderer.invoke('watch-history:get-progress', data),
  getContinueWatching: (opts) => ipcRenderer.invoke('watch-history:continue-watching', opts),
  getWatchHistory: (opts) => ipcRenderer.invoke('watch-history:get-all', opts),
  markWatched: (data) => ipcRenderer.invoke('watch-history:mark-watched', data),
  removeWatchHistory: (data) => ipcRenderer.invoke('watch-history:remove', data),
  clearWatchHistory: () => ipcRenderer.invoke('watch-history:clear'),
  tasteEvents: (batch) => ipcRenderer.invoke('taste:events', batch),
  tasteSummary: (opts) => ipcRenderer.invoke('taste:summary', opts),
  enhanceImageThumbnails: (paths) => ipcRenderer.invoke('enhance-image-thumbnails', paths),
  ensureImageThumb: (imagePath) => ipcRenderer.invoke('ensure-image-thumb', imagePath),
  enhanceImageRealESRGAN: (path) => ipcRenderer.invoke('enhance-image-realesrgan', path),
  enhanceImageMagick: (path, operation) => ipcRenderer.invoke('enhance-image-magick', { path, operation }),
  onImageEnhanced: (cb) => ipcRenderer.on('image-enhanced', (_, data) => cb(data)),
  offImageEnhanced: () => ipcRenderer.removeAllListeners('image-enhanced'),
  onAppHidden: (cb) => ipcRenderer.on('app-hidden', (_, data) => cb(data)),

  // Video Clipping API
  clipVideo: (data) => ipcRenderer.invoke('clipVideo', data),
  onClipProgress: (cb) => ipcRenderer.on('clip-progress', (_, data) => cb(data)),
  offClipProgress: () => ipcRenderer.removeAllListeners('clip-progress'),
  onInitialFile: (cb) => ipcRenderer.on('open-initial-file', (_, data) => cb(data)),

  // Debrids Streaming & File API
  readTextFile: (filePath) => ipcRenderer.invoke('read-text-file', filePath),
  downloadStream: (data) => ipcRenderer.invoke('download-stream', data),
  onDownloadStreamProgress: (cb) => ipcRenderer.on('download-stream-progress', (_, data) => cb(data)),
  offDownloadStreamProgress: () => ipcRenderer.removeAllListeners('download-stream-progress'),

  // Windows Taskbar Media Controls API
  updateThumbarState: (state) => ipcRenderer.invoke('update-thumbar-state', state),
  onThumbarAction: (cb) => ipcRenderer.on('thumbar-action', (_, action) => cb(action)),
  offThumbarAction: () => ipcRenderer.removeAllListeners('thumbar-action')
});
