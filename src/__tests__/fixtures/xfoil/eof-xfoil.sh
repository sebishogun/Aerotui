#!/usr/bin/env bash
# Deterministic simulated xfoil for the persistent-session EOF test.
#
# The banner is emitted WHOLE (prompt included) so start() consumes it
# cleanly; then the first real command (ITER) is answered with an
# unterminated, marker-free response and the process EXITS — stdout EOF with
# no prompt ever printed. The old reader broke its loop on EOF without
# resolving the pending command, so that call sat out the full session
# timeout; the fix must resolve it with the partial output on EOF.
printf ' ===================================================\n  XFOIL Version 6.99\n  Copyright (C) 2000   Mark Drela, Harold Youngren\n  Caveat computor\n ===================================================\n\n XFOIL   c>  \n'
while IFS= read -r cmd; do
	case "$cmd" in
		ITER*)
			printf ' partial output, no prompt\n'
			exit 0
			;;
		QUIT) exit 0 ;;
		*) printf '  XFOIL   c>  \n' ;;
	esac
done
exit 0