# CFD Two-stage Boundary Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Execute the one approved replacement boundary-path diagnostic without changing scientific acceptance.

**Architecture:** Copy the retained operator into new ignored evidence, add a preallocated two-stage boundary object and integrate it with shared continuation budgets. Preserve legacy controls, exact input/target ownership and all conditional mesh/native/flow gates.

**Tech Stack:** C++17 SoA kernel, Python/NumPy preparation and independent verification, Bun documentation tests, systemd resource supervision.

---

`E` means the exact new evidence directory
`/home/sebishogun/Work/Development/Aerotui/.worktrees/release-evidence/cfd-mesh432-two-stage-20261115-i0yjppde/`.

## Task 1: Freeze and preserve

- [x] Owner approves the concrete two-stage protocol.
- [x] Freeze source hashes, circle/witness/lift and all limits in `E/plan.json`.
- [x] Commit only the approved design document954ab387; unrelated changes preserved.
- [x] Persist the full R0–R12 goal plan before implementation, revision9.

## Task 2: Regression-first boundary and preparation

**Files:** create `E/test-boundary.py`, `E/boundary-path.hpp`,
`E/test-prepare.py`, `E/prepare.py`; copy `E/elliptic-grid.cpp` and
`E/test-elliptic.py` from the frozen previous experiment.

1. Add synthetic tests for endpoints, circle nesting/enclosure, compatible
   seam lift and invalid input/winding/lift/centre cases. Run
   `timeout 45s env OPENBLAS_NUM_THREADS=1 /usr/bin/python3 E/test-boundary.py`
   against the baseline binary; require missing-mode failures.
2. Implement the circle intersection and strictly ordered angle setup:

   ```text
   junction[i] = c + ray[i] * circleExitRadius(ray[i])
   stage1(t) = original + t*(junction-original)
   phi2(t) = phiOriginal + t*(phiTarget-phiOriginal)
   stage2(t) = c + unit(phi2(t))*circleExitRadius(unit(phi2(t)))
   ```

   Exact endpoint branches copy stored arrays. Preallocate all output arrays.
3. Add bounded boundary-sampling mode, reject invalid setup and rerun controls.
4. Add preparation tests red; implement hash checking and byte-exact copying of
   the four original arrays plus seven-double path geometry. Require the new
   case directory not to exist before preparation.

## Task 3: Integrate shared-budget continuation

**Files:** `E/elliptic-grid.cpp`, `E/test-boundary.py`.

1. Add failing tests for shared32/33-step and512-iteration limits across the
   stage junction, fixed rows, folded interior and independent convergence.
2. Add explicit `--two-stage`; retain legacy mode only for old controls.
   Use incremental absolute-boundary differences in the smoothstep predictor.
3. Advance stage1→2 only through the stored exact junction, preserving counters;
   checkpoint that grid. Cache invalidation follows coordinate changes.
4. Require final stage2 completion plus unchanged residual/update criteria
   before convergence. Record stage/per-stage/total counters on every outcome.
5. Build with `timeout 60s g++ -O3 -std=c++17 -Wall -Wextra ...` under2GiB /
   no-swap / two CPUs; run each control suite once with an outer timeout.

## Task 4: Review and one retained invocation

1. Request read-only `performance-review` against the actual new files and frozen
   design. Address confirmed findings with red/green controls; preserve logs.
2. Prepare retained case once from unchanged hashes. Sample/check the prescribed
   boundary analytically and independently; this is not interior acceptance.
3. Freeze source/binary/input hashes and the exact command.
4. Execute once with `systemd-run --user --wait --pipe --collect`,
   `RuntimeMaxSec=180`, `MemoryMax=2G`, `MemorySwapMax=0`, `CPUQuota=200%`,
   `LimitCORE=0`, `LimitFSIZE=536870912`, plus `timeout --kill-after=3s 175s`.
   Preserve exit/failure and inactive-unit evidence. No retry on rejection.

## Task 5: Independent outcome and conditional next gates

1. Independently recompute final residual and all quad corner Jacobians;
   compare fixed rings and input/source hashes. Inspect actual failure geometry
   if rejected; no exterior/native/flow stage then.
2. If converged, require all nested/simple/enclosing geometry and independent
   affine<0.2 / ratio<10 screens before exterior/native stages.
3. Preserve original cells, total-cell/output caps, all native/wall checks and
   actual-flow qualification requirements. Experiment completion never closes
   mesh repair or the complete release goal.
4. Update surface assessment/execution log/this checklist and goal evidence.
   Run `timeout 60s bun test --isolate --only-failures src/__tests__/docs`,
   `git diff --check`, and verify source/evidence checksums and owned cleanup.

## Execution checkpoint

- [x] Regression-first boundary/shared-budget implementation: **17 controls pass**.
- [x] Retained operator/error controls: **15 pass**.
- [x] Byte-preserving preparation: **six controls pass**.
- [x] Working independent `performance-review` inspects and rechecks the two
  medium findings: junction failure checkpoints and off-centre test coverage.
- [x] Boundary-only screen: nine saved samples match independent coordinates
  within4.70505e-15; exact start/junction/final bytes retained.
- [x] A measured cumulative-angle discrepancy has a failing regression and
  direct-angle-lifting fix; independent follow-up finds no unwrap defect.
- [x] One approved retained invocation completed **as a rejection**.
- [x] Independent final residual/Jacobian/input-identity assessment and actual
  failing-grid/polygon plot completed; owned run is inactive.
- [ ] Full mesh repair: no converged interior grid obtained.
- [ ] Conditional exterior/native/actual-flow stages: not entered after rejection.

The run rejects at **381 iterations / 24 accepted steps**, during outward
expansion at stage1fraction **0.687652587890625**. Stage2 never begins. Overall
two-stage fraction0.3438262939453125 is not comparable to the old single-stage
fraction as a quality metric.

The attempted quad at radial cell63/source edge3242 has minimum corner Jacobian
**-1.8354825732e-9**, versus last accepted **3.2486034991e-9**. Independent
residual **2.5047572203e-4** fails the unchanged <1e-9 criterion. Source and fixed
rings are unchanged. The run uses3.734seconds /28MiB and exits2; all prescribed
resource limits remain enforced.

This completes the replacement experiment, not mesh reconstruction or scientific
qualification. Boundary feasibility did not establish an injective/converged
interior. No parameter retry, relaxed corner gate or fourth construction follows
without another concrete design discussion.
