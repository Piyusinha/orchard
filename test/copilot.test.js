'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const C = require('../src/main/copilot.js');

test('hook lines are read, odd lines are skipped', () => {
  assert.deepStrictEqual(C.parseHookLine('17\tsessionStart\t{"sessionId":"a-1","cwd":"/x"}'), { at: 17, event: 'sessionStart', data: { sessionId: 'a-1', cwd: '/x' } });
  assert.deepStrictEqual(C.parseHookLine('17\tagentStop\tnot json').data, {});
  assert.strictEqual(C.parseHookLine('17\trm -rf\t{}'), null);
  assert.strictEqual(C.parseHookLine('garbage'), null);
});

test('transcript: messages, last reply, whole conversation, tokens', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-'));
  const f = path.join(dir, 'events.jsonl');
  fs.writeFileSync(f, [
    { type: 'session.start', data: {} },
    { type: 'user.message', data: { content: 'plan it' } },
    { type: 'tool.call', data: { content: 'ls' } },
    { type: 'assistant.message', data: { content: 'First answer' } },
    'not json',
    { type: 'assistant.message', data: { content: '  Second answer  ' } },
  ].map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n'));
  const m = C.readTranscript(f);
  assert.deepStrictEqual(m.map((x) => x.role), ['user', 'assistant', 'assistant']);
  assert.strictEqual(C.lastReply(m), 'Second answer');
  assert.match(C.conversationText(m), /^Me: plan it\n\nCopilot: First answer/);
  assert.match(C.conversationText(m, 20), /^\[earlier messages left out\]/);
  assert.strictEqual(C.tokens('abcdefgh'), 2);
  assert.deepStrictEqual(C.readTranscript(path.join(dir, 'missing.jsonl')), []);
});

test('transcript path: only safe session ids', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-'));
  process.env.COPILOT_HOME = home;
  fs.mkdirSync(path.join(home, 'session-state', 'abc-1'), { recursive: true });
  fs.writeFileSync(path.join(home, 'session-state', 'abc-1', 'events.jsonl'), '');
  assert.strictEqual(C.transcriptPath('abc-1'), path.join(home, 'session-state', 'abc-1', 'events.jsonl'));
  assert.strictEqual(C.transcriptPath('../../etc'), null);
  assert.strictEqual(C.transcriptPath('nope'), null);
  delete process.env.COPILOT_HOME;
});

test('handoff text', () => {
  const t = C.composeHandoff({ fromLabel: 'copilot in “app”', memoryText: 'rules', reply: 'done', mode: 'handoff' });
  assert.match(t, /Handoff from copilot/);
  assert.match(t, /What memory knows/);
  assert.match(C.composeHandoff({ fromLabel: 'x', conversation: 'Me: hi', mode: 'conversation' }), /whole conversation/);
});

test('the pane hook writes events only inside Orchard, and never the prompt', () => {
  const hook = path.join(__dirname, '..', 'src', 'hooks', 'orchard-hook.sh');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ev-'));
  const run = (ev, input, env) => execFileSync('/bin/sh', [hook, ev], { input, env: { PATH: process.env.PATH, ...env } });
  run('sessionStart', '{"sessionId":"s1"}', {});
  assert.deepStrictEqual(fs.readdirSync(dir), []);
  run('sessionStart', '{"sessionId":"s1"}', { ORCHARD_PANE_ID: 'p1', ORCHARD_EVENTS_DIR: dir });
  run('userPromptSubmitted', '{"prompt":"my secret prompt"}', { ORCHARD_PANE_ID: 'p1', ORCHARD_EVENTS_DIR: dir });
  run('agentStop', '{"sessionId":"s1"}', { ORCHARD_PANE_ID: '../evil', ORCHARD_EVENTS_DIR: dir });
  run('preCompact', '{}', { ORCHARD_PANE_ID: 'p1', ORCHARD_EVENTS_DIR: dir });
  assert.deepStrictEqual(fs.readdirSync(dir), ['p1.log']);
  const lines = fs.readFileSync(path.join(dir, 'p1.log'), 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 2);
  assert.doesNotMatch(lines.join('\n'), /secret/);
  assert.strictEqual(C.parseHookLine(lines[0]).data.sessionId, 's1');
});

test('the hook watcher maps panes to sessions', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-'));
  const w = new C.HookWatcher(dir);
  const seen = [];
  w.on('event', (e) => seen.push(e));
  fs.appendFileSync(path.join(dir, 'pA.log'), '1\tsessionStart\t{"sessionId":"sid-9","cwd":"/w"}\n1\tuserPromptSubmitted\t{}\n1\tagentStop\t{"sessionId":"sid-9","transcriptPath":"/t.jsonl"}\npartial');
  await new Promise((r) => setTimeout(r, 1000));
  w.stop();
  assert.deepStrictEqual(seen.map((e) => e.event), ['sessionStart', 'userPromptSubmitted', 'agentStop']);
  assert.ok(seen.every((e) => e.paneId === 'pA' && e.sessionId === 'sid-9'));
  assert.strictEqual(w.paneForSession('sid-9'), 'pA');
  assert.strictEqual(w.sessions.get('pA').transcriptPath, '/t.jsonl');
  w.forget('pA');
  assert.strictEqual(w.paneForSession('sid-9'), null);
});

test('the pane hook keeps only the session id, transcript path and folder: never the start-up prompt', () => {
  const hook = path.join(__dirname, '..', 'src', 'hooks', 'orchard-hook.sh');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ev2-'));
  const env = { PATH: process.env.PATH, ORCHARD_PANE_ID: 'p2', ORCHARD_EVENTS_DIR: dir };
  const start = JSON.stringify({ timestamp: 1, cwd: '/w/app', source: 'new', initialPrompt: 'fix it, token ZEBRA-PRIVATE-7731', sessionId: 'sess-9' });
  execFileSync('/bin/sh', [hook, 'sessionStart'], { input: start, env });
  execFileSync('/bin/sh', [hook, 'agentStop'], { input: JSON.stringify({ sessionId: 'sess-9', transcriptPath: '/t/events.jsonl', cwd: '/w/app', stopReason: 'end_turn', note: 'ZEBRA-PRIVATE-7731' }), env });
  execFileSync('/bin/sh', [hook, 'sessionStart'], { input: '{"sessionId":"bad id;rm -rf ~","cwd":"/x"}', env });
  const text = fs.readFileSync(path.join(dir, 'p2.log'), 'utf8');
  assert.doesNotMatch(text, /ZEBRA|initialPrompt|stopReason|rm -rf/);
  const [a, b, c] = text.trim().split('\n').map((l) => C.parseHookLine(l).data);
  assert.deepStrictEqual(a, { sessionId: 'sess-9', transcriptPath: '', cwd: '/w/app' });
  assert.deepStrictEqual(b, { sessionId: 'sess-9', transcriptPath: '/t/events.jsonl', cwd: '/w/app' });
  assert.strictEqual(c.sessionId, '');
});
