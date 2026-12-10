'use strict';
const { app, BrowserWindow, Menu, ipcMain, clipboard, shell, Notification, session, dialog, nativeTheme, net } = require('electron');
const path = require('path');
const fs = require('fs');
const netguard = require('./netguard.js');
const { PtyManager } = require('./pty.js');
const clip = require('./clipboard.js');
const memory = require('./memory.js');
const { Store, cleanSettings } = require('./store.js');
const { OpenArtifacts } = require('./openartifacts.js');
const { ArtifactViews } = require('./oaview.js');
const copilot = require('./copilot.js');
const os = require('os');

const VERSION = app.getVersion();
const RENDERER = path.join(__dirname, '..', 'renderer', 'index.html');
const RENDERER_URL = require('url').pathToFileURL(RENDERER).href;
const blocked = [];

// Before anything loads: no background traffic from Chromium.
netguard.quietChromium(app);

// Test hooks (ORCHARD_TEST_*) work only in a test build (scripts/package.mjs with ORCHARD_TEST_BUILD=1,
// which leaves a marker in Resources) or when run from source. The installed app ignores them.
const TEST_BUILD = !app.isPackaged || fs.existsSync(path.join(process.resourcesPath || '', 'orchard-test-build'));
// Remote debugging or a Node inspector would let another program drive Orchard and its terminals:
// the installed app refuses to start with them. (Electron's own switches for these are fused off too.)
if (!TEST_BUILD && process.argv.some((a) => /^--(remote-debugging-(port|pipe|address)|inspect(-brk)?(-port)?|inspect-publish-uid)(=|$)/.test(a))) {
  console.error('Orchard does not run with remote debugging or an inspector.');
  app.exit(1);
}
// Test recordings: keep drawing while the window is behind other windows, so every frame is current.
if (TEST_BUILD && process.env.ORCHARD_TEST_RECORD) {
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
}
app.setName('Orchard');

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let store = null;
let settings = null;
let ptys = null;
let oa = null;
let views = null;
let hooks = null;
const EVENTS_DIR = path.join(os.homedir(), '.orchard', 'run', String(process.pid));

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

/** IPC only from Orchard's own page. */
function trusted(event) {
  const url = event.senderFrame && event.senderFrame.url;
  return typeof url === 'string' && url.split('#')[0] === RENDERER_URL;
}
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw new Error('refused');
    return fn(...args);
  });
}
function on(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    if (trusted(event)) fn(...args);
  });
}

function cmd(name, arg) {
  return () => send('cmd', name, arg);
}

function buildMenu() {
  const mac = process.platform === 'darwin';
  const tabs = [];
  for (let i = 1; i <= 9; i++) tabs.push({ label: `Tab ${i}`, accelerator: `CmdOrCtrl+${i}`, click: cmd('gotoTab', i - 1) });
  const template = [
    ...(mac ? [{
      label: 'Orchard',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'Cmd+,', click: cmd('settings') },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
    {
      label: 'Shell',
      submenu: [
        { label: 'New Tab', accelerator: 'CmdOrCtrl+T', click: cmd('newTab') },
        { label: 'Open Folder…', accelerator: 'CmdOrCtrl+O', click: cmd('openFolder') },
        { label: 'Start Copilot in a Folder…', accelerator: 'Shift+CmdOrCtrl+O', click: cmd('copilotInFolder') },
        { label: 'Split Right', accelerator: 'CmdOrCtrl+D', click: cmd('splitRight') },
        { label: 'Split Down', accelerator: 'Shift+CmdOrCtrl+D', click: cmd('splitDown') },
        { type: 'separator' },
        { label: 'Restart Pane', accelerator: 'CmdOrCtrl+R', click: cmd('restartPane') },
        { label: 'Rename Tab…', click: cmd('renameTab') },
        { type: 'separator' },
        { label: 'Close Pane', accelerator: 'CmdOrCtrl+W', click: cmd('closePane') },
        { label: 'Close Tab', accelerator: 'Alt+CmdOrCtrl+W', click: cmd('closeTab') },
        ...(mac ? [] : [{ type: 'separator' }, { role: 'quit' }]),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', click: cmd('copy') },
        { label: 'Copy Last Reply', accelerator: 'Shift+CmdOrCtrl+C', click: cmd('copyLastOutput') },
        // The standard Paste command: macOS hands the clipboard to the window (a direct read is refused on
        // newer macOS unless it comes from a real paste). The window turns files, pictures and text into what
        // to type.
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', role: 'paste' },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: cmd('selectAll') },
        { type: 'separator' },
        { label: 'Send Selection to…', accelerator: 'Alt+CmdOrCtrl+S', click: cmd('sendSelection') },
        { label: 'Save to Memory…', accelerator: 'Shift+CmdOrCtrl+M', click: cmd('saveToMemory') },
        { type: 'separator' },
        { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: cmd('find') },
        { label: 'Find Next', accelerator: 'CmdOrCtrl+G', click: cmd('findNext') },
        { label: 'Find Previous', accelerator: 'Shift+CmdOrCtrl+G', click: cmd('findPrev') },
        { type: 'separator' },
        { label: 'Clear Pane', accelerator: 'Shift+CmdOrCtrl+K', click: cmd('clear') },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Command Palette…', accelerator: 'CmdOrCtrl+K', click: cmd('palette') },
        { type: 'separator' },
        { label: 'Zoom Pane', accelerator: 'Shift+CmdOrCtrl+Enter', click: cmd('zoomPane') },
        { label: 'Next Pane', accelerator: 'CmdOrCtrl+]', click: cmd('nextPane') },
        { label: 'Previous Pane', accelerator: 'CmdOrCtrl+[', click: cmd('prevPane') },
        { label: 'Pane Left', accelerator: 'Alt+CmdOrCtrl+Left', click: cmd('focusDir', 'left') },
        { label: 'Pane Right', accelerator: 'Alt+CmdOrCtrl+Right', click: cmd('focusDir', 'right') },
        { label: 'Pane Above', accelerator: 'Alt+CmdOrCtrl+Up', click: cmd('focusDir', 'up') },
        { label: 'Pane Below', accelerator: 'Alt+CmdOrCtrl+Down', click: cmd('focusDir', 'down') },
        { type: 'separator' },
        { label: 'Bigger Text', accelerator: 'CmdOrCtrl+=', click: cmd('fontBigger') },
        { label: 'Smaller Text', accelerator: 'CmdOrCtrl+-', click: cmd('fontSmaller') },
        { label: 'Default Text Size', accelerator: 'CmdOrCtrl+0', click: cmd('fontReset') },
        { type: 'separator' },
        {
          label: 'Theme',
          submenu: [
            { label: 'Dark', type: 'radio', checked: settings.theme === 'dark', click: () => setSetting('theme', 'dark') },
            { label: 'Light', type: 'radio', checked: settings.theme === 'light', click: () => setSetting('theme', 'light') },
          ],
        },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { label: 'Developer Tools', accelerator: 'Alt+CmdOrCtrl+I', click: () => win && win.webContents.toggleDevTools() },
      ],
    },
    {
      label: 'Copilot',
      submenu: [
        { label: 'Show or Collapse Artifacts', accelerator: 'Alt+CmdOrCtrl+P', click: cmd('togglePreview') },
        { label: 'Artifact Library', accelerator: 'Alt+CmdOrCtrl+A', click: cmd('library') },
        { label: 'Reload Artifact', accelerator: 'Alt+CmdOrCtrl+R', click: cmd('reloadPreview') },
        { type: 'separator' },
        { label: 'Memory', accelerator: 'Alt+CmdOrCtrl+M', click: cmd('memory') },
        { label: 'Save to Memory…', click: cmd('saveToMemory') },
        { type: 'separator' },
        { label: 'Connect Session…', accelerator: 'Alt+CmdOrCtrl+L', click: cmd('connect') },
        { label: 'Disconnect Sessions', click: cmd('disconnect') },
        { label: 'New Copilot Pane (Same Folder)', accelerator: 'Shift+CmdOrCtrl+N', click: cmd('newCopilot') },
        { label: 'New Copilot Pane', accelerator: 'Alt+CmdOrCtrl+N', click: cmd('newCopilot'), visible: false, acceleratorWorksWhenHidden: true },
        { type: 'separator' },
        { label: 'Restart Open Artifacts', click: () => oa && oa.restart() },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { label: 'Tab That Needs You', accelerator: 'Shift+CmdOrCtrl+U', click: cmd('needsYou') },
        { label: 'Next Tab', accelerator: 'Ctrl+Tab', click: cmd('nextTab') },
        { label: 'Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: cmd('prevTab') },
        { type: 'separator' },
        ...tabs,
        { type: 'separator' },
        { role: 'minimize' },
        ...(mac ? [{ role: 'zoom' }, { role: 'front' }] : []),
      ],
    },
    { label: 'Help', submenu: [{ label: 'Keyboard Shortcuts', accelerator: 'CmdOrCtrl+/', click: cmd('shortcuts') }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setSetting(key, value) {
  const before = settings;
  settings = cleanSettings({ ...settings, [key]: value });
  store.write('settings.json', settings);
  if (before.allowLanSharing !== settings.allowLanSharing) applyLanSharing(true);
  if (before.openPagesInOrchard !== settings.openPagesInOrchard) oaOpenInOrchard(settings.openPagesInOrchard).catch(() => {});
  nativeTheme.themeSource = settings.theme;
  if (views) views.setTheme(settings.theme);
  send('settings', settings);
  buildMenu();
}

function createWindow() {
  const mac = process.platform === 'darwin';
  const bounds = store.read('window.json', { width: 1400, height: 900 });
  win = new BrowserWindow({
    width: Math.max(600, bounds.width || 1400),
    height: Math.max(400, bounds.height || 900),
    x: Number.isFinite(bounds.x) ? bounds.x : undefined,
    y: Number.isFinite(bounds.y) ? bounds.y : undefined,
    minWidth: 480,
    minHeight: 320,
    title: 'Orchard',
    backgroundColor: settings.theme === 'light' ? '#FFFFFF' : '#15171D',
    titleBarStyle: mac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 12 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      webviewTag: false,
      navigateOnDragDrop: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  views = new ArtifactViews({ win, log: (url) => blocked.push(url), onEvent: (e) => send('oa:view', e) });
  views.setTheme(settings.theme);
  win.on('close', () => {
    if (!win.isDestroyed()) store.write('window.json', win.getBounds());
  });
  win.on('focus', () => send('windowFocus', true));
  win.on('blur', () => send('windowFocus', false));
  win.on('closed', () => {
    win = null;
    views = null;
    ptys.killAll();
  });
  win.webContents.once('did-finish-load', () => oa && oa.start());
  win.loadFile(RENDERER);
}

function contextMenu(spec) {
  return new Promise((resolve) => {
    let picked = null;
    const item = (label, action, extra = {}) => ({ label, click: () => (picked = action), ...extra });
    const targets = (spec.targets || []).slice(0, 30);
    const template = [
      item('Copy', { action: 'copy' }, { enabled: !!spec.hasSelection, accelerator: 'CmdOrCtrl+C' }),
      item('Copy Last Reply', { action: 'copyLastOutput' }, { accelerator: 'Shift+CmdOrCtrl+C' }),
      { label: 'Paste', role: 'paste', accelerator: 'CmdOrCtrl+V' },
      { type: 'separator' },
      {
        label: 'Send Selection to',
        enabled: !!spec.hasSelection && targets.length > 0,
        submenu: targets.length ? targets.map((t) => item(t.label, { action: 'sendTo', target: t.id })) : [{ label: 'No other panes', enabled: false }],
      },
      item(spec.hasSelection ? 'Save Selection to Memory…' : 'Save Last Reply to Memory…', { action: 'saveToMemory' }, { accelerator: 'Shift+CmdOrCtrl+M' }),
      item('Connect to Another Copilot…', { action: 'connect' }, { enabled: !!spec.copilot, accelerator: 'Alt+CmdOrCtrl+L' }),
      { type: 'separator' },
      item('Split Right', { action: 'splitRight' }, { accelerator: 'CmdOrCtrl+D' }),
      item('Split Down', { action: 'splitDown' }, { accelerator: 'Shift+CmdOrCtrl+D' }),
      item(spec.zoomed ? 'Restore Panes' : 'Zoom Pane', { action: 'zoomPane' }, { accelerator: 'Shift+CmdOrCtrl+Enter' }),
      item('Collapse Pane', { action: 'collapsePane' }),
      { type: 'separator' },
      item('Clear', { action: 'clear' }, { accelerator: 'Shift+CmdOrCtrl+K' }),
      item('Close Pane', { action: 'closePane' }, { accelerator: 'CmdOrCtrl+W' }),
    ];
    Menu.buildFromTemplate(template).popup({ window: win, callback: () => setTimeout(() => resolve(picked), 0) });
  });
}

function registerIpc() {
  on('pty:write', (id, data) => ptys.write(id, data));
  on('pty:resize', (id, cols, rows) => ptys.resize(id, cols, rows));
  handle('pty:spawn', (id, opts) => ptys.spawn(String(id), opts || {}));
  handle('pty:kill', (id) => ptys.kill(String(id)));
  handle('pty:info', (id) => ptys.info(String(id)));
  handle('clip:read', () => clip.readForPaste(clipboard));
  handle('clip:writeText', (text) => clipboard.writeText(String(text ?? '')));
  handle('edit:paste', () => win && !win.isDestroyed() && win.webContents.paste());
  handle('paste:saveImage', (bytes, ext) => {
    if (!(bytes instanceof Uint8Array) || bytes.length > 50 * 1024 * 1024) throw new Error('bad image');
    return clip.savePasteImage(Buffer.from(bytes), ext);
  });
  handle('mem:status', () => memory.status());
  handle('mem:save', (note) => memory.save(note || {}));
  handle('mem:context', (cwd) => memory.context(String(cwd || '')));
  handle('mem:search', (q, cwd) => memory.search(String(q || ''), String(cwd || '')));
  handle('mem:open', (title, cwd) => memory.open(String(title || ''), String(cwd || '')));
  handle('mem:proposals', () => memory.proposals());
  handle('mem:decide', (action, n) => memory.decide(String(action), Number(n)));
  handle('oa:status', () => ({ state: oa.state, error: oa.error, version: oa.version || '', log: oa.logTail.slice(-60).join('\n') }));
  handle('oa:list', () => (oa.state === 'ready' ? oa.refresh().catch(() => oa.list()) : oa.list()));
  handle('oa:view', (id) => oa.view(String(id)));
  handle('oa:home', () => oa.homeUrl());
  handle('oa:restart', () => oa.restart());
  handle('oa:openInOrchard', (on) => oaOpenInOrchard(typeof on === 'boolean' ? on : undefined));
  on('views:sync', (list) => views && views.sync(list));
  handle('views:cmd', (id, name) => views && views.command(String(id), String(name)));
  handle('views:url', (id) => (views ? views.currentUrl(String(id)) : ''));
  handle('show:file', (p) => {
    const f = String(p || '');
    if (f.startsWith(path.join(os.homedir(), 'Downloads') + path.sep) && fs.existsSync(f)) shell.showItemInFolder(f);
  });
  // The whole session, for the Connect sheet and Save to memory (on request only).
  handle('copilot:session', async (paneId) => {
    const s = hooks.sessions.get(String(paneId));
    if (!s) return null;
    const file = copilot.transcriptPath(s.sessionId, s.transcriptPath);
    const messages = file ? await copilot.readTranscriptAsync(file) : [];
    const conversation = copilot.conversationText(messages);
    const reply = copilot.lastReply(messages);
    const lastRole = messages.length ? messages[messages.length - 1].role : '';
    return { sessionId: s.sessionId, cwd: s.cwd || '', hasTranscript: !!file, turns: messages.length, lastRole, reply, conversation, replyTokens: copilot.tokens(reply), conversationTokens: copilot.tokens(conversation) };
  });
  // A connected session's latest reply: read in the background, and only the reply comes back.
  handle('copilot:reply', async (paneId) => {
    const s = hooks.sessions.get(String(paneId));
    if (!s) return null;
    const file = copilot.transcriptPath(s.sessionId, s.transcriptPath);
    if (!file) return { hasTranscript: false, turns: 0, lastRole: '', reply: '' };
    const messages = await copilot.readTranscriptAsync(file);
    return { hasTranscript: true, turns: messages.length, lastRole: messages.length ? messages[messages.length - 1].role : '', reply: copilot.lastReply(messages) };
  });
  handle('copilot:sessions', () => Object.fromEntries([...hooks.sessions].map(([pane, s]) => [pane, s.sessionId])));
  handle('copilot:forget', (paneId) => hooks.forget(String(paneId)));
  handle('layout:load', () => (settings.restoreTabs ? store.read('layout.json', null) : null));
  handle('layout:save', (layout) => store.write('layout.json', layout));
  handle('settings:get', () => settings);
  handle('settings:set', (key, value) => setSetting(String(key), value));
  handle('menu:context', (spec) => contextMenu(spec || {}));
  handle('notify', ({ title, body }) => {
    if (!settings.notifyWhenNeeded || !Notification.isSupported()) return false;
    const n = new Notification({ title: String(title || 'Orchard').slice(0, 80), body: String(body || '').slice(0, 200), silent: false });
    n.on('click', () => {
      if (win) {
        win.show();
        win.focus();
        send('cmd', 'needsYou');
      }
    });
    n.show();
    return true;
  });
  handle('open:external', (url) => {
    if (netguard.isSafeExternal(url)) shell.openExternal(url);
  });
  handle('app:info', () => ({ version: VERSION, platform: process.platform, home: app.getPath('home'), copilot: findCopilot() }));
  handle('pick:folder', async (title) => {
    const r = await dialog.showOpenDialog(win, { title: String(title || 'Open Folder'), buttonLabel: 'Open', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    addRecent(r.filePaths[0]);
    return r.filePaths[0];
  });
  handle('recent:list', () => readRecent());
  handle('recent:add', (p) => addRecent(String(p || '')));
  handle('confirm', async ({ message, detail, ok }) => {
    const r = await dialog.showMessageBox(win, { type: 'question', buttons: [String(ok || 'OK'), 'Cancel'], defaultId: 0, cancelId: 1, message: String(message), detail: String(detail || '') });
    return r.response === 0;
  });
}

/**
 * Open Artifacts' "open agents' artifacts in the desktop app" setting, which Orchard's Settings shows as
 * "Show pages Copilot opens in Orchard". Without it, a page Copilot opens goes to the browser. Open Artifacts
 * lets only the person change it, from their app's settings: this runs when the person ticks the box.
 * `on` undefined reads it. The request goes to the local daemon (127.0.0.1) only.
 */
async function oaOpenInOrchard(on) {
  const home = process.env.OPEN_ARTIFACTS_HOME || path.join(os.homedir(), '.agents', 'open-artifacts');
  let d;
  try {
    d = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8'));
  } catch {
    return { ok: false, error: 'Open Artifacts is not running yet.' };
  }
  const url = `${d.url}/api/open-artifacts.desktop.settings`;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(url) || !d.token) return { ok: false, error: 'Open Artifacts gave an unexpected address.' };
  const init = { method: on === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${d.token}`, 'content-type': 'application/json', 'x-open-artifacts-client': 'orchard' } };
  if (on !== undefined) init.body = JSON.stringify({ openInDesktop: !!on });
  try {
    const r = await net.fetch(url, init); // scan:allow (Open Artifacts on this Mac, 127.0.0.1 only; the session's guard enforces it)
    const j = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, on: j.openInDesktop === true } : { ok: false, error: j.message || `Open Artifacts answered ${r.status}` };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

/**
 * LAN sharing: Orchard's guard in Open Artifacts refuses servers off this Mac unless ~/.orchard/allow-lan
 * exists. Off by default; Settings turns it on. After a change Open Artifacts restarts, so the guard's
 * answer and any open LAN share follow the setting at once.
 */
function applyLanSharing(restart) {
  const flag = path.join(os.homedir(), '.orchard', 'allow-lan');
  try {
    if (settings.allowLanSharing) {
      fs.mkdirSync(path.dirname(flag), { recursive: true });
      fs.writeFileSync(flag, 'LAN sharing allowed in Orchard Settings\n', { mode: 0o600 });
    } else fs.rmSync(flag, { force: true });
  } catch {}
  if (restart && oa) {
    // The daemon serves the LAN shares: stop it (its own command) so it starts again under the new answer.
    const launcher = require('./openartifacts.js').launcherPath();
    if (!launcher) return;
    require('child_process').execFile(launcher, ['daemon', 'stop'], { timeout: 20000 }, () => oa.restart());
  }
}

/** Run folders of Orchards that are no longer running (it crashed or was force-quit): remove them. */
function removeStaleRunFolders() {
  const runDir = path.dirname(EVENTS_DIR);
  let names = [];
  try {
    names = fs.readdirSync(runDir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    let alive = false;
    try {
      process.kill(Number(name), 0);
      alive = true;
    } catch (e) {
      alive = e.code === 'EPERM';
    }
    if (!alive) fs.rmSync(path.join(runDir, name), { recursive: true, force: true });
  }
}

/** Where Copilot CLI is, looking in the usual places (apps opened from Finder get no PATH). */
function findCopilot() {
  const home = os.homedir();
  const dirs = [...String(process.env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'), path.join(home, '.volta', 'bin')];
  for (const d of dirs) {
    if (!d) continue;
    const p = path.join(d, 'copilot');
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {}
  }
  return null;
}

/** Folders you opened recently, newest first (only folders that still exist). */
function readRecent() {
  const list = store.read('recent.json', []);
  return (Array.isArray(list) ? list : []).filter((p) => typeof p === 'string' && p !== os.homedir() && isDir(p)).slice(0, 8);
}
function addRecent(p) {
  if (!p || !path.isAbsolute(p) || p === os.homedir() || !isDir(p)) return readRecent();
  const list = [p, ...readRecent().filter((q) => q !== p)].slice(0, 8);
  store.write('recent.json', list);
  return list;
}
function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function lockDownContents() {
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-navigate', (ev, url) => {
      if (views && views.owns(contents)) return; // artifact pages: checked in oaview.js
      if (url !== RENDERER_URL) ev.preventDefault();
    });
    contents.on('will-attach-webview', (ev) => ev.preventDefault());
    contents.setWindowOpenHandler(({ url }) => { // artifact pages replace this with their own

      if (netguard.isSafeExternal(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  });
}

/** Test hooks, active only when the test runner sets these variables. */
function testHooks() {
  if (!TEST_BUILD) return;
  const shot = process.env.ORCHARD_TEST_SCREENSHOT;
  const script = process.env.ORCHARD_TEST_SCRIPT;
  const netlog = process.env.ORCHARD_TEST_NETLOG;
  if (!shot && !script && !process.env.ORCHARD_TEST_XSHOT) return;
  win.webContents.once('did-finish-load', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    // Recording (macOS): frames of this window, artifact pages included, for a video of the run.
    // The script names a screenshot by setting window.__orchardShot = 'name'.
    const rec = process.env.ORCHARD_TEST_RECORD;
    let recording = false;
    if (rec && process.platform === 'darwin') {
      fs.mkdirSync(path.join(rec, 'frames'), { recursive: true });
      const wid = String(win.getMediaSourceId()).split(':')[1];
      const cp = require('child_process');
      const grab = (file) => new Promise((r) => cp.execFile('/usr/sbin/screencapture', ['-x', '-o', '-l', wid, file], () => r()));
      recording = true;
      (async () => {
        let n = 0;
        let lastShot = '';
        while (recording && win && !win.isDestroyed()) {
          const t = Date.now();
          const file = path.join(rec, 'frames', `f${String(n++).padStart(5, '0')}.png`);
          await grab(file);
          let want = '';
          try { want = await win.webContents.executeJavaScript('window.__orchardShot || ""'); } catch {}
          if (want && want !== lastShot) { lastShot = want; await grab(path.join(rec, `${want.replace(/[^\w-]/g, '_')}.png`)); } // a fresh frame, after the change
          await wait(Math.max(0, 300 - (Date.now() - t)));
        }
      })();
    }
    if (process.env.ORCHARD_TEST_CLIP_URIS && typeof clipboard.writeBuffer === 'function') clipboard.writeBuffer('text/uri-list', Buffer.from(process.env.ORCHARD_TEST_CLIP_URIS));
    await wait(Number(process.env.ORCHARD_TEST_DELAY || 2500));
    let result = null;
    if (script) {
      try {
        result = await win.webContents.executeJavaScript(fs.readFileSync(script, 'utf8'));
      } catch (e) {
        result = { error: String(e) };
      }
      await wait(800);
    }
    if (shot) fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());
    // The whole screen, artifact pages included (they are separate views): X11 test runs only.
    if (process.env.ORCHARD_TEST_XSHOT) {
      try {
        require('child_process').execFileSync('import', ['-window', 'root', process.env.ORCHARD_TEST_XSHOT]);
      } catch {}
    }
    if (process.env.ORCHARD_TEST_RESULT) fs.writeFileSync(process.env.ORCHARD_TEST_RESULT, JSON.stringify({ result, blocked }, null, 1));
    if (netlog) fs.writeFileSync(netlog, JSON.stringify(blocked));
    if (recording) { await wait(1200); recording = false; await wait(500); }
    app.quit();
  });
}

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  settings = cleanSettings(store.read('settings.json', {}));
  nativeTheme.themeSource = settings.theme;
  applyLanSharing(false);
  netguard.install(session.defaultSession, (url) => blocked.push(url));
  lockDownContents();
  clip.cleanOldPastes();
  removeStaleRunFolders();
  fs.mkdirSync(EVENTS_DIR, { recursive: true, mode: 0o700 });
  hooks = new copilot.HookWatcher(EVENTS_DIR);
  hooks.on('event', (e) => send('copilot:event', e));
  oa = new OpenArtifacts();
  oa.on('state', (st) => {
    send('oa:state', st);
    // "Show pages Copilot opens in Orchard" (on by default): applied whenever Open Artifacts is ready.
    if (st.state === 'ready' && settings.openPagesInOrchard) {
      oaOpenInOrchard().then((r) => { if (r.ok && !r.on) oaOpenInOrchard(true); }).catch(() => {});
    }
  });
  oa.on('changed', (e) => send('oa:changed', e));
  oa.on('wake', (e) => send('oa:wake', e));
  // Copilot asked to open an artifact: Orchard shows it beside that Copilot (not in a browser).
  oa.on('open', (e) => send('oa:open', e));
  ptys = new PtyManager({
    version: VERSION,
    env: { ORCHARD_EVENTS_DIR: EVENTS_DIR },
    onData: (id, data) => send('pty:data', id, data),
    onExit: (id, code, signal) => send('pty:exit', id, code, signal),
  });
  registerIpc();
  buildMenu();
  createWindow();
  testHooks();
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on('activate', () => {
  if (!win && app.isReady()) createWindow();
});

app.on('window-all-closed', () => {
  if (ptys) ptys.killAll();
  app.quit();
});

app.on('will-quit', () => {
  if (oa) oa.stop();
  if (hooks) hooks.stop();
  try {
    fs.rmSync(EVENTS_DIR, { recursive: true, force: true });
  } catch {}
});
