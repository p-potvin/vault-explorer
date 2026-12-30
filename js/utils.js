var el = id => document.getElementById(id);

function escapeHtml(unsafe) {
  if (typeof unsafe !== 'string') return unsafe;
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatBytes(bytes) {
  if (!+bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const unit = sizes[i];
  const value = bytes / Math.pow(k, i);
  if (unit === 'GB' || unit === 'TB') {
    return parseFloat(value.toFixed(2)) + ' ' + unit;
  }
  return Math.round(value) + ' ' + unit;
}

function formatDuration(sec) {
  if (sec == null || isNaN(sec) || !isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

// Fix for all file:// breakages (spaces, special chars)
function sanitizePath(p) {
  if (!p) return '';
  const standardized = p.replace(/\\/g, '/');
  const encoded = standardized.split('/').map(segment => encodeURIComponent(segment).replace(/'/g, "%27")).join('/');
  const decodedDrive = encoded.replace(/^([a-zA-Z])%3A\//, '$1:/');
  return 'file:///' + decodedDrive;
}

function showClipboardNotification(message) {
  const pill = document.createElement('div');
  pill.style.position = 'fixed';
  pill.style.bottom = '40px';
  pill.style.left = '50%';
  pill.style.transform = 'translateX(-50%) translateY(20px)';
  pill.style.background = 'var(--ve-act)';
  pill.style.color = 'var(--vwr-on-violet)';
  pill.style.padding = '8px 16px';
  pill.style.borderRadius = '20px';
  pill.style.fontSize = '12px';
  pill.style.fontWeight = '700';
  pill.style.fontFamily = 'var(--vwr-font-text)';
  pill.style.boxShadow = 'var(--vwr-shadow)';
  pill.style.zIndex = '99999';
  pill.style.opacity = '0';
  pill.style.transition = 'all 0.5s cubic-bezier(0.16, 1, 0.3, 1)';
  pill.style.pointerEvents = 'none';
  pill.style.display = 'flex';
  pill.style.alignItems = 'center';
  pill.style.gap = '8px';

  const iconWrap = document.createElement('span');
  iconWrap.innerHTML = window.icons
    ? window.icons.checkmark('', 'width: 14px; height: 14px; stroke-width: 3;')
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="width: 14px; height: 14px;"><polyline points="20 6 9 17 4 12"/></svg>';

  const textWrap = document.createElement('span');
  textWrap.textContent = String(message ?? '');

  pill.appendChild(iconWrap);
  pill.appendChild(textWrap);

  document.body.appendChild(pill);

  requestAnimationFrame(() => {
    pill.style.opacity = '1';
    pill.style.transform = 'translateX(-50%) translateY(0)';
  });

  setTimeout(() => {
    pill.style.opacity = '0';
    pill.style.transform = 'translateX(-50%) translateY(-20px)';
    setTimeout(() => {
      pill.remove();
    }, 500);
  }, 2200);
}

// ── Dev mode + toast noise filter ──────────────────────────────────────────
// When Dev Mode is OFF (default), suppress chatty non-essential toasts and
// route console.log/info/debug to no-ops. Errors always show and ALSO clear
// any pending toasts in the queue so the urgent message stands alone.
window.isDevMode = function () {
  return !!(window.appSettings && window.appSettings.devMode === true);
};

// Substring patterns (case-insensitive) of non-essential informational
// toasts to suppress in non-dev mode. Add freely as new noise crops up.
const _TOAST_NOISE_PATTERNS = [
  'direct high-speed',
  'direct high speed',
  'subtitles loading',
  'downloading subtitles',
  'subtitles ready',
  'subtitles reset',
  'subtitles loaded',
  'auto-selecting',
  'switching to',
  'opening in default app',
  'opened in windows explorer',
  'views refreshed',
  'loaded ',           // generic "Loaded X" toasts (sub loads etc.)
  'loading favorites',
  'resuming stream',
];

function _isToastNoise(message) {
  if (!message) return false;
  const m = String(message).toLowerCase();
  return _TOAST_NOISE_PATTERNS.some(p => m.includes(p));
}

function showToast(message, type = 'success') {
  const msgLower = (message || '').toLowerCase();
  const isClipboard = msgLower.includes('copied') || msgLower.includes('presse-papiers') || msgLower.includes('press-papiers') || msgLower.includes('cut ') || msgLower.includes('pasted');
  if (isClipboard && type === 'success') {
    showClipboardNotification(message);
    return;
  }

  let container = document.getElementById('toast-container');

  // Errors are always urgent — clear the queue so this toast stands alone.
  if (type === 'error' && container) {
    container.querySelectorAll('.toast').forEach(t => t.remove());
  }

  // Non-dev mode: drop low-signal toasts.
  if (type !== 'error' && type !== 'warning' && !window.isDevMode() && _isToastNoise(message)) {
    return;
  }

  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  let icon = '';
  if (window.icons) {
    icon = type === 'success' ? window.icons.success() : window.icons.error();
  }

  const iconSpan = document.createElement('span');
  iconSpan.className = 'toast-icon';
  if (icon) iconSpan.innerHTML = icon;
  const msgSpan = document.createElement('span');
  msgSpan.textContent = String(message || '');
  toast.appendChild(iconSpan);
  toast.appendChild(msgSpan);
  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.add('show');
  });

  // a click closes it at once; otherwise it leaves by itself
  const leave = () => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  };
  toast.addEventListener('click', leave);
  setTimeout(leave, 3000);
}

// Console gating: route .log/.info/.debug through a check so they're silent
// in non-dev mode. .warn/.error always pass through. Wrap once.
(function gateConsole() {
  if (window._consoleGated) return;
  window._consoleGated = true;
  const origLog = console.log.bind(console);
  const origInfo = console.info.bind(console);
  const origDebug = console.debug.bind(console);
  console.log = (...args) => { if (window.isDevMode()) origLog(...args); };
  console.info = (...args) => { if (window.isDevMode()) origInfo(...args); };
  console.debug = (...args) => { if (window.isDevMode()) origDebug(...args); };
})();

function attachHoverWebmToCard(card, hoverWebmPath) {
  if (!card || !hoverWebmPath) return;
  let wT;
  const mainImg = card.querySelector('.thumbnail');
  const thumbCont = card.querySelector('.thumbnail-container');
  if (!mainImg || !thumbCont) return;

  card.addEventListener('mouseenter', () => {
    clearTimeout(wT);
    wT = setTimeout(() => {
      if (!document.body.contains(card) || card.offsetParent === null) return;
      if (window.hoverAudioPreview) {
        try { window.hoverAudioPreview.pause(); } catch (e) { }
        window.hoverAudioPreview = null;
      }
      if (thumbCont.querySelector('video.hover-preview')) return;
      let v = document.createElement('video');
      v.src = sanitizePath(hoverWebmPath);
      const isMuted = window.appSettings && window.appSettings.mutePreviews === true;
      v.autoplay = true; v.loop = true; v.muted = isMuted; v.volume = 0.5; v.className = 'hover-preview';
      v.style.display = 'block'; v.style.objectFit = 'cover';
      thumbCont.appendChild(v);
      mainImg.style.display = 'none';
    }, 300);
  });
  card.addEventListener('mouseleave', () => {
    clearTimeout(wT);
    const v = thumbCont.querySelector('video.hover-preview');
    if (v) { v.pause(); v.src = ""; v.remove(); }
    if (mainImg) mainImg.style.display = 'block';
  });
}

function killAllHoverVideos() {
  document.querySelectorAll('#file-grid video.hover-preview').forEach(v => {
    try { v.pause(); v.src = ''; v.remove(); } catch (e) { }
  });
  if (window.hoverAudioPreview) {
    try { window.hoverAudioPreview.pause(); } catch (e) { }
    window.hoverAudioPreview = null;
  }
}

function showConfirmDialog(message, title) {
  return new Promise((resolve) => {
    const dialog = document.getElementById('custom-confirm-dialog');
    const msgEl = document.getElementById('confirm-message');
    const titleEl = document.getElementById('confirm-title');
    const btnCancel = document.getElementById('btn-confirm-cancel');
    const btnOk = document.getElementById('btn-confirm-ok');

    if (!dialog) {
      resolve(confirm(message));
      return;
    }

    titleEl.textContent = title || (window.currentLang === 'fr' ? 'Action système requise' : 'System Action Required');
    msgEl.textContent = message;
    dialog.style.display = 'block';

    let backdrop = document.getElementById('dialog-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'dialog-backdrop';
      backdrop.style.position = 'fixed';
      backdrop.style.top = '0';
      backdrop.style.left = '0';
      backdrop.style.width = '100vw';
      backdrop.style.height = '100vh';
      backdrop.style.background = 'var(--vwr-scrim)';
      backdrop.style.backdropFilter = 'blur(2px)';
      backdrop.style.zIndex = '3050';
      document.body.appendChild(backdrop);
    }
    backdrop.style.display = 'block';

    const cleanup = (value) => {
      dialog.style.display = 'none';
      if (backdrop) backdrop.style.display = 'none';
      btnCancel.removeEventListener('click', onCancel);
      btnOk.removeEventListener('click', onOk);
      resolve(value);
    };

    function onCancel() { cleanup(false); }
    function onOk() { cleanup(true); }

    btnCancel.addEventListener('click', onCancel);
    btnOk.addEventListener('click', onOk);
  });
}

function showPromptDialog(message, defaultValue = '', title = '') {
  return new Promise((resolve) => {
    let dialog = document.getElementById('prompt-dialog');
    if (!dialog) {
      dialog = document.createElement('div');
      dialog.id = 'prompt-dialog';
      dialog.className = 'confirm-dialog';
      dialog.style.cssText = 'position:fixed; top:50%; left:50%; transform:translate(-50%, -50%); z-index:3100; display:none; background:var(--card-bg, var(--vwr-surface)); border:1px solid var(--vwr-line-strong); border-radius:var(--vwr-radius-window); padding:24px; width:90%; max-width:420px; box-shadow:var(--vwr-shadow);';
      dialog.innerHTML = `
        <h4 id="prompt-dialog-title" style="margin:0 0 10px; font-size:15px; font-weight:600; color:var(--vwr-text); font-family:var(--vwr-font-text);"></h4>
        <p id="prompt-dialog-message" style="margin:0 0 14px; font-size:14px; color:var(--vwr-muted); font-family:var(--vwr-font-text);"></p>
        <input id="prompt-dialog-input" type="text" style="width:100%; background:var(--vwr-sunken); border:1px solid var(--vwr-line-strong); border-radius:var(--vwr-radius-card); padding:10px 12px; color:var(--vwr-title); font-size:14px; font-family:var(--vwr-font-text); outline:none; box-sizing:border-box; margin-bottom:18px;" />
        <div style="display:flex; justify-content:flex-end; gap:10px;">
          <button id="btn-prompt-cancel" class="btn" style="padding:8px 16px; border-radius:var(--vwr-radius-control); background:var(--vwr-raised); color:var(--vwr-text); border:none; cursor:pointer; font-weight:600; font-family:var(--vwr-font-text); font-size:13px;">Cancel</button>
          <button id="btn-prompt-ok" class="btn" style="padding:8px 18px; border-radius:var(--vwr-radius-control); background:var(--ve-act); color:var(--vwr-on-violet); border:none; cursor:pointer; font-weight:600; font-family:var(--vwr-font-text); font-size:13px;">OK</button>
        </div>
      `;
      document.body.appendChild(dialog);
    }

    const titleEl = document.getElementById('prompt-dialog-title');
    const msgEl = document.getElementById('prompt-dialog-message');
    const inputEl = document.getElementById('prompt-dialog-input');
    const btnCancel = document.getElementById('btn-prompt-cancel');
    const btnOk = document.getElementById('btn-prompt-ok');

    titleEl.textContent = title || (window.currentLang === 'fr' ? 'Saisie requise' : 'Input Required');
    msgEl.textContent = message || '';
    inputEl.value = defaultValue || '';
    dialog.style.display = 'block';

    let backdrop = document.getElementById('dialog-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'dialog-backdrop';
      backdrop.style.position = 'fixed';
      backdrop.style.top = '0';
      backdrop.style.left = '0';
      backdrop.style.width = '100vw';
      backdrop.style.height = '100vh';
      backdrop.style.background = 'var(--vwr-scrim)';
      backdrop.style.backdropFilter = 'blur(2px)';
      backdrop.style.zIndex = '3050';
      document.body.appendChild(backdrop);
    }
    backdrop.style.display = 'block';

    inputEl.focus();
    inputEl.select();

    const cleanup = (value) => {
      dialog.style.display = 'none';
      if (backdrop) backdrop.style.display = 'none';
      btnCancel.removeEventListener('click', onCancel);
      btnOk.removeEventListener('click', onOk);
      inputEl.removeEventListener('keydown', onKeyDown);
      resolve(value);
    };

    function onCancel() { cleanup(null); }
    function onOk() { cleanup(inputEl.value); }
    function onKeyDown(e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        onOk();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    }

    btnCancel.addEventListener('click', onCancel);
    btnOk.addEventListener('click', onOk);
    inputEl.addEventListener('keydown', onKeyDown);
  });
}

function createFolderChooserEmptyState(message, onChoose) {
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';
  wrap.style.cssText = 'padding: 60px 24px; text-align: center; color: var(--vwr-muted);';
  wrap.innerHTML = `
    <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5" style="margin-bottom: 16px; opacity: 0.6;"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
    <h3 style="font-size: 14px; font-weight: 600; margin-bottom: 8px; color: var(--vwr-text); font-family: var(--vwr-font-text);">${message.title}</h3>
    <p style="font-size: 13px; opacity: 0.7; font-family: var(--vwr-font-text); margin-bottom: 20px;">${message.body}</p>
    <button class="btn-browse-tab-folder" style="background: var(--ve-act); color: var(--vwr-on-violet); border: none; padding: 8px 16px; border-radius: var(--vwr-radius-control); font-weight: 600; font-family: var(--vwr-font-text); font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
      Choose Folder
    </button>
  `;
  const btn = wrap.querySelector('.btn-browse-tab-folder');
  if (btn) btn.addEventListener('click', onChoose);
  return wrap;
}

function browseTabFolder(tabName) {
  if (!window.electronAPI || !window.electronAPI.openDirectory) {
    window.showToast('Folder picker not available', 'error');
    return;
  }
  window.electronAPI.openDirectory().then(folderPath => {
    if (!folderPath) return;
    const key = 'defaultFolder' + tabName.charAt(0).toUpperCase() + tabName.slice(1);
    window.appSettings[key] = folderPath;
    if (window.electronAPI.saveSettings) {
      window.electronAPI.saveSettings(window.appSettings);
    }
    const navName = folderPath.split(/[\\/]/).pop() || 'root';
    if (window.loadDirectory) {
      window.loadDirectory('root/' + navName, folderPath, true);
    }
  });
}

function getTabDefaultFolder(tabName) {
  const keyMap = {
    'debrids': 'defaultFolderDebrids',
  };
  const key = keyMap[tabName] || ('defaultFolder' + tabName.charAt(0).toUpperCase() + tabName.slice(1));
  if (tabName === 'debrids') {
    return (window.appSettings && window.appSettings.defaultFolderDebrids) ||
           (window.appSettings && window.appSettings.debridsFallbackFolder) || null;
  }
  return (window.appSettings && window.appSettings[key]) || (window.appSettings && window.appSettings.defaultFolder) || null;
}

// Glob (`*`, `?`) to case-insensitive anchored RegExp; every other character is literal.
function globToRegex(pattern) {
  const source = String(pattern)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp('^' + source + '$', 'i');
}

// Bind globals for accessibility
window.el = el;
window.globToRegex = globToRegex;
window.escapeHtml = escapeHtml;
window.formatBytes = formatBytes;
window.formatDuration = formatDuration;
window.sanitizePath = sanitizePath;
window.showToast = showToast;
window.showClipboardNotification = showClipboardNotification;
window.attachHoverWebmToCard = attachHoverWebmToCard;
window.killAllHoverVideos = killAllHoverVideos;
window.showConfirmDialog = showConfirmDialog;
window.showPromptDialog = showPromptDialog;
window.createFolderChooserEmptyState = createFolderChooserEmptyState;
window.browseTabFolder = browseTabFolder;
window.getTabDefaultFolder = getTabDefaultFolder;
window.prompt = function(msg, def) { return window.showPromptDialog(msg, def); };
