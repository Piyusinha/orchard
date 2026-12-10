# Orchard

A Mac terminal for running many Copilot CLI sessions side by side. Tabs, split panes, paste that works like
Terminal, sending text between panes, and saving to your ck memory. Every session bears fruit.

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

Update: `git pull && ./install.sh`. Remove: `./install.sh --uninstall` (add `--purge` to delete settings).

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
| Settings / all shortcuts | ⌘, / ⌘/ |

Right-click a pane for Copy, Paste, Send Selection to, Save to Memory, Split, Zoom, Clear and Close.

## What else it does

- **Sending between panes.** Text you send lands at the other prompt and waits for you to press Enter. Nothing runs
  on its own.
- **Needs you.** When a program rings the bell or asks for a notification (OSC 9 / 777) in a pane you are not
  looking at, its tab gets an amber mark and the Mac shows a notification. ⇧⌘U takes you there.
- **Comes back as you left it.** Tabs, splits and folders are restored when Orchard opens. Panes that were running
  Copilot run `copilot --continue` (turn this off in Settings). Other programs are not restarted.
- **Finished programs** show their exit code; the tab gets a red mark when it was not 0. ⌘R starts a new shell.
- **Dark and light** themes (View › Theme).

## Not in this version yet

The design has these; they come next: the artifact preview pane (Open Artifact), the ⌘K palette, the memory
drawer, and connecting a whole Copilot session to another one.

## Security

Orchard itself never connects to the internet. See [SECURITY.md](SECURITY.md) for how that is enforced and
checked. Run `npm run scan` any time.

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
| `src/main/memory.js` | Save to memory through `ck add` |
| `src/renderer/app.js` | tabs, split panes (xterm.js), find, send, sheets |
| `src/shared/layout.js` | the split-pane tree |

## Tested

On Linux in a virtual display (the build machine has no Mac): unit tests for paste escaping, clipboard reading,
split layout, arrow navigation, the network guard, terminals and Save to memory; a scripted UI test of the packaged
app with the real terminal driver (splits, arrow focus, send to pane, zoom, tabs, find, exit codes, shortcuts
sheet, closing panes); the same test under strace showing no internet connections.

**Not yet tested on a Mac.** Clipboard paste could not be exercised in the virtual display (its clipboard does not
work there), so files-and-pictures paste is covered by unit tests only. Please try ⌘V with a Finder copy and with a
screenshot first.
