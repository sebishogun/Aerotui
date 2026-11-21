# Supervisor caller-owned channels implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use executing-plans and test-driven-development.
> No commit,push,PR,remote repository write or publication.

**Goal:** Preserve actual fd3/fd4 traffic and EOF across early helper exit.

**Architecture:** Two private Unix stream pairs owned by a preparation lease.
Pass read-disabled child endpoints as inherited streams,not automatically
allocated extra pipes. Retain ABI1 and every gate in the frozen parent plan.

**Tech Stack:** Pinned Bun1.3.14,node:net,node:child_process,C11 static musl.

## Task1 — channel lease

Files:create `src/integrations/native-supervisor-channels.ts`;
test `src/__tests__/integrations/native-supervisor-native.test.ts`.

1. Add a missing-module assertion outside rejection assertions. Add pre-abort
   identity,paused child endpoints,normal disposal and after-disposal filesystem
   controls. Run once;retain the expected missing-feature red.
2. Implement `createSupervisorChannels(signal?)` returning:
   `control,receipts,childControl,childReceipts,releaseChildEnds(),dispose()`.
   All are owned Socket objects;child endpoints are paused from accept.
3. Create two pathname pairs in one freshly created short canonical `/tmp`
   private0700directory. Validate root type and resulting directory owner/mode/
   real identity;check103-byte path limit. Stop listeners after accept.
4. Retain listener/socket close promises immediately. `releaseChildEnds`
   destroys (never ends) only child copies after spawn;idempotent disposal
   closes all handles before owned directory removal.
5. Abort/timeout preparation retires pending socket/listener callbacks and
   closes every partially created resource;no late successful lease.

## Task2 — actual inherited descriptor gate

Files:modify native test harness only;do not migrate production wrappers yet.

1. Replace only automatic fd3/fd4 allocation with inherited child Socket streams;
   start readers before writes and release parent-held child copies after spawn.
2. Run existing0/7/signal/exec-failure/no-child controls,plus delayed traffic and
   forced-GC sequential cases. Require exact terminal bytes,actual EOF,reaping,
   no unintended helper aliases,and control EOF without STOP.
3. Keep the independent automatic-pipe failure evidence;never call it green
   because another reader API or tracing happened to pass.
4. Exercise a still-live first job while a second job exits and disposes its
   channels. Use a finite C fixture with an explicit stdout/file-release barrier,
   not a timing sleep. Preserve the8s independent fixture watchdog and require
   both helpers/roots reaped and exact final bytes. This is normal live-channel
   isolation,not admission-manager or arbitrary-descendant cancellation proof.

## Verification and next work

Every native batch:one `timeout 180s bun test --timeout 20000` invocation in
an owned user service2GiB/no swap/two CPUs/TasksMax320/Runtime185s.
Compiler commands separately bounded120s. Preserve red/green outputs and
resource/cleanup identities. Read-only scoped review follows these controls.

The original Tasks2–6 remain:checked pre-exec failure classification,full child
discovery/registry/adoption/reaping/resource/quarantine/native controls,wrapper/
router/endpoints,packaging,full-source/compiled/native-platform acceptance.
No release or whole-file security gate completes with channel tests.

## Broader-gate correction

The165-test affected gate fails164/1 on automatic stdout/stderr lifetime under
GC,even though caller-owned receipts finish correctly. Extend the owned lease
to input/stdout/stderr too:5pairs/10endpoints/5temporary listeners,still bounded
by8admitted jobs. Update the harness to use the lease for all5descriptors and
retain actual read EOF;do not mask the failure with helper exit or timing.
Pin the new endpoint count with a red control before implementation. The original
frozen C ABI and resource/scientific gates remain unchanged.

### All-five execution batch

1. Retain `all-five-red.log`:two missing-feature failures (2pairs versus5,
   absent `input`). Extend delayed listening/accept/connect cancellation and
   injected setup failures to pair5;require retirement of the preceding4pairs.
2. Add input/stdout/stderr and their paused child endpoints to the existing
   lease;preserve control/receipts as pairs1/2. Release all5child copies.
3. In `native-supervisor-native.test.ts`,inherit all5Socket streams;install
   readers/process-error handlers before input/START. Wait for helper `exit`
   independently of each reader's actual `end`,never infer EOF from process
   `close`. Finish input with `end`,not destruction or waiting for full close.
4. Add a finite large-input echo within1MiB,larger than socket buffering;
   require queued local writes,exact bytes/stdout tail/stderr tail/receipt/EOF.
   Add an output-reader pause until helper exit;completion must remain pending
   while those output bytes and EOF remain unread. No arbitrary timing delay.
5. Run the same7-file165-test selection plus these new controls with the
   existing service/deadlines/GC/FD assertions. Preserve both164/1failures.
6. Scoped read-only review,fresh typecheck/lint and evidence/ledger sealing.
   Whole fixture teardown/pre-exec126/compiler-abort/descendant ownership and
   production caller migration remain separate required work.

### Next batch — bounded capture,not raw pause recovery

The all-five batch has174pass/1fail;the failed raw-paused test/probe must be
retained before editing that harness. The selected adapter design is in the
transport amendment;it does not qualify the failed raw operation.

1. Freeze the current failing source/log/JUnit and independent Bun/Node probe
   identities. Keep both earlier164/1automatic-wrapper failures.
2. Specify one stdout accumulator,stderr-tail bound,incremental UTF-8/marker
   state,combined raw32MiB cap,conversion temporaries and consume-once lifetime.
   No second raw transcript or unbounded completed-capture queue.
3. Add missing-adapter and unit boundary reds before new implementation.
   Cover32MiB exactly/one byte over,stdout/stderr mixtures,UTF-8 and CRLF
   fragments,first-failure/stop-once/drain-discard and byte-identity rejection.
4. Implement continuous private raw drains. Expose data/completion rather than
   Socket pause/resume. Integrate helper exit/receipt+all EOF and consumer
   materialization as distinct gates;retain capture credit through consumption.
5. Replace the adapter-level delayed-consumer control only after archiving the
   raw-paused failure. Hold consumption until helper exit,require exact bytes,
   actual raw EOF and decoder flush. Independently inject early EOF/count
   mismatch and a never-resolving consumer with bounded failed handoff.
6. Fresh same7-file selection+new controls,typecheck/lint/scoped review and
   conversion-peak measurement. No performance/aggregate-memory claim from
   functional tests alone.
7. Native stalled-fd1/fd2/fd4 controls remain mandatory using a qualified native
   reader/stall mechanism;do not substitute the deferred-consumer control.
