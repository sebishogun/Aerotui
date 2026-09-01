# Genetic Optimization

> Evolve better airfoils — the GA behind AeroTUI's optimizer

_advanced · 11 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="why-search"></a>

## Why search the design space at all

_The evaluator is a black box and the space is big & bumpy — gradient-free search wins._

### Design as a search problem

Hand-tuning an airfoil — nudge the camber, re-run XFOIL, look at L/D, repeat — is a search. Automate it and you can explore far more designs than any human has patience for. But airfoil design has three properties that rule out the easy methods: the design space is high-dimensional (many shape knobs), each evaluation is an expensive black box (a full viscous solve), and the fitness surface is multimodal and noisy (XFOIL can be discontinuous near stall; two very different shapes can score alike).

- Gradient (adjoint) methods are fast and precise but need derivatives of the solver and slide into the NEAREST local optimum — they can miss a better basin entirely.
- Brute-force grid search has no such blind spot but explodes combinatorially (the curse of dimensionality — see the problem below).
- Population-based, gradient-free search — genetic algorithms, particle swarm, differential evolution, CMA-ES — needs only a fitness NUMBER per design, tolerates noise and discontinuities, and explores many basins at once.

> [!IMPORTANT]
> What makes a GA practical for airfoils is a fast evaluator. A genetic run is hundreds of fitness calls; at XFOIL's 50–500 ms each that is minutes, but at NeuralFoil's ~1 ms it is near-instant. AeroTUI's optimizer evaluates with NeuralFoil for exactly this reason — the ML surrogate is what makes evolutionary design interactive.

- Goldberg, D. E., *Genetic Algorithms in Search, Optimization, and Machine Learning*, Addison-Wesley, 1989
- Wikipedia contributors, *Genetic algorithm*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Genetic_algorithm>
- Sharpe, P. & Hansman, R. J., *NeuralFoil: An Airfoil Aerodynamics Analysis Tool Using Physics-Informed Machine Learning*, MIT / GitHub (peterdsharpe/NeuralFoil), 2023 — <https://github.com/peterdsharpe/NeuralFoil>

<a id="how-ga-works"></a>

## How a genetic algorithm works

_Borrow evolution: a population, fitness-biased selection, crossover, mutation, elitism._

A genetic algorithm copies the mechanism of natural selection. Keep a POPULATION of candidate designs. Score each with a FITNESS function. Breed the next generation by selecting fitter parents, combining them (crossover), and randomly perturbing the children (mutation). Carry the very best forward unchanged (elitism) so progress is never lost. Repeat for many generations and the population drifts uphill toward high fitness.

![The fitness landscape over one design variable: a deceptive local optimum and the true global peak. Generation 0 is scattered; selection + mutation climb the population to the global best while elitism keeps the leader.](diagrams/ga.png)

_The fitness landscape over one design variable: a deceptive local optimum and the true global peak. Generation 0 is scattered; selection + mutation climb the population to the global best while elitism keeps the leader._

<details>
<summary>ASCII version</summary>

```text
  fitness
    │            ____ global best
    │     _     /    \
    │    / \   /      \        ● ● ● converged swarm
    │   /   \_/        \___
    │  /  local optimum     \__
    │ ·  ·   · ·   ·   ·  ·     ·   ← gen-0 scatter
    └──────────────────────────────  design variable
```
</details>

```text
population ← random designs within the variable bounds
repeat for each generation:
    for each design d in population:
        d.fitness ← evaluate(d)            # objective − constraint penalty
    sort population by fitness (best first)
    next ← the top E elites (copied unchanged)   # elitism
    while next is not full:
        p1 ← select(population)            # tournament: pick best of k random
        p2 ← select(population)
        child ← crossover(p1, p2)          # blend the parents' genes
        child ← mutate(child)              # random nudge, rate μ
        add child to next
    population ← next
return best design ever seen
```

_The generic GA loop (AeroTUI's optimizer is this, with NeuralFoil as fitness())._

The central tension is EXPLORATION versus EXPLOITATION. Too much mutation (or too small a population) and the search wanders or converges prematurely onto the first decent hill — the local optimum in the diagram. Too little and it never escapes where it started. Selection pressure, mutation rate and population size are the dials that balance the two.

Holland introduced GAs (1975); Goldberg is the standard text.

- Holland, J. H., *Adaptation in Natural and Artificial Systems*, University of Michigan Press, 1975
- Goldberg, D. E., *Genetic Algorithms in Search, Optimization, and Machine Learning*, Addison-Wesley, 1989
- Wikipedia contributors, *Genetic algorithm*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Genetic_algorithm>

<a id="encoding-fitness"></a>

## Encoding an airfoil & scoring it

_AeroTUI's genome (shape knobs) and its objectives + penalty constraints._

### The genome

A design is encoded as a vector of real-valued GENES — here, geometric modifiers applied to a base airfoil. AeroTUI's presets optimize four genes, each with bounds the GA samples within:

- thicknessScale (0.7–1.5) — scale the t/c distribution
- camberScale (0.5–2.0) — scale the camber line
- leRadius (0.5–2.0) — leading-edge bluntness
- teThickness (0.0–0.01) — trailing-edge closure
- (camberLocation / thicknessLocation — reserved: no geometry transform wired yet, so the presets leave them out)

> [!NOTE]
> This is a compact, well-behaved parameterization. Research optimizers go finer-grained — CST/Kulfan weights or B-spline control points give dozens of genes and access to shapes no NACA modifier can reach — at the cost of a much bigger, bumpier search space. Same GA, more dimensions.

#### The fitness function

Fitness turns a design into one number to maximize. AeroTUI offers four objectives, each evaluated at a target Reynolds (and Mach), minus a penalty for breaking constraints — the standard 'soft constraint' trick that lets infeasible designs exist but score badly, so the GA is steered back into the feasible region rather than hard-blocked at its edge.

$$
\text{fitness}=\underbrace{f_\text{obj}(\text{design})}_{\text{L/D, }1/C_d,\;C_{l,\max},\;\overline{L/D}}-\underbrace{\textstyle\sum_i w_i\,\max(0,\,g_i)}_{\text{constraint penalties}}
$$

> fitness = f_objective(design)  −  Σ wᵢ · max(0, constraint_violationᵢ)

_Objectives: maximize L/D at a target c_l · minimize c_d · maximize c_l,max · maximize mean L/D over an α range._

- Constraints (penalised, not forbidden): min/max thickness t/c, a minimum cruise c_l, a maximum (most-negative) pitching moment c_m.
- A failed analysis (no convergence, c_d ≤ 0) returns a large negative fitness, so non-physical designs die out immediately.
- Built-in presets bundle a sensible objective+constraints+active-genes set: Cruise Efficiency, Low-Speed Climb, Minimum Drag, Glider Optimization.

- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989
- Goldberg, D. E., *Genetic Algorithms in Search, Optimization, and Machine Learning*, Addison-Wesley, 1989

<a id="operators-and-pitfalls"></a>

## Operators, tuning & alternatives

_AeroTUI's exact operators; premature convergence; GA vs PSO / DE / CMA-ES / gradient._

### AeroTUI's operators (exactly)

- Selection: TOURNAMENT of size 3 — pick 3 designs at random, breed the fittest. Cheap, and the pressure is tunable by the tournament size.
- Crossover: BLEND (arithmetic) — each child gene is a random weighted average of the two parents' genes, so children land between their parents in design space.
- Mutation: rate μ = 0.2 per gene; a mutated gene gets a random nudge of up to ±10% of its range, then is clamped to bounds.
- Elitism: the top 2 designs are copied into the next generation unchanged — the best-so-far can never regress.
- Defaults: population 20, 15 generations (advanced panel: population 10–100, generations 5–50).

> [!WARNING]
> PREMATURE CONVERGENCE is the classic GA failure: the population collapses onto one mediocre design (a local optimum) and crossover can no longer produce anything new — every parent is nearly identical. Counters: a larger population, a higher mutation rate, stronger diversity, or simply restarting. If your optimized airfoil looks barely changed and the best-fitness history flatlined early, suspect this.

#### Why a GA here (and the alternatives)

- Particle Swarm (PSO) & Differential Evolution (DE) — other population methods; DE in particular is a strong, simple competitor for continuous airfoil genes.
- CMA-ES — adapts a covariance model of the good region; often the most sample-efficient black-box optimizer for smooth, moderate-dimension problems.
- Simulated annealing — a single wanderer that cools from exploration to exploitation; simple but slower to exploit parallel evaluations.
- Gradient / adjoint — by far the fewest evaluations IF you have solver derivatives and a smooth surface, but local-only. Industrial design often does a global GA pass, then polishes the winner with a gradient method.

> Any two optimization algorithms are equivalent when their performance is averaged across all possible problems.
>
> — No-Free-Lunch theorem (Wolpert & Macready, 1997)  
> <https://en.wikipedia.org/wiki/No_free_lunch_in_search_and_optimization>

The No-Free-Lunch theorem is the honest caveat: no optimizer is best on everything. A GA is chosen for airfoils because it matches this problem — gradient-free (the solver is a black box), tolerant of noisy/discontinuous fitness, naturally parallel over the population, and global-ish enough to jump basins. That fit, not universal superiority, is the justification.

- Wikipedia contributors, *No free lunch in search and optimization*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/No_free_lunch_in_search_and_optimization>
- Wikipedia contributors, *Genetic algorithm*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Genetic_algorithm>
- Goldberg, D. E., *Genetic Algorithms in Search, Optimization, and Machine Learning*, Addison-Wesley, 1989

<a id="optimize-in-aerotui"></a>

## Running the optimizer in AeroTUI

_Design tab → o → pick a preset → tune → Enter; watch the best-fitness climb._

The optimizer lives in the Design tab. Pick a base airfoil, open the optimization panel, choose a preset, optionally tune the GA, and run — the best design replaces your working airfoil when it finishes.

1. Go to the Design tab (key 3) and select a base airfoil to evolve.
2. Press o to open the Optimization panel.
3. j / k — choose a preset (Cruise Efficiency · Low-Speed Climb · Minimum Drag · Glider Optimization).
4. a — toggle Advanced, then h / l to adjust Generations and Population.
5. Enter — run. The panel shows the generation counter and the best L/D so far; the best-fitness history is the convergence curve.

```text
o          open the optimizer (from the Design tab)
j / k      select preset  /  move between advanced fields
a          toggle advanced options (generations, population)
h / l      decrease / increase the selected advanced value
Enter      start the run
```

_Optimization panel keys._

> [!TIP]
> Watch the best-fitness history, not just the final number. A healthy run climbs fast then plateaus — that plateau means the GA has converged and more generations won't help. If it is still rising at the last generation, raise the generation count and rerun.

> **✎ Problem.** You have 6 design variables and want to try 10 values of each. (a) How many airfoil evaluations is an exhaustive grid search? (b) AeroTUI's GA defaults to population 20 over 15 generations — roughly how many evaluations is that? (c) What is the ratio, and what does it tell you?
>
> **Given:** 6 variables; 10 samples each (grid); population 20, 15 generations (GA)
>
> **Hint:** Grid = (samples)^(variables). GA ≈ population × generations.

<details>
<summary>Show solution</summary>

(a) grid = 10^6 = 1,000,000 evaluations
(b) GA ≈ 20 × 15 = 300 evaluations
(c) ratio = 1,000,000 / 300 ≈ 3,300×

**Answer:** The grid needs ~1,000,000 solves; the GA finds a strong design in ~300 — about 3,300× fewer. And the gap EXPLODES with more variables (the curse of dimensionality): at 12 genes the grid is 10¹², while the GA barely changes. That is why nobody grid-searches airfoils.
</details>

- Wikipedia contributors, *Genetic algorithm*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Genetic_algorithm>
- Sharpe, P. & Hansman, R. J., *NeuralFoil: An Airfoil Aerodynamics Analysis Tool Using Physics-Informed Machine Learning*, MIT / GitHub (peterdsharpe/NeuralFoil), 2023 — <https://github.com/peterdsharpe/NeuralFoil>

<a id="turbine-application"></a>

## Application: optimizing a wind-turbine blade

_Evolve each section for L/D, or wrap BEM as the fitness to evolve the whole blade._

Genetic optimization and the wind-turbine module meet here — a complete design project in miniature. Two levels of ambition:

1. Section-level (do it today in AeroTUI): for each blade station, evolve the airfoil for maximum L/D at that station's Reynolds number using the Cruise/Glider preset. Better sections → less drag stealing torque → higher rotor Cp.
2. Blade-level (research frontier): make the fitness function a full BEM rotor solve (the loop from the Wind-Turbine module) wrapped around the section polars, with the genome being the chord and twist distributions plus the section choices. Maximise annual energy capture (or Cp at the design tip-speed ratio).

> [!IMPORTANT]
> Real turbine-blade optimization is multi-objective: maximize power and minimize blade mass and keep peak stress under the limit and bound the root bending moment. The aerodynamic GA here feeds the structural side — size the evolved blade in the FEA tab (VSP → Structures), then carry the shape to CAD. Genetic search, BEM aerodynamics, and CalculiX structures are three tools pointed at one rotor.

**Learn more:**

- [Genetic algorithm — operators & theory (Wikipedia)](https://en.wikipedia.org/wiki/Genetic_algorithm)
- [No free lunch in search and optimization (Wikipedia)](https://en.wikipedia.org/wiki/No_free_lunch_in_search_and_optimization)
- [Blade element momentum theory (Wikipedia)](https://en.wikipedia.org/wiki/Blade_element_momentum_theory)

- Hansen, M. O. L., *Aerodynamics of Wind Turbines*, Routledge, 2015 (3rd ed.)
- Goldberg, D. E., *Genetic Algorithms in Search, Optimization, and Machine Learning*, Addison-Wesley, 1989
- Sharpe, P. & Hansman, R. J., *NeuralFoil: An Airfoil Aerodynamics Analysis Tool Using Physics-Informed Machine Learning*, MIT / GitHub (peterdsharpe/NeuralFoil), 2023 — <https://github.com/peterdsharpe/NeuralFoil>
