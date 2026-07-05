#!/usr/bin/env bash
# Full functional key sweep: Airfoils / Analysis / Design / VSP / CFD (+ Vault,
# Git, global chrome). Drives the REAL TUI over the kitty remote-control socket
# on the dedicated e2e workspace (9, silent) and asserts with `kitten @
# get-text` — zero workspace switching, zero focus stealing, no screenshots.
#
# Isolated AEROTUI_HOME so the user's session/vault are never touched and the
# run starts from first-run defaults (NACA 2412 preselected, engine auto).
set -uo pipefail
PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CLASS="aerotui-tabsweep"; SOCK="unix:/tmp/${CLASS}.sock"
EHOME="$(mktemp -d /tmp/aerotui-sweep-home.XXXXXX)"
PASS=0; FAIL=0; FAILED=()
SNAPDIR="$PROJ/scripts/e2e/out/tab-sweep"; mkdir -p "$SNAPDIR"
cleanup(){ kitten @ --to "$SOCK" close-window >/dev/null 2>&1; hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1; rm -rf "$EHOME"; }
trap cleanup EXIT

hyprctl dispatch exec "[workspace 9 silent; float; size 1900 1010] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on $SOCK -e bash -lc 'cd $PROJ && AEROTUI_HOME=$EHOME exec bun run dev 2>/tmp/tabsweep-stderr.log'" >/dev/null 2>&1
for _ in $(seq 1 40); do hyprctl clients -j | jq -e --arg c "$CLASS" '.[]|select(.class==$c)' >/dev/null 2>&1 && break; sleep 0.5; done
echo "booting (isolated home: $EHOME)..."; sleep 12
# Wait for the async airfoil library to mount — keys sent before it are
# dropped by the browser and then execute as GLOBAL bindings ("naca 2412"
# becomes n/a/c/a + tab-switch "2"), derailing the whole run.
for _ in $(seq 1 25); do kitten @ --to "$SOCK" get-text --extent screen 2>/dev/null | grep -q "uiuc" && break; sleep 1; done
# ...and for the boot auto-analysis of the preselected airfoil (bridge spin-up
# can take ~10s on first inference) — driving keys before the app settles is
# where every flaky run came from.
for _ in $(seq 1 25); do kitten @ --to "$SOCK" get-text --extent screen 2>/dev/null | grep -q "⚙ auto→" && break; sleep 1; done
sleep 1

S(){ kitten @ --to "$SOCK" send-text -- "$1" >/dev/null 2>&1; }
K(){ kitten @ --to "$SOCK" send-key "$1" >/dev/null 2>&1; }
G(){ kitten @ --to "$SOCK" get-text --extent screen 2>/dev/null; }
CHECK(){ # CHECK "name" "regex"
	if G | grep -qiE "$2"; then PASS=$((PASS+1)); echo "PASS  $1"; else FAIL=$((FAIL+1)); FAILED+=("$1"); echo "FAIL  $1  (want /$2/)"; G > "$SNAPDIR/fail-$(echo "$1" | tr -c 'a-zA-Z0-9' '-').txt"; fi
}
WAITFOR(){ # WAITFOR "name" "regex" seconds — poll instead of sleep-guessing
	local n=0
	while [ "$n" -lt "$3" ]; do
		if G | grep -qiE "$2"; then PASS=$((PASS+1)); echo "PASS  $1 (${n}s)"; return; fi
		sleep 1; n=$((n+1))
	done
	FAIL=$((FAIL+1)); FAILED+=("$1"); echo "FAIL  $1  (want /$2/ within $3s)"
	G > "$SNAPDIR/fail-$(echo "$1" | tr -c 'a-zA-Z0-9' '-').txt"
}

echo "=== GLOBAL CHROME ==="
CHECK "boots to airfoils tab with NACA 2412 preselected" 'NACA 2412'
CHECK "status bar engine chip" '⚙'
K tab; sleep 1.2; CHECK "Tab cycles to next tab" '\[analysis\]'
K shift+tab; sleep 1.2; CHECK "Shift+Tab cycles back" '\[airfoils\]'
S "?"; sleep 1.5; CHECK "? opens help overlay" 'Keybind|Help|help'
K escape; sleep 1; K escape; sleep 0.6
K ctrl+s; sleep 1.5; CHECK "Ctrl+s opens settings" 'Reynolds|Settings|Alpha'
K escape; sleep 1; K escape; sleep 0.6
K ctrl+p; sleep 1.2; S "hel"; sleep 1; CHECK "Ctrl+p opens command mode (palette)" 'help'
K escape; sleep 1; K escape; sleep 0.6
S ":"; sleep 1; S "lear"; sleep 1; CHECK ": opens command mode with suggestions" 'learn'
K escape; sleep 1; K escape; sleep 0.6
S "L"; sleep 2; CHECK "Shift+L opens Learn reader" 'Learn|Module|Course'
K escape; sleep 1.5; K escape; sleep 0.6

echo "=== TAB 1: AIRFOILS ==="
S "1"; sleep 1
S "j"; sleep 0.4; S "j"; sleep 0.4; S "k"; sleep 0.4
CHECK "j/k browse airfoil list" 'AG|NACA|Airfoils'
S "G"; sleep 0.6; S "g"; sleep 0.6
CHECK "g/G jump top/bottom alive" 'Airfoils|airfoil'
S "/"; sleep 0.4; S "clark"; sleep 1.2
CHECK "/ search filters (clark)" 'clark'
K escape; sleep 0.6
S "/"; sleep 0.3; S "naca 2412"; sleep 1; K enter; sleep 3
WAITFOR "Enter selects → engine chip shows source" '⚙ auto→' 12
S "a"; WAITFOR "a quick analyze shows result" 'CL' 10
S "v"; sleep 1; CHECK "v cycles preview display mode (tab alive)" 'visc|inv|preview'
S "p"; WAITFOR "p polar completes" 'Polar complete' 45
S "1"; sleep 1
S "l"; sleep 0.8  # c / Shift+B / F are main-panel keys on this tab
S "c"; WAITFOR "c fetches Cp distribution" 'Cp distribution|CPmin' 25
K shift+b; sleep 10; CHECK "Shift+B fetches BL data (H meter panel)" 'shape factor|H |transition'
S "."; sleep 1; S "."; sleep 1; CHECK ". cycles plot view" 'drag|cm|l/d|cl'
S ","; sleep 1
S "F"; WAITFOR "F opens Figure Studio" 'Figure Studio' 8
K escape; sleep 1.5

echo "=== TAB 2: ANALYSIS ==="
S "2"; sleep 1.5
CHECK "analysis tab renders plot area" 'alpha|polar|analysis'
K enter; sleep 1
S "n"; sleep 1; CHECK "browser n → NeuralFoil engine" 'Engine: NeuralFoil|⚙ neuralfoil'
S "x"; sleep 1; CHECK "browser x → XFOIL engine" 'Engine: XFOIL|⚙ xfoil'
S "v"; sleep 1; CHECK "browser v → viscous toggle" 'Viscous: (ON|OFF)'
S ":"; sleep 0.6; S "set engine auto"; sleep 0.4; K enter; sleep 1.2
K escape; sleep 0.8
S "."; sleep 1; S "."; sleep 1; S ","; sleep 1
CHECK "plot cycle keys alive" '\[analysis\]'
S "F"; sleep 3; CHECK "Shift+F studio on analysis tab" 'Figure Studio'
S "j"; sleep 0.5; S "j"; sleep 0.5; S "l"; sleep 2
CHECK "studio: j/k+l adjusts a field" 'Figure Studio'
S "r"; sleep 1.5; K escape; sleep 1.5
CHECK "studio closes back to analysis" '\[analysis\]'

echo "=== TAB 3: DESIGN ==="
S "3"; sleep 1.5
CHECK "design tab GDES tools" 'GDES|TFAC|TSET'
S "h"; sleep 0.6
K enter; sleep 1; CHECK "Enter engages edit mode" 'EDIT|adjust'
S "j"; sleep 0.4; S "j"; sleep 0.4
S "l"; sleep 0.8; S "l"; sleep 0.8
CHECK "slider adjust shows modified preview" 'modified|preview'
S "a"; sleep 10; CHECK "a analyzes in place (base vs mod)" 'base CL|→'
S "S"; sleep 2; CHECK "S saves snapshot" 'snapshot|saved'
K escape; sleep 0.8
S "V"; sleep 2.5; CHECK "V opens snapshot carousel" 'flip history|Snapshot'
S "l"; sleep 0.6; S "h"; sleep 0.6
K escape; sleep 1
S "0"; sleep 0.8
K escape; sleep 0.8
CHECK "design exits edit mode clean" '\[design\]'

echo "=== TAB 4: VSP ==="
S "4"; sleep 2
CHECK "vsp tab renders" 'vsp|wing|structure'
S "j"; sleep 0.5; S "k"; sleep 0.5
CHECK "vsp browser nav alive" '\[vsp\]'
S "f"; sleep 3; CHECK "f enters Structures (FEA) view or reports state" 'structure|fea|model|wing'
K escape; sleep 1

echo "=== TAB 5: CFD ==="
S "5"; sleep 2
CHECK "cfd tab renders conditions" 'alpha|turbulence|openfoam|cfd'
K enter; sleep 1
S "j"; sleep 0.5; S "j"; sleep 0.5
S "l"; sleep 0.8; S "h"; sleep 0.8
CHECK "cfd conditions adjust alive" '\[cfd\]'
S "f"; sleep 2; CHECK "f field view responds (no case → guidance)" 'Surface field|Flow-plane|Run a solve|load a case'
S "f"; sleep 2; S "f"; sleep 2
K escape; sleep 1

echo "=== TAB 6: VAULT (read-only) ==="
S "6"; sleep 1.5
CHECK "vault tab renders" 'vault|polar|empty|no polars'
S "j"; sleep 0.4; S "k"; sleep 0.4
CHECK "vault nav alive" '\[vault\]'

echo "=== TAB 8: GIT ==="
S "8"; sleep 2
CHECK "git tab renders diff/hunks" 'git|diff|hunk|clean|no changes'
S "j"; sleep 0.5; S "k"; sleep 0.5
CHECK "git nav alive" '\[git\]'

echo ""
echo "=== SWEEP RESULT: $PASS pass, $FAIL fail ==="
for f in "${FAILED[@]:-}"; do [ -n "$f" ] && echo "  FAILED: $f"; done
echo "=== stderr tail ==="; tail -4 /tmp/tabsweep-stderr.log 2>/dev/null
