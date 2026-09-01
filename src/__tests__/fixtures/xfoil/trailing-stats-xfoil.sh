#!/usr/bin/env bash
# Deterministic simulated xfoil for the LOAD-response layout defect.
#
# The real binary's LOAD/NACA response puts the top-menu prompt BEFORE the
# trailing airfoil stats and does NOT end with a prompt (see
# single-point.txt:51-56 and the live chunk probe of /usr/bin/xfoil): the
# response text is
#   " XFOIL   c>   Max thickness = ...\n Max camber = ...\n\n
#    Buffer airfoil set using 245 points\n\n
#    Blunt trailing edge.  Gap =  0.00252\n\n"
# delivered here in two chunks 20ms apart, after which the process goes
# silent until the next command. Prompt-at-end completion therefore waited
# out the full per-command timeout; quiet/settle completion must deliver the
# FULL stats. QUIT exits (EOF).
printf ' ===================================================\n  XFOIL Version 6.99\n  Copyright (C) 2000   Mark Drela, Harold Youngren\n  Caveat computor\n ===================================================\n\n XFOIL   c>  \n'
while IFS= read -r cmd; do
	case "$cmd" in
		QUIT) exit 0 ;;
		LOAD* | NACA*)
			printf ' XFOIL   c>   Max thickness =     0.120032  at x =   0.297\n Max camber    =     0.019999  at x =   0.403\n\n'
			sleep 0.02
			printf ' Buffer airfoil set using 245 points\n\n Blunt trailing edge.  Gap =  0.00252\n\n'
			;;
		"") printf '  XFOIL   c>  \n' ;;
		*) printf '  XFOIL   c>  \n' ;;
	esac
done
exit 0