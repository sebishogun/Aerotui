# Checked native pre-exec reporting implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use executing-plans and
> test-driven-development task-by-task. No commit, push, PR, merge, remote write
> or production caller migration. Continue in the existing full-release worktree.

**Goal:** distinguish checked child setup failure126 from a legitimate executable
exit126, using the existing ABI1 private errno pipe and unchanged wait ownership.

**Architecture:** route checked setup failures through one child-only nonreturning
reporter. It writes the captured `int errno` to the existing blocking error pipe,
handles EINTR/short writes and exits126; failed `execv` uses the same reporter
with127. A separately identified test build injects child-only syscall faults;
production builds have no fault selector or runtime control.

**Tech Stack:** C11/Linux/static musl, existing pinned Zig0.16.0 build tooling,
Bun finite fixtures and private five-name runtime environments. No new student
runtime Python, systemd, compiler, network or shell dependency.

## Scope, evidence and alternatives

Frozen contract:
`docs/plans/2026-11-16-xfoil-supervisor-plan.md`,
SHA256 `a0cb15d5b29fc6ab66d3f73be16eef749b3bb5f13377970015d8a4a44a9f36e2`.
Do not edit it, the ABI decoder or the production XFOIL wrapper.

Source investigation: `main.c:148–160` exits126 directly after checked setup
failure; empty exec-pipe EOF at190–205 emits `started`. `reap()` then supplies
ordinary exit126. Existing failed `execv` already attempts an errno record but
does not retry its write. This is a reporting defect, not missing exit reaping.

Alternatives:

1. **Selected:** reuse the private `sizeof(int)` record and one reporter; minimal
   ABI-compatible change with independent status/errno/EOF tests.
2. Classify all exit126 as bootstrap failure: rejected because a real solver
   may legitimately return126.
3. Add public errno/stage fields or a new ABI: unnecessary for this repair and
   would expand the frozen receipt/decoder contract.

Before bytes are retained under
`../release-evidence/xfoil-preexec-report-20261117-j8vwwxv0/before/`,
including thirteen current source/test/contract records and their pins.
Read-only investigation reviewer: `ses_e1679f8bdffe6r0HJOMTlYGeT7`.
No native builds/tests ran during that investigation.

### Required limitations

- An earlier STOP/timeout cause still wins. Reported setup failure without
  `started` can collide with the decoder's explicit-exec-only no-started rule.
  Retain this limitation; do not overwrite cancellation or broaden ABI acceptance.
- A broken error writer cannot guarantee a complete record. The reporter
  suppresses SIGPIPE so a readerless pipe does not replace126/127 with signal13;
  it still cannot manufacture missing reporting proof. Partial records remain
  protocol failures; empty EOF means no error reported, never proof of exec.
- Gate refusal125, unchecked `signal`/`sigemptyset`, general descendant teardown,
  full adoption/reaping/quarantine, compiler cancellation, admission-credit
  lifetime and production migration are separate unfinished obligations.
- Existing `runCase` failure teardown is not whole-descendant ownership proof.
  New setup-fault controls execute no solver/descendant; use independent finite
  watchdogs, actual helper status and every data/receipt EOF.
- SEC-2026-010/011 and all five native-platform/scientific/release gates stay open.

## Task 1 — isolated test-build identity and finite fault controls

**Files:**
- Modify `scripts/native-supervisor.ts`.
- Add `src/__tests__/fixtures/native-supervisor-preexec-faults.h`.
- Extend `src/__tests__/integration/native-supervisor-build.test.ts`.
- Extend `src/__tests__/integrations/native-supervisor-native.test.ts`.

Steps:

1. Add missing-API recipe/preparation controls before implementing the seam.
   Require an allowlisted compile-time fault selector, child shim hash, main
   source hash, pinned compiler/flags and a distinct test-only purpose/cache key.
   Arbitrary flags/paths and unknown selectors refuse. Production CLI and
   `prepareSupervisor` cannot return a fault artifact.
2. Run only the build-recipe controls, retaining the missing-API red:
   `timeout 60s bun test --timeout 30000 src/__tests__/integration/native-supervisor-build.test.ts`.
   This is API evidence, not reproduction of the native reporting defect.
3. Implement the explicit test preparation export. A fixed forced-include shim
   defines only `CHILD_*` call sites, not libc names; parent bootstrap syscalls
   are never replaced. Production preprocessing expands those call sites
   directly to libc/syscalls, without injection state or runtime branching.
4. Add a test-owned executable override to `runCase`; retain independent actual
   helper status, stdout/stderr/receipt EOF and retired helper identity in its
   returned observations. No production executable discovery changes.
5. Add one finite integration control per selector, built sequentially:

   | Selector | Injected child failure | Reporting descriptor |
   | --- | --- | --- |
   | stdin-dup2 | `dup2(in,0)` | original error writer |
   | stdout-dup2 | `dup2(out,1)` | original error writer |
   | stderr-dup2 | `dup2(err,2)` | original error writer |
   | error-dup2 | `dup2(error_fd,3)` | original error writer |
   | cloexec | `fcntl(3,F_SETFD,FD_CLOEXEC)` | fd3 |
   | fallback-getrlimit | force optional close_range fallback, then fail getrlimit | fd3 |
   | signal-mask | `sigprocmask(SIG_SETMASK,...)` | fd3 |
   | fallback-success | close_range unavailable; fallback succeeds | healthy exec |

6. Instrument the old child syscall call sites only; do not repair their direct
   `_exit(126)` branches yet. Retain a snapshot of these instrumented-old bytes.
7. Run the setup-fault tests once, with test names filtered to these finite cases.
   Expected old-source reds: frames `ready,started,settled`, ordinary `exit`126.
   Desired assertions: exactly `ready,settled`, reason`exec`, exit126, signalnull,
   reaped1, quiescent/drainedtrue, zero captured/receipt output counts, no executed
   marker, actual helper exit0 and independent EOF/retired identity.
8. Keep healthy exec, legitimate fixture exit126 and absent executable127 as
   distinct controls. The legitimate exit126 fixture must actually exec and
   retain its marker; it must not become reason`exec`.

## Task 2 — captured errno reporter and adversarial write controls

**Files:**
- Modify only the child setup/reporting region of `native/xfoil-supervisor/main.c`.
- Add `src/__tests__/fixtures/native-supervisor-preexec-report.c` if needed for
  direct binary-record verification; it includes the same implementation.
- Extend the child-only shim and finite native tests.

Steps:

1. Add a direct finite native reporter harness that calls the same reporter in
   a forked child, retains the raw `sizeof(int)` record and actual wait status,
   and has an independent alarm/parent deadline. Retain its missing-reporter red.
2. Add `_Noreturn static void child_failure(int report_fd, int error, int status)`.
   Suppress SIGPIPE inside this nonreturning path before the first write, using
   raw `sigaction` with `sa_handler=SIG_IGN` and an initialized empty mask. If establishing
   that disposition fails, `_exit(status)` without writing; preserve the already
   captured error value. No disposition restoration is needed on a path that
   always exits. Successful exec retains all existing signal-reset semantics.
   Its local byte view points to the already captured `error`; offset starts0.
   Continue on positive short writes and EINTR only. On zero/permanent failure,
   stop attempting writes and `_exit(status)`. No allocation, formatting,
   parent acknowledgement or new receipt field.
3. Replace checked setup `_exit(126)` calls with
   `child_failure(current_error_writer, errno, 126)` immediately after failure.
   Split stdio checks so each has the right original reporting descriptor.
   Before successful writer relocation, use original `error_fd`; afterward fd3.
   `getrlimit` is fatal only after close_range failed. Do not turn optional
   close_range failure into a fatal setup failure.
4. Replace failed `execv`'s single write with `child_failure(3, errno, 127)`.
   Keep `reap()` as the sole source of root wait status. Do not modify stop
   precedence, gate125, resource caps or the ABI decoder.
5. Run the direct reporter controls with ordinary writes, EINTR then one-byte
   writes, and zero/permanent write refusal. Verify exact original errno bytes
   on successful reporting even if the write shim changes `errno`; no
   zero-progress retry loop. Refusal controls expect absent/partial bytes, not
   a fabricated complete record. Use the same reporter body for every control.
6. Add a real readerless-pipe control with default SIGPIPE and the signal
   unblocked before invoking that reporter. Require actual exit126/127, not
   signal13; a shim returning `-1/EPIPE` alone does not cover this kernel path.
7. Run the retained setup-fault reds against the repaired bytes. Require every
   status/frame/EOF assertion to pass. Retain both source versions and logs.

## Task 3 — scoped verification and checkpoint

1. Review the diff against retained before bytes, not HEAD as a substitute.
2. Run the bounded affected native/build/ABI/output/channel controls. Existing
   dangerous 700ms baseline and broad repeated solver tests are excluded.
   Every build/test and nested process carries its explicit deadline; no
   repeat/watch/interval loop. Build fixed variants sequentially, not fan-out.
3. Execute test/build jobs under a fresh development-only transient user service
   with2CPUs/2GiB/no swap/TasksMax320/RuntimeMax125s/TimeoutStop5s and an explicit
   outer timeout≤120s. This envelope is not a student runtime dependency.
   Runtime children receive only the existing literal five-name environment.
4. Request independent read-only review of the narrowly changed source/build/test
   boundary. Resolve findings with new retained reds before source changes.
5. Recheck the frozen contract hash, `git diff --check` and bounded docs checks.
   Update the native execution ledger; preserve unsupported STOP/error collision,
   broken-writer and generic-failure cleanup limitations.
6. Seal this bounded evidence checkpoint. Do not close security inventory paths
   or promote descendant ownership, production migration or platform acceptance.

## Execution status

- [x] Root cause and current builder/test seams inspected; before bytes retained.
- [x] Plan/source-shape review: initial review held missing SIGPIPE suppression.
  Plan now requires it and a real readerless-pipe/default-unblocked-SIGPIPE
  control. Prior plan bytes are retained; revised review clears this plan scope
  (`ses_e1679f8bdffe6r0HJOMTlYGeT7`), not implementation or qualification.
- [x] Test-only build seam: three missing-API reds then six recipe/build controls
  pass. Seven actual instrumented-old setup failures reproduce `started` plus
  ordinary exit126. Source and eight old fault/fallback binaries retained.
  Initial Bun1.3.5/cold-build timeouts are retained as infrastructure failures,
  not behavioral reds; subsequent runs use pinned Bun1.3.14 and prepared builds.
- [x] Reporter repair and five direct modes pass for statuses126/127, including
  original errno after EINTR/one-byte writes and real readerless-pipe behavior.
  Disposable no-SIGPIPE-suppression mutant produces signal13 in both cases.
- [x] Full affected controls219pass/0fail/3,096assertions across8files,20.63s;
  docs60pass/2,293assertions and TypeScript no-emit pass. Three new audit paths
  remain pending:887paths/848pending/18fixed/21reviewed-clean.
- [x] Independent implementation and qualification review clear, session
  `ses_e1679f8bdffe6r0HJOMTlYGeT7`; reviewer ran no commands/tests.
- [x] Final diff check passes; all ten explicitly recorded development test
  services are independently inactive/MainPID0/no cgroup. No restart/reset.
- [x] Evidence seal:57,292 entries, including the retained private compiler cache,
  in `PREEXEC_CHECKPOINT_SHA256SUMS`, SHA256
  `e53a8540488fae5a2ce49b9220de5ca4265de4cab01a610e4e481639873df098`.
  Before/after source snapshots, eight old and fifteen qualified static x64
  artifacts, mutant and all logs are retained. Use a fresh private HOME/cache
  for later native builds rather than changing this sealed stage.

Next unfinished bounded obligation: actual compiler cancellation/staging-lock
settlement controls. General native ownership and production migration remain
separate gates; this completed reporting repair does not complete them.
