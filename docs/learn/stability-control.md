# Stability & Control

> Trim, the neutral point, static margin & tail sizing — why airplanes fly straight

_core · 10 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="trim-and-stability"></a>

## Two different questions: trim and stability

_Balanced moments keep the nose where you put it; stability brings it back when a gust moves it._

Steady Flight balanced the forces; this module balances the MOMENTS — and then asks what happens when that balance is disturbed. These are two different questions, and confusing them is the classic beginner error. TRIM asks: do the pitching moments about the center of gravity sum to zero, so the aircraft holds its attitude hands-off? STABILITY asks: if a gust nudges the angle of attack, does the aircraft generate a moment that pushes it back (stable), leaves it wherever it ended up (neutral), or pushes it further away (unstable)?

```text
   STABLE            NEUTRAL           UNSTABLE
   \     /                              __--o--__
    \ o /            ---o---           /         \
     \_/
   ball returns      ball stays        ball runs away

   trim = the ball is AT the bottom/level point right now
   stability = the SHAPE of the bowl around it
```

_The ball-in-a-bowl picture. Trim is an equilibrium point existing; stability is the equilibrium being restoring. An aircraft needs both, and they are set by different design choices._

This module treats STATIC stability — the sign of the initial restoring moment. Whether the resulting oscillation then damps out (the short-period and phugoid motions) is DYNAMIC stability, a course of its own; a positively stable, well-proportioned airplane usually inherits acceptable dynamics, which is why static margin is the designer's first-order handle.

**See also:**

- [Steady Flight — the force balance this module extends with moments](steady-flight.md#four-forces)

Static vs dynamic stability; trim as moment equilibrium.

- Nelson, R. C., *Flight Stability and Automatic Control*, McGraw-Hill, 1998 (2nd ed.)
- Drela, M., *Flight Vehicle Aerodynamics*, MIT Press, 2014

<a id="pitching-moment"></a>

## The pitching moment & the aerodynamic center

_c_m depends on where you measure it — except at one magic point, the aerodynamic center._

Pressure over a section produces not just lift and drag but a MOMENT — a torque about whatever reference point you pick, made dimensionless like the forces:

$$
c_m = \frac{M'}{\tfrac12\rho V^2 c^2}\qquad(\text{2-D section, per unit span; nose-up positive})
$$

> c_m = M′ / (½ρV²c²)      (2-D section; nose-up positive)

_One more chord in the denominator than the force coefficients — a moment is a force times an arm._

The moment depends on the reference point, which seems to make it useless — until you find the one point where it does not depend on the angle of attack. That is the AERODYNAMIC CENTER (ac): thin-airfoil theory puts it at the quarter-chord, and real subsonic sections sit very close to that. About the ac, the moment is a constant of the section, written c_m,ac. For a symmetric airfoil c_m,ac = 0; camber makes it NEGATIVE (nose-down) — a typical value for a section like the NACA 2412 is c_m,ac ≈ −0.05. This is the pitching-moment price of camber that the airfoil-geometry section promised.

Now put the section on an aircraft. Taking moments about the center of gravity, trim requires C_M,cg = 0 — and static stability requires that the moment fight any change in angle of attack:

$$
\text{trim: } C_{M,cg}=0,\qquad \text{stability: } \frac{dC_{M}}{d\alpha}<0
$$

> trim:  C_M,cg = 0        stability:  dC_M/dα < 0   (nose-up gust → nose-down response)

_Both at once: the C_M(α) line must cross zero (trim) with a negative slope (stability)._

> [!IMPORTANT]
> See the design bind: a cambered flying wing with the CG at the aerodynamic center has C_M = c_m,ac < 0 — a permanent nose-down moment with no α-dependence to trim it away. It cannot fly hands-off without help: a tail, a canard, or reflexed camber. The tail is not decoration; it is what makes the moment equation solvable.

**See also:**

- [How a Wing Makes Lift — airfoil geometry & camber](how-wings-lift.md#airfoil-geometry)

Pitching moment, the aerodynamic center at c/4, and the trim/stability conditions.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Nelson, R. C., *Flight Stability and Automatic Control*, McGraw-Hill, 1998 (2nd ed.)

<a id="neutral-point"></a>

## The neutral point & static margin

_The whole aircraft has an aerodynamic center too; how far the CG sits ahead of it IS the stability._

Add up every lifting surface — wing, tail, and the (destabilizing) fuselage — and the complete aircraft has its own aerodynamic center: the NEUTRAL POINT x_np, the spot where the total moment does not change with angle of attack. Its name says what happens there: put the center of gravity exactly at the neutral point and dC_M/dα = 0 — the aircraft is neutrally stable, indifferent to disturbances. The distance the CG sits AHEAD of the neutral point, expressed in mean chords, is the STATIC MARGIN — the single most quoted stability number in aircraft design:

$$
SM = \frac{x_{np}-x_{cg}}{\bar c},\qquad \frac{dC_M}{d\alpha} = -a\,\cdot SM
$$

> SM = (x_np − x_cg)/c̄        dC_M/dα = −a · SM   (a = the aircraft lift-curve slope)

_CG ahead of the neutral point ⇒ SM > 0 ⇒ negative moment slope ⇒ statically stable. Typical transports and trainers carry SM ≈ 5–15%._

The physics is a lever arm. Gust the nose up and the extra lift acts through the neutral point; if the CG is ahead of it, that extra lift pitches the nose back DOWN — restoring. Move the CG aft of the neutral point and the same extra lift pitches the nose further UP — divergent. This is why loading matters operationally: the CG has certified LIMITS. The aft limit is the stability boundary (approach the neutral point and the airplane becomes twitchy, then unstable); the forward limit is a control boundary (so much restoring moment that the elevator runs out of authority to raise the nose for landing flare). Every weight-and-balance sheet a pilot fills in is this section applied.

> **✎ Problem.** An aircraft has its CG at 30% of the mean chord and its neutral point at 42%. Its lift-curve slope is a = 4.9 per radian. Find the static margin and the pitch-stiffness slope dC_M/dα, per radian and per degree. Is it stable?
>
> **Given:** x_cg = 0.30 c̄; x_np = 0.42 c̄; a = 4.9 rad⁻¹
>
> **Hint:** SM = (x_np − x_cg)/c̄, then dC_M/dα = −a·SM.

<details>
<summary>Show solution</summary>

SM = 0.42 − 0.30 = 0.12  →  12% static margin
dC_M/dα = −4.9 × 0.12 = −0.588 per rad
per degree: −0.588 × π/180 = −0.0103 per °

**Answer:** SM = 12% (a healthy, docile value) and dC_M/dα ≈ −0.59 rad⁻¹ ≈ −0.010 per degree — negative, so statically stable: each degree of nose-up disturbance generates about a hundredth of a C_M nose-down to undo it.
</details>

**See also:**

- [Steady Flight — the lift-curve slope a used here](steady-flight.md#lift-curve)

Neutral point, static margin and CG limits.

- Nelson, R. C., *Flight Stability and Automatic Control*, McGraw-Hill, 1998 (2nd ed.)
- Drela, M., *Flight Vehicle Aerodynamics*, MIT Press, 2014

<a id="tail-sizing"></a>

## Sizing the tail: volume coefficients

_How big and how far back — the one-number rules that place the empennage._

The tail earns its keep twice: it TRIMS (its lift, usually a small download, cancels the wing's nose-down c_m,ac and the CG offset) and it STABILIZES (sitting far aft, any change in α changes its lift on a long arm, driving the restoring moment that puts the neutral point behind the CG). Both effects scale with the same product — tail area times tail arm — so designers non-dimensionalize exactly that product and reuse values that worked before:

$$
V_H = \frac{S_t\,l_t}{S\,\bar c},\qquad V_V = \frac{S_v\,l_v}{S\,b}
$$

> V_H = S_t·l_t / (S·c̄)   (horizontal)        V_V = S_v·l_v / (S·b)   (vertical)

_S_t, l_t: tail area and moment arm (CG to tail ac). Typical values, accumulated from decades of aircraft: V_H ≈ 0.4–0.7 and V_V ≈ 0.02–0.05 for conventional light aircraft._

The recipe a first design actually follows: pick V_H from a similar successful aircraft, choose the tail arm your fuselage gives you, and the tail area falls out (S_t = V_H·S·c̄/l_t). A longer fuselage buys a smaller tail for the same stability — area and arm trade directly inside the product. The same logic sizes the fin with V_V for weathercock (yaw) stability. Volume coefficients are the reason so many airplanes look alike: the physics rewards the same proportions.

> [!NOTE]
> Configuration is a choice of where the balancing surface goes, not whether one exists: a canard puts the trimming surface ahead of the wing (lifting upward instead of downloading, but demanding care because it destabilizes — the neutral point moves forward); a flying wing bakes trim into the airfoil itself with reflexed camber and accepts a slim margin. Same equations, different arrangements of the terms.

Tail volume coefficients and empennage sizing practice.

- Nelson, R. C., *Flight Stability and Automatic Control*, McGraw-Hill, 1998 (2nd ed.)
- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)

<a id="vspaero-derivatives"></a>

## Measuring it: stability derivatives from VSPAERO

_The vortex-lattice solve returns dC_M/dα and friends — the tool tie-in for this whole module._

Everything above is computable before any flight test, because the quantities involved — lift-curve slopes, moment slopes, the neutral point — are exactly what a 3-D vortex-lattice method produces. VSPAERO's stability run perturbs the model about the trim state (α, β, rotation rates) and differences the results into STABILITY DERIVATIVES: C_L_α, C_M_α, the yaw and roll derivatives, and from them the neutral point. That is this module's mathematics executed numerically on your geometry.

1. Build the aircraft in the VSP tab (4 → c creates the session wing; add a tail in the OpenVSP GUI via o for a full stability model).
2. Run VSPAERO (a) — the analysis view; a stability-type run reports the derivative set alongside the polars.
3. Read dC_M/dα: negative = statically stable, and −dC_M/dα ÷ C_L_α is your static margin, exactly as derived in this module.
4. Move the CG in the model and watch the margin respond — the cheapest CG-limits study you will ever run.

> [!WARNING]
> Envelope, as always: VSPAERO is inviscid, so its derivatives are honest where lift is linear (cruise, gentle maneuvers) and blind to the stall-adjacent behavior where real CG-aft handling problems live. Use it to place the neutral point and size the tail; leave the deep post-stall to flight test and higher-fidelity tools — and run the verify/validate/record loop (XFOIL manual → Professional habits) on these numbers like any others.

**See also:**

- [Manual: OpenVSP & VSPAERO — the tool this section drives](openvsp-manual.md#what)
- [Manual: XFOIL — the professional verification loop](xfoil-manual.md#professional-habits)
- [Next module: The Governing Equations — down into the fluid itself](governing-equations.md#continuum)

Stability derivatives from vortex-lattice analysis.

- NASA, *OpenVSP — Open Vehicle Sketch Pad*, NASA — <https://openvsp.org/>
- Wikipedia contributors, *Vortex lattice method*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Vortex_lattice_method>
- Nelson, R. C., *Flight Stability and Automatic Control*, McGraw-Hill, 1998 (2nd ed.)
