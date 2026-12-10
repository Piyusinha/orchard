'use strict';
// Connected Copilot sessions: what Orchard tells each session, and how it reads their replies.
// Connecting two sessions exchanges short summaries, each written by its own session. After that a
// session that needs something from the other puts a line "@ask <question>" in its reply: Orchard
// sends the question there and brings the answer back.

const MAX_SUMMARY_LINES = 12;

/** What a session is told about asking the other one. */
function protocolNote(other) {
  return `From now on, if you need something from ${other} that you do not know, put one line in your reply: @ask followed by your question. Orchard sends the question there and brings the answer back to you. When a question comes from ${other}, answer it briefly from what you know.`;
}

/** Asks a session to summarize itself for the other one. `connected`: they stay connected (they may ask). */
function summaryRequest(other, connected = true) {
  const head = connected ? `[Orchard] You are now connected to another Copilot session: ${other}.` : `[Orchard] Another Copilot session, ${other}, takes over from here.`;
  return `${head} Write a short summary of this session for it: the goal, what is done, the current state and open questions. At most ${MAX_SUMMARY_LINES} lines. Start your reply with SUMMARY:${connected ? `\n\n${protocolNote(other)}` : ''}`;
}

/** Gives a session the other one's summary; asks for its own back when the connection goes both ways. */
function summaryMessage(from, summary, askBack, connected = true) {
  if (!connected) return `[Handoff from ${from}. Carry on from here.] Its summary:\n\n${summary.trim()}`;
  const tail = askBack
    ? `Now write a short summary of your own session for ${from}: the goal, what is done, the current state and open questions. At most ${MAX_SUMMARY_LINES} lines. Start your reply with SUMMARY:`
    : 'Reply with one line to say you have it.';
  return `[Orchard] You are now connected to another Copilot session: ${from}. Its summary:\n\n${summary.trim()}\n\n${protocolNote(from)}\n\n${tail}`;
}

function questionMessage(from, question) {
  return `[Question from ${from}] ${question.trim()}\n\nAnswer briefly from what you know. Your answer goes back to ${from} by itself.`;
}

function answerMessage(from, answer) {
  return `[Answer from ${from}]\n\n${answer.trim()}`;
}

function replyMessage(from, reply) {
  return `[Reply from ${from}]\n\n${reply.trim()}`;
}

/** The summary in a reply: what follows "SUMMARY:", else the whole reply. */
function summaryOf(reply) {
  const text = String(reply || '');
  const i = text.search(/SUMMARY:/i);
  return (i >= 0 ? text.slice(i + 'SUMMARY:'.length) : text).trim();
}

/** Questions a reply asks the other session: lines that start with "@ask". At most two. */
function asksIn(reply) {
  const out = [];
  for (const line of String(reply || '').split('\n')) {
    const m = /^\s*[`*_>-]*\s*@ask[:\s]+(.+?)[`*_]*\s*$/i.exec(line);
    if (!m) continue;
    const q = m[1].trim();
    if (!q || /<your question>|followed by your question/i.test(q)) continue;
    out.push(q.slice(0, 1000));
    if (out.length === 2) break;
  }
  return out;
}

/**
 * Whether the reply to the prompt is in the transcript. Copilot runs its stop hook a moment before it
 * writes the reply, so a read can still show the previous one. `atPrompt` is the message count read when
 * the prompt was sent: the reply is there once there are more messages and the last one is Copilot's.
 */
function replyReady(info, atPrompt) {
  return !!info && info.lastRole === 'assistant' && info.turns > (atPrompt || 0);
}

/** The command that resumes Copilot: the person's Copilot command (an alias too) with --continue. */
function resumeCommand(cmd) {
  const c = String(cmd || '').trim() || 'copilot';
  return /(^|\s)--(continue|resume)(\s|=|$)/.test(c) ? c : `${c} --continue`;
}

module.exports = { protocolNote, summaryRequest, summaryMessage, questionMessage, answerMessage, replyMessage, summaryOf, asksIn, replyReady, resumeCommand, MAX_SUMMARY_LINES };
