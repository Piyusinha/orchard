'use strict';
// Artifact pages inside Orchard. Each preview pane gets its own WebContentsView laid over the
// pane's body. The pages load only from Open Artifacts on this Mac (127.0.0.1 and *.localhost),
// in a session of their own that the network guard watches. They have no access to Orchard.
const { WebContentsView, session, Menu, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const netguard = require('./netguard.js');

const PARTITION = 'persist:orchard-artifacts';

class ArtifactViews {
  constructor({ win, log, onEvent }) {
    this.win = win;
    this.views = new Map(); // paneId -> { view, url, visible }
    this.onEvent = onEvent || (() => {});
    this.ses = session.fromPartition(PARTITION);
    netguard.install(this.ses, log, { allow: ['clipboard-sanitized-write', 'fullscreen'] });
    this.ses.on('will-download', (_e, item) => this.download(item));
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
    view.setBackgroundColor('#1a1a19');
    view.setVisible(false);
    const wc = view.webContents;
    wc.on('will-navigate', (ev, url) => {
      if (!netguard.isAllowedUrl(url)) {
        ev.preventDefault();
        if (netguard.isSafeExternal(url)) shell.openExternal(url);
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
      { label: 'Open in Browser', click: () => { const u = wc.getURL(); if (netguard.isAllowedUrl(u) && /^https?:/.test(u)) shell.openExternal(u); } },
      { type: 'separator' },
      { label: 'Zoom Pane', accelerator: 'Shift+CmdOrCtrl+Enter', click: () => this.onEvent({ type: 'cmd', paneId: id, name: 'zoomPane' }) },
      { label: 'Close Preview', accelerator: 'CmdOrCtrl+W', click: () => this.onEvent({ type: 'cmd', paneId: id, name: 'closePane' }) },
    );
    Menu.buildFromTemplate(items).popup({ window: this.win });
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

module.exports = { ArtifactViews, PARTITION };
