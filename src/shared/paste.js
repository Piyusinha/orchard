'use strict';
// What a paste turns into, the way Terminal.app does it: files and folders become
// shell-escaped paths, an image becomes the path of a saved PNG, text stays text.

/** Escape one path for a shell prompt with backslashes, like Terminal does on drop. */
function shellEscapePath(p) {
  if (typeof p !== 'string' || p === '') return "''";
  // Newlines and other control characters cannot be backslash-escaped safely: use $'...'.
  if (/[\x00-\x1f\x7f]/.test(p)) {
    const body = p.replace(/[\\']/g, (c) => '\\' + c).replace(/[\x00-\x1f\x7f]/g, (c) => {
      const map = { '\n': '\\n', '\t': '\\t', '\r': '\\r' };
      return map[c] || '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0');
    });
    return "$'" + body + "'";
  }
  // Letters and digits of any language, and a few safe marks, stay as they are.
  return p.replace(/[^\p{L}\p{M}\p{N}_\-.,:/@+=%]/gu, (c) => '\\' + c);
}

/** Paths joined for pasting: escaped, separated by spaces, with a trailing space. */
function pathsToPasteText(paths) {
  const list = (paths || []).filter((p) => typeof p === 'string' && p.length > 0);
  if (!list.length) return '';
  return list.map(shellEscapePath).join(' ') + ' ';
}

/** file:///Users/a/My%20File.txt -> /Users/a/My File.txt (null when not a local file URL). */
function fileUrlToPath(url) {
  if (typeof url !== 'string') return null;
  const s = url.trim();
  if (!/^file:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    if (u.host && u.host !== 'localhost') return null;
    let p = decodeURIComponent(u.pathname);
    if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1); // folders come with a trailing slash
    return p || null;
  } catch {
    return null;
  }
}

/** text/uri-list (one URL per line, # comments) -> local paths. */
function parseUriList(text) {
  if (typeof text !== 'string') return [];
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map(fileUrlToPath)
    .filter(Boolean);
}

/** macOS NSFilenamesPboardType property list -> paths. */
function parseFilenamesPlist(xml) {
  if (typeof xml !== 'string' || !xml.includes('<string>')) return [];
  const out = [];
  const re = /<string>([\s\S]*?)<\/string>/g;
  let m;
  while ((m = re.exec(xml))) {
    const v = m[1]
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&amp;/g, '&');
    if (v.startsWith('/')) out.push(v);
  }
  return out;
}

/**
 * Decide what a paste is from what the clipboard holds.
 * Files win (Finder also puts the file's name and icon on the clipboard),
 * then text, then a picture with no text (a screenshot).
 */
function classifyClipboard({ paths, text, hasImage }) {
  const p = (paths || []).filter(Boolean);
  if (p.length) return { kind: 'paths', paths: p };
  if (typeof text === 'string' && text.length) return { kind: 'text', text };
  if (hasImage) return { kind: 'image' };
  return { kind: 'empty' };
}

/** Name for a pasted picture: paste-20261210-183205.png */
function pasteImageName(date = new Date(), ext = 'png') {
  const z = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${z(date.getMonth() + 1)}${z(date.getDate())}-${z(date.getHours())}${z(date.getMinutes())}${z(date.getSeconds())}`;
  const safeExt = /^[a-z0-9]{1,5}$/i.test(ext) ? ext.toLowerCase() : 'png';
  return `paste-${stamp}.${safeExt}`;
}

module.exports = { shellEscapePath, pathsToPasteText, fileUrlToPath, parseUriList, parseFilenamesPlist, classifyClipboard, pasteImageName };
