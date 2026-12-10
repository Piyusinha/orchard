// Bundles the window's code and copies xterm's stylesheet into dist/. No network.
import { build } from 'esbuild';
import { mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(join(root, 'dist'), { recursive: true });
await build({
  entryPoints: [join(root, 'src/renderer/app.js')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome130',
  outfile: join(root, 'dist/app.js'),
  legalComments: 'none',
  minify: false,
  sourcemap: false,
  logLevel: 'warning',
});
copyFileSync(join(root, 'node_modules/@xterm/xterm/css/xterm.css'), join(root, 'dist/xterm.css'));
console.log('built dist/app.js and dist/xterm.css');
