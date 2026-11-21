#!/usr/bin/env bash
# Simulated XFOIL that never finishes and ignores polite termination.
#
# SEC-2026-011: script(1) runs the solver in a new session, so killing only
# script (or script's process group) left this process and its child alive in
# a deleted workspace. Ignored signal dispositions survive exec, so the `sleep`
# child ignores TERM/HUP/INT too. Writes "<self pid> <child pid> <cwd>" to
# $XFOIL_STUBBORN_PIDFILE once both are running.
trap '' TERM HUP INT
sleep 1000 &
child=$!
printf '%s %s %s\n' "$$" "$child" "$PWD" > "$XFOIL_STUBBORN_PIDFILE.tmp"
mv "$XFOIL_STUBBORN_PIDFILE.tmp" "$XFOIL_STUBBORN_PIDFILE"
printf ' XFOIL   c>  \n'
while true; do sleep 1; done
