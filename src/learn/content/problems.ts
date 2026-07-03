/**
 * Module: Worked Problems.
 *
 * Solve-it-yourself problems spanning the theory track. Each shows the prompt +
 * givens (and a hint); press `a` in the reader to reveal the worked solution and
 * answer — the "try first, then check" flow students learn best from.
 */

import type { Module } from "../types";

export const PROBLEMS: Module = {
	id: "problems",
	title: "Worked Problems",
	subtitle: "Try them, then press a to reveal the solution",
	level: "core",
	minutes: 9,
	sections: [
		{
			id: "similarity-lift",
			title: "Reynolds number, circulation & lift",
			summary: "Dynamic similarity and the Kutta–Joukowski theorem in numbers.",
			blocks: [
				{
					kind: "prose",
					text: "These build on 'The Governing Equations' and 'How a Wing Makes Lift'. Reach for Re = Uc/ν and L′ = ρ U Γ. Try each before revealing (press a).",
				},
				{
					kind: "problem",
					prompt: "A model-glider wing has chord c = 0.20 m and flies at U = 20 m/s in air (ν = 1.5 × 10⁻⁵ m²/s). What is its Reynolds number?",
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
					prompt: "An airfoil section develops circulation Γ = 12 m²/s at U = 30 m/s, ρ = 1.225 kg/m³. Find the lift per unit span.",
					given: ["Γ = 12 m²/s", "U = 30 m/s", "ρ = 1.225 kg/m³"],
					hint: "Kutta–Joukowski: L′ = ρ U Γ",
					working: ["L′ = ρ U Γ = (1.225)(30)(12)"],
					answer: "L′ ≈ 441 N per meter of span",
				},
				{
					kind: "problem",
					prompt: "For that same section (L′ = 441 N/m, chord c = 1.0 m), what is the section lift coefficient c_l?",
					given: ["L′ = 441 N/m", "ρ = 1.225, U = 30 m/s", "c = 1.0 m"],
					hint: "c_l = L′ / (½ ρ U² c)",
					working: ["½ ρ U² c = 0.5 × 1.225 × 30² × 1.0 = 551.25", "c_l = 441 / 551.25"],
					answer: "c_l ≈ 0.80",
				},
			],
		},
		{
			id: "drag-compress",
			title: "Induced drag & compressibility",
			summary: "Finite-wing drag and a Prandtl–Glauert correction.",
			blocks: [
				{
					kind: "problem",
					prompt: "A wing flies at C_L = 0.80 with aspect ratio AR = 8 and span efficiency e = 0.90. Estimate the induced drag coefficient.",
					given: ["C_L = 0.80", "AR = 8", "e = 0.90"],
					hint: "C_Di = C_L² / (π e AR)  — a 3-D effect (see the OpenVSP manual)",
					working: ["C_Di = 0.80² / (π × 0.90 × 8)", "    = 0.64 / 22.62"],
					answer: "C_Di ≈ 0.028",
				},
				{
					kind: "problem",
					prompt: "An airfoil has an incompressible suction-peak Cp,0 = −0.60. Using the Prandtl–Glauert rule, what is the peak Cp at M∞ = 0.50?",
					given: ["Cp,0 = −0.60", "M∞ = 0.50"],
					hint: "Cp = Cp,0 / √(1 − M∞²)",
					working: ["√(1 − 0.5²) = √0.75 = 0.866", "Cp = −0.60 / 0.866"],
					answer: "Cp ≈ −0.69  (suction deepens with Mach — see Compressibility)",
				},
			],
		},
		{
			id: "numerics-turbines",
			title: "Numerical steps & the Betz limit",
			summary: "One Euler step, and the most power a wind turbine can extract.",
			blocks: [
				{
					kind: "problem",
					prompt: "Integrate dy/dx = y with y(0) = 1 using one forward-Euler step of size h = 0.1. What is the estimate at x = 0.1, and how does it compare to the exact value?",
					given: ["dy/dx = y", "y(0) = 1", "h = 0.1"],
					hint: "Euler: y₁ = y₀ + h·f(x₀,y₀);  exact is eˣ",
					working: ["y₁ = y₀ + h·y₀ = 1 + 0.1×1 = 1.10", "exact: e^0.1 = 1.105…"],
					answer: "Euler gives 1.10; exact ≈ 1.105 — the small gap is the O(h) error RK4 would shrink to O(h⁴)",
				},
				{
					kind: "problem",
					prompt: "A wind turbine sees 100 kW of power in the wind passing through its disc. What is the absolute most it could extract, per Betz's law?",
					given: ["P_wind = 100 kW", "Betz limit Cp,max = 16/27"],
					hint: "P_max = Cp,max × P_wind, with Cp,max = 16/27 ≈ 0.593",
					working: ["P_max = (16/27) × 100 kW ≈ 0.593 × 100 kW"],
					answer: "P_max ≈ 59 kW — no turbine can beat the Betz limit (see the Wind-Turbine module)",
				},
			],
		},
	],
};
