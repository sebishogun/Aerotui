# Owned Linux XFOIL supervisor implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use executing-plans and test-driven-development
> task by task. Do not commit,push,open a PR or write a remote repository.

**Goal:** Repair SEC-2026-010/011 batch XFOIL cancellation and process ownership
without changing solver commands,numerical fidelity or the five-platform contract.

**Architecture:** One private,single-threaded Linux native subreaper per batch job
launches the existing `script -qefc` transport or the existing direct-pipe route.
Separate inherited pipes carry commands,stop requests and bounded lifecycle
receipts. TypeScript settles only after owned descendants are reaped,the helper
exits and output is drained;otherwise it retains the private working directory.

**Tech Stack:** C11/Linux syscalls,static musl ELF built with the already pinned
Zig0.16.0 toolchain;TypeScript/Bun1.3.14/Node child-process pipes. No Python,
systemd,cgroup delegation,compiler or network dependency at student runtime.

**Status:** frozen implementation contract after scoped independent review
(`performance-review`,session`ses_e1b2fdd97ffef3H3stKqBWEJ4u`).
No native helper is implemented,built or accepted yet. Option1 was selected under
owner autonomy in `2026-11-16-xfoil-pty-lifecycle-design.md`. This elaborates that
selection;no routine approval question or publication authorization is implied.

## 0. Source-backed defect and boundaries

- The retained700ms fixture in
  `.worktrees/release-evidence/analysis-cancellation-20261116-xvcvuj4d/`
  returns with solver/worker alive and their cwd removed. Do not rerun baseline.
- `src/analysis/xfoil/wrapper.ts:1813–1993` creates/removes the directory in
  unconditional `finally`,kills only the Bun child on timeout/stall and has no
  signal in `XfoilExecutionOptions`. PTY child SID/PGID differs from its ancestor.
- Retry catch at391–451,polar timeout recovery at526–583,per-point catch at589–615
  and router fallback at`src/analysis/router.ts:210–281` can turn cancellation
  into more work. `AnalysisService.analyze` must reject pre-abort even on a cache hit.
- CLI `src/cli/index.ts:562–577` installs terminal abort only for CFD;TUI
  `src/tui/stores/appStore.ts:1835,2241,2516` likewise creates controllers only
  for CFD. MCP already supplies `context.signal` to routed point/polar/batch
  requests. Wrapper support alone therefore does not repair all three surfaces.
- `src/integrations/process-runner.ts` and native build runner use process groups.
  Do not relabel those runners as arbitrary cross-session ownership or replace
  every integration as incidental scope.
- `src/analysis/xfoil/pool.ts` defaults to4workers but permits other pool sizes
  and independent wrapper instances;it is not the application ownership bound.
- Batch execution,including inverse/Cp/BL/hinge paths using `execute`,shares the
  owned transport. Persistent XFOIL/interactive plots are separate lifecycles;
  they are neither silently migrated nor accepted by this repair.
- Non-Linux batch paths remain unchanged and unaccepted for the new ownership
  guarantee. Linux never falls back to the old runner when ownership preparation
  fails. macOS x64/arm64 and Windows x64 still require native implementation/
  evidence;all five release targets remain in the build matrix.

## 1. Linux ownership and failure model

Required runtime:Linux kernel≥5.3 with accessible procfs for this process,
`PR_SET_CHILD_SUBREAPER`,`pidfd_open` and `pidfd_send_signal`. Probe before fork.
Unsupported/denied primitives fail before solver launch,with an actionable error.
Do not substitute PGID scans,global process-name kills or privileged services.

The helper is single-threaded and becomes subreaper before any child is forked.
The initial child waits on a private bootstrap gate until the parent has
registered its pidfd. Child code may exec only after registration. Descendants
that double-fork,call setsid or install another subreaper remain in this family:
when an ancestor exits,the closest living ancestor subreaper adopts its orphans.

On stop or normal root exit:

1. Mark the job stopping;never launch/retry more work.
2. Enumerate only this helper thread's direct children using
   `/proc/self/task/<helper-pid>/children`;open pidfds before signaling.
   Preserve root wait status;do not reap a child between identifying it and
   opening its pidfd. All signals target pidfds,never reused numeric PIDs.
   Set SIGCHLD disposition to SIG_DFL before fork;do not inherit SIG_IGN or
   SA_NOCLDWAIT,which would destroy wait-status accounting.
3. Send TERM to newly observed children and reap completed children. Killing/
   reaping intermediate children causes surviving descendants to be adopted.
4. At the one job-wide TERM deadline,KILL all currently owned children;newly
   adopted children then receive KILL immediately. Repeat adoption/reaping
   through SIGCHLD notifications and a bounded20ms rescan during stopping.
5. A `waitid(P_ALL,...,WNOHANG)` returning0 is **not** quiescence. Only ECHILD,
   after root registration and complete wait-status accounting,or the explicit
   no-fork terminal path below,certifies that this supervisor has no children/
   descendants left to own.
6. Drain transport output,emit the terminal receipt and exit. The wrapper also
   awaits helper exit and pipe EOF;receipt bytes alone cannot authorize cleanup.

No hostile-executable sandbox guarantee is made. Same-user ptrace/injection,
privileged child behavior,launching services through external IPC,external
SIGKILL of the supervisor and kernel failure are outside ancestry containment.
Do not claim a family-wide fork limit from a direct-child registry or set
RLIMIT_NPROC,which counts unrelated processes belonging to the user's UID.

### Bounded registry overflow and discovery failures

The256persistent pidfd slots are an optimization,not the extent of ownership.
Reserve two additional transient descriptor slots and require an inherited
fd limit sufficient for256registry entries plus32fixed/transient descriptors
before launch. Stream the procfs child list through a4KiB numeric-token buffer,
never allocate a child-count-sized array. Process at most64identities per event
turn,retaining scan position until EOF;restart scans to account for adoption.
**PID-token invariant:** whenever any wait status is consumed/reaped,discard
the entire buffered child-token stream and cursor,close/reopen its procfs file
and restart enumeration before another pidfd_open. Tokens copied before reaping
must never survive into a later lookup:pidfds prevent reuse only after opening,
not opening an unrelated process from a stale token. WNOWAIT inspection alone
does not release a PID;the invariant applies at the consuming wait operation.

Child257 immediately latches resource failure and stopping. Open its pidfd in
a transient slot,signal it (TERM before the grace deadline,KILL afterward),close
the transient handle and continue scanning;permanent registry admission is not
required. Registered identities receive each escalation once. Overflow identities
may receive KILL on later bounded scans because their handles are not retained.
Do not omit them or wait for a full persistent registry to empty.

The32-bit reaped counter saturates at UINT32_MAX without wrapping. Crossing1024
latches resource failure/stop but never stops wait-status accounting or reaping.
pidfd_open ESRCH for an exiting child requires wait/re-scan,not inferred
quiescence. Other pidfd/procfs/signal failures latch ownership failure and enter
stop;never send a numeric-PID fallback signal. If descriptor exhaustion occurs,
close one non-root persistent pidfd and borrow its slot for transient work;
that unreaped child remains owned and is rediscovered. Failure to recover a
descriptor or enumerate children becomes a retained failed owner,not exit.
Root wait identity remains recorded even if its pidfd later closes.

### Parent death and bootstrap

Capture parent PID on helper entry;install `PR_SET_PDEATHSIG(SIGTERM)` then
check getppid again. Block SIGCHLD/TERM/INT/HUP before fork and consume them
through signalfd;ignore SIGPIPE and treat broken pipes as stop/failure.
Control-pipe EOF independently initiates stop. The child closes fd3/fd4 and all
other nonstandard helper descriptors before exec;it cannot retain the parent's
control writer or forge receipts. It resets signal dispositions/masks for exec.

EOF/STOP before input completion or START means no child launch. If parent dies
after fork but before child registration,the bootstrap gate closes without exec;
the subreaper still reaps that child. The helper has its own monotonic timeout,
so a live but wedged parent cannot leave a running solver indefinitely.

### No-child terminal transition

Before the first fork,STOP/EOF/cancel atomically latches `launchForbidden`;
no later START may clear it. Establish ECHILD and emit settled with root
exitCode:null,signal:null,reaped:0,quiescent:true,drained:true and reason:stop
(or the actual prelaunch failure reason). This valid terminal transition may
omit both ready and started if stop arrived during initialization.
The parent accepts this explicit no-child receipt plus helper exit/pipe EOF,
returns its original abort reason,releases the slot,removes owned temporary
files and leaves admission open. Unreceipted exit70 remains fail-closed.
Pre-abort before helper spawn returns the same reason without creating a job.

### Cleanup failure and quarantine

TERM grace is1000ms;KILL/reap budget is2000ms after that. These are cleanup
deadlines,not numerical execution timeouts. Persistent uninterruptible kernel
tasks cannot be made to exit by userspace within a guaranteed deadline.

If ECHILD is not established by the cleanup deadline,emit `CLEANUP_FAILED`,
not `SETTLED`;retain the directory and helper as the owner. The helper stops
launching but continues adoption/discovery/KILL/reaping maintenance. Rescan on
SIGCHLD and at most once per second in quarantine;KILL newly registered identities
once,and handle overflow identities as above. An intermediate child's later exit
can expose a live worker;that worker must be killed even after CLEANUP_FAILED.
Do not stop discovery or wait only for already-known children. Discovery failure
remains explicit;retry discovery at that bounded maintenance rate without
launching new work. It does not exit and orphan its remaining children.
The wrapper rejects `XfoilCleanupError`,preserving the primary abort/timeout as
cause and recording helper PID/owned-job identity;it must not kill that helper.
The first quarantine blocks further XFOIL batch jobs application-wide.
If parent dies,the helper retains the same ownership duty. Any later ECHILD
permits helper exit,not retroactive success of the already failed request.

This exceptional retained owner is not bounded successful cleanup. Acceptance
must distinguish success,no-orphan termination,explicit quarantine and external
destruction of the owner. Never remove quarantine files as a generic `finally`.

### Application ownership budget and failure disposition

A module-level admission manager,shared by all wrapper/pool instances,reserves
at most8live-or-retained helper slots **before** creating a job directory or
spawning. At most128pending reservations may wait with cancellation listeners;
excess is an explicit admission-resource error. Release a live slot only after
proved quiescence and helper exit. A lost/retained owner keeps its slot.
The first ownership/protocol failure latches admission closed,rejects queued
reservations and sends STOP to other admitted jobs. Up to8already-admitted jobs
can therefore be retained;do not describe this as at most one retained helper.
This bounds handles/relays/workspaces in one application instance,not descendant
counts or surviving owners across application restarts.

| Failure point | Required disposition |
|---|---|
|Before any fork|Exit70 may be immediate;no solver existed|
|After fork,any internal/helper/protocol error|Stop/discover/reap;exit only after ECHILD|
|Malformed/missing receipt,reader failure,parent wait expiry|Send STOP/close control;retain workspace,slot,helper handle and lifecycle listeners;close admission|
|Cleanup deadline without ECHILD|CLEANUP_FAILED;live retained owner maintains adoption/KILL/reaping|
|Unexpected helper death before proved quiescence|Ownership **lost**,not live quarantine;retain files/slot and close admission|
|ECHILD but relay drain fails|Settled failure may attest quiescent:true/drained:false;retain evidence;no result publication|
|ECHILD but terminal receipt cannot be delivered|Exit70 allowed;parent lacks proof,retains evidence and closes admission|

No post-fork generic exit70 may discard still-owned descendants. A malformed
protocol cannot be repaired by trusting the process exit code alone. Detaching
from a failed request must transfer its bounded handles/listeners to the manager,
not abandon them or kill the helper. Retained-owner output is drained/discarded
within the same byte bounds until helper exit;no transcript grows indefinitely.

### Explicit application shutdown handoff

Ordinary request quarantine keeps the bounded manager handles/listeners while
the application remains open. CLI/TUI shutdown is different:request STOP for
all live jobs and use one overall5000ms shutdown deadline for settlement and
handoff. Do not wait5s and then begin filesystem persistence.

Before START can release solver code,an already completed private job record
must contain the job ID,workspace and helper PID. The directory/job identity is
recorded before helper spawn;helper PID publication finishes during its no-child
handshake. Failure/timeout of that publication forbids START and stops the helper.
Initial identity persistence must not depend on best-effort shutdown writes.

Shutdown performs **no new filesystem diagnostic enrichment** and never awaits
pending persistence. A prelaunch persistence task racing shutdown loses permission
to START or publish later results;shutdown detaches its promise/listeners from
job settlement without awaiting it. Such preparation stays counted in the8slot
budget and retains its existing identity. No new filesystem operation is queued
from the shutdown path,so it introduces no referenced file-I/O work that could
delay exit. Diagnostic text is best-effort,bounded to2KiB/job and cannot gate
pipe closure,handle detachment or renderer destruction. Existing entrypoint/
renderer shutdown behavior must still terminate with unfinished preparation;
that is an actual endpoint test,not inferred from an unresolved JS promise.

For still-live retained helpers,close/destroy all parent data/control/receipt
pipes and unref the child handle;do not kill or await the helper indefinitely.
Retire parent-side reader/listener resources and transfer ongoing ownership
solely to the helper,whose control-EOF/PDEATHSIG paths continue adoption/KILL/
reaping. A failed terminal receipt write after this handoff cannot authorize
post-fork helper exit without ECHILD. Lost/dead helpers are recorded as lost,
not live handoffs. No future work can enter this closing application instance.

Only after this bounded handoff does TUI renderer destruction restore the
terminal/permit exit;CLI can apply its130/143 policy after reporting retained/
lost-owner diagnostics. Application exit is **not** successful job cleanup.
Tests must inject quarantine,request actual CLI/TUI shutdown,assert bounded
application exit and terminal restoration,then observe the live helper reap its
late-adopted children under the independent fixture backstop.
Also inject a persistence operation that never resolves. Shutdown must finish
within its overall deadline,retain the pre-existing minimum job record,and not
wait for enrichment or allow a late START. Test that any preparation I/O handle
cannot hold the endpoint open after its normal renderer/CLI exit policy.

## 2. Versioned process ABI

The TypeScript launcher uses `node:child_process.spawn`,not a shell,with
`stdio:["pipe","pipe","pipe","pipe","pipe"]`. This makes fd3/fd4 ownership
explicit on the pinned Bun runtime;actual extra-pipe support is an acceptance
gate,not inferred from Node type declarations.

| Descriptor | Direction | Meaning |
|---|---|---|
|0|parent→helper|Complete UTF-8 command payload,maximum1MiB;must end in LF and EOF|
|1|helper→parent|Transport stdout only;no helper protocol/debug prose|
|2|helper→parent|Transport stderr only|
|3|parent→helper|ASCII control records:exactly `START\n` or `STOP\n`|
|4|helper→parent|ASCII JSONL lifecycle receipts,maximum1024bytes/record and4096total|

Exactly one START is permitted. STOP is idempotent in all states and wins over
a START processed in the same poll turn. Unknown/overlong/partial-at-EOF control
records fail closed and initiate stop. No stdout text can count as an ack.

Invocation:

```text
aerotui-xfoil-supervisor --abi 1 --timeout-ms T --inactivity-ms I -- EXEC ARG...
```

`T` is the existing admitted effective timeout,integer1..86,400,000ms;`I` is0
or an existing admitted inactivity deadline in the same range. Validate before
spawn. Maximum64arguments/64KiB aggregate argv bytes,no NUL;absolute EXEC.
For PTY transport,EXEC is the selected absolute `script` path and arguments are
the existing `-qefc`,single-quote-escaped absolute solver path,`/dev/null`.
For the existing script-unavailable route,EXEC is the absolute solver path.
The helper never builds or interprets a shell command itself.

The adapter strips DISPLAY/WAYLAND_DISPLAY before spawning and preserves the
existing non-display environment behavior. Runtime tests use a literal five-name
private environment only;no dotenv,credential file or user-environment-value read.
The requested binary/transport/cwd are resolved before spawn,never after chdir.

### State/receipt vocabulary

```text
BOOT → READY → INPUT_COMPLETE + START → REGISTERED → RUNNING
                                      ↓
                                STOPPING → QUIESCENT → DRAINED → SETTLED → exit
                                     ↘ CLEANUP_FAILED → retained owner → eventual exit
```

READY is emitted only after primitive/resource checks,subreaper registration
and descriptor setup. REGISTERED requires a blocked child with owned pidfd;
release its gate only if no stop/deadline is pending.

Receipts are fixed-key ASCII objects in this exact order:

- `{"abi":1,"event":"ready"}`.
- `{"abi":1,"event":"started","pid":N}` after the exec-error pipe closes without
  an error record. This means **no exec error reported**,not proof that exec ran:
  a child killed before exec also closes its descriptors.
- `{"abi":1,"event":"settled","reason":R,"exitCode":C,"signal":S,
  "reaped":N,"stdoutBytes":A,"stderrBytes":B,"quiescent":true,"drained":D}`.
- Alternatively terminal `{"abi":1,"event":"cleanup-failed","reason":R,
  "reaped":N,"remainingDirect":M,"quiescent":false}`.

`R` is one of exit/stop/timeout/inactivity/input/output-limit/protocol/exec/
transport/resource. `D` is boolean;false permits only a transport-failure result.
`C` is null or0..255;`S` null or1..64;counts are nonnegative safe integers.
The reaped count saturates at4,294,967,295 and is a lower bound thereafter;
remainingDirect may be null if discovery failed,never a fabricated zero.
Child exec uses a CLOEXEC error pipe to report explicit exec failure;EOF alone
does not prove exec occurred or that the solver succeeded.

Helper exit0 means a valid terminal receipt was delivered,not solver success;
root exit/status and stop reason determine the request outcome. Exit70 means a
prelaunch failure or a proved-quiescent failure to deliver the terminal receipt;
no success is inferred from missing receipts.
Duplicate,out-of-order,unknown-version or oversized receipts cause stop and
protocol failure;the parent still consumes/drains remaining streams.

The first application stop cause wins. The parent retains the original
`signal.reason` object and rejects it unchanged after successful owned cleanup.
The helper receives STOP without serializing that object. A later timeout or
root exit cannot overwrite the original cancellation. Cleanup failure instead
rejects `XfoilCleanupError` with that reason as cause.

## 3. Resource and streaming contract

All helper clocks use CLOCK_MONOTONIC. Let t0 be helper entry:
bootstrap expires at min(t0+5000ms,t0+T),execution at t0+T. This includes the
helper's handshake/solver bootstrap,not earlier async asset/executable discovery.
Inactivity starts when the child gate opens and resets on bytes read from either
transport stream. First stop latches tStop;TERM ends at tStop+1000ms,KILL/reap
ends at tStop+3000ms. ECHILD latches tQuiet;relay/terminal delivery expires at
tQuiet+1000ms. Failure receipts have a250ms write budget within the applicable
terminal/stop margin;broken fd4 immediately latches protocol failure.

The parent starts its safety clock at spawn. Without an earlier stop,it sends
STOP at spawn+T+1000ms if terminal settlement is absent. Abort/error immediately
starts a separate5000ms parent terminal-wait limit,even for T=24h. Expiration
rejects with retained/unknown ownership disposition above;it never kills the
supervisor. A lost helper is reported separately from a retained live owner.

| Quantity | Bound/behavior |
|---|---|
|Bootstrap/READY/input/START|min(5s,T) from helper entry;failure launches no solver|
|Execution deadline|t0+existing effective timeout,including handshake/solver bootstrap|
|No-output deadline|Existing optional inactivityMs;both stdout/stderr activity count|
|Successful cleanup|1000ms TERM +2000ms KILL/reap;one job-wide deadline|
|Final relay drain|1000ms after ECHILD;missing bytes/EOF is explicit transport failure|
|Parent terminal wait after stop/abort|5000ms,independent of execution timeout|
|Commands|1MiB,LF-terminated,EOF required before child release|
|Combined output|32MiB raw bytes;limit initiates stop,never returns partial success|
|Relay buffers|64KiB stdout+64KiB stderr,fixed reusable buffers|
|Application ownership|8live/retained slots+128bounded pending reservations|
|Child registry|256persistent+2transient pidfd slots;streaming overflow stop/cleanup|
|Total reaped counter|Stop threshold1024;saturating32-bit count;reaping never stops|
|Protocol|≤1024bytes/record,≤4096bytes total;control≤64bytes total|

The event loop polls control/signals/timers even if output or stdin backpressures.
It does not wait in a blocking write/read/waitpid loop. No unbounded output queue.
After the first resource/error cause,discarding excess output is permitted only
for a failed request while descendants are terminated;success requires complete
drain. File-copy/result/cleanup I/O failures remain failures.

Per poll turn,process at most16KiB from each data direction,64child identities
and64wait-status records,then revisit signals/control/deadlines before more work.
Use the fixed4096byte receipt buffer and nonblocking partial-write offsets;
receipt flushing cannot block control/timer handling. Full/broken receipt output
initiates stop. If already quiescent,record drainage/protocol failure and exit70
only after its delivery deadline;the parent retains evidence on missing proof.
Reaped statuses and protocol counters must remain valid across turn boundaries.

One grouped allocation for bounded command bytes,registry and relay buffers.
Contiguous pid/pidfd/state arrays;no heap allocation per process lookup,byte or
output chunk. Only direct owned children are inspected,not all machine PIDs.
The helper does not accumulate output;the TS adapter has one stdout accumulator
and bounded stderr. Decode incremental UTF-8 with final flush and normalize
CR/CRLF exactly once after full drain. Use an incremental polar-marker counter
with only a marker-length suffix;no second complete output accumulator or
whole-transcript regex on every chunk.

No SIMD,zero-allocation,runtime-overhead or RSS claim until actual measurements.
The caps are operational safety limits,not altered physical/numerical gates.
An oversized valid job fails explicitly rather than expanding caps automatically.

## 4. Caller/temporary-file settlement

Introduce `XfoilRequestOptions {signal?: AbortSignal}` as a final optional
parameter on batch public methods and convenience exports. Preserve existing
argument order,including alpha-list/progress positions. Internal execution
options also carry signal. Do not store per-request signal on a shared wrapper.

Check signal before fitting/cache lookup/commands,after each awaited preparation,
before every retry/point/recovery/fallback,after result reads and before cache/
Vault publication. Thread `AnalysisConfig.signal` through router and wrapper.
`generatePolarPerPoint` and `analyzeWithRetry` rethrow cancellation/cleanup errors
before generic failure handling. Abort is not an unconverged XFOIL sample,
timeout recovery,warning or analytical/NeuralFoil fallback.

### Closed failure taxonomy

| Error class | Retry/per-point/ASEQ recovery | Router fallback |
|---|---|---|
|Original signal.reason after proved cleanup|Never|Never|
|Cleanup/ownership-lost/quarantine|Never|Never|
|Protocol/helper-integrity/wrong-ABI|Never|Never|
|Admission/input/output/process-count resource limit|Never|Never|
|Transport/stream-integrity/final-drain failure|Never|Never|
|Unconverged solver result|Existing numerical policy only|Existing configured policy|
|Solver nonzero exit or exec error with proved quiescence|Existing numerical retry policy only|Existing configured policy|
|Absolute solver timeout with proved quiescence|Existing retry/ASEQ-per-point policy only|Existing configured policy|
|Inactivity stall with proved quiescence|Preserve existing catch/message policy|Existing configured policy|

Use a closed discriminated kind,not message matching. Any unknown owned-runner
error propagates rather than entering numerical recovery. All mandatory failures
are tested at retry/per-point/ASEQ/router boundaries and prevent cache/publication.
This includes the terminal boundary:`src/cli/abort.ts:118–121` currently maps
every error to interruption while its signal is aborted. Its XFOIL route must
preserve mandatory failures,retained-job identity and original cause instead.
Only the unchanged original abort reason after proved cleanup represents ordinary
clean cancellation. Add a scoped mandatory-failure classifier/adapter policy
without weakening existing CFD interruption behavior;entrypoints report that
failure before applying130/143 and the explicit shutdown handoff above.

The owned runner returns an explicit quiescent/drained completion token only
after receipt+helper-exit+both-stream-EOF. It throws typed failures carrying
whether ownership quiescence was established. Never rely on parsing an error
message containing "timeout" to distinguish cancellation or cleanup failure.
Preserve existing timeout and stalled user-visible messages for their true causes.

`executeProcess` may publish output files and remove its private directory only
after quiescence is proved. Reject paths where ownership is unknown and retain
directory/commands/log identity. `execute` must not remove its separate command
input while a retained owner may still need it. Cancellation after successful
quiescence but before publication removes only owned temporary files and does
not publish/cache results. Existing caller-owned inputs/destinations are never
deleted. Disposal after explicit quarantine is a later owned recovery action,
not an unchecked background rm.

## 5. Build,embedding and provenance

Create `native/xfoil-supervisor/main.c` and a checked recipe module
`scripts/native-supervisor-manifest.ts`. Source-built helper is MIT under this
repository;retain Zig/musl notices in SBOM. Linux targets are static musl
`x86_64-linux-musl` and `aarch64-linux-musl`,one helper per Linux release target,
without dependence on host glibc or installed libutil.

Use pinned Zig0.16.0 and the existing verified host archives in
`scripts/native-opentui-manifest.ts`;extract a shared build-tool resolver rather
than downloading another compiler or trusting PATH cc. Recipe identity includes
source SHA,ABI,all compiler/link flags,target,Zig version/archive SHA and limits.
Compile command is bounded120s and build services2GiB/no swap/two CPUs.
No helper build/download occurs from TUI events or student startup.

The frozen recipe uses:
`zig cc -target <x86_64-linux-musl|aarch64-linux-musl> -std=c11 -D_GNU_SOURCE
-O2 -Wall -Wextra -Werror -fstack-protector-strong -fno-ident
-ffile-prefix-map=<root>=. -fdebug-prefix-map=<root>=. -static
-Wl,--build-id=none -s native/xfoil-supervisor/main.c -o <private-stage>/helper`.
No date/time macros or absolute source-root strings may enter helper bytes.
ELF checks require the expected machine,no PT_INTERP and no DT_NEEDED entries.
Compiler flag incompatibility is a failed preparation requiring recipe revision,
not a fallback to an unpinned compiler or dynamically linked helper.

`scripts/native-supervisor.ts` prepares a content-addressed recipe directory
under the repository's existing native build cache. Verify source/recipe/output
identities and ELF machine/static linkage,then atomically publish manifest and
adapter. Corrupt/wrong-target artifacts fail/rebuild during explicit preparation,
not silently at runtime. Two clean recipe builds must yield identical bytes.

Application import:
`src/integrations/native-supervisor-asset.ts` exports a lazy descriptor loader.
Source mode reads only the explicitly prepared local artifact manifest and
verifies contained paths/hash/architecture;missing preparation gives an
actionable `bun run native:prepare` error without compiling.

For compiled builds,a narrow Bun plugin replaces that module with a prepared
target adapter importing its helper via `with {type:"file"}`. Descriptor mode
is0700. Non-Linux adapter is explicit unsupported,with no Linux ELF embedded.
Use `createRuntimeAssetStore([descriptor])` for private content-addressed
materialization;do not put platform-dependent binary hashes into the existing
1,811-file all-platform generated catalog.

`scripts/build.ts` prepares and verifies helper embedding for the requested
Linux target,including compiled MCP. `package.json` native:prepare/postinstall
uses an orchestration entrypoint preserving existing OpenTUI preparation and
adding the host helper. `build:mcp` must use the same helper plugin instead of
bypassing the owned build path. Do not remove or weaken the existing Solid/native
plugins or asset drift check.

Extend `scripts/release/build-inputs.ts` with a **separate** nativeExecutables
inventory,not fake OpenTUI libraries. Include helper recipe/source/adapter/ELF
identities,embedded byte range/size/hash and exact required target count.
Version the inventory schema and update SBOM/provenance/verification/parity tests
together. Linux artifacts require exactly the correct helper;non-Linux require
none until their own design is implemented. Missing/foreign/modified helper bytes
must fail release verification. Old evidence remains versioned historical data.
Keep all five target names and existing signing/notarization requirements.

Private materialization rejects symlinks/wrong-owner/unsafe parent paths.
Mode/hash drift on an otherwise owned regular file follows the existing store's
documented atomic repair policy and must be tested as repair,not rejection.
Wrong-target/missing/unverified prepared build inputs still fail at source-mode
selection. Every warm materialization currently rehashes the full helper and
allocates an ELF-sized buffer;include that cost in warm measurements.
Hash-verified pathname launch is not an execution sandbox against an active
same-UID attacker rewriting private cache bytes between verification and exec;
retain that threat boundary rather than claim such protection.

## 6. Test-first implementation batches

### Task1 — ABI parser and owned subprocess fixtures

Create `src/__tests__/integrations/native-supervisor.test.ts` and
`native/xfoil-supervisor/fixture.c`;test without an installed solver.
Create independent finite fixture watchdogs and PID/starttime receipts first.
Write failing tests for missing/malformed/duplicate/truncated/foreign ABI
receipts and "exit0 without settled" before adapter implementation.
Test exact extra-pipe behavior on Bun1.3.14 before depending on it.

Start pure codec controls in
`src/__tests__/integrations/native-supervisor-protocol.test.ts`,with implementation
`src/integrations/native-supervisor-protocol.ts`. The desired API is
`new SupervisorReceiptDecoder(onReceipt)`,synchronous `push(Uint8Array)` and
`finish(): TerminalReceipt`. One fixed frame buffer,not per-byte allocation.
Limits include LF:1024bytes/frame,4096bytes/stream. Accept only canonical ASCII
JSONL with the specified fixed keys/order;reject duplicate keys,blank/CR lines,
unknown fields/states/reasons,unsafe counts and any bytes after a terminal frame.
Validate state order with the explicit no-child and exec-failure terminal
exceptions. Successful exit needs ready/started and an actual root wait status;
no-child settlement has null status,zero reaped/output and a non-exit reason.
Latch the first decoding error;later calls cannot turn poisoned input into a
pass. `finish` rejects incomplete frames or absent terminal receipt.
The codec returns protocol data only,never an owned-settlement token:actual
helper exit and stream EOF remain the runner's separate required evidence.

Run once per decision in finite task-selected batches:
`timeout 180s bun test --timeout 20000 src/__tests__/integrations/native-supervisor.test.ts`.
Keep red log;do not mark absent/incompatible native prerequisites as pass.
Every native fixture batch runs inside a fresh owned user service with
MemoryMax=2GiB,MemorySwapMax=0,CPUQuota=200%,TasksMax=320,
RuntimeMaxSec=185,KillMode=control-group,TimeoutStopSec=5. Service cleanup is a
backstop,not the helper's proof. No user service manager means native fixture
acceptance is unavailable,not green;pure parser tests can run independently.

### Task2 — Bootstrap,exec and normal ownership

Write red controls for pre-abort/noexec,STOP before READY/input/START,exec failure,
root0/7/signal exit,trailing LF,split control frames and successful final bytes.
Implement minimal C event loop/registration/exec receipt path.
Then add red normal-exit-with-worker,setsid/doublefork,nested-subreaper and
TERM-resistant-worker controls before adoption/reaping implementation.
Success requires `/proc/<pid>` absent,not merely Z state or kill(pid,0) failure;
helper's ECHILD receipt and actual helper reaping are separate assertions.

Compile once per red/green decision:
`timeout 120s bun run scripts/native-supervisor.ts --target bun-linux-x64`.
Use literal prepared compiler command from recipe;all compiler descendants have
finite harness containment. No test/build watch or repeat loop.

### Task3 — Abort,timeout,resource and retained-owner controls

Add red active abort/timeout/inactivity,parent-death during bootstrap/run/stop,
fork-on-TERM,adoption-after-root-exit,unrelated-process survival and two
simultaneous-job isolation. Interleave start/abort at deterministic handshakes,
not sleeps chosen to hit a race.

Add red1MiB stdin/32MiB output/protocol limits,full stdout/stderr backpressure,
invalid UTF-8 fragments/final flush,CR boundaries,marker splits and reader errors.
Inject cleanup-primitive failures through a test-only build seam;the production
helper has no runtime bypass flag. Assert retained directory/owner and admission
block after failure. Do not create real uninterruptible D-state tasks.
Every fixture self-expires≤10s;test-level process-family containment and
starttime-checked owned-PID backstop apply even if the helper is wrong.

Required additional controls from design review:

- Failure matrix at pre-fork/running/post-ECHILD for protocol/reader/helper
  errors,parent terminal expiry and unexpected helper death.
- Partial child enumeration,then reap,then resumed scanning:assert stale
  buffered tokens are discarded before pidfd_open;preserve unrelated processes.
- STOP during every prelaunch handshake returns the identical abort reason,
  launches no child,releases its slot,cleans files and leaves admission open.
- Fixed257direct-child overflow fixture under TasksMax320,with independently
  expiring tiny C workers;no variable fork count or launch loop that outlives
  its10s watchdog. Also test the algorithm with a reduced registry test build.
- Fixed1025cumulative exits,continuing reaping after threshold,in task-isolated
  finite service;descriptor exhaustion/procfs failure via test-only seams.
- Delayed intermediate exit/adoption **after** cleanup-failed;new worker is
  signaled and reaped. Do not rely on an old child to generate another event.
- Fill8application slots,quarantine one,refuse new/queued work,stop other
  admitted jobs and retain no more than8job handle sets.
- Abort immediately with T=24h:parent still settles/retains failure within5s
  from abort. Stall fd1,fd2 and fd4 separately,flood output continuously and
  verify control/timer fairness and delivery deadlines.
- Run bootstrap/run/stop parent-death cases on actual Linux arm64 too;cross
  compilation or Linux x64 execution does not accept these.
- Quarantine plus application shutdown:bounded CLI/TUI exit/termios restoration,
  retained owner survives pipe closure/app exit and reaps late descendants.

### Task4 — Wrapper/router/service cancellation

Create `src/__tests__/analysis/xfoil-cancellation.test.ts`;extend existing
engine-selection/direct-command tests with red controls for pre-abort cache hit,
abort during executable lookup/copied inputs,active solver,between retry/point,
ASEQ→per-point recovery and router fallback. Assert the exact abort reason,
one admitted attempt,no later point/fallback/cache write and no file publication.

Modify wrapper,router,service and convenience exports only after those controls
fail. Migrate `executeProcess` cleanup to explicit completion-token handling.
Retain old numeric command/parser/retry policies and previously corrected
admission tests. Review all batch execute call sites,including design/Cp/BL.

Extend `src/cli/index.ts`/`src/cli/abort.ts` with scoped signal ownership for
explicit XFOIL and auto→XFOIL routes,including point/polar/CL/batch/compare
paths. Preserve130/143 exits after cleanup,not immediate process exit while a
helper is cleaning. Extend `src/tui/stores/appStore.ts` request ownership to
XFOIL/direct-wrapper/auto routes,including CL and Re/Mach sweeps;old request
completions cannot clear a newer controller or publish stale data.
Use the OpenTUI Solid/keyboard/testing skill before these edits. Terminal exit
must use renderer destruction after owned cancellation,not process.exit.
Keep existing modal/chooser shortcuts unchanged in this cancellation batch;
the separately reproduced chooser Ctrl-C defect still needs its own regression.
Test actual MCP cancellation notification through both eager/lazy registration,
not only an in-process wrapper call.
Through the actual CLI terminal adapter,contrast ordinary abort with abort plus
injected cleanup failure. The latter must preserve/report workspace/helper
identity and cause before shutdown;it must not become a plain Interrupted line.

### Task5 — Packaging/provenance

Add test-first native executable recipe/ELF/hash/target/preparation and compiled
embedding controls beside `src/__tests__/integration/native-opentui-packaging.test.ts`
and release inventory tests. Update scripts/build/runtime loader/provenance
schema atomically. Test source missing-preparation refusal separately from
compiled no-source/no-compiler execution. Cross-built arm64 bytes are not native
arm64 acceptance. Keep non-Linux routes/tests and required target matrix intact.
New release receipts require the new nativeExecutables-aware inventory schema;
historical schema2receipts stay readable only as historical evidence,never
substitute for a newly built Linux artifact's required helper inventory.

### Task6 — Review,affected/full gates and receipt

Independent review must inspect C/TS ABI,bootstrap/parent-death ownership,
quarantine behavior,resources,caller catches and asset/provenance changes.
Fix findings with retained red controls before actual acceptance.

Run finite affected analysis/core/MCP/native/release/docs checks,typecheck,lint,
asset/support checks and exact-file full source gate under the table below.
Recompute the exact test-file union after adding new tests;do not hardcode the
old316-file count as coverage of added files.
Build a separate new Linux development executable;do not
overwrite/install/activate older binaries. Prove compiled fake-process ownership,
actual PTY streaming/headless behavior,CLI/MCP cancellation and terminal
restoration. An installed real XFOIL point is a later explicit finite smoke,
not necessary for fixture ownership or CFD qualification.

Retain source hashes,recipe/toolchain/ELF identities,red/green/JUnit,commands,
PID/starttime/reaping/cwd observations,cleanup/services and before/after file
identities. Audit the prompt-to-evidence checklist and seal checksums.
SEC010/011 close only their proved scopes;whole-file security,remaining engines,
other-platform native/signing,scientific and five-student gates remain open.

### Frozen verification envelopes

All commands use the pinned Bun binary,private HOME/TMPDIR/AEROTUI_HOME and no
production data. No watch/repeat loop;each red/green decision is one invocation.
Fixture services use the limits above;full-source services may use4GiB as the
retained source harness does,not as a new application/scientific memory limit.

| Gate | Explicit bound |
|---|---|
|Helper/fixture compile|`timeout 120s` per command;service125s/2GiB/no swap/2CPUs|
|Native fixture batch|`timeout 180s bun test --timeout 20000 <selected-tests>`;service185s|
|Affected analysis/core/MCP/native/release|`timeout 300s bun test --timeout 20000 <explicit-files>`|
|Docs|`timeout 90s bun test --timeout 10000 src/__tests__/docs`|
|Typecheck/lint/assets/support|Separate `timeout 120s bun run <script>` each|
|Full source|Eight sequential one-shot shards,each `timeout 300s bun test --timeout 15000 <exact-shard-files>`;service305s each|
|Compiled build including prerequisites|`timeout 600s bun run scripts/build.ts --outfile <new-path> --build-inputs <new-inventory>`|
|Compiled fake-process/CLI/MCP selection|`timeout 180s bun test --timeout 20000 <explicit-compiled-tests>`|
|Compiled PTY restoration|`timeout 30s /usr/bin/python3 scripts/ci/smoke-compiled-tui.py <new-binary>`|
|Finite fake-job measurements|`timeout 180s` per fixed batch;service185s/2GiB/no swap/2CPUs|
|Any later installed XFOIL smoke|One explicit `timeout 30s` invocation with owned service/cleanup receipt|

### Performance measurement,not acceptance by appearance

Do not rerun the retained failing cancellation probe. Use only a finite normal
fake executable with no descendants and exact1KiB or32MiB stdout/zero stderr,
direct-pipe transport for both old and new runners so PTY echo does not exceed
the32MiB cap. Preserve the old runner's source snapshot before replacement.

Measure cold private asset materialization separately from warm hash-checked
reuse. For each payload/cache case,run two fixed ABBAgroups (four observations
per variant),serially,with each fixture deadline≤10s and no retained output
accumulation across jobs. Record launch→fully drained latency,CPU/job,service
peak RSS,helper size/verified bytes,output bytes and observations' order.
Report minimum,median,spread and within-variant noise;do not infer speedup below
that noise. For allocation bytes,use an actual profiler/instrumented allocator
with coverage stated;heap-size deltas are not allocation counts. If unavailable,
report allocation volume unmeasured and retain the code-evident ELF-buffer/
bounded relay/string costs,not a zero-allocation claim.

## Execution checkpoints

- Design review:6initial blockers corrected;4follow-up blockers corrected;
  final shutdown-persistence blocker corrected. Scoped contract clearance
  follows the one-deadline/pre-START identity/no-shutdown-I/O correction.
- Source/control identities and original draft are retained in
  `.worktrees/release-evidence/xfoil-supervisor-design-20261116-bt84jeo7/`.
- Tasks1–6 remain implementation/acceptance work,not completed by design review.
  No baseline cancellation rerun or installed solver is needed to start Task1.
