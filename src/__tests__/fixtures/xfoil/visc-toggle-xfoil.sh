#!/usr/bin/env bash
# Deterministic simulated xfoil modeling the REAL binary's VISC toggle
# semantics (verified against /usr/bin/xfoil):
#   - `VISC <Re>` from inviscid   -> viscous mode (stores Re)
#   - `VISC <Re>` WHILE viscous   -> INVISCID mode (toggle; Re ignored)
#   - bare `VISC`                 -> toggle
#   - the mode PERSISTS across OPER exit/re-entry AND airfoil reloads
# ALFA and ASEQ output depend on the mode: viscous produces finite CD;
# inviscid ALFA prints NO result block (real behaviour — S2 probe) and
# inviscid ASEQ rows carry CD = 0.00000 (the failure signature a viscous
# session must never accept).
#
# PACC follows the real two-question flow (save file, dump file, both
# answered by following commands; final prompt ".OPERva c>").
mode="inviscid"
re=""
menu="top"
polar_file=""
pacc_ask=0

visc_prompt() {
	if [ "$mode" = viscous ]; then printf '.OPERv   c>  \n'; else printf '.OPERi   c>  \n'; fi
}

printf ' ===================================================\n  XFOIL Version 6.99\n  Copyright (C) 2000   Mark Drela, Harold Youngren\n  Caveat computor\n ===================================================\n\n XFOIL   c>  \n'
while IFS= read -r cmd; do
	case "$cmd" in
		QUIT) exit 0 ;;
		PLOP*) printf '  XFOIL   c>  \n' ;;
		G*) printf '  XFOIL   c>  \n' ;;
		OPER*)
			menu=oper
			visc_prompt
			;;
		VISC*)
			if [ "$mode" = viscous ]; then
				mode=inviscid
				printf 'Inviscid calculation\n'
			else
				mode=viscous
				re="${cmd#VISC}"
				printf ' M  =    0.0000\n Re =%s\n\n' "$re"
			fi
			visc_prompt
			;;
		MACH*)
			printf ' M  =%s\n' "${cmd#MACH}"
			visc_prompt
			;;
		VPAR*)
			menu=vpar
			printf '.VPAR   c>  \n'
			;;
		N*) printf '.VPAR   c>  \n' ;;
		ITER*) visc_prompt ;;
		ALFA*)
			if [ "$mode" = viscous ]; then
				printf '       a =%s.000      CL =  0.8094\n      Cm = -0.0540     CD =  0.00775   =>   CDf =  0.00497    CDp =  0.00278\n\n' "${cmd#ALFA}"
			else
				printf '\n'
			fi
			visc_prompt
			;;
		PACC*)
			if [ -n "$polar_file" ]; then
				polar_file=""
				printf 'Polar accumulation closed\n'
				visc_prompt
			else
				pacc_ask=1
				printf 'Enter  polar save filename  OR  <return> for no file   s>  '
			fi
			;;
		ASEQ*)
			if [ -n "$polar_file" ]; then
				{
					printf '   alpha    CL        CD       CDp       CM     Top_Xtr  Bot_Xtr  Top_Itr  Bot_Itr\n'
					printf '  ------ -------- --------- --------- -------- -------- -------- -------- --------\n'
					if [ "$mode" = viscous ]; then
						printf '   0.000   0.0000   0.00775   0.00278  -0.0540   0.3155   1.0000  10.0000 150.0000\n'
						printf '   2.000   0.4496   0.00578   0.00110  -0.0481   0.4256   1.0000  10.0000 150.0000\n'
						printf '   4.000   0.7146   0.00693   0.00160  -0.0503   0.3155   1.0000  10.0000 150.0000\n'
					else
						printf '   0.000   0.0000   0.00000   0.00000  -0.0000   0.0000   0.0000   0.0000   0.0000\n'
						printf '   2.000   0.4462   0.00000   0.00000  -0.0041   0.0000   0.0000   0.0000   0.0000\n'
						printf '   4.000   0.7146   0.00000   0.00000  -0.0034   0.0000   0.0000   0.0000   0.0000\n'
					fi
				} > "$polar_file"
			fi
			visc_prompt
			;;
		"")
			if [ "$pacc_ask" = 2 ]; then
				pacc_ask=0
				printf ' Polar dump file will NOT be written\n\n Polar accumulation enabled\n\n'
				visc_prompt
			elif [ "$menu" = vpar ]; then
				menu=oper
				visc_prompt
			elif [ "$menu" = oper ]; then
				menu=top
				printf '  XFOIL   c>  \n'
			else
				printf '  XFOIL   c>  \n'
			fi
			;;
		*)
			if [ "$pacc_ask" = 1 ]; then
				polar_file="$cmd"
				pacc_ask=2
				printf ' New polar save file available\n\nEnter  polar dump filename  OR  <return> for no file   s>  '
			else
				printf '  XFOIL   c>  \n'
			fi
			;;
	esac
done
exit 0