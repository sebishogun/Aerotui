#!/usr/bin/env bash
#
# render-capture.sh — Hyprland e2e visual-test harness for AeroTUI
#
# Spawns AeroTUI inside a graphics-capable terminal (kitty) on a dedicated
# Hyprland workspace, drives it through a sequence of states via kitty remote
# control, and captures a screenshot (grim) of the window at each state.
# Restores the original workspace afterwards.
#
# Usage:
#   scripts/e2e/render-capture.sh [run-label] [boot-seconds]
#
# Requirements: hyprctl, kitty (with allow_remote_control), grim, jq.
# Output: scripts/e2e/out/<run-label>/NN-<state>.png
#
set -uo pipefail

PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUN_LABEL="${1:-baseline}"
BOOT_SECS="${2:-9}"
WS=4
CLASS="aerotui-e2e"
SOCK="unix:/tmp/${CLASS}.sock"
OUT="$PROJ/scripts/e2e/out/$RUN_LABEL"
RC=(kitten @ --to "$SOCK")

mkdir -p "$OUT"
echo "[e2e] project=$PROJ label=$RUN_LABEL ws=$WS out=$OUT"

need() { command -v "$1" >/dev/null 2>&1 || { echo "[e2e] FATAL: missing '$1'"; exit 2; }; }
need hyprctl; need kitty; need grim; need jq

# Remember where the user was, so we can return them there.
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
echo "[e2e] original workspace=$ORIG_WS"

cleanup() {
  echo "[e2e] cleanup: closing app + restoring workspace $ORIG_WS"
  "${RC[@]}" close-window >/dev/null 2>&1
  hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1
  [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1
}
trap cleanup EXIT

# 1. Launch AeroTUI in kitty on workspace $WS (silent = don't steal focus yet).
echo "[e2e] launching kitty running 'bun run dev' on ws $WS ..."
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS \
  -o allow_remote_control=yes -o confirm_os_window_close=0 \
  -o enable_audio_bell=no -o font_size=${E2E_FONT:-12} \
  --listen-on $SOCK \
  -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/aerotui-e2e-stderr.log'" >/dev/null 2>&1

# 2. Wait for the window to register in Hyprland.
win_geom() {
  hyprctl clients -j | jq -r --arg c "$CLASS" \
    '.[] | select(.class==$c) | "\(.at[0]),\(.at[1]) \(.size[0])x\(.size[1])"' | head -1
}
echo "[e2e] waiting for window ..."
for _ in $(seq 1 40); do
  [ -n "$(win_geom)" ] && break
  sleep 0.5
done
GEOM="$(win_geom)"
[ -z "$GEOM" ] && { echo "[e2e] FATAL: window never appeared"; exit 3; }
echo "[e2e] window geometry: $GEOM"

# 3. Make ws visible + fullscreen the app window so screenshots are deterministic
#    (grim the whole monitor instead of a floating window's geometry, which could
#    capture whatever was stacked behind it).
hyprctl dispatch workspace "$WS" >/dev/null 2>&1
sleep 0.6
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1
hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[] | select(.focused==true) | .name' | head -1)"
[ -z "$MON" ] && MON="$(hyprctl monitors -j | jq -r '.[0].name')"
echo "[e2e] monitor=$MON (app fullscreened)"

# 4. Let the app boot + seed DB + first render.
echo "[e2e] booting app (${BOOT_SECS}s)..."
sleep "$BOOT_SECS"

# Helpers ------------------------------------------------------------------
send() { "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }   # literal text/keys
settle() { sleep "${1:-0.8}"; }
shoot() {
  local name="$1"
  if [ -z "$(win_geom)" ]; then echo "[e2e]   ! window gone, skip $name"; return; fi
  # Re-assert: active ws + focus the app window, then grim the whole monitor so
  # AeroTUI is always what's captured (no floating-window stacking surprises).
  hyprctl dispatch workspace "$WS" >/dev/null 2>&1
  hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1
  settle 0.4
  grim -o "$MON" "$OUT/$name.png" && echo "[e2e]   shot -> $name.png"
}

# 5. Scenario sequence (single app session) --------------------------------
echo "[e2e] capturing states ..."

shoot "01-airfoils-default"          # default airfoil preview (bugs A + B)

send "a"; settle 4.0                 # quick analyze -> results in Results panel
shoot "01b-analyzed"

# Tutorial overlays must not be covered by the airfoil kitty image (z-order).
send "t"; settle 1.2                 # open tutorial list (centered overlay)
shoot "10-tutorial-list"             # list must NOT be hidden behind the airfoil
send $'\r'; settle 1.2               # start selected tutorial -> bottom banner shows
send "1"; settle 1.2                 # ensure airfoils tab (banner stays up)
shoot "11-tutorial-active"           # airfoil must sit ABOVE the bottom banner
send $'\e'; settle 0.6               # ESC -> exit tutorial

send "j"; settle; send "j"; settle; send "j"; settle 1.0
shoot "02-airfoils-browse"           # different airfoil after navigation

send ":"; settle 1.0
shoot "03-command-mode"              # overlay open (bug C: graphics bleed)
# scroll the command list to reproduce overlay text-tearing
send $'\e[B'; settle 0.3; send $'\e[B'; settle 0.3; send $'\e[B'; settle 0.3
send $'\e[B'; settle 0.3; send $'\e[B'; settle 0.3; send $'\e[B'; settle 0.5
shoot "03b-command-scrolled"
send $'\e'; settle                   # ESC out of command mode

send "/"; settle 1.0
shoot "04-search-mode"               # search overlay
send $'\e'; settle

send "?"; settle 1.0                 # help overlay
shoot "04b-help"
send $'\e'; settle 0.5
send $'\x13'; settle 1.0             # Ctrl+S settings overlay
shoot "04c-settings"
send $'\e'; settle 0.5

send "3"; settle 1.2
shoot "05-design-tab"                # design tab render
# design interactions: nudge a GDES slider, then enter inverse-design mode
send "j"; settle 0.4; send "l"; settle 0.4; send "l"; settle 0.6
shoot "05b-design-slider"
send "i"; settle 1.2
shoot "05c-inverse-design"
send $'\e'; settle 0.5

# All-tabs smoke: verify the OpenTUI 0.4.1 upgrade didn't break any tab.
send "2"; settle 1.0; shoot "tab2-analysis"
send "4"; settle 1.0; shoot "tab4-vault"
send "5"; settle 1.0; shoot "tab5-vsp"
send "6"; settle 1.0; shoot "tab6-git"
send "7"; settle 1.0; shoot "tab7-chat"
send "1"; settle 0.8                 # back to airfoils

# Global search (Ctrl+F) — the new Telescope-style finder
send $'\x06'; settle 1.0             # Ctrl+F opens the finder
shoot "06-globalsearch-open"
send "naca"; settle 1.0              # fuzzy filter
shoot "07-globalsearch-naca"
send $'\e[B'; settle 0.3; send $'\e[B'; settle 0.3; send $'\e[B'; settle 0.6
shoot "08-globalsearch-nav"
send $'\r'; settle 1.5               # Enter — jump to the selected result
shoot "09-globalsearch-selected"

# --- Deeper feature drives ---
send "1"; settle 0.8                 # airfoils tab
send "v"; settle 0.8                 # toggle viscous mode
shoot "d1-viscous"
send "B"; settle 5.0                 # Shift+B: boundary-layer panel (XFOIL viscous)
shoot "d2-bl-panel"
send "e"; settle 1.2                 # export dialog
shoot "d3-export"
send $'\e'; settle 0.5
send ":"; settle 0.5; send "polar"; settle 0.5; send $'\r'; settle 6.0   # generate polar
send "2"; settle 1.5                 # Analysis tab shows the polar
shoot "d4-polar-analysis"
send "1"; settle 0.6
send ":"; settle 0.5; send "vsave e2etest"; settle 0.5; send $'\r'; settle 1.5
shoot "d5-vsaved"
send "4"; settle 1.5                 # Vault tab (saved polar)
shoot "d6-vault"
send "3"; settle 1.0                 # Design tab (clean modify state)
send "i"; settle 1.5                 # Design inverse-design mode
shoot "d8-design-inverse"
send $'\e'; settle 0.6               # back to modify
send "c"; settle 1.5                 # Design compare mode
shoot "d7-design-compare"
send $'\e'; settle 0.5
send "1"; settle 0.6

# --- Multiple polars for ONE airfoil at different Re, then overlay them ---
# Run one :command reliably: open mode, type, submit, wait. Generous settles so
# command mode is fully open before typing and fully closed before the next one.
cmd() { settle 0.8; send ":"; settle 1.0; send "$1"; settle 1.0; send $'\r'; settle "${2:-1.8}"; }

send "1"; settle 1.2                 # airfoils tab (one airfoil selected)
cmd "set re 200000" 1.5
shoot "mp0-re-set"                   # verify the Reynolds setting actually changed
cmd "polar" 8.0
cmd "compare add" 2.0
cmd "set re 1000000" 1.5
cmd "polar" 8.0
cmd "compare add" 2.0
cmd "set re 3000000" 1.5
cmd "polar" 8.0
cmd "compare add" 2.0
shoot "mp1-three-polars-added"       # 3 polars (Re 200k/1M/3M) of one airfoil
send "2"; settle 1.5                 # analysis tab
send "l"; settle 0.8                 # focus main panel
send "c"; settle 1.8                 # toggle compare view -> overlay of all 3
shoot "mp2-comparison-overlay"

echo "[e2e] done. screenshots in $OUT"
ls -1 "$OUT"
