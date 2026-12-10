'use strict';
// Reads the clipboard the way a paste into Terminal sees it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseFilenamesPlist, fileUrlToPath, parseUriList, classifyClipboard, pathsToPasteText, pasteImageName } = require('../shared/paste.js');

function pasteDir() {
  const base = process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Caches', 'Orchard') : path.join(os.homedir(), '.cache', 'orchard');
  return path.join(base, 'pastes');
}

function safeRead(clipboard, format) {
  // Electron returns a string for most formats; some platforms give a Buffer or nothing.
  try {
    const v = clipboard.read(format);
    if (typeof v === 'string' && v) return v;
  } catch {}
  try {
    if (typeof clipboard.readBuffer === 'function') {
      const b = clipboard.readBuffer(format);
      if (b && b.length) return b.toString('utf8').replace(/\u0000+$/, '');
    }
  } catch {}
  return '';
}

/** File and folder paths on the clipboard (copied in Finder or a file manager). */
function clipboardPaths(clipboard) {
  if (process.platform === 'darwin') {
    const list = parseFilenamesPlist(safeRead(clipboard, 'NSFilenamesPboardType'));
    if (list.length) return list;
    const one = fileUrlToPath(safeRead(clipboard, 'public.file-url'));
    if (one) return [one];
  }
  const uris = parseUriList(safeRead(clipboard, 'text/uri-list'));
  if (uris.length) return uris;
  const gnome = safeRead(clipboard, 'x-special/gnome-copied-files');
  if (gnome) return parseUriList(gnome.split('\n').slice(1).join('\n'));
  return [];
}

/** Save picture bytes as a PNG (or the given type) in Orchard's cache, return its path. */
function savePasteImage(buffer, ext = 'png') {
  const dir = pasteDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let name = pasteImageName(new Date(), ext);
  let file = path.join(dir, name);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, name.replace(/(\.\w+)$/, `-${i}$1`));
  fs.writeFileSync(file, buffer, { mode: 0o600 });
  return file;
}

/** Pictures pasted more than a week ago are removed when Orchard starts. */
function cleanOldPastes(maxAgeMs = 7 * 24 * 3600 * 1000) {
  const dir = pasteDir();
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  let n = 0;
  for (const name of names) {
    if (!/^paste-[\w-]+\.\w+$/.test(name)) continue;
    const f = path.join(dir, name);
    try {
      if (Date.now() - fs.statSync(f).mtimeMs > maxAgeMs) {
        fs.unlinkSync(f);
        n++;
      }
    } catch {}
  }
  return n;
}

/** What ⌘V should type: { kind, text } where text is what goes to the terminal. */
function readForPaste(clipboard) {
  const paths = clipboardPaths(clipboard);
  const text = clipboard.readText();
  let image = null;
  try {
    image = clipboard.readImage();
  } catch {}
  const hasImage = !!(image && !image.isEmpty());
  const c = classifyClipboard({ paths, text, hasImage });
  if (c.kind === 'paths') return { kind: 'paths', text: pathsToPasteText(c.paths), count: c.paths.length };
  if (c.kind === 'text') return { kind: 'text', text: c.text };
  if (c.kind === 'image') {
    const file = savePasteImage(image.toPNG(), 'png');
    return { kind: 'image', text: pathsToPasteText([file]), path: file };
  }
  return { kind: 'empty', text: '' };
}

module.exports = { readForPaste, savePasteImage, cleanOldPastes, clipboardPaths, pasteDir };
