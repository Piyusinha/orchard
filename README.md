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
| Save selection to memory | ⇧⌘M |
| Find in pane | ⌘F, ⌘G, ⇧⌘G |
| Clear pane | ⇧⌘K |
| Tab that needs you | ⇧⌘U |
| Text size | ⌘= ⌘- ⌘0 |
| Command palette | ⌘K |
| New Copilot pane | ⌥⌘N |
| Show / hide artifacts | ⌥⌘P |
| Artifact library | ⌥⌘A |
| Reload artifact | ⌥⌘R |
| Memory | ⌥⌘M |
| Connect session | ⌥⌘L |
| Settings / all shortcuts | ⌘, / ⌘/ |

Right-click a pane for Copy, Paste, Send Selection to, Save to Memory, Split, Zoom, Clear and Close. Right-click
an artifact page for Back, Reload, Library, Open in Browser, Zoom and Close.

## Artifacts beside Copilot

Ask Copilot for something to look at and keep: `/open-artifacts slides about our Q3 plan`, a doc, a design, a
whiteboard, a dashboard. As Copilot writes it, the page opens in a pane beside that Copilot (in the same tab), and
updates live. The keyboard stays in your terminal until you click the page.

- Comment on the page or press **Ask Copilot**: if Copilot is busy, it reads the comment when its turn ends; if it
  is idle, Orchard puts a short note at its prompt for you to send with Enter.
- Export (PDF, PPTX, PNG…) saves to Downloads.
- ⌥⌘P shows or hides the newest artifact of the focused Copilot; ⌥⌘A opens the library of all of them.
- The pages come from Open Artifacts running on this Mac (127.0.0.1). They cannot reach the internet.

## Connect sessions

⌥⌘L in a Copilot pane. Pick another Copilot pane (or a new one beside it), then what it gets:

- **A handoff:** its last reply, plus the project's memory only when the other session works in another folder
  (otherwise Copilot already loads that memory, and sending it again would only cost tokens).
- **The whole conversation:** read from Copilot's own transcript on this Mac, newest kept when very long.

Send it once, or **stay connected**: each time the session finishes a turn, its reply goes to the other one,
optionally both ways, and it stops after 5 replies (Settings). The sheet shows the token cost before you send. A
pill on each pane shows the link; ✕ ends it.

## Memory (ck)

⌥⌘M opens the memory drawer for the focused pane's folder: what Copilot gets when it starts there (with its token
cost), rules ck proposes for your yes or no, and search across your notes. ⇧⌘M saves selected text as a decision,
note, plan or person. ⌘K searches memory too once you type three letters.

## Tabs tell you what Copilot is doing

Blue pulse: working. Green: finished while you were elsewhere (with a Mac notification). Amber: needs you. ⇄: a
connected session.

## What else it does

- **Sending between panes.** Text you send lands at the other prompt and waits for you to press Enter. Nothing runs
  on its own.
- **Needs you.** When a program rings the bell or asks for a notification (OSC 9 / 777) in a pane you are not
  looking at, its tab gets an amber mark and the Mac shows a notification. ⇧⌘U takes you there.
- **Comes back as you left it.** Tabs, splits and folders are restored when Orchard opens. Panes that were running
  Copilot run `copilot --continue` (turn this off in Settings). Other programs are not restarted.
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

On Linux in a virtual display (the build machine has no Mac):

- 34 unit tests: paste escaping, clipboard reading, split layout, arrow navigation, the network guards (window,
  artifact pages, Open Artifacts), terminals, memory, the pane hook, Copilot transcripts, the Open Artifacts bridge.
- `test/e2e/run.sh`: the packaged app with the real terminal driver (splits, focus, send, zoom, tabs, find, exit
  codes, shortcuts, closing).
- `test/e2e/features.sh`: the packaged app with real Open Artifacts and ck in a throwaway home: a Copilot session
  reported by the hook, an artifact made by that session opening beside it and rendering, tab states, connect
  (handoff, stay connected, a reply forwarded, disconnect), ⌘K (artifacts, memory, empty), the memory drawer
  (context, search, a note), show/hide artifacts, all under strace: every connection went to 127.0.0.1.

**Not yet tested on a Mac, or with a signed-in Copilot.** The Copilot sessions in the test are stand-ins that run
the same hook. Clipboard paste could not be exercised in the virtual display, so files-and-pictures paste is covered
by unit tests only. Please try first: ⌘V with a Finder copy and a screenshot, then `/open-artifacts slides …` in
Copilot.
