/**
 * Module: Stability & Control.
 *
 * The flight-mechanics chapter: why lift alone doesn't make an airplane — it
 * must also trim (moments balance) and be stable (disturbances die out).
 * Builds the pitching moment and the aerodynamic center, the neutral point and
 * static margin, CG limits, tail sizing by volume coefficient, and the VSPAERO
 * tie-in (stability derivatives from the vortex-lattice solve).
 */

import type { Module } from "../types";

export const STABILITY_CONTROL: Module = {
	id: "stability-control",
	title: "Stability & Control",
	subtitle: "Trim, the neutral point, static margin & tail sizing — why airplanes fly straight",
	level: "core",
	minutes: 10,
	sections: [
		{
			id: "trim-and-stability",
			title: "Two different questions: trim and stability",
			summary: "Balanced moments keep the nose where you put it; stability brings it back when a gust moves it.",
			blocks: [
				{
					kind: "prose",
					text: "Steady Flight balanced the forces; this module balances the MOMENTS — and then asks what happens when that balance is disturbed. These are two different questions, and confusing them is the classic beginner error. TRIM asks: do the pitching moments about the center of gravity sum to zero, so the aircraft holds its attitude hands-off? STABILITY asks: if a gust nudges the angle of attack, does the aircraft generate a moment that pushes it back (stable), leaves it wherever it ended up (neutral), or pushes it further away (unstable)?",
				},
				{
					kind: "ascii",
					art: [
						"   STABLE            NEUTRAL           UNSTABLE",
						"   \\     /                              __--o--__",
						"    \\ o /            ---o---           /         \\",
						"     \\_/",
						"   ball returns      ball stays        ball runs away",
						"",
						"   trim = the ball is AT the bottom/level point right now",
						"   stability = the SHAPE of the bowl around it",
					].join("\n"),
					caption: "The ball-in-a-bowl picture. Trim is an equilibrium point existing; stability is the equilibrium being restoring. An aircraft needs both, and they are set by different design choices.",
				},
				{
					kind: "prose",
					text: "This module treats STATIC stability — the sign of the initial restoring moment. Whether the resulting oscillation then damps out (the short-period and phugoid motions) is DYNAMIC stability, a course of its own; a positively stable, well-proportioned airplane usually inherits acceptable dynamics, which is why static margin is the designer's first-order handle.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — the force balance this module extends with moments", moduleId: "steady-flight", sectionId: "four-forces" },
					],
				},
				{ kind: "citation", sources: ["nelson_stability", "drela_flight"], note: "Static vs dynamic stability; trim as moment equilibrium." },
			],
		},
		{
			id: "pitching-moment",
			title: "The pitching moment & the aerodynamic center",
			summary: "c_m depends on where you measure it — except at one magic point, the aerodynamic center.",
			blocks: [
				{
					kind: "prose",
					text: "Pressure over a section produces not just lift and drag but a MOMENT — a torque about whatever reference point you pick, made dimensionless like the forces:",
				},
				{
					kind: "math",
					display: true,
					latex: "c_m = \\frac{M'}{\\tfrac12\\rho V^2 c^2}\\qquad(\\text{2-D section, per unit span; nose-up positive})",
					unicode: "c_m = M′ / (½ρV²c²)      (2-D section; nose-up positive)",
					caption: "One more chord in the denominator than the force coefficients — a moment is a force times an arm.",
				},
				{
					kind: "prose",
					text: "The moment depends on the reference point, which seems to make it useless — until you find the one point where it does not depend on the angle of attack. That is the AERODYNAMIC CENTER (ac): thin-airfoil theory puts it at the quarter-chord, and real subsonic sections sit very close to that. About the ac, the moment is a constant of the section, written c_m,ac. For a symmetric airfoil c_m,ac = 0; camber makes it NEGATIVE (nose-down) — a typical value for a section like the NACA 2412 is c_m,ac ≈ −0.05. This is the pitching-moment price of camber that the airfoil-geometry section promised.",
				},
				{
					kind: "prose",
					text: "Now put the section on an aircraft. Taking moments about the center of gravity, trim requires C_M,cg = 0 — and static stability requires that the moment fight any change in angle of attack:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\text{trim: } C_{M,cg}=0,\\qquad \\text{stability: } \\frac{dC_{M}}{d\\alpha}<0",
					unicode: "trim:  C_M,cg = 0        stability:  dC_M/dα < 0   (nose-up gust → nose-down response)",
					caption: "Both at once: the C_M(α) line must cross zero (trim) with a negative slope (stability).",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "See the design bind: a cambered flying wing with the CG at the aerodynamic center has C_M = c_m,ac < 0 — a permanent nose-down moment with no α-dependence to trim it away. It cannot fly hands-off without help: a tail, a canard, or reflexed camber. The tail is not decoration; it is what makes the moment equation solvable.",
				},
				{
					kind: "xref",
					items: [
						{ label: "How a Wing Makes Lift — airfoil geometry & camber", moduleId: "how-wings-lift", sectionId: "airfoil-geometry" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "nelson_stability"], note: "Pitching moment, the aerodynamic center at c/4, and the trim/stability conditions." },
			],
		},
		{
			id: "neutral-point",
			title: "The neutral point & static margin",
			summary: "The whole aircraft has an aerodynamic center too; how far the CG sits ahead of it IS the stability.",
			blocks: [
				{
					kind: "prose",
					text: "Add up every lifting surface — wing, tail, and the (destabilizing) fuselage — and the complete aircraft has its own aerodynamic center: the NEUTRAL POINT x_np, the spot where the total moment does not change with angle of attack. Its name says what happens there: put the center of gravity exactly at the neutral point and dC_M/dα = 0 — the aircraft is neutrally stable, indifferent to disturbances. The distance the CG sits AHEAD of the neutral point, expressed in mean chords, is the STATIC MARGIN — the single most quoted stability number in aircraft design:",
				},
				{
					kind: "math",
					display: true,
					latex: "SM = \\frac{x_{np}-x_{cg}}{\\bar c},\\qquad \\frac{dC_M}{d\\alpha} = -a\\,\\cdot SM",
					unicode: "SM = (x_np − x_cg)/c̄        dC_M/dα = −a · SM   (a = the aircraft lift-curve slope)",
					caption: "CG ahead of the neutral point ⇒ SM > 0 ⇒ negative moment slope ⇒ statically stable. Typical transports and trainers carry SM ≈ 5–15%.",
				},
				{
					kind: "prose",
					text: "The physics is a lever arm. Gust the nose up and the extra lift acts through the neutral point; if the CG is ahead of it, that extra lift pitches the nose back DOWN — restoring. Move the CG aft of the neutral point and the same extra lift pitches the nose further UP — divergent. This is why loading matters operationally: the CG has certified LIMITS. The aft limit is the stability boundary (approach the neutral point and the airplane becomes twitchy, then unstable); the forward limit is a control boundary (so much restoring moment that the elevator runs out of authority to raise the nose for landing flare). Every weight-and-balance sheet a pilot fills in is this section applied.",
				},
				{
					kind: "problem",
					prompt: "An aircraft has its CG at 30% of the mean chord and its neutral point at 42%. Its lift-curve slope is a = 4.9 per radian. Find the static margin and the pitch-stiffness slope dC_M/dα, per radian and per degree. Is it stable?",
					given: ["x_cg = 0.30 c̄", "x_np = 0.42 c̄", "a = 4.9 rad⁻¹"],
					hint: "SM = (x_np − x_cg)/c̄, then dC_M/dα = −a·SM.",
					working: [
						"SM = 0.42 − 0.30 = 0.12  →  12% static margin",
						"dC_M/dα = −4.9 × 0.12 = −0.588 per rad",
						"per degree: −0.588 × π/180 = −0.0103 per °",
					],
					answer: "SM = 12% (a healthy, docile value) and dC_M/dα ≈ −0.59 rad⁻¹ ≈ −0.010 per degree — negative, so statically stable: each degree of nose-up disturbance generates about a hundredth of a C_M nose-down to undo it.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — the lift-curve slope a used here", moduleId: "steady-flight", sectionId: "lift-curve" },
					],
				},
				{ kind: "citation", sources: ["nelson_stability", "drela_flight"], note: "Neutral point, static margin and CG limits." },
			],
		},
		{
			id: "tail-sizing",
			title: "Sizing the tail: volume coefficients",
			summary: "How big and how far back — the one-number rules that place the empennage.",
			blocks: [
				{
					kind: "prose",
					text: "The tail earns its keep twice: it TRIMS (its lift, usually a small download, cancels the wing's nose-down c_m,ac and the CG offset) and it STABILIZES (sitting far aft, any change in α changes its lift on a long arm, driving the restoring moment that puts the neutral point behind the CG). Both effects scale with the same product — tail area times tail arm — so designers non-dimensionalize exactly that product and reuse values that worked before:",
				},
				{
					kind: "math",
					display: true,
					latex: "V_H = \\frac{S_t\\,l_t}{S\\,\\bar c},\\qquad V_V = \\frac{S_v\\,l_v}{S\\,b}",
					unicode: "V_H = S_t·l_t / (S·c̄)   (horizontal)        V_V = S_v·l_v / (S·b)   (vertical)",
					caption: "S_t, l_t: tail area and moment arm (CG to tail ac). Typical values, accumulated from decades of aircraft: V_H ≈ 0.4–0.7 and V_V ≈ 0.02–0.05 for conventional light aircraft.",
				},
				{
					kind: "prose",
					text: "The recipe a first design actually follows: pick V_H from a similar successful aircraft, choose the tail arm your fuselage gives you, and the tail area falls out (S_t = V_H·S·c̄/l_t). A longer fuselage buys a smaller tail for the same stability — area and arm trade directly inside the product. The same logic sizes the fin with V_V for weathercock (yaw) stability. Volume coefficients are the reason so many airplanes look alike: the physics rewards the same proportions.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Configuration is a choice of where the balancing surface goes, not whether one exists: a canard puts the trimming surface ahead of the wing (lifting upward instead of downloading, but demanding care because it destabilizes — the neutral point moves forward); a flying wing bakes trim into the airfoil itself with reflexed camber and accepts a slim margin. Same equations, different arrangements of the terms.",
				},
				{ kind: "citation", sources: ["nelson_stability", "anderson_fundamentals"], note: "Tail volume coefficients and empennage sizing practice." },
			],
		},
		{
			id: "vspaero-derivatives",
			title: "Measuring it: stability derivatives from VSPAERO",
			summary: "The vortex-lattice solve returns dC_M/dα and friends — the tool tie-in for this whole module.",
			blocks: [
				{
					kind: "prose",
					text: "Everything above is computable before any flight test, because the quantities involved — lift-curve slopes, moment slopes, the neutral point — are exactly what a 3-D vortex-lattice method produces. VSPAERO's stability run perturbs the model about the trim state (α, β, rotation rates) and differences the results into STABILITY DERIVATIVES: C_L_α, C_M_α, the yaw and roll derivatives, and from them the neutral point. That is this module's mathematics executed numerically on your geometry.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Build the aircraft in the VSP tab (4 → c creates the session wing; add a tail in the OpenVSP GUI via o for a full stability model).",
						"Run VSPAERO (a) — the analysis view; a stability-type run reports the derivative set alongside the polars.",
						"Read dC_M/dα: negative = statically stable, and −dC_M/dα ÷ C_L_α is your static margin, exactly as derived in this module.",
						"Move the CG in the model and watch the margin respond — the cheapest CG-limits study you will ever run.",
					],
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Envelope, as always: VSPAERO is inviscid, so its derivatives are honest where lift is linear (cruise, gentle maneuvers) and blind to the stall-adjacent behavior where real CG-aft handling problems live. Use it to place the neutral point and size the tail; leave the deep post-stall to flight test and higher-fidelity tools — and run the verify/validate/record loop (XFOIL manual → Professional habits) on these numbers like any others.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Manual: OpenVSP & VSPAERO — the tool this section drives", moduleId: "openvsp-manual", sectionId: "what" },
						{ label: "Manual: XFOIL — the professional verification loop", moduleId: "xfoil-manual", sectionId: "professional-habits" },
						{ label: "Next module: The Governing Equations — down into the fluid itself", moduleId: "governing-equations", sectionId: "continuum" },
					],
				},
				{ kind: "citation", sources: ["openvsp", "wiki_vlm", "nelson_stability"], note: "Stability derivatives from vortex-lattice analysis." },
			],
		},
	],
};
