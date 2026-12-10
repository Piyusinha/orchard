'use strict';
// One pseudo-terminal per pane, running your login shell exactly as Terminal would.
const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

let ptyLib = null;
function loadPty() {
  if (ptyLib) return ptyLib;
  if (process.env.ORCHARD_TEST_PTY === 'script' && !process.versions.electron) { // unit tests in plain Node only
    ptyLib = require('./pty-script.js'); // test-only stand-in where node-pty is not built for Electron
  } else {
    ptyLib = require('node-pty');
  }
  return ptyLib;
}

/** The user's shell, from $SHELL or the account database, else zsh. */
function userShell() {
  const s = process.env.SHELL;
  if (s && fs.existsSync(s)) return s;
  try {
    const u = os.userInfo();
    if (u.shell && fs.existsSync(u.shell)) return u.shell;
  } catch {}
  return fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh';
}

const DROP_ENV = [/^ELECTRON_/, /^ORCHARD_TEST/, /^NODE_OPTIONS$/, /^GOOGLE_API_KEY$/, /^CHROME_/];

/** Environment for a pane: yours, plus what terminals set, minus Electron's own variables. */
function paneEnv(paneId, version, extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string' && !DROP_ENV.some((re) => re.test(k))) env[k] = v;
  }
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.TERM_PROGRAM = 'Orchard';
  env.TERM_PROGRAM_VERSION = version || '0';
  env.ORCHARD_PANE_ID = paneId;
  for (const [k, v] of Object.entries(extra)) if (typeof v === 'string' && v) env[k] = v;
  if (!env.LANG && !env.LC_ALL) env.LANG = 'en_US.UTF-8'; // apps opened from Finder get no LANG
  if (!env.HOME) env.HOME = os.homedir();
  return env;
}

function safeCwd(cwd) {
  try {
    if (cwd && fs.statSync(cwd).isDirectory()) return cwd;
  } catch {}
  return os.homedir();
}

/** Current folder of a process (the shell in a pane). */
function cwdOf(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve(null);
    if (process.platform === 'linux') {
      fs.readlink(`/proc/${pid}/cwd`, (err, p) => resolve(err ? null : p));
      return;
    }
    execFile('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { timeout: 2000 }, (err, out) => {
      if (err) return resolve(null);
      const line = String(out).split('\n').find((l) => l.startsWith('n'));
      resolve(line ? line.slice(1) : null);
    });
  });
}

class PtyManager {
  constructor({ version, onData, onExit, env = {} }) {
    this.version = version;
    this.extraEnv = env;
    this.onData = onData;
    this.onExit = onExit;
    this.ptys = new Map();
    this.buffers = new Map();
    this.timer = null;
  }

  spawn(id, { cwd, cols = 80, rows = 24 } = {}) {
    if (this.ptys.has(id)) return this.info(id);
    const shell = userShell();
    const p = loadPty().spawn(shell, ['-l'], {
      name: 'xterm-256color',
      cols: Math.max(2, cols | 0),
      rows: Math.max(1, rows | 0),
      cwd: safeCwd(cwd),
      env: paneEnv(id, this.version, this.extraEnv),
    });
    this.ptys.set(id, p);
    p.onData((d) => this._queue(id, d));
    p.onExit(({ exitCode, signal }) => {
      this._flush();
      this.ptys.delete(id);
      this.onExit(id, exitCode, signal);
    });
    return { pid: p.pid, shell };
  }

  // Output is sent in small batches: far fewer messages when a program prints a lot.
  _queue(id, d) {
    this.buffers.set(id, (this.buffers.get(id) || '') + d);
    if (!this.timer) this.timer = setTimeout(() => this._flush(), 4);
  }

  _flush() {
    this.timer = null;
    for (const [id, d] of this.buffers) this.onData(id, d);
    this.buffers.clear();
  }

  write(id, data) {
    const p = this.ptys.get(id);
    if (p && typeof data === 'string') p.write(data);
  }

  resize(id, cols, rows) {
    const p = this.ptys.get(id);
    if (!p) return;
    try {
      p.resize(Math.max(2, cols | 0), Math.max(1, rows | 0));
    } catch {}
  }

  kill(id) {
    const p = this.ptys.get(id);
    if (!p) return;
    try {
      p.kill();
    } catch {}
    this.ptys.delete(id);
  }

  async info(id) {
    const p = this.ptys.get(id);
    if (!p) return { alive: false };
    let proc = '';
    try {
      proc = p.process || '';
    } catch {}
    return { alive: true, pid: p.pid, process: path.basename(proc || ''), cwd: await cwdOf(p.pid) };
  }

  killAll() {
    for (const id of [...this.ptys.keys()]) this.kill(id);
  }
}

module.exports = { PtyManager, userShell, paneEnv, cwdOf, safeCwd };
