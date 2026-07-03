/**
 * Tool manual: OpenFOAM (CFD).
 *
 * The high-fidelity solver behind AeroTUI's CFD tab. What OpenFOAM is, when the
 * minutes-per-point cost is worth it, and how to drive a run from the terminal
 * (including the in-terminal GPU field viewer) — Windows notes via WSL2/Docker.
 */

import type { Module } from "../types";

export const CFD_MANUAL: Module = {
	id: "cfd-manual",
	title: "Manual — OpenFOAM (CFD)",
	subtitle: "High-fidelity RANS in the terminal — minutes per point, resolves separation",
	level: "advanced",
	minutes: 3,
	sections: [
		{
			id: "what",
			title: "What OpenFOAM is, and when it's worth the wait",
			summary: "Open-source C++ finite-volume CFD; reach for it when the cheap tools run out.",
			blocks: [
				{
					kind: "prose",
					text: "OpenFOAM (Open Field Operation And Manipulation) is a large open-source CFD toolbox written in C++. AeroTUI's CFD tab drives it to run steady RANS (k-ω SST) on an airfoil: minutes per operating point versus XFOIL/NeuralFoil's milliseconds — the price of solving the actual (averaged) Navier–Stokes on a volume mesh. Reach for it when you've left the cheap tools' comfort zone: deep stall, large separation, strong 3-D or transonic effects.",
				},
				{
					kind: "list",
					items: [
						"Strength: resolves separation, stall, and complex flow the boundary-layer methods only approximate.",
						"Cost: minutes per point, a mesh to build, a turbulence model to trust. Not for quick sweeps.",
						"Place on the ladder: one rung below DNS, well above RANS-free methods. See 'CFD & Turbulence' and the approximation ladder.",
					],
				},
				{ kind: "citation", sources: ["versteeg_cfd"], note: "OpenFOAM finite-volume CFD." },
			],
		},
		{
			id: "use",
			title: "Run it from AeroTUI's CFD tab",
			summary: "Solve a point, sweep a polar, and view the field in the terminal (GPU → kitty/sixel).",
			blocks: [
				{
					kind: "prose",
					text: "Press 5 for the CFD tab. With OpenFOAM installed it drives a tutorial-based airfoil case; the results render in-terminal via WebGPU → kitty/sixel — the equivalent of ParaView's colored-field view, without leaving AeroTUI.",
				},
				{
					kind: "code",
					lang: "text",
					code: [
						"5            # go to the CFD tab",
						"r            # run ONE point — streams the solver log, then Cl/Cd/Cm",
						"p            # alpha-sweep polar (capped ~9 pts) → overlays on Analysis plots",
						"f            # cycle field view: none → surface → volume",
						"Shift+F      # cycle the coloured field: p, U, Ma, T, k …",
						"g  /  s      # velocity glyphs / streamlines over the field",
						"v            # open the case in ParaView (full external viewer)",
						":foam <dir>  # load an EXTERNAL OpenFOAM case into the viewer",
					].join("\n"),
					caption: "CFD-tab controls. The in-terminal field viewer is ParaView-parity for the common views.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Windows: OpenFOAM is happiest in WSL2 (sudo apt install openfoam, or the openfoam.com Ubuntu packages) or Docker. Run AeroTUI inside the same WSL2 environment so it can find the solver. Native-Windows OpenFOAM builds exist but WSL2 is the smoother path.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Before you believe a CFD number, check: residuals fell 3+ orders of magnitude and flattened (not stalled, not oscillating).",
						"The force history (Cl, Cd) is flat over the last iterations — a drifting force means an unconverged (or genuinely unsteady) flow.",
						"y⁺ of the first cell is in-band for the wall treatment (≈1 wall-resolved, ≈30–100 wall functions) — see CFD & Turbulence → the near-wall problem, and the worked y⁺ problem there.",
						"A mesh-refinement check on the case you care most about: if Cd moves when the mesh refines, the mesh was your answer.",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Sanity workflow: get the design right and fast in XFOIL/NeuralFoil, then spend the CFD minutes only on the few cases that matter (near stall, off-design) where the cheap methods are least trustworthy. Then apply the full verify/validate/record loop (XFOIL manual → Professional habits) — CFD's authority makes unverified CFD numbers extra dangerous.",
				},
				{
					kind: "links",
					items: [
						{ label: "OpenFOAM — User Guide", url: "https://www.openfoam.com/documentation/user-guide" },
						{ label: "OpenFOAM — download / install", url: "https://www.openfoam.com/download" },
						{ label: "ParaView (the external field viewer)", url: "https://www.paraview.org/" },
					],
				},
				{ kind: "citation", sources: ["versteeg_cfd"], note: "AeroTUI's OpenFOAM CFD integration." },
			],
		},
	],
};
