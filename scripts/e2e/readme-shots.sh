#!/usr/bin/env bash
# README screenshot harness — isolated + complete.
#
# Captures every README-referenced screenshot of the live AeroTUI in a dedicated
# Hyprland workspace, from a fully isolated session: one unique CAPTURE_ROOT
# (under ${AEROTUI_SHOTS_ROOT:-${TMPDIR:-/tmp}}) holds the child HOME,
# XDG_CONFIG_HOME, AEROTUI_HOME, AEROTUI_VAULT, AEROTUI_OUTPUT_DIR, TMPDIR
# (neuralfoil socket), logs, the kitty remote-control socket, the generated
# VSP/CFD state, backups and staging. PNGs are staged, validated (uniform TUI
# framing included), and published failure-safely (per-directory lock, backup +
# rollback) into docs/assets/screenshots.
#
# Hyprland is driven through the Lua dispatch API (hl.dsp.*) — the string
# dispatchers were removed in 0.54. No fullscreen is ever used: the VPLO window
# must be visible above the Kitty, and framing comes from the fixed float
# geometry plus the stage's uniform-dimension gate.
#
# Modes:
#   --plan     print the planned screenshot basenames (full set), one per line;
#              no side effects
#   --plan-3d  print the VSP + CFD subset basenames, one per line; no side
#              effects
#   --3d       capture only the VSP + CFD screenshots (selective mode — the two
#              shots a README refresh needs)
#   --check    non-mutating prerequisite probe (Hyprland session + dispatch API,
#              kitty remote control, grim, jq, XFOIL + X11 display, OpenVSP,
#              OpenFOAM, Bun, PNG-validation helpers)
#   --plan-layout  list routine layout captures without touching the desktop
#   --check-layout  probe only the terminal capture dependencies
#   --layout   drive all eight tabs, CFD editing, help and commands at four
#              terminal sizes; retain PNGs/text/logs under scripts/e2e/out/.
#              Does not run solvers or publish README images.
#   --layout-compiled  same layout checks using the existing ./aerotui executable
#              from `bun run build`; records its SHA-256 with the captures.
#   (no args)  full capture + publish — run only when away from the desktop; the
#              session owns workspace 5 and closes only its own windows.
set -uo pipefail

PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# Canonical README screenshot set — declared ONCE as FULL_SCREENSHOTS; --plan
# prints exactly this and a staged capture must produce exactly this set. The
# active manifest (SCREENSHOTS) defaults to the full set; --3d swaps in the
# VSP + CFD subset (THREE_D_SCREENSHOTS). Every stage that touches the
# destination iterates the ACTIVE manifest, so a selective run validates,
# backs up, publishes, and rolls back only its own shots and leaves every
# other destination file untouched.
FULL_SCREENSHOTS=(
	airfoils-browser-kitty.png
	analysis-polar-panels.png
	analysis-vplo-overlay.png
	cfd-field-streamlines-glyphs.png
	command-mode-palette.png
	design-gdes-preview.png
	help-overlay-navigation.png
	vsp-3d-solid.png
)

# VSP + CFD only — the two screenshots a README refresh needs; the --3d /
# --plan-3d manifest.
THREE_D_SCREENSHOTS=(
	cfd-field-streamlines-glyphs.png
	vsp-3d-solid.png
)

SCREENSHOTS=("${FULL_SCREENSHOTS[@]}")
CAPTURE_MODE=full
COMPILED_LAYOUT=0
LAYOUT_SIZES=(160x50 120x40 100x30 80x24)
LAYOUT_VIEWS=(airfoils analysis design vsp vsp-details cfd vault chat chat-main-page chat-details chat-providers git cfd-edit cfd-last help help-page guide commands learn-reader learn-image learn-equation)

plan_layout() {
	local size view
	for size in "${LAYOUT_SIZES[@]}"; do
		for view in "${LAYOUT_VIEWS[@]}"; do
			printf '%s-%s.png\n' "$size" "$view"
		done
	done
}

# Dispatch for the plan modes lives above every side-effecting statement, so
# a plan path can never touch the desktop, the filesystem, or the repo. --3d
# only SELECTS the subset manifest (no exit) — the capture dispatch at the
# bottom routes it like the no-argument full mode.
case "${1:-}" in
	--plan) printf '%s\n' "${FULL_SCREENSHOTS[@]}"; exit 0 ;;
	--plan-3d) printf '%s\n' "${THREE_D_SCREENSHOTS[@]}"; exit 0 ;;
	--plan-layout) plan_layout; exit 0 ;;
	--layout) CAPTURE_MODE=layout ;;
	--layout-compiled) CAPTURE_MODE=layout; COMPILED_LAYOUT=1 ;;
	--3d) SCREENSHOTS=("${THREE_D_SCREENSHOTS[@]}"); CAPTURE_MODE=3d ;;
	*) : ;;
esac

WS=5
# Invocation-unique window class: every selector (wait, focus, geometry, close)
# targets exactly this run — never a constant that could hit another/stale run.
CLASS="aerotui-shots-$$"
CLEANED=0
PUB_STARTED=0
PUBLISHED=0
MISSING=0
TMP_FILES=()

die() { echo "readme-shots: $*" >&2; exit 1; }
usage() { echo "usage: readme-shots.sh [--plan|--plan-3d|--3d|--check|--plan-layout|--check-layout|--layout|--layout-compiled]" >&2; }

tail_app_log() { tail -20 "$LOG" 2>/dev/null || true; }

# Bounded dump of the ISOLATED capture state — the app window's current text
# over the capture's own kitty socket, then the app stderr log. Called only on
# scenario failure (before cleanup) so a second failure is diagnosable; never
# on success paths, never touches the desktop or the repo.
dump_screen() {
	{ echo "--- TUI text (capture root ${CAPTURE_ROOT:-none}) ---"
	  timeout 10s kitten @ --to "unix:${SOCK:-/nonexistent}" get-text --ansi=no 2>/dev/null || echo "(get-text unavailable)"
	  echo "--- app stderr ---"
	  tail_app_log
	} >&2
}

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

# Non-mutating: probes only — no captures, no directories, no repo writes, and
# nothing that launches or controls the desktop.
#
# Resolve the interpreter the OpenVSP bridge would use, BEFORE any HOME
# isolation: AEROTUI_PYTHON override wins, else the python3 on PATH (the app's
# system branch — version-manager dirs under the real home are hidden once
# HOME is isolated, so the app itself falls back to PATH python3).
resolve_python() {
	if [ -n "${AEROTUI_PYTHON:-}" ]; then
		command -v "$AEROTUI_PYTHON" 2>/dev/null || printf '%s\n' "$AEROTUI_PYTHON"
	elif command -v python3 >/dev/null 2>&1; then
		command -v python3
	fi
}

# The OpenVSP dependency library (libcminpack) lives under the ORIGINAL home's
# ~/.local/lib — resolved before isolation; inherited LD_LIBRARY_PATH is kept.
resolve_library_path() {
	local lib="${HOME}/.local/lib"
	printf '%s' "$lib"
	[ -n "${LD_LIBRARY_PATH:-}" ] && printf ':%s' "$LD_LIBRARY_PATH"
}

check_layout_prereqs() {
	probe "hyprctl (Hyprland session)" hyprctl activeworkspace
	probe "Hyprland dispatch API (hl.dsp)" hyprctl dispatch 'hl.dsp.no_op()'
	local tool
	for tool in kitty kitten grim jq bun od stat; do
		probe "$tool" command -v "$tool"
	done
	[ "$MISSING" = "0" ]
}

check_prereqs() {
	probe "hyprctl (Hyprland session)" hyprctl activeworkspace
	probe "Hyprland dispatch API (hl.dsp)" hyprctl dispatch 'hl.dsp.no_op()'
	probe "kitty" command -v kitty
	probe "kitten (remote control)" command -v kitten
	probe "grim" command -v grim
	probe "jq" command -v jq
	probe "xfoil" command -v xfoil
	probe "bun" command -v bun
	probe "od (PNG validation)" command -v od
	probe "stat (PNG validation)" command -v stat
	# The scripted VSP screenshot drives TUI demo creation through the Python
	# API and the in-TUI solid renderer — the standalone GUI binary is never
	# launched, so its absence is optional, never a missing prerequisite.
	if command -v vsp >/dev/null 2>&1; then
		echo "ok: OpenVSP GUI (vsp) — optional (capture uses the Python API renderer)"
	else
		echo "note: OpenVSP GUI (vsp) not found — optional (capture uses the Python API renderer)"
	fi
	# Write-resistant import preflight of the module the bridge actually
	# imports (`import openvsp` — the retired `vsp` import is not used by the
	# app): a compatible interpreter resolved like the bridge, the libcminpack
	# library path from the ORIGINAL home, and no bytecode cache or user
	# HOME/cache writes — nothing created by --check.
	local vsp_py
	vsp_py="$(resolve_python)"
	if [ -n "$vsp_py" ]; then
		probe "OpenVSP Python API (openvsp module)" env -i HOME=/nonexistent PYTHONDONTWRITEBYTECODE=1 LD_LIBRARY_PATH="$(resolve_library_path)" "$vsp_py" -B -c "import openvsp"
	else
		echo "MISSING: OpenVSP Python API (no compatible python3 for the openvsp module)"
		MISSING=1
	fi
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

# /proc/<pid>/stat field 22 (starttime, clock ticks since boot); empty when the
# process is gone or unreadable. Identity proof: a reused pid has a new start.
proc_starttime() {
	local pid="$1" stat rest fields
	stat="$(cat /proc/"$pid"/stat 2>/dev/null)" || return 1
	rest="${stat##*) }"      # drop comm (parenthesised, may contain spaces)
	read -ra fields <<< "$rest"
	[ "${#fields[@]}" -gt 19 ] || return 1
	printf '%s\n' "${fields[19]}"
}

# Is $1 (pid) a descendant of $2 (pid)? Walks parent chains in /proc, bounded
# to 32 hops so a corrupt chain cannot loop. Never matches by name.
is_descendant() {
	local child="$1" ancestor="$2" stat rest ppid i=0
	while [ -n "$child" ] && [ "$child" != "0" ] && [ "$child" != "1" ] && [ "$i" -lt 32 ]; do
		[ "$child" = "$ancestor" ] && return 0
		stat="$(cat /proc/"$child"/stat 2>/dev/null)" || return 1
		rest="${stat##*) }"
		rest="${rest#* }"      # drop state (field 3)
		ppid="${rest%% *}"     # field 4 = ppid
		[ -z "$ppid" ] && return 1
		child="$ppid"
		i=$((i + 1))
	done
	return 1
}

kill_tree() {
	local pid="$1" child
	for child in $(pgrep -P "$pid" 2>/dev/null || true); do
		kill_tree "$child"
	done
	kill -TERM -- "$pid" 2>/dev/null || true
}

# --- Hyprland >= 0.54 Lua dispatch API (string dispatchers are gone). ---
dsp_workspace() { hyprctl dispatch "hl.dsp.focus({ workspace = \"$1\" })" >/dev/null 2>&1; }
dsp_exec() { hyprctl dispatch "hl.dsp.exec_cmd(\"$1\")" >/dev/null 2>&1; }
# $1 = lua action using `w` (an HL.Window), $2 = window address. The address is
# the window's exact identity — a stale/reused pid resolves to nothing and the
# action silently no-ops.
dsp_window() {
	hyprctl dispatch "(function() local ws = hl.get_windows(); for _, w in ipairs(ws) do if w.address == \"$2\" then return $1 end end end)()" >/dev/null 2>&1
}

window_address() {
	# $1 = client pid -> .address (or empty)
	timeout 5s hyprctl clients -j 2>/dev/null | jq -r --argjson p "$1" '.[] | select(.pid == $p) | .address' | head -1
}

focus_window_pid() {
	local pid="$1" addr
	addr="$(window_address "$pid")"
	[ -n "$addr" ] || return 1
	dsp_window "hl.dsp.focus({ window = w })" "$addr"
}

rollback_publish() {
	local shot tmp
	[ "${PUB_STARTED:-0}" = "1" ] && [ "${PUBLISHED:-0}" != "1" ] || return 0
	for shot in "${SCREENSHOTS[@]}"; do
		if [ -f "$BACKUP_DIR/$shot" ]; then
			# Symlink-safe restore: remove the destination, then re-copy the
			# original (cp -a preserves links).
			rm -f -- "$DEST_DIR/$shot" 2>/dev/null || true
			cp -a -- "$BACKUP_DIR/$shot" "$DEST_DIR/$shot" 2>/dev/null || true
		elif [ -f "$DEST_DIR/$shot" ]; then
			rm -f -- "$DEST_DIR/$shot" 2>/dev/null || true
		fi
	done
	# Remove exactly the temps this run created — never a shared glob.
	for tmp in "${TMP_FILES[@]:-}"; do
		rm -f -- "$tmp" 2>/dev/null || true
	done
	echo "rollback: restored originals, removed newly-created outputs" >&2
}

# Is lock token $1 ("pid:starttime") still held by a live, same-identity
# process? A dead pid OR a reused pid (new start time) makes it stale.
lock_owner_alive() {
	local pid="${1%%:*}" start="${1#*:}"
	[ -n "$pid" ] && [ -n "$start" ] || return 1
	[ "$(proc_starttime "$pid")" = "$start" ]
}

acquire_publish_lock() {
	# Atomic symlink token, taken only after stage validation. `ln -s` creates
	# the lock WITH its full owner token in one step — there is no pid-less
	# intermediate state a SIGKILL could strand. A live same-identity owner
	# fails the run; a stale token (dead/reused owner) is reclaimed only after
	# being rechecked immediately before removal, so a lock replaced by another
	# run is never deleted. Regular-file/directory collisions fail safely.
	local attempt cur
	[ -n "${LOCK_TOKEN:-}" ] || { echo "publish: cannot build lock token" >&2; return 1; }
	for attempt in 1 2; do
		# Refuse non-symlink collisions BEFORE ln: a directory destination
		# would make ln -s create a stray entry inside it instead of failing.
		if [ ! -L "$LOCK_PATH" ] && [ -e "$LOCK_PATH" ]; then
			if [ -d "$LOCK_PATH" ]; then
				echo "publish: $LOCK_PATH is a directory — refusing to touch it" >&2
			else
				echo "publish: $LOCK_PATH exists but is not a symlink — refusing to remove it" >&2
			fi
			return 1
		fi
		if ln -s "$LOCK_TOKEN" "$LOCK_PATH" 2>/dev/null; then
			if [ -L "$LOCK_PATH" ]; then
				return 0
			fi
			# A directory appeared between the check and ln — ln created a
			# stray entry inside it. Remove exactly our entry and report.
			rm -f -- "$LOCK_PATH/$LOCK_TOKEN" 2>/dev/null || true
			echo "publish: $LOCK_PATH became a directory — refusing to touch it" >&2
			return 1
		fi
		if [ -L "$LOCK_PATH" ]; then
			cur="$(readlink "$LOCK_PATH" 2>/dev/null || true)"
			if [ -n "$cur" ] && ! lock_owner_alive "$cur"; then
				# Recheck the token immediately before removal: if another run
				# reclaimed in between, the readlink no longer matches and the
				# symlink is left alone.
				if [ "$(readlink "$LOCK_PATH" 2>/dev/null || true)" = "$cur" ]; then
					rm -f -- "$LOCK_PATH" 2>/dev/null || true
					continue
				fi
			fi
			echo "publish: another capture holds $LOCK_PATH (token ${cur:-<empty>})" >&2
			return 1
		fi
		echo "publish: $LOCK_PATH exists but is not a symlink — refusing to remove it" >&2
		return 1
	done
	echo "publish: could not acquire $LOCK_PATH" >&2
	return 1
}

release_publish_lock() {
	# Remove the lock only when its current token is exactly this run's token.
	if [ -n "${LOCK_TOKEN:-}" ] && [ -n "${LOCK_PATH:-}" ] && [ -L "$LOCK_PATH" ] && [ "$(readlink "$LOCK_PATH" 2>/dev/null || true)" = "$LOCK_TOKEN" ]; then
		rm -f -- "$LOCK_PATH"
	fi
}

cleanup() {
	[ "$CLEANED" = "1" ] && return 0
	CLEANED=1
	# The owned XFOIL window, closed by its recorded identity (see scenario).
	close_owned_xfoil
	# Graceful close of this run's kitty over its unique remote-control socket.
	kitten @ --to "unix:${SOCK:-/nonexistent}" close-window >/dev/null 2>&1
	# The app tree (bun dev, bridges, XFOIL graphics, detached CFD solve shell)
	# — only if the pid still has this run's identity; a reused pid is never
	# signalled or closed.
	if [ -n "${BUN_PID:-}" ] && [ -n "${BUN_START:-}" ] && [ "$(proc_starttime "$BUN_PID")" = "$BUN_START" ]; then
		kill_tree "$BUN_PID"
		dsp_window "hl.dsp.window.close({ window = w })" "$(window_address "$BUN_PID")"
	fi
	if [ -n "${ORIG_WS:-}" ]; then
		dsp_workspace "$ORIG_WS"
	fi
	rollback_publish
	release_publish_lock
	# Keep review evidence (including failures) outside the disposable app home.
	if [ -n "${LAYOUT_OUTPUT:-}" ] && [ -f "${LOG:-/nonexistent}" ]; then
		cp -- "$LOG" "$LAYOUT_OUTPUT/app-stderr.log"
	fi
	if [ -n "${CAPTURE_ROOT:-}" ] && [ "${CAPTURE_ROOT#"$ROOT_BASE"}" != "$CAPTURE_ROOT" ]; then
		rm -rf -- "$CAPTURE_ROOT"
	fi
}

boot_app() {
	local font_size=12
	local launch="bun run dev" app_cwd="$PROJ"
	if [ "$COMPILED_LAYOUT" = "1" ]; then
		launch="$PROJ/aerotui"
		app_cwd="$CAPTURE_ROOT/output"
	fi
	[ "$CAPTURE_MODE" != "layout" ] || font_size=10
	# The OpenVSP bridge needs libcminpack from the ORIGINAL home's
	# ~/.local/lib: resolved here (before isolation) and carried into the child
	# via LD_LIBRARY_PATH (inherited path preserved); all AeroTUI data paths
	# stay under the isolated CAPTURE_ROOT. TMPDIR is the short capture temp
	# subdir (t) — stock XFOIL's LOAD truncates the filename at 64 characters
	# (CHARACTER*64 FNAME in XFOIL.INC), silently failing a longer path. The
	# exec rule overrides compositor alpha after ordinary user/Omarchy rules.
	dsp_exec "[workspace $WS silent; float; size 1900 1010; move 10 60; opacity 1 override 1 override 1 override] kitty --class $CLASS -o allow_remote_control=yes -o confirm_os_window_close=0 -o font_size=$font_size -o background_opacity=1.0 --listen-on unix:$SOCK -e bash -lc 'cd $app_cwd && exec env HOME=${CAPTURE_ROOT}/home XDG_CONFIG_HOME=${CAPTURE_ROOT}/config AEROTUI_HOME=${CAPTURE_ROOT}/data AEROTUI_VAULT=${CAPTURE_ROOT}/vault AEROTUI_OUTPUT_DIR=${CAPTURE_ROOT}/output TMPDIR=${CAPTURE_ROOT}/t LD_LIBRARY_PATH=$(resolve_library_path) $launch 2>${LOG}'"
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

# xfoil-class window on THIS capture workspace whose pid provably descends from
# our TUI process — anything else is rejected.
xfoil_window_pid() {
	local pid
	pid="$(timeout 5s hyprctl clients -j 2>/dev/null | jq -r --argjson w "$WS" '.[] | select((.class | ascii_downcase) == "xfoil") | select(.workspace.id == $w) | .pid' 2>/dev/null | head -1)"
	[ -n "$pid" ] || return 1
	[ -n "${BUN_PID:-}" ] || return 1
	is_descendant "$pid" "$BUN_PID" || return 1
	printf '%s\n' "$pid"
}

wait_xfoil_window() {
	local deadline="$1" n=0
	while [ "$n" -lt "$deadline" ]; do
		xfoil_window_pid >/dev/null 2>&1 && return 0
		sleep 1
		n=$((n + 1))
	done
	return 1
}

window_geom() {
	timeout 5s hyprctl clients -j 2>/dev/null | jq -r --arg c "$1" '.[] | select(.class == $c) | "\(.at[0]),\(.at[1]) \(.size[0])x\(.size[1])"' | head -1
}

shoot() {
	local name="$1" addr geom
	# Every TUI shot requires the app process to still be this run's process.
	[ -n "${BUN_PID:-}" ] && [ -n "${BUN_START:-}" ] && [ "$(proc_starttime "$BUN_PID")" = "$BUN_START" ] || { echo "shoot $name: app process identity lost" >&2; return 1; }
	addr="$(window_address "$BUN_PID")"
	[ -n "$addr" ] || { echo "shoot $name: $CLASS window not found" >&2; return 1; }
	dsp_workspace "$WS"
	dsp_window "hl.dsp.focus({ window = w })" "$addr"
	sleep 0.5
	geom="$(window_geom "$CLASS")"
	[ -n "$geom" ] || { echo "shoot $name: $CLASS geometry not found" >&2; return 1; }
	timeout 10s grim -g "$geom" "$STAGE/$name.png" || { echo "shoot $name: grim failed" >&2; return 1; }
	echo "shot $STAGE/$name.png"
}

# Revalidates ownership + identity immediately before focus/capture; refuses
# unrelated or recycled XFOIL windows.
shoot_xfoil() {
	local name="$1" pid="$2" start="$3" addr geom
	[ "$(proc_starttime "$pid")" = "$start" ] || { echo "shoot $name: xfoil pid $pid identity changed — skipped" >&2; return 1; }
	is_descendant "$pid" "${BUN_PID:-}" || { echo "shoot $name: xfoil pid $pid no longer owned — skipped" >&2; return 1; }
	addr="$(window_address "$pid")"
	[ -n "$addr" ] || { echo "shoot $name: xfoil window address not found" >&2; return 1; }
	dsp_window "hl.dsp.focus({ window = w })" "$addr"
	sleep 0.5
	geom="$(timeout 5s hyprctl clients -j 2>/dev/null | jq -r --argjson w "$WS" --argjson p "$pid" '.[] | select(.pid == $p) | select(.workspace.id == $w) | "\(.at[0]),\(.at[1]) \(.size[0])x\(.size[1])"' 2>/dev/null | head -1)"
	[ -n "$geom" ] || { echo "shoot $name: xfoil geometry not found on workspace $WS" >&2; return 1; }
	timeout 10s grim -g "$geom" "$STAGE/$name.png" || { echo "shoot $name: grim failed" >&2; return 1; }
	echo "shot $STAGE/$name.png"
}

# Close exactly the XFOIL window this run recorded — identity-checked, by its
# exact address. Resets so neither the trap nor a later call closes it twice.
close_owned_xfoil() {
	if [ -n "${XFOIL_PID:-}" ] && [ -n "${XFOIL_START:-}" ] && [ "$(proc_starttime "$XFOIL_PID")" = "$XFOIL_START" ]; then
		dsp_window "hl.dsp.window.close({ window = w })" "$(window_address "$XFOIL_PID")"
		kill -TERM -- "$XFOIL_PID" 2>/dev/null || true
	fi
	XFOIL_PID=""
	XFOIL_START=""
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

# Back up every existing destination with cp -a (symlink originals preserved);
# rollback restores them after removing the destination.
backup_destinations() {
	local shot
	PUB_STARTED=1
	mkdir -p "$BACKUP_DIR" || return 1
	for shot in "${SCREENSHOTS[@]}"; do
		if [ -f "$DEST_DIR/$shot" ]; then
			cp -a -- "$DEST_DIR/$shot" "$BACKUP_DIR/$shot" || return 1
		fi
	done
}

# Same-filesystem temp + atomic rename per file; temps are invocation-unique
# and tracked exactly; PUBLISHED only after all land.
publish() {
	local shot tmp
	backup_destinations || { echo "publish: backup failed" >&2; return 1; }
	for shot in "${SCREENSHOTS[@]}"; do
		tmp="$DEST_DIR/.readme-shots-$$-$shot.tmp"
		cp -- "$STAGE/$shot" "$tmp" || { echo "publish: copy failed $shot" >&2; return 1; }
		TMP_FILES+=("$tmp")
		mv -f -- "$tmp" "$DEST_DIR/$shot" || { echo "publish: rename failed $shot" >&2; return 1; }
	done
	PUBLISHED=1
	echo "published ${#SCREENSHOTS[@]} screenshots to $DEST_DIR"
}

scenario() {
	local matched
	# Airfoils (tab 1, the boot view): select NACA 2412 — every later view needs
	# a selected airfoil. Each step waits on a RENDERED marker so the key bytes
	# cannot outrun the UI: '/' opens the search, a targeted bounded delay lets
	# the input mount, and a Backspace (DEL 0x7f) clears the '/' that the
	# mounting input can retain as its value — the placeholder then proves the
	# input is mounted AND empty before the query is typed. The lower-case query
	# echo must show every character landed, the exact upper-case result must be
	# rendered before Enter/select (the debounced filter lags the keystrokes),
	# and after Enter the committed locked row + cleared search must remain
	# visible before the shot.
	send "/"                       # enter browser search
	sleep 0.5                      # let the search input mount (targeted, bounded)
	send $'\x7f'                   # clear the '/' the mounting input can retain
	wait_for_text "Search airfoils..." 15 || { echo "search input did not become ready" >&2; return 1; }
	send "naca 2412"
	wait_for_text "naca 2412" 15 || { echo "query did not land in the search input" >&2; return 1; }
	wait_for_text "NACA 2412" 30 || { echo "no rendered NACA 2412 result" >&2; return 1; }
	sleep 0.3                      # let the debounced filter + highlight settle
	send $'\r'                     # select + lock the airfoil
	wait_for_text "◆ NACA 2412 [naca]" 15 || { echo "selection did not lock NACA 2412" >&2; return 1; }
	wait_for_text "/ to search..." 15 || { echo "search did not clear after select" >&2; return 1; }
	sleep 0.5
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

	# XFOIL polar → in-TUI polar panels on Analysis (key 2). A bounded reliable
	# alpha range (-2..12 step 1 → 15 points) keeps the sweep fast, and both the
	# range and the XFOIL engine are confirmed by their exact status text before
	# the polar key. Completion is polled on BOTH the transient status ("Polar
	# complete", auto-cleared after 5s) and the durable Analysis-tab polar info
	# ("CL_max:").
	send "1"                       # back to Airfoils
	sleep 0.5
	send ":set alpha -2 12 1"
	send $'\r'
	wait_for_text "Alpha: -2 to 12 (step 1)" 15 || { echo "alpha range not applied" >&2; return 1; }
	send ":xfoil"                  # bare :xfoil sets the analysis engine to XFOIL
	send $'\r'
	wait_for_text "Engine = xfoil" 15 || { echo "xfoil engine not applied" >&2; return 1; }
	send "p"                       # generate the polar (auto-switches to Analysis)
	matched="$(wait_for_any 180 "Polar complete" "CL_max:" "Polar generation failed" "No converged polar points" || true)"
	case "$matched" in
		"Polar complete"|"CL_max:") ;;
		*) echo "polar generation did not complete (marker: ${matched:-timeout})" >&2; return 1 ;;
	esac
	send "2"                       # Analysis (key 2) — the in-TUI polar panels
	sleep 2
	shoot analysis-polar-panels

	# XFOIL VPLO-style polar graphics window (Shift+P): discover only a window
	# on this workspace owned by our TUI, record pid + start time, then capture
	# and close it so later TUI shots keep consistent framing.
	send "P"
	wait_xfoil_window 30 || { echo "xfoil graphics window did not appear" >&2; return 1; }
	XFOIL_PID="$(xfoil_window_pid)"
	[ -n "$XFOIL_PID" ] || { echo "xfoil window not owned by this run" >&2; return 1; }
	XFOIL_START="$(proc_starttime "$XFOIL_PID")"
	[ -n "$XFOIL_START" ] || { echo "cannot read xfoil process start time" >&2; return 1; }
	sleep 2
	if ! shoot_xfoil analysis-vplo-overlay "$XFOIL_PID" "$XFOIL_START"; then
		echo "note: vplo capture failed — continuing so later shots recover" >&2
	fi
	close_owned_xfoil
	dsp_workspace "$WS"

	# VSP (key 4): create the isolated demo model, then the 3D solid view.
	# Durable completion marker: the wireframe view header ("model geometry").
	capture_vsp || return 1

	# CFD (key 5): solve the isolated case, then flow field + streamlines +
	# glyphs. Durable completion marker: the results panel ("L/D = "). The
	# default deadline stays comfortably below Task 7's 900s outer timeout.
	capture_cfd || return 1
}

# VSP (key 4): create the isolated demo model, then the 3D solid view.
# Durable completion marker: the wireframe view header ("model geometry").
capture_vsp() {
	local matched
	send "4"
	sleep 1
	send "c"                       # Create view
	sleep 0.5
	send "l"                       # focus the main panel
	sleep 0.3
	send $'\r'                     # create the default demo (Sailplane)
	matched="$(wait_for_any 90 "created" "model geometry" "Error:" "OpenVSP not available" || true)"
	case "$matched" in
		created|"model geometry") ;;
		*) echo "vsp demo creation did not finish (marker: ${matched:-timeout})" >&2; return 1 ;;
	esac
	send "l"                       # focus the 3D model view (solid-shaded default)
	sleep 2
	shoot vsp-3d-solid
}

# CFD (key 5): solve the isolated case, then flow field + streamlines +
# glyphs. Durable completion marker: the results panel ("L/D = "). The
# default deadline stays comfortably below Task 7's 900s outer timeout.
capture_cfd() {
	local matched
	send "5"
	sleep 1
	send "r"                       # run the RANS solve (case under AEROTUI_HOME)
	matched="$(wait_for_any "${AEROTUI_CFD_DEADLINE:-480}" "CFD done" "L/D = " "CFD failed" "CFD run cancelled" "OpenFOAM not" || true)"
	case "$matched" in
		"CFD done"|"L/D = ") ;;
		*) echo "cfd solve did not finish (marker: ${matched:-timeout})" >&2; return 1 ;;
	esac
	sleep 1
	send "f"                       # cycle to the flow (volume) view
	sleep 3
	send "s"                       # streamlines
	sleep 3
	send "g"                       # glyphs
	sleep 3
	shoot cfd-field-streamlines-glyphs
}

# Selective mode: exactly the VSP + CFD helpers — no Airfoils, Design, polar,
# or native XFOIL steps. The first-run session restores NACA 2412
# (src/tui/session.ts FIRST_RUN_SESSION → App.tsx), so the durable rendered
# marker gates that restore BEFORE any VSP work — no keys, search, or analysis
# are sent on this path.
scenario_3d() {
	wait_for_text "NACA 2412" 45 || { echo "default airfoil did not restore" >&2; return 1; }
	capture_vsp || return 1
	capture_cfd || return 1
}

# Dispatch the mode's scenario so run_capture keeps exactly ONE failure-path
# diagnostic call site.
run_scenario() {
	if [ "$CAPTURE_MODE" = "layout" ]; then
		scenario_layout
	elif [ "$CAPTURE_MODE" = "3d" ]; then
		scenario_3d
	else
		scenario
	fi
}

resize_layout() {
	local size="$1" cols="${1%x*}" rows="${1#*x}" n actual c r w h dx dy addr
	# Wayland compositors may ignore client resize requests. Resize the owned
	# float through Hyprland, then verify Kitty's actual cell grid. Feedback
	# accounts for the user's font, scaling and padding without guessing sizes.
	# https://wiki.hypr.land/configuring/core/binds/submaps/
	addr="$(window_address "$BUN_PID")"
	[ -n "$addr" ] || return 1
	for n in {1..10}; do
		actual="$(timeout 5s kitten @ --to "unix:$SOCK" ls | jq -r '.[0].tabs[0].windows[0] | "\(.columns)x\(.lines)"')"
		[ "$actual" = "$size" ] && { sleep 0.5; return 0; }
		[[ "$actual" =~ ^[1-9][0-9]*x[1-9][0-9]*$ ]] || return 1
		c="${actual%x*}"; r="${actual#*x}"
		read -r w h <<< "$(timeout 5s hyprctl clients -j | jq -r --arg c "$CLASS" '.[] | select(.class == $c) | "\(.size[0]) \(.size[1])"')"
		[ -n "$w" ] && [ -n "$h" ] || return 1
		dx=$(( (cols - c) * (w / c) )); dy=$(( (rows - r) * (h / r) ))
		dsp_window "hl.dsp.window.resize({ x = $dx, y = $dy, relative = true, window = w })" "$addr" || return 1
		sleep 0.5
	done
	echo "resize: requested $size but terminal reports $actual" >&2
	return 1
}

layout_shot() {
	local name="$1"
	shoot "$name" || return 1
	validate_png "$STAGE/$name.png" || return 1
	timeout 10s kitten @ --to "unix:$SOCK" get-text --ansi=no > "$STAGE/$name.txt" || return 1
	printf '%s\t%s\n' "$name.png" "$(png_dimensions "$STAGE/$name.png")" >> "$STAGE/captures.tsv"
}

scenario_layout() {
	local size tab key attempt
	printf 'screenshot\tpixels\n' > "$STAGE/captures.tsv"
	for size in "${LAYOUT_SIZES[@]}"; do
		resize_layout "$size" || return 1
		key=0
		for tab in airfoils analysis design vsp cfd vault chat git; do
			key=$((key + 1))
			send $'\x1b'
			sleep 0.2
			send "$key"
			# The status bar names the ACTIVE tab; merely seeing a tab label in
			# the header cannot prove the shortcut opened the correct view.
			wait_for_text "[$tab]" 15 || { echo "tab $key did not open $tab" >&2; return 1; }
			if [ "$tab" = "cfd" ]; then
				wait_for_any 30 "✓ OpenFOAM" "✗ not detected" >/dev/null || return 1
			elif [ "$tab" = "vsp" ]; then
				wait_for_text "OpenVSP setup" 15 || return 1
				wait_for_any 30 "Python API:" "Press r to check status" >/dev/null || return 1
			elif [ "$tab" = "vault" ]; then
				wait_for_text "No polars stored" 15 || { echo "fresh vault is not empty" >&2; return 1; }
			fi
			layout_shot "$size-$tab" || return 1
			if [ "$tab" = "chat" ]; then
				send "l"
				wait_for_text "› Main" 5 || return 1
				if wait_for_text "PgUp/PgDn: Setup" 1; then
					for attempt in {1..25}; do send $'\x1b[6~'; done
					wait_for_text "ANTHROPIC_API_KEY" 5 || return 1
					echo "ok: $size Chat setup paged to supported cloud credentials"
				else
					echo "note: $size Chat has a configured provider; setup paging not exercised"
				fi
				layout_shot "$size-chat-main-page" || return 1
				for attempt in {1..25}; do send $'\x1b[5~'; done
				send "h"
				wait_for_text "› Browser" 5 || return 1
				send $'\r'
				wait_for_text "● Browser" 5 || return 1
				wait_for_text "AI Coding Agents:" 15 || return 1
				for attempt in {1..25}; do send $'\x1b[6~'; done
				wait_for_text "0 messages" 5 || return 1
				layout_shot "$size-chat-details" || return 1
				send $'\t'
				wait_for_text "LLM Providers:" 5 || return 1
				layout_shot "$size-chat-providers" || return 1
				send $'\t'
				send $'\x1b'
			fi
			if [ "$tab" = "vsp" ]; then
				# Status details must remain reachable in a short Main panel.
				send $'\x1b[6~'
				sleep 0.2
				wait_for_text "PgUp/PgDn: Details" 5 || return 1
				layout_shot "$size-vsp-details" || return 1
				for attempt in {1..10}; do send $'\x1b[5~'; done
				# Only exercise capability-specific actions that this host offers.
				# Opening installer choices must not start an installation.
				if wait_for_text "i: Open installer" 1; then
					send "i"
					wait_for_text "Select installation" 10 || return 1
					send $'\x1b'
					wait_for_text "› Browser" 5 || return 1
					send "s"
					wait_for_text "OpenVSP setup" 10 || return 1
					echo "ok: $size VSP installer choices opened and returned to status"
				fi
				if wait_for_text "c: Create geometry" 1; then
					send "c"
					wait_for_text "Select a demo model" 10 || return 1
					send $'\x1b'
					wait_for_text "› Browser" 5 || return 1
					send "s"
					wait_for_text "OpenVSP setup" 10 || return 1
					echo "ok: $size VSP geometry choices opened and returned to status"
				fi
			fi
		done
		send "5"
		wait_for_text "[cfd]" 15 || return 1
		for attempt in {1..3}; do
			wait_for_text "› Browser" 1 && break
			send "h"
			sleep 0.2
		done
		wait_for_text "› Browser" 1 || return 1
		send $'\r'
		wait_for_text "● Browser" 10 || return 1
		send "j"                      # alpha, after the preset control
		sleep 0.2
		send "l"                      # increase by half a degree
		wait_for_text "5.5°" 10 || return 1
		layout_shot "$size-cfd-edit" || return 1
		send $'\x1b'
		sleep 0.2
		send "1"
		wait_for_text "[airfoils]" 10 || return 1
		send "5"
		wait_for_text "[cfd]" 10 || return 1
		wait_for_text "5.5°" 10 || { echo "CFD edit did not survive tab switch" >&2; return 1; }
		send $'\r'
		wait_for_text "● Browser" 10 || return 1
		send "j"
		sleep 0.2
		send "h"                      # restore the default before the next size
		send "k"
		sleep 0.2
		send "k"                      # wrap from the first condition to the last
		wait_for_text "› stop residual" 10 || return 1
		wait_for_text "case default" 10 || return 1
		layout_shot "$size-cfd-last" || return 1
		send $'\x1b'
		sleep 0.2
		send "?"
		wait_for_text "AeroTUI Help" 10 || return 1
		wait_for_text "PgUp/PgDn scroll" 10 || return 1
		layout_shot "$size-help" || return 1
		send $'\x1b[6~\x1b[6~\x1b[6~\x1b[6~\x1b[6~\x1b[6~'
		wait_for_text "Powered by" 10 || return 1
		layout_shot "$size-help-page" || return 1
		send "k"                     # changing section returns its content to the top
		wait_for_text "VSP Tab (OpenVSP)" 10 || return 1
		send $'\x1b'
		sleep 0.2
		send "i"
		wait_for_text "Guide" 10 || return 1
		layout_shot "$size-guide" || return 1
		send $'\x1b'
		sleep 0.2
		send $'\x10'
		wait_for_text "Command Mode" 10 || return 1
		layout_shot "$size-commands" || return 1
		send $'\x1b'
		sleep 0.2
		send ":learn steady-flight"
		send $'\r'
		wait_for_text "The four forces" 10 || return 1
		layout_shot "$size-learn-reader" || return 1
		send "d"
		wait_for_text "The four forces, as NASA draws them" 10 || return 1
		layout_shot "$size-learn-image" || return 1
		send "l"                     # procedural force diagram
		sleep 0.2
		send "l"                     # bundled rendered force-balance equation
		wait_for_text "vertical balance" 10 || return 1
		layout_shot "$size-learn-equation" || return 1
		send $'\x1b'
		sleep 0.2
		send $'\x1b'
		wait_for_text "[cfd]" 10 || return 1
	done
	local captures=("$STAGE"/*.png)
	[ "${#captures[@]}" -eq "$(plan_layout | wc -l)" ] || return 1
}

run_capture() {
	if [ "$COMPILED_LAYOUT" = "1" ]; then
		[ -x "$PROJ/aerotui" ] || die "compiled executable missing; run bun run build first"
		command -v sha256sum >/dev/null || die "sha256sum is required to record the compiled executable"
	fi
	ROOT_BASE="${AEROTUI_SHOTS_ROOT:-${TMPDIR:-/tmp}}"
	[ -d "$ROOT_BASE" ] || die "capture root base does not exist: $ROOT_BASE"
	case "$ROOT_BASE" in
		*" "*) die "capture root base must not contain spaces: $ROOT_BASE" ;;
	esac
	CAPTURE_ROOT="$(mktemp -d "$ROOT_BASE/a-XXX")" || die "cannot create capture root"
	# Trap as early as possible so a failure right after mktemp still cleans up.
	trap cleanup EXIT
	trap 'exit 1' INT TERM
	STAGE="$CAPTURE_ROOT/stage"
	BACKUP_DIR="$CAPTURE_ROOT/backup"
	SOCK="$CAPTURE_ROOT/kitty.sock"
	LOG="$CAPTURE_ROOT/logs/app-stderr.log"
	# Stock XFOIL's LOAD reads the filename into a fixed CHARACTER*64 buffer
	# (XFOIL.INC), so the wrapper's generated
	# `LOAD <tmpdir>/xfoil_airfoil_<pid>_<epoch>_<seq>.dat` command must stay
	# short — the capture root uses the minimal mktemp template (a-XXX) and a
	# one-character temp subdir (t). With a longer root the path truncates, the
	# load silently fails, and the polar comes back empty ("No converged polar
	# points"). TMPDIR stays INSIDE CAPTURE_ROOT for isolation.
	mkdir -p "$STAGE" "$BACKUP_DIR" "$CAPTURE_ROOT/home" "$CAPTURE_ROOT/config" "$CAPTURE_ROOT/data" "$CAPTURE_ROOT/vault" "$CAPTURE_ROOT/output" "$CAPTURE_ROOT/t" "$CAPTURE_ROOT/logs"
	if [ "$CAPTURE_MODE" = "layout" ]; then
		mkdir -p "$PROJ/scripts/e2e/out"
		LAYOUT_OUTPUT="$(mktemp -d "$PROJ/scripts/e2e/out/layout-$(date -u +%Y%m%dT%H%M%SZ)-XXXX")" || return 1
		STAGE="$LAYOUT_OUTPUT"
		printf 'incomplete\n' > "$STAGE/status.txt"
		git -C "$PROJ" rev-parse HEAD > "$STAGE/commit.txt"
		git -C "$PROJ" diff HEAD --stat > "$STAGE/working-tree.txt"
		git -C "$PROJ" status --short > "$STAGE/git-status.txt"
		if [ "$COMPILED_LAYOUT" = "1" ]; then
			sha256sum "$PROJ/aerotui" > "$STAGE/executable.sha256"
		fi
		echo "layout evidence: $LAYOUT_OUTPUT"
	fi
	DEST_DIR="$PROJ/docs/assets/screenshots"
	[ -d "$DEST_DIR" ] || die "destination directory missing: $DEST_DIR"
	LOCK_PATH="$DEST_DIR/.readme-shots.lock"
	# Atomic owner token: this run's pid + recorded process start time. A
	# SIGKILL leaves only a stale symlink the next run can prove dead and
	# reclaim; a reused pid has a different start time.
	LOCK_TOKEN="$$:$(proc_starttime $$)"
	ORIG_WS="$(timeout 5s hyprctl activeworkspace -j 2>/dev/null | jq -r '.id' 2>/dev/null)"
	echo "capture root: $CAPTURE_ROOT"
	boot_app
	wait_window 30 || die "app window did not appear (class $CLASS)"
	dsp_workspace "$WS"
	sleep 0.5
	# Record the app root pid AND its start time — identity for every later
	# focus/shot/cleanup decision.
	BUN_PID="$(timeout 5s hyprctl clients -j 2>/dev/null | jq -r --arg c "$CLASS" '.[] | select(.class == $c) | .pid' 2>/dev/null | head -1)"
	[ -n "$BUN_PID" ] || die "app window pid not found (class $CLASS)"
	BUN_START="$(proc_starttime "$BUN_PID")"
	[ -n "$BUN_START" ] || die "cannot read app process start time (pid $BUN_PID)"
	focus_window_pid "$BUN_PID"
	wait_for_text "Airfoils" 45 || { echo "TUI did not render" >&2; tail_app_log; return 1; }
	run_scenario || { [ "$CAPTURE_MODE" != "layout" ] || layout_shot failure; dump_screen; return 1; }
	if [ "$CAPTURE_MODE" = "layout" ]; then
		printf 'captured; visual review required\n' > "$STAGE/status.txt"
		echo "layout capture complete: $LAYOUT_OUTPUT"
		return 0
	fi
	validate_stage || return 1
	acquire_publish_lock || return 1
	publish || { release_publish_lock; return 1; }
	release_publish_lock
	echo "capture complete"
}

send() { timeout 10s kitten @ --to "unix:$SOCK" send-text -- "$1" >/dev/null 2>&1; }

case "${1:-}" in
	--check) check_prereqs; exit $? ;;
	--check-layout) check_layout_prereqs; exit $? ;;
	--layout|--layout-compiled) check_layout_prereqs && run_capture ;;
	--3d|"") run_capture ;;
	*) usage; exit 2 ;;
esac
