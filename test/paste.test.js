'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/shared/paste.js');

test('paths are escaped like Terminal does', () => {
  assert.strictEqual(P.shellEscapePath('/Users/piyush/My File (1).png'), '/Users/piyush/My\\ File\\ \\(1\\).png');
  assert.strictEqual(P.shellEscapePath("/tmp/it's & done;"), "/tmp/it\\'s\\ \\&\\ done\\;");
  assert.strictEqual(P.shellEscapePath('/tmp/plain-name_1.2.txt'), '/tmp/plain-name_1.2.txt');
  assert.strictEqual(P.shellEscapePath('/Users/पीयूष/फ़ाइल.txt'), '/Users/पीयूष/फ़ाइल.txt');
  assert.strictEqual(P.shellEscapePath('/tmp/a$b`c"d*e?f[g]h|i<j>k!l~m{n}o#p'), '/tmp/a\\$b\\`c\\"d\\*e\\?f\\[g\\]h\\|i\\<j\\>k\\!l\\~m\\{n\\}o\\#p');
  assert.strictEqual(P.shellEscapePath('/tmp/line\nbreak'), "$'/tmp/line\\nbreak'");
});

test('several files paste as one line with a trailing space', () => {
  assert.strictEqual(P.pathsToPasteText(['/a b', '/c']), '/a\\ b /c ');
  assert.strictEqual(P.pathsToPasteText([]), '');
});

test('file URLs and uri-lists become paths, folders lose the trailing slash', () => {
  assert.strictEqual(P.fileUrlToPath('file:///Users/p/My%20Folder/'), '/Users/p/My Folder');
  assert.strictEqual(P.fileUrlToPath('https://example.com/x'), null);
  assert.strictEqual(P.fileUrlToPath('file://otherhost/x'), null);
  assert.deepStrictEqual(P.parseUriList('# comment\r\nfile:///a/b.txt\r\nfile:///c%20d/\n'), ['/a/b.txt', '/c d']);
});

test('Finder multi-file plist is read', () => {
  const xml = '<?xml version="1.0"?><plist version="1.0"><array><string>/Users/p/a &amp; b.txt</string><string>/Users/p/Folder</string></array></plist>';
  assert.deepStrictEqual(P.parseFilenamesPlist(xml), ['/Users/p/a & b.txt', '/Users/p/Folder']);
  assert.deepStrictEqual(P.parseFilenamesPlist(''), []);
});

test('files win over text and pictures; text wins over a picture; a picture alone is an image', () => {
  assert.deepStrictEqual(P.classifyClipboard({ paths: ['/a'], text: 'a', hasImage: true }), { kind: 'paths', paths: ['/a'] });
  assert.deepStrictEqual(P.classifyClipboard({ paths: [], text: 'hello', hasImage: true }), { kind: 'text', text: 'hello' });
  assert.deepStrictEqual(P.classifyClipboard({ paths: [], text: '', hasImage: true }), { kind: 'image' });
  assert.deepStrictEqual(P.classifyClipboard({ paths: [], text: '', hasImage: false }), { kind: 'empty' });
});

test('pasted picture names are stable and safe', () => {
  assert.strictEqual(P.pasteImageName(new Date(2026, 11, 10, 18, 32, 5)), 'paste-20261210-183205.png');
  assert.strictEqual(P.pasteImageName(new Date(2026, 0, 1, 0, 0, 0), '../../x'), 'paste-20260101-000000.png');
});
