/**
 * Module: Numerical Methods — integrating the equations.
 *
 * Once the physics is written as differential equations, you still have to SOLVE
 * them on a computer. This module is the smallest honest introduction to that:
 * why we march ODEs, why the naive (Euler) step is too crude, and how Runge–Kutta
 * buys high accuracy by sampling slopes — the workhorse behind boundary-layer
 * marching and time integration.
 */

import type { Module } from "../types";

export const NUMERICAL_METHODS: Module = {
	id: "numerical-methods",
	title: "Numerical Methods",
	subtitle: "How a computer actually integrates the equations",
	level: "core",
	minutes: 11,
	sections: [
		{
			id: "why-integrate",
			title: "Why everything becomes an ODE",
			summary: "Differential equations describe rates; computers can only take small steps.",
			blocks: [
				{
					kind: "prose",
					text: "Almost every model in this app reduces to the same computational shape: you know the RATE of change of some quantity, and you want the quantity itself. dy/dx = f(x, y), given a starting value. The boundary layer marches downstream that way (momentum thickness grows by a known rate); time-accurate solvers step forward in time the same way; even XFOIL's amplification factor ñ is integrated along the surface.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\frac{dy}{dx} = f(x, y), \\quad y(x_0) = y_0",
					unicode: "dy/dx = f(x, y),   y(x₀) = y₀   (an initial-value problem)",
				},
				{
					kind: "prose",
					text: "A computer can't integrate symbolically in general. It does the only thing it can: take the known slope and step forward a little, repeatedly. The whole art is taking those steps accurately without taking a billion of them.",
				},
				{ kind: "citation", sources: ["hairer_ode", "mit_16100"], note: "Initial-value problems and numerical integration." },
			],
		},
		{
			id: "euler",
			title: "The naive step: Euler's method (and why it's not enough)",
			summary: "Follow the starting slope across the whole step — cheap, but the error piles up.",
			blocks: [
				{
					kind: "prose",
					text: "The simplest idea: measure the slope where you are, and follow that straight line across the step h. That's the forward Euler method:",
				},
				{
					kind: "math",
					display: true,
					latex: "y_{n+1} = y_n + h\\,f(x_n, y_n)",
					unicode: "y_{n+1} = y_n + h · f(xₙ, yₙ)   (Euler: use the slope at the start)",
				},
				{
					kind: "prose",
					text: "It works, but the slope changes ACROSS the step, and Euler ignores that — so each step is a little wrong, and the errors accumulate. Its global error is only first-order (O(h)): halve the step, halve the error. To get good answers you'd need tiny steps and huge cost. We can do far better for almost no extra work.",
				},
				{ kind: "citation", sources: ["hairer_ode"], note: "Forward Euler method and its first-order error." },
			],
		},
		{
			id: "rk4",
			title: "Runge–Kutta: sample the slope, then average",
			summary: "Four slope evaluations, weight-averaged into one accurate step (RK4).",
			blocks: [
				{
					kind: "prose",
					text: "The breakthrough (Runge 1895, Kutta 1901): don't trust a single slope — take trial steps WITHIN the interval, measure the slope at each, and combine them. The classic fourth-order method (RK4) uses four evaluations: k₁ at the start, k₂ and k₃ at the midpoint (each refining the last), and k₄ at the end.",
				},
				{
					kind: "ascii",
					diagramId: "rk4",
					art: [
						"  y(x)                                       _-‾ k4 (end)",
						"                              k2,k3 _--‾‾  _-‾",
						"                    _-‾‾‾    ✕──────  _--‾‾   ← the STEP is the",
						"          k1  _--‾‾                            weighted average",
						"        ●─‾                                    of k1..k4",
						"    ────┼────────────────────────────────┼────",
						"        xn            (+h)                xn+h",
					].join("\n"),
					caption: "RK4: slopes k1 (start), k2 & k3 (midpoint), k4 (end). The next value uses their weighted average — 2× weight on the midpoint slopes.",
				},
				{
					kind: "math",
					display: true,
					latex: "y_{n+1} = y_n + \\tfrac{h}{6}\\,(k_1 + 2k_2 + 2k_3 + k_4)",
					unicode: "y_{n+1} = yₙ + (h/6)(k₁ + 2k₂ + 2k₃ + k₄)",
				},
				{
					kind: "quote",
					text: "The next value is determined by the present value plus the weighted average of four increments, where each increment is the product of the size of the interval, h, and an estimated slope.",
					attribution: "Wikipedia, “Runge–Kutta methods” (CC BY-SA 4.0)",
					url: "https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods",
				},
				{
					kind: "prose",
					text: "RK4 is fourth-order accurate (global error O(h⁴)): halve the step and the error drops by 16×. That's the magic — a few extra slope evaluations buy you orders of magnitude more accuracy than Euler, which is why RK4 (and its adaptive cousins) are the default ODE integrators across engineering and science.",
				},
				{
					kind: "links",
					items: [
						{ label: "Wikipedia — Runge–Kutta methods", url: "https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods" },
						{ label: "MIT OCW — numerical methods for ODEs", url: "https://ocw.mit.edu/search/?q=numerical+methods+differential+equations", note: "free courses" },
						{ label: "3Blue1Brown — Differential equations (visual intuition)", url: "https://www.3blue1brown.com/topics/differential-equations" },
					],
				},
				{
					kind: "xref",
					items: [
						{ label: "Math Foundations — the calculus these methods discretise", moduleId: "math-foundations", sectionId: "calculus-primer" },
						{ label: "The Boundary Layer — where RK4 marches the BL equations", moduleId: "boundary-layer", sectionId: "momentum-integral" },
					],
				},
				{ kind: "citation", sources: ["wiki_rk", "hairer_ode"], note: "Runge–Kutta methods and RK4's fourth-order accuracy." },
			],
		},
	],
};
