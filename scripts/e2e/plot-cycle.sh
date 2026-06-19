#!/usr/bin/env bash
# Visual check of the cyclable plot preview: boot the TUI, generate a NeuralFoil
# polar, then cycle the center preview (".") through airfoil -> CL-alpha -> drag
# -> CM-alpha -> L/D and screenshot each. Hijacks Hyprland workspace 4 briefly.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=4; CLASS="aerotui-plotcycle"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/plot-cycle"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/plotcycle-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }
send "n"; sleep 1            # NeuralFoil engine (fast polar, no XFOIL window)
send "p"; sleep 10          # generate full polar sweep (jumps to Analysis tab)
send "1"; sleep 1            # back to Airfoils tab (where the cyclable preview lives)
send "l"; sleep 1            # focus main panel (cycle requires it)
shoot "00-airfoil"
send "."; sleep 2; shoot "01-cl-alpha"
send "."; sleep 2; shoot "02-drag"
send "."; sleep 2; shoot "03-cm-alpha"
send "."; sleep 2; shoot "04-ld"
send ","; sleep 2; shoot "05-prev-cm"
echo "=== stderr tail ==="; tail -5 /tmp/plotcycle-stderr.log 2>/dev/null
