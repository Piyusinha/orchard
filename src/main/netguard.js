'use strict';
// Orchard's own window never talks to the internet. Its pages load from local files, and
// the only network it may reach is this Mac itself (the local Open Artifact page later on).
// Programs you run in a terminal (copilot, git, gradle) are separate processes: this guard
// does not touch them.

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
// Open Artifacts shows each page type from its own name under localhost (for example
// deck.frame.localhost), which the Mac answers itself: it never leaves this computer.
const isLocalHost = (host) => LOCAL_HOSTS.has(host) || /^([a-z0-9_-]+\.)+localhost$/i.test(host);
const ALWAYS_OK = new Set(['file:', 'data:', 'blob:', 'devtools:', 'chrome-devtools:']);
const NET = new Set(['http:', 'https:', 'ws:', 'wss:']);

function isAllowedUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (ALWAYS_OK.has(u.protocol)) return true;
  if (NET.has(u.protocol)) return isLocalHost(u.hostname);
  return false;
}

/** Install the guard on an Electron session. `log(url)` hears every blocked request. */
function install(session, log = () => {}, { allow = [] } = {}) {
  const allowed = new Set(allow);
  session.webRequest.onBeforeRequest((details, callback) => {
    if (isAllowedUrl(details.url)) return callback({});
    log(details.url);
    callback({ cancel: true });
  });
  // No permission is ever granted to page content: no camera, mic, location, notifications
  // from pages, USB, HID, clipboard reads. Orchard uses the clipboard from its main process.
  // Artifact pages may write to the clipboard (their Copy buttons) and go full screen; nothing else.
  session.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
  session.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  if (typeof session.setSpellCheckerEnabled === 'function') session.setSpellCheckerEnabled(false);
  if (typeof session.setSpellCheckerDictionaryDownloadURL === 'function') {
    session.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/'); // never fetch dictionaries
  }
}

/** Chromium switches that stop background traffic (metrics, pings, component downloads). */
const QUIET_SWITCHES = [
  ['disable-background-networking'],
  ['disable-component-update'],
  ['disable-domain-reliability'],
  ['disable-breakpad'],
  ['no-pings'],
  ['dns-prefetch-disable'],
  ['disable-features', 'AutofillServerCommunication,MediaRouter,OptimizationHints,Translate,NetworkTimeServiceQuerying,SafeBrowsing'],
];

function quietChromium(app) {
  for (const [name, value] of QUIET_SWITCHES) {
    if (value) app.commandLine.appendSwitch(name, value);
    else app.commandLine.appendSwitch(name);
  }
}

/** Only these links may open in your browser, and only when you click them. */
function isSafeExternal(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:';
  } catch {
    return false;
  }
}

module.exports = { isLocalHost, isAllowedUrl, install, quietChromium, QUIET_SWITCHES, isSafeExternal };
