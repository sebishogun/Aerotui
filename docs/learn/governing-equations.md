# The Governing Equations

> Why flight is hard — and why every tool in this app exists

_core · 30 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## Air as a fluid: the continuum hypothesis

_Why we model air as smooth fields instead of ~10²⁵ colliding molecules._

A cubic meter of sea-level air holds about 2.5 × 10²⁵ molecules, each darting around at ~500 m/s and colliding every ~10⁻⁷ m. We cannot — and do not want to — track them. Instead we make the continuum hypothesis: as long as the smallest length scale we care about (a boundary layer, a panel) is enormous compared with the mean free path between collisions, the air behaves as a smooth continuum with well-defined density, velocity and pressure at every point.

This is what lets us write fields ρ(x,t), u(x,t), p(x,t) and reach for calculus. The ratio that decides whether the hypothesis holds is the Knudsen number Kn = λ/L (mean free path over body length). For airfoils Kn ≈ 10⁻⁸, so the continuum view is rock-solid; it only breaks down in rarefied flows (re-entry, MEMS).

$$
\mathrm{Kn} = \frac{\lambda}{L} \ll 1 \;\Rightarrow\; \text{treat air as a continuum}
$$

> Kn = λ / L ≪ 1   ⇒   treat air as a continuum

> [!IMPORTANT]
> Every field equation below is an accounting statement: pick a tiny control volume, and whatever flows in must show up as a change inside or a flow out. Mass, momentum, energy — same idea, three quantities.

#### What a fluid element actually is

The trick that makes the continuum legal is the fluid element (or parcel): an imaginary blob small enough that, to our instruments, it sits at a single point — yet large enough to contain millions of molecules. A cube one micron on a side at sea level still holds ≈ 2.5 × 10⁷ molecules. Average over that blob and the wild molecular chaos smooths into steady, well-defined numbers. Shrink the averaging window too far and the numbers start to jitter with individual molecules; keep it in the sweet spot and ρ, u, p, T become smooth functions of position and time.

So the field variables are all LOCAL AVERAGES, never properties of one molecule: density ρ is mass per unit volume of the blob; velocity u is the mass-averaged molecular velocity (the net drift, on top of which each molecule still zig-zags at ~500 m/s); pressure p is the average normal momentum the molecules dump on a surface per unit area; temperature T measures their mean random kinetic energy. This averaging is exactly what lets us reach for calculus in the first place.

Those averages are not independent — thermodynamics ties them together through an equation of state. For the air over a wing the ideal-gas law is accurate to a fraction of a percent:

$$
p = \rho R T \qquad (R_{\text{air}} \approx 287\ \mathrm{J\,kg^{-1}K^{-1}})
$$

> p = ρ R T        (R_air ≈ 287 J·kg⁻¹·K⁻¹)

_Ideal-gas equation of state. It is the extra relation that will CLOSE the compressible equations later — one equation linking pressure, density and temperature._

One more property distinguishes a fluid from a solid: at rest it cannot sustain a shear stress — push it sideways and it simply keeps deforming. So a fluid at rest carries only pressure, and that pressure is isotropic (the same in every direction, a single scalar). The instant the fluid moves with velocity gradients, tangential (viscous) stresses appear; unpacking those is what turns pressure alone into the full stress tensor a few sections from now.

> [!NOTE]
> Count the unknowns hiding in a flow field: ρ, the three components of u, p, and T — six numbers at every point. Six unknowns will need six equations. That bookkeeping (continuity + three momentum + energy + equation of state) is the whole skeleton of this module.

- Kn < 0.01 — continuum: the Navier–Stokes equations apply as written (all of aerodynamics, all of AeroTUI).
- 0.01 < Kn < 0.1 — slip flow: the no-slip wall condition begins to fail; a slip correction is needed.
- 0.1 < Kn < 10 — transitional: neither continuum nor free-molecular; needs kinetic theory (e.g. DSMC).
- Kn > 10 — free-molecular: molecules barely collide with each other; upper-atmosphere re-entry, satellite drag.

> [!TIP]
> This is why AeroTUI never shows a Knudsen knob: for any airfoil at any speed the app models, Kn ≈ 10⁻⁸, so the continuum is never in doubt. The hypothesis does silent work behind every single number the app prints.

**See also:**

- [Math Foundations — the calculus of fields (derivatives, gradients)](math-foundations.md#calculus-primer)
- [Math Foundations — vectors, the language of u and its gradients](math-foundations.md#vectors)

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

#### From bookkeeping to PDEs: the integral theorems

Here is the payoff that makes ∇ indispensable. The conservation laws are most naturally written as INTEGRAL statements over a chunk of fluid: the total mass in a region changes only through the flux across its boundary surface. But we want DIFFERENTIAL equations — one per point — so we can solve for fields. The divergence theorem is the bridge: it converts a flux through a closed surface into a volume integral of the divergence inside.

$$
\oint_{S} \mathbf{F}\cdot\hat{\mathbf{n}}\,dA = \int_{V} \nabla\cdot\mathbf{F}\,dV
$$

> ∮_S F·n̂ dA = ∫_V (∇·F) dV

_Gauss's divergence theorem. Net outflow through the skin = the sum of all the little sources inside._

Because the region is ARBITRARY, if two volume integrals are equal for every possible volume then their integrands must be equal at every point. That single logical step is what turns the sentence 'mass in = accumulation + mass out' into the pointwise continuity equation ∂ρ/∂t + ∇·(ρu) = 0. Every differential conservation law in this app is manufactured exactly this way.

Curl has its own integral twin — Stokes' theorem — and it is the mathematical seed of the entire theory of lift. The circulation of velocity around a closed loop equals the flux of vorticity (curl) through any surface the loop bounds:

$$
\Gamma \equiv \oint_{C}\mathbf{u}\cdot d\boldsymbol{\ell} = \int_{S}(\nabla\times\mathbf{u})\cdot\hat{\mathbf{n}}\,dA
$$

> Γ ≡ ∮_C u·dl = ∫_S (∇×u)·n̂ dA

_Stokes' theorem. The circulation Γ around a wing — which fixes its lift — is the total vorticity threaded through it._

> [!IMPORTANT]
> grad / div / curl are not merely notation — each has an integral partner (the Fundamental Theorem of Calculus, the divergence theorem, Stokes' theorem). The differential equations a solver marches and the integral quantities an engineer measures — mass flow, lift, circulation — are two views of one object.

**See also:**

- [Math Foundations — dot & cross products behind ∇· and ∇×](math-foundations.md#vectors)
- [Circulation & Vorticity — where Γ = ∮ u·dl becomes lift](circulation.md#what-is-circulation)

Vector calculus of fluid fields: gradient, divergence, curl, Laplacian; the divergence and Stokes theorems.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967
- Auroux, D. (MIT), *18.02 Multivariable Calculus*, MIT OpenCourseWare (CC BY-NC-SA) — <https://ocw.mit.edu/courses/18-02-multivariable-calculus-fall-2007/>
- Wikipedia contributors, *Dot product & Cross product*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Dot_product>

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

#### Continuity, unpacked: what ∇·u = 0 really says

The compressible continuity equation keeps the ∂ρ/∂t term because density genuinely can pile up — that is literally what a sound wave or a shock is, air compressing and rarefying. But for low-speed flow density barely budges, ∂ρ/∂t → 0 and ρ factors out, leaving ∇·u = 0. Read that physically: the velocity field is divergence-free, so a fluid parcel keeps its volume as it moves. Whatever volume enters one face of a tiny box leaves the others — no squeezing, no expansion. The overwhelming majority of aerodynamics lives in this regime.

#### The material derivative D/Dt — acceleration you feel vs. acceleration at a POINT

Newton's F = ma is a statement about a PARCEL of matter, but we write our fields at fixed points in space (the Eulerian view — a probe bolted into the tunnel). The material derivative reconciles the two. Picture drifting down a river in a canoe holding a thermometer. Even if the river is perfectly STEADY (the temperature at every fixed point never changes, ∂T/∂t = 0), you still warm up as you drift from a shaded reach into a sunlit one. The change you feel is real, and it comes entirely from MOVING through a spatial gradient — the term u·∇T.

$$
\frac{D(\;)}{Dt} = \underbrace{\frac{\partial(\;)}{\partial t}}_{\text{local, at a point}} + \underbrace{(\mathbf{u}\cdot\nabla)(\;)}_{\text{convective, from drifting}}
$$

> D( )/Dt = ∂( )/∂t  (local, at a point)  +  (u·∇)( )  (convective, from drifting)

_The material (substantial) derivative: the rate of change following a fluid parcel. Apply it to u and you get the parcel's acceleration._

Apply it to the velocity itself and you get the acceleration that goes into F = ma: a = Du/Dt = ∂u/∂t + (u·∇)u. Over a wing in STEADY flow the first term is zero, yet a parcel still accelerates hugely as it rushes over the suction peak and decelerates toward the trailing edge — all of that is the convective term. That is precisely why a steady flow is not a static one.

#### Momentum, term by term

Now read the momentum equation ρ Du/Dt = −∇p + μ∇²u + ρg as a force balance on a unit volume of fluid: mass-times-acceleration on the left, the sum of forces on the right. Every term earns its place physically:

- ρ ∂u/∂t — UNSTEADY (local) inertia: the flow speeding up or slowing down in time at a fixed point. Nonzero only in unsteady flow — gusts, flutter, vortex shedding, a starting airfoil. Steady solvers drop it.
- ρ (u·∇)u — CONVECTIVE inertia: a parcel changing velocity because it is carried into a region where the velocity differs (accelerating over the suction peak). This is the NONLINEAR term — velocity multiplying its own gradient — and it is the source of essentially all the difficulty.
- −∇p — PRESSURE force: fluid is pushed from high pressure toward low. This is the force that turns the flow around a wing and, integrated over the surface, supplies most of the lift.
- μ∇²u — VISCOUS force: internal friction diffusing momentum from fast fluid into slow. It enforces no-slip at the wall, builds the boundary layer, and is the origin of skin-friction drag. μ is the dynamic viscosity.
- ρg — BODY force: gravity (or buoyancy, or an electromagnetic force). Utterly negligible for air over a wing; central for balloons, buoyant plumes and free convection.

CFD codes rarely solve the parcel form above; they solve the mathematically equivalent CONSERVATIVE (divergence) form, because it conserves momentum exactly on a finite grid and captures shocks correctly:

$$
\frac{\partial(\rho\mathbf{u})}{\partial t} + \nabla\cdot(\rho\,\mathbf{u}\otimes\mathbf{u}) = \nabla\cdot\boldsymbol{\sigma} + \rho\mathbf{g}
$$

> ∂(ρu)/∂t + ∇·(ρ u⊗u) = ∇·σ + ρg

_Conservative form. σ is the stress tensor (pressure + viscous), unpacked in the next section. This is the form OpenFOAM discretises._

> [!IMPORTANT]
> Kill the two hard parts — unsteadiness (∂/∂t = 0) and viscosity (μ = 0) — and for irrotational flow the whole momentum equation integrates once into Bernoulli's equation, p + ½ρ|u|² = const. Most of the intuitive aerodynamics you already know is that single collapse; the Euler-limit section does it carefully.

> **✎ Problem.** For air over a wing (chord L = 1 m, speed U = 50 m/s, kinematic viscosity ν = 1.5 × 10⁻⁵ m²/s), estimate the ratio of the convective inertia term to the viscous term. Which one dominates, and what does the ratio equal?
>
> **Given:** L = 1 m; U = 50 m/s; ν = μ/ρ = 1.5 × 10⁻⁵ m²/s
>
> **Hint:** Order-of-magnitude: convective ρ(u·∇)u ~ ρU²/L; viscous μ∇²u ~ μU/L². Take the ratio.

<details>
<summary>Show solution</summary>

ratio ≈ (ρU²/L) ÷ (μU/L²)
      = (ρU²/L) × L²/(μU)
      = ρUL/μ = UL/ν
      = (50 × 1) / (1.5 × 10⁻⁵)

**Answer:** ratio ≈ 3.3 × 10⁶ — inertia beats viscosity by millions to one. That ratio is the Reynolds number. Because viscosity is so outgunned, it can only matter in a paper-thin layer at the surface: the boundary layer.
</details>

**See also:**

- [Numerical Methods — how D/Dt is actually marched in time](numerical-methods.md#why-integrate)
- [The Boundary Layer — the thin region where μ∇²u finally wins](boundary-layer.md#prandtls-split)

Derivation of continuity and the Navier–Stokes momentum equation.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967
- Drela, M., *Flight Vehicle Aerodynamics*, MIT Press, 2014

## Stress, strain-rate & viscosity — where μ∇²u comes from

_The Cauchy stress tensor, the Newtonian law, and viscosity as the diffusion of momentum._

The momentum equation handed us a viscous term μ∇²u almost by sleight of hand. Where does it actually come from? From an honest accounting of the forces on a fluid parcel. The only way the surrounding fluid can push on a parcel (ignoring gravity) is across its faces — surface forces — and writing those down properly produces both the pressure term and the friction term.

#### Surface forces = the stress tensor σ

On any face of the parcel the neighbouring fluid exerts a force per unit area (a traction). It has a component perpendicular to the face (a normal stress — push or pull) and components along it (shear stresses — friction). Three faces, three force directions each, gives nine numbers: the Cauchy stress tensor σᵢⱼ, the force per area in direction i on the face whose normal points in direction j. The net surface force on the parcel per unit volume turns out to be its divergence, ∇·σ.

$$
\rho\frac{D\mathbf{u}}{Dt} = \nabla\cdot\boldsymbol{\sigma} + \rho\mathbf{g}
$$

> ρ Du/Dt = ∇·σ + ρg

_The most general momentum equation — true for any continuous material, fluid OR solid. All the physics of a particular material is hidden in what σ is._

Split the stress into the part a fluid carries even at rest and the part that only appears in motion: σ = −pI + τ. Here p is the thermodynamic pressure, I the identity (so −pI is an equal inward push on every face — isotropic pressure), and τ is the deviatoric or viscous stress, everything left over. At rest τ = 0, σ = −pI, and you recover hydrostatics. Motion switches τ on.

$$
\sigma_{ij} = -p\,\delta_{ij} + \tau_{ij}
$$

> σᵢⱼ = −p δᵢⱼ + τᵢⱼ    (pressure part + viscous part)

#### The Newtonian constitutive law

What sets τ? Newton's hypothesis — verified for air and water to extraordinary accuracy — is that the viscous stress is LINEAR in the strain rate, i.e. in how fast neighbouring fluid is being sheared and stretched (the symmetric part of the velocity gradient ∇u). The proportionality constant is the dynamic viscosity μ. Fluids that obey this are called Newtonian; blood, ketchup and molten polymers are not, but the air over every airfoil is.

$$
\tau_{ij} = \mu\left(\frac{\partial u_i}{\partial x_j} + \frac{\partial u_j}{\partial x_i}\right) - \tfrac{2}{3}\mu(\nabla\cdot\mathbf{u})\,\delta_{ij}
$$

> τᵢⱼ = μ(∂uᵢ/∂xⱼ + ∂uⱼ/∂xᵢ) − (2/3)μ(∇·u)δᵢⱼ

_The Newtonian viscous stress. Incompressible flow has ∇·u = 0, so the last term vanishes and τᵢⱼ = μ(∂uᵢ/∂xⱼ + ∂uⱼ/∂xᵢ)._

Substitute σ = −pI + τ with this Newtonian τ (constant μ, incompressible) back into ρ Du/Dt = ∇·σ + ρg, and the divergence of the stress becomes exactly −∇p + μ∇²u. That is the origin of the viscous Laplacian: it is the divergence of a strain-rate-proportional stress. Momentum diffuses through the fluid in precisely the same mathematical way heat diffuses through a bar.

```text
   simple shear:  faster fluid above drags slower fluid below
   u(y) →→→→→→→→→→→→→→→→   fast
        →→→→→→→→→→→→
        →→→→→→→→        τ = μ du/dy  (stress ∝ gradient)
        →→→→
   ─────────────────────  wall  (u = 0, no-slip)
```

_The one-dimensional case: viscous shear stress is μ times the velocity gradient. Steeper gradient ⇒ more friction._

#### Viscosity is momentum diffusivity

Why does faster fluid drag slower fluid at all? Molecules wander across the shear layer, carrying their momentum with them: fast-side molecules stray down and speed up the slow side, slow-side molecules stray up and retard the fast side. The net effect is a diffusion of momentum down the velocity gradient — and μ (more precisely ν = μ/ρ, the kinematic viscosity) is literally its diffusion coefficient, with units of m²/s, the same units as thermal diffusivity.

$$
\nu = \frac{\mu}{\rho}\;;\quad \mu_{\text{air}}\approx 1.8\times10^{-5}\ \mathrm{Pa\,s},\ \ \nu_{\text{air}}\approx 1.5\times10^{-5}\ \mathrm{m^2/s}
$$

> ν = μ/ρ  ;   μ_air ≈ 1.8×10⁻⁵ Pa·s,   ν_air ≈ 1.5×10⁻⁵ m²/s

That tiny ν is the whole reason high-Reynolds flows have thin boundary layers: momentum simply cannot diffuse far sideways in the short time a parcel spends passing the chord. Viscosity is not weak — it is just slow to spread.

> [!NOTE]
> AeroTUI connection: XFOIL's viscous solution is exactly this stress law, reduced by Prandtl to a thin layer. The skin-friction coefficient Cf it reports is the WALL value of τ made dimensionless, Cf = τ_wall / (½ρU²). The Cf sparkline in the boundary-layer panel is this shear stress traced along the surface.

> **✎ Problem.** In a laminar boundary layer the edge velocity is Uₑ = 30 m/s and the layer is δ ≈ 1 mm thick. Estimate the wall shear stress τ_w and the local skin-friction coefficient Cf. (μ = 1.8 × 10⁻⁵ Pa·s, ρ = 1.2 kg/m³.)
>
> **Given:** Uₑ = 30 m/s; δ ≈ 1 mm = 0.001 m; μ = 1.8 × 10⁻⁵ Pa·s; ρ = 1.2 kg/m³
>
> **Hint:** Approximate the near-wall gradient as du/dy ≈ Uₑ/δ, then τ_w = μ du/dy and Cf = τ_w / (½ρUₑ²).

<details>
<summary>Show solution</summary>

du/dy ≈ Uₑ/δ = 30 / 0.001 = 3 × 10⁴ s⁻¹
τ_w = μ du/dy = (1.8 × 10⁻⁵)(3 × 10⁴) = 0.54 Pa
½ρUₑ² = 0.5 × 1.2 × 30² = 540 Pa
Cf = 0.54 / 540

**Answer:** τ_w ≈ 0.5 Pa and Cf ≈ 1 × 10⁻³. The shear stress is a thousand times smaller than the dynamic pressure — friction is a subtle effect — yet integrated over a whole wing it is a large share of the drag. That 10⁻³ is exactly the order XFOIL reports for Cf.
</details>

**See also:**

- [The Boundary Layer — the thin region this stress law dominates](boundary-layer.md#prandtls-equations)
- [Math Foundations — index notation for σᵢⱼ, τᵢⱼ](math-foundations.md#einstein-notation)

Cauchy stress, the Newtonian constitutive relation, and viscosity as momentum diffusion.

- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967
- Schlichting, H. & Gersten, K., *Boundary-Layer Theory*, Springer, 2017 (9th ed.)
- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)

## Conservation of energy — the third ledger

_The first law for a fluid parcel: internal + kinetic energy, pressure & viscous work, heat conduction — and when you can ignore it._

Mass gave us continuity; momentum gave us Navier–Stokes. Nature conserves a third thing — energy — and it carries a third ledger. For slow, cool air you can usually ignore it, but that is a privilege you earn by staying subsonic, not a free lunch. Here is the full statement and the fine print.

#### The first law for a moving parcel

A fluid parcel carries internal energy e (thermal, essentially proportional to temperature) plus kinetic energy ½|u|². The first law of thermodynamics says the total can change only by work done ON the parcel by the stresses on its faces (pressure work + viscous work), plus heat conducted in across those faces, plus any heat generated inside (radiation or chemistry — zero for us). Written as a conservation law, that is the energy equation:

$$
\frac{\partial}{\partial t}\!\left[\rho\!\left(e+\tfrac{1}{2}|\mathbf{u}|^2\right)\right] + \nabla\cdot\!\left[\rho\mathbf{u}\!\left(e+\tfrac{1}{2}|\mathbf{u}|^2\right)\right] = -\nabla\cdot(p\mathbf{u}) + \nabla\cdot(\boldsymbol{\tau}\cdot\mathbf{u}) + \nabla\cdot(k\nabla T)
$$

> ∂/∂t[ρ(e + ½|u|²)] + ∇·[ρu(e + ½|u|²)] = −∇·(pu) + ∇·(τ·u) + ∇·(k∇T)

_Total-energy conservation (body-force work dropped for air). Every term is a rate of energy per unit volume._

- ∂/∂t[ρ(e+½|u|²)] — rate of change of total (internal + kinetic) energy stored in the parcel.
- ∇·[ρu(e+½|u|²)] — total energy carried in and out by the flow (convection).
- −∇·(pu) — rate of work done by pressure as the fluid compresses or expands (the p dV work of thermodynamics).
- ∇·(τ·u) — rate of work done by viscous stresses; part is recoverable, part is the irreversible heating called dissipation.
- ∇·(k∇T) — heat conducted through the fluid (Fourier's law); k is the thermal conductivity.

#### Fourier's law and viscous dissipation

Two pieces of physics fill in the energy equation. Fourier's law says heat flows down temperature gradients, q = −k∇T. And viscous dissipation Φ = τ:∇u is the rate at which friction irreversibly turns organized motion into heat; the second law of thermodynamics guarantees Φ ≥ 0. It is negligible at low speed but grows with the square of velocity, which is why high-speed boundary layers heat up and re-entry vehicles glow.

$$
\mathbf{q} = -k\nabla T \qquad \Phi = \boldsymbol{\tau}:\nabla\mathbf{u} \ge 0
$$

> q = −k∇T   (Fourier)      Φ = τ : ∇u ≥ 0   (dissipation — always heats)

#### Closing the system: six equations for six unknowns

Now the bookkeeping balances. The unknown fields are ρ, the three velocity components (u, v, w), pressure p, and temperature T — six numbers at each point (internal energy e is not independent; thermodynamics ties it to T). The equations are continuity (1) + momentum (3) + energy (1) = five. The sixth is the EQUATION of STATE plus a caloric relation — for a perfect gas, p = ρRT and e = cᵥT. Six equations, six unknowns: the system is CLOSED. This complete set is the compressible Navier–Stokes–Fourier system, the true governing equations of a gas.

$$
p = \rho R T,\qquad e = c_v T \qquad\Rightarrow\qquad \text{6 eqns} = \text{6 unknowns}\;(\rho,u,v,w,p,T)
$$

> p = ρRT,   e = cᵥT     ⇒     6 equations = 6 unknowns (ρ, u, v, w, p, T)

_The thermodynamic closure. Without it the fluid equations have more unknowns than equations and cannot be solved._

> [!IMPORTANT]
> The great gift of low speed: below about Mach 0.3 density is essentially constant, temperature variations are tiny, and the energy equation DECOUPLES — you can solve continuity + momentum alone for u and p, never touching e or T. Incompressible aerodynamics is just the compressible system with the thermodynamics switched off.

> [!TIP]
> AeroTUI connection: this decoupling is the whole reason XFOIL and NeuralFoil are fast — they never solve the energy equation. Turn on Mach (the compressibility inputs, or :set sweep mach) and density and temperature re-couple through the equation of state; that is the physics the Compressibility module picks up.

**See also:**

- [Compressibility & Mach — when energy re-couples to the flow](compressibility.md#mach)
- [CFD & Turbulence — solving the full coupled set numerically](cfd-theory.md#rans)

Conservation of energy for a fluid, Fourier conduction, dissipation, and thermodynamic closure.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Versteeg, H. K. & Malalasekera, W., *An Introduction to Computational Fluid Dynamics: The Finite Volume Method*, Pearson, 2007 (2nd ed.)
- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967

## Boundary conditions — no PDE means anything without them

_No-slip at the wall, no-penetration, the far field, and the Kutta condition: the constraints that pick the one real flow._

A partial differential equation on its own has infinitely many solutions; the boundary conditions are what select the single flow that actually happens. Feed a perfect solver the wrong boundary conditions and it will compute a flawless, beautiful, wrong answer. For flow over an airfoil, four conditions do the work.

#### No-slip: the wall grabs the air

At a solid surface the fluid velocity equals the surface's velocity — zero for a stationary wall. Crucially this includes the TANGENTIAL component: the air does not merely fail to pass through the wall, it fails to slide along it. Molecules striking the surface accommodate to it — they linger and re-emit with the wall's average velocity — so the fluid in contact is dragged to rest. This experimental fact is the no-slip condition.

$$
\mathbf{u} = \mathbf{u}_{\text{wall}} = \mathbf{0}\quad\text{on a stationary surface (no-slip)}
$$

> u = u_wall = 0   on a stationary surface   (no-slip)

No-slip is the most consequential boundary condition in all of aerodynamics. The free stream races past at U while the wall demands zero, so a thin region of intense shear must bridge them — the boundary layer. Every bit of skin-friction drag, every viscous separation and stall, every transition-to-turbulence event descends from these three letters. Take away no-slip and there would be no drag and no boundary layer at all.

```text
   free stream  U  →→→→→→→→→→→→→→→→→→→→
                     →→→→→→→→→→→→→→
   boundary        →→→→→→→→→→               velocity must bridge
   layer          →→→→→→                    U  down to  0
                 →→→                        across a thin layer
   ═══════════════════════════════  wall,  u = 0  (no-slip)
```

_No-slip forces the velocity from the free-stream value down to zero at the wall — the boundary-layer profile._

#### No-penetration: the inviscid wall

If you drop viscosity (the Euler equations), the equations lose a derivative and can no longer enforce the tangential condition — you would over-constrain them. You keep only no-penetration: the flow cannot pass through a solid surface, so the normal velocity vanishes and the flow is tangent to the body. This weaker condition is what panel methods and inviscid CFD impose.

$$
\mathbf{u}\cdot\hat{\mathbf{n}} = 0 \quad\text{on the surface (inviscid: flow is tangent)}
$$

> u·n̂ = 0   on the surface   (inviscid: flow is tangent to the body)

#### Far-field and initial conditions

Far from the body the flow must return to the undisturbed free stream: u → U∞ and p → p∞ at infinity (for a lifting body the disturbance decays like a vortex, so the far-field must be applied with care or placed far away). And every UNSTEADY problem also needs an initial condition — the entire field specified at t = 0. Steady solvers sidestep this by seeking only the final state.

#### The Kutta condition: a boundary condition nature adds

Here is a subtlety that decides whether your wing lifts at all. Purely inviscid theory does not fix the circulation around an airfoil — infinitely many inviscid flows satisfy tangency, each with a different circulation and hence a different lift. Real viscosity refuses to let the flow whip around the sharp trailing edge (that would demand infinite velocity), forcing it to leave the two surfaces smoothly and meet at the edge. That physical requirement — the Kutta condition — picks out the one circulation, and therefore the lift. XFOIL and every panel method impose it explicitly.

> [!IMPORTANT]
> The Kutta condition is viscosity's fingerprint smuggled into an inviscid model. Inviscid math cannot choose the lift by itself; we hand it one viscous fact — the flow leaves the trailing edge smoothly — and out drops the circulation. Lift is a viscous phenomenon wearing an inviscid costume.

> [!TIP]
> AeroTUI connection: no-slip is why XFOIL couples an inviscid panel solution to a boundary-layer solution rather than solving one field; the Kutta condition is baked into its panel-influence matrix. Open the Cp view and look at the trailing edge — the upper and lower pressures meeting smoothly there is the Kutta condition on screen.

**See also:**

- [The Boundary Layer — the direct child of no-slip](boundary-layer.md#prandtls-split)
- [How a Wing Makes Lift — the Kutta condition in the lift story](how-wings-lift.md#reconcile)
- [Circulation & Vorticity — how Kutta fixes Γ](circulation.md#kutta-condition)

No-slip, no-penetration, far-field and the Kutta condition.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989
- Batchelor, G. K., *An Introduction to Fluid Dynamics*, Cambridge University Press, 1967

## The Reynolds number: the one number that rules them all

_Re = inertia ÷ viscosity sets whether flow is gentle, turbulent, or separating._

Non-dimensionalise Navier–Stokes (scale lengths by a chord L, speeds by U) and a single group falls out in front of the viscous term. Its inverse is the Reynolds number — the ratio of inertial forces to viscous forces:

$$
\mathrm{Re} = \frac{\rho U L}{\mu} = \frac{U L}{\nu} = \frac{\text{inertia}}{\text{viscosity}}
$$

> Re = ρUL/μ = UL/ν = inertia / viscosity

Two flows with the same shape and the same Re are dynamically identical — this is why a wind-tunnel model at matched Re predicts the full-scale aircraft. Re also tells you which physics dominates: at low Re viscosity smooths everything (a fly's world, model airplanes); at high Re inertia wins and thin shear layers, transition and turbulence appear (airliners).

![Satellite photo: a long train of alternating cloud vortices (a von Karman vortex street) streaming downwind from Alejandro Selkirk Island in the Pacific.](../../src/learn/assets/von-karman-vortex-street-nasa-pd.png)

_The same instability at planetary scale: clouds shed a von Karman vortex street downwind of an island — real, high-Reynolds separated flow past a bluff body. Press d for full-screen._

<sub>NASA — public domain (Landsat / NASA Earth Observatory, Wikimedia Commons).</sub>

![Same cylinder, two Reynolds numbers. Low Re: viscosity dominates, the flow stays smooth and attached. High Re: inertia dominates, the flow separates into a turbulent (von Kármán) wake.](diagrams/reynolds.png)

_Same cylinder, two Reynolds numbers. Low Re: viscosity dominates, the flow stays smooth and attached. High Re: inertia dominates, the flow separates into a turbulent (von Kármán) wake._

<details>
<summary>ASCII version</summary>

```text
   LOW Re  (viscous wins)            HIGH Re  (inertia wins)
   ----________----                  --------___
   ---(  O  )---  smooth     -----( O ) ° o ° o  vortex wake
   ----________----      attached     --------___
   wraps the body cleanly      separates -> turbulent wake

   Re = ρ U L / μ = inertia / viscosity
```
</details>

- Re ≈ 10⁵ — model gliders, drones: laminar, fragile, separation bubbles matter most.
- Re ≈ 10⁶ — general aviation, sailplanes: AeroTUI's default 1M.
- Re ≈ 10⁷ — airliners: thin turbulent boundary layers, skin friction dominates.

> [!TIP]
> Try it: in AeroTUI run a Reynolds sweep — :set sweep re then :polar — and watch L/D climb as Re rises. You are watching the viscous term lose ground to inertia.

#### Two clocks: the timescale view of Re

There is a second, equally useful way to read the Reynolds number: as a race between two clocks. A disturbance is swept past the chord in a convective time t_conv ≈ L/U. Viscosity, meanwhile, would take a diffusion time t_visc ≈ L²/ν to spread its influence across that same distance. Their ratio is exactly Re — so a large Re means viscosity is far too slow to reach across the flow before the flow has already moved on, and it is confined to a thin layer at the wall.

$$
\mathrm{Re} = \frac{t_{\text{visc}}}{t_{\text{conv}}} = \frac{L^2/\nu}{L/U} = \frac{UL}{\nu}
$$

> Re = t_visc / t_conv = (L²/ν) / (L/U) = UL/ν

_Re as a ratio of timescales: how long viscosity needs to act vs. how long the flow gives it._

This is why the same equations produce such different-looking flows at different Re, and why Re — not raw speed or size — is the right axis for the whole subject. Double the chord and halve the speed and, at fixed Re, you recover the identical non-dimensional flow: the same Cl, the same Cd, the same pressure distribution. That principle, dynamic similarity, is what lets a small model stand in for a full-scale aircraft.

> **✎ Problem.** A wing of chord 1.6 m flies at U = 60 m/s. You test a 1/8-scale model in a wind tunnel using the same air (same ρ and ν). What tunnel speed matches the Reynolds number — and what goes wrong?
>
> **Given:** full-scale chord L = 1.6 m; flight speed U = 60 m/s; model scale 1/8, so L_model = 0.2 m; same air (ρ, ν unchanged)
>
> **Hint:** Dynamic similarity needs Re_model = Re_full, i.e. U_m L_m = U_f L_f. Solve for U_m, then compute its Mach number.

<details>
<summary>Show solution</summary>

Re match:  U_m L_m / ν = U_f L_f / ν  ⇒  U_m = U_f (L_f / L_m)
U_m = 60 × (1.6 / 0.2) = 60 × 8
U_m = 480 m/s   →   Mach ≈ 480 / 340 ≈ 1.4

**Answer:** 480 m/s — but that is Mach ≈ 1.4, supersonic, so you would violate MACH similarity even while matching Reynolds. This is the classic wind-tunnel bind: real tunnels instead raise the density (pressurised or cryogenic tunnels) to hit full-scale Re at a sane, subsonic speed. Re similarity is easy to write and hard to satisfy.
</details>

> [!NOTE]
> That Reynolds-versus-Mach conflict is a big reason CFD is attractive: in AeroTUI's CFD tab (or any solver) you dial Reynolds and Mach INDEPENDENTLY, with no tunnel to fight — something no single physical experiment can do.

**See also:**

- [The Boundary Layer — where Re decides laminar vs. turbulent](boundary-layer.md#laminar-turbulent)
- [Compressibility & Mach — the OTHER similarity number](compressibility.md#mach)

Reynolds number, dynamic similarity, and flow regimes.

- Anderson, J. D., *Fundamentals of Aerodynamics*, McGraw-Hill, 2017 (6th ed.)
- Schlichting, H. & Gersten, K., *Boundary-Layer Theory*, Springer, 2017 (9th ed.)

## Why we can't just solve it — the ladder of approximations

_It's not laziness: even the 'exact' models are infeasible, so every engine is a deliberate approximation._

We have the exact equations. We almost never solve them exactly — and it is worth understanding that this is forced on us, not a shortcut. Even the mathematicians don't fully understand these equations:

> In practice, these equations are too difficult to solve analytically.
>
> — NASA Glenn Research Center, Beginner's Guide to Aeronautics — Navier-Stokes Equations  
> <https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/navier-strokes-equation/>

> Understanding the Navier–Stokes equations is considered to be the first step to understanding the elusive phenomenon of turbulence.
>
> — Wikipedia, “Navier–Stokes existence and smoothness” (CC BY-SA 4.0)  
> <https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_existence_and_smoothness>

Whether smooth 3-D solutions even always exist is an open problem — one of the Clay Mathematics Institute's seven Millennium Prize problems, worth $1,000,000. We compute flows over wings every day with a theory whose basic well-posedness is unproven.

#### Why not just simulate the molecules? (or the atoms, or the quarks)

A fair question: if the continuum model is an approximation, why not drop to something more fundamental — track every molecule (molecular dynamics), or go fully first-principles with quantum mechanics? Because the numbers are absurd. That cubic meter of air holds ~2.5 × 10²⁵ molecules; following each through ~10⁹ collisions per second is beyond any computer that will ever exist, and quantum-mechanical electronic-structure cost grows so steeply with particle count that even a microgram of air is hopeless. We don't avoid fundamental physics out of ignorance — we avoid it because the runtime would exceed the age of the universe.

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

#### So we climb down a ladder of approximations

Each rung throws away physics we can't afford in exchange for speed — and each rung is an engine in this app. From most-fundamental/slowest to most-approximate/fastest:

- Molecular dynamics — keeps every molecule, drops nothing; computationally impossible for air.
- DNS — keeps every eddy, drops the molecules; cost ~Re³ (years per flow). Not in any design tool.
- RANS CFD — keeps the mean flow plus a turbulence model, drops the eddies; minutes per point (the CFD tab, OpenFOAM).
- Boundary layer + inviscid coupling — keeps a thin viscous skin on an inviscid outer flow; ~100 ms (XFOIL viscous, e^N transition).
- Potential flow / panel methods — keeps only the irrotational outer field, drops all viscosity; ~ms (XFOIL's inviscid core).
- ML surrogate — the physics is learned from thousands of solved cases; ~1 ms (NeuralFoil).

![The approximation ladder. AeroTUI lets you stand on any rung and feel the speed/fidelity trade directly.](diagrams/approxLadder.png)

_The approximation ladder. AeroTUI lets you stand on any rung and feel the speed/fidelity trade directly._

<details>
<summary>ASCII version</summary>

```text
  cost
   ^  DNS          resolve every eddy      years
   |  RANS CFD     model the turbulence    minutes  CFD tab
   |  BL + panel   thin viscous skin       ~100 ms  XFOIL
   |  potential    all viscosity dropped   ~ms      XFOIL inv.
   |  ML surrogate physics learned from    ~1 ms    NeuralFoil
   |               solved XFOIL cases
   +---------------------------------> faster, more approximate
```
</details>

> [!NOTE]
> Prandtl's 1904 boundary-layer idea — split the flow into a thin viscous skin and an inviscid outside — is arguably the single most important act of physical approximation in the subject. It made viscous aerodynamics computable decades before computers.

> [!TIP]
> Feel the ladder yourself: analyze the same airfoil with NeuralFoil (n), XFOIL (x), and the CFD tab — same wing, three rungs, milliseconds vs minutes. The differences are the approximations.

**Learn more:**

- [NASA — Navier-Stokes Equations](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/navier-strokes-equation/) — the equations, plainly
- [Clay Institute — Navier–Stokes existence & smoothness](https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_existence_and_smoothness) — the $1M open problem
- [Wikipedia — Direct numerical simulation](https://en.wikipedia.org/wiki/Direct_numerical_simulation) — why DNS is infeasible
- [MIT OCW 16.100 Aerodynamics](https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/) — full free course (panel methods, BL, lifting line)

**See also:**

- [CFD & Turbulence — the RANS rung in detail](cfd-theory.md#rans)
- [The Boundary Layer — Prandtl's rung that made it tractable](boundary-layer.md#prandtls-equations)
- [Numerical Methods — how the equations are actually marched](numerical-methods.md#why-integrate)

The approximation hierarchy from molecular dynamics down to ML surrogates.

- NASA Glenn Research Center, *Beginner's Guide to Aeronautics — Navier-Stokes Equations*, NASA GRC — <https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/navier-strokes-equation/>
- Wikipedia contributors, *Navier–Stokes existence and smoothness*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Navier%E2%80%93Stokes_existence_and_smoothness>
- Wikipedia contributors, *Direct numerical simulation*, Wikipedia (CC BY-SA 4.0) — <https://en.wikipedia.org/wiki/Direct_numerical_simulation>
- Prandtl, L., *Über Flüssigkeitsbewegung bei sehr kleiner Reibung*, 3rd Intl. Math. Congress, Heidelberg, 1904
- Drela, M., *XFOIL: An Analysis and Design System for Low Reynolds Number Airfoils*, Springer, Low Reynolds Number Aerodynamics, 1989
- Drela, M. & Darmofal, D., *16.100 Aerodynamics (lecture notes)*, MIT OpenCourseWare (CC BY-NC-SA 4.0), 2005 — <https://ocw.mit.edu/courses/16-100-aerodynamics-fall-2005/>
