#!/usr/bin/env bash
# Verify the reordered number keys land on the right tabs end-to-end (App.tsx switch
# + TabBar render). Presses 4 (VSP), 5 (CFD), 6 (Vault), 8 (Git) and screenshots each.
# Hijacks Hyprland ws4 (self-cleaning).
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WS=5; CLASS="aerotui-taborder"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK"); OUT="$PROJ/scripts/e2e/out/taborder"; mkdir -p "$OUT"
ORIG_WS="$(hyprctl activeworkspace -j | jq -r '.id')"
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; [ -n "${ORIG_WS:-}" ] && hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/taborder-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
hyprctl dispatch workspace "$WS" >/dev/null 2>&1; sleep 0.5
hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1; hyprctl dispatch fullscreen 1 >/dev/null 2>&1
MON="$(hyprctl monitors -j | jq -r '.[]|select(.focused==true)|.name'|head -1)"; [ -z "$MON" ] && MON="$(hyprctl monitors -j|jq -r '.[0].name')"
echo "booting 16s..."; sleep 16
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
shoot(){ hyprctl dispatch workspace "$WS">/dev/null 2>&1; hyprctl dispatch focuswindow "class:^(${CLASS})$">/dev/null 2>&1; sleep 0.5; grim -o "$MON" "$OUT/$1.png" && echo "shot $OUT/$1.png"; }

send "4"; sleep 1.2; shoot "key4-should-be-VSP"
send "5"; sleep 1.2; shoot "key5-should-be-CFD"
send "6"; sleep 1.2; shoot "key6-should-be-Vault"
send "8"; sleep 1.2; shoot "key8-should-be-Git"
echo "=== stderr tail ==="; tail -4 /tmp/taborder-stderr.log 2>/dev/null
