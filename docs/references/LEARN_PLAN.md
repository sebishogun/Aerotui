# Learn curriculum — build plan & quotation map

How the in-app **Learn** course (`src/learn/`) maps onto the bundled sources
(`./README.md`). Each planned section lists its anchor sources and the verbatim
quotations to surface (always attributed, via the `quote`/`citation` blocks).
Shipped sections are ticked; the rest are the build queue.

## Module 1 — The Governing Equations  *(why flight is hard)*
- [x] Air as a fluid (continuum)
- [x] The del operator ∇ (grad/div/curl/Laplacian) — with ASCII diagrams
- [x] Conservation laws → Navier–Stokes
- [x] The Reynolds number
- [ ] **Why we can't just solve it — the approximation ladder & why not quantum mechanics**
  - NASA: *"In practice, these equations are too difficult to solve analytically."* — NASA GRC, *Navier-Stokes Equations*.
  - Clay/Wikipedia: existence & smoothness is unproven; *"Understanding the Navier–Stokes equations is considered to be the first step to understanding … turbulence."* ($1,000,000 Millennium Prize). — *Navier–Stokes existence and smoothness*, Wikipedia.
  - DNS cost: grid points `N ≳ Re^(9/4)`, work `~ Re³`; *"the computational resources required by a DNS would exceed the capacity of the most powerful computers currently available."* — *Direct numerical simulation*, Wikipedia.
  - The ladder: molecular dynamics / DSMC (~10²⁵ molecules) → DNS (Re³) → RANS → BL-coupled inviscid → potential flow → ML surrogate. Each a deliberate approximation.

## Module 2 — How a Wing Makes Lift
- [x] The equal-transit myth — NASA: Wright brothers' thin curved plates have equal path lengths yet lift; *"the most popular incorrect theory of lift arises from a mis-application of Bernoulli's equation."* — NASA GRC, *Incorrect Lift Theory*.
- [x] When Bernoulli is / isn't valid (along vs across streamlines; irrotational; Crocco)
- [x] Cambridge way (streamline curvature + circulation; Kutta–Joukowski)
- [x] NASA way (flow turning + Newton)
- [x] They're the same physics (+ Coandă scope)

## Module 3 — The Boundary Layer & Viscosity  *(queued)*
- Prandtl 1904 split; *"divides the flow field into two areas: one inside the boundary layer, dominated by viscosity … and one outside … where viscosity can be neglected."* — *Boundary layer*, Wikipedia.
- Displacement/momentum thickness, laminar vs turbulent, separation & stall, the e^N transition model (ties to AeroTUI's BL panel).

## Module 4 — Numerical Methods  *(queued)*
- Runge–Kutta: *"the next value is determined by the present value plus the weighted average of four increments."* RK4, O(h⁴). — *Runge–Kutta methods*, Wikipedia. Tie to BL marching / time integration.

## Module 5 — Compressibility  *(queued)*
- Mach, critical Mach, Prandtl–Glauert / Karman–Tsien (ties to AeroTUI `:crit`), shocks.

## Module 6 — CFD & Turbulence  *(queued)*
- RANS averaging + closure (k-ω SST); finite-volume discretization; why minutes-per-point. Sources: *RANS equations*, *Computational fluid dynamics*, Wikipedia. Tie to the CFD tab.

## Module 7 — Wind-Turbine Design  *(queued — applied)*
- Momentum/actuator-disk + blade-element → BEM; Betz limit *Cp ≤ 16/27 ≈ 0.593* (*Betz's law*, *Blade element momentum theory*, Wikipedia); airfoil selection for turbines; an AeroTUI worked test case.

## Module 8 — Optimization  *(queued — applied)*
- Genetic algorithms: *"biologically inspired operators such as selection, crossover, and mutation"*; escape local optima; NASA ST5 evolved antenna. — *Genetic algorithm*, Wikipedia. Applied to turbine/airfoil shape.

## Tool manuals  *(queued — one section each)*
XFOIL (Fortran; +load-selected-airfoil into a real XFOIL session), NeuralFoil
(Python/JAX), VSPAERO/OpenVSP (C++), OpenFOAM/CFD (C++), CalculiX FEA (Fortran/C),
Git — each: what it achieves, language, speed/fidelity, the 90/10 command set, then
full capability.

## Curated external links per topic
Surfaced in-app via a `links` block: the bundled Wikipedia/NASA/MIT-OCW pages plus
MIT OCW 16.100, the canonical texts (Anderson/Drela/Batchelor/Schlichting), and the
arXiv equal-transit paper. See `./README.md` for the full attributed list.
