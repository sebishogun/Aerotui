# Manual — OpenFOAM (CFD)

> High-fidelity RANS in the terminal — minutes per point, resolves separation

_advanced · 9 min read_

_Generated from `src/learn/content` — do not edit by hand (run `bun run docs:learn`)._

## What OpenFOAM is, and when it's worth the wait

_Open-source C++ finite-volume CFD; reach for it when the cheap tools run out._

OpenFOAM (Open Field Operation And Manipulation) is a large open-source CFD toolbox written in C++. AeroTUI's CFD tab drives it to run steady RANS (k-ω SST) on an airfoil: minutes per operating point versus XFOIL/NeuralFoil's milliseconds — the price of solving the actual (averaged) Navier–Stokes on a volume mesh. Reach for it when you've left the cheap tools' comfort zone: deep stall, large separation, strong 3-D or transonic effects.

- Strength: resolves separation, stall, and complex flow the boundary-layer methods only approximate.
- Cost: minutes per point, a mesh to build, a turbulence model to trust. Not for quick sweeps.
- Place on the ladder: one rung below DNS, well above RANS-free methods. See 'CFD & Turbulence' and the approximation ladder.

OpenFOAM finite-volume CFD.

- Versteeg, H. K. & Malalasekera, W., *An Introduction to Computational Fluid Dynamics: The Finite Volume Method*, Pearson, 2007 (2nd ed.)

## Run it from AeroTUI's CFD tab

_Solve a point, sweep a polar, and view the field IN the terminal (GPU → kitty/sixel)._

Press 5 for the CFD tab. With OpenFOAM installed it drives a tutorial-based airfoil case; the results render in-terminal via WebGPU → kitty/sixel — the equivalent of ParaView's coloured-field view, without leaving AeroTUI.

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

> [!TIP]
> Sanity workflow: get the design right and fast in XFOIL/NeuralFoil, then spend the CFD minutes only on the few cases that matter (near stall, off-design) where the cheap methods are least trustworthy.

**Learn more:**

- [OpenFOAM — User Guide](https://www.openfoam.com/documentation/user-guide)
- [OpenFOAM — download / install](https://www.openfoam.com/download)
- [ParaView (the external field viewer)](https://www.paraview.org/)

AeroTUI's OpenFOAM CFD integration.

- Versteeg, H. K. & Malalasekera, W., *An Introduction to Computational Fluid Dynamics: The Finite Volume Method*, Pearson, 2007 (2nd ed.)
