#!/usr/bin/env bash
# Diagnostic: does the CFD field actually paint in the live TUI? Boot, go to CFD,
# load the existing case (:foam — fast, no solve), show the volume field, shoot.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=9; CLASS="aerotui-cfddiag"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/smoke"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
CASE="$HOME/.local/share/aerotui/openfoam/run"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/cfddiag-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.5; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }
send "8"; sleep 1                                   # CFD tab
"${RC[@]}" send-text -- ":foam $CASE" >/dev/null 2>&1; sleep 0.3
"${RC[@]}" send-text -- $'\r' >/dev/null 2>&1       # run the :foam command (Enter)
echo "loading case + extracting field (6s)..."; sleep 6
shoot "20-cfd-loaded-volume"                        # volume field after load
send "f"; sleep 3; shoot "21-cfd-cycle"             # cycle the view
echo "=== stderr tail ==="; tail -8 /tmp/cfddiag-stderr.log 2>/dev/null
