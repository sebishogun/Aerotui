/**
 * Module: Compressibility & Critical Mach.
 *
 * Why low-speed aerodynamics quietly assumes constant density, when that breaks
 * (Mach), how we correct for it (Prandtl–Glauert / Karman–Tsien — exactly what
 * AeroTUI uses for CPmin → Mcrit), and what goes wrong transonically (the
 * supersonic pocket, the shock, drag divergence).
 */

import type { Module } from "../types";

export const COMPRESSIBILITY: Module = {
	id: "compressibility",
	title: "Compressibility & Critical Mach",
	subtitle: "When air stops behaving like an incompressible fluid",
	level: "advanced",
	minutes: 10,
	sections: [
		{
			id: "mach",
			title: "The Mach number — when density changes matter",
			summary: "Below ~M 0.3 air is effectively incompressible; above it, density variation bites.",
			blocks: [
				{
					kind: "prose",
					text: "Everything so far quietly assumed density ρ is constant. That's an excellent approximation at low speed, but air IS compressible, and as you approach the speed of sound the pressure changes around the airfoil become large enough to change the density too. The governing number is the Mach number — speed over the local speed of sound:",
				},
				{
					kind: "math",
					display: true,
					latex: "M = \\frac{V}{a}, \\qquad a = \\sqrt{\\gamma R T}",
					unicode: "M = V / a ,   a = √(γRT)   (a = speed of sound; γ = 1.4 for air)",
				},
				{
					kind: "prose",
					text: "Rule of thumb: below about M = 0.3 the density variation is under ~5% and we ignore it (incompressible). Above that, compressibility corrections matter, and near M = 1 the physics changes character entirely.",
				},
				{
					kind: "ascii",
					diagramId: "machCone",
					caption: "Why M = 1 is special. Subsonic: pressure waves outrun the body and spread ahead, warning the air. Supersonic: the body outruns its own waves, which pile into a Mach cone (a shock). sin μ = 1/M.",
					art: [
						"  SUBSONIC  M<1                 SUPERSONIC  M>1",
						"     (((  •  )))                       \\\\  ___",
						"   waves spread out,            •========  >   Mach cone (shock)",
						"   reach the air ahead                //  ‾‾‾",
						"                                  waves pile up; sin μ = 1/M",
						"   air gets 'warned'           the body outruns its own sound",
					].join("\n"),
				},
				{ kind: "citation", sources: ["anderson_fundamentals"], note: "Mach number and the incompressibility threshold." },
			],
		},
		{
			id: "corrections",
			title: "Compressibility corrections (what AeroTUI uses)",
			summary: "Prandtl–Glauert and Karman–Tsien scale an incompressible Cp up to a compressible one.",
			blocks: [
				{
					kind: "prose",
					text: "You can often avoid re-solving the whole flow: take the incompressible pressure coefficient and scale it for Mach. The simplest is the Prandtl–Glauert rule; XFOIL (and AeroTUI's CPmin/critical-Mach maths) uses the more accurate Karman–Tsien form:",
				},
				{
					kind: "math",
					display: true,
					latex: "C_p = \\frac{C_{p,0}}{\\sqrt{1 - M_\\infty^2}} \\quad\\text{(Prandtl–Glauert)}",
					unicode: "Cp = Cp,0 / √(1 − M∞²)     (Prandtl–Glauert: suction deepens as M rises)",
				},
				{
					kind: "prose",
					text: "The message is the same either way: as free-stream Mach rises, the suction peak gets DEEPER. Push Mach high enough and the local flow over the suction peak reaches the speed of sound. That free-stream Mach is the critical Mach number, Mcrit — and AeroTUI computes it for you from the Cp distribution.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "See it: press c to fetch Cp, or run :crit — AeroTUI reports CPmin and the critical Mach. Run a Mach sweep (:set sweep mach then :polar) with the XFOIL engine and watch the coefficients shift as compressibility kicks in.",
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "drela_xfoil"], note: "Prandtl–Glauert / Karman–Tsien compressibility corrections." },
			],
		},
		{
			id: "transonic",
			title: "Critical Mach, the shock & drag divergence",
			summary: "Past Mcrit a supersonic pocket forms, ends in a shock, and drag rises sharply.",
			blocks: [
				{
					kind: "prose",
					text: "Above Mcrit the airfoil is still flying subsonically, but a pocket of LOCALLY supersonic flow forms over the suction peak. Supersonic flow can't decelerate smoothly back to subsonic — it does so through a shock wave: a near-discontinuous jump in pressure. The shock thickens the boundary layer (often separating it), and wave drag appears. Drag climbs steeply — the drag-divergence Mach number — which is why airliners cruise just below it.",
				},
				{
					kind: "ascii",
					diagramId: "transonic",
					art: [
						"  M<1  →→→        ___ sonic line ___        SHOCK",
						"                _-‾   M > 1 pocket   ‾-_     |",
						"        ______-‾                        ‾---|__",
						"   ____-‾‾                                   ‾‾‾----___",
						"  ( airfoil )                                          ",
						"   ‾‾‾----_______________________________________----‾‾‾",
						"  free stream subsonic, but a supersonic pocket forms over the top",
					].join("\n"),
					caption: "Transonic flow: above Mcrit a supersonic (M>1) pocket forms over the airfoil and terminates in a shock — the onset of wave drag.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This is the boundary of XFOIL's and NeuralFoil's validity: they handle weak compressibility via the correction, but strong shocks and separated transonic flow need a compressible CFD solver. Knowing Mcrit tells you when you've left the low-speed tools behind.",
				},
				{
					kind: "links",
					items: [
						{ label: "NASA — Mach number & compressible flow", url: "https://www.grc.nasa.gov/www/k-12/airplane/mach.html" },
						{ label: "Wikipedia — Critical Mach number", url: "https://en.wikipedia.org/wiki/Critical_Mach_number" },
						{ label: "Wikipedia — Prandtl–Glauert transformation", url: "https://en.wikipedia.org/wiki/Prandtl%E2%80%93Glauert_transformation" },
					],
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — why the V³ power penalty bites at speed", moduleId: "steady-flight", sectionId: "dynamic-pressure" },
						{ label: "How a Wing Makes Lift — the suction peak that goes sonic first", moduleId: "how-wings-lift", sectionId: "cambridge" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals"], note: "Critical Mach, transonic shocks and drag divergence." },
			],
		},
	],
};
