// Orchard's window: tabs, split panes of real terminals, paste like Terminal, and the extras.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { WebglAddon } from '@xterm/addon-webgl';
import L from '../shared/layout.js';
import paste from '../shared/paste.js';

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
};

const newId = (p) => `${p}${Date.now().toString(36)}${(S.seq++).toString(36)}`;
const activeTab = () => S.tabs[S.active] || null;
const focusedPane = () => {
  const t = activeTab();
  return t ? S.panes.get(t.focus) : null;
};
const basename = (p) => (p ? p.replace(/\/+$/, '').split('/').pop() || '/' : '');
const isCopilot = (p) => p.proc === 'copilot' || /copilot/i.test(p.title || '');
const paneLabel = (p) => (isCopilot(p) ? 'copilot' : p.proc && !SHELLS.has(p.proc) ? p.proc : basename(p.cwd) || 'shell');
const tabOf = (p) => S.tabs.find((t) => t.id === p.tabId);
const tabTitle = (t) => {
  if (t.customTitle) return t.customTitle;
  const p = S.panes.get(t.focus);
  return (p && basename(p.cwd)) || 'shell';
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
  build(panel);
  const first = panel.querySelector('input, select, .list button, button.primary');
  if (first) first.focus();
}
function closeSheet() {
  $('#modal-root').replaceChildren();
  const p = focusedPane();
  if (p && p.term) p.term.focus();
}
const sheetOpen = () => !!$('#modal-root').firstChild;

// ---------- panes
function makePane(tab, { cwd = '', copilot = false } = {}) {
  const id = newId('p');
  const host = h('div', { class: 'host' });
  const el = h('div', { class: 'pane', 'data-pane': id }, host);
  const p = { id, tabId: tab.id, el, host, term: null, fit: null, search: null, alive: false, opened: false, cwd, proc: '', title: '', resumeCopilot: copilot, exitCode: null, needs: false };
  S.panes.set(id, p);
  el.addEventListener('mousedown', () => focusPaneId(id, false), true);
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); contextMenu(p); });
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
    setTimeout(() => api.pty.write(p.id, 'copilot --continue\r'), 700);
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
  api.pty.kill(p.id);
  if (p.term) p.term.dispose();
  p.el.remove();
  S.panes.delete(p.id);
}

// ---------- tabs and layout
function newTab({ cwd, focus = true } = {}) {
  const tab = { id: newId('t'), view: h('div', { class: 'tabview hidden' }), tree: null, focus: null, zoom: null, customTitle: '', needs: false, error: false };
  $('#tabs').append(tab.view);
  const base = cwd || (focusedPane() && focusedPane().cwd) || S.home;
  const p = makePane(tab, { cwd: base });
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
  S.tabs.forEach((t, j) => t.view.classList.toggle('hidden', j !== i));
  renderTab(S.tabs[i]);
  focusPaneId(S.tabs[i].focus, true);
  renderChrome();
  saveSoon();
}

function buildNode(tab, node, path) {
  if (node.type === 'pane') return S.panes.get(node.id).el;
  const wrap = h('div', { class: `split ${node.dir}` });
  node.children.forEach((child, i) => {
    if (i > 0) {
      const div = h('div', { class: 'divider' });
      div.addEventListener('mousedown', (e) => startDrag(e, tab, node, path, i, wrap));
      wrap.append(div);
    }
    const slot = h('div', { class: 'slot' }, buildNode(tab, child, [...path, i]));
    slot.style.flex = `${node.sizes[i]} 1 0`;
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
  const visible = tab.zoom ? [tab.zoom] : L.panes(tab.tree);
  if (S.tabs[S.active] === tab) requestAnimationFrame(() => visible.forEach((id) => openTerminal(S.panes.get(id))));
  applyDim(tab);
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
    slots.forEach((s, j) => (s.style.flex = `${sizes[j]} 1 0`));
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
  if (p.needs) {
    p.needs = false;
    tab.needs = L.panes(tab.tree).some((pid) => S.panes.get(pid).needs);
  }
  applyDim(tab);
  if (moveKeyboard && p.term) p.term.focus();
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
  if (ask && p.alive && p.proc && !SHELLS.has(p.proc)) {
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
  const running = L.panes(tab.tree || L.pane('x')).map((id) => S.panes.get(id)).filter((p) => p && p.alive && p.proc && !SHELLS.has(p.proc));
  if (ask && running.length) {
    const ok = await api.confirm({ message: `Close “${tabTitle(tab)}”?`, detail: `Still running: ${running.map(paneLabel).join(', ')}. Copilot sessions are saved; reopen them with copilot --continue.`, ok: 'Close Tab' });
    if (!ok) return;
  }
  if (tab.tree) L.panes(tab.tree).forEach((id) => S.panes.has(id) && disposePane(S.panes.get(id)));
  tab.view.remove();
  const i = S.tabs.indexOf(tab);
  S.tabs.splice(i, 1);
  if (!S.tabs.length) {
    saveNow();
    window.close();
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
  if (!p || !p.term || !p.term.hasSelection()) return false;
  api.clipboard.writeText(p.term.getSelection());
  return true;
}

async function pasteInto(p = focusedPane()) {
  if (!p || !p.term || !p.alive) return;
  const r = await api.clipboard.readForPaste();
  if (!r || !r.text) return;
  p.term.paste(r.text);
  if (r.kind === 'image') toast('Pasted a picture as a file', r.path, [], 'ok');
  p.term.focus();
}

async function dropInto(p, dt) {
  if (!p.term || !p.alive) return;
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
    return { id: q.id, label: `${paneLabel(q)} — ${t === tabOf(p) ? 'this tab' : tabTitle(t)}` };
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

function saveToMemory(p = focusedPane()) {
  if (!p || !p.term) return;
  const text = p.term.getSelection() || '';
  if (!text.trim()) return toast('Select some text first', 'Then press ⇧⌘M to save it to memory.', [], 'warn');
  const firstLine = text.trim().split('\n')[0].replace(/^[●❯>$%#\s]+/, '').slice(0, 80);
  sheet((panel) => {
    const title = h('input', { type: 'text', value: firstLine, 'aria-label': 'Title' });
    const kind = h('select', { 'aria-label': 'Kind' }, ['decision', 'note', 'plan', 'person'].map((k) => h('option', { value: k, text: k[0].toUpperCase() + k.slice(1) })));
    const save = async () => {
      closeSheet();
      const r = await api.memory.save({ title: title.value, kind: kind.value, text, cwd: p.cwd });
      if (r && r.ok) toast('Saved to memory', r.out || title.value, [], 'ok');
      else toast('Could not save to memory', (r && r.error) || 'Unknown error', [], 'warn');
    };
    panel.append(
      h('h2', { text: 'Save to memory' }),
      h('label', {}, 'Title', title),
      h('label', {}, 'Kind', kind),
      h('div', { class: 'sub', text: `Saved by ck in the project of ${p.cwd || 'this folder'}. The selected text is kept with it.` }),
      h('div', { class: 'buttons' }, h('button', { text: 'Cancel', onclick: closeSheet }), h('button', { class: 'primary', text: 'Save', onclick: save })),
    );
    panel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  });
}

async function contextMenu(p) {
  focusPaneId(p.id);
  const tab = tabOf(p);
  const r = await api.menu.context({ hasSelection: !!(p.term && p.term.hasSelection()), targets: otherPanes(p), zoomed: !!tab.zoom });
  if (!r) return;
  if (r.action === 'sendTo') return sendTo(p, r.target, p.term.getSelection());
  run(r.action);
}

// ---------- find
function openFind(p = focusedPane()) {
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
    const dot = t.needs ? h('span', { class: 'dot needs' }) : t.error ? h('span', { class: 'dot error' }) : null;
    const b = h('button', { class: `tab${i === S.active ? ' active' : ''}`, role: 'tab', 'aria-selected': i === S.active ? 'true' : 'false', onclick: () => selectTab(i), ondblclick: () => renameTab(t) },
      h('button', { class: 'close', 'aria-label': 'Close tab', text: '×', onclick: (e) => { e.stopPropagation(); closeTab(t); } }),
      dot, h('span', { class: 'name', text: tabTitle(t) }), i < 9 ? h('span', { class: 'key', text: `⌘${i + 1}` }) : null);
    return b;
  }), h('button', { id: 'new-tab', 'aria-label': 'New tab', text: '+ ⌘T', onclick: () => newTab() }));
  const t = activeTab();
  const p = focusedPane();
  const title = t ? `${tabTitle(t)} — ${p ? p.title || paneLabel(p) : ''}` : 'Orchard';
  $('#window-title').textContent = title;
  document.title = title;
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
  ['Tabs and panes', [['New tab', '⌘T'], ['Go to tab 1–9', '⌘1 … ⌘9'], ['Tab that needs you', '⇧⌘U'], ['Split right', '⌘D'], ['Split down', '⇧⌘D'], ['Move between panes', '⌥⌘ ←↑↓→'], ['Next / previous pane', '⌘] / ⌘['], ['Zoom pane', '⇧⌘↩'], ['Restart pane', '⌘R'], ['Close pane', '⌘W'], ['Close tab', '⌥⌘W']]],
  ['Copy and send', [['Copy', '⌘C'], ['Paste (text, files, pictures)', '⌘V'], ['Copy last reply', '⇧⌘C'], ['Send selection to…', '⌥⌘S'], ['Find in pane', '⌘F'], ['Clear pane', '⇧⌘K']]],
  ['Memory and app', [['Save selection to memory', '⇧⌘M'], ['Bigger / smaller text', '⌘= / ⌘-'], ['Settings', '⌘,'], ['All shortcuts', '⌘/']]],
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
    const theme = h('select', { 'aria-label': 'Theme' }, ['dark', 'light'].map((t) => h('option', { value: t, text: t === 'dark' ? 'Dark' : 'Light' })));
    theme.value = s.theme;
    theme.addEventListener('change', () => api.settings.set('theme', theme.value));
    const size = h('select', { 'aria-label': 'Text size' }, [11, 12, 13, 14, 15, 16, 18, 20].map((n) => h('option', { value: String(n), text: `${n} pt` })));
    size.value = String(s.fontSize);
    size.addEventListener('change', () => api.settings.set('fontSize', Number(size.value)));
    panel.append(h('h2', { text: 'Settings' }), h('label', {}, 'Theme', theme), h('label', {}, 'Text size', size),
      check('restoreTabs', 'Bring back my tabs and panes when Orchard opens'),
      check('resumeCopilot', 'Resume Copilot sessions with copilot --continue'),
      check('dimInactivePanes', 'Dim panes that are not focused'),
      check('notifyWhenNeeded', 'Show a Mac notification when another tab needs me'),
      check('optionIsMeta', 'Use Option as Meta (for Emacs-style keys)'),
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
  if (!p || !p.alive) return;
  const i = await api.pty.info(p.id);
  if (!i || !i.alive) return;
  const changed = i.cwd !== p.cwd || i.process !== p.proc;
  if (i.cwd) p.cwd = i.cwd;
  p.proc = i.process || '';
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
      return { type: 'pane', id: n.id, cwd: p.cwd || '', copilot: isCopilot(p) };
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
      const p = makePane(tab, { cwd: typeof n.cwd === 'string' ? n.cwd : '', copilot: n.copilot === true });
      count++;
      return L.pane(p.id);
    });
    const ids = L.panes(tab.tree);
    tab.focus = ids[Math.max(0, Math.min(ids.length - 1, saved.focus | 0))];
    S.tabs.push(tab);
  }
  if (!S.tabs.length) return false;
  selectTab(Math.max(0, Math.min(S.tabs.length - 1, layout.active | 0)));
  toast(`Restored ${S.tabs.length} tab${S.tabs.length > 1 ? 's' : ''} and ${count} pane${count > 1 ? 's' : ''}`, S.settings.resumeCopilot ? 'Copilot sessions are resumed with copilot --continue. Other programs were not restarted.' : 'Programs were not restarted.');
  return true;
}

// ---------- commands
function run(name, arg) {
  if (sheetOpen() && !['shortcuts', 'settings'].includes(name)) return;
  const p = focusedPane();
  const t = activeTab();
  switch (name) {
    case 'newTab': return newTab();
    case 'splitRight': return split('row');
    case 'splitDown': return split('column');
    case 'closePane': return closePane();
    case 'closeTab': return closeTab();
    case 'restartPane': if (p && !p.alive) { p.term.reset(); spawn(p); } return;
    case 'renameTab': return renameTab();
    case 'copy': return copySelection();
    case 'copyLastOutput': if (p && p.term) { const r = lastReply(p); if (r) { api.clipboard.writeText(r); toast('Copied the last reply', `${r.split('\n').length} lines`, [], 'ok'); } } return;
    case 'paste': return pasteInto();
    case 'selectAll': return p && p.term && p.term.selectAll();
    case 'sendSelection': if (p && p.term && p.term.hasSelection()) pickTarget(p, p.term.getSelection()); else toast('Select some text first', 'Then press ⌥⌘S to send it to another pane.', [], 'warn'); return;
    case 'saveToMemory': return saveToMemory();
    case 'find': return openFind();
    case 'findNext': { const b = p && p.el.querySelector('.findbar input'); if (b) p.search.findNext(b.value, { decorations: FIND_DECORATIONS }); else openFind(); return; }
    case 'findPrev': { const b = p && p.el.querySelector('.findbar input'); if (b) p.search.findPrevious(b.value, { decorations: FIND_DECORATIONS }); return; }
    case 'clear': return p && p.term && p.term.clear();
    case 'zoomPane': return zoomPane();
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
  if (!restore(layout)) newTab({ cwd: info.home });
  renderChrome();
  window.__orchard = { S, run, L }; // for Orchard's own UI tests
})();
