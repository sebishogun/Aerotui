#!/usr/bin/env bash
# Verify click-drag rotates the in-terminal 3D views. Boots the app, loads a solved
# OpenFOAM case, shows the volume field, then INJECTS raw SGR mouse sequences (press
# → motion×N → release) into the app's stdin — OpenTUI decodes these exactly as if a
# real mouse moved. Screenshots before/after; the field orientation must change.
# Hijacks Hyprland ws4 (self-cleaning).
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=9; CLASS="aerotui-mouse"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/mouse"; mkdir -p "$OUT"
CASE="$HOME/.local/share/aerotui/openfoam/run"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/mouse-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
raw(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }   # send raw bytes (ESC sequences)
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.5; grim -o "$MON" "$OUT/$1.png" && echo "shot $OUT/$1.png"; }

# CFD tab → load case → volume field
send "8"; sleep 1
"${RC[@]}" send-text -- ":foam $CASE" >/dev/null 2>&1; sleep 0.3
"${RC[@]}" send-text -- $'\r' >/dev/null 2>&1
echo "loading case + field (7s)..."; sleep 7
shoot "drag-before"

# Inject an SGR mouse drag over the centre field box. SGR: ESC [ < CB ; COL ; ROW (M=press/motion, m=release).
# CB 0 = left button down; CB 32 = motion with button 0 held. Drag right+down ~20 cols / 14 rows.
echo "injecting mouse drag..."
raw $'\x1b[<0;95;22M'; sleep 0.15
raw $'\x1b[<32;100;25M'; sleep 0.15
raw $'\x1b[<32;106;29M'; sleep 0.15
raw $'\x1b[<32;112;33M'; sleep 0.15
raw $'\x1b[<32;118;36M'; sleep 0.15
raw $'\x1b[<0;118;36m'; sleep 0.8
shoot "drag-after"

echo "=== stderr tail (startup errors?) ==="; tail -6 /tmp/mouse-stderr.log 2>/dev/null
echo "=== compare: before vs after should DIFFER if drag rotated the field ==="
if command -v identify >/dev/null 2>&1; then
  echo "before sha: $(sha256sum "$OUT/drag-before.png" | cut -c1-16)"
  echo "after  sha: $(sha256sum "$OUT/drag-after.png" | cut -c1-16)"
fi
