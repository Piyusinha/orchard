'use strict';
// Artifact pages inside Orchard. Each preview pane gets its own WebContentsView laid over the
// pane's body. The pages load only from Open Artifacts on this Mac (127.0.0.1 and *.localhost),
// in a session of their own that the network guard watches. They have no access to Orchard.
const { WebContentsView, session, Menu, shell, clipboard, webFrameMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const netguard = require('./netguard.js');

const PARTITION = 'persist:orchard-artifacts';

/**
 * Orchard's colours and fonts for Open Artifacts' own screens (the library, the bar around an artifact, comments),
 * through the colour variables those screens use. It goes into the top page only: an artifact's own content is in
 * a frame of its own and keeps its design.
 */
const PALETTES = {
  dark: { canvas: '#15171D', surface: '#1F2127', 'surface-2': '#272A31', hover: '#ffffff10', line: '#ffffff17', 'line-strong': '#ffffff30', fg: '#E6E6E6', 'fg-muted': '#B4B7BE', 'fg-subtle': '#8B8F98', accent: '#4C8DF6', 'accent-fg': '#FFFFFF', 'accent-soft': '#4C8DF62e', danger: '#F26B5B', warning: '#E7A33E', success: '#7FC15E', select: '#5B9BFF' },
  light: { canvas: '#F4F2EE', surface: '#FFFFFF', 'surface-2': '#F8F7F4', hover: '#0000000a', line: '#0000001a', 'line-strong': '#00000030', fg: '#191919', 'fg-muted': '#5E5E5E', 'fg-subtle': '#6B6B6B', accent: '#0A66C2', 'accent-fg': '#FFFFFF', 'accent-soft': '#0A66C21f', danger: '#B24020', warning: '#915907', success: '#057642', select: '#0A66C2' },
};
const BACKGROUND = { dark: '#15171D', light: '#F4F2EE' };
function themeCss(theme) {
  const p = PALETTES[theme] || PALETTES.dark;
  const vars = Object.entries(p).map(([k, v]) => `--open-artifacts-${k}: ${v} !important;`).join(' ');
  return `:root, :root[data-theme], :root:not([data-theme=light]) { color-scheme: ${theme === 'light' ? 'light' : 'dark'} !important; ${vars} --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif !important; --font-mono: "SF Mono", Menlo, monospace !important; }`;
}

/** An artifact's page (`/a/<id>`) of the local daemon. */
function isArtifactUrl(url) {
  try {
    return /^\/a\/[A-Za-z0-9_-]+/.test(new URL(url).pathname);
  } catch {
    return false;
  }
}
/** The daemon's library page: `/` on the same address as `from`. */
function isHomeUrl(url, from) {
  try {
    const u = new URL(url);
    return u.host === new URL(from).host && (u.pathname === '/' || u.pathname === '');
  } catch {
    return false;
  }
}

class ArtifactViews {
  constructor({ win, log, onEvent }) {
    this.win = win;
    this.views = new Map(); // paneId -> { view, url, visible }
    this.onEvent = onEvent || (() => {});
    this.theme = 'dark';
    this.ses = session.fromPartition(PARTITION);
    netguard.install(this.ses, log, { allow: ['clipboard-sanitized-write', 'fullscreen'] });
    this.ses.on('will-download', (_e, item) => this.download(item));
  }

  /** Orchard's theme for the artifact screens: 'dark' or 'light'. */
  setTheme(theme) {
    this.theme = theme === 'light' ? 'light' : 'dark';
    for (const v of this.views.values()) {
      v.view.setBackgroundColor(BACKGROUND[this.theme]);
      this.applyTheme(v);
    }
  }

  async applyTheme(v) {
    const wc = v.view.webContents;
    if (wc.isDestroyed() || !netguard.isAllowedUrl(wc.getURL())) return;
    try {
      if (v.cssKey) await wc.removeInsertedCSS(v.cssKey);
      v.cssKey = await wc.insertCSS(themeCss(this.theme));
    } catch {}
    try {
      for (const f of wc.mainFrame.framesInSubtree) if (f !== wc.mainFrame) this.themeFrame(f);
    } catch {}
  }

  /** An editor inside an artifact (design, sheets, whiteboard) draws its toolbars with the same variables: give
   *  them Orchard's colours too. A frame that does not use those variables (an artifact's own page) is left alone. */
  themeFrame(frame) {
    if (!frame || !netguard.isAllowedUrl(frame.url) || !/^https?:/.test(frame.url)) return;
    const css = JSON.stringify(themeCss(this.theme));
    frame.executeJavaScript(`(() => {
      const uses = getComputedStyle(document.documentElement).getPropertyValue('--open-artifacts-canvas').trim();
      if (!uses) return;
      const sheet = window.__orchardSheet || (window.__orchardSheet = new CSSStyleSheet());
      sheet.replaceSync(${css});
      if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    })()`).catch(() => {});
  }

  owns(contents) {
    for (const v of this.views.values()) if (v.view.webContents === contents) return true;
    return false;
  }

  /** The renderer's list of preview panes: [{ id, url, visible, bounds: {x,y,width,height} }]. */
  sync(list) {
    if (!this.win || this.win.isDestroyed()) return;
    const seen = new Set();
    for (const item of Array.isArray(list) ? list.slice(0, 40) : []) {
      const id = String(item.id || '');
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) continue;
      seen.add(id);
      let v = this.views.get(id);
      const url = typeof item.url === 'string' && netguard.isAllowedUrl(item.url) && /^https?:/.test(item.url) ? item.url : '';
      if (!v) {
        if (!url) continue;
        v = this.create(id);
      }
      if (url && url !== v.url) {
        v.url = url;
        v.view.webContents.loadURL(url).catch(() => {});
      }
      const b = item.bounds || {};
      const rect = { x: Math.round(b.x) || 0, y: Math.round(b.y) || 0, width: Math.max(0, Math.round(b.width) || 0), height: Math.max(0, Math.round(b.height) || 0) };
      const show = !!item.visible && rect.width > 20 && rect.height > 20;
      if (show) v.view.setBounds(rect);
      if (show !== v.visible) {
        v.view.setVisible(show);
        v.visible = show;
      }
    }
    for (const id of [...this.views.keys()]) if (!seen.has(id)) this.destroy(id);
  }

  create(id) {
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
        navigateOnDragDrop: false,
      },
    });
    view.setBackgroundColor(BACKGROUND[this.theme]);
    view.setVisible(false);
    const wc = view.webContents;
    wc.on('will-navigate', (ev, url) => {
      if (!netguard.isAllowedUrl(url)) {
        ev.preventDefault();
        if (netguard.isSafeExternal(url)) shell.openExternal(url);
        return;
      }
      // The artifact page's own Close goes to the library. In Orchard it collapses the pane instead, keeping
      // the artifact there for when you bring it back.
      if (isArtifactUrl(wc.getURL()) && isHomeUrl(url, wc.getURL())) {
        ev.preventDefault();
        this.onEvent({ type: 'pageClose', paneId: id });
      }
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (netguard.isAllowedUrl(url) && /^https?:/.test(url)) this.onEvent({ type: 'open', paneId: id, url });
      else if (netguard.isSafeExternal(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    wc.on('page-title-updated', (_e, title) => this.onEvent({ type: 'title', paneId: id, title }));
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain && code !== -3) this.onEvent({ type: 'failed', paneId: id, error: `${desc} (${code})`, url });
    });
    wc.on('dom-ready', () => { v.cssKey = null; this.applyTheme(v); });
    wc.on('did-frame-finish-load', (_e, isMain, pid, rid) => {
      if (isMain) return;
      try { this.themeFrame(webFrameMain.fromId(pid, rid)); } catch {}
    });
    wc.on('did-finish-load', () => this.onEvent({ type: 'loaded', paneId: id, url: wc.getURL() }));
    // A page may take the keyboard when it loads. Unless you clicked into it, give the keyboard
    // back to the terminal you were typing in.
    wc.on('input-event', (_e, input) => {
      if (input.type === 'mouseDown' && !v.clicked) {
        v.clicked = true;
        this.onEvent({ type: 'focus', paneId: id });
      }
    });
    wc.on('focus', () => {
      if (!v.clicked && this.win && !this.win.isDestroyed()) this.win.webContents.focus();
    });
    wc.on('blur', () => (v.clicked = false));
    wc.on('context-menu', (_e, p) => this.menu(id, wc, p));
    const v = { view, url: '', visible: false, clicked: false };
    this.win.contentView.addChildView(view);
    this.views.set(id, v);
    return v;
  }

  menu(id, wc, p) {
    const items = [];
    if (p.selectionText) items.push({ label: 'Copy', click: () => clipboard.writeText(p.selectionText) });
    if (p.isEditable) items.push({ label: 'Paste', role: 'paste' }, { label: 'Select All', role: 'selectAll' });
    if (p.linkURL && netguard.isSafeExternal(p.linkURL) && !netguard.isAllowedUrl(p.linkURL)) items.push({ label: 'Open Link in Browser', click: () => shell.openExternal(p.linkURL) });
    if (items.length) items.push({ type: 'separator' });
    items.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Reload', accelerator: 'Alt+CmdOrCtrl+R', click: () => wc.reload() },
      { label: 'Artifact Library', accelerator: 'Alt+CmdOrCtrl+A', click: () => this.onEvent({ type: 'cmd', paneId: id, name: 'library' }) },
      { label: 'Open in Browser…', click: () => this.openInBrowser(wc.getURL()) },
      { type: 'separator' },
      { label: 'Zoom Pane', accelerator: 'Shift+CmdOrCtrl+Enter', click: () => this.onEvent({ type: 'cmd', paneId: id, name: 'zoomPane' }) },
      { label: 'Collapse to the Side', accelerator: 'Alt+CmdOrCtrl+P', click: () => this.onEvent({ type: 'cmd', paneId: id, name: 'togglePreview' }) },
      { label: 'Close Preview', accelerator: 'CmdOrCtrl+W', click: () => this.onEvent({ type: 'cmd', paneId: id, name: 'closePane' }) },
    );
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }

  /** Open the page in the person's browser, after saying what changes: outside Orchard the page is not
   *  kept to this Mac (it can reach the sites its artifact lists). */
  async openInBrowser(u) {
    if (!netguard.isAllowedUrl(u) || !/^https?:/.test(u)) return;
    const r = await dialog.showMessageBox(this.win, {
      type: 'warning',
      buttons: ['Open in Browser', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      message: 'Open this page outside Orchard?',
      detail: 'In Orchard, artifact pages can reach this Mac only. In your browser, a page can also reach the websites its artifact lists, so what it shows could be sent there. Open it in the browser only if you trust what made it.',
    });
    if (r.response === 0) shell.openExternal(u);
  }

  download(item) {
    const dir = path.join(os.homedir(), 'Downloads');
    const base = path.basename(item.getFilename() || 'artifact').replace(/[\\/:*?"<>|]/g, '-') || 'artifact';
    let target = path.join(dir, base);
    const ext = path.extname(base);
    for (let i = 2; fs.existsSync(target) && i < 200; i++) target = path.join(dir, `${path.basename(base, ext)} ${i}${ext}`);
    item.setSavePath(target);
    item.once('done', (_e, state) => this.onEvent({ type: 'download', state, path: target, name: path.basename(target) }));
  }

  command(id, name) {
    const v = this.views.get(id);
    if (!v) return;
    const wc = v.view.webContents;
    if (name === 'reload') wc.reload();
    else if (name === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (name === 'focus') {
      v.clicked = true;
      wc.focus();
    }
    else if (name === 'copy') wc.copy();
    else if (name === 'paste') wc.paste();
    else if (name === 'selectAll') wc.selectAll();
  }

  currentUrl(id) {
    const v = this.views.get(id);
    return v ? v.view.webContents.getURL() : '';
  }

  destroy(id) {
    const v = this.views.get(id);
    if (!v) return;
    this.views.delete(id);
    try {
      this.win.contentView.removeChildView(v.view);
    } catch {}
    try {
      v.view.webContents.close();
    } catch {}
  }

  destroyAll() {
    for (const id of [...this.views.keys()]) this.destroy(id);
  }

  async capture(id) {
    const v = this.views.get(id);
    return v ? v.view.webContents.capturePage() : null;
  }
}

module.exports = { ArtifactViews, PARTITION, themeCss, isArtifactUrl, isHomeUrl };
