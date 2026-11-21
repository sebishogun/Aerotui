# CFD Structured Transition Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Test the approved fixed structured exterior construction without changing the production mesh or scientific gates.

**Architecture:** Read the retained block and continue its outermost quad vectors into a separate contiguous ring grid. Fail closed on geometry before any native conversion. Reuse the retained exterior mesher/native diagnostic only if all geometric checks pass.

**Tech Stack:** System Python/NumPy, Gmsh 4.15.2 only after preflight, Foundation 13 static diagnostics; systemd resource boundaries.

---

## Task 1 — Freeze evidence and test the construction primitives

**Files:** a new `cfd-mesh432-structured-transition-20261115-*` evidence directory,
with `plan.json`, `test-transition.py`, `transition.py`.

1. Record approved source hashes, original five screens and fixed 64-ring,
   0.5-chord construction, resource/cell/output caps.
2. Write controls for geometric growth sums/first steps, convex signed-area
   orientation, exact retained arrays, ordinary annular continuation and an
   intentionally folding continuation.
3. Run `timeout 30s /usr/bin/python3 test-transition.py`; require red before
   implementing the primitives.
4. Implement vectorized signed cross products, growth bisection and ring
   connectivity; reject at the first nonpositive local Jacobian.
5. Run the controls once with the same deadline and one BLAS thread.

## Task 2 — Run actual geometric preflight

1. Hash retained inputs; build the directed interface from the actual block's
   oriented boundary edges, preserving all shared endpoint identities.
2. Map opposite-edge vectors, average per interface vertex, and generate the
   fixed continuation one ring at a time.
3. Validate each ring's signed corner Jacobians and areas. Check nonadjacent
   segment intersections and complete focused-region enclosure if the local
   construction reaches the final ring. Do not inspect affine errors to tune it.
4. Run once inside `systemd-run --user --wait --pipe` with `MemoryMax=2G`,
   `MemorySwapMax=0`, `CPUQuota=200%`, `RuntimeMaxSec=120`, and an outer deadline.
5. Retain `assessment.json`, the first invalid polygons (if any), input hashes,
   command/status/resource output and all test results. Re-hash original inputs.

## Task 3 — Conditional native stage and checkpoint

1. Only for a fully passing preflight, append the collar and retained far exterior,
   enforce the 600,000-cell/512-MiB caps, write conforming prism/hex mesh and verify
   exact body/wake/wall geometry.
2. Convert using the existing production native path. Reject on any existing
   quality gate. Run the saved static affine audit only if conversion passes.
3. Retain every regional and whole-mesh metric; no physical solve follows.
4. For a failed preflight, do not construct/remesh/convert a complete candidate.
   Report its failure location and the unsupported geometric assumption.
5. Update the surface assessment, execution record and overall goal evidence.
   Full production-readiness scope remains unchanged.

## Execution checkpoint

- [x] Source hashes/fixed plan frozen in
  `.worktrees/release-evidence/cfd-mesh432-structured-transition-20261115-_hk8bc85/`.
- [x] Ten primitive controls pass, with retained red baselines.
- [x] All 64 rings pass local geometry and self-intersection checks.
- [x] Complete enclosure passes for 37,813 selected centres and original interface.
- [x] Independent affine/gradation rejection screen evaluated before exterior
  remeshing: focused cap/wake error 0.369671 and ratio 12.837158 fail unchanged gates.
- [x] Rejection locations retained: 29 focused failures in three cap-edge columns.
- [x] Conditional native stage not entered because the cheaper screen rejects.
- [x] Original inputs unchanged; owned units inactive; records updated.

This completes the one approved experiment, not #432 or the full-release goal.
Straight continuation is locally valid but concentrates cap-corner turn into too
few sectors. A new corner-transition design is required before another candidate.
The host's installed Foundation 14 is also recorded separately from retained 13;
no native version is silently substituted. Actual flow tests remain downstream
of mesh acceptance.

## Matching-runtime static control

Before adopting the installed Foundation 14 for any later candidate, compile the
unchanged retained 39-line `meshAudit.C` against its installed headers/libraries
into a private evidence directory. Only the Make executable destination changes.
Copy the original rejected mesh and system/constant dictionaries byte-for-byte;
do not link writable case directories back into retained inputs.

- Use a private HOME and build/output paths; leave existing installs/config alone.
- Build once with a 180-second timeout and 2-GiB/no-swap/200%-CPU service limits.
- Run once with a 90-second deadline; no physical fields/time advancement.
- Compare all 257,527 centres, volumes and both manufactured gradients against
  saved Foundation 13 fields, with fixed 1e-8 absolute centre, 1e-6 relative volume
  and 1e-5 relative gradient limits. Retain a deliberately perturbed negative
  control, source/runtime hashes and process cleanup evidence.
- This can establish static operator compatibility only. It cannot accept the
  rejected mesh, Foundation 14 flow behaviour or any public support tuple.
