'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { PtyManager, paneEnv } = require('../src/main/pty.js');

test('pane environment looks like a real terminal and hides Electron variables', () => {
  process.env.ELECTRON_RUN_AS_NODE = '1';
  const env = paneEnv('p1', '0.1.0');
  delete process.env.ELECTRON_RUN_AS_NODE;
  assert.strictEqual(env.TERM, 'xterm-256color');
  assert.strictEqual(env.COLORTERM, 'truecolor');
  assert.strictEqual(env.TERM_PROGRAM, 'Orchard');
  assert.strictEqual(env.ORCHARD_PANE_ID, 'p1');
  assert.ok(!('ELECTRON_RUN_AS_NODE' in env));
});

test('a pane runs a login shell in the asked folder, takes input and reports its folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard pty '));
  let out = '';
  let exited = null;
  const m = new PtyManager({ version: 't', onData: (_id, d) => (out += d), onExit: (_id, code) => (exited = code) });
  process.env.SHELL = '/bin/bash';
  m.spawn('p1', { cwd: dir, cols: 100, rows: 30 });
  m.write('p1', 'echo "hello-$TERM_PROGRAM-$ORCHARD_PANE_ID"; pwd\r');
  for (let i = 0; i < 50 && !out.includes(dir); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(out.includes('hello-Orchard-p1'), out);
  assert.ok(out.includes(dir), out);
  const info = await m.info('p1');
  assert.strictEqual(info.alive, true);
  assert.strictEqual(fs.realpathSync(info.cwd), fs.realpathSync(dir));
  m.resize('p1', 120, 40);
  m.write('p1', 'exit 3\r');
  for (let i = 0; i < 50 && exited === null; i++) await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual(exited, 3);
  assert.deepStrictEqual(await m.info('p1'), { alive: false });
});

test('a missing folder falls back to home', async () => {
  let out = '';
  const m = new PtyManager({ version: 't', onData: (_id, d) => (out += d), onExit: () => {} });
  m.spawn('p2', { cwd: '/definitely/not/here' });
  m.write('p2', 'pwd\r');
  for (let i = 0; i < 50 && !out.includes(os.homedir()); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(out.includes(os.homedir()));
  m.killAll();
});
