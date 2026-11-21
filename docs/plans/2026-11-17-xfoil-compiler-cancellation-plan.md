# Native compiler cancellation and build ownership plan

> Use executing-plans and test-driven-development. No commit, push, PR,
> remote write, solver run, native runtime migration or frozen ABI change.

**Goal:** qualify cancellation after the pinned Zig compiler actually starts,
preserve the original cancellation reason after proved cleanup, and retain
staging/lock ownership when cleanup cannot be proved.

**Architecture:** the production build transaction remains shared with a
development-only entry using a private test cache and a compiler-spawn observer.
The observer pauses an actual Zig process, not a substitute compiler. The
existing build-time process-group runner reports cleanup failure distinctly;
the builder must not remove owned paths after that failure.

**Scope:** build-time trusted compiler process groups only. This is not the
native solver's arbitrary-descendant ownership guarantee. Linux x64 controls
do not establish the other four release platforms.

## Preserved evidence

Prior pre-exec checkpoint57,292entries verified:
`e53a8540488fae5a2ce49b9220de5ca4265de4cab01a610e4e481639873df098`.
New stage: `xfoil-compiler-cancel-20261117-gr_pvr5h`.
Eleven relevant before files/pins retained; use this stage's fresh private
HOME/TMPDIR, not the previous sealed compiler cache.

The frozen native ABI contract and all C reporter/solver code stay unchanged.
SEC-2026-010/011, production migration, admission lifetime and native
descendant/quarantine controls remain unfinished.

## Source-backed gaps

- `scripts/native-supervisor.ts` awaits `run()` then unconditionally removes
  staging and the lock in `finally`, including when `run()` cannot prove its
  group has retired.
- `scripts/native-opentui.ts:run` currently replaces cancellation with a new
  command-error string. The builder therefore loses a supplied reason object.
- Existing supervisor build tests prove only pre-abort; generic process-group
  tests use finite fixtures, not a running pinned Zig compiler inside the
  supervisor staging/lock transaction.

## Implementation decisions

1. Add an optional synchronous spawn observer to `run()` for development tests.
   Invoke it on the successful child `spawn` event. Observer failure must stop
   and settle the owned group, not escape an event listener as an unhandled throw.
   Ordinary production callers supply no observer.
2. A separate `prepareSupervisorBuildLifecycleTest` entry uses the exact same
   build transaction/compiler/flags, a caller-owned0700 cache and a distinct
   test-only recipe purpose. It cannot publish into the production cache or be
   selected through the production preparation CLI.
3. Its compiler observer receives PID, compiler executable, staging, lock,
   output and artifact paths. Test code sends SIGSTOP to this explicit owned
   compiler group, verifies `/proc/PID/exe` device/inode and stopped state, then
   requests cancellation. No user-process scan or runtime environment knob.
4. On ordinary cancellation, reject the exact supplied signal reason only after
   the compiler/group is gone and staging/lock cleanup completes.
5. Give the process runner's unresolved group cleanup a distinct error type.
   The builder wraps that failure with retained staging/lock/command identity
   rather than removing paths or replacing it with ordinary cancellation.
   Filesystem cleanup failure likewise must not release the lock as if cleanup
   had succeeded. This is retained build ownership, not proof of solver ancestry.
6. Use deterministic test-time refusal of the group-empty probe after real
   compiler cancellation to require retained staging/lock. Actual kill calls
   still work; this control proves refusal of missing settlement evidence, not
   a claim to have reproduced kernel permission failure or a live escaped group.
7. Preserve successful build semantics and first error/cancellation provenance.
   Do not add arbitrary compiler flags, source paths or new production CLI modes.

## Test-first execution

- [x] Add missing entry/observer controls before their implementation.
- [x] Add actual compiler-stop/cancel control with a literal reason object,
  independent timeout, actual exit/group retirement and stage/lock checks.
  Retain its old-builder reason mismatch before repairing classification.
- [x] While the first actual compiler is stopped, a second same-key request
  must refuse EEXIST without deleting its lock or launching a second compiler.
- [x] An observer exception must terminate the real compiler and clean its
  owned staging/lock after retirement.
- [x] Inject missing group-empty proof after real cancellation. Require typed
  cleanup failure and retained paths; independently check actual group absence
  before this test's own cleanup. Do not relabel this as arbitrary descendant
  ownership or native runtime quarantine.
- [x] Test private-cache/symlink/pre-abort refusal before compiler launch.
- [x] Run affected build runner/packaging/native controls, docs and TypeScript
  checking. Add the new test path as pending in the audit inventory.
- [x] Independent scoped review, retain exact code/test/runtime evidence and
  record the next native ownership slice without waiting for another go-ahead.

The completed controls above have retained reds and19test/148assertion green
evidence in the compiler stage; packaging/docs69tests/2,330assertions and
TypeScript passed at that checkpoint. Independent review clears only the
successful-signal/missing-probe-proof slice. Native ownership work continues in
the separate descendant plan. Denied signal delivery, filesystem cleanup
failure and late-abort/publication races remain unqualified; no transactional
rollback or maintenance of a live escaped compiler group is claimed.

Bounded compiler checkpoint sealed with135 entries (directories included):
`COMPILER_CANCEL_CHECKPOINT.jsonl` SHA256
`d8c651fa60661926791aa7717bbdd902f871b3c0556c9e7eb22e5cf99f826377`.
Original reviewed six-source candidate and current nine compiler inputs are
retained; seven recorded compiler services are inactive/MainPID0/no cgroup.
The broader denied-signal/cleanup/publication obligations above remain open.
Do not reuse this sealed stage's private HOME/TMPDIR for future work.

Every test/build and nested subprocess has an explicit timeout. Development
jobs use2CPUs/2GiB/no swap/TasksMax320, finite service/outer limits and fresh
explicitly named units. No repeat/watch loops or retries of failed services.
Runtime fixtures receive only HOME/PATH/TERM/TMPDIR/AEROTUI_HOME. The compiler
archive is copied from the known verified local cache into private fixture
caches; missing prerequisites fail rather than downloading in tests.
