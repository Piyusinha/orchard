#!/bin/bash
# Orchard live test on a Mac, with a signed-in Copilot and the real Open Artifacts:
# every feature driven in the built app, recorded to a video, with named screenshots.
#
#   test/e2e/live-mac.sh [path/to/Orchard.app]
#
# It uses a throwaway Orchard profile and a throwaway ck vault, and pauses your own ck hooks
# while it runs (so the test sessions leave no notes in your vault); they are resumed after.
# Copilot really runs: about six short prompts. The project folder is ~/.orchard/live-test.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"
APP="${1:-$ROOT/out/test/Orchard-darwin-$(uname -m | sed 's/x86_64/x64/')/Orchard.app}"
# Test hooks work only in a test build: make one when it is missing.
[ -d "$APP" ] || ORCHARD_TEST_BUILD=1 node scripts/package.mjs >/dev/null
OUT="${ORCHARD_LIVE_OUT:-$ROOT/out/live-test/$(date +%Y%m%d-%H%M%S)}"
LIVE="$HOME/.orchard/live-test"
EMPTY="$OUT/empty-folder"
mkdir -p "$OUT/profile" "$LIVE" "$EMPTY"
echo '{"width":1440,"height":900,"x":60,"y":40}' > "$OUT/profile/window.json"

# Memory: Orchard talks to a ck with its own vault.
CKH="$OUT/ck-home"
mkdir -p "$CKH/ck"
printf '{"vault": "%s"}\n' "$OUT/vault" > "$CKH/ck/config.json"
printf '#!/bin/sh\nCOPILOT_HOME=%q CK_NOLOG=1 exec python3 -I %q "$@"\n' "$CKH" "$HOME/.copilot/ck/ck.py" > "$OUT/ck-test"
chmod +x "$OUT/ck-test"
CK="$HOME/.copilot/ck/bin/ck"
PAUSED_BY_US=0
if [ -x "$CK" ] && [ ! -e "$HOME/.copilot/ck/paused" ]; then "$CK" pause >/dev/null && PAUSED_BY_US=1; fi
trap 'if [ "$PAUSED_BY_US" = 1 ]; then "$CK" resume >/dev/null; fi' EXIT

sed -e "s#window.LIVE_DIR#'$LIVE'#; s#window.LIVE_EMPTY#'$EMPTY'#" test/e2e/live-script.js > "$OUT/script.js"
echo "Running Orchard live (a few minutes). Output: $OUT"
START=$(date +%s)
env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID \
  ORCHARD_CK="$OUT/ck-test" ORCHARD_TEST_SCRIPT="$OUT/script.js" ORCHARD_TEST_RESULT="$OUT/result.json" \
  ORCHARD_TEST_RECORD="$OUT" ORCHARD_TEST_DELAY=3000 \
  timeout 1200 "$APP/Contents/MacOS/Orchard" --user-data-dir="$OUT/profile" > "$OUT/log.txt" 2>&1 || true
SECS=$(( $(date +%s) - START ))

# Video: the frames at their real pace, then a 2x version that is quicker to watch.
N=$(ls "$OUT/frames" 2>/dev/null | wc -l | tr -d ' ')
if [ "$N" -gt 0 ] && command -v ffmpeg >/dev/null; then
  RATE=$(python3 -c "print(round(max(1, $N / max(1, $SECS)), 2))")
  ffmpeg -loglevel error -y -framerate "$RATE" -pattern_type glob -i "$OUT/frames/*.png" \
    -vf "scale=1440:-2:flags=lanczos,format=yuv420p" -c:v libx264 -crf 22 -r 30 "$OUT/orchard-live.mp4"
  ffmpeg -loglevel error -y -i "$OUT/orchard-live.mp4" -vf "setpts=0.5*PTS" -an "$OUT/orchard-live-2x.mp4"
  rm -rf "$OUT/frames"
fi
echo "Video: $OUT/orchard-live.mp4 (and -2x)"
python3 -I -c '
import json, sys
r = json.load(open(sys.argv[1])); x = r.get("result") or {}
for k, v in x.items(): print(("FAIL " if ((v is False and not k.endswith("Before")) or k.endswith("Error")) else "ok   ") + k + " = " + json.dumps(v)[:160])
print("blocked requests:", r.get("blocked") or "none")' "$OUT/result.json"
