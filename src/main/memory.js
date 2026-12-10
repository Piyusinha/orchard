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

module.exports = { ckPath, status, save, KINDS };
