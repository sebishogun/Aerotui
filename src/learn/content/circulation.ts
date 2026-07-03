/**
 * Module: Circulation & Vorticity.
 *
 * The deep "why" behind lift, expanded from the one equation in How a Wing Makes
 * Lift: what circulation Γ actually is, the Kutta–Joukowski theorem L′ = ρUΓ,
 * why a sharp trailing edge fixes a unique Γ (the Kutta condition), the starting
 * vortex and Kelvin's theorem that demand it, vorticity ω = ∇×u as the real
 * object, and how panel methods exploit all of this to compute lift.
 */

import type { Module } from "../types";

export const CIRCULATION: Module = {
	id: "circulation",
	title: "Circulation & Vorticity",
	subtitle: "What Γ really is, Kutta–Joukowski, the starting vortex & Kelvin's theorem",
	level: "core",
	minutes: 9,
	sections: [
		{
			id: "what-is-circulation",
			title: "What circulation actually is",
			summary: "The net 'swirl' of the flow around the wing — and lift is proportional to it.",
			blocks: [
				{
					kind: "prose",
					text: "You arrive here from How a Wing Makes Lift with one loose thread: the lift theorem L′ = ρUΓ names a quantity Γ that was only sketched. This module makes circulation rigorous — what Γ is, why a unique value develops, where the vorticity lives — and by the end the panel method you will use daily is just this theory, discretized. Walk a closed loop around the airfoil and add up how much the wind pushes you along the loop. If the flow over the top is faster than underneath, that sum isn't zero — there's a net circulation, a 'bound swirl' the wing carries with it. Formally, circulation Γ is the line integral of velocity around a closed curve:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\Gamma=\\oint_C \\mathbf{u}\\cdot d\\mathbf{l}",
					unicode: "Γ = ∮_C  u · dl     (add up the along-loop velocity around any curve enclosing the wing)",
				},
				{
					kind: "image",
					asset: "circulation-kutta-mclean-ccbysa3.png",
					alt: "Two flow patterns around the same airfoil. Top: zero-lift flow, the rear stagnation point on the upper surface, flow wrapping around the sharp trailing edge. Bottom: lifting flow with circulation so both streams leave the trailing edge smoothly (the Kutta condition).",
					caption: "Real airfoils select one circulation: the value that makes the flow leave the sharp trailing edge smoothly (bottom) instead of wrapping around it (top, zero-lift). That selected Γ is exactly the L′ = ρUΓ lift. Press d for full-screen.",
					credit: "J. Doug McLean — CC BY-SA 3.0 (Wikimedia Commons).",
				},
				{
					kind: "ascii",
					diagramId: "circulation",
					caption: "The wing carries a BOUND vortex of strength Γ (the green loop). The faster top flow + slower bottom flow add up to a net circulation; Kutta–Joukowski turns that directly into lift.",
					art: [
						"        ___ Γ (bound circulation) ___",
						"      /        faster over top        \\",
						"     |   =====<##  airfoil  ##>=====    |   ∮ u·dl ≠ 0",
						"      \\        slower underneath      /",
						"        ‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾",
						"   lift per unit span:   L' = ρ U Γ   (Kutta–Joukowski)",
					].join("\n"),
				},
				{
					kind: "math",
					display: true,
					latex: "L'=\\rho_\\infty U_\\infty \\Gamma",
					unicode: "L′ = ρ∞ U∞ Γ     (Kutta–Joukowski theorem: lift per unit span)",
					caption: "Lift is exactly density × speed × circulation. No circulation, no lift.",
				},
				{
					kind: "prose",
					text: "Why exactly ρUΓ, and not some shape-dependent mess? A control-volume argument shows it in three lines. Far from the airfoil the velocity field is the freestream U plus the vortex field of the bound circulation, whose swirl decays like Γ/(2πr). Draw a large circle of radius r around the airfoil and add up the vertical momentum flux crossing it plus the pressure acting on it (Bernoulli gives the pressure from the velocity). Every term involving the vortex field alone dies off too fast to matter — but the CROSS-TERM between U and the swirl survives, integrates around the circle to a finite value, and is independent of r:",
				},
				{
					kind: "math",
					display: true,
					latex: "L' = \\rho\\,U_\\infty\\oint \\big(\\text{swirl} \\times \\text{freestream cross-term}\\big) \\;=\\; \\rho\\,U_\\infty\\,\\Gamma\\quad\\text{for any enclosing contour}",
					unicode: "L′ = ρ U∞ × (the U–swirl cross-term, integrated round any enclosing circle) = ρ U∞ Γ",
					caption: "The far field forgets the airfoil's shape and remembers only its total circulation — which is why the theorem holds for a flat plate, a cambered section and a fat strut alike. The full computation is three careful pages in Anderson ch. 3; the structure is exactly this.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This is the quantitative heart of the 'How a Wing Makes Lift' chapter. The streamline-curvature and flow-turning stories explain why the top goes faster; circulation is the number that captures it, and Kutta–Joukowski converts it straight into lift.",
				},
				{
					kind: "problem",
					prompt: "A 350 kg sailplane with a 15 m span cruises at U = 25 m/s (ρ = 1.225 kg/m³). Treating the lift as uniform across the span, how much circulation is each meter of wing carrying?",
					given: ["m = 350 kg → W = 3434 N", "span b = 15 m", "U = 25 m/s", "ρ = 1.225 kg/m³", "L′ = ρUΓ"],
					hint: "Level flight: total lift = W. Lift per unit span L′ = W/b; invert Kutta–Joukowski for Γ.",
					working: [
						"L′ = W/b = 3434 / 15 = 228.9 N/m",
						"Γ = L′/(ρU) = 228.9 / (1.225 × 25) = 228.9 / 30.63",
					],
					answer: "Γ ≈ 7.5 m²/s per section. Every meter of that wing carries a bound swirl of seven-and-a-half square meters per second — invisible, but as real as the 3.4 kN it holds up.",
				},
				{
					kind: "xref",
					items: [
						{ label: "How a Wing Makes Lift — why the top goes faster", moduleId: "how-wings-lift", sectionId: "cambridge" },
						{ label: "Math Foundations — the complex potential & Joukowsky map", moduleId: "math-foundations", sectionId: "complex-numbers" },
					],
				},
				{ kind: "citation", sources: ["wiki_circulation", "wiki_kutta_joukowski", "anderson_fundamentals"], note: "Circulation and the Kutta–Joukowski theorem (Anderson ch. 3)." },
			],
		},
		{
			id: "kutta-condition",
			title: "Why a UNIQUE Γ develops: the Kutta condition",
			summary: "Inviscid theory allows any Γ; the sharp trailing edge picks the one that makes the flow leave smoothly.",
			blocks: [
				{
					kind: "prose",
					text: "Here's the puzzle: pure inviscid theory says an airfoil could have any circulation — the mathematics doesn't pin it down. Real wings pick exactly one. The tie-breaker is the sharp TRAILING EDGE: a real (slightly viscous) flow cannot whip around that sharp corner at infinite speed, so it must leave the trailing edge smoothly. That single physical requirement — the KUTTA CONDITION — selects the unique circulation, and hence the unique lift.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "This is precisely what a panel method like XFOIL enforces numerically: it adjusts the vortex strengths until the velocities at the trailing edge match (the flow leaves smoothly), which fixes Γ and therefore CL. The Kutta condition is the rule that makes inviscid lift computable.",
				},
				{
					kind: "prose",
					text: "But where does the circulation physically come from? When a wing starts moving, for an instant the flow tries to whip around the trailing edge. That can't last — it sheds a STARTING VORTEX off the trailing edge, spinning the opposite way, and the reaction is to leave an equal-and-opposite bound circulation on the wing. The bound vortex (lift) is born together with the starting vortex (left behind).",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{D\\Gamma}{Dt}=0\\quad(\\text{Kelvin}):\\qquad \\Gamma_\\text{bound}+\\Gamma_\\text{starting}=0",
					unicode: "DΓ/Dt = 0  (Kelvin's theorem) ⇒  Γ_bound + Γ_starting = 0",
					caption: "Kelvin: total circulation in the fluid is conserved (= 0 to start). So bound and starting vortices are equal and opposite.",
				},
				{
					kind: "callout",
					tone: "history",
					text: "You can see the starting vortex: start an airfoil (or a spoon) moving in still water with a little dye at the trailing edge and a vortex rolls off and stays behind, marking the circulation the wing took on. Prandtl filmed exactly this a century ago.",
				},
				{ kind: "citation", sources: ["wiki_kelvin", "wiki_starting_vortex", "anderson_fundamentals", "batchelor"] },
			],
		},
		{
			id: "vorticity",
			title: "Vorticity — circulation's local cousin",
			summary: "ω = ∇×u is the spin at a point; circulation is its integral over an area (Stokes).",
			blocks: [
				{
					kind: "prose",
					text: "Circulation is a property of a whole loop; VORTICITY is its local version — the curl of the velocity, the microscopic spin a tiny paddle wheel would feel at a point (the same curl from the Governing-Equations chapter). Stokes' theorem ties them: the circulation around a loop equals the vorticity threading the area it encloses.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\boldsymbol{\\omega}=\\nabla\\times\\mathbf{u},\\qquad \\Gamma=\\oint_C\\mathbf{u}\\cdot d\\mathbf{l}=\\iint_S(\\nabla\\times\\mathbf{u})\\cdot d\\mathbf{A}",
					unicode: "ω = ∇×u        Γ = ∮ u·dl = ∬_S (∇×u)·dA   (Stokes' theorem)",
				},
				{
					kind: "prose",
					text: "The clean trick of airfoil theory: the outer flow is irrotational (ω = 0), so all the vorticity is squeezed into the thin boundary layer and a bound vortex SHEET on the surface. Model the wing as that sheet of vorticity, enforce the Kutta condition, integrate — and you've computed the lift. That is exactly what vortex-panel and vortex-lattice methods do.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Links: the curl ∇×u is introduced in Governing Equations; that the outer flow is irrotational is why Bernoulli works across streamlines (How a Wing Makes Lift); the complex potential + Joukowsky map (Math Foundations) is the same theory in closed form.",
				},
				{ kind: "citation", sources: ["batchelor", "wiki_vlm", "anderson_fundamentals"] },
			],
		},
		{
			id: "trailing-vortices",
			title: "From 2-D to a real wing: trailing vortices",
			summary: "A finite wing can't keep its bound vortex inside it — it trails off the tips as induced drag.",
			blocks: [
				{
					kind: "prose",
					text: "On an infinite (2-D) wing the bound vortex just runs along the span. A real, finite wing can't do that — by Helmholtz's vortex laws a vortex line can't simply end, so the bound vortex turns the corners at the tips and trails downstream as two TIP VORTICES (the 'horseshoe' vortex). Those trailing vortices induce a downwash that tilts the lift back: that backward tilt is INDUCED DRAG, the CL²/(πeAR) term from the Steady-Flight chapter.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "So the wingtip vortices you see condensing off airliners are literally the wing's circulation made visible — and paying for itself as induced drag. Higher aspect ratio spreads them out and cuts the penalty (why sailplanes and albatrosses have long thin wings).",
				},
				{
					kind: "callout",
					tone: "note",
					text: "Where it's computed: OpenVSP's VSPAERO (a vortex-lattice method) models exactly this horseshoe-vortex system to get a 3-D wing's lift and induced drag — see the OpenVSP manual.",
				},
				{
					kind: "links",
					items: [
						{ label: "Kutta–Joukowski theorem (Wikipedia)", url: "https://en.wikipedia.org/wiki/Kutta%E2%80%93Joukowski_theorem" },
						{ label: "Kelvin's circulation theorem (Wikipedia)", url: "https://en.wikipedia.org/wiki/Kelvin%27s_circulation_theorem" },
						{ label: "Starting vortex (Wikipedia)", url: "https://en.wikipedia.org/wiki/Starting_vortex" },
						{ label: "MIT OCW 16.100 — Aerodynamics (potential flow, lifting line)", url: "https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/" },
					],
				},
				{
					kind: "xref",
					items: [
						{ label: "Next module: The Boundary Layer — where the vorticity is made", moduleId: "boundary-layer", sectionId: "prandtls-split" },
					],
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "wiki_vlm", "mit_16100"], note: "Finite-wing theory, horseshoe vortices and induced drag." },
			],
		},
	],
};
