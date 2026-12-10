'use strict';
const { app, BrowserWindow, Menu, ipcMain, clipboard, shell, Notification, session, dialog, nativeTheme } = require('electron');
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
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', click: cmd('paste') },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: cmd('selectAll') },
        { type: 'separator' },
        { label: 'Send Selection to…', accelerator: 'Alt+CmdOrCtrl+S', click: cmd('sendSelection') },
        { label: 'Save Selection to Memory…', accelerator: 'Shift+CmdOrCtrl+M', click: cmd('saveToMemory') },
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
        { label: 'Show Artifacts', accelerator: 'Alt+CmdOrCtrl+P', click: cmd('togglePreview') },
        { label: 'Artifact Library', accelerator: 'Alt+CmdOrCtrl+A', click: cmd('library') },
        { label: 'Reload Artifact', accelerator: 'Alt+CmdOrCtrl+R', click: cmd('reloadPreview') },
        { type: 'separator' },
        { label: 'Memory', accelerator: 'Alt+CmdOrCtrl+M', click: cmd('memory') },
        { label: 'Save Selection to Memory…', click: cmd('saveToMemory') },
        { type: 'separator' },
        { label: 'Connect Session…', accelerator: 'Alt+CmdOrCtrl+L', click: cmd('connect') },
        { label: 'Disconnect Sessions', click: cmd('disconnect') },
        { label: 'New Copilot Pane', accelerator: 'Alt+CmdOrCtrl+N', click: cmd('newCopilot') },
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
  settings = cleanSettings({ ...settings, [key]: value });
  store.write('settings.json', settings);
  nativeTheme.themeSource = settings.theme;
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
      item('Paste', { action: 'paste' }, { accelerator: 'CmdOrCtrl+V' }),
      { type: 'separator' },
      {
        label: 'Send Selection to',
        enabled: !!spec.hasSelection && targets.length > 0,
        submenu: targets.length ? targets.map((t) => item(t.label, { action: 'sendTo', target: t.id })) : [{ label: 'No other panes', enabled: false }],
      },
      item('Save to Memory…', { action: 'saveToMemory' }, { enabled: !!spec.hasSelection, accelerator: 'Shift+CmdOrCtrl+M' }),
      { type: 'separator' },
      item('Split Right', { action: 'splitRight' }, { accelerator: 'CmdOrCtrl+D' }),
      item('Split Down', { action: 'splitDown' }, { accelerator: 'Shift+CmdOrCtrl+D' }),
      item(spec.zoomed ? 'Restore Panes' : 'Zoom Pane', { action: 'zoomPane' }, { accelerator: 'Shift+CmdOrCtrl+Enter' }),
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
  on('views:sync', (list) => views && views.sync(list));
  handle('views:cmd', (id, name) => views && views.command(String(id), String(name)));
  handle('views:url', (id) => (views ? views.currentUrl(String(id)) : ''));
  handle('show:file', (p) => {
    const f = String(p || '');
    if (f.startsWith(path.join(os.homedir(), 'Downloads') + path.sep) && fs.existsSync(f)) shell.showItemInFolder(f);
  });
  handle('copilot:session', (paneId) => {
    const s = hooks.sessions.get(String(paneId));
    if (!s) return null;
    const file = copilot.transcriptPath(s.sessionId, s.transcriptPath);
    const messages = file ? copilot.readTranscript(file) : [];
    const conversation = copilot.conversationText(messages);
    const reply = copilot.lastReply(messages);
    return { sessionId: s.sessionId, cwd: s.cwd || '', hasTranscript: !!file, turns: messages.length, reply, conversation, replyTokens: copilot.tokens(reply), conversationTokens: copilot.tokens(conversation) };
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
  handle('app:info', () => ({ version: VERSION, platform: process.platform, home: app.getPath('home') }));
  handle('confirm', async ({ message, detail, ok }) => {
    const r = await dialog.showMessageBox(win, { type: 'question', buttons: [String(ok || 'OK'), 'Cancel'], defaultId: 0, cancelId: 1, message: String(message), detail: String(detail || '') });
    return r.response === 0;
  });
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
  const shot = process.env.ORCHARD_TEST_SCREENSHOT;
  const script = process.env.ORCHARD_TEST_SCRIPT;
  const netlog = process.env.ORCHARD_TEST_NETLOG;
  if (!shot && !script && !process.env.ORCHARD_TEST_XSHOT) return;
  win.webContents.once('did-finish-load', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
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
    app.quit();
  });
}

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  settings = cleanSettings(store.read('settings.json', {}));
  nativeTheme.themeSource = settings.theme;
  netguard.install(session.defaultSession, (url) => blocked.push(url));
  lockDownContents();
  clip.cleanOldPastes();
  fs.mkdirSync(EVENTS_DIR, { recursive: true, mode: 0o700 });
  hooks = new copilot.HookWatcher(EVENTS_DIR);
  hooks.on('event', (e) => send('copilot:event', e));
  oa = new OpenArtifacts();
  oa.on('state', (st) => send('oa:state', st));
  oa.on('changed', (e) => send('oa:changed', e));
  oa.on('wake', (e) => send('oa:wake', e));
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
