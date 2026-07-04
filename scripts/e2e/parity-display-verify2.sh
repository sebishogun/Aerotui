#!/usr/bin/env bash
# Tighter re-verification of the two views the first pass flaked on (keystrokes
# queued behind a slow XFOIL op): the Reynolds-sweep plot and CPmin/Mcrit in the
# results panel. Re-sweep runs first on the analytical engine (no subprocess to
# queue behind); CPmin is captured after an explicit analyze so it lands in the
# results panel. Hijacks ws4.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=9; CLASS="aerotui-parity2"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/parity"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/parity2-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
enter(){ "${RC[@]}" send-text -- $'\r' >/dev/null 2>&1; }
cmd(){ send ":"; sleep 0.5; send "$1"; sleep 0.5; enter; sleep "${2:-2}"; }   # one :command, fully settled
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.4; grim -o "$MON" "$OUT/$1.png" && echo "shot $1"; }

# --- Reynolds-sweep plot (analytical engine = instant, nothing to queue behind) ---
cmd "set engine analytical" 1.5
cmd "set sweep re" 1.5
cmd "polar" 6
send "2"; sleep 2                 # jump to the Analysis tab (the plot tab)
send "."; sleep 1.5; send "."; sleep 1.5   # cycle data-view -> CL/CD/LD-vs-Re plot
shoot "07-resweep-plot"

# --- CPmin / Mcrit in the results panel (analyze first, then fetch Cp) ---
send "1"; sleep 1                 # back to Airfoils tab
cmd "set engine auto" 1.5
send "a"; sleep 6                  # analyze → currentResult populated
send "x"; sleep 0.5               # XFOIL engine for the Cp run
send "c"; sleep 14                 # fetch Cp (XFOIL) → CPmin/Mcrit onto the result
shoot "08-cpmin-panel"

echo "=== stderr tail ==="; tail -6 /tmp/parity2-stderr.log 2>/dev/null
echo "done"
