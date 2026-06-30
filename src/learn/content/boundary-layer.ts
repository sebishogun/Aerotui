/**
 * Module: The Boundary Layer & Viscosity.
 *
 * Prandtl's split is the single approximation that made viscous aerodynamics
 * computable. This module builds it from scratch: where drag and stall actually
 * come from, the thicknesses that quantify the layer, laminar vs turbulent and
 * the e^N transition model AeroTUI uses, and separation — the limit the BL panel
 * is built to predict.
 */

import type { Module } from "../types";

export const BOUNDARY_LAYER: Module = {
	id: "boundary-layer",
	title: "The Boundary Layer",
	subtitle: "Prandtl's thin skin — where drag and stall are born",
	level: "core",
	minutes: 13,
	sections: [
		{
			id: "prandtls-split",
			title: "Prandtl's split (1904): the great approximation",
			summary: "Viscosity matters only in a thin skin — solve that, treat the rest as inviscid.",
			blocks: [
				{
					kind: "prose",
					text: "Air is barely viscous, yet you cannot ignore viscosity — it is the entire source of drag and the reason wings stall. The paradox stood until 1904, when Ludwig Prandtl resolved it with one idea: at high Reynolds number, viscous effects are confined to a very thin layer hugging the surface — the boundary layer. Inside it, velocity climbs from zero at the wall (the no-slip condition) to the free-stream value; outside it, the flow behaves as if inviscid.",
				},
				{
					kind: "quote",
					text: "It simplifies the equations of fluid flow by dividing the flow field into two areas: one inside the boundary layer, dominated by viscosity and creating the majority of drag … and one outside the boundary layer, where viscosity can be neglected.",
					attribution: "Wikipedia, “Boundary layer” (CC BY-SA 4.0)",
					url: "https://en.wikipedia.org/wiki/Boundary_layer",
				},
				{
					kind: "prose",
					text: "That split is why XFOIL works the way it does: solve the outer flow with a fast inviscid panel method, solve the thin boundary layer with cheap 1-D equations, and couple them. Two easy problems instead of one impossible one.",
				},
				{ kind: "citation", sources: ["prandtl_1904", "wiki_bl", "schlichting"], note: "Prandtl's boundary-layer hypothesis and the two-region split." },
			],
		},
		{
			id: "thicknesses",
			title: "Measuring the layer: δ, δ*, θ and the shape factor H",
			summary: "Displacement and momentum thickness summarise the layer in two numbers.",
			blocks: [
				{
					kind: "prose",
					text: "The boundary-layer thickness δ (where u reaches ~99% of the edge speed) is fuzzy, so engineers use two integral measures that are sharp. The displacement thickness δ* is how far the wall would have to move out, in a hypothetical inviscid flow, to push away the same mass the viscous layer blocks. The momentum thickness θ does the same for momentum — and θ is what skin-friction drag is proportional to.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\delta^* = \\int_0^\\infty\\!\\Big(1-\\frac{u}{U}\\Big)\\,dy, \\qquad \\theta = \\int_0^\\infty\\!\\frac{u}{U}\\Big(1-\\frac{u}{U}\\Big)\\,dy",
					unicode: "δ* = ∫ (1 − u/U) dy        θ = ∫ (u/U)(1 − u/U) dy",
				},
				{
					kind: "ascii",
					diagramId: "blThickness",
					caption: "The velocity profile u(y) rises from 0 at the wall to U at the edge (δ ≈ 99%). The shaded velocity DEFICIT (U − u) is what the integrals measure: δ* (mass deficit) and θ (momentum deficit, ∝ skin-friction drag).",
					art: [
						"   y ^            u = U  (edge, δ)",
						"     |          /|::::|  <- deficit (U − u): the shaded gap",
						"     |        /  |::::|     δ* = ∫(1−u/U)dy   (mass)",
						"     |      /    |::::|     θ  = ∫(u/U)(1−u/U)dy (momentum)",
						"     |    /      |::::|",
						"     |  /        |::::|",
						"   __|/__________|____|___ wall   (u = 0 at the wall)",
						"        u(y) profile      U",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "Their ratio is the shape factor H = δ*/θ — a single number that tells you the health of the layer. Low H (~1.4) is a full, turbulent, attached profile; rising H means the profile is becoming distended and is about to separate. AeroTUI's BL panel colour-codes exactly this H.",
				},
				{
					kind: "citation", sources: ["schlichting", "drela_flight"], note: "Displacement/momentum thickness and the shape factor." },
			],
		},
		{
			id: "laminar-turbulent",
			title: "Laminar, turbulent & transition (the e^N method)",
			summary: "Two flow states, a thickening layer, and how AeroTUI predicts the switch.",
			blocks: [
				{
					kind: "prose",
					text: "The layer starts laminar — smooth, layered, low friction, but fragile. As it runs downstream it thickens (δ grows like √x), small disturbances amplify, and at some point it trips to turbulent — chaotic, thicker, higher friction, but far more resistant to separation because turbulent mixing keeps the near-wall flow energetic.",
				},
				{
					kind: "ascii",
					diagramId: "boundaryLayer",
					art: [
						"  U  ->->->->->->->->->->->->->->->->->->->->->->->->->->->->->",
						"                                  : transition",
						"   free stream (no friction)      :       turbulent: thick, FULL",
						"                            .     :       profile, mixes -> resists",
						"   thin               .--'     .--+--._    separation",
						"   laminar        .--'     .--'   :    '--.____",
						"   (fragile)  .--'     .--'       :              '-----.____",
						"  ####|####|####|####|####|####|##|##|#####|######|########|## wall",
						"      |    |    |    |    |        :   profile fills out after transition",
						"   velocity 0 at the wall -> U at the edge of the layer;  delta ~ sqrt(x)",
						"   LAMINAR (thin, low drag)  ->  TRANSITION  ->  TURBULENT (thick, more drag)",
					].join("\n"),
					caption: "Boundary-layer profiles thickening along a wall: laminar (concave, low friction) → transition → turbulent (fuller, thicker).",
				},
				{
					kind: "image",
					asset: "bl-transition-settles-ccbysa3.png",
					alt: "Schlieren photograph of the hot plume above a candle: a smooth laminar column that rises, becomes wavy, and breaks down into chaotic turbulent eddies.",
					caption: "Real transition, made visible: the schlieren plume above a candle rises laminar (smooth column), goes unstable, then breaks into turbulence — exactly the laminar→transition→turbulent sequence on a wing. Press d to view.",
					credit: "Gary Settles — CC BY-SA 3.0 (Wikimedia Commons).",
				},
				{
					kind: "prose",
					text: "Predicting WHERE it trips is the e^N method: track how much the most-unstable disturbance has amplified; when the amplification factor ñ reaches a critical value Ncrit (≈9 for a clean wind tunnel), call it transition. AeroTUI reconstructs this ñ envelope from the BL data — it's the Amplification (e^N) readout in the BL panel and the `:xfoil n` plot.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "See it: press Shift+B on an airfoil to fetch the boundary layer, and watch ñ climb toward Ncrit and the transition point it predicts. Raise the Reynolds number (:set re) and transition marches forward.",
				},
				{ kind: "citation", sources: ["schlichting", "drela_xfoil", "wiki_bl"], note: "Laminar/turbulent boundary layers and e^N transition prediction." },
			],
		},
		{
			id: "separation",
			title: "Separation & stall",
			summary: "Against a strong adverse pressure gradient the layer lets go — and lift collapses.",
			blocks: [
				{
					kind: "prose",
					text: "Past the suction peak the pressure rises again toward the trailing edge — an adverse pressure gradient that pushes back on the boundary layer. The near-wall fluid, already slowed by friction, can run out of momentum, halt, and reverse. When it does, the flow separates from the surface: the boundary layer leaves the wing, a thick wake forms, pressure drag spikes and lift drops. That is stall.",
				},
				{
					kind: "ascii",
					diagramId: "separation",
					caption: "Into a rising pressure the near-wall profile loses momentum, goes inflected, then reverses. Where it reverses is the separation point — the boundary layer lets go and the wing stalls.",
					art: [
						"  flow slows ->  pressure rises ->  ADVERSE GRADIENT",
						"    -->      -->     ->     ->      .   (arrows shrink)",
						"   |U          |U        |U_       |  reversed",
						"   | \\          | \\       |  )      | <-- near wall",
						"   |  |         | |       | /       |",
						"  _|__|________|_|_______●_________ wall",
						"   full       inflected  ^ SEPARATION POINT -> reversed flow",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "Turbulent layers resist separation far better than laminar ones (the fuller profile carries more near-wall momentum) — which is why dimples, trips and vortex generators deliberately trip the layer turbulent. In AeroTUI, separation shows up as Cf going negative and H shooting up in the BL panel; the stall-detection logic keys off exactly these.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Lift and its destroyer share an address. The suction that makes lift (Module: How a Wing Makes Lift) creates the adverse gradient that, pushed too far by angle of attack, separates the boundary layer and ends it. Stall is lift eating itself.",
				},
				{
					kind: "links",
					items: [
						{ label: "Wikipedia — Boundary layer", url: "https://en.wikipedia.org/wiki/Boundary_layer" },
						{ label: "NASA — Boundary layer", url: "https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/boundary-layer/" },
						{ label: "MIT OCW 16.100 — viscous flows / BL lectures", url: "https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/pages/lecture-notes/" },
					],
				},
				{ kind: "citation", sources: ["schlichting", "nasa_lift", "drela_flight"], note: "Separation, adverse pressure gradients, and stall." },
			],
		},
	],
};
