# OpenFOAM 14 & Structured C-Grid Qualification Study (`v1.2`)

Controlled numerical investigation executed on **OpenFOAM Foundation 14** (`build 14-a4867fc914c1`, `foamRun -solver incompressibleFluid`, `SpalartAllmaras`) and **Gmsh** against AeroTUI's owned NACA 0012 structured C-grid (`cgrid.ts` v1, sharp closed TMR trailing edge $-0.1036x^4$, $\text{Re}=6\times 10^6$, $M=0.15$, $\alpha=10^\circ$).

## 1. Sharp Trailing-Edge Wall Distance (`#431`)

OpenFOAM Foundation's `wallDist { method meshWave; }` defaults to `nCorrectors 2` (`meshWavePatchDistMethod.C`), running a mesh-wide wall-face-centre (`wallPoint`) wave followed by only 2 layers of exact polygon (`wallFace`) correction. Against an independent exact 2D point-to-wall-segment distance over all 11,776 coarse C-grid cells:

| `fvSchemes` `wallDist` Setting | Near-wall ($\le 0.01c$) Max Rel. Error | Global p99 Rel. Error | Global Max Rel. Error | Worst Cell |
|---|---|---|---|---|
| `method meshWave;` (default 2 layers) | **105.1114%** | 23.7323% | 105.1114% | `(1.0020, 1.63e-6)` sharp TE wake |
| `method meshWave; nCorrectors 20;` | **101.5154%** | 9.9639% | 101.5154% | `(1.0020, 3.50e-4)` just past layer 20 |
| `method meshWave; nCorrectors -1;` | **0.0000%** | **0.7621%** | **0.9003%** | `(0.9979, -0.464)` far outer wake |

**Adopted change (`low-speed-steady-v4`):**
- Foundation template: `wallDist { method meshWave; nCorrectors -1; }` (mesh-wide `FvWallInfo<wallFace>` correction).
- OpenCFD template: `wallDist { method exactDistance; }` (exact geometric wall-surface/edge BVH distance).
- Maintained diagnostic & regression: `src/integrations/cfd/mesh/wall-distance.ts` + `src/__tests__/integrations/cfd/wall-distance.test.ts`.

## 2. SA Residual Convergence, SIMPLEC & Negative `nuTilda` Clipping (`#376`, `#351`)

Foundation's `low-speed-steady-v3` template omitted `consistent yes;` (`SIMPLEC`) and `grad(U) cellLimited Gauss linear 1;` (both already present in OpenCFD's template), causing long-wavelength force oscillations and stalled residuals at 3,500 iterations. With `SIMPLEC` (`consistent yes;`, `p 0.7`, `U 0.9`, `nuTilda 0.8`), `grad(U) cellLimited Gauss linear 1;`, and `wallDist { method meshWave; nCorrectors -1; }` across 2,500 iterations:

| Case (OpenFOAM 14) | Cells | `p` Res | `U` Res | `nuTilda` Res | `bounding nuTilda` | `CL` (100-it span) | `CD` (100-it span) | `CM` (100-it span) | Max $y^+$ | Gates |
|---|---|---|---|---|---|---|---|---|---|---|
| Baseline SIMPLE (`v3`, 3500 it) | 11,776 | `1.3e-7` | `2.4e-5` | `1.5e-5` | 447 | `1.04785` (`2.1e-3`) | `0.01809` (`8.7e-5`) | `0.00611` (`1.7e-4`) | `0.367` | FAIL |
| `coarse` SIMPLEC + `linearUpwind` $\tilde\nu$ | 11,776 | `7.6e-9` | `5.0e-7` | `9.6e-6` | 148 | `1.04110` (`2.2e-5`) | `0.01796` (`1.9e-6`) | `0.00688` (`4.7e-6`) | `0.365` | **PASS** |
| `coarse` SIMPLEC + `upwind` $\tilde\nu$ | 11,776 | `8.1e-9` | `4.9e-7` | `7.9e-6` | **0** | `1.03932` (`1.1e-5`) | `0.01794` (`1.3e-6`) | `0.00718` (`1.5e-6`) | `0.367` | **PASS** |
| `medium` SIMPLEC + `linearUpwind` $\tilde\nu$ | 46,848 | `8.8e-9` | `1.1e-6` | `1.1e-5` | 131 | `1.04068` (`4.5e-5`) | `0.01855` (`3.1e-6`) | `0.00581` (`8.5e-6`) | `0.183` | nuTilda borderline |
| `medium` SIMPLEC + `upwind` $\tilde\nu$ | 46,848 | `9.3e-9` | `1.1e-6` | `9.8e-6` | **0** | `1.03973` (`4.8e-5`) | `0.01853` (`3.2e-6`) | `0.00596` (`8.8e-6`) | `0.184` | **PASS** |

- Monotone `bounded Gauss upwind` on `div(phi,nuTilda)` eliminates **100% of negative `nuTilda` clipping** (`0` events on both grids) while agreeing with `linearUpwind` to $\Delta C_L = 0.00095$ and $\Delta C_D = 0.00002$ (0.2 drag counts), consistent with NASA TMR SA practice.
- Versioned provenance bumped to preset `low-speed-steady-v4` and `numericalModel: "steady-simplec-second-order-u-upwind-sa-exact-walldist-v1"`. All convergence and wall-resolution limits remain unchanged (`p/U/nuTilda <= 1e-5`, `CL/CM span <= 1e-3`, `CD span <= 1e-4`, `y+ <= 1`).

## 3. Leading-Edge Surface Pressure Smoothness (`#416`)

Auditing wall-owner $C_p(x)$ inside $x/c \le 0.15$ on AeroTUI's cubic-spline + Vinokur structured C-grid (`cgrid.ts`):
- `coarse` (22 LE upper stations): **1** slope reversal (single smooth suction peak $C_{p,\min} = -5.3123$ at $x/c = 0.00227$), **0 spurious ripples**.
- `medium` (43 LE upper stations): **1** slope reversal (single smooth suction peak $C_{p,\min} = -5.2072$ at $x/c = 0.00260$), **0 spurious ripples**.
- Maintained auditor & regression: `src/integrations/cfd/mesh/surface-smoothness.ts` + `src/__tests__/integrations/cfd/surface-smoothness.test.ts`.

## 4. SU2 Mesh Orthogonality & Marker Audit (`#340`)

Added an independent SU2 ASCII mesh auditor (`src/integrations/cfd/mesh/su2-mesh-audit.ts`, wired into `convertGmshToSu2` and tested in `su2-mesh-audit.test.ts`) verifying all four physical markers (`farfield`, `airfoil-wall`, `front`, `back`), positive hexahedral volumes, zero duplicate vertices, and strictly finite clamped face orthogonality angles (immune to SU2 8.5.0's unclamped `acos(1 + 1e-16)` NaN bug). On the real Gmsh-converted coarse NACA 0012 C-grid `.su2` mesh, all 13,232 hexahedra and 4 markers pass with finite `maxNonOrthogonality = 22.63°`.

## 5. `500c` Farfield C-Grid Extension & 3-Grid OpenFOAM 14 TMR Study (`cgrid.ts` v2)

### 5.1 Root Cause of Farfield Line Crossing & Outer Non-Orthogonality

Scaling `cgrid.ts` v1 past `farfieldDistance ≈ 30c` previously failed for two coupled geometric reasons:
1. The cubic Hermite wall tangent scaled with farfield ray length (`0.15 * L`), pushing concave trailing-edge lines across the wake cut at `farfieldDistance >= 50c`.
2. Packing outer-boundary nodes to `dTe = 0.004c` along `z = ±R` produced ~30,000:1 vertical needles at `(x_TE, ±R)` whose trapezoid centroid shift caused `~88°` non-orthogonality.

`cgrid.ts` v2 replaces the single-scale Hermite curve with a chord-bounded two-scale exponential normal-to-radial curve (`WALL_BLEND_LENGTH = 0.15c`, cancellation-free `expm1` formulation), matched outer trailing-edge spacing (`OUTER_TE_STRETCH = 0.35`), and shared-`z` wake columns that remain exact rectangles through the near-wake shear layer while fanning smoothly to matched outer spacing. Across all five regression airfoils (`NACA 0012`, `NACA 2412`, `NACA 4412`, `Clark Y`, `S1223`) from `10c` to `500c`, `maximumNonOrthogonality` remains `< 35°` (`27.7°` on NACA 0012) and `maximumAdjacentAreaRatio <= 1.82` (`1.16` on `fine`).

### 5.2 Controlled Farfield Sensitivity Sweep (OpenFOAM 14, `coarse`, `low-speed-steady-v4`)

| Domain (`farfieldDistance = wakeLength`) | Cells (`J`) | `CL` | `CD` | `CM` | `p` / `U` / `nuTilda` Res | `bounding nuTilda` | Max $y^+$ |
|---|---|---|---|---|---|---|---|
| Prior `10c` (`wakeLength=19c`, `J=64`) | 11,776 | `1.03932` | `0.01794` | `0.00718` | `8.1e-9` / `4.9e-7` / `7.9e-6` | `0` | `0.367` |
| `50c` (`J=64`) | 12,288 | `1.06382` | `0.01409` | `0.00712` | `1.2e-8` / `8.6e-7` / `1.4e-6` | `0` | `0.375` |
| `100c` (`J=80`) | 15,840 | `1.06891` | `0.01327` | `0.00696` | `7.2e-9` / `1.0e-7` / `1.2e-6` | `0` | `0.375` |
| `500c` (`J=80`) | 16,800 | `1.07105` | `0.01281` | `0.00712` | `5.7e-9` / `4.1e-8` / `2.5e-7` | `0` | `0.375` |
| `500c` (`J=80`, `nut = fixedValue 0` control) | 16,800 | `1.07105` | `0.01281` | `0.00712` | `5.7e-9` / `4.1e-8` / `2.5e-7` | `0` | `0.375` |

### 5.3 Full 3-Grid `500c` OpenFOAM 14 TMR Study (`normalCells = 80 / 160 / 320`, Exact $r = 2$)

Canonical `CFD_MESH_PARAMETERS` updated to `farfieldDistance: 500`, `wakeLength: 500`, `normalCells: 80 / 160 / 320` (preserving `rho = 1.263 / 1.124 / 1.060` and exact refinement ratio `2` in every direction). All three grids executed serially with `foamRun -solver incompressibleFluid` (`low-speed-steady-v4`):

| Grid | Cells | `checkMesh` (`nonOrth` / `skew`) | `CL` (100-it span) | `CD` (100-it span) | `CM` (100-it span) | `p` / `U` / `nuTilda` Res | `bounding` | Max $y^+$ | LE $C_p$ (`Cp_min`, ripples, TVR) |
|---|---|---|---|---|---|---|---|---|---|
| `coarse` (3000 it) | 16,800 | `27.68°` / `1.276` (**OK**) | `1.071000` (`±6.6e-6`) | `0.012809` (`±1.1e-6`) | `0.007124` (`±1.1e-6`) | `8.7e-9` / `4.0e-8` / `2.2e-7` | `0` | `0.375` | `-5.5840`, **0**, `1.0000` |
| `medium` (3500 it) | 66,560 | `27.70°` / `1.273` (**OK**) | `1.076503` (`±2.1e-5`) | `0.012346` (`±1.4e-6`) | `0.006203` (`±3.8e-6`) | `6.7e-9` / `2.3e-8` / `2.8e-7` | `0` | `0.189` | `-5.5820`, **0**, `1.0000` |
| `fine` (3500 it) | 265,600 | `27.69°` / `1.271` (**OK**) | `1.078233` (`±6.8e-6`) | `0.012358` (`±2.4e-6`) | `0.005872` (`±2.0e-6`) | `9.2e-9` / `3.5e-8` / `2.6e-7` | `0` | `0.095` | `-5.5806`, **0**, `1.0000` |

**Richardson Extrapolation & Independent Mesh Audits (`500c`):**
- **`CL`:** Strictly monotonic with observed order $p = 1.669$, Richardson continuum estimate $C_{L,\infty} = 1.07903$ (`GCI_fine = 0.00099`, `0.09%`). Applying the Prandtl-Glauert $M = 0.15$ compressibility factor ($1/\sqrt{1-0.15^2} = 1.01144$) maps incompressible $1.07903 \to 1.09137$, within `0.04%` of NASA TMR's compressible SA reference (`1.0909`). Even without compressibility correction, `|1.0782 - 1.0909| = 0.0127 <= 0.02`.
- **`CM`:** Strictly monotonic with observed order $p = 1.474$, Richardson estimate $C_{M,\infty} = 0.00569$ (`GCI_fine = 0.00023`).
- **`CD`:** Fine-grid drag (`0.012358`) agrees with NASA TMR SA (`0.01227–0.01231`) to **0.5–0.9 drag counts** (`<= 0.00009`, vs tolerance `0.002`), with a slight `+0.12` drag-count (`1.24e-5`) non-monotonic crossover between `medium` (`0.012346`) and `fine` (`0.012358`) due to opposing pressure-drag decrease vs skin-friction increase under first-order upwind SA advection.
- **Wall distance (`#431`), LE $C_p$ (`#416`), and SU2 (`#340`):** `500c` coarse `wallDist` maintains **`0.0000%`** near-wall ($\le 0.01c$) error (`1.85%` far-wake global p99); all three grids have **0 spurious LE ripples** (`TVR = 1.0000`); Gmsh-converted `500c` `.su2` passes all 16,800 hexahedra and 4 markers with finite clamped `maxNonOrthogonality = 27.66°`.

### 5.4 Controlled TVD SA Advection Comparison (`500c` `coarse` & `medium`, `#376`)

To verify whether a TVD limiter on `div(phi,nuTilda)` improves drag monotonicity without reintroducing negative viscosity clipping, identical `500c` `coarse` (3000 it) and `medium` (3500 it) polyMeshes were solved with `bounded Gauss vanLeer` and `bounded Gauss limitedLinear 1` against `low-speed-steady-v4`'s `bounded Gauss upwind`:

| `div(phi,nuTilda)` Scheme | Grid | `CL` (100-it span) | `CD` (100-it span) | `CM` (100-it span) | `p` / `U` / `nuTilda` Res | `bounding nuTilda` | Gates |
|---|---|---|---|---|---|---|---|
| `bounded Gauss upwind` (`v4`) | `coarse` | `1.071000` (`±6.6e-6`) | `0.012809` (`±1.1e-6`) | `0.007124` (`±1.1e-6`) | `8.7e-9` / `4.0e-8` / `2.2e-7` | **`0`** | **PASS** |
| `bounded Gauss upwind` (`v4`) | `medium` | `1.076503` (`±2.1e-5`) | `0.012346` (`±1.4e-6`) | `0.006203` (`±3.8e-6`) | `6.7e-9` / `2.3e-8` / `2.8e-7` | **`0`** | **PASS** |
| `bounded Gauss vanLeer` | `coarse` | `1.073013` (`±9.8e-6`) | `0.012822` (`±5.3e-7`) | `0.006791` (`±5.7e-7`) | `6.6e-9` / `7.2e-8` / `2.3e-6` | `18` | PASS (clips) |
| `bounded Gauss vanLeer` | `medium` | `1.077724` (`±2.0e-5`) | `0.012364` (`±1.4e-6`) | `0.006005` (`±3.8e-6`) | `8.7e-9` / `2.7e-8` / `2.1e-6` | `4` | PASS (clips) |
| `bounded Gauss limitedLinear 1` | `coarse` | `1.072963` (`±8.6e-6`) | `0.012826` (`±1.9e-7`) | `0.006792` (`±7.7e-7`) | `9.5e-9` / `3.8e-8` / `2.0e-5` | `10` | **FAIL** (`nuTilda > 1e-5`) |
| `bounded Gauss limitedLinear 1` | `medium` | `1.077595` (`±1.9e-5`) | `0.012357` (`±1.6e-6`) | `0.006031` (`±4.0e-6`) | `6.8e-9` / `3.2e-8` / `1.3e-5` | `2` | **FAIL** (`nuTilda > 1e-5`) |

**Conclusion:** `bounded Gauss limitedLinear 1` fails the `1e-5` `nuTilda` residual gate on both grids and clips; `bounded Gauss vanLeer` converges `~10×` shallower on `nuTilda` (`2.1e-6` vs `2.8e-7`) and still triggers negative-viscosity clipping (`18` coarse / `4` medium). `low-speed-steady-v4` retains **`bounded Gauss upwind`** on `div(phi,nuTilda)` (consistent with NASA TMR SA practice) as the strictly monotone, zero-clipping, deepest-converging discretization.

## 6. Honest Qualification Status (Why `support-manifest.json` Remains Unqualified)

Extending the structured C-grid to `500c` eliminated the domain-confinement error and achieved sub-count drag agreement and monotonic `CL`/`CM` Richardson convergence across `coarse` / `medium` / `fine` with all residual, force-window, $y^+ \le 1$, and LE smoothness gates passing. `src/integrations/cfd/qualification/support-manifest.json` remains honestly **unqualified** until:
1. The `+0.12`-drag-count (`1.24e-5`) `medium → fine` `CD` non-monotonicity is resolved (or evaluated under a reviewed `calculateGridConvergence` policy) so all three coefficients pass formal equal-ratio GCI; and
2. A full 14-run qualification transaction (`scripts/cfd/qualify.ts` with `linux-glibc-audit` runtime capture, 3 clean repeats, 4 perturbation axes, 7 negative paths, reviewed $C_p$ and reference-uncertainty artifacts, and independent review sign-off) is executed and committed under `src/integrations/cfd/qualification/evidence/`.
