'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

test('save calls ck add with the type, title and text, in the pane folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-ck-'));
  const log = path.join(dir, 'args.json');
  const fake = path.join(dir, 'ck');
  fs.writeFileSync(fake, `#!/usr/bin/env node\nrequire('fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));\nconsole.log('new: ' + process.argv[5]);\n`, { mode: 0o755 });
  process.env.ORCHARD_CK = fake;
  const memory = require('../src/main/memory.js');
  const r = await memory.save({ title: '  Feed paging moved\nto Paging 3 ', kind: 'decision', text: 'line one\nline two', cwd: dir });
  assert.strictEqual(r.ok, true, r.error);
  const got = JSON.parse(fs.readFileSync(log, 'utf8'));
  assert.deepStrictEqual(got.args, ['add', '--type', 'decision', '--title', 'Feed paging moved to Paging 3', '--obs', 'note: line one / line two']);
  assert.strictEqual(fs.realpathSync(got.cwd), fs.realpathSync(dir));
  assert.strictEqual((await memory.save({ title: '', kind: 'note' })).ok, false);
  const s = await memory.status();
  assert.strictEqual(s.installed, true);
});

test('ck search lines become notes', () => {
  const { parseNoteLines } = require('../src/main/memory.js');
  const out = '1. [decision] Use Kotlin Flow (player) (android, 2026-12-10) - decided in review\n   links: a\n2. [plan, superseded] Old plan (general, n/a)\n\nOpen one: ck open "<title>"';
  assert.deepStrictEqual(parseNoteLines(out), [
    { kind: 'decision', title: 'Use Kotlin Flow (player)', project: 'android', updated: '2026-12-10', summary: 'decided in review' },
    { kind: 'plan', title: 'Old plan', project: 'general', updated: 'n/a', summary: '' },
  ]);
});
