# Manual — NeuralFoil

> Airfoil aerodynamics by trained neural net — ~1 ms per point

_intro · 6 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="what"></a>

## What NeuralFoil is

_A physics-informed neural net trained on millions of XFOIL solutions._

NeuralFoil (Peter Sharpe, MIT) is a small neural network trained on tens of millions of XFOIL runs. Give it an airfoil shape and flow conditions and it predicts the section coefficients c_l, c_d, c_m (labelled CL/CD/CM in its output, like XFOIL) in about a millisecond — typically within a count or two of XFOIL itself. It's written in Python and runs on the same mathematics libraries as modern ML (NumPy/JAX), so it's both fast and differentiable.

- Where it shines: instant feedback, sweeping thousands of shapes, and optimization — because it's smooth and differentiable, gradient-based and evolutionary optimizers love it.
- Where XFOIL is better: the exact viscous detail (separation bubbles, off-design transition) and conditions far outside the training set.
- Honesty: it's an APPROXIMATION of XFOIL, which is itself an approximation. See the approximation ladder in 'The Governing Equations'.

NeuralFoil: physics-informed ML surrogate trained on XFOIL.

- Sharpe, P. & Hansman, R. J., *NeuralFoil: An Airfoil Aerodynamics Analysis Tool Using Physics-Informed Machine Learning*, MIT / GitHub (peterdsharpe/NeuralFoil), 2023 — <https://github.com/peterdsharpe/NeuralFoil>
- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989

<a id="use"></a>

## Using NeuralFoil from AeroTUI

_Press n, or -e neuralfoil — the Python bridge auto-starts on first use._

NeuralFoil is a Python package; AeroTUI talks to it over a small bridge. Install it once and the bridge auto-starts on your first analysis — then it's the fastest engine in the app.

```bash
pip install neuralfoil          # once (python3 -m pip on macOS/Linux/WSL)
aerotui neuralfoil install      # or let AeroTUI manage a venv for you
# the bridge auto-starts on first analysis — nothing to run manually
# then in AeroTUI: press  n  to select the NeuralFoil engine
# CLI:
aerotui analyze "NACA 2412" -a 5 -r 1e6 -e neuralfoil
aerotui polar   "NACA 2412" -e neuralfoil -r 1e6
```

_Install + use. Without the bridge, AeroTUI falls back to a pure-TS analytical estimate (labelled 'analytical')._

> [!WARNING]
> Windows: install Python first (winget install Python.Python.3.12), then pip install neuralfoil. If the bridge can't find Python, AeroTUI degrades gracefully to the analytical engine and says so — it never silently pretends to be the ML model.

> [!TIP]
> Feel the speed/fidelity trade: analyze the same airfoil with n (NeuralFoil, ~1 ms) and x (XFOIL, ~100 ms) and compare. They should nearly agree — where they don't is exactly the viscous detail the net smooths over.

> [!WARNING]
> When to distrust the surrogate. NeuralFoil is a fit to XFOIL, so it inherits XFOIL's envelope (2-D, attached-ish, low Mach) and adds one of its own: shapes or conditions far from its training distribution are extrapolation. It knows this about itself — the model reports an analysis_confidence measure alongside the coefficients, and a low value flags a sensitive or out-of-distribution query. Treat low-confidence results as prompts to cross-check with XFOIL (x), and apply the full verify/validate/record loop from the XFOIL manual → Professional habits.

**Learn more:**

- [NeuralFoil (GitHub, Peter Sharpe)](https://github.com/peterdsharpe/NeuralFoil) — docs, accuracy, the paper
- [AeroSandbox (the toolbox it ships with)](https://github.com/peterdsharpe/AeroSandbox)

NeuralFoil usage and the AeroSandbox toolbox.

- Sharpe, P. & Hansman, R. J., *NeuralFoil: An Airfoil Aerodynamics Analysis Tool Using Physics-Informed Machine Learning*, MIT / GitHub (peterdsharpe/NeuralFoil), 2023 — <https://github.com/peterdsharpe/NeuralFoil>

<a id="how-it-works"></a>

## How the surrogate works — and why optimizers love it

_Shape + conditions in, coefficients + transition + confidence out; smooth and differentiable by construction._

Under the hood NeuralFoil is a modest feed-forward network: the airfoil shape is reduced to a compact parametric description (the same CST/Kulfan idea from the airfoil-geometry section), concatenated with the flow conditions (α, Re, and the transition criterion Ncrit), and mapped to the outputs in one pass — no iteration, no convergence, which is where the thousand-fold speedup over XFOIL's coupled solve comes from.

- Outputs beyond c_l/c_d/c_m: the transition locations on each surface (Top_Xtr, Bot_Xtr) and the analysis_confidence uncertainty measure from the trust callout above.
- Smoothness: a neural net is a smooth function, so tiny shape changes produce tiny coefficient changes — no XFOIL-style convergence cliffs near stall. This is why the genetic optimizer evaluates with it.
- Differentiability: gradients of the outputs with respect to every input are available (the net is just composed arithmetic), which is what gradient-based optimizers in AeroSandbox exploit — a capability XFOIL fundamentally cannot offer.

> [!IMPORTANT]
> Read the trade honestly: NeuralFoil is not a faster physics solver, it is a very good interpolator of a million solved physics problems. Inside the cloud of its training data it is accurate and beautifully behaved; the professional pattern is sweep-with-the-surrogate, confirm-with-the-solver — thousands of NeuralFoil evaluations to find the interesting designs, a handful of XFOIL runs to certify them.

**See also:**

- [How a Wing Makes Lift — the CST parameterization it consumes](how-wings-lift.md#airfoil-geometry)
- [Genetic Optimization — the optimizer that lives on this speed](genetic-optimization.md#why-search)
- [Manual: XFOIL — the professional verification loop](xfoil-manual.md#professional-habits)

Surrogate architecture, outputs and differentiability.

- Sharpe, P. & Hansman, R. J., *NeuralFoil: An Airfoil Aerodynamics Analysis Tool Using Physics-Informed Machine Learning*, MIT / GitHub (peterdsharpe/NeuralFoil), 2023 — <https://github.com/peterdsharpe/NeuralFoil>
- Kulfan, B. M., *Universal Parametric Geometry Representation Method*, Journal of Aircraft 45(1), 2008

<a id="default-engine"></a>

## Which engine answers by default

_auto = NeuralFoil; the ML bridge when installed, the analytical estimate otherwise — and how to tell which one you got._

Unless you ask for a specific engine, AeroTUI's engine setting is AUTO, and auto means NeuralFoil: every analysis and polar routes to this engine by default. What answers inside that engine depends on your install. With the Python bridge installed — it auto-starts on first analysis; `aerotui neuralfoil install` sets up the managed venv — you get the real trained network, the millisecond ML fidelity this manual describes. Without it, AeroTUI degrades transparently to a pure-TypeScript ANALYTICAL estimate (thin-airfoil theory with empirical corrections) so analysis always returns a number instead of an error. XFOIL is never chosen silently — it runs only when you request it (the x key, `-e xfoil`) or when the task requires it (inverse design is XFOIL-only).

- Every result carries an honest source tag: "neuralfoil" (the real ML), "analytical" (the fallback estimate), "xfoil" or "openfoam". The Results panel and `--json` output show it — read it before trusting a number.
- Switching engines: n selects NeuralFoil, x selects XFOIL (Analysis tab); the CLI takes `-e auto|neuralfoil|xfoil|analytical`.
- The bridge is probed once per session; if it fails to start, the session stays on the analytical path until restarted.
- Rule of thumb: sweep with the default, certify with XFOIL — and if the source says "analytical", treat the numbers as first-order estimates, not ML fidelity.

**See also:**

- [This manual — how the surrogate works](neuralfoil-manual.md#how-it-works)
- [Manual: XFOIL — when the panel method should answer instead](xfoil-manual.md#what)

Engine routing verified against src/core/polar.ts selectEngine.

- Sharpe, P. & Hansman, R. J., *NeuralFoil: An Airfoil Aerodynamics Analysis Tool Using Physics-Informed Machine Learning*, MIT / GitHub (peterdsharpe/NeuralFoil), 2023 — <https://github.com/peterdsharpe/NeuralFoil>
