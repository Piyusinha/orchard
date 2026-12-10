#!/bin/sh
# Orchard pane hook for Copilot CLI. Inside Orchard it notes which Copilot session runs in which
# pane, and when Copilot starts or finishes a turn, so Orchard can mark the tab and connect
# sessions. Outside Orchard it does nothing. It never prints anything and never uses the network.
# Only three things are written: the session id, its transcript path and its folder. Copilot's
# hook input holds more (sessionStart carries the prompt Copilot was started with): that is never
# written. For a prompt, only the time is written.
if [ -z "$ORCHARD_PANE_ID" ] || [ -z "$ORCHARD_EVENTS_DIR" ] || [ ! -d "$ORCHARD_EVENTS_DIR" ]; then
  cat >/dev/null
  exit 0
fi
case "$ORCHARD_PANE_ID" in *[!A-Za-z0-9_-]*) cat >/dev/null; exit 0 ;; esac

# The first string value of a key in the hook's JSON input ("" when absent).
field() {
  printf '%s' "$input" | tr -d '\n\r\t' | grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" | head -1 | sed 's/^[^:]*:[[:space:]]*"//; s/"$//'
}

ev="$1"
case "$ev" in
  sessionStart|agentStop)
    input=$(head -c 1048576)
    sid=$(field sessionId)
    case "$sid" in *[!A-Za-z0-9_-]*) sid='' ;; esac
    tp=$(field transcriptPath)
    cwd=$(field cwd)
    payload="{\"sessionId\":\"$sid\",\"transcriptPath\":\"$tp\",\"cwd\":\"$cwd\"}"
    ;;
  userPromptSubmitted) cat >/dev/null; payload='{}' ;;
  *) cat >/dev/null; exit 0 ;;
esac
printf '%s\t%s\t%s\n' "$(date +%s)" "$ev" "$payload" >> "$ORCHARD_EVENTS_DIR/$ORCHARD_PANE_ID.log"
exit 0
