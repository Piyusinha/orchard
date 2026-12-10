// Orchard network guard for the Open Artifacts daemon (loaded with node --import).
// The daemon may talk to this Mac only. Any connection or name lookup for another host is
// refused and written to ~/.orchard/logs/blocked.log. Child programs that are not this same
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
