// Builds Orchard.app for this Mac (no download except Electron itself, already in node_modules),
// signs it for local use only, and prints where it is.
import { packager } from '@electron/packager';
import { flipFuses, FuseVersion, FuseV1Options } from '@electron/fuses';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const platform = process.env.ORCHARD_PLATFORM || process.platform;
const arch = process.env.ORCHARD_ARCH || process.arch;
// A test build (ORCHARD_TEST_BUILD=1) goes to out/test and keeps Orchard's test hooks working; the normal
// build, the one install.sh installs, ignores them.
const TEST_BUILD = process.env.ORCHARD_TEST_BUILD === '1';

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
  out: TEST_BUILD ? join(root, 'out', 'test') : join(root, 'out'),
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
const target = platform === 'darwin' ? join(out, 'Orchard.app') : join(out, 'Orchard');
const resources = platform === 'darwin' ? join(out, 'Orchard.app', 'Contents', 'Resources') : join(out, 'resources');
if (TEST_BUILD) writeFileSync(join(resources, 'orchard-test-build'), 'Orchard test build: test hooks are on.\n');
// Electron's own switches that would let another program run code in Orchard: off.
await flipFuses(target, {
  version: FuseVersion.V1,
  resetAdHocDarwinSignature: platform === 'darwin',
  [FuseV1Options.RunAsNode]: false, // ELECTRON_RUN_AS_NODE
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false, // NODE_OPTIONS
  [FuseV1Options.EnableNodeCliInspectArguments]: false, // --inspect
  // Cookie encryption stays off: it keeps a key in the keychain, and an app signed on this Mac would ask for the
  // keychain password after every build. Orchard has no logins; its only cookies are local artifact pages'.
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
});
if (platform === 'darwin') {
  const app = target;
  // Ad-hoc signature: enough for an app you built yourself to run on your own Mac.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  console.log(app);
} else {
  console.log(out);
}
