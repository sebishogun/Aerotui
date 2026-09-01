# Circulation & Vorticity

> What Γ really is, Kutta–Joukowski, the starting vortex & Kelvin's theorem

_core · 9 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="what-is-circulation"></a>

## What circulation actually is

_The net 'swirl' of the flow around the wing — and lift is proportional to it._

You arrive here from How a Wing Makes Lift with one loose thread: the lift theorem L′ = ρUΓ names a quantity Γ that was only sketched. This module makes circulation rigorous — what Γ is, why a unique value develops, where the vorticity lives — and by the end the panel method you will use daily is just this theory, discretized. Walk a closed loop around the airfoil and add up how much the wind pushes you along the loop. If the flow over the top is faster than underneath, that sum isn't zero — there's a net circulation, a 'bound swirl' the wing carries with it. Formally, circulation Γ is the line integral of velocity around a closed curve:

$$
\Gamma=\oint_C \mathbf{u}\cdot d\mathbf{l}
$$

> Γ = ∮_C  u · dl     (add up the along-loop velocity around any curve enclosing the wing)

![Two flow patterns around the same airfoil. Top: zero-lift flow, the rear stagnation point on the upper surface, flow wrapping around the sharp trailing edge. Bottom: lifting flow with circulation so both streams leave the trailing edge smoothly (the Kutta condition).](../../src/learn/assets/circulation-kutta-mclean-ccbysa3.png)

_Real airfoils select one circulation: the value that makes the flow leave the sharp trailing edge smoothly (bottom) instead of wrapping around it (top, zero-lift). That selected Γ is exactly the L′ = ρUΓ lift. Press d for full-screen._

<sub>J. Doug McLean — CC BY-SA 3.0 (Wikimedia Commons).</sub>

![The wing carries a BOUND vortex of strength Γ (the green loop). The faster top flow + slower bottom flow add up to a net circulation; Kutta–Joukowski turns that directly into lift.](diagrams/circulation.png)

_The wing carries a BOUND vortex of strength Γ (the green loop). The faster top flow + slower bottom flow add up to a net circulation; Kutta–Joukowski turns that directly into lift._

<details>
<summary>ASCII version</summary>

```text
        ___ Γ (bound circulation) ___
      /        faster over top        \
     |   =====<##  airfoil  ##>=====    |   ∮ u·dl ≠ 0
      \        slower underneath      /
        ‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾
   lift per unit span:   L' = ρ U Γ   (Kutta–Joukowski)
```
</details>

$$
L'=\rho_\infty U_\infty \Gamma
$$

> L′ = ρ∞ U∞ Γ     (Kutta–Joukowski theorem: lift per unit span)

_Lift is exactly density × speed × circulation. No circulation, no lift._

Why exactly ρUΓ, and not some shape-dependent mess? A control-volume argument shows it in three lines. Far from the airfoil the velocity field is the freestream U plus the vortex field of the bound circulation, whose swirl decays like Γ/(2πr). Draw a large circle of radius r around the airfoil and add up the vertical momentum flux crossing it plus the pressure acting on it (Bernoulli gives the pressure from the velocity). Every term involving the vortex field alone dies off too fast to matter — but the CROSS-TERM between U and the swirl survives, integrates around the circle to a finite value, and is independent of r:

$$
L' = \rho\,U_\infty\oint \big(\text{swirl} \times \text{freestream cross-term}\big) \;=\; \rho\,U_\infty\,\Gamma\quad\text{for any enclosing contour}
$$

> L′ = ρ U∞ × (the U–swirl cross-term, integrated round any enclosing circle) = ρ U∞ Γ

_The far field forgets the airfoil's shape and remembers only its total circulation — which is why the theorem holds for a flat plate, a cambered section and a fat strut alike. The full computation is three careful pages in Anderson ch. 3; the structure is exactly this._

> [!IMPORTANT]
> This is the quantitative heart of the 'How a Wing Makes Lift' chapter. The streamline-curvature and flow-turning stories explain why the top goes faster; circulation is the number that captures it, and Kutta–Joukowski converts it straight into lift.

> **✎ Problem.** A 350 kg sailplane with a 15 m span cruises at U = 25 m/s (ρ = 1.225 kg/m³). Treating the lift as uniform across the span, how much circulation is each meter of wing carrying?
>
> **Given:** m = 350 kg → W = 3434 N; span b = 15 m; U = 25 m/s; ρ = 1.225 kg/m³; L′ = ρUΓ
>
> **Hint:** Level flight: total lift = W. Lift per unit span L′ = W/b; invert Kutta–Joukowski for Γ.

<details>
<summary>Show solution</summary>

L′ = W/b = 3434 / 15 = 228.9 N/m
Γ = L′/(ρU) = 228.9 / (1.225 × 25) = 228.9 / 30.63

**Answer:** Γ ≈ 7.5 m²/s per section. Every meter of that wing carries a bound swirl of seven-and-a-half square meters per second — invisible, but as real as the 3.4 kN it holds up.
</details>

**See also:**

- [How a Wing Makes Lift — why the top goes faster](how-wings-lift.md#cambridge)
- [Math Foundations — the complex potential & Joukowsky map](math-foundations.md#complex-numbers)

Circulation and the Kutta–Joukowski theorem (Anderson ch. 3).

- Wikipedia contributors, *Circulation (physics)*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Circulation_(physics)>
- Wikipedia contributors, *Kutta–Joukowski theorem*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Kutta%E2%80%93Joukowski_theorem>
- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)

<a id="kutta-condition"></a>

## Why a UNIQUE Γ develops: the Kutta condition

_Inviscid theory allows any Γ; the sharp trailing edge picks the one that makes the flow leave smoothly._

Here's the puzzle: pure inviscid theory says an airfoil could have any circulation — the mathematics doesn't pin it down. Real wings pick exactly one. The tie-breaker is the sharp TRAILING EDGE: a real (slightly viscous) flow cannot whip around that sharp corner at infinite speed, so it must leave the trailing edge smoothly. That single physical requirement — the KUTTA CONDITION — selects the unique circulation, and hence the unique lift.

> [!NOTE]
> This is precisely what a panel method like XFOIL enforces numerically: it adjusts the vortex strengths until the velocities at the trailing edge match (the flow leaves smoothly), which fixes Γ and therefore CL. The Kutta condition is the rule that makes inviscid lift computable.

But where does the circulation physically come from? When a wing starts moving, for an instant the flow tries to whip around the trailing edge. That can't last — it sheds a STARTING VORTEX off the trailing edge, spinning the opposite way, and the reaction is to leave an equal-and-opposite bound circulation on the wing. The bound vortex (lift) is born together with the starting vortex (left behind).

$$
\frac{D\Gamma}{Dt}=0\quad(\text{Kelvin}):\qquad \Gamma_\text{bound}+\Gamma_\text{starting}=0
$$

> DΓ/Dt = 0  (Kelvin's theorem) ⇒  Γ_bound + Γ_starting = 0

_Kelvin: total circulation in the fluid is conserved (= 0 to start). So bound and starting vortices are equal and opposite._

> [!NOTE]
> You can see the starting vortex: start an airfoil (or a spoon) moving in still water with a little dye at the trailing edge and a vortex rolls off and stays behind, marking the circulation the wing took on. Prandtl filmed exactly this a century ago.

- Wikipedia contributors, *Kelvin's circulation theorem*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Kelvin%27s_circulation_theorem>
- Wikipedia contributors, *Starting vortex*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Starting_vortex>
- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967

<a id="vorticity"></a>

## Vorticity — circulation's local cousin

_ω = ∇×u is the spin at a point; circulation is its integral over an area (Stokes)._

Circulation is a property of a whole loop; VORTICITY is its local version — the curl of the velocity, the microscopic spin a tiny paddle wheel would feel at a point (the same curl from the Governing-Equations chapter). Stokes' theorem ties them: the circulation around a loop equals the vorticity threading the area it encloses.

$$
\boldsymbol{\omega}=\nabla\times\mathbf{u},\qquad \Gamma=\oint_C\mathbf{u}\cdot d\mathbf{l}=\iint_S(\nabla\times\mathbf{u})\cdot d\mathbf{A}
$$

> ω = ∇×u        Γ = ∮ u·dl = ∬_S (∇×u)·dA   (Stokes' theorem)

The clean trick of airfoil theory: the outer flow is irrotational (ω = 0), so all the vorticity is squeezed into the thin boundary layer and a bound vortex SHEET on the surface. Model the wing as that sheet of vorticity, enforce the Kutta condition, integrate — and you've computed the lift. That is exactly what vortex-panel and vortex-lattice methods do.

> [!NOTE]
> Links: the curl ∇×u is introduced in Governing Equations; that the outer flow is irrotational is why Bernoulli works across streamlines (How a Wing Makes Lift); the complex potential + Joukowsky map (Math Foundations) is the same theory in closed form.

- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967
- Wikipedia contributors, *Vortex lattice method*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Vortex_lattice_method>
- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)

<a id="trailing-vortices"></a>

## From 2-D to a real wing: trailing vortices

_A finite wing can't keep its bound vortex inside it — it trails off the tips as induced drag._

On an infinite (2-D) wing the bound vortex just runs along the span. A real, finite wing can't do that — by Helmholtz's vortex laws a vortex line can't simply end, so the bound vortex turns the corners at the tips and trails downstream as two TIP VORTICES (the 'horseshoe' vortex). Those trailing vortices induce a downwash that tilts the lift back: that backward tilt is INDUCED DRAG, the CL²/(πeAR) term from the Steady-Flight chapter.

> [!IMPORTANT]
> So the wingtip vortices you see condensing off airliners are literally the wing's circulation made visible — and paying for itself as induced drag. Higher aspect ratio spreads them out and cuts the penalty (why sailplanes and albatrosses have long thin wings).

> [!NOTE]
> Where it's computed: OpenVSP's VSPAERO (a vortex-lattice method) models exactly this horseshoe-vortex system to get a 3-D wing's lift and induced drag — see the OpenVSP manual.

**Learn more:**

- [Kutta–Joukowski theorem (Wikipedia)](https://en.wikipedia.org/wiki/Kutta%E2%80%93Joukowski_theorem)
- [Kelvin's circulation theorem (Wikipedia)](https://en.wikipedia.org/wiki/Kelvin%27s_circulation_theorem)
- [Starting vortex (Wikipedia)](https://en.wikipedia.org/wiki/Starting_vortex)
- [MIT OCW 16.100 — Aerodynamics (potential flow, lifting line)](https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/)

**See also:**

- [Next module: The Boundary Layer — where the vorticity is made](boundary-layer.md#prandtls-split)

Finite-wing theory, horseshoe vortices and induced drag.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Wikipedia contributors, *Vortex lattice method*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Vortex_lattice_method>
- Drela, M. & Darmofal, D., *16.100 Aerodynamics (lecture notes)*, MIT OpenCourseWare (CC BY-NC-SA 4.0), 2005 — <https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/>
