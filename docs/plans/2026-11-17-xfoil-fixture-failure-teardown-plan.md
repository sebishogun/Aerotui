# Native fixture failure teardown implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use executing-plans and
> test-driven-development task by task. No commit, push, PR, remote repository
> write, publication, solver run, production caller migration or ABI change.

**Goal:** remove live-helper killing and unconditional evidence deletion from
the generic native `runCase` fixture, and qualify failure retirement under an
independent outer owner.

**Architecture:** extract the existing case runner into a test-only module,
retaining its real five-channel lease/capture/decoder. Failure requests STOP/
control EOF and keeps the helper handle/listeners/raw readers until retirement;
missing proof retains the workspace. A separate finite C outer subreaper
qualifies the Bun fixture process rather than trusting that process's cleanup.

**Tech Stack:** Bun1.3.14/TypeScript, existing Unix channels and native static
Zig0.16.0/C11 fixture utilities. No new student-runtime dependency.

## Scope and design choice

The earlier capability-probe repair does not repair
`src/__tests__/integrations/native-supervisor-native.test.ts:243–249`.
That `finally` still SIGKILLs the helper, destroys all pipes, then unconditionally
removes the workspace. Destroying the subreaper cannot establish containment
of its adopted descendants.

Three considered approaches:

1. **Shared test-only case runner plus independent outer subreaper (selected).**
   Reuses the production C helper and five-channel construction. A bounded
   retained record owns the actual handle/listeners; an outer owner exposes
   escapes in a failed helper path. Extraction makes the identical runner usable
   in a filtered child Bun test without importing the entire parent test file.
2. **Delete only the SIGKILL and `rm` lines.** Small diff, but leaves unbounded
   awaits and no test-level owner/retirement oracle. Rejected.
3. **Implement the production job/admission manager now.** Would test more
   application behavior but prematurely joins unrelated migration, storage and
   shutdown scope. Deferred, not substituted by a fixture-only manager.

No new protocol reason, decoder relaxation, runtime selector, numeric-PID
fallback or altered scientific/resource gate. Persistent native faults use
the existing fixed test build and owned release file. A retained owner is not
a successful case, even if it later retires.

## Completion criteria

- Success still requires valid terminal receipt, actual helper exit0, actual
  data/receipt EOF and independent absence of recorded identities before
  workspace removal.
- Every case failure preserves its workspace and original cause. No generic
  finally sends SIGKILL/TERM to the helper or substitutes pipe destruction for
  actual EOF.
- Failure requests STOP once where possible, retires command/control writers
  and continuously services bounded data/receipt readers.
- A finite retirement wait never hangs the test. Missing proof yields an
  explicit retained/lost disposition with the original cause, PID/start
  identity, workspace, handle/listeners and eventual retirement promise.
- Retained case admission closes before another helper/directory is created.
  The fixture-only holder is bounded; it does not claim the production eight-
  slot admission contract. Eventual retirement may dispose channels, never
  automatically delete failed evidence.
- The independent C outer driver proves actual ECHILD and reports any adopted
  escapes separately. Its backstop destruction is failure, not cleanup.

### Frozen reservation and retirement rules

The shared runner's fixture-only owner has **two** active reservations and no
pending queue, preserving the existing two-case overlap controls. It reserves
synchronously before the first artifact-preparation/allocation await. A third
request rejects before calling the artifact provider or creating a directory.
Preparation remains owned by that reservation; its eventual rejection is
observed even if another admitted case closes admission. Preparation with no
spawned helper releases its reservation only after its own allocated resources
retire. Already-admitted cases are not discarded when admission closes.

The first ownership/protocol/irreversible reader failure or cleanup-failed
receipt synchronously closes this fixture owner's admission; do not wait for
the parent retirement budget to expire. Late retirement never reopens it or
deletes a failed workspace. Release an active reservation only after valid
quiescent native proof, actual helper exit and lease retirement. An unproved/
retained/lost record keeps its reservation even if the helper later exits.
The unit-level owner can be constructed separately for isolated controls;
production admission APIs are not created or changed.

**Retained-publication clarification (2026-11-18):** once the fixture publishes
a typed missing-proof/budget failure and retains its record, that reservation
stays retained for the lifetime of this fixture owner. This also covers a valid
quiescent native receipt whose parent lease disposal finishes after publication.
Late disposal may resolve `record.retired` and update independent raw/exit facts;
it must not relabel the published record `quiescent-retired`, return reservation
credit or remove failed evidence. Admission remains closed. This is the bounded
fixture-record policy, not a production admission-manager design. Source review
identified ambiguity in the earlier exit-only wording; the delayed-disposal
control freezes this explicit policy.

Track independent fields, not a single settled boolean:

- original case cause and its monotonic first-error timestamp;
- helper exit result and helper close;
- raw stdout/stderr/receipt `end`, premature `close`, and first stream error;
- transport completeness;
- ownership disposition (`active`, `retained-live`, `quiescent-retired`,
  `exited-unproved`, `lost`, `unknown`).

A consumer/decoder rejection leaves raw readers running. Premature close without
`end` is a permanent transport failure; closure is never fabricated EOF. Helper
death without valid native ownership proof is `lost`, not a retained live owner.
Even after an actual helper exit, unavailable EOF or malformed/missing receipts
keeps failed evidence and cannot become successful settlement. Late disposal may
close already-unusable wrappers but cannot alter the recorded EOF facts.
Expected helper exit0 after cleanup-failed is `exited-unproved` at this caller:
the old receipt still says quiescent:false. The independent outer owner's ECHILD
qualifies native retirement but must not retroactively give the shared runner a
valid quiescent receipt, release its reservation or turn the request into success.

If the≤5s failure budget expires or the helper exits without quiescent proof,
throw a typed retained/lost/unproved failure with
`cause === originalReason` and the actual ownership record. If retirement is
proved within the budget, throw the identical original reason. The filtered
controls assert direct identity or cause identity according to this disposition,
never message equality alone.

### Frozen outer-driver handshake and clocks

One dedicated child-Bun→outer descriptor is independent of the helper's five
channels/receipts. Canonical ASCII LF frames are capped at1024bytes each and
4096bytes total, with at most six ordered records. The outer retains a fixed
4096-byte buffer and rejects duplicate/out-of-order/partial/extra frames.
Case tokens are fixed enumeration values, not arbitrary commands or environment
selectors. Workspace bytes are hex-encoded; numeric PID/starttime/time fields
use bounded canonical decimal. No secrets or process-environment inspection.

| Record | Required information |
|---|---|
|`PREPARED`|Token, workspace/release-path identity, helper PID/starttime; emitted before permitting START/input EOF|
|`ARMED`|Same token plus both live descendant PID/starttimes|
|`INJECTED`|Same token and exact first-error monotonic timestamp, emitted at the fixed consumer/error barrier|
|`FAILED`|Same token, catch timestamp, direct/cause identity result and delivered-cleanup-failed flag|
|`RETAINED`|Budget disposition/time, helper state and three independent raw-reader states; budget case only|
|`RETIRED`|Final helper exit/close result, actual raw-reader states, workspace-presence and unchanged first cause|

The cleanup-failed case omits `RETAINED`; it still has one final `RETIRED`.
The outer knows the exact workspace release path from `PREPARED`, before START,
and checks every later token/identity against that initial record. A malformed
handshake is a failed experiment, never an acceptable behavioral red. Write
errors/overflow must not exit the child while its native owner remains live.
All child writes together fit the reserved4KiB pipe even if the outer stalls;
short writes remain explicit handshake failure.

The literal grammar is:

```text
PREPARED token helperPid helperStart preparedAtMs workspaceHex
ARMED token intermediatePid intermediateStart workerPid workerStart outerStartedAtMs
INJECTED token injectedAtMs
FAILED token caughtAtMs directSame causeSame cleanupFailedSeen
RETAINED token publishedAtMs disposition helperExited helperClosed rawEndBits rawPrematureBits rawErrorBits
RETIRED token retiredAtMs disposition helperExitCode helperSignal helperClosed rawEndBits rawPrematureBits rawErrorBits workspacePresent causeSame
```

Exactly one ASCII space separates fields; every line ends LF. No CR, blank,
duplicate, unknown, missing or extra fields/records. Token0 is cleanup-consumer;
token1 is parent-budget. Workspace is lowercase hex of an absolute private
path, maximum384 decoded bytes; embedded NUL is forbidden. Numeric fields are
canonical unsigned decimal without leading zeros except zero. PIDs are
1..INT32_MAX; starttimes/timestamps are1..Number.MAX_SAFE_INTEGER. Boolean
fields are0/1, exit code0..255, signal0 for none or1..64. Disposition codes:
0 active,1 retained-live,2 quiescent-retired,3 exited-unproved,4 lost,5 unknown.
Raw bitmasks are0..7: stdout1/stderr2/receipt4. End bits record only actual `end`;
premature/error bits are sticky and may never be cleared in a later record.
Normal transport retirement has end7/premature0/error0.

The sequence is PREPARED→ARMED→INJECTED→FAILED→RETIRED for token0 and
PREPARED→ARMED→INJECTED→FAILED→RETAINED→RETIRED for token1. The writer preflights
frame and cumulative byte counts before writing. The outer's parser validates
every field/range/order, including arbitrary read fragmentation and truncated EOF.

Linux child timestamps use the test-only `nativeFixtureMonotonicMs()` libc
`clock_gettime(CLOCK_MONOTONIC)` binding; the static C outer uses that same clock.
Pinned Bun's `hrtime` is process-relative, so it must not supply cross-process
timestamps. The binding owns one16-byte timespec/pointer, is Linux-x64-only and
has no production imports or student-runtime dependency. A bounded positive
comparison checks their common clock before accepting timing. Require preparedAtMs not after
the outer's complete-PREPARED receipt time, with less than250ms delivery skew.
The native helper's immutable
stop timestamp is not replaced or reinterpreted by the handshake.

### Outer-anchored independent family expiry

Do not give each escaped child a fresh8s interval after arbitrary Bun startup.
At fork of the timed Bun child, the outer records `outerStartedAtMs`. On
PREPARED, before permitting START/input EOF, it writes a private fixed
`outer-family-deadline` record in that workspace: canonical decimal
`outerStartedAtMs` and `outerStartedAtMs+8000`, separated by one space/LF.
The child acknowledges this existing file before START. The new **fixed test
fixture mode only**, `nested-subreaper-anchored`, requires this record before
forking any family child. Missing/malformed/expired records forbid family launch.

That mode arms an absolute CLOCK_MONOTONIC POSIX SIGALRM timer in the root and
an independent timer in each forked intermediate/worker, all at that same
outer+8000ms expiry. Fork does not inherit timers, so every child explicitly
arms its own timer before continuing. Existing default fixture modes keep their
existing independent8s alarms unchanged; the production supervisor is unchanged.
ARMED.outerStartedAtMs must equal the outer's own original value, not a later
child-ready timestamp. All positive final-retirement timing below is from this
outer timestamp, including startup, not from receipt of ARMED.

This leaves one full second for actual outer reaping after even a delayed-start
old-destructive-finally negative. A fixed1500ms startup-delay negative must
report the escape and reach actual ECHILD before outer+9000ms without outer or
service destruction. Independent timer expiry is permitted only for recovering
that rejected experiment, never for positive qualification.

Two distinct schedules avoid the existing8s descendant alarms:

1. **Cleanup-failed consumer error:** wait for delivered cleanup-failed, then
   inject. The outer checks helper/both descendants/workspace live at that
   explicit barrier, then releases the fault promptly (within250ms), not after
   another5s. Retirement must finish before outer+7000ms, with no expiry
   marker or external helper kill.
2. **Parent-budget expiry:** arm immediately when both descendants are live,
   inject before any cleanup-failed receipt, and require retained publication
   at5000≤delta<5250ms from that first error. The outer requires live helper/
   family/workspace at publication and releases at error+5300ms (before5500ms).
   Late native retirement must finish before outer+7000ms, reject renewed
   grace/watchdog assistance, and leave evidence/admission closed.

The retained decision deadline is5000ms; the additional<250ms publication
allowance is not another retirement wait. All native helper/family/outer-driver
artifacts are prepared and verified before forking the timed child Bun test:
compiler preparation cannot consume the9s runtime deadline. An API/compile/
missing-handshake failure never counts as an old-teardown behavioral red.

Freeze9s outer drain/reap deadline and10s outer watchdog from fork. Require
child-Bun exit plus actual outer ECHILD; count every adopted process other than
that direct Bun child as an escaped owner. No external-backstop termination or
missing handshake can qualify. Internal fixed families still arm their own8s
watchdogs, and positive acceptance excludes their assistance.

## Task1 — preserve inputs and extract the existing runner

Files:
- `src/__tests__/integrations/native-supervisor-native.test.ts`
- new `src/__tests__/fixtures/native-supervisor-case.ts`

1. After the primitive checkpoint is sealed, allocate a fresh evidence stage
   with private HOME/TMPDIR; copy matching source/contract inputs.
2. Move `CaseOptions`/`runCase` without changing behavior; inject the existing
   finite artifact provider instead of duplicating compiler resolution.
3. Keep helper functions needed by the parent test file there. The shared
   module imports the same capture, channels and frozen receipt decoder.
4. Run the exact existing native file under its finite185s service and retain
   the extraction-only result. Do not count this as failure-teardown acceptance.

## Task2 — independent fixture-process driver and desired failure tests

Files:
- new `src/__tests__/fixtures/native-supervisor-case-owner.c`
- new `src/__tests__/integrations/native-supervisor-case-failures.test.ts`
- `scripts/native-supervisor.ts` (fixed test-only preparation purpose)

1. Add the missing preparation/driver assertions and retain their API reds.
2. Compile a separate static fixture-process driver, not another production
   supervisor. Include existing finite C I/O/watchdog utilities; pin the included
   fixture source and driver source in a separate cache purpose.
3. The outer driver becomes a subreaper **before** forking the child Bun test.
   It services bounded stdout/stderr plus a bounded private handshake channel.
   It never kills the native helper or treats the Bun child's exit as ECHILD.
4. Run fixed filtered child Bun tests using the shared runner and existing
   `prepareSupervisorOwnershipQuarantineTest`/nested-family fixture. At the
   delivered cleanup-failed barrier inject the exact receipt-consumer error
   for the prompt-retirement case. Use the separate family-ready schedule above
   for budget expiry; never wait5s after cleanup-failed for that control.
   The outer driver observes helper and both recorded family identities alive,
   and the workspace present, before independently releasing the fixed fault.
5. Desired test requires the helper to survive that failure barrier, perform
   late adoption/reaping itself and exit0, with outer ECHILD/adopted0/allEOF.
   Require failed evidence still present and original error identity preserved.
6. Retain the old-runner behavioral red. The outer subreaper must reap any
   escaped descendants after their independent≤8s backstops, so reproducing the
   red never intentionally strands live children or unreaped zombies.
7. Do not accept an import/compiler/test-filter timeout as the behavioral red.

The private handshake grammar,9s drain/10s watchdog and buffer bounds above
are fixed before implementation. All descendants arm independent
watchdogs. Any driver watchdog/service kill is an explicit failed experiment.

## Task3 — bounded failure retirement

File: `src/__tests__/fixtures/native-supervisor-case.ts`.

1. Preserve the extraction-only source and behavioral-red artifacts.
2. Replace destructive `finally` with a shared retirement object using the
   already-owned lease, child exit/close listeners and raw EOF observations.
3. Latch the first case error, issue STOP/control EOF once, and retain failed
   evidence even after successful late retirement.
4. Keep raw readers serviced when a decoder/capture consumer rejects; consumer
   promise settlement is not raw stream EOF. Inspect actual EOF independently.
5. Apply a fixed≤5s failure-retirement budget from first error. If not proved,
   return an explicit retained/lost error whose cause is the original error
   and whose bounded record continues owning the child/listeners/readers.
6. Do not infer retirement from exit0, receipt alone, closed/destroyed wrappers,
   numeric-PID liveness checks or an external backstop.
7. After eventual helper exit and actual EOF, channel disposal may finish;
   failed workspace deletion remains forbidden. Close further fixture admission
   on unproved ownership before allocating another workspace/helper.

## Task4 — adversarial coverage, review and checkpoint

- Consumer failure while a real nested family remains live.
- Malformed receipt/reader failure after START, and missing terminal/parent
  deadline, with continued raw drainage.
- Retained owner exceeding the parent wait, later independent release, bounded
  record/admission refusal and no helper SIGKILL.
- Unexpected helper death is lost ownership, not live quarantine. The outer
  subreaper reports/reaps escapes and failed evidence remains.
- Success still removes only after all proof; failure never removes, including
  filesystem cleanup failure paths.
- Mutations restoring helper SIGKILL, deleting failed evidence, accepting
  consumer rejection as EOF or dropping retained admission must reject.
- Independent source/evidence review, exact affected/native/build/docs/TS
  checks, source/artifact/service audit and a fresh seal.

Every test/build command has an explicit timeout. Native qualification remains
2GiB/no swap/two CPUs/TasksMax320/185s service, with per-fixture≤10s backstops;
fixed compiler preparation batches use125s services. No watch/repeat loops,
blind failed-service retries or reuse of any sealed private HOME/TMPDIR.

## Not completed by this plan

STOP/reported-exec-error collisions; compiler denied TERM/KILL, filesystem
cleanup and late publication races; production admission/storage lifetime and
shutdown; runtime migration/embedding; native platforms/signing; retained CFD
mesh/scientific qualification, fresh full source/compiled acceptance,
installation/soak and five real student trials. SEC-2026-010/011 stay open.

## Execution state

- [x] Preserve the primitive checkpoint and fresh matching before inputs.
- [x] Review/freeze the independent driver handshake and failure oracles.
- [x] Extraction-only regression checks.
- [x] API and actual old-teardown behavioral reds.
- [x] Bounded non-destructive retirement and adversarial controls.
- [x] Affected verification, independent review and evidence seal.

The scoped fixture checkpoint is sealed; the broader exclusions below remain
open. The entries that follow retain the intermediate execution history.
Fresh stage:`xfoil-fixture-teardown-20261117-txxp6sbm` preserves14 matching
primitive-checkpoint code/contract inputs. Desired shared-runner API controls
retain0passes/2missing-module assertion failures. First design review requires
the separate timing schedules, synchronous two-reservation lifecycle and raw
reader/ownership distinctions now specified above. Follow-up design review clears
the exact grammar and outer-anchored timers. Shared extraction has58passes/
510assertions; independent normalized source comparison and source review find
no extraction change beyond API/provider/module movement.

Pre-START/receipt observer seams have retained missing-observer reds before
implementation. Existing native plus observer controls pass62tests/
528assertions. That extraction/observer checkpoint deliberately retained the
destructive `finally` for the subsequent contained behavioral red.

Six unsafe/missing deadline inputs reject before family fork. A no-fork absolute
timer control initially fails because Bun's process-relative clock writes
`5343 13343` against C monotonic278,659,736ms. The red/source/deadline remain.
The test-only native clock corrects that origin mismatch without changing gates:
seven timer/refusal tests pass32assertions, expiry exactly at the supplied
monotonic deadline in this control.

The independent C driver's initial parser controls pass88internal checks and
2Bun tests/13assertions. Review rejects early return at9s without ECHILD, a
missing budget injection-barrier assertion and unsupported-host discovery.
Their repairs pass101 internal parser/semantic controls. A real finite deadline
control stays owned until9101ms and reaches outer ECHILD at9103ms/adopted0.
Its independently guarded early-return mutant returns9001ms; the guard adopts
and reaps the escaped worker, reaches ECHILD at9102ms and records all identities
absent. Neither run uses watchdog assistance. This is loop-ownership evidence,
not family/transport qualification.

The actual old generic cleanup red has a valid five-record handshake, helper
SIGKILL9, deleted workspace, outer adoption of two descendants and actual ECHILD
at8003ms. Its eight sources and three static artifacts are preserved under
`contained-old-source/`. The delayed-start negative, with only a complete-LF
acknowledgement correction, observes1533ms startup delay, adopts/reaps two
descendants and reaches ECHILD at8001ms. Initial import-TDZ and incomplete-file
acknowledgement failures remain separate failed setup evidence.

Non-destructive retirement plus initial owner controls pass67tests/
574assertions. Raw terminal delivery is synchronous and independent of serial
consumer observers; the budget injection guard rejects a terminal delivered
during awaited arming (two controls/five assertions). Real cleanup/budget outer
controls pass at3071/5517ms, with helper0, actual EOF, retained evidence, outer
ECHILD/adopted0 and admission still closed after late exit.

Review then finds diagnostic conversion can throw and bypass record retention.
Three retained wrong-reason reds precede best-effort formatting/output; unit
controls pass14tests/85assertions, including null-prototype, throwing-toString
and throwing-console cases. Strengthened live scenarios require the actual
`NativeFixtureOwnershipError`, mandatory retirement promise, returned record
disposition/snapshot, exact cause and retained reservation before/after late
exit. Six cleanup/budget × ordinary/null-prototype/throwing-toString cases pass
at3060–3062ms and5505–5508ms (six parent tests/48assertions), with no escape.

Failure-reader QA passes exit0/missing-receipt (`lost`) and reader-error followed
by actual EOF (`exited-unproved`, sticky error). Its destroyed-stdout control
initially fails: pinned Bun emits `end` after explicit `destroy()`, and that
revision accepts the synthetic event as EOF, releases the reservation and
deletes evidence.
The callback/artifact success and exact destroy→end→close trace are retained in
`retirement-edges-destroy-diagnostic.log`. A fixture-only guard now latches loss
before reader destruction; synthetic end cannot set EOF. Natural EOF remains
valid; reader-error with actual later EOF still records end7/error1, while
destroyed stdout records end6/premature1. Eighteen owner/observer/reader controls
pass157assertions. Source review finds no new diagnostic/reader/returned-record
defect; production channels/capture/decoder remain unchanged.

Lease failure QA passes factory refusal and disposal rejection with exact cause
preservation. Delayed disposal publishes at5000.464ms with retained credit, then
releases credit/relabels quiescent when its gate opens. The earlier wording's
ambiguity is resolved by the clarification above; the retained red and corrected
implementation remain part of qualification. Remaining failure-path, mutation,
full affected verification and seal work stays open.

The late-retention correction passes22controls/206assertions, including a
5010.019ms disposal completion before its overdue timer callback. Four contained
private-copy mutants reject on that runner generation: helper-kill/lost9 with
adopted2 and ECHILD8003ms; evidence-deletion3061ms; admission-drop5351ms; diagnostic
escape5515ms. The latter three have adopted0; all four have complete valid
handshakes, absent identities and no external backstop.

Current-generation qualification passes218native tests/5717assertions across
19files, with two expected child-only skips. This includes all nine outer
controls: six reason/retirement cases and three live-family reader losses.
The unchanged C success oracle rejects each lost reader while the child proves
typed retained disposition, helper0, independent outer ECHILD/adopted0 and failed
evidence. A separate92-test build/packaging/docs cohort passes2501assertions;
TypeScript and diff checks pass. The first full native attempt has217passes/
one cache-lock preparation collision; that failed attempt remains separate.
One complete retry follows verified completion/digest of the final reporter
artifact and absent lock, without changing code or stealing locks.

Read-only follow-up identifies an unbounded child-end handoff await before the
main failure race. Stalled post-disposal tests do not cover this earlier await.
Two retained real-lease reds precede a fixture-only5s preparation bound and
failure race. Existing reader failure publishes at1.545ms while the handoff
gate remains held; silent post-release stall produces the explicit deadline
error at5000.460ms. The distinct pre-release duplicate-endpoint control publishes
at10004.204ms (5s preparation plus≤5s from the first failure), with rawend0/
premature7, no START, actual helper0 and all ten wrappers closed. No synthetic
EOF, reservation release or disposition upgrade follows late release.

Final runner`6353dd97…582af17d` passes221native tests/5770assertions across20files,
with two expected child-only skips,124.37s and795.8MiB/no swap. Final build/
packaging/docs checks pass92tests/2501assertions. TypeScript/diff checks pass.
The production main/fixture, channels, capture and frozen decoder are unchanged.

Current-generation evidence deletion, admission drop and diagnostic escape
mutants reject at3066/5509/5506ms, with canonical handshake/ECHILD/adopted0.
The helper-kill mutation rejects helper SIGKILL9/lost at3061ms but observes no
escaped descendants: independent release allowed native retirement just before
the injected kill. Its stopped experiment remains; it is not claimed as a
two-escape reproduction. The earlier actual old teardown and86-generation
mutant still preserve the two-escape evidence. All positive native/transport
gates remain unchanged. Final source/artifact/service audit and seal are pending.

Factory refusal without allocation, secondary disposal rejection and both
handoff stall orders are covered here. Partially allocated channel-factory
cleanup failure and forced10s-backstop behavior are not inferred from these
controls; broader channel/compiler/runtime qualification remains separate.

### Sealed checkpoint — 2026-11-18

`xfoil-fixture-teardown-20261117-txxp6sbm/FIXTURE_TEARDOWN_CHECKPOINT.jsonl`
contains123,590 entries, SHA256
`6b0fec6b659fe98ebd8e604c63685f5d37066b76a8e85db34acbcfd191186b53`.
Immediate full manifest verification passes. Source/artifact audit matches
56inputs and25static x64 artifacts; all57 recorded owned services are retired.
Independent GPT-6.1 Sol review clears this scoped checkpoint. The default
production helper remains39,720bytes with digest`4d201cd5…90ab1`; production
channels/capture/decoder/main remain unchanged. Never modify/reuse the sealed
stage, including HOME/TMPDIR.

This root plan/ledger backlink follows the seal and is not part of the sealed
pre-backlink documentation snapshot. Code/test/helper pins are unchanged.
Next work is STOP/reported-exec-error collision qualification, then remaining
compiler edges and production integration; this checkpoint does not close the
broader release/security/scientific gates.
