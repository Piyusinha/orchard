#!/bin/bash
# Screenshots of the artifact pane while Open Artifacts is missing, starting, or failed (macOS).
#   test/e2e/states-mac.sh [path/to/Orchard.app]
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"
APP="${1:-$ROOT/out/test/Orchard-darwin-$(uname -m | sed 's/x86_64/x64/')/Orchard.app}"
# Test hooks work only in a test build: make one when it is missing.
[ -d "$APP" ] || ORCHARD_TEST_BUILD=1 node scripts/package.mjs >/dev/null
OUT="${ORCHARD_STATES_OUT:-$ROOT/out/states/$(date +%Y%m%d-%H%M%S)}"
mkdir -p "$OUT/empty-folder"
printf '#!/bin/sh\nexec sleep 300\n' > "$OUT/oa-starting"
printf '#!/bin/sh\necho "Error: Open Artifacts needs Node.js 22.18 or newer (found 20.11)" >&2\nexit 1\n' > "$OUT/oa-error"
chmod +x "$OUT/oa-starting" "$OUT/oa-error"
cat > "$OUT/script.js" <<EOF
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const O = window.__orchard;
  O.newTab({ cwd: '$OUT/empty-folder', command: '' });
  await wait(1500);
  O.togglePreview();
  await wait(9000);
  const pv = [...O.S.panes.values()].find((q) => q.kind === 'preview');
  window.__orchardShot = 'artifact-' + (pv ? pv.state : 'none');
  await wait(1500);
  return { state: pv && pv.state, text: pv && pv.body.textContent };
})();
EOF
for mode in missing starting error; do
  case $mode in missing) L=/nonexistent/open-artifacts ;; starting) L="$OUT/oa-starting" ;; error) L="$OUT/oa-error" ;; esac
  mkdir -p "$OUT/$mode/profile"
  echo '{"width":1280,"height":800,"x":60,"y":40}' > "$OUT/$mode/profile/window.json"
  env -u CLAUDECODE ORCHARD_OA_LAUNCHER="$L" ORCHARD_TEST_SCRIPT="$OUT/script.js" ORCHARD_TEST_RESULT="$OUT/$mode/result.json" \
    ORCHARD_TEST_RECORD="$OUT/$mode" ORCHARD_TEST_DELAY=2500 \
    timeout 120 "$APP/Contents/MacOS/Orchard" --user-data-dir="$OUT/$mode/profile" > "$OUT/$mode/log.txt" 2>&1 || true
  rm -rf "$OUT/$mode/frames"
  echo "$mode: $(python3 -I -c 'import json,sys; r=json.load(open(sys.argv[1]))["result"]; print(r["state"], "|", (r["text"] or "")[:140])' "$OUT/$mode/result.json")"
done
echo "Screenshots: $OUT/*/artifact-*.png"
