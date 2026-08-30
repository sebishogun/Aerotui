#!/usr/bin/env bash
# Deterministic simulated xfoil for pool/wrapper DST tests.
#
# Reads the whole command script from stdin (like the real binary) and picks a
# scripted behavior from the ALFA value it finds — so a single binary path can
# exercise success, non-convergence, garbage output and mid-run death per job,
# deterministically:
#   ALFA 66 → garbage output (parser must yield no point)
#   ALFA 77 → die mid-run (exit 1 before any result)
#   ALFA 88 → VISCAL convergence failure
#   ALFA 55 → slow success (0.5s delay) — keeps a worker in-flight across a
#             pool shutdown so the release-after-shutdown path is testable
#   anything else → converged single-point block (golden-format)
input=$(cat)
alfa=$(printf '%s\n' "$input" | grep -oE '^ALFA [0-9.-]+' | head -1 | awk '{print $2}')

case "$alfa" in
	55)
		sleep 0.5
		cat <<EOF
 XFOIL   c>
.OPERva   c>
       a =  55.000      CL =  0.8094
      Cm = -0.0540     CD =  0.00775   =>   CDf =  0.00497    CDp =  0.00278
 XFOIL   c>
EOF
		;;
	66)
		echo "%%%% totally unparseable nonsense %%%%"
		;;
	77)
		echo "starting up..."
		exit 1
		;;
	88)
		echo " VISCAL:  Convergence failed"
		;;
	*)
		cat <<EOF
 XFOIL   c>
.OPERva   c>
       a =  ${alfa:-0}.000      CL =  0.8094
      Cm = -0.0540     CD =  0.00775   =>   CDf =  0.00497    CDp =  0.00278
 XFOIL   c>
EOF
		;;
esac
exit 0
