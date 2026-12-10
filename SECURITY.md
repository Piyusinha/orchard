# Security

## What Orchard connects to

**Orchard itself makes no internet connections.** Three layers make sure of that:

1. **The window's Content-Security-Policy** (`src/renderer/index.html`): `default-src 'none'; connect-src 'none'`.
   The page cannot fetch, open sockets, load remote scripts, fonts or images.
2. **A network guard on the Electron session** (`src/main/netguard.js`): every request that is not a local
   file or this Mac (`127.0.0.1`, `localhost`, `::1`) is cancelled.
3. **Chromium's background traffic is switched off** (`QUIET_SWITCHES` in `netguard.js`): no component
   updates, pings, domain reliability reports, DNS prefetch, translate or spellcheck dictionary downloads.

There is no auto-updater, no crash reporter and no analytics.

**Programs you run in a terminal are yours.** `copilot` talks to GitHub Copilot, `git` to your remotes,
`gradle` to Maven, exactly as in Terminal.app. Orchard does not add, read or change their network traffic.

Clicking a link in a terminal opens it in your browser only when you hold ⌘ while clicking.

## How it was checked

- `npm run scan` (scripts/security-scan.mjs): npm audit, install scripts against an allow list, every
  outside address and network call in Orchard's own code, outside addresses in the bundled window code,
  the Electron lockdown settings, licences of what ships in the app.
- The UI test was run under `strace -e trace=connect` on Linux: Orchard and its shells opened only local
  (Unix and netlink) sockets, no internet sockets. A `fetch('https://example.com')` from the window fails.

## The window is locked down

`contextIsolation`, renderer `sandbox`, no Node in the page, no `<webview>`, navigation away from Orchard and
new windows refused, every permission request denied, and the main process only answers messages that come
from Orchard's own page (`trusted()` in `src/main/main.js`). The page reaches the Mac only through the
functions in `src/preload/preload.js`.

## Files Orchard writes

| Where | What |
|---|---|
| `~/Library/Application Support/Orchard/` | settings, window size, saved tabs (folders only, never terminal text) |
| `~/Library/Caches/Orchard/pastes/` | pictures you paste (mode 600), removed after 7 days |

Save to memory runs your existing `~/.copilot/ck/bin/ck add`; notes go to your ck vault on this Mac.

## Installing

`./install.sh` downloads packages from the npm registry, the Electron app from GitHub, and Electron's headers
to build the terminal driver (node-pty) from source. That is the only time anything is downloaded. The app is
signed ad hoc for your own Mac and installed in `~/Applications`; no administrator password is used.
