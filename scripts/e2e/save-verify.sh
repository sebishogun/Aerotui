#!/usr/bin/env bash
# Live verification of per-project graph saving (Shift+S): generate a polar, cycle
# to a plot view, press S, and confirm a timestamped PNG lands in the project
# vault's plots/ dir + the status bar reports the path. Hijacks Hyprland ws4.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=5; CLASS="aerotui-save"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/save"; mkdir -p "$OUT"
PLOTS="${AEROTUI_VAULT:-$HOME/.aerotui/workspace}/plots"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
BEFORE=$(ls -1 "$PLOTS" 2>/dev/null | wc -l)
echo "plots dir: $PLOTS (before: $BEFORE files)"
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/save-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
enter(){ "${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }
send "n"; sleep 1
send ":"; sleep 0.4; send "polar"; sleep 0.3; enter; sleep 12
send "."; sleep 1.5          # cycle data table -> CL-alpha plot
send "S"; sleep 2            # save the current graph
shoot "00-saved"            # status bar: "Saved graph -> <path>"
AFTER=$(ls -1 "$PLOTS" 2>/dev/null | wc -l)
echo "after: $AFTER files"
if [ "$AFTER" -gt "$BEFORE" ]; then echo "PASS: new PNG written ->"; ls -1t "$PLOTS" | head -1; else echo "FAIL: no new file in $PLOTS"; fi
echo "=== stderr tail ==="; tail -4 /tmp/save-stderr.log 2>/dev/null
