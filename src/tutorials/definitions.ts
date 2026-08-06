/**
 * Tutorial Definitions
 * Pre-defined tutorials for learning AeroTUI
 */

import type { Tutorial } from "./types";

// =============================================================================
// Welcome Tour
// =============================================================================

export const welcomeTour: Tutorial = {
	id: "welcome",
	name: "Welcome Tour",
	description: "Learn the basics of AeroTUI navigation",
	duration: "2 min",
	steps: [
		{
			id: "welcome-intro",
			title: "Welcome to AeroTUI!",
			instruction: "AeroTUI is a terminal-based airfoil analysis tool. Let's take a quick tour of the interface.",
			hints: ["Press Enter or 'n' to continue"],
			trigger: { type: "manual" },
		},
		{
			id: "welcome-layout",
			title: "Three-Panel Layout",
			instruction: "The interface has three panels: Browser (left), Main (center), and Results (right). Use 'h' and 'l' to move between panels.",
			hints: ["Try pressing 'h' or 'l' to navigate, then Enter to continue"],
			trigger: { type: "manual" },
		},
		{
			id: "welcome-tabs",
			title: "Tab Navigation",
			instruction: "Use number keys 1-8 to switch tabs: Airfoils, Analysis, Design, VSP, CFD, Vault, Chat, Git. Or use Tab/Shift+Tab.",
			hints: ["Try pressing '2' to go to Analysis tab"],
			targetTab: "analysis",
			trigger: { type: "navigation", tab: "analysis" },
		},
		{
			id: "welcome-help",
			title: "Getting Help",
			instruction: "Press '?' anytime for the keybindings, and 'i' for the panel guide — a plain-language overview of whatever tab you're on (what it is, the tool behind it, how to use it). Press 'Ctrl+S' for settings.",
			hints: ["Press '?' for keys, 'i' for the guide", "The full docs live in docs/guides/"],
			trigger: { type: "key", key: "?" },
		},
		{
			id: "welcome-done",
			title: "Tour Complete!",
			instruction: "You now know the basics! Try the 'First Analysis' tutorial to analyze an airfoil.",
			trigger: { type: "manual" },
		},
	],
};

// =============================================================================
// First Analysis Tutorial
// =============================================================================

export const firstAnalysis: Tutorial = {
	id: "first-analysis",
	name: "First Analysis",
	description: "Analyze your first airfoil",
	duration: "5 min",
	prerequisites: ["welcome"],
	steps: [
		{
			id: "analysis-start",
			title: "Let's Analyze an Airfoil",
			instruction: "We'll select an airfoil and run a quick analysis. Make sure you're on the Airfoils tab (press '1').",
			targetTab: "airfoils",
			trigger: { type: "navigation", tab: "airfoils" },
		},
		{
			id: "analysis-select",
			title: "Select an Airfoil",
			instruction: "Use 'j' and 'k' to navigate the airfoil list. Select NACA 2412 (a common general-purpose airfoil).",
			hints: ["Use '/' to search for '2412'", "Press Enter to select"],
			targetPanel: "browser",
			trigger: { type: "selection", itemType: "airfoil" },
		},
		{
			id: "analysis-preview",
			title: "Airfoil Preview",
			instruction: "The main panel shows the airfoil shape. The right panel shows geometry details like thickness and camber.",
			hints: ["Notice the max thickness and camber percentages"],
			targetPanel: "main",
			trigger: { type: "manual" },
		},
		{
			id: "analysis-run",
			title: "Run Analysis",
			instruction: "Press 'a' to run a quick single-point analysis at the default conditions (Re=1M, alpha=5deg).",
			hints: ["Results will appear in the Results panel"],
			learn: "steady-flight",
			trigger: { type: "key", key: "a" },
		},
		{
			id: "analysis-results",
			title: "Understanding Results",
			instruction: "The results show CL (lift), CD (drag), CM (moment), and L/D (efficiency). Higher L/D means better aerodynamic efficiency.",
			hints: ["CL ~0.8-1.0 is typical for this airfoil at 5deg"],
			targetPanel: "results",
			learn: "how-wings-lift",
			trigger: { type: "manual" },
		},
		{
			id: "analysis-done",
			title: "Great Job!",
			instruction: "You've completed your first analysis! Try the 'Understanding Polars' tutorial next.",
			trigger: { type: "manual" },
		},
	],
};

// =============================================================================
// Understanding Polars Tutorial
// =============================================================================

export const understandingPolars: Tutorial = {
	id: "understanding-polars",
	name: "Understanding Polars",
	description: "Generate and interpret polar curves",
	duration: "7 min",
	prerequisites: ["first-analysis"],
	steps: [
		{
			id: "polar-intro",
			title: "What is a Polar?",
			instruction: "A polar is a graph showing how CL and CD vary with angle of attack (alpha). It reveals the airfoil's full performance envelope.",
			trigger: { type: "manual" },
		},
		{
			id: "polar-settings",
			title: "Check Settings",
			instruction: "Press Ctrl+S to open settings. You can adjust Re, Mach, and the alpha range for polar generation.",
			hints: ["Default: Re=1M, alpha from -5deg to 15deg"],
			trigger: { type: "key", key: "s", ctrl: true },
		},
		{
			id: "polar-generate",
			title: "Generate Polar",
			instruction: "Close settings (Esc), ensure an airfoil is selected, then press 'p' to generate a polar.",
			hints: ["This analyzes the airfoil at many angles"],
			trigger: { type: "key", key: "p" },
		},
		{
			id: "polar-read",
			title: "Reading the Polar",
			instruction: "The polar table shows alpha, CL, CD, L/D, and CM for each angle. Look for CL_max (maximum lift) and L/D_max (best efficiency).",
			hints: ["CL_max occurs just before stall"],
			targetPanel: "main",
			learn: "boundary-layer",
			trigger: { type: "manual" },
		},
		{
			id: "polar-characteristics",
			title: "Key Characteristics",
			instruction: "Below the table you'll see: CL_max (stall limit), (L/D)_max (cruise efficiency), alpha_0 (zero-lift angle), and CD_min.",
			hints: ["Higher L/D_max = more efficient airfoil"],
			learn: "steady-flight",
			trigger: { type: "manual" },
		},
		{
			id: "polar-done",
			title: "Polar Expert!",
			instruction: "You now understand polars! Try the Design tab to modify airfoil geometry.",
			trigger: { type: "manual" },
		},
	],
};

// =============================================================================
// Design Tab Basics
// =============================================================================

export const designBasics: Tutorial = {
	id: "design-basics",
	name: "Design Tab Basics",
	description: "Learn to modify airfoil geometry",
	duration: "8 min",
	prerequisites: ["understanding-polars"],
	steps: [
		{
			id: "design-intro",
			title: "The Design Tab",
			instruction: "The Design tab lets you modify airfoil geometry like XFOIL's GDES. Press '3' to go there.",
			targetTab: "design",
			trigger: { type: "navigation", tab: "design" },
		},
		{
			id: "design-sliders",
			title: "Geometry Sliders",
			instruction: "Use j/k to select a slider (TFAC, TSET, FLAP, etc.) and h/l to adjust values. Changes preview in real-time.",
			hints: ["The airfoil shape updates as you adjust"],
			targetPanel: "browser",
			trigger: { type: "manual" },
		},
		{
			id: "design-thickness",
			title: "Adjusting Thickness",
			instruction: "Select 'TFAC t/c' and adjust it. This scales the airfoil thickness - useful for structural requirements.",
			hints: ["Try making it thicker (move right)"],
			trigger: { type: "manual" },
		},
		{
			id: "design-camber",
			title: "Adjusting Camber",
			instruction: "Select 'TFAC camber'. More camber = more lift at low angles, but also more drag.",
			hints: ["Gliders often use high-camber airfoils"],
			learn: "how-wings-lift",
			trigger: { type: "manual" },
		},
		{
			id: "design-flap",
			title: "Adding Flap Deflection",
			instruction: "Select 'FLAP' to simulate a trailing edge flap. Positive = down (more lift), negative = up (less lift).",
			hints: ["This is how real aircraft increase lift for landing"],
			trigger: { type: "manual" },
		},
		{
			id: "design-compare",
			title: "Compare Mode",
			instruction: "Press 'v' to cycle display modes. 'both' shows original (gray) and modified (green) overlaid.",
			hints: ["Great for seeing your changes"],
			trigger: { type: "key", key: "v" },
		},
		{
			id: "design-analyze",
			title: "Analyze Modified Airfoil",
			instruction: "Press 'a' to analyze your modified airfoil and see how performance changed.",
			trigger: { type: "key", key: "a" },
		},
		{
			id: "design-done",
			title: "Designer Certified!",
			instruction: "You can now modify airfoils! Press 'r' to reset changes, or save your design with 'e' (export).",
			trigger: { type: "manual" },
		},
	],
};

// =============================================================================
// XFOIL Graphics Tutorial
// =============================================================================

export const xfoilGraphics: Tutorial = {
	id: "xfoil-graphics",
	name: "XFOIL Graphics",
	description: "Use XFOIL's native plots to visualize Cp, polars, and boundary layers",
	duration: "5 min",
	prerequisites: ["first-analysis"],
	steps: [
		{
			id: "xgfx-intro",
			title: "XFOIL Graphics Overview",
			instruction:
				"XFOIL can draw native X11 plots for Cp distributions, polar sweeps, and boundary layer variables. " +
				"These open in a separate window and can be switched without restarting XFOIL.",
			hints: ["Make sure an airfoil is selected first"],
			trigger: { type: "manual" },
		},
		{
			id: "xgfx-ensure-airfoil",
			title: "Select an Airfoil",
			instruction: "Navigate to the Airfoils tab (press '1') and select any airfoil with Enter.",
			targetTab: "airfoils",
			trigger: { type: "navigation", tab: "airfoils" },
		},
		{
			id: "xgfx-open-cp",
			title: "Open a Cp Plot",
			instruction:
				"Press Shift+C to open an XFOIL Cp (pressure coefficient) plot. " +
				"A new window will appear showing Cp vs x/c at the default alpha.",
			hints: ["Shift+C spawns a new XFOIL session in OPER mode"],
			// OpenTUI lowercases keys — the dispatched event is key:"c", shift:true.
			trigger: { type: "key", key: "c", shift: true },
		},
		{
			id: "xgfx-switch-polar",
			title: "Open the Polar Plots",
			instruction:
				"Press Shift+P to open the multi-panel XFOIL polar plot " +
				"(CL-alpha, CL-CD, CM-alpha, and transition). Tip: in command mode ':xfoil polar' " +
				"switches an existing window instead of opening a new one.",
			hints: ["Shift+P opens the polar plot window"],
			trigger: { type: "key", key: "p", shift: true },
		},
		{
			id: "xgfx-switch-bl",
			title: "Fetch the Boundary Layer",
			instruction:
				"Press Shift+B to fetch and display the boundary-layer data (H, Cf, transition). " +
				"H indicates whether the BL is laminar (~2.5) or turbulent (~1.4). Tip: in command mode " +
				"':xfoil h/cf/n/ue' switch the plotted BL variable.",
			hints: ["Shift+B fetches & displays the boundary layer"],
			trigger: { type: "key", key: "b", shift: true },
		},
		{
			id: "xgfx-change-alpha",
			title: "Change Alpha",
			instruction:
				"You can re-analyze at a different angle: ':xfoil cp 8' shows Cp at alpha=8 degrees. " +
				"This runs XFOIL at the new alpha and redraws the plot.",
			hints: ["Works with any plot type: ':xfoil h 12', ':xfoil cf 3', etc."],
			trigger: { type: "manual" },
		},
		{
			id: "xgfx-close",
			title: "Closing XFOIL Windows",
			instruction:
				"Type ':xfoil close' to terminate the XFOIL session and close the graphics window. " +
				"You can also just press Shift+C/P/B again to start a fresh session.",
			trigger: { type: "manual" },
		},
		{
			id: "xgfx-done",
			title: "XFOIL Graphics Master!",
			instruction:
				"You now know how to use XFOIL's native graphics: Cp plots, polars, " +
				"and all boundary layer variables — all switchable within a single session.",
			trigger: { type: "manual" },
		},
	],
};

// =============================================================================
// CFD & the Flow-Field Viewer (OpenFOAM)
// =============================================================================

export const cfdViewer: Tutorial = {
	id: "cfd-viewer",
	name: "CFD & the Flow-Field Viewer",
	description: "Run OpenFOAM and explore the flow field in the terminal",
	duration: "8 min",
	prerequisites: ["understanding-polars"],
	steps: [
		{
			id: "cfd-intro",
			title: "What CFD Buys You",
			instruction:
				"NeuralFoil (~1 ms) and XFOIL (~0.1 s) MODEL the flow. OpenFOAM SIMULATES it — it solves the Navier-Stokes equations over a mesh of ~16,000 cells, so it resolves separation, stall, and the wake that the cheaper tools can only approximate. The price is minutes per point. That's physics, not slow code.",
			hints: ["Use CFD to confirm the hard cases, not to explore"],
			trigger: { type: "manual" },
		},
		{
			id: "cfd-tab",
			title: "The CFD Tab",
			instruction: "Press '5' to open the CFD tab. It needs an OpenFOAM install detected on your system (it says so at the top); if it's missing, see openfoam.org.",
			targetTab: "cfd",
			trigger: { type: "navigation", tab: "cfd" },
		},
		{
			id: "cfd-run",
			title: "Run a Solve",
			instruction:
				"Press 'r' to run one point. The TUI suspends and the solver log streams live so you watch the residuals fall; it resumes with Cl/Cd/Cm and a convergence sparkline. (This takes ~1-2 minutes — press Enter here to keep reading.)",
			hints: ["'p' runs an alpha-sweep that overlays on the Analysis-tab polars"],
			trigger: { type: "manual" },
		},
		{
			id: "cfd-field",
			title: "See the Field — in the Terminal",
			instruction:
				"After a solve, press 'f' to cycle the in-terminal field view: SURFACE (the field painted on the airfoil) then VOLUME (the flow-plane contour AROUND it — the iconic CFD picture: stagnation, suction, wake). It's GPU-rendered (WebGPU) and pushed to the terminal via kitty/sixel.",
			hints: ["Engage the centre panel and the arrows rotate the view"],
			targetPanel: "main",
			trigger: { type: "manual" },
		},
		{
			id: "cfd-colorby",
			title: "Colour by Any Field",
			instruction:
				"Press Shift+F to cycle which quantity colours the view: pressure, velocity, Mach — whatever the case computed. Velocity, for instance, shows the freestream accelerating over the suction side (that acceleration IS the lift).",
			trigger: { type: "manual" },
		},
		{
			id: "cfd-glyphs-streams",
			title: "Glyphs & Streamlines",
			instruction:
				"On the flow view, 'g' overlays velocity GLYPHS (arrows showing direction + speed) and 's' overlays STREAMLINES (the paths fluid follows — watch them bunch over the top). These are ParaView's Glyph and StreamTracer filters, in your terminal. They compose.",
			hints: ["Both overlay the volume/flow view"],
			trigger: { type: "manual" },
		},
		{
			id: "cfd-load",
			title: "Load Any Result",
			instruction:
				"You don't have to run the solve here. ':foam <case-dir-or-.foam>' loads ANY external OpenFOAM case — it inspects the fields and drops you into the viewer. AeroTUI becomes a lightweight in-terminal post-processor for CFD you ran elsewhere.",
			hints: ["'v' opens the case in the full desktop ParaView when you want it"],
			trigger: { type: "manual" },
		},
		{
			id: "cfd-done",
			title: "CFD Explorer!",
			instruction:
				"You can now run and SEE high-fidelity CFD without leaving the terminal. For the deep version — what RANS and kOmegaSST mean, the fidelity ladder, why the solvers are C++ — read docs/guides/TOOLS.md (press 'i' on this tab for the quick version).",
			trigger: { type: "manual" },
		},
	],
};

// =============================================================================
// 3D Geometry with OpenVSP
// =============================================================================

export const vspBasics: Tutorial = {
	id: "vsp-basics",
	name: "3D Geometry with OpenVSP",
	description: "Put your airfoil on a 3D wing and view it in the terminal",
	duration: "5 min",
	prerequisites: ["first-analysis"],
	steps: [
		{
			id: "vsp-intro",
			title: "From 2D Section to 3D Wing",
			instruction:
				"An airfoil is a 2D slice; a real wing is 3D. OpenVSP (NASA's parametric aircraft-geometry tool, C++) builds the wing — span, sweep, dihedral, twist, an airfoil at each station — and VSPAERO computes its 3D flow, including INDUCED drag (the drag of making lift with a finite wing, which doesn't exist in 2D).",
			trigger: { type: "manual" },
		},
		{
			id: "vsp-tab",
			title: "The VSP Tab",
			instruction: "Press '4' to open the VSP tab. The status panel shows whether OpenVSP is available; the GUI binary is often missing (the Python wheel ships the API + solvers, not the GUI) — which is exactly why the in-terminal 3D view exists.",
			targetTab: "vsp",
			trigger: { type: "navigation", tab: "vsp" },
		},
		{
			id: "vsp-view",
			title: "The In-Terminal 3D View",
			instruction:
				"Engage the centre panel and the arrows rotate the model. Press 's' to toggle wireframe ↔ solid-shaded — the solid view uses the same GPU pipeline (WebGPU → kitty/sixel) as the CFD field viewer, so dense models rotate smoothly.",
			targetPanel: "main",
			trigger: { type: "manual" },
		},
		{
			id: "vsp-done",
			title: "3D Ready!",
			instruction:
				"You can now take a 2D section into 3D. For the full story on OpenVSP, VSPAERO, and induced drag, read docs/guides/TOOLS.md (or press 'i' on this tab).",
			trigger: { type: "manual" },
		},
	],
};

// =============================================================================
// All Tutorials
// =============================================================================

export const ALL_TUTORIALS: Tutorial[] = [
	welcomeTour,
	firstAnalysis,
	understandingPolars,
	designBasics,
	xfoilGraphics,
	cfdViewer,
	vspBasics,
];

export function getTutorialById(id: string): Tutorial | undefined {
	return ALL_TUTORIALS.find((t) => t.id === id);
}

// Note: getAvailableTutorials is defined in store.ts to access tutorialState internally
