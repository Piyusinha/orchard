'use strict';
// Orchard's link to Open Artifacts: one `open-artifacts harness --stdio` bridge, speaking JSON-RPC
// lines. Orchard joins as the desktop host, so artifact pages that Copilot makes can open inside
// Orchard. Everything runs on this Mac; the launcher keeps the daemon off the internet.
const { spawn } = require('child_process');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HARNESS = 'open-artifacts-desktop';

function launcherPath() {
  const p = process.env.ORCHARD_OA_LAUNCHER || path.join(os.homedir(), '.orchard', 'bin', 'open-artifacts');
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return p;
  } catch {
    return null;
  }
}

/** Splits a stream into lines; calls fn for each complete line. */
function lineReader(fn) {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line.trim()) fn(line);
    }
    if (buf.length > 64 * 1024 * 1024) buf = '';
  };
}

class OpenArtifacts extends EventEmitter {
  constructor({ log = () => {} } = {}) {
    super();
    this.log = log;
    this.state = 'off'; // off | missing | starting | ready | error
    this.error = '';
    this.logTail = [];
    this.proc = null;
    this.seq = 0;
    this.pending = new Map();
    this.artifacts = new Map(); // id -> { id, url, title, type, root, view_url, owner, updatedAt }
    this.restarts = 0;
    this.stopping = false;
  }

  setState(state, error = '') {
    this.state = state;
    this.error = error;
    this.emit('state', { state, error, log: this.logTail.slice(-40).join('\n') });
  }

  start() {
    if (this.proc) return;
    const launcher = launcherPath();
    if (!launcher) return this.setState('missing', 'Open Artifacts is not set up. Run ./install.sh in the Orchard folder.');
    this.stopping = false;
    this.setState('starting');
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^ELECTRON_|^ORCHARD_TEST/.test(k)) delete env[k];
    const p = spawn(launcher, ['harness', '--stdio', '--harness', HARNESS], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = p;
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    p.stdout.on('data', lineReader((line) => this.onLine(line)));
    p.stderr.on('data', lineReader((line) => {
      this.logTail.push(line);
      if (this.logTail.length > 200) this.logTail.shift();
    }));
    p.on('error', (e) => this.setState('error', `Could not start Open Artifacts: ${e.message}`));
    p.on('exit', (code) => {
      this.proc = null;
      for (const { reject } of this.pending.values()) reject(new Error('Open Artifacts stopped'));
      this.pending.clear();
      if (this.stopping) return this.setState('off');
      this.setState('error', `Open Artifacts stopped (exit ${code}). ${this.lastError()}`.trim());
      if (this.restarts++ < 3) setTimeout(() => this.start(), 2000 * this.restarts);
    });
    const timer = setTimeout(() => {
      if (this.state === 'starting') this.setState('error', `Open Artifacts did not answer in 40 seconds. ${this.lastError()}`.trim());
    }, 40000);
    this.call('hello', { harness: HARNESS, caps: { agentName: 'Copilot', open: { embed: 'view' }, library: 'own' } }, 45000)
      .then(async (hello) => {
        clearTimeout(timer);
        this.version = hello.daemon;
        await this.call('subscribe', { on: true });
        this.restarts = 0;
        this.setState('ready');
        this.refresh().catch(() => {});
      })
      .catch((e) => {
        clearTimeout(timer);
        if (this.state !== 'error') this.setState('error', `Open Artifacts did not start: ${e.message}. ${this.lastError()}`.trim());
      });
  }

  lastError() {
    const lines = [...new Set(this.logTail.filter((l) => /error|fail|cannot|not found|requires|node/i.test(l)))];
    return lines.slice(-2).join(' ').slice(0, 300);
  }

  stop() {
    this.stopping = true;
    if (this.proc) this.proc.stdin.end();
  }

  restart() {
    this.restarts = 0;
    if (this.proc) {
      this.stopping = false;
      this.proc.kill();
    } else this.start();
  }

  send(msg) {
    if (this.proc && this.proc.stdin.writable) this.proc.stdin.write(JSON.stringify(msg) + '\n');
  }

  call(method, params, timeout = 30000) {
    return new Promise((resolve, reject) => {
      if (!this.proc) return reject(new Error('Open Artifacts is not running'));
      const id = ++this.seq;
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeout);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(t); resolve(v); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  onLine(line) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.method && m.id !== undefined) return this.onRequest(m);
    if (m.method) return this.onNotice(m.method, m.params || {});
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (m.error) p.reject(new Error((m.error.data && m.error.data.fix) || m.error.message || 'error'));
    else p.resolve(m.result);
  }

  onRequest(m) {
    let result = { ok: true };
    if (m.method === 'host.open') {
      const handled = this.listenerCount('open') > 0;
      if (handled) this.emit('open', { url: m.params.url, view_url: m.params.view_url, embed_url: m.params.embed_url, title: m.params.title });
      result = { opened: handled };
    }
    this.send({ jsonrpc: '2.0', id: m.id, result });
  }

  onNotice(method, params) {
    if (method === 'bridge.state') {
      if (params.state === 'disconnected') this.setState('starting');
      else if (params.state === 'connected' && this.state !== 'starting') this.setState('ready');
      return;
    }
    if (method !== 'event') return;
    if (params.type === 'artifacts/changed') {
      this.refresh()
        .then(() => this.emit('changed', { id: params.id, removed: !!params.removed, artifact: this.artifacts.get(params.id) || null }))
        .catch(() => {});
    } else if (params.type === 'wake/state') {
      this.emit('wake', { artifactId: params.artifactId, via: params.via, status: params.status, artifact: this.artifacts.get(params.artifactId) || null });
    }
  }

  /** Every artifact this Mac knows, newest first. */
  async refresh() {
    const r = await this.call('tools.call', { name: 'Artifact', arguments: { action: 'list', scope: 'all' }, caller: { session: 'orchard', workspace: os.homedir() } });
    const list = (r && r.artifacts) || [];
    this.artifacts.clear();
    for (const a of list) {
      const id = String(a.url || '').split('/').pop();
      if (!id) continue;
      this.artifacts.set(id, { id, url: a.url, title: a.title || id, type: a.type || '', root: a.root || '', view_url: a.view_url || '', owner: a.owner || '', updatedAt: a.updatedAt || '' });
    }
    return this.list();
  }

  list() {
    return [...this.artifacts.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  /** The address to show one artifact inside Orchard. */
  async view(id) {
    const r = await this.call('view.open', { url: `open-artifacts://artifact/${id}` });
    return { url: r.embed_url || r.view_url, title: r.title || '' };
  }

  /** The library page (all artifacts) of the local daemon. */
  homeUrl() {
    const any = this.list().find((a) => a.view_url);
    if (any) return new URL('/', any.view_url).href;
    try {
      const home = process.env.OPEN_ARTIFACTS_HOME || path.join(os.homedir(), '.agents', 'open-artifacts');
      const d = JSON.parse(fs.readFileSync(path.join(home, 'daemon.json'), 'utf8'));
      return d.url ? `${d.url}/` : null;
    } catch {
      return null;
    }
  }
}

/** Which artifacts belong to a folder (its project): the artifact's root is inside it. */
function artifactsForFolder(list, folder) {
  if (!folder) return [];
  const f = folder.replace(/\/+$/, '') + '/';
  return list.filter((a) => a.root && (a.root + '/').startsWith(f));
}

/** "copilot:SESSION" -> SESSION, for artifacts made by Copilot. */
function ownerSession(owner) {
  const m = /^copilot:(.+)$/.exec(owner || '');
  return m ? m[1] : null;
}

module.exports = { OpenArtifacts, artifactsForFolder, ownerSession, launcherPath, lineReader };
