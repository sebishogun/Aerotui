/**
 * Module: CAD & Manufacturing (applied).
 *
 * The last link in the chain: turning an analysed/optimised section into a
 * manufacturable 3D part. Covers the file-format landscape (STEP/IGES vs
 * STL/OBJ vs .dat), FreeCAD as the free cross-platform CAD that runs on any OS,
 * OpenVSP as AeroTUI's built-in conceptual-CAD bridge (real export commands),
 * and Windows-first guidance with the WSL2 caveat — most professional CAD is
 * Windows-only, so FreeCAD is the any-OS escape hatch.
 */

import type { Module } from "../types";

export const CAD: Module = {
	id: "cad",
	title: "CAD & Manufacturing",
	subtitle: "From an optimised section to a real part — FreeCAD on any OS",
	level: "intro",
	minutes: 16,
	sections: [
		{
			id: "from-analysis-to-part",
			title: "From an airfoil to a manufacturable part",
			summary: "What CAD adds on top of analysis, and the file formats that carry the geometry.",
			blocks: [
				{ kind: "heading", text: "Where CAD fits", level: 2 },
				{
					kind: "prose",
					text: "AeroTUI gets you an optimised 2-D section and — through OpenVSP — a 3-D wing or blade surface. CAD (Computer-Aided Design) is the next step: turn that surface into a SOLID with real thickness, then add the things a part needs to exist — spar caps, a root fitting, bolt holes, a mounting boss, fillets — and produce drawings or toolpaths. Analysis tells you the shape should work; CAD makes a shape you can actually build.",
				},
				{
					kind: "ascii",
					diagramId: "cadPipeline",
					caption: "The AeroTUI → CAD → manufacture pipeline. AeroTUI owns the left half; CAD owns the right.",
					art: [
						"  AeroTUI                         CAD                  Make",
						"  ───────                         ───                  ────",
						"  optimise section  ─.dat──▶  loft / thicken  ─STEP─▶  CAD detailing",
						"        │                     into a solid            (fillets, holes,",
						"        │                          │                   fittings, drawings)",
						"        ▼                          ▼                        │",
						"  build 3-D in OpenVSP  ─STEP/IGES─┘                  ─STL─▶ 3-D print / CNC",
						"        └────────────────────────────STL──────────────────▶ CFD / FEA mesh",
					].join("\n"),
				},
				{ kind: "heading", text: "The file-format landscape", level: 3 },
				{
					kind: "list",
					items: [
						".dat (Selig/Lednicer) — a list of airfoil x,y points. AeroTUI's native airfoil interchange; the SEED for any 3-D model.",
						"STEP (ISO 10303) & IGES — exact SOLID/surface interchange. This is the format you hand between CAD packages: it preserves true curved geometry (NURBS), not a faceted approximation. Prefer STEP.",
						"STL & OBJ — a MESH of triangles approximating the surface. Right for 3-D printing, CFD/FEA meshing, and visualisation; wrong for precision CAD editing (it has lost the underlying curves).",
						"DXF / SVG — 2-D profiles and drawings (laser cutting, rib templates, documentation).",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Rule of thumb: STEP to move a part BETWEEN CAD programs (geometry stays exact); STL to MANUFACTURE or MESH it (geometry becomes triangles). Sending STL to a machinist or importing it for editing is the classic beginner mistake — you can't cleanly fillet a triangle soup.",
				},
				{ kind: "citation", sources: ["wiki_cad", "wiki_step"] },
			],
		},
		{
			id: "freecad",
			title: "FreeCAD — free, parametric, runs on every OS",
			summary: "The any-OS CAD: Windows, macOS, Linux, even WSL2. Opens STEP from OpenVSP.",
			blocks: [
				{ kind: "heading", text: "Why FreeCAD", level: 2 },
				{
					kind: "prose",
					text: "FreeCAD is a free, open-source (LGPL), fully PARAMETRIC 3-D modeller — and crucially it runs natively on Windows, macOS AND Linux (and inside WSL2 with WSLg). That cross-platform reach is exactly why it is the CAD tool to learn first: whatever machine a student is on, FreeCAD is available and costs nothing. It is parametric (edit a dimension, the model updates), Python-scriptable (automate repetitive blade-section work), and reads the STEP/IGES that OpenVSP exports.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "The hard truth about professional CAD: SolidWorks, Autodesk Inventor, Fusion 360, CATIA and Solid Edge are Windows-only (Fusion adds macOS; none run natively on Linux). University labs standardise on them, but they are paid and OS-locked. FreeCAD is the escape hatch that works everywhere — and it interoperates with all of them through STEP.",
				},
				{ kind: "heading", text: "Getting an AeroTUI shape into FreeCAD", level: 3 },
				{
					kind: "list",
					ordered: true,
					items: [
						"Airfoil-first: export the section from AeroTUI as a .dat, then in FreeCAD use the Curves workbench's 'Airfoil import' (or read the points into a sketch) to get the profile curve. Scale to chord, repeat per station, and Loft between them to make the wing/blade solid.",
						"Surface-first: build the wing/blade in OpenVSP, export STEP, and just open it in FreeCAD — the solid arrives ready to detail (add a spar, shell it, cut holes).",
						"Then detail it: Part Design workbench for fillets/pockets/pads; TechDraw for dimensioned drawings; Mesh/export for STL when it's time to print.",
					],
				},
				{
					kind: "links",
					items: [
						{ label: "FreeCAD — download (Windows / macOS / Linux)", url: "https://www.freecad.org/downloads.php" },
						{ label: "FreeCAD documentation & tutorials", url: "https://wiki.freecad.org/" },
						{ label: "FreeCAD Curves workbench (airfoil/NURBS tools)", url: "https://github.com/tomate44/CurvesWB" },
					],
				},
				{
					kind: "code",
					lang: "bash",
					caption: "Install FreeCAD — same tool, every platform.",
					code: [
						"winget install FreeCAD.FreeCAD      # Windows",
						"brew install --cask freecad         # macOS",
						"sudo apt install freecad            # Linux / WSL2 (WSLg shows the GUI)",
					].join("\n"),
				},
				{ kind: "citation", sources: ["freecad", "wiki_cad"] },
			],
		},
		{
			id: "openvsp-bridge",
			title: "OpenVSP — AeroTUI's built-in CAD bridge",
			summary: "Build the 3-D wing/blade from your sections and export STEP/IGES/STL — real commands.",
			blocks: [
				{
					kind: "prose",
					text: "You don't have to leave AeroTUI to get to 3-D. OpenVSP (NASA's conceptual-design tool, wired into the VSP tab) takes your airfoil sections and builds a parametric wing or blade, then exports the CAD/mesh formats above. It is the practical bridge from a 2-D polar to a 3-D model — and it's cross-platform too (the Windows installer ships a native GUI; the Python API runs anywhere).",
				},
				{
					kind: "code",
					lang: "bash",
					caption: "Export a VSP model to CAD (STEP/IGES) or mesh (STL/OBJ) — headless CLI.",
					code: [
						"# Solid/surface interchange for CAD editing (exact geometry)",
						"aerotui vsp export step wing.step",
						"aerotui vsp export iges wing.iges",
						"",
						"# Mesh for 3-D printing, CFD or FEA (exports the session model)",
						"aerotui vsp export stl wing.stl",
						"aerotui vsp export obj wing.obj",
						"",
						"# Push the working airfoil out as a .dat (seed for a CAD loft)",
						"#   command mode inside the TUI:  :vspexport",
					].join("\n"),
				},
				{
					kind: "callout",
					tone: "note",
					text: "Supported VSP export formats: stl, obj, step, iges, dxf, svg. Use STEP/IGES when the next stop is FreeCAD/SolidWorks; STL/OBJ when it's a printer or a mesher; DXF/SVG for 2-D rib templates and drawings. The FEA tab separately writes an STL plus a CalculiX .inp deck when you mesh a structure.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Per the Setup module, the OpenVSP GUI is a native desktop app (Windows installer at openvsp.org); on Linux/WSL2 the Python API + exports work, but the GUI needs an X server (and the Wayland workaround in the project notes). For pure geometry export, the headless CLI above is enough.",
				},
				{ kind: "citation", sources: ["openvsp", "wiki_step"] },
			],
		},
		{
			id: "windows-first-cad",
			title: "Platform reality: Windows, WSL2 & CAD",
			summary: "Run analysis in WSL2, run CAD on Windows, share files at /mnt/c — and FreeCAD bridges both.",
			blocks: [
				{
					kind: "prose",
					text: "Most students are on Windows, and that is fortunate for CAD specifically — it is where almost all professional CAD runs. But the command-line analysis half of this toolchain (AeroTUI, XFOIL, NeuralFoil, OpenFOAM, CalculiX) is happiest on Linux. The clean answer is to use BOTH, the way the Setup module lays out.",
				},
				{
					kind: "list",
					items: [
						"Heavy command-line / solvers → WSL2 (a real Linux on Windows): apt-install the solvers, run AeroTUI there, enjoy the Unix tooling the manuals assume.",
						"CAD & 3-D GUI work → native Windows: FreeCAD (or SolidWorks/Fusion/Inventor if your lab provides them), and the OpenVSP GUI.",
						"Share files across the boundary: WSL2 mounts your Windows drive at /mnt/c, so export a STEP from WSL into /mnt/c/Users/you/... and open it in Windows FreeCAD — no copying.",
						"On macOS/Linux, skip the split: FreeCAD and the solvers all run natively; only the Windows-only commercial CAD is off the table (FreeCAD covers it).",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "WSL2 is the single biggest upgrade to a Windows development environment — a genuine Linux kernel, one PowerShell command to install. But it is a DEV environment, not a CAD environment: GPU-accelerated CAD and the polished commercial packages stay on the Windows side. Learn WSL2 for the analysis, keep FreeCAD for the modelling, and you are covered on any machine. (See Setup → 'WSL2 — a real Linux'.)",
				},
				{
					kind: "problem",
					prompt:
						"You optimised a blade section in AeroTUI, lofted the blade in OpenVSP, and now need to (1) hand the geometry to a friend running SolidWorks, (2) 3-D print a scale model, and (3) mesh it for a CFD check. Which export format for each, and why?",
					given: ["VSP export formats: stl, obj, step, iges, dxf, svg"],
					hint: "Exact solid geometry vs a triangle mesh — which task needs which?",
					working: [
						"(1) SolidWorks editing → STEP (or IGES): exact NURBS solid, edits cleanly across CAD packages.",
						"(2) 3-D printer → STL: slicers want a watertight triangle mesh.",
						"(3) CFD mesher → STL (or OBJ): a surface mesh is exactly what the mesher consumes.",
					],
					answer:
						"STEP for the CAD hand-off (precision geometry survives), STL for both the printer and the CFD mesh (a triangle mesh is what each of those tools wants). Never send STL to the SolidWorks user — they'd get un-editable facets instead of a real solid.",
				},
				{ kind: "citation", sources: ["microsoft_wsl", "freecad", "wiki_step"] },
			],
		},
		{
			id: "end-to-end",
			title: "End-to-end: section → solid → made",
			summary: "The full checklist tying AeroTUI's analysis, FEA and CAD together.",
			blocks: [
				{
					kind: "prose",
					text: "Putting the whole toolchain in order — every step is something you've now seen in a module:",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Design & optimise the 2-D section (Design tab → o, the Genetic-Optimization module) at the section's design Reynolds number.",
						"Export it: :vspexport (or the CLI) writes the .dat.",
						"Build the 3-D wing/blade in OpenVSP from your sections (chord + twist schedule from the Wind-Turbine module).",
						"Export STEP for CAD, and STL for meshing/printing (aerotui vsp export …).",
						"Detail the solid in FreeCAD — spar, shell, root fitting, holes, fillets, drawings.",
						"Check the structure: mesh + solve in the FEA tab (VSP → Structures, CalculiX) to confirm it survives the loads before you commit material.",
						"Manufacture: STL → 3-D print or CNC; DXF rib templates → laser cutter.",
					],
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This is the arc of the whole course: the governing equations explain WHY the section works, XFOIL/NeuralFoil + the GA find a GOOD section, BEM turns sections into a rotor, FEA proves it's STRONG enough, and CAD makes it REAL. Analysis without manufacture is a simulation; CAD is where it becomes a part.",
				},
				{
					kind: "links",
					items: [
						{ label: "FreeCAD — getting started", url: "https://wiki.freecad.org/Getting_started" },
						{ label: "OpenVSP — downloads & tutorials", url: "https://openvsp.org/" },
						{ label: "STEP vs STL — exchange formats explained (Wikipedia)", url: "https://en.wikipedia.org/wiki/ISO_10303" },
					],
				},
				{ kind: "citation", sources: ["freecad", "openvsp", "wiki_cad"] },
			],
		},
	],
};
