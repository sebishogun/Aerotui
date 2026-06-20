#!/usr/bin/env bash
# Live verification of the two newest parity bits:
#   1. forced transition — ":set xtr 0.3 0.6" then open Settings (ncrit section)
#      to confirm the "Forced trip  top: 0.30  bot: 0.60" label renders.
#   2. CDp drag breakdown — run an XFOIL ":polar" (data only, no X11 windows) so
#      CDp is populated, then cycle the Airfoils-tab preview to the CDp view.
# Hijacks Hyprland workspace 4 briefly.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=4; CLASS="aerotui-parityextra"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/parity-extra"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/parityextra-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
enter(){ "${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; }
esc(){ "${RC[@]}" send-text -- $'\x1b' >/dev/null 2>&1; }
tab(){ "${RC[@]}" send-text -- $'\t' >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }
# 1) forced transition -> Settings ncrit section shows the trip label
send ":"; sleep 0.4; send "set xtr 0.3 0.6"; sleep 0.3; enter; sleep 0.8
send ":"; sleep 0.4; send "settings"; sleep 0.3; enter; sleep 1
tab; sleep 0.4; tab; sleep 0.4; tab; sleep 0.4; tab; sleep 0.4; tab; sleep 0.6   # reynolds -> ncrit
shoot "00-trip-settings"
esc; sleep 0.6
# 2) CDp breakdown -> XFOIL polar (data only) then cycle to the CDp view
send ":"; sleep 0.4; send "set engine xfoil"; sleep 0.3; enter; sleep 0.8
send ":"; sleep 0.4; send "polar"; sleep 0.3; enter; sleep 22
send "1"; sleep 1; send "l"; sleep 1
send "."; sleep 1; send "."; sleep 1; send "."; sleep 1; send "."; sleep 1; send "."; sleep 1; shoot "01-ld"
send "."; sleep 1; shoot "02-xtr"
send "."; sleep 1.4; shoot "03-cd-breakdown"
echo "=== stderr tail ==="; tail -5 /tmp/parityextra-stderr.log 2>/dev/null
