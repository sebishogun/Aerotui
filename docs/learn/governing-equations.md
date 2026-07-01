# The Governing Equations

> Why flight is hard — and why every tool in this app exists

_core · 14 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## Air as a fluid: the continuum hypothesis

_Why we model air as smooth fields instead of ~10²⁵ colliding molecules._

A cubic metre of sea-level air holds about 2.5 × 10²⁵ molecules, each darting around at ~500 m/s and colliding every ~10⁻⁷ m. We cannot — and do not want to — track them. Instead we make the continuum hypothesis: as long as the smallest length scale we care about (a boundary layer, a panel) is enormous compared with the mean free path between collisions, the air behaves as a smooth continuum with well-defined density, velocity and pressure at every point.

This is what lets us write fields ρ(x,t), u(x,t), p(x,t) and reach for calculus. The ratio that decides whether the hypothesis holds is the Knudsen number Kn = λ/L (mean free path over body length). For airfoils Kn ≈ 10⁻⁸, so the continuum view is rock-solid; it only breaks down in rarefied flows (re-entry, MEMS).

$$
\mathrm{Kn} = \frac{\lambda}{L} \ll 1 \;\Rightarrow\; \text{treat air as a continuum}
$$

> Kn = λ / L ≪ 1   ⇒   treat air as a continuum

> [!IMPORTANT]
> Every field equation below is an accounting statement: pick a tiny control volume, and whatever flows in must show up as a change inside or a flow out. Mass, momentum, energy — same idea, three quantities.

Continuum hypothesis and the field description of a fluid.

- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967
- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)

## The math you need: the del operator ∇

_grad, div, curl and the Laplacian — what ∇φ, ∇·F, ∇×F, ∇² each mean, with pictures._

Plain idea first: ∇ is a 'direction-aware slope machine'. Feed it a field and it measures how that field changes as you move through space. There are exactly three useful ways to point it — uphill (grad), outward (div), and around (curl) — and those three describe a flow completely. Now the formal version:

Every field equation in this app is written with one symbol: ∇ ("del" or "nabla"). It is not a number — it is a vector of partial-derivative operators waiting to act on a field. In 3D:

$$
\nabla \equiv \left( \frac{\partial}{\partial x}, \frac{\partial}{\partial y}, \frac{\partial}{\partial z} \right)
$$

> ∇ ≡ ( ∂/∂x , ∂/∂y , ∂/∂z )

It acts on fields in three distinct ways. Learn to read these and the Navier–Stokes equation stops being hieroglyphics.

#### 1. Gradient  ∇φ   (scalar field → vector field)

Feed ∇ a scalar field φ (pressure, temperature, height) and it returns a vector that points in the direction φ increases fastest, with length equal to that steepest slope. Pressure forces in a fluid are −∇p: fluid is pushed from high pressure toward low.

![Gradient: uphill direction + steepness of a scalar field.](diagrams/gradient.png)

_Gradient: uphill direction + steepness of a scalar field._

<details>
<summary>ASCII version</summary>

```text
  φ contour map (low → high)         ∇φ
  ───────────────── low                ▲  points UP the steepest
  ─────────────────                    │  slope; longer arrow
  ─────────────────        •───────────┘  = steeper.
  ─────────────────
  ───────────────── high
```
</details>

#### 2. Divergence  ∇·F   (vector field → scalar field)

The dot product of ∇ with a vector field F measures the net outflow per unit volume at a point — is this point a source, a sink, or neither? For low-speed air the mass-conservation law is simply ∇·u = 0: nothing is created or destroyed, so whatever flows in flows out.

![Divergence: net source (+), sink (−), or balance (0).](diagrams/divergence.png)

_Divergence: net source (+), sink (−), or balance (0)._

<details>
<summary>ASCII version</summary>

```text
  source  ∇·F > 0     sink  ∇·F < 0     incompressible  ∇·u = 0
        ↑                   ↓                  →   →   →
    ←   •   →           →   •   ←              →   •   →
        ↓                   ↑                  →   →   →
   flow spreads OUT    flow piles IN      flows through, no
                                          net accumulation
```
</details>

#### 3. Curl  ∇×F   (vector field → vector field)

The cross product of ∇ with F measures local rotation — drop a tiny paddle wheel into the flow; does it spin? The curl of velocity, ω = ∇×u, is the vorticity. This one is the hinge of the whole lift story: potential-flow theory assumes ∇×u = 0 (irrotational) everywhere except a thin sheet, and that single assumption is what makes circulation — and Bernoulli across streamlines — legal.

![Curl / vorticity: local spin of the flow.](diagrams/curl.png)

_Curl / vorticity: local spin of the flow._

<details>
<summary>ASCII version</summary>

```text
  irrotational  ∇×u = 0         rotational  ∇×u ≠ 0  (a vortex)
     →   →   →                        ↗   ↑   ↖
     →   →   →                        →   •   ←      ω = ∇×u
     →   →   →                        ↘   ↓   ↙
   paddle wheel does NOT spin       paddle wheel SPINS
```
</details>

#### 4. Laplacian  ∇²φ = ∇·(∇φ)   (diffusion / curvature)

Apply divergence to a gradient and you get the Laplacian — a measure of how much a point differs from the average of its neighbours (curvature). It is the signature of diffusion: heat spreading, and in Navier–Stokes the viscous term μ∇²u, which is momentum diffusing from fast fluid into slow fluid.

$$
\nabla^2 \phi = \frac{\partial^2\phi}{\partial x^2} + \frac{\partial^2\phi}{\partial y^2} + \frac{\partial^2\phi}{\partial z^2}
$$

> ∇²φ = ∂²φ/∂x² + ∂²φ/∂y² + ∂²φ/∂z²

> [!TIP]
> Read Navier–Stokes back now: ∇·u = 0 (mass), −∇p (pressure push), μ∇²u (viscous diffusion), ∇×u (vorticity). Four readings of one symbol.

Vector calculus of fluid fields: gradient, divergence, curl, Laplacian.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967

## Conservation laws → the Navier–Stokes equations

_Mass, momentum and energy bookkeeping gives continuity + Navier–Stokes._

Plain idea: the whole of fluid dynamics is just careful book-keeping. Draw an imaginary little box in the air; whatever amount of stuff (mass, momentum, energy) is inside can only change if some flows in or out across the walls, or something pushes on it. Write that sentence three times — for mass, momentum, energy — and you've derived the governing equations. Newton's F = ma, applied to a blob of fluid.

#### Conservation of mass (continuity)

Mass cannot appear or vanish. The rate density rises inside a control volume equals the net mass flux flowing in across its faces:

$$
\frac{\partial \rho}{\partial t} + \nabla \cdot (\rho \mathbf{u}) = 0
$$

> ∂ρ/∂t + ∇·(ρu) = 0

_Continuity. For low-speed air (incompressible, ρ ≈ const) this collapses to ∇·u = 0 — the flow has no sources or sinks._

#### Conservation of momentum (Newton's 2nd law for a fluid)

Apply F = ma to a fluid parcel. The acceleration is the material derivative (change you feel while drifting with the flow); the forces are pressure gradients, viscous friction, and body forces like gravity. The result is the Navier–Stokes momentum equation:

$$
\rho\left(\frac{\partial \mathbf{u}}{\partial t} + (\mathbf{u}\cdot\nabla)\mathbf{u}\right) = -\nabla p + \mu \nabla^2 \mathbf{u} + \rho\mathbf{g}
$$

> ρ(∂u/∂t + (u·∇)u) = −∇p + μ∇²u + ρg

_Incompressible Navier–Stokes. Left: inertia. Right: pressure force, viscous diffusion of momentum (μ = viscosity), gravity._

> [!WARNING]
> The villain is the term (u·∇)u — momentum advected by the velocity itself. It is NONLINEAR (velocity multiplying its own gradient). That single nonlinearity is the source of turbulence, of why no general closed-form solution exists, and of the Clay Institute's $1,000,000 Navier–Stokes prize.

The material derivative that produced the inertia term is worth naming, because it appears everywhere downstream (boundary-layer marching, CFD):

$$
\frac{D}{Dt} \equiv \frac{\partial}{\partial t} + \mathbf{u}\cdot\nabla
$$

> D/Dt ≡ ∂/∂t + u·∇   (local change + change from being carried along)

Derivation of continuity and the Navier–Stokes momentum equation.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967
- Drela, M., *Flight Vehicle Aerodynamics*, MIT Press, 2014

## The Reynolds number: the one number that rules them all

_Re = inertia ÷ viscosity sets whether flow is gentle, turbulent, or separating._

Non-dimensionalise Navier–Stokes (scale lengths by a chord L, speeds by U) and a single group falls out in front of the viscous term. Its inverse is the Reynolds number — the ratio of inertial forces to viscous forces:

$$
\mathrm{Re} = \frac{\rho U L}{\mu} = \frac{U L}{\nu} = \frac{\text{inertia}}{\text{viscosity}}
$$

> Re = ρUL/μ = UL/ν = inertia / viscosity

Two flows with the same shape and the same Re are dynamically identical — this is why a wind-tunnel model at matched Re predicts the full-scale aircraft. Re also tells you which physics dominates: at low Re viscosity smooths everything (a fly's world, model airplanes); at high Re inertia wins and thin shear layers, transition and turbulence appear (airliners).

![Same cylinder, two Reynolds numbers. Low Re: viscosity dominates, the flow stays smooth and attached. High Re: inertia dominates, the flow separates into a turbulent (von Kármán) wake.](diagrams/reynolds.png)

_Same cylinder, two Reynolds numbers. Low Re: viscosity dominates, the flow stays smooth and attached. High Re: inertia dominates, the flow separates into a turbulent (von Kármán) wake._

<details>
<summary>ASCII version</summary>

```text
   LOW Re  (viscous wins)            HIGH Re  (inertia wins)
   ----________----                  --------___
   ------(  O  )------   smooth      --------( O ) ° o ° o   vortex wake
   ----________----      attached     --------___
   flow wraps the body cleanly        flow separates -> turbulent wake

   Re = ρ U L / μ = inertia / viscosity
```
</details>

- Re ≈ 10⁵ — model gliders, drones: laminar, fragile, separation bubbles matter most.
- Re ≈ 10⁶ — general aviation, sailplanes: AeroTUI's default 1M.
- Re ≈ 10⁷ — airliners: thin turbulent boundary layers, skin friction dominates.

> [!TIP]
> Try it: in AeroTUI run a Reynolds sweep — :set sweep re then :polar — and watch L/D climb as Re rises. You are watching the viscous term lose ground to inertia.

Reynolds number, dynamic similarity, and flow regimes.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Schlichting, H. & Gersten, K., *Boundary-Layer Theory*, Springer, 2017 (9th ed.)

## Why we can't just solve it — the ladder of approximations

_It's not laziness: even the 'exact' models are infeasible, so every engine is a deliberate approximation._

We have the exact equations. We almost never solve them exactly — and it is worth understanding that this is forced on us, not a shortcut. Even the mathematicians don't fully understand these equations:

> In practice, these equations are too difficult to solve analytically.
>
> — NASA Glenn Research Center, Beginner's Guide to Aeronautics — Navier-Stokes Equations  
> <https://www.grc.nasa.gov/www/k-12/airplane/nseqs.html>

> Understanding the Navier–Stokes equations is considered to be the first step to understanding the elusive phenomenon of turbulence.
>
> — Wikipedia, “Navier–Stokes existence and smoothness” (CC BY-SA 4.0)  
> <https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_existence_and_smoothness>

Whether smooth 3-D solutions even always exist is an open problem — one of the Clay Mathematics Institute's seven Millennium Prize problems, worth $1,000,000. We compute flows over wings every day with a theory whose basic well-posedness is unproven.

#### Why not just simulate the molecules? (or the atoms, or the quarks)

A fair question: if the continuum model is an approximation, why not drop to something more fundamental — track every molecule (molecular dynamics), or go fully first-principles with quantum mechanics? Because the numbers are absurd. That cubic metre of air holds ~2.5 × 10²⁵ molecules; following each through ~10⁹ collisions per second is beyond any computer that will ever exist, and quantum-mechanical electronic-structure cost grows so steeply with particle count that even a microgram of air is hopeless. We don't avoid fundamental physics out of ignorance — we avoid it because the runtime would exceed the age of the universe.

Even staying in the continuum and resolving every turbulent eddy directly (Direct Numerical Simulation, DNS) is infeasible for real aircraft. The grid must resolve from the wing chord down to the tiny Kolmogorov eddies, and that requirement scales viciously with Reynolds number:

$$
N \gtrsim \mathrm{Re}^{9/4}, \qquad \text{cost} \sim \mathrm{Re}^{3}
$$

> grid points  N ≳ Re^(9/4)        total work  ~ Re³

_DNS cost scaling. At an airliner's Re ≈ 10⁷ this is ~10²¹ operations per flow — years on the fastest machines._

> For the Reynolds numbers encountered in most industrial applications, the computational resources required by a DNS would exceed the capacity of the most powerful computers currently available.
>
> — Wikipedia, “Direct numerical simulation” (CC BY-SA 4.0)  
> <https://en.wikipedia.org/wiki/Direct_numerical_simulation>

#### So we climb DOWN a ladder of approximations

Each rung throws away physics we can't afford in exchange for speed — and each rung is an engine in this app. From most-fundamental/slowest to most-approximate/fastest:

![The approximation ladder. AeroTUI lets you stand on any rung and feel the speed/fidelity trade directly.](diagrams/approxLadder.png)

_The approximation ladder. AeroTUI lets you stand on any rung and feel the speed/fidelity trade directly._

<details>
<summary>ASCII version</summary>

```text
  model                 keeps                drops            cost        AeroTUI
  ─────────────────────────────────────────────────────────────────────────────
  Molecular dynamics    every molecule       (nothing)        impossible    —
  DNS                    every eddy            molecules        ~Re³ (years)  —
  RANS CFD               mean flow + a         turbulent        minutes/pt    CFD tab
                          turbulence model     eddies                          (OpenFOAM)
  Boundary-layer +       thin viscous skin     resolved BL      ~100 ms       XFOIL (visc)
   inviscid coupling      on inviscid outer                                   e^N transition
  Potential flow /       irrotational outer    ALL viscosity    ~ms           XFOIL (inviscid
   panel methods          field only                                          core)
  ML surrogate           a fit to 1000s of     the physics      ~1 ms         NeuralFoil
                          solved cases          (learned)
```
</details>

> [!NOTE]
> Prandtl's 1904 boundary-layer idea — split the flow into a thin viscous skin and an inviscid outside — is arguably the single most important act of physical approximation in the subject. It made viscous aerodynamics computable decades before computers.

> [!TIP]
> Feel the ladder yourself: analyse the same airfoil with NeuralFoil (n), XFOIL (x), and the CFD tab — same wing, three rungs, milliseconds vs minutes. The differences ARE the approximations.

**Learn more:**

- [NASA — Navier-Stokes Equations](https://www.grc.nasa.gov/www/k-12/airplane/nseqs.html) — the equations, plainly
- [Clay Institute — Navier–Stokes existence & smoothness](https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_existence_and_smoothness) — the $1M open problem
- [Wikipedia — Direct numerical simulation](https://en.wikipedia.org/wiki/Direct_numerical_simulation) — why DNS is infeasible
- [MIT OCW 16.100 Aerodynamics](https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/) — full free course (panel methods, BL, lifting line)

**See also:**

- [CFD & Turbulence — the RANS rung in detail](cfd-theory.md#rans)
- [The Boundary Layer — Prandtl's rung that made it tractable](boundary-layer.md#prandtls-equations)
- [Numerical Methods — how the equations are actually marched](numerical-methods.md#why-integrate)

The approximation hierarchy from molecular dynamics down to ML surrogates.

- NASA Glenn Research Center, *Beginner's Guide to Aeronautics — Navier-Stokes Equations*, NASA GRC — <https://www.grc.nasa.gov/www/k-12/airplane/nseqs.html>
- Wikipedia contributors, *Navier–Stokes existence and smoothness*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_existence_and_smoothness>
- Wikipedia contributors, *Direct numerical simulation*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Direct_numerical_simulation>
- Prandtl, L., *Über Flüssigkeitsbewegung bei sehr kleiner Reibung*, 3rd Intl. Math. Congress, Heidelberg, 1904
- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989
- Drela, M. & Darmofal, D., *16.100 Aerodynamics (lecture notes)*, MIT OpenCourseWare (CC BY-NC-SA 4.0), 2005 — <https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/>
