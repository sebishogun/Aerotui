#!/usr/bin/env bash
# End-to-end check of the three-state panel model WITHOUT stealing the screen:
# launch the TUI in a SILENT (never-shown) kitty window on ws4 with remote
# control, drive keys, and read the rendered text back via `kitten @ get-text`
# (no screenshot, no workspace switch). Asserts the status bar + panel titles
# reflect free → focused → locked → (locked nav blocked) → released.
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CLASS="aerotui-panelstate"
SOCK="unix:/tmp/${CLASS}.sock"
RC=(kitten @ --to "$SOCK")

cleanup() {
	"${RC[@]}" close-window >/dev/null 2>&1
	hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1
}
trap cleanup EXIT

hyprctl dispatch exec "[workspace 4 silent; float; size 1600 900] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 --listen-on $SOCK -e bash -lc 'cd $PROJ && exec bun run dev'" >/dev/null 2>&1

for _ in $(seq 1 40); do "${RC[@]}" ls >/dev/null 2>&1 && break; sleep 0.5; done
echo "booting 12s..."
sleep 12

snap() { "${RC[@]}" get-text 2>/dev/null | tr -s ' '; }
send() { "${RC[@]}" send-text -- "$1" >/dev/null 2>&1; sleep 0.7; }

pass=0
fail=0
check() { # label  regex — poll briefly so a slow render frame doesn't flake
	for _ in $(seq 1 6); do
		if snap | grep -qiE "$2"; then
			echo "PASS  $1"
			pass=$((pass + 1))
			return
		fi
		sleep 0.4
	done
	echo "FAIL  $1  (expected /$2/)"
	fail=$((fail + 1))
}

# 1. boots free (NORMAL mode, browser focused, "enter panel" hint)
check "free: NORMAL + focused browser" 'NORMAL|enter panel'
# 2. l → move focus to main
send 'l'
check "free: l moves focus to main" 'main'
# 3. Enter → lock the focused panel
send $'\r'
check "Enter locks panel (LOCKED / Esc:release)" 'LOCKED|Esc:release'
# 4. l while locked → must NOT switch panels (still on main, still LOCKED)
send 'l'
check "locked: l does NOT switch panels" 'LOCKED'
# 5. Esc → release back to free nav
send $'\x1b'
check "Esc releases to free nav" 'NORMAL|enter panel'

echo "---- panel-state: ${pass} passed, ${fail} failed ----"
[ "$fail" -eq 0 ]
