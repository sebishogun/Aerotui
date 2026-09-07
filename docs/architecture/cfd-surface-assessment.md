# NACA 0012 surface and moment assessment

This 2026-09-07 diagnostic assessment uses the completed Foundation 13 SA
coarse/medium/fine study from release R3. It does **not** qualify a configuration.
The coarse endpoint includes a continuation after a timeout; the medium run
finished at 4,500 iterations and the fresh fine run at 9,000. All use Re 6 million,
alpha 10 degrees, the same 257-point-per-side formula geometry and a
500/1,000/500-chord outer domain.

## Reconstruction from saved fields

Six bounded native post-processing commands ran on private copies of the three
completed snapshots. No solver ran during this assessment. SHA-256 checks confirm
that the original snapshot files remained unchanged. All six owned process
groups exited and were checked absent before plot inspection.

The audit integrates the exported wall pressure and shear independently. It uses
OpenFOAM's kinematic pressure, density 1.225 kg/m³, speed 51.0441 m/s, area 0.1 m²,
chord 1 m, the quarter-chord moment origin and the declared wind axes. It checks
both pressure and viscous forces and moments against native post-processing,
then checks native CL/CD/CM against the original solve. All three levels meet
the predeclared 0.001 N / 0.001 Nm reconstruction limits and the 1e-7 native
coefficient reproduction limit. These checks establish export/convention
consistency, not experimental accuracy.

| Level | Pressure CD | Viscous CD | Pressure CM | Viscous CM |
|---|---:|---:|---:|---:|
| Coarse | 0.00608187 | 0.00620550 | 0.00583642 | 0.00028132 |
| Medium | 0.00628472 | 0.00618994 | 0.00593157 | 0.00027728 |
| Fine | 0.00629527 | 0.00620436 | 0.00587016 | 0.00027819 |

## Pressure comparison

The [pinned TMR reference page](https://raw.githubusercontent.com/TMBWG/turbmodels/b714186e43ee213c14a9be898e7291b5aa3489df/naca0012_val.html)
recommends the Gregory/O'Reilly pressure measurements for this validation
exercise. The data file identifies Re 2.88 million, digitized photocopy values
and upper-surface coverage only. Mach and formal pointwise uncertainty are
unknown; the Reynolds number differs from these solves.

The audit interpolates each unsmoothed CFD upper-surface distribution linearly
at the experimental stations. It excludes x/c = 0 and 1 because the exported
face centers do not cover those endpoints; it never extrapolates. All three
levels cover the same 22 of 24 stations, x/c 0.00218341 through 0.958515.

| Level | Station RMSE | Maximum absolute Cp difference | Chord-weighted RMSE |
|---|---:|---:|---:|
| Coarse | 0.139752 | 0.519908 | 0.042424 |
| Medium | 0.124712 | 0.412041 | 0.042251 |
| Fine | 0.124211 | 0.407258 | 0.042103 |

The last column integrates the square of the piecewise-linear error between
covered reference stations, divided by the covered chord interval, then takes
the square root. It does not bound errors between sparsely sampled stations.
Ten analytic/negative controls check interpolation, the exact linear-error
integral, finite sorted data, overlap and endpoint exclusion. No pressure
acceptance threshold or uncertainty was inferred from these results.

The inspected curves show leading-edge ripples on all three levels, despite
their passing residual and force-window checks. In x/c 0.003–0.02 there are
24/26/26 local extrema. Adjacent-extrema changes reach 0.335/0.382/0.421 Cp;
these changes include the underlying pressure trend and are not a detrended
ripple amplitude. Their persistence motivates a geometry-representation study,
tracked in [#416](https://github.com/sebishogun/Aerotui/issues/416).
The fixed polygonal contour is a hypothesis to test, not a proven sole cause.

The [pinned CFL3D SA distributions](https://raw.githubusercontent.com/TMBWG/turbmodels/b714186e43ee213c14a9be898e7291b5aa3489df/naca0012_val_sa.html)
are retained separately as a computational comparison. They use compressible
M 0.15 equations and a farfield point-vortex correction. The source explicitly
does not present these validation solutions as numerical truth. Branch labels
in the audit are inferred from the file's TE–LE–TE traversal and the
positive-angle suction peak. They do not supply experimental uncertainty.

## Moment source recovered

[Ladson, NASA TM 4074](https://ntrs.nasa.gov/api/citations/19880019495/downloads/19880019495.pdf)
defines its quarter-chord moment through integration of surface pressure
(Symbols, printed page 1). Therefore the matching CFD comparison uses **pressure
CM**, retaining the viscous increment separately. Manual transcription from the
rendered original tables gives these alpha-10 linear interpolations:

| Grit | Table / printed page | Reported Re | Bracketing alpha / pressure CM | Interpolated CM | Fine pressure CM minus reference |
|---|---|---:|---|---:|---:|
| 80 | IX / 19 | 5.95 million | 8.30° / 0.0031; 10.12° / 0.0052 | 0.00506154 | +0.00080862 |
| 120 | XI / 21 | 6.00 million | 8.08° / 0.0026; 10.10° / 0.0049 | 0.00478614 | +0.00108402 |
| 180 | XIII / 23 | 5.95 million | 8.09° / 0.0027; 10.18° / 0.0050 | 0.00480191 | +0.00106824 |

The report's near-zero-angle repeat points show moment variation of at most
0.0002 when their angles differ by at most 0.01 degrees (printed page 2). That
observation is **not** a formal alpha-10 uncertainty bound. Transcription, sign
convention, geometry, transition and model-form treatment still need independent
scientific review before use in qualification.

Two source discrepancies remain explicit: table IX's heading says “80-W” while
the report's procedure summary and TMR use No. 80; its CL at 8.30 degrees reads
0.8872 in the PDF, versus 0.8873 in the pinned TMR text. This changes interpolated
CL at 10 degrees by about 0.00000659. Neither source was silently rewritten.
The moment values above come from the PDF; the earlier force audit retains its
pinned TMR data. The two 5.95-million series are not exact Re-6-million matches.

## Denser geometry control: completed, force convergence failed

The #416 control completed its predeclared 4,500 fresh iterations in 2,611.71
seconds, within the 10,800-second deadline. The solver exited zero; its group
and all processes carrying the private run environment were checked absent.
All 16 input files remained unchanged, with 4,501 ordered finite force and y+
rows. This is a completed **unconverged** solve, not a successful qualification.

Formula sampling increased from 257 to 1,025 points per side. Domain, target
mesh-size law, first-cell height, layer growth, fan density, physical/model
inputs and solver controls stayed fixed. Regeneration changed the actual mesh:

| Measurement | Original medium, 257 points/side | Control, 1,025 points/side |
|---|---:|---:|
| Volume cells | 317,311 | 359,493 |
| Wall faces | 2,532 | 3,296 |
| Maximum non-orthogonality | 66.2974° | 64.4739° |
| Maximum skewness | 0.584472 | 0.552347 |
| Maximum wall-midpoint normal projection error / chord | 9.43128e-6 | 6.89792e-7 |
| Leading-edge midpoint tangent-angle RMS | 0.668173° | 0.021594° |

The independent geometry audit reads the actual Gmsh wall quads, checks their
closed extruded contour, and compares their midpoints with the corrected formula.
Normal error is a projection onto the analytic midpoint normal, not a
closest-point distance or a continuous maximum. The angle RMS is weighted by
wall-edge length over faces centered at x/c ≤ 0.02. Analytic derivative,
endpoint and weighted-RMS controls pass. Geometry and actual mesh both change;
this is not an unchanged-grid experiment.

At iteration 4,500, CL/CD/CM are 1.05506546 / 0.01310706 / 0.00899635. Residuals
p/U/nuTilda are 5.60e-6 / 3.85e-7 / 1.48e-6 and maximum y+ is 0.530481, passing
their existing limits. All three last-100 force spans fail:

| Coefficient | Observed span | Existing maximum |
|---|---:|---:|
| CL | 0.00454297 | 0.001 |
| CD | 0.000350357 | 0.0001 |
| CM | 0.00149543 | 0.001 |

The inspected history shows continuing drift and growing small oscillations.
SA clipping occurred 2,133 times, last at iteration 2,613; none occurred in the
final window. Residual and wall checks alone do not establish convergence.

Two bounded native post-process commands used a private copy of the failed
endpoint. Independent pressure/shear force and moment reconstruction passes the
same limits as the earlier assessment and reproduces the saved coefficients.
The unsmoothed upper Cp has zero local extrema in x/c 0.003–0.02, versus 26 for
the original medium and fine snapshots. At the same 22 Gregory stations,
however, RMSE is 0.143240 and chord-weighted RMSE is 0.0507744, both worse than
the original medium values. Maximum absolute difference is 0.392847. A smoother
snapshot is not evidence of greater experimental accuracy, and its unconverged
state prevents a settled geometry-sensitivity conclusion. All reference
Reynolds-number and uncertainty caveats above still apply.

Next work must resolve the drift/oscillation under recorded solver controls on
the fixed new mesh, then obtain fresh converged geometry/refinement comparisons.
The failed endpoint and original limits remain retained; the original run was
not extended or restarted. No production template or support entry changed.

## Evidence and remaining work

The local evidence archive is
`.worktrees/release-evidence/cfd-surface-assessment-20260907/`, relative to the
primary checkout. It contains the copied snapshots, command logs, input hashes,
native and integrated components, pressure samples and metrics, PNG/SVG plots,
original reference sources, rendered report pages, transcription, reproduction
scripts and a verified `SHA256SUMS`. The scripts reuse the existing native
post-processing workflow and operate on private copies.

The completed #416 control and its separate assessment are retained in
`.worktrees/release-evidence/cfd-geometry416-result-20260907/`. This includes the
actual mesh, initial/final fields, complete solver history, input hashes,
post-processing logs, geometry audit, unsmoothed pressure and force-history
PNG/SVG plots, reference inputs and reproduction scripts. Both plots were
inspected after the owned processes had exited. No TUI changed or opened.

The pressure and moment references are now assessed diagnostically. Reviewed
uncertainty/tolerances, geometry sensitivity, non-monotonic grid error, fresh
repeats, perturbations, runtime identity and remaining backend/platform acceptance
are still required. No production mesh defaults, bundled reference, support
manifest or qualification verdict changed.
