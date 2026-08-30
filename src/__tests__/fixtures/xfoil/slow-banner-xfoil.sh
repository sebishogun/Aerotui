#!/usr/bin/env bash
# Deterministic simulated xfoil for the persistent-session protocol tests.
#
# The startup banner is emitted in TWO chunks 20ms apart — a realistic stdout
# split that stays INSIDE the session's settle window, so waitForPrompt must
# accumulate both chunks before completing (the marker-anywhere detection
# used to resolve waitForPrompt on the banner's first chunk and leak the
# banner tail into the NEXT command).
#
# Every command line then gets its own response, delayed 0.1s so reads are
# strictly one-response-per-read (no kernel coalescing), ending with the
# top-menu prompt. Response OWNERSHIP is observable through CL:
#   ALFA n      -> "CL = 0.1234"   (the only parseable viscous block)
#   anything else -> "CL = 0.9999"  (marker text, not a real result)
#   QUIT        -> exits without responding (EOF — the shutdown case)
printf ' ===================================================\n  XFOIL Version 6.99\n  Copyright (C) 2000   Mark Drela, Harold Youngren\n'
sleep 0.02
printf '  Caveat computor\n ===================================================\n\n XFOIL   c>  \n'
while IFS= read -r cmd; do
	sleep 0.1
	case "$cmd" in
		QUIT) exit 0 ;;
		"") printf '  XFOIL   c>  \n' ;;
		ALFA*)
			printf '       a =   5.000      CL =  0.1234\n      Cm = -0.0540     CD =  0.00775   =>   CDf =  0.00497    CDp =  0.00278\n  XFOIL   c>  \n'
			;;
		*)
			printf ' CL =  0.9999   (response to: %s)\n  XFOIL   c>  \n' "$cmd"
			;;
	esac
done
exit 0