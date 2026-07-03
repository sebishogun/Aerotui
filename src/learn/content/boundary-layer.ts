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
	minutes: 22,
	sections: [
		{
			id: "prandtls-split",
			title: "Prandtl's split (1904): the great approximation",
			summary: "Viscosity matters only in a thin skin — solve that, treat the rest as inviscid.",
			blocks: [
				{
					kind: "prose",
					text: "Air is barely viscous, yet you cannot ignore viscosity — it is the entire source of drag and the reason wings stall. The paradox stood until 1904, when Ludwig Prandtl resolved it with one idea: at high Reynolds number, viscous effects are confined to a very thin layer hugging the surface — the boundary layer. Inside it, velocity climbs from zero at the wall (the no-slip condition) to the freestream value; outside it, the flow behaves as if inviscid.",
				},
				{
					kind: "prose",
					text: "Start at the wall. The no-slip condition — the experimental fact that fluid in contact with a surface moves with the surface, derived in Governing Equations → Boundary conditions — pins the air to zero velocity at the skin while the freestream races past at U. Bridging those two speeds over a very short distance creates a steep wall-normal velocity gradient ∂u/∂y, and viscosity acting on that gradient is precisely what produces skin-friction drag: no gradient, no drag.",
				},
				{
					kind: "quote",
					text: "This creates a thin layer of fluid near the surface in which the velocity changes from zero at the surface to the free stream value away from the surface.",
					attribution: "NASA Glenn Research Center — Beginner's Guide to Aeronautics, “Boundary Layer”",
					url: "https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/boundary-layer/",
				},
				{
					kind: "prose",
					text: "How thin is “thin”? That is set by the Reynolds number — the ratio of inertial forces (which sweep momentum downstream) to viscous forces (which diffuse it sideways toward the wall). With U a flow speed, L a body length such as the chord, and ν = μ/ρ the kinematic viscosity, Re = UL/ν. At the scales wings fly this is enormous: one meter of chord at 30 m/s in air (ν ≈ 1.5×10⁻⁵ m²/s) gives Re ≈ 2×10⁶, so viscosity is negligible everywhere except in the sliver by the wall where the gradient is steep enough for it to bite. Balancing inertia against friction inside that sliver fixes its thickness:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{\\delta}{L}\\sim\\frac{1}{\\sqrt{\\mathrm{Re}_L}},\\qquad \\mathrm{Re}_L=\\frac{UL}{\\nu}=\\frac{\\text{inertial force}}{\\text{viscous force}}",
					unicode: "δ/L ~ 1/√Re_L        Re_L = U·L/ν = (inertial force)/(viscous force)",
					caption: "The layer's relative thickness falls like 1/√Re. At Re = 10⁶ the boundary layer is well under 1% of the chord — thin enough to make Prandtl's split superb.",
				},
				{
					kind: "prose",
					text: "That thinness is what rescues the outer flow. Ideal, inviscid theory notoriously predicts that a body in steady flow feels no drag at all — d'Alembert's paradox — because a frictionless fluid closes up smoothly behind the body and the pressure forces cancel front-to-back. Real bodies plainly do have drag, and for over a century the two pictures could not be reconciled. Prandtl's resolution: the inviscid picture is almost right — everywhere except the thin boundary layer and the wake it sheds. Keep the cheap inviscid solution for the bulk of the flow, and restore the thin viscous layer to supply the drag, the transition and the stall the ideal theory had thrown away.",
				},
				{
					kind: "callout",
					tone: "history",
					text: "Prandtl presented the idea on 12 August 1904 at the Third International Congress of Mathematicians in Heidelberg: an eight-page paper delivered in about ten minutes, at first almost unnoticed. It grew into the foundation of modern aerodynamics and earned Prandtl the label “father of modern aerodynamics”; his students and successors — Blasius, von Kármán, Tollmien, Schlichting — built the theory that the rest of this module walks through, section by section.",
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
				{
					kind: "callout",
					tone: "tip",
					text: "In AeroTUI this split is the architecture, not just the history. Press Shift+B on any airfoil and the Results panel fills with quantities — θ, H, Cf, the transition point, the separation point — that live only inside Prandtl's thin layer, while the pressures driving them come from the fast inviscid outer solve. You are watching the two regions run side by side.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Governing Equations — the Reynolds number & the high-Re limit", moduleId: "governing-equations", sectionId: "reynolds" },
						{ label: "How a Wing Makes Lift — the suction the boundary layer must survive", moduleId: "how-wings-lift", sectionId: "reconcile" },
					],
				},
				{ kind: "citation", sources: ["prandtl_1904", "wiki_bl", "schlichting", "anderson_history"], note: "Prandtl's boundary-layer hypothesis, the no-slip condition, and the two-region split." },
			],
		},
		{
			id: "prandtls-equations",
			title: "Deriving Prandtl's boundary-layer equations",
			summary: "Scale the Navier–Stokes equations by the thin-layer geometry and most terms vanish.",
			blocks: [
				{
					kind: "prose",
					text: "Where do the 'cheap 1-D equations' actually come from? From scaling. Inside the layer, changes across it (over the tiny thickness δ) are huge compared with changes along it (over the chord L), because δ ≪ L. Put that one fact — ∂/∂y ≫ ∂/∂x — into the full Navier–Stokes equations and term after term drops out.",
				},
				{
					kind: "list",
					items: [
						"The y-momentum equation collapses to ∂p/∂y ≈ 0 — pressure does not vary across the thin layer. So the outer (inviscid) pressure is simply imposed on the wall. This is the key simplification.",
						"In x-momentum, viscous diffusion along the flow (∂²u/∂x²) is negligible next to diffusion across it (∂²u/∂y²).",
						"What's left is one parabolic equation you can march downstream, instead of the full elliptic problem.",
					],
				},
				{
					kind: "math",
					display: true,
					latex: "u\\frac{\\partial u}{\\partial x}+v\\frac{\\partial u}{\\partial y}=-\\frac1\\rho\\frac{dp}{dx}+\\nu\\frac{\\partial^2 u}{\\partial y^2},\\qquad \\frac{\\partial p}{\\partial y}=0",
					unicode: "u·∂u/∂x + v·∂u/∂y = −(1/ρ)·dp/dx + ν·∂²u/∂y²        ∂p/∂y = 0",
					caption: "Prandtl's boundary-layer equations: the full N–S momentum, stripped to the thin-layer essentials. dp/dx comes from the outer flow.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "This 1904 scaling argument is one of the most important ideas in all of fluid mechanics: it turned an unsolvable problem into a solvable one and created modern aerodynamics. It's why the e^N + integral BL inside XFOIL is fast — it solves this, not the full Navier–Stokes.",
				},
				{
					kind: "prose",
					text: "Let us actually do the scaling, because the whole method hides in the bookkeeping. Lay x along the surface and y normal to it. For steady, incompressible, two-dimensional flow the full Navier–Stokes system is continuity plus two momentum equations:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{\\partial u}{\\partial x}+\\frac{\\partial v}{\\partial y}=0,\\;\\; u u_x+v u_y=-\\tfrac1\\rho p_x+\\nu(u_{xx}+u_{yy}),\\;\\; u v_x+v v_y=-\\tfrac1\\rho p_y+\\nu(v_{xx}+v_{yy})",
					unicode: "u_x + v_y = 0\nu·u_x + v·u_y = −(1/ρ)·p_x + ν(u_xx + u_yy)\nu·v_x + v·v_y = −(1/ρ)·p_y + ν(v_xx + v_yy)",
					caption: "Full 2-D incompressible Navier–Stokes: one continuity + two momentum equations (subscripts are partial derivatives). This is the system we are about to shrink.",
				},
				{
					kind: "prose",
					text: "Now measure everything against the layer's own geometry. Streamwise, quantities change over the chord L; across the layer they change over the tiny thickness δ, with the small parameter ε ≡ δ/L ≪ 1. So ∂/∂x is of order 1/L but ∂/∂y is of order 1/δ — wall-normal derivatives are larger by a factor L/δ = 1/ε. Continuity (u_x + v_y = 0) then forces the cross-stream velocity to be small, v ~ (δ/L)·U ~ εU: inside the layer the flow is nearly parallel to the wall. Carry those orders through each term and the equations sort themselves out:",
				},
				{
					kind: "list",
					items: [
						"x-momentum: inertia u·u_x ~ U²/L balances viscous diffusion ν·u_yy ~ νU/δ². Setting them equal gives δ ~ √(νL/U), i.e. δ/L ~ 1/√Re — the same estimate as before, now derived rather than asserted.",
						"The other viscous term, ν·u_xx ~ νU/L², is smaller than ν·u_yy by (δ/L)² = 1/Re — utterly negligible, so streamwise diffusion drops out of x-momentum.",
						"y-momentum: every term is a factor δ/L smaller than its x-momentum counterpart, so to leading order the whole equation collapses to ∂p/∂y ≈ 0.",
					],
				},
				{
					kind: "prose",
					text: "That last line is the crown jewel. ∂p/∂y ≈ 0 means the pressure does not change across the thin layer, so the pressure at the wall equals the pressure the outer inviscid flow imposes at the layer's edge. The boundary layer does not choose its own pressure — the outer solution hands it p(x), and with it dp/dx. That single fact decouples the hard part (finding the pressure field) from the easy part (marching the layer), and it is the seam along which XFOIL stitches its inviscid panel solution to its viscous layer.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "The character of the problem changes, too. The full Navier–Stokes equations are elliptic — every point depends on every other, so the whole field must be solved at once. Prandtl's equations are parabolic in x: information travels only downstream, so you march from the leading edge station by station, like an initial-value problem. The boundary conditions are u = v = 0 at the wall (no-slip, no through-flow) and u → U(x) at the edge. Elliptic-and-coupled became parabolic-and-marchable — that is why it is fast.",
				},
				{
					kind: "prose",
					text: "Know the fine print, because AeroTUI lives on it. The scaling assumed the layer is thin and attached; where the flow separates, δ is no longer small, v is no longer tiny, and the boundary-layer equations quietly stop being valid — which is exactly why panel-plus-BL tools like XFOIL grow shaky through and past stall, and why you reach for the full-equation CFD (RANS) tab there. The equations also misbehave in the blunt leading-edge stagnation region and require a high Reynolds number to begin with.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Governing Equations — the full Navier–Stokes system being approximated", moduleId: "governing-equations", sectionId: "conservation" },
						{ label: "Governing Equations — why the full equations are so hard to solve", moduleId: "governing-equations", sectionId: "why-hard" },
						{ label: "Numerical Methods — marching a parabolic problem downstream", moduleId: "numerical-methods", sectionId: "euler" },
					],
				},
				{ kind: "citation", sources: ["prandtl_1904", "schlichting", "mit_16100"], note: "Boundary-layer equations by order-of-magnitude scaling (Schlichting ch. 2)." },
			],
		},
		{
			id: "blasius",
			title: "The Blasius solution (flat plate, exact)",
			summary: "A similarity trick collapses the PDE to one ODE: δ ∝ √(νx/U), Cf = 0.664/√Reₓ.",
			blocks: [
				{
					kind: "prose",
					text: "For the simplest case — a flat plate with no pressure gradient — Blasius (1908) found an exact solution with a beautiful trick. The velocity profiles at every downstream station are the same shape, just stretched: they're 'self-similar'. Introduce the similarity variable η that measures y in units of the local layer thickness, and the partial differential equation collapses into a single ordinary differential equation:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\eta=y\\sqrt{\\frac{U}{\\nu x}},\\qquad f'''+\\tfrac12 f f''=0",
					unicode: "η = y·√(U/νx)        f‴ + ½ f f″ = 0     (the Blasius equation; u/U = f′(η))",
				},
				{
					kind: "prose",
					text: "Solve that one ODE once (numerically — it has no closed form) and you get the whole flat-plate boundary layer for all time. Two results you'll use constantly fall out: how the layer THICKENS, and how much skin-friction DRAG it makes:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\delta\\approx 5.0\\sqrt{\\frac{\\nu x}{U}}\\;\\propto\\sqrt{x},\\qquad C_f=\\frac{0.664}{\\sqrt{\\mathrm{Re}_x}}",
					unicode: "δ ≈ 5.0·√(νx/U) ∝ √x        C_f = 0.664 / √Reₓ        (laminar flat plate)",
					caption: "The layer grows like √x (so it's thin and grows slowly), and local friction falls like 1/√Reₓ.",
				},
				{
					kind: "callout",
					tone: "note",
					text: "These are the laminar baseline every real case is measured against. A turbulent layer grows faster (≈ x^0.8) and has much higher friction (local C_f ≈ 0.0592/Reₓ^{1/5}, Schlichting's power-law correlation) — more drag, but it resists separation (the laminar→turbulent trade-off from the transition section).",
				},
				{
					kind: "prose",
					text: "Now the mechanics behind that similarity ODE, because it is the archetype for every boundary-layer solver since. Introduce the stream function ψ (which satisfies continuity automatically: u = ∂ψ/∂y, v = −∂ψ/∂x) and assume the self-similar form ψ = √(νUx)·f(η) with η = y·√(U/νx); then u/U = f′(η) by construction. Substitute into the flat-plate momentum equation and every explicit x and y cancels: the partial differential equation collapses to a single ODE for f(η), subject to three boundary conditions.",
				},
				{
					kind: "math",
					display: true,
					latex: "f'''+\\tfrac12 f f''=0,\\qquad f(0)=0,\\;\\; f'(0)=0,\\;\\; f'(\\infty)=1",
					unicode: "f‴ + ½ f f″ = 0        f(0)=0 (no through-flow),  f′(0)=0 (no-slip),  f′(∞)=1 (matches the edge speed)",
					caption: "The Blasius ODE with its wall and edge conditions. f′ = u/U is the velocity profile; f″(0) fixes the wall shear.",
				},
				{
					kind: "prose",
					text: "This little ODE has no closed-form solution, so you solve it numerically — and it is a classic first exercise in doing so. It is a two-point boundary-value problem (conditions split between η = 0 and η → ∞), which you turn into an initial-value problem by the shooting method: guess the one missing wall value f″(0), integrate outward with a Runge–Kutta scheme, and adjust the guess until f′(∞) → 1. The value that works is the famous constant f″(0) = 0.33206, and the skin-friction result is built directly on it.",
				},
				{
					kind: "code",
					lang: "ts",
					caption: "The Blasius ODE as a first-order system for RK4 (f‴ = −½ f f″). Shoot on g0 = f″(0) until f′ → 1.",
					code: "// state s = [f, f', f'']; return s' = [f', f'', f''']\nconst blasius = (s: number[]) => [s[1], s[2], -0.5 * s[0] * s[2]];\n// integrate from eta=0 with s0 = [0, 0, g0], vary g0 (~0.332) until s[1] -> 1 far out",
				},
				{
					kind: "prose",
					text: "Integrate once and the entire flat-plate laminar layer is yours in closed numeric form. The headline quantities — all growing like √x, all fading like 1/√Reₓ — are collected here:",
				},
				{
					kind: "math",
					display: true,
					latex: "\\delta_{99}\\approx5.0\\sqrt{\\tfrac{\\nu x}{U}},\\; \\delta^*=1.721\\sqrt{\\tfrac{\\nu x}{U}},\\; \\theta=0.664\\sqrt{\\tfrac{\\nu x}{U}},\\; H=\\tfrac{\\delta^*}{\\theta}\\approx2.59,\\; C_f=\\tfrac{0.664}{\\sqrt{\\mathrm{Re}_x}},\\; C_D=\\tfrac{1.328}{\\sqrt{\\mathrm{Re}_L}}",
					unicode: "δ₉₉ ≈ 5.0·√(νx/U)   δ* = 1.721·√(νx/U)   θ = 0.664·√(νx/U)   H = δ*/θ ≈ 2.59   C_f = 0.664/√Reₓ   C_D = 1.328/√Re_L",
					caption: "The full Blasius result set. C_D = 1.328/√Re_L (total drag, one side of the plate) is exactly twice the local C_f at the trailing edge — friction integrated over the length.",
				},
				{
					kind: "prose",
					text: "Two of these are worth memorising. H ≈ 2.59 is the fingerprint of a healthy, unloaded laminar layer — you will see the shape factor sit near 2.6 in AeroTUI's BL panel wherever the flow is laminar, and climb from there. And C_f ∝ 1/√Reₓ says friction is fiercest right at the leading edge (small x, thin layer, savage gradient) and eases downstream as the layer fattens.",
				},
				{
					kind: "problem",
					prompt: "Air at U = 30 m/s flows over a smooth wing. At a point x = 0.10 m back from the leading edge, find (a) the local Reynolds number Reₓ, (b) the boundary-layer thickness δ, (c) the displacement thickness δ*, momentum thickness θ and shape factor H, and (d) the local skin-friction coefficient C_f. Is the flow laminar here?",
					given: ["U = 30 m/s", "x = 0.10 m", "ν = 1.5×10⁻⁵ m²/s (air, ~15 °C)", "ρ = 1.225 kg/m³"],
					hint: "Reₓ = U·x/ν. Then use the Blasius set with √Reₓ: δ = 5.0·x/√Reₓ, δ* = 1.721·x/√Reₓ, θ = 0.664·x/√Reₓ, C_f = 0.664/√Reₓ. The layer stays laminar while Reₓ ≲ 5×10⁵.",
					working: [
						"Reₓ = U·x/ν = 30 × 0.10 / 1.5×10⁻⁵ = 2.0×10⁵  →  √Reₓ = 447",
						"Reₓ = 2×10⁵ < ~5×10⁵, so the layer is still LAMINAR — Blasius applies.",
						"δ = 5.0·x/√Reₓ = 5.0 × 0.10 / 447 = 1.12×10⁻³ m ≈ 1.1 mm",
						"δ* = 1.721·x/√Reₓ = 0.1721 / 447 = 3.85×10⁻⁴ m ≈ 0.39 mm",
						"θ = 0.664·x/√Reₓ = 0.0664 / 447 = 1.49×10⁻⁴ m ≈ 0.15 mm",
						"H = δ*/θ = 1.721 / 0.664 = 2.59  (the laminar signature)",
						"C_f = 0.664/√Reₓ = 0.664 / 447 = 1.49×10⁻³",
					],
					answer: "Reₓ ≈ 2×10⁵ (laminar); δ ≈ 1.1 mm, δ* ≈ 0.39 mm, θ ≈ 0.15 mm, H ≈ 2.59, C_f ≈ 0.0015. The whole layer is about a millimetre thick — a tenth of a percent of a 1 m chord — and the wall shear is τ_w = ½ρU²·C_f ≈ 0.82 Pa. Run `aerotui bl \"NACA 0012\" -a 0` to read the same quantities off a real airfoil.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Numerical Methods — Runge–Kutta, the scheme that cracks the Blasius ODE", moduleId: "numerical-methods", sectionId: "rk4" },
						{ label: "Governing Equations — the Reynolds number that scales it all", moduleId: "governing-equations", sectionId: "reynolds" },
					],
				},
				{ kind: "citation", sources: ["blasius_1908", "wiki_blasius", "schlichting"], note: "Blasius similarity solution for the flat-plate boundary layer." },
			],
		},
		{
			id: "thicknesses",
			title: "Measuring the layer: δ, δ*, θ and the shape factor H",
			summary: "Displacement and momentum thickness summarize the layer in two numbers.",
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
					text: "Their ratio is the shape factor H = δ*/θ — a single number that tells you the health of the layer. Low H (~1.4) is a full, turbulent, attached profile; rising H means the profile is becoming distended and is about to separate. AeroTUI's BL panel color-codes exactly this H.",
				},
				{
					kind: "citation", sources: ["schlichting", "drela_flight"], note: "Displacement/momentum thickness and the shape factor." },
			],
		},
		{
			id: "momentum-integral",
			title: "The momentum-integral (von Kármán) equation",
			summary: "Integrate across the layer and you get one ODE in θ(x) — the practical engineering method.",
			blocks: [
				{
					kind: "prose",
					text: "Solving the full Blasius ODE is only possible for the flat plate. For a real airfoil with a pressure gradient, engineers use a shortcut von Kármán found in 1921: don't resolve the profile — integrate the boundary-layer momentum equation across the layer. The detailed profile washes out and you're left with one ordinary differential equation for the momentum thickness θ(x):",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{d\\theta}{dx}+\\frac{\\theta}{U}\\,(2+H)\\,\\frac{dU}{dx}=\\frac{C_f}{2}",
					unicode: "dθ/dx + (θ/U)(2 + H)·dU/dx = C_f / 2     (von Kármán momentum-integral equation)",
					caption: "One ODE marching θ downstream. The dU/dx term is the pressure gradient (from the outer flow); H = δ*/θ is the shape factor.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"How the derivation goes (four moves, worth doing once on paper): integrate the boundary-layer x-momentum equation term by term from the wall (y = 0) to the edge (y = δ).",
						"Eliminate the cross-stream velocity v using continuity, v(y) = −∫₀ʸ (∂u/∂x) dy′ — the same trick that made v small in the scaling argument.",
						"Use Leibniz's rule to pull the d/dx outside the integrals; the pressure term becomes −δ*·(dp/dx)/ρ via the outer-flow Bernoulli relation dp/dx = −ρU dU/dx.",
						"Recognize the surviving integrals as the definitions of δ* and θ from the previous section, and the wall term as τ_w/ρ = ½U²C_f — collect, divide by U², and the von Kármán equation above appears.",
					],
				},
				{
					kind: "prose",
					text: "Close it with a model relating Cf and H to θ (a 'closure'), give it the outer velocity U(x), and march from the leading edge. You get θ(x), the drag (∝ θ at the trailing edge), and — when the adverse-gradient term overwhelms the friction term and H runs away — the separation point. This integral method, not a full PDE solve, is the viscous engine inside XFOIL.",
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Why this matters for AeroTUI: the BL panel's θ, H and Cf readouts, the e^N transition and the separation prediction all come from marching exactly this equation along the coupled inviscid/viscous solution. You're watching von Kármán's 1921 integral run in real time.",
				},
				{ kind: "citation", sources: ["schlichting", "drela_xfoil", "drela_flight"], note: "Von Kármán momentum-integral equation and integral BL methods." },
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
						"                             : transition",
						"  free stream (no friction)  :    turbulent: thick, full",
						"                        .    :    profile, resists",
						"  thin            .--'    .--+--._   separation",
						"  laminar     .--'    .--'   :    '--.____",
						"  (fragile).--'   .--'       :            '----.____",
						"  ###|###|###|###|###|###|###|###|####|#####|#######|# wall",
						"     u = 0 at the wall -> U at the edge;   delta ~ sqrt(x)",
						"  LAMINAR (low drag) -> TRANSITION -> TURBULENT (more drag)",
					].join("\n"),
					caption: "Watch the profile shapes: thin and rounded while laminar; past transition the profile fills out near the wall and the layer thickens faster.",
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
					text: "Predicting where it trips is the e^N method: track how much the most-unstable disturbance has amplified; when the amplification factor ñ reaches a critical value Ncrit (≈9 for a clean wind tunnel), call it transition. AeroTUI reconstructs this ñ envelope from the BL data — it's the Amplification (e^N) readout in the BL panel and the `:xfoil n` plot.",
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
				{ kind: "heading", text: "The laminar separation bubble — small-scale flight's special problem", level: 3 },
				{
					kind: "prose",
					text: "At model-scale Reynolds numbers (Reₓ ≲ 5 × 10⁵ — drones, model aircraft, small wind turbines) a subtler event dominates. The fragile laminar layer separates almost as soon as the pressure gradient turns adverse; but the separated shear layer, now away from the damping wall, goes turbulent very quickly, and the energized turbulent layer curves back down and REATTACHES. The result is a closed LAMINAR SEPARATION BUBBLE sitting on the surface: laminar separation at its front, transition over its crest, turbulent reattachment at its back.",
				},
				{
					kind: "ascii",
					art: [
						"            laminar    transition     turbulent",
						"   ----.____  sep         |          reattach   ____----",
						"            \\___   ______v______        ___//",
						"                 (   recirculating  )___/",
						"   ______________(___bubble________)____________ wall",
						"      laminar    |-- the bubble --|   turbulent",
					].join("\n"),
					caption: "A laminar separation bubble: the laminar layer lifts off, transitions in the free shear layer, and reattaches turbulent. Short bubbles cost drag; a bubble that bursts (fails to reattach) stalls the airfoil abruptly.",
				},
				{
					kind: "prose",
					text: "Bubbles matter twice. They add drag — the recirculating region distorts the pressure distribution and thickens the layer that leaves the bubble. And they are treacherous: a small change in angle or Reynolds number can make a short bubble burst into a long one or into full separation, producing the sudden, hysteretic stalls low-Re airfoils are notorious for. This physics is exactly why the wind-turbine case study insisted on evaluating candidate sections at the true station Reynolds number, and it is a regime XFOIL's e^N-plus-integral method — built to track transition inside the separated shear layer — handles unusually well.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Wind-Turbine — the Re ≈ 4.5×10⁵ case study where bubbles lurk", moduleId: "wind-turbine", sectionId: "case-study" },
						{ label: "Manual: XFOIL — the tool built for exactly this regime", moduleId: "xfoil-manual", sectionId: "what" },
					],
				},
				{
					kind: "links",
					items: [
						{ label: "Wikipedia — Boundary layer", url: "https://en.wikipedia.org/wiki/Boundary_layer" },
						{ label: "NASA — Boundary layer", url: "https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/boundary-layer/" },
						{ label: "MIT OCW 16.100 — viscous flows / BL lectures", url: "https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/pages/lecture-notes/" },
					],
				},
				{
					kind: "xref",
					items: [
						{ label: "How a Wing Makes Lift — the suction that also kills lift", moduleId: "how-wings-lift", sectionId: "reconcile" },
						{ label: "Steady Flight — the lift curve & c_l,max", moduleId: "steady-flight", sectionId: "lift-curve" },
						{ label: "Next module: Numerical Methods — how these equations get solved", moduleId: "numerical-methods", sectionId: "why-integrate" },
					],
				},
				{ kind: "citation", sources: ["schlichting", "nasa_lift", "drela_flight"], note: "Separation, adverse pressure gradients, and stall." },
			],
		},
	],
};
