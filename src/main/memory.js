'use strict';
// Talks to the ck memory kit already installed for Copilot CLI. Everything stays on this Mac.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const KINDS = { decision: 'decision', note: 'fact', plan: 'plan', person: 'person' };

function ckPath() {
  const candidates = [process.env.ORCHARD_CK, path.join(os.homedir(), '.copilot', 'ck', 'bin', 'ck')].filter(Boolean);
  return candidates.find((p) => {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }) || null;
}

function run(args, cwd, timeout = 15000) {
  const ck = ckPath();
  if (!ck) return Promise.resolve({ ok: false, error: 'ck is not installed. Install the copilot-memory-kit first.' });
  return new Promise((resolve) => {
    execFile(ck, args, { cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(), timeout, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (err) return resolve({ ok: false, error: String(stderr || err.message).trim().slice(0, 400) });
      resolve({ ok: true, out: String(stdout).trim() });
    });
  });
}

async function status() {
  const ck = ckPath();
  if (!ck) return { installed: false };
  const r = await run(['version'], os.homedir(), 5000);
  return { installed: true, version: r.ok ? r.out : '?' };
}

/** Save selected text as a note in the project of the pane's folder. */
async function save({ title, kind, text, cwd }) {
  const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const body = String(text || '').replace(/\r/g, '').trim().slice(0, 4000);
  if (!t) return { ok: false, error: 'A title is needed.' };
  const type = KINDS[kind] || 'fact';
  const args = ['add', '--type', type, '--title', t];
  if (body) args.push('--obs', `note: ${body.replace(/\n+/g, ' / ')}`);
  else args.push('--obs', `note: ${t}`);
  return run(args, cwd);
}

/** The briefing Copilot gets for a folder: rules, recent decisions and plans, last handoff. */
async function context(cwd) {
  const r = await run(['context', '--cwd', cwd || os.homedir()], cwd);
  return r.ok ? { ok: true, text: r.out } : r;
}

/** Notes that match words. Returns [{ title, kind, line }]. */
async function search(query, cwd) {
  const q = String(query || '').trim().slice(0, 200);
  if (q.length < 2) return { ok: true, notes: [] };
  const r = await run(['search', ...q.split(/\s+/), '-k', '8'], cwd);
  if (!r.ok) return r;
  return { ok: true, notes: parseNoteLines(r.out) };
}

/** ck search lines: "1. [decision] Title (project, 2026-12-01) - summary" -> notes. */
function parseNoteLines(out) {
  const notes = [];
  for (const line of String(out).split('\n')) {
    const m = /^\s*\d+\.\s+\[([\w, ]+)\]\s+(.+?)\s+\(([^,()]+), (\d{4}-\d\d-\d\d|n\/a)\)(?: - (.*))?$/.exec(line);
    if (m) notes.push({ kind: m[1].split(',')[0], title: m[2].trim(), project: m[3], updated: m[4], summary: (m[5] || '').trim() });
  }
  return notes;
}

async function open(title, cwd) {
  const r = await run(['open', String(title || '').slice(0, 200), '--max-chars', '4000'], cwd);
  return r.ok ? { ok: true, text: r.out } : r;
}

/** Proposed rules waiting for you: [{ n, rule }]. */
async function proposals() {
  const r = await run(['learn', 'show'], os.homedir());
  if (!r.ok) return r;
  const items = [];
  let inProposals = false;
  for (const line of r.out.split('\n')) {
    if (/^\s*Proposals/i.test(line)) { inProposals = true; continue; }
    if (/^\s*(Rules|Watching|Active)/i.test(line)) inProposals = false;
    const m = inProposals && /^\s*(\d+)\.\s+(.+?)(?:\s+\[[^\]]*\])?\s*$/.exec(line);
    if (m) items.push({ n: Number(m[1]), rule: m[2] });
  }
  return { ok: true, items, text: r.out };
}

async function decide(action, n) {
  if (!['approve', 'reject'].includes(action) || !Number.isInteger(n) || n < 1) return { ok: false, error: 'bad request' };
  return run(['learn', action, String(n)], os.homedir());
}

module.exports = { ckPath, status, save, context, search, open, proposals, decide, parseNoteLines, KINDS };
