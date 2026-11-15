# CFD structured exterior transition — approved diagnostic design

The owner approved one bounded mesh-only structured-transition prototype on
November 15, after the retained mesh's face audit. This is not approval for a
production mesher change, solver-default change or physical CFD solve.

## Evidence and scope

The independent polygon/face calculation reproduces all 257,527 saved native
Gauss gradients to 2.242e-10 relative difference. There are 2,437 cells with
affine error at least 0.2, including 2,064 not touching the body/wake interface.
The junction failures extend 12 exterior adjacency layers away; wake failures
remain beyond 32 layers. A one-layer collar cannot repair this population.

Options considered:

1. **Structured exterior continuation (selected):** preserves the complete
   body/wake block and addresses interpolation topology beyond the first join.
   Geometric feasibility is not established; reject before conversion if it folds.
2. Another unstructured meshing algorithm/size sweep: no specific mechanism for
   controlling the measured tangential interpolation offsets; not selected.
3. Gradient-scheme replacement: changes the operator instead of the mesh and
   repeats a previously rejected pressure-only experiment; not selected.

## One fixed feasibility construction

- Read the retained `block.npz`, native centres and frozen original acceptance
  plan. Preserve all 153,700 body quads, 20,000 wake quads, 3,074 wall edges and
  existing interface coordinates/connectivity exactly.
- Derive each interface vertex's outgoing continuation vector by averaging its
  two adjacent outermost quads' opposite-edge displacements. Do not use radial
  rays about half chord: the earlier audit already rejected that geometry.
- Construct 64 exterior rings along those fixed directions. At each vertex,
  retain the first displacement magnitude and solve the unique positive
  geometric growth ratio whose 64 increments sum to 0.5 chord. This fixes the
  construction from the retained geometry, not from error feedback.
- Reject non-finite/zero vectors, impossible first steps, nonpositive areas or
  local Jacobians, intersecting loops, overlaps, changed inputs, resource excess,
  or a final outer loop that does not enclose all existing focused-region
  centres. No smoothing or parameter search follows a failed preflight.
- If every geometric check passes, remesh only beyond that final loop using
  the retained quad-oriented exterior recipe. Use exact shared point identities.
  This moves the uncontrolled join outside the existing focused screens, without
  exempting the join from native quality or whole-mesh reporting.
- Retain native conversion, whole-mesh quality, all five focused ratio <10 and
  affine error <0.2 screens, wall accuracy and exact retained-cell checks.
  A geometric pass alone does not accept a mesh.

## Execution and limits

Diagnostic scripts, controls, frozen inputs, results, rejected partial geometry,
hashes and process receipts live in a new directory under
`.worktrees/release-evidence/`. They are not imported by the application.
Contiguous NumPy arrays hold ring points/connectivity; no separately allocated
per-cell geometry graph is introduced.

Each stage has an explicit deadline, 2 GiB memory, no swap and at most two CPU
cores. Geometry gets 120 seconds. Preserve the prior cap of 600,000 total cells
and 512 MiB mesh output; stop before exceeding it. Native conversion/audit
occurs only after successful geometry. No solver, production support tuple or
application default changes.

If the fixed continuation folds, retain the first failing location and conclude
that straight continuation is insufficient. A topology-aware corner/block or
elliptic construction would then need its own evidence and design review.
