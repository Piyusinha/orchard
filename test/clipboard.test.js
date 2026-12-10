'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-home-'));
const clip = require('../src/main/clipboard.js');

function fakeClipboard({ formats = {}, text = '', png = null }) {
  return {
    read: (f) => formats[f] || '',
    readText: () => text,
    readImage: () => ({ isEmpty: () => !png, toPNG: () => png }),
  };
}

test('files copied in a file manager paste as escaped paths', () => {
  const cb = fakeClipboard({ formats: { 'text/uri-list': 'file:///home/p/My%20Notes.md\nfile:///home/p/build%20out/\n' }, text: 'My Notes.md', png: Buffer.from('x') });
  const r = clip.readForPaste(cb);
  assert.strictEqual(r.kind, 'paths');
  assert.strictEqual(r.text, '/home/p/My\\ Notes.md /home/p/build\\ out ');
});

test('plain text pastes as text, unchanged', () => {
  const r = clip.readForPaste(fakeClipboard({ text: 'git status\n' }));
  assert.deepStrictEqual(r, { kind: 'text', text: 'git status\n' });
});

test('a screenshot is saved as a PNG and its path is pasted', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const r = clip.readForPaste(fakeClipboard({ png }));
  assert.strictEqual(r.kind, 'image');
  assert.ok(fs.existsSync(r.path));
  assert.ok(r.path.startsWith(clip.pasteDir()));
  assert.deepStrictEqual(fs.readFileSync(r.path), png);
  assert.strictEqual((fs.statSync(r.path).mode & 0o777).toString(8), '600');
  assert.ok(r.text.endsWith('.png '));
});

test('old pasted pictures are cleaned up, other files are left alone', () => {
  const dir = clip.pasteDir();
  fs.mkdirSync(dir, { recursive: true });
  const old = path.join(dir, 'paste-20200101-000000.png');
  const other = path.join(dir, 'keep-me.txt');
  fs.writeFileSync(old, 'x');
  fs.writeFileSync(other, 'x');
  const past = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  fs.utimesSync(old, past, past);
  fs.utimesSync(other, past, past);
  assert.strictEqual(clip.cleanOldPastes(), 1);
  assert.ok(!fs.existsSync(old));
  assert.ok(fs.existsSync(other));
});
