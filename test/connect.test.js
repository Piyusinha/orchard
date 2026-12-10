'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const K = require('../src/shared/connect.js');
const C = require('../src/main/copilot.js');

test('a reply asks the other session with lines that start with @ask', () => {
  assert.deepStrictEqual(K.asksIn('Done.\n@ask Which port does the API use?\nThanks'), ['Which port does the API use?']);
  assert.deepStrictEqual(K.asksIn('`@ask: what is the build command?`'), ['what is the build command?']);
  assert.deepStrictEqual(K.asksIn('- @ask one\n@ask two\n@ask three'), ['one', 'two']);
  assert.deepStrictEqual(K.asksIn('I will use @ask when needed.\nput one line: @ask followed by your question'), []);
  assert.deepStrictEqual(K.asksIn('@ask <your question>'), []);
  assert.deepStrictEqual(K.asksIn(''), []);
});

test('the summary is what follows SUMMARY:, and messages name the other session', () => {
  assert.strictEqual(K.summaryOf('Sure.\nSUMMARY: goal X\n- done Y'), 'goal X\n- done Y');
  assert.strictEqual(K.summaryOf('no marker here'), 'no marker here');
  assert.match(K.summaryRequest('Copilot in app'), /connected to another Copilot session: Copilot in app[\s\S]*Start your reply with SUMMARY:[\s\S]*@ask/);
  assert.match(K.summaryMessage('Copilot in app', 'goal X', true), /Its summary:\n\ngoal X[\s\S]*summary of your own session[\s\S]*SUMMARY:/);
  assert.doesNotMatch(K.summaryMessage('Copilot in app', 'goal X', false), /your own session/);
  assert.match(K.questionMessage('B', 'port?'), /^\[Question from B\] port\?/);
  assert.doesNotMatch(K.summaryRequest('B', false), /@ask/);
  assert.match(K.summaryMessage('A', 'goal X', false, false), /^\[Handoff from A\. Carry on from here\.\] Its summary:\n\ngoal X$/);
  assert.match(K.answerMessage('A', ' 8080 '), /^\[Answer from A\]\n\n8080$/);
});

test('the reply counts only once it is newer than the prompt (stop hook runs before the reply is written)', () => {
  assert.strictEqual(K.replyReady({ turns: 4, lastRole: 'assistant' }, 4), false); // a resumed session's old reply
  assert.strictEqual(K.replyReady({ turns: 5, lastRole: 'user' }, 4), false); // the prompt is there, the reply not yet
  assert.strictEqual(K.replyReady({ turns: 6, lastRole: 'assistant' }, 4), true);
  assert.strictEqual(K.replyReady(null, 0), false);
});

test('resuming uses the person\'s Copilot command (an alias too) with --continue', () => {
  assert.strictEqual(K.resumeCommand('copilot'), 'copilot --continue');
  assert.strictEqual(K.resumeCommand('cpy'), 'cpy --continue');
  assert.strictEqual(K.resumeCommand('copilot --allow-all-tools --model gpt-5'), 'copilot --allow-all-tools --model gpt-5 --continue');
  assert.strictEqual(K.resumeCommand('copilot --continue'), 'copilot --continue');
  assert.strictEqual(K.resumeCommand('copilot --resume=abc'), 'copilot --resume=abc');
  assert.strictEqual(K.resumeCommand(''), 'copilot --continue');
});

test('reading a transcript in the background gives the same messages, and a large one quickly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tra-'));
  const f = path.join(dir, 'events.jsonl');
  const lines = [];
  for (let i = 0; i < 4000; i++) {
    lines.push(JSON.stringify({ type: 'user.message', data: { content: `question ${i}` } }));
    lines.push(JSON.stringify({ type: 'tool.execution_complete', data: { result: 'x'.repeat(4000) } }));
    lines.push(JSON.stringify({ type: 'assistant.message', data: { content: `answer ${i}` } }));
  }
  fs.writeFileSync(f, lines.join('\n'));
  const sync = C.readTranscript(f);
  const t = Date.now();
  const bg = await C.readTranscriptAsync(f);
  assert.deepStrictEqual(bg, sync);
  assert.strictEqual(C.lastReply(bg), 'answer 3999');
  assert.ok(Date.now() - t < 2000, 'a 16 MB transcript is read in under 2 s');
  assert.deepStrictEqual(await C.readTranscriptAsync(path.join(dir, 'missing.jsonl')), []);
});
