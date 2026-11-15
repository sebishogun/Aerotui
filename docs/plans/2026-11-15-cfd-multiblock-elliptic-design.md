# CFD multi-block elliptic transition — approved diagnostic design

**Status:** the owner selected this direction and approved the concrete
four-block prototype, fixed boundaries and acceptance sequence on November 15.

## Why change the construction

The 64-ring straight-continuation experiment removed all affine failures from
the preserved body/wake block, but concentrated the downstream cap turn into
two narrow sectors. Its focused cap error 0.369671 and volume ratio 12.837158
fail unchanged limits 0.2 / 10. Positive quads and an enclosing outer loop did
not establish acceptable interpolation geometry.

Local arc-length redistribution could spread some new arc length, but retains
the current straight-spoke construction. The selected alternative is a coupled
elliptic annular grid, partitioned at the four existing interface junctions.
This changes the coordinate construction and gives shared seams freedom to
bend; it is not another Gmsh algorithm or solver-default sweep.

## Block layout and fixed data

The actual retained interface has these four consecutive sections:

| Block | Inner edges | Inner endpoints |
|---|---:|---|
| Body sleeve, around leading edge | 3,074 | upper body/wake join → lower body/wake join |
| Lower wake-side transition | 200 | lower body/wake join → lower downstream cap |
| Downstream cap transition | 100 | lower cap → upper cap |
| Upper wake-side transition | 200 | upper cap → upper body/wake join |

The body/wake joins are at x/c=1.003844645, z/c=±0.027123548.
Cap corners are at x/c=1.5, z/c=±0.296373111.
The sections form one ordered, closed interface with 3,574 edges.

All 153,700 original body quads, 20,000 wake quads, 3,074 wall edges, source
vertices and their connectivity remain exact. Also fix the first collar ring
from the previous valid geometry. That keeps the immediate exterior neighbour
geometry of every original cell unchanged; its maximum affine error remains
0.090850 for this manufactured field. The first collar cells' own gradients
are not exempt from testing.

Retain 64 radial cell layers: 228,736 added collar quads and 402,436 cells before
far-exterior meshing. No coarsening/refinement transition or hanging face is
introduced in this first elliptic prototype.

## Outer boundary and seam coupling

Use a smooth enclosing circle centered at (0.5,0), with radius determined solely
from the previous valid enclosing ring:

`R = max(norm(previousOuter - (0.5,0))) + 2 * max(firstStep)`.

For the retained input, R=1.5481178917917244 chord. This is an intermediate grid
boundary, not the physical farfield. Keep the original physical farfield/domain.

Assign the four outer anchors at 90°, 270°, 315° and 45°, respectively.
The body sleeve follows the left semicircle, the wake sides each follow 45°
and the cap follows the right 90°. Within each block, use the source section's
normalized cumulative arc length to place outer nodes. Thus angular crowding is
not inherited from the two cap-corner displacement jumps, and node distributions
are not tuned to affine errors or flow coefficients.

Blocks share node identities on all four seams. Fix seam endpoints only, not
the straight interior rays. Interior seam nodes participate in the same coupled
periodic stencil as their neighbours on both sides; independently smoothing
blocks with frozen seams would preserve the existing defect.

## Elliptic coordinate solve

Solve the inverse-Laplace/Winslow coordinate equation for x and z:

`alpha * r_xixi - 2 * beta * r_xieta + gamma * r_etaeta = 0`,

where `alpha=dot(r_eta,r_eta)`, `beta=dot(r_xi,r_eta)` and
`gamma=dot(r_xi,r_xi)`. Both components use the same metric coefficients.
The circumferential coordinate is periodic; the fixed first ring and final
outer boundary are Dirichlet boundaries.

Initialize from the previous positive 64-ring grid. Introduce the new outer
boundary through a bounded homotopy while relaxing interior coordinates.
Reject nonpositive corner Jacobians rather than accepting a folded iterate.
Backtracking may reduce a geometric update; it must not use manufactured-gradient
errors or force coefficients to select its parameters.

Freeze a maximum 128 accepted boundary-continuation steps, 5,000 total nonlinear
iterations, minimum backtracking factor 2^-12 and a 180-second geometry deadline.
Require normalized equation residual <1e-9 and maximum coordinate update <1e-10
chord at the final target boundary. Exhaustion is a failed experiment, not a
reason to loosen convergence or mesh acceptance.

Use contiguous x/z arrays and preallocated stencil/metric buffers, with no
per-node allocations inside iteration. A bounded compiled kernel is appropriate
for roughly 400,000 nodes times thousands of sweeps; prove its actual dispatch
and run on synthetic controls before the retained geometry.

## Gates and conditional flow work

1. Regression-first controls: Cartesian/sheared grids, rotation/translation/
   scale behavior, periodic seam consistency, deliberate folds, exact fixed
   cells/ring, and convergence/exhaustion outcomes.
2. Whole-grid positive Jacobians, simple/disjoint/nested boundaries, no overlap,
   unchanged inputs, full focused-region enclosure and cell/resource caps.
3. Independent manufactured-gradient/gradation screen, using the already
   native-reproduced face calculation. Preserve all five regions and ratio <10 /
   affine error <0.2. Report whole-mesh values too; do not hide new defects by
   moving them outside a focused region.
4. Only then remesh the far exterior using shared node identities and the fixed
   existing recipe. Total cells ≤600,000; mesh output ≤512 MiB.
5. Matching native conversion, complete native quality, wall geometry and static
   manufactured-field audit. The Foundation 14 control reproduces all four saved
   Foundation 13 internal arrays exactly on the old mesh, but transfers no flow
   or scientific acceptance between runtime versions.
6. If the complete mesh passes, plan actual bounded diagnostic flow runs with
   recorded runtime/configuration identities. Neither process exit nor a short
   diagnostic run qualifies a solver. Residual/force convergence, measured y+,
   reference accuracy/uncertainty, the grid/geometry family, repeats, perturbations
   and negative paths remain required for both backends.

Every stage runs separately under explicit deadlines, 2-GiB memory, no swap and
at most two CPU cores. Source, failed controls, iterates, residuals, hashes and
owned-process cleanup receipts are retained in a new evidence directory.
No production mesher, support manifest or solver setting changes in this design
experiment. General airfoil/mesh-family adoption remains later work.
