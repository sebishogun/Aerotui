/**
 * Module: Genetic Optimization (applied).
 *
 * How AeroTUI's airfoil optimizer actually works — and the theory behind it. A
 * genetic algorithm searches the design space (thickness/camber knobs) using a
 * fast NeuralFoil/XFOIL evaluation as the fitness function. Covers why
 * gradient-free population search suits airfoil design, the GA loop (selection /
 * crossover / mutation / elitism), AeroTUI's exact operators and presets, and
 * the wind-turbine application (optimise sections, or wrap BEM as the fitness).
 */

import type { Module } from "../types";

export const GENETIC_OPTIMIZATION: Module = {
	id: "genetic-optimization",
	title: "Genetic Optimization",
	subtitle: "Evolve better airfoils — the GA behind AeroTUI's optimizer",
	level: "advanced",
	minutes: 11,
	sections: [
		{
			id: "why-search",
			title: "Why search the design space at all",
			summary: "The evaluator is a black box and the space is big & bumpy — gradient-free search wins.",
			blocks: [
				{ kind: "heading", text: "Design as a search problem", level: 2 },
				{
					kind: "prose",
					text: "Hand-tuning an airfoil — nudge the camber, re-run XFOIL, look at L/D, repeat — is a search. Automate it and you can explore far more designs than any human has patience for. But airfoil design has three properties that rule out the easy methods: the design space is high-dimensional (many shape knobs), each evaluation is an expensive black box (a full viscous solve), and the fitness surface is multimodal and noisy (XFOIL can be discontinuous near stall; two very different shapes can score alike).",
				},
				{
					kind: "list",
					items: [
						"Gradient (adjoint) methods are fast and precise but need derivatives of the solver and slide into the NEAREST local optimum — they can miss a better basin entirely.",
						"Brute-force grid search has no such blind spot but explodes combinatorially (the curse of dimensionality — see the problem below).",
						"Population-based, gradient-free search — genetic algorithms, particle swarm, differential evolution, CMA-ES — needs only a fitness NUMBER per design, tolerates noise and discontinuities, and explores many basins at once.",
					],
				},
				{
					kind: "callout",
					tone: "insight",
					text: "What makes a GA practical for airfoils is a fast evaluator. A genetic run is hundreds of fitness calls; at XFOIL's 50–500 ms each that is minutes, but at NeuralFoil's ~1 ms it is near-instant. AeroTUI's optimizer evaluates with NeuralFoil for exactly this reason — the ML surrogate is what makes evolutionary design interactive.",
				},
				{ kind: "citation", sources: ["goldberg_ga", "wiki_ga", "neuralfoil"] },
			],
		},
		{
			id: "how-ga-works",
			title: "How a genetic algorithm works",
			summary: "Borrow evolution: a population, fitness-biased selection, crossover, mutation, elitism.",
			blocks: [
				{
					kind: "prose",
					text: "A genetic algorithm copies the mechanism of natural selection. Keep a POPULATION of candidate designs. Score each with a FITNESS function. Breed the next generation by selecting fitter parents, combining them (crossover), and randomly perturbing the children (mutation). Carry the very best forward unchanged (elitism) so progress is never lost. Repeat for many generations and the population drifts uphill toward high fitness.",
				},
				{
					kind: "ascii",
					diagramId: "ga",
					caption: "The fitness landscape over one design variable: a deceptive local optimum and the true global peak. Generation 0 is scattered; selection + mutation climb the population to the global best while elitism keeps the leader.",
					art: [
						"  fitness",
						"    │            ____ global best",
						"    │     _     /    \\",
						"    │    / \\   /      \\        ● ● ● converged swarm",
						"    │   /   \\_/        \\___",
						"    │  /  local optimum     \\__",
						"    │ ·  ·   · ·   ·   ·  ·     ·   ← gen-0 scatter",
						"    └──────────────────────────────  design variable",
					].join("\n"),
				},
				{
					kind: "code",
					lang: "text",
					caption: "The generic GA loop (AeroTUI's optimizer is this, with NeuralFoil as fitness()).",
					code: [
						"population ← random designs within the variable bounds",
						"repeat for each generation:",
						"    for each design d in population:",
						"        d.fitness ← evaluate(d)            # objective − constraint penalty",
						"    sort population by fitness (best first)",
						"    next ← the top E elites (copied unchanged)   # elitism",
						"    while next is not full:",
						"        p1 ← select(population)            # tournament: pick best of k random",
						"        p2 ← select(population)",
						"        child ← crossover(p1, p2)          # blend the parents' genes",
						"        child ← mutate(child)              # random nudge, rate μ",
						"        add child to next",
						"    population ← next",
						"return best design ever seen",
					].join("\n"),
				},
				{
					kind: "prose",
					text: "The central tension is EXPLORATION versus EXPLOITATION. Too much mutation (or too small a population) and the search wanders or converges prematurely onto the first decent hill — the local optimum in the diagram. Too little and it never escapes where it started. Selection pressure, mutation rate and population size are the dials that balance the two.",
				},
				{ kind: "citation", sources: ["holland_ga", "goldberg_ga", "wiki_ga"], note: "Holland introduced GAs (1975); Goldberg is the standard text." },
			],
		},
		{
			id: "encoding-fitness",
			title: "Encoding an airfoil & scoring it",
			summary: "AeroTUI's genome (shape knobs) and its objectives + penalty constraints.",
			blocks: [
				{ kind: "heading", text: "The genome", level: 2 },
				{
					kind: "prose",
					text: "A design is encoded as a vector of real-valued GENES — here, geometric modifiers applied to a base airfoil. AeroTUI's design space exposes six, each with bounds the GA samples within:",
				},
				{
					kind: "list",
					items: [
						"thicknessScale (0.7–1.5) — scale the t/c distribution",
						"camberScale (0.5–2.0) — scale the camber line",
						"camberLocation (0.2–0.6 x/c) — move the point of max camber",
						"thicknessLocation (0.2–0.5 x/c) — move the point of max thickness",
						"leRadius (0.5–2.0) — leading-edge bluntness",
						"teThickness (0.0–0.01) — trailing-edge closure",
					],
				},
				{
					kind: "callout",
					tone: "note",
					text: "This is a compact, well-behaved parameterization. Research optimizers go finer-grained — CST/Kulfan weights or B-spline control points give dozens of genes and access to shapes no NACA modifier can reach — at the cost of a much bigger, bumpier search space. Same GA, more dimensions.",
				},
				{ kind: "heading", text: "The fitness function", level: 3 },
				{
					kind: "prose",
					text: "Fitness turns a design into one number to maximize. AeroTUI offers four objectives, each evaluated at a target Reynolds (and Mach), minus a penalty for breaking constraints — the standard 'soft constraint' trick that lets infeasible designs exist but score badly, so the GA is steered back into the feasible region rather than hard-blocked at its edge.",
				},
				{
					kind: "math",
					display: true,
					latex: "\\text{fitness}=\\underbrace{f_\\text{obj}(\\text{design})}_{\\text{L/D, }1/C_d,\\;C_{l,\\max},\\;\\overline{L/D}}-\\underbrace{\\textstyle\\sum_i w_i\\,\\max(0,\\,g_i)}_{\\text{constraint penalties}}",
					unicode: "fitness = f_objective(design)  −  Σ wᵢ · max(0, constraint_violationᵢ)",
					caption: "Objectives: maximize L/D at a target c_l · minimize c_d · maximize c_l,max · maximize mean L/D over an α range.",
				},
				{
					kind: "list",
					items: [
						"Constraints (penalised, not forbidden): min/max thickness t/c, a minimum cruise c_l, a maximum (most-negative) pitching moment c_m.",
						"A failed analysis (no convergence, c_d ≤ 0) returns a large negative fitness, so non-physical designs die out immediately.",
						"Built-in presets bundle a sensible objective+constraints+active-genes set: Cruise Efficiency, Low-Speed Climb, Minimum Drag, Glider Optimization.",
					],
				},
				{ kind: "citation", sources: ["drela_xfoil", "goldberg_ga"] },
			],
		},
		{
			id: "operators-and-pitfalls",
			title: "Operators, tuning & alternatives",
			summary: "AeroTUI's exact operators; premature convergence; GA vs PSO / DE / CMA-ES / gradient.",
			blocks: [
				{ kind: "heading", text: "AeroTUI's operators (exactly)", level: 2 },
				{
					kind: "list",
					items: [
						"Selection: TOURNAMENT of size 3 — pick 3 designs at random, breed the fittest. Cheap, and the pressure is tunable by the tournament size.",
						"Crossover: BLEND (arithmetic) — each child gene is a random weighted average of the two parents' genes, so children land between their parents in design space.",
						"Mutation: rate μ = 0.2 per gene; a mutated gene gets a random nudge of up to ±10% of its range, then is clamped to bounds.",
						"Elitism: the top 2 designs are copied into the next generation unchanged — the best-so-far can never regress.",
						"Defaults: population 20, 15 generations (advanced panel: population 10–100, generations 5–50).",
					],
				},
				{
					kind: "callout",
					tone: "warning",
					text: "PREMATURE CONVERGENCE is the classic GA failure: the population collapses onto one mediocre design (a local optimum) and crossover can no longer produce anything new — every parent is nearly identical. Counters: a larger population, a higher mutation rate, stronger diversity, or simply restarting. If your optimized airfoil looks barely changed and the best-fitness history flatlined early, suspect this.",
				},
				{ kind: "heading", text: "Why a GA here (and the alternatives)", level: 3 },
				{
					kind: "list",
					items: [
						"Particle Swarm (PSO) & Differential Evolution (DE) — other population methods; DE in particular is a strong, simple competitor for continuous airfoil genes.",
						"CMA-ES — adapts a covariance model of the good region; often the most sample-efficient black-box optimizer for smooth, moderate-dimension problems.",
						"Simulated annealing — a single wanderer that cools from exploration to exploitation; simple but slower to exploit parallel evaluations.",
						"Gradient / adjoint — by far the fewest evaluations IF you have solver derivatives and a smooth surface, but local-only. Industrial design often does a global GA pass, then polishes the winner with a gradient method.",
					],
				},
				{
					kind: "quote",
					text: "Any two optimization algorithms are equivalent when their performance is averaged across all possible problems.",
					attribution: "No-Free-Lunch theorem (Wolpert & Macready, 1997)",
					url: "https://en.wikipedia.org/wiki/No_free_lunch_in_search_and_optimization",
				},
				{
					kind: "prose",
					text: "The No-Free-Lunch theorem is the honest caveat: no optimizer is best on everything. A GA is chosen for airfoils because it matches this problem — gradient-free (the solver is a black box), tolerant of noisy/discontinuous fitness, naturally parallel over the population, and global-ish enough to jump basins. That fit, not universal superiority, is the justification.",
				},
				{ kind: "citation", sources: ["wiki_nfl", "wiki_ga", "goldberg_ga"] },
			],
		},
		{
			id: "optimize-in-aerotui",
			title: "Running the optimizer in AeroTUI",
			summary: "Design tab → o → pick a preset → tune → Enter; watch the best-fitness climb.",
			blocks: [
				{
					kind: "prose",
					text: "The optimizer lives in the Design tab. Pick a base airfoil, open the optimization panel, choose a preset, optionally tune the GA, and run — the best design replaces your working airfoil when it finishes.",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Go to the Design tab (key 3) and select a base airfoil to evolve.",
						"Press o to open the Optimization panel.",
						"j / k — choose a preset (Cruise Efficiency · Low-Speed Climb · Minimum Drag · Glider Optimization).",
						"a — toggle Advanced, then h / l to adjust Generations and Population.",
						"Enter — run. The panel shows the generation counter and the best L/D so far; the best-fitness history is the convergence curve.",
					],
				},
				{
					kind: "code",
					lang: "text",
					caption: "Optimization panel keys.",
					code: [
						"o          open the optimizer (from the Design tab)",
						"j / k      select preset  /  move between advanced fields",
						"a          toggle advanced options (generations, population)",
						"h / l      decrease / increase the selected advanced value",
						"Enter      start the run",
					].join("\n"),
				},
				{
					kind: "callout",
					tone: "tip",
					text: "Watch the best-fitness history, not just the final number. A healthy run climbs fast then plateaus — that plateau means the GA has converged and more generations won't help. If it is still rising at the last generation, raise the generation count and rerun.",
				},
				{
					kind: "problem",
					prompt:
						"You have 6 design variables and want to try 10 values of each. (a) How many airfoil evaluations is an exhaustive grid search? (b) AeroTUI's GA defaults to population 20 over 15 generations — roughly how many evaluations is that? (c) What is the ratio, and what does it tell you?",
					given: ["6 variables", "10 samples each (grid)", "population 20, 15 generations (GA)"],
					hint: "Grid = (samples)^(variables). GA ≈ population × generations.",
					working: [
						"(a) grid = 10^6 = 1,000,000 evaluations",
						"(b) GA ≈ 20 × 15 = 300 evaluations",
						"(c) ratio = 1,000,000 / 300 ≈ 3,300×",
					],
					answer:
						"The grid needs ~1,000,000 solves; the GA finds a strong design in ~300 — about 3,300× fewer. And the gap EXPLODES with more variables (the curse of dimensionality): at 12 genes the grid is 10¹², while the GA barely changes. That is why nobody grid-searches airfoils.",
				},
				{ kind: "citation", sources: ["wiki_ga", "neuralfoil"] },
			],
		},
		{
			id: "turbine-application",
			title: "Application: optimising a wind-turbine blade",
			summary: "Evolve each section for L/D, or wrap BEM as the fitness to evolve the whole blade.",
			blocks: [
				{
					kind: "prose",
					text: "Genetic optimization and the wind-turbine module meet here — a complete design project in miniature. Two levels of ambition:",
				},
				{
					kind: "list",
					ordered: true,
					items: [
						"Section-level (do it today in AeroTUI): for each blade station, evolve the airfoil for maximum L/D at that station's Reynolds number using the Cruise/Glider preset. Better sections → less drag stealing torque → higher rotor Cp.",
						"Blade-level (research frontier): make the fitness function a full BEM rotor solve (the loop from the Wind-Turbine module) wrapped around the section polars, with the genome being the chord and twist distributions plus the section choices. Maximise annual energy capture (or Cp at the design tip-speed ratio).",
					],
				},
				{
					kind: "callout",
					tone: "insight",
					text: "Real turbine-blade optimization is multi-objective: maximize power and minimize blade mass and keep peak stress under the limit and bound the root bending moment. The aerodynamic GA here feeds the structural side — size the evolved blade in the FEA tab (VSP → Structures), then carry the shape to CAD. Genetic search, BEM aerodynamics, and CalculiX structures are three tools pointed at one rotor.",
				},
				{
					kind: "links",
					items: [
						{ label: "Genetic algorithm — operators & theory (Wikipedia)", url: "https://en.wikipedia.org/wiki/Genetic_algorithm" },
						{ label: "No free lunch in search and optimization (Wikipedia)", url: "https://en.wikipedia.org/wiki/No_free_lunch_in_search_and_optimization" },
						{ label: "Blade element momentum theory (Wikipedia)", url: "https://en.wikipedia.org/wiki/Blade_element_momentum_theory" },
					],
				},
				{ kind: "citation", sources: ["hansen_wt", "goldberg_ga", "neuralfoil"] },
			],
		},
	],
};
