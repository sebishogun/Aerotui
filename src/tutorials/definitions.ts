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
			instruction: "Use number keys 1-6 to switch tabs: Airfoils, Analysis, Design, Vault, Git, Chat. Or use Tab/Shift+Tab.",
			hints: ["Try pressing '2' to go to Analysis tab"],
			targetTab: "analysis",
			trigger: { type: "navigation", tab: "analysis" },
		},
		{
			id: "welcome-help",
			title: "Getting Help",
			instruction: "Press '?' anytime to see all keyboard shortcuts. Press 'Ctrl+S' for settings.",
			hints: ["Press '?' to see the help overlay"],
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
			trigger: { type: "key", key: "a" },
		},
		{
			id: "analysis-results",
			title: "Understanding Results",
			instruction: "The results show CL (lift), CD (drag), CM (moment), and L/D (efficiency). Higher L/D means better aerodynamic efficiency.",
			hints: ["CL ~0.8-1.0 is typical for this airfoil at 5deg"],
			targetPanel: "results",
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
			trigger: { type: "manual" },
		},
		{
			id: "polar-characteristics",
			title: "Key Characteristics",
			instruction: "Below the table you'll see: CL_max (stall limit), (L/D)_max (cruise efficiency), alpha_0 (zero-lift angle), and CD_min.",
			hints: ["Higher L/D_max = more efficient airfoil"],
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
			trigger: { type: "key", key: "C", shift: true },
		},
		{
			id: "xgfx-switch-polar",
			title: "Switch to Polar View",
			instruction:
				"Type ':xfoil polar' in command mode to switch the same window to a multi-panel polar plot " +
				"(CL-alpha, CL-CD, CM-alpha, and transition). No new session is created — it reuses the existing one.",
			hints: ["Press ':' to enter command mode, then type 'xfoil polar'"],
			trigger: { type: "action", action: "xfoil-plot" },
		},
		{
			id: "xgfx-switch-bl",
			title: "Switch to Boundary Layer",
			instruction:
				"Type ':xfoil h' to view the shape parameter (H) vs x. " +
				"H indicates whether the boundary layer is laminar (~2.5) or turbulent (~1.4). " +
				"Other BL variables: ':xfoil cf' (skin friction), ':xfoil n' (amplification), ':xfoil ue' (edge velocity).",
			hints: ["All :xfoil commands reuse the active XFOIL session"],
			trigger: { type: "action", action: "xfoil-plot" },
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
// All Tutorials
// =============================================================================

export const ALL_TUTORIALS: Tutorial[] = [
	welcomeTour,
	firstAnalysis,
	understandingPolars,
	designBasics,
	xfoilGraphics,
];

export function getTutorialById(id: string): Tutorial | undefined {
	return ALL_TUTORIALS.find((t) => t.id === id);
}

// Note: getAvailableTutorials is defined in store.ts to access tutorialState internally
