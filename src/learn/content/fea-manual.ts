/**
 * Tool manual: FEA / Structures (OpenVSP + CalculiX).
 *
 * The structural half of AeroTUI: build ribs/spars/skin on a wing, mesh it,
 * solve it with CalculiX, and read von Mises stress + tip deflection + a safety
 * factor — the in-terminal equivalent of OpenVSP's Structures workshop. Teaches
 * the FEA basics (discretise → K u = F → stress), then the exact AeroTUI
 * pipeline, controls, the aero-structural wizard, solver robustness, CLI/MCP and
 * Windows/WSL notes.
 */

import type { Module } from "../types";

export const FEA_MANUAL: Module = {
	id: "fea-manual",
	title: "Manual — FEA / Structures (CalculiX)",
	subtitle: "Will the wing survive the lift? Mesh it, solve it, read the safety factor",
	level: "advanced",
	minutes: 10,
	sections: [
		{
			id: "why-structures",
			title: "Why structures — will the wing survive the lift?",
			summary: "Aerodynamics makes the load; FEA tells you whether the structure can carry it.",
			blocks: [
				{ kind: "heading", text: "From load to stress", level: 2 },
				{
					kind: "prose",
					text: "Every other tool in AeroTUI computes the AERODYNAMIC load — lift, drag, the pressure distribution. None of them tell you whether the wing will physically survive that load. A wing is a cantilever beam: clamped at the root, lifted along its span, it bends up and the material feels stress. Too much stress and it yields or breaks. Finite Element Analysis (FEA) answers the structural question: given this geometry, this material, and this load, what is the stress everywhere, how far does it deflect, and is there margin left?",
				},
				{
					kind: "prose",
					text: "FEA works by discretizing the part into many small elements (a mesh), writing the stiffness of each, and assembling them into one big linear system relating the forces to the displacements:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\mathbf{K}\\,\\mathbf{u}=\\mathbf{F}",
					unicode: "K u = F        (stiffness × displacement = force)",
					caption: "Solve for the nodal displacements u; differentiate to get strains, multiply by stiffness to get the stress field.",
				},
				{
					kind: "prose",
					text: "The stress at a point is a tensor (six numbers). To judge 'is this too much?' for a ductile metal you collapse it into one equivalent number — the VON MISES stress — and compare it to the material's yield strength. The ratio is the FACTOR of SAFETY:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\text{FoS}=\\dfrac{\\sigma_\\text{yield}}{\\sigma_\\text{von Mises,\\,max}}",
					unicode: "Factor of Safety = σ_yield / σ_vonMises,max",
					caption: "FoS > 1 means the structure stays below yield; aircraft typically want a margin (and an extra 1.5 ultimate factor on top).",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This closes the design loop the CAD and wind-turbine modules point to: optimize the section aerodynamically, build the 3-D shape, then come here to prove it's strong enough before you cut metal. AeroTUI computes σ_vonMises,max for you and divides by the material yield to report the safety factor directly.",
				},
				{ kind: "citation", sources: ["wiki_fem", "wiki_vonmises", "wiki_factor_safety"] },
			],
		},
		{
			id: "how-aerotui-fea",
			title: "How AeroTUI runs the solve",
			summary: "VSP geometry → ribs/spars/skin → mesh → CalculiX static deck → .frd → von Mises field.",
			blocks: [
				{
					kind: "prose",
					text: "The Structures (FEA) view drives a real pipeline end to end, entirely from the terminal. You add internal structure to a wing, mesh it, and solve — the result comes back as a color-mapped stress field rendered in-terminal.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Geometry: an OpenVSP wing carries the FEA structure — AddFeaStruct on the wing, then AddFeaPart for each rib, spar and the skin.",
						"Mesh: ComputeFeaMesh turns the parts into a finite-element surface mesh (an STL) plus a CalculiX .inp input deck.",
						"Load case: AeroTUI appends a static step — clamp the wing's centerline (the root boundary condition) and apply the lift up at the tips — so the deck is a solvable cantilever-bending problem.",
						"Solve: CalculiX (ccx) solves K u = F and writes a .frd results file.",
						"Read back: the .frd is parsed for the displacement and stress fields, von Mises is computed per node, and the wing is drawn as a viridis-colored GPU mesh (von Mises or displacement, optionally on the deformed shape).",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "The mesh matters. Too coarse and the peak stress is under-resolved (FEA under-predicts at stress concentrations); refine until the peak von Mises stops changing — that's mesh convergence, the FEA face of the verify step in the professional loop (XFOIL manual → Professional habits). The view reports node and element counts so you can see how fine you are.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "The solve runs in an isolated subprocess. CalculiX can hard-crash on a pathological structure (see robustness below); isolating it means a failed solve reports an error instead of taking the whole TUI down with it. The parsers, the deck builder and the von Mises calculation are pure and unit-tested; the live mesh+solve is covered by scripts/e2e/fea-verify.sh.",
				},
				{ kind: "citation", sources: ["calculix", "openvsp", "wiki_fem"] },
			],
		},
		{
			id: "structures-view",
			title: "The Structures (FEA) view",
			summary: "Browser shortcut f; build parts, pick a material, mesh, solve, view the field.",
			blocks: [
				{
					kind: "prose",
					text: "Open it from the VSP tab's browser with f (Structures). Build the structure on the session wing, choose a material, then mesh and solve. The view reloads on entry and whenever the OpenVSP GUI window closes, so structure you build in the GUI panels shows up here too.",
				},
				{
					kind: "code",
					lang: "text",
					caption: "Structures view controls (center panel).",
					code: [
						"n          add a structure (on the session wing)",
						"b / p      add a rib / spar  (spars auto-clamped ≲0.45 chord)",
						"h / l      move the selected part along span / chord",
						"x          delete the selected part",
						"m          mesh → render the FEM mesh (node/element counts)",
						"s          solve (CalculiX) → von Mises + tip deflection + safety factor",
						"w          aero-structural wizard — size for 100 kg · 2.5 g, PASS/FAIL",
						"c          cycle material (Aluminium / Steel / Titanium / CFRP / …)",
						"t / d      cycle field (von Mises ↔ displacement) / toggle deformed shape",
						"j/k · tab  select parts · next structure",
						"arrows/drag · r   rotate the 3-D view · reload",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "Materials cycle through Aluminium (6061-T6 / 7075-T6), Steel 4130, Titanium Ti-6Al-4V, CFRP and more — each with proper SI stiffness (E), density and yield strength, so the deflection and safety factor are physical.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Why the override? OpenVSP exports an oddly-scaled material (its 'aluminium' comes through at ~1.4 GPa, ~50× too soft). AeroTUI ignores that and substitutes real SI material properties — otherwise every deflection would be wildly wrong. If a stress result looks absurd, check which material is selected, not just the mesh.",
				},
				{ kind: "citation", sources: ["openvsp", "calculix"] },
			],
		},
		{
			id: "wizard-robustness",
			title: "The aero-structural wizard & solver robustness",
			summary: "Size for a flight load (limit-load n·W), and why a bad structure fails loudly.",
			blocks: [
				{ kind: "heading", text: "The wizard (key w)", level: 2 },
				{
					kind: "prose",
					text: "The aero-structural wizard sizes the structure against a real flight load in one step: it builds wing + ribs + spar, meshes, applies a design load of weight × load-factor (default 100 kg at 2.5 g), solves, and returns PASS/FAIL against a target safety factor. It is the fastest way to ask 'is this structure strong enough to fly?'.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "The wizard sizes from the integrated lift n·W (the standard limit-load method: in a steady n-g pull-up the wing must carry n times the weight) rather than from a VSPAERO run. VSPAERO's result extraction is flaky here (it returns empty), so the robust, physical choice is the integrated load — n × weight — applied to the structure.",
				},
				{ kind: "heading", text: "When the solve fails", level: 3 },
				{
					kind: "prose",
					text: "A finite-element model only solves if the structure is properly connected and constrained. An under-braced or disconnected structure (a floating rib, a single spar with nothing tying it down) makes the stiffness matrix singular — CalculiX's SPOOLES solver then hard-crashes. AeroTUI treats that as a loud, actionable failure, not a silent zero-stress 'success'.",
				},
				{
					kind: "list",
					items: [
						"A singular/under-braced model → the solve fails with guidance ('add more ribs/spars'), never a bogus zero-stress pass.",
						"Spars are auto-clamped to ≲0.45 chord: an aft spar sits on the thin trailing edge and crashes the mesher, so the location is capped.",
						"Subprocess isolation means even a CalculiX crash leaves the TUI alive — you get the error and can fix the structure.",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "If a solve fails, the fix is almost always topological: add ribs and a spar so the load has a connected path from the skin to the clamped root. A real wing box is ribs + spar(s) + skin acting together — model that, not a lone part.",
				},
				{ kind: "citation", sources: ["calculix", "wiki_fem"] },
			],
		},
		{
			id: "cli-mcp-platform",
			title: "Headless CLI, MCP & platform notes",
			summary: "aerotui vsp fea …, the FEA MCP tools, and CalculiX on Windows via WSL2.",
			blocks: [
				{
					kind: "code",
					lang: "bash",
					caption: "One-shot aero-structural sizing from the command line (no TUI).",
					code: [
						"aerotui vsp fea --span 8 --root 1.2 --tip 0.8 --ribs 3 --spar 0.35 \\",
						"                --material steel --weight 120 --loadfactor 2.5",
						"",
						"# JSON for scripting (nodes, elements, maxVonMises_MPa, safetyFactor, pass)",
						"aerotui vsp fea --span 10 --ribs 4 --material titanium --weight 100 --json",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "It prints the wing + structure summary, the mesh size, the design load in kN (weight × g), the max von Mises stress, the tip deflection, the safety factor and a PASS/FAIL verdict. For AI agents, the same capabilities are MCP tools: vsp_fea_list_structures, vsp_fea_add_structure, vsp_fea_add_part, vsp_fea_delete_part, vsp_fea_mesh, vsp_fea_solve, vsp_fea_list_materials and vsp_fea_aerostructural.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Windows: CalculiX (the ccx solver) is easiest inside WSL2 (sudo apt install calculix-ccx), exactly like the other heavy solvers — see Setup → 'The heavy tools'. Run the FEA from AeroTUI under WSL2; the OpenVSP geometry side has a native Windows build. On macOS/Linux, ccx installs natively.",
				},
				{
					kind: "problem",
					prompt:
						"A 100 kg aircraft pulls a 2.5 g manoeuvre. (a) What limit load must each wing-pair carry? (b) Aircraft add a 1.5 ultimate factor on top — what ultimate load? (c) The solve reports a peak von Mises of 180 MPa in 6061-T6 aluminium (yield 276 MPa). What is the safety factor against yield, and does it pass a target of 1.5?",
					given: ["m = 100 kg", "n = 2.5 g", "ultimate factor 1.5", "σ_vonMises,max = 180 MPa", "6061-T6 yield = 276 MPa"],
					hint: "Limit load = n·m·g; ultimate = 1.5 × limit; FoS = σ_yield / σ_vonMises.",
					working: [
						"(a) L_limit = n·m·g = 2.5 × 100 × 9.81 = 2452 N ≈ 2.45 kN",
						"(b) L_ult = 1.5 × 2452 = 3679 N ≈ 3.68 kN",
						"(c) FoS = 276 / 180 = 1.53",
					],
					answer:
						"Limit load ≈ 2.45 kN, ultimate ≈ 3.68 kN, and FoS = 276/180 ≈ 1.53 — just above the 1.5 target, so it passes (barely). AeroTUI computes exactly this safety factor (σ_yield / σ_vonMises,max) and reports PASS/FAIL for you.",
				},
				{
					kind: "links",
					items: [
						{ label: "CalculiX — open-source FEA solver", url: "https://www.calculix.de/" },
						{ label: "Finite element method (Wikipedia)", url: "https://en.wikipedia.org/wiki/Finite_element_method" },
						{ label: "von Mises yield criterion (Wikipedia)", url: "https://en.wikipedia.org/wiki/Von_Mises_yield_criterion" },
					],
				},
				{ kind: "citation", sources: ["calculix", "microsoft_wsl", "wiki_factor_safety"] },
			],
		},
	],
};
