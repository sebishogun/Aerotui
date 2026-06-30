# Compressibility & Critical Mach

> When air stops behaving like an incompressible fluid

_advanced · 10 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## The Mach number — when density changes matter

_Below ~M 0.3 air is effectively incompressible; above it, density variation bites._

Everything so far quietly assumed density ρ is constant. That's an excellent approximation at low speed, but air IS compressible, and as you approach the speed of sound the pressure changes around the airfoil become large enough to change the density too. The governing number is the Mach number — speed over the local speed of sound:

$$
M = \frac{V}{a}, \qquad a = \sqrt{\gamma R T}
$$

> M = V / a ,   a = √(γRT)   (a = speed of sound; γ = 1.4 for air)

Rule of thumb: below about M = 0.3 the density variation is under ~5% and we ignore it (incompressible). Above that, compressibility corrections matter, and near M = 1 the physics changes character entirely.

![Why M = 1 is special. Subsonic: pressure waves outrun the body and spread ahead, warning the air. Supersonic: the body outruns its own waves, which pile into a Mach cone (a shock). sin μ = 1/M.](diagrams/machCone.png)

_Why M = 1 is special. Subsonic: pressure waves outrun the body and spread ahead, warning the air. Supersonic: the body outruns its own waves, which pile into a Mach cone (a shock). sin μ = 1/M._

<details>
<summary>ASCII version</summary>

```text
  SUBSONIC  M<1                 SUPERSONIC  M>1
     (((  •  )))                       \\  ___
   waves spread out,            •========  >   Mach cone (shock)
   reach the air ahead                //  ‾‾‾
                                  waves pile up; sin μ = 1/M
   air gets 'warned'           the body outruns its own sound
```
</details>

Mach number and the incompressibility threshold.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)

## Compressibility corrections (what AeroTUI uses)

_Prandtl–Glauert and Karman–Tsien scale an incompressible Cp up to a compressible one._

You can often avoid re-solving the whole flow: take the incompressible pressure coefficient and scale it for Mach. The simplest is the Prandtl–Glauert rule; XFOIL (and AeroTUI's CPmin/critical-Mach maths) uses the more accurate Karman–Tsien form:

$$
C_p = \frac{C_{p,0}}{\sqrt{1 - M_\infty^2}} \quad\text{(Prandtl–Glauert)}
$$

> Cp = Cp,0 / √(1 − M∞²)     (Prandtl–Glauert: suction deepens as M rises)

The message is the same either way: as free-stream Mach rises, the suction peak gets DEEPER. Push Mach high enough and the local flow over the suction peak reaches the speed of sound. That free-stream Mach is the critical Mach number, Mcrit — and AeroTUI computes it for you from the Cp distribution.

> [!TIP]
> See it: press c to fetch Cp, or run :crit — AeroTUI reports CPmin and the critical Mach. Run a Mach sweep (:set sweep mach then :polar) with the XFOIL engine and watch the coefficients shift as compressibility kicks in.

Prandtl–Glauert / Karman–Tsien compressibility corrections.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989

## Critical Mach, the shock & drag divergence

_Past Mcrit a supersonic pocket forms, ends in a shock, and drag rises sharply._

Above Mcrit the airfoil is still flying subsonically, but a pocket of LOCALLY supersonic flow forms over the suction peak. Supersonic flow can't decelerate smoothly back to subsonic — it does so through a shock wave: a near-discontinuous jump in pressure. The shock thickens the boundary layer (often separating it), and wave drag appears. Drag climbs steeply — the drag-divergence Mach number — which is why airliners cruise just below it.

![Transonic flow: above Mcrit a supersonic (M>1) pocket forms over the airfoil and terminates in a shock — the onset of wave drag.](diagrams/transonic.png)

_Transonic flow: above Mcrit a supersonic (M>1) pocket forms over the airfoil and terminates in a shock — the onset of wave drag._

<details>
<summary>ASCII version</summary>

```text
  M<1  →→→        ___ sonic line ___        SHOCK
                _-‾   M > 1 pocket   ‾-_     |
        ______-‾                        ‾---|__
   ____-‾‾                                   ‾‾‾----___
  ( airfoil )                                          
   ‾‾‾----_______________________________________----‾‾‾
  free stream subsonic, but a supersonic pocket forms over the top
```
</details>

> [!IMPORTANT]
> This is the boundary of XFOIL's and NeuralFoil's validity: they handle weak compressibility via the correction, but strong shocks and separated transonic flow need a compressible CFD solver. Knowing Mcrit tells you when you've left the low-speed tools behind.

**Learn more:**

- [NASA — Mach number & compressible flow](https://www.grc.nasa.gov/www/k-12/airplane/mach.html)
- [Wikipedia — Critical Mach number](https://en.wikipedia.org/wiki/Critical_Mach_number)
- [Wikipedia — Prandtl–Glauert transformation](https://en.wikipedia.org/wiki/Prandtl%E2%80%93Glauert_transformation)

**See also:**

- [Steady Flight — why the V³ power penalty bites at speed](steady-flight.md#dynamic-pressure)
- [How a Wing Makes Lift — the suction peak that goes sonic first](how-wings-lift.md#cambridge)

Critical Mach, transonic shocks and drag divergence.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
