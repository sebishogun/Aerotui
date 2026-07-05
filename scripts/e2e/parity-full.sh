#!/usr/bin/env bash
# Comprehensive live verification of the full XFOIL-parity plot set on the
# Airfoils tab: boot the TUI, generate a NeuralFoil polar, fetch Cp, then cycle
# the centre preview (".") through EVERY view — airfoil, geometry (t/c+camber),
# the five polars (CL-a, drag, CM-a, L/D, Xtr-a), Cp curve and CpV pressure
# vectors — screenshotting each so positioning can be eyeballed. Each shot is
# self-labelled by the in-TUI tab strip. Hijacks Hyprland workspace 4 briefly.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=5; CLASS="aerotui-parityfull"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/parity-full"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/parityfull-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
enter(){ "${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }
send "n"; sleep 1            # NeuralFoil engine (fast polar, no XFOIL X11 windows)
send "p"; sleep 10          # generate full polar sweep (jumps to Analysis tab)
send "1"; sleep 1            # back to Airfoils tab (cyclable preview lives here)
send "l"; sleep 1           # focus main panel (cycle requires it)
send "c"; sleep 3           # fetch Cp distribution (adds Cp + CpV views)
shoot "00-airfoil"
send "."; sleep 1.4; shoot "01"
send "."; sleep 1.4; shoot "02"
send "."; sleep 1.4; shoot "03"
send "."; sleep 1.4; shoot "04"
send "."; sleep 1.4; shoot "05"
send "."; sleep 1.4; shoot "06"
send "."; sleep 1.4; shoot "07"
send "."; sleep 1.4; shoot "08"
send "."; sleep 1.4; shoot "09"
echo "=== stderr tail ==="; tail -5 /tmp/parityfull-stderr.log 2>/dev/null
