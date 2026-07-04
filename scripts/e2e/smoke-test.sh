#!/usr/bin/env bash
# Post-release smoke test: boot the app and exercise the bits not otherwise
# harness-verified — help overlay, Shift+G jump-to-bottom (the keybinding fix),
# the VSP Analyze view (VSPAERO plot wiring), the 3D wireframe, and the native
# git diff. Screenshots each. Hijacks Hyprland workspace 4 briefly.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=9; CLASS="aerotui-smoke"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/smoke"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/smoke-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }
send "?"; sleep 1.2; shoot "00-help"; send "?"; sleep 0.5      # help overlay
send "1"; sleep 0.6                                            # airfoils tab
send "G"; sleep 0.8; shoot "01-airfoils-shiftG"               # jump to bottom (keybinding fix)
send "5"; sleep 0.8; send "a"; sleep 1; shoot "02-vsp-analyze" # VSPAERO Analyze view renders
send "w"; sleep 1.2; shoot "03-vsp-wireframe"                 # 3D wireframe
send "6"; sleep 0.8; send "d"; sleep 1; shoot "04-git-diff"   # native in-terminal diff
echo "=== stderr tail ==="; tail -4 /tmp/smoke-stderr.log 2>/dev/null
