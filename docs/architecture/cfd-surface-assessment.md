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

## Paired equation-relaxation diagnostic

Two new cases copied the same failed 4,500 checkpoint and continued for exactly
1,500 additional iterations. The control kept pressure/U/nuTilda relaxation at
0.3/0.7/0.7; the variant used 0.3/0.5/0.5. The cases differed only in
`fvSolution`. Mesh, initial fields, physical/model inputs, schemes and linear
tolerances were identical. Shared output changes retained the initial checkpoint
and wrote final fields at 6,000. All 23 input files in each case remained
unchanged during execution. Original mesh validation was reused by exact mesh
identity, with no remeshing or new checkMesh claim.

Both commands finished within their 2,700-second deadlines: 831.60 seconds for
0.7 and 687.18 seconds for 0.5. They ran concurrently, so these are recorded
durations rather than a controlled performance comparison. Both produced 1,501
ordered finite force/y+ rows, all requested final fields and no SA clipping.
The comparison additionally checks every residual iteration in the final
100-sample window:

| Final-window measurement | Equations 0.7 | Equations 0.5 | Existing maximum |
|---|---:|---:|---:|
| p residual maximum | 2.26000e-5 | 1.50741e-7 | 1e-5 |
| U residual maximum | 1.47468e-6 | 3.23484e-8 | 1e-5 |
| nuTilda residual maximum | 2.03301e-7 | 8.84863e-8 | 1e-5 |
| CL span | 0.0185295 | 0.000416076 | 0.001 |
| CD span | 0.00217257 | 0.0000221647 | 0.0001 |
| CM span | 0.0104376 | 0.0000412015 | 0.001 |

The unsmoothed histories show the control's growing oscillation and the variant's
decaying oscillation. The 0.5 endpoint passes the existing short-window criteria,
with CL/CD/CM 1.06693773 / 0.01266679 / 0.00714961 and maximum y+ 0.533216.
However, its last **1,000** samples still span 0.00565847 / 0.000320039 /
0.000562683 in CL/CD/CM. These longer-window measurements are diagnostic; they
do not retroactively alter the study's acceptance policy. They show why the
short-window pass cannot establish negligible iterative error or accuracy.

The [Foundation 13 under-relaxation guidance](https://doc.cfd.direct/openfoam/user-guide-v13/fvsolution)
explains the stability/rate tradeoff. Factor 0.5 was a diagnostic choice, not a
source-prescribed acceptance value. Both equation factors changed together, so
their individual effects are not isolated. A fresh uniform-initialization run
with the candidate controls and a predeclared longer stability window is the
next check; surface accuracy, grid/geometry sensitivity and reviewed uncertainty
remain separate. No production solver controls or qualification verdict changed.

## Fresh equation-0.5 run: long-window convergence failed

The next study started from the original uniform fields on the exact
1,025-point geometry mesh. It completed its predeclared 9,000 iterations in
5,125.58 seconds with exit zero, no timeout/output-limit event and no remaining
owned solver group. All 16 original input files remained unchanged. Force and
wall histories contain 9,001 ordered finite rows and the six requested final
fields exist. SA clipping occurred 1,758 times, last at iteration 6,073, with
none in the final assessment window.

Unlike the earlier continuation's short-window check, this fresh study declared
iterations **8,001–9,000 inclusive** as its 1,000-sample window before launch.
All residual fields are required at every iteration, and the wall maximum is
taken over that same window. The result fails force stability:

| Measurement | Final 1,000 samples | Predeclared maximum | Result |
|---|---:|---:|---|
| p residual | 7.13697e-7 | 1e-5 | Pass |
| U residual | 1.45436e-7 | 1e-5 | Pass |
| nuTilda residual | 9.36401e-7 | 1e-5 | Pass |
| CL span | 0.0163229 | 0.001 | Fail |
| CD span | 0.000297707 | 0.0001 | Fail |
| CM span | 0.00209082 | 0.001 | Fail |
| Maximum wall y+ | 0.526679 | 1 | Pass |

The original last-100 report is retained separately: its CL span 0.00186893
also fails, while CD and CM spans pass. The inspected unsmoothed history shows
a large startup overshoot and slow later evolution. CL rises through the final
window, CM decreases, and CD turns upward after a minimum. The fixed endpoint
is CL/CD/CM = 1.03696031 / 0.01339713 / 0.01136167. The earlier continuation's
short-window pass therefore does not establish robust fresh initialization or
negligible iterative error. The fresh run was not extended or restarted.

Two further bounded native post-processing commands used a private copy of the
9,000 snapshot and exited with their groups absent before plots were inspected.
The independent pressure/shear force and moment reconstruction passes the same
0.001 N/Nm limits, reproduces the saved coefficients within 1e-7, and leaves the
original snapshot unchanged. Pressure/viscous CD are 0.007222897 / 0.006174228;
pressure/viscous CM are 0.011098546 / 0.000263126. Thus export consistency passes
while the underlying solution remains unconverged.

Upper-surface pressure still has zero strict local extrema in x/c 0.003–0.02.
At the same 22 covered Gregory stations, RMSE is 0.155004, chord-weighted RMSE
0.0634659 and maximum absolute difference 0.445340. These are worse than the
earlier snapshots; the Reynolds-number mismatch and unknown experimental
uncertainty remain. The retained manually transcribed Ladson pressure-moment
interpolations differ by +0.00603701 / +0.00631241 / +0.00629663 for the three
grit series. These unconverged differences are diagnostic, not a validated
accuracy or model-form-error estimate.

This result motivates checking initialization: the initial uniform field
produces a large transient before the later drift. A separate bounded
potential-flow initialization diagnostic is being prepared to seed velocity
and flux while preserving pressure, turbulence fields and all final RANS
dictionaries. The [Foundation 13 solver description](https://doc.cfd.direct/openfoam/user-guide-v13/standard-solvers)
and inspected installed source describe this velocity/flux calculation. Whether
it improves this case is a hypothesis to test, not an established correction.
No production template, model, acceptance limit or support entry has changed.

## Potential-flow initialization diagnostic: rejected

Four private initializer configurations were checked before allowing another
long RANS solve. None produced an accepted starting field. The first two native
commands exited zero but farfield-owner velocities were far below the required
freestream. Inspection of Foundation's `createFields.H` showed that the utility
zeros internal U and infers the potential boundary from the pressure boundary;
blindly reusing the RANS mixed boundaries did not preserve the intended
through-flow. The original ASCII-only assessment reader also failed on native
binary fields; a count/delimiter/finite-value-checked Linux DP/Int32 reader was
used to assess the existing outputs without repeating those native commands.

A velocity-imposed/all-Neumann-pressure configuration stopped in `adjustPhi`:
the initial internal flux was zero, so its normalization was effectively zero
despite printed matching boundary inflow/outflow. The fourth diagnostic used
an explicitly supplied Neumann velocity-potential field and gauge reference.
Its dummy initializer pressure field was not solved. It separately required
boundary flux closure and farfield-owner velocity checks, then restored the
actual RANS U/pressure boundary metadata and all solver dictionaries. Only the
computed internal U and new phi would differ from the original RANS inputs.

That native initializer exited zero in 9.41 seconds. The independent outer
flux imbalance is 3.58e-17 relative to total absolute flux, within its
predeclared 1e-8 bound. However, maximum farfield-owner velocity error is
**1.3924%**, exceeding the **1%** bound declared before this attempt. A separate
native cell-centre diagnostic on a private copy locates the largest internal
speed, **4,584.70 m/s** (89.82 times freestream), immediately beside the trailing
edge at x/c = 1.000000938, z/c = -6.72e-8. These observations do not establish
the cause of the original RANS drift, but they rule out accepting this
initializer on its current evidence. The 1% limit was not relaxed.

All initializer/diagnostic commands are terminal with owned groups absent.
The generated fields, rejected configurations, native errors, reader repairs
and unchanged-source checks are retained. No new RANS solve, production
initializer or qualification entry was created. Further work must resolve the
original iterative convergence and grid/geometry sensitivity, rather than
substitute these finite but unsuitable potential-flow fields.

## Saved-field drift and wall-distance audit (#416 / #431)

After the restart, the retained 8,900 and 9,000 snapshots were compared without
restarting RANS. Their source hashes were checked before and after assessment.
Previously exported cell centres were reused only after verifying the complete
mesh identity. The maximum velocity change is 0.00551512 U∞ at
(x/c, z/c) = (1.050647, 0.029866); maximum nuTilda change is 49.9400 molecular
viscosities at (1.003558, 0.025086). Beyond 20 chord lengths, the maximum velocity
change is 0.0000567657 U∞. These are raw per-cell differences between steady
iterations, not a physical-time mode or volume-weighted error estimate. The
inspected scatter plots locate the main turbulence drift in the upper aft
boundary layer and wake; they do not identify its cause.

A private native post-processing copy explicitly constructed and exported
`wallDist::New(mesh()).y()`. Simply requesting `yWall` first exited zero with a
missing-object warning: this demand-driven field had not been constructed. That
failed export was detected and retained, and no RANS iteration was run. The
successful baseline and corrected exports took 3.855 and 4.153 seconds, including
any dynamic compilation; both owned process groups were absent afterwards.

The independent calculation projects each of 359,493 cell centres onto every
one of the actual 3,296 extruded wall segments, clamping projections to endpoints.
It checks binary counts, finite values, closed wall contours, extrusion geometry,
dimensions and mesh identity. It measures distance to the **mesh wall**, not the
analytic NACA formula. At the lower sharp-edge cell 165790, native distance is
2.11689725482e-6 m while exact segment distance is 9.40400600113e-7 m: a
**125.105902% overestimate**. The symmetric upper cell has the same error. All
3,296 wall-owner cells agree within 8e-11 relative error; the full-field 99th
percentile absolute relative error is 0.536378%.

Installed Foundation source `cde978a97c939b1d5c8f2efce4e12f9b9ec460a9` defaults
`meshWave` to two wall-face correction layers. Its `fvPatchDistWave::wave` treats
a negative correction count as a wave over the complete mesh. A private candidate
changed only `wallDist` to `method meshWave; nCorrectors -1;`, apart from identical
post-processing output controls. Before that candidate ran, the distance study
declared a maximum absolute relative error of 1e-4 across every cell. This is a
distance-calculation diagnostic criterion, not a CFD coefficient tolerance.

The candidate removes the original sharp-edge extreme, but its remaining maximum
error is **0.0116650931 (1.166509%)**, at (0.478231, -0.147105). Its 99th percentile
error remains 0.513044%. It therefore **fails** the declared distance criterion.
The topological wall-face wave does not supply the independent nearest segment
for every cell. No production template was changed. The
[TMR SA definition](https://tmbwg.github.io/turbmodels/spalart.html) specifically
requires distance to the nearest wall surface, including a sharp corner or edge;
substituting distance to a face centre can introduce grid dependence. The
relationship between this discrepancy and the force drift still needs a
controlled numerical comparison.

The maintained checker and controls are now in the repository:

```sh
python3 -B scripts/cfd/test-wall-distance.py -v
python3 -B scripts/cfd/check-wall-distance.py \
  --case /path/to/private-postprocessed-case --time 9000 \
  --centres-case /path/to/case-with-identical-mesh --centres-time 0 \
  --format linux-dp-int32 --maximum-relative-error 0.0001 \
  --output /path/to/new-distance-evidence
```

NumPy is required. Inputs must be static x-z extrusions, Linux little-endian
double-precision/Int32 native binary fields, and contain `yWall` / `C` at the
specified times. This narrowly scoped checker does not support general 3D or
other native formats. It records all input hashes, verifies they remain unchanged,
preserves failed assessments, refuses to overwrite earlier evidence, and never
executes OpenFOAM. Its output is always explicitly unqualified. The 13 test groups
cover analytic projection/corner distances, a nearest-centre counterexample,
malformed binary evidence, wrong units, invalid walls, mesh mismatch and mutation,
and CLI failure retention. Both actual native fields reproduce the above failed
distance results through the maintained checker.

Evidence is retained in
`.worktrees/release-evidence/cfd-wall-distance-431-20260908/`, including the
failed exports/read attempts, candidate plan, snapshots, exact distances,
scripts, hashes and inspected scientific plots. A usable correction must pass
the independent distance check and then undergo paired RANS sensitivity and
fresh convergence checks. Reference uncertainty and geometry/grid sensitivity
remain additional qualification requirements.

## Direct nearest-face distance passes; force drift remains (#431)

The next source inspection found a separate propagation threshold in
[Foundation 13's FvFaceCellWave](https://cpp.openfoam.org/v13/FvFaceCellWave_8C_source.html):
the default is 1e-2. A private export tightened both point/face wave thresholds
to 1e-10 while retaining the complete wall-face correction. Native logging
confirmed the changed thresholds. Maximum relative distance error decreased to
**0.00143030119 (0.143030%)**, but still exceeded the unchanged 1e-4 criterion.
The original and tightened-wave failures remain retained.

[`aerotuiNearestWall`](../../scripts/cfd/wall-distance/README.md) now supplies a
separate serial diagnostic `patchDistMethod`. It builds an indexed tree of the
actual selected wall faces and queries the nearest point on those faces for each
cell. It uses the ordinary `wallDist` field consumed by the turbulence model;
there is no replacement turbulence equation or altered acceptance limit. Empty
wall selections, failed searches and non-positive/non-finite cell distances fail.
Distributed execution is explicitly refused because a global parallel wall
search is not implemented. Production templates do not select this method.

The native export completes with **359,493 cells / 3,296 wall faces**, and the
maintained independent checker passes with maximum relative distance error
**7.93736862e-11** against the same 1e-4 limit. Input/mesh identities are checked
and all original source files remain unchanged. The build took 7.013 seconds,
the native export 45.429 seconds, and the independent check 37.259 seconds.
Native compilation emits existing overloaded-virtual warnings from Foundation
headers; this is not a warnings-as-errors or cross-platform compatibility claim.

Two search optimizations were measured and not adopted. Increasing tree
duplication from 3 to 100 preserved the distance field bit for bit but took
105.782 seconds. Seeding the face search radius from a projection onto a real
face also preserved the field bit for bit, with no fallback searches, but took
47.118 seconds. The latter uses the face centre only to select an initial face,
never as the physical distance. Neither observation justifies replacing the
simpler checked implementation. These individual native durations include any
export-function compilation and do not constitute a controlled speed benchmark.
Startup cost remains open; this diagnostic is not on the app discovery/cache path.

A predeclared paired sensitivity study then copied the original unconverged
9,000 snapshot into two new cases and ran each for exactly 300 additional
iterations. The original was not extended or restarted. Both copies loaded the
same hashed plugin library; only `system/fvSchemes` differed, selecting native
meshWave or direct nearest-face distance. Mesh, initial fields, physical/model
inputs, equation relaxation, spatial schemes and linear tolerances were equal.
Each command had a 900-second deadline and a 64 MiB log limit.

Both completed with exit zero, no timeout/interruption/output-limit event,
301 ordered finite force/y+ rows, finite requested final flow fields and all
23 input files unchanged. All owned solver groups were absent before assessing
and inspecting the plots. No SA clipping occurred. The final-100 diagnostics
use the existing limits; they do not replace the failed fresh study's required
1,000-sample window:

| Measurement | meshWave control | Direct nearest face |
|---|---:|---:|
| Native duration (s) | 156.060 | 172.795 |
| Final CL | 1.0426161734 | 1.0426157962 |
| Final CD | 0.013403311708 | 0.013403254159 |
| Final CM | 0.010427547749 | 0.010427726260 |
| Final-100 CL span (limit 0.001) | 0.0018473572 — fail | 0.0018472126 — fail |
| Final-100 CD span (limit 0.0001) | 3.217387e-6 — pass | 3.236226e-6 — pass |
| Final-100 CM span (limit 0.001) | 0.000302009 — pass | 0.000301954 — pass |
| Maximum y+ in that window | 0.527677185 | 0.527677183 |

All required residuals in that window pass. Nearest minus control endpoint
differences are **-3.772e-7 / -5.7549e-8 / +1.78511e-7** for CL/CD/CM.
The inspected raw histories show the same continued lift rise and moment fall.
This bounded test provides no evidence that the wall-distance discrepancy is the
dominant cause of the observed drift; it does not prove negligible influence for
every initialization, mesh or longer trajectory. Fresh convergence and reviewed
geometry/grid/reference acceptance remain unresolved. Iteration controls are the
next convergence investigation, retaining accurate-distance checks.

The method's native ABI/distribution, parallel search, normals, wider geometries
and fresh RANS qualification remain unaccepted. The source is kept as diagnostic
tooling so the successful distance correction and its limits can be reproduced.
Evidence is under
`.worktrees/release-evidence/cfd-nearest-wall-431-20260908/`, including native
libraries/source, failed candidates, the declared paired plan, complete logs,
snapshots, source invariants, assessments and inspected scientific plots. An
early checker invocation correctly rejected a missing field while the first
nearest-face export was still running; its error is retained. The same native
handle was allowed to finish, and the completed output was then assessed without
restarting that export. No TUI was changed or opened.

## SIMPLEC coupling and relaxation sensitivity (#416)

The next bounded study uses the same original unconverged 9,000 snapshot and
the independently checked nearest-wall library. The preceding nearest-wall
control is reused after verifying its complete archived checksum inventory;
it is not rerun. Two new candidates each take exactly 300 steps, with the same
900-second deadline and 64 MiB output cap. Only `fvSolution` changes numerically;
the library path changes to a private copy with identical bytes. Initial fields,
mesh, physical/model inputs, spatial schemes and linear tolerances are unchanged.

Foundation 13's `correctPressure.C` implements the `consistent` coupling branch;
`fluidSolutionControl` defaults it to false. Its `pitzDailySteady` tutorial enables
the branch and uses equation relaxation 0.9 without pressure under-relaxation.
The [Foundation 13 guide](https://doc.cfd.direct/openfoam/user-guide-v13/backwardstep)
warns that these relaxation settings are sensitive to the case. These sources
justify a diagnostic comparison, not a universal preset. The first candidate
sets only `consistent yes`, retaining pressure/U/SA relaxation 0.3/0.5/0.5.
The second also changes those factors to 1/0.9/0.9.

Both finish with exit zero, unchanged inputs and their owned groups absent.
Each has 301 ordered finite force/y+ rows and finite final flow fields. Their
numerical verdicts differ from mere successful process completion:

| Measurement | Archived baseline | Consistent, 0.3/0.5/0.5 | Consistent, 1/0.9/0.9 |
|---|---:|---:|---:|
| Native duration (s) | 172.795 | 199.751 | 225.202 |
| Final CL | 1.0426157962 | 1.0426054297 | 1.0610078268 |
| Final CD | 0.013403254159 | 0.013403519908 | 0.012219929261 |
| Final CM | 0.010427726260 | 0.010429258293 | 0.009386814432 |
| Final-100 CL span (limit 0.001) | 0.00184721 — fail | 0.00184740 — fail | 0.04187834 — fail |
| Final-100 CD span (limit 0.0001) | 3.23623e-6 — pass | 3.09935e-6 — pass | 0.00543312 — fail |
| Final-100 CM span (limit 0.001) | 0.000301954 — pass | 0.000302107 — pass | 0.02432806 — fail |
| Required final-100 residuals | Pass | Pass | Fail |
| Maximum final-100 y+ | 0.527677 | 0.527676 | 0.532651 |
| SA clipping events | 0 | 0 | 150 |

The coupling-only candidate changes endpoint CL by -1.03665e-5 and leaves its
final-window slope essentially unchanged: 1.86630e-5 versus 1.86650e-5 per steady
iteration. It does not resolve the drift. The joint 0.9 candidate develops strong
force oscillations, with SA clipping first at 9,119 and still present at 9,300.
Its final-window p/U/SA residual maxima are 3.13398e-5 / 6.18544e-5 / 6.72770e-5,
all above 1e-5. The raw plots were inspected after native completion. A small
linear trend through those oscillations cannot substitute for the failing spans.
The joint changes do not isolate pressure, momentum and turbulence relaxation.

A separately declared follow-up keeps the same initial state and consistent
coupling, with pressure/U/SA factors 1/0.9/0.5. It isolates the SA factor relative
to the rejected joint 0.9 case. That candidate diverges catastrophically and
exits with **SIGFPE at iteration 9,286**, after 281.525 seconds. It retains only
286 ordered finite force/y+ rows through 9,285; its last recorded CL/CD/CM are
-7.88124e31 / -1.89572e31 / +6.88514e31. There are 17 SA clipping events, beginning
at 9,267. Finite numbers of this magnitude do not establish usable outputs.
Required 9,300 fields are absent. All 23 input files remain unchanged and the
owned group is gone. An operator-stop check found the run already terminal and
sent no signal. The original case was not modified or extended.

The system core and native log both locate the exception in `GAMGSolver::scale`
during pressure correction. A read-only GDB examination confirms a single thread
and the pressure-solver stack; exact source lines/arithmetic operands are not
available in the optimized libraries. Numerical blow-up preceded the exception,
but the specific failing arithmetic operation is not proven. No OOM event appears
in the inspected kernel-journal interval. The temporary extracted core was deleted;
only the diagnosis and debugger output are retained with the study. The loaded
nearest-wall plugin does not appear in the failing stack. This is a native
diagnostic failure, not a TUI crash.

None of these controls justifies a fresh run or production promotion. The mixed
failure also prevents attributing the joint candidate's instability solely to
its SA relaxation. The next investigation should examine local pseudo-time
stepping and its effect on nonlinear stability, keeping the physical/model and
spatial-discretisation inputs fixed and retaining exact wall distances. Any new
method needs a predeclared bounded comparison before fresh convergence; the
failed original and candidates must not be silently continued or retuned.

Evidence is retained under
`.worktrees/release-evidence/cfd-simplec-416-20260908/`, including both declared
plans, input patches, runtime identities, complete and failed histories, immutable
source checks, native source, crash diagnosis and inspected raw-history plots.
The original two-candidate assessment remains separate from the failed follow-up.
No production code or acceptance limits changed; no TUI was opened.

## Local pseudo-time stepping: timestep-sensitive, not converged (#416)

The next study retains the same original 9,000 snapshot, exact nearest-wall
library, physical/model inputs, mesh, spatial schemes and linear tolerances.
The archived nearest-wall control is reused after verifying its 307-file evidence
inventory. Two new cases select `localEuler`, PIMPLE with one outer and two
pressure correctors, one non-orthogonal correction, no consistent branch and no
explicit field/equation relaxation. Local-step smoothing is 0.1, damping is 1,
and the maximum local timestep is 1 second. Only `maxCo` differs: 0.5 or 1.

The [Foundation 13 source guide](https://cpp.openfoam.org/v13/classFoam_1_1fv_1_1localEulerDdtScheme.html)
and installed `pitzDailyLTS` tutorial establish the local Euler/PIMPLE route.
The native implementation adds an implicit per-cell pseudo-time term to the
momentum and SA equations. This is a method comparison against SIMPLE, not an
isolated one-key change. The goal is a steady fixed point; these histories do not
represent a shared physical timestep or qualified unsteady flow.

Both commands complete all 300 steps with exit zero inside their 900-second
deadlines and 64 MiB log caps. Each retains 301 ordered finite force/y+ rows,
finite final flow fields, positive `rDeltaT` for all 359,493 cells, and 300 raw
and smoothed timestep-range records. All 23 original inputs remain unchanged,
with no SA clipping, timeout, interruption or remaining native group. A declared
resource stop for non-finite or magnitude-over-100 printed coefficients does not
trigger. This stop is not an acceptance limit; the original, much tighter force
criteria remain unchanged. The private runner sets `RLIMIT_CORE` to zero, also
verified in the first native process's limits, without changing system settings.

| Measurement | Courant 0.5 | Courant 1 |
|---|---:|---:|
| Native duration (s) | 287.440 | 531.231 |
| Final CL | 1.0371951447 | 1.0368557887 |
| Final CD | 0.012862712713 | 0.012348913044 |
| Final CM | 0.012193858850 | 0.013197624437 |
| Final-100 CL span (limit 0.001) | 0.000290057 — pass | 0.002463915 — fail |
| Final-100 CD span (limit 0.0001) | 0.000108849 — fail | 0.000607283 — fail |
| Final-100 CM span (limit 0.001) | 0.000114390 — pass | 0.001718737 — fail |
| Maximum final-100 y+ | 0.527403 | 0.528696 |
| Final minimum local timestep (s) | 1.21534e-8 | 2.43050e-8 |
| Final median local timestep (s) | 1.65055e-5 | 3.29752e-5 |
| Final maximum local timestep (s) | 0.161255 | 0.322515 |

All required final-window initial residuals are below 1e-5, but pseudo-time terms
and changed normalization prevent treating them as an independent steady-defect
measurement. The raw plots show smooth remaining drift at Courant 0.5 and
persistent rapid force oscillation at Courant 1. Neither passes force stability.
The longer Courant-1 duration includes substantially more pressure iterations;
these are observed durations, not a controlled performance benchmark. No new
production preset, fresh convergence result or qualified tuple follows.

Before the pair finished, a conditional follow-up plan declared 20 sweeps with
the original steady SIMPLE controls from each saved 9,300 snapshot, including
the archived baseline. It measures the first-sweep residuals and force rebound
without claiming an exact independent nonlinear residual or long-window
convergence. It operates on new copies after the completed pair is assessed.

All three return checks complete their 20 sweeps, with 21 ordered finite
force/y+ rows, finite final fields, no clipping and owned groups gone. Durations
are 58.193 / 55.789 / 54.939 seconds for baseline / Courant 0.5 / Courant 1,
inside separate 180-second deadlines. The 23 / 24 / 24 inputs remain unchanged;
the extra LTS file is the saved local reciprocal timestep. All source snapshots
are unchanged. First force rows reproduce the respective saved endpoints.

| Return-to-steady measurement | Baseline snapshot | Courant-0.5 snapshot | Courant-1 snapshot |
|---|---:|---:|---:|
| First-sweep CD change | -2.556e-8 | +0.000163490 | +0.000229960 |
| First-sweep p initial residual | 4.22634e-7 | 0.001502208 | 0.001569947 |
| Sweep-20 p initial residual | 4.19457e-7 | 3.14497e-5 | 2.99149e-5 |
| CL change after 20 sweeps | +0.000369895 | +0.001276533 | +0.002823870 |
| CD change after 20 sweeps | -0.000001217 | +0.000284941 | +0.000631369 |
| CM change after 20 sweeps | -0.000060010 | -0.000742829 | -0.001748962 |

Both LTS snapshots change CD by more than the existing 0.0001 span criterion in
the very first steady sweep. Their pressure residuals remain above 1e-5 after
20 sweeps. The inspected raw return histories show force rebound and oscillation;
the baseline has a much smaller, smooth change. These measurements establish
that the examined LTS endpoints are not close enough to the original steady
operator's fixed point. They do not establish that the LTS method cannot
eventually converge, nor identify a specific implementation bug. Neither a
smaller pseudo-time force span nor low pseudo-time residuals can qualify them.

The next numerical investigation should examine pressure/flux consistency and
spatial operators on the actual mesh before more iteration tuning. The pronounced
pressure-residual change supplies a concrete focus; it is not proof of the root
cause. Do not repeat these unchanged candidates or loosen criteria. Fresh runs,
geometry/grid/reference review and runtime capture acceptance remain open.

Plans, copied native source, complete cases, local timesteps, original-input and
restart hashes, all native/assessment receipts, and inspected plots are retained
under `.worktrees/release-evidence/cfd-lts-416-20260908/`. Production code and UI
are unchanged. No TUI was opened, and every owned study process is closed.

## Saved-state balance and trailing-edge reconstruction (#416 / #432)

The next diagnostic reads private copies of the baseline and two LTS snapshots
at 9,300 and after their 20 steady sweeps, 9,320. It performs no solve, relaxation
or time advance. All six evaluations finish in **2.958–3.578 seconds**, and all
original/private input hashes remain unchanged. The prior 246-file evidence
archive was checksum-verified before use.

The diagnostic assembles the **unrelaxed steady momentum matrix** from the
installed Foundation 13 convection and incompressible transport operators and
the stored `U`, `p`, `phi` and turbulent viscosity. It exports the matrix residual
per cell volume and diagonal, face-flux divergence, divergence of interpolated
cell-velocity flux, and both pressure gradients. Model validation is evaluated
after the primary residual because it recomputes `nut` from `nuTilda`; its effect
is exported separately. These are diagnostic norms, not substitutes for the
declared convergence/force/reference gates or an exact global nonlinear solve.

Near-body region: **243,726 cells**, `-0.1 <= x/c <= 1.5`, `|z/c| <= 0.2`.
The following maxima use cell flux imbalance divided by the sum of absolute
face fluxes, and momentum residual per volume divided by the local momentum
diagonal and freestream speed (51.0441 m/s):

| Snapshot | Local continuity maximum | Diagonal-scaled momentum maximum |
| --- | --- | --- |
| Baseline 9,300 | 0.000634858 | 0.0000495653 |
| Baseline +20 steady | 0.000603893 | 0.0000492746 |
| LTS 0.5, 9,300 | 0.205215 | 0.0148666 |
| LTS 0.5, +20 steady | 0.0425835 | 0.00112538 |
| LTS 1, 9,300 | 0.367478 | 0.237445 |
| LTS 1, +20 steady | 0.211481 | 0.00222736 |

The LTS states retain much larger local defects, including after the return to
steady operation. Maxima alone do not describe their spatial extent; the archive
also records percentiles, volume-weighted RMS values and locations for six
regions. Interpolated velocity flux differs from corrected face flux even in
the baseline; the [installed pressure-correction algorithm](https://cpp.openfoam.org/v13/incompressibleFluid_2correctPressure_8C_source.html)
explicitly constructs them differently. That difference alone is not a bug.
Native integrated divergence agrees with boundary flux, and an independently
integrated field check closes within 1e-9 m³/s. A manufactured constant-vector
flux closes locally below **3.5e-15** relative on every cell.

A second manufactured check prescribes `x + 2z` at cell and boundary-face
centres. The expected gradient is `(1, 0, 2)`; its relative reconstruction error
is identical across all six snapshots because the mesh is unchanged:

| Region / scheme | 95th percentile | Maximum |
| --- | --- | --- |
| Near body, Gauss linear | 0.134228 | 1.171866 |
| Near body, leastSquares | 2.53576e-12 | 0.000172589 |
| Leading edge, Gauss linear | 0.104725 | 0.388788 |
| Leading edge, leastSquares | 2.90751e-13 | 0.0000263863 |
| Trailing edge, Gauss linear | 0.129957 | 1.171866 |
| Trailing edge, leastSquares | 4.33232e-12 | 0.0000152592 |

Least squares is not uniformly exact: its whole-mesh maximum is **0.223444**
in the far field near `(991.32, -479.84)`. No broad reconstruction acceptance
is inferred from its improvement near the body.

Independent polygon-face calculations inspect seven selected cells, including
the five largest affine errors, the largest momentum-acceleration defect, and
one control. Exact analytical face values recover the expected gradient within
**8.1e-11** relative, while the actual centre-to-face interpolation reproduces
the native Gauss gradient within **1.31e-10**. The high errors are therefore
reproduced independently from geometry, rather than inferred from solver logs.

The five largest affine errors lie at the **outer trailing-edge layer/fan
junction**, near `(x/c, z/c) = (1.00375, -0.02722)`, with adjacent cell-volume
ratios around **33.52**. The largest momentum-acceleration cell lies near
`(1.00381844, 0.02718675)` and has a neighbour **321.71 times its volume**.
The selected upper cell's non-orthogonality is only 31.96°: passing the existing
70° gate does not establish smooth grading or accurate reconstruction.
[Issue #432](https://github.com/sebishogun/Aerotui/issues/432) tracks the mesh
transition repair, geometry accuracy and required subsequent qualification.

### Pressure-gradient-only sensitivity: rejected

A plan posted before launch changes only `grad(p)` to `leastSquares` on the
original archived 9,000 restart, retaining the mesh, physics, exact wall distance,
other schemes, linear tolerances and pressure/U/SA relaxation 0.3/0.5/0.5.
Corrected pressure face-normal gradients also consume `grad(p)`, so their effect
is not separately isolated. The original unchanged 300-step baseline is reused.

The candidate diverges. Its predeclared force-magnitude sentinel stops the
native group after **199.200 seconds** with SIGTERM. There are **206 finite
ordered force rows through 9,205**, and the log reaches 9,206. The last CL/CD/CM
are **-117.686960 / -40.336397 / 86.084831**. It records **145 SA clipping events**,
starting at 9,027; all 23 inputs remain unchanged. There is no final 9,300 field
or completed 300-step acceptance. The group is gone, no crash occurred, and
the original divergence/force/convergence limits were unchanged.

Neither the pressure-only switch nor another unchanged iteration extension is
an accepted fix. The next work is the specifically located mesh transition:
check tangential geometry spacing against layer/fan growth, correct grading
while preserving measured geometry accuracy, then repeat spatial and complete
CFD acceptance. No production setting or qualified tuple is promoted.

Evidence is retained under `.worktrees/release-evidence/cfd-balance-416-20260908/`:
native diagnostic source/binary, copied inputs, exported fields, failed prototype
and compile receipts, assessments, independent face reconstruction, the failed
pressure-only case and three inspected scientific figures. Initial compilation
needed Foundation 13 header/API adjustments; the first diagnostic evaluated
momentum after model validation and was retained separately before correcting
the evaluation order. Every owned native/assessment group is closed. No UI code
changed, and no TUI or desktop window was opened.

## Vertex-only trailing-edge repair: rejected (#432)

A single private candidate removes redundant polygon vertices within **1e-7
chord**, retaining sharp corners and coordinate extrema. The 2,048 original
vertices become 1,698; maximum measured deviation is 9.9719131e-8 chord.
Mesh and solver settings remain unchanged, and the reproduction script yields
byte-identical input. Gmsh 4.15.2/Foundation 13 preparation passes in 56.362 s:
348,075 cells, maximum non-orthogonality 42.3811°, skewness 0.615145. A 2.818 s
mesh-only diagnostic evaluates geometry and affine reconstruction; no solve runs.

| Metric | Original | Vertex-only candidate |
| --- | --- | --- |
| Outer junction maximum adjacent volume ratio | 1,513.52 | 14.3190 |
| Outer junction maximum affine relative error | 1.171866 | 0.631988 |
| Whole-mesh maximum adjacent volume ratio | 1,513.52 | 7,366.48 |
| Whole-mesh maximum affine relative error | 1.171866 | 0.900073 |
| Maximum sampled wall normal error / chord | 6.897917e-7 | 6.897917e-7 |

The junction region uses `0.99 <= x/c <= 1.06` and
`0.005 <= abs(z/c) <= 0.04`, including internal faces with either centre inside.
The new ratio scans every relevant internal face; the earlier 321.71 ratio was
for one selected cell. Both predeclared focused screens (<10 volume ratio and
<0.2 affine error) fail. The candidate's largest volume ratio moves to the inner
wall/fan junction near `x/c=0.999633`. The sampled wall normal error is unchanged
at its maximum; arc-length RMS rises from 1.208568e-7 to 1.223531e-7. Neither
measure is a continuous analytic geometry bound.

Actual polygon-edge plots confirm the trade-off: coarsening tangential input
spacing improves the outer fan join while worsening the join near the wall.
The candidate is rejected without a solver run or production change. The next
mesh repair must handle both ends of the fan or replace that topology, with a
maintained grading check. Do not repeat the same vertex-only candidate.
All owned processes are closed; nine solver inputs and source/candidate geometry
hashes are unchanged. Evidence and the inspected `mesh-transition.png` are in
`.worktrees/release-evidence/cfd-mesh432-vertex-20260908/`. No TUI opened.

## Subsequent topology checks (#432)

The native Gmsh tail construction passes generic mesh checks but moves the
largest defect to its short downstream end: adjacent-volume ratio 1,127.17 and
affine reconstruction error 1.31341 near x/c=1.027. Its inner join is much smoother
(ratio 1.17694, error 0.046086), which is insufficient to accept the whole mesh.
A longer embedded wake with varying normal spacing fails closed-loop meshing;
a finite endpoint cap instead fails edge recovery. No CFD solve followed, and
none of these variants changes production meshing settings or qualification.

The [execution record](../roadmap/RELEASE_EXECUTION.md) records the failed stages.
Their meshes, inputs, source references and process receipts are retained under
`.worktrees/release-evidence/cfd-mesh-preview433-topology432-20260908/`.
The [mesh preview](cfd-mesh-preview.md) now reproduces the native grading
measurements and draws real computational edges over the selected airfoil in the
release worktree. Async loading, caching, pre-solve navigation and exact mesh
reuse by both backends are implemented locally. Desktop and native platform
acceptance remain open, as does topology repair.

### Direction of the downstream cap jump

A read-only inspection of the retained tail mesh resolves which cells need
grading. At internal face 314790, quadrilateral section cell 157351 has volume
1.223168e-10 m³ and triangular section cell 347448 has volume 1.085169e-13 m³
(unit chord, 0.1 m span). The triangle is **1,127.17 times smaller**. The five
largest jumps all have this direction: a long, thin tail quadrilateral joins a
tiny triangle. The shared in-plane edge is 1.664214e-6 m long; the quadrilateral's
equivalent perpendicular width is 7.349824e-4 m, while the triangle's altitude is
1.304122e-6 m. Actual polygon-edge plots confirm the abrupt aspect-ratio change.

This rules out treating the largest jump as an oversized exterior triangle to
refine. Isotropic refinement alone would reduce the already smaller cell; the
next candidate must address the tail's streamwise spacing or transition
topology. This is a diagnosis, not a validated repair. Both inner and outer joins,
wall accuracy, native mesh checks and the existing focused screens (<10 volume
ratio, <0.2 affine error) still need to pass before a solver run.

The seven inspected mesh/field files match the existing archive's checksums.
Exact cell coordinates, reproduction script, inspected plot and exited-process
receipt are retained under
`.worktrees/release-evidence/cfd-mesh432-cap-inspection-20260908/`.
No new mesh, CFD solve, production code change or TUI session was needed.

### Uniform streamwise tail grading rejected

One predeclared coordinate candidate shortens the final tail intervals without
changing connectivity, airfoil/farfield nodes or any y/z coordinates. In the last
0.018 chord before the existing cap, a cubic map makes streamwise intervals
progressively shorter; its final interval is 1.262539e-6 m instead of
7.423293e-4 m. The displacement is fully applied through |z/c|=0.03 and smoothly
removed by 0.08. The exact formula, fixed parameters and source hashes are in
the retained `plan.json`; there was no parameter sweep or production change.

The original worst cell pair improves from ratio 1,127.17 to 1.91706. That local
improvement is insufficient: shortening every tail row in the same way produces
thin, highly non-orthogonal cells where the outer rows are taller. The candidate
has 42 internal faces above 70°, and the existing conversion gate rejects it.
The source and candidate both have 351,409 cells and positive volumes.

| Metric | Retained native tail | Coordinate candidate |
| --- | ---: | ---: |
| Maximum non-orthogonality | 45.783243° | 89.499583° |
| Maximum aspect ratio | 530.294742 | 1,494.214976 |
| Maximum skewness | 0.599552 | 0.541762 |
| Whole-mesh maximum adjacent-volume ratio | 1,127.167992 | 998.656822 |
| Near-body maximum affine relative error | 1.313410 | 62.972966 |
| Inner-region maximum affine relative error | 0.046086 | 0.046086 |

The new worst face is near (x/c,z/c)=(1.031354,-0.027445). Its normal and the
neighbouring cell-centre displacement independently reproduce native
non-orthogonality within 5.9e-10°. The actual-edge comparison plot shows the
compressed outer rows and adjacent triangles. Even the original cap triangle's
affine error remains 0.311435, above the 0.2 screen, after its size ratio improves.
The full junction/tail-end screens fail; the inner-region screens pass.

All 11 pinned source geometry/mesh/solver files remain unchanged, as do the
candidate's wall geometry measurements. Five bounded stages ran under verified
two-CPU / 2 GiB / zero-swap limits; the failed conversion and successful static
affine diagnostics are recorded separately. All owned groups and transient scopes
have exited. The static diagnostic performs no CFD solve or time advance.
Evidence is in `.worktrees/release-evidence/cfd-mesh432-tail-grade-20260908/`.
The next repair must account for the different normal spacings across the wake
and its outer transition; repeating this uniform coordinate map is not justified.
Both joins and all existing quality/geometry screens remain required. No TUI ran.

### Replacement wake block: native quality passes, reconstruction remains open

A private prototype preserves all 153,700 body wall-layer quadrilaterals and
3,074 airfoil edges from the retained native tail mesh. It replaces the 3,700
short tail cells with a conforming 20,000-cell wake block extending to x/c=1.5,
then remeshes only the exterior. Streamwise intervals grow geometrically from
0.000742329 to 0.005927462 m over 200 columns. Cubic Hermite interpolation changes
the original normal spacing into uniform downstream rows, matching the last
streamwise interval. The first column shares the exact original vertices.
Every exterior interface segment is fixed and matched before one-layer extrusion.
The frozen plan fixes this construction before native execution; no production
generator, solver setting or qualification entry changes.

The complete 385,632-cell mesh has positive signed areas/volumes and passes the
production Foundation 13 conversion and `checkMesh`: maximum non-orthogonality
45.332657° and skewness 0.510064. Construction takes 11.471 seconds, including
5.880 seconds of exterior Gmsh meshing; conversion/checking takes 20.789 seconds.
The whole-mesh maximum adjacent-volume ratio falls from 1,127.167992 to
23.806275. This is a useful topology improvement, not numerical acceptance.

| Region | Maximum volume ratio | Maximum affine relative error |
| --- | ---: | ---: |
| Inner trailing edge | 1.204110 | 0.226779 |
| Original outer junction | 21.337270 | 0.442610 |
| Original short-tail end | 10.364012 | 0.263361 |
| Extended wake, 1≤x/c≤1.55 and absolute z/c≤0.4 | 18.492558 | 0.621748 |
| New cap, 1.45≤x/c≤1.55 and absolute z/c≤0.4 | 5.800724 | 0.621748 |

The existing <10 ratio / <0.2 affine screens are unchanged and fail. Four inner
wake quadrilaterals exceed the affine limit, worst near (1.002642,-0.000002951).
In the original outer-junction region every quadrilateral is below 0.04 error;
65 triangles exceed 0.2. At the new cap, 197 triangles and one quadrilateral
exceed it. The largest remaining volume jump is at the body-layer/exterior
interface near (0.091071,-0.070740); the whole-mesh affine maximum is 1.056815
near the leading edge. These locations separate the inner wake-growth defect
from the remaining quad/triangle interfaces. Neither can be hidden by reporting
only the former cap pair or by accepting generic mesh quality alone.

The actual mesh-preview reader accepts the new mesh and reproduces native
maximum grading to 8.96e-15 relative and native centres within 3.42e-13 m.
Actual-edge plots of the model, trailing edge, downstream cap and worst grading
cell were inspected. The source airfoil/mesh/physics files remain unchanged;
the 3,074 measured wall segments retain their geometric accuracy. Seven bounded
stages run under verified two-CPU / 2 GiB / zero-swap scopes and all exit cleanly.
No physical CFD solver or TUI ran. Evidence is retained under
`.worktrees/release-evidence/cfd-mesh432-wake-block-20260908/`.
Further wake-growth and interface work is required before solver qualification.

### Logarithmic wake heights: inner screen improves, outer mesh still rejected

The September 11 diagnostic changes one fixed interpolation law from the prior
wake prototype. It interpolates positive normal cell heights in logarithmic
space, reconstructing positions from the centreline. Initial/final heights and
slopes, streamwise spacing, all retained body cells and airfoil edges, exterior
mesher settings and acceptance limits are unchanged. It produces 380,434 cells.

The targeted inner trailing-edge region now passes: maximum affine relative
error **0.046174** versus 0.226779 previously, and adjacent-volume ratio
**1.177527**. This supports the height law as a component of further work;
the complete candidate is rejected. The remeshed exterior contains four faces
above 70 degrees, all joining exterior triangles near the leading edge. Maximum
non-orthogonality is **78.440401 degrees** and the production conversion gate
correctly rejects it even though native `checkMesh` exits zero.

| Region | Maximum volume ratio | Maximum affine relative error |
| --- | ---: | ---: |
| Inner trailing edge | 1.177527 | 0.046174 |
| Original outer junction | 19.179073 | 0.378727 |
| Original short-tail end | 11.667033 | 0.378169 |
| Extended wake | 15.937954 | 0.568174 |
| New downstream cap | 6.451996 | 0.562094 |
| Whole mesh | 49.604512 | 2.772814 |

Static affine diagnostics after the conversion rejection distinguish the
targeted wake change from the remaining outer topology problem; no physical
solver or time advance runs. The actual preview reader and an independent
face-normal/centre calculation reproduce native non-orthogonality within
1e-8 degrees. The inspected polygon plots identify the worst faces near
(-0.0145,-0.0318) and (-0.025,-0.015). All six bounded diagnostic stages exit,
including the expected conversion rejection; all owned groups/scopes are closed.

The frozen plan, construction, native logs, actual mesh/fields, plot, source
hashes and cleanup receipts are retained in 85 checksummed files under
`.worktrees/release-evidence/cfd-mesh432-log-heights-20260911/`. No production
generator, solver default, support tuple or UI changes. The next repair must
address the body/wake-to-exterior join, preserving all existing screens.

### Quad-oriented exterior: grading improves; reconstruction still fails

The next fixed diagnostic measures the retained block's outer normal/tangential
cell ratio at a maximum **9.089524** (median 5.618523). A simple radial exterior
about half chord would reverse angular order on 218 boundary segments, so that
shortcut is rejected before constructing a mesh. The candidate instead uses
Gmsh's [quad-oriented Frontal-Delaunay and Blossom recombination](https://gmsh.info/doc/texinfo/gmsh.html#t11)
for the exterior only, retaining the prior sizing law and all 173,700 body/wake
cells, 3,074 airfoil edges and interface vertices exactly. No subdivision that
changes interface segmentation is requested.

The mesh has **257,527 cells**, including 83,611 exterior quads and 216 remaining
exterior triangles. Production Foundation 13 conversion passes: maximum
non-orthogonality **58.802886 degrees**, skewness **1.185466**, positive volumes
and conforming boundaries. The prior logarithmic-height mesh had 380,434 cells
and failed native non-orthogonality. All five focused adjacent-volume screens
now pass, but four affine reconstruction screens still fail; the complete
candidate remains **rejected for a CFD solve**.

| Region | Maximum volume ratio | Maximum affine relative error |
| --- | ---: | ---: |
| Inner trailing edge | 1.177527 | 0.046174 |
| Original outer junction | 7.279693 | 0.278656 |
| Original short-tail end | 3.949397 | 0.275365 |
| Extended wake | 7.396168 | 0.656128 |
| New downstream cap | 7.396168 | 0.581097 |
| Whole mesh | 27.388236 | 0.865254 |

The unchanged limits are ratio <10 and affine error <0.2 in every focused region.
The whole-mesh affine maximum is an exterior triangle near (-0.020482, 0.023966);
the wake maximum is a preserved quad at the interface near (1.425200, 0.215707).
Actual polygon plots of both, the largest grading jump and the downstream cap
were inspected. Independent reader/native centres agree within 1e-8 chord, and
independent face angles reproduce native quality within 1e-5 degrees. The fixed
wall midpoint normal error remains 6.897918e-7 chord.

The construction, frozen plan, exact mesh, native fields, plots, hashes and
closed process-group receipts are retained at
`.worktrees/release-evidence/cfd-mesh432-quad-exterior-20260911/`; the preceding
boundary measurement is at `cfd-mesh432-interface-20260911/`. This is a diagnostic
checkpoint, with no production mesher/default changes, flow solve, qualified
tuple or TUI change. #432 remains open: grading improvement alone does not repair
the interpolation geometry across the shared interface. Work stops at this
checkpoint at the owner's request; another candidate requires resumed work.

### November 15: native face reproduction and a structured exterior preflight

Resumed work first reproduces the retained candidate's `Gauss linear` gradient
from the actual polygon faces and native cell centres. Four analytical controls
include a sheared structured pair and a deliberately displaced-centre failure.
For affine `u=x+2z`, the per-face error is exactly the gradient dotted with the
offset between the linear interpolation location and the face centre. Summing
its face-normal contributions reproduces all 257,527 native gradients with maximum
relative difference **2.242e-10**; source inputs remain unchanged.

The dominant failing faces do not all have bad conventional quality. The
junction/tail-end worst faces have neighbouring volume ratios 1.104/1.063 and
angles 3.712°/3.197°, yet tangential interpolation offsets of 22.335%/18.824% of
face length. The complete population has **2,437** cells at or above 0.2; **2,064**
do not touch the retained block interface. Junction failures extend 12 exterior
adjacency layers away, and wake failures exist beyond 32 layers. A one-layer
collar would therefore leave measured defects in place.

The owner approved one bounded, mesh-only structured-transition prototype.
Its [design](../plans/2026-11-15-cfd-structured-transition-design.md) preserves
153,700 body quads, 20,000 wake quads and 3,074 wall edges. Outgoing vectors are
the mean adjacent opposite-edge displacements; each vertex continues along its
fixed direction for 64 rings. A unique geometric growth ratio retains its first
step and sums to 0.5 chord, with no fitting to measured errors.

All 64 rings pass positive corner-Jacobian and self-intersection checks. The
final loop encloses all **37,813** conservatively selected near-wake centres and
every original interface vertex; inner/outer boundaries do not intersect.
Ten regression-first primitive controls pass, including deliberate folds,
crossing/touching loops, boundary exclusion and analytic centroids.

Before remeshing beyond that loop, the independently reproduced face calculation
screens the **402,436-cell structured subset** with exact artificial outer-face
values. This is a rejection screen, not native/full-mesh acceptance:

| Region | Subset maximum volume ratio | Subset maximum affine relative error |
| --- | ---: | ---: |
| Inner trailing edge | 1.177527 | 0.046174 |
| Original outer junction | 1.179994 | 0.026332 |
| Original short-tail end | 1.178604 | 0.034578 |
| Extended wake | 12.837158 | 0.369671 |
| New downstream cap | 12.837158 | 0.369671 |
| Whole structured subset | 65.067749 | 0.592345 |

The preserved block now has **zero** cells at or above 0.2 (maximum 0.090850),
but the new collar has 128 such cells. Of those, **29** remain in the focused
screens, in three source-edge columns and rings 1–17. The upper worst cell is
near (1.491154, 0.399142). At the cap corners, neighbouring continuation
directions turn approximately **6.21° → 47.97° → 90.00°** over two segments.
Straight spokes expand those corner sectors into large cells beside much
smaller cells. Positive areas alone do not repair this interpolation/gradation
defect. The fixed prototype is **rejected**; no exterior remesh, native conversion
or physical solve follows. No parameter sweep or smoothing retry is performed.

The host now exposes Foundation **14**, while the retained native results used
Foundation **13** and `/opt/OpenFOAM/OpenFOAM-13/etc/bashrc` is absent. Current
activation/converter/checker/solver hashes are retained separately; none is
silently substituted for the old native identity. A future passing geometry
requires an explicit matching native control and complete quality/audit checks.
Actual bounded flow runs remain necessary after the mesh screens, followed by
convergence, y-plus, reference accuracy, grid/repeat/perturbation and runtime
qualification. “No flow solve” describes this rejected diagnostic stage only.

Evidence is under `.worktrees/release-evidence/`:

- `cfd-mesh432-face-audit-20261115-mlydmprd/`: native reproduction, per-face
  decomposition, population/depth summaries and input hashes.
- `cfd-mesh432-structured-transition-20261115-_hk8bc85/`: frozen plan, source and
  red/green controls, saved rings/cells/errors, enclosure, remaining cap locations,
  command/resource logs, hashes and inactive-owned-unit receipts.

The four owned stages exit and their collected service units are inactive.
Peak memory is 342.8 MiB for face reproduction, 81.9 MiB for geometry,
73.5 MiB for enclosure and 544 MiB for the structured screen, under fixed 2 GiB
no-swap limits. The next geometric work must redistribute the cap-corner
transition, rather than repeat the unstructured exterior or straight-spoke recipe.

### Foundation 14 static operator control

A separately compiled copy of the unchanged retained `meshAudit.C` now runs
against installed Foundation 14 on a private, byte-identical copy of the original
257,527-cell mesh. All four internal arrays—cell centres, volumes, Gauss and
least-squares manufactured gradients—have **zero numerical difference** from the
saved Foundation 13 fields. A deliberate 0.01 change to one gradient component
is rejected at relative difference 0.004472, versus the fixed 1e-5 limit.
Original inputs remain unchanged, and both owned services are inactive.

This establishes only the measured static operator compatibility on this mesh.
The runtime's build/version and resolved-library hashes are recorded separately.
It does not port flow acceptance, process-mmap identity capture, Foundation 13
scientific evidence or any supported tuple to 14. The rejected mesh remains
rejected. Build-helper diagnostics from the retained one-line Make options are
explained in the evidence README; no installed files were modified.

Evidence: `.worktrees/release-evidence/cfd-native14-static-control-20261115-_9pnjy_u/`.
The bounded build takes 7.176 seconds with 388.3 MiB peak memory; static execution
takes 2.577 seconds with 301.3 MiB peak, under the same 2-GiB/no-swap constraints.

### Four-block elliptic prototype: controlled kernel, rejected boundary path

The approved redesign is implemented as an isolated C++ SoA kernel and Python
preparation/verification in
`.worktrees/release-evidence/cfd-mesh432-elliptic-20261115-nfdy5auy/`.
It couples the measured 3,074/200/100/200 interface sections, fixes the original
block and first collar ring, uses a smooth circular target and alternates cyclic
circumferential/radial line solves of the metric-frozen Winslow equation.

Regression-first controls pass: **15 kernel cases** and **five preparation
cases**, including asymmetric cyclic algebra, a nonzero mixed derivative,
independent nonlinear residual/Jacobian recomputation, curved-annulus convergence,
coordinate covariance, exact fixed/target bits and failure/budget paths.
Independent read-only review identifies and then rechecks three medium findings:
duplicate metric work, signed-zero target ownership and missing backtracking
evidence. Two later diagnostic edge cases receive additional red/green coverage.
None of this accepts the retained geometry.

A finite ABBA control on a synthetic 3574×65 annulus, 100 iterations per run,
has two-sample baseline/fixed medians **1.266616 / 1.041030 seconds**. All four
coordinate outputs are byte-identical. This is a fixed synthetic workload, not a
converged grid or flow runtime measurement.

The one actual retained-geometry invocation exits **2, rejected**, after
**167 iterations / 11 continuation steps**, at boundary fraction **0.29931640625**.
It takes **1.693 seconds**, peak memory **28.5 MiB**, inside unchanged 180-second /
2-GiB / no-swap bounds. Its equation residual is **8.2860719917e-5**, not the
required <1e-9. Positive-Jacobian backtracking reaches the fixed minimum factor
2^-12 and would invert one quad:

- radial cell **63**, source interface edge **3241** at the lower cap;
- last accepted minimum corner Jacobian **3.10549e-10**;
- attempted minimum **-1.01669e-9**, with maximum attempted motion **1.90680e-7 c**.

The fixed rings remain bit-identical; original and prepared inputs remain
unchanged. Independent NumPy calculations reproduce the residual/Jacobians.
The actual polygon and full partial grid are plotted and inspected in
`rejected-elliptic-grid.png`; no cosmetic/smoothed mesh substitutes for that data.
The failure is at the outermost transition, not in the preserved wall/wake cells.

The prescribed boundary interpolation itself has **414 inward turns initially,
885 at the stopped fraction and zero at the final circle**. Its initial outer
seed has 92 nonpositive polar-angle increments about **(0.5,0)**, so radial
projection about that centre would reorder those segments. This does not rule
out another visibility centre. A separate algebraic evaluation of the frozen
smoothstep predictor, without solving again, produces 1,082 nonpositive quads
at the final target. Deferring elliptic relaxation alone is not a valid seed.

The experiment remains rejected. No second parameter setting, exterior remesh,
native conversion, support promotion or physical solve follows. Further design
must address positive initialization and the boundary deformation path; a
smaller Jacobian tolerance or more iterations does not address that evidence.
Actual bounded flow runs and complete scientific qualification remain required
after a complete mesh passes.

### Boundary-path investigation: fixed-ring obstruction, outer-loop alternative

A subsequent read-only investigation does not generate another grid or rerun
the elliptic solver. Its evidence is
`.worktrees/release-evidence/cfd-mesh432-boundary-investigation-20261115-ztono3tr/`;
the earlier 113 checksums remain valid.

The **fixed first ring has no visibility centre**. Edges 1, 3042 and 3206
produce an exact positive-weight half-plane contradiction: the weighted inward
normal is exactly zero, while the weighted lower bound is
**3.4943616086e-7 > 0**, using exact rational arithmetic on stored coordinates.
A single-centre radial initialization from that ring is therefore impossible.
This does not prohibit an annular deformation from the existing positive seed.

The **outer seed**, in contrast, has a visibility witness near **(1.75656,0)**.
Both it and the prescribed circle target have strictly positive angle increments
about that witness. This supports a two-stage boundary hypothesis: first expand
outward along the existing rays onto the same circle, then redistribute angles
monotonically to the exact target nodes. Stage 1 inherits enclosure by nesting
from the original seed; full-box segment/interior checks establish that the
complete focused box is initially inside, not just selected centres. Stage 2
has an inscribed-disk lower bound **1.396338879**, exceeding the focused box's
maximum radius **1.123610253** by **0.272728626**.

Independent read-only review reproduces the exact obstruction, input hashes and
boundary bounds. It requires explicit angle lifts, stage scheduling, predictor
handling and shared budgets; these are specified in
`docs/plans/2026-11-15-cfd-boundary-path-investigation.md` for owner consideration.
No replacement experiment is approved or run. Interior positivity, spacing,
Winslow convergence and every mesh/native/actual-flow gate remain unproven.

### Approved two-stage replacement: boundary screen passes, interior rejects

The owner then approves one replacement experiment; design954ab387 freezes the
same positive original seed, fixed rows0/1, exact final target and shared
128-step/5,000-iteration/180-second/2-GiB bounds. Evidence is retained separately:
`.worktrees/release-evidence/cfd-mesh432-two-stage-20261115-i0yjppde/`.
The earlier investigation and rejected Cartesian run are not modified or rerun.

The new boundary object first expands outward along visible rays, then would
redistribute angles on the unchanged circle. Regression controls pass:
**17 boundary/shared-budget cases, 15 retained kernel/error cases and six
preparation cases**. A working independent reviewer identifies and rechecks
junction failure-checkpoint ownership and missing successful off-centre coverage.
The real boundary-only screen also detects cumulative angle-summation drift:
2.38737e-14 versus a fixed2e-14 comparison limit. Direct lifting of each measured
angle fixes that regression; the threshold stays unchanged and a narrow review
finds no unwrap defect. Nine boundary samples then match independent NumPy
coordinates within **4.70505e-15**. Boundary samples are not interior acceptance.

The one retained-grid invocation rejects after **381 iterations / 24 accepted
steps**, still in outward expansion at stage1fraction **0.687652587890625**.
Stage2 is never reached. Overall fraction0.3438262939453125 is progress along a
different two-stage path, not a directly comparable improvement over the old
single-stage fraction. The run takes **3.734seconds /28MiB**, exits2 and leaves
its owned service inactive.

At the unchanged minimum update factor2^-12, the next relaxation would invert
one outermost lower-cap quad at **radial cell63/source edge3242**:

- accepted minimum corner Jacobian **3.2486034991e-9**;
- attempted minimum **-1.8354825732e-9**;
- maximum attempted motion **3.2374541628e-7 c**;
- independent residual **2.5047572203e-4**, not the required <1e-9.

Independent calculations reproduce these values and match the actual current
boundary within1.34149e-15. Fixed rows are bit-identical; original/prepared input
hashes remain unchanged. `grid-assessment.json` and the inspected
`rejected-two-stage-grid.png` retain the actual partial grid and failing polygon.
No smoothed display substitutes for those coordinates.

Thus the boundary-level construction is feasible, but it does not supply an
injective/converged interior under this operator and fixed topology. The cap fan,
interior deformation and their coupling need a new design assessment; a smaller
corner threshold or more iterations does not follow from this result. No fourth
candidate, exterior remesh, native conversion, support promotion or physical
flow solve is attempted. Complete mesh and actual-flow qualification remain open.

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

The paired continuation's preparation and completed evidence are retained as
`cfd-relax416-plan-20260907/` and `cfd-relax416-result-20260907/` under the same
evidence directory. They include the unchanged initial states, all saved fields,
raw histories, native identity/deadlines, checked input hashes, the method
source, reproduction scripts and inspected unsmoothed history PNG/SVG. Both
solver groups and private-environment descendants were checked gone.

The pressure and moment references are now assessed diagnostically. Reviewed
uncertainty/tolerances, geometry sensitivity, non-monotonic grid error, fresh
repeats, perturbations, runtime identity and remaining backend/platform acceptance
are still required. No production mesh defaults, bundled reference, support
manifest or qualification verdict changed.
