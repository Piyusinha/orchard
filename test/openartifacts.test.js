'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');
const OA = require('../src/main/openartifacts.js');

test('artifacts of a folder, owner sessions, line reading', () => {
  const list = [{ id: 'a', root: '/w/app/artifacts/plan' }, { id: 'b', root: '/w/application/artifacts/x' }, { id: 'c', root: '' }];
  assert.deepStrictEqual(OA.artifactsForFolder(list, '/w/app/').map((a) => a.id), ['a']);
  assert.deepStrictEqual(OA.artifactsForFolder(list, ''), []);
  assert.strictEqual(OA.ownerSession('copilot:abc'), 'abc');
  assert.strictEqual(OA.ownerSession('codex:abc'), null);
  const got = [];
  const feed = OA.lineReader((l) => got.push(l));
  feed('{"a":1}\n{"b"');
  feed(':2}\r\n\n');
  assert.deepStrictEqual(got, ['{"a":1}', '{"b":2}']);
});

test('missing launcher gives the missing state with the fix', () => {
  process.env.ORCHARD_OA_LAUNCHER = '/nonexistent/open-artifacts';
  const oa = new OA.OpenArtifacts();
  const states = [];
  oa.on('state', (s) => states.push(s));
  oa.start();
  assert.strictEqual(states[0].state, 'missing');
  assert.match(states[0].error, /install\.sh/);
  delete process.env.ORCHARD_OA_LAUNCHER;
});

test('the bridge talks JSON-RPC lines and keeps the artifact list', async () => {
  // A stand-in for `open-artifacts harness --stdio`.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-'));
  const fake = path.join(dir, 'open-artifacts');
  fs.writeFileSync(fake, `#!${process.execPath}
const rl = require('readline').createInterface({ input: process.stdin });
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
rl.on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'hello') out({ jsonrpc: '2.0', id: m.id, result: { protocol: 1, daemon: '9.9.9' } });
  else if (m.method === 'subscribe') { out({ jsonrpc: '2.0', id: m.id, result: { ok: true } }); setTimeout(() => out({ jsonrpc: '2.0', method: 'event', params: { type: 'artifacts/changed', id: 'art_1' } }), 50); }
  else if (m.method === 'tools.call') out({ jsonrpc: '2.0', id: m.id, result: { artifacts: [{ url: 'open-artifacts://artifact/art_1', title: 'Plan', type: 'slides', root: '/w/a', view_url: 'http://127.0.0.1:4800/a/art_1', owner: 'copilot:s1', updatedAt: '2026-01-02' }] } });
  else if (m.method === 'view.open') out({ jsonrpc: '2.0', id: m.id, result: { embed_url: 'http://127.0.0.1:4800/a/art_1?oa_view=t' } });
  else out({ jsonrpc: '2.0', id: m.id, error: { code: -1, message: 'nope' } });
});
`);
  fs.chmodSync(fake, 0o755);
  process.env.ORCHARD_OA_LAUNCHER = fake;
  const oa = new OA.OpenArtifacts();
  const changed = new Promise((r) => oa.once('changed', r));
  const ready = new Promise((r) => oa.on('state', (s) => s.state === 'ready' && r()));
  oa.start();
  await ready;
  const ev = await changed;
  assert.strictEqual(ev.id, 'art_1');
  assert.strictEqual(ev.artifact.title, 'Plan');
  assert.strictEqual(oa.version, '9.9.9');
  assert.deepStrictEqual(await oa.view('art_1'), { url: 'http://127.0.0.1:4800/a/art_1?oa_view=t', title: '' });
  assert.strictEqual(oa.homeUrl(), 'http://127.0.0.1:4800/');
  await assert.rejects(oa.call('nothing', {}), /nope/);
  oa.stop();
  delete process.env.ORCHARD_OA_LAUNCHER;
});

test('the network guard keeps Open Artifacts on this Mac', async () => {
  const guard = path.join(__dirname, '..', 'src', 'oa', 'oa-guard.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-'));
  const server = http.createServer((_q, s) => s.end('local-ok')).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const port = server.address().port;
  const code = `
    const out = {};
    try { await fetch('https://example.com'); out.outside = 'reached'; } catch (e) { out.outside = 'blocked'; }
    out.local = await (await fetch('http://127.0.0.1:${port}/')).text();
    out.localName = await (await fetch('http://localhost:${port}/')).text();
    try { await new Promise((ok, no) => require('net').connect(443, '1.1.1.1').on('connect', ok).on('error', no)); out.raw = 'reached'; } catch { out.raw = 'blocked'; }
    const cp = require('child_process');
    out.childNode = cp.execFileSync(process.execPath, ['-e', 'process.stdout.write(process.env.NODE_OPTIONS || "")']).toString();
    out.childShell = cp.execFileSync('/bin/sh', ['-c', 'printf "%s" "$NODE_OPTIONS"']).toString();
    console.log(JSON.stringify(out));`;
  const res = await new Promise((resolve, reject) => execFile(process.execPath, ['--input-type=commonjs', '-e', `(async () => { const require = (await import('node:module')).createRequire(process.cwd() + '/'); ${code} })()`], { env: { ...process.env, HOME: home, NODE_OPTIONS: `--import=${guard}` } }, (err, stdout, stderr) => (err ? reject(new Error(stderr)) : resolve(JSON.parse(stdout)))));
  server.close();
  assert.strictEqual(res.outside, 'blocked');
  assert.strictEqual(res.raw, 'blocked');
  assert.strictEqual(res.local, 'local-ok');
  assert.strictEqual(res.localName, 'local-ok');
  assert.match(res.childNode, /oa-guard/);
  assert.strictEqual(res.childShell, '');
  assert.match(fs.readFileSync(path.join(home, '.orchard', 'logs', 'blocked.log'), 'utf8'), /example\.com|1\.1\.1\.1/);
});

test('the guard keeps Open Artifacts\' servers on this Mac unless LAN sharing is allowed', async () => {
  const guard = path.join(__dirname, '..', 'src', 'oa', 'oa-guard.mjs');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gl-'));
  const code = `
    const net = require('net');
    const tryListen = (...a) => new Promise((ok) => { const s = net.createServer(); s.once('error', (e) => ok({ error: e.code })); s.listen(...a, () => { const ad = s.address(); s.close(); ok({ address: ad.address }); }); });
    const out = {};
    out.lanAddress = await tryListen(0, '0.0.0.0');
    out.noAddress = await tryListen(0);
    out.optionsNoHost = await tryListen({ port: 0 });
    out.loopback = await tryListen(0, '127.0.0.1');
    require('fs').mkdirSync(require('path').join(process.env.HOME, '.orchard'), { recursive: true });
    require('fs').writeFileSync(require('path').join(process.env.HOME, '.orchard', 'allow-lan'), 'x');
    out.lanAllowed = await tryListen(0, '0.0.0.0');
    console.log(JSON.stringify(out));`;
  const res = await new Promise((resolve, reject) => execFile(process.execPath, ['--input-type=commonjs', '-e', `(async () => { const require = (await import('node:module')).createRequire(process.cwd() + '/'); ${code} })()`], { env: { ...process.env, HOME: home, NODE_OPTIONS: `--import=${guard}` } }, (err, stdout, stderr) => (err ? reject(new Error(stderr)) : resolve(JSON.parse(stdout)))));
  assert.deepStrictEqual(res.lanAddress, { error: 'EACCES' });
  assert.deepStrictEqual(res.noAddress, { address: '127.0.0.1' });
  assert.deepStrictEqual(res.optionsNoHost, { address: '127.0.0.1' });
  assert.deepStrictEqual(res.loopback, { address: '127.0.0.1' });
  assert.deepStrictEqual(res.lanAllowed, { address: '0.0.0.0' });
  assert.match(fs.readFileSync(path.join(home, '.orchard', 'logs', 'blocked.log'), 'utf8'), /blocked listen 0\.0\.0\.0/);
});
