# Native descendant ownership kernel plan

> Use executing-plans and test-driven-development. No commit/push/PR/remote Git
> write, runtime Python/systemd/compiler dependency, solver execution, ABI change
> or production caller migration.

**Goal:** implement the frozen native-only child discovery/adoption/pidfd/reaping
and retained-owner kernel. Component success does not complete application
admission, shutdown handoff, packaging or five-platform acceptance.

**Contract:** `2026-11-16-xfoil-supervisor-plan.md`, frozen SHA256
`a0cb15d5b29fc6ab66d3f73be16eef749b3bb5f13377970015d8a4a44a9f36e2`.
Do not edit it or broaden `native-supervisor-protocol.ts`.

**Before evidence:** `xfoil-descendant-owner-20261117-gb0g126p/before/`.
Read-only investigation: `ses_e14e0b49fffeIOE7dqtMLdc6Mh`.
Current native code only signals the root and has no direct-child registry,
scanner invalidation or retained-owner maintenance. The pre-exec reporter stays.

## Selected slice and storage

Implement the coherent native ownership kernel, not a C/TS production migration.
A scanner-only internal checkpoint may precede integration but is not descendant
cleanup acceptance.

Extend the existing one-allocation State with contiguous fixed arrays:
`pid[256]`, `pidfd[256]`, `flags[256]`, plus two transient descriptors, a
4096-byte scanner buffer, cursor/length, partial numeric accumulator, token
state and generation. No child-count-sized snapshots or per-child allocations.
Retain root PID/wait status independently of slot/descriptor lifetime.

Root registration occupies a persistent entry before gate release; shared
descriptor ownership must not double-close `root_fd`. A recycled entry clears
all PID/flag state. A borrowed descriptor may become dormant while its unreaped
PID and escalation flags remain recorded: borrowing must not erase the
once-per-escalation identity state. Only consuming reaping frees that identity.
Every dormant entry still participates in the persistent escalation cursor.
When escalation is due, open its recorded still-unreaped PID through a transient
handle and signal it independently of scanner rediscovery. Update existing
flags only after handling that signal result. A consuming wait must remove
the entry before its PID becomes reusable; repeated borrowing does not reset it.

## Scanner and wait invariants

1. Before READY, open the actual single helper thread's
   `/proc/self/task/<helper-pid>/children` file; the task directory alone is not
   a capability check.
2. Read bounded chunks into the fixed buffer; bound both byte work and parsed
   identity work per event turn. Preserve partial decimal tokens across reads
   and ordinary turns. Reject malformed, zero, overflow or >INT_MAX tokens.
3. Centralize every consuming wait. Immediately after a successful consuming
   `waitid` result, close/reset the scanner, discard all buffered bytes/cursor/
   numeric-token state and invalidate its generation. Reopen before another
   token-derived pidfd lookup. Apply this to P_ALL and any P_PIDFD consuming
   path. WNOWAIT inspection does not consume or release the PID.
4. A scan EOF is only one completed enumeration pass, not ownership proof.
   Restart passes while stopping to discover adopted children.
   **Restart fairness:** once a valid enumeration pass begins, advance it
   across bounded turns through EOF before consuming wait statuses. Keep
   control, monotonic deadlines and persistent escalation active every turn.
   The helper is the only consuming waiter, so already enumerated direct-child
   identities cannot be released/reused behind that advancing scan. Sustained
   exits therefore cannot repeatedly reset discovery to its registered prefix.
   At EOF consume at most64 statuses as a batch, invalidate immediately on
   each consumed status, then complete another advancing pass before the next
   consuming batch. Non-consuming WNOWAIT inspection may latch root-exit stop
   but never supplies committed root status or quiescence. A failed/openless
   scanner may still reap available statuses; recovery starts a fresh full pass.
   If an unbounded family prevents prompt EOF, retain ownership at the original
   cleanup deadline rather than weakening invalidation or accepting success.
5. Retry EINTR; pidfd-open ESRCH requires reap/rescan. Neither error nor an empty
   nonblocking wait result proves quiescence.
6. Only actual ECHILD after possible launch and complete root/wait accounting
   establishes quiescence. Never fabricate a missing root status.
7. Normal-running adopted exits must also be consumed through the centralized
   bounded reaper while no scanner is active. A running batch ends immediately
   when root accounting, a resource threshold or an error initiates stop.
   Defer all stopping-phase discovery/consumption to the next event turn, so
   running plus stopping cannot consume128 statuses in one turn. That next
   stopping batch still requires a fresh advancing scan. A live root and an
   empty wait result never establish quiescence.

## Signals, resource bounds and deadlines

- Signal only pidfds, never numeric PIDs or process groups. Compare fixed
  array PIDs to avoid duplicate persistent registration.
- At most64 identities for discovery/signaling and64 consuming wait records
  per event turn. Use bounded separate discovery/escalation cursors so a full
  registry cannot starve discovery or postpone KILL behind enumeration.
  Hoist the turn's monotonic timestamp; keep scanner byte work bounded too.
- The first stop timestamp is immutable. TERM before +1000ms; KILL at/after
  that point. Newly discovered/adopted identities after escalation receive
  immediate KILL, not a fresh TERM grace period.
- Persistent identities receive each escalation once. ESRCH does not certify
  reaping. Clear escalation flags only when their identity is consumed/reaped.
- Child257 latches resource stop, but is still opened/signaled/closed through
  a transient slot; do not wait for persistent capacity to become available.
- On descriptor exhaustion, borrow a non-root persistent descriptor and retry
  through the transient path. The displaced unreaped identity remains owned
  and rediscoverable with its flags retained. Root wait identity is independent.
- Crossing1024 reaps latches resource stop; saturate at UINT32_MAX and keep
  consuming/reaping. Never abandon an overflow child or stop accounting.
- Persistent discovery/open/signal failure retains ownership and stop state;
  no numeric-PID fallback or optimistic cleanup.

## Cleanup failure and retained ownership

At the original stop+3000ms deadline, if ECHILD/accounting is absent, emit exactly
one existing ABI `cleanup-failed` receipt and retain the helper/workspace owner.
Use `remainingDirect:null` whenever a complete defensible count is unavailable;
registry occupancy or scan EOF is not a direct-child count.

Continue bounded discovery/KILL/reaping on SIGCHLD and bounded one-second
maintenance. Late recovery permits eventual owner exit, not a second terminal
receipt or retroactive request success. A broken/blocked receipt transport
cannot authorize exit with live descendants.
Represent cleanup-failed publication separately from settled/exit eligibility.
Late retained-owner exit requires actual ECHILD, preserved root accounting and
bounded final output drain/receipt handling. Root status remains internal:
the existing cleanup-failed ABI has no root-status fields. Continue bounded
20ms work slices while a scan/reap batch is in progress. Fresh quarantine scans
are SIGCHLD-driven or at the frozen one-second maintenance rate, not periodic
new20ms scans. Flushed or broken cleanup-failed receipts alone never permit exit.

Retire closed control/receipt descriptors from polling so persistent EOF does
not create a spin loop. Preserve independent output draining and existing byte/
frame caps. The existing generic `runCase` failure cleanup cannot qualify a
live retained owner; add a separate bounded ownership driver for those controls.

The separate fixed family binary includes the existing finite fixture utilities
and runs an outer subreaper before launching the helper. It drains bounded
receipts/output and consumes its own children through actual ECHILD. Successful
driver exit requires helper reaping, all EOF and zero family statuses adopted
by the outer driver; a lost helper cannot silently substitute outer reaping for
the helper's ownership. The Bun test independently decodes receipts and checks
all recorded identities absent. Every family child arms its own8s alarm.
An unresolved9s driver deadline waits for its10s external watchdog/service
backstop, never kills the helper or deletes the workspace. Such a failure is
external owner destruction, not successful cleanup or quarantine qualification.
Driver source/negative controls require review before broader qualification.

### Capability fixture teardown correction

The combined current affected run exits124 after180s in the old automatic-Bun
extra-pipe reader-failure probe, before native tests. Isolated copies pass the
second case alone; the fixed two-case sequence plus GC reproduces the failure.
After SIGKILL, child fd3/fd4 parent wrappers still report neither closure nor EOF.
An independent1500ms diagnostic destroys them and records an assertion red.
Matching source, failed run and the two isolated diagnostic passes are retained.

Do not patch Bun or qualify automatic wrappers using a lifetime pin/sleep.
The existing transport amendment already selects caller-owned all-five channels
and continuously serviced raw readers. Apply that construction to the capability
fixture too: retain a bounded five-channel lease through exit, each reader's
retirement and cleanup; release inherited child ends before writes. First reader
failure rejects immediately but continues bounded drain until its actual EOF.
Retire parent input/control writers before waiting for child/reader closure.
Independent7s exchange/2s teardown bounds retain the workspace on unresolved
retirement, rather than await forever or delete in generic finally. The probe
remains a finite transport fixture, not solver-descendant ownership.

## Test-first batches

1. **Adoption red:** finite fixture root exits7 with a ready TERM-resistant
   worker. The worker owns its own ≤8s alarm (alarms do not survive fork), records
   identity and TERM acknowledgement, and holds output open. Require root7,
   exactly two reaps, a worker TERM acknowledgement, eventual pidfd KILL, helper exit/EOF and
   independently retired identities before that worker's watchdog would run.
   Retain the current root-only failure before kernel changes. One handler
   acknowledgement is not proof of exactly one signal syscall (signals coalesce);
   add compile-time signal-call tracing for once-per-escalation assertions.
2. **Discovery state:** split-token/turn-boundary controls, partial scan followed
   by a consumed wait, and compile-time trace asserting reset/generation change
   before next pidfd lookup. Reduced turn budgets with a registered prefix,
   unseen tail and successive completed children must prove tail discovery and
   timely escalation across wait-driven restarts. Do not depend on naturally
   occurring PID reuse.
3. **Family controls:** fixed double-fork/setsid family, nested subreaper,
   late adoption after KILL deadline and unrelated sentinel outside ancestry.
   Every forked fixture process has its own finite expiry and explicit barrier.
4. **Capacity/failure controls:** reduced test-only registry overflow and borrowed
   descriptor state; persistent discovery/wait refusal beyond cleanup deadline,
   one cleanup-failed, live owner retention and late maintenance recovery.
   Reduced limits do not replace later real257/1025 production-limit controls.
   Borrow a TERM-signaled worker's descriptor and prevent scanner rediscovery
   across KILL: require transient KILL through its dormant persistent identity.
   Include failed borrow recovery and blocked/broken post-fork receipts; neither
   may release ownership before ECHILD.
5. **Integration:** existing bootstrap, pre-exec errno, capture, blocked receipts,
   compiler, protocol and channel controls. Freeze/review kernel and driver
   before qualification; keep first-stop/root-status semantics unchanged.

All builds/tests and nested subprocesses have explicit timeouts, no repeat/watch
loops, and bounded development resource envelopes. Runtime fixtures use only
the existing five private environment names. No real solver or retained CFD
construction runs.

## Status

- [x] Frozen contract/source gaps inspected; eight before files retained.
- [x] Storage/scanner/consuming-wait/deadline design review: first review held
  wait-driven scan restart fairness and dormant-entry escalation. The rules
  above now freeze both, plus signal-call trace and late owner-exit controls;
  follow-up review grants scoped design clearance
  (`ses_e14e0b49fffeIOE7dqtMLdc6Mh`), not implementation/qualification.
- [x] Ready TERM-resistant adopted-worker old-source red: separate-session
  worker receives zero TERM acknowledgements and reaches its own8s watchdog;
  helper eventually reports timeout/root7/reaped2. Actual helper exit/EOF and
  sentinel survival are retained. No installed solver runs.
- [ ] Ownership kernel and adversarial controls.
  Integrated kernel builds with the pinned static recipe; initial adopted-worker
  control passes1.03s with root7/reaped2, TERM acknowledgement, no expiry, actual
  helper exit/EOF/retired identities and sentinel survival. Internal compile-time
  syscall-substituted binary passes10 controls; it is not real family evidence.
  Baseline comparison and remaining adversarial qualification are still required.
  Follow-up review clears baseline comparison and strengthened internal controls;
  three explicit source mutants fail. Family positives now exclude8s watchdogs
  using <5s completion plus no expiry marker; two old-helper negatives reject
  at8.04/8.05s. Abandoned-helper negative rejects escaped-family adoption.
  Initial fixed KILL-refusal candidate retains a live nested family after one
  cleanup-failed and recovers at4.236s; follow-up review/cadence/receipt faults
  remain open at that checkpoint. Old-helper baseline negatives stay frozen;
  fixture-negative regressions remain part of affected-file qualification.
  Later reviewed receipt-fault slice covers live ownership through post-fork
  reader closure/kernel-full4096-byte receipts and control EOF, eventual exit70
  after retirement, and late worker's single KILL/no TERM via syscall trace.
  Cadence remains an internal substituted-clock control, not a live measurement.
  Review then identifies missing normal-running adopted reaping. Actual32-worker
  root-held barrier reproduces it (4.578s fallback release, progressfalse);
  bounded central reaping repairs it (62ms, progresstrue, root7/reaped34).
  Running-root mid-batch stop and shared64-status controls are added; follow-up
  review and current bootstrap/pre-exec regressions remain pending.
  Running-reap review grants scoped clearance; its helper-exit test now requires
  helper0 and a disposable helper70-after-terminal mutant rejects. Current
  bootstrap/pre-exec/channel file passes56tests/506assertions.
  Fixed production257-worker and1025-cumulative-worker controls pass2tests/
  2,576assertions under TasksMax320, with exact259/1026reaps, helper0, outer
  ECHILD/adopted0/allEOF and every worker identity absent. Independent review
  clears these bounded controls. General discovery/pidfd/signal failure controls
  and complete affected/evidence closeout remain required.
  Current bounded qualification is165tests/3,483assertions across9native files;
  compiler/build/packaging/docs88tests/2,478assertions across6files. TS/diff pass.
  The automatic-pipe capability timeout and independent sequence red precede
  migration to existing caller-owned channels. Deferred rejection until EOF is
  rejected at4.985s; current first-data→child-close/removal is0.514/17.284ms.
  The finite-probe follow-up grants scoped clearance. General primitive-failure
  qualification and evidence sealing remain pending; no full kernel/release
  completion is implied.
  The bounded checkpoint is now sealed:170,770 entries (directories included),
  `BOUNDED_OWNER_CHECKPOINT.jsonl` SHA256
  `b5a46fa744b37b198cfb84cce6e34f126a566584e294d8e8fe0a003aa01bab85`.
  Its audit copies40 exact source/contract inputs and18 verified static x64
  artifacts/manifests without compiling/downloading. Thirty-seven recorded
  services are inactive/MainPID0/no cgroup. Frozen contract and decoder remain
  unchanged. Do not reuse its sealed private HOME/TMPDIR; general discovery/
  pidfd/signal failure qualification continues in a fresh evidence stage.
- [ ] Independent qualification; broader release gates remain separate.
