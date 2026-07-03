/**
 * Module: Worked Problems.
 *
 * A graded problem set spanning the theory track. Three tiers per theme —
 * [Warm-up] one formula, [Engineer] multi-step with units, [Design] open-ended
 * with a tool check — every problem cross-referencing the module it exercises.
 * Press `a` in the reader to reveal the worked solution: genuinely try each on
 * paper first.
 */

import type { Module } from "../types";

export const PROBLEMS: Module = {
	id: "problems",
	title: "Worked Problems",
	subtitle: "A graded set across the whole theory track — try, then press a",
	level: "core",
	minutes: 26,
	sections: [
		{
			id: "similarity-lift",
			title: "Reynolds number, circulation & lift",
			summary: "Dynamic similarity and the Kutta–Joukowski theorem in numbers.",
			blocks: [
				{
					kind: "prose",
					text: "These exercise The Governing Equations and How a Wing Makes Lift. Reach for Re = Uc/ν and L′ = ρUΓ, and keep the units honest at every step.",
				},
				{
					kind: "problem",
					prompt: "[Warm-up] A model-glider wing has chord c = 0.20 m and flies at U = 20 m/s in air (ν = 1.5 × 10⁻⁵ m²/s). What is its Reynolds number?",
					given: ["c = 0.20 m", "U = 20 m/s", "ν = 1.5 × 10⁻⁵ m²/s"],
					hint: "Re = U·c / ν",
					working: [
						"Re = U·c / ν",
						"   = (20)(0.20) / (1.5 × 10⁻⁵)",
						"   = 4.0 / 1.5 × 10⁻⁵",
					],
					answer: "Re ≈ 2.7 × 10⁵  (a low-Reynolds, XFOIL/NeuralFoil regime)",
				},
				{
					kind: "problem",
					prompt: "[Warm-up] An airfoil section develops circulation Γ = 12 m²/s at U = 30 m/s, ρ = 1.225 kg/m³. Find the lift per unit span.",
					given: ["Γ = 12 m²/s", "U = 30 m/s", "ρ = 1.225 kg/m³"],
					hint: "Kutta–Joukowski: L′ = ρ U Γ",
					working: ["L′ = ρ U Γ = (1.225)(30)(12)"],
					answer: "L′ ≈ 441 N per meter of span",
				},
				{
					kind: "problem",
					prompt: "[Engineer] For that same section (L′ = 441 N/m, chord c = 1.0 m), what is the section lift coefficient c_l?",
					given: ["L′ = 441 N/m", "ρ = 1.225, U = 30 m/s", "c = 1.0 m"],
					hint: "c_l = L′ / (½ ρ U² c)",
					working: ["½ ρ U² c = 0.5 × 1.225 × 30² × 1.0 = 551.25", "c_l = 441 / 551.25"],
					answer: "c_l ≈ 0.80",
				},
				{
					kind: "problem",
					prompt:
						"[Design] You must test a 1:5 scale model of a wing (full-scale chord 1.5 m, flight speed 40 m/s at sea level) at the SAME Reynolds number. Your tunnel can pressurize to 5 atm at unchanged temperature. What tunnel speed do you need — and what elegant thing happens?",
					given: [
						"full scale: c = 1.5 m, U = 40 m/s, ν = 1.5 × 10⁻⁵ m²/s",
						"model: c = 0.3 m, tunnel at 5 atm, same T",
						"at constant T: ρ ∝ p, μ unchanged ⇒ ν = μ/ρ falls to ν/5 = 3 × 10⁻⁶ m²/s",
					],
					hint: "Match Re = Uc/ν. Compute the full-scale Re, then solve for U_model with the model's c and the pressurized ν.",
					working: [
						"Re_full = 40 × 1.5 / (1.5 × 10⁻⁵) = 4.0 × 10⁶",
						"U_model = Re · ν_model / c_model = (4.0 × 10⁶)(3 × 10⁻⁶) / 0.3",
						"        = 12 / 0.3 = 40 m/s",
					],
					answer:
						"40 m/s — exactly the flight speed. Pressurizing to 5 atm cuts ν five-fold and exactly cancels the 1:5 scale, so Re matches at the true airspeed — and because the speed (and temperature) are unchanged, the Mach number matches too. That double win is precisely why pressurized and cryogenic wind tunnels exist (compare the mismatch problem in Governing Equations → Reynolds).",
				},
				{
					kind: "xref",
					items: [
						{ label: "Governing Equations — Re and dynamic similarity", moduleId: "governing-equations", sectionId: "reynolds" },
						{ label: "How a Wing Makes Lift — Kutta–Joukowski", moduleId: "how-wings-lift", sectionId: "cambridge" },
					],
				},
			],
		},
		{
			id: "performance-envelope",
			title: "Performance & the flight envelope",
			summary: "Induced drag, gliding range, the banked turn, and the corner speed.",
			blocks: [
				{
					kind: "prose",
					text: "These exercise Steady Flight: the drag polar, the glide, and the load-factor envelope. Wing-level quantities, so uppercase C_L throughout.",
				},
				{
					kind: "problem",
					prompt: "[Warm-up] A wing flies at C_L = 0.80 with aspect ratio AR = 8 and span efficiency e = 0.90. Estimate the induced drag coefficient.",
					given: ["C_L = 0.80", "AR = 8", "e = 0.90"],
					hint: "C_Di = C_L² / (π e AR)  — a 3-D effect (see the OpenVSP manual)",
					working: ["C_Di = 0.80² / (π × 0.90 × 8)", "    = 0.64 / 22.62"],
					answer: "C_Di ≈ 0.028",
				},
				{
					kind: "problem",
					prompt: "[Warm-up] A sailplane at best glide has L/D = 12 and loses altitude power-off from 1500 m above a flat plain. How far can it glide?",
					given: ["height h = 1500 m", "best L/D = 12"],
					hint: "Glide ratio = range / height = L/D.",
					working: ["range = (L/D) × h = 12 × 1500 m"],
					answer: "18 km of still-air range — the glide-ratio identity from Steady Flight → Gliding, used the way pilots actually use it.",
				},
				{
					kind: "problem",
					prompt:
						"[Engineer] An aircraft with a 1-g stall speed of 20 m/s enters a steady level 45° bank at V = 30 m/s. Find (a) the load factor, (b) the stall speed in the turn, (c) the turn radius.",
					given: ["V_s,1g = 20 m/s", "φ = 45°", "V = 30 m/s", "level turn: n = 1/cos φ; R = V²/(g tan φ)"],
					hint: "cos 45° = 0.7071, tan 45° = 1.",
					working: [
						"(a) n = 1/cos 45° = 1.41",
						"(b) V_s,turn = V_s,1g · √n = 20 × √1.41 = 20 × 1.19 = 23.8 m/s",
						"(c) R = V²/(g tan φ) = 900 / (9.81 × 1) = 91.7 m",
					],
					answer:
						"n ≈ 1.41 g, the stall speed rises to ≈ 24 m/s (a 10 m/s margin has shrunk to 6), and the turn radius is ≈ 92 m. The same three formulas scale to any bank — at 60° the numbers get dangerous fast (see the worked example in Steady Flight → Load factor).",
				},
				{
					kind: "problem",
					prompt:
						"[Engineer] For a 900 kg aircraft with S = 15 m², C_L,max = 1.5 and a structural limit n_max = 3.8, find the 1-g stall speed and the corner (maneuver) speed V_A at sea level.",
					given: ["m = 900 kg → W = 8829 N", "S = 15 m²", "C_L,max = 1.5", "n_max = 3.8", "ρ = 1.225 kg/m³"],
					hint: "Stall: W = ½ρV²S·C_L,max. Corner speed: the stall curve meets n_max — use V_A = V_s·√n_max.",
					working: [
						"V_s = √(2W / (ρ S C_L,max)) = √(2×8829 / (1.225×15×1.5)) = √640.7 = 25.3 m/s",
						"V_A = V_s × √n_max = 25.3 × √3.8 = 25.3 × 1.949 = 49.3 m/s",
					],
					answer:
						"V_s ≈ 25 m/s and V_A ≈ 49 m/s. Below V_A the wing stalls before the structure over-loads (aerodynamics protects you); above it, a full pull can exceed n_max. That single point — where the stall parabola crosses the structural ceiling — is the corner of the V–n envelope.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Steady Flight — the drag polar", moduleId: "steady-flight", sectionId: "drag-polar" },
						{ label: "Steady Flight — load factor & the V–n envelope", moduleId: "steady-flight", sectionId: "maneuvering" },
						{ label: "Steady Flight — gliding flight", moduleId: "steady-flight", sectionId: "gliding" },
					],
				},
			],
		},
		{
			id: "boundary-layer-problems",
			title: "The boundary layer in numbers",
			summary: "Transition location, a full Blasius station, and a flat-plate drag estimate.",
			blocks: [
				{
					kind: "prose",
					text: "These exercise The Boundary Layer. Keep the flat-plate transition rule Reₓ ≈ 5 × 10⁵ and the Blasius set close at hand.",
				},
				{
					kind: "problem",
					prompt: "[Warm-up] Air flows at U = 40 m/s along a smooth surface (ν = 1.5 × 10⁻⁵ m²/s). Using the flat-plate rule of thumb Reₓ,tr ≈ 5 × 10⁵, how far from the leading edge do you expect transition?",
					given: ["U = 40 m/s", "ν = 1.5 × 10⁻⁵ m²/s", "Reₓ,tr ≈ 5 × 10⁵"],
					hint: "x_tr = Reₓ,tr · ν / U.",
					working: ["x_tr = (5 × 10⁵)(1.5 × 10⁻⁵) / 40 = 7.5 / 40"],
					answer: "x_tr ≈ 0.19 m — on a 1 m chord at this speed, roughly the front fifth is laminar and the rest turbulent. (Real transition also depends on pressure gradient and surface finish — that is what the e^N method captures.)",
				},
				{
					kind: "problem",
					prompt: "[Engineer] At x = 0.05 m from the leading edge with U = 25 m/s, evaluate the laminar layer: Reₓ, δ, θ and C_f.",
					given: ["x = 0.05 m", "U = 25 m/s", "ν = 1.5 × 10⁻⁵ m²/s", "Blasius: δ = 5.0x/√Reₓ, θ = 0.664x/√Reₓ, C_f = 0.664/√Reₓ"],
					hint: "Reₓ first; everything else divides by √Reₓ.",
					working: [
						"Reₓ = 25 × 0.05 / 1.5×10⁻⁵ = 8.3 × 10⁴  →  √Reₓ = 289",
						"δ = 5.0 × 0.05 / 289 = 0.87 mm",
						"θ = 0.664 × 0.05 / 289 = 0.11 mm",
						"C_f = 0.664 / 289 = 2.3 × 10⁻³",
					],
					answer: "Reₓ ≈ 8.3 × 10⁴ (safely laminar), δ ≈ 0.9 mm, θ ≈ 0.11 mm, C_f ≈ 0.0023. Compare with `aerotui bl` on a real airfoil near the leading edge — same magnitudes.",
				},
				{
					kind: "problem",
					prompt:
						"[Design] Estimate the skin-friction drag of a thin flat plate 1 m × 1 m aligned with a 20 m/s flow (both sides wetted), assuming the layer stays laminar — then say why the real number is higher.",
					given: ["L = 1 m, width 1 m", "U = 20 m/s", "ρ = 1.225 kg/m³, ν = 1.5 × 10⁻⁵ m²/s", "laminar total: C_D = 1.328/√Re_L per side"],
					hint: "Re_L → C_D → D = q·S·C_D, then double for two sides. Then check Re_L against the transition rule.",
					working: [
						"Re_L = 20 × 1 / 1.5×10⁻⁵ = 1.33 × 10⁶  →  √Re_L = 1155",
						"C_D = 1.328 / 1155 = 1.15 × 10⁻³ (one side)",
						"q = ½ρU² = 0.5 × 1.225 × 400 = 245 Pa",
						"D = 2 × q·S·C_D = 2 × 245 × 1 × 1.15×10⁻³ = 0.56 N",
					],
					answer:
						"≈ 0.56 N if fully laminar — but Re_L = 1.3 × 10⁶ is past the ≈ 5 × 10⁵ transition rule, so most of the plate is actually turbulent, where C_f is several times higher. The honest estimate needs the mixed laminar–turbulent treatment — exactly the bookkeeping XFOIL's e^N + integral method automates for a real airfoil.",
				},
				{
					kind: "xref",
					items: [
						{ label: "The Boundary Layer — the Blasius solution", moduleId: "boundary-layer", sectionId: "blasius" },
						{ label: "The Boundary Layer — transition & e^N", moduleId: "boundary-layer", sectionId: "laminar-turbulent" },
					],
				},
			],
		},
		{
			id: "compressibility-problems",
			title: "Compressibility in numbers",
			summary: "Speed of sound, isentropic ratios, and a Prandtl–Glauert correction.",
			blocks: [
				{
					kind: "prose",
					text: "These exercise Compressibility & Critical Mach — and the ISA section that supplies the temperatures.",
				},
				{
					kind: "problem",
					prompt: "[Warm-up] What is the speed of sound in ISA sea-level air (T = 288.15 K), and what Mach number is a 100 m/s aircraft flying at?",
					given: ["T = 288.15 K", "γ = 1.4, R = 287 J/kg·K"],
					hint: "a = √(γRT); M = V/a.",
					working: ["a = √(1.4 × 287 × 288.15) = √(115 778) ≈ 340 m/s", "M = 100 / 340 = 0.294"],
					answer: "a ≈ 340 m/s and M ≈ 0.29 — right at the edge of the incompressible regime: faster than this and the corrections start to matter.",
				},
				{
					kind: "problem",
					prompt: "[Engineer] Flow at M = 0.6 stagnates on a probe. By what factors do temperature and pressure rise above the free stream (isentropic, γ = 1.4)?",
					given: ["M = 0.6", "T₀/T = 1 + 0.2M²", "p₀/p = (T₀/T)^3.5"],
					hint: "0.2 × 0.36 = 0.072.",
					working: ["T₀/T = 1 + 0.2(0.36) = 1.072", "p₀/p = 1.072^3.5 ≈ 1.276"],
					answer: "Temperature rises 7.2% (in kelvin) and pressure ≈ 28%. An airspeed system at this Mach must use exactly these relations — the incompressible ½ρV² would misread the speed.",
				},
				{
					kind: "problem",
					prompt: "[Engineer] An airfoil has an incompressible suction-peak Cp,0 = −0.60. Using the Prandtl–Glauert rule, what is the peak Cp at M∞ = 0.50?",
					given: ["Cp,0 = −0.60", "M∞ = 0.50"],
					hint: "Cp = Cp,0 / √(1 − M∞²)",
					working: ["√(1 − 0.5²) = √0.75 = 0.866", "Cp = −0.60 / 0.866"],
					answer: "Cp ≈ −0.69  (suction deepens with Mach — see Compressibility)",
				},
				{
					kind: "xref",
					items: [
						{ label: "Compressibility — isentropic relations", moduleId: "compressibility", sectionId: "isentropic" },
						{ label: "Compressibility — the corrections", moduleId: "compressibility", sectionId: "corrections" },
						{ label: "Steady Flight — the ISA that supplies T", moduleId: "steady-flight", sectionId: "standard-atmosphere" },
					],
				},
			],
		},
		{
			id: "numerics-problems",
			title: "Numerical steps",
			summary: "One Euler step, by hand — feel the O(h) error RK4 crushes.",
			blocks: [
				{
					kind: "problem",
					prompt: "[Warm-up] Integrate dy/dx = y with y(0) = 1 using ONE forward-Euler step of size h = 0.1. What is the estimate at x = 0.1, and how does it compare to the exact value?",
					given: ["dy/dx = y", "y(0) = 1", "h = 0.1"],
					hint: "Euler: y₁ = y₀ + h·f(x₀,y₀);  exact is eˣ",
					working: ["y₁ = y₀ + h·y₀ = 1 + 0.1×1 = 1.10", "exact: e^0.1 = 1.105…"],
					answer: "Euler gives 1.10; exact ≈ 1.105 — the small gap is the O(h) error RK4 would shrink to O(h⁴)",
				},
				{
					kind: "xref",
					items: [
						{ label: "Numerical Methods — Euler and its error", moduleId: "numerical-methods", sectionId: "euler" },
						{ label: "Numerical Methods — Runge–Kutta", moduleId: "numerical-methods", sectionId: "rk4" },
					],
				},
			],
		},
		{
			id: "turbine-problems",
			title: "Wind-turbine numbers",
			summary: "The Betz ceiling, and one full blade-element station by hand.",
			blocks: [
				{
					kind: "problem",
					prompt: "[Warm-up] A wind turbine sees 100 kW of power in the wind passing through its disc. What is the absolute most it could extract, per Betz's law?",
					given: ["P_wind = 100 kW", "Betz limit Cp,max = 16/27"],
					hint: "P_max = Cp,max × P_wind, with Cp,max = 16/27 ≈ 0.593",
					working: ["P_max = (16/27) × 100 kW ≈ 0.593 × 100 kW"],
					answer: "P_max ≈ 59 kW — no turbine can beat the Betz limit (see the Wind-Turbine module)",
				},
				{
					kind: "problem",
					prompt:
						"[Design] Work one blade-element station by hand, the way the BEM loop does. Rotor: R = 5 m, tip-speed ratio λ = 6 in a U = 9 m/s wind. At the station r = 4 m with chord c = 0.20 m, take a = 1/3 (Betz-optimal) and a′ = 0. Find Ω, the velocity-triangle components, the inflow angle φ, the relative wind W, the twist θ needed to run the section at α = 5°, and the station Reynolds number.",
					given: [
						"R = 5 m, λ = 6, U = 9 m/s, r = 4 m, c = 0.20 m",
						"a = 1/3, a′ = 0",
						"ν = 1.5 × 10⁻⁵ m²/s",
						"tan φ = U(1−a) / (Ωr);  W = √([U(1−a)]² + (Ωr)²);  θ = φ − α",
					],
					hint: "Ω = λU/R first. The axial component is U(1−a) = 6 m/s.",
					working: [
						"Ω = λU/R = 6 × 9 / 5 = 10.8 rad/s   (≈ 103 rpm)",
						"axial: U(1−a) = 9 × 2/3 = 6.0 m/s;   tangential: Ωr = 10.8 × 4 = 43.2 m/s",
						"tan φ = 6 / 43.2 = 0.1389  →  φ = 7.9°",
						"W = √(6² + 43.2²) = √1902 = 43.6 m/s",
						"θ = φ − α = 7.9° − 5° = 2.9° of twist at this station",
						"Re = W·c/ν = 43.6 × 0.20 / 1.5×10⁻⁵ ≈ 5.8 × 10⁵",
					],
					answer:
						"Ω ≈ 10.8 rad/s; the section sees 6 m/s axially and 43.2 m/s tangentially, so φ ≈ 7.9°, W ≈ 44 m/s, and it needs ≈ 2.9° of local twist to fly at α = 5°. Its polar must be generated at Re ≈ 5.8 × 10⁵ — run `aerotui polar \"NACA 4415\" -r 5.8e5` and you are doing exactly what the BEM inner loop does, once, by hand.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Wind-Turbine — momentum theory & Betz", moduleId: "wind-turbine", sectionId: "momentum-betz" },
						{ label: "Wind-Turbine — the blade element & velocity triangle", moduleId: "wind-turbine", sectionId: "blade-element" },
					],
				},
			],
		},
		{
			id: "structures-problems",
			title: "Structures: from load to safety factor",
			summary: "Limit load, ultimate load, and the von Mises margin — the FEA tab's arithmetic.",
			blocks: [
				{
					kind: "problem",
					prompt:
						"[Engineer] A 600 kg aircraft is designed to n = 3.8. (a) What limit load must the wing carry? (b) With the standard 1.5 ultimate factor, what ultimate load? (c) The FEA solve reports a peak von Mises stress of 210 MPa in 7075-T6 aluminum (yield ≈ 503 MPa) at limit load — what is the factor of safety against yield?",
					given: ["m = 600 kg", "n = 3.8", "ultimate factor 1.5", "σ_vM,max = 210 MPa", "7075-T6 yield ≈ 503 MPa"],
					hint: "Limit = n·m·g; ultimate = 1.5 × limit; FoS = σ_yield / σ_vM.",
					working: [
						"(a) L_limit = 3.8 × 600 × 9.81 = 22.4 kN",
						"(b) L_ult = 1.5 × 22.4 = 33.5 kN",
						"(c) FoS = 503 / 210 = 2.40",
					],
					answer:
						"Limit ≈ 22.4 kN, ultimate ≈ 33.5 kN, FoS ≈ 2.4 against yield — comfortable. This is byte-for-byte the arithmetic AeroTUI's aero-structural wizard runs: integrated load n·W, CalculiX solve, σ_yield/σ_vM verdict.",
				},
				{
					kind: "xref",
					items: [
						{ label: "Manual: FEA / Structures — the pipeline behind these numbers", moduleId: "fea-manual", sectionId: "why-structures" },
						{ label: "Steady Flight — where the load factor n comes from", moduleId: "steady-flight", sectionId: "maneuvering" },
					],
				},
			],
		},
	],
};
