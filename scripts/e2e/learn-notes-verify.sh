#!/usr/bin/env bash
# Display-verify the Learn reader's notes feature (n key). Single keypresses + a
# typed string (reliable); Enter via carriage return to save.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=9; CLASS="aerotui-learn"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/learn-notes"; mkdir -p "$OUT"
rm -f "$HOME/.aerotui/learn-notes.json"   # start clean so the marker reflects the new note
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/learn-notes-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
enter(){ "${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }

send "L"; sleep 2; shoot "01-open"                         # reader opens
send "j"; sleep 0.4; send "j"; sleep 1; shoot "02-section" # move to a section
send "n"; sleep 1; shoot "03-editor-empty"                 # note editor opens
send "Betz limit 16/27 - the key result"; sleep 1; shoot "04-editor-typed"  # draft shows
enter; sleep 1.2; shoot "05-saved"                         # pinned note box + nav marker
send "j"; sleep 1; shoot "06-marker-persists"              # marker stays on the noted section
send "k"; sleep 0.6; send "n"; sleep 0.8; shoot "07-reedit-prefilled"        # reopen prefilled
echo "=== notes file ==="; cat "$HOME/.aerotui/learn-notes.json" 2>/dev/null
echo "=== stderr tail ==="; tail -6 /tmp/learn-notes-stderr.log 2>/dev/null
echo "done"
