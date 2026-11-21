# CFD boundary-path investigation

**Status:** investigation completed; the owner subsequently approved alternative1
on November15. See `2026-11-15-cfd-two-stage-boundary-design.md` and its execution
plan. The previous four-block elliptic experiment remains completed as a rejection.

## Design-work checklist

- [x] Read the approved layout, failed run, preparation and straight seed.
- [x] Inspect current worktree state and unchanged input identities.
- [x] Test the single-centre radial-construction assumption on existing rings.
- [x] Establish boundary-only feasibility bounds without constructing a new grid.
- [x] Independent review of the geometric argument and its limits.
- [x] Owner selects/approves alternative1 and one replacement experiment.
- [x] Record the approved two-stage design and implementation plan before implementation.

## Retained evidence

`.worktrees/release-evidence/cfd-mesh432-boundary-investigation-20261115-ztono3tr/`
contains the measured existing-boundary data and algebraic certificate:

- `visibility-and-spacing.json`
- `first-ring-visibility-certificate.json`
- `boundary-path-feasibility.json`
- `arithmetic-controls.json`
- `first-ring-exact-certificate.json`
- `seed-focused-box-enclosure.json`

The inputs are the existing `x.bin`, `z.bin`, `outer-x.bin` and `outer-z.bin`
from `cfd-mesh432-elliptic-20261115-nfdy5auy/case/`. No replacement boundary or
interior-grid coordinates have been generated; no elliptic/native/flow run is
repeated. The original failed evidence is unchanged.

Two investigation commands did not produce results: system Python lacks SciPy,
and a scalar polygon-clipping calculation exceeded its 35-second deadline.
No dependency was installed. Vectorized half-plane clipping of the three
existing rings completed in approximately 0.17–0.18 seconds each.

## A radial initialization from the fixed first ring is impossible

The fixed first ring has 212 nonpositive polar-angle steps about (0.5,0).
Moving the centre is insufficient: its visibility kernel is empty.

For each counterclockwise directed edge, let `n_i` be its inward unit normal
and `h_i = dot(n_i, vertex_i)`. A visibility centre must obey
`dot(n_i, centre) >= h_i` for every edge. Edges **1, 3042 and 3206** admit
positive weights **0.4781059968, 0.3379651028, 0.1839289004** whose weighted
normals sum to approximately zero (largest component 5.6e-17), but whose
weighted right-hand side is **0.00040487525 > 0**.

Thus those three constraints alone require `0 >= 0.00040487525`. This is an
independent algebraic obstruction, not merely a failed choice of centre.
It rules out a one-centre radial initialization from that fixed ring. It
does not rule out a positive annular grid or another transition topology.

Independent review strengthens the certificate using exact rational arithmetic
on the binary64 coordinates and unnormalized inward normals: positive weights
give **exactly zero** weighted normal and weighted lower bound
**3.4943616086259133e-7 > 0**. The parent reproduces that calculation and retains
the exact fractions. No floating-point cancellation assumption is needed.

## The existing outer seed has a different geometry

The positive 64-ring seed's outer loop has a nonempty visibility kernel.
The mean of the clipped kernel vertices gives the diagnostic witness
`c = (1.7565605931192234, -7.251310663e-13)`.

| Existing boundary, measured about c | Minimum inward-edge distance | Minimum angle increment | Maximum angle increment |
|---|---:|---:|---:|
| Seed outer loop | 0.24225146 | 0.000200568 | 0.492928089 |
| Prescribed circle target | 0.29154831 | 0.000383150 | 0.083264797 |

Both have winding 2π and no nonpositive angle increments about this witness.
The witness is not a new physical-domain centre. The exact circle stays
centred at (0.5,0), radius 1.5481178917917244, with its approved node targets.

## Boundary-path feasibility, not an interior-grid proof

A possible two-stage path is:

1. Move outer vertices outward on their existing rays about `c` until they
   reach the prescribed circle. The existing seed lies inside that circle.
   With fixed strictly ordered ray angles, outward radial movement gives nested
   star-shaped polygonal boundaries.
2. On the same circle, interpolate the unwrapped ray angles monotonically to
   those of the exact prescribed target nodes. This retains node identities.

Use the existing node order starting at body/wake anchor **3542**. Each angle
sequence has a continuous lift with `phi[N] = phi[0] + 2π`; choose the target's
whole-turn offset so its first angle differs from the seed's by at most π.
For these measured inputs that offset is **zero**, and the maximum absolute
pointwise angle difference is **0.7430928881 rad**. An extra target revolution
would preserve boundary ordering but introduce unnecessary interior twisting.

For a circle of radius `R` whose centre is distance `d < R` from `c`,
`d(central angle)/d(ray angle) <= 1 + d/R`. Convex combinations of the two
positive angle-increment sequences remain positive. Here the resulting
central-angle gap is bounded above by **0.893022949 rad**, so each circle
polygon contains the concentric disk of radius at least **1.396338879**.

The fixed first ring's maximum radius is **1.047196616**; preserved source
vertices reach **1.042994258**. The original focused-centre box
`0.99 <= x/c <= 1.55, abs(z/c) <= 0.4` fits within radius
`sqrt(1.05² + 0.4²) = 1.123610253`. Stage 2 therefore has at least **0.272728626**
radial margin for that box. Its polygons need not be nested with one another;
common enclosure is the relevant property.

Stage 1 instead inherits enclosure from the existing seed by nesting. The
entire closed focused box is inside the existing simple seed: none of the
3,574 seed segments contacts any of its four boundary segments, and the
box-centre witness (1.27,0) is inside. Connectedness then establishes full-box
enclosure; this is not just a four-corner test or a finite-centre sample.
The earlier seed assessment establishes its simple boundary. These bounds
establish boundary feasibility, not a constructed interior mesh.

This does **not** prove that the fixed 64-layer grid can follow the path,
that the Winslow iteration converges, or that any affine/gradation/native
screen passes. The previous additive predictor and boundary transition have
no such guarantee; another experiment must still reject folded or stalled
iterates under unchanged acceptance limits.

## Alternatives for owner selection

1. **Two-stage outer-boundary continuation:** keep the known positive seed,
   fixed rings, exact target, topology and scientific gates; test replacement
   of the failed Cartesian boundary path. Stage scheduling and the incremental
   predictor must be specified as well. Interior fold/convergence rejection
   remains possible.
2. **Injectivity-constrained interior deformation:** change the nonlinear
   update to a geometric barrier/untangling formulation. More implementation
   and numerical-validation work; positivity alone still does not establish
   mesh reconstruction accuracy or equivalence to the prescribed equation.
3. **New transition topology:** introduce explicit cap blocks or a controlled
   conforming node-count transition. Addresses the inherited cap fan and
   spacing directly, but requires a new connectivity design and broader
   manufactured-field/mesh-family validation.

The investigation itself selects/executes no alternative. The later owner
approval selects alternative1 under the separate two-stage design.

## Proposed bounded protocol if the owner selects alternative 1

- Keep the original positive 65×3,574 seed and fixed rows 0/1. Freeze the measured
  visibility witness, circle and relative angle lift above; none is selected
  from affine errors or flow coefficients.
- Stage 1 interpolates seed radii outward to their unique positive ray/circle
  intersections; stage 2 interpolates the compatible unwrapped angles on that
  exact circle. Reuse the stored stage junction at the transition, rather than
  reconstructing a slightly different boundary. Copy original start, junction
  and final target bytes at their exact endpoints.
- Use separate stage fractions but one shared budget: at most 128 accepted
  continuation steps and 5,000 nonlinear iterations **in total**, with no reset
  at the junction. Retain maximum step 1/32 per stage, growth 1.25, 16 alternating
  line sweeps per accepted step and minimum damping factor 2^-12.
- For each boundary increment, predict interior motion using the existing
  radial-index smoothstep multiplied by that increment's boundary displacement;
  do not apply the rejected complete Cartesian endpoint predictor. Backtrack
  continuation and relaxation under the original positive-corner rule.
  Invalidate cached metrics whenever coordinates change, including a changed
  stage boundary. At the final target require residual <1e-9 and update <1e-10.
- Reject nonrepresentable progress, exhausted shared budgets, folds and
  nonfinite values. Record stage/fraction, total counters, attempted/accepted
  factors and failure geometry. Do not change the completed old experiment.
- Retain the 180-second / 2-GiB / no-swap / two-core caps, 600,000 total-cell
  ceiling, 512-MiB mesh ceiling and every existing mesh/native/flow gate.
  The boundary proof never bypasses interior positivity or affine screening.

Required new controls before an actual run: incompatible lifts/winding and
seam crossing; reversed/duplicate nodes; stage-1 monotone radii, simplicity and
nesting; stage-2 angle/disk bounds; exact start/junction/final target; fixed
coordinates; a positive boundary with folded interior; stagnation and shared
budget exhaustion across the junction; independent residual/Jacobian checks.

## Independent review scope

`performance-review`, session `ses_e1ea2f5ebffeoLJm76jIx1SRfp`, recomputes the
input hashes, exact visibility obstruction and boundary/enclosure bounds.
It finds no mathematical defect requiring a topology redesign. It requires
the explicit angular lift, distinct stage enclosure arguments and operational
scheduling/predictor/budget details now recorded above.

The review establishes a hypothesis, not a positive interior mesh or
scientific/release acceptance. Subsequent owner approval authorizes only the
separately frozen two-stage experiment.
