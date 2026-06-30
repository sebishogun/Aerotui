/**
 * Module: The Governing Equations — why flight is hard.
 *
 * The "why" foundation for everything else in AeroTUI: where the equations of
 * fluid motion come from, the single number that organises the whole subject
 * (Reynolds), and why those equations refuse to be solved by hand — which is the
 * reason panel methods, boundary-layer theory, CFD and ML engines all exist.
 */

import type { Module } from "../types";

export const GOVERNING_EQUATIONS: Module = {
	id: "governing-equations",
	title: "The Governing Equations",
	subtitle: "Why flight is hard — and why every tool in this app exists",
	level: "core",
	minutes: 14,
	sections: [
		{
			id: "continuum",
			title: "Air as a fluid: the continuum hypothesis",
			summary:
				"Why we model air as smooth fields instead of ~10²⁵ colliding molecules.",
			blocks: [
				{
					kind: "prose",
					text: "A cubic metre of sea-level air holds about 2.5 × 10²⁵ molecules, each darting around at ~500 m/s and colliding every ~10⁻⁷ m. We cannot — and do not want to — track them. Instead we make the continuum hypothesis: as long as the smallest length scale we care about (a boundary layer, a panel) is enormous compared with the mean free path between collisions, the air behaves as a smooth continuum with well-defined density, velocity and pressure at every point.",
				},
				{
					kind: "prose",
					text: "This is what lets us write fields ρ(x,t), u(x,t), p(x,t) and reach for calculus. The ratio that decides whether the hypothesis holds is the Knudsen number Kn = λ/L (mean free path over body length). For airfoils Kn ≈ 10⁻⁸, so the continuum view is rock-solid; it only breaks down in rarefied flows (re-entry, MEMS).",
				},
				{
					kind: "math",
					display: true,
					latex: "\\mathrm{Kn} = \\frac{\\lambda}{L} \\ll 1 \\;\\Rightarrow\\; \\text{treat air as a continuum}",
					unicode: "Kn = λ / L ≪ 1   ⇒   treat air as a continuum",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Every field equation below is an accounting statement: pick a tiny control volume, and whatever flows in must show up as a change inside or a flow out. Mass, momentum, energy — same idea, three quantities.",
				},
				{ kind: "citation", sources: ["batchelor", "anderson_fundamentals"], note: "Continuum hypothesis and the field description of a fluid." },
			],
		},
		{
			id: "del-operator",
			title: "The math you need: the del operator ∇",
			summary:
				"grad, div, curl and the Laplacian — what ∇φ, ∇·F, ∇×F, ∇² each mean, with pictures.",
			blocks: [
				{
					kind: "prose",
					text: "Every field equation in this app is written with one symbol: ∇ (\"del\" or \"nabla\"). It is not a number — it is a vector of partial-derivative operators waiting to act on a field. In 3D:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\nabla \\equiv \\left( \\frac{\\partial}{\\partial x}, \\frac{\\partial}{\\partial y}, \\frac{\\partial}{\\partial z} \\right)",
					unicode: "∇ ≡ ( ∂/∂x , ∂/∂y , ∂/∂z )",
				},
				{
					kind: "prose",
					text: "It acts on fields in three distinct ways. Learn to read these and the Navier–Stokes equation stops being hieroglyphics.",
				},
				{ kind: "heading", text: "1. Gradient  ∇φ   (scalar field → vector field)", level: 3 },
				{
					kind: "prose",
					text: "Feed ∇ a scalar field φ (pressure, temperature, height) and it returns a vector that points in the direction φ increases fastest, with length equal to that steepest slope. Pressure forces in a fluid are −∇p: fluid is pushed from high pressure toward low.",
				},
				{
					kind: "ascii",
					art: [
						"  φ contour map (low → high)         ∇φ",
						"  ───────────────── low                ▲  points UP the steepest",
						"  ─────────────────                    │  slope; longer arrow",
						"  ─────────────────        •───────────┘  = steeper.",
						"  ─────────────────",
						"  ───────────────── high",
					].join("\n"),
					caption: "Gradient: uphill direction + steepness of a scalar field.",
				},
				{ kind: "heading", text: "2. Divergence  ∇·F   (vector field → scalar field)", level: 3 },
				{
					kind: "prose",
					text: "The dot product of ∇ with a vector field F measures the net outflow per unit volume at a point — is this point a source, a sink, or neither? For low-speed air the mass-conservation law is simply ∇·u = 0: nothing is created or destroyed, so whatever flows in flows out.",
				},
				{
					kind: "ascii",
					art: [
						"  source  ∇·F > 0     sink  ∇·F < 0     incompressible  ∇·u = 0",
						"        ↑                   ↓                  →   →   →",
						"    ←   •   →           →   •   ←              →   •   →",
						"        ↓                   ↑                  →   →   →",
						"   flow spreads OUT    flow piles IN      flows through, no",
						"                                          net accumulation",
					].join("\n"),
					caption: "Divergence: net source (+), sink (−), or balance (0).",
				},
				{ kind: "heading", text: "3. Curl  ∇×F   (vector field → vector field)", level: 3 },
				{
					kind: "prose",
					text: "The cross product of ∇ with F measures local rotation — drop a tiny paddle wheel into the flow; does it spin? The curl of velocity, ω = ∇×u, is the vorticity. This one is the hinge of the whole lift story: potential-flow theory assumes ∇×u = 0 (irrotational) everywhere except a thin sheet, and that single assumption is what makes circulation — and Bernoulli across streamlines — legal.",
				},
				{
					kind: "ascii",
					art: [
						"  irrotational  ∇×u = 0         rotational  ∇×u ≠ 0  (a vortex)",
						"     →   →   →                        ↗   ↑   ↖",
						"     →   →   →                        →   •   ←      ω = ∇×u",
						"     →   →   →                        ↘   ↓   ↙",
						"   paddle wheel does NOT spin       paddle wheel SPINS",
					].join("\n"),
					caption: "Curl / vorticity: local spin of the flow.",
				},
				{ kind: "heading", text: "4. Laplacian  ∇²φ = ∇·(∇φ)   (diffusion / curvature)", level: 3 },
				{
					kind: "prose",
					text: "Apply divergence to a gradient and you get the Laplacian — a measure of how much a point differs from the average of its neighbours (curvature). It is the signature of diffusion: heat spreading, and in Navier–Stokes the viscous term μ∇²u, which is momentum diffusing from fast fluid into slow fluid.",
				},
				{
					kind: "math",
					display: false,
					latex: "\\nabla^2 \\phi = \\frac{\\partial^2\\phi}{\\partial x^2} + \\frac{\\partial^2\\phi}{\\partial y^2} + \\frac{\\partial^2\\phi}{\\partial z^2}",
					unicode: "∇²φ = ∂²φ/∂x² + ∂²φ/∂y² + ∂²φ/∂z²",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Read Navier–Stokes back now: ∇·u = 0 (mass), −∇p (pressure push), μ∇²u (viscous diffusion), ∇×u (vorticity). Four readings of one symbol.",
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "batchelor"], note: "Vector calculus of fluid fields: gradient, divergence, curl, Laplacian." },
			],
		},
		{
			id: "conservation",
			title: "Conservation laws → the Navier–Stokes equations",
			summary:
				"Mass, momentum and energy bookkeeping gives continuity + Navier–Stokes.",
			blocks: [
				{ kind: "heading", text: "Conservation of mass (continuity)", level: 3 },
				{
					kind: "prose",
					text: "Mass cannot appear or vanish. The rate density rises inside a control volume equals the net mass flux flowing in across its faces:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{\\partial \\rho}{\\partial t} + \\nabla \\cdot (\\rho \\mathbf{u}) = 0",
					unicode: "∂ρ/∂t + ∇·(ρu) = 0",
					caption: "Continuity. For low-speed air (incompressible, ρ ≈ const) this collapses to ∇·u = 0 — the flow has no sources or sinks.",
				},
				{ kind: "heading", text: "Conservation of momentum (Newton's 2nd law for a fluid)", level: 3 },
				{
					kind: "prose",
					text: "Apply F = ma to a fluid parcel. The acceleration is the material derivative (change you feel while drifting with the flow); the forces are pressure gradients, viscous friction, and body forces like gravity. The result is the Navier–Stokes momentum equation:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\rho\\left(\\frac{\\partial \\mathbf{u}}{\\partial t} + (\\mathbf{u}\\cdot\\nabla)\\mathbf{u}\\right) = -\\nabla p + \\mu \\nabla^2 \\mathbf{u} + \\rho\\mathbf{g}",
					unicode: "ρ(∂u/∂t + (u·∇)u) = −∇p + μ∇²u + ρg",
					caption: "Incompressible Navier–Stokes. Left: inertia. Right: pressure force, viscous diffusion of momentum (μ = viscosity), gravity.",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "The villain is the term (u·∇)u — momentum advected by the velocity itself. It is NONLINEAR (velocity multiplying its own gradient). That single nonlinearity is the source of turbulence, of why no general closed-form solution exists, and of the Clay Institute's $1,000,000 Navier–Stokes prize.",
				},
				{
					kind: "prose",
					text: "The material derivative that produced the inertia term is worth naming, because it appears everywhere downstream (boundary-layer marching, CFD):",
				},
				{
					kind: "math",
					display: false,
					latex: "\\frac{D}{Dt} \\equiv \\frac{\\partial}{\\partial t} + \\mathbf{u}\\cdot\\nabla",
					unicode: "D/Dt ≡ ∂/∂t + u·∇   (local change + change from being carried along)",
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "batchelor", "drela_flight"], note: "Derivation of continuity and the Navier–Stokes momentum equation." },
			],
		},
		{
			id: "reynolds",
			title: "The Reynolds number: the one number that rules them all",
			summary:
				"Re = inertia ÷ viscosity sets whether flow is gentle, turbulent, or separating.",
			blocks: [
				{
					kind: "prose",
					text: "Non-dimensionalise Navier–Stokes (scale lengths by a chord L, speeds by U) and a single group falls out in front of the viscous term. Its inverse is the Reynolds number — the ratio of inertial forces to viscous forces:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\mathrm{Re} = \\frac{\\rho U L}{\\mu} = \\frac{U L}{\\nu} = \\frac{\\text{inertia}}{\\text{viscosity}}",
					unicode: "Re = ρUL/μ = UL/ν = inertia / viscosity",
				},
				{
					kind: "prose",
					text: "Two flows with the same shape and the same Re are dynamically identical — this is why a wind-tunnel model at matched Re predicts the full-scale aircraft. Re also tells you which physics dominates: at low Re viscosity smooths everything (a fly's world, model airplanes); at high Re inertia wins and thin shear layers, transition and turbulence appear (airliners).",
				},
				{
					kind: "list",
					items: [
						"Re ≈ 10⁵ — model gliders, drones: laminar, fragile, separation bubbles matter most.",
						"Re ≈ 10⁶ — general aviation, sailplanes: AeroTUI's default 1M.",
						"Re ≈ 10⁷ — airliners: thin turbulent boundary layers, skin friction dominates.",
					],
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Try it: in AeroTUI run a Reynolds sweep — :set sweep re then :polar — and watch L/D climb as Re rises. You are watching the viscous term lose ground to inertia.",
				},
				{ kind: "citation", sources: ["anderson_fundamentals", "schlichting"], note: "Reynolds number, dynamic similarity, and flow regimes." },
			],
		},
		{
			id: "why-hard",
			title: "Why we can't just solve it (and what we do instead)",
			summary:
				"Nonlinearity + turbulence + boundary layers force approximations — every AeroTUI engine is one.",
			blocks: [
				{
					kind: "prose",
					text: "We have the exact equations. We almost never solve them exactly. The nonlinearity couples every scale to every other scale; at flight Reynolds numbers the flow becomes turbulent, with eddies spanning millimetres to metres that would need an impossibly fine grid to resolve directly. So the field invented a ladder of approximations, each trading fidelity for speed — and each is a tool in this app:",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Inviscid + potential flow → panel methods. Drop viscosity, assume irrotational flow, solve a linear problem on the surface. Milliseconds. (XFOIL's inviscid core.)",
						"Boundary-layer theory → couple a thin viscous layer to the inviscid outer flow. Recovers drag and stall onset cheaply. (XFOIL viscous, the e^N transition model.)",
						"Surrogate / ML models → train a network on thousands of solved cases, then predict in ~1 ms. (NeuralFoil.)",
						"RANS CFD → solve the averaged equations with a turbulence model on a volume mesh. Minutes, resolves separation. (OpenFOAM / the CFD tab.)",
					],
				},
				{
					kind: "callout",
					tone: "history",
					text: "Prandtl's 1904 boundary-layer idea — split the flow into a thin viscous skin and an inviscid outside — is arguably the single most important act of physical approximation in the subject. It made viscous aerodynamics computable decades before computers.",
				},
				{ kind: "citation", sources: ["prandtl_1904", "drela_xfoil", "versteeg_cfd"], note: "The approximation hierarchy from potential flow to RANS CFD." },
			],
		},
	],
};
