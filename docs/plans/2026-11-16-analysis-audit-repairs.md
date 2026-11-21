# Analysis audit repairs implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Restore existing exact-request caching, transition readout and bounded/cancellable analysis contracts under security-plan Task 13, without changing scientific models or qualification gates.

**Architecture:** Keep the existing service/router/cache layering. Reproduce each reviewed candidate with finite, solver-free regressions, then make the smallest correction at the boundary responsible. No new feature, mesh construction, numerical threshold or publication is authorized by this plan.

**Tech Stack:** TypeScript, Bun test, existing analytical engine and scoped engine-method spies.

---

## Context and constraints

- Existing R0–R12 goal and September security plan remain authoritative.
- Retain uncommitted owner/previous-agent changes. No commit, merge or publication in this batch.
- Evidence root: `.worktrees/release-evidence/analysis-security-20261116-3jalq9lp/` in the primary repository.
- Independent static review: `ses_e1e1b6f98ffeP8d9Shc5xAPA2i`; its severity labels are reviewer assessments, not evidence of remote code execution.
- Every test/build has both an external timeout and test-runner timeout. No installed solver, model, network or user data is needed for these regressions.
- Per-request keys use existing strings/maps; no added per-point geometry serialization or defensive deep-copy pass without a confirmed ownership trace.

### Task 1: Preserve findings and reproduce exact numeric cache collisions

**Files:** `src/analysis/cache.ts`, `src/analysis/index.ts`, `src/__tests__/analysis/cache.test.ts`, `src/__tests__/analysis/engine-selection.test.ts` (extend the existing service tests; no new shipped test path).

1. Retain the complete review, source baseline hashes and bounded commands/results in the evidence root.
2. Test distinct pairs `Mach=0.1001/0.1002`, `alpha=5.0001/5.0002`, `Re=1000000.1/1000000.2`. Set one key and require the other to miss.
3. Test real `AnalysisService.generateMachSweep` with a scoped spy on `NeuralFoilEngine.prototype.analyzeAirfoil` returning Mach-dependent coefficients. Require two actual dispatches and matching point labels/coefficients; identical repeated requests must still hit.
4. Run `timeout 60s bun test --timeout 10000 src/__tests__/analysis/cache.test.ts src/__tests__/analysis/engine-selection.test.ts`; retain the expected assertion failures before changing production.
5. Remove only numeric key quantization, keeping exact JavaScript numeric identity (equivalent `0`/`-0` is acceptable for flow conditions). Re-run and retain green output.

### Task 2: Reproduce omitted model and fallback policy

**Files:** same cache/service files and tests.

1. Add cache tests for different `modelSize` values and fallback enabled/disabled; omitted values must normalize to actual defaults (`large`, `false`).
2. At the service boundary, seed the real cache with a recognizable previous-model result; request a different model and require actual dispatch. Separately stub non-converged XFOIL, allow fallback once, then prohibit it and require a new XFOIL attempt and its unconverged provenance.
3. Run the bounded selection above; retain failures for omitted key fields.
4. Add optional typed key fields and forward them from the service. No engine policy or model change.
5. Re-run green; restore every spy and clear the singleton in `finally`/test cleanup.

### Task 3: Correct the existing full-surface maximum contract

**Files:** `src/analysis/transition.ts`, `src/__tests__/analysis/transition.test.ts`.

1. Supply unordered points with amplification values before/at/after threshold, including a peak before the trailing edge. Assert first ascending-x crossing, full maximum, unchanged inputs, and the same maximum when no crossing occurs.
2. Run `timeout 30s bun test --timeout 10000 src/__tests__/analysis/transition.test.ts`; retain `nMax` assertion failure.
3. Preserve the sorted traversal and first crossing, but finish scanning for the maximum. Do not change correlations, integration or thresholds.
4. Re-run green plus validation/stall tests.

### Task 4: Trace remaining resource/cancellation and ownership candidates

**Files:** targeted reads of `src/analysis/router.ts`, `src/analysis/xfoil/wrapper.ts`, `src/mcp/catalog.ts`, `src/mcp/server.ts`, `src/tui/stores/appStore.ts`, relevant tests.

1. Confirm explicit-alpha cap bypass and aggregate Reynolds work limits with bounded stubs, not native processes.
2. Trace actual adapter cancellation support before claiming router signal forwarding alone fixes termination. Current `XfoilFlowConditions`/execution options have no signal.
3. Keep geometry mutation, shared result ownership, permanent bridge degradation, dropped forced transition and finite arithmetic overflow candidates open until their exact public traces/regressions are established.
4. Any further production repair follows its own red/green regression and scoped review; do not mark these three routing/cache inventory files clean merely because Tasks 1–3 pass.

### Task 5: Review and evidence integration

**Files:** audit ledger, release execution record, exact reviewed inventory rows only.

1. Obtain independent read-only review using the working owner-selected reviewer.
2. Run bounded affected analysis/core/sweep tests, typecheck, lint and documentation/inventory contracts; retain raw logs and exit codes.
3. Record precise fixed findings and open candidates. No whole-security, scientific or release acceptance.
4. Hash retained evidence and final changed source/tests. The old compiled candidate predates these source repairs and needs rebuilding/retesting before final acceptance.

## Execution checkpoint

| Task | Status | Evidence |
|---|---|---|
| 1 | Complete | Four assertion failures, then 43 passing tests; actual service sweep previously relabelled coefficients from Mach 0.1001 as 0.1002 |
| 2 | Complete | Four assertion failures, then 48 passing tests; model/fallback keys now reach dispatch; reviewer partition concern reproduced (4 calls instead of 2) and fixed with resolved-engine relevance |
| 3 | Complete | One assertion failure (`nMax=9`, expected 15), then 46 passing tests across transition/validation/stall; correlations unchanged |
| 4 | In progress | Two finite retained stub controls fail: 1,001dispatches instead of0; abort still permits3 instead of1. Public schema/router/retry/process trace inspected; XFOIL execution has no abort signal and kills only its direct process on timeout. No termination repair or aggregate-limit acceptance yet |
| 5 | Complete for Tasks 1–3 only | Independent scoped review/follow-up, model×fallback intersection controls,186 affected tests/478assertions,59 docs tests/2,274assertions,typecheck,lint and diff-check pass. Baseline/current hashes and checksum receipt retained. Task4/whole release remain open |

Raw command-line failure (`--coverage=false`) and initial test-stub typecheck
failure are retained, not counted as regression failures. The subsequent
assertion logs establish red/green; the stub now supplies required
`analysis_confidence`.

## Task 4 repair sequence — 2026-11-16

Evidence: `.worktrees/release-evidence/analysis-cancellation-20261116-xvcvuj4d/`.
Prior54-checksum evidence remains immutable.

### 4a: Shared pre-dispatch work validation

- Extend `src/core/sweep.ts` with pure `polarAlphas(range, explicit?, sweeps=1)`.
  Reuse the existing1,000-point ceiling as the non-CFD total-point budget;
  bound sweep rows separately to1,000 even if a descending range has no points.
- Validate explicit length before iteration/copy; all accepted angles finite.
  Generate at most1,000 angles, reject the next point instead of silently
  truncating. Preserve finite nonpositive-step→single and descending
  positive-step→empty compatibility. Reject non-progressing floating-point
  increments and non-finite ranges. Use division by sweep count to avoid
  overflowing an alpha×Re product.
- Router resolves/validates before Kulfan fitting or engine selection/dispatch;
  sweep resolves the entire product and all positive finite Reynolds inputs
  before any fitting/first point. Service delegates fitting to the router
  rather than fitting before its work check.
- MCP schemas bound explicit alphas/Re lists to1,000. Non-CFD batch invokes
  the same shared product guard before geometry creation, passing the resolved
  list through. Existing64-point CFD preflight and qualification remain.
- Extend existing core/sweep, analysis/engine-selection and MCP short-sweep
  tests (no new tracked executable path). Red controls:1,001 explicit angles
  and oversized batch products cause zero stub dispatch/fitting; exact ceiling,
  empty/nonpositive-step behavior and ordinary finite values survive.
- Commands: `timeout 60s bun test --timeout 10000` followed by those exact
  paths. Retain expected assertions, then implement/re-run.

### 4b: Cancellation propagation and native settlement

- Check signal before cache/fitting/dispatch, after each awaited engine result,
  before later sweep points, and before fallback. Abort is never a failed-point
  warning, cached result, retry or analytical substitute.
- Add optional signal to XFOIL conditions/execution options and propagate it
  through scalar analysis/retries. Pre-aborted calls create no temporary input.
- Native path must preserve PTY streaming, stdout-only accumulated progress,
  CR normalization, headless environment and private-file cleanup.
  Shared-runner reuse is under independent read-only design assessment,
  particularly `script`'s separate PTY session. A router-only change or
  killing only the wrapper leader does not complete cancellation.
- Before native implementation, freeze the selected process-ownership design
  and write finite fake-binary controls for cancellation/timeout, a
  TERM-ignoring owned descendant, early leader exit, pre-abort and temp cleanup
  after settlement. Each fixture has an independent finite lifetime and
  explicit owned-PID cleanup. No installed solver or desktop process.
- Review final diff, run bounded affected/source/MCP controls, then retain
  receipts/checksums and refresh the ledgers. No whole-source/native-platform
  or scientific qualification follows from fake-process acceptance.

### Task 4 checkpoint

- **4a implemented/reviewed:** range/explicit/product/row bounds; owned alpha
  and Reynolds snapshots; private resolved dispatch; MCP early admission.
  Mutable append/replacement/empty-range bypasses first reproduce3 failures
  (including1500 rather than1000 stub calls), then are fixed. The moved MCP
  post-polar abort gate first reproduces2 calls instead of1, then is restored.
  Scope excludes direct-wrapper ASEQ/CSEQ and active-process termination.
- **4b not implemented:** one actual Linux `script` fixture proves timeout
  settlement with solver/worker alive and cwd removed. Independent design
  review rejects group-runner substitution as sufficient. Proposed native
  ownership options are in `2026-11-16-xfoil-pty-lifecycle-design.md`;
  supervisor/packaging design requires owner approval. No native repeat.
- Full source recheck is not accepted yet: the selected eight-shard union has
  **4215pass/105skip/1fail**. The remaining Python socket self-test uses a
  fixture path exceeding AF_UNIX's108-byte limit under the long evidence TMPDIR;
  its owning file passes with short `/tmp/opencode`. Do not rewrite that
  failed shard as green.
- Initial shards1–4 with inherited mise launchers failed; Python bootstrapped
  only in private XDG test data, and shard4 hit its2-GiB process ceiling.
  Fixed executable paths and a4-GiB bounded test-process ceiling allow
  shards1–3's single retries to pass; shard4's retry retains the socket-path
  failure. Shards5–8 first run with short TMPDIR pass. Test deadlines,
  application/mesh limits and production source remain unchanged throughout.

### 4c: Direct XFOIL sweep admission

Evidence: `.worktrees/release-evidence/xfoil-admission-20261116-ccs7qjme/`.
Continue in the existing isolated `full-release` worktree; no commit/push.

1. Extend `src/__tests__/analysis/xfoil-commands.test.ts` with a solver-free
   wrapper subclass overriding the existing protected `executeProcess` seam
   and a scoped `analyze` spy. Record command construction with scoped private
   builder spies, not a new production test API. Pin rejection before builder/
   dispatch for 1,001 explicit alpha values and oversized ASEQ/CSEQ ranges.
   Include exact 1,000 boundaries, finite/positive Re, nonfinite/zero/
   nonprogressing range values, tiny nonzero steps, existing signed direction,
   anchor scripts and CL off-grid floor vs alpha ceil accounting.
2. Run `timeout 60s bun test --timeout 10000
   src/__tests__/analysis/xfoil-commands.test.ts`; retain assertion failures.
   The stub never invokes `script`, a solver or private input files.
3. Import the existing `MAX_ANALYSIS_POINTS` and explicit-list resolver.
   Copy accepted explicit angles once before awaiting per-point work.
   Snapshot uniform/CL range fields and validate before command construction.
   Keep direct-wrapper count formulas (alpha ceil, CL floor+1e-9), signed
   command behavior and anchor construction for ordinary inputs. Reject zero,
   nonfinite, nonprogressing or overflowing arithmetic and native counts
   >1,000. Check the actual native count even when the existing reporting/
   recovery branch treats |step|≤1e-12 as one point.
4. Timeout fallback must use only the admitted range snapshot/count, with the
   existing six-decimal conversion, and never reread caller-owned arrays/ranges.
   Add deferred/timeout regressions before this ownership correction.
5. Re-run the exact test, then bounded existing XFOIL/parser/retry/selection,
   core/sweep and routing controls, typecheck, lint and docs contracts. Obtain
   independent scoped review with the working owner-selected reviewer.
6. Record evidence and precise limits in the audit/execution ledgers.
   SEC-2026-010 remains open for intra-polar/native cancellation; SEC-2026-011
   and supervisor approval are untouched. Do not rerun the retained native
   failure or any rejected mesh experiment. No full-file clearance.

Review correction: the initial patch expanded tiny-step timeout recovery from
one point to 901 identical six-decimal zeros for `0→9e-11 step1e-13`.
The new solver-free regression reproduces this failure. Native admission now
uses the uncapped count for its guard, then returns the original tiny-step
reporting/recovery count. No precision change, silent deduplication or new
fallback work. Tiny-grid fidelity (including pre-existing six-decimal
recovery rounding for other small steps) remains an open numerical behavior,
not accepted as equivalent sampling.

### Socket failure investigation (separate from 4c)

Trace the optional socket client and pure-stdlib Python helpers with a private
long TMPDIR before changing path policy. The default `getNeuralFoil()` creates
the subprocess bridge, not the socket client. A long-path fixture failure
does not establish that ordinary analysis is unavailable. Retain any
production reachability result separately from the existing failed shard;
do not rerun that shard merely with a shorter path and call it repaired.

### Development-binary refresh after 4c

The affected selection (analysis directory, core/sweep and MCP) now passes
502 tests in the bounded private-home fixture. Refresh the Linux x64
development binary once with the repository's Solid/OpenTUI transform:

`timeout 300s bun run scripts/build.ts --outfile
/tmp/opencode/aerotui-analysis-20261116-ccs7qjme --build-inputs
../release-evidence/xfoil-admission-20261116-ccs7qjme/build-inputs.json`

Use a bounded no-swap service; retain the input inventory/metafile and hash.
Run the existing compiled CLI safety and eager/lazy MCP resource controls
with `AEROTUI_TEST_BINARY` pointing to these bytes, then the existing
`timeout 60s python3 scripts/ci/smoke-compiled-tui.py <binary>` PTY journey
in a private home. Read OpenTUI Solid/testing guidance before terminal checks.
This measures compiled startup/navigation/restoration, not real-window,
resize, all-tab, scientific or native-cancellation acceptance.

No replacement of the retained old binary and no installation or publication.
The failed full-source gate and optional socket long-path defect remain open.

### 4c/refresh checkpoint

- Initial49-control progression:27 failures before admission/ownership repair;
  later tiny-recovery regression901 calls instead of1; final49 pass.
  Scoped independent review/follow-up in `ccs7qjme/review.md` disposes of its
  findings, not whole files or native lifecycle.
- Analysis/core/MCP:502pass/3,244assertions; typecheck/lint pass.
- Linux x64 binary `9aa48cc3c8d15d23eb531f643614ff8b1c4fb9ffe115eb397619e9b21f3b6457`,
  129,460,352bytes;2,487 build-input hashes and binary match. Existing compiled
  controls40pass/158assertions; additional actual admission controls3pass
  (eager/lazy MCP plus CL CLI); PTY journey exits0/restores termios.
- Optional socket production-helper probe confirms a157-byte default fails
  Python bind and optional client connection; TS/Python path parity holds.
  Initial invalid-export probe failure retained. No model loaded, no socket
  production/fixture policy changed. Default subprocess reachability remains
  distinct.
- SEC-2026-010 native/intra-polar cancellation,011 PTY lifecycle and012 optional
  socket availability stay open. Full-source failed union stays retained.
