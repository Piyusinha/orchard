// Sets up what Orchard works with, in your home folder only:
//   ~/.orchard/open-artifacts/<version>   Open Artifacts (artifact pages), a fixed version: no automatic updates
//   ~/.orchard/bin/open-artifacts         its launcher, with the network guard (this Mac only) and updates off
//   ~/.orchard/bin/orchard-hook           tells Orchard which Copilot session runs in which pane
//   ~/.copilot/hooks/orchard.json         runs that hook (only does anything inside Orchard)
//   Copilot: the open-artifacts MCP server, the /open-artifacts skill and its hooks
// Usage: node scripts/setup.mjs [--dry-run] [--uninstall] [--no-copilot]
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');
const HOME = process.env.ORCHARD_SETUP_HOME || homedir();
const ORCH = join(HOME, '.orchard');
const COPILOT_HOME = process.env.COPILOT_HOME || join(HOME, '.copilot');
const OA_PKG = join(root, 'node_modules', '@open-artifact', 'cli');
let OA_VERSION = 'none';
try {
  OA_VERSION = JSON.parse(readFileSync(join(OA_PKG, 'package.json'), 'utf8')).version;
} catch {
  if (!args.has('--uninstall')) {
    console.error('Open Artifacts is not in node_modules: run npm ci first (./install.sh does).');
    process.exit(1);
  }
}
const OA_DIR = join(ORCH, 'open-artifacts', OA_VERSION);
const LAUNCHER = join(ORCH, 'bin', 'open-artifacts');
const HOOK = join(ORCH, 'bin', 'orchard-hook');
const GUARD = join(ORCH, 'lib', 'oa-guard.mjs');
// A stable path to node (Homebrew's /opt/homebrew/bin/node, not the versioned Cellar path), so a
// brew upgrade does not break the launcher. Apps opened from Finder get no PATH, hence absolute.
function nodeBin() {
  for (const dir of String(process.env.PATH || '').split(':')) {
    const p = join(dir, 'node');
    try {
      if (dir && existsSync(p) && execFileSync(p, ['-p', 'process.versions.node'], { encoding: 'utf8' }).trim() === process.versions.node) return p;
    } catch {}
  }
  return process.execPath;
}
const NODE = nodeBin();
const say = (m) => console.log(`  ${m}`);
const act = (m, fn) => { say(m); if (!DRY) fn(); };
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

function copilotBin() {
  for (const c of [process.env.ORCHARD_COPILOT, 'copilot']) {
    if (!c) continue;
    try {
      execFileSync(c, ['--version'], { stdio: 'ignore', timeout: 20000 });
      return c;
    } catch {}
  }
  return null;
}
const run = (bin, a, opts = {}) => execFileSync(bin, a, { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'], ...opts });

function hooksFile(name, events, command) {
  const hooks = {};
  for (const ev of events) hooks[ev] = [{ type: 'command', bash: `${command} ${ev}`, timeoutSec: 30 }];
  return { file: join(COPILOT_HOME, 'hooks', `${name}.json`), body: JSON.stringify({ version: 1, hooks }, null, 2) + '\n' };
}

function uninstall() {
  console.log('Removing Orchard’s setup');
  const cp = args.has('--no-copilot') ? null : copilotBin();
  if (cp) {
    try { if (!DRY) run(cp, ['mcp', 'remove', 'open-artifacts']); say('removed the open-artifacts MCP server from Copilot'); } catch {}
  }
  for (const f of [join(COPILOT_HOME, 'hooks', 'orchard.json'), join(COPILOT_HOME, 'hooks', 'open-artifacts.json')]) {
    if (existsSync(f)) act(`removed ${f}`, () => rmSync(f));
  }
  const skill = join(COPILOT_HOME, 'skills', 'open-artifacts');
  if (existsSync(join(skill, '.orchard'))) act(`removed ${skill}`, () => rmSync(skill, { recursive: true, force: true }));
  if (existsSync(ORCH)) act(`removed ${ORCH} (your artifacts stay in each project's artifacts/ folder)`, () => rmSync(ORCH, { recursive: true, force: true }));
}

function install() {
  console.log(`Setting up Open Artifacts ${OA_VERSION} and the Copilot hooks${DRY ? ' (dry run: nothing is written)' : ''}`);
  act(`copy Open Artifacts to ${OA_DIR}`, () => {
    mkdirSync(dirname(OA_DIR), { recursive: true });
    rmSync(OA_DIR, { recursive: true, force: true });
    cpSync(OA_PKG, OA_DIR, { recursive: true });
    for (const v of readdirSync(dirname(OA_DIR))) if (v !== OA_VERSION) rmSync(join(dirname(OA_DIR), v), { recursive: true, force: true });
  });
  act(`write the network guard ${GUARD}`, () => {
    mkdirSync(dirname(GUARD), { recursive: true });
    cpSync(join(root, 'src', 'oa', 'oa-guard.mjs'), GUARD);
  });
  act(`write the launcher ${LAUNCHER} (node: ${NODE})`, () => {
    mkdirSync(dirname(LAUNCHER), { recursive: true });
    writeFileSync(LAUNCHER, [
      '#!/bin/sh',
      '# Open Artifacts as Orchard runs it: a fixed version, no automatic updates, no web sharing,',
      '# and a network guard that lets it reach this Mac only (see ~/.orchard/logs/blocked.log).',
      'export OPEN_ARTIFACTS_RUNTIME_UPDATE=off',
      `export NODE_OPTIONS="--import=${GUARD}\${NODE_OPTIONS:+ $NODE_OPTIONS}"`,
      `exec ${q(NODE)} ${q(join(OA_DIR, 'scripts', 'open-artifact.mjs'))} "$@"`,
      '',
    ].join('\n'));
    chmodSync(LAUNCHER, 0o755);
  });
  act(`write the pane hook ${HOOK}`, () => {
    cpSync(join(root, 'src', 'hooks', 'orchard-hook.sh'), HOOK);
    chmodSync(HOOK, 0o755);
  });
  // Open Artifacts lets only the person change these, from their own terminal (never from inside an agent).
  for (const cmd of [['config', 'set', 'share.enabled', 'false'], ['runtime', 'policy', 'bundled']]) {
    act(`Open Artifacts: ${cmd.join(' ')}`, () => {
      try {
        run(LAUNCHER, cmd);
      } catch (e) {
        const why = String(e.stderr || e.message).split('\n')[0];
        say(`  not done (${why.slice(0, 160)})`);
        say(`  run it yourself in Terminal: ~/.orchard/bin/open-artifacts ${cmd.join(' ')}`);
        process.exitCode = 0;
      }
    });
  }

  const oh = hooksFile('orchard', ['sessionStart', 'userPromptSubmitted', 'agentStop'], '"$HOME/.orchard/bin/orchard-hook"');
  act(`write ${oh.file}`, () => { mkdirSync(dirname(oh.file), { recursive: true }); writeFileSync(oh.file, oh.body); });

  if (args.has('--no-copilot')) return;
  const cp = copilotBin();
  if (!cp) {
    say('Copilot CLI not found: skipped the open-artifacts MCP server, skill and hooks. Run ./install.sh again after installing Copilot.');
    return;
  }
  let plugins = '';
  try { plugins = run(cp, ['plugin', 'list']); } catch {}
  if (/open-artifact/i.test(plugins)) {
    say('Copilot already has the Open Artifact plugin: left as it is (Orchard shows its pages all the same).');
    return;
  }
  act('Copilot: add the open-artifacts MCP server', () => {
    try { run(cp, ['mcp', 'remove', 'open-artifacts']); } catch {}
    run(cp, ['mcp', 'add', 'open-artifacts', '--', LAUNCHER, 'mcp', '--harness', 'copilot']);
  });
  act(`Copilot: add the /open-artifacts skill to ${join(COPILOT_HOME, 'skills')}`, () => {
    run(LAUNCHER, ['skill', 'install', '--command', 'open-artifacts', '--dir', join(COPILOT_HOME, 'skills'), '--harness', 'copilot', '--force']);
    writeFileSync(join(COPILOT_HOME, 'skills', 'open-artifacts', '.orchard'), 'installed by Orchard\n');
  });
  const ah = hooksFile('open-artifacts', ['sessionStart', 'userPromptTransformed', 'agentStop'], `${q(LAUNCHER)} hook`);
  act(`write ${ah.file} (comments from artifact pages reach Copilot)`, () => {
    const body = JSON.parse(ah.body);
    for (const [k, v] of Object.entries(body.hooks)) v[0].bash = `${q(LAUNCHER)} hook ${k} --harness copilot`;
    writeFileSync(ah.file, JSON.stringify(body, null, 2) + '\n');
  });
}

if (args.has('--uninstall')) uninstall();
else install();
console.log(DRY ? 'Dry run finished.' : 'Done.');
