/** Student guide to the current CFD controls and the limits of their evidence. */
import type { Module } from "../types";

export const CFD_MANUAL: Module = {
	id: "cfd-manual",
	title: "Manual — CFD with OpenFOAM and SU2",
	subtitle: "Choose tools, inspect convergence and retain the evidence",
	level: "advanced",
	minutes: 5,
	sections: [
		{
			id: "what",
			title: "What to learn before running CFD",
			summary: "A completed solve, converged solution and qualified method are separate claims.",
			blocks: [
				{ kind: "prose", text: "AeroTUI offers OpenFOAM and SU2 as separate CFD backends. CFD adds a volume mesh and computed flow fields to inspect, but its accuracy depends on geometry, mesh, physical model and numerical settings. No CFD configuration is currently qualified for release. The OpenFOAM tutorial route is a fixed kOmegaSST diagnostic; its completion does not qualify the owned mesh workflow or SU2." },
				{ kind: "list", items: [
					"Start by reading this guide and the CFD theory lesson. Neither requires installing or running a solver.",
					"Choose one backend and inspect its setup. A detected executable, successful operation check and scientifically qualified method are different states.",
					"Allow minutes to hours per point depending on the case and machine. Inspect one point before requesting a sweep.",
					"Record geometry, conditions, solver version, model and reference definitions. Compare against appropriate measured reference data and assess mesh and geometry sensitivity.",
				] },
				{ kind: "xref", items: [{ label: "CFD & Turbulence — convergence and wall resolution", moduleId: "cfd-theory", sectionId: "running-a-solve" }] },
				{ kind: "citation", sources: ["versteeg_cfd"], note: "Finite-volume modeling and numerical verification." },
			],
		},
		{
			id: "use",
			title: "Set up one backend and inspect a point",
			summary: "Choose a backend, review conditions, run, inspect and save.",
			blocks: [
				{ kind: "prose", text: "Use :start to choose the CFD exercise, read its instructions and select OpenFOAM with field export or SU2 in Set up tools. The chooser installs nothing. Setup inspects that feature; verification and applying an existing installation are separate actions. Review the versions, platform requirements and exact proposed operation before applying a setup." },
				{ kind: "code", lang: "text", code: [
					"5                 # CFD workspace",
					"b                 # cycle backend; read any disabled reason",
					"i / u             # inspect setup / refresh cached tool and support checks",
					"Enter             # engage a panel; Esc leaves it when no run is active",
					"j/k then h/l      # in Browser: choose and adjust a condition",
					"r                 # run one point; inspect completion and convergence",
					"Esc               # cancel an active run; wait for solver cleanup",
					"p / Shift+D       # polar sweep / edit its angle distribution",
					"Shift+B           # compare both backends sequentially when available",
					"[ / ]             # select a comparison result",
					"Shift+S           # save current CFD evidence to the Vault",
				].join("\n"), caption: "Current CFD workspace controls. Unsupported requests stay disabled; a setup pass does not qualify accuracy." },
				{ kind: "list", ordered: true, items: [
					"Select the airfoil and review Reynolds number, angle, Mach, backend and fidelity. A preset changes actual model and numerical settings; the tutorial uses its fixed diagnostic setup. Follow the displayed compatibility reasons.",
					"After a run, read completion, convergence and support separately. An exit code of zero proves process completion. Residual and sustained force histories determine the recorded numerical convergence checks.",
					"Check wall resolution against the selected model and wall treatment. Retain clipping, mesh quality, warnings and unconverged results; do not hide them by choosing a shorter history window.",
					"Inspect reference definitions and uncertainty, then repeat with suitable mesh and geometry controls. Agreement between two solvers alone does not establish accuracy.",
				] },
				{ kind: "callout", tone: "warning", text: "Use the setup route's exact compatibility requirements. OpenFOAM distributions and versions are not interchangeable. Native Windows, WSL and other platform installation acceptance remain release work; an arbitrary package named openfoam is not proof that AeroTUI's selected route will work." },
			],
		},
		{
			id: "reading-the-fields",
			title: "Read fields with their units and provenance",
			summary: "Inspect the selected result and its actual exported fields.",
			blocks: [
				{ kind: "prose", text: "The in-terminal OpenFOAM field viewer uses CPU rendering by default and a supported terminal graphics path; WebGPU is experimental. SU2 field artifacts can be opened in ParaView when exported. These views do not replace all of ParaView's tools, and a plausible image is not an accuracy test." },
				{ kind: "code", lang: "text", code: [
					"f                 # OpenFOAM field view: none, surface, volume",
					"Shift+F           # cycle the case's field variable",
					"g / s             # velocity glyphs / streamlines",
					"v                 # open the selected case or field artifact in ParaView",
					":foam <path>      # inspect an external OpenFOAM case",
					"x                 # leave the external case and return to your run",
				].join("\n"), caption: "Field controls depend on the selected result and available exported data." },
				{ kind: "list", items: [
					"Read the field name, units, legend range and selected result first. Dimensional pressure, kinematic pressure and pressure coefficient are different quantities; do not compare their raw color ranges.",
					"Check geometry alignment, the domain and the near-wall region. Inspect pressure and velocity together; a smooth picture can conceal an unconverged or under-resolved solution.",
					"A wake or pressure feature is something to investigate, not proof of drag, separation or stall accuracy. Use force histories, wall quantities and appropriate reference comparisons.",
					"An externally loaded case has its own geometry, units and conditions. Verify its provenance before comparing it with the current airfoil's result.",
				] },
				{ kind: "xref", items: [{ label: "How a Wing Makes Lift — pressure and streamline curvature", moduleId: "how-wings-lift", sectionId: "cambridge" }] },
				{ kind: "citation", sources: ["versteeg_cfd"], note: "Interpretation requires the physical model and numerical evidence." },
			],
		},
	],
};
