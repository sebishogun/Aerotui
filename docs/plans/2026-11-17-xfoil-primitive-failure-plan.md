# Native ownership primitive-failure implementation plan

> Use executing-plans and test-driven-development. No commit, push, PR,
> remote repository write, solver run, production migration or frozen ABI edit.

**Goal:** qualify retained ownership when child discovery/pidfd/signal primitives
fail, without numeric-PID fallback, fabricated quiescence or weakened deadlines.

**Architecture:** fixed compile-time test selectors interpose only the parent's
ownership primitives in the real C helper. The existing independent native
family driver supplies finite children, actual ancestry/pidfds/waits/EOF and
release barriers. Production preparation has no selector or runtime bypass.

**Tech Stack:** static Zig0.16.0/C11/musl, Bun1.3.14, existing Unix channel ABI1.

## Before evidence

Fresh stage: `xfoil-primitive-faults-20261117-9duhfgx9`. Fourteen current code/
contract inputs match the sealed bounded-owner source packet before copying.
Prior checkpoint manifest SHA256:
`b5a46fa744b37b198cfb84cce6e34f126a566584e294d8e8fe0a003aa01bab85`.
The sealed private HOME/TMPDIR are not reused. General ownership and R0–R12
remain incomplete;165 native and88 compiler/build/docs checks are scoped history.

## Fixed controls and expected results

| Selector | Injected behavior after successful capability/root registration | Required result |
|---|---|---|
|`proc-open-denied`|Owned children-file opens return EACCES until release|One cleanup-failed; live nested family retained; late release/reap/EOF|
|`proc-read-denied`|Reads from the tracked scanner descriptor return EIO until release|Same; no stale fd alias after close/reuse|
|`pidfd-open-denied`|Non-root pidfd opens return EACCES until release|Same; unregistered descendants are still owned|
|`pidfd-open-esrch-once`|First non-root lookup returns ESRCH|Reap/rescan, no resource/quiescence fabrication; eventual root7/reaped3/exit|
|`pidfd-open-eintr-once`|First non-root lookup returns EINTR|Retry through bounded turns; eventual root7/reaped3/exit|
|`signal-term-denied`|TERM attempts return EPERM; KILL remains real|Resource failure, original global KILL deadline, successful retirement|

These are compile-time fault injections around actual process ownership, not
claims to have induced real kernel permission loss or uninterruptible tasks.
Every forked fixture process retains its own8s alarm. Successful retirement must
beat those watchdogs; no live helper is killed by generic test finally.

### Required activation, recovery and timing oracles

The fixed trace has at most256 × 32-byte binary records (8KiB), one test-only
descriptor and a fixed stack record, not per-event allocation/formatting.
Records bind selector, operation, injected errno or success, target PID/fd and
CLOCK_MONOTONIC timestamp. Only the selector-relevant primitive and required
signal/reuse witnesses are traced. Trace refusal never exits the live owner;
missing/truncated evidence fails qualification, not ownership maintenance.
An explicit final completion record is emitted only after the real helper
returns from proved retirement. A small test-only wrapper latches any trace
write/overflow failure and returns nonzero after that return, never while live
children remain. The decoder requires exactly one final successful completion
record; required witnesses alone are insufficient. Truncation/refusal after
those witnesses must reject while independent ownership still retires.

- Every positive requires an actual activation record with the intended
  primitive/errno/owned target, not merely an expected terminal reason.
- Transient ESRCH/EINTR require exactly one injected refusal for the recorded
  live intermediate, followed by successful pidfd lookup of that same identity.
- Persistent proc-open/read/non-root-pidfd refusals must precede the driver's
  recorded release boundary and successful matching primitive recovery must
  follow it. The two children must be live before release and independently
  absent after eventual retirement. Disabling each injection must reject.
- TERM denial must target the live recorded intermediate. A compile-time
  observer records the exact original `stopped_at` on the first stop latch;
  the default macro erases this observation and performs no production work.
  Require exactly one such record. The successful intermediate KILL must occur
  1000≤delta<1500ms after that original t0. These fixed bounds are declared before
  the run, exclude immediate KILL/renewed grace and allow bounded turn scheduling;
  they do not change the production1000ms deadline. The late worker's first
  signal must be successful KILL, never TERM, within250ms of intermediate KILL.
  Explicit immediate-KILL and renewed-late-grace mutants must reject.
- For read refusal, the close hook clears scanner tracking, then deterministically
  reuses that exact descriptor number for an owned `/dev/null` descriptor and
  reads through the interposed reader. An explicit successful reuse witness is
  required before closing it. Removing scanner-fd invalidation must reject.
  This temporary test descriptor is never a child identity and never authorizes
  PID lookup, wait consumption or quiescence.

## Task1 — recipe/API reds

Files: `scripts/native-supervisor.ts`,
`src/__tests__/integration/native-supervisor-build.test.ts`,
new `src/__tests__/integrations/native-supervisor-primitive-failures.test.ts`.

- [x] Add missing fixed recipe/preparation assertions and retain their reds.
- [x] Pin production source, test shim hash, selector, compiler/flags/limits and
  a distinct test-only cache purpose. Reject unknown names/hash/target/pre-abort.
- [x] Add one separate development-only preparation entry. No arbitrary flags,
  compiler/source path option, production CLI route or selector environment name.

## Task2 — ownership primitive shim

New files: `src/__tests__/fixtures/native-supervisor-ownership-faults.h` and
`src/__tests__/fixtures/native-supervisor-ownership-primitive.c`.
One default-erased observer call in `main.c:stop` supplies the exact immutable
stop timestamp; no runtime option, state field or production control flow changes.
The wrapper includes the real production source and its own hash joins the
recipe, as the existing direct pre-exec reporter source does.

- [x] Include libc prototypes before fixed macro interposition.
- [x] Permit the real before-READY children-file probe and root pidfd
  registration. Track scanner fd lifetime through close, not its old number.
- [x] Preserve real syscall signatures; only three existing syscall families
  need forwarding: pidfd_open, pidfd_send_signal and close_range.
- [x] Compare the newly built default helper with the sealed prior production
  artifact, recording whether the default-erased observer preserves exact bytes.
- [x] Identify the root independently of non-root lookups. A transient ESRCH/
  EINTR never releases a PID or certifies ECHILD.
- [x] Use only a bounded test trace and the already owned release-file barrier.
  Production code keeps the256+2 handles,4KiB buffer,64-identity/status limits.
- [x] Latch trace failure/overflow, require final successful trace completion,
  and return test-wrapper failure only after the real helper has retired.
- [x] Check exact fault activation/target, post-release recovery and deterministic
  unrelated-descriptor reuse; preserve tracing failures as qualification failures.

## Task3 — actual fault controls and review

- [x] Three persistent-discovery cases use the existing nested-family
  quarantine/release driver. Require one terminal cleanup-failed, both
  identities live before release, actual late helper exit0, outer ECHILD/no
  adoption, all EOF and independent identity absence.
- [x] Transient lookup cases and TERM refusal use ordinary finite family
  modes. Require explicit expected reason, root7/reaped3, helper0 and all EOF;
  preserve the unrelated-sentinel and existing signal-call evidence.
- [x] Retain code/artifact identities and original API/behavior failures.
- [x] Require the specified monotonic signal bounds and late first-KILL trace;
  reject disabled injection, immediate KILL and renewed late grace mutants.
- [x] Reject trace truncation/refusal after required witnesses without
  prematurely exiting or destroying the live owner.
- [x] Independent source/false-pass review before broad qualification.
- [x] Run exact affected/build/docs/TypeScript checks in finite batches,
  inventory new paths as pending, audit artifacts/services and seal evidence.

Every test/build and nested subprocess has an explicit timeout. Native services
remain2GiB/no swap/two CPUs/TasksMax320 with125s preparation and185s fixture
service bounds. Do not retry failed services blindly or put commands on a watch/
repeat loop. Do not rerun the sealed full-size CFD synthetic worker, old rejected
mesh constructions or old helper negatives.

## Execution checkpoint

Retained API red:6passes/9missing-API failures. The first actual TERM-refusal
control without the observer has3passes/1failure for the missing exact stop
record; matching six source inputs and its static artifact are preserved.
After the default-erased observer, all six actual controls and recipes pass:
15tests/1,337assertions/96.40s including compilation.

Source review identifies a missing predecessor-clock assertion. A valid positive
then backward timestamp red is preserved before adding the per-row check.
Current cohort:16tests/1,891assertions/18.83s, zero failures. The default helper
is byte-identical to the sealed bounded-owner ELF:39,720bytes, SHA256
`4d201cd56b5fb460267cd9ec60e23767a864751da5cbcaf2a6f5586195290ab1`.

The fixed11-mutation batch finishes42.389s with every intended assertion
rejection: disabled injection ×6, missing scanner-fd invalidation, immediate
KILL, renewed late grace, sticky trace refusal after recovery and missing final
completion. All compile/import/driver observations are retained; the trace
refusal returns71 only after actual retirement/ECHILD/allEOF/no outer adoption.
The fixed persistent-disabled negatives reject the independent quarantine barrier
after their finite families retire. No runtime gate is weakened.

Independent follow-up clears the timestamp fix and the demonstrated six-selector
primitive-failure slice. Current native172tests/5,316assertions/10files/54.71s and
compiler/build/packaging/docs91tests/2,498assertions/6files/26.35s pass. TypeScript
no-emit and diff checks pass. Read-only audit matches44 current source/contract
inputs and24 static x64 artifacts/manifests; eleven recorded services are
inactive/MainPID0/no cgroup. No restart/reset/build is performed by the audit.

Sealed checkpoint:106,471 entries (directories included),
`PRIMITIVE_FAULT_CHECKPOINT.jsonl` SHA256
`7c9e4a945f9610656ef711f56c43c59786fc5d870f5c12b108a7319d150f218d`.
Do not reuse this sealed stage's private HOME/TMPDIR. The next fixture-teardown
plan is design only; general teardown, STOP/exec collisions and the remaining
release scope below stay open.

## Remaining scope after these controls

General native family-fixture failure teardown, STOP/reported-exec-error
collisions, compiler denied-signal/filesystem/publication controls, application
admission/storage lifetime and shutdown handoff, production integration/embedding,
all native platforms and full source/compiled/scientific/install/soak/student
release gates remain separate work. No security disposition closes here.
