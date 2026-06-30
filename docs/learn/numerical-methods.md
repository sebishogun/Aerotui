# Numerical Methods

> How a computer actually integrates the equations

_core · 11 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## Why everything becomes an ODE

_Differential equations describe rates; computers can only take small steps._

Almost every model in this app reduces to the same computational shape: you know the RATE of change of some quantity, and you want the quantity itself. dy/dx = f(x, y), given a starting value. The boundary layer marches downstream that way (momentum thickness grows by a known rate); time-accurate solvers step forward in time the same way; even XFOIL's amplification factor ñ is integrated along the surface.

$$
\frac{dy}{dx} = f(x, y), \quad y(x_0) = y_0
$$

> dy/dx = f(x, y),   y(x₀) = y₀   (an initial-value problem)

A computer can't integrate symbolically in general. It does the only thing it can: take the known slope and step forward a little, repeatedly. The whole art is taking those steps accurately without taking a billion of them.

Initial-value problems and numerical integration.

- Hairer, E., Nørsett, S. P. & Wanner, G., *Solving Ordinary Differential Equations I: Nonstiff Problems*, Springer, 1993
- Drela, M. & Darmofal, D., *16.100 Aerodynamics (lecture notes)*, MIT OpenCourseWare (CC BY-NC-SA 4.0), 2005 — <https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/>

## The naive step: Euler's method (and why it's not enough)

_Follow the starting slope across the whole step — cheap, but the error piles up._

The simplest idea: measure the slope where you are, and follow that straight line across the step h. That's the forward Euler method:

$$
y_{n+1} = y_n + h\,f(x_n, y_n)
$$

> y_{n+1} = y_n + h · f(xₙ, yₙ)   (Euler: use the slope at the start)

It works, but the slope changes ACROSS the step, and Euler ignores that — so each step is a little wrong, and the errors accumulate. Its global error is only first-order (O(h)): halve the step, halve the error. To get good answers you'd need tiny steps and huge cost. We can do far better for almost no extra work.

Forward Euler method and its first-order error.

- Hairer, E., Nørsett, S. P. & Wanner, G., *Solving Ordinary Differential Equations I: Nonstiff Problems*, Springer, 1993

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
y_{n+1} = y_n + \tfrac{h}{6}\,(k_1 + 2k_2 + 2k_3 + k_4)
$$

> y_{n+1} = yₙ + (h/6)(k₁ + 2k₂ + 2k₃ + k₄)

> The next value is determined by the present value plus the weighted average of four increments, where each increment is the product of the size of the interval, h, and an estimated slope.
>
> — Wikipedia, “Runge–Kutta methods” (CC BY-SA 4.0)  
> <https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods>

RK4 is fourth-order accurate (global error O(h⁴)): halve the step and the error drops by 16×. That's the magic — a few extra slope evaluations buy you orders of magnitude more accuracy than Euler, which is why RK4 (and its adaptive cousins) are the default ODE integrators across engineering and science.

**Learn more:**

- [Wikipedia — Runge–Kutta methods](https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods)
- [MIT OCW — numerical methods for ODEs](https://ocw.mit.edu/search/?q=numerical+methods+differential+equations) — free courses
- [3Blue1Brown — Differential equations (visual intuition)](https://www.3blue1brown.com/topics/differential-equations)

**See also:**

- [Math Foundations — the calculus these methods discretise](math-foundations.md#calculus-primer)
- [The Boundary Layer — where RK4 marches the BL equations](boundary-layer.md#momentum-integral)

Runge–Kutta methods and RK4's fourth-order accuracy.

- Wikipedia contributors, *Runge–Kutta methods*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Runge%E2%80%93Kutta_methods>
- Hairer, E., Nørsett, S. P. & Wanner, G., *Solving Ordinary Differential Equations I: Nonstiff Problems*, Springer, 1993
