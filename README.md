# Orchard

A Mac terminal for running many Copilot CLI sessions side by side. Tabs, split panes, paste that works like
Terminal, artifact pages (slides, docs, designs, dashboards) that open beside the Copilot making them, connected
sessions, a ⌘K palette and your ck memory. Every session bears fruit.

Orchard runs your normal login shell in each pane, so `copilot`, its skills, hooks, plugins and your ck memory
kit work exactly as they do in Terminal.

## Install

```sh
git clone https://github.com/Piyusinha/orchard.git
cd orchard
./install.sh --check     # lists anything missing, with the command that fixes it
./install.sh             # builds, tests, scans and installs ~/Applications/Orchard.app
open ~/Applications/Orchard.app
```

What the check looks for: macOS 12 or newer, Xcode Command Line Tools, Node.js 22.18+, npm, git, python3 and
1.5 GB of free space. It also tells you if Copilot CLI or the ck memory kit is missing (Orchard runs without them).

The last install step sets up, in your home folder only:

| What | Where |
|---|---|
| Open Artifacts 0.23.0 (artifact pages), fixed version, no automatic updates | `~/.orchard/open-artifacts/` |
| its launcher, with Orchard's network guard (this Mac only) | `~/.orchard/bin/open-artifacts` |
| the pane hook (tells Orchard which Copilot session runs in which pane) | `~/.orchard/bin/orchard-hook`, `~/.copilot/hooks/orchard.json` |
| for Copilot: the `open-artifacts` MCP server, the `/open-artifacts` skill, its hooks | `copilot mcp list`, `~/.copilot/skills/`, `~/.copilot/hooks/open-artifacts.json` |

If Copilot already has the Open Artifact plugin, that part is left alone. Run `./install.sh` again after
installing Copilot CLI to add it. Start new Copilot sessions after installing: hooks load when a session starts.

Update: `git pull && ./install.sh`. Remove: `./install.sh --uninstall` (removes the app and everything in the
table above; your artifacts stay in each project's `artifacts/` folder; add `--purge` to delete settings).

## Getting started

Orchard opens on a welcome screen: **Start Copilot in a folder** (⇧⌘O), **Open a terminal** (⌘T) or **Open a
folder** (⌘O), plus your recent folders. Each tab is a folder; each pane in a tab is a terminal.

The toolbar at the top does everything without shortcuts: **✦ Copilot** (a Copilot beside this pane), **Split**,
**Artifacts**, **Memory**, **Connect**, **Search and commands** (⌘K), **?** (all shortcuts) and **⚙** (Settings).
Hover a button to see its shortcut.

**A command for every new tab:** Settings (⚙ or ⌘,) › New tabs › "Run this command when a new tab opens", for
example `copilot`. New tabs can also open in your home folder instead of the current pane's folder.

## Paste and drop, like Terminal

| You paste or drop | Orchard types |
|---|---|
| Text | the text (bracketed paste, so shells and Copilot know it was pasted) |
| Files or folders copied in Finder | their paths, escaped for the shell: `~/My\ Folder/a\ file.txt ` |
| A screenshot or copied picture | the path of a PNG saved in `~/Library/Caches/Orchard/pastes/` |
| Files dragged onto a pane | their paths, the same way |

## Shortcuts

| | |
|---|---|
| Start Copilot in a folder | ⇧⌘O |
| Open a folder | ⌘O |
| New tab | ⌘T |
| Go to tab | ⌘1 … ⌘9, ⌃Tab |
| Split right / down | ⌘D / ⇧⌘D |
| Move between panes | ⌥⌘ arrows, ⌘] / ⌘[ |
| Zoom a pane | ⇧⌘↩ |
| Close pane / tab | ⌘W / ⌥⌘W |
| Restart a finished pane | ⌘R |
| Copy / paste | ⌘C / ⌘V |
| Copy last reply | ⇧⌘C |
| Send selection to another pane | ⌥⌘S (or right-click) |
| Save to memory (selection, or Copilot's last reply) | ⇧⌘M |
| Find in pane | ⌘F, ⌘G, ⇧⌘G |
| Clear pane | ⇧⌘K |
| Tab that needs you | ⇧⌘U |
| Text size | ⌘= ⌘- ⌘0 |
| Command palette | ⌘K |
| New Copilot pane, same folder | ⇧⌘N (or ⌥⌘N) |
| Show / hide artifacts | ⌥⌘P |
| Artifact library | ⌥⌘A |
| Reload artifact | ⌥⌘R |
| Memory | ⌥⌘M |
| Connect session | ⌥⌘L |
| Settings / all shortcuts | ⌘, / ⌘/ |

Hover a pane (in a tab with more than one) for **–** (collapse it to a strip; click the strip to bring it back) and **✕**
(close it). Right-click a pane for Copy, Paste, Send Selection to, Save to Memory, Connect, Split, Zoom, Collapse, Clear
and Close. Right-click
an artifact page for Back, Reload, Library, Open in Browser, Zoom and Close.

## Artifacts beside Copilot

Ask Copilot for something to look at and keep: `/open-artifacts slides about our Q3 plan`, a doc, a design, a
whiteboard, a dashboard. As Copilot writes it, the page opens in a pane beside that Copilot (in the same tab), and
updates live. The keyboard stays in your terminal until you click the page.

- Comment on the page or press **Ask Copilot**: if Copilot is busy, it reads the comment when its turn ends; if it
  is idle, Orchard puts a short note at its prompt for you to send with Enter.
- Export (PDF, PPTX, PNG…) saves to Downloads.
- ⌥⌘P (or **Artifacts** in the toolbar) shows the newest artifact of the focused Copilot, or collapses the artifact pane
  to a thin strip on the right so the terminals get the room; click the strip or ⌥⌘P again to bring it back. ⇥ in the
  page's own ✕ collapses it; right-click › Close Preview (or ⌘W) closes it. A green dot on the strip means the
  artifact changed while collapsed.
- When an artifact opens, the tab's other panes fold into thin strips (the Copilot it belongs to stays open), and
  they come back when the artifact is collapsed or closed. Click a strip to open that pane. Right-click › Collapse
  Pane folds any pane by hand. Settings › "When an artifact opens, collapse the tab's other panes" turns it off.
- Pages update live: as Copilot writes the files, the page changes in place.
- ⌥⌘A opens the library of all of them.
- An artifact can be any HTML page (the Page type), a report or dashboard (Data), slides, a doc, a design, a sheet,
  a whiteboard, or a type of your own. Pages reach this Mac only, so charts, fonts and pictures must be in the page.
- Pages Copilot opens show here, not in the browser (Settings, on by default). Right-click › Open in Browser asks
  first: outside Orchard a page can reach the sites its artifact lists.
- LAN sharing (the Share panel's "on this network") is off: Orchard's guard keeps Open Artifacts on this Mac. Turn
  on Settings › "Allow sharing artifacts on my local network" to use it; leave it off on office or public Wi-Fi.
- The pages come from Open Artifacts running on this Mac (127.0.0.1). They cannot reach the internet.

### Who can reach the artifact pages

Open Artifacts listens on 127.0.0.1 only: other computers cannot reach it. Web pages in your browser cannot read
it (no CORS headers; a request with another host name is refused, so DNS rebinding fails), and changes need its
token. Programs you run on this Mac as yourself can read your artifacts, as they can read your files. Run
`~/.orchard/bin/open-artifacts config set share.enabled false` once in Terminal to turn web sharing off; Orchard's
guard refuses every outside connection from Open Artifacts either way.

## Connect sessions

⌥⌘L, **Connect** in the toolbar, or right-click a Copilot pane. Pick another Copilot pane (or a new one beside it),
then what it gets:

- **A summary, written by the session itself** (the default): it writes the goal, what is done, the state and open
  questions in at most 12 lines, and the other session gets it. Both ways (on by default), a summary comes back too.
- **Its last reply** (plus the project's memory when the other session works in another folder), or **the whole
  conversation** (read from Copilot's own transcript on this Mac, newest kept when very long).

**Stay connected** (the default): each session answers from what it knows and the summary it got. When one needs
something it does not know, it writes a line `@ask <question>` in its reply: Orchard sends the question to the other
session and brings the answer back by itself. "Also send every reply across" forwards every reply as well (more
tokens). It stops after 5 messages (Settings); a pill on each pane shows the link, ✕ ends it.

Orchard reads a transcript only for connected sessions, in the background, and only the reply comes back, so a long
session never slows the terminals.

## Memory (ck)

⌥⌘M opens the memory drawer for the focused pane's folder: what Copilot gets when it starts there (with its token
cost), rules ck proposes for your yes or no, search across your notes, and **＋ Save a note**. ⇧⌘M saves the selected
text, or with nothing selected Copilot's last reply, as a decision, note, plan or person; you can edit it first.
Inside Copilot the mouse belongs to Copilot: hold ⌥ while dragging to select text. ⌘K searches memory too once you
type three letters.

## Tabs tell you what Copilot is doing

Blue pulse: working. Green: finished while you were elsewhere (with a Mac notification). Amber: needs you. ⇄: a
connected session.

## What else it does

- **Sending between panes.** Text you send lands at the other prompt and waits for you to press Enter. Nothing runs
  on its own.
- **Needs you.** When a program rings the bell or asks for a notification (OSC 9 / 777) in a pane you are not
  looking at, its tab gets an amber mark and the Mac shows a notification. ⇧⌘U takes you there.
- **Comes back as you left it.** Tabs, splits and folders are restored when Orchard opens. Panes that were running
  Copilot resume with your Copilot command and `--continue` (Settings › Copilot; turn resuming off in Settings). Other programs are not restarted.
- **Finished programs** show their exit code; the tab gets a red mark when it was not 0. ⌘R starts a new shell.
- **Dark and light** themes (View › Theme).

## Security

Orchard never connects to the internet, and neither do the artifact pages or Open Artifacts as Orchard runs them.
Only Copilot (and whatever you run in your shell) does. See [SECURITY.md](SECURITY.md) for how that is enforced
and checked. Run `npm run scan` any time.

## Develop

```sh
npm ci && npx electron-rebuild -f -w node-pty
npm start        # build and run
npm test         # unit tests
npm run scan     # security scan
```

| File | What it does |
|---|---|
| `src/main/main.js` | window, menus and shortcuts, IPC, lockdown |
| `src/main/pty.js` | one pseudo-terminal per pane (node-pty), login shell, folder and program of each pane |
| `src/main/clipboard.js`, `src/shared/paste.js` | paste and drop: files, folders, pictures, text |
| `src/main/netguard.js` | the network guard |
| `src/main/memory.js` | memory through `ck` (save, context, search, open, rule proposals) |
| `src/main/openartifacts.js` | the link to Open Artifacts (`open-artifacts harness --stdio`) |
| `src/main/oaview.js` | artifact pages as separate, sandboxed views over preview panes |
| `src/main/copilot.js` | Copilot sessions in panes: hook events, transcripts, handoff text |
| `src/hooks/orchard-hook.sh` | the Copilot hook that reports session start, prompt and stop per pane |
| `src/oa/oa-guard.mjs` | the network guard loaded into Open Artifacts |
| `scripts/setup.mjs` | sets up Open Artifacts, the hooks, the MCP server and the skill (and removes them) |
| `src/renderer/app.js` | tabs, split panes (xterm.js), previews, connect, ⌘K, memory drawer, find, send, sheets |
| `src/shared/layout.js` | the split-pane tree |

## Tested

On Linux in a virtual display:

- 36 unit tests: paste escaping, clipboard reading, split layout, arrow navigation, the network guards (window,
  artifact pages, Open Artifacts), terminals, memory, the pane hook, Copilot transcripts, the Open Artifacts bridge.
- `test/e2e/run.sh`: the packaged app with the real terminal driver (splits, focus, send, zoom, tabs, find, exit
  codes, shortcuts, closing).
- `test/e2e/features.sh`: the packaged app with real Open Artifacts and ck in a throwaway home: a Copilot session
  reported by the hook, an artifact made by that session opening beside it and rendering, tab states, connect
  (handoff, stay connected, a reply forwarded, disconnect), ⌘K (artifacts, memory, empty), the memory drawer
  (context, search, a note), show/hide artifacts, all under strace: every connection went to 127.0.0.1.

On a Mac (macOS 27, Apple silicon) with a signed-in Copilot CLI 1.0.124 and the real Open Artifacts:

- `test/e2e/live-mac.sh`: a test build of the app (`ORCHARD_TEST_BUILD=1 node scripts/package.mjs`, in `out/test`; the
  installed app has no test hooks), recorded to a video with a screenshot per step. Welcome screen, Settings,
  a command run in a new tab, real Copilot prompts, the tab's working and Copilot marks, Save to memory (from
  Copilot's last reply), the memory drawer, a second Copilot, Connect (handoff, stay connected, a reply forwarded,
  disconnect), an artifact Copilot makes opening beside it, the library, deleted and empty artifact states, ⌘K,
  shortcuts, and back to the welcome screen. It uses a throwaway Orchard profile and ck vault and pauses your ck hooks
  while it runs. About six short Copilot prompts.
- `test/e2e/states-mac.sh`: the artifact pane while Open Artifacts is missing, starting and failed.

Still to try by hand: ⌘V with a Finder copy and a screenshot (macOS lets a script write the clipboard but not
read it, so paste needs a real key press), and commenting on an artifact page.
