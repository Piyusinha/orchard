'use strict';
const test = require('node:test');
const assert = require('node:assert');
const N = require('../src/main/netguard.js');

test('only local files and this Mac are allowed', () => {
  for (const u of ['file:///Users/p/app/index.html', 'data:image/png;base64,AA', 'blob:file:///x', 'devtools://devtools/x', 'http://127.0.0.1:4890/a/1', 'ws://localhost:4890/x', 'http://[::1]:80/', 'http://art_0mx.frame.localhost:40383/_f/1/', 'http://deck.frame.localhost:1/'])
    assert.ok(N.isAllowedUrl(u), u);
  for (const u of ['https://fonts.googleapis.com/css', 'https://api.github.com', 'http://127.0.0.1.evil.com/', 'http://localhost.evil.com', 'http://x.localhost.evil.com/', 'http://evil.com/.localhost', 'http://frame.localhost@evil.com/', 'wss://example.com', 'ftp://127.0.0.1/', 'chrome://settings', 'javascript:alert(1)', 'not a url'])
    assert.ok(!N.isAllowedUrl(u), u);
});

test('links you click may only open http, https and mail', () => {
  assert.ok(N.isSafeExternal('https://github.com'));
  assert.ok(!N.isSafeExternal('file:///etc/passwd'));
  assert.ok(!N.isSafeExternal('javascript:alert(1)'));
  assert.ok(!N.isSafeExternal('smb://server/share'));
});

test('install cancels outside requests and denies permissions', () => {
  let handler = null;
  let perm = null;
  const fake = {
    webRequest: { onBeforeRequest: (fn) => (handler = fn) },
    setPermissionRequestHandler: (fn) => (perm = fn),
    setPermissionCheckHandler: () => {},
    setSpellCheckerEnabled: () => {},
  };
  const blocked = [];
  N.install(fake, (u) => blocked.push(u));
  handler({ url: 'https://example.com/' }, (r) => assert.deepStrictEqual(r, { cancel: true }));
  handler({ url: 'file:///x' }, (r) => assert.deepStrictEqual(r, {}));
  assert.deepStrictEqual(blocked, ['https://example.com/']);
  perm(null, 'media', (ok) => assert.strictEqual(ok, false));
});

test('artifact screens get Orchard colours through Open Artifacts variables, for both themes', () => {
  const { themeCss } = (() => { try { return require('../src/main/oaview.js'); } catch { return {}; } })();
  if (!themeCss) return; // oaview.js needs Electron; covered by the live test there
  assert.match(themeCss('dark'), /--open-artifacts-canvas: #15171D !important/);
  assert.match(themeCss('light'), /--open-artifacts-canvas: #F4F2EE !important/);
});

test('the artifact page\'s own Close (to the library) is told apart from other navigation', () => {
  let V;
  try { V = require('../src/main/oaview.js'); } catch { return; }
  assert.ok(V.isArtifactUrl('http://127.0.0.1:4800/a/art_1?oa_view=x'));
  assert.ok(!V.isArtifactUrl('http://127.0.0.1:4800/'));
  assert.ok(V.isHomeUrl('http://127.0.0.1:4800/', 'http://127.0.0.1:4800/a/art_1'));
  assert.ok(!V.isHomeUrl('http://127.0.0.1:4801/', 'http://127.0.0.1:4800/a/art_1'));
  assert.ok(!V.isHomeUrl('http://127.0.0.1:4800/a/art_2', 'http://127.0.0.1:4800/a/art_1'));
});
