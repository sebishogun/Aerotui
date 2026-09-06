# The Tools — what they are, who made them, what they actually do

AeroTUI is mostly a nice front-end. The actual aerodynamics is done by a small set
of serious, decades-old tools. You should know what they are, because the front-end
is replaceable and the tools are not. This is the honest version: what each one
computes, what method it uses, what it costs, and when to reach for it.

A note on fidelity before we start. There is a ladder, and every rung trades
accuracy for time:

| Tool | Method | Time/point | Resolves |
|------|--------|-----------|----------|
| NeuralFoil | trained neural net | ~1 ms | what XFOIL would have said |
| XFOIL | panel + integral BL | 50–500 ms | attached & mildly separated flow |
| OpenFOAM (RANS) | finite-volume Navier-Stokes | minutes | separation, stall, wake |

Nobody uses the expensive tool when the cheap one will do. You explore with
NeuralFoil, you check with XFOIL, you confirm the hard cases with OpenFOAM. Knowing
which rung you're on is half of doing this competently.

---

## XFOIL

**What it is.** A program for the analysis and design of subsonic airfoils, written
by **Mark Drela at MIT**, first released in 1986 and still the standard tool taught
in university aero courses worldwide. It is written in **Fortran**. It is a few
thousand lines of extremely dense, extremely fast, extremely well-validated
numerics, and it has outlived every GUI anyone ever bolted onto it.

**What it computes.** Given an airfoil, an angle of attack (or a target Cl), a
Reynolds number, and a Mach number, it returns the lift, drag, and moment
coefficients, the full surface pressure distribution (Cp), and the state of the
boundary layer (where the flow transitions from laminar to turbulent, where it
separates).

**The method, concretely.**

1. **Inviscid panel method.** The airfoil contour is divided into ~120–160 flat
   panels. Each panel carries a vortex sheet of unknown, linearly-varying strength.
   The "flow does not penetrate the surface" condition at each panel, plus a Kutta
   condition at the trailing edge, gives a dense linear system `A·γ = b`. Solve it
   once (an LU factorization) and you have the inviscid flow around the airfoil —
   the pressure distribution you'd get if air had no viscosity.

2. **Viscous boundary layer.** Real air is viscous, and the thin layer near the
   surface is where drag and stall live. XFOIL marches a set of **integral
   boundary-layer equations** along the surface, tracking the momentum thickness
   and shape factor. It predicts **transition** (laminar → turbulent) with an
   **e^N envelope method** — amplify the natural instabilities and call it
   turbulent when they've grown by a factor of e^N (N≈9 for a clean wind tunnel;
   you set this as `Ncrit`). It predicts **separation** when the boundary layer can
   no longer hold against the adverse pressure gradient.

3. **The coupling.** Here's the part that makes XFOIL XFOIL. The boundary layer
   isn't a passive add-on — it thickens the *effective* shape of the airfoil
   (displacement thickness), which changes the inviscid flow, which changes the
   boundary layer. XFOIL solves the inviscid and viscous problems **simultaneously**,
   Newton-iterating the coupled system until it stops changing. This strong coupling
   is why it can handle mild separation that simpler codes choke on — and why it
   sometimes **fails to converge** near stall, where the real flow is genuinely
   unsteady and a steady solver has nothing to converge *to*.

**When to use it.** Anytime you want a trustworthy 2D answer and you have half a
second. It is the reference. When NeuralFoil and XFOIL disagree, XFOIL is usually
right (NeuralFoil was trained to imitate it). When XFOIL won't converge, that's
information: the flow is doing something a steady viscous-inviscid code can't
capture, and you should reach for CFD.

**Why Fortran.** Because in 1986 Fortran was *the* language for array-heavy
numerics, the compilers were excellent at it, and the code has been validated
against wind-tunnel data for forty years. Rewriting it would buy you nothing and
risk introducing bugs into something that already works. See
[LANGUAGES_AND_PERFORMANCE.md](LANGUAGES_AND_PERFORMANCE.md).

---

## NeuralFoil

**What it is.** A machine-learning surrogate for XFOIL, from Peter Sharpe (also at
MIT, also Drela-lineage). It is a neural network trained on **millions** of XFOIL
runs across the airfoil/Re/α space. AeroTUI runs the *original* trained network
through an **auto-managed Python bridge** — a warm server spawned on first use, so
there's no manual start step. When the bridge isn't installed, analysis degrades
to a pure-TypeScript **analytical** estimate (thin-airfoil theory) so it always
returns a number instead of an error.

**What it computes.** The same outputs as XFOIL — Cl, Cd, Cm, transition, and a
confidence estimate — but by **evaluating a trained function** instead of solving
the flow.

**The method.** There is no flow solver at runtime. The geometry is encoded (a CST
/ Kulfan parametrization — a handful of shape weights), concatenated with Re, α,
and Ncrit, and pushed through a few dense neural-network layers. Matrix multiply,
activation, matrix multiply — a few microseconds of arithmetic — and out comes the
prediction. It learned the *relationship* between shape+conditions and
coefficients from all those XFOIL runs, and now it interpolates within that
learned space.

**The trade.** It is ~1000× faster than XFOIL and it **never fails** — there's no
iteration to diverge, it always returns a number. The cost: it's only as good as
its training data, it's an interpolation (trust it less at the edges of the
training envelope), and it reports a few-percent error rather than solving the
actual equations. For interactive design and for sweeping huge numbers of shapes,
that trade is overwhelmingly worth it.

**When to use it.** Default to it. Use it for every interactive tweak, every
optimization loop, every "what if I make it 1% thicker." Switch to XFOIL when you
want to *confirm* a specific design, and to OpenFOAM when you're at or past stall.

---

## OpenVSP

**What it is.** **Vehicle Sketch Pad** — NASA's open-source parametric aircraft
geometry tool. It started inside NASA (Mark Moore and collaborators) and is now
public. It is **C++**, with a Python API. Where XFOIL/NeuralFoil/OpenFOAM are about
the 2D section, OpenVSP is about the **whole aircraft**: wings, fuselages, tails,
nacelles — the 3D vehicle the airfoil is a slice of.

**What it does.** You describe an aircraft parametrically — a wing is span, chord,
sweep, dihedral, twist, and an airfoil section at each defining station; OpenVSP
**lofts** smooth surfaces through those. Then **VSPAERO**, its bundled aerodynamics
solver, computes the 3D flow.

**The method (VSPAERO, vortex-lattice).** Cover the wing's mean surface with a
lattice of **horseshoe vortices**. Each has an unknown strength; enforcing the flow
tangency at each panel gives a linear system; solve it and you have the **3D lift
distribution**. The big thing 3D gives you that 2D cannot: **induced drag** — the
drag penalty of making lift with a *finite* wing, which sheds vortices off the tips
and tilts the lift vector backward. A 2D airfoil has no tips and no induced drag;
this is the single most important reason 3D analysis exists.

**How AeroTUI uses it.** Build a wing from your airfoil, run VSPAERO, extract
sections, and view the geometry in-terminal (GPU wireframe/solid). The
heavyweight GUI binary is often not installed (the Python wheel ships the
API + solvers, not the GUI), which is exactly why the in-app 3D view exists.

---

## OpenFOAM

**What it is.** **Open** **F**ield **O**peration **A**nd **M**anipulation — a
full, open-source **computational fluid dynamics** toolbox. It is large, serious
**C++**, originally from Imperial College, now developed by the OpenFOAM Foundation
and ESI. This is not a model of the flow; it is a **simulation** of the flow.

**What it does.** It discretizes the governing equations of fluid motion — the
**Navier-Stokes equations** — over a **mesh** that fills the space around your
airfoil, and solves for the velocity and pressure in every cell. AeroTUI drives the
steady **RANS** (Reynolds-Averaged Navier-Stokes) approach with the **kOmegaSST**
turbulence model on the bundled `aerofoilNACA0012Steady` tutorial; arbitrary
airfoils become a triangulated surface the mesh projects onto.

**The method, concretely.**

1. **Mesh.** Chop the flow domain (a big box around the airfoil) into ~16,000
   little cells. Near the surface they're tiny (to resolve the boundary layer);
   far away they're huge. The mesh quality largely determines the answer quality.

2. **Discretize.** The Navier-Stokes equations are partial differential equations —
   continuous. The **finite-volume method** turns them into algebraic equations:
   conservation of mass and momentum across each cell's faces. Now you have a giant
   sparse system relating every cell to its neighbours.

3. **Turbulence (RANS).** Resolving every turbulent eddy directly (DNS) is
   astronomically expensive. RANS instead solves for the *average* flow and
   **models** the turbulence with extra transport equations. **kOmegaSST** (Menter's
   Shear-Stress Transport k-ω model) is the workhorse for external aerodynamics —
   it behaves well both near the wall and out in the free stream.

4. **Iterate.** Guess a flow field, compute the residual (how badly the equations
   are violated), correct, repeat — thousands of times — until the residuals fall
   and the forces stop changing. That convergence is what the live solver log shows
   you when you press `r`.

**The output.** Lift/drag/moment from integrating pressure and shear over the
surface, plus the **entire field**: pressure, velocity, Mach, turbulence
quantities at every cell. That field is what the in-terminal viewer renders.

**When to use it.** Use the current diagnostic tutorial to study a low-Mach
mean-flow field and the effects of mesh and solver settings. Compare with measured
reference data and check wall treatment, mesh refinement and convergence before
trusting coefficients. Greater runtime does not establish greater accuracy;
stall and strongly unsteady flow need a separately validated approach. Numerical
release qualification of this workflow remains open.

---

## ParaView

**What it is.** The standard open-source **scientific-visualization** application,
built on **VTK** (the Visualization Toolkit) — both **C++**, from Kitware. It is
what most people open to look at OpenFOAM results: colour the field by pressure,
slice it, draw streamlines, spin it around.

**Why AeroTUI half-replaces it.** Opening a separate Qt desktop app to look at a
contour breaks the terminal workflow. So AeroTUI renders the same core views —
coloured surface, flow-plane contour, glyphs, streamlines, a colourbar — **in the
terminal** on the GPU. `v` still launches the real ParaView when you want the full
thing; the in-terminal viewer is for the 90% case where you just want to see the
field without leaving your shell. It is genuinely the same pipeline ParaView uses
(read the mesh, colour-map a field, rasterize triangles) — just aimed at a kitty/
sixel terminal instead of an X11 window.

---

## How they fit together in AeroTUI

```
        cheap & approximate  ───────────────────────────►  expensive & exact
        NeuralFoil (Python, ~1ms)   XFOIL (Fortran, ~0.1s)  OpenFOAM (C++, minutes)
              │                          │                          │
              └──────────┬───────────────┴───────────┬──────────────┘
                         ▼                            ▼
                  2D airfoil section          3D aircraft (OpenVSP/VSPAERO, C++)
                         │                            │
                         ▼                            ▼
                  in-terminal plots          in-terminal GPU field viewer
                  (kitty/sixel)              (≈ ParaView, kitty/sixel)
```

The front-end (AeroTUI, TypeScript) is the glue: it generates geometry, shells out
to the compiled tools, parses what they produce, and draws it. The reason that
division of labour is the *right* one — and not just an accident of what was lying
around — is the subject of
[LANGUAGES_AND_PERFORMANCE.md](LANGUAGES_AND_PERFORMANCE.md).
