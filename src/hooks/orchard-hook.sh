#!/bin/sh
# Orchard pane hook for Copilot CLI. Inside Orchard it notes which Copilot session runs in which
# pane, and when Copilot starts or finishes a turn, so Orchard can mark the tab and connect
# sessions. Outside Orchard it does nothing. It never prints anything and never uses the network.
# Prompts are not saved: for a prompt only the time is written.
if [ -z "$ORCHARD_PANE_ID" ] || [ -z "$ORCHARD_EVENTS_DIR" ] || [ ! -d "$ORCHARD_EVENTS_DIR" ]; then
  cat >/dev/null
  exit 0
fi
case "$ORCHARD_PANE_ID" in *[!A-Za-z0-9_-]*) cat >/dev/null; exit 0 ;; esac
ev="$1"
case "$ev" in
  sessionStart|agentStop) payload=$(head -c 8192 | tr -d '\n\r\t') ;;
  userPromptSubmitted) cat >/dev/null; payload='{}' ;;
  *) cat >/dev/null; exit 0 ;;
esac
printf '%s\t%s\t%s\n' "$(date +%s)" "$ev" "$payload" >> "$ORCHARD_EVENTS_DIR/$ORCHARD_PANE_ID.log"
exit 0
