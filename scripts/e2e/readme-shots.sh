#!/usr/bin/env bash
# README screenshot harness — isolated + complete.
#
# Captures every README-referenced screenshot of the live AeroTUI in a dedicated
# Hyprland workspace, from a fully isolated session: one unique CAPTURE_ROOT
# (under ${AEROTUI_SHOTS_ROOT:-${TMPDIR:-/tmp}}) holds the child HOME,
# XDG_CONFIG_HOME, AEROTUI_HOME, AEROTUI_VAULT, AEROTUI_OUTPUT_DIR, TMPDIR
# (neuralfoil socket), logs, the kitty remote-control socket, the generated
# VSP/CFD state, backups and staging. PNGs are staged, validated, and published
# failure-safely (backup + rollback) into docs/assets/screenshots.
#
# Modes:
#   --plan   print the planned screenshot basenames, one per line; no side effects
#   --check  non-mutating prerequisite probe (Hyprland, kitty remote control,
#            grim, jq, XFOIL + X11 display, OpenVSP, OpenFOAM, Bun,
#            PNG-validation helpers)
#   (no args) full capture + publish — run only when away from the desktop; the
#             session owns workspace 5 and closes every window it opens.
set -uo pipefail

PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# Canonical README screenshot set — declared ONCE; --plan prints exactly this
# and the staged capture must produce exactly this set.
SCREENSHOTS=(
	airfoils-browser-kitty.png
	analysis-polar-panels.png
	analysis-vplo-overlay.png
	cfd-field-streamlines-glyphs.png
	command-mode-palette.png
	design-gdes-preview.png
	help-overlay-navigation.png
	vsp-3d-solid.png
)

# Dispatch for --plan lives above every side-effecting statement, so the plan
# path can never touch the desktop, the filesystem, or the repo.
case "${1:-}" in
	--plan) printf '%s\n' "${SCREENSHOTS[@]}"; exit 0 ;;
	*) : ;;
esac

WS=5
CLASS="aerotui-shots"
CLEANED=0
PUB_STARTED=0
PUBLISHED=0
MISSING=0

die() { echo "readme-shots: $*" >&2; exit 1; }
usage() { echo "usage: readme-shots.sh [--plan|--check]" >&2; }

tail_app_log() { tail -20 "$LOG" 2>/dev/null || true; }

probe() {
	local name="$1"
	shift
	if [ "$1" = "command" ] && [ "$2" = "-v" ]; then
		# `command -v` is a bash builtin — `timeout` would exec a nonexistent
		# `command` binary and fail with 127. Builtin probes are instant, so run
		# them directly (they cannot hang).
		if command -v "${3:-}" >/dev/null 2>&1; then
			echo "ok: $name"
		else
			echo "MISSING: $name"
			MISSING=1
		fi
		return
	fi
	if timeout 10s "$@" >/dev/null 2>&1; then
		echo "ok: $name"
	else
		echo "MISSING: $name"
		MISSING=1
	fi
}

# Non-mutating: probes only — no captures, no directories, no repo writes.
check_prereqs() {
	probe "hyprctl (Hyprland session)" hyprctl activeworkspace
	probe "kitty" command -v kitty
	probe "kitten (remote control)" command -v kitten
	probe "grim" command -v grim
	probe "jq" command -v jq
	probe "xfoil" command -v xfoil
	probe "bun" command -v bun
	probe "od (PNG validation)" command -v od
	probe "stat (PNG validation)" command -v stat
	probe "OpenVSP GUI (vsp)" command -v vsp
	probe "OpenVSP Python API (vsp module)" python3 -c "import vsp"
	# The XFOIL VPLO window path: an accessible X11/XWayland display plus a
	# bounded read-only interrogation helper (xprop -root reads, never launches
	# XFOIL or windows).
	probe "xprop (X11 display probe)" command -v xprop
	if [ -n "${DISPLAY:-}" ]; then
		probe "X11 display ($DISPLAY)" xprop -root
	else
		echo "MISSING: X11 display (DISPLAY not set — XWayland/X11 required for the XFOIL VPLO window)"
		MISSING=1
	fi
	# OpenFOAM: find the bashrc, source it, then require the exact solver/tools
	# the CFD scenario runs plus the aerofoilNACA0012Steady tutorial it clones.
	local bashrc
	bashrc="$(timeout 10s bash -lc 'ls -d /opt/OpenFOAM/OpenFOAM-*/etc/bashrc /opt/openfoam*/etc/bashrc /usr/lib/openfoam/openfoam*/etc/bashrc /usr/share/openfoam*/etc/bashrc "$HOME"/OpenFOAM/OpenFOAM-*/etc/bashrc 2>/dev/null | head -1')"
	if [ -z "$bashrc" ]; then
		echo "MISSING: OpenFOAM (no etc/bashrc in standard install paths)"
		MISSING=1
	elif timeout 15s bash -c "source '$bashrc' >/dev/null 2>&1 && command -v foamRun blockMesh foamDictionary transformPoints extrudeMesh foamPostProcess && test -d \"\$FOAM_TUTORIALS/fluid/aerofoilNACA0012Steady\"" >/dev/null 2>&1; then
		echo "ok: OpenFOAM ($bashrc)"
	else
		echo "MISSING: OpenFOAM solver/tools (foamRun blockMesh foamDictionary transformPoints extrudeMesh foamPostProcess + aerofoilNACA0012Steady tutorial)"
		MISSING=1
	fi
	if [ "$MISSING" = "1" ]; then
		echo "missing prerequisites — fix them and rerun --check" >&2
		return 1
	fi
	echo "all prerequisites present"
}

kill_tree() {
	local pid="$1" child
	for child in $(pgrep -P "$pid" 2>/dev/null || true); do
		kill_tree "$child"
	done
	kill -TERM -- "$pid" 2>/dev/null || true
}

# Is $1 (pid) a descendant of $2 (pid)? Walks parent chains in /proc, bounded
# to 32 hops so a corrupt chain cannot loop. Never matches by name.
is_descendant() {
	local child="$1" ancestor="$2" stat rest ppid i=0
	while [ -n "$child" ] && [ "$child" != "0" ] && [ "$child" != "1" ] && [ "$i" -lt 32 ]; do
		[ "$child" = "$ancestor" ] && return 0
		stat="$(cat /proc/"$child"/stat 2>/dev/null)" || return 1
		# comm (field 2) is parenthesised and may contain spaces — strip the
		# LAST ')' so fields run: 3=state, 4=ppid.
		rest="${stat##*) }"
		rest="${rest#* }"      # drop state (field 3)
		ppid="${rest%% *}"     # field 4 = ppid
		[ -z "$ppid" ] && return 1
		child="$ppid"
		i=$((i + 1))
	done
	return 1
}

rollback_publish() {
	local shot
	[ "${PUB_STARTED:-0}" = "1" ] && [ "${PUBLISHED:-0}" != "1" ] || return 0
	for shot in "${SCREENSHOTS[@]}"; do
		if [ -f "$BACKUP_DIR/$shot" ]; then
			cp -p -- "$BACKUP_DIR/$shot" "$DEST_DIR/$shot" 2>/dev/null || true
		elif [ -f "$DEST_DIR/$shot" ]; then
			rm -f -- "$DEST_DIR/$shot" 2>/dev/null || true
		fi
	done
	rm -f -- "$DEST_DIR"/.readme-shots-*.tmp 2>/dev/null || true
	echo "rollback: restored originals, removed newly-created outputs" >&2
}

cleanup() {
	[ "$CLEANED" = "1" ] && return 0
	CLEANED=1
	# XFOIL graphics window/process: the exact pid recorded when it appeared,
	# proven owned (descendant of our TUI process) at record time.
	if [ -n "${XFOIL_PID:-}" ]; then
		hyprctl dispatch closewindow "pid:$XFOIL_PID" >/dev/null 2>&1
		kill -TERM -- "$XFOIL_PID" 2>/dev/null || true
	fi
	# The app tree — bun dev, its python bridges, XFOIL graphics and any
	# detached CFD solve shell: every descendant of our TUI process, by pid.
	if [ -n "${BUN_PID:-}" ]; then
		kill_tree "$BUN_PID"
	fi
	# This run's dedicated kitty window: graceful RC close over our unique
	# remote-control socket, then by its exact window pid, then by its
	# invocation-unique class. Nothing else is ever touched.
	kitten @ --to "unix:${SOCK:-/nonexistent}" close-window >/dev/null 2>&1
	if [ -n "${BUN_PID:-}" ]; then
		hyprctl dispatch closewindow "pid:$BUN_PID" >/dev/null 2>&1
	fi
	hyprctl dispatch closewindow "class:^(${CLASS})$" >/dev/null 2>&1
	if [ -n "${ORIG_WS:-}" ]; then
		hyprctl dispatch workspace "$ORIG_WS" >/dev/null 2>&1
	fi
	rollback_publish
	if [ -n "${CAPTURE_ROOT:-}" ] && [ "${CAPTURE_ROOT#"$ROOT_BASE"}" != "$CAPTURE_ROOT" ]; then
		rm -rf -- "$CAPTURE_ROOT"
	fi
}

boot_app() {
	hyprctl dispatch exec "[workspace $WS silent; float; size 1900 1010; move 10 60] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=12 --listen-on unix:$SOCK -e bash -lc 'cd $PROJ && exec env HOME=${CAPTURE_ROOT}/home XDG_CONFIG_HOME=${CAPTURE_ROOT}/config AEROTUI_HOME=${CAPTURE_ROOT}/data AEROTUI_VAULT=${CAPTURE_ROOT}/vault AEROTUI_OUTPUT_DIR=${CAPTURE_ROOT}/output TMPDIR=${CAPTURE_ROOT}/tmp bun run dev 2>${LOG}'" >/dev/null 2>&1
}

wait_window() {
	local deadline="$1" n=0
	while [ "$n" -lt "$deadline" ]; do
		timeout 5s hyprctl clients -j 2>/dev/null | jq -e --arg c "$CLASS" '.[] | select(.class == $c)' >/dev/null 2>&1 && return 0
		sleep 1
		n=$((n + 1))
	done
	return 1
}

wait_for_text() {
	local marker="$1" deadline="$2" n=0
	while [ "$n" -lt "$deadline" ]; do
		timeout 10s kitten @ --to "unix:$SOCK" get-text --ansi=no 2>/dev/null | grep -qF -- "$marker" && return 0
		sleep 1
		n=$((n + 1))
	done
	return 1
}

# Poll until ANY marker appears (success OR failure) — echoes which one won.
wait_for_any() {
	local deadline="$1" n=0 text marker
	shift
	while [ "$n" -lt "$deadline" ]; do
		text="$(timeout 10s kitten @ --to "unix:$SOCK" get-text --ansi=no 2>/dev/null)"
		for marker in "$@"; do
			grep -qF -- "$marker" <<<"$text" && { printf '%s\n' "$marker"; return 0; }
		done
		sleep 1
		n=$((n + 1))
	done
	return 1
}

wait_xfoil_window() {
	local deadline="$1" n=0
	while [ "$n" -lt "$deadline" ]; do
		timeout 5s hyprctl clients -j 2>/dev/null | jq -e '.[] | select(.class | ascii_downcase == "xfoil")' >/dev/null 2>&1 && return 0
		sleep 1
		n=$((n + 1))
	done
	return 1
}

window_geom() {
	timeout 5s hyprctl clients -j 2>/dev/null | jq -r --arg c "$1" '.[] | select(.class == $c) | "\(.at[0]),\(.at[1]) \(.size[0])x\(.size[1])"' | head -1
}

shoot() {
	local name="$1" geom
	geom="$(window_geom "$CLASS")"
	[ -n "$geom" ] || { echo "shoot $name: $CLASS window not found" >&2; return 1; }
	hyprctl dispatch workspace "$WS" >/dev/null 2>&1
	hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1
	sleep 0.5
	timeout 10s grim -g "$geom" "$STAGE/$name.png" || { echo "shoot $name: grim failed" >&2; return 1; }
	echo "shot $STAGE/$name.png"
}

shoot_xfoil() {
	local name="$1" geom
	hyprctl dispatch focuswindow "class:^(xfoil|XFOIL)$" >/dev/null 2>&1
	sleep 0.5
	geom="$(timeout 5s hyprctl clients -j 2>/dev/null | jq -r '.[] | select(.class | ascii_downcase == "xfoil") | "\(.at[0]),\(.at[1]) \(.size[0])x\(.size[1])"' | head -1)"
	[ -n "$geom" ] || { echo "shoot $name: xfoil window not found" >&2; return 1; }
	timeout 10s grim -g "$geom" "$STAGE/$name.png" || { echo "shoot $name: grim failed" >&2; return 1; }
	echo "shot $STAGE/$name.png"
}

# Big-endian IHDR width x height; nonzero only; prints "WxH".
png_dimensions() {
	local path="$1" w1 w2 w3 w4 h1 h2 h3 h4 w h
	read -r w1 w2 w3 w4 h1 h2 h3 h4 <<< "$(od -An -tx1 -j16 -N8 "$path" 2>/dev/null)"
	w=$(( (0x${w1:-0} << 24) | (0x${w2:-0} << 16) | (0x${w3:-0} << 8) | 0x${w4:-0} ))
	h=$(( (0x${h1:-0} << 24) | (0x${h2:-0} << 16) | (0x${h3:-0} << 8) | 0x${h4:-0} ))
	[ "$w" -gt 0 ] && [ "$h" -gt 0 ] || return 1
	printf '%dx%d\n' "$w" "$h"
}

# Valid PNG: 8-byte signature + nonzero IHDR dimensions + min size.
validate_png() {
	local path="$1"
	[ -f "$path" ] || return 1
	[ "$(od -An -tx1 -N8 "$path" 2>/dev/null | tr -d ' \n')" = "89504e470d0a1a0a" ] || return 1
	png_dimensions "$path" >/dev/null || return 1
	[ "$(stat -c %s "$path" 2>/dev/null)" -ge 1024 ]
}

# Exact planned count, no extras, every file a valid PNG, and uniform framing
# across the TUI screenshots (the standalone XFOIL VPLO window is exempt — it
# is its own window with its own size).
validate_stage() {
	local shot name f ref dims
	shopt -s nullglob
	local staged=( "$STAGE"/*.png )
	shopt -u nullglob
	[ "${#staged[@]}" -eq "${#SCREENSHOTS[@]}" ] || { echo "validate: stage has ${#staged[@]} PNGs, planned ${#SCREENSHOTS[@]}" >&2; return 1; }
	ref=""
	for shot in "${SCREENSHOTS[@]}"; do
		[ -f "$STAGE/$shot" ] || { echo "validate: missing staged $shot" >&2; return 1; }
		validate_png "$STAGE/$shot" || { echo "validate: invalid PNG $shot" >&2; return 1; }
		case "$shot" in
			analysis-vplo-overlay.png) continue ;;
		esac
		dims="$(png_dimensions "$STAGE/$shot")" || { echo "validate: no dimensions $shot" >&2; return 1; }
		if [ -z "$ref" ]; then
			ref="$dims"
		elif [ "$dims" != "$ref" ]; then
			echo "validate: framing mismatch $shot ($dims != $ref)" >&2
			return 1
		fi
	done
	for f in "${staged[@]}"; do
		name="$(basename "$f")"
		case " ${SCREENSHOTS[*]} " in
			*" $name "*) ;;
			*) echo "validate: unexpected staged file $name" >&2; return 1 ;;
		esac
	done
}

# Back up every existing destination; rollback restores these (files absent from
# the backup are newly-created outputs the rollback removes instead).
backup_destinations() {
	local shot
	PUB_STARTED=1
	mkdir -p "$BACKUP_DIR" || return 1
	for shot in "${SCREENSHOTS[@]}"; do
		if [ -f "$DEST_DIR/$shot" ]; then
			cp -p -- "$DEST_DIR/$shot" "$BACKUP_DIR/$shot" || return 1
		fi
	done
}

# Same-filesystem temp + atomic rename per file; PUBLISHED only after all land.
publish() {
	local shot tmp
	backup_destinations || { echo "publish: backup failed" >&2; return 1; }
	for shot in "${SCREENSHOTS[@]}"; do
		tmp="$DEST_DIR/.readme-shots-$shot.tmp"
		cp -- "$STAGE/$shot" "$tmp" || { echo "publish: copy failed $shot" >&2; return 1; }
		mv -f -- "$tmp" "$DEST_DIR/$shot" || { rm -f -- "$tmp"; echo "publish: rename failed $shot" >&2; return 1; }
	done
	PUBLISHED=1
	echo "published ${#SCREENSHOTS[@]} screenshots to $DEST_DIR"
}

scenario() {
	local matched
	# Airfoils (tab 1, the boot view): select NACA 2412 — every later view needs
	# a selected airfoil.
	send "/"                       # enter browser search
	send "naca 2412"
	send $'\r'                     # select + lock the airfoil
	sleep 1.5
	shoot airfoils-browser-kitty

	# Command palette (Ctrl+P)
	send $'\x10'
	sleep 1
	shoot command-mode-palette
	send $'\x1b'                   # close the palette
	sleep 0.5

	# Help overlay ('?')
	send "?"
	sleep 1
	shoot help-overlay-navigation
	send "q"                       # close help
	sleep 0.5

	# Design (key 3)
	send "3"
	sleep 1.5
	shoot design-gdes-preview

	# XFOIL polar → in-TUI polar panels on Analysis (key 2)
	send "1"                       # back to Airfoils
	sleep 0.5
	send ":xfoil"                  # bare :xfoil sets the analysis engine to XFOIL
	send $'\r'
	sleep 0.5
	send "p"                       # generate the polar (auto-switches to Analysis)
	matched="$(wait_for_any 180 "Polar complete" "Polar generation failed" "No converged polar points" || true)"
	[ "$matched" = "Polar complete" ] || { echo "polar generation did not complete (marker: ${matched:-timeout})" >&2; return 1; }
	send "2"                       # Analysis (key 2) — the in-TUI polar panels
	sleep 2
	shoot analysis-polar-panels

	# XFOIL VPLO-style polar graphics window (Shift+P)
	send "P"
	wait_xfoil_window 30 || { echo "xfoil graphics window did not appear" >&2; return 1; }
	sleep 3
	# Record the exact XFOIL window pid — cleanup closes exactly this, nothing
	# else — and only if it provably descends from our TUI process.
	XFOIL_PID="$(timeout 5s hyprctl clients -j 2>/dev/null | jq -r '.[] | select(.class | ascii_downcase == "xfoil") | .pid' 2>/dev/null | head -1)"
	if [ -n "${XFOIL_PID:-}" ] && [ -n "${BUN_PID:-}" ] && ! is_descendant "$XFOIL_PID" "$BUN_PID"; then
		echo "note: xfoil window pid $XFOIL_PID is not owned by this run — leaving it alone" >&2
		XFOIL_PID=""
	fi
	shoot_xfoil analysis-vplo-overlay

	# VSP (key 4): create the isolated demo model, then the 3D solid view
	send "4"
	sleep 1
	send "c"                       # Create view
	sleep 0.5
	send "l"                       # focus the main panel
	sleep 0.3
	send $'\r'                     # create the default demo (Sailplane)
	matched="$(wait_for_any 90 "created" "Error:" "OpenVSP not available" || true)"
	case "$matched" in
		created) ;;
		*) echo "vsp demo creation did not finish (marker: ${matched:-timeout})" >&2; return 1 ;;
	esac
	send "l"                       # focus the 3D model view (solid-shaded default)
	sleep 2
	shoot vsp-3d-solid

	# CFD (key 5): solve the isolated case, then flow field + streamlines + glyphs
	send "5"
	sleep 1
	send "r"                       # run the RANS solve (case under AEROTUI_HOME)
	matched="$(wait_for_any "${AEROTUI_CFD_DEADLINE:-900}" "CFD done" "CFD failed" "CFD run cancelled" "OpenFOAM not" || true)"
	[ "$matched" = "CFD done" ] || { echo "cfd solve did not finish (marker: ${matched:-timeout})" >&2; return 1; }
	sleep 1
	send "f"                       # cycle to the flow (volume) view
	sleep 3
	send "s"                       # streamlines
	sleep 3
	send "g"                       # glyphs
	sleep 3
	shoot cfd-field-streamlines-glyphs
}

run_capture() {
	ROOT_BASE="${AEROTUI_SHOTS_ROOT:-${TMPDIR:-/tmp}}"
	[ -d "$ROOT_BASE" ] || die "capture root base does not exist: $ROOT_BASE"
	case "$ROOT_BASE" in
		*" "*) die "capture root base must not contain spaces: $ROOT_BASE" ;;
	esac
	CAPTURE_ROOT="$(mktemp -d "$ROOT_BASE/aerotui-shots-XXXXXX")" || die "cannot create capture root"
	# Trap as early as possible so a failure right after mktemp still cleans up.
	trap cleanup EXIT
	trap 'exit 1' INT TERM
	STAGE="$CAPTURE_ROOT/stage"
	BACKUP_DIR="$CAPTURE_ROOT/backup"
	SOCK="$CAPTURE_ROOT/kitty.sock"
	LOG="$CAPTURE_ROOT/logs/app-stderr.log"
	mkdir -p "$STAGE" "$BACKUP_DIR" "$CAPTURE_ROOT/home" "$CAPTURE_ROOT/config" "$CAPTURE_ROOT/data" "$CAPTURE_ROOT/vault" "$CAPTURE_ROOT/output" "$CAPTURE_ROOT/tmp" "$CAPTURE_ROOT/logs"
	DEST_DIR="$PROJ/docs/assets/screenshots"
	[ -d "$DEST_DIR" ] || die "destination directory missing: $DEST_DIR"
	ORIG_WS="$(timeout 5s hyprctl activeworkspace -j 2>/dev/null | jq -r '.id' 2>/dev/null)"
	echo "capture root: $CAPTURE_ROOT"
	boot_app
	wait_window 30 || die "app window did not appear (class $CLASS)"
	hyprctl dispatch workspace "$WS" >/dev/null 2>&1
	sleep 0.5
	hyprctl dispatch focuswindow "class:^(${CLASS})$" >/dev/null 2>&1
	hyprctl dispatch fullscreen 1 >/dev/null 2>&1
	wait_for_text "Airfoils" 45 || { echo "TUI did not render" >&2; tail_app_log; return 1; }
	BUN_PID="$(timeout 5s hyprctl clients -j 2>/dev/null | jq -r --arg c "$CLASS" '.[] | select(.class == $c) | .pid' 2>/dev/null | head -1)"
	scenario || { tail_app_log; return 1; }
	validate_stage || return 1
	publish || return 1
	echo "capture complete"
}

send() { kitten @ --to "unix:$SOCK" send-text -- "$1" >/dev/null 2>&1; }

case "${1:-}" in
	--check) check_prereqs; exit $? ;;
	"") run_capture ;;
	*) usage; exit 2 ;;
esac