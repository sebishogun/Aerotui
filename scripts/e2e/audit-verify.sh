#!/usr/bin/env bash
# Live verification of the data-honesty audit: with the default (NeuralFoil)
# engine selected, results are produced by the pure-TS thin-airfoil engine, so
# the UI must now read "analytical (thin-airfoil)" — never a misleading
# "neuralfoil"/"xfoil" label. Screenshots the Analysis-tab + Airfoils-tab source
# readouts. Hijacks Hyprland workspace 4 briefly.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=9; CLASS="aerotui-audit"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/audit"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/audit-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
enter(){ "${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }
send "n"; sleep 1            # NeuralFoil engine selected -> served by the TS analytical engine
send "a"; sleep 3; shoot "00-quick-analyze-source"   # Airfoils-tab results: "via analytical (thin-airfoil)"
send ":"; sleep 0.4; send "polar"; sleep 0.3; enter; sleep 12
shoot "01-analysis-source"                            # Analysis-tab: "Source: analytical (thin-airfoil)"
echo "=== stderr tail ==="; tail -4 /tmp/audit-stderr.log 2>/dev/null
