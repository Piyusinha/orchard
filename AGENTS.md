# AGENTS.md

Instructions for coding agents (GitHub Copilot CLI and others) working in this repository.

Orchard is a Mac terminal (Electron) for running many Copilot CLI sessions side by side, with
artifact pages, connected sessions and ck memory. See README.md for features and SECURITY.md for
the network rules.

## Installing Orchard on this Mac

When the person asks you to install or set up Orchard, follow these steps in order. Stop and
report if a step fails; do not work around a failure by changing files in this repository.

Rules for the whole install:

- Never use `sudo`. Everything installs into the person's home folder.
- Do not use `--system` unless the person asks for /Applications.
- Do not edit `package.json`, `package-lock.json` or anything under `scripts/` to make a step pass.
- Show the person the output of each check, briefly.

### 1. Check the Mac

```sh
./install.sh --check
```

It needs macOS 12+, Xcode Command Line Tools, Node.js 22.18+, npm, git, python3 and 1.5 GB free.
For each line marked `missing`, tell the person the `fix:` command it prints and wait for them
to run it. `xcode-select --install` opens a dialog only the person can click, and installing
Node may need their Homebrew. Lines marked `optional` (Copilot CLI, ck) do not block the build.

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
folder than `~/ai-memory` (pass `--vault <folder>`).

### 3. Build, test and install Orchard

From the root of this repository:

```sh
./install.sh
```

It runs seven steps: `npm ci`, a rebuild of node-pty for Electron, the build, `npm test`, the
security scan (`npm run scan`), packaging Orchard.app, and `scripts/setup.mjs`, which sets up
Open Artifacts, the pane hook and Copilot's `open-artifacts` MCP server and skill. It takes a
few minutes. Run it with a long timeout (10 minutes).

Expected output that is not a problem (do not stop or try to fix these):

- `npm warn allow-scripts ... esbuild ... node-pty ... not yet covered by allowScripts`: step 2
  rebuilds node-pty itself, and the security scan checks both packages.
- `WARNING: Could not find icon ".../assets/Orchard" with extension ".icon"`: the app uses the
  `.icns` icon instead.

Known problems:

- **"Orchard is open. Quit it (⌘Q)"**: ask the person to quit Orchard, then run it again.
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
4. Try first: ⌘V with copied text, a file copied in Finder and a screenshot, then in a Copilot
   pane `/open-artifacts slides about anything`. Paste can only be checked by a person pressing
   ⌘V: macOS may block clipboard reads that a script makes, so do not test paste by script.
   If macOS asks whether Orchard may paste from other apps, the person should allow it.
5. The first time Copilot runs `ck`, choose "Yes, and don't ask again".

### Update and remove

- Update: `git pull && ./install.sh`
- Remove: `./install.sh --uninstall` (add `--purge` to also delete settings). Remove ck with
  `~/.copilot/ck/bin/ck uninstall`; notes in the vault are kept.

## Working on the code

```sh
npm ci && npx electron-rebuild -f -w node-pty
npm start        # build and run
npm test         # unit tests (node --test)
npm run scan     # security scan; must pass
```

- Orchard's own code must not reach the internet. No `fetch`, sockets, or outside URLs in
  `src/` (the scan fails on them). The window CSP stays `default-src 'none'; connect-src 'none'`.
- IPC handlers in `src/main/main.js` go through `handle()` / `on()`, which accept calls only
  from Orchard's own page. New renderer features go through `src/preload/preload.js`.
- Artifact pages (`src/main/oaview.js`) stay sandboxed with no preload.
- The pane hook (`src/hooks/orchard-hook.sh`) must never write prompt text.
- Add or update tests in `test/` for anything in `src/main/` or `src/shared/`.
