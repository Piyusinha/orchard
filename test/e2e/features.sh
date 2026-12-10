#!/bin/bash
# Orchard's Copilot features end to end, in a virtual display, with a throwaway home folder:
# Open Artifacts set up by scripts/setup.mjs, ck installed, the network watched with strace.
# Usage: test/e2e/features.sh [path-to-built-app]   (Linux test machine)
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"
APP="${1:-$ROOT/node_modules/electron/dist/electron $ROOT}"
OUT="$(mktemp -d)"
H="$OUT/home"
mkdir -p "$H/proj"
ORCHARD_SETUP_HOME="$H" COPILOT_HOME="$H/.copilot" node scripts/setup.mjs --no-copilot > "$OUT/setup.txt" 2>&1
if [ -f "${CK_KIT:-/home/claude/copilot-memory-kit}/ck.py" ]; then
  HOME="$H" python3 "${CK_KIT:-/home/claude/copilot-memory-kit}/ck.py" install --vault "$H/vault" --yes > /dev/null 2>&1
  (cd "$H/proj" && HOME="$H" "$H/.copilot/ck/bin/ck" add --type decision --title "Use Kotlin Flow for the player state" --obs "note: decided in the design review" > /dev/null)
fi
sed "s#window.E2E_HOME#'$H'#" test/e2e/features-script.js > "$OUT/script.js"
env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID HOME="$H" SHELL=/bin/bash \
  ORCHARD_TEST_SCRIPT="$OUT/script.js" ORCHARD_TEST_RESULT="$OUT/result.json" ORCHARD_TEST_XSHOT="$OUT/screen.png" ORCHARD_TEST_DELAY=3000 \
  timeout 300 xvfb-run -a -s "-screen 0 1600x1000x24" strace -f -qq -e trace=connect -o "$OUT/strace.txt" $APP --no-sandbox --user-data-dir="$OUT/profile" >"$OUT/log.txt" 2>&1 || true
HOME="$H" "$H/.orchard/bin/open-artifacts" daemon stop >/dev/null 2>&1 || true
node -e '
const fs = require("fs");
const r = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); const x = r.result || {};
const want = { oaReady: true, sessionMapped: true, working: true, workingDot: true, previewOpened: true, previewReady: true, previewTitle: "E2E Plan", previewKind: "Page", previewInSameTab: true, focusStayedOnTerminal: true, artifactListed: true, doneDot: true, secondMapped: true, transcriptReply: "Use Kotlin Flow for player state. CONNECT-OK", conversationTurns: 2, connectSheet: true, handoffArrived: true, linked: true, linkPill: true, secondIdle: true, replyForwarded: true, linkCount: 1, disconnected: true, paletteArtifact: true, paletteMemory: true, paletteEmpty: true, paletteClosed: true, drawerOpen: true, drawerContext: true, drawerSearch: true, drawerNote: true, toggledOff: true, toggledOnShowsSessionArtifact: true, netOk: true };
let bad = 0;
if (x.error) { bad++; console.log("FAIL error: " + x.error); }
for (const [k, v] of Object.entries(want)) { const ok = JSON.stringify(x[k]) === JSON.stringify(v); if (!ok) bad++; console.log((ok ? "ok   " : "FAIL ") + k + " = " + JSON.stringify(x[k])); }
console.log("info connectTokens = " + x.connectTokens + ", layout = " + x.layoutKinds);
if ((r.blocked || []).length) { bad++; console.log("FAIL blocked requests: " + r.blocked.join(", ")); } else console.log("ok   no request left this Mac (Orchard and artifact pages)");
// Every network connection made by Orchard, Open Artifacts and the shells, from strace.
const lines = fs.readFileSync(process.argv[2], "utf8").split("\n").filter((l) => /sin6?_family=AF_INET6?/.test(l));
const outside = lines.filter((l) => !/inet_addr\("127\.|inet_pton\(AF_INET6, "::1"|inet_pton\(AF_INET6, "::ffff:127\./.test(l));
console.log((outside.length ? "FAIL " : "ok   ") + `network connections: ${lines.length}, all to 127.0.0.1 or ::1` + (outside.length ? "\n" + outside.slice(0, 10).join("\n") : ""));
if (outside.length) bad++;
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);' "$OUT/result.json" "$OUT/strace.txt"
echo "screen: $OUT/screen.png   log: $OUT/log.txt"
