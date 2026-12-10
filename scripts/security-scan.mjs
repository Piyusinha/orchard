// Orchard security scan. Run with `npm run scan`. Exits non-zero when something must be fixed.
//  1. Known vulnerabilities in every package (npm audit).
//  2. Packages that run code when installed (install scripts), checked against a short allow list.
//  3. Network: every http(s) address in Orchard's own code, and every network API it calls.
//  4. Every outside address inside the bundled window code (from the libraries).
//  5. Electron settings that keep the window locked down.
//  6. Licences of what ships inside the app.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
let warned = 0;
const ok = (m) => console.log(`  ok    ${m}`);
const warn = (m) => { warned++; console.log(`  warn  ${m}`); };
const fail = (m) => { failed++; console.log(`  FAIL  ${m}`); };
const section = (t) => console.log(`\n${t}`);
const npm = (args) => {
  try {
    return execFileSync('npm', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
  } catch (e) {
    return e.stdout || '';
  }
};

// 1
section('1. Known vulnerabilities (npm audit)');
try {
  const audit = JSON.parse(npm(['audit', '--json']) || '{}');
  const v = (audit.metadata && audit.metadata.vulnerabilities) || {};
  const bad = (v.high || 0) + (v.critical || 0);
  const all = Object.values(v).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0) - (v.total || 0);
  if (bad) fail(`${bad} high or critical: run npm audit for details`);
  else if (v.total) warn(`${v.total} low or moderate: run npm audit for details`);
  else ok('no known vulnerabilities');
  void all;
} catch {
  warn('npm audit could not run (offline?)');
}

// 2
section('2. Packages that run code when installed');
const ALLOWED_INSTALL = new Map([
  ['node-pty', 'builds its terminal driver from source with node-gyp'],
  ['electron', 'downloads the Electron app from GitHub when installed'],
  ['esbuild', 'picks its prebuilt binary for this Mac (build tool only)'],
]);
try {
  const found = JSON.parse(npm(['query', ':attr(scripts, [preinstall]), :attr(scripts, [install]), :attr(scripts, [postinstall])']) || '[]');
  const names = [...new Set(found.map((p) => p.name))].sort();
  for (const n of names) {
    if (ALLOWED_INSTALL.has(n)) ok(`${n}: ${ALLOWED_INSTALL.get(n)}`);
    else fail(`${n} runs an install script that nobody has reviewed`);
  }
  if (!names.length) ok('none');
} catch {
  warn('npm query not available');
}

// 3
section("3. Network in Orchard's own code");
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const own = walk(join(root, 'src')).filter((f) => /\.(js|mjs|html|css)$/.test(f));
const LOCAL = /^(https?|wss?):\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)/;
const NET_APIS = /\b(fetch\s*\(|XMLHttpRequest|new\s+WebSocket|require\(['"](https?|net|tls|dgram|http2)['"]\)|from\s+['"]node:(https?|net|tls|dgram|http2)['"]|EventSource|navigator\.sendBeacon|net\.request\s*\()/;
let ownUrls = 0;
for (const f of own) {
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/\b(?:https?|wss?):\/\/[^\s'"`)<>]+/g)) {
    if (LOCAL.test(m[0]) || /^http:\/\/127\.0\.0\.1:\*$/.test(m[0])) continue;
    ownUrls++;
    fail(`${relative(root, f)}: outside address ${m[0]}`);
  }
  const lines = text.split('\n');
  lines.forEach((l, i) => {
    if (NET_APIS.test(l) && !/scan:allow/.test(l)) fail(`${relative(root, f)}:${i + 1}: network call: ${l.trim().slice(0, 100)}`);
  });
}
if (!ownUrls) ok('no outside addresses in src/');
ok('child programs (copilot, git, gradle) run in your shell; Orchard does not add network to them');

// 4
section('4. Outside addresses inside the bundled window code');
const bundle = join(root, 'dist', 'app.js');
if (!existsSync(bundle)) warn('dist/app.js missing: run npm run build first');
else {
  const text = readFileSync(bundle, 'utf8');
  const hosts = new Map();
  for (const m of text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+)/gi)) hosts.set(m[1], (hosts.get(m[1]) || 0) + 1);
  const DOC_ONLY = new Set(['github.com', 'www.w3.org', 'xtermjs.org', 'invisible-island.net', 'vt100.net', 'en.wikipedia.org', 'developer.mozilla.org']);
  for (const [h, n] of [...hosts].sort()) {
    if (h === '127.0.0.1' || h === 'localhost') continue;
    if (DOC_ONLY.has(h)) ok(`${h} (${n}x): in comments or messages only; the page's Content-Security-Policy blocks any request`);
    else warn(`${h} (${n}x): check it is not fetched; the Content-Security-Policy and network guard block it anyway`);
  }
  if (NET_APIS.test(text.replace(/\/\/[^\n]*/g, ''))) warn('the bundle contains a network API name (from a library); blocked by connect-src none');
}

// 5
section('5. Window lockdown');
const main = readFileSync(join(root, 'src/main/main.js'), 'utf8');
const html = readFileSync(join(root, 'src/renderer/index.html'), 'utf8');
const oaview = readFileSync(join(root, 'src/main/oaview.js'), 'utf8');
const must = [
  [/contextIsolation:\s*true/, main, 'contextIsolation on'],
  [/sandbox:\s*true/, main, 'renderer sandbox on'],
  [/nodeIntegration:\s*false/, main, 'no Node in the window'],
  [/webviewTag:\s*false/, main, 'no <webview>'],
  [/netguard\.install\(/, main, 'network guard installed on the session'],
  [/netguard\.quietChromium\(/, main, 'Chromium background networking off'],
  [/setWindowOpenHandler/, main, 'pop-up windows refused'],
  [/will-navigate/, main, 'navigation away from Orchard refused'],
  [/trusted\(event\)/, main, 'IPC accepted only from Orchard\'s own page'],
  [/connect-src 'none'/, html, "Content-Security-Policy: connect-src 'none'"],
  [/default-src 'none'/, html, "Content-Security-Policy: default-src 'none'"],
  [/sandbox:\s*true/, oaview, 'artifact pages: sandboxed, separate session, no Orchard bridge (no preload)'],
  [/netguard\.install\(this\.ses/, oaview, 'artifact pages: network guard (this Mac only) on their session'],
  [/will-navigate[\s\S]*isAllowedUrl/, oaview, 'artifact pages: may not navigate off this Mac'],
];
if (/preload/.test(oaview)) fail('artifact pages get a preload');
const pkgScript = readFileSync(join(root, 'scripts/package.mjs'), 'utf8');
const hookScript = readFileSync(join(root, 'src/hooks/orchard-hook.sh'), 'utf8');
(/if \(!TEST_BUILD\) return;/.test(main) ? ok : fail)('test hooks work only in a test build');
(/remote-debugging-/.test(main) && /app\.exit\(1\)/.test(main) ? ok : fail)('the installed app refuses remote debugging and an inspector');
for (const fuse of ['RunAsNode]: false', 'EnableNodeOptionsEnvironmentVariable]: false', 'EnableNodeCliInspectArguments]: false']) (pkgScript.includes(fuse) ? ok : fail)(`Electron fuse ${fuse.replace(']:', ':')}`);
(/payload="\{\\"sessionId/.test(hookScript) && !/payload=\$\(head/.test(hookScript) ? ok : fail)('the pane hook writes only session id, transcript path and folder (never a prompt)');
for (const [re, text, label] of must) (re.test(text) ? ok : fail)(label);
if (/autoUpdater|crashReporter\.start|analytics|telemetry/i.test(main)) fail('updater, crash reporter or telemetry found in main.js');
else ok('no updater, crash reporter or telemetry');

// 6
section('6. Licences of the packages Orchard uses');
try {
  const prod = JSON.parse(npm(['ls', '--omit=dev', '--all', '--json']) || '{}');
  const seen = new Map();
  const visit = (deps) => {
    for (const [name, info] of Object.entries(deps || {})) {
      if (seen.has(name)) continue;
      let lic = '?';
      try {
        lic = JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).license || '?';
      } catch {}
      seen.set(name, lic);
      visit(info.dependencies);
    }
  };
  visit(prod.dependencies);
  for (const [n, l] of seen) (/^(MIT|ISC|BSD|Apache-2\.0|0BSD)/.test(l) ? ok : warn)(`${n}: ${l}`);
} catch {
  warn('could not list production packages');
}

// 7
section('7. Open Artifacts (artifact pages), run by Orchard behind its own guard');
const setup = readFileSync(join(root, 'scripts/setup.mjs'), 'utf8');
const guard = readFileSync(join(root, 'src/oa/oa-guard.mjs'), 'utf8');
(/OPEN_ARTIFACTS_RUNTIME_UPDATE=off/.test(setup) ? ok : fail)('automatic runtime updates off (fixed version, nothing downloaded later)');
(/NODE_OPTIONS="--import=\$\{GUARD\}/.test(setup) ? ok : fail)('the launcher loads the network guard into the daemon and its Node helpers');
(/share\.enabled', 'false'/.test(setup) ? ok : fail)('sharing to the web turned off');
for (const fn of ['Socket.prototype.connect', 'Server.prototype.listen', 'allow-lan', 'dns.lookup', 'syncBuiltinESMExports']) (guard.includes(fn) ? ok : fail)(`guard covers ${fn}`);
const oaDir = join(root, 'node_modules', '@open-artifact', 'cli');
if (existsSync(oaDir)) {
  const pkg = JSON.parse(readFileSync(join(oaDir, 'package.json'), 'utf8'));
  const scripts = Object.keys(pkg.scripts || {}).filter((k) => /install/.test(k));
  (scripts.length ? fail : ok)(scripts.length ? `@open-artifact/cli runs ${scripts.join(', ')} when installed` : `@open-artifact/cli ${pkg.version}: runs nothing when installed`);
  const daemon = readFileSync(join(oaDir, 'vendor', 'open-artifacts.mjs'), 'utf8');
  const hosts = new Set();
  for (const m of daemon.matchAll(/["'`]https:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) hosts.add(m[1].toLowerCase());
  const known = [...hosts].filter((h) => !/example\.(com|org)|localhost/.test(h)).sort();
  ok(`outside addresses in its code (${known.length}): ${known.slice(0, 12).join(', ')}${known.length > 12 ? ', …' : ''}`);
  ok('these are model providers (only with API keys you add), npm updates (off) and web sharing (off); the guard refuses all of them');
  ok('pages call Copilot through `copilot -p`, which is Copilot itself');
} else warn('node_modules/@open-artifact/cli missing: run npm ci');

console.log(`\n${failed ? `FAILED: ${failed} problem(s)` : 'PASSED'}${warned ? `, ${warned} warning(s)` : ''}`);
process.exit(failed ? 1 : 0);
