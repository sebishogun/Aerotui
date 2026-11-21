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

The first bounded test-only slice is in
`src/__tests__/analysis/xfoil-cancellation.test.ts`. It uses real wrapper
and pool code with an in-process transport held by a promise. The wrapper
case expects the original abort reason after cleanup, not a retry. The
pool case cancels a queued request while the only worker is occupied and
requires rejection before that worker is released.

The original point/queue RED used this command (the flag is no longer
needed for those tests):

```sh
AEROTUI_XFOIL_CANCELLATION_CONTRACT=1 timeout 12s bun --config=/dev/null test --timeout 4000 src/__tests__/analysis/xfoil-cancellation.test.ts
```

Bun 1.3.14: one fixture control passed, two contract assertions failed.
The wrapper did not forward the signal and completed a second attempt;
the pool left the aborted request queued, then dispatched and fulfilled
it. Default mode passes the fixture control and skips the two unfinished
contract cases. The exec trace records only Bun itself; no solver,
helper, systemd, or compiler ran. TypeScript and inventory coverage
checks passed. Production wrapper/pool sources were not changed.

Historical evidence: `$HOME/.cache/aerotui-xfoil-cancel-final-red.Qdvdzp/`
and `$HOME/.cache/aerotui-xfoil-cancel-final-control.nJobja/`.

#### Point wrapper and pool signal wiring

`XfoilWrapper.analyze`, `analyzeWithRetry` and `XfoilProcessPool.analyze`
now accept final request options. A pre-aborted request does not start
work. The point wrapper forwards the signal and checks it around
workspace preparation, executable selection and result handling. Aborted
requests do not retry; the exact abort reason survives a clean transport
settlement, and a distinct transport failure is not masked. Pending pool
jobs are removed on abort and their listeners are removed on cancel,
dispatch or shutdown. Running requests keep their workers until the
wrapper settles.

The six fake-worker tests are enabled by default. The expanded red had
one pass and five failures; the successor passed all six. Affected checks
passed 91 tests, plus five scripted numerical-retry tests. TypeScript
no-emit passed. Each traced test invocation executed only Bun.

Evidence: `$HOME/.cache/aerotui-xfoil-cancel-request-red.6xuHWd/`,
`$HOME/.cache/aerotui-xfoil-cancel-green.miBNXj/`,
`$HOME/.cache/aerotui-xfoil-cancel-affected.wB6mcv/` and
`$HOME/.cache/aerotui-xfoil-cancel-retry.qgVjdd/`.
The green directory includes the exact `cancellation.diff` against the
expanded red snapshot. Scoped source review found no concrete issue; it
did not independently execute the fixtures.
This slice does not send STOP to a real child or change the legacy timeout
behavior. Active legacy transport remains running until its existing
settlement path; the fake worker does not prove native cleanup or
quiescence. The supervisor work, pool sweeps, batch convenience APIs,
router/service fallbacks and endpoint propagation remain separate. Neither
SEC-2026-010 nor SEC-2026-011 is closed.

#### Active ASEQ cancellation RED

The wrapper test holds a two-point sweep in the fake transport, aborts
with a timeout-shaped caller reason, then releases the transport. It
requires the workspace and request to remain live until release, the
workspace to be gone on settlement, and rejection with the identical
reason without starting per-point work or reporting recovery progress.

Historical RED command:

```sh
AEROTUI_XFOIL_POLAR_CANCELLATION_CONTRACT=1 timeout 12s bun --config=/dev/null test --timeout 4000 src/__tests__/analysis/xfoil-cancellation.test.ts
```

Observed: **6 passed, 1 expected failure**. The sweep did not forward the
signal. Its timeout-message handler started two point runs, reported two
progress updates and returned a polar instead of rejecting. The exec
trace contains only Bun. The new case is opt-in until polar cancellation
is wired; production sources are unchanged.
Evidence: `$HOME/.cache/aerotui-xfoil-polar-red.ESZdOK/`.

#### Alpha-sweep signal wiring

The final request options reach ASEQ and both per-point paths (explicit
alphas and timeout recovery). The wrapper ignores chunks after abort and
waits for settlement before rejecting without publishing a polar. An
aborted request never enters numerical recovery; a distinct transport
failure is not masked. Unaborted timeouts retain their existing recovery.

The expanded RED had six passes and four failures. The four polar cases
now run by default: active ASEQ cancellation, late progress and success,
and abort between points in each per-point mode. All **95 affected
tests** and TypeScript no-emit passed. The test trace records only Bun.
No live process stop or descendant cleanup was exercised.

Evidence: `$HOME/.cache/aerotui-xfoil-alpha-expanded-red.AXOdQh/`,
`$HOME/.cache/aerotui-xfoil-alpha-green.EPBI6h/`, and
`$HOME/.cache/aerotui-xfoil-alpha-types.MCoAzB/`.

#### CL-sweep signal wiring

`XfoilWrapper.generateCLPolar` now takes final request options and forwards
the signal through CSEQ transport. Pre-abort prevents admission. Active
abort waits for transport settlement and workspace removal, then discards
late output and rejects with the identical reason. A distinct transport
error still propagates. CSEQ commands, timeout, and parsing are unchanged.

All three bounded CSEQ regressions failed before wiring. They pass by
default in the **98-test** affected cohort; TypeScript no-emit also passed.
The test trace records only Bun. This cohort covers the direct wrapper,
not the convenience helper, endpoints, or live descendant cleanup.

Evidence: `$HOME/.cache/aerotui-xfoil-cl-red.cHpdKy/`,
`$HOME/.cache/aerotui-xfoil-cl-green.zgAbIM/`, and
`$HOME/.cache/aerotui-xfoil-cl-types.aGrYoP/`.

#### CL-sweep convenience helper

`generateCLPolarWithXfoil` forwards the final `XfoilRequestOptions` to the
shared wrapper without changing existing callers. The bounded regression
held the actual helper's CSEQ transport through abort. Before wiring, the
helper dropped the signal and returned a polar. With forwarding, one
transport attempt ran, the workspace remained present until release, and
the helper rejected with the identical reason after workspace removal.

**99 affected tests passed** and TypeScript no-emit exited 0. The test
trace records only Bun. Endpoint propagation and live cleanup remain open.
Evidence: `$HOME/.cache/aerotui-xfoil-cl-helper-red.wnu3AU/`,
`$HOME/.cache/aerotui-xfoil-cl-helper-green.e9pvLW/`, and
`$HOME/.cache/aerotui-xfoil-cl-helper-types.E0ebdx/`.

#### CLI CL-sweep terminal cancellation

The `clpolar` route now scopes SIGINT/SIGTERM through its helper call. It
does not race the transport. Only a rejection with the terminal signal's
exact reason reports a clean interruption. A distinct transport error
keeps its diagnostic and the terminal exit status. The listeners are
removed after the solver wait, before ordinary result publication.

Three real CLI invocations used a fake transport with entry and release
barriers. On RED, neither signal reached the transport; two invocations
published results and exited 0, and the failure case exited 1. With
forwarding, the transport observed each signal while the workspace still
existed. Reports followed settlement and workspace removal; no result
was written. SIGINT exited 130 and both SIGTERM cases exited 143. The
injected failure retained its message and workspace path.

**102 affected tests passed**, plus 10 CLI signal controls and the
inventory check. TypeScript no-emit exited 0. The traced test cohort
executed only Bun (runner and three CLI children). This does not qualify
real XFOIL stop, descendant cleanup, or any other endpoint.

Evidence: `$HOME/.cache/aerotui-clpolar-cli-red.rV6mr4/`,
`$HOME/.cache/aerotui-clpolar-cli-green.VfG2Z9/`,
`$HOME/.cache/aerotui-clpolar-cli-types.TAe1pa/`, and
`$HOME/.cache/aerotui-clpolar-cli-controls.ZYJYOv/`.

#### MCP CL-sweep request cancellation

`generate_cl_polar` forwards the SDK request signal through
`generateCLPolarWithXfoil` and checks it before formatting a polar. Both
eager registration and lazy `execute_tool` reach the same handler.

The stdio regression sends an actual `notifications/cancelled` frame for
the held CSEQ request. Pings fence notification dispatch and confirm the
server remains responsive after settlement. Before wiring, both modes
suppressed the wire reply but the wrapper still fulfilled with a polar.
With forwarding, the fake transport observed the notification reason,
the wrapper rejected with that same reason after workspace removal, and
neither mode emitted a reply for the canceled request.

**101 affected tests passed**, plus four registration/router controls
and the inventory check. TypeScript no-emit exited 0. The traced cohort
executed only Bun (runner and two MCP children). This does not qualify
live solver stop, descendant cleanup, or other MCP tools.

Evidence: `$HOME/.cache/aerotui-mcp-clpolar-red.dUoY4h/`,
`$HOME/.cache/aerotui-mcp-clpolar-green.h9503X/`,
`$HOME/.cache/aerotui-mcp-clpolar-types.hssy20/`, and
`$HOME/.cache/aerotui-mcp-clpolar-controls.ASR4CX/`.

#### TUI CL-sweep cancellation and replacement

Ctrl+C now cancels the direct XFOIL CL sweep. The old transport keeps
the analysis slot while it settles, and a single newer CL request can
wait for that slot. The old sweep cannot publish a late polar or clear
the replacement's loading state or cancellation ownership. Ctrl+C or a
settings change drops a queued request without waiting for the old
transport. A distinct transport failure is reported instead of starting
the replacement.

The fake-transport RED exposed missing signal forwarding, a late polar,
and a rejected replacement. An intermediate RED also showed that
canceling a queued request left its waiter attached to the held
transport. The final cohort passed **187 tests**, including all four CL
cancellation cases. Eight HelpOverlay render checks, three fake CFD TUI
controls, the inventory check, and TypeScript no-emit passed. The traced
cohort executed only Bun. No live solver stop, descendant cleanup, or
application shutdown was exercised.

Evidence: `$HOME/.cache/aerotui-tui-cl-expanded-red.ZVO96M/`,
`$HOME/.cache/aerotui-tui-cl-waiter-red.iCg917/`,
`$HOME/.cache/aerotui-tui-cl-final.6FZi01/`,
`$HOME/.cache/aerotui-tui-cl-help.9srbPh/`,
`$HOME/.cache/aerotui-tui-cl-controls.AjXQwm/cfd.log`,
`$HOME/.cache/aerotui-tui-cl-inventory.0whOgn/`, and
`$HOME/.cache/aerotui-tui-cl-final-types.VAKmW4/`.

#### TUI XFOIL alpha-sweep cancellation

The direct alpha sweep now shares the CL sweep's Ctrl+C ownership and
passes the request signal to the wrapper. The CL-to-CL replacement
policy is unchanged. During alpha cancellation the busy state stays set
until transport settlement; late progress and polars are discarded. A
timeout arriving during cancellation is reported without per-point
recovery. An unaborted timeout still recovers both requested points.

Before wiring, fake late success published a polar, while the canceled
timeout dispatched two fallback point runs and published their polar.
After wiring, both canceled cases stopped at one transport attempt and
published neither a late progress update nor a polar. **190 affected
tests passed**, including all three alpha cases and the CL regressions.
Eight HelpOverlay checks, three fake CFD TUI checks, the inventory check,
and TypeScript no-emit also passed. The traced cohort executed only Bun;
live solver stop and descendant cleanup were not exercised.

Evidence: `$HOME/.cache/aerotui-tui-alpha-red.jqbyQC/`,
`$HOME/.cache/aerotui-tui-alpha-green.lSWdt6/`,
`$HOME/.cache/aerotui-tui-alpha-types.Ni16TU/`,
`$HOME/.cache/aerotui-tui-alpha-help.tOOhn0/`, and
`$HOME/.cache/aerotui-tui-alpha-controls.Cn4HdJ/`.

#### MCP explicit XFOIL alpha-polar cancellation

The router now passes the request signal to each XFOIL point and lets
rejection escape after cancellation, instead of retrying, starting an
engine fallback, or returning a partial polar. The MCP handler checks
cancellation before formatting explicit XFOIL results. The tool schema
and unaborted engine-selection policy are unchanged.

Both eager and lazy stdio cases send `notifications/cancelled` while
the first point is held. Before wiring, both admitted `ALFA 6` after
canceling `ALFA 5`, even though the wire layer suppressed the reply.
After wiring, the first wrapper rejects with the notification reason
after workspace removal, there is only one transport attempt, and the
server sends no polar reply. Router tests with engine fallback enabled
also verify no retry or fallback, and preserve a distinct transport
failure instead of replacing it with the abort reason.

**137 affected tests passed**, plus 13 MCP controls and the inventory
check. TypeScript no-emit passed. The traced cohort ran only Bun; live
solver stop and descendant cleanup remain unqualified.

Evidence: `$HOME/.cache/aerotui-mcp-xfoil-polar-red.QFYeJ6/`,
`$HOME/.cache/aerotui-mcp-xfoil-polar-final.pq5QsS/`,
`$HOME/.cache/aerotui-mcp-xfoil-polar-final-types.kH8J8F/`, and
`$HOME/.cache/aerotui-mcp-xfoil-polar-controls.j60ywA/`.

#### CLI explicit XFOIL alpha-polar cancellation

`polar --engine xfoil` registers a scoped terminal abort and passes the
signal through the router. It removes the handlers after settlement and
reports a clean interruption only for the original abort reason. A
distinct transport failure keeps its diagnostic. Both cases exit before
rendering or export; CFD behavior is unchanged.

The regression runs the actual CLI with `--fallback` and a held fake
first point. Before wiring, both signals allowed a later point and a
`.plr` write; the failure case also retried and invoked engine fallback.
After wiring, SIGINT and SIGTERM each produced one transport attempt,
no fallback or output, and exit 130/143 after workspace removal. The
injected failure kept its diagnostic instead of printing `Interrupted`.

**149 affected tests passed**, including all six alpha/CL SIGINT/SIGTERM
cases. Eight CLI polar controls, the inventory check, and TypeScript
no-emit passed. The traced cohort launched only Bun; this does not
qualify live XFOIL stop or descendant cleanup.

Evidence: `$HOME/.cache/aerotui-cli-xfoil-alpha-red.6765mM/`,
`$HOME/.cache/aerotui-cli-xfoil-alpha-green.P48PZZ/`,
`$HOME/.cache/aerotui-cli-xfoil-alpha-types.qDIEhu/`, and
`$HOME/.cache/aerotui-cli-xfoil-alpha-controls.CEx4d8/`.

#### CLI explicit XFOIL point cancellation

`analyze --engine xfoil` now uses the same terminal-abort adapter as
`polar --engine xfoil`. It passes the signal through the router, waits
for settlement, and removes terminal listeners before reporting and
exiting. A distinct transport failure keeps its diagnostic. CFD and
non-XFOIL dispatch are unchanged.

Three bounded CLI cases held the first `ALFA 5` with `--fallback`
enabled. Before wiring, SIGINT allowed JSON on stdout, SIGTERM allowed
a result file, and an injected failure led to retries and fallback.
After wiring, each case recorded one attempt, followed by settlement
and reporting after workspace removal. Exit codes were 130/143, with
no retry, fallback, stdout result, or result file.

**152 affected tests passed**, including all nine XFOIL CLI signal
cases. The inventory check and TypeScript no-emit passed. The traced
cohort launched only Bun; it does not qualify live descendant cleanup.

Evidence: `$HOME/.cache/aerotui-cli-xfoil-analyze-red.n2QQp2/`,
`$HOME/.cache/aerotui-cli-xfoil-analyze-green.WDTvyr/`,
`$HOME/.cache/aerotui-cli-xfoil-analyze-types.cfDFZb/`, and
`$HOME/.cache/aerotui-cli-xfoil-analyze-inventory.OstLkN/`.

#### MCP explicit XFOIL point cancellation

No production change was needed: `analyze_airfoil` already supplies the
MCP signal to the router. The stdio regression now exercises this path
with `fallback: true` in eager and lazy modes. It sends
`notifications/cancelled` while `ALFA 5` is held, then releases an
unconverged fake result. The wrapper rejects with the notification
reason after workspace removal. Each request records one XFOIL
attempt, no fallback, and no reply for the canceled request.

Uncanceled controls with the same fake result retry and return an
analytical fallback result in both modes. **141 affected tests passed**,
including both new cancellation cases and both controls. TypeScript
no-emit passed. The exec trace shows only Bun (runner and eight MCP
children), not a native solver, helper, or Python bridge.

Evidence: `$HOME/.cache/aerotui-mcp-xfoil-point.oToHFe/` and
`$HOME/.cache/aerotui-mcp-xfoil-point-types.MvLfY3/`.

#### TUI explicit XFOIL point cancellation

The direct point in `runQuickAnalysis` keeps a request-local abort
controller registered until settlement. Ctrl+C aborts the point instead
of requesting exit; repeat presses are consumed while the transport is
held. The analysis remains busy and a second point cannot dispatch.
Clean cancellation is reported only after settlement; a distinct
transport failure keeps its own diagnostic. Sweep, auto, and CFD
routing are unchanged.

The bounded `ALFA 5` regression failed both cancellation cases before
wiring: the global key requested exit, the transport saw no signal,
and the successful fake return published a late result. Both cases now
settle after one attempt with the workspace removed, no service fallback,
and no result. An uncanceled control still publishes normally.

**195 affected tests passed**, along with 22 HelpOverlay/CFD controls,
the security inventory check, and TypeScript no-emit. The affected
cohort executed only Bun. Live solver stop and descendant cleanup are
not qualified by these tests.

Evidence: `$HOME/.cache/aerotui-tui-xfoil-point-red.F9LsQg/`,
`$HOME/.cache/aerotui-tui-xfoil-point-final.0B5Xfp/`,
`$HOME/.cache/aerotui-tui-xfoil-point-final-types.yf2CSa/`, and
`$HOME/.cache/aerotui-tui-xfoil-point-controls.NxnPKD/`.

#### CLI explicit XFOIL Reynolds and Mach sweep cancellation

`resweep` and `machsweep` now use the existing XFOIL CLI terminal adapter
for explicit XFOIL. Each service sweep already passed the signal to
its sequential point calls, so no service, router, or CFD changes were
needed.

Before wiring, all six new cases failed: the active point saw no abort,
the sweep continued, and the CLI published stdout JSON or a result file.
After wiring, SIGINT and SIGTERM stopped both sweeps at the held first
point. The workspace was removed before the diagnostic and exit 130/143.
There was no retry, fallback, second point, or output; injected transport
failures kept their own diagnostic.

The isolated CLI run passed **15 tests**, executed only Bun (runner and
15 CLI children), and left its `TMPDIR` empty. The wider cohort passed
**184 tests**, including fake CFD controls, but left a CFD fixture vault
under its separate `TMPDIR`; no XFOIL or CLI fixture directories remained.
TypeScript and the security inventory check passed. No live solver ran.

Evidence: `$HOME/.cache/aerotui-cli-xfoil-parametric-red.Tee040/`,
`$HOME/.cache/aerotui-cli-xfoil-parametric-final.mb3m8S/`,
`$HOME/.cache/aerotui-cli-xfoil-parametric-green.pXwSt4/`,
`$HOME/.cache/aerotui-cli-xfoil-parametric-types.axA13J/`, and
`$HOME/.cache/aerotui-cli-xfoil-parametric-inventory.M1UITB/`.

#### TUI explicit XFOIL Reynolds and Mach sweep cancellation

Both parametric modes now use the existing XFOIL sweep owner. The
service receives its signal and passes it to each routed point. Ctrl+C
keeps the analysis slot busy until transport settlement; the existing
CL-to-CL replacement remains the only queued handoff.

Before wiring, Ctrl+C requested exit in all three cancellation cases.
Both late successes reached the second point and published a polar;
the injected transport error also triggered a retry. After wiring,
each canceled case stopped at one attempt, removed the workspace
before clearing busy, and published no point or polar. The distinct
failure kept its diagnostic, and the uncanceled Mach control still
ran both points and published the expected polar.

**199 affected tests**, 26 fake CFD routing controls, the security
inventory check, and TypeScript no-emit passed. The traced affected
cohort executed only Bun; it does not qualify live solver stop or
descendant cleanup.

Evidence: `$HOME/.cache/aerotui-tui-xfoil-parametric-red.m9HRiK/`,
`$HOME/.cache/aerotui-tui-xfoil-parametric-green.jo4mOO/`,
`$HOME/.cache/aerotui-tui-xfoil-parametric-types.Z56KY5/`, and
`$HOME/.cache/aerotui-tui-xfoil-parametric-controls.F1XjkP/`.

#### AnalysisService explicit XFOIL pre-abort with a warm cache

`AnalysisService.analyze` checks the explicit XFOIL request's signal
before a cache lookup. The regression warms the real cache with one
fake transport attempt and proves a matching live request returns
the same cached object. Before the fix the pre-aborted request also
returned that object. It now rejects with the original reason object,
performs zero cache lookups and zero additional transport attempts,
and leaves the entry available to later live requests.

**171 affected tests passed** with TypeScript no-emit. The traced
cohort executed only Bun. This covers pre-abort at cache admission,
not cancellation between result completion and cache insertion.

Evidence: `$HOME/.cache/aerotui-xfoil-cache-abort-red.4LocVp/`,
`$HOME/.cache/aerotui-xfoil-cache-abort-green.V06mcD/`, and
`$HOME/.cache/aerotui-xfoil-cache-abort-types.bZNo9v/`.

#### AnalysisService explicit XFOIL abort before cache insertion

The regression observes the real router promise fulfilled with a
converged fake XFOIL result and aborts before the service resumes.
Before the fix, the service returned the result and wrote it to the
cache. It now checks the signal again before storing or returning
the result. The canceled request rejects with the original reason
and performs no cache write. A fresh identical request dispatches
again, stores its own result, and serves the next cache hit.

**172 affected tests passed**, and TypeScript no-emit exited 0. The
traced cohort executed only Bun. This checks the explicit XFOIL point
cache, not application-wide storage or native cleanup.

Evidence: `$HOME/.cache/aerotui-xfoil-cache-write-red.K88h3v/`,
`$HOME/.cache/aerotui-xfoil-cache-write-final.2bvcmS/`, and
`$HOME/.cache/aerotui-xfoil-cache-write-final-types.3ylAjJ/`.

#### AnalysisService cache cancellation with auto routed to XFOIL

The service uses the resolved automatic target for the existing
XFOIL signal guards before cache lookup and before storing or
returning a routed result. Cache identity and routing for other
engines are unchanged.

Both new auto-to-XFOIL cases failed before wiring: pre-abort returned
the warm entry, and an abort after router fulfillment stored and
returned the result. Both now reject with the original reason.
The first performs zero cache lookups and leaves the warm entry
available; the second performs zero cache writes and a fresh request
recomputes and caches normally. The explicit XFOIL controls still pass.

**174 affected tests passed**, and TypeScript no-emit exited 0.
Only Bun executed in the traced cohort; no live solver ran.

Evidence: `$HOME/.cache/aerotui-auto-xfoil-cache-red.Tu3UgH/`,
`$HOME/.cache/aerotui-auto-xfoil-cache-green.d3P98o/`, and
`$HOME/.cache/aerotui-auto-xfoil-cache-types.M8DwjZ/`.

#### TUI viscous Auto-to-XFOIL quick analysis cancellation

Viscous quick analysis with Auto targeting XFOIL now registers the
existing XFOIL point controller and passes its signal through
`AnalysisService`. It still uses the routed solver, while explicit
XFOIL still uses the direct wrapper. Inviscid Auto and CFD routing are
unchanged.

The two new canceled cases reproduced the quit path and late result;
an injected transport error also triggered a retry before the fix.
After wiring, Ctrl+C kept the TUI open and busy through settlement.
Each case attempted transport once, removed its workspace, and
published no result. The distinct error kept its diagnostic, and
the uncanceled Auto control published an XFOIL result normally.

**206 affected tests**, 26 fake CFD routing tests, and TypeScript
no-emit passed. The traced cohort executed only Bun and left no
XFOIL workspaces. Live solver cleanup remains unqualified.

Evidence: `$HOME/.cache/aerotui-tui-auto-xfoil-point-red.KVvUVW/`,
`$HOME/.cache/aerotui-tui-auto-xfoil-point-green.Gd1kP6/`,
`$HOME/.cache/aerotui-tui-auto-xfoil-point-types.mnnF8o/`, and
`$HOME/.cache/aerotui-tui-auto-xfoil-point-cfd.GzzCmh/`.

#### TUI Auto-to-XFOIL alpha sweep cancellation

An alpha sweep in Auto with XFOIL as its target now uses the existing
XFOIL sweep owner. It still runs routed `ALFA` points rather than
switching to direct `ASEQ`. Auto Reynolds/Mach, direct CL replacement,
and CFD routing are unchanged.

Two bounded cancellation cases held `ALFA 5` in a two-point sweep.
Before wiring, Ctrl+C requested quit and both cases published a polar.
After wiring, the TUI stayed open and busy until transport settled,
removed the workspace, and published no polar. Neither case retried or
dispatched `ALFA 6`; the injected timeout kept its diagnostic. The
uncanceled control ran `ALFA 5` and `ALFA 6` and published both points.

**209 affected tests**, 26 fake CFD routing controls, and TypeScript
no-emit passed. The traced cohort executed only Bun and left no XFOIL
workspaces. No live solver ran.

Evidence: `$HOME/.cache/aerotui-tui-auto-xfoil-alpha-red.TPAuTO/`,
`$HOME/.cache/aerotui-tui-auto-xfoil-alpha-green.8kxSEO/`,
`$HOME/.cache/aerotui-tui-auto-xfoil-alpha-types.bTcrjA/`, and
`$HOME/.cache/aerotui-tui-auto-xfoil-alpha-cfd.bHshcR/`.

#### TUI Auto-to-XFOIL Reynolds sweep cancellation

Auto Reynolds sweeps targeting XFOIL now use the existing XFOIL sweep
owner and forward its signal through `AnalysisService.generateReSweep`.
The scope does not change Auto Mach sweeps, CFD routing, or the
CL-only queued handoff.

The two cancellation cases held the first fake point at Re = 1 million.
Before wiring, Ctrl+C requested quit and both cases eventually
published both points. After wiring, the TUI stayed open and busy
until transport settled and the workspace was removed. Neither case
retried, dispatched the second point, or published a polar. The
transport error kept its diagnostic, and the uncanceled control
published both Reynolds points.

**212 affected tests**, 26 fake CFD routing controls, and TypeScript
no-emit passed. The traced cohort executed only Bun and left no XFOIL
workspaces. No live solver ran.

Evidence: `$HOME/.cache/aerotui-tui-auto-xfoil-re-red.lt4O4Q/`,
`$HOME/.cache/aerotui-tui-auto-xfoil-re-green.Yf7ITl/`,
`$HOME/.cache/aerotui-tui-auto-xfoil-re-types.lRVOnE/`, and
`$HOME/.cache/aerotui-tui-auto-xfoil-re-cfd.9FPThO/`.

#### TUI Auto-to-XFOIL Mach sweep cancellation

Auto Mach sweeps targeting XFOIL now use the same Ctrl+C owner as
the other XFOIL sweeps. The signal passes through the existing
`AnalysisService.generateMachSweep` call. The CL-only queued handoff
and non-XFOIL routes are unchanged.

Both canceled cases held the first fake transport at Mach 0.
Before wiring, Ctrl+C requested quit and both cases published
the two-point polar. After wiring, the TUI stayed open and busy
through settlement. Each canceled case stopped after one attempt,
removed the workspace, and published no polar. The injected transport
error kept its diagnostic. The uncanceled control ran Mach 0 and 0.1
and published both points.

**215 affected tests**, 26 fake CFD routing controls, and TypeScript
no-emit passed. The traced cohort executed only Bun and left no XFOIL
workspaces. No live solver ran.

Evidence: `$HOME/.cache/aerotui-tui-auto-xfoil-mach-red.O6gCHi/`,
`$HOME/.cache/aerotui-tui-auto-xfoil-mach-green.n1Ou7Y/`,
`$HOME/.cache/aerotui-tui-auto-xfoil-mach-types.bg41J0/`, and
`$HOME/.cache/aerotui-tui-auto-xfoil-mach-cfd.kjSS6m/`.

#### XFOIL ownership failure without caller cancellation

The point and polar paths now distinguish an ownership failure
(`Error` with `kind: "ownership"`) from errors eligible for numerical
recovery. This check precedes retries, timeout recovery, and engine
fallback. It does not rely on the diagnostic text or an aborted signal.

Four bounded cases inject the same timeout-worded ownership failure
through the process transport: a service point, a routed polar, a direct
ASEQ, and an explicit alpha list. Before wiring all four fulfilled; the
service point also fell back and cached a result. After wiring all four
rejected the original error after one attempt, with no fallback, later
point, progress update, result, or cache write.

**190 affected tests** and TypeScript no-emit passed. Only Bun executed.
The fixture replaces the process transport before workspace creation.
This verifies propagation of the ownership failure, not its detection,
directory retention, or retirement by a production native runner.
Other mandatory failure classes remain separate work.

Evidence: `$HOME/.cache/aerotui-xfoil-ownership-red.aYFHAF/`,
`$HOME/.cache/aerotui-xfoil-ownership-green.3NFtE8/`, and
`$HOME/.cache/aerotui-xfoil-ownership-types.9KRVUf/`.

#### XFOIL supervisor protocol failure without caller cancellation

The shared XFOIL failure check also recognizes the existing
`SupervisorProtocolError` by type. Four bounded regressions inject it
through a fake process transport with a timeout-like message and a
live caller signal: service point, routed polar, direct ASEQ, and
explicit alpha list. The supervisor decoder and wire format are unchanged.

All four protocol cases fulfilled before wiring. They now reject
with the exact injected error after one attempt, with no retry,
fallback, later point, progress, result, or cache write. The four
ownership controls remain green.

**194 affected tests** and TypeScript no-emit passed. Only Bun ran
in the traced cohort. This proves propagation at the wrapper/router
boundary, not native receipt handling or retirement.

Evidence: `$HOME/.cache/aerotui-xfoil-protocol-red.gIsnAa/`,
`$HOME/.cache/aerotui-xfoil-protocol-green.LG8XUx/`, and
`$HOME/.cache/aerotui-xfoil-protocol-types.IuugUt/`.

#### XFOIL supervisor stream-capture transport failure

`SupervisorCaptureError` with `kind: "transport"` now uses the same
non-recoverable path as ownership and protocol failures. The bounded
fake transport injects an error with a missing-EOF cause and a
timeout-like diagnostic into the service point, routed polar, direct
ASEQ, and explicit alpha-list paths. The caller signal stays live.

All four cases returned results before the change. They now reject
with the same error object after one attempt. No retry, engine
fallback, later point, progress, result, or cache write follows.
Other capture error kinds and ordinary solver recovery are unchanged.

**198 affected tests** and TypeScript no-emit passed. Only Bun ran.
This verifies propagation, not live stream capture or retirement.

Evidence: `$HOME/.cache/aerotui-xfoil-capture-red.y4liiz/`,
`$HOME/.cache/aerotui-xfoil-capture-green.HIqFEq/`, and
`$HOME/.cache/aerotui-xfoil-capture-types.7J6bpD/`.

#### XFOIL supervisor output-limit failure

The shared failure check now treats `SupervisorCaptureError` with
`kind: "output-limit"` as non-recoverable. Four bounded cases inject
the typed error at the fake transport boundary without allocating an
oversized stream. Its timeout-like message does not trigger recovery.

Before the change, all four cases returned results; the service point
also fell back and wrote to the cache. Each now rejects with the same
error after one attempt, without retry, fallback, later points, progress,
result publication, or a cache write. The caller signal stays live.

**202 affected tests** and TypeScript no-emit passed. Only Bun ran.
This tests error propagation, not enforcement of the live output cap
or retirement of a native process.

Evidence: `$HOME/.cache/aerotui-xfoil-output-limit-red.urMFeQ/`,
`$HOME/.cache/aerotui-xfoil-output-limit-green.GRaIFy/`, and
`$HOME/.cache/aerotui-xfoil-output-limit-types.FM6eff/`.

#### XFOIL supervisor output-consumer failure

`SupervisorCaptureError` with `kind: "consumer"` now propagates unchanged
through the XFOIL wrapper and router. The bounded fake transport injects
a timeout-worded consumer error into a service point, routed polar,
direct ASEQ, and explicit alpha list without canceling the caller.

Before wiring, all four cases fulfilled despite the consumer failure.
They now reject with the same error after one attempt, with no retry,
engine fallback, later points, progress, result, or cache write.

**206 affected tests** and TypeScript no-emit passed. Only Bun ran.
The fixture tests propagation, not live consumer deadlines or native
retirement.

Evidence: `$HOME/.cache/aerotui-xfoil-output-consumer-red.LnUX5O/`,
`$HOME/.cache/aerotui-xfoil-output-consumer-green.SeCT6n/`, and
`$HOME/.cache/aerotui-xfoil-output-consumer-types.3GM9rP/`.

#### XFOIL supervisor outcome without quiescence or drain proof

In-memory streams deliver valid-looking XFOIL text, but synthetic
terminal receipts lack either quiescence or drain proof. The real
capture layer produces `SupervisorCaptureError("outcome", ...)`,
which the bounded fake transport passes to the point and polar paths.

Before wiring, six cases fulfilled despite the missing proof; direct
ASEQ already rejected both. All eight now reject with the original
error after one attempt, with no retry, fallback, later points,
progress, result publication, or cache write. The generic capture
outcome error does not prove a retryable solver exit.

**214 affected tests** and TypeScript no-emit passed. Only Bun ran.
This tests refusal of synthetic receipts and error propagation, not
live quiescence, final drain, or descendant cleanup.

Evidence: `$HOME/.cache/aerotui-xfoil-outcome-red.xOkewV/`,
`$HOME/.cache/aerotui-xfoil-outcome-green.o0oGZH/`, and
`$HOME/.cache/aerotui-xfoil-outcome-types.l8DUo5/`.

#### XFOIL retained supervisor channel-preparation failure

The XFOIL failure check now recognizes the existing
`SupervisorChannelPreparationError` by type. The fake process transport
injects the original error with separate preparation and cleanup causes
and a retained-resource handle. The caller signal stays live.

Three of the four cases returned results before wiring; direct ASEQ
already rejected. All four now reject with the same error object after
one attempt. There is no retry, fallback, later point, progress, result,
cache write, or call to `retire()` on the retained-resource handle.

**218 affected tests** and TypeScript no-emit passed. The trace shows
only Bun and no bind, listen, or connect calls. The fixture did not
exercise live channel preparation, resource retirement, or shutdown.

Evidence: `$HOME/.cache/aerotui-xfoil-channel-prep-red.bzFphY/`,
`$HOME/.cache/aerotui-xfoil-channel-prep-green.md3HsU/`, and
`$HOME/.cache/aerotui-xfoil-channel-prep-types.mYyN2P/`.

#### CLI XFOIL retained channel-preparation failure

Four bounded child-process cases hold the first `ALFA` for
`analyze --engine xfoil` and `polar --engine xfoil` with fallback enabled.
After release, the fake transport throws `SupervisorChannelPreparationError`
with setup and cleanup causes and a fake retained directory. Two cases
send no signal and exit 1; the other two send SIGINT/SIGTERM and exit
130/143 without replacing the diagnostic with `Interrupted`.

In each case, reporting followed fake transport settlement and removal
of the wrapper's run directory. The diagnostic kept both causes and
the retained directory path. There was one attempt, no fallback, no
stdout or file result, and no implicit retirement of the fake handle.
The retained fixture directory remained present until test teardown.

No production edit was needed. **19 CLI fixture tests**, 18 CLI
controls, and TypeScript no-emit passed. The traced run launched only
Bun, with no channel bind, listen, or connect. This is not live
retirement or shutdown evidence.

Evidence: `$HOME/.cache/aerotui-cli-channel-prep-final.xZ58IM/`,
`$HOME/.cache/aerotui-cli-channel-prep-controls.EVCJib/`, and
`$HOME/.cache/aerotui-cli-channel-prep-final-types.vfaDJp/`.

#### TUI XFOIL retained channel-preparation failure after Ctrl+C

The explicit and Auto-to-XFOIL quick-analysis regressions hold a fake
`ALFA 5` transport across Ctrl+C and release it with a typed
`SupervisorChannelPreparationError`. While held, the TUI remains busy
without reporting a failure, publishing a point, or admitting a second
point. After settlement, it reports the retained-resource failure rather
than clean cancellation, clears the busy state, and publishes no result.

Neither case calls `retire()` on the fake resource handle or waits for
its pending `retired` promise. No production edit was needed.
**8 point fixture tests**, 136 analysis and TUI controls, and TypeScript
no-emit passed. The traced point cohort executed only Bun and made no
bind, listen, or connect calls. Live retention and retirement remain
unqualified.

Evidence: `$HOME/.cache/aerotui-tui-channel-prep.XCoGhn/`,
`$HOME/.cache/aerotui-tui-channel-prep-controls.o7jYt7/`, and
`$HOME/.cache/aerotui-tui-channel-prep-types.DQW9Ut/`.

#### MCP XFOIL retained channel-preparation failure

Bounded stdio regressions call `analyze_airfoil` with explicit XFOIL and
`fallback: true` in eager mode and through lazy `execute_tool`. The
first fake `ALFA 5` is held behind IPC. A ping succeeds while the
tool has no reply; after release the transport throws the retained
`SupervisorChannelPreparationError` without caller cancellation.

Both wrappers reject with the original error after their run directory
is removed. Each request produces exactly one `isError: true` tool
reply and records one XFOIL attempt, with no retry, fallback, successful
result, or retirement call. The server still answers ping and exits
normally on EOF. No production edit was needed.

**10 MCP fixture tests**, 75 MCP and analysis controls, and TypeScript
no-emit passed. The traced fixture executed only Bun and made no bind,
listen, or connect calls. It does not qualify live retirement.

Evidence: `$HOME/.cache/aerotui-mcp-channel-prep.TMmix3/`,
`$HOME/.cache/aerotui-mcp-channel-prep-controls.rIMoad/`, and
`$HOME/.cache/aerotui-mcp-channel-prep-types.pGPBp3/`.

#### MCP XFOIL alpha polar with a retained channel-preparation failure

Eager `generate_polar` and lazy `execute_tool` request explicit XFOIL
at alphas 5 and 6. The fake transport holds `ALFA 5` while the server
answers ping without replying to the tool call. After release, the
wrapper rejects with the original retained error and its run directory
is removed. Each call sends exactly one `isError: true` reply with no
partial polar; the trace records only `ALFA 5`, with no retry, fallback,
`ALFA 6`, or retirement call.

No production edit was needed. **12 MCP fixture tests**, 75 controls,
and TypeScript no-emit passed. The traced fixture executed only Bun
and made no bind, listen, or connect calls; live retirement remains
unverified.

Evidence: `$HOME/.cache/aerotui-mcp-polar-channel-prep.mfJHxd/`,
`$HOME/.cache/aerotui-mcp-polar-channel-prep-controls.2nBUvx/`, and
`$HOME/.cache/aerotui-mcp-polar-channel-prep-types.Uowf0W/`.

#### MCP XFOIL CL polar with a retained channel-preparation failure

Eager `generate_cl_polar` and lazy `execute_tool` hold the first fake
`CSEQ 0.2 0.4 0.2` behind IPC. The server answers ping while the
tool reply is pending. On release, the wrapper rejects with the
original retained channel-preparation error after its run directory
is removed. Each call makes one `CSEQ` attempt and sends one
`isError: true` reply with no retry, partial polar, or implicit
retirement.

No production edit was needed. **14 MCP fixture tests**, 66 controls,
and TypeScript no-emit passed. Only Bun executed in the traced
fixture; there were no bind, listen, or connect calls. This is not
live supervisor retirement evidence.

Evidence: `$HOME/.cache/aerotui-mcp-clpolar-channel-prep.YOdjpD/`,
`$HOME/.cache/aerotui-mcp-clpolar-channel-prep-controls.Ny52qK/`, and
`$HOME/.cache/aerotui-mcp-clpolar-channel-prep-types.lLebJt/`.

#### MCP XFOIL batch with a retained channel-preparation failure

Eager `batch_analyze` and lazy `execute_tool` request two angles at
two Reynolds numbers. The fixture holds the first `ALFA 5` at
`VISC 1000000`, then injects the retained channel-preparation error.
The server answers ping without replying to the held call. After
settlement, it sends exactly one `isError: true` reply for the batch.
Neither path retries, falls back, dispatches another point or Reynolds
row, publishes partial results, or attempts implicit retirement.

No production edit was needed. **16 MCP fixture tests**, 75 controls,
and TypeScript no-emit passed. The traced fixture executed only Bun
with no bind, listen, or connect calls. Live retirement remains
unverified.

Evidence: `$HOME/.cache/aerotui-mcp-batch-channel-prep.Lvs3ne/`,
`$HOME/.cache/aerotui-mcp-batch-channel-prep-controls.FCwpoh/`, and
`$HOME/.cache/aerotui-mcp-batch-channel-prep-types.2cOBw6/`.

#### XFOIL workspace and command-input retention on ownership failure

The regression uses the real command builder and workspace staging
with a fake transport that writes a local Cp file and throws a typed
ownership failure. Before the fix the wrapper removed both the run
directory and the generated command input. It now propagates the same
error and leaves both paths intact, including the byte-for-byte input
copy and the unpublished Cp file. No Cp result or destination file is
produced.

An ordinary transport failure still removes the temporary files.
A caller-supplied abort reason with the same `ownership` tag also
cleans up after a successful fake settlement. The tests remove only
their own fake files during teardown.

**229 affected tests** and TypeScript no-emit passed. The trace
contains only Bun and no network setup calls. This covers the
ownership-error branch at the workspace boundary; it does not
implement native proof, retained-resource retirement, or shutdown
handoff.

Evidence: `$HOME/.cache/aerotui-xfoil-retained-workspace-red.mlhJ2M/`,
`$HOME/.cache/aerotui-xfoil-retained-workspace-final.oZjegN/`, and
`$HOME/.cache/aerotui-xfoil-retained-workspace-final-types.jcLrPl/`.

#### Launch-disabled XFOIL workspace completion gate

An explicitly injected owned transport supplies a capture and two
completion promises to the real wrapper staging path. The wrapper
waits for `SupervisorOutputCapture.consume` before it can publish or
remove staged files. That requires a valid quiescent and drained
receipt, a successful helper exit, and both stream EOFs with matching
byte counts. A failed proof retains the workspace and generated
command input, and reports their identities with the original cause.
There is no fallback to the legacy transport on this path.

The three launch-disabled regressions stage Cp data behind in-memory
streams and seed an existing destination. While exit and stderr EOF
are held, the destination and all staged paths remain unchanged. Valid
proof enables publication and cleanup; receipts lacking quiescence
or drain proof reject without replacing the destination or removing
the staged files. Test teardown removes only fake fixture paths.

**232 affected tests** and TypeScript no-emit passed; only Bun ran.
No native launcher is configured and the legacy default is unchanged.
The owned path accepts only successful capture at this stage; it does
not yet classify proved nonzero or stopped outcomes for safe cleanup,
or exercise live shutdown and retirement.

Evidence: `$HOME/.cache/aerotui-xfoil-workspace-proof-red.s9BFFQ/`,
`$HOME/.cache/aerotui-xfoil-workspace-proof-green.hWI1GP/`, and
`$HOME/.cache/aerotui-xfoil-workspace-proof-types.e0QYym/`.

#### Launch-disabled cleanup after a proved nonzero XFOIL exit

The owned capture path now separates a proved nonzero solver exit
from an unproved ownership outcome. Helper exit 0, a quiescent and
drained `exit` receipt, both actual stream EOFs, and matching byte
counts allow the wrapper to discard the capture and remove staged
files. The wrapper reports the solver exit code without publishing
stdout or replacing the existing Cp destination.

The in-memory cases exercise solver exit 7 with complete proof, a
byte-count mismatch, and helper exit 70. Only the fully proved case
cleans up. The mismatch and failed helper keep the workspace and
command input. All three preserve the destination. Ordinary capture
consumers still reject nonzero outcomes; STOP, timeout, and live
retirement are not qualified here.

**235 affected tests**, six capture controls, and TypeScript no-emit
passed. The traced cohort ran only Bun.

Evidence: `$HOME/.cache/aerotui-xfoil-proved-exit-red.ykOZHX/`,
`$HOME/.cache/aerotui-xfoil-proved-exit-green.33mbyW/`,
`$HOME/.cache/aerotui-xfoil-proved-exit-controls.ExDsG7/`, and
`$HOME/.cache/aerotui-xfoil-proved-exit-types.f0otmw/`.

#### Launch-disabled cleanup after a proved XFOIL STOP

The owned capture path recognizes a STOP receipt only after helper
exit 0, quiescence, both stream EOFs, drain proof, and matching byte
counts. It discards output and lets the wrapper remove staging without
overwriting the destination. The wrapper returns the original abort
reason only if the owner's latched first stop cause is the caller.
An owner-initiated STOP remains a non-retryable error even if the
caller aborts later.

Four in-memory cases check STOP before start, STOP after start, a
byte-count mismatch, and a late caller abort after an owner STOP.
Complete proof cleaned up without publishing; the mismatch retained
the workspace and command input. All four cases left the existing
destination unchanged. No production launcher or STOP sender ran.

**239 affected tests**, six capture controls, and TypeScript no-emit
passed. The trace contains only Bun. Live stop delivery, retirement,
and shutdown remain unverified.

Evidence: `$HOME/.cache/aerotui-xfoil-proved-stop-red.9QtOGu/`,
`$HOME/.cache/aerotui-xfoil-proved-stop-green.1pBpZK/`,
`$HOME/.cache/aerotui-xfoil-proved-stop-controls.7T5szY/`, and
`$HOME/.cache/aerotui-xfoil-proved-stop-types.wE24Jy/`.

#### Launch-disabled cleanup after a proved XFOIL timeout

Helper exit 0, a validated quiescent and drained timeout receipt,
both actual output EOFs, and matching byte counts let the owned
wrapper discard output and remove staging. It does not replace the
existing Cp destination. A caller that initiated the first stop gets
its original abort reason; a late abort cannot relabel a timeout.
Ordinary capture consumers still reject the timeout.

A cleanup-failed timeout or a stream close without EOF preserves the
command input, local copy, and staged Cp output. An ASEQ stderr
byte-count mismatch retains ownership and starts no recovery points.
With matching counts, ASEQ starts its existing per-point recovery only
after the timed-out workspace is removed. Only recovery output appears
in the result. Owned ASEQ uses the typed timeout, not the diagnostic
message; the legacy path is unchanged.

Focused red: 3 passed, 5 failed at the expected boundaries.
**278 affected tests (861 assertions)** and TypeScript no-emit passed.
The trace recorded only Bun; no native launch, build, or live timeout
qualification happened.

Evidence: `$HOME/.cache/aerotui-xfoil-proved-timeout-red.T6UkgI/`,
`$HOME/.cache/aerotui-xfoil-proved-timeout-green.vyKVzz/`, and
`$HOME/.cache/aerotui-xfoil-proved-timeout-types.91Huev/`.

#### Launch-disabled shared XFOIL admission

The batch workspace entry gate is shared by owned and legacy wrappers.
An unproved owned execution registers its retained error, and a typed
admission refusal prevents another batch from reaching either transport.
The gate checks again after asynchronous staging and after legacy
executable discovery.

Explicit retirement requests and proof are separate operations. A
pending request, an acknowledgement without proof, and rejected proof
all leave admission closed and preserve the staging. Concurrent calls
share one pass; an explicit retry can prove retirement. The record
is released only after proved retirement and staging removal, and it
does not release any other retained record. A missing proof source
cannot reopen admission.

The two-wrapper regression ran with an owned peer and a legacy peer.
Both failed before the fix because the peer ran. After the fix, both
refused at all four checkpoints and a fresh peer batch succeeded only
after proof and cleanup. The focused trace showed four workspace
creations total: two initial owners and two post-retirement peer jobs.
**280 affected tests (941 assertions)** and TypeScript no-emit passed.
No native helper ran. The eight-slot budget, waiting queue, STOP of
other active jobs, and live independent retirement proof remain open.

Evidence: `$HOME/.cache/aerotui-xfoil-shared-admission-red.4pkFuN/`,
`$HOME/.cache/aerotui-xfoil-shared-admission-green.QR666F/`,
`$HOME/.cache/aerotui-xfoil-shared-admission-trace.rOzrqB/`, and
`$HOME/.cache/aerotui-xfoil-shared-admission-types.txRuPv/`.

#### Launch-disabled XFOIL ownership slots and queue rejection

Owned wrapper jobs reserve one of eight process-wide slots before
workspace creation. A FIFO admits at most 128 abortable waiters.
Quarantine rejects queued reservations and removes their abort
listeners. Fresh batch calls are refused by the shared latch. The
retained owner keeps its slot until explicit proved retirement; a
normal proved completion releases the slot after workspace cleanup.

The first fixture entered eight independent transports, queued a
ninth, and quarantined one owner. The queued and fresh calls both
rejected with that owner's error as their cause. The trace had nine
workspace creations: eight initial owners and one replacement after
explicit retirement. Neither refused request made a workspace. The
second fixture canceled a waiter with the original abort reason and
admitted its successor only after a proved completion.

Both cases failed before the slot manager was added. **282 affected
tests (962 assertions)** and TypeScript no-emit passed. The focused
trace ran only Bun. STOP delivery to other admitted jobs, the
full-capacity queue boundary, and live retirement remain unqualified.

Evidence: `$HOME/.cache/aerotui-xfoil-owner-slots-red.mpmpMF/`,
`$HOME/.cache/aerotui-xfoil-owner-slots-green.q8jvy8/`,
`$HOME/.cache/aerotui-xfoil-owner-slots-trace.deUWII/`, and
`$HOME/.cache/aerotui-xfoil-owner-slots-types.fU0eXC/`.

#### Launch-disabled XFOIL 128-waiter queue boundary

The new fixture holds all eight owner slots and queues 128 requests.
Request 129 receives the mandatory queue-full error while the owners
are still held. The 128 accepted waiters remain pending, then each
rejects with its exact abort reason when canceled. The workspace
inventory stays unchanged and the trace shows only the eight initial
workspace creations. No additional transport or native helper ran.

An isolated off-by-one mutation (`>=` to `>`) failed at the bounded
wait for request 129's refusal. No production code changed.
**283 affected tests (971 assertions)** and TypeScript no-emit passed.

Evidence: `$HOME/.cache/aerotui-xfoil-waiter-cap-mutant.KRio5T/qualification/`,
`$HOME/.cache/aerotui-xfoil-waiter-cap-green.c8UeLf/`,
`$HOME/.cache/aerotui-xfoil-waiter-cap-trace.kEjJUa/`, and
`$HOME/.cache/aerotui-xfoil-waiter-cap-types.eezgAJ/`.

#### Launch-disabled XFOIL peer STOP on quarantine

Quarantine now latches one STOP request per other unsettled owned
transport. The request is delivered when the injected STOP hook is
available, even if its handle arrives after admission reopens. STOP
delivery or acknowledgement never releases a slot or retires files.
A rejected acknowledgement does not interrupt notification to peers.

The eight-owner fixture observed zero STOP requests to the failed
owner and exactly one to each of its seven peers. It independently
retired the first owner and refilled that slot. A probe remained
queued after a peer's STOP receipt and helper exit; only after actual
stderr EOF, complete settlement proof, and cleanup did the probe
enter transport. The other six peer workspaces stayed intact.

The focused regression failed before the hook was wired. **284
affected tests (986 assertions)** and TypeScript no-emit passed.
The trace showed ten workspace creations, including the refill and
probe, and only Bun execution. Native STOP delivery and live
retirement remain unqualified.

Evidence: `$HOME/.cache/aerotui-xfoil-peer-stop-red.8LzEhH/`,
`$HOME/.cache/aerotui-xfoil-peer-stop-green.Y1FXtC/`,
`$HOME/.cache/aerotui-xfoil-peer-stop-trace.kXh5Or/`, and
`$HOME/.cache/aerotui-xfoil-peer-stop-types.AJkku1/`.

#### Launch-disabled XFOIL shutdown deadline

`shutdownOwnedXfoil()` closes batch admission permanently in this
application instance, requests STOP once, and shares one 5000 ms
deadline across owners. It does not await STOP acknowledgements.
At the deadline, unproved requests detach with retained ownership
errors and the coordinator invokes the injected handoff hooks.
Subsequent completion evidence cannot publish output or implicitly
remove those workspaces or generated inputs.

The fixture held three owned workspaces. The owner with complete
STOP proof cleaned up normally. One other owner had a valid receipt
and helper exit but no output EOF; the other never acknowledged
STOP. Neither handed off early. Both hooks ran on the same controlled
deadline, and both staged Cp files and input copies stayed intact.
Late proof did not change staging or the caller destinations. A
fresh batch after shutdown was refused before workspace creation.

The focused regression failed with the coordinator absent and
passed after wiring. **285 affected tests (1012 assertions)** and
TypeScript no-emit passed. The trace showed only Bun and three
job workspaces. This does not qualify actual elapsed wall time,
native descriptor handoff or retirement, identity persistence,
or CLI/TUI exit and terminal restoration.

Evidence: `$HOME/.cache/aerotui-xfoil-shutdown-red.kNb40h/`,
`$HOME/.cache/aerotui-xfoil-shutdown-green.U7B8OI/`,
`$HOME/.cache/aerotui-xfoil-shutdown-trace.n5k39a/`, and
`$HOME/.cache/aerotui-xfoil-shutdown-types.aBotWB/`.

#### Launch-disabled XFOIL prelaunch persistence during shutdown

The injected prelaunch adapter separates identity persistence from
the synchronous START commit. It observes settlement independently
and rechecks shutdown and stop permission before calling START.
The shutdown coordinator does not await pending identity persistence.

The fixture created three private minimum job records. The normal
control called START only after persistence completed and published
its staged Cp result. After shutdown began, persistence returning
before the deadline did not call START; a proved no-child STOP
allowed ordinary cleanup. The remaining persistence promise was
still pending at the shared 5000 ms deadline when the job detached
and invoked its handoff hook. Late persistence and synthetic
successful capture did not call START, publish Cp output, or remove
the retained record, workspace, or command input. Both shutdown
destinations remained unchanged.

The focused regression failed with the prelaunch adapter absent.
**286 affected tests (1032 assertions)** and TypeScript no-emit
passed. The trace contained only Bun. Actual identity durability,
native START and descriptor handoff, the effect of referenced
filesystem I/O on process exit, and CLI/TUI exit remain unqualified.

Evidence: `$HOME/.cache/aerotui-xfoil-prelaunch-red.dY06rL/`,
`$HOME/.cache/aerotui-xfoil-prelaunch-green.OJTvp6/`,
`$HOME/.cache/aerotui-xfoil-prelaunch-trace.fRnDuF/`, and
`$HOME/.cache/aerotui-xfoil-prelaunch-types.Vw3G7D/`.

#### CLI shutdown with stalled XFOIL prelaunch persistence

The XFOIL CLI terminal adapter starts the owned shutdown coordinator
on the first signal and waits for it before exiting. It still awaits
legacy execution and preserves the distinction between clean abort
and retained ownership. `clpolar` now uses the same adapter.

Two real `analyze --engine xfoil` subprocesses used the injected
owner. SIGTERM exited 143 while identity persistence was still
pending. SIGINT followed by SIGTERM exited 130; identity
persistence returned during shutdown without authorizing START.
Both cases observed one STOP and one handoff after the real
five-second timer, then reported retained ownership. Neither
published output or changed the existing destination, job record,
command input, local copy, or staged file. Neither retried or fell
back. The parent backstop did not cause either exit.

Both regressions failed before the CLI invoked STOP. **2 endpoint
fixtures (38 assertions)**, **321 affected controls**, and TypeScript
no-emit passed. The trace shows only the test runner and two Bun CLI
processes, with `exit_group(130)` and `exit_group(143)`. No native
helper, live filesystem persistence, or TUI shutdown ran.

Evidence: `$HOME/.cache/aerotui-cli-xfoil-shutdown-red.E3V4lm/`,
`$HOME/.cache/aerotui-cli-xfoil-shutdown-green.9bfEyO/`,
`$HOME/.cache/aerotui-cli-xfoil-shutdown-controls.wC0C9J/`, and
`$HOME/.cache/aerotui-cli-xfoil-shutdown-types.ERUIKD/`.

#### TUI shutdown with stalled XFOIL prelaunch persistence

AeroTUI's mounted shutdown coordinator starts the owned-worker
deadline before session flush and awaits handoff before destroying the
renderer. AeroTUI owns SIGINT, SIGTERM, and SIGHUP; OpenTUI retains its
other default signal handlers.

The real TUI restored an XFOIL session in a private Linux PTY. The
injected owner wrote a minimum job record, staged input, then stalled
identity persistence. On SIGTERM it observed STOP and one handoff.
The PTY stayed in raw mode through handoff; on natural exit 143,
all saved termios fields matched the original state, and the renderer
had left the alternate screen and emitted the explicit terminal reset.
The traced interval from SIGTERM delivery to exit was **5.156 s**.
There was no START, retry, or result publication. The job record,
input copies, and staging file remained intact.

Before wiring, the real endpoint timed out waiting for STOP after
SIGTERM had already restored the screen. **1 PTY endpoint fixture
(11 assertions)**, **343 affected controls**, and TypeScript no-emit
passed. Only Bun and the Python PTY probe executed. No native XFOIL
helper, actual filesystem persistence in flight, or live descriptor
handoff was qualified.

Evidence: `$HOME/.cache/aerotui-tui-xfoil-shutdown-red.Tx1ak1/`,
`$HOME/.cache/aerotui-tui-xfoil-shutdown-green.SYTrHk/`,
`$HOME/.cache/aerotui-tui-xfoil-shutdown-controls.Scbinl/`, and
`$HOME/.cache/aerotui-tui-xfoil-shutdown-types.yIZQ4d/`.

#### TUI shutdown with a blocked XFOIL persistence syscall

An injected prelaunch transport can supply `detachPersistence()` to
drop the parent's reference to unfinished I/O. The wrapper calls it
once if settlement or handoff leaves persistence pending. It does not
await I/O or use detachment as ownership proof.

The Linux PTY fixture runs a referenced Bun worker that performs a
blocking `openat` on a private writer-only FIFO. The probe never
supplies a reader. Before wiring the detach hook, STOP and handoff
occurred but the process did not exit by the probe's deadline. With
the hook, the TUI exited naturally with status 143 **5.035 s after
SIGTERM**. The FIFO syscall remained blocked through exit for
**5.036 s**, with no successful return. All saved termios fields were
restored, the alternate screen was left, and the renderer emitted its
terminal reset. There was no START or publication; the job record and
staging remained intact.

**1 blocked-I/O PTY fixture**, **1 pending-promise PTY control**,
**343 affected tests**, and TypeScript no-emit passed. The trace ran
only the Bun test runner, the Python PTY probe, and the Bun TUI.
This qualifies the detachable worker shape, not production storage,
durability, or arbitrary main-thread filesystem I/O. No native
XFOIL helper or live handoff was exercised.

Evidence: `$HOME/.cache/aerotui-tui-xfoil-persistence-io-red.NTF7iQ/`,
`$HOME/.cache/aerotui-tui-xfoil-persistence-io-green.wH9sxM/`,
`$HOME/.cache/aerotui-tui-xfoil-persistence-promise-control.cJ8c63/`,
`$HOME/.cache/aerotui-tui-xfoil-persistence-io-controls.XoY853/`, and
`$HOME/.cache/aerotui-tui-xfoil-persistence-io-types.AAlmVj/`.

#### Launch-disabled durable private XFOIL job records

The Linux recorder writes an immutable `job.json` before the helper
may spawn and a separate `owner.json` with the helper PID before
START. It anchors records to a held caller-owned 0700 workspace,
opens pending files exclusively with mode 0600 and no symlink
following, fsyncs each file, links without replacement, and fsyncs
the workspace directory. The minimum record also syncs the
workspace's parent. The second phase checks the original workspace
inode and does not rewrite `job.json`.

The real wrapper's injected owner did not START while final fsync
was held. Only the full success case called START and returned a
result. Partial-write ENOSPC, file-sync EIO, and workspace-sync EIO
each requested STOP, preserved the original error and staged inputs,
and returned no result. A visible `owner.json` after failed directory
sync did not count as proof. Separate controls refused owner-record
replacement and workspace substitution, and withheld the recorder
after failed parent sync.

**6 record fixtures (73 assertions)**, **343 affected tests**, and
TypeScript no-emit passed. The trace showed real writes, file fsync,
no-replace links, directory fsync, and pre-spawn parent fsync. Faults
were injected at the filesystem adapter boundary. Only Bun ran;
the PID was fixture data. Live helper binding, launch integration,
and power-loss recovery were not exercised.

Evidence: `$HOME/.cache/aerotui-xfoil-job-record-red.l1CsTS/`,
`$HOME/.cache/aerotui-xfoil-job-record-green.dFFk4B/`,
`$HOME/.cache/aerotui-xfoil-job-record-controls.k6kQtE/`, and
`$HOME/.cache/aerotui-xfoil-job-record-types.ZU3OtU/`.

#### Launch-disabled XFOIL preparation adapter

`createPreparedXfoilTransport` has no default launcher. It obtains
durable minimum-record proof and rechecks request and application
admission immediately before calling the injected launcher. The
returned unstarted owner must persist its PID record before the
existing wrapper gate can commit START. The production transport
selection is unchanged.

The four fixtures used the real wrapper and sync calls. Injected
minimum parent-sync EIO preserved the cause, made zero launcher
calls, and released unowned staging without numerical retry. Injected
owner workspace-sync EIO made one launcher call, requested STOP,
preserved staging and the cause, and issued no START. The success
sequence was `minimum-durable → launch → owner-durable → START`.
Shutdown during minimum sync revoked launch even when that sync
subsequently succeeded.

**4 focused fixtures (39 assertions)** and TypeScript no-emit
passed. The trace showed only Bun and no bind/listen/connect calls.
Two broader runs each ended **348 passed, 1 timed out**: first at TUI
point settlement, then at the existing job-record fixture's pre-START
I/O checkpoint. Neither broader run qualifies as a pass. No native
helper, live READY/identity binding, or live retirement ran.

Evidence: `$HOME/.cache/aerotui-xfoil-preparation-red.YFlljN/`,
`$HOME/.cache/aerotui-xfoil-preparation-green.xBNcmu/`,
`$HOME/.cache/aerotui-xfoil-preparation-types.17RBsP/`,
`$HOME/.cache/aerotui-xfoil-preparation-controls.bBgEAo/`, and
`$HOME/.cache/aerotui-xfoil-preparation-controls.kmdenE/`.

#### Isolated traces of the XFOIL preparation control timeouts

The two exact failing cases passed in four isolated runs, one per
case and wrapper version. Each run used fresh `HOME` and `TMPDIR`.
The scratch trees differ only by the preparation change (wrapper
and new adapter); both use identical phase-marked copies of the
fixtures. Their phase orders match.

| Trace interval | Before | After |
|---|---:|---:|
| TUI: fake transport release to `runQuickAnalysis` settlement | 0.937 ms | 1.961 ms |
| Job record: transport entry to observed held owner sync | 52.488 ms | 21.972 ms |
| Job record: final workspace sync acknowledgement to START | 0.566 ms | 5.002 ms |

In both TUI traces the fake transport resumed, workspace removal
returned, then the analysis settled; no `fsync` ran. In both
job-record traces all five syncs succeeded (longest syscall
3.561 ms before, 1.887 ms after), with the last sync before START.
Neither test invokes the new preparation adapter: one replaces
the legacy transport and the other injects the recorder directly.
The original TUI deadline narrowed the stall to after fake
transport release, and the record deadline to before the held
owner sync. The isolated traces did not reproduce either stall,
so neither a failing syscall nor a root cause is identified.
These timings are observations, not a benchmark or a full-cohort
pass. Only Bun ran; no repository code or timeout was changed.

Evidence: `$HOME/.cache/aerotui-xfoil-preparation-isolated.Lt0Pes/`;
`comparison.txt`, `variant-files.txt`, `sources.sha256`, and all four
per-case `trace.log` and `test.log` pairs. The earlier failing
broader runs remain in the ledger.

#### Traced affected cohort for the XFOIL preparation timeouts

One bounded run of the same 349-test cohort used the phase-marked
scratch tree, fresh `HOME` and `TMPDIR`, and unchanged fixture
deadlines. **349 passed, zero failed (1320 assertions)** in 6.79 s.
Neither prior timeout recurred.

The affected TUI point settled **0.415 ms** after the fake transport
release; its workspace was removed at **0.266 ms**. The complete
job-record case reached the held owner sync **326.459 ms** after
transport entry. The minimum record's parent-directory `fsync`
accounted for **285.482 ms** and returned successfully. START
followed the successful final workspace-sync acknowledgement.
The slow parent sync identifies a delay within this run's pre-START
window, not the cause of either prior timeout. The trace executed
only Bun and the existing CLI signal-test shell/sleep processes;
no native XFOIL helper ran.

Evidence: `$HOME/.cache/aerotui-xfoil-preparation-traced-cohort.hPDob8/`
(`checkpoints.txt`, `trace.log`, `test.log`, and `observation.sha256`).
The two earlier broader timeouts remain recorded as failures.

#### Launch-disabled XFOIL READY binding before START

The prepared transport requires a receipt stream bound to the
injected helper handle by object identity. A matching numeric PID is
not sufficient. The same frozen ABI1 decoder observes READY and
finishes the terminal receipt at actual EOF. A validated READY is
required before writing the owner record, and the gate rechecks
permission when committing START. The READY wait is bounded by the
smaller of the execution timeout (when specified) and 5000 ms.

The positive fixture held a partial READY without an owner record or
START, then completed the frame and passed the owner-sync gate.
EOF without READY, a noncanonical READY, and a canonical READY from
a different handle with the same PID each requested STOP once.
All three retained the minimum record and generated input, wrote no
owner record, and neither issued START nor returned a result.

**7 focused fixtures (82 assertions)**, **381 affected tests**, and
TypeScript no-emit passed. Only Bun ran and no socket was opened.
The decoder source is unchanged. This does not qualify live helper
identity, descriptor provenance, native START delivery, or retirement.

Evidence: `$HOME/.cache/aerotui-xfoil-ready-red.FvTbQd/`,
`$HOME/.cache/aerotui-xfoil-ready-green.QEn2ZZ/`,
`$HOME/.cache/aerotui-xfoil-ready-controls.hngIFs/`, and
`$HOME/.cache/aerotui-xfoil-ready-types.EP0asU/`.

#### Receipt close while the owner record is syncing

After a valid READY, the injected fixture held the owner-directory
sync and destroyed the receipt stream without EOF. The wrapper
requested STOP once and returned a typed ownership failure before
the held sync was released. The late successful persistence did not
issue START or remove staging: both records and both copies of the
generated input remained byte-for-byte unchanged until fixture teardown.

With close-without-EOF handling removed in a scratch tree, the regression
failed at the STOP count (expected one, got zero). The affected cohort
passed **382 tests (1410 assertions)**, and TypeScript no-emit passed.
Only Bun ran. No production source changed, and live retirement remains
unqualified.

Evidence: `$HOME/.cache/aerotui-xfoil-ready-close-final.ZOxH6x/`,
`$HOME/.cache/aerotui-xfoil-ready-close-mutant-final.IQbV0S/`, and
`$HOME/.cache/aerotui-xfoil-ready-close-types.lYWOca/`.

#### Shutdown while waiting for XFOIL READY

The injected helper had a durable minimum record and an incomplete READY
frame when shutdown requested STOP. The fixture then completed READY and
waited for the adapter's persistence gate to return before providing terminal
proof. No owner-record write, pending file, or START occurred. The minimum
record and staged input survived until the fixture supplied a valid STOP
receipt, stream EOFs, and helper exit. The request then returned a typed
`stopped` error, staging was removed, and shutdown completed.

The isolated trace linked `job.json` but never opened or linked an owner
record. Removing the adapter's stopped check in a scratch tree produced
a second record write and linked `owner.json`; the regression failed at
the write count. **383 affected tests (1420 assertions)** and TypeScript
no-emit passed. No production source changed and no native helper ran.

Evidence: `$HOME/.cache/aerotui-xfoil-late-ready-green.B8Jare/`,
`$HOME/.cache/aerotui-xfoil-late-ready-mutant.ZxqOs2/`, and
`$HOME/.cache/aerotui-xfoil-late-ready-controls.l86Ao5/`.

#### XFOIL READY delivered after shutdown handoff

The launch-disabled fixture held a partial READY and supplied no
terminal receipt, helper exit, or stream EOF before handoff. It fired
the shutdown coordinator's single 5000 ms timer callback, not the
separate READY timer, then observed one STOP, one handoff, and a typed
ownership failure caused by `XfoilShutdownDeadlineError`.

The remaining READY bytes arrived after shutdown returned. The
detached READY wait rejected, with no owner-record write, pending file,
or START. `job.json`, the staged input, and the original command input
were byte-for-byte unchanged until fixture teardown. The syscall trace
linked only the minimum record. Omitting receipt detachment in a
scratch copy made the READY wait fulfill and the regression fail.

**384 affected tests (1436 assertions)** and TypeScript no-emit passed.
No production code changed and no native helper ran. This fixture
qualifies the deadline callback path, not elapsed-time or live handoff.

Evidence: `$HOME/.cache/aerotui-xfoil-post-handoff-ready-final.2TkA4p/`,
`$HOME/.cache/aerotui-xfoil-post-handoff-ready-red.v9BjJB/`, and
`$HOME/.cache/aerotui-xfoil-post-handoff-ready-types.zS3W1C/`.

#### XFOIL owner-record sync completing after shutdown handoff

After a valid READY, the prepared recorder linked `owner.json` and
the fixture held its final workspace sync. The unmodified five-second
shutdown timer expired with the sync still held and no terminal
proof. The wrapper requested STOP once, handed off once, and returned
a typed ownership failure caused by `XfoilShutdownDeadlineError`.
The fixture then released the real `fsync` and observed the recorder
return successfully. The focused syscall trace measured **5.012 s**
from owner-record link to final directory `fsync`.

Late durability did not attempt or issue START. Both records and both
copies of the generated input stayed byte-for-byte unchanged, even
after an explicit retirement attempt whose request was acknowledged
but whose independent proof was refused. In separate scratch copies,
bypassing the wrapper START guard caused one START attempt, and
skipping the retirement proof caused the retirement attempt to resolve
instead of reject; each change failed the regression.

**385 affected tests (1448 assertions)** and TypeScript no-emit passed.
No production code changed and no native helper ran. This exercises a
real timer and sync with an injected helper; it is not live retirement
qualification.

Evidence: `$HOME/.cache/aerotui-xfoil-owner-sync-handoff-green.31Fp1V/`,
`$HOME/.cache/aerotui-xfoil-owner-sync-handoff-red.nIgvRY/`, and
`$HOME/.cache/aerotui-xfoil-owner-sync-handoff-types.Lmrrl7/`.

#### Proved XFOIL retirement retry after shutdown

The prepared-adapter fixture now retries after the first explicit
retirement proof is refused. The second request is acknowledged while
its independent proof is held. Both records and both input copies
remain byte-for-byte unchanged, and retirement has not settled. After
the fixture releases the proof, retirement removes the workspace and
the original command input. The shutdown latch still rejects a fresh
request before transport entry. STOP and handoff each occurred once;
there was no START attempt.

The focused trace shows the workspace and original input being
removed. Keeping the first rejection cached or reopening shutdown
admission on retirement each failed the regression in a scratch tree.
The focused regression passed **21 assertions**, and TypeScript
no-emit passed. The traced broader run had **384 passes and one
failure** at the previously recorded job-record checkpoint
(`record I/O held before START`). One untraced rerun with unchanged
fixture deadlines passed **385 tests (1457 assertions)**. The first
run remains a failure, and the timeout cause is not established.
No native helper ran; the retirement proof was injected.

Evidence: `$HOME/.cache/aerotui-xfoil-retirement-retry-green.1pfYgy/`,
`$HOME/.cache/aerotui-xfoil-retirement-retry-red.jJkgIX/`,
`$HOME/.cache/aerotui-xfoil-retirement-retry-types.RPQ7OF/`, and
`$HOME/.cache/aerotui-xfoil-retirement-retry-controls.lBpBGP/`.

#### Reproduced job-record timeout during minimum-file sync

One bounded 385-test run used fresh `HOME` and `TMPDIR`. Only the
scratch copy of the `complete` job-record fixture had phase markers;
the product code and 1200 ms checkpoint were unchanged.

The minimum-record write completed, then the worker entered
`fsync(.job.json.pending)`. The checkpoint fired **1203.675 ms**
after it was armed, while that syscall was still in progress. The
syscall succeeded after **1.344474 s**, **162.426 ms** after the
deadline fired. The held owner-directory sync, checkpoint observation,
and START were not reached. This identifies the blocking operation for
this occurrence, not why the syscall was slow or what caused the
earlier untraced failures. The earlier successful traced run was
instead dominated by its parent-directory sync.

The cohort ended **380 passed, 5 failed**. The other four failures
were deadlines in two cancellation and two preparation fixtures; this
trace does not establish a shared cause. Only Bun ran, no network
calls were traced, and no repeat run or deadline change was made.

Evidence: `$HOME/.cache/aerotui-xfoil-record-phase-cohort.T9o3NS/`
(`checkpoints.txt`, `trace.log`, `test.log`, and `variant-files.txt`).

#### Correlation of the other four XFOIL fixture deadlines

The same preserved `trace.log` locates **two more deadlines on
paths where measured `fsync` time alone exceeded the fixture budget**.
The other two expired during staging or cleanup, but their longest
gaps are between traced calls, not in a measured filesystem syscall.

| Fixture and expired wait | What the trace shows | Trace lines |
|---|---|---|
| Receipt close: `minimum parent sync held` (1200 ms) | In `xfoil-run-yBJBYE`, the minimum pending file and workspace `fsync`s took 1127.146 ms and 166.445 ms: 1293.591 ms in series before the parent-sync hold was reachable. Another 763.855 ms elapsed between the pending-name unlink return and workspace sync entry. The parent `fsync` itself took 0.012 ms after teardown released the hold. | 6525–6535, 6562 |
| Retirement retry: `owner directory sync held after READY` (1200 ms) | In `xfoil-run-RefGyo`, the pending owner file's `fsync` took 1512.204 ms. It succeeded before the owner hard link and the directory-sync hold. The wait expired before that hold, not in the held directory sync. | 6749–6759, 6780 |
| No drain: `owned workspace staged` (1000 ms) | The worker notified the runtime after reading the seed input. The first source open for the workspace copy came 1017.842 ms later, with no slow traced syscall in between. The staged-output `write` itself took 0.028 ms. The earlier 730.857 ms seed open-to-close interval was before the staging wait was armed. | 2458–2469, 2494 |
| Failed helper: `retire workspace fixture` (1000 ms) | On the same worker, 1071.909 ms elapsed from `unlinkat(...)=EISDIR` returning to recursive `openat` entering. From that open through successful workspace removal was 1.595 ms. The observed gap is in the cleanup path but is not assigned to a traced syscall. | 2643–2648, 2665 |

Only the `complete` job-record case marked the exact timer firing.
For the other cases, the failed wait labels and fixture code locate
the checkpoints; the trace does not give exact timer timestamps.
It omitted reads, mkdir, directory enumeration, and scheduler events,
so the two gaps do not distinguish untraced filesystem activity from
runtime, worker, or tracer delay. The source of the slow syncs is
also still unknown. No cohort was rerun, no deadlines changed, and
the original **380 passed, 5 failed** result stands.

#### Isolated failed-helper retirement scheduling trace

Ran only `owned XFOIL workspace requires completion proof: solver exit 7
with failed helper` with fresh `HOME` and `TMPDIR`, unchanged 1000 ms
step and 4000 ms test deadlines, and no source changes. **1 passed, 79
filtered out, 0 failed (5 assertions)**. The prior 1071.909 ms cleanup
gap did not recur.

On the same Bun pool worker, the recursive `openat` entry was **34 µs**
after the `EISDIR` result was logged (150 µs from the first unlink entry).
The two `getdents64` calls took **17 µs** and **8 µs**. Directory open
through successful removal took **337 µs**. Per-thread `perf` switch
events were recorded on the same realtime clock as `strace`; the
longest observed worker off-CPU interval overlapping the unlink-to-
removal window was **114.185 µs** (98.800 µs within the window).
These are isolated-run timings under tracing, not evidence of what
caused the earlier gap. No host tracing permissions were changed,
no native helper ran, and the broader cohort was not rerun.

Evidence: `$HOME/.cache/aerotui-xfoil-failed-helper-sched.SqDW1I/`
(`checkpoints.txt`, `trace.log` lines 3330–3339, `switches.log`
lines 21997 and 22008, and `test.log`).

#### Isolated no-drain staging and scheduling trace

Ran only `owned XFOIL workspace requires completion proof: no drain`
with fresh `HOME` and `TMPDIR`, unchanged 1000 ms step and 4000 ms
test deadlines, and no source changes. **1 passed, 79 filtered out,
0 failed (5 assertions)**. The prior 1017.842 ms pre-copy gap did
not recur.

| Checkpoint | Elapsed |
|---|---:|
| Seed read (4330 bytes), then EOF read | 13 µs, 5 µs |
| Seed-read worker notification return to copy source open entry | 1091 µs |
| Workspace `mkdir` syscall | 38 µs |
| Workspace-create notification return to copy source open entry | 191 µs |
| Successful `FICLONE` ioctl | 261 µs |
| Copy source open entry through copy completion notification | 496 µs |
| Staged-output write (37 bytes) | 79 µs |

On the same realtime clock, the longest observed off-CPU overlap with
the seed-notification-to-copy-open interval was 43.552 µs for Bun's
main thread, 707.480 µs for the mkdir worker, and 703.698 µs for the
copy worker. These are overlapping per-thread intervals, not additive
delays; none of the longest intervals was marked preempted. The
isolated trace shows the copy method and worker handoffs for this run,
but cannot attribute the missing time in the original cohort.
Only Bun ran, and the cohort was not rerun.

Evidence: `$HOME/.cache/aerotui-xfoil-no-drain-sched.IUCTUG/`
(`checkpoints.txt`, `trace.log` lines 3945–3980, `switches.log`,
and `test.log`).

#### Affected cohort with staging and retirement scheduling

One bounded 15-file run used fresh `HOME` and `TMPDIR` and unchanged
deadlines. Only the scratch cancellation fixture had phase markers,
limited to the no-drain and failed-helper cases. Syscall and per-thread
switch events shared the realtime clock. **385 passed, 0 failed
(1457 assertions) in 8.15 s**; neither target deadline fired.

| Checkpoint | Observed |
|---|---:|
| No drain: staging wait markers | 1.980 ms |
| No drain: seed notification return to copy source open | 679 µs |
| No drain: `mkdir` / `FICLONE` | 29 µs / 343 µs |
| Failed helper: retirement wait markers | 1.163 ms |
| Failed helper: logged `EISDIR` result to recursive open | 16 µs |
| Failed helper: recursive open through directory removal | 372 µs |

The longest off-CPU overlaps in the no-drain pre-copy window were
635.942 µs for the seed worker, 374.359 µs for the mkdir worker,
556.968 µs for the copy worker, and 161.645 µs for the main thread.
The retirement worker's longest overlap in its unlink-to-removal
window was 67.187 µs. These per-thread intervals overlap and are
not additive; none of those intervals carried a preemption flag.
The observations describe the successful run, not the cause of the
earlier 1.018 s and 1.072 s gaps. The prior 380/5 run remains a
failure. No production code changed and no native helper ran.

Evidence: `$HOME/.cache/aerotui-xfoil-staging-retirement-cohort.YKm3z2/`
(`checkpoints.txt`, `trace.log` lines 9941–9999 and 13393–13422,
`switches.log`, `test.log`, and `variant-files.txt`).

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
