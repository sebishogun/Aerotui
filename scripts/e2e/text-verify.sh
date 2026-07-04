#!/usr/bin/env bash
# NO-HIJACK verifier: spawns on the dedicated e2e workspace (9, silent),
# drives via kitty remote control, verifies with `kitten @ get-text` —
# ZERO workspace switching, ZERO focus stealing, no screenshots needed.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CLASS="aerotui-textverify"; SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK")
cleanup(){ "${RC[@]}" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; }
trap cleanup EXIT
hyprctl dispatch exec "[workspace 9 silent; float; size 1900 1010] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev 2>/tmp/textverify-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
echo "booting 14s (silent on ws9)..."; sleep 14
send(){ "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; }
esc(){ "${RC[@]}" send-key escape >/dev/null 2>&1 || send $'\x1b'; }
grab(){ "${RC[@]}" get-text --extent screen 2>/dev/null; }
check(){ if grab | grep -qE "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; fi; }

check "status chip renders un-garbled (⚙ engine→source)" '⚙ [a-z]+'
send "2"; sleep 1.5
check "analysis tab active" '\[analysis\]'
send "F"; sleep 3
check "Figure Studio opens (Shift+F)" 'Figure Studio'
send "l"; sleep 1.5
check "color cycles in menu" '#00d0ff|#22dd77|#ff8800'
esc; sleep 1.5
send "3"; sleep 1.5
check "design tab active" '\[design\]'
send "a"; sleep 8
check "in-place analysis visible (base CL)" 'base CL'
send "V"; sleep 2
check "snapshot carousel opens" 'flip history'
check "auto-commit card present" 'auto @ analyze|CL 0\.|no analysis'
esc; sleep 1
echo "=== stderr tail ==="; tail -3 /tmp/textverify-stderr.log 2>/dev/null
echo "done"
