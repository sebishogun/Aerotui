# XFOIL owned supervisor execution checkpoint

Contract:
[`2026-11-16-xfoil-supervisor-plan.md`](2026-11-16-xfoil-supervisor-plan.md),
frozen SHA-256`a0cb15d5b29fc6ab66d3f73be16eef749b3bb5f13377970015d8a4a44a9f36e2`.
Do not edit that frozen receipt to relabel later implementation as earlier work.

## Task1 — protocol and transport prerequisites

Implemented so far:

- `src/integrations/native-supervisor-protocol.ts`:bounded canonical ASCII
  ABI1receipt decoder. A receipt is data,not proof of child termination/reaping,
  helper exit or data-pipe EOF.
- `src/__tests__/integrations/native-supervisor-protocol.test.ts`:60controls.
- `src/__tests__/integrations/native-supervisor.test.ts`:two actual Bun
  extra-pipe/capability and failure-cleanup controls. No native helper/solver.

Evidence:
`.worktrees/release-evidence/xfoil-supervisor-codec-20261116-65l9hd0p/`.

Initial red incorrectly lets11negative tests catch the missing-constructor
assertion;its source/log is retained. Moving construction outside expected
rejection yields **0pass/58missing-implementation failures** before codec code.
The initial implementation passes58controls and the Bun extra-fd probe.

Independent review then finds callback reentrancy and fixture failure cleanup
that awaits an already-rejected aggregate rather than child close/readers.
Two codec controls fail before the poison/reentrancy fix. A real finite fixture
control observes `closed:false/readersSettled:1` before removal,then passes after
the independent readers/exit are awaited. No original cancellation probe repeats.

Current affected selection: **121pass/0fail/0skip,2,424assertions** across
60codec+2fixture+59documentation checks. Typecheck,lint698files and diff check
pass. All three added source/test inventory entries stay **pending**:
875paths/836pending/18fixed/21reviewed-clean. Intent-to-add makes only these
new paths visible to the existing exact Git-path inventory gate;no contents
are staged and no commit occurs.

### Finite pure-codec observation

One10,000-transcript batch per delivery mode;212pre-encoded bytes/transcript,
prebuilt byte views/callback,30,000validated callbacks per batch.

| Delivery | Wall/transaction | CPU/transaction | Process high-water RSS |
|---|---:|---:|---:|
|Coalesced|2.856529µs|4.6741µs|88,055,808bytes|
|Byte-fragmented|4.472849µs|5.3136µs|90,189,824bytes|

CPU/wall and Linux procfs RSS only. Allocation volume is **unmeasured**.
Both modes share one process;the second high-water RSS includes earlier execution
and cannot be attributed to that delivery mode alone.
Per-frame costs include view,string,parsed object,key-array/validation closure,
stringify output and freeze—not just receipt objects. One fixed-order batch
each gives no interleaved speedup,noise-floor or worst-case guarantee,and says
nothing about native helper launch/PTY/cancellation cost.

Scoped review follow-up finds both demonstrated defects resolved and no remaining
blocker in the codec/finite fixture. Tests/typecheck/lint remain parent-executed,
not independently rerun by the read-only reviewer. Component snapshots and a
separate receipt audit seal this scope;native ownership remains unimplemented.
The audit checks3post-run source/test identities,14unchanged production/build
references,all9owned services inactive and147prior evidence checksums.
Final split reports are62tests/145assertions and59docs/2,279assertions,total
121/2,424. The first audit's outdated assertion split is retained separately.

## Required remaining work

- Task1:Cfixture/native bootstrap controls and prepared native artifacts.
- Tasks2–3:Csubreaper/pidfd/bootstrap/stop/adoption/reaping/resource/quarantine/
  bounded handoff implementation and actual native controls.
- Task4:wrapper/router/service/CLI/TUI/MCP cancellation and mandatory error
  propagation;no caller currently uses the new codec.
- Task5:static helper build/embedding/private extraction/provenance,all native
  target gates and compatibility checks.
- Task6:independent implementation review,affected/full source/compiled
  acceptance,cold/warm fake-job measurement and scoped security closure.

SEC-2026-010/011 remain open. Existing wrapper timeouts can still remove the cwd
while PTY descendants live. No full source gate,new executable,native platform,
mesh/flow qualification,student trial or publication is accepted by Task1.

## Native bootstrap checkpoint — partial Tasks1/2

Evidence:`xfoil-supervisor-native-20261116-g2cx5an7/`.
The original frozen contract hash remains unchanged.

New files:`native/xfoil-supervisor/main.c` and finite8s-watchdog `fixture.c`;
`scripts/native-supervisor{,-manifest}.ts`;caller-owned channel preparation in
`src/integrations/native-supervisor-channels.ts`;native/build controls.
The shared pinned Zig resolver is extracted within `scripts/native-opentui.ts`.
No PATH compiler,runtime compilation or installed solver is introduced.

The initial missing-feature red is0pass/14fail. The C helper builds as a static
x86_64musl ELF with the selected Zig0.16.0recipe. Initial native controls give
12pass/2fail,not acceptance:some automatic fd3/fd4 receipt readers never end
after helper exit. A no-fork syscall trace proves control EOF/receipt EPIPE;
another case exits0 with no receipt callback. The minimal codec-free probe can
receive terminal JSON but no EOF,with a stale Socket descriptor absent from
procfs. The exact runtime closing operation remains unlocated. Tracing changes
timing;its passing run does not annul these failures.

The scoped
[`transport amendment`](2026-11-16-xfoil-supervisor-transport-amendment.md)
and [`channel plan`](2026-11-16-xfoil-supervisor-channels-plan.md)
select caller-owned private Unix streams passed as fd3/fd4. ABI bytes,limits,
receipt+exit+EOF proof and every broader ownership/platform gate remain.
Read-only review requires safe child-end close,read-disabled handoff,and no
unintended aliases. Current native controls exercise those normal paths.

`owned-handoff.xml` records20pass/141assertions,including root0/7/signal,
exec-failure,STOP/input/START/EOF prelaunch refusal,final bytes,helper/root procfs
absence,paused child copies,immediate close after inheritance,pre-fork socket
alias inspection and three fixed early-exit jobs with async procfs reads/GC.
That run is27.95s including both C compilations;service peak728.8M/zero swap.
This is not a launch benchmark or complete supervisor acceptance.

Scoped review also finds:

- A watchdog that only kills a live helper cannot reject a stranded reader
  after helper exit. A separate deadline utility now rejects;its20ms pure
  control and preparation pre-abort control fail before fixes,then pass.
  Actual stalled-reader/close-notification and spawn-failure teardown controls
  remain required.
- Build cancellation was not threaded. Signal propagation/CLI handlers and
  post-publication checks are now present;pre-abort is proved. Actual compiler
  escalation/staging-lock cancellation remains untested.
- Checked pre-exec setup failures can exit126 without an explicit error-pipe
  record. This remains open pending deterministic test-build injection/repair.
  The review's separate gate-EOF objection is withdrawn:the frozen ABI explicitly
  defines started as no exec error reported,not proof of execution.
- Channel cancellation can race pending listen/connect/accept callbacks. This
  is still open;add deterministic pending-operation controls before migration.
- Successful channel preparation originally left filesystem removal to later
  disposal. Its new control fails before correction;successful preparation now
  removes its empty directory before returning. Lease disposal needs no new
  filesystem removal on that successful path.
- Live-job isolation,earliest queued STOP and all failure-path handoff controls
  remain required;sequential fully disposed jobs do not establish them.

The7new source/build/native/test paths remain pending in the expanded security
inventory:882paths/843pending/18fixed/21reviewed-clean. A red scope regression
adds native `.c/.h` paths to the exact Git-path inventory gate. No whole-file
clearance,descendant/adoption/quarantine acceptance,wrapper migration,packaging/
embedding,fresh full-source gate,application binary or platform acceptance.

Final affected selection after the preparation-only filesystem fix:
**151pass/0fail/0skip,2,608assertions** across7files. This includes20new
native/build/watchdog controls,60codec,2earlier Bun fixture controls,9existing
OpenTUI packaging controls and60documentation/security checks.
Typecheck,lint701files and diff check pass. The final27.164s batch includes
both static C compilations;service peak960.6M/zero swap. It does not dispose
of the remaining review findings above or establish reproducible helper bytes.

## Pending-operation cancellation and all-five correction checkpoint

Evidence:`xfoil-supervisor-channel-cancel-20261116-0as04ob1/` (partial failed
transport checkpoint;not acceptance).

- Deterministic held-listen/accept/connect events reproduce a leftover handler
  and late-accept leaks:2pass/3fail. Closing guards now destroy late accepted
  sockets and await listener retirement before the complete socket-closure set.
- Review adds a prepared-pair error/close defect:two reds publish a dead lease.
  Preparation-scoped fault guards and a final non-awaiting state check now reject
  it. A pre-bind abort red observes2binds instead of1;the pre-listen signal check
  prevents the second bind. Thirteen scoped error/cancellation controls pass.
- A finite C `hold` mode uses a stdout/file-release handshake and the existing
  independent8sSIGALRM. One job remains live while a second exits/collects,then
  returns exact bytes after release. This is not descendant containment proof.
- The broader165-test selection fails164/1 twice. Diagnostics show complete
  receipts/receipt EOF and helper exit0,but automatic stdout/stderr readers
  remain open with zero bytes;native counts are8/13,reason:transport.
- The lease now creates5pairs/10endpoints/5temporary listeners,after a2vs5/
  missing-input red. The harness inherits all5child Socket ends,uses lease
  input/output,half-closes input,requires helper `exit` independently of reader
  `end`,and releases all5child copies. Pair5 delayed callbacks and injected
  constructor/listen/connect failures pass. The original GC/FD test passes.
- The expanded175-test selection is **174pass/1fail**,not acceptance. An
  835,596-byte echo control passes with queued local input,exact stdout tail,
  stderr tail,receipt and output EOF. The new pause-until-exit control loses
  all8stdout bytes while reporting end. `paused-output-diagnostic.log` retains
  exact bytes/counts;do not replace that failure with process exit.
- A helper/codec-free Unix-stream+`/usr/bin/printf` probe reproduces loss under
  pinned Bun1.3.14 for a paused parent,with both allowHalfOpen values. The same
  probe under system Node retains8buffered bytes at exit and delivers all8after
  resume. Flowing Bun delivers all8. This isolates the paused runtime path;the
  precise underlying native operation remains unidentified. Scoped architecture
  review selects a bounded continuous-capture adapter compatible with the frozen
  single-accumulator contract. Its implementation/byte-identity/consumer-lifetime/
  peak-conversion controls and independent native stalled-fd1/2/4 tests remain
  required;deferred consumer testing cannot replace native backpressure proof.

Typecheck and lint pass for the all-five source/harness before the diagnostic
print. The existing full-source/binary receipt remains historical. No production
caller migration,SEC010/011closure,native ownership or scientific acceptance.

## Continuous-capture component checkpoint

Evidence:`xfoil-supervisor-capture-20261116-sawnp98z/`.
The raw-paused failure and8-byte assertion remain sealed in `0as04ob1`;no raw
pause/resume clearance is inferred from this supported API change.

`SupervisorOutputCapture` replaces the harness's data Buffer accumulators.
It continuously drains private byte readers,incrementally decodes one stdout
accumulator,keeps a fixed128KiB stderr-code-unit ring,and counts polar markers
from only the new chunk plus a marker-length suffix. Combined32MiB raw output
is checked before decoding;overflow stops once and continues bounded discard.
Consume-once publication requires helper exit,receipt EOF/decoder completion,
actual data EOF,acceptable outcome,separate raw-byte-count equality,decoder
flush,one CR/CRLF normalization and bounded consumer permission. Length equality
is not a content digest;exact-output controls cover content separately.

Initial25missing-module reds precede implementation. Scoped review reproduces
duplicate permission corruption and contiguous BOM removal (3pass/3fail across
six selected controls),then late-error post-transfer mutation (a two-control
follow-up red includes the missing native permission assertion).
Exclusive-consumer guards,BOM-preserving decoders and terminal post-transfer
state now pass31unit controls. At-cap nonuniform stdout is SHA-256 checked;
uneven multibyte stderr-ring wraps and split UTF-8/CRLF are exact-content checks.

Native consumption starts before input/START,with permission held beyond all
native/EOF proofs. An explicit `setImmediate` turn precedes pending/retention
assertions. Temporarily bypassing permission makes **both** native and pure
consumer controls fail (expectedfalse/actualtrue);the gate is restored before
the fresh full selection. This proves more than inspecting a snapshot before
the consume continuation runs.

Fresh affected gate:**206pass/0fail/0skip,2,894assertions across8files**,the
prior7plus31capture controls. The first expanded204/1inventory failure is
retained;both new paths are now pending in884paths/845pending/18fixed/21clean.
No whole-file security disposition is promoted.

### Finite full-cap conversion memory

Two separate processes,one32MiB case each;no forced GC,no speed comparison.
Source/input/result identities and exact output hashes are retained.

| Input | Baseline VmHWM bytes | Raw EOF VmHWM bytes | Materialized VmHWM bytes |
|---|---:|---:|---:|
|ASCII with CRLF|157122560|211529728|335097856|
|Invalid UTF-8→replacement|170033152|266862592|334147584|

These are cumulative process high-water resident measurements at each stage,
including Bun/TS/runtime state,not allocation volume or isolated conversion
allocation. The later result-hashing operation is outside the materialized
snapshot. Earlier pre-post-transfer-guard observations are also retained.
No256MiB aggregate application bound or8-concurrent-job memory acceptance.

Component retention/consumer expiry is tested;the actual admission manager must
still retain credits through output transfer or failed-owner handoff. Independent
native stalled-fd1/fd2/fd4 responsiveness,whole fixture deadline/spawn/stalled-close
teardown,pre-exec126,compiler abort,descendant ownership/quarantine and production
caller migration remain required. No fresh full-source/application/native-platform/
scientific/student/publication acceptance follows from these scoped controls.

## Native kernel-full descriptor checkpoint

Evidence:`xfoil-supervisor-native-stall-20261116-neqs0ult/`.
The production helper,builder,codec,capture and frozen contract remain unchanged.
Only the finite C fixture and its native TypeScript controls change.

The driver owns5CLOEXEC pipes,closes inherited child copies,observes actual
`F_GETPIPE_SZ`/`FIONREAD` equality before STOP,and independently requires helper
reaping plus stdout/stderr/receipt `read()==0` EOF. It keeps the selected data
pipe unread until helper exit. A finite256KiB root flood and24h helper timeout
separate actual STOP responsiveness from ordinary solver timeout;the driver5s,
fixture8s and outer service deadlines remain independent bounds.

Initial old-fixture red is0pass/3fail(exit92). The first C implementation
compiles;its initial0/3test failure is a Bun synchronous `signalCode` mismatch
(undefined,not Node's null),then the original3controls pass. Review reproduces a
real receipt-mode false positive:startup-only exit70 can pass without READY or a
delivery attempt. That initial3/0receipt is not fd4 responsiveness acceptance.

The retained0/3review red includes missing READY,the newly named old control,and
a deterministic startup-only helper accepted as exit0 rather than rejection.
Corrected `receipts` first drains actual READY,then prefills fd4 through one
explicit test-only writer duplicate. The duplicate closes before STOP/reap/EOF;
the helper's shared write description remains nonblocking. START stays withheld.
After actual fullness and STOP,helper exit70/actual EOF/missing terminal proof
are expected failed delivery,not successful settlement. The original prefill
before fork is `receipts-prefilled`,only a delivery-failure control.

Fresh preparation+native selection:**6pass/0fail/87assertions**,including
rejection of the finite helper with no READY at the5s driver deadline.
Two disposable C-source mutants compile/run once each without repository edits:
`exit7` instead of flood rejects the missing barrier;retaining the driver's own
stdout writer rejects helper-exit-without-EOF. Both return1 with empty reports.

Affected selection:**211pass/0fail/0skip,2,980assertions across8files**,the prior
206plus5native controls. Scoped follow-up review finds no remaining concrete
finding;parent executed tests/mutants,not the read-only reviewer. Inventory
dispositions stay884/845pending/18fixed/21reviewed-clean.

This covers finite direct-root data backpressure and no-child receipt delivery
failure. Post-fork blocked receipts,whole fixture failure teardown,checked
pre-exec126,compiler abort,full descendant registry/adoption/reaping/quarantine,
admission credits through output transfer and production callers remain required.
No fresh full-source/application binary/platform/scientific/student acceptance.

## Next bounded repair — checked pre-exec reporting

The read-only follow-up confirms checked child setup failures at `main.c:148–160`
still `_exit(126)` without a private errno record; empty EOF then permits
`started` and ordinary exit126. The planned repair reuses the existing private
record and preserves ABI1, actual wait ownership, first-stop precedence,
exec127 and legitimate executable exit126.

Plan: [`2026-11-17-xfoil-preexec-reporting-plan.md`](2026-11-17-xfoil-preexec-reporting-plan.md).
Before bytes for thirteen relevant source/test/contract files are preserved in
`xfoil-preexec-report-20261117-j8vwwxv0/before/`. The frozen contract digest
reverifies. No native source modification, build or runtime test has begun in
this checkpoint; deterministic compile-time child-only faults and retained
instrumented-old reds precede implementation.

STOP/error-reason collisions, broken report writers, general failure teardown,
full descendants/adoption/reaping/quarantine, admission credits and production
migration remain gated. SEC-2026-010/011 and five-platform release acceptance
are not closed by this reporting repair.

### Checked pre-exec reporting implemented

The bounded repair now uses one child-only captured-errno reporter for setup126
and failed exec127. Original error writer/fd3 selection is preserved, SIGPIPE is
suppressed only on the nonreturning reporting path, and EINTR/short writes are
handled. Zero/permanent write refusal retains absent/partial proof rather than
inventing a complete record. Gate125, first-stop precedence, root wait ownership,
frozen ABI/decoder and production wrapper remain unchanged.

Seven actual instrumented-old controls reproduce the defect before repair;
each emits `started` and ordinary exit126. Repaired controls emit only
`ready,settled`, reason`exec`, exit126/reaped1, with actual helper exit0 and all
independent EOF. Five direct harness modes cover exact errno, EINTR/one-byte
writes, zero/partial refusal and real readerless pipes for126/127. A disposable
no-SIGPIPE-suppression mutant dies with signal13 in both cases. Legitimate
executable exit126 and exec127 remain distinct.

Affected selection: **219pass/0fail/3,096assertions across8files,20.63s**.
Docs60pass/2,293assertions; TypeScript no-emit passes. Independent source and
qualification review clear this bounded scope. Evidence:
`xfoil-preexec-report-20261117-j8vwwxv0`.
Three new fixture/test paths remain pending; inventory
887paths/848pending/18fixed/21reviewed-clean.

An initial wrong-Bun/cold-compiler timeout run remains infrastructure evidence,
not a defect red. Subsequent bounded runs use Bun1.3.14 with builds prepared
outside short runtime tests. No real XFOIL or production caller migration runs.
STOP/error collisions, missing reporting proof, generic failure teardown,
descendants/adoption/reaping/quarantine, compiler cancellation and admission
credit lifetime remain unfinished. SEC-2026-010/011 remain open.

Reporting checkpoint sealed:57,292 entries including the private compiler cache;
`PREEXEC_CHECKPOINT_SHA256SUMS` SHA256
`e53a8540488fae5a2ce49b9220de5ca4265de4cab01a610e4e481639873df098`.
Thirteen before files, fifteen after files, eight old and fifteen qualified
static x64 artifacts, both review snapshots and all failed/success logs remain.
Ten explicitly recorded test services recheck inactive/MainPID0/no cgroup;
no reset/restart. Future builds must not reuse this sealed stage's private
compiler cache. Actual compiler-abort/staging-lock controls remain next.

## Compiler cancellation and bounded descendant kernel — 2026-11-17

Plans: `2026-11-17-xfoil-compiler-cancellation-plan.md` and
`2026-11-17-xfoil-descendant-ownership-plan.md`. Evidence stages:
`xfoil-compiler-cancel-20261117-gr_pvr5h` and
`xfoil-descendant-owner-20261117-gb0g126p`.

Actual pinned Zig cancellation controls retain reason/lock/staging reds and
first-cause ordering, then prove successful-signal cancellation and refusal of
missing group-empty proof. This is trusted build-group scope, not arbitrary
solver ancestry. Denied signals, filesystem-removal and publication races remain.

The C helper now has the fixed256 PID/fd/flag registry, two transient handles,
4KiB advancing scan, immediate consumed-status invalidation, dormant descriptor
escalation and bounded64-status turns. Root wait status remains independent of
descriptor lifetime. Cleanup-failed publication retains ownership until late
ECHILD/root accounting/final drainage, without a second terminal receipt.
Actual controls include adopted setsid/double-fork/nested subreaper, late KILL,
live KILL-refusal quarantine/release and post-fork broken/kernel-full receipt
channels plus control EOF. Fixed257 live workers and1025 cumulative worker exits
trigger the unchanged production resource gates, with all identities retired.

Review-driven running-phase repair has an actual32-worker barrier red:
orphans persisted while root lived. Central reaping now retires them before
root release, and stop defers further consumption to the next turn. Tests cover
mid-batch root exit and the shared64-status bound. Four source/behavior mutants
reject scan/reap/descriptor and helper-exit false-passes; a late-reader-rejection
mutant fails at4985.68ms instead of passing via the fixture watchdog.

The old two-case automatic-Bun capability fixture strands fd3/fd4 after SIGKILL
and times out the first combined run. The independently bounded sequence red is
retained. It now uses the already selected caller-owned five-channel lease,
continuously serviced bounded readers, explicit writer retirement, child/readers
closure and actual EOF before removal. Nonblocking child reads handle EAGAIN;
the positive exchange still requires exact command/control/data/receipt bytes.
The injected failure closes the child0.514ms and reaches removal17.284ms after
first data, below its2s assertion and well before the4s/5s child backstops.

Current native affected selection: **165pass/0fail/3,483assertions/9files/35.04s**.
Current compiler/build/packaging/docs: **88pass/0fail/2,478assertions/6files**.
TypeScript no-emit and diff checks pass. Scoped independent reviews clear the
demonstrated kernel, resource and finite-probe controls. Worker identity/start
records and bounded signal traces remain in the final raw logs.

General procfs/pidfd/signal-failure qualification, native generic fixture failure
teardown, STOP/reported-exec-error collisions, admission credits, application
shutdown/production migration, embedding and five native platforms remain open.
SEC-2026-010/011 and full source/compiled/scientific/install/soak/student/public
release acceptance are unchanged. No real solver, commit, push, PR or publication.

Bounded evidence seals:

- Compiler135 entries, `COMPILER_CANCEL_CHECKPOINT.jsonl` SHA256
  `d8c651fa60661926791aa7717bbdd902f871b3c0556c9e7eb22e5cf99f826377`.
- Owner170,770 entries, `BOUNDED_OWNER_CHECKPOINT.jsonl` SHA256
  `b5a46fa744b37b198cfb84cce6e34f126a566584e294d8e8fe0a003aa01bab85`.

Counts include directories. Forty exact current source/contract inputs and18
static x64 artifacts/manifests are independently matched to recipes/hashes/ELF
without a build. Thirty-seven owner-stage and seven compiler-stage recorded
services are inactive/MainPID0/no cgroup; no reset/restart. The original
reviewed compiler candidate and every failed run/mutant remain. Future work
uses a new private HOME/TMPDIR and preserves these sealed bytes.

## Six fixed ownership primitive faults — sealed bounded qualification

Plan:`2026-11-17-xfoil-primitive-failure-plan.md`. The fresh
`xfoil-primitive-faults-20261117-9duhfgx9` stage preserves14 matching before inputs,
API/observer/backward-clock reds, six actual fault controls and11 rejected
mutations. Persistent proc-open/read/non-root pidfd refusal retains the live
nested family through cleanup-failed until release; transient ESRCH/EINTR
requires same-PID recovery. Denied TERM preserves the original global KILL
deadline and the late worker's first KILL, without a renewed TERM grace.
Scanner descriptor reuse, contiguous/nondecreasing trace records and explicit
post-retirement completion are required. Sticky trace refusal is reported only
after the real helper retires; the corresponding mutant exits71 after retirement.

The default-erased stop observer is the only production C addition; the default
helper remains byte-identical at39,720bytes/SHA256
`4d201cd56b5fb460267cd9ec60e23767a864751da5cbcaf2a6f5586195290ab1`.
The frozen contract, decoder and resource/scientific gates remain unchanged.

Current native172pass/5,316assertions/10files; compiler/build/packaging/docs
91pass/2,498assertions/6files; TypeScript/diff checks pass. Scoped independent
review clears these six selectors, not general ownership/release acceptance.
Audit matches44 inputs/24 static x64 artifacts and eleven inactive recorded
services. Checkpoint106,471 entries (directories included), manifest SHA256
`7c9e4a945f9610656ef711f56c43c59786fc5d870f5c12b108a7319d150f218d`.

General fixture failure teardown is next: the existing generic `runCase` still
has destructive live-helper failure cleanup. Its replacement plan is design
only. STOP/exec collisions, compiler denied signals/cleanup/publication races,
admission/storage/shutdown/production migration and all broader release gates
remain open. Sealed private HOME/TMPDIR are not reused.
