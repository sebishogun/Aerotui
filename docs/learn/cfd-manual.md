# Manual — OpenFOAM (CFD)

> High-fidelity RANS in the terminal — minutes per point, resolves separation

_advanced · 5 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

<a id="what"></a>

## What OpenFOAM is, and when it's worth the wait

_Open-source C++ finite-volume CFD; reach for it when the cheap tools run out._

OpenFOAM (Open Field Operation And Manipulation) is a large open-source CFD toolbox written in C++. AeroTUI's CFD tab drives it to run steady RANS (k-ω SST) on an airfoil: minutes per operating point versus XFOIL/NeuralFoil's milliseconds — the price of solving the actual (averaged) Navier–Stokes on a volume mesh. Reach for it when you've left the cheap tools' comfort zone: deep stall, large separation, strong 3-D or transonic effects.

- Strength: resolves separation, stall, and complex flow the boundary-layer methods only approximate.
- Cost: minutes per point, a mesh to build, a turbulence model to trust. Not for quick sweeps.
- Place on the ladder: one rung below DNS, well above RANS-free methods. See 'CFD & Turbulence' and the approximation ladder.

OpenFOAM finite-volume CFD.

- Versteeg, H. K. & Malalasekera, W., *An Introduction to Computational Fluid Dynamics: The Finite Volume Method*, Pearson, 2007 (2nd ed.)

<a id="use"></a>

## Run it from AeroTUI's CFD tab

_Solve a point, sweep a polar, and view the field in the terminal (GPU → kitty/sixel)._

Press 5 for the CFD tab. With OpenFOAM installed it drives a tutorial-based airfoil case; the results render in-terminal via WebGPU → kitty/sixel — the equivalent of ParaView's colored-field view, without leaving AeroTUI.

```text
5            # go to the CFD tab
r            # run ONE point — streams the solver log, then Cl/Cd/Cm
p            # alpha-sweep polar (capped ~9 pts) → overlays on Analysis plots
f            # cycle field view: none → surface → volume
Shift+F      # cycle the coloured field: p, U, Ma, T, k …
g  /  s      # velocity glyphs / streamlines over the field
v            # open the case in ParaView (full external viewer)
:foam <dir>  # load an EXTERNAL OpenFOAM case into the viewer
```

_CFD-tab controls. The in-terminal field viewer is ParaView-parity for the common views._

> [!WARNING]
> Windows: OpenFOAM is happiest in WSL2 (sudo apt install openfoam, or the openfoam.com Ubuntu packages) or Docker. Run AeroTUI inside the same WSL2 environment so it can find the solver. Native-Windows OpenFOAM builds exist but WSL2 is the smoother path.

1. Before you believe a CFD number, check: residuals fell 3+ orders of magnitude and flattened (not stalled, not oscillating).
2. The force history (Cl, Cd) is flat over the last iterations — a drifting force means an unconverged (or genuinely unsteady) flow.
3. y⁺ of the first cell is in-band for the wall treatment (≈1 wall-resolved, ≈30–100 wall functions) — see CFD & Turbulence → the near-wall problem, and the worked y⁺ problem there.
4. A mesh-refinement check on the case you care most about: if Cd moves when the mesh refines, the mesh was your answer.

> [!TIP]
> Sanity workflow: get the design right and fast in XFOIL/NeuralFoil, then spend the CFD minutes only on the few cases that matter (near stall, off-design) where the cheap methods are least trustworthy. Then apply the full verify/validate/record loop (XFOIL manual → Professional habits) — CFD's authority makes unverified CFD numbers extra dangerous.

**Learn more:**

- [OpenFOAM — User Guide](https://www.openfoam.com/documentation/user-guide)
- [OpenFOAM — download / install](https://www.openfoam.com/download)
- [ParaView (the external field viewer)](https://www.paraview.org/)

AeroTUI's OpenFOAM CFD integration.

- Versteeg, H. K. & Malalasekera, W., *An Introduction to Computational Fluid Dynamics: The Finite Volume Method*, Pearson, 2007 (2nd ed.)

<a id="reading-the-fields"></a>

## Reading the in-terminal field views

_Surface vs volume, which scalar to color by, and what a healthy airfoil flow field looks like._

The CFD tab renders the solved fields directly in the terminal (GPU → kitty/sixel), and reading them is a skill worth naming. Pressing f cycles three modes: NONE (text results only), SURFACE (the scalar painted on the airfoil skin itself), and VOLUME (a constant-span slice through the flow around the airfoil — the classic contour view). Shift+F cycles which scalar is colored: pressure p, velocity magnitude U, Mach Ma, and whatever other fields the case carries. A viridis colorbar shows the live value range — always read it first, because the same picture with a different range means a different flow.

- Pressure (p), volume view — the signature airfoil picture: a bright stagnation blob at the leading edge, a dark suction pocket over the forward upper surface, and pressure recovering toward the trailing edge. A suction pocket that ends abruptly mid-chord is your separation warning.
- Velocity (U), volume view — the mirror image (fast where p is low), plus the WAKE: a slow streak trailing the airfoil. A thin wake means low drag; a thick or wavering one means separation or an unconverged solve.
- Surface view — the same scalars painted on the skin: the stagnation point's exact location (it moves down and under the nose as α rises, as the lift theory predicted) and the suction footprint.
- g overlays velocity GLYPHS (arrows, length ∝ speed) and s seeds STREAMLINES from an inlet rake — both compose over the colored field; arrows/drag rotate the view.
- v hands the same case to ParaView when you need the full external toolset; :foam <dir> loads any external OpenFOAM case into these same views.

> [!TIP]
> A five-second sanity read before trusting any number: stagnation point where it should be, suction pocket smooth, wake thin and straight, and the colorbar range physically plausible (Cp-like pressures, not thousands of pascals of nonsense). If the picture fails this glance, the coefficients it produced are not worth reading.

**See also:**

- [CFD & Turbulence — running a solve (residuals, y⁺)](cfd-theory.md#running-a-solve)
- [How a Wing Makes Lift — the stagnation point & suction the views show](how-wings-lift.md#cambridge)

Field-view interpretation for airfoil RANS results.

- Versteeg, H. K. & Malalasekera, W., *An Introduction to Computational Fluid Dynamics: The Finite Volume Method*, Pearson, 2007 (2nd ed.)
