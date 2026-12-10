// Orchard network guard for the Open Artifacts daemon (loaded with node --import).
// The daemon may talk to this Mac only. Any connection or name lookup for another host is
// refused and written to ~/.orchard/logs/blocked.log. It serves this Mac only too: a server on
// another address (LAN sharing) is refused unless the person allowed it in Orchard's Settings. Child programs that are not this same
// Node (for example `copilot`, which Open Artifacts runs for page model requests) do not get
// the guard, so Copilot keeps working as usual.
import net from 'node:net'; // scan:allow (patched below to refuse outside hosts)
import dns from 'node:dns';
import tls from 'node:tls'; // scan:allow (patched below to refuse outside hosts)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

if (!globalThis.__orchardGuard) {
  globalThis.__orchardGuard = true;
  const LOG = path.join(os.homedir(), '.orchard', 'logs', 'blocked.log');
  const local = (h) => {
    if (h === undefined || h === null || h === '') return true; // unix sockets and defaults
    const s = String(h).replace(/^\[|\]$/g, '').toLowerCase();
    return s === 'localhost' || s.endsWith('.localhost') || s === '::1' || s === '0.0.0.0' || s === '::' || /^127\./.test(s) || s === '::ffff:127.0.0.1';
  };
  const note = (what, host) => {
    try {
      fs.mkdirSync(path.dirname(LOG), { recursive: true });
      fs.appendFileSync(LOG, `${new Date().toISOString()} ${process.pid} blocked ${what} ${host}\n`);
    } catch {}
  };
  const refuse = (what, host) => {
    note(what, host);
    const e = new Error(`Orchard blocked a connection to ${host}: Open Artifacts may only reach this Mac.`);
    e.code = 'ECONNREFUSED';
    return e;
  };

  const origConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    let opts = args[0];
    let host;
    if (Array.isArray(opts)) opts = opts[0];
    if (opts && typeof opts === 'object') host = opts.path ? undefined : opts.host;
    else if (typeof opts === 'number' || /^\d+$/.test(String(opts))) host = typeof args[1] === 'string' ? args[1] : 'localhost';
    else if (typeof opts === 'string') host = undefined; // a unix socket path
    if (!local(host)) {
      const err = refuse('connect', host);
      process.nextTick(() => this.destroy(err));
      return this;
    }
    return origConnect.apply(this, args);
  };

  // Listening: Open Artifacts serves this Mac only. A server on another address (LAN sharing puts one on
  // the network address) is refused, unless the person allowed LAN sharing in Orchard's Settings, which
  // writes ~/.orchard/allow-lan. A server with no address (Node then listens on every interface) is kept
  // on 127.0.0.1.
  const ALLOW_LAN = path.join(os.homedir(), '.orchard', 'allow-lan');
  const lanAllowed = () => {
    try {
      return fs.existsSync(ALLOW_LAN);
    } catch {
      return false;
    }
  };
  const loopback = (h) => {
    const s = String(h).replace(/^\[|\]$/g, '').toLowerCase();
    return s === 'localhost' || s === '::1' || /^127\./.test(s) || s === '::ffff:127.0.0.1';
  };
  const refuseListen = (server, host) => {
    note('listen', host);
    const e = new Error(`Orchard blocked a server on ${host}: Open Artifacts serves this Mac only. Allow LAN sharing in Orchard's Settings to share on your network.`);
    e.code = 'EACCES';
    process.nextTick(() => server.emit('error', e));
    return server;
  };
  const origListen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {
    if (lanAllowed()) return origListen.apply(this, args);
    const a0 = args[0];
    if (a0 && typeof a0 === 'object') {
      if (a0.path || a0.fd !== undefined || a0.handle || a0._handle) return origListen.apply(this, args);
      if (a0.host === undefined || a0.host === null || a0.host === '') return origListen.apply(this, [{ ...a0, host: '127.0.0.1' }, ...args.slice(1)]);
      return loopback(a0.host) ? origListen.apply(this, args) : refuseListen(this, a0.host);
    }
    if (typeof a0 === 'string' && !/^\d+$/.test(a0)) return origListen.apply(this, args); // a unix socket path
    if (typeof args[1] === 'string') return loopback(args[1]) ? origListen.apply(this, args) : refuseListen(this, args[1]);
    return origListen.apply(this, [a0, '127.0.0.1', ...args.slice(1)]);
  };

  const wrapLookup = (orig) => function (hostname, ...rest) {
    if (!local(hostname)) {
      const cb = rest.find((a) => typeof a === 'function');
      const err = refuse('lookup', hostname);
      if (cb) return process.nextTick(() => cb(err));
      throw err;
    }
    return orig.call(this, hostname, ...rest);
  };
  dns.lookup = wrapLookup(dns.lookup);
  for (const name of ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveTxt', 'resolveSrv', 'resolveMx', 'resolveNs']) {
    if (typeof dns[name] === 'function') dns[name] = wrapLookup(dns[name]);
  }
  if (dns.promises) {
    const pl = dns.promises.lookup;
    dns.promises.lookup = async (hostname, ...rest) => {
      if (!local(hostname)) throw refuse('lookup', hostname);
      return pl(hostname, ...rest);
    };
  }
  void tls; // tls.connect goes through net.Socket.prototype.connect

  // Children: keep the guard only for this same Node (the daemon's own helpers).
  const strip = (env) => {
    const e = { ...(env || process.env) };
    if (e.NODE_OPTIONS) e.NODE_OPTIONS = e.NODE_OPTIONS.replace(/--import[= ]\S*oa-guard\.mjs\S*/g, '').trim();
    if (!e.NODE_OPTIONS) delete e.NODE_OPTIONS;
    return e;
  };
  const isSelf = (file) => typeof file === 'string' && (file === process.execPath || path.basename(file) === path.basename(process.execPath) && path.dirname(file) === path.dirname(process.execPath));
  const fix = (file, args, options) => {
    if (isSelf(file)) return [args, options];
    if (args && !Array.isArray(args) && typeof args === 'object') return [{ ...args, env: strip(args.env) }, options];
    return [args, { ...(options || {}), env: strip(options && options.env) }];
  };
  for (const name of ['spawn', 'execFile', 'spawnSync', 'execFileSync']) {
    const orig = cp[name];
    cp[name] = function (file, args, options, ...rest) {
      const [a, o] = fix(file, args, options);
      return o === undefined ? orig.call(this, file, a, ...rest) : orig.call(this, file, a, o, ...rest);
    };
  }
  for (const name of ['exec', 'execSync']) {
    const orig = cp[name];
    cp[name] = function (command, options, ...rest) {
      if (typeof options === 'function') return orig.call(this, command, { env: strip() }, options, ...rest);
      return orig.call(this, command, { ...(options || {}), env: strip(options && options.env) }, ...rest);
    };
  }
  syncBuiltinESMExports();
}
