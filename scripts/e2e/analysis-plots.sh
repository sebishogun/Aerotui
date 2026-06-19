#!/usr/bin/env bash
# Visual check of the Analysis-tab plots: generate a polar (which lands on the
# Analysis tab), then cycle the center view (".") from the data table through the
# polar plots WITHOUT leaving the Analysis tab. Hijacks Hyprland ws4.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=4; CLASS="aerotui-anplots"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/analysis-plots"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/anplots-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
enter(){ "${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }
send "2"; sleep 1            # Analysis tab
# Generate the polar via the :polar COMMAND (data sweep only — the "p" key also
# pops XFOIL's X11 graphics windows, which would cover the in-TUI plot).
send ":"; sleep 0.4; send "polar"; sleep 0.4; enter; sleep 14
shoot "00-data-table"
send "."; sleep 2; shoot "01-cl-alpha"
send "."; sleep 2; shoot "02-drag"
send "."; sleep 2; shoot "03-cm-alpha"
send "."; sleep 2; shoot "04-ld"
echo "=== stderr tail ==="; tail -4 /tmp/anplots-stderr.log 2>/dev/null
