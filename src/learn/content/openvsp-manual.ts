/**
 * Tool manual: OpenVSP & VSPAERO.
 *
 * Where XFOIL/NeuralFoil analyse one 2-D airfoil, OpenVSP builds a whole 3-D
 * vehicle and VSPAERO computes its aerodynamics with a vortex-lattice/panel
 * method. The conceptual-design end of the toolchain.
 */

import type { Module } from "../types";

export const OPENVSP_MANUAL: Module = {
	id: "openvsp-manual",
	title: "Manual — OpenVSP & VSPAERO",
	subtitle: "Whole-aircraft geometry + a vortex-lattice aero solver",
	level: "intro",
	minutes: 5,
	sections: [
		{
			id: "what",
			title: "What OpenVSP and VSPAERO are",
			summary: "NASA's parametric aircraft geometry + a fast 3-D aero solver.",
			blocks: [
				{
					kind: "prose",
					text: "OpenVSP (Open Vehicle Sketch Pad, NASA, written in C++) lets you build a parametric 3-D aircraft from components — wings, fuselages, tails — defined by a handful of intuitive parameters. VSPAERO is its companion aerodynamics solver: a vortex-lattice / panel method that computes whole-vehicle lift, induced drag and stability in seconds. It's the conceptual-design tool — broad and fast, not deep.",
				},
				{
					kind: "prose",
					text: "How does it differ from XFOIL? XFOIL solves one 2-D airfoil section in viscous detail. VSPAERO solves the whole 3-D aircraft but inviscidly — it captures 3-D effects (finite-wing downwash, induced drag, the influence of the tail) that a 2-D method simply can't, at the cost of the fine viscous physics. They answer different questions; you use both.",
				},
				{
					kind: "math",
					display: true,
					latex: "C_{D_i} = \\frac{C_L^2}{\\pi\\,e\\,AR}",
					unicode: "C_Di = C_L² / (π · e · AR)   (induced drag — a 3-D effect VSPAERO captures, XFOIL can't)",
					caption: "Induced drag falls with aspect ratio AR and span efficiency e — the kind of whole-wing result VSPAERO gives.",
				},
				{
					kind: "links",
					items: [
						{ label: "OpenVSP — home & download", url: "https://openvsp.org/", note: "native Windows/macOS/Linux builds" },
						{ label: "OpenVSP — ground school (tutorials)", url: "https://openvsp.org/wiki/doku.php?id=tutorial_pages", note: "step-by-step with figures" },
						{ label: "Wikipedia — Vortex lattice method", url: "https://en.wikipedia.org/wiki/Vortex_lattice_method" },
					],
				},
				{ kind: "citation", sources: ["openvsp", "wiki_vlm"], note: "OpenVSP geometry + VSPAERO vortex-lattice aerodynamics." },
			],
		},
		{
			id: "use",
			title: "Using it from AeroTUI (VSP tab)",
			summary: "Build, analyze and even mesh/solve structures without leaving the terminal.",
			blocks: [
				{
					kind: "prose",
					text: "AeroTUI drives OpenVSP through its Python API. The VSP tab (press 4) lets you create a model, set wing airfoils, run VSPAERO, and even open the FEA Structures workshop (ribs/spars → mesh → CalculiX solve). There's a wireframe view in-terminal, and the full OpenVSP GUI is one key away.",
				},
				{
					kind: "code",
					lang: "bash",
					code: [
						"# Headless aero-structural sizing from the CLI:",
						"aerotui vsp fea --span 8 --root 1.2 --tip 0.8 --ribs 3 --spar 0.35 \\",
						"                --material steel --weight 120 --loadfactor 2.5",
						"# In the TUI: tab 4 (VSP) → create wing → run VSPAERO → Structures (f)",
					].join("\n"),
					caption: "OpenVSP/VSPAERO + the FEA workshop, from AeroTUI.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Your first wing, five keys: press 4 for the VSP tab, then c (Create) to build the session wing from your airfoil.",
						"a (Analyze) runs VSPAERO on it — whole-wing C_L, induced drag, the 3-D polars.",
						"w (Wireframe) shows the geometry in-terminal; drag or arrow keys rotate it.",
						"e (Export) writes STEP/IGES/STL for CAD or meshing (see the CAD module).",
						"f (Structures) opens the FEA workshop on the same wing; r reloads, o launches the full OpenVSP GUI.",
					],
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Windows: install the native OpenVSP build from openvsp.org (the GUI is Windows-friendly). On Linux/WSL it needs libcminpack and an X server for the GUI; AeroTUI's in-terminal wireframe works without the GUI either way.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Envelope, stated plainly: VSPAERO is an INVISCID vortex-lattice/panel method. It is excellent for lift distributions, induced drag and stability derivatives, and blind to skin friction, transition and stall — pair it with the viscous 2-D tools rather than expecting either to do the other's job. Before trusting a result, run the verify/validate/record loop (XFOIL manual → Professional habits).",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Workflow: design the section in XFOIL/NeuralFoil (2-D), then take it to OpenVSP/VSPAERO to see how the whole wing/aircraft behaves in 3-D. Extract a section back out with the VSP airfoil tools to refine in 2-D again.",
				},
				{ kind: "citation", sources: ["openvsp"], note: "AeroTUI's OpenVSP integration." },
			],
		},
		{
			id: "what-vlm-gives",
			title: "What the vortex-lattice solve actually gives you",
			summary: "Lift distribution, induced drag, stability derivatives — and how to read each.",
			blocks: [
				{
					kind: "prose",
					text: "VSPAERO tiles every lifting surface with a lattice of horseshoe vortices, enforces flow tangency at each panel, and solves the resulting influence matrix — the 3-D sibling of XFOIL's panel method, and the same A·x = b linear algebra from Numerical Methods. What comes out is exactly what conceptual design needs:",
				},
				{
					kind: "list",
					items: [
						"The SPANWISE LIFT DISTRIBUTION — how hard each station of the wing works. Compare it to the ideal elliptical shape: the closer, the better the span efficiency e; a distribution peaking near the tips also warns of tip-stall tendencies.",
						"INDUCED DRAG, honestly computed from the trailing-vortex system rather than the C_L²/(πeAR) shortcut — this is where your wing's e actually comes from.",
						"STABILITY DERIVATIVES (C_L_α, C_M_α, the yaw/roll set) and the neutral point — the numbers the Stability & Control module is built on, computed for your geometry.",
						"Whole-vehicle interactions: the wing's downwash washing over the tail, winglet effects, multiple surfaces — everything a 2-D method cannot see.",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "The productive split: let XFOIL/NeuralFoil own the section (viscous drag, transition, c_l,max) and VSPAERO own the planform (distribution, induced drag, stability). A common professional workflow runs both and combines them — section profile drag from 2-D strips plus induced drag from the 3-D solve — which is precisely why this course taught you the c_l vs C_L distinction.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Stability & Control — the derivatives in use", moduleId: "stability-control", sectionId: "vspaero-derivatives" },
						{ label: "Circulation — the horseshoe-vortex model underneath", moduleId: "circulation", sectionId: "trailing-vortices" },
						{ label: "Numerical Methods — the influence-matrix solve", moduleId: "numerical-methods", sectionId: "linear-systems" },
					],
				},
				{ kind: "citation", sources: ["wiki_vlm", "openvsp", "drela_flight"], note: "Vortex-lattice outputs: lift distribution, induced drag, stability derivatives." },
			],
		},
	],
};
