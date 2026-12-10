# AGENTS.md

Instructions for coding agents (GitHub Copilot CLI and others) working in this repository.

Orchard is a Mac terminal (Electron) for running many Copilot CLI sessions side by side, with
artifact pages, connected sessions and ck memory. See README.md for features and SECURITY.md for
the network rules.

## Installing Orchard on this Mac

When the person asks you to install, update or set up Orchard, follow these steps in order. Stop
and report if a step fails; do not work around a failure by changing files in this repository.

Rules for the whole install:

- Never use `sudo`. Everything installs into the person's home folder.
- Do not use `--system` unless the person asks for /Applications.
- Do not edit `package.json`, `package-lock.json` or anything under `scripts/` to make a step pass.
- Do not run the tests in `test/e2e/` (`live-mac.sh`, `states-mac.sh`, `run.sh`, `features.sh`)
  unless the person asks: they run real Copilot prompts, pause ck and open windows.
- Do not change Open Artifacts settings or Orchard's security settings on the person's behalf.
- Show the person the output of each check, briefly.

### 1. Check the Mac

```sh
./install.sh --check
```

It needs macOS 12+, Xcode Command Line Tools, Node.js 22.18+ (an LTS version: 22, 24 or 26),
npm, git, python3 and 1.5 GB free. For each line marked `missing`, tell the person the `fix:`
command it prints and wait for them to run it. `xcode-select --install` opens a dialog only the
person can click, and installing Node may need their Homebrew. Lines marked `optional` (Copilot
CLI, ck) do not block the build.

If Orchard is open (`pgrep -xf "$HOME/Applications/Orchard.app/Contents/MacOS/Orchard"` prints a
number), ask the person to quit it (⌘Q) before step 3. Do not quit it for them: programs running
in its panes would stop.

### 2. Memory kit (ck), if it is not installed yet

Skip this step when `./install.sh --check` shows `ok  memory kit ck`.

The kit is not in this repository. The person has it as `copilot-memory-kit.zip`, usually in
`~/Downloads`. If you cannot find it, ask where it is; do not download it from anywhere.

```sh
mkdir -p ~/.orchard-tmp && cd ~/.orchard-tmp
unzip -o ~/Downloads/copilot-memory-kit.zip
cd copilot-memory-kit
python3 ck.py install --dry-run --yes    # show the person this list of files first
python3 ck.py install --yes              # vault ~/ai-memory, capture every 5 replies
~/.copilot/ck/bin/ck doctor              # must end with "All good."
cd - && rm -rf ~/.orchard-tmp
```

If the dry run lists any line starting with `SKIP`, tell the person: a skill folder with that
name already exists and ck leaves it alone. Ask before going on if they want a different vault
folder than `~/ai-memory` (pass `--vault <folder>`). On a company laptop the vault must not be in
a cloud-synced folder (iCloud Drive, Dropbox, OneDrive).

### 3. Build, test and install Orchard

From the root of this repository:

```sh
./install.sh
```

It builds Orchard on this Mac, in seven steps: `npm ci` (downloads the npm packages and Electron
from GitHub), a rebuild of node-pty for Electron, the build, `npm test`, the security scan
(`npm run scan`), packaging Orchard.app, and `scripts/setup.mjs`, which sets up Open Artifacts,
the pane hook and Copilot's `open-artifacts` MCP server and skill. It takes a few minutes. Run it
with a long timeout (10 minutes).

What a good run shows:

- `npm test`: every test passes (`ℹ fail 0`).
- `npm run scan`: ends with `PASSED`.
- The last lines: `Installed ~/Applications/Orchard.app`.

Expected output that is not a problem (do not stop or try to fix these):

- `npm warn allow-scripts ... esbuild ... node-pty ... not yet covered by allowScripts`: step 2
  rebuilds node-pty itself, and the security scan checks both packages.
- `WARNING: Could not find icon ".../assets/Orchard" with extension ".icon"`: the app uses the
  `.icns` icon instead.

Known problems:

- **"Orchard is open. Quit it (⌘Q)"**: ask the person to quit Orchard, then run it again.
- **Making Orchard.app fails with `HTTPError: Response code 504` (or 502) for
  `.../electron/releases/download/.../SHASUMS256.txt`**: a passing GitHub hiccup while checking
  Electron's checksum. Wait a minute and run `./install.sh` again.
- **npm or the Electron download fails** (company proxy or registry): tell the person the exact
  error. They may need their company's npm registry or proxy settings. Do not switch registries
  yourself.
- **The security scan fails**: report the `FAIL` lines. Do not change the scan to pass.
- **Step 7 prints `not done (...)` and "run it yourself in Terminal"**: this is expected inside
  an agent. Open Artifacts allows these two settings only from the person's own terminal.
  Give the person both commands to run in Terminal themselves:

  ```sh
  ~/.orchard/bin/open-artifacts config set share.enabled false
  ~/.orchard/bin/open-artifacts runtime policy bundled
  ```

### 4. Tell the person what is left

When `./install.sh` prints `Installed ~/Applications/Orchard.app`, tell the person:

1. Run the two Open Artifacts commands above in Terminal, if step 7 said "not done".
2. Quit every running Copilot session and start new ones: hooks load when a session starts.
3. Open Orchard: `open ~/Applications/Orchard.app`. If macOS blocks it (company device
   management), right-click Orchard.app in Finder and choose Open, or ask IT.
4. Try ⌘V with copied text, a file copied in Finder and a screenshot, and drag a file onto a
   pane; then in a Copilot pane `/open-artifacts slides about anything`. Paste can only be
   checked by a person pressing ⌘V, so do not test paste by script.
5. The first time Copilot runs `ck`, choose "Yes, and don't ask again".

### 5. The person's own Copilot command (alias)

Ask the person whether they start Copilot with their own alias or command (for example an alias in
`~/.zshrc` that runs Copilot with a `--model` and with all tools allowed). If they do, ask for its
name; do not guess it, and do not read or change their shell files. Then tell them to set it once in
Orchard: Settings (⚙) › Copilot › "Command that starts Copilot", and type the alias name there.

Orchard then uses it everywhere it starts Copilot:

- ⇧⌘N (a Copilot pane beside the current one, same folder), the ✦ Copilot button, and Start
  Copilot in a folder run `<alias>`.
- Resuming: when Orchard opens, panes that ran Copilot resume with `<alias> --continue` (Settings ›
  "Resume Copilot sessions"). To resume a conversation by hand in any pane, type
  `<alias> --continue` too (or `<alias> --resume` to pick one), so the model and tool settings of the
  alias apply to resumed conversations as well.
- To have every new tab start Copilot, Settings › New tabs › "Run this command when a new tab opens":
  the alias name.

Aliases work because Orchard's panes run the person's login shell, which reads `~/.zshrc`.

On a company laptop, also tell the person:

- Sign in to Copilot with the company GitHub account (Copilot Business or Enterprise), not a
  personal one: everything Copilot sees goes to GitHub under that account.
- Orchard's defaults keep artifacts on this Mac: pages Copilot opens show in Orchard (Settings,
  on), and LAN sharing is off (Settings › "Allow sharing artifacts on my local network"). Leave
  LAN sharing off on company networks.
- A command or alias that allows all tools makes Copilot run tools without asking; instructions
  hidden in a repository could then make it send files out. That is the person's choice: say it
  once, then use their alias as they ask.
- ck sends conversation excerpts to Copilot to write notes, stored in `~/ai-memory`. If the
  company does not allow that: `~/.copilot/ck/bin/ck config extract_enabled false`.

### Update and remove

- Update: ask the person to quit Orchard, then `git pull && ./install.sh`. This also updates the
  pane hook in `~/.orchard/bin`.
- Remove: `./install.sh --uninstall` (add `--purge` to also delete settings). Remove ck with
  `~/.copilot/ck/bin/ck uninstall`; notes in the vault are kept.

## Connected sessions (for agents running inside Orchard)

When Orchard connects your session to another Copilot session, it tells you so in a message that
starts with `[Orchard]`. Then:

- Write the summary it asks for, starting with `SUMMARY:`, at most 12 lines.
- When you need something from the other session that you do not know, put one line in your reply:
  `@ask <your question>`. Orchard sends it there and brings the answer back as `[Answer from …]`.
- A message `[Question from …]` is the other session asking you: answer briefly from what you know.

## Working on the code

```sh
npm ci && npx electron-rebuild -f -w node-pty
npm start        # build and run from source (test hooks work here)
npm test         # unit tests (node --test)
npm run scan     # security scan; must pass
ORCHARD_TEST_BUILD=1 node scripts/package.mjs   # a test build in out/test (for test/e2e/*-mac.sh)
```

- Orchard's own code must not reach the internet. No `fetch`, sockets, or outside URLs in
  `src/` (the scan fails on them). The one exception is the request to Open Artifacts on
  127.0.0.1 in `oaOpenInOrchard` (marked `scan:allow`). The window CSP stays
  `default-src 'none'; connect-src 'none'`.
- IPC handlers in `src/main/main.js` go through `handle()` / `on()`, which accept calls only
  from Orchard's own page. New renderer features go through `src/preload/preload.js`.
- Artifact pages (`src/main/oaview.js`) stay sandboxed with no preload.
- The pane hook (`src/hooks/orchard-hook.sh`) writes only the session id, transcript path and
  folder. It must never write a prompt or any other field of Copilot's hook input.
- Paste uses the standard Paste command (`role: 'paste'`) and the window's paste event
  (`pasteEvent` in `app.js`). Newer macOS refuses a clipboard read from the main process that
  does not come from a real paste, so do not move paste back to `clipboard.read*` in main.
- The installed app keeps test hooks off (only `ORCHARD_TEST_BUILD=1` builds or running from
  source have them) and Electron's RunAsNode, NODE_OPTIONS and inspector fuses off; it refuses
  to start with remote debugging. Do not weaken these; the scan checks them.
- Open Artifacts' servers stay on 127.0.0.1 (`src/oa/oa-guard.mjs`); LAN sharing works only when
  the person allows it in Settings.
- Add or update tests in `test/` for anything in `src/main/`, `src/shared/`, `src/oa/` or
  `src/hooks/`.
