/**
 * Tool manual: XFOIL.
 *
 * What XFOIL is, why it's still the workhorse of low-Reynolds airfoil analysis,
 * and a copy-pasteable 90%/10% command set — both real XFOIL sessions and the
 * AeroTUI CLI/commands that wrap them — plus how to drop the selected airfoil
 * straight into your own XFOIL.
 */

import type { Module } from "../types";

export const XFOIL_MANUAL: Module = {
	id: "xfoil-manual",
	title: "Manual — XFOIL",
	subtitle: "The workhorse: panel method + viscous boundary layer, in milliseconds",
	level: "intro",
	minutes: 9,
	sections: [
		{
			id: "what",
			title: "What XFOIL is, and when to reach for it",
			summary: "Mark Drela's MIT code: inviscid panels coupled to a boundary layer, ~ms per point.",
			blocks: [
				{
					kind: "prose",
					text: "XFOIL is an interactive program for the design and analysis of subsonic isolated airfoils, written by Mark Drela at MIT (in Fortran) and released in 1989. It pairs a fast inviscid panel method for the outer flow with an integral boundary-layer method coupled through the displacement thickness, and an e^N transition criterion. That combination gives you lift, drag, moment, pressure distributions and transition/separation in tens to a few hundred milliseconds per operating point.",
				},
				{
					kind: "list",
					items: [
						"Strength: low-to-moderate Reynolds numbers (model aircraft, drones, sailplanes, UAVs, wind-turbine sections) where the viscous boundary layer and laminar separation bubbles dominate.",
						"Speed/fidelity: ~ms per point — orders of magnitude faster than CFD, far more physical than a pure inviscid or analytical estimate.",
						"Limits: a single 2-D airfoil, attached-ish flow, low Mach (compressibility via a Karman–Tsien correction). Deep stall and strong 3-D effects need CFD.",
					],
				},
				{
					kind: "callout",
					tone: "history",
					text: "Language matters for speed: XFOIL is Fortran (compiled, numeric-tight), which is why it's so fast; AeroTUI is TypeScript and SHELLS OUT to the real xfoil binary rather than reimplementing it. You get the genuine Drela solver, driven by a modern UI.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "A notation heads-up: XFOIL predates the strict convention and labels its section outputs CL, CD, CM on screen and in polar files. Read them as the section coefficients c_l, c_d, c_m — this course reserves uppercase C_L/C_D for the 3-D wing (Setup → How to use this course, notation box).",
				},
				{ kind: "citation", sources: ["drela_xfoil", "mit_16100"], note: "XFOIL's method and origins." },
			],
		},
		{
			id: "core",
			title: "90% with 10% of the commands — a full viscous polar",
			summary: "Copy-paste these. One NACA section, a viscous sweep, a saved polar.",
			blocks: [
				{
					kind: "prose",
					text: "XFOIL is a nest of menus, but you only need a handful to do real work. Here is a complete interactive session: generate a NACA 2412, set viscous Re = 10⁶, accumulate a polar to a file, sweep α from 0° to 12°, and quit. Lines you type are shown; menu prompts are in the comments.",
				},
				{
					kind: "code",
					lang: "xfoil",
					code: [
						"NACA 2412          # generate the airfoil (or: LOAD myfoil.dat)",
						"OPER               # enter the operating-point menu",
						"VISC 1e6           # viscous, Reynolds = 1,000,000",
						"ITER 200           # allow up to 200 BL iterations",
						"PACC               # start polar accumulation",
						"mypolar.txt        #   (filename to save the polar to)",
						"                   #   (blank = no dump file)",
						"ASEQ 0 12 1        # alpha sequence: 0 to 12 deg, step 1",
						"                   # (blank line leaves the OPER menu)",
						"QUIT",
					].join("\n"),
					caption: "A complete XFOIL viscous-polar session. PACC toggles polar accumulation; ASEQ sweeps alpha.",
				},
				{
					kind: "prose",
					text: "The other three commands you'll use constantly, inside OPER after a converged point:",
				},
				{
					kind: "code",
					lang: "xfoil",
					code: [
						"ALFA 5         # solve a single angle of attack (5 deg)",
						"CPWR cp.txt    # write the surface Cp distribution to a file",
						"VPAR           # viscous params: N (Ncrit), XTR (forced transition)…",
					].join("\n"),
					caption: "Single-point solve, Cp export, and the viscous-parameter sub-menu.",
				},
				{
					kind: "code",
					lang: "xfoil",
					code: [
						"Cl 0.5         # solve for a prescribed lift coefficient (instead of ALFA)",
						"INIT           # re-initialize a stuck boundary layer, then retry the point",
						"SAVE new.dat   # write the current airfoil to a labeled coordinate file",
						"PPAR           # paneling menu — panel count & spacing (the accuracy knob)",
						"GDES           # geometry-design menu — flaps, thickness, camber edits",
					].join("\n"),
					caption: "Five more commands that earn their keep (all verified against Drela's manual): spec-CL solves, BL re-initialization when a point refuses to converge, saving edited geometry, and the two menus AeroTUI's :ppar and Design tab wrap.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Convergence tip: if a polar stalls at a hard alpha, don't start the sweep there. Begin near α=0 and sweep OUTWARD (0→12, then INIT, 0→−5). AeroTUI's polar generator does exactly this for you.",
				},
				{ kind: "citation", sources: ["drela_xfoil"], note: "XFOIL OPER command set." },
			],
		},
		{
			id: "from-aerotui",
			title: "Drive XFOIL from AeroTUI (no menus needed)",
			summary: "The CLI + commands wrap the same binary — same results, zero menu-wrangling.",
			blocks: [
				{
					kind: "prose",
					text: "Everything above is one command in AeroTUI, which builds the XFOIL session for you and parses the output. From the shell:",
				},
				{
					kind: "code",
					lang: "bash",
					code: [
						'aerotui polar "NACA 2412" -e xfoil -r 1e6 --alpha-start 0 --alpha-end 12',
						'aerotui cp    "NACA 2412" -a 5 -r 1e6        # Cp + CPmin + critical Mach',
						'aerotui bl    "NACA 2412" -a 5 -r 1e6        # boundary layer + e^N transition',
						'aerotui hmom  "NACA 2412" 0.75 -a 5 -r 1e6   # real viscous hinge moment',
						'aerotui polar "NACA 2412" -e xfoil -o my.plr # write a native XFOIL .plr file',
					].join("\n"),
					caption: "AeroTUI CLI — the XFOIL workflow without touching a menu.",
				},
				{
					kind: "prose",
					text: "Inside the TUI, the same lives on keys and `:` commands: `x` selects the XFOIL engine, `p` runs a polar, `c` fetches Cp, `Shift+B` the boundary layer, `:crit` CPmin/critical-Mach, `:hmom` the hinge moment, `:ppar` the panel-control screen.",
				},
				{ kind: "citation", sources: ["drela_xfoil"], note: "AeroTUI wraps the xfoil binary." },
			],
		},
		{
			id: "load-your-airfoil",
			title: "Use your OWN XFOIL with the selected airfoil",
			summary: "Export the airfoil to a .dat and LOAD it in any XFOIL session.",
			blocks: [
				{
					kind: "prose",
					text: "Want to keep using raw XFOIL but with an airfoil you've selected or edited here? Export it to a coordinate file and load it. In AeroTUI, run:",
				},
				{
					kind: "code",
					lang: "bash",
					code: ":xfoil dat        # writes ~/.aerotui/exports/<name>.dat and prints the LOAD line",
					caption: "AeroTUI command — exports the selected airfoil to a standard XFOIL .dat.",
				},
				{
					kind: "prose",
					text: "Then start your own XFOIL and load that file (the exact path is shown in the status bar after the export):",
				},
				{
					kind: "code",
					lang: "xfoil",
					code: [
						"xfoil                                  # (in your shell)",
						"LOAD ~/.aerotui/exports/your_name.dat  # load the exported airfoil",
						"PANE                                   # re-panel cleanly",
						"OPER                                   # …and you're off",
					].join("\n"),
					caption: "Loading the AeroTUI-exported airfoil into a standalone XFOIL session.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "The CLI can also write .dat directly: `aerotui tfac \"NACA 0012\" 1.2 -o thick.dat`, `aerotui smooth e423 0.5 3 -o e423s.dat`, etc. — then LOAD the result in XFOIL.",
				},
				{
					kind: "links",
					items: [
						{ label: "XFOIL home (Mark Drela, MIT)", url: "https://web.mit.edu/drela/Public/web/xfoil/", note: "binary, docs, user guide" },
						{ label: "XFOIL user guide (PDF)", url: "https://web.mit.edu/drela/Public/web/xfoil/xfoil_doc.txt" },
						{ label: "MIT OCW 16.100 — panel & BL methods", url: "https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/" },
					],
				},
				{ kind: "citation", sources: ["drela_xfoil", "mit_16100"], note: "XFOIL coordinate I/O and documentation." },
			],
		},
		{
			id: "see-it",
			title: "See it in action — pictures, sessions & video",
			summary: "Screenshots of XFOIL's geometry/Cp/polar plots and worked sessions, online.",
			blocks: [
				{
					kind: "prose",
					text: "XFOIL's own plots are X11 windows — geometry, the Cp distribution (solid = viscous, dashed = inviscid), and the polar (CL–α, the drag polar CL–CD, CM–α). Rather than ship copyrighted screenshots, here are the best picture-rich, openly-readable resources to see exactly what each command draws and what the output means:",
				},
				{
					kind: "links",
					items: [
						{ label: "XFoil community docs — Plotting", url: "https://v0xnihili.github.io/xfoil-docs/plotting/", note: "annotated screenshots of the geometry / Cp / polar plot windows" },
						{ label: "XFoil community docs — Analysis", url: "https://v0xnihili.github.io/xfoil-docs/analysis/", note: "OPER walkthrough with figures" },
						{ label: "Drela — XFOIL User Primer (MIT)", url: "https://web.mit.edu/aeroutil_v1.0/xfoil_doc.txt", note: "the canonical manual, every command" },
						{ label: "Drela — example XFOIL sessions", url: "https://web.mit.edu/drela/Public/web/xfoil/sessions.txt", note: "copy-along transcripts" },
						{ label: "XFOIL Tutorial 5 — Polar plots (YouTube)", url: "https://www.youtube.com/watch?v=NP8ZEcE7TDs", note: "CL–α, CL–CD, CM–α explained" },
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "You don't actually need XFOIL's X11 windows: AeroTUI renders the same Cp / polar / boundary-layer plots in the terminal (kitty/sixel) from real XFOIL runs — press p for a polar, c for Cp, Shift+B for the boundary layer, and g for a fullscreen preview.",
				},
				{ kind: "citation", sources: ["drela_xfoil"], note: "External XFOIL galleries and sessions (linked, not redistributed)." },
			],
		},
		{
			id: "professional-habits",
			title: "Professional habits: verify, validate, record",
			summary: "The loop that separates an engineer from a tool operator — for XFOIL and every other engine here.",
			blocks: [
				{
					kind: "prose",
					text: "A number a tool prints is not a result until you have done three things to it. This section is written under the XFOIL manual because XFOIL is the tool you will use most, but the loop applies verbatim to NeuralFoil, VSPAERO, OpenFOAM and CalculiX — each of the other manuals points back here.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"VERIFY the setup — show the answer does not depend on your numerical choices. For XFOIL that means panel-count convergence: rerun the same point at :set preset quick, default and high_fidelity and watch c_l/c_d settle; if they are still moving, the paneling — not the physics — is setting your answer. The CFD twin is mesh convergence; the FEA manual teaches the same test for stress peaks.",
						"VALIDATE against a second source — another engine (NeuralFoil vs XFOIL, n vs x, should agree to a few counts in the attached regime), a published polar for a well-documented section, or a hand estimate (thin-airfoil slope, Blasius C_f). Where two sources disagree is not an annoyance; it is the interesting physics, usually transition or separation.",
						"KNOW the envelope you were in — XFOIL: a single 2-D section, attached-to-mildly-separated flow, low Mach (Karman–Tsien correction only); VSPAERO: 3-D but inviscid; RANS: attached to mildly separated, model-dependent past that. State which regime a number came from when you report it, because outside the envelope the tool still prints numbers — they just stop meaning anything.",
						"RECORD the conditions — a polar without its Re, Mach, Ncrit and panel count is unreproducible. AeroTUI's Vault stores exactly these with every saved polar (:vsave); use it, and your results survive their author's memory.",
						"Never report a single unchecked number. One analysis is an anecdote; an analysis plus a convergence check plus an independent cross-check is engineering.",
					],
				},
				{
					kind: "callout",
					tone: "insight",
					text: "The fastest way to build this habit: every time you compute something you care about, ask 'what would make this number wrong?' — then run the one extra analysis that tests it. Ten extra seconds per result, and it will catch real errors monthly for the rest of your career.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Manual: OpenFOAM — the CFD face of the same loop", moduleId: "cfd-manual", sectionId: "use" },
						{ label: "Manual: FEA — mesh convergence for stress peaks", moduleId: "fea-manual", sectionId: "how-aerotui-fea" },
						{ label: "The Boundary Layer — the physics living at the envelope's edge", moduleId: "boundary-layer", sectionId: "separation" },
					],
				},
				{ kind: "citation", sources: ["drela_xfoil", "versteeg_cfd"], note: "Verification & validation practice; solver envelopes." },
			],
		},
	],
};
