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
					text: "Plain idea first: ∇ is a 'direction-aware slope machine'. Feed it a field and it measures how that field changes as you move through space. There are exactly three useful ways to point it — uphill (grad), outward (div), and around (curl) — and those three describe a flow completely. Now the formal version:",
				},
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
					diagramId: "gradient",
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
					diagramId: "divergence",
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
					diagramId: "curl",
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
				{
					kind: "prose",
					text: "Plain idea: the whole of fluid dynamics is just careful book-keeping. Draw an imaginary little box in the air; whatever amount of stuff (mass, momentum, energy) is inside can only change if some flows in or out across the walls, or something pushes on it. Write that sentence three times — for mass, momentum, energy — and you've derived the governing equations. Newton's F = ma, applied to a blob of fluid.",
				},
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
					kind: "ascii",
					diagramId: "reynolds",
					caption: "Same cylinder, two Reynolds numbers. Low Re: viscosity dominates, the flow stays smooth and attached. High Re: inertia dominates, the flow separates into a turbulent (von Kármán) wake.",
					art: [
						"   LOW Re  (viscous wins)            HIGH Re  (inertia wins)",
						"   ----________----                  --------___",
						"   ------(  O  )------   smooth      --------( O ) ° o ° o   vortex wake",
						"   ----________----      attached     --------___",
						"   flow wraps the body cleanly        flow separates -> turbulent wake",
						"",
						"   Re = ρ U L / μ = inertia / viscosity",
					].join("\n"),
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
			title: "Why we can't just solve it — the ladder of approximations",
			summary:
				"It's not laziness: even the 'exact' models are infeasible, so every engine is a deliberate approximation.",
			blocks: [
				{
					kind: "prose",
					text: "We have the exact equations. We almost never solve them exactly — and it is worth understanding that this is forced on us, not a shortcut. Even the mathematicians don't fully understand these equations:",
				},
				{
					kind: "quote",
					text: "In practice, these equations are too difficult to solve analytically.",
					attribution: "NASA Glenn Research Center, Beginner's Guide to Aeronautics — Navier-Stokes Equations",
					url: "https://www.grc.nasa.gov/www/k-12/airplane/nseqs.html",
				},
				{
					kind: "quote",
					text: "Understanding the Navier–Stokes equations is considered to be the first step to understanding the elusive phenomenon of turbulence.",
					attribution: "Wikipedia, “Navier–Stokes existence and smoothness” (CC BY-SA 4.0)",
					url: "https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_existence_and_smoothness",
				},
				{
					kind: "prose",
					text: "Whether smooth 3-D solutions even always exist is an open problem — one of the Clay Mathematics Institute's seven Millennium Prize problems, worth $1,000,000. We compute flows over wings every day with a theory whose basic well-posedness is unproven.",
				},
				{ kind: "heading", text: "Why not just simulate the molecules? (or the atoms, or the quarks)", level: 3 },
				{
					kind: "prose",
					text: "A fair question: if the continuum model is an approximation, why not drop to something more fundamental — track every molecule (molecular dynamics), or go fully first-principles with quantum mechanics? Because the numbers are absurd. That cubic metre of air holds ~2.5 × 10²⁵ molecules; following each through ~10⁹ collisions per second is beyond any computer that will ever exist, and quantum-mechanical electronic-structure cost grows so steeply with particle count that even a microgram of air is hopeless. We don't avoid fundamental physics out of ignorance — we avoid it because the runtime would exceed the age of the universe.",
				},
				{
					kind: "prose",
					text: "Even staying in the continuum and resolving every turbulent eddy directly (Direct Numerical Simulation, DNS) is infeasible for real aircraft. The grid must resolve from the wing chord down to the tiny Kolmogorov eddies, and that requirement scales viciously with Reynolds number:",
				},
				{
					kind: "math",
					display: true,
					latex: "N \\gtrsim \\mathrm{Re}^{9/4}, \\qquad \\text{cost} \\sim \\mathrm{Re}^{3}",
					unicode: "grid points  N ≳ Re^(9/4)        total work  ~ Re³",
					caption: "DNS cost scaling. At an airliner's Re ≈ 10⁷ this is ~10²¹ operations per flow — years on the fastest machines.",
				},
				{
					kind: "quote",
					text: "For the Reynolds numbers encountered in most industrial applications, the computational resources required by a DNS would exceed the capacity of the most powerful computers currently available.",
					attribution: "Wikipedia, “Direct numerical simulation” (CC BY-SA 4.0)",
					url: "https://en.wikipedia.org/wiki/Direct_numerical_simulation",
				},
				{ kind: "heading", text: "So we climb DOWN a ladder of approximations", level: 3 },
				{
					kind: "prose",
					text: "Each rung throws away physics we can't afford in exchange for speed — and each rung is an engine in this app. From most-fundamental/slowest to most-approximate/fastest:",
				},
				{
					kind: "ascii",
					art: [
						"  model                 keeps                drops            cost        AeroTUI",
						"  ─────────────────────────────────────────────────────────────────────────────",
						"  Molecular dynamics    every molecule       (nothing)        impossible    —",
						"  DNS                    every eddy            molecules        ~Re³ (years)  —",
						"  RANS CFD               mean flow + a         turbulent        minutes/pt    CFD tab",
						"                          turbulence model     eddies                          (OpenFOAM)",
						"  Boundary-layer +       thin viscous skin     resolved BL      ~100 ms       XFOIL (visc)",
						"   inviscid coupling      on inviscid outer                                   e^N transition",
						"  Potential flow /       irrotational outer    ALL viscosity    ~ms           XFOIL (inviscid",
						"   panel methods          field only                                          core)",
						"  ML surrogate           a fit to 1000s of     the physics      ~1 ms         NeuralFoil",
						"                          solved cases          (learned)",
					].join("\n"),
					diagramId: "approxLadder",
					caption: "The approximation ladder. AeroTUI lets you stand on any rung and feel the speed/fidelity trade directly.",
				},
				{
					kind: "callout",
					tone: "history",
					text: "Prandtl's 1904 boundary-layer idea — split the flow into a thin viscous skin and an inviscid outside — is arguably the single most important act of physical approximation in the subject. It made viscous aerodynamics computable decades before computers.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Feel the ladder yourself: analyse the same airfoil with NeuralFoil (n), XFOIL (x), and the CFD tab — same wing, three rungs, milliseconds vs minutes. The differences ARE the approximations.",
				},
				{
					kind: "links",
					items: [
						{ label: "NASA — Navier-Stokes Equations", url: "https://www.grc.nasa.gov/www/k-12/airplane/nseqs.html", note: "the equations, plainly" },
						{ label: "Clay Institute — Navier–Stokes existence & smoothness", url: "https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_existence_and_smoothness", note: "the $1M open problem" },
						{ label: "Wikipedia — Direct numerical simulation", url: "https://en.wikipedia.org/wiki/Direct_numerical_simulation", note: "why DNS is infeasible" },
						{ label: "MIT OCW 16.100 Aerodynamics", url: "https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/", note: "full free course (panel methods, BL, lifting line)" },
					],
				},
				{
					kind: "xref",
					items: [
						{ label: "CFD & Turbulence — the RANS rung in detail", moduleId: "cfd-theory", sectionId: "rans" },
						{ label: "The Boundary Layer — Prandtl's rung that made it tractable", moduleId: "boundary-layer", sectionId: "prandtls-equations" },
						{ label: "Numerical Methods — how the equations are actually marched", moduleId: "numerical-methods", sectionId: "why-integrate" },
					],
				},
				{ kind: "citation", sources: ["nasa_ns", "wiki_ns_clay", "wiki_dns", "prandtl_1904", "drela_xfoil", "mit_16100"], note: "The approximation hierarchy from molecular dynamics down to ML surrogates." },
			],
		},
	],
};
