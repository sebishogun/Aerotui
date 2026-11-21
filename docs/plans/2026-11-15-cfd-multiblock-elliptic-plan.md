# CFD Multi-block Elliptic Prototype Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Execute the approved four-block elliptic diagnostic and progress to native/flow evidence only when its unchanged prerequisite screens pass.

**Architecture:** Retain the source body/wake and first collar ring exactly. Build a new smooth outer boundary with four source-arc-length sections; relax shared interior/seam coordinates with one periodic Winslow grid. Keep the experiment outside the production import graph.

**Tech Stack:** NumPy preparation/verification, a bounded C++ SoA kernel, Gmsh 4.15.2 conditional exterior stage, freshly controlled Foundation 14 static diagnostic; existing source contracts remain unchanged.

---

## Frozen evidence

Use `.worktrees/release-evidence/cfd-mesh432-elliptic-20261115-nfdy5auy/` (`E` below).
Its `plan.json` freezes source hashes, section indices/counts, exact circle radius,
iteration/continuation policy, all numerical limits and resource caps before
kernel implementation. Preserve the previous rejected evidence unchanged.

### Task 1 — Regression-first line algebra and input controls

**Files:** `E/test-elliptic.py`, `E/elliptic-grid.cpp`.

1. Write failing controls for an absent kernel, periodic cyclic and noncyclic
   tridiagonal systems with independently manufactured solutions, singular/nonfinite
   rejection, fixed boundaries and malformed/truncated raw coordinate inputs.
2. Run `timeout 30s /usr/bin/python3 E/test-elliptic.py`; retain the expected red
   control before implementation.
3. Implement a narrow kernel CLI, with coordinates stored separately as contiguous
   x/z double arrays. Preallocate all coordinate, metric and line-factor buffers.
   No allocations inside per-node or iteration paths.
4. Use Thomas factorization for noncyclic lines and a tested rank-one correction
   for cyclic lines. The cyclic top-right and bottom-left coefficients need not
   match; test asymmetric cases to avoid an endpoint-convention bug.
5. Compile once: `timeout 60s g++ -O3 -std=c++17 -Wall -Wextra E/elliptic-grid.cpp -o E/elliptic-grid`.
   Keep the command, compiler identity and binary hash.
6. Run controls once with explicit timeout; add translation/rotation/scale and
   deliberate-fold controls before retained geometry.

### Task 2 — Prepare outer boundary and fixed-ring invariants

**Files:** `E/prepare.py`, preparation tests in `E/test-elliptic.py`.

1. Test four-section periodic coverage, anchor continuity, monotone source arc
   fractions and unchanged ring0/ring1 before implementing preparation.
2. For each section, compute source cumulative edge length, then assign:

   `theta = startAngle + spanAngle * cumulativeLength / sectionLength`

   `target = (0.5,0) + R * (cos(theta), sin(theta))`.

   Use the exact frozen indices/angles/radius. Shared anchors must have one
   point identity; no duplicate seam vertices.
3. Write bounded raw x/z and outer-target coordinate inputs and a separate
   metadata/identity record. Never rewrite the frozen plan or retained arrays.
4. Recompute source hashes and enforce all shape/finite/count bounds.

### Task 3 — Coupled elliptic kernel

1. Compute centered grid derivatives and:

   `alpha=dot(r_eta,r_eta); beta=dot(r_xi,r_eta); gamma=dot(r_xi,r_xi)`.

   The metric-frozen equation at each free point is:

   `2*(alpha+gamma)*r = alpha*(r_left+r_right) + gamma*(r_up+r_down) - beta/2*(r_ur-r_ul-r_dr+r_dl)`.

2. Alternate complete circumferential cyclic line solves and radial tridiagonal
   line solves for both x/z using the same coefficients. Freeze metrics/mixed
   terms for each nonlinear iteration. Shared seams use periodic neighbours,
   not separate fixed-ray block boundaries.
3. Predict each boundary-continuation step using cubic smoothstep radial weights
   from fixed ring1 to ring64. Initial/maximum continuation increment is 1/32.
   If a prediction folds a quad, halve its step; after acceptance, grow it by
   1.25 up to 1/32. No manufactured-gradient or flow result influences this policy.
4. Perform 16 relaxation sweeps after each accepted continuation step, then finish
   the elliptic solve at the exact target boundary. A candidate update is accepted
   only with positive corner Jacobians. Backtrack toward its previous positive
   coordinates if needed; stop below factor 2^-12.
5. Freeze maximum 128 accepted continuation steps / 5,000 total iterations.
   At the final boundary require normalized equation residual <1e-9 and maximum
   coordinate update <1e-10 chord. Small damped movement alone is not convergence.
6. Emit bounded iteration/residual/backtracking/continuation history and explicit
   failure status. All source/ring0/ring1 coordinates remain bit-identical.
7. Test Cartesian/sheared fixed grids, a curved annulus, periodic seams, exact
   boundary preservation and resource/iteration exhaustion before the real input.

### Task 4 — One bounded retained-geometry invocation

1. Run the tested binary once with an outer timeout and
   `systemd-run --user --wait --pipe --collect`:
   `MemoryMax=2G`, `MemorySwapMax=0`, `CPUQuota=200%`,
   `RuntimeMaxSec=180`, `LimitCORE=0`, `LimitFSIZE=536870912`.
2. Retain the final or rejected coordinates, full convergence trace, native
   command/status/resource output, source/binary hashes and inactive-unit receipt.
3. Verify exact fixed cells/rings, all positive Jacobians, simple/disjoint/nested
   loops, no overlap and conservative focused-region enclosure.
4. Apply the existing native-reproduced independent face calculation with the
   unchanged five regional affine <0.2 / ratio <10 screens and whole-mesh reporting.
5. On failure, stop and document the actual failed condition. No silent parameter
   retry, tolerance change or physical solve.

### Task 5 — Conditional exterior, native and flow gates

1. Only after every subset gate passes, append the fixed far-exterior recipe,
   shared boundaries and exact original cells; enforce total cells ≤600,000 and
   mesh output ≤512 MiB.
2. Convert/check the complete mesh using the existing production path and freshly
   measured Foundation 14 static control. Re-run native manufactured fields,
   wall geometry, all five focused criteria and whole-mesh quality.
3. Review actual cell polygons and input/cleanup evidence before any flow run.
4. If the complete mesh passes, freeze a separate bounded flow plan with
   runtime/config identity and explicit stop criteria. Actual diagnostics then
   precede full convergence/y+/reference/grid/repeat/perturbation qualification
   for each backend. No support entry is added from a diagnostic run.
5. Record all results against the overall R0–R12 goal. This experimental method
   must later cover the supported airfoil and mesh families before adoption.

## Current checkpoint

- [x] Four sections and source endpoints measured.
- [x] Concrete design approved by the owner.
- [x] Frozen experiment inputs/limits written to `E/plan.json`.
- [x] Eight kernel controls written and observed red because the kernel is absent;
  `E/kernel-controls-red.log` and `E/protocol.json` are retained.
- [x] Regression-first kernel and preparation implementation: 15 kernel controls
  and five preparation controls pass.
- [x] Independent read-only review; three medium findings addressed and rechecked.
  Two later diagnostic edge cases also have red/green coverage; see `E/review.md`.
- [x] Full-size synthetic ABBA measurement, fixed 100 iterations, two samples per
  variant; output coordinates byte-identical.
- [x] One retained-geometry invocation executed under all frozen bounds.
- [x] Experiment rejected at 167 iterations / boundary fraction 0.29931640625.
  The attempted outermost cap-adjacent quad has negative corner Jacobian even
  at factor 2^-12. No tolerance or continuation limit is changed.
- [x] Independent rejection diagnosis and actual polygon plot retained.
- [ ] Complete mesh repair; a positive, converged elliptic candidate is not obtained.
- [ ] Conditional exterior/native/actual-flow evidence; not entered after rejection.

Execute in the current preserved worktree; no additional implementation agents
are needed. Independent review remains a separate required gate.

## Measured outcome

`E/rejection-assessment.json` reproduces residual 8.2860719917e-5 independently,
confirms fixed rows bit-identical and identifies the failing quad at radial cell
63 / source edge 3241. Accepted minimum corner Jacobian is 3.10549e-10; the final
rejected attempt is -1.01669e-9. All source/prepared hashes remain unchanged and
the owned service is inactive.

The prescribed linear boundary homotopy increases inward polygon turns from
414 initially to 885 at the stopped fraction, while the final circle has none.
The old seed also has 92 reversed polar-angle steps about (0.5,0), so projecting
it radially about that centre is not a valid shortcut. This does not exclude
another visibility centre. An algebraic screen of the unchanged
smoothstep predictor finds 1,082 nonpositive quads at its final target without
elliptic relaxation; merely deferring relaxation does not supply a valid seed.
These diagnostics do not construct or run a second candidate.

The next design investigation must supply a positive initialization/boundary
deformation path, not reduce the Jacobian threshold or repeat the failed linear
homotopy with more iterations. This completes the approved experiment, not #432,
the scientific phase or full production readiness.

The follow-on read-only
`2026-11-15-cfd-boundary-path-investigation.md` establishes an exact fixed-ring
visibility obstruction but a different usable centre for the existing outer
seed. It records an independently reviewed boundary-path hypothesis for owner
selection; it neither reopens nor reruns this rejected experiment.
