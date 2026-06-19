#!/usr/bin/env bash
# Visual + filesystem check of the "spawn plot window" mode (w): boot the TUI,
# make a polar, cycle to a plot, press "w", and confirm a PNG was written to
# <data>/plots and a viewer window opened. Hijacks Hyprland ws4 + pops an image
# viewer (closed on exit). Run only when away.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=4; CLASS="aerotui-spawnwin"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/spawn-window"; mkdir -p "$OUT"
PLOTS="${AEROTUI_HOME:-$HOME/.aerotui}/plots"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
VIEWER_CLASS=""
cleanup(){
  "${RC[@]}" close-window >/dev/null 2>&1
  hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1
  for c in "$VIEWER_CLASS" imv swayimg feh eog gthumb qimgv org.gnome.Loupe; do
    [ -n "$c" ] && hyprctl dispatch closewindow "class:^(${c})$" >/dev/null 2>&1
  done
  [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1
}
trap cleanup EXIT
rm -f "$PLOTS"/*.png 2>/dev/null
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/spawnwin-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }
send "n"; sleep 1
send "p"; sleep 10
send "1"; sleep 1
send "l"; sleep 1
send "."; sleep 2; shoot "00-plot-in-preview"
BEFORE="$(hyprctl clients -j | jq -r '.[].class' | sort -u)"
send "w"; sleep 3
AFTER="$(hyprctl clients -j | jq -r '.[].class' | sort -u)"
VIEWER_CLASS="$(comm -13 <(echo "$BEFORE") <(echo "$AFTER") | head -1)"
echo "viewer window class: ${VIEWER_CLASS:-<none detected>}"
shoot "01-spawned-window"
echo "=== plots dir ($PLOTS) ==="; ls -la "$PLOTS" 2>/dev/null || echo "(missing)"
echo "=== stderr tail ==="; tail -4 /tmp/spawnwin-stderr.log 2>/dev/null
