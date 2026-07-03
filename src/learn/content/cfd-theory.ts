/**
 * Module: CFD & Turbulence.
 *
 * The high-fidelity end of the modelling ladder, taught principles-first: what
 * turbulence physically IS (the energy cascade), why resolving it is impossible
 * at flight Reynolds numbers, how we discretise the Navier–Stokes equations onto
 * a mesh (finite volume), how Reynolds averaging trades eddies for an unclosed
 * stress and how turbulence models close it, the near-wall law and y+, the
 * DNS/LES/RANS hierarchy — and only THEN how a steady RANS solver (OpenFOAM's
 * simpleFoam, k-ω SST) actually runs it, which is what AeroTUI's CFD tab drives.
 */

import type { Module } from "../types";

export const CFD_THEORY: Module = {
	id: "cfd-theory",
	title: "CFD & Turbulence",
	subtitle: "What turbulence is, how we discretise & model it — and how a solver runs it",
	level: "advanced",
	minutes: 18,
	sections: [
		{
			id: "what-is-turbulence",
			title: "What turbulence actually is — the energy cascade",
			summary: "Chaotic, multi-scale, dissipative motion: big eddies break into smaller ones until viscosity eats them.",
			blocks: [
				{
					kind: "prose",
					text: "This is the last theory module — the top of the modeling ladder the course has been climbing. Before any computation, understand the phenomenon. Turbulence is the natural state of almost every flow of engineering interest — the wake of a wing, the boundary layer on a fuselage, the air in this room. It is characterised by CHAOS (tiny changes in initial conditions grow, so the instantaneous flow is unpredictable in detail), a huge range of SCALES (swirls within swirls), strong MIXING (it transports momentum and heat far faster than molecular diffusion), and DISSIPATION (it continuously converts kinetic energy into heat). It is not noise added onto a smooth flow — it is the flow.",
				},
				{
					kind: "prose",
					text: "The organizing idea is Richardson's ENERGY CASCADE, later made quantitative by Kolmogorov (1941). Energy is fed into the flow at LARGE scales (eddies the size of the body — the chord, the wake width). Large eddies are unstable and break into smaller ones, passing their energy down; those break into smaller still, and so on. The cascade continues until the eddies are small enough that viscosity can act on them and dissipate their energy as heat. Big eddies carry the energy; small eddies destroy it.",
				},
				{
					kind: "quote",
					text: "Big whirls have little whirls that feed on their velocity, and little whirls have lesser whirls and so on to viscosity — in the molecular sense.",
					attribution: "Lewis Fry Richardson, Weather Prediction by Numerical Process (1922), p. 66 (after Jonathan Swift)",
					url: "https://en.wikipedia.org/wiki/Energy_cascade",
				},
				{
					kind: "prose",
					text: "Kolmogorov's insight lets us size the smallest eddies. The ratio of the largest scale L to the smallest (dissipative) scale η grows with the Reynolds number as L/η ~ Re^(3/4). To capture all scales in 3-D you need that many cells in each direction over a time proportional to the scale ratio — so the total cost of resolving everything scales roughly as Re³. That single exponent is why direct simulation is hopeless for aircraft.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{L}{\\eta} \\sim Re^{3/4} \\quad\\Rightarrow\\quad N_\\text{cells} \\sim Re^{9/4},\\quad \\text{cost} \\sim Re^{3}",
					unicode: "L/η ~ Re^(3/4)   →   cells ~ Re^(9/4),  total cost ~ Re³   (Kolmogorov scaling)",
					caption: "L = energy-containing scale, η = Kolmogorov (dissipation) scale. A wing at Re ≈ 10⁷ would need ~10¹⁶ cells to resolve directly — physically impossible today.",
				},
				{
					kind: "ascii",
					diagramId: "approxLadder",
					caption: "The modeling ladder is a direct consequence of the cascade: resolve everything (DNS, Re³) only at low Re; otherwise model the small scales (LES) or all the turbulence (RANS). AeroTUI's engines sit at the cheap, heavily-modeled end.",
					art: [
						"  cost ▲   DNS  (resolve every eddy)      ~Re^3",
						"       │   LES  (resolve big, model small)",
						"       │   RANS (model all turbulence)     ← OpenFOAM CFD tab",
						"       │   Panel+BL (XFOIL)                ← ms",
						"       │   Thin-airfoil / NeuralFoil",
						"       └────────────────────────────────▶ fidelity",
					].join("\n"),
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Why an engineer must know this: it explains, in one picture, why we have a whole hierarchy of tools instead of one. You cannot simulate a full aircraft eddy-by-eddy, so you model — and every model (RANS, LES, even XFOIL's transition model) is a different bargain with the cascade. Choosing the right tool for a job is choosing which scales to model versus resolve.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Governing Equations — the Reynolds number that sets the scale range", moduleId: "governing-equations", sectionId: "reynolds" },
						{ label: "The Boundary Layer — where wall turbulence lives", moduleId: "boundary-layer", sectionId: "laminar-turbulent" },
					],
				},
				{ kind: "citation", sources: ["versteeg_cfd", "batchelor"], note: "Turbulence, the Richardson/Kolmogorov energy cascade and its scaling." },
			],
		},
		{
			id: "discretise",
			title: "From equations to a grid — the finite-volume method",
			summary: "Chop the domain into cells and enforce conservation as an algebraic balance in each.",
			blocks: [
				{
					kind: "prose",
					text: "The Navier–Stokes equations are continuous — defined at every one of infinitely many points. A computer holds finitely many numbers, so the first job of CFD is DISCRETISATION: replace the continuous field with values at a finite set of locations, and replace the differential equations with algebraic ones relating those values. There are three classical families — finite difference (approximate derivatives on a grid), finite element (project onto basis functions, dominant in structures/FEA), and FINITE VOLUME, which dominates aerodynamics because it is conservative by construction.",
				},
				{
					kind: "prose",
					text: "The finite-volume idea is beautifully physical. Write each conservation law in INTEGRAL form over a small control volume (a mesh cell): the rate of change of the conserved quantity inside equals the net FLUX through its faces plus sources. By the divergence theorem the volume integral of a divergence becomes a surface integral over the faces — so you only ever track what crosses cell faces. Whatever leaves one cell enters its neighbour exactly, so mass, momentum and energy are conserved to machine precision no matter how coarse the mesh.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{\\partial}{\\partial t}\\int_V \\phi\\,dV + \\oint_{\\partial V} \\phi\\,\\mathbf{u}\\cdot\\mathbf{n}\\,dA = \\oint_{\\partial V} \\Gamma\\,\\nabla\\phi\\cdot\\mathbf{n}\\,dA + \\int_V S\\,dV",
					unicode: "d/dt ∫ φ dV + ∮ φ(u·n) dA = ∮ Γ∇φ·n dA + ∫ S dV     (accumulation + convection = diffusion + source)",
					caption: "The generic transport equation for any quantity φ over a cell. CFD assembles one such balance per cell, per variable — millions of coupled algebraic equations.",
				},
				{
					kind: "prose",
					text: "The art is in the FLUX RECONSTRUCTION — estimating φ and ∇φ on a face from the cell-center values. Convection needs care: a naive central average is accurate but oscillates on sharp gradients, while first-order UPWIND (take the value from the upstream cell) is rock-stable but smears everything with numerical diffusion. Real solvers use bounded higher-order schemes (linear-upwind, TVD limiters) to get accuracy without wiggles. These choices live in OpenFOAM's fvSchemes file.",
				},
				{
					kind: "ascii",
					diagramId: "mesh",
					art: [
						"   far field (coarse cells)",
						"     ___________________________",
						"    /  /  /  |  |  |  \\  \\  \\     ",
						"   |  |  | ╭───────────╮ |  |  |  ",
						"   |  |  |(   airfoil   )|  |  |   ← cells clustered tightly",
						"   |  |  | ╰───────────╯ |  |  |     at the wall to resolve",
						"    \\  \\  \\  |  |  |  /  /  /        the boundary layer",
						"  fine near the wall, coarse far away",
					].join("\n"),
					caption: "A body-fitted CFD mesh: cells packed tightly at the surface (to resolve the thin boundary layer) and coarsening toward the far field. The mesh is the model's resolution.",
				},
				{
					kind: "prose",
					text: "Mesh QUALITY is not cosmetic — it directly controls accuracy and convergence. Cells that are highly skewed, high aspect-ratio in the wrong place, or that jump in size too fast introduce discretisation error and can stall the solver. Near the wall you need many thin layers to capture the boundary-layer gradient (the next-but-one section's y+ requirement); far away you coarsen to save cost. This is why meshing is a craft, and why a CFD run costs minutes, not milliseconds.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "How AeroTUI uses it: the CFD tab builds an OpenFOAM case (a body-fitted mesh around the airfoil via the meshing tools), then solves the finite-volume equations on it. The 'thin trailing edge crashes the mesher' guardrails elsewhere in the app are exactly mesh-quality failures — degenerate cells the finite-volume balance cannot cope with.",
				},
				{ kind: "citation", sources: ["versteeg_cfd", "nasa_ns"], note: "Finite-volume discretisation, flux schemes and meshing (Versteeg & Malalasekera)." },
			],
		},
		{
			id: "rans",
			title: "Reynolds averaging & the closure problem",
			summary: "Split the flow into mean + fluctuation, average, and inherit an unknown stress you must model.",
			blocks: [
				{
					kind: "prose",
					text: "Since resolving the cascade is impossible, engineering CFD makes a bargain: give up on the instantaneous flow and solve only for the MEAN. Reynolds' procedure decomposes every quantity into a mean plus a fluctuation, u = ū + u′, substitutes into Navier–Stokes, and time-averages. The linear terms survive as their means — but the nonlinear convection term is quadratic, and averaging a product of fluctuations does not vanish. That leftover is the price of averaging:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\rho\\,\\overline{u_j}\\frac{\\partial \\overline{u_i}}{\\partial x_j} = -\\frac{\\partial \\overline{p}}{\\partial x_i} + \\frac{\\partial}{\\partial x_j}\\Big(\\mu\\frac{\\partial \\overline{u_i}}{\\partial x_j} - \\rho\\,\\overline{u_i' u_j'}\\Big)",
					unicode: "RANS momentum:  ρ ūⱼ ∂ūᵢ/∂xⱼ = −∂p̄/∂xᵢ + ∂/∂xⱼ ( μ ∂ūᵢ/∂xⱼ − ρ⟨u′ᵢu′ⱼ⟩ )",
					caption: "The Reynolds-Averaged Navier–Stokes equations. The new term −ρ⟨u′ᵢu′ⱼ⟩ is the REYNOLDS STRESS TENSOR: the mean momentum flux carried by the turbulent fluctuations.",
				},
				{
					kind: "prose",
					text: "Here is the catch, and it is fundamental: those Reynolds stresses are new unknowns. Averaging the equations produced more unknowns than equations — six independent stress components with no equations of their own. This is the famous CLOSURE PROBLEM of turbulence. You cannot derive the Reynolds stresses from the mean flow alone; you must model them. Every 'turbulence model' is a proposal for how to close this gap.",
				},
				{
					kind: "prose",
					text: "The most common closure is Boussinesq's EDDY-VISCOSITY hypothesis: assume turbulence acts like a greatly enhanced viscosity, so the Reynolds stress is proportional to the mean strain rate, with a turbulent (eddy) viscosity μ_t in place of the molecular μ. It reduces six unknown stresses to one unknown scalar field μ_t — which the turbulence model then supplies.",
				},
				{
					kind: "math",
					display: true,
					latex: "-\\rho\\,\\overline{u_i' u_j'} = \\mu_t\\left(\\frac{\\partial \\overline{u_i}}{\\partial x_j}+\\frac{\\partial \\overline{u_j}}{\\partial x_i}\\right) - \\tfrac23\\rho k\\,\\delta_{ij}",
					unicode: "−ρ⟨u′ᵢu′ⱼ⟩ = μ_t ( ∂ūᵢ/∂xⱼ + ∂ūⱼ/∂xᵢ ) − ⅔ρk δᵢⱼ     (Boussinesq eddy-viscosity closure)",
					caption: "k = ½⟨u′ᵢu′ᵢ⟩ is the turbulent kinetic energy. The whole modeling problem is now: find μ_t (and k).",
				},
				{
					kind: "callout",
					tone: "warning",
					text: "Be honest about what RANS is: a model of the MEAN flow, with the turbulence's entire effect compressed into one invented viscosity field. It is not a measurement and not a first-principles solution — it is a calibrated approximation. It shines for attached flows and struggles with massive separation, strong curvature and unsteady wakes, where the eddy-viscosity assumption is weakest.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Math Foundations — the index notation & tensors RANS is written in", moduleId: "math-foundations", sectionId: "einstein-notation" },
						{ label: "Governing Equations — the Navier–Stokes being averaged", moduleId: "governing-equations", sectionId: "conservation" },
					],
				},
				{ kind: "citation", sources: ["versteeg_cfd", "batchelor", "nasa_ns"], note: "Reynolds averaging, the closure problem and the Boussinesq eddy-viscosity hypothesis." },
			],
		},
		{
			id: "turbulence-models",
			title: "The turbulence-model zoo — from mixing length to k-ω SST",
			summary: "How the eddy viscosity is actually computed: zero-, one- and two-equation models, and why SST wins for airfoils.",
			blocks: [
				{
					kind: "prose",
					text: "A turbulence model supplies the eddy viscosity μ_t. They are classified by how many extra transport equations they solve for turbulence quantities — more equations, more generality, more cost. Knowing the family tree tells you what a given model can and cannot be trusted to do.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"ZERO-EQUATION (algebraic) — Prandtl's MIXING LENGTH: μ_t = ρ ℓ² |∂u/∂y|, with ℓ a prescribed length. No transport equation; cheap and instructive but only good for simple shear layers. It is the historical seed of the whole field.",
						"One-EQUATION — SPALART–ALLMARAS solves a single transport equation for a viscosity-like variable ν̃. Cheap, robust, and tuned specifically for airfoil/wing external aerodynamics — a favourite in aircraft design.",
						"TWO-EQUATION — solve transport equations for two turbulence scalars, giving both a velocity scale and a length/time scale for μ_t. k-ε (kinetic energy k + dissipation ε) is excellent in the freestream but poor near walls; k-ω (k + specific dissipation ω) is superb near walls but over-sensitive to the freestream ω.",
						"k-ω SST (Menter) — the workhorse for airfoils and wings: a BLEND that uses k-ω near the wall and switches to k-ε away from it, plus a limiter on μ_t that greatly improves separation prediction under adverse pressure gradients. Best of both, which is why it is the default here.",
					],
				},
				{
					kind: "math",
					display: true,
					latex: "\\mu_t = \\rho\\,\\ell^2\\left|\\frac{\\partial \\overline{u}}{\\partial y}\\right| \\;\\;(\\text{mixing length}), \\qquad \\mu_t = \\rho\\,\\frac{k}{\\omega}\\;\\;(k\\text{-}\\omega)",
					unicode: "μ_t = ρ ℓ² |∂ū/∂y|   (mixing length)        μ_t = ρ k/ω   (k-ω family)",
					caption: "From an algebraic length scale to a transported k and ω — increasing sophistication in how the eddy viscosity is built.",
				},
				{
					kind: "prose",
					text: "Why so many models rather than one right answer? Because the closure problem has no exact solution — each model is calibrated against a class of flows (jets, boundary layers, wakes) and extrapolated with judgement. For attached and mildly-separated airfoil flow, k-ω SST is the well-validated default; for a bluff-body wake or deep stall, no RANS model is truly reliable and you climb the ladder to LES.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This connects the whole course: mixing length is Prandtl's boundary-layer thinking (the BL module); k and ε/ω are transport equations solved with the same finite-volume machinery as the mean flow; and choosing a model is choosing which validated bargain with the cascade you trust for this geometry. AeroTUI's CFD tab runs k-ω SST because its cases are attached-to-mildly-separated airfoils.",
				},
				{
					kind: "xref",
					items: [
						{ label: "The Boundary Layer — Prandtl's mixing length in its native habitat", moduleId: "boundary-layer", sectionId: "laminar-turbulent" },
						{ label: "Compressibility — when even good RANS meets shocks it can't fully trust", moduleId: "compressibility", sectionId: "transonic" },
					],
				},
				{ kind: "citation", sources: ["versteeg_cfd", "schlichting"], note: "Mixing-length, Spalart–Allmaras, k-ε, k-ω and Menter's k-ω SST models." },
			],
		},
		{
			id: "wall-y-plus",
			title: "The near-wall problem — the law of the wall and y+",
			summary: "Turbulent boundary layers have a universal wall structure; y+ tells you how to mesh and model it.",
			blocks: [
				{
					kind: "prose",
					text: "The hardest region in any external-aerodynamics CFD is the millimetres nearest the wall, because that is where the velocity swings from zero (no-slip) to the freestream value and where skin friction — and thus much of the drag — is set. Fortunately turbulent boundary layers have a near-UNIVERSAL structure when written in 'wall units', non-dimensionalised by the friction velocity u_τ = √(τ_w/ρ) and the viscous length ν/u_τ.",
				},
				{
					kind: "math",
					display: true,
					latex: "u^+ = \\frac{\\overline{u}}{u_\\tau}, \\quad y^+ = \\frac{y\\,u_\\tau}{\\nu}; \\qquad u^+ = y^+\\ (y^+\\lesssim 5), \\quad u^+ = \\tfrac{1}{\\kappa}\\ln y^+ + B\\ (y^+\\gtrsim 30)",
					unicode: "u⁺ = ū/u_τ,  y⁺ = y·u_τ/ν ;   viscous sublayer: u⁺ = y⁺ (y⁺≲5) ;   log law: u⁺ = (1/κ)ln y⁺ + B (y⁺≳30)",
					caption: "The law of the wall. κ ≈ 0.41 (von Kármán constant), B ≈ 5.0. A linear viscous sublayer, a buffer layer, then a logarithmic region — the same for (almost) every turbulent wall flow.",
				},
				{
					kind: "prose",
					text: "y+ is the dimensionless height of the first cell off the wall, and it dictates your whole near-wall strategy. WALL-RESOLVED meshing puts the first cell inside the viscous sublayer (y+ ≈ 1) and integrates the model all the way to the wall — accurate but expensive (many thin layers). WALL FUNCTIONS instead place the first cell in the log region (y+ ≈ 30–300) and use the log law analytically to bridge the gap — far cheaper, but only valid where the log law holds (attached flow, no strong separation). Landing in the buffer layer (5 < y+ < 30) is the worst of both and should be avoided.",
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Practical rule: check y+ AFTER the run and re-mesh if it is in the wrong band for your approach. A k-ω SST wall-resolved airfoil wants y+ ≈ 1; a wall-function run wants y+ ≈ 30–100. Getting y+ wrong is one of the commonest causes of a CFD drag number that looks plausible but is quietly wrong.",
				},
				{
					kind: "problem",
					prompt: "Size the first mesh cell for a wall-resolved (y⁺ = 1) RANS run: airfoil chord 1 m at U = 50 m/s in sea-level air. Estimate the wall shear at mid-chord with the turbulent correlation C_f ≈ 0.0576·Reₓ^(−1/5), then the friction velocity and the first-cell height. What would a wall-function mesh (y⁺ ≈ 30) need instead?",
					given: ["U = 50 m/s, ρ = 1.225 kg/m³, ν = 1.5 × 10⁻⁵ m²/s", "x = 0.5 m (mid-chord)", "u_τ = √(τ_w/ρ)", "y = y⁺·ν/u_τ"],
					hint: "Reₓ → C_f → τ_w = ½ρU²C_f → u_τ → y.",
					working: [
						"Reₓ = 50 × 0.5 / 1.5×10⁻⁵ = 1.67 × 10⁶  →  Reₓ^(1/5) ≈ 17.6",
						"C_f ≈ 0.0576 / 17.6 = 3.3 × 10⁻³",
						"τ_w = ½ × 1.225 × 50² × 3.3×10⁻³ ≈ 5.0 Pa",
						"u_τ = √(5.0 / 1.225) = 2.0 m/s",
						"y(y⁺=1) = 1 × 1.5×10⁻⁵ / 2.0 = 7.5 × 10⁻⁶ m",
					],
					answer: "The first cell must be ≈ 7 MICROMETERS tall — a thousandth of a millimeter — which is why wall-resolved meshes need dozens of prism layers and get expensive. A wall-function mesh needs only y⁺ ≈ 30 → ≈ 0.2 mm, thirty times coarser: the entire wall-treatment trade-off in one arithmetic line.",
				},
				{
					kind: "xref",
					items: [
						{ label: "The Boundary Layer — the physical layer y+ discretises", moduleId: "boundary-layer", sectionId: "laminar-turbulent" },
						{ label: "The Boundary Layer — skin friction the near-wall mesh must capture", moduleId: "boundary-layer", sectionId: "blasius" },
					],
				},
				{ kind: "citation", sources: ["schlichting", "versteeg_cfd"], note: "The law of the wall, wall units, y+ and wall-function vs wall-resolved meshing." },
			],
		},
		{
			id: "running-a-solve",
			title: "Running a steady RANS solve in practice (OpenFOAM)",
			summary: "Pressure–velocity coupling (SIMPLE), residuals, relaxation — and the case files AeroTUI drives.",
			blocks: [
				{
					kind: "prose",
					text: "Now the theory becomes a running solver. For steady incompressible RANS the difficulty is that there is no explicit equation for pressure — pressure appears only as a gradient in momentum, and its job is to enforce continuity (mass conservation). The classic fix is the SIMPLE algorithm (Semi-Implicit Method for Pressure-Linked Equations, Patankar & Spalding): guess a pressure, solve momentum for a velocity, derive a pressure CORRECTION that makes the velocity satisfy continuity, correct both, add the turbulence equations, and iterate. Each sweep is one 'iteration' toward the steady state.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Solve the discretised momentum equations for a provisional velocity using the current pressure.",
						"Form a pressure-correction equation from the continuity defect (the mass imbalance the provisional velocity leaves).",
						"Correct pressure and velocity so mass is (better) conserved.",
						"Solve the turbulence transport equations (k and ω) → update the eddy viscosity μ_t.",
						"Under-relax everything, check the residuals, and repeat until they fall several orders of magnitude.",
					],
				},
				{
					kind: "prose",
					text: "CONVERGENCE is judged by RESIDUALS — how badly the current fields fail to satisfy each discretised equation. They should drop steadily (typically 3–6 orders of magnitude) and the forces (Cl, Cd) should flatten to steady values. If residuals stall or oscillate, the usual cures are the numerical-methods ones: lower the under-relaxation factors, improve the mesh, or use a more stable flux scheme. Steady RANS trades the fixed-point iteration count against robustness exactly as the fixed-point section described.",
				},
				{
					kind: "code",
					lang: "cpp",
					caption: "OpenFOAM turbulenceProperties — selecting steady RANS with Menter's k-ω SST.",
					code: [
						"simulationType  RAS;",
						"RAS",
						"{",
						"    RASModel        kOmegaSST;   // Menter's shear-stress-transport model",
						"    turbulence      on;",
						"    printCoeffs     on;",
						"}",
					].join("\n"),
				},
				{
					kind: "code",
					lang: "cpp",
					caption: "fvSolution — the SIMPLE loop and under-relaxation factors (the stability knobs).",
					code: [
						"SIMPLE",
						"{",
						"    nNonOrthogonalCorrectors 1;",
						"    residualControl { p 1e-4; U 1e-4; \"(k|omega)\" 1e-4; }",
						"}",
						"relaxationFactors",
						"{",
						"    fields { p 0.3; }              // pressure: strongly under-relaxed",
						"    equations { U 0.7; \"(k|omega)\" 0.7; }",
						"}",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "This is exactly what AeroTUI's CFD tab orchestrates: it writes an OpenFOAM case (mesh + fvSchemes + fvSolution + turbulenceProperties), runs the steady solver (simpleFoam) with k-ω SST, streams the residual/force history, and reads back Cl, Cd, Cm plus the field data it renders in the terminal. The Re comes from your Analysis settings. Everything you tuned by hand above — schemes, relaxation, turbulence model — is the theory of this module made operational.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Where it fits the ladder: this steady-RANS solve is minutes-per-point and resolves separation and stall that XFOIL/NeuralFoil cannot — but it is still a model (mean flow + eddy viscosity + wall treatment). Use it when compressibility, strong separation or geometry push you past the fast tools (Compressibility told you when Mcrit does that), and validate against data when the stakes are high.",
				},
				{
					kind: "links",
					items: [
						{ label: "Wikipedia — Computational fluid dynamics", url: "https://en.wikipedia.org/wiki/Computational_fluid_dynamics" },
						{ label: "Wikipedia — RANS equations", url: "https://en.wikipedia.org/wiki/Reynolds-averaged_Navier%E2%80%93Stokes_equations" },
						{ label: "Wikipedia — Turbulence modeling (k-ω SST)", url: "https://en.wikipedia.org/wiki/Turbulence_modeling" },
						{ label: "Wikipedia — SIMPLE algorithm", url: "https://en.wikipedia.org/wiki/SIMPLE_algorithm" },
						{ label: "OpenFOAM User Guide (free/open-source CFD)", url: "https://www.openfoam.com/documentation/user-guide" },
					],
				},
				{
					kind: "xref",
					items: [
						{ label: "Numerical Methods — the fixed-point relaxation SIMPLE relies on", moduleId: "numerical-methods", sectionId: "fixed-point" },
						{ label: "Compressibility — the Mcrit that tells you when to reach for CFD", moduleId: "compressibility", sectionId: "critical-mach" },
						{ label: "Next: Worked Problems — put the whole theory track to work", moduleId: "problems", sectionId: "similarity-lift" },
					],
				},
				{ kind: "citation", sources: ["versteeg_cfd", "nasa_ns"], note: "Pressure–velocity coupling (SIMPLE), residual convergence and OpenFOAM case setup." },
			],
		},
	],
};
