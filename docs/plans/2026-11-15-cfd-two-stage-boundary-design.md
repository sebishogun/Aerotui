# CFD two-stage boundary continuation — approved diagnostic design

**Status:** owner approved one replacement experiment on November 15:
“yeah do the replacement experiment please”.

## Scope and retained geometry

Use the independently reviewed alternative 1 from
`2026-11-15-cfd-boundary-path-investigation.md`. Keep the existing positive
65×3,574 seed, fixed rows 0/1, original body/wake cells and connectivity, and
exact existing circle target bytes. Do not resume the rejected partial grid.
The Cartesian experiment and its evidence remain unchanged.

The new isolated evidence directory is
`.worktrees/release-evidence/cfd-mesh432-two-stage-20261115-i0yjppde/`.
Its `plan.json` freezes all source hashes and execution limits before
implementation. No production import graph, mesher default, physical domain,
support manifest or CFD solver setting changes.

## Two-stage boundary construction

Freeze the measured outer visibility witness
`c=(1.7565605931192234,-7.251310663036747e-13)`. The circle remains centred at
`q=(0.5,0)`, radius `R=1.5481178917917244`.

For each original outer vertex, let `u` be its unit ray from `c`. Its positive
ray/circle intersection radius is

`rhoCircle = -dot(u,c-q) + sqrt(dot(u,c-q)^2 + R^2 - dot(c-q,c-q))`.

1. Interpolate original radii outward to `rhoCircle`, retaining ray angles.
   Store this circle junction once. The boundaries are nested simple star
   polygons, inheriting the existing seed's complete focused-box enclosure.
2. Interpolate the compatible unwrapped ray angles to those of the exact
   prescribed target nodes. Evaluate each ray's intersection with the same
   circle. These circle polygons remain simple and contain the reviewed
   inscribed disk; they need not be nested with one another.

Use node order beginning at anchor3542 and winding exactly once. Closing angles
equal their first angle plus2π. The relative target lift is zero whole turns
for retained inputs. Reject duplicate/reversed nodes, invalid winding, a centre
outside the visibility kernel/circle, a noncircle target, or an incompatible
whole-turn lift. Setup recognition tolerances do not alter the strictly positive
corner-Jacobian gate.

Copy exact original, stored junction and final-target coordinates at path
endpoints. Stage2 starts from the same junction bytes; never reconstruct a
slightly different junction. Fixed rows retain signed-zero bits.

## Kernel integration and budgets

Retain the reviewed SoA periodic Winslow kernel, line algebra and relaxation.
Allocate path arrays and boundary output buffers once at setup. No per-node or
per-step heap allocation in the construction/solve path. Stage2 trigonometric
work occurs once per boundary node per attempted continuation, not per interior
node.

For each attempted boundary step, evaluate its absolute new boundary and use
`newBoundary-currentBoundary` in the existing radial-index smoothstep predictor.
Backtrack the increment under the unchanged positive-corner rule. Invalidate
metrics after coordinate changes; a stage-label change alone changes no
coordinates or cached metrics.

Stages have separate fractions but **one shared** 128-accepted-step and
5,000-iteration budget. Retain step cap1/32 per stage, growth1.25, 16 alternating
sweeps per accepted step, minimum factor2^-12 and final residual<1e-9 /
maximum update<1e-10 chord. The step proposal restarts at1/32 for stage2; counters
and resource limits never reset.

Log stage, stage fraction, overall progress, total/per-stage accepted steps,
iterations, residual/update and backtracking diagnostics. Retain the stage1
junction grid and final/rejected coordinates. Exhaustion, nonrepresentable
progress, nonfinite metrics or any fold reject the experiment.

## Interfaces and controls

The new kernel supports explicit `--two-stage` grid mode and a boundary-only
sampling mode for synthetic tests. Legacy mode is retained solely to run the
existing 15 operator/error controls, not to rerun retained Cartesian geometry.

`path-geometry.bin` contains seven little-endian doubles:
`cx,cz,qx,qz,R,anchor,targetLiftTurns`. Original grid and target arrays are copied
byte-exactly from the frozen old inputs; preparation never retargets nodes.

Required controls:

- Existing 15 kernel controls remain passing.
- Ray expansion/nesting, circle gap/enclosure bounds and seam-crossing lifts.
- Invalid winding, duplicates, reversed nodes, centres and target/lift mismatch.
- Exact start/junction/final boundary and fixed rows.
- Positive boundary with a deliberately folded interior rejects.
- Shared iteration/continuation limits across the junction, no-progress and
  metric ownership; independent final residual/corner-Jacobian calculation.
- Preparation checks hashes before output, preserves all original bytes and
  rejects changed sources.

Use the working `performance-review` agent for independent review; do not retry
the unavailable DeepSeek/general configuration. No global user configuration is
rewritten by selecting that reviewer.

## Conditional acceptance sequence

Build/tests run with explicit timeouts and bounded memory. Execute retained
geometry **once** under 180seconds, 2GiB, no swap and two CPUs. Reject on failure;
no parameter sweep or tolerance change is authorized.

Only a converged positive grid proceeds to full simplicity/nesting/enclosure and
independent whole/focused affine/gradation screens. Only then use the unchanged
far-exterior recipe and matching native quality/wall/operator checks, with
600,000-cell and512MiB mesh caps. Actual bounded OpenFOAM/SU2 flow diagnostics
and complete scientific qualification remain required after a full mesh passes.
Neither this experiment nor a successful process exit establishes release
readiness.
