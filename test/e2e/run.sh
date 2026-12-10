#!/bin/bash
# Scripted UI test of Orchard in a virtual display (Linux). Usage: test/e2e/run.sh [path-to-built-app]
set -euo pipefail
cd "$(dirname "$0")/../.."
APP="${1:-node_modules/electron/dist/electron .}"
OUT="$(mktemp -d)"
SHELL=/bin/bash ORCHARD_TEST_SCRIPT="$PWD/test/e2e/ui-script.js" ORCHARD_TEST_SCREENSHOT="$OUT/shot.png" ORCHARD_TEST_RESULT="$OUT/result.json" ORCHARD_TEST_DELAY=2500 \
  timeout 120 xvfb-run -a -s "-screen 0 1440x900x24" $APP --no-sandbox --user-data-dir="$OUT/profile" >"$OUT/log.txt" 2>&1 || true
node -e '
const r = require(process.argv[1]); const x = r.result || {};
const want = { firstPane: true, panesInTab: 3, focusIsNewest: true, leftIsFirst: true, hasSelection: true, sentShows: true, zoomed: true, unzoomed: true, tabs: 2, activeTab: 0, findOpen: true, exitShown: true, tabError: true, shortcutsSheet: true, afterClose: 2, fetchBlocked: true };
let bad = 0; for (const [k, v] of Object.entries(want)) { const ok = x[k] === v; if (!ok) bad++; console.log((ok ? "ok   " : "FAIL ") + k + " = " + JSON.stringify(x[k])); }
if (!/of/.test(x.findCount || "")) { bad++; console.log("FAIL findCount = " + x.findCount); } else console.log("ok   findCount = " + x.findCount);
if ((r.blocked || []).length) { bad++; console.log("FAIL blocked requests: " + r.blocked.join(", ")); } else console.log("ok   no outside requests");
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);' "$OUT/result.json"
echo "screenshot: $OUT/shot.png"
