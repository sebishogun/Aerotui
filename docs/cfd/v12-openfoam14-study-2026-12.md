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

## 5. Honest Qualification Status (Why `support-manifest.json` Remains Unqualified)

While all residual, force-window, $y^+ \le 1$, wall-distance, and LE smoothness gates pass on both `coarse` and `medium`, the converged forces ($C_L \approx 1.040$, $C_D \approx 0.0185$) still show a systematic offset from the NASA TMR 500-chord reference ($C_L \approx 1.0909$, $C_D \approx 0.01227$) attributable to AeroTUI's current `farfieldDistance: 10` chords domain without point-vortex circulation correction. Consequently, `src/integrations/cfd/qualification/support-manifest.json` is **not** promoted yet; extending the C-grid farfield (or adding farfield circulation correction) plus a full 3-grid (`coarse` / `medium` / `fine`) + SU2 repeatability study remains the explicit gate before support promotion.
