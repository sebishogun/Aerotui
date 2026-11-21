# CFD cap/interior architecture assessment

**Status:** read-only diagnosis after three rejected constructions. No fourth
candidate or replacement operator is approved or executed by this assessment.

## Finding

The old straight seed creates four very large cap-adjacent outer edges from
almost uniformly sized source edges. Both elliptic runs redistribute most of
the interior spacing, but terminate when an outermost cap quad becomes flat
against the still highly nonuniform prescribed boundary.

This narrows the failure to the inherited cap fan and its coupling to the last
radial layer. It does not prove that the topology has no positive final
configuration, or that a particular replacement mesher will pass.

## Existing geometry measurements

Evidence:
`.worktrees/release-evidence/cfd-mesh432-cap-architecture-20261115-gocydkri/cap-spacing.json`.
All values are computed from the already saved arrays. No construction,
relaxation, native conversion or flow solve is repeated.

The following is the largest **cap-adjacent edge-length jump**, comparing
edges3241/3240,3242/3243 and their upper-cap counterparts:

| Saved grid | Fixed ring1 | Ring16 | Ring32 | Ring63 | Outer ring64 |
|---|---:|---:|---:|---:|---:|
| Positive straight seed | 1.529 | 12.054 | 24.982 | 58.276 | 59.656 |
| Cartesian elliptic, last accepted | 1.529 | 1.012 | 1.013 | 2.387 | 38.025 |
| Two-stage elliptic, last accepted | 1.529 | 1.015 | 1.006 | 2.007 | 77.136 |

These are geometric length ratios, **not** the volume-ratio acceptance metric
and not a new numerical gate.

At the lower cap, seed edges3241/3242 have lengths0.363882/0.361750 chord,
while their neighbours are approximately0.00610/0.00622. Outward expansion
retains their angular gaps, **24.9325° /28.2427°**, about the valid visibility
centre. At the stopped stage1 fraction their lengths become0.623552/0.413439.
Angular redistribution would only start in stage2, which is never reached.

By contrast, the exact final target's corresponding edges are0.011815/0.024318,
with angular gaps0.3634° /0.7559°. Its maximum adjacent edge-length jump is
2.05814. Thus the final target does not contain the inherited large gap; the
rejected continuation must remove it while deforming the interior.

The last accepted two-stage failure quad has minimum scaled corner Jacobian
`cross(e_i,e_next)/(length(e_i)*length(e_next)) = 2.56946e-7`, corresponding to
a minimum turn of approximately **0.00001472°**. The Cartesian failure reaches
1.30200e-8, approximately0.000000746°. This is the near-flat geometry visible
in the saved plots, not just an arbitrary absolute small-cell threshold.

## What the existing four sections do

The body/lower-wake/cap/upper-wake labels partition target-boundary assignment.
The implemented interior is still one periodic3,574×64 tensor-product lattice,
with the same cyclic/radial neighbours and no local connectivity transition.
Freeing the four seam coordinates does not create an independently fitted
corner patch or alter the cap fan's topology.

The initial fixed ring has modest cap spacing; the large jump develops through
straight normal continuation. Reusing all64 old rings as the seed imports that
fan. The elliptic operator then compresses its remaining distortion into the
outermost layer. A simple/enclosing outer-boundary proof does not control this
interior distortion.

## Design alternatives to assess

1. **Fresh cap/collar patch construction:** keep the original block and fixed
   first ring, but build fitted cap-corner patches and a conforming seam/edge-count
   layout directly toward the final controlled boundary. Do not seed them from
   the64-ring fan. This addresses the measured spacing source but requires a
   concrete connectivity and positive-initialization design before execution.
2. **Injectivity-constrained interior mapping:** replace the unconstrained
   line-relaxation update with a specified positive-mapping/distortion method.
   Boundary validity alone is insufficient; the method needs its own convergence,
   negative and resource controls, while preserving all scientific mesh gates.
3. **Another ordering/damping variant of the same continuation:** changes when
   redistribution occurs but supplies no new interior construction guarantee.
   Do not run it as a fourth parameter/path retry.

The next design should compare alternatives1/2 and specify actual source-to-cap
connectivity, node ownership, a positive initial grid, spacing controls and a
bounded acceptance sequence. This assessment does not select or implement that
design on the owner's behalf.

All original cells/fixed coordinates, physical-domain and wall requirements,
affine/gradation/native screens and actual OpenFOAM/SU2 flow qualification remain.
No manufacturing error or force result is used to select a geometric parameter.

## Independent architectural review

The working `performance-review` agent, session
`ses_e1e3f2223ffeu5njPcpbUER5vq`, recommends developing alternative1 as the next
**design specification**, not execution. Review evidence:
`.worktrees/release-evidence/cfd-cap-design-review-20261116-n0uy0wd5/review.md`.

The three rejections establish a seed/path/interior-update incompatibility, not
impossibility of every annular map. The exact fixed-ring visibility contradiction
excludes a one-centre radial construction only. Four named boundary sections do
not create corner patches, and positivity-only backtracking supplies neither
objective descent nor convergence. A globally embedded exact-target construction
remains unproved for either alternative.

Before another approval request, a fitted-patch design must enumerate actual
cap-corner cells, seam ownership/orientation, exceptional valences and compatible
edge-count equations. Both exact3,574-edge boundaries, the original173,700 cells
and first collar remain fixed; total cells must include the reserved exterior
allowance under600,000. It needs a deterministic geometry-only positive start at
the final target, independent global embedding checks, a specified convergence
contract and bounded memory/evaluation accounting. Coons interpolation or a
local centre is a proposed construction, not a positivity proof.

The constrained-map alternative must instead supply a feasible exact-target
start or explicit bounded feasibility phase, distortion objective, determinant
constraints, descent/globalization and independently checked stopping criteria.
A barrier cannot start from inverted final-boundary cells; the old positive seed
has the wrong boundary. Positive triangles cannot replace quad-corner validity.
A different stationary objective cannot be labeled as solving the old Winslow
equation. No scientific affine/gradation threshold is changed.

Current code has232,310 nodes and443,176 free coordinate unknowns. Eleven full
double arrays account for20,443,280 bytes before other workspace; a dense Hessian
for those unknowns would require about1.57 TB. A patch implementation would use
contiguous patch-local coordinates with canonical seam IDs and compact transition
connectivity; a constrained optimizer would need bounded-memory/matrix-free
storage and preallocated intersection broad-phase workspace. Neither proposed
implementation has measured runtime, allocation or SIMD evidence.

No fourth candidate or replacement operator is approved by this review.
