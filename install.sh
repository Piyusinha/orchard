#!/bin/bash
# Orchard installer: checks what your Mac needs, builds Orchard.app here, and puts it in
# ~/Applications. Nothing is installed system-wide and no password is asked for.
#
#   ./install.sh            check, build, test, scan, install
#   ./install.sh --check    only report what is missing
#   ./install.sh --system   install to /Applications instead of ~/Applications
#   ./install.sh --uninstall [--purge]   remove Orchard.app (--purge also removes settings)
set -euo pipefail
cd "$(dirname "$0")"

MIN_NODE="22.18.0"
MIN_MACOS="12.0"
DEST="$HOME/Applications"
MODE="install"
PURGE=0
for a in "$@"; do
  case "$a" in
    --check) MODE="check" ;;
    --system) DEST="/Applications" ;;
    --uninstall) MODE="uninstall" ;;
    --purge) PURGE=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "Unknown option: $a"; exit 2 ;;
  esac
done

if [ -t 1 ]; then G=$'\e[32m'; R=$'\e[31m'; Y=$'\e[33m'; B=$'\e[1m'; N=$'\e[0m'; else G=; R=; Y=; B=; N=; fi
missing=0
optional=0
ok()   { printf "  ${G}ok${N}       %s\n" "$1"; }
miss() { printf "  ${R}missing${N}  %s\n           fix: %s\n" "$1" "$2"; missing=$((missing+1)); }
opt()  { printf "  ${Y}optional${N} %s\n           %s\n" "$1" "$2"; optional=$((optional+1)); }
ver_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" = "$2" ]; }

if [ "$MODE" = "uninstall" ]; then
  for d in "$HOME/Applications" "/Applications"; do
    if [ -d "$d/Orchard.app" ]; then rm -rf "$d/Orchard.app" && echo "Removed $d/Orchard.app"; fi
  done
  [ -f "$(dirname "$0")/scripts/setup.mjs" ] && command -v node >/dev/null 2>&1 && node "$(dirname "$0")/scripts/setup.mjs" --uninstall || true
  if [ "$PURGE" = 1 ]; then
    rm -rf "$HOME/Library/Application Support/Orchard" "$HOME/Library/Caches/Orchard"
    echo "Removed Orchard's settings, saved tabs and pasted pictures."
  else
    echo "Settings and saved tabs are kept in ~/Library/Application Support/Orchard (add --purge to remove them)."
  fi
  exit 0
fi

echo "${B}Orchard: checking this Mac${N}"

OS="$(uname -s)"
if [ "$OS" = "Darwin" ]; then
  mv="$(sw_vers -productVersion)"
  if ver_ge "$mv" "$MIN_MACOS"; then ok "macOS $mv"; else miss "macOS $mv is too old (needs $MIN_MACOS or newer)" "update macOS in System Settings > General > Software Update"; fi
  if xcode-select -p >/dev/null 2>&1 && [ -x "$(xcode-select -p)/usr/bin/clang" -o -x /usr/bin/clang ]; then
    ok "Xcode Command Line Tools ($(xcode-select -p))"
  else
    miss "Xcode Command Line Tools (needed to build the terminal driver)" "xcode-select --install"
  fi
elif [ "${ORCHARD_ALLOW_LINUX:-0}" = 1 ]; then
  ok "Linux (test build)"
  command -v g++ >/dev/null && command -v make >/dev/null && ok "C++ compiler and make" || miss "C++ compiler and make" "sudo apt install build-essential"
else
  echo "  Orchard builds on macOS only."; exit 1
fi

arch="$(uname -m)"; ok "processor: $arch"

if command -v node >/dev/null 2>&1; then
  nv="$(node -v | sed 's/^v//')"
  if ver_ge "$nv" "$MIN_NODE"; then ok "Node.js $nv"; else miss "Node.js $nv is too old (needs $MIN_NODE or newer)" "brew upgrade node   (or: brew install node@22)"; fi
else
  miss "Node.js (needs $MIN_NODE or newer)" "brew install node   (no Homebrew? see https://brew.sh)"
fi
command -v npm >/dev/null 2>&1 && ok "npm $(npm -v)" || miss "npm" "comes with Node.js: brew install node"
command -v git >/dev/null 2>&1 && ok "git $(git --version | awk '{print $3}')" || miss "git" "xcode-select --install"
if command -v python3 >/dev/null 2>&1; then ok "python3 $(python3 -c 'import sys;print("%d.%d"%sys.version_info[:2])')"; else miss "python3 (used to build the terminal driver)" "xcode-select --install"; fi

free_kb="$(df -Pk . | awk 'NR==2{print $4}')"
if [ "${free_kb:-0}" -gt 1500000 ]; then ok "disk space ($((free_kb/1024/1024)) GB free)"; else miss "disk space: less than 1.5 GB free here" "free some space, the build needs about 1 GB"; fi

echo
echo "${B}What Orchard works with (not needed to build)${N}"
if command -v copilot >/dev/null 2>&1; then
  ok "GitHub Copilot CLI $(copilot --version 2>/dev/null | head -1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' || echo '')"
else
  opt "GitHub Copilot CLI not found" "install: npm install -g @github/copilot"
fi
if [ -x "$HOME/.copilot/ck/bin/ck" ]; then
  ok "memory kit ck $("$HOME/.copilot/ck/bin/ck" version 2>/dev/null || true) (Save to memory ⇧⌘M works)"
else
  opt "memory kit (ck) not found: Save to memory is off" "install copilot-memory-kit: unzip it and run ./install.sh"
fi

echo
if [ "$missing" -gt 0 ]; then
  echo "${R}${missing} thing(s) missing.${N} Install them with the fix commands above, then run ./install.sh again."
  exit 1
fi
echo "${G}Everything needed is here.${N}"
[ "$MODE" = "check" ] && exit 0

step() { echo; echo "${B}$1${N}"; }

step "1/7  Installing packages (downloads from npm and the Electron release on GitHub)"
npm ci --no-audit --no-fund

step "2/7  Building the terminal driver for Orchard's Electron"
npx --no-install electron-rebuild -f -w node-pty

step "3/7  Building the window code"
npm run build

step "4/7  Running the tests"
npm test

step "5/7  Security scan"
npm run scan

step "6/7  Making Orchard.app"
app_path="$(node scripts/package.mjs | tail -1)"

step "7/7  Setting up artifact pages, memory and the Copilot hooks (in your home folder only)"
node scripts/setup.mjs
if [ "$OS" != "Darwin" ]; then echo "Built: $app_path (Linux test build, not installed)"; exit 0; fi
mkdir -p "$DEST"
if [ -d "$DEST/Orchard.app" ]; then
  if pgrep -f "$DEST/Orchard.app/Contents/MacOS/Orchard" >/dev/null 2>&1; then
    echo "  Orchard is open. Quit it (⌘Q), then run ./install.sh again."; exit 1
  fi
  rm -rf "$DEST/Orchard.app"
fi
ditto "$app_path" "$DEST/Orchard.app"
xattr -dr com.apple.quarantine "$DEST/Orchard.app" 2>/dev/null || true
echo
echo "${G}Installed $DEST/Orchard.app${N}"
echo "Your settings and saved tabs live in ~/Library/Application Support/Orchard."
echo "Open it now with:  open \"$DEST/Orchard.app\""
