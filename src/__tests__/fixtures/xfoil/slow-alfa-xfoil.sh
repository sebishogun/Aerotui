#!/usr/bin/env bash
# Deterministic simulated xfoil for the slow-solver truncation defect.
#
# The ALFA response is emitted in TWO parts separated by 200ms — far beyond
# the session settle window (50ms): a complete finite EARLY iteration block
# (iteration 1 coefficients), then 200ms of silence, then a DIFFERENT
# converged FINAL block ending with the OPER prompt. Quiet-time completion
# resolves on the early block and returns a stale prefix; prompt-terminal
# completion must wait through the silence and return the final block.
printf ' ===================================================\n  XFOIL Version 6.99\n  Copyright (C) 2000   Mark Drela, Harold Youngren\n  Caveat computor\n ===================================================\n\n XFOIL   c>  \n'
while IFS= read -r cmd; do
	case "$cmd" in
		QUIT) exit 0 ;;
		ALFA*)
			printf '       a =   5.000      CL =  0.8446\n      Cm = -0.0616     CD =  0.00713   =>   CDf =  0.00518    CDp =  0.00194\n\n'
			sleep 0.2
			printf '       a =   5.000      CL =  0.8094\n      Cm = -0.0540     CD =  0.00775   =>   CDf =  0.00497    CDp =  0.00278\n\n .OPERv   c>  \n'
			;;
		"") printf '  XFOIL   c>  \n' ;;
		*) printf '  XFOIL   c>  \n' ;;
	esac
done
exit 0