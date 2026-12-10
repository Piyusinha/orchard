// Builds Orchard.app for this Mac (no download except Electron itself, already in node_modules),
// signs it for local use only, and prints where it is.
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const platform = process.env.ORCHARD_PLATFORM || process.platform;
const arch = process.env.ORCHARD_ARCH || process.arch;

// What goes inside Orchard.app. Everything else (tests, scripts, build tools, node-pty's
// prebuilt binaries for other systems) stays out.
const KEEP_PTY = new Set(['', '/package.json', '/LICENSE', '/lib', '/build', '/build/Release', '/build/Release/pty.node', '/build/Release/spawn-helper']);
function keep(p) {
  if (p === '') return true;
  if (/^\/(src|dist|assets)(\/|$)/.test(p)) return !/^\/assets\/src(\/|$)/.test(p) && p !== '/src/main/pty-script.js';
  if (p === '/package.json' || p === '/node_modules') return true;
  let m = p.match(/^\/node_modules\/node-pty(.*)$/);
  if (m) return KEEP_PTY.has(m[1]) || /^\/lib\/[^/]+\.js$/.test(m[1]) || /^\/lib\/(shared|worker)(\/[^/]+\.js)?$/.test(m[1]);
  m = p.match(/^\/node_modules\/node-addon-api(.*)$/);
  if (m) return m[1] === '' || m[1] === '/package.json';
  return false;
}

const [out] = await packager({
  dir: root,
  out: join(root, 'out'),
  name: 'Orchard',
  executableName: 'Orchard',
  appBundleId: 'dev.orchard.terminal',
  appCategoryType: 'public.app-category.developer-tools',
  appVersion: pkg.version,
  platform,
  arch,
  overwrite: true,
  prune: true,
  // Ship only what runs: node-pty and its one helper. Everything else in node_modules is build tooling.
  derefSymlinks: true,
  asar: { unpack: '**/node_modules/node-pty/**' },
  icon: join(root, 'assets', 'Orchard'),
  ignore: (p) => !keep(p),
  extendInfo: { NSHumanReadableCopyright: 'Orchard, built on this Mac' },
});
if (platform === 'darwin') {
  const app = join(out, 'Orchard.app');
  // Ad-hoc signature: enough for an app you built yourself to run on your own Mac.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  console.log(app);
} else {
  console.log(out);
}
