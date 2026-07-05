#!/usr/bin/env bash
# Display-verify the Figure Studio: real kitty, fullscreen, live board painting.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=5; CLASS="aerotui-figstudio"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/figstudio"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/figstudio-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
esc(){ "${RC[@]}" send-key escape >/dev/null 2>&1 || "${RC[@]}" send-text -- $'\x1b' >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }

send "2"; sleep 1.5; shoot "01-analysis-tab"
send "p"; echo "polar running (engine from session)..."; sleep 75; shoot "02-polar-done"
send "F"; sleep 4; shoot "03-studio-open"
send "l"; sleep 2.5; shoot "04-color-cycled"
send "j"; sleep 0.3; send "j"; sleep 0.3; send "l"; sleep 2.5; shoot "05-grid-toggled"
send "e"; sleep 3; shoot "06-exported"
esc; sleep 1.5; shoot "07-closed"
echo "=== stderr tail ==="; tail -4 /tmp/figstudio-stderr.log 2>/dev/null
echo "done"
