# CFD & Turbulence

> Solving the equations on a mesh — and modelling what you can't resolve

_advanced · 12 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## From equations to a grid — discretisation

_Chop the flow into millions of little cells and enforce conservation in each._

We can't solve Navier–Stokes as continuous functions, so CFD replaces the continuum with a finite mesh — millions of small cells — and enforces the conservation laws (mass, momentum, energy) in each cell as algebraic balances. The dominant approach in aerodynamics is the Finite Volume Method: for every cell, what flows in across the faces must equal what accumulates inside plus what flows out. Solve the resulting giant system, iterate until the residuals fall.

![A body-fitted CFD mesh: cells are packed tightly at the surface (to resolve the thin boundary layer) and coarsen toward the far field.](diagrams/mesh.png)

_A body-fitted CFD mesh: cells are packed tightly at the surface (to resolve the thin boundary layer) and coarsen toward the far field._

<details>
<summary>ASCII version</summary>

```text
   far field (coarse cells)
     ___________________________
    /  /  /  |  |  |  \  \  \     
   |  |  | ╭───────────╮ |  |  |  
   |  |  |(   airfoil   )|  |  |   ← cells clustered tightly
   |  |  | ╰───────────╯ |  |  |     at the wall to resolve
    \  \  \  |  |  |  /  /  /        the boundary layer
  fine near the wall, coarse far away
```
</details>

The mesh IS the model's resolution. Too coarse near the wall and you miss the boundary layer; too fine everywhere and you can't afford it. Mesh generation is a craft of its own — and the reason a CFD run is minutes, not milliseconds.

Finite-volume discretisation and meshing.

- Versteeg, H. K. & Malalasekera, W., *An Introduction to Computational Fluid Dynamics: The Finite Volume Method*, Pearson, 2007

## Turbulence & RANS — modelling what you can't resolve

_Average out the eddies, then model their effect with a turbulence model (k-ω SST)._

Resolving every turbulent eddy directly (DNS) is impossible at flight Reynolds numbers (recall the approximation ladder — cost ~Re³). So engineering CFD does something clever and slightly dishonest: it solves for the MEAN flow only, by time-averaging the Navier–Stokes equations. The averaging produces extra unknown stress terms (the Reynolds stresses) that represent the eddies' net effect:

$$
\rho\,\overline{u_j}\frac{\partial \overline{u_i}}{\partial x_j} = -\frac{\partial \overline{p}}{\partial x_i} + \frac{\partial}{\partial x_j}\Big(\mu\frac{\partial \overline{u_i}}{\partial x_j} - \rho\,\overline{u_i' u_j'}\Big)
$$

> RANS:  mean-flow momentum + an extra term  −ρ·⟨u′ᵢu′ⱼ⟩  (the Reynolds stresses)

_Reynolds-Averaged Navier–Stokes. The overbar is a time average; the new −ρ⟨u′u′⟩ term is unknown and must be modelled._

Those Reynolds stresses are unknown — the famous CLOSURE PROBLEM. A turbulence model invents equations for them. The workhorse for airfoils/wings is k-ω SST (Menter), which blends two models to behave well both near the wall and in the free stream. It's a model, not truth — but a well-calibrated, enormously useful one. This is what AeroTUI's CFD tab runs (steady RANS, k-ω SST, via OpenFOAM).

> [!WARNING]
> Honesty about CFD: the answer is only as good as the mesh and the turbulence model. 'A CFD result' is not a measurement — it's a model with knobs. Treat it as informative, validate against data when you can.

**Learn more:**

- [Wikipedia — Computational fluid dynamics](https://en.wikipedia.org/wiki/Computational_fluid_dynamics)
- [Wikipedia — RANS equations](https://en.wikipedia.org/wiki/Reynolds-averaged_Navier%E2%80%93Stokes_equations)
- [Wikipedia — Turbulence modeling (k-ω SST)](https://en.wikipedia.org/wiki/Turbulence_modeling)

**See also:**

- [Governing Equations — the approximation ladder RANS sits on](governing-equations.md#why-hard)
- [The Boundary Layer — what RANS models near the wall](boundary-layer.md#laminar-turbulent)
- [Math Foundations — the index notation RANS is written in](math-foundations.md#einstein-notation)

RANS averaging, the closure problem, and turbulence models.

- Versteeg, H. K. & Malalasekera, W., *An Introduction to Computational Fluid Dynamics: The Finite Volume Method*, Pearson, 2007
