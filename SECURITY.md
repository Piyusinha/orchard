# Security

## What connects to the internet

**Only Copilot** (and whatever you run in your shell). Orchard, the artifact pages and Open Artifacts as Orchard
runs it reach this Mac only.

### Orchard's window

1. **Content-Security-Policy** (`src/renderer/index.html`): `default-src 'none'; connect-src 'none'; frame-src
   'none'`. The page cannot fetch, open sockets, embed pages, load remote scripts, fonts or images.
2. **A network guard on its Electron session** (`src/main/netguard.js`): every request that is not a local file or
   this Mac (`127.0.0.1`, `localhost`, `::1`, names under `.localhost`) is cancelled.
3. **Chromium's background traffic is off** (`QUIET_SWITCHES`): no component updates, pings, domain reliability
   reports, DNS prefetch, translate or spellcheck dictionary downloads.

No auto-updater, no crash reporter, no analytics.

The installed app also shuts the doors another program could use to run code inside it: Electron's
`ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` and `--inspect` are fused off (`scripts/package.mjs`, checked by `npm run
scan`), it refuses to start with remote debugging, and Orchard's test hooks (`ORCHARD_TEST_*`) work only in a test
build (`ORCHARD_TEST_BUILD=1`, made in `out/test`), never in the app `./install.sh` installs.

Orchard's main process makes one network request of its own: to Open Artifacts on this Mac
(`http://127.0.0.1:<port>/api/open-artifacts.desktop.settings`, with the daemon's token from
`~/.agents/open-artifacts/daemon.json`), to read or change "Show pages Copilot opens in Orchard" in Settings. It
changes the setting only when you tick or untick that box; the address is checked to be 127.0.0.1 or localhost,
and the session's network guard refuses anything else.

### Artifact pages

Each page is a separate view (`src/main/oaview.js`) in its own session (`persist:orchard-artifacts`): sandboxed,
no Node, no preload, so it has no way into Orchard or your files. The same network guard is on that session. A
page may not navigate off this Mac; a link to the web opens in your browser only from its right-click menu or a
click. "Open in Browser" asks first: in the browser a page is not kept to this Mac (it can reach the sites
its artifact lists). Pages Copilot opens show in Orchard, not the browser (Settings, on by default). Permissions: clipboard write (its Copy buttons) and full screen; everything else is denied. Exports are
saved to Downloads.

### Open Artifacts (the local server for those pages)

Installed by `scripts/setup.mjs` as a fixed version in `~/.orchard/open-artifacts/` and started through
`~/.orchard/bin/open-artifacts`, which:

- turns automatic runtime updates off (`OPEN_ARTIFACTS_RUNTIME_UPDATE=off`, plus `runtime policy bundled`);
- turns sharing to the web off (`config set share.enabled false`);
- loads `src/oa/oa-guard.mjs` into the daemon with `node --import`: every socket connection and name lookup to a
  host other than this Mac is refused and logged to `~/.orchard/logs/blocked.log`.
- the same guard keeps its servers on this Mac: a server on another address is refused (logged as `blocked
  listen`), and a server opened without an address is put on 127.0.0.1 instead of every network interface. So the
  Share panel's LAN sharing does not work unless you allow it in Orchard's Settings ("Allow sharing artifacts on my
  local network", off by default; it writes `~/.orchard/allow-lan` and restarts Open Artifacts). Shared on the LAN,
  an artifact is plain HTTP to anyone on that network with its link. Its own Node helpers get the
  guard too. Other programs it starts (that is `copilot -p` for the pages' "Ask Copilot") do not: they are
  Copilot.

Its code mentions model providers (used only with API keys you would add), npm (updates, off) and its web share
service (off). The guard refuses all of them; `npm run scan` lists them.

**Programs you run in a terminal are yours.** `copilot` talks to GitHub Copilot, `git` to your remotes, `gradle` to
Maven, exactly as in Terminal.app. Orchard does not add, read or change their network traffic.

Clicking a link in a terminal opens it in your browser only when you hold ⌘ while clicking.

## How it was checked

- `npm run scan` (scripts/security-scan.mjs): npm audit, install scripts against an allow list, every outside
  address and network call in Orchard's own code, outside addresses in the bundled window code, the lockdown of
  the window and of artifact pages, the Open Artifacts launcher settings and guard, licences.
- Unit tests: the window guard (including look-alike names such as `localhost.evil.com`), and the Open Artifacts
  guard in a real Node process (fetch and raw sockets to the internet refused, this Mac allowed, child shells
  unaffected).
- `test/e2e/features.sh` ran the packaged app, Open Artifacts, a real artifact page and the shells under
  `strace -f -e trace=connect`: every internet-family connection went to 127.0.0.1.

## Copilot's data

The pane hook (`src/hooks/orchard-hook.sh`, run by Copilot inside Orchard panes only) writes three things to
`~/.orchard/run/<pid>/`: the session id, the transcript path and the folder. Copilot's hook input holds more (the
prompt it was started with, for `copilot -p` or `-i`): that is never written. For a prompt it writes only the time.
Orchard deletes its run folder when it quits, and at start removes run folders left by an Orchard that crashed.
Copilot's own transcript (`~/.copilot/session-state/<id>/events.jsonl`) is read on this Mac at the end of a turn
(tab status, Connect) and for Save to memory; it is never sent anywhere by Orchard.

## Files Orchard writes

| Where | What |
|---|---|
| `~/Library/Application Support/Orchard/` | settings, window size, saved tabs (folders and artifact ids, never terminal text), recent folders |
| `~/Library/Caches/Orchard/pastes/` | pictures you paste (mode 600), removed after 7 days |
| `~/.orchard/` | Open Artifacts, the launcher, the guard, the pane hook, blocked-connection log, run folder |
| `~/.copilot/hooks/orchard.json`, `open-artifacts.json`, `skills/open-artifacts/`, the `open-artifacts` MCP entry | Copilot setup; `./install.sh --uninstall` removes it |
| `<project>/artifacts/` | artifacts Copilot makes, where Open Artifacts puts them |

Memory runs your existing `~/.copilot/ck/bin/ck`; notes stay in your ck vault on this Mac.

## Installing

`./install.sh` downloads packages from the npm registry (Open Artifacts among them), the Electron app from
GitHub, and Electron's headers to build the terminal driver (node-pty) from source. That is the only time anything
is downloaded. The app is signed ad hoc for your own Mac and installed in `~/Applications`; no administrator
password is used.
