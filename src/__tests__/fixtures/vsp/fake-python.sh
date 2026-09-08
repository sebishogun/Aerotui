#!/bin/sh
# Fake python for OpenVSP-bridge lifetime tests (no openvsp import needed).
# Invocation forms:
#   fake-python -c "<probe code>"          -> availability probe: print a version line
#   fake-python <script.py>                -> bridge run; behavior from FAKE_PYTHON_MODE:
#        success : write the result JSON the script asks for, exit 0
#        error   : exit 1 without writing anything
#        timeout : sleep past any test timeout
#        dats    : report the station_*.dat paths the script references, exit 0
# The script path it was invoked with is appended to $MARKER_FILE (if set).
if [ "$1" = "-c" ]; then
	echo "3.12.0"
	exit 0
fi

# The shared runtime inspection writes an owned check.py and expects structured
# import/identity evidence. This fixture models that protocol without OpenVSP.
if [ "$(basename "$1")" = "check.py" ]; then
 python3 - "$0" "$1" <<'PYTHON'
import json, pathlib, os, sys
executable = str(pathlib.Path(sys.argv[1]).resolve())
s = os.stat(executable)
identity = ':'.join(str(v) for v in [s.st_dev,s.st_ino,s.st_mode,s.st_size,s.st_mtime_ns,s.st_ctime_ns])
pathlib.Path(sys.argv[2]).with_name('result.json').write_text(json.dumps({'version':'3.46.0','files':{executable:identity}}))
PYTHON
 exit $?
fi

SCRIPT="$1"
[ -n "$MARKER_FILE" ] && echo "$SCRIPT" >> "$MARKER_FILE"
SCRIPT_DIR=$(dirname "$SCRIPT")

MODE="${FAKE_PYTHON_MODE:-error}"

case "$MODE" in
success)
	RP=$(grep -o 'vsp_result_[A-Za-z0-9_]*\.json' "$SCRIPT" | head -1)
	if [ -n "$RP" ]; then
		printf '{"success": true, "data": {"ok": 1}}' > "$SCRIPT_DIR/$RP"
	fi
	exit 0
	;;
dats)
	PATHS=$(grep -o '[A-Za-z0-9_/.-]*station_[0-9]*\.dat' "$SCRIPT" | sort -u)
	RP=$(grep -o 'vsp_result_[A-Za-z0-9_]*\.json' "$SCRIPT" | head -1)
	DATA="["
	FIRST=1
	for P in $PATHS; do
		if [ "$FIRST" = 1 ]; then
			FIRST=0
		else
			DATA="$DATA,"
		fi
		DATA="$DATA\"$P\""
	done
	DATA="$DATA]"
	if [ -n "$RP" ]; then
		printf '{"success": true, "data": {"__dats": %s}}' "$DATA" > "$SCRIPT_DIR/$RP"
	fi
	exit 0
	;;
timeout)
	# Busy loop, not `sleep 30` — bash defers SIGTERM while blocked in waitpid,
	# so a sleeping child would let the process outlive the kill.
	while :; do :; done
	exit 0
	;;
*)
	exit 1
	;;
esac