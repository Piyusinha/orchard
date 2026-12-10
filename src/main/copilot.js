'use strict';
// What Orchard knows about the Copilot sessions in its panes: which session runs in which pane
// (from the pane hook), when a turn starts and ends, and the session's conversation (read from
// Copilot's own transcript on this Mac). Nothing here leaves the Mac.
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');

/** One hook line: "<epoch>\t<event>\t<json>" -> { at, event, data } or null. */
function parseHookLine(line) {
  const parts = String(line).split('\t');
  if (parts.length < 3) return null;
  const at = Number(parts[0]);
  const event = parts[1];
  if (!/^(sessionStart|userPromptSubmitted|agentStop)$/.test(event)) return null;
  let data = {};
  try {
    data = JSON.parse(parts.slice(2).join('\t')) || {};
  } catch {
    data = {};
  }
  return { at, event, data };
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

function copilotHome() {
  return process.env.COPILOT_HOME || path.join(os.homedir(), '.copilot');
}

/** The transcript file of a Copilot session. */
function transcriptPath(sessionId, hinted) {
  if (hinted && typeof hinted === 'string' && hinted.endsWith('.jsonl') && fs.existsSync(hinted)) return hinted;
  if (!SAFE_ID.test(sessionId || '')) return null;
  const p = path.join(copilotHome(), 'session-state', sessionId, 'events.jsonl');
  return fs.existsSync(p) ? p : null;
}

/** Messages of transcript text: [{ role: 'user'|'assistant', text }] (tool calls left out). */
function parseTranscript(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const content = e && e.data && typeof e.data.content === 'string' ? e.data.content.trim() : '';
    if (!content) continue;
    if (e.type === 'user.message') out.push({ role: 'user', text: content });
    else if (e.type === 'assistant.message') out.push({ role: 'assistant', text: content });
  }
  return out;
}

/** Messages of a transcript file (its last `maxBytes`). */
function readTranscript(file, maxBytes = 32 * 1024 * 1024) {
  let text = '';
  try {
    const st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    const len = Math.min(st.size, maxBytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    text = buf.toString('utf8');
  } catch {
    return [];
  }
  return parseTranscript(text);
}

/** The same, read in the background: Orchard's main process keeps passing terminal output meanwhile. */
async function readTranscriptAsync(file, maxBytes = 32 * 1024 * 1024) {
  let fh;
  try {
    fh = await fs.promises.open(file, 'r');
    const st = await fh.stat();
    const len = Math.min(st.size, maxBytes);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, st.size - len);
    return parseTranscript(buf.toString('utf8'));
  } catch {
    return [];
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

/** The last thing Copilot said in a transcript. */
function lastReply(messages) {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'assistant') return messages[i].text;
  return '';
}

/** The whole conversation as text, newest kept when it is too long. */
function conversationText(messages, maxChars = 120000) {
  const parts = messages.map((m) => `${m.role === 'user' ? 'Me' : 'Copilot'}: ${m.text}`);
  let s = parts.join('\n\n');
  if (s.length > maxChars) s = '[earlier messages left out]\n\n' + s.slice(s.length - maxChars);
  return s;
}

const tokens = (s) => Math.ceil(String(s || '').length / 4);

/** What a connected session receives. */
function composeHandoff({ fromLabel, memoryText, reply, conversation, mode }) {
  if (mode === 'conversation') {
    return `[From ${fromLabel}: our whole conversation so far. Read it and carry on from there.]\n\n${conversation}`.trim();
  }
  const parts = [`[Handoff from ${fromLabel}. Carry on from here.]`];
  if (memoryText) parts.push(`What memory knows about this project:\n${memoryText.trim()}`);
  if (reply) parts.push(`Its last reply:\n${reply.trim()}`);
  return parts.join('\n\n');
}

/** Watches the folder the pane hook writes to. Emits { paneId, event, sessionId, transcriptPath, cwd }. */
class HookWatcher extends EventEmitter {
  constructor(dir) {
    super();
    this.dir = dir;
    this.offsets = new Map();
    this.sessions = new Map(); // paneId -> { sessionId, transcriptPath, cwd }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.log')) fs.rmSync(path.join(dir, f), { force: true });
    this.timer = setInterval(() => this.scan(), 700);
  }

  scan() {
    let files = [];
    try {
      files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.log'));
    } catch {
      return;
    }
    for (const f of files) {
      const paneId = f.slice(0, -4);
      if (!SAFE_ID.test(paneId)) continue;
      const file = path.join(this.dir, f);
      let size = 0;
      try {
        size = fs.statSync(file).size;
      } catch {
        continue;
      }
      const from = this.offsets.get(paneId) || 0;
      if (size <= from) continue;
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(Math.min(size - from, 1 << 20));
      fs.readSync(fd, buf, 0, buf.length, from);
      fs.closeSync(fd);
      const text = buf.toString('utf8');
      const end = text.lastIndexOf('\n');
      if (end < 0) continue;
      this.offsets.set(paneId, from + Buffer.byteLength(text.slice(0, end + 1)));
      for (const line of text.slice(0, end).split('\n')) {
        const ev = parseHookLine(line);
        if (!ev) continue;
        const known = this.sessions.get(paneId) || {};
        const sessionId = typeof ev.data.sessionId === 'string' && SAFE_ID.test(ev.data.sessionId) ? ev.data.sessionId : known.sessionId;
        const tp = typeof ev.data.transcriptPath === 'string' ? ev.data.transcriptPath : known.transcriptPath;
        const cwd = typeof ev.data.cwd === 'string' ? ev.data.cwd : known.cwd;
        if (sessionId) this.sessions.set(paneId, { sessionId, transcriptPath: tp, cwd });
        this.emit('event', { paneId, event: ev.event, sessionId: sessionId || null, transcriptPath: tp || null, cwd: cwd || null });
      }
    }
  }

  forget(paneId) {
    this.sessions.delete(paneId);
    this.offsets.delete(paneId);
    fs.rmSync(path.join(this.dir, `${paneId}.log`), { force: true });
  }

  paneForSession(sessionId) {
    for (const [pane, s] of this.sessions) if (s.sessionId === sessionId) return pane;
    return null;
  }

  stop() {
    clearInterval(this.timer);
  }
}

module.exports = { parseHookLine, transcriptPath, readTranscript, readTranscriptAsync, parseTranscript, lastReply, conversationText, composeHandoff, tokens, HookWatcher, copilotHome };
