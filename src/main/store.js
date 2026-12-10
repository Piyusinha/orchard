'use strict';
// Small JSON files in Orchard's own folder (~/Library/Application Support/Orchard).
const fs = require('fs');
const path = require('path');

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  read(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'));
    } catch {
      return fallback;
    }
  }

  write(name, value) {
    const file = path.join(this.dir, name);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
}

const DEFAULT_SETTINGS = {
  theme: 'dark',
  fontFamily: 'SF Mono, Menlo, Monaco, monospace',
  fontSize: 13,
  restoreTabs: true,
  resumeCopilot: true,
  dimInactivePanes: true,
  notifyWhenNeeded: true,
  optionIsMeta: false,
  scrollback: 10000,
  autoOpenArtifacts: true,
  collapseForArtifacts: true,
  openPagesInOrchard: true,
  allowLanSharing: false,
  nudgeOnComments: true,
  connectLimit: 5,
  newTabCommand: '',
  copilotCommand: 'copilot',
  newTabFolder: 'current',
};

function cleanSettings(s) {
  const out = { ...DEFAULT_SETTINGS };
  if (!s || typeof s !== 'object') return out;
  if (s.theme === 'dark' || s.theme === 'light') out.theme = s.theme;
  if (typeof s.fontFamily === 'string' && s.fontFamily.length < 200) out.fontFamily = s.fontFamily;
  if (Number.isFinite(s.fontSize)) out.fontSize = Math.min(32, Math.max(8, Math.round(s.fontSize)));
  if (Number.isFinite(s.scrollback)) out.scrollback = Math.min(200000, Math.max(1000, Math.round(s.scrollback)));
  if (typeof s.newTabCommand === 'string' && s.newTabCommand.length <= 500 && !/[\r\n]/.test(s.newTabCommand)) out.newTabCommand = s.newTabCommand.trim();
  if (typeof s.copilotCommand === 'string' && s.copilotCommand.trim() && s.copilotCommand.length <= 500 && !/[\r\n]/.test(s.copilotCommand)) out.copilotCommand = s.copilotCommand.trim();
  if (s.newTabFolder === 'current' || s.newTabFolder === 'home') out.newTabFolder = s.newTabFolder;
  if (Number.isFinite(s.connectLimit)) out.connectLimit = Math.min(20, Math.max(1, Math.round(s.connectLimit)));
  for (const k of ['restoreTabs', 'resumeCopilot', 'dimInactivePanes', 'notifyWhenNeeded', 'optionIsMeta', 'autoOpenArtifacts', 'collapseForArtifacts', 'openPagesInOrchard', 'allowLanSharing', 'nudgeOnComments']) {
    if (typeof s[k] === 'boolean') out[k] = s[k];
  }
  return out;
}

module.exports = { Store, DEFAULT_SETTINGS, cleanSettings };
