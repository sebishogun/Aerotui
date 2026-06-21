#!/usr/bin/env bash
# Capture fresh README screenshots of the in-terminal CFD + VSP 3D views. Boots
# the app, loads a solved OpenFOAM case, turns on the flow-field + streamlines +
# glyphs, and shoots; then the VSP solid view. Hijacks Hyprland ws4 (self-cleaning).
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=4; CLASS="aerotui-shots"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/docs/assets/screenshots"; mkdir -p "$OUT"
CASE="$HOME/.local/share/aerotui/openfoam/run"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/shots-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.6; grim -o "$MON" "$OUT/$1.png" && echo "shot $OUT/$1.png"; }

# --- CFD: load a case, flow-plane field + streamlines + glyphs ---
send "8"; sleep 1
"${RC[@]}" send-text -- ":foam $CASE" >/dev/null 2>&1; sleep 0.3
"${RC[@]}" send-text -- $'\r' >/dev/null 2>&1
echo "loading case + field (7s)..."; sleep 7
shoot "cfd-flow-field"                       # volume pressure field
send "s"; sleep 3; shoot "cfd-streamlines"   # + streamlines
send "g"; sleep 3; shoot "cfd-field-streamlines-glyphs"  # + glyphs (the full picture)

# --- VSP: 3D view (wireframe + solid) ---
# Nav: engage the browser (Enter) so `w` is handled, switch to the wireframe view,
# then release (Esc) + focus/engage the centre panel so `s` toggles solid shading.
send "5"; sleep 1                            # VSP tab
"${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; sleep 0.5   # engage browser
send "w"; sleep 2; shoot "vsp-3d-wireframe"  # wireframe 3D view (kitty/sixel image)
"${RC[@]}" send-text -- $'\x1b' >/dev/null 2>&1; sleep 0.3 # release browser
send "l"; sleep 0.3                          # focus the centre panel
"${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; sleep 0.4   # engage centre panel
send "s"; sleep 2.5; shoot "vsp-3d-solid"    # solid-shaded model

echo "=== stderr tail ==="; tail -4 /tmp/shots-stderr.log 2>/dev/null
