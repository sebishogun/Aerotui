# Numerical Methods

> How a computer actually solves the equations — with the code

_core · 15 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="why-integrate"></a>

## Why everything becomes an ODE

_Differential equations describe rates; computers can only take small steps._

The theory modules so far ended in equations; from here on the course cares about solving them. This module is the bridge — the numerical toolkit that every later chapter (compressibility's root-find, CFD's iterations, the BEM loop) quietly runs on. There is a recurring shape behind almost every model in this app: you know the RATE of change of some quantity and you want the quantity itself. Written out, dy/dx = f(x, y) with a known starting value — an initial-value problem. The boundary layer marches downstream this way (momentum thickness grows at a known rate); a time-accurate flow solver steps forward in time the same way; XFOIL integrates the amplification factor ñ along the surface to predict transition; the wind-turbine BEM sums torque element by element. Learn to march an ODE well and you have the backbone of all of them.

$$
\frac{dy}{dx} = f(x, y), \quad y(x_0) = y_0
$$

> dy/dx = f(x, y),   y(x₀) = y₀   (an initial-value problem)

A computer cannot integrate symbolically in general — there is no closed-form antiderivative for most f. So it does the only thing it can: read the slope where it currently is, step forward a little, and repeat. Everything below is about taking those steps ACCURATELY (small error per step) and STABLY (errors that shrink rather than blow up), without taking a billion of them. Those two words — accuracy and stability — are the whole subject.

> [!IMPORTANT]
> Why a whole module on this? Because 'the physics' and 'the answer' are separated by the numerics, and the numerics have their own failure modes — a diverging iteration, a mesh too coarse, a step too big. When XFOIL says 'not converged' or the FEA solver crashes, you are looking at a numerical-methods problem, not a physics one. Knowing the methods tells you which knob to turn.

Initial-value problems and numerical integration.

- Hairer, E., Nørsett, S. P. & Wanner, G., *Solving Ordinary Differential Equations I: Nonstiff Problems*, Springer, 1993
- Drela, M. & Darmofal, D., *16.100 Aerodynamics (lecture notes)*, MIT OpenCourseWare (CC BY-NC-SA 4.0), 2005 — <https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/>

<a id="euler"></a>

## The naive step: Euler's method (and why it's not enough)

_Follow the starting slope across the whole step — cheap, first-order, and fragile._

The simplest idea possible: measure the slope where you are and follow that straight line across a step of size h. That is the forward (explicit) Euler method:

$$
y_{n+1} = y_n + h\,f(x_n, y_n)
$$

> y_{n+1} = yₙ + h · f(xₙ, yₙ)   (Euler: use the slope at the START of the step)

It works, but the slope changes across the step and Euler ignores that, so every step lands a little off and the errors accumulate. Its global error is first-order, O(h): halve the step, only halve the error — to gain a decimal digit you pay 10× the cost. Worse, Euler can be UNSTABLE: on a decaying problem y′ = −λy, the step blows up unless h < 2/λ. For 'stiff' problems (very fast and very slow scales together — common in chemistry and turbulence) that stability limit forces absurdly tiny steps.

- Accuracy — how fast the error falls as h shrinks (the ORDER: Euler O(h), RK4 O(h⁴)).
- Stability — whether errors decay or grow as you march; sets the biggest h you may use.
- Cost — evaluations of f per step (Euler: 1; RK4: 4). The right method minimises total cost for a target accuracy.
- Explicit vs implicit — implicit methods solve for y_{n+1} on both sides (a root-find each step) but stay stable at large h; the standard cure for stiffness.

> [!WARNING]
> Instability doesn't look like inaccuracy — it looks like the numbers exploding to ±∞ or NaN in a few steps. If a marching scheme diverges, first suspect the step size against the stability limit, not the physics.

Forward Euler, order of accuracy, and numerical stability.

- Hairer, E., Nørsett, S. P. & Wanner, G., *Solving Ordinary Differential Equations I: Nonstiff Problems*, Springer, 1993

<a id="rk4"></a>

## Runge–Kutta: sample the slope, then average

_Four slope evaluations, weight-averaged into one accurate step (RK4)._

The breakthrough (Runge 1895, Kutta 1901): don't trust a single slope — take trial steps WITHIN the interval, measure the slope at each, and combine them. The classic fourth-order method (RK4) uses four evaluations: k₁ at the start, k₂ and k₃ at the midpoint (each refining the last), and k₄ at the end.

![RK4: slopes k1 (start), k2 & k3 (midpoint), k4 (end). The next value uses their weighted average — 2× weight on the midpoint slopes.](diagrams/rk4.png)

_RK4: slopes k1 (start), k2 & k3 (midpoint), k4 (end). The next value uses their weighted average — 2× weight on the midpoint slopes._

<details>
<summary>ASCII version</summary>

```text
  y(x)                                       _-‾ k4 (end)
                              k2,k3 _--‾‾  _-‾
                    _-‾‾‾    ✕──────  _--‾‾   ← the STEP is the
          k1  _--‾‾                            weighted average
        ●─‾                                    of k1..k4
    ────┼────────────────────────────────┼────
        xn            (+h)                xn+h
```
</details>

$$
\begin{aligned}k_1&=f(x_n,y_n)\\ k_2&=f(x_n+\tfrac{h}{2},\,y_n+\tfrac{h}{2}k_1)\\ k_3&=f(x_n+\tfrac{h}{2},\,y_n+\tfrac{h}{2}k_2)\\ k_4&=f(x_n+h,\,y_n+hk_3)\end{aligned}
$$

> k₁=f(xₙ,yₙ);  k₂=f(xₙ+h/2, yₙ+½h·k₁);  k₃=f(xₙ+h/2, yₙ+½h·k₂);  k₄=f(xₙ+h, yₙ+h·k₃)

$$
y_{n+1} = y_n + \tfrac{h}{6}\,(k_1 + 2k_2 + 2k_3 + k_4)
$$

> y_{n+1} = yₙ + (h/6)(k₁ + 2k₂ + 2k₃ + k₄)

```python
def rk4_step(f, x, y, h):
    k1 = f(x,         y)
    k2 = f(x + h/2,   y + h/2 * k1)
    k3 = f(x + h/2,   y + h/2 * k2)
    k4 = f(x + h,     y + h   * k3)
    return y + (h/6) * (k1 + 2*k2 + 2*k3 + k4)

def integrate(f, x0, y0, x_end, n):
    h, x, y = (x_end - x0)/n, x0, y0
    for _ in range(n):
        y = rk4_step(f, x, y, h); x += h
    return y
```

_RK4 in a dozen lines — the same integrator that marches a boundary layer or the ñ envelope._

RK4 is fourth-order (global error O(h⁴)): halve the step and the error drops 16×. A few extra slope evaluations buy orders of magnitude more accuracy than Euler — which is why RK4 and its ADAPTIVE cousins (RK45 / Dormand–Prince, which take two embedded estimates, compare them, and shrink h automatically where the solution is changing fast) are the default ODE integrators across engineering and science.

> **✎ Problem.** You integrate an ODE to x = 1 with RK4 using 10 steps and get an error of 8×10⁻⁵. Roughly what error do you expect with 20 steps, and with 40?
>
> **Given:** RK4 global error ~ O(h⁴); 10 steps → error 8×10⁻⁵
>
> **Hint:** Doubling the step count halves h; error scales as h⁴, i.e. ÷16 per doubling.

<details>
<summary>Show solution</summary>

20 steps: 8×10⁻⁵ / 16 = 5×10⁻⁶
40 steps: 5×10⁻⁶ / 16 ≈ 3×10⁻⁷

**Answer:** ~5×10⁻⁶ at 20 steps and ~3×10⁻⁷ at 40 — each doubling of effort cuts the error 16-fold. That steep payoff is why nobody uses Euler for real work when RK4 costs only 4× the evaluations.
</details>

**Learn more:**

- [Wikipedia — Runge–Kutta methods](https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods)
- [3Blue1Brown — Differential equations (visual intuition)](https://www.3blue1brown.com/topics/differential-equations)

**See also:**

- [Math Foundations — the calculus these methods discretise](math-foundations.md#calculus-primer)
- [The Boundary Layer — where RK4 marches the BL equations](boundary-layer.md#momentum-integral)

Runge–Kutta methods and RK4's fourth-order accuracy.

- Wikipedia contributors, *Runge–Kutta methods*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods>
- Hairer, E., Nørsett, S. P. & Wanner, G., *Solving Ordinary Differential Equations I: Nonstiff Problems*, Springer, 1993

<a id="root-finding"></a>

## Root-finding: solving f(x) = 0

_Newton and the secant method — how AeroTUI finds Mcrit and hits a target CL._

A huge fraction of engineering computation is really 'find the x that makes this quantity zero'. What freestream Mach makes the suction peak exactly sonic? (Mcrit — the equation you set up in the Compressibility module.) What angle of attack gives exactly CL = 0.5? What induction factor closes the momentum balance? Each is a root of some f(x) = 0, and there is a small, powerful toolkit for them.

NEWTON'S METHOD is the fastest when you can differentiate f: stand at a guess, follow the tangent line down to where it crosses zero, and use that as the next guess. It DOUBLES the number of correct digits each step (quadratic convergence) when it works.

$$
x_{n+1} = x_n - \frac{f(x_n)}{f'(x_n)}
$$

> x_{n+1} = xₙ − f(xₙ) / f′(xₙ)     (Newton: step to the tangent's zero-crossing)

When f′ is unavailable or expensive, the SECANT method replaces the exact tangent with the line through your last two points (a finite-difference slope) — almost as fast, no derivative needed. And when you need a GUARANTEE, bisection brackets a sign change [a,b] with f(a)·f(b) < 0 and halves it forever: slow (one bit per step) but it cannot fail. Robust solvers (Brent's method) combine bracketing safety with secant speed.

```python
def newton(f, x0, fprime=None, tol=1e-8, itmax=50):
    x, xprev, fprev = x0, x0 + 1e-3, None
    for _ in range(itmax):
        fx = f(x)
        if abs(fx) < tol:
            return x                      # converged
        if fprime:                        # Newton: exact slope
            slope = fprime(x)
        else:                             # secant: finite-diff slope
            slope = (fx - fprev) / (x - xprev) if fprev is not None else 1.0
        xprev, fprev = x, fx
        x = x - fx / slope
    raise RuntimeError('root-find did not converge')
```

_Newton with a secant fallback — the shape of the loop that solves the Mcrit equation and CL-targeting._

> [!TIP]
> Where it runs in AeroTUI: :crit intersects the deepening suction peak with the sonic Cp*(M) curve — one nonlinear root-find for Mcrit. CL-targeting (XFOIL's alpha-for-CL) is a root-find on CL(α) − CL_target = 0. XFOIL's whole viscous solve is a multi-dimensional Newton iteration on the panel unknowns.

> [!WARNING]
> Newton is fast but not safe: a bad initial guess, or an f′ near zero, can throw it to infinity or oscillate. That is why production solvers bracket the root, limit the step, or fall back to bisection — the same defensive habits that keep XFOIL and the FEA solver from diverging.

**See also:**

- [Compressibility — the Mcrit equation this root-find solves](compressibility.md#critical-mach)
- [Math Foundations — the derivative Newton's method rides on](math-foundations.md#calculus-primer)

Newton, secant and bracketing root-finders.

- Hairer, E., Nørsett, S. P. & Wanner, G., *Solving Ordinary Differential Equations I: Nonstiff Problems*, Springer, 1993
- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989

<a id="fixed-point"></a>

## Fixed-point iteration & under-relaxation

_Repeat x ← g(x) until it stops changing — the BEM loop and XFOIL's coupling, made stable by relaxation._

Sometimes a problem is naturally circular: quantity A sets B, and B sets A. You solve it by GUESSING, computing, and feeding the result back in — fixed-point iteration, x ← g(x), repeated until x stops moving. The wind-turbine BEM loop is exactly this (the induction factors set the inflow, which sets the loads, which set the induction factors), and so is XFOIL's viscous–inviscid coupling (the boundary layer thickens the effective body, which changes the outer flow, which changes the boundary layer).

$$
x_{k+1} = g(x_k)\ \text{converges if } |g'(x^*)| < 1;\qquad x_{k+1} = (1-\omega)x_k + \omega\,g(x_k)
$$

> x_{k+1} = g(xₖ)  converges when |g′| < 1  ·  under-relax:  x_{k+1} = (1−ω)xₖ + ω·g(xₖ)

_A raw fixed point only converges if g doesn't amplify errors (|g′|<1). Under-relaxation (0<ω<1) blends old and new, shrinking the effective |g′| to force convergence._

The practical trick is UNDER-RELAXATION: instead of jumping all the way to the new estimate, move only a fraction ω of the way. It slows each step but tames oscillations that would otherwise diverge — the numerical equivalent of easing into a change instead of slamming it. You saw it in the BEM code (a = 0.5·a + 0.5·a_new); OpenFOAM's steady solver applies exactly the same idea to pressure and velocity every iteration.

```python
def fixed_point(g, x0, omega=0.5, tol=1e-6, itmax=500):
    x = x0
    for k in range(itmax):
        x_new = g(x)
        if abs(x_new - x) < tol:
            return x, k
        x = (1 - omega) * x + omega * x_new   # under-relax for stability
    raise RuntimeError('fixed-point did not converge — lower omega')
```

_The relaxed fixed-point pattern — the skeleton of the BEM inner loop and any coupled solve._

> [!IMPORTANT]
> This is why solvers expose a 'relaxation' or 'acceleration' knob (AeroTUI's :set vacc for XFOIL's VPAR Newton acceleration is the same idea): if a run oscillates or diverges, lower it — trade iterations for robustness. Too high and it blows up; too low and it crawls. Convergence is a tuning problem, not just a physics one.

**See also:**

- [Wind-Turbine — the BEM loop that is a relaxed fixed point](wind-turbine.md#bem-loop)
- [The Boundary Layer — XFOIL's viscous–inviscid coupling](boundary-layer.md#momentum-integral)

Fixed-point iteration, convergence condition and under-relaxation.

- Hairer, E., Nørsett, S. P. & Wanner, G., *Solving Ordinary Differential Equations I: Nonstiff Problems*, Springer, 1993
- Hansen, M. O. L., *Aerodynamics of Wind Turbines*, Routledge, 2015 (3rd ed.)
- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989

<a id="linear-systems"></a>

## Dense linear systems — the heart of the panel method

_A·x = b for the vortex strengths: XFOIL and VLM both come down to solving a matrix._

Panel methods (XFOIL in 2-D, VSPAERO's vortex-lattice in 3-D) reduce the whole flow to a set of unknown singularity strengths — one per panel — chosen so the surface is a streamline (no flow through it) and the Kutta condition holds. Writing that 'no through-flow' condition at every panel gives one linear equation per unknown: a dense system A·x = b, where A is the influence matrix (how strongly panel j's vortex is felt at panel i), x the unknown strengths, b the freestream boundary condition.

$$
A\,\mathbf{x} = \mathbf{b}, \qquad A \in \mathbb{R}^{N\times N}\ (\text{influence coefficients})
$$

> A · x = b     (N panels → N×N influence matrix; solve for the N vortex strengths x)

You solve it by GAUSSIAN ELIMINATION / LU factorisation: factor A = L·U once (into lower- and upper-triangular pieces), then solve by cheap forward/back substitution. Cost is O(N³) to factor, O(N²) to solve — which is exactly why panel count matters: AeroTUI's :set preset quick/default/high_fidelity is literally choosing N, trading accuracy against that cubic cost. This is the same linear-algebra machinery from the Matrices section of Math Foundations, now doing real work.

> [!NOTE]
> CONDITIONING matters here. If two panels nearly coincide (a kinked or near-zero-thickness trailing edge), rows of A become almost parallel, the matrix is ill-conditioned, and the solution amplifies round-off — the numerical face of the 'thin trailing edge crashes the mesher' warnings elsewhere in the app. Good paneling keeps A well-conditioned.

For the huge SPARSE systems of CFD and FEA (millions of cells, but each touching only its neighbours) direct LU is too expensive; those use ITERATIVE solvers (conjugate gradient, GMRES, multigrid) that only ever multiply by A. CalculiX's SPOOLES solver (the FEA tab) is a sparse direct solver — and when the structure is under-constrained the matrix is singular and it crashes, which is the 'add more ribs/spars' failure you can trigger there.

**See also:**

- [Math Foundations — matrices, columns-as-basis and solving A·x=b](math-foundations.md#matrices)
- [How a Wing Makes Lift — the panels these strengths live on](how-wings-lift.md#the-myth)

Panel-method linear systems, LU factorisation and conditioning.

- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989
- Wikipedia contributors, *Matrix (mathematics)*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Matrix_(mathematics)>
- Wikipedia contributors, *Vortex lattice method*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Vortex_lattice_method>

<a id="interpolation-quadrature"></a>

## Interpolation & quadrature — reading tables and adding up pressure

_Spline lookup between polar points, and integrating Cp around the surface into lift & drag._

Two more everyday tools finish the kit. INTERPOLATION reconstructs a smooth function from samples: the BEM loop calls polar(α, Re) for Cl and Cd at angles that fall between the computed polar points, so it interpolates the table (linear between neighbours, or a cubic SPLINE for smoothness and continuous slopes). The same splines redistribute airfoil coordinates when you repanel a shape.

QUADRATURE is numerical integration of data you already have. To turn a computed pressure distribution into a force you integrate Cp around the surface (and skin friction along it); to get circulation you integrate velocity around a loop. With discrete points the workhorses are the trapezoidal rule (join points by straight lines) and Simpson's rule (fit parabolas through triples — one order more accurate for smooth data).

$$
\int_a^b y\,dx \approx \sum_i \tfrac{h}{2}(y_i + y_{i+1})\ \text{(trapezoid)}, \qquad C_N=-\oint C_p\,d(x/c)
$$

> ∫ y dx ≈ Σ ½h(yᵢ + yᵢ₊₁)  (trapezoid)   ·   normal-force coeff  C_N = −∮ Cp d(x/c)

_Integrating the pressure coefficient around the airfoil gives the normal/axial force coefficients, which rotate into CL and CD._

```python
def integrate_cp(x, cp):            # x/c and Cp around the surface, ordered
    cn = 0.0
    for i in range(len(x) - 1):
        dx = x[i+1] - x[i]
        cn += -0.5 * (cp[i] + cp[i+1]) * dx    # trapezoid rule
    return cn                        # ∮ Cp d(x/c) → normal-force coefficient
```

_Trapezoidal integration of a Cp distribution into a normal-force coefficient._

> [!IMPORTANT]
> So the CL your analysis reports is a quadrature of the Cp you can plot with c, and the L/D the wind-turbine and optimization modules chase is built from these integrals. Every headline number in AeroTUI is a numerical method away from the raw field — which is why understanding the methods lets you judge (and trust) the results.

**See also:**

- [Wind-Turbine — the polar(α,Re) lookup the BEM loop interpolates](wind-turbine.md#bem-loop)
- [Steady Flight — the CL/CD these integrals produce](steady-flight.md#lift-drag-equations)
- [Next module: Compressibility — a root-find becomes the critical Mach](compressibility.md#mach)

Interpolation, splines and Newton–Cotes quadrature.

- Hairer, E., Nørsett, S. P. & Wanner, G., *Solving Ordinary Differential Equations I: Nonstiff Problems*, Springer, 1993
- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
