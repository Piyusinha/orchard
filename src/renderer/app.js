// Orchard's window: tabs, split panes of real terminals, paste like Terminal, and the extras.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import L from '../shared/layout.js';
import paste from '../shared/paste.js';
import K from '../shared/connect.js';

const api = window.orchard;
const $ = (sel, root = document) => root.querySelector(sel);
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k);
  return el;
};

const THEMES = {
  dark: {
    background: '#15171D', foreground: '#E6E6E6', cursor: '#E6E6E6', cursorAccent: '#15171D', selectionBackground: '#264F78',
    black: '#1B1D22', red: '#F26B5B', green: '#7FC15E', yellow: '#E7A33E', blue: '#5B9BFF', magenta: '#C792EA', cyan: '#5FC7D4', white: '#C9CCD2',
    brightBlack: '#6E737C', brightRed: '#FF8A7A', brightGreen: '#A3DD86', brightYellow: '#F5C26B', brightBlue: '#8AB8FF', brightMagenta: '#DDB6F2', brightCyan: '#8BE3EC', brightWhite: '#FFFFFF',
  },
  light: {
    background: '#FFFFFF', foreground: '#191919', cursor: '#191919', cursorAccent: '#FFFFFF', selectionBackground: '#BBD5F2',
    black: '#191919', red: '#B24020', green: '#057642', yellow: '#915907', blue: '#0A66C2', magenta: '#8E3FB0', cyan: '#0B7285', white: '#5E5E5E',
    brightBlack: '#6B6B6B', brightRed: '#D1462A', brightGreen: '#0B8A50', brightYellow: '#A86B0A', brightBlue: '#2C7FD6', brightMagenta: '#A65CC7', brightCyan: '#13879C', brightWhite: '#191919',
  },
};
const FIND_DECORATIONS = { matchBackground: '#6B5A1E', activeMatchBackground: '#C9A227', matchOverviewRuler: '#C9A227', activeMatchColorOverviewRuler: '#C9A227' };
const SHELLS = new Set(['zsh', 'bash', 'sh', 'fish', 'login', '-zsh', '-bash', 'tcsh', 'dash', 'nu', 'pwsh', 'script', '']);

const S = {
  settings: null,
  tabs: [],
  active: -1,
  panes: new Map(),
  windowFocused: document.hasFocus(),
  home: '',
  seq: 0,
  sessionPane: new Map(), // Copilot session id -> pane id
  links: [], // connected sessions
  artifacts: [],
  oa: { state: 'off', error: '' },
  waitingCopilot: new Map(), // pane id -> function to run once Copilot has started there
};

const newId = (p) => `${p}${Date.now().toString(36)}${(S.seq++).toString(36)}`;
const activeTab = () => S.tabs[S.active] || null;
const focusedPane = () => {
  const t = activeTab();
  return t ? S.panes.get(t.focus) : null;
};
const basename = (p) => (p ? p.replace(/\/+$/, '').split('/').pop() || '/' : '');
const isPreview = (p) => p && p.kind === 'preview';
/** The command Orchard types to start Copilot (Settings › Copilot command). */
const copilotCommand = () => (S.settings && S.settings.copilotCommand) || 'copilot';
const isCopilot = (p) => !isPreview(p) && (p.proc === 'copilot' || !!p.sessionId || /copilot/i.test(p.title || ''));
const isHome = (dir) => !dir || dir.replace(/\/+$/, '') === S.home.replace(/\/+$/, '');
/** A folder as you would say it: "Home" for your home folder, else its own name. */
const folderName = (dir) => (isHome(dir) ? 'Home' : basename(dir));
/** A folder path with your home folder shortened to ~. */
const prettyPath = (dir) => (!dir ? '~' : isHome(dir) ? '~' : dir.startsWith(S.home + '/') ? '~' + dir.slice(S.home.length) : dir);
/** What a pane is doing, in plain words: Copilot, Shell, an artifact, or the program's name. */
const activity = (p) => (!p ? '' : isPreview(p) ? (p.home ? 'Artifact library' : `Artifact: ${p.pageTitle || 'page'}`) : isCopilot(p) ? 'Copilot' : p.proc && !SHELLS.has(p.proc) ? p.proc : 'Shell');
const paneLabel = (p) => (isPreview(p) ? (p.home ? 'Artifact library' : p.pageTitle || 'artifact') : isCopilot(p) ? `Copilot in ${folderName(p.cwd)}` : p.proc && !SHELLS.has(p.proc) ? `${p.proc} in ${folderName(p.cwd)}` : `Shell in ${folderName(p.cwd)}`);
const tabOf = (p) => S.tabs.find((t) => t.id === p.tabId);
const tabTitle = (t) => {
  if (t.customTitle) return t.customTitle;
  const p = S.panes.get(t.focus);
  const term = p && isPreview(p) ? L.panes(t.tree).map((id) => S.panes.get(id)).find((q) => q && !isPreview(q)) : p;
  return folderName(term && term.cwd);
};

// ---------- toasts and sheets
function toast(title, sub = '', actions = [], kind = '') {
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, h('div', { class: 't', text: title }), sub ? h('div', { class: 's', text: sub }) : null);
  if (actions.length) {
    el.append(h('div', { class: 'a' }, actions.map((a) => h('button', { text: a.label, onclick: () => { a.fn(); el.remove(); } }))));
  }
  $('#toasts').append(el);
  setTimeout(() => el.remove(), actions.length ? 7000 : 3500);
}

function sheet(build, { wide = false } = {}) {
  closeSheet();
  const panel = h('div', { class: `sheet${wide ? ' wide' : ''}`, role: 'dialog' });
  const scrim = h('div', { class: 'scrim', onmousedown: (e) => { if (e.target === scrim) closeSheet(); } }, panel);
  scrim.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeSheet(); }
  });
  $('#modal-root').append(scrim);
  syncViews();
  build(panel);
  const first = panel.querySelector('input, select, .list button, button.primary');
  if (first) first.focus();
}
function closeSheet() {
  $('#modal-root').replaceChildren();
  syncViews();
  const p = focusedPane();
  if (p) focusPaneId(p.id, true);
}
const sheetOpen = () => !!$('#modal-root').firstChild;

// ---------- panes
function makePane(tab, { cwd = '', copilot = false, startCommand = '', kind = 'term', artifactId = null, home = false, collapsed = false, auto = false } = {}) {
  const id = newId('p');
  if (kind === 'preview') return makePreviewPane(tab, id, { cwd, artifactId, home, collapsed });
  const host = h('div', { class: 'host' });
  const stripTitle = h('span', { class: 'vt' });
  const strip = h('button', { class: 'pstrip', title: 'Show this pane', 'aria-label': 'Show this pane', onclick: (e) => { e.stopPropagation(); setCollapsed(S.panes.get(id), false); } }, h('span', { class: 'si', text: '›_' }), stripTitle);
  const ctl = (label, text, fn) => h('button', { 'aria-label': label, title: label, text, onmousedown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); fn(S.panes.get(id)); } });
  const controls = h('div', { class: 'pctl' },
    ctl('Collapse this pane to a strip (click the strip to bring it back)', '–', (q) => setCollapsed(q, true)),
    ctl('Close this pane ⌘W', '✕', (q) => closePane(q)));
  const el = h('div', { class: 'pane', 'data-pane': id }, host, strip, controls);
  const p = { id, kind: 'term', tabId: tab.id, el, host, stripTitle, collapsed: false, autoCollapsed: false, term: null, fit: null, search: null, alive: false, opened: false, cwd, proc: '', title: '', resumeCopilot: copilot, startCommand, exitCode: null, needs: false, sessionId: null, agent: 'idle', inbox: [] };
  if (collapsed) { p.collapsed = true; p.autoCollapsed = !!auto; el.classList.add('collapsed'); }
  S.panes.set(id, p);
  el.addEventListener('mousedown', () => focusPaneId(id, false), true);
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(p); });
  host.addEventListener('paste', (e) => pasteEvent(S.panes.get(id), e), true);
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop'); });
  el.addEventListener('dragleave', () => el.classList.remove('drop'));
  el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drop'); dropInto(p, e.dataTransfer); });
  return p;
}

function openTerminal(p) {
  if (p.opened) return;
  p.opened = true;
  const s = S.settings;
  const term = new Terminal({
    fontFamily: s.fontFamily,
    fontSize: s.fontSize,
    lineHeight: 1.2,
    scrollback: s.scrollback,
    cursorBlink: true,
    allowProposedApi: true,
    macOptionIsMeta: s.optionIsMeta,
    macOptionClickForcesSelection: true,
    rightClickSelectsWord: false,
    drawBoldTextInBrightColors: false,
    theme: THEMES[s.theme],
  });
  p.term = term;
  p.fit = new FitAddon();
  p.search = new SearchAddon();
  term.loadAddon(p.fit);
  term.loadAddon(p.search);
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = '11';
  term.loadAddon(new WebLinksAddon((ev, uri) => { if (ev.metaKey || ev.ctrlKey) api.openExternal(uri); }));
  term.open(p.host);
  try {
    const gl = new WebglAddon();
    gl.onContextLoss(() => gl.dispose());
    term.loadAddon(gl);
  } catch { /* the normal renderer is used */ }
  // ⌘ shortcuts belong to the menu, not to the program in the terminal.
  term.attachCustomKeyEventHandler((e) => !(e.metaKey && e.type === 'keydown'));
  term.onData((d) => api.pty.write(p.id, d));
  term.onBinary((d) => api.pty.write(p.id, d));
  term.onResize(({ cols, rows }) => api.pty.resize(p.id, cols, rows));
  term.onTitleChange((t) => { p.title = t; renderChrome(); });
  term.onBell(() => needsYou(p, 'A program is waiting for you.'));
  term.textarea && term.textarea.addEventListener('focus', () => focusPaneId(p.id, false));
  // OSC 9 and OSC 777 are how programs ask for a notification.
  term.parser.registerOscHandler(9, (data) => { if (!/^\d+;/.test(data)) needsYou(p, data); return true; });
  term.parser.registerOscHandler(777, (data) => {
    const [kind, title, body] = data.split(';');
    if (kind === 'notify') needsYou(p, [title, body].filter(Boolean).join(': '));
    return true;
  });
  new ResizeObserver(() => fitSoon(p)).observe(p.host);
  fitNow(p);
  spawn(p);
}

async function spawn(p) {
  p.exitCode = null;
  const { cols, rows } = p.term;
  await api.pty.spawn(p.id, { cwd: p.cwd || S.home, cols, rows });
  p.alive = true;
  if (p.resumeCopilot && S.settings.resumeCopilot) {
    p.resumeCopilot = false;
    setTimeout(() => api.pty.write(p.id, `${K.resumeCommand(copilotCommand())}\r`), 700);
  } else if (p.startCommand) {
    const c = p.startCommand;
    p.startCommand = '';
    setTimeout(() => api.pty.write(p.id, `${c}\r`), 500);
  }
  refreshInfo(p);
}

let fitQueued = new Set();
function fitSoon(p) {
  fitQueued.add(p);
  requestAnimationFrame(() => {
    for (const q of fitQueued) fitNow(q);
    fitQueued = new Set();
  });
}
function fitNow(p) {
  if (!p.term || !p.el.isConnected || p.el.offsetWidth < 20) return;
  try { p.fit.fit(); } catch {}
}

function disposePane(p) {
  if (isPreview(p)) restoreAutoCollapsed(tabOf(p));
  if (!isPreview(p)) {
    api.pty.kill(p.id);
    api.copilot.forget(p.id);
    endLinksOf(p.id, 'closed');
    if (p.sessionId) S.sessionPane.delete(p.sessionId);
  }
  if (p.term) p.term.dispose();
  p.el.remove();
  S.panes.delete(p.id);
}

// ---------- tabs and layout
/** A new tab. It opens in `cwd`, else per Settings (the focused pane's folder or home), and runs
 *  Copilot when asked, else the command set in Settings › New tabs. */
function newTab({ cwd, focus = true, copilot = false, command } = {}) {
  const tab = { id: newId('t'), view: h('div', { class: 'tabview hidden' }), tree: null, focus: null, zoom: null, customTitle: '', needs: false, error: false };
  $('#tabs').append(tab.view);
  const here = focusedPane() && !isPreview(focusedPane()) ? focusedPane().cwd : '';
  const base = cwd || (S.settings.newTabFolder === 'home' ? S.home : here) || S.home;
  const p = makePane(tab, { cwd: base, startCommand: copilot ? copilotCommand() : command !== undefined ? command : S.settings.newTabCommand || '' });
  tab.tree = L.pane(p.id);
  tab.focus = p.id;
  S.tabs.push(tab);
  if (focus) selectTab(S.tabs.length - 1);
  else renderTab(tab);
  saveSoon();
  return tab;
}

function selectTab(i) {
  if (i < 0 || i >= S.tabs.length) return;
  S.active = i;
  S.tabs[i].done = false;
  S.tabs.forEach((t, j) => t.view.classList.toggle('hidden', j !== i));
  renderTab(S.tabs[i]);
  focusPaneId(S.tabs[i].focus, true);
  renderChrome();
  saveSoon();
}

/** Whether every pane under `node` is collapsed. */
function allCollapsed(node) {
  if (node.type === 'pane') { const p = S.panes.get(node.id); return !!(p && p.collapsed); }
  return node.children.every(allCollapsed);
}

function buildNode(tab, node, path, groupDir = '') {
  if (node.type === 'pane') return S.panes.get(node.id).el;
  const wrap = h('div', { class: `split ${node.dir}` });
  node.children.forEach((child, i) => {
    if (i > 0) {
      const div = h('div', { class: 'divider' });
      div.addEventListener('mousedown', (e) => startDrag(e, tab, node, path, i, wrap));
      wrap.append(div);
    }
    const childGroup = child.type === 'split' && allCollapsed(child) ? node.dir : groupDir;
    const slot = h('div', { class: 'slot' }, buildNode(tab, child, [...path, i], childGroup));
    const leaf = child.type === 'pane' && S.panes.get(child.id);
    // Strips stand upright across a row and lie flat in a column. Inside a group that is all strips, laid in a
    // row, they stand upright side by side.
    if (leaf) leaf.el.dataset.dir = groupDir || node.dir;
    // A pane or a whole group whose panes are all collapsed takes only a strip's room. Shares are scaled up:
    // flex-grow values that add up to less than 1 would leave part of the row empty.
    const folded = allCollapsed(child);
    slot.style.flex = groupDir ? '1 1 0' : folded ? (node.dir === 'row' ? '0 0 38px' : '0 0 30px') : `${node.sizes[i] * 1000} 1 0`;
    wrap.append(slot);
  });
  return wrap;
}

function renderTab(tab) {
  const root = tab.zoom ? S.panes.get(tab.zoom).el : buildNode(tab, tab.tree, []);
  tab.view.replaceChildren(root);
  if (tab.zoom) {
    tab.view.append(h('div', { class: 'pill', style: 'top: 10px; right: 14px', text: `Zoomed · ${L.panes(tab.tree).length - 1} other pane(s) hidden · ⇧⌘↩ to restore` }));
  }
  tab.view.classList.toggle('multi', L.panes(tab.tree).length > 1 && !tab.zoom);
  const visible = tab.zoom ? [tab.zoom] : L.panes(tab.tree);
  if (S.tabs[S.active] === tab) requestAnimationFrame(() => visible.forEach((id) => { const q = S.panes.get(id); if (q && !isPreview(q)) openTerminal(q); }));
  for (const id of L.panes(tab.tree)) {
    const q = S.panes.get(id);
    drawLinkPill(q);
    if (q && q.collapsed && !isPreview(q)) q.stripTitle.textContent = paneLabel(q);
  }
  applyDim(tab);
  syncViews();
}

function startDrag(e, tab, node, path, i, wrap) {
  e.preventDefault();
  const row = node.dir === 'row';
  const rect = wrap.getBoundingClientRect();
  const total = row ? rect.width : rect.height;
  const start = row ? e.clientX : e.clientY;
  const sizes0 = node.sizes.slice();
  const pair = sizes0[i - 1] + sizes0[i];
  const move = (ev) => {
    const delta = ((row ? ev.clientX : ev.clientY) - start) / total;
    const a = Math.min(pair - 0.05, Math.max(0.05, sizes0[i - 1] + delta));
    const sizes = sizes0.slice();
    sizes[i - 1] = a;
    sizes[i] = pair - a;
    tab.tree = L.resize(tab.tree, path, sizes);
    node.sizes = sizes; // keep this closure's node in step for the next move
    const slots = [...wrap.children].filter((c) => c.classList.contains('slot'));
    slots.forEach((s, j) => { if (!s.style.flex.startsWith('0 0')) s.style.flex = `${sizes[j] * 1000} 1 0`; });
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    saveSoon();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

function applyDim(tab) {
  const many = L.panes(tab.tree).length > 1 && !tab.zoom;
  for (const id of L.panes(tab.tree)) {
    const p = S.panes.get(id);
    p.el.classList.toggle('dim', S.settings.dimInactivePanes && many && id !== tab.focus);
  }
}

function focusPaneId(id, moveKeyboard = true) {
  const p = S.panes.get(id);
  if (!p) return;
  const tab = tabOf(p);
  if (!tab) return;
  const idx = S.tabs.indexOf(tab);
  if (idx !== S.active) {
    tab.focus = id;
    selectTab(idx);
    return;
  }
  const changed = tab.focus !== id;
  tab.focus = id;
  if (!isPreview(p)) tab.lastTerm = id;
  if (p.collapsed && moveKeyboard) return setCollapsed(p, false);
  if (p.needs) {
    p.needs = false;
    tab.needs = L.panes(tab.tree).some((pid) => S.panes.get(pid).needs);
  }
  if (p.agent === 'done') { p.agent = 'idle'; renderChrome(); }
  applyDim(tab);
  if (moveKeyboard && p.term) p.term.focus();
  if (moveKeyboard && isPreview(p) && p.url && !sheetOpen() && !drawerOpen()) api.artifacts.command(p.id, 'focus');
  if (changed) {
    renderChrome();
    refreshInfo(p);
    saveSoon();
  }
}

function split(dir) {
  const tab = activeTab();
  const cur = focusedPane();
  if (!tab || !cur) return;
  tab.zoom = null;
  const p = makePane(tab, { cwd: cur.cwd });
  tab.tree = L.split(tab.tree, cur.id, dir, p.id);
  tab.focus = p.id;
  renderTab(tab);
  requestAnimationFrame(() => requestAnimationFrame(() => focusPaneId(p.id)));
  saveSoon();
}

async function closePane(p = focusedPane(), ask = true) {
  if (!p) return;
  const tab = tabOf(p);
  if (ask && !isPreview(p) && p.alive && p.proc && !SHELLS.has(p.proc)) {
    const ok = await api.confirm({ message: `Close the pane running ${paneLabel(p)}?`, detail: 'The program in it will be stopped.', ok: 'Close Pane' });
    if (!ok) return;
  }
  const next = L.cycle(tab.tree, p.id, -1);
  tab.tree = L.remove(tab.tree, p.id);
  if (tab.zoom === p.id) tab.zoom = null;
  disposePane(p);
  if (!tab.tree) return closeTab(tab, false);
  tab.focus = next && next !== p.id ? next : L.panes(tab.tree)[0];
  renderTab(tab);
  focusPaneId(tab.focus);
  renderChrome();
  saveSoon();
}

async function closeTab(tab = activeTab(), ask = true) {
  if (!tab) return;
  const running = L.panes(tab.tree || L.pane('x')).map((id) => S.panes.get(id)).filter((p) => p && !isPreview(p) && p.alive && p.proc && !SHELLS.has(p.proc));
  if (ask && running.length) {
    const ok = await api.confirm({ message: `Close “${tabTitle(tab)}”?`, detail: `Still running: ${running.map(paneLabel).join(', ')}. Copilot sessions are saved; Orchard resumes them with your Copilot command and --continue.`, ok: 'Close Tab' });
    if (!ok) return;
  }
  if (tab.tree) L.panes(tab.tree).forEach((id) => S.panes.has(id) && disposePane(S.panes.get(id)));
  tab.view.remove();
  const i = S.tabs.indexOf(tab);
  S.tabs.splice(i, 1);
  if (!S.tabs.length) {
    S.active = -1;
    renderChrome();
    syncViews();
    saveNow();
    return;
  }
  selectTab(Math.min(i, S.tabs.length - 1));
  saveSoon();
}

function zoomPane() {
  const tab = activeTab();
  if (!tab || L.panes(tab.tree).length < 2) return;
  tab.zoom = tab.zoom ? null : tab.focus;
  renderTab(tab);
  requestAnimationFrame(() => focusPaneId(tab.focus));
}

// ---------- copy, paste, drop, send
function copySelection(p = focusedPane()) {
  if (isPreview(p)) { api.artifacts.command(p.id, 'copy'); return true; }
  if (!p || !p.term || !p.term.hasSelection()) return false;
  api.clipboard.writeText(p.term.getSelection());
  return true;
}

/** Paste from a command (palette): the standard Paste, into the focused terminal (see pasteEvent). */
async function pasteInto(p = focusedPane()) {
  if (isPreview(p)) return api.artifacts.command(p.id, 'paste');
  if (!p || !p.term || !p.alive) return;
  p.term.focus();
  await api.clipboard.paste();
}

/** ⌘V and Paste in a terminal pane: macOS gives the window the clipboard with the paste. Files and folders
 *  copied in Finder become their escaped paths, a picture is saved as a PNG and its path typed, text is text
 *  (as Terminal does). xterm's own paste is stopped so nothing is typed twice. */
function pasteEvent(p, e) {
  const dt = e.clipboardData;
  if (!p || !dt) return;
  e.preventDefault();
  e.stopPropagation();
  const files = [...(dt.files || [])];
  const text = dt.getData('text/plain') || '';
  pasteContent(p, files, text);
}

async function pasteContent(p, files, text) {
  if (!p.term || !p.alive) return;
  const paths = [];
  const pictures = [];
  for (const f of files) {
    const fp = api.files.pathFor(f);
    if (fp) paths.push(fp);
    else if (/^image\//.test(f.type)) pictures.push(f);
  }
  const c = paste.classifyClipboard({ paths, text, hasImage: pictures.length > 0 });
  if (c.kind === 'paths') p.term.paste(paste.pathsToPasteText(c.paths));
  else if (c.kind === 'text') p.term.paste(c.text);
  else if (c.kind === 'image') {
    const f = pictures[0];
    const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
    const saved = await api.files.saveImage(new Uint8Array(await f.arrayBuffer()), ext);
    p.term.paste(paste.pathsToPasteText([saved]));
    toast('Pasted a picture as a file', saved, [], 'ok');
  } else {
    // Nothing the window could see (an older macOS, an unusual format): ask the main process.
    const r = await api.clipboard.readForPaste().catch(() => null);
    if (r && r.text) {
      p.term.paste(r.text);
      if (r.kind === 'image') toast('Pasted a picture as a file', r.path, [], 'ok');
    } else if (files.length || !text) {
      toast('Nothing to paste from that', 'A folder copied in Finder cannot be pasted here (macOS hands over its files, not the folder): drag the folder onto the pane instead.', [], 'warn');
    }
  }
  p.term.focus();
}

async function dropInto(p, dt) {
  if (isPreview(p) || !p.term || !p.alive) return;
  const files = [...(dt.files || [])];
  const paths = [];
  for (const f of files) {
    let fp = api.files.pathFor(f);
    if (!fp && /^image\//.test(f.type)) {
      const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      fp = await api.files.saveImage(new Uint8Array(await f.arrayBuffer()), ext);
    }
    if (fp) paths.push(fp);
  }
  if (paths.length) p.term.paste(paste.pathsToPasteText(paths));
  else {
    const text = dt.getData('text/plain');
    if (text) p.term.paste(text);
  }
  focusPaneId(p.id);
}

function lastReply(p) {
  if (!p || !p.term) return '';
  const buf = p.term.buffer.active;
  const lines = [];
  for (let i = 0; i < buf.length; i++) lines.push(buf.getLine(i)?.translateToString(true) ?? '');
  let end = lines.length - 1;
  const isPrompt = (l) => /^\s*(❯|›|\$|%|#)\s/.test(l) || /\S+@\S+.*[%$#]\s/.test(l) || /^[─━]{8,}/.test(l.trim());
  while (end >= 0 && (lines[end].trim() === '' || isPrompt(lines[end]) || /^(Interactive|~ )/.test(lines[end].trim()))) end--;
  let start = end;
  while (start > 0 && !isPrompt(lines[start - 1])) start--;
  return lines.slice(start, end + 1).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function otherPanes(p) {
  return [...S.panes.values()].filter((q) => q.id !== p.id && q.alive).map((q) => {
    const t = tabOf(q);
    return { id: q.id, label: t === tabOf(p) ? `${paneLabel(q)} (this tab)` : `${paneLabel(q)} (tab “${tabTitle(t)}”)` };
  });
}

function sendTo(fromP, targetId, text) {
  const t = S.panes.get(targetId);
  if (!t || !t.term || !text) return;
  t.term.paste(text);
  toast(`Sent to ${paneLabel(t)}`, 'The text is at its prompt. Press Enter there to run it.', [{ label: 'Go there', fn: () => focusPaneId(t.id) }]);
}

function pickTarget(p, text) {
  const targets = otherPanes(p);
  if (!targets.length) return toast('No other pane to send to', 'Split with ⌘D or open a tab with ⌘T first.', [], 'warn');
  sheet((panel) => {
    let sel = 0;
    const list = h('div', { class: 'list', role: 'listbox' });
    const draw = () => list.replaceChildren(...targets.map((t, i) => h('button', { class: i === sel ? 'sel' : '', onclick: () => { closeSheet(); sendTo(p, t.id, text); } }, t.label)));
    draw();
    panel.append(h('h2', { text: 'Send selection to' }), h('div', { class: 'sub', text: 'It is pasted at that prompt, not run. You press Enter there.' }), list);
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { sel = (sel + 1) % targets.length; draw(); e.preventDefault(); }
      if (e.key === 'ArrowUp') { sel = (sel - 1 + targets.length) % targets.length; draw(); e.preventDefault(); }
      if (e.key === 'Enter') { closeSheet(); sendTo(p, targets[sel].id, text); e.preventDefault(); }
    });
  });
}

/** Save a note to memory: the selected text, or (with nothing selected) Copilot's last reply.
 *  Inside Copilot the mouse belongs to Copilot, so a selection needs ⌥ while dragging. */
async function saveToMemory(p = focusedPane()) {
  if (isPreview(p)) p = S.panes.get(L.panes(activeTab().tree).find((id) => !isPreview(S.panes.get(id))));
  if (!p || !p.term) return;
  const st = await api.memory.status();
  if (!st.installed) return toast('Memory is not set up', 'Install the copilot-memory-kit (ck), then try again.', [], 'warn');
  const selected = (p.term.getSelection() || '').trim();
  let text = selected;
  let from = 'the text you selected';
  if (!text && isCopilot(p)) {
    const info = await api.copilot.session(p.id).catch(() => null);
    text = ((info && info.reply) || lastReply(p) || '').trim();
    from = 'Copilot’s last reply';
  }
  if (!text) from = '';
  const firstLine = (text.split('\n').find((l) => l.trim()) || '').replace(/^[●❯>$%#\s]+/, '').replace(/[*_`#]/g, '').slice(0, 80);
  sheet((panel) => {
    const title = h('input', { type: 'text', value: firstLine, placeholder: 'What should Copilot remember?', 'aria-label': 'Title' });
    const kind = h('select', { 'aria-label': 'Kind' }, [['decision', 'Decision: something we chose'], ['note', 'Note: a fact worth keeping'], ['plan', 'Plan: what we will do'], ['person', 'Person: who someone is']].map(([k, t]) => h('option', { value: k, text: t })));
    const body = h('textarea', { rows: '6', placeholder: 'Details (optional)', 'aria-label': 'Details' });
    body.value = text.slice(0, 4000);
    const save = async () => {
      if (!title.value.trim()) { title.focus(); return toast('A title is needed', 'One line that says what to remember.', [], 'warn'); }
      closeSheet();
      const r = await api.memory.save({ title: title.value, kind: kind.value, text: body.value, cwd: p.cwd });
      if (r && r.ok) toast('Saved to memory', `${title.value.trim()} · Copilot sees it in new sessions in ${folderName(p.cwd)}.`, [{ label: 'Show memory', fn: () => toggleDrawer(true) }], 'ok');
      else toast('Could not save to memory', (r && r.error) || 'Unknown error', [], 'warn');
    };
    panel.append(
      h('h2', { text: 'Save to memory' }),
      h('div', { class: 'sub', text: from ? `Filled in from ${from}. Edit anything before saving.` : 'Nothing was selected. Write the note yourself, or select text first (inside Copilot, hold ⌥ while dragging).' }),
      h('label', {}, 'Title', title),
      h('label', {}, 'Kind', kind),
      h('label', {}, 'Details', body),
      h('div', { class: 'sub', text: `Saved by ck for the project in ${prettyPath(p.cwd)}.` }),
      h('div', { class: 'buttons' }, h('span', { class: 'tok', text: '⌘↩ to save' }), h('button', { text: 'Cancel', onclick: closeSheet }), h('button', { class: 'primary', text: 'Save', onclick: save })),
    );
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.target !== body)) { e.preventDefault(); save(); }
    });
  });
}

async function contextMenu(p) {
  if (isPreview(p)) return;
  focusPaneId(p.id);
  const tab = tabOf(p);
  const r = await api.menu.context({ hasSelection: !!(p.term && p.term.hasSelection()), copilot: isCopilot(p), targets: otherPanes(p), zoomed: !!tab.zoom });
  if (!r) return;
  if (r.action === 'sendTo') return sendTo(p, r.target, p.term.getSelection());
  run(r.action);
}

// ---------- find
function openFind(p = focusedPane()) {
  if (isPreview(p)) return toast('Find works in terminal panes', 'Artifact pages have their own search where they offer one.', [], 'warn');
  if (!p || !p.term) return;
  let bar = p.el.querySelector('.findbar');
  if (bar) { bar.querySelector('input').select(); bar.querySelector('input').focus(); return; }
  const input = h('input', { type: 'text', 'aria-label': 'Find in pane', placeholder: 'Find' });
  const count = h('span', { class: 'count' });
  const go = (back) => (back ? p.search.findPrevious(input.value, { decorations: FIND_DECORATIONS }) : p.search.findNext(input.value, { decorations: FIND_DECORATIONS, incremental: false }));
  const close = () => { p.search.clearDecorations(); bar.remove(); p.term.focus(); };
  bar = h('div', { class: 'findbar' }, input, count,
    h('button', { 'aria-label': 'Previous ⇧⌘G', text: '↑', onclick: () => go(true) }),
    h('button', { 'aria-label': 'Next ⌘G', text: '↓', onclick: () => go(false) }),
    h('button', { 'aria-label': 'Close', text: '✕', onclick: close }));
  p.search.onDidChangeResults(({ resultIndex, resultCount }) => { count.textContent = resultCount ? `${resultIndex + 1} of ${resultCount}` : input.value ? 'none' : ''; });
  input.addEventListener('input', () => p.search.findNext(input.value, { decorations: FIND_DECORATIONS, incremental: true }));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey); }
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  p.el.append(bar);
  input.focus();
}

// ---------- needs you
function needsYou(p, message) {
  const tab = tabOf(p);
  const looking = S.windowFocused && tab === activeTab() && tab.focus === p.id;
  if (looking) return;
  p.needs = true;
  tab.needs = true;
  renderChrome();
  if (!S.windowFocused || tab !== activeTab()) api.notify({ title: `${tabTitle(tab)} needs you`, body: `${paneLabel(p)}: ${message || 'waiting for you'}`.slice(0, 200) });
}

function gotoNeedsYou() {
  for (const t of S.tabs) {
    const id = L.panes(t.tree).find((pid) => S.panes.get(pid).needs);
    if (id) return focusPaneId(id);
  }
}

// ---------- chrome
function renderChrome() {
  const bar = $('#tabbar');
  bar.replaceChildren(...S.tabs.map((t, i) => {
    const agents = L.panes(t.tree).map((id) => S.panes.get(id)).filter(Boolean);
    const working = agents.some((q) => q.agent === 'working');
    const done = i !== S.active && agents.some((q) => q.agent === 'done');
    const linked = agents.some((q) => S.links.some((k) => k.a === q.id || k.b === q.id));
    const dot = t.needs ? h('span', { class: 'dot needs', title: 'Needs you' }) : working ? h('span', { class: 'dot working', title: 'Copilot is working' }) : done ? h('span', { class: 'dot done', title: 'Copilot finished' }) : t.error ? h('span', { class: 'dot error', title: 'A program ended with an error' }) : null;
    const copilots = agents.filter(isCopilot).length;
    const count = agents.length;
    const hint = `${tabTitle(t)}: ${agents.map(activity).join(', ')}${i < 9 ? ` · ⌘${i + 1}` : ''} · double-click to rename`;
    const b = h('button', { class: `tab${i === S.active ? ' active' : ''}`, role: 'tab', title: hint, 'aria-selected': i === S.active ? 'true' : 'false', onclick: () => selectTab(i), ondblclick: () => renameTab(t) },
      h('button', { class: 'close', 'aria-label': 'Close tab', title: 'Close tab ⌥⌘W', text: '×', onclick: (e) => { e.stopPropagation(); closeTab(t); } }),
      dot, h('span', { class: 'name', text: tabTitle(t) }),
      copilots ? h('span', { class: 'chip copilot', text: copilots > 1 ? `Copilot ×${copilots}` : 'Copilot' }) : null,
      count > 1 ? h('span', { class: 'chip', title: `${count} panes`, text: `${count} panes` }) : null,
      linked ? h('span', { class: 'link', title: 'Connected session', text: '⇄' }) : null, i < 9 ? h('span', { class: 'key', text: `⌘${i + 1}` }) : null);
    return b;
  }), h('button', { id: 'new-tab', 'aria-label': 'New tab', title: 'New tab ⌘T', text: '+', onclick: () => newTab() }));
  const t = activeTab();
  const p = focusedPane();
  let title = 'Orchard';
  if (t && p) {
    const where = isPreview(p) ? '' : ` in ${prettyPath(p.cwd)}`;
    title = `${t.customTitle ? `${t.customTitle} — ` : ''}${activity(p)}${where}`;
  }
  $('#window-title').textContent = title;
  document.title = title;
  drawToolbar();
  const welcome = $('#welcome');
  const showWelcome = !S.tabs.length;
  if (showWelcome && welcome.classList.contains('hidden')) drawWelcome();
  welcome.classList.toggle('hidden', !showWelcome);
}

// ---------- toolbar: everything you would otherwise need a shortcut for
const TOOLS = [
  ['copilot', '✦', 'Copilot', 'Start Copilot in a new pane beside this one, in the same folder', '⇧⌘N', 'newCopilot'],
  ['split', '◫', 'Split', 'Split this pane: right ⌘D, down ⇧⌘D', '⌘D', 'splitRight'],
  ['artifacts', '▦', 'Artifacts', 'Show or collapse the slides, docs and pages Copilot made', '⌥⌘P', 'togglePreview'],
  ['memory', '◆', 'Memory', 'What Copilot remembers about this folder', '⌥⌘M', 'memory'],
  ['connect', '⇄', 'Connect', 'Send this Copilot’s work to another Copilot', '⌥⌘L', 'connect'],
];
function drawToolbar() {
  const bar = $('#toolbar');
  const none = !S.tabs.length;
  const tool = ([key, icon, label, tip, keys, name]) => {
    const off = none && key !== 'copilot';
    return h('button', { class: `tool${off ? ' off' : ''}`, title: `${tip}  ${keys}`, 'aria-label': label, disabled: off, onclick: () => run(name) }, h('span', { class: 'ti', text: icon }), h('span', { class: 'tl', text: label }));
  };
  bar.replaceChildren(...TOOLS.map(tool),
    h('button', { class: 'tool search', title: 'Search panes, artifacts, memory and every command  ⌘K', 'aria-label': 'Search and commands', onclick: () => run('palette') }, h('span', { class: 'tl', text: 'Search and commands' }), h('kbd', { text: '⌘K' })),
    h('button', { class: 'tool help', title: 'All keyboard shortcuts  ⌘/', 'aria-label': 'Keyboard shortcuts', onclick: () => run('shortcuts') }, h('span', { class: 'ti', text: '?' })),
    h('button', { class: 'tool help', title: 'Settings  ⌘,', 'aria-label': 'Settings', onclick: () => run('settings') }, h('span', { class: 'ti', text: '⚙' })));
}

// ---------- welcome: shown when no tab is open (first launch, or after closing the last tab)
async function drawWelcome() {
  const box = $('#welcome');
  const [recent, info, mem, oa] = await Promise.all([api.recent.list().catch(() => []), api.info(), api.memory.status().catch(() => ({})), api.artifacts.status().catch(() => ({}))]);
  if (S.tabs.length) return;
  const big = (icon, title, sub, keys, fn, primary = false) => h('button', { class: `wbig${primary ? ' primary' : ''}`, onclick: fn },
    h('span', { class: 'wi', text: icon }), h('span', { class: 'wt' }, h('b', { text: title }), h('small', { text: sub })), h('kbd', { text: keys }));
  const recentRows = recent.length
    ? recent.map((dir) => h('div', { class: 'wrow' },
      h('button', { class: 'wopen', title: `Open a terminal in ${prettyPath(dir)}`, onclick: () => openFolderTab(dir) }, h('b', { text: basename(dir) }), h('small', { text: prettyPath(dir) })),
      h('button', { class: 'wcop', title: `Start Copilot in ${prettyPath(dir)}`, onclick: () => openFolderTab(dir, { copilot: true }) }, '✦ Copilot')))
    : [h('div', { class: 'sub', text: 'Folders you open show up here.' })];
  const status = (ok, text, fix) => h('div', { class: `wstat${ok ? ' ok' : ''}` }, h('span', { class: 'dot' }), h('span', { text }), fix ? h('small', { text: fix }) : null);
  const oaWords = { ready: 'Artifact pages: ready', starting: 'Artifact pages: starting…', missing: 'Artifact pages: not set up', error: 'Artifact pages: stopped', off: 'Artifact pages: starting…' };
  box.replaceChildren(h('div', { class: 'wcol' },
    h('div', { class: 'whead' },
      h('div', { class: 'wlogo', 'aria-hidden': 'true' }, h('span'), h('span'), h('span')),
      h('div', {}, h('h1', { text: 'Orchard' }), h('div', { class: 'sub', text: 'Run several Copilot sessions side by side. Each tab is a folder; each pane in it is a terminal.' }))),
    h('div', { class: 'wbigs' },
      big('✦', 'Start Copilot in a folder…', 'Pick your project. Copilot starts there in a new tab.', '⇧⌘O', () => run('copilotInFolder'), true),
      big('›_', 'Open a terminal', 'A normal shell in your home folder.', '⌘T', () => run('newTab')),
      big('▢', 'Open a folder…', 'A shell in the folder you pick.', '⌘O', () => run('openFolder'))),
    h('section', {}, h('h3', { text: 'Recent folders' }), h('div', { class: 'wrecent' }, recentRows)),
    h('section', {}, h('h3', { text: 'Five shortcuts worth learning' }), h('div', { class: 'wkeys' },
      [['⌘K', 'Search and every command'], ['⌘T', 'New tab'], ['⌘D', 'Split the pane'], ['⇧⌘N', 'Copilot beside this pane'], ['⌘/', 'All shortcuts']].map(([k, t]) => h('div', { class: 'wkey' }, h('kbd', { text: k }), h('span', { text: t }))))),
    h('div', { class: 'wstats' },
      status(!!info.copilot, info.copilot ? 'Copilot CLI: found' : 'Copilot CLI: not found', info.copilot ? '' : 'brew install copilot-cli'),
      status(!!mem.installed, mem.installed ? `Memory: ck ${mem.version || ''}` : 'Memory: not set up', mem.installed ? '' : 'install the copilot-memory-kit'),
      status(oa.state === 'ready', oaWords[oa.state] || 'Artifact pages', oa.state === 'missing' ? 'run ./install.sh' : ''))));
}

/** A new tab in `dir`, optionally starting Copilot there. */
function openFolderTab(dir, { copilot = false } = {}) {
  api.recent.add(dir);
  return newTab({ cwd: dir, copilot });
}
async function pickAndOpen({ copilot = false } = {}) {
  const dir = await api.pickFolder(copilot ? 'Start Copilot in a folder' : 'Open a folder');
  if (dir) openFolderTab(dir, { copilot });
}

function renameTab(t = activeTab()) {
  if (!t) return;
  sheet((panel) => {
    const input = h('input', { type: 'text', value: tabTitle(t), 'aria-label': 'Tab name' });
    const done = () => { t.customTitle = input.value.trim(); closeSheet(); renderChrome(); saveSoon(); };
    panel.append(h('h2', { text: 'Rename tab' }), input, h('div', { class: 'sub', text: 'Leave it empty to name the tab after its folder.' }),
      h('div', { class: 'buttons' }, h('button', { text: 'Cancel', onclick: closeSheet }), h('button', { class: 'primary', text: 'Rename', onclick: done })));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } });
  });
}

const SHORTCUTS = [
  ['Tabs and panes', [['Start Copilot in a folder', '⇧⌘O'], ['Open a folder', '⌘O'], ['New tab', '⌘T'], ['Go to tab 1–9', '⌘1 … ⌘9'], ['Tab that needs you', '⇧⌘U'], ['Split right', '⌘D'], ['Split down', '⇧⌘D'], ['Move between panes', '⌥⌘ ←↑↓→'], ['Next / previous pane', '⌘] / ⌘['], ['Zoom pane', '⇧⌘↩'], ['Restart pane', '⌘R'], ['Close pane', '⌘W'], ['Close tab', '⌥⌘W']]],
  ['Copy and send', [['Copy', '⌘C'], ['Paste (text, files, pictures)', '⌘V'], ['Copy last reply', '⇧⌘C'], ['Send selection to…', '⌥⌘S'], ['Find in pane', '⌘F'], ['Clear pane', '⇧⌘K']]],
  ['Copilot, artifacts, memory', [['Command palette', '⌘K'], ['New Copilot pane, same folder', '⇧⌘N'], ['Show or collapse artifacts', '⌥⌘P'], ['Artifact library', '⌥⌘A'], ['Reload artifact', '⌥⌘R'], ['Memory', '⌥⌘M'], ['Save to memory', '⇧⌘M'], ['Connect session', '⌥⌘L'], ['Bigger / smaller text', '⌘= / ⌘-'], ['Settings', '⌘,'], ['All shortcuts', '⌘/']]],
];
function showShortcuts() {
  sheet((panel) => {
    panel.append(h('h2', { text: 'Keyboard shortcuts' }), h('div', { class: 'shortcuts' }, SHORTCUTS.map(([title, rows]) => h('div', {}, h('h3', { text: title }), rows.map(([a, b]) => h('div', { class: 'k' }, h('span', { text: a }), h('span', { text: b })))))),
      h('div', { class: 'sub', text: 'Drop or paste files and folders to type their paths. Paste a picture to save it as a file and type its path.' }),
      h('div', { class: 'buttons' }, h('button', { class: 'primary', text: 'Done', onclick: closeSheet })));
  }, { wide: true });
}

function showSettings() {
  sheet((panel) => {
    const s = S.settings;
    const check = (key, label) => {
      const box = h('input', { type: 'checkbox' });
      box.checked = !!s[key];
      box.addEventListener('change', () => api.settings.set(key, box.checked));
      return h('label', { class: 'row' }, box, label);
    };
    const limit = h('select', { 'aria-label': 'Reply limit' }, [1, 2, 3, 5, 8, 10, 20].map((n) => h('option', { value: String(n), text: `${n} repl${n === 1 ? 'y' : 'ies'}` })));
    limit.value = String(s.connectLimit);
    limit.addEventListener('change', () => api.settings.set('connectLimit', Number(limit.value)));
    const oaLine = h('div', { class: 'sub' });
    const memLine = h('div', { class: 'sub' });
    api.artifacts.status().then((st) => {
      const words = { ready: `Open Artifacts ${st.version || ''} is running on this Mac only.`, starting: 'Open Artifacts is starting.', missing: 'Open Artifacts is not set up: run ./install.sh.', error: `Open Artifacts stopped: ${st.error}`, off: 'Open Artifacts is off.' };
      oaLine.replaceChildren(words[st.state] || st.state, ' ', h('a', { href: '#', text: 'Log', onclick: (e) => { e.preventDefault(); showOaLog(); } }));
    });
    api.memory.status().then((m) => { memLine.textContent = m.installed ? `Memory: ck ${m.version}.` : 'Memory: ck is not installed.'; });
    const theme = h('select', { 'aria-label': 'Theme' }, ['dark', 'light'].map((t) => h('option', { value: t, text: t === 'dark' ? 'Dark' : 'Light' })));
    theme.value = s.theme;
    theme.addEventListener('change', () => api.settings.set('theme', theme.value));
    const size = h('select', { 'aria-label': 'Text size' }, [11, 12, 13, 14, 15, 16, 18, 20].map((n) => h('option', { value: String(n), text: `${n} pt` })));
    size.value = String(s.fontSize);
    size.addEventListener('change', () => api.settings.set('fontSize', Number(size.value)));
    const folder = h('select', { 'aria-label': 'New tabs open in' }, h('option', { value: 'current', text: 'The folder of the pane I am in' }), h('option', { value: 'home', text: 'My home folder' }));
    folder.value = s.newTabFolder;
    folder.addEventListener('change', () => api.settings.set('newTabFolder', folder.value));
    const cmd = h('input', { type: 'text', value: s.newTabCommand, placeholder: 'Nothing: just a shell', 'aria-label': 'Command for new tabs', spellcheck: 'false' });
    const saveCmd = () => api.settings.set('newTabCommand', cmd.value.trim());
    cmd.addEventListener('change', saveCmd);
    cmd.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveCmd(); cmd.blur(); } });
    const preset = (label, value) => h('button', { class: 'preset', type: 'button', text: label, onclick: () => { cmd.value = value; saveCmd(); } });
    const copCmd = h('input', { type: 'text', value: s.copilotCommand, placeholder: 'copilot', 'aria-label': 'Copilot command', spellcheck: 'false' });
    const saveCop = () => api.settings.set('copilotCommand', copCmd.value.trim() || 'copilot');
    copCmd.addEventListener('change', saveCop);
    copCmd.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveCop(); copCmd.blur(); } });
    const copPreset = (label, value) => h('button', { class: 'preset', type: 'button', text: label, onclick: () => { copCmd.value = value; saveCop(); } });
    panel.classList.add('settings');
    panel.append(h('h2', { text: 'Settings' }),
      h('h3', { text: 'New tabs' }),
      h('label', {}, 'Open in', folder),
      h('label', {}, 'Run this command when a new tab opens', cmd),
      h('div', { class: 'presets' }, h('span', { text: 'Quick picks:' }), preset('Nothing', ''), preset('Copilot', 'copilot'), preset('Copilot, resume last session', 'copilot --continue'), preset('git status', 'git status')),
      h('div', { class: 'sub', text: 'It runs in the new tab’s shell as if you typed it. Restored tabs and split panes do not run it.' }),
      h('h3', { text: 'Copilot' }),
      h('label', {}, 'Command that starts Copilot (⇧⌘N, the ✦ Copilot button, Start Copilot in a folder)', copCmd),
      h('div', { class: 'presets' }, h('span', { text: 'Quick picks:' }), copPreset('copilot', 'copilot'), copPreset('Resume last session', 'copilot --continue'), copPreset('Allow all tools', 'copilot --allow-all-tools')),
      h('h3', { text: 'Look' }),
      h('label', {}, 'Theme', theme), h('label', {}, 'Text size', size),
      h('h3', { text: 'Window' }),
      check('restoreTabs', 'Bring back my tabs and panes when Orchard opens'),
      check('resumeCopilot', 'Resume Copilot sessions when Orchard opens (your Copilot command with --continue)'),
      check('dimInactivePanes', 'Dim panes that are not focused'),
      check('notifyWhenNeeded', 'Show a Mac notification when another tab needs me'),
      check('optionIsMeta', 'Use Option as Meta (for Emacs-style keys)'),
      h('h3', { text: 'Copilot and artifacts' }),
      check('autoOpenArtifacts', 'Open an artifact beside the Copilot that is making it'),
      check('collapseForArtifacts', 'When an artifact opens, collapse the tab’s other panes (they come back when it closes)'),
      check('nudgeOnComments', 'When I comment on an artifact, put a note at Copilot’s prompt'),
      check('openPagesInOrchard', 'Show pages Copilot opens in Orchard, not in the browser'),
      check('allowLanSharing', 'Allow sharing artifacts on my local network (Share › LAN)'),
      h('div', { class: 'sub', text: 'Off: artifacts stay on this Mac. On: an artifact you share in its Share panel is served over plain HTTP to anyone on the same network who has the link. Leave it off on office or public Wi-Fi.' }),
      h('label', {}, 'Connected sessions stop after', limit),
      oaLine, memLine,
      h('div', { class: 'buttons' }, h('button', { class: 'primary', text: 'Done', onclick: closeSheet })));
  });
}

function applySettings(s) {
  S.settings = s;
  document.documentElement.classList.toggle('light', s.theme === 'light');
  for (const p of S.panes.values()) {
    if (!p.term) continue;
    p.term.options.theme = THEMES[s.theme];
    p.term.options.fontSize = s.fontSize;
    p.term.options.fontFamily = s.fontFamily;
    p.term.options.macOptionIsMeta = s.optionIsMeta;
    fitSoon(p);
  }
  S.tabs.forEach(applyDim);
}

// ---------- info, saving, restoring
async function refreshInfo(p) {
  if (!p || isPreview(p) || !p.alive) return;
  const i = await api.pty.info(p.id);
  if (!i || !i.alive) return;
  const changed = i.cwd !== p.cwd || i.process !== p.proc;
  if (i.cwd) p.cwd = i.cwd;
  const wasCopilot = p.proc === 'copilot';
  p.proc = i.process || '';
  if (wasCopilot && p.proc !== 'copilot' && p.proc !== 'node') copilotEnded(p);
  if (changed) { renderChrome(); saveSoon(); }
}
setInterval(() => {
  const t = activeTab();
  if (t) L.panes(t.tree).forEach((id) => refreshInfo(S.panes.get(id)));
}, 1500);
setInterval(() => S.tabs.forEach((t) => t !== activeTab() && L.panes(t.tree).forEach((id) => refreshInfo(S.panes.get(id)))), 6000);

let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
function saveNow() {
  const tabs = S.tabs.map((t) => ({
    customTitle: t.customTitle,
    focus: L.panes(t.tree).indexOf(t.focus),
    tree: L.mapPanes(t.tree, (n) => {
      const p = S.panes.get(n.id);
      if (isPreview(p)) return { type: 'pane', id: n.id, kind: 'preview', cwd: p.cwd || '', artifactId: p.artifactId || null, home: !!p.home, collapsed: !!p.collapsed };
      return { type: 'pane', id: n.id, cwd: p.cwd || '', copilot: isCopilot(p), collapsed: !!p.collapsed, auto: !!p.autoCollapsed };
    }),
  }));
  api.layout.save({ version: 1, active: S.active, tabs });
}

function restore(layout) {
  if (!layout || layout.version !== 1 || !Array.isArray(layout.tabs) || !layout.tabs.length) return false;
  let count = 0;
  for (const saved of layout.tabs.slice(0, 30)) {
    const tree = L.validate(saved.tree);
    if (!tree) continue;
    const tab = { id: newId('t'), view: h('div', { class: 'tabview hidden' }), tree: null, focus: null, zoom: null, customTitle: typeof saved.customTitle === 'string' ? saved.customTitle.slice(0, 80) : '', needs: false, error: false };
    $('#tabs').append(tab.view);
    tab.tree = L.mapPanes(tree, (n) => {
      const preview = n.kind === 'preview';
      const p = makePane(tab, { cwd: typeof n.cwd === 'string' ? n.cwd : '', copilot: n.copilot === true, kind: preview ? 'preview' : 'term', artifactId: typeof n.artifactId === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(n.artifactId) ? n.artifactId : null, home: n.home === true, collapsed: n.collapsed === true, auto: n.auto === true });
      if (!preview) count++;
      return L.pane(p.id);
    });
    const ids = L.panes(tab.tree);
    tab.focus = ids[Math.max(0, Math.min(ids.length - 1, saved.focus | 0))];
    if (ids.every((id) => isPreview(S.panes.get(id)))) { ids.forEach((id) => S.panes.delete(id)); tab.view.remove(); continue; }
    S.tabs.push(tab);
  }
  if (!S.tabs.length) return false;
  selectTab(Math.max(0, Math.min(S.tabs.length - 1, layout.active | 0)));
  toast(`Restored ${S.tabs.length} tab${S.tabs.length > 1 ? 's' : ''} and ${count} pane${count > 1 ? 's' : ''}`, S.settings.resumeCopilot ? `Copilot sessions are resumed with ${K.resumeCommand(copilotCommand())}. Other programs were not restarted.` : 'Programs were not restarted.');
  return true;
}

// ---------- artifact previews (Open Artifacts, running on this Mac)
const TYPE_NAMES = { deck: 'Slides', slides: 'Slides', canvas: 'Design', design: 'Design', doc: 'Doc', docs: 'Doc', sheet: 'Sheet', sheets: 'Sheet', dashboard: 'Data', data: 'Data', whiteboard: 'Whiteboard', motion: 'Motion', page: 'Page', 'design-system': 'Design system' };
const typeName = (t) => TYPE_NAMES[String(t || '').toLowerCase()] || (t ? String(t)[0].toUpperCase() + String(t).slice(1) : 'Artifact');
const drawerOpen = () => !$('#drawer').classList.contains('hidden');
const previewIn = (tab) => tab && tab.tree ? L.panes(tab.tree).map((id) => S.panes.get(id)).find(isPreview) || null : null;

function makePreviewPane(tab, id, { cwd, artifactId, home, collapsed = false }) {
  const title = h('span', { class: 'ptitle', text: home ? 'Artifact library' : 'Artifact' });
  const kind = h('span', { class: 'pkind' });
  const flash = h('span', { class: 'pflash', text: 'Updated' });
  const btn = (label, text, fn) => h('button', { 'aria-label': label, title: label, text, onclick: (e) => { e.stopPropagation(); fn(); } });
  const head = h('div', { class: 'phead' }, kind, title, flash, h('span', { class: 'grow' }),
    btn('Back', '‹', () => api.artifacts.command(id, 'back')),
    btn('Reload ⌥⌘R', '↻', () => reloadPreview(S.panes.get(id))),
    btn('Artifact library ⌥⌘A', '▦', () => setPreviewTarget(S.panes.get(id), { home: true })),
    btn('Zoom pane ⇧⌘↩', '⤢', () => { focusPaneId(id, false); zoomPane(); }),
    btn('Collapse to the side ⌥⌘P (click the strip to bring it back)', '⇥', () => setCollapsed(S.panes.get(id), true)),
    btn('Close the artifact pane', '✕', () => closePane(S.panes.get(id), false)));
  const body = h('div', { class: 'pbody' });
  const stripTitle = h('span', { class: 'vt' });
  const stripDot = h('span', { class: 'sdot', title: 'Changed while collapsed' });
  const strip = h('button', { class: 'pstrip', title: 'Show the artifact ⌥⌘P', 'aria-label': 'Show the artifact', onclick: (e) => { e.stopPropagation(); setCollapsed(S.panes.get(id), false); } },
    h('span', { class: 'si', text: '⇤' }), stripDot, stripTitle);
  const el = h('div', { class: `pane preview${collapsed ? ' collapsed' : ''}`, 'data-pane': id }, head, body, strip);
  const p = { id, kind: 'preview', tabId: tab.id, el, head, body, titleEl: title, kindEl: kind, flashEl: flash, stripTitle, stripDot, collapsed, cwd, artifactId, home, url: '', pageTitle: '', state: 'idle', error: '', needs: false, alive: false, agent: 'idle' };
  S.panes.set(id, p);
  el.addEventListener('mousedown', () => focusPaneId(id, false), true);
  new ResizeObserver(() => syncViews()).observe(body);
  setPreviewTarget(p, { artifactId, home });
  return p;
}

function drawPreviewState(p) {
  const a = S.artifacts.find((x) => x.id === p.artifactId);
  p.titleEl.textContent = p.home ? 'Artifact library' : (a && a.title) || p.pageTitle || 'Artifact';
  p.kindEl.textContent = p.home ? '' : a ? typeName(a.type) : '';
  p.kindEl.style.display = p.kindEl.textContent ? '' : 'none';
  // A showing page has its own title bar; Orchard's bar is for the states before it.
  p.el.classList.toggle('ready', p.state === 'ready');
  p.el.classList.toggle('page', !p.home);
  p.stripTitle.textContent = p.titleEl.textContent;
  syncViews();
  if (p.state === 'ready' || p.state === 'loading') {
    p.body.replaceChildren(p.state === 'loading' ? h('div', { class: 'pstate' }, h('div', { class: 'spinner' }), h('div', { class: 'sub', text: 'Opening…' })) : '');
    return;
  }
  const box = (title, sub, ...actions) => h('div', { class: 'pstate' }, h('div', { class: 'big', text: title }), h('div', { class: 'sub', text: sub }), actions.length ? h('div', { class: 'acts' }, actions) : null);
  const action = (label, fn, primary = false) => h('button', { class: primary ? 'primary' : '', text: label, onclick: fn });
  let node;
  switch (p.state) {
    case 'missing':
      node = box('Open Artifacts is not set up', 'Run ./install.sh in the Orchard folder. It sets up Open Artifacts on this Mac and connects it to Copilot.', action('Check again', () => api.artifacts.restart(), true));
      break;
    case 'starting':
      node = h('div', { class: 'pstate' }, h('div', { class: 'spinner' }), h('div', { class: 'big', text: 'Starting Open Artifacts…' }), h('div', { class: 'sub', text: 'It runs on this Mac only. This takes a few seconds the first time.' }));
      break;
    case 'error':
      node = box('The artifact could not open', p.error || S.oa.error || 'Open Artifacts stopped.', action('Retry', () => { api.artifacts.restart(); setPreviewTarget(p, { artifactId: p.artifactId, home: p.home }); }, true), action('Show log', showOaLog));
      break;
    case 'removed':
      node = box('This artifact was deleted', 'Its folder is gone. Open the library to see the others.', action('Open library', () => setPreviewTarget(p, { home: true }), true));
      break;
    default:
      node = box('No artifacts here yet', 'Ask Copilot for slides, a doc, a design or a dashboard (for example: /open-artifacts deck about our Q3 plan). It opens here as Copilot makes it.', action('Open library', () => setPreviewTarget(p, { home: true }), true));
  }
  p.body.replaceChildren(node);
}

async function setPreviewTarget(p, { artifactId = null, home = false } = {}) {
  if (!p) return;
  p.artifactId = home ? null : artifactId;
  p.home = !!home;
  p.error = '';
  const st = S.oa.state;
  if (st !== 'ready') {
    p.url = '';
    p.state = st === 'missing' ? 'missing' : st === 'error' ? 'error' : 'starting';
    drawPreviewState(p);
    syncViews();
    saveSoon();
    return;
  }
  if (!p.home && !p.artifactId) {
    p.url = '';
    p.state = 'empty';
    drawPreviewState(p);
    syncViews();
    saveSoon();
    return;
  }
  try {
    const url = p.home ? await api.artifacts.home() : (await api.artifacts.view(p.artifactId)).url;
    if (!url) throw new Error('Open Artifacts gave no address for it.');
    p.url = url;
    p.state = 'loading';
  } catch (e) {
    p.url = '';
    const gone = !p.home && !S.artifacts.some((a) => a.id === p.artifactId);
    p.state = gone ? 'removed' : 'error';
    p.error = String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }
  drawPreviewState(p);
  syncViews();
  saveSoon();
}

function reloadPreview(p = focusedPane()) {
  if (!isPreview(p)) p = previewIn(activeTab());
  if (!p) return;
  if (p.url) api.artifacts.command(p.id, 'reload');
  else setPreviewTarget(p, { artifactId: p.artifactId, home: p.home });
}

/** Opens a preview next to `from` (a terminal pane), or reuses the tab's preview. */
function openPreview(from, target, { focus = true, expand = true } = {}) {
  const tab = from ? tabOf(from) : activeTab();
  if (!tab) return null;
  let p = previewIn(tab);
  if (p) {
    if (target.home || target.artifactId !== p.artifactId || p.state !== 'ready') setPreviewTarget(p, target);
    if (p.collapsed) {
      if (expand) setCollapsed(p, false);
      else p.stripDot.classList.add('on');
    }
  } else {
    const src = from && !isPreview(from) ? from : S.panes.get(tab.focus);
    p = makePane(tab, { kind: 'preview', cwd: src ? src.cwd : '', artifactId: target.artifactId || null, home: !!target.home });
    tab.zoom = null;
    tab.tree = L.addRight(tab.tree, p.id, L.panes(tab.tree).length > 1 ? 0.4 : 0.5);
    if (expand) collapseOthersFor(p, from, false);
    renderTab(tab);
  }
  if (p && !p.collapsed && expand && from && !isPreview(from)) collapseOthersFor(p, from);
  if (focus) requestAnimationFrame(() => focusPaneId(p.id, false));
  saveSoon();
  return p;
}

/** The newest artifact for a pane: made by its Copilot session, else kept in its folder. */
function artifactFor(p) {
  if (!p) return null;
  const mine = p.sessionId ? S.artifacts.filter((a) => a.owner === `copilot:${p.sessionId}`) : [];
  if (mine.length) return mine[0];
  const dir = (p.cwd || '').replace(/\/+$/, '') + '/';
  return S.artifacts.find((a) => a.root && (a.root + '/').startsWith(dir) && dir !== '/') || null;
}

function togglePreview() {
  const tab = activeTab();
  if (!tab) return;
  const existing = previewIn(tab);
  if (existing) return setCollapsed(existing, !existing.collapsed);
  const p = focusedPane();
  const a = artifactFor(p);
  openPreview(p, { artifactId: a ? a.id : null }, { focus: false });
}

/** Collapse the artifact pane to a thin strip on the right (its page stays loaded), or bring it back. */
function setCollapsed(p, on, { render = true, auto = false } = {}) {
  if (!p || !!p.collapsed === on) return;
  const tab = tabOf(p);
  const open = L.panes(tab.tree).map((id) => S.panes.get(id)).filter((q) => q && !q.collapsed);
  if (on && open.length <= 1) return; // a tab always keeps one pane open
  p.collapsed = on;
  p.autoCollapsed = on && auto;
  p.el.classList.toggle('collapsed', on);
  if (!isPreview(p)) p.stripTitle.textContent = paneLabel(p);
  if (!on && isPreview(p)) p.stripDot.classList.remove('on');
  if (tab.zoom === p.id && on) tab.zoom = null;
  if (on && tab.focus === p.id) tab.focus = (open.find((q) => q !== p && !isPreview(q)) || open.find((q) => q !== p)).id;
  if (isPreview(p)) {
    if (on) restoreAutoCollapsed(tab, false);
    else collapseOthersFor(p, null, false);
  }
  if (!on && !isPreview(p)) tab.focus = p.id;
  if (!render) return;
  renderTab(tab);
  if (tab === activeTab()) focusPaneId(tab.focus, true);
  renderChrome();
  saveSoon();
}

/** An artifact opened in a tab with other panes: collapse them to strips (the Copilot it belongs to stays),
 *  so the artifact gets room. They come back when the artifact pane is collapsed or closed. */
function collapseOthersFor(pv, keep, render = true) {
  if (!S.settings.collapseForArtifacts || !pv || pv.collapsed) return;
  const tab = tabOf(pv);
  const terms = L.panes(tab.tree).map((id) => S.panes.get(id)).filter((q) => q && !isPreview(q));
  const stay = keep && !isPreview(keep) ? keep : terms.find((q) => q.id === tab.lastTerm) || terms.find((q) => isCopilot(q)) || terms[0];
  let changed = false;
  for (const q of terms) {
    if (q === stay || q.collapsed) continue;
    q.collapsed = true;
    q.autoCollapsed = true;
    q.el.classList.add('collapsed');
    q.stripTitle.textContent = paneLabel(q);
    changed = true;
  }
  const f = S.panes.get(tab.focus);
  if (f && f.collapsed && stay) tab.focus = stay.id;
  if (changed && render) { renderTab(tab); saveSoon(); }
}

/** Bring back the panes an artifact collapsed. */
function restoreAutoCollapsed(tab, render = true) {
  if (!tab || !tab.tree) return;
  let changed = false;
  for (const id of L.panes(tab.tree)) {
    const q = S.panes.get(id);
    if (q && q.autoCollapsed && q.collapsed) {
      q.collapsed = false;
      q.autoCollapsed = false;
      q.el.classList.remove('collapsed');
      changed = true;
    }
  }
  if (changed && render) { renderTab(tab); saveSoon(); }
}

function openLibrary() {
  const tab = activeTab();
  if (!tab) return;
  openPreview(focusedPane(), { home: true });
}

let syncQueued = false;
function syncViews() {
  if (syncQueued) return;
  syncQueued = true;
  requestAnimationFrame(() => {
    syncQueued = false;
    const blocked = sheetOpen() || drawerOpen();
    const tab = activeTab();
    const list = [];
    for (const p of S.panes.values()) {
      if (!isPreview(p)) continue;
      const t = tabOf(p);
      const shown = t === tab && (!t.zoom || t.zoom === p.id) && p.el.isConnected;
      const r = p.body.getBoundingClientRect();
      list.push({ id: p.id, url: p.url, visible: shown && !blocked && !p.collapsed && (p.state === 'ready' || p.state === 'loading') && r.width > 0, bounds: { x: r.left, y: r.top, width: r.width, height: r.height } });
    }
    placeToasts(list);
    api.artifacts.sync(list);
  });
}
window.addEventListener('resize', syncViews);

/** Toasts sit top right; when an artifact page is there, they move over the terminals instead. */
function placeToasts(list) {
  const box = $('#toasts');
  const covering = list.filter((v) => v.visible && v.bounds.x + v.bounds.width > window.innerWidth - 400 && v.bounds.y < 220);
  if (!covering.length) { box.style.right = '16px'; return; }
  const left = Math.min(...covering.map((v) => v.bounds.x));
  if (left > 400) { box.style.right = `${window.innerWidth - left + 16}px`; return; }
  box.style.right = '16px';
  // No room beside the page: shorten the page from the top while toasts show.
  const tb = box.getBoundingClientRect();
  if (box.children.length) for (const v of covering) {
    const cut = tb.bottom + 8 - v.bounds.y;
    if (cut > 0 && v.bounds.height - cut > 120) { v.bounds.y += cut; v.bounds.height -= cut; }
  }
}
new MutationObserver(syncViews).observe($('#toasts'), { childList: true });

async function refreshArtifacts() {
  try {
    S.artifacts = (await api.artifacts.list()) || [];
  } catch {
    S.artifacts = [];
  }
  for (const p of S.panes.values()) if (isPreview(p)) drawPreviewState(p);
}

async function showOaLog() {
  const st = await api.artifacts.status();
  sheet((panel) => {
    panel.append(h('h2', { text: 'Open Artifacts' }),
      h('div', { class: 'sub', text: `State: ${st.state}${st.version ? ` · version ${st.version}` : ''}. ${st.error || ''}` }),
      h('pre', { class: 'log', text: st.log || '(nothing logged yet)' }),
      h('div', { class: 'buttons' }, h('button', { text: 'Copy log', onclick: () => api.clipboard.writeText(st.log || '') }), h('button', { text: 'Restart it', onclick: () => { api.artifacts.restart(); closeSheet(); } }), h('button', { class: 'primary', text: 'Done', onclick: closeSheet })));
  }, { wide: true });
}

api.artifacts.onState(async ({ state, error }) => {
  const was = S.oa.state;
  S.oa = { state, error };
  if (state === 'ready') await refreshArtifacts();
  if (!S.tabs.length) drawWelcome();
  if (state !== was) {
    for (const p of S.panes.values()) {
      if (!isPreview(p)) continue;
      if (state === 'ready' && ['starting', 'error', 'missing', 'empty'].includes(p.state)) setPreviewTarget(p, { artifactId: p.artifactId, home: p.home });
      else if (state !== 'ready' && p.state !== 'ready') { p.state = state === 'missing' ? 'missing' : state === 'error' ? 'error' : 'starting'; p.error = error; drawPreviewState(p); syncViews(); }
    }
  }
});

const changeTimers = new Map();
api.artifacts.onChanged(({ id, removed, artifact }) => {
  clearTimeout(changeTimers.get(id));
  changeTimers.set(id, setTimeout(() => { changeTimers.delete(id); artifactChanged(id, removed, artifact); }, 500));
});

async function artifactChanged(id, removed, artifact) {
  await refreshArtifacts();
  const showing = [...S.panes.values()].filter((p) => isPreview(p) && p.artifactId === id);
  if (removed) {
    showing.forEach((p) => { p.url = ''; p.state = 'removed'; drawPreviewState(p); });
    syncViews();
    return;
  }
  artifact = S.artifacts.find((a) => a.id === id) || artifact;
  for (const p of showing) {
    if (p.collapsed) p.stripDot.classList.add('on');
    p.flashEl.classList.remove('on');
    void p.flashEl.offsetWidth;
    p.flashEl.classList.add('on');
  }
  if (showing.length || !artifact || !S.settings.autoOpenArtifacts) return;
  // Open it next to the Copilot that made it, or next to a Copilot working in its folder.
  const session = /^copilot:(.+)$/.exec(artifact.owner || '');
  let from = session ? S.panes.get(S.sessionPane.get(session[1])) : null;
  if (!from && artifact.root) from = [...S.panes.values()].find((q) => isCopilot(q) && q.cwd && (artifact.root + '/').startsWith(q.cwd.replace(/\/+$/, '') + '/'));
  if (!from) return;
  const tab = tabOf(from);
  const existing = previewIn(tab);
  if (existing && existing.artifactId === id) return;
  openPreview(from, { artifactId: id }, { focus: false, expand: false });
  if (tab !== activeTab()) toast(`${typeName(artifact.type)} opened in “${tabTitle(tab)}”`, artifact.title, [{ label: 'Show', fn: () => focusPaneId(tab.focus) }]);
}

api.artifacts.onWake(({ artifactId, via }) => {
  const a = S.artifacts.find((x) => x.id === artifactId);
  const session = a && /^copilot:(.+)$/.exec(a.owner || '');
  const p = session ? S.panes.get(S.sessionPane.get(session[1])) : null;
  if (via === 'live' || via === 'taken') return toast('Comment sent to Copilot', a ? a.title : '', [], 'ok');
  if (via !== 'inbox') return;
  if (!p) return toast('Comment saved for Copilot', 'Copilot reads it on its next turn in the session that made this artifact.', []);
  if (p.agent === 'working') return toast('Comment queued for Copilot', 'Copilot is busy; it reads your comment when this turn ends.', [{ label: 'Go there', fn: () => focusPaneId(p.id) }]);
  if (S.settings.nudgeOnComments && p.term && p.alive) {
    p.term.paste(`Read my new comments on the artifact “${a ? a.title : artifactId}” and act on them.`);
    toast('Comment ready for Copilot', 'A short message is at the Copilot prompt. Press Enter there to hand it over.', [{ label: 'Go there', fn: () => focusPaneId(p.id) }]);
  } else toast('Comment waiting for Copilot', 'Send Copilot any message and it reads your comment first.', [{ label: 'Go there', fn: () => focusPaneId(p.id) }]);
});

api.artifacts.onOpen(async ({ url, view_url: viewUrl }) => {
  const id = String(url || viewUrl || '').split('?')[0].split('/').pop();
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) return;
  await refreshArtifacts();
  const a = S.artifacts.find((x) => x.id === id);
  const session = a && /^copilot:(.+)$/.exec(a.owner || '');
  let from = session ? S.panes.get(S.sessionPane.get(session[1])) : null;
  if (!from) from = focusedPane();
  if (!from) { newTab(); from = focusedPane(); }
  const tab = tabOf(from);
  openPreview(from, { artifactId: id }, { focus: false });
  if (tab !== activeTab()) toast(`${a ? typeName(a.type) : 'Artifact'} opened in “${tabTitle(tab)}”`, a ? a.title : '', [{ label: 'Show', fn: () => focusPaneId(tab.focus) }]);
});

api.artifacts.onView((e) => {
  if (e.type === 'download') {
    if (e.state === 'completed') toast(`Saved ${e.name}`, 'In your Downloads folder.', [{ label: 'Show in Finder', fn: () => api.showFile(e.path) }], 'ok');
    else toast('The export did not finish', e.name, [], 'warn');
    return;
  }
  const p = S.panes.get(e.paneId);
  if (!p) return;
  if (e.type === 'loaded') { if (p.state === 'loading') { p.state = 'ready'; drawPreviewState(p); syncViews(); } }
  else if (e.type === 'failed') { p.state = 'error'; p.error = `The page did not load: ${e.error}`; p.url = ''; drawPreviewState(p); syncViews(); }
  else if (e.type === 'title') { p.pageTitle = e.title; drawPreviewState(p); renderChrome(); }
  else if (e.type === 'focus') focusPaneId(p.id, false);
  else if (e.type === 'pageClose') setCollapsed(p, true);
  else if (e.type === 'open') { p.url = e.url; p.state = 'loading'; p.home = false; drawPreviewState(p); syncViews(); }
  else if (e.type === 'cmd') { focusPaneId(p.id, false); run(e.name); }
});

// ---------- Copilot sessions in panes (told by Orchard's Copilot hook)
api.copilot.onEvent(({ paneId, event, sessionId }) => {
  const p = S.panes.get(paneId);
  if (!p || isPreview(p)) return;
  if (sessionId && p.sessionId !== sessionId) {
    if (p.sessionId) S.sessionPane.delete(p.sessionId);
    p.sessionId = sessionId;
    S.sessionPane.set(sessionId, paneId);
  }
  const tab = tabOf(p);
  if (event === 'sessionStart') {
    p.agent = 'idle';
    if (p.cwd) api.recent.add(p.cwd);
    const waiting = S.waitingCopilot.get(paneId);
    if (waiting) { S.waitingCopilot.delete(paneId); setTimeout(waiting, 1500); }
  } else if (event === 'userPromptSubmitted') {
    p.agent = 'working';
    // Connected: note where the transcript ends now, so the reply to this prompt is told from older ones.
    if (needsReply(p)) api.copilot.reply(p.id).then((i) => { if (i && i.hasTranscript) p.atPrompt = i.turns; }).catch(() => {});
  } else if (event === 'agentStop') {
    const looking = S.windowFocused && tab === activeTab() && tab.focus === p.id;
    p.agent = looking ? 'idle' : 'done';
    if (!looking && (!S.windowFocused || tab !== activeTab())) api.notify({ title: `Copilot finished in ${tabTitle(tab)}`, body: 'Its reply is ready.' });
    onTurnEnded(p);
  }
  renderChrome();
});

function copilotEnded(p) {
  if (!p || isPreview(p)) return;
  if (p.sessionId) S.sessionPane.delete(p.sessionId);
  const had = !!p.sessionId;
  p.sessionId = null;
  p.agent = 'idle';
  if (had) { api.copilot.forget(p.id); endLinksOf(p.id, 'ended'); }
  renderChrome();
}

/** Puts text at a Copilot prompt and sends it. */
function sendToCopilot(p, text) {
  if (!p || !p.term || !p.alive) return false;
  p.term.paste(text);
  setTimeout(() => api.pty.write(p.id, '\r'), 250);
  p.agent = 'working';
  renderChrome();
  return true;
}

function newCopilotPane(from = focusedPane(), dir = 'row') {
  const tab = from ? tabOf(from) : activeTab();
  if (!tab) return null;
  const src = from && !isPreview(from) ? from : S.panes.get(L.panes(tab.tree).find((id) => !isPreview(S.panes.get(id))));
  const p = makePane(tab, { cwd: src ? src.cwd : S.home });
  tab.zoom = null;
  tab.tree = L.split(tab.tree, (src || from).id, dir, p.id);
  tab.focus = p.id;
  renderTab(tab);
  const start = () => (p.alive ? api.pty.write(p.id, `${copilotCommand()}\r`) : setTimeout(start, 150));
  setTimeout(start, 300);
  requestAnimationFrame(() => requestAnimationFrame(() => focusPaneId(p.id)));
  saveSoon();
  return p;
}

// ---------- connected sessions
function linkLabel(p) {
  const t = tabOf(p);
  return t && t.customTitle ? `${paneLabel(p)} (“${t.customTitle}”)` : paneLabel(p);
}

/** End one connection. */
function endLink(k, why) {
  if (!S.links.includes(k)) return;
  S.links = S.links.filter((x) => x !== k);
  const a = S.panes.get(k.a);
  const b = S.panes.get(k.b);
  drawLinkPill(a);
  drawLinkPill(b);
  for (const q of [a, b]) if (q && q.awaiting && q.awaiting.link === k) q.awaiting = null;
  if (why !== 'closed' || (a && b)) toast('Sessions disconnected', why === 'limit' ? `Stopped after ${k.limit} messages, as set.` : why === 'you' ? 'Each session keeps its own conversation.' : 'One of the Copilot sessions ended.');
  renderChrome();
}

function endLinksOf(paneId, why) {
  for (const k of S.links.filter((x) => x.a === paneId || x.b === paneId)) endLink(k, why);
}

const linksOf = (p) => S.links.filter((k) => k.a === p.id || k.b === p.id);
const otherOf = (k, p) => S.panes.get(k.a === p.id ? k.b : k.a);
/** Whether Orchard needs this pane's replies: it is connected, or owes another session a summary or an answer. */
const needsReply = (p) => !!p && (!!p.awaiting || linksOf(p).length > 0);

function disconnectAll(p = focusedPane()) {
  if (!p) return;
  if (!linksOf(p).length) return toast('This pane is not connected', 'Connect it with ⌥⌘L.', [], 'warn');
  endLinksOf(p.id, 'you');
}

function drawLinkPill(p) {
  if (!p || !p.el) return;
  const old = p.el.querySelector('.linkpill');
  if (old) old.remove();
  const k = S.links.find((x) => x.a === p.id || x.b === p.id);
  if (!k) return;
  const other = otherOf(k, p);
  const arrow = k.both ? '⇄' : k.a === p.id ? '→' : '←';
  p.el.append(h('div', { class: 'linkpill', title: 'Connected session: ask the other one with a line “@ask …” in a reply' },
    h('span', { text: `${arrow} ${other ? linkLabel(other) : 'session'} · ${k.count} of ${k.limit}` }),
    h('button', { 'aria-label': 'Disconnect', text: '✕', onclick: (e) => { e.stopPropagation(); endLinksOf(p.id, 'you'); } })));
}

/**
 * Send text to a Copilot pane now, or when its turn ends if it is working. `awaiting` says what its
 * reply to this message is for (a summary or an answer that goes to another session); it is set only
 * when the message is actually sent, so a reply to something else is never taken for it.
 */
function sendOrQueue(to, text, awaiting = null) {
  if (!to || !to.alive) return false;
  if (to.agent === 'working') {
    to.inbox.push({ text, awaiting });
    return true;
  }
  to.awaiting = awaiting;
  return sendToCopilot(to, text);
}
function flushInbox(p) {
  if (!p.inbox || !p.inbox.length) return false;
  const { text, awaiting } = p.inbox.shift();
  p.awaiting = awaiting;
  return sendToCopilot(p, text);
}

/** A message across a connection: counts toward its limit. Without a connection (send once) it just goes. */
function deliver(k, to, text, awaiting = null) {
  if (k && !S.links.includes(k)) return;
  sendOrQueue(to, text, awaiting);
  if (!k) return;
  k.count++;
  if (k.count >= k.limit) endLink(k, 'limit');
  else { drawLinkPill(S.panes.get(k.a)); drawLinkPill(S.panes.get(k.b)); }
}

/**
 * The reply of the turn that just ended, read in the background (only the reply comes back). Copilot
 * runs its stop hook a moment before it writes the reply, so wait until the transcript holds a reply
 * newer than the prompt, then once more briefly in case a last message is still being written.
 */
async function readReply(p, ms = 8000) {
  const base = p.atPrompt ?? p.turnsSeen ?? 0;
  const wait = (n) => new Promise((r) => setTimeout(r, n));
  const t0 = Date.now();
  let info = null;
  let ready = false;
  while (Date.now() - t0 < ms) {
    S.replyReads = (S.replyReads || 0) + 1;
    info = await api.copilot.reply(p.id).catch(() => null);
    if (!info || !info.hasTranscript) break;
    if (K.replyReady(info, base)) {
      await wait(500);
      S.replyReads++;
      const again = await api.copilot.reply(p.id).catch(() => null);
      if (again && K.replyReady(again, base)) info = again;
      ready = true;
      break;
    }
    await wait(400);
  }
  p.atPrompt = undefined;
  if (info && info.hasTranscript) p.turnsSeen = info.turns;
  return ready ? info.reply : '';
}

/** A Copilot finished a turn. Not connected and owing nothing: nothing is read. */
async function onTurnEnded(p) {
  if (!needsReply(p)) return flushInbox(p);
  const reply = await readReply(p);
  const aw = p.awaiting;
  p.awaiting = null;
  if (aw) {
    const to = S.panes.get(aw.to);
    if (to && reply) {
      if (aw.kind === 'summary') deliver(aw.link, to, K.summaryMessage(linkLabel(p), K.summaryOf(reply), aw.askBack, !!aw.link), aw.askBack ? { kind: 'summary', to: p.id, askBack: false, link: aw.link } : null);
      else if (aw.kind === 'answer') deliver(aw.link, to, K.answerMessage(linkLabel(p), reply));
    }
  } else if (reply) {
    const asks = K.asksIn(reply);
    for (const k of linksOf(p)) {
      const to = otherOf(k, p);
      if (!to) { endLink(k, 'ended'); continue; }
      if (asks.length) deliver(k, to, K.questionMessage(linkLabel(p), asks.join('\n')), { kind: 'answer', to: p.id, link: k });
      else if (k.forward && (k.a === p.id || k.both)) deliver(k, to, K.replyMessage(linkLabel(p), reply));
    }
  }
  flushInbox(p);
}

async function connectSession(from = focusedPane()) {
  // Start from the focused Copilot, else a Copilot in this tab, else any Copilot.
  if (!from || isPreview(from) || !isCopilot(from)) {
    const all = [...S.panes.values()].filter((q) => !isPreview(q) && q.alive && isCopilot(q));
    from = all.find((q) => tabOf(q) === activeTab()) || all[0] || null;
  }
  if (!from) {
    const here = focusedPane();
    return toast('No Copilot is running yet', 'Connect lets two Copilot sessions share what they know. Start Copilot first.', [{ label: 'Start Copilot here', fn: () => (here ? newCopilotPane(here) : newTab({ copilot: true })) }], 'warn');
  }
  const info = await api.copilot.session(from.id);
  const targets = [...S.panes.values()].filter((q) => q.id !== from.id && !isPreview(q) && q.alive && isCopilot(q));
  const reply = (info && info.reply) || lastReply(from);
  sheet((panel) => {
    const choice = { to: targets[0] ? targets[0].id : 'new', what: 'summary', mode: 'stay', both: true, forward: false };
    const tokensEl = h('span', { class: 'tok' });
    const sameFolder = () => { const t = S.panes.get(choice.to); return !t || t.cwd === from.cwd; };
    const note = h('div', { class: 'sub' });
    const update = () => {
      const t = choice.what === 'conversation' ? info.conversationTokens : choice.what === 'handoff' ? Math.ceil(reply.length / 4) : 250;
      tokensEl.textContent = choice.what === 'summary' ? `about ${t} tokens ${choice.both ? 'each way' : ''}` : `about ${t.toLocaleString()} tokens`;
      note.textContent = choice.mode === 'stay'
        ? `While connected, either session can ask the other: a line “@ask …” in its reply goes across, and the answer comes back by itself. Stops after ${S.settings.connectLimit} messages.`
        : choice.what === 'handoff' ? (sameFolder() ? 'Memory is left out: Copilot already gets this project’s memory when it starts.' : 'This project’s memory is added, because the other session works in another folder.') : '';
    };
    const radio = (name, value, label, sub, disabled = false) => {
      const r = h('input', { type: 'radio', name, value, disabled });
      r.checked = choice[name] === value;
      r.addEventListener('change', () => { choice[name] = value; update(); });
      return h('label', { class: `opt${disabled ? ' off' : ''}` }, r, h('span', {}, h('b', { text: label }), sub ? h('small', { text: sub }) : null));
    };
    const toggle = (key, label) => {
      const box = h('input', { type: 'checkbox' });
      box.checked = !!choice[key];
      box.addEventListener('change', () => { choice[key] = box.checked; update(); });
      return h('label', { class: 'row' }, box, label);
    };
    const toSel = h('select', { 'aria-label': 'Connect to' }, targets.map((t) => h('option', { value: t.id, text: linkLabel(t) })), h('option', { value: 'new', text: 'A new Copilot pane, beside this one' }));
    toSel.value = choice.to;
    toSel.addEventListener('change', () => { choice.to = toSel.value; update(); });
    const go = async () => {
      closeSheet();
      let to = choice.to === 'new' ? null : S.panes.get(choice.to);
      const stay = choice.mode === 'stay';
      const begin = async (target) => {
        let k = null;
        if (stay) {
          for (const x of S.links.filter((x) => (x.a === from.id && x.b === target.id) || (x.a === target.id && x.b === from.id))) endLink(x, 'replaced');
          k = { a: from.id, b: target.id, both: choice.both, forward: choice.forward, limit: S.settings.connectLimit, count: 0 };
          S.links.push(k);
          for (const q of [from, target]) api.copilot.reply(q.id).then((i) => { if (i && i.hasTranscript) q.turnsSeen = i.turns; }).catch(() => {});
          drawLinkPill(from);
          drawLinkPill(target);
        }
        if (choice.what === 'summary') {
          // The session writes its own summary; when its turn ends, Orchard gives it to the other one.
          sendOrQueue(from, K.summaryRequest(linkLabel(target), stay), { kind: 'summary', to: target.id, askBack: stay && choice.both, link: k });
        } else {
          const memory = choice.what === 'handoff' && !sameFolder() ? await api.memory.context(from.cwd) : null;
          const text = choice.what === 'conversation'
            ? `[From ${linkLabel(from)}: our whole conversation so far. Read it and carry on from there.]\n\n${info.conversation}`
            : [`[Handoff from ${linkLabel(from)}. Carry on from here.]`, memory && memory.ok && memory.text ? `What memory knows about that project:\n${memory.text}` : '', reply ? `Its last reply:\n${reply}` : ''].filter(Boolean).join('\n\n');
          deliver(k, target, stay ? `${text}\n\n${K.protocolNote(linkLabel(from))}` : text);
        }
        renderChrome();
        toast(stay ? 'Sessions connected' : 'Sent', stay ? (choice.what === 'summary' ? `${linkLabel(from)} writes a summary for ${linkLabel(target)}${choice.both ? ', and gets one back' : ''}. Then either can ask the other with @ask.` : 'Either can ask the other with @ask.') : `Going to ${linkLabel(target)}.`, [{ label: 'Go there', fn: () => focusPaneId(target.id) }], 'ok');
      };
      if (to) return begin(to);
      to = newCopilotPane(from);
      if (!to) return;
      toast('Starting Copilot in a new pane…', 'It is connected as soon as it is ready.');
      const timer = setTimeout(() => {
        if (!S.waitingCopilot.has(to.id)) return;
        S.waitingCopilot.delete(to.id);
        toast('Copilot did not start in the new pane', 'Is Orchard’s Copilot hook installed? Run ./install.sh again, then try once more.', [], 'warn');
      }, 60000);
      S.waitingCopilot.set(to.id, () => { clearTimeout(timer); begin(to); });
    };
    panel.append(
      h('h2', { text: 'Connect session' }),
      h('div', { class: 'sub', text: `From ${linkLabel(from)}${info ? '' : ' (started before Orchard’s hook was set up: only its screen can be read)'}` }),
      h('label', {}, 'To', toSel),
      h('div', { class: 'group' }, h('div', { class: 'gl', text: 'What it gets' }),
        radio('what', 'summary', 'A summary, written by the session itself', 'Short: the goal, what is done, the state and open questions. Uses one Copilot turn.', !(info && info.hasTranscript)),
        radio('what', 'handoff', 'Its last reply', 'Plus memory when the other session works in another folder.'),
        radio('what', 'conversation', 'The whole conversation', info && info.hasTranscript ? `${info.turns} messages, newest kept if very long.` : 'Needs a session started in Orchard after install.', !(info && info.hasTranscript))),
      h('div', { class: 'group' }, h('div', { class: 'gl', text: 'How' }),
        radio('mode', 'stay', 'Stay connected', 'Each can ask the other: “@ask …” in a reply goes across, the answer comes back.'),
        radio('mode', 'once', 'Send it once', ''),
        toggle('both', 'Both ways (a summary comes back too)'),
        toggle('forward', 'Also send every reply across (uses more tokens)')),
      note,
      h('div', { class: 'buttons' }, tokensEl, h('button', { text: 'Cancel', onclick: closeSheet }), h('button', { class: 'primary', text: 'Connect', onclick: go })),
    );
    if (!(info && info.hasTranscript)) { choice.what = 'handoff'; panel.querySelector('input[value="handoff"]').checked = true; }
    update();
  });
}

// ---------- memory drawer
const D = { tab: 'here', note: null, results: [], query: '' };
function toggleDrawer(force) {
  const box = $('#drawer');
  const open = force === undefined ? !drawerOpen() : force;
  box.classList.toggle('hidden', !open);
  syncViews();
  if (open) drawDrawer();
  else { const p = focusedPane(); if (p) focusPaneId(p.id); }
}

async function drawDrawer() {
  const box = $('#drawer');
  const p = focusedPane();
  const cwd = (p && p.cwd) || S.home;
  const head = h('div', { class: 'dhead' }, h('div', {}, h('div', { class: 'dt', text: 'Memory' }), h('div', { class: 'ds', text: basename(cwd) || cwd })), h('div', { class: 'dacts' }, h('button', { class: 'yes', text: '＋ Save a note', title: 'Save to memory ⇧⌘M', onclick: () => { toggleDrawer(false); saveToMemory(p && !isPreview(p) ? p : undefined); } }), h('button', { 'aria-label': 'Close', text: '✕', onclick: () => toggleDrawer(false) })));
  const st = await api.memory.status();
  if (!st.installed) {
    box.replaceChildren(head, h('div', { class: 'dempty' }, h('div', { class: 'big', text: 'Memory is off' }), h('div', { class: 'sub', text: 'Install the copilot-memory-kit (ck) to keep decisions, plans and rules across Copilot sessions. Orchard finds it at ~/.copilot/ck/bin/ck.' })));
    return;
  }
  const search = h('input', { type: 'text', placeholder: 'Search memory', 'aria-label': 'Search memory', value: D.query });
  const body = h('div', { class: 'dbody' });
  box.replaceChildren(head, h('div', { class: 'dsearch' }, search), body);
  let timer = null;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { D.query = search.value; D.note = null; drawDrawerBody(body, cwd); }, 250); });
  search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); toggleDrawer(false); } });
  search.focus();
  drawDrawerBody(body, cwd);
}

async function drawDrawerBody(body, cwd) {
  body.replaceChildren(h('div', { class: 'sub', text: 'Loading…' }));
  const sect = (title, ...kids) => h('section', {}, h('h3', { text: title }), ...kids);
  if (D.note) {
    const r = await api.memory.open(D.note, cwd);
    body.replaceChildren(h('button', { class: 'back', text: '‹ Back', onclick: () => { D.note = null; drawDrawerBody(body, cwd); } }),
      h('pre', { class: 'note', text: r.ok ? r.text : r.error }),
      r.ok ? h('div', { class: 'acts' }, h('button', { text: 'Copy', onclick: () => { api.clipboard.writeText(r.text); toast('Copied', D.note, [], 'ok'); } }), h('button', { text: 'Paste into pane', onclick: () => { const p = focusedPane(); if (p && p.term) { p.term.paste(r.text); toggleDrawer(false); } } })) : null);
    return;
  }
  if (D.query.trim().length >= 2) {
    const r = await api.memory.search(D.query, cwd);
    const notes = (r.ok && r.notes) || [];
    body.replaceChildren(sect(`Results for “${D.query}”`, notes.length ? h('div', { class: 'notes' }, notes.map((n) => h('button', { onclick: () => { D.note = n.title; drawDrawerBody(body, cwd); } }, h('span', { class: `k ${n.kind}`, text: n.kind }), h('span', { class: 'n' }, h('b', { text: n.title }), n.summary ? h('small', { text: n.summary }) : null)))) : h('div', { class: 'sub', text: r.ok ? 'No notes match.' : r.error })));
    return;
  }
  const [ctx, props] = await Promise.all([api.memory.context(cwd), api.memory.proposals()]);
  const parts = [];
  if (props.ok && props.items.length) {
    parts.push(sect(`Rules waiting for your yes (${props.items.length})`, h('div', { class: 'props' }, props.items.map((it) => h('div', { class: 'prop' }, h('span', { text: it.rule }),
      h('button', { class: 'yes', text: 'Approve', onclick: async () => { const r = await api.memory.decide('approve', it.n); toast(r.ok ? 'Rule added' : 'Could not add it', r.ok ? it.rule : r.error, [], r.ok ? 'ok' : 'warn'); drawDrawerBody(body, cwd); } }),
      h('button', { text: 'No', onclick: async () => { await api.memory.decide('reject', it.n); drawDrawerBody(body, cwd); } }))))));
  }
  const text = ctx.ok ? ctx.text.trim() : '';
  parts.push(sect('What Copilot gets when it starts here', text ? h('pre', { class: 'note', text }) : h('div', { class: 'sub', text: ctx.ok ? 'Nothing saved for this project yet. Select text in a pane and press ⇧⌘M to save a decision, a plan or a note.' : ctx.error })));
  if (text) parts.push(h('div', { class: 'sub', text: `About ${Math.ceil(text.length / 4).toLocaleString()} tokens, added once per session.` }));
  body.replaceChildren(...parts);
}

// ---------- command palette (⌘K)
const COMMANDS = [
  ['Start Copilot in a folder…', '⇧⌘O', 'copilotInFolder'], ['Open a folder…', '⌘O', 'openFolder'],
  ['New tab', '⌘T', 'newTab'], ['New Copilot pane, same folder', '⇧⌘N', 'newCopilot'], ['Split right', '⌘D', 'splitRight'], ['Split down', '⇧⌘D', 'splitDown'],
  ['Show or collapse artifacts', '⌥⌘P', 'togglePreview'], ['Artifact library', '⌥⌘A', 'library'], ['Memory', '⌥⌘M', 'memory'], ['Connect session…', '⌥⌘L', 'connect'], ['Disconnect sessions', '', 'disconnect'],
  ['Send selection to…', '⌥⌘S', 'sendSelection'], ['Save to memory…', '⇧⌘M', 'saveToMemory'], ['Copy last reply', '⇧⌘C', 'copyLastOutput'],
  ['Zoom pane', '⇧⌘↩', 'zoomPane'], ['Find in pane', '⌘F', 'find'], ['Clear pane', '⇧⌘K', 'clear'], ['Rename tab…', '', 'renameTab'], ['Restart pane', '⌘R', 'restartPane'],
  ['Close pane', '⌘W', 'closePane'], ['Tab that needs you', '⇧⌘U', 'needsYou'], ['Settings', '⌘,', 'settings'], ['Keyboard shortcuts', '⌘/', 'shortcuts'], ['Open Artifacts log', '', 'oaLog'],
];

function score(text, q) {
  const t = text.toLowerCase();
  const i = t.indexOf(q);
  if (i >= 0) return 100 - i - (t.length - q.length) * 0.1;
  let j = 0;
  for (const c of t) if (c === q[j]) j++;
  return j === q.length ? 20 - t.length * 0.05 : -1;
}

async function palette() {
  if ($('#modal-root .palette')) return closeSheet();
  const from = focusedPane();
  await refreshArtifacts();
  sheet((panel) => {
    panel.classList.add('palette');
    const input = h('input', { type: 'text', placeholder: 'Panes, artifacts, memory, commands', 'aria-label': 'Command palette' });
    const list = h('div', { class: 'list', role: 'listbox' });
    let items = [];
    let sel = 0;
    let memo = [];
    const paneItems = () => [...S.panes.values()].filter((q) => !isPreview(q) && q !== from).map((q) => ({ group: 'Panes', label: paneLabel(q), right: q.agent === 'working' ? 'working' : `tab “${tabTitle(tabOf(q))}”`, fn: () => focusPaneId(q.id) }));
    const artItems = () => S.artifacts.map((a) => ({ group: 'Artifacts', label: a.title, right: typeName(a.type), fn: () => openPreview(from, { artifactId: a.id }) }));
    const cmdItems = () => COMMANDS.map(([label, key, name]) => ({ group: 'Commands', label, right: key, fn: () => run(name) }));
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      if (!q) items = [...artItems().slice(0, 4), ...paneItems().slice(0, 4), ...cmdItems().slice(0, 6)];
      else {
        const all = [...paneItems(), ...artItems(), ...cmdItems()].map((it) => ({ ...it, s: score(it.label, q) })).filter((it) => it.s >= 0).sort((a, b) => b.s - a.s).slice(0, 12);
        items = [...all, ...memo.map((n) => ({ group: 'Memory', label: n.title, right: n.kind, fn: () => { D.note = n.title; D.query = ''; toggleDrawer(true); } }))];
      }
      sel = Math.min(sel, Math.max(0, items.length - 1));
      let group = '';
      const kids = [];
      items.forEach((it, i) => {
        if (it.group !== group) { group = it.group; kids.push(h('div', { class: 'gl', text: q ? group : group === 'Artifacts' ? 'Recent artifacts' : group })); }
        kids.push(h('button', { class: i === sel ? 'sel' : '', onclick: () => { closeSheet(); it.fn(); } }, h('span', { class: 'l', text: it.label }), h('span', { class: 'r', text: it.right || '' })));
      });
      if (!items.length) kids.push(h('div', { class: 'none' }, h('div', { text: `No matches for “${input.value.trim()}”` }), h('div', { class: 'sub', text: q.length < 3 ? 'Type a few more letters to search memory too.' : 'Memory has nothing for it either.' })));
      list.replaceChildren(...kids);
      const s = list.querySelector('.sel');
      if (s) s.scrollIntoView({ block: 'nearest' });
    };
    let timer = null;
    input.addEventListener('input', () => {
      sel = 0;
      memo = [];
      draw();
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 3) return;
      timer = setTimeout(async () => {
        const r = await api.memory.search(q, (from && from.cwd) || S.home);
        if (input.value.trim() !== q) return;
        memo = (r.ok && r.notes ? r.notes : []).slice(0, 5);
        draw();
      }, 250);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); draw(); e.preventDefault(); }
      if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
      if (e.key === 'Enter' && items[sel]) { e.preventDefault(); const it = items[sel]; closeSheet(); it.fn(); }
    });
    panel.append(input, list, h('div', { class: 'foot', text: '↑↓ to move · ↩ to open · esc to close' }));
    draw();
  });
}

// ---------- commands
const WITHOUT_TABS = ['newTab', 'newCopilot', 'openFolder', 'copilotInFolder', 'palette', 'settings', 'shortcuts', 'oaLog', 'library', 'closePane', 'closeTab'];
function run(name, arg) {
  if (sheetOpen() && !['shortcuts', 'settings', 'palette'].includes(name)) return;
  const p = focusedPane();
  const t = activeTab();
  if (!t && !WITHOUT_TABS.includes(name)) return;
  switch (name) {
    case 'openFolder': return pickAndOpen();
    case 'copilotInFolder': return pickAndOpen({ copilot: true });
    case 'newTab': return newTab();
    case 'splitRight': return split('row');
    case 'splitDown': return split('column');
    case 'closePane': return t ? closePane() : window.close();
    case 'closeTab': return t ? closeTab() : window.close();
    case 'restartPane': if (isPreview(p)) reloadPreview(p); else if (p && !p.alive) { p.term.reset(); spawn(p); } return;
    case 'renameTab': return renameTab();
    case 'copy': return copySelection();
    case 'copyLastOutput': if (p && p.term) { const r = lastReply(p); if (r) { api.clipboard.writeText(r); toast('Copied the last reply', `${r.split('\n').length} lines`, [], 'ok'); } } return;
    case 'paste': return pasteInto();
    case 'selectAll': if (isPreview(p)) return api.artifacts.command(p.id, 'selectAll'); return p && p.term && p.term.selectAll();
    case 'sendSelection': if (p && p.term && p.term.hasSelection()) pickTarget(p, p.term.getSelection()); else toast('Select some text first', 'Then press ⌥⌘S to send it to another pane.', [], 'warn'); return;
    case 'saveToMemory': return saveToMemory();
    case 'find': return openFind();
    case 'findNext': { const b = p && p.el.querySelector('.findbar input'); if (b) p.search.findNext(b.value, { decorations: FIND_DECORATIONS }); else openFind(); return; }
    case 'findPrev': { const b = p && p.el.querySelector('.findbar input'); if (b) p.search.findPrevious(b.value, { decorations: FIND_DECORATIONS }); return; }
    case 'clear': return p && p.term && p.term.clear();
    case 'palette': return palette();
    case 'togglePreview': return togglePreview();
    case 'library': if (!t) newTab(); return openLibrary();
    case 'reloadPreview': return reloadPreview();
    case 'memory': return toggleDrawer();
    case 'connect': return connectSession();
    case 'disconnect': return disconnectAll();
    case 'newCopilot': return t ? newCopilotPane() : newTab({ copilot: true });
    case 'oaLog': return showOaLog();
    case 'zoomPane': return zoomPane();
    case 'collapsePane': return p && setCollapsed(p, true);
    case 'nextPane': if (t) focusPaneId(L.cycle(t.tree, t.focus, 1)); return;
    case 'prevPane': if (t) focusPaneId(L.cycle(t.tree, t.focus, -1)); return;
    case 'focusDir': if (t && !t.zoom) { const n = L.neighbor(t.tree, t.focus, arg); if (n) focusPaneId(n); } return;
    case 'gotoTab': return selectTab(arg);
    case 'nextTab': return selectTab((S.active + 1) % S.tabs.length);
    case 'prevTab': return selectTab((S.active - 1 + S.tabs.length) % S.tabs.length);
    case 'needsYou': return gotoNeedsYou();
    case 'fontBigger': return api.settings.set('fontSize', S.settings.fontSize + 1);
    case 'fontSmaller': return api.settings.set('fontSize', S.settings.fontSize - 1);
    case 'fontReset': return api.settings.set('fontSize', 13);
    case 'shortcuts': return sheetOpen() ? closeSheet() : showShortcuts();
    case 'settings': return showSettings();
    default:
  }
}

// ---------- start
api.pty.onData((id, data) => {
  const p = S.panes.get(id);
  if (p && p.term) p.term.write(data);
});
api.pty.onExit((id, code) => {
  const p = S.panes.get(id);
  if (!p) return;
  p.alive = false;
  p.exitCode = code;
  copilotEnded(p);
  if (p.term) p.term.write(`\r\n\x1b[90m[Process completed${code ? ` with exit code ${code}` : ''}] ⌘R restart · ⌘W close pane\x1b[0m\r\n`);
  const t = tabOf(p);
  if (t && code) t.error = true;
  renderChrome();
});
api.onCommand((name, arg) => run(name, arg));
api.onWindowFocus((f) => {
  S.windowFocused = f;
  if (f) { const p = focusedPane(); if (p) focusPaneId(p.id, false); }
});
api.settings.onChange(applySettings);
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
window.addEventListener('beforeunload', saveNow);

(async () => {
  const [settings, info, layout] = await Promise.all([api.settings.get(), api.info(), api.layout.load()]);
  S.home = info.home;
  applySettings(settings);
  restore(layout); // nothing restored: the welcome screen shows
  renderChrome();
  const st = await api.artifacts.status();
  S.oa = { state: st.state, error: st.error };
  if (st.state === 'ready') await refreshArtifacts();
  window.__orchard = { S, run, L, openPreview, setPreviewTarget, connectSession, sendToCopilot, palette, toggleDrawer, openFolderTab, newCopilotPane, saveToMemory, showSettings, focusPaneId, newTab, closeTab, togglePreview, closePane, setCollapsed }; // for Orchard's own UI tests
})();
