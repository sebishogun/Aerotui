#!/usr/bin/env bash
# Live display verification of the XFOIL-parity work + the command-mode Enter fix.
# Spawns the real TUI in a kitty window on Hyprland ws4, drives it with keystrokes,
# and grabs screenshots so we can eyeball that each feature actually RENDERS.
# Hijacks ws4 (restores afterward).
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=4; CLASS="aerotui-parity"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/parity"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT

hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/parity-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
enter(){ "${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; }
esc(){ "${RC[@]}" send-text -- $'\e' >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }

# --- 1. Command-mode partial Enter: ":pp" then Enter should OPEN PPAR (the fix) ---
send ":"; sleep 0.3; send "pp"; sleep 0.8; shoot "01-cmd-pp-typed"     # ppar highlighted
enter; sleep 1.5; shoot "02-ppar-opened"                               # PPAR overlay visible
esc; sleep 0.6

# --- 2. CPmin + critical Mach: fetch Cp, results panel shows CPmin/Mcrit ---
send "x"; sleep 0.5                 # XFOIL engine
send ":"; sleep 0.2; send "crit 5"; sleep 0.3; enter; sleep 9
shoot "03-cpmin-mcrit"             # status + results show CPmin / Mcrit

# --- 3. BL amplification (e^N) panel ---
send ":"; sleep 0.2; send "bl 5"; sleep 0.3; enter; sleep 10
shoot "04-bl-nfactor"             # BL panel: Amplification (e^N) section + sparkline

# --- 4. Reynolds sweep plot (analytical = fast) ---
send ":"; sleep 0.2; send "set engine analytical"; sleep 0.3; enter; sleep 0.5
send ":"; sleep 0.2; send "set sweep re"; sleep 0.3; enter; sleep 0.5
send ":"; sleep 0.2; send "polar"; sleep 0.3; enter; sleep 8
send "."; sleep 1.2                # cycle from data view into a plot
send "."; sleep 1.2
shoot "05-resweep-plot"           # CL/CD/LD vs Re plot, x-axis "Re [M]"

# --- 5. Surface smoothing ---
send ":"; sleep 0.2; send "smooth 0.6 3"; sleep 0.3; enter; sleep 2
shoot "06-smoothed"              # status: smoothed -> saved to library

echo "=== stderr tail ==="; tail -6 /tmp/parity-stderr.log 2>/dev/null
echo "shots in $OUT"
