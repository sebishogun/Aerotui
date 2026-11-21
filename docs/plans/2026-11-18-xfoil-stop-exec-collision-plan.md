# STOP / exec-error collision implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use executing-plans and
> test-driven-development task by task. No commit, push, PR, remote write,
> publication, installed solver run, production caller migration or ABI change.

**Goal:** prevent the native helper from emitting an unrepresentable ABI1
settlement when an earlier stop collides with a reported exec failure.

**Architecture:** preserve ABI1, the frozen decoder, actual root status/counts
and first-stop semantics. After actual owned quiescence and the existing
drainage rules, refuse an unrepresentable terminal receipt and exit70. A separate
finite test-only C driver owns the helper/root and records independent witnesses.

**Tech Stack:** pinned Bun1.3.14, C11/static musl via Zig0.16.0, existing fixed
native build purposes. No new student-runtime dependency.

## Predecessor and boundaries

Fixture teardown is sealed at
`xfoil-fixture-teardown-20261117-txxp6sbm/FIXTURE_TEARDOWN_CHECKPOINT.jsonl`:
123,590entries, SHA256
`6b0fec6b659fe98ebd8e604c63685f5d37066b76a8e85db34acbcfd191186b53`.
Never modify/reuse that stage, its HOME/TMPDIR or failed experiments.

The frozen supervisor contract remains SHA256
`a0cb15d5b29fc6ab66d3f73be16eef749b3bb5f13377970015d8a4a44a9f36e2`.
The current decoder and native main before this slice must be copied/pinned
before any implementation. Default predecessor ELF is39,720bytes, digest
`4d201cd56b5fb460267cd9ec60e23767a864751da5cbcaf2a6f5586195290ab1`.
A native main correction will require a new measured ELF identity; do not claim
that identity remains unchanged after implementation.

Production admission/storage/shutdown, CLI/TUI/MCP migration, embedding, other
native platforms, compiler edge cases, retained mesh/scientific admission and
student trials stay open. SEC-2026-010/011 are not closed by this slice.

## Source-backed defect

`native/xfoil-supervisor/main.c:379–396` collects a child errno report. A complete
report suppresses `started`, then calls `stop(s,"exec")`. An earlier STOP/
timeout/resource reason wins. `terminal():436–447` nevertheless serializes the
actual root status/count with that earlier non-exec reason.

`src/integrations/native-supervisor-protocol.ts:169–183` correctly rejects a
root status without `started`, except for explicit `reason:"exec"`. Consequently,
the helper can exit0 after emitting a receipt the frozen decoder cannot accept.

Oversized first reads are another required boundary: the current reader can
discard an oversized record while leaving `exec_size==0`; a later empty EOF can
then falsely enqueue `started`. Exec-byte count alone is not a provenance flag.

## Design decision

Three approaches considered:

1. **Refuse unrepresentable settlement after owned retirement (selected).**
   Existing contract lines192/197 and318–321 permit exit70 after proved
   quiescence when a valid terminal cannot be delivered. No terminal receipt
   means no caller ownership proof: retain evidence/credit and the caller-known
   primary cause. This preserves safety at the cost of positive cancellation
   proof for this ABI1 corner case.
2. **Emit `started` despite a reported error or replace the first reason with
   `exec`.** Rejected: changes frozen meaning/cancellation ordering.
3. **Extend the decoder/schema to represent this tuple.** Deferred: needs a
   deliberate contract amendment, not an incidental implementation relaxation.

Scoped GPT-6.1 Sol design review clears option1 as compatible with the existing
contract. User-authorized continuation under that contract does not require a
routine approval stop. Guard details and runtime evidence are not yet accepted.

### Required native invariants

- A `started` flag represents actual successful enqueue of that record, not
  `exec_size==0`, attempted formatting, root existence or empty EOF in a poisoned
  report stream.
- Poison exec-report provenance on oversized/partial/invalid transport input;
  later EOF cannot turn that failure into clean no-error EOF.
- Ordinary full errno reports with first reason`exec` retain their valid
  no-started settlement and actual root status. Current actual ENOENT and
  EACCES `execv` failures both request127;126 is a distinct setup failure.
- Inspect representability using the **final serialization reason**, including
  the existing drainage-expiry transport classification.
- Refuse only at the existing quiescent terminal boundary. Do not renew grace,
  skip discovery/waits, infer ECHILD from exit0 or exit while owning children.
- Preserve an already-emitted cleanup-failed terminal. No duplicate terminal,
  fabricated `started`, zeroed root status/reaped count or false cleanup-failed
  receipt may repair the transcript.
- Exit70 alone supplies no caller proof. An unpublished helper timeout/resource
  reason cannot be recovered from exit70; private test witnesses are not a
  runtime ABI.

Illustrative guard, subject to implementation review:

```c
/* Called only at the existing quiescent/drainage terminal boundary. */
if (s->root_reaped && !s->started_enqueued
    && strcmp(s->reason, "exec") != 0) {
    /* No invalid JSON receipt. Preserve first cause and actual wait accounting.
       Follow the existing undeliverable-receipt exit70 path after retirement. */
}
```

This is not a complete predicate for malformed report provenance; that state
must remain independently poisoned. No changes to frozen decoder validation.

## Fixed harness contract — freeze before C implementation

Files proposed:

- new`src/__tests__/fixtures/native-supervisor-exec-collision.c`: fixed helper
  fault wrapper including the native main; compile-time cases only.
- new`src/__tests__/fixtures/native-supervisor-exec-collision-owner.c`: independent
  finite outer subreaper using existing bounded fixture I/O/clock helpers.
- new`src/__tests__/integrations/native-supervisor-exec-collision.test.ts`.
- `scripts/native-supervisor.ts`: distinct fixed test purposes pinning wrapper,
  included main/fixture and selector; no production CLI selector.
- `native/xfoil-supervisor/main.c`: minimal provenance/terminal refusal change,
  only after retained actual old-source reds.
- `docs/security/audit-2026-09-inventory.tsv`: new files remain pending.

The outer owner becomes subreaper before helper fork, services all bounded
streams and accepts only direct helper reap plus actual ECHILD. Any adopted
root is an escape, independently reported/reaped before rejection. Absolute
8s root expiry,9s outer drain and10s outer backstop are failure recovery bounds,
never positive qualification. Compile/prepare all artifacts before timed fork.

The helper wrapper must perform an actual failed exec against a private missing
or non-executable path. Preserve actual errno bytes, requested126/127 status and
the actual consuming wait status as independent bounded binary witnesses.
No installed solver, shell interpretation or fake successful executable.

For collision cases, the child holds its errno-pipe EOF only after reporting,
ignores TERM in that fixed test hold and has an independent finite expiry.
Every holding variant must successfully install TERM-ignore, arm its absolute
expiry and open its release reader **before publishing REPORT_WRITE**. Any
failure of those prerequisites invalidates setup; no report-ready witness may
be published. The owner may deliver STOP immediately upon that complete witness.
The outer observes the report before delivering STOP, waits for the parent's
first-stop witness, then releases the child promptly before the1s KILL grace.
Timeout cases await the actual immutable helper deadline instead of fabricating
STOP. Missing witness/release/grammar/import/build failures invalidate setup.

Witness format, caps, strict sequencing and driver argument grammar must be
written and independently reviewed before implementation; do not infer a
protocol from this prose. Parent/root PID/start identities must be recorded
before consuming waits. Witness logging never performs stale PID lookups.

### Concrete witness contract — reviewed before implementation

Runtime invocation is exactly:

```text
OWNER exec-collision CASE HELPER_ABSOLUTE_PATH FINITE_FIXTURE_ABSOLUTE_PATH
```

Reject unknown case, extra/missing arguments and relative paths. Owner constructs
the helper argv; no arbitrary command/flags/environment selector. Missing exec
target is private`missing-executable` (must not exist). EACCES target is private
regular`denied-executable`, mode0600. Clean target is the fixed finite fixture
with literal`exit7`. The helper's compiled case must match its witness.

#### Fixed no-fork parser controls — reviewed before implementation

Two additional literal development-only control invocations are approved:

```text
OWNER exec-collision-self-test
HELPER exec-collision-self-test
```

Each accepts exactly that one argument, uses fixed synthetic parser fixtures
and creates no files, children or native jobs. It reports bounded JSON
`passed`, `failed`, `forked:false`; the helper also reports its immutable compiled
case. These are parser/component controls, never collision/retirement evidence.
They are branches of the two fixed test binaries only; neither entry point is
added to the production helper or preparation CLI. Unknown modes, extra/missing
arguments and runtime case/command/flag selectors remain rejected.

The owner control exercises the same witness parser, sequence/range/identity
and finalization functions used by its real loop. The helper control exercises
the same LAUNCH/RELEASE byte validation used by its holding root, with explicit
cached synthetic O/H/R pairs and observation times. Include valid fixtures and
single-field corruptions, specifically wrong subject pairs for RELEASE,
EXEC_READ and OUTPUT, stale times, reserved bytes, duplicate/missing records,
truncated EOF and frame/stream caps. No procfs lookup or live identity assertion
is made by these controls. Real containment and old-source reds remain separate
later tasks, after source review of both fixed binaries.

Case IDs:

|ID|Fixed case|
|---|---|
|1|clean-exit7|
|2,3|exec-enoent,exec-eacces|
|4,5|stop-enoent,stop-eacces|
|6,7|timeout-enoent,timeout-eacces|
|8|partial-report|
|9,10|oversized-first,oversized-split|
|11|late-cleanup|
|12|drain-expiry (fixed stderr EOF-unavailability injection)|
|13,14,15|setup-mask-stop,setup-mask-timeout,setup-mask-normal|
|16|report-zero (actual exec failure, zero reported bytes)|

The last three are explicit fixed `CHILD_SIGMASK` EINVAL failures at the real
setup call site, requested126, with **no actual exec attempt**. They must not be
reported as EACCES exec evidence. Existing synthetic reporter controls likewise
remain component-only evidence.

Workspace0700. Files are fixed names:
`collision.launch`, `collision.helper-witness`, `collision.root-witness` are
regular0600; `collision.release` is FIFO0600. Open with no-follow/type/owner
checks. Outer opens FIFO RDWR before launch. A holding root opens its reader
and completes TERM-ignore installation and absolute-expiry arming **before
publishing REPORT_WRITE**, so immediate STOP cannot interrupt an incomplete
hold barrier and owner closure cannot discard release bytes before a real
reader exists. Each operation must succeed; setup errors never qualify as
collision evidence. Release is one complete96-byte frame,
written atomically before owner-writer closure. No empty-created-file ack.

Each frame is explicitly encoded, little-endian; never dump a C struct:

|Offset|Field|
|---|---|
|0..3|ASCII`XEC1`|
|4|version u8=1|
|5|role u8: outer0/helper1/root2|
|6|kind u8, table below|
|7|case u8,1..16|
|8|per-role sequence u32, starts1|
|12|frame length u32=96|
|16,20|emitter PID / subject PID u32|
|24,32|emitter / subject starttime u64|
|40|CLOCK_MONOTONIC milliseconds u64|
|48,56,64,72|kind-specific unsigned u64`a,b,c,d`|
|80..87|kind-specific raw bytes|
|88..95|reserved zero bytes|

PIDs1..INT32_MAX; timestamps/starttimes1..MAX_SAFE_INTEGER. An identity is the
exact PID/starttime pair; neither component alone is sufficient. Define O as
the outer identity captured before helper fork, H as its direct helper identity,
and R as the gated root identity captured before gate release. No identity
lookup after a consuming wait. Unused data/raw/reserved bytes are zero.

|Kind|Role|Payload|
|---|---|---|
|1 LAUNCH|outer|a=origin,b=origin+8000,c=helper timeout,d=case|
|2 HELPER|helper|a=compiled case; other payload zero|
|3 ROOT_REGISTERED|helper|a=owned pidfd valid1; other payload zero|
|4 FAILURE_CAPTURE|root|a=original errno,b=phase(exec1/setup-mask2); rest zero|
|5 REPORT_WRITE|root|a=production-requested count,b=actual written count,c=write errno on failure,d=attempt; raw actual written bytes|
|6 EXIT_REQUEST|root|a=unchanged requested exit status; rest zero|
|7 EXEC_READ|helper|a=caller's requested count,b=actual count,c=read errno on failure,d=read index low32 / actual libc request upper32; raw actual bytes|
|8 FIRST_STOP|helper|a=reason code,b=native entry,c=native stopped_at,d=configured timeout|
|9 ROOT_WAIT|helper|a=actual si_code,b=actual si_status,c=root consumed count,d=total consumed count|
|10 ECHILD|helper|a=ECHILD errno,b=root consumed count,c=total consumed count,d=0|
|11 OUTPUT|helper|a=stdout total,b=stderr total,c=stdout relay size,d=stderr relay size|
|12 FINISH|helper|a=helper result,b=root status encoding,c=reaped,d=flags; raw[0]=final reason code, other raw zero|
|13 RELEASE|outer|a=origin,b=release time,c=observed native stopped_at,d=0; raw zero|
|14 RELEASE_SEEN|root|a=validated owner release time,b=validated native stopped_at,c=96,d=0; raw zero|
|15 KILL_REFUSED|helper|a=owned root pidfd(0..511),b=SIGKILL9,c=EPERM1,d=case11; raw zero|
|16 RELAY_EOF_HIDDEN|helper|a=stderr relay2,b=actual kernel EOF0,c=injected -1 as MAX_SAFE_INTEGER,d=injected EAGAIN11; raw zero|

Emitter/subject pairs are fixed per kind:

|Kinds|Emitter|Subject|
|---|---|---|
|LAUNCH|O|O|
|HELPER|H|H|
|ROOT_REGISTERED, EXEC_READ, FIRST_STOP, ROOT_WAIT, ECHILD, OUTPUT, FINISH, KILL_REFUSED, RELAY_EOF_HIDDEN|H|R|
|FAILURE_CAPTURE, REPORT_WRITE, EXIT_REQUEST, RELEASE_SEEN|R|R|
|RELEASE|O|R|

LAUNCH has outer sequence1; RELEASE has outer sequence2 even though they use
different transports. LAUNCH's frame timestamp equals its origin payload`a`.
Both records carry the same case and the same cached O identity. RELEASE's
frame timestamp equals payload`b`; its subject is the R pair from the validated
ROOT_REGISTERED record, not the emitter or a fresh post-wait lookup.

Before entering the included native main, the helper validates LAUNCH against
its live direct parent identity (`getppid` plus starttime), fixed compiled case,
origin/expiry and configured timeout; it caches the validated O identity.
It captures H while live and emits HELPER. The outer matches H against its own
fork result and a live, unreaped identity observation before any consuming wait.
At ROOT_REGISTERED the helper captures R while the root remains gated; the outer
uses that exact pair to validate all root-subject/helper and root-self records.
The root caches its own live R identity before its report/hold hooks and inherits
the helper's already-validated O identity and LAUNCH fields.

The holding root accepts exactly one RELEASE only after revalidating the
complete LAUNCH frame and comparing it with those inherited cached fields.
RELEASE must match version/length/case/outer sequence2, emitter O and subject R
equal to the root's cached self pair, zero reserved/unused bytes, and payload
origin equal to LAUNCH's origin. Its stopped_at must be at or after that origin
and not after release time; release time must not be in
the future relative to the root's monotonic observation and must precede the
absolute expiry. The owner separately checks the exact stopped_at against its
validated FIRST_STOP and the applicable prompt/late-cleanup release bound;
the root cannot independently recover native entry or that helper witness from
the release frame alone. Only after these checks does the root emit RELEASE_SEEN(R,R),
copying the validated release time/stopped_at, then request its unchanged exit.
Missing, truncated, extra or identity-mismatched release data invalidates setup,
never substitutes for RELEASE_SEEN. Cached identity pairs remain available for
OUTPUT/FINISH and all wait witnesses after the root has been consumed.

Count -1 is encoded in READ/WRITE`b` as MAX_SAFE_INTEGER, with a nonzero
errno and zero raw bytes; RELAY_EOF_HIDDEN`c` uses the same sentinel for the
explicit injected result, independently of the actual kernel EOF in`b`.
READ data/EOF counts are0..actual libc request≤5;
requested count is1..5. Actual report write counts are0..5; oversized intentionally
writes five bytes for the production four-byte request. Attempts/read indices
are1..3. Benign EAGAIN/EINTR reads are serviced but **not logged** and do not
consume the first-positive-read cap in oversized-split.

Reason codes are exit1/stop2/timeout3/inactivity4/input5/output-limit6/protocol7/
exec8/transport9/resource10. FINISH root status is actual exit0..255 or
256+signal(1..64), with presence determined by root-reaped flag. Flags are
quiet1/root-reaped2/drained4/native-terminal-state8/cleanup-failed16; other bits
reject. Native terminal-state is **not** proof that a terminal JSON frame was
enqueued/delivered; the driver parses actual fd4 separately.

Helper≤11frames, root≤5frames; combined≤16/1536bytes. LAUNCH and RELEASE each
have their own one-frame bound; total private witness transport≤18/1728bytes.
Case12 adds one RELAY_EOF_HIDDEN and has no KILL_REFUSED: HELPER,
ROOT_REGISTERED, at most three EXEC_READs, FIRST_STOP, ROOT_WAIT, ECHILD,
RELAY_EOF_HIDDEN, OUTPUT and FINISH still fit the11-frame helper cap.
One writer per regular witness file. Process complete96-byte records only;
reject partial final files, wrong case/role/identity/kind/order/index/range,
timestamp regression per role, excess frames and nonzero unused bytes.

Per-role order/dependencies:

- LAUNCH exists before fork; HELPER then ROOT_REGISTERED precede helper read/
  stop/wait records. OUTPUT immediately precedes the single final FINISH.
- Root FAILURE_CAPTURE precedes one/two REPORT_WRITEs and EXIT_REQUEST.
  Holding cases require RELEASE_SEEN between REPORT_WRITE and EXIT_REQUEST;
  no release acknowledgment means invalid setup, even if the root later exits
  with the expected status.
  Clean successful exec replaces the wrapper and has no root witness file.
- Helper meaningful EXEC_READ indices increase, with at most one EOF; root
  ROOT_WAIT is consumed once and precedes actual ECHILD, then OUTPUT/FINISH.
  Case11 alone may finish its already-terminal cleanup-failed path without a
  final exec-EOF read observation. Full matching report/read bytes, actual
  root status, release acknowledgment, cleanup/terminal flags and all native/
  outer ownership facts remain required; never synthesize an EOF record.
- FIRST_STOP occurs once. Read/wait/first-stop interleaving follows actual
  execution, not an assumed global file order. Parent data reads can precede
  publication of the root's post-write witness.
- Holding collision cases require a complete report witness before owner STOP
  or native timeout; FIRST_STOP native timestamp≤RELEASE time≤EXIT_REQUEST/
  exec-pipe EOF time. Release delta from native stopped_at must be<250ms
  (target≤100ms), not from delayed witness receipt.
- Ordinary exec/partial/oversized cases may first observe provisional root
  `exit`, later classified as exec/protocol by existing logic. Require the
  proper **final** reason separately; never falsify the first observed reason
  or reset its stop timestamp. Held STOP/timeout cases require exactly that
  first cause because the root cannot exit until release.
- The immediate-STOP barrier control sends STOP on the first complete valid
  REPORT_WRITE without a deliberate delay. Require RELEASE_SEEN before
  EXIT_REQUEST and the preserved actual root wait status. Parser controls
  reject a correctly framed same-case record with the wrong subject pair for
  each root-subject kind, specifically EXEC_READ, OUTPUT and RELEASE.

KILL_REFUSED is logged once in case11 only, at/after the original1s grace and
before cleanup-failed delivery; do not append a record on every retry. That
fixed variant may refuse root KILL throughout its lifetime: FIFO release lets
the root exit itself, after which the native helper must reap it. No successful
KILL is inferred. Other cases must have no KILL_REFUSED record.

Independent root expiry is absolute outer+8000ms, armed before reporting.
Timeout cases use1000ms; other cases86400000ms, with the existing bootstrap
bound unchanged. A timeout experiment must publish its report before that
deadline; missing/late barriers are setup failure, not behavioral red.

Oversized cases9/10 are not FIFO-holding variants, but must install TERM-ignore
and arm the same absolute outer+8000ms expiry **before any actual report bytes
are written**. Otherwise native overflow detection can initiate protocol stop
and TERM while the root is still publishing REPORT_WRITE/EXIT_REQUEST. Do not
add a release reader, EOF hold or RELEASE_SEEN for these cases. Preserve the
five-byte report/read shaping and require complete witnesses plus actual exit127;
missing records, signal termination, expiry or KILL assistance fail qualification.
Case8's partial report is classified only at EOF after exit; this particular
early-protocol-TERM race does not require protecting case8. This is a
source-derived schedule correction, not an observed live reproduction.

Passive seams proposed in native main, all default-erased/default-to-real:

1. A macro only at the `exec_status()` read call, defaulting to`read`.
2. Root registration observer after successful pidfd/descriptor setup and
   before gate release; cache root PID/start while gated/live.
3. Existing first-stop observer captures native reason/entry/stop/timeout.
4. Finish observer before state teardown captures OUTPUT/FINISH.
5. A macro only at the `relay_read()` read call, defaulting to the identical
   `read(r->fd,...)` expression. Its fixed test implementation receives the
   actual State/Relay context; it never selects a relay by a guessed fd number.

Consuming `waitid`, child report writes and child `_exit` may be wrapped only
inside the fixed test translation unit. Preserve real syscall results/errno;
exclude WNOWAIT and avoid post-consumption identity lookup. Wrapper code must
compile against both passive-only old main and repaired main without reading
new implementation-specific provenance flags.

Before any behavioral repair, normalize these passive seam edits against the
original main and measure a byte-identical default production ELF. Preserve
both source generations and that measurement. Passive-only old-source red
artifacts are distinct from original-source bytes; never label them identical
source merely because default code generation is identical.

Late-cleanup is a separate fixed KILL-refusal variant: root holds its full
report/EOF, ignores TERM, and root KILL is refused. Require actual cleanup-failed
delivery before release, and release within250ms of that complete receipt,
not within250ms of the original stop. Thus release is after native stop+3000ms
but still before independent expiry; require final retirement before outer+7s.
No ordinary hold may claim cleanup-failed: without refusal native KILL would
retire it at1s. All other holding collisions retain the first-stop+250ms bound.

Case16 is the necessary clean-EOF boundary: the private test hook observes
actual ENOENT/requested127 but writes zero errno bytes. ABI1 therefore permits
`started` meaning **no error reported**, followed by actual root127/exit failure.
It does not prove exec ran or permit successful output. Runtime code must not
borrow the private original-errno witness to poison an otherwise zero-byte
error-pipe EOF. This boundary also preserves the meaning of a child killed
before reporting anything.

Case12 does **not** infer drain expiry from a blocked outer stderr pipe.
Production `relay_write()` discards relay bytes once the reason is non-exit;
finite stderr plus a prefilled outer pipe does not keep the relay undrained.
The earlier32768-byte/prefilled4096-byte proposal is superseded, not a qualified
runtime experiment.

Instead, this fixed branch control performs actual stderr relay reads. Whenever
that real read returns zero, its case12-only hook returns-1/EAGAIN to the
included helper, leaving native stderr EOF unavailable through the unchanged
quiet+1000ms drain deadline. Emit exactly one RELAY_EOF_HIDDEN at the first such
kernel EOF, with separate actual and injected results. Continue real reads on
later turns without further witness records. All other results/cases pass
through unchanged with their actual errno; do not alter relay discard, waits,
clock, first stop or deadline. The control uses actual ENOENT/full errno/
requested127, with no extra stderr payload or prefill; the outer continuously
drains all three streams and independently observes real EOF.

Require RELAY_EOF_HIDDEN before OUTPUT/FINISH, final reason transport,
quiet/root-reaped true and drained false. Actual ECHILD and root status remain
independent witnesses. Old source may itself exit70 after emitting the invalid
drained:false tuple; its red is that transcript, not necessarily helper exit0.
This is **test-only EOF-unavailability injection**, not naturally retained
relay data, output overflow or native backpressure qualification.

Owner latches a9s failure but keeps draining/reaping until actual direct helper
reap plus ECHILD and EOF, or explicit10s backstop failure. Any adopted root is
an escape; reap it before rejection. Buffers: witnesses1728, receipts4096,
stdout/stderr8192 each, continuing discard on overflow while retaining failure.
Report raw frames/receipts, actual helper wait status, EOF/error bits, adoption,
ECHILD and first failure within a65536-byte caller capture cap.

## Test matrix and oracles

| Control | Required outcome |
|---|---|
|Clean zero-byte exec-pipe EOF / finite exit7|Valid ready/started/settled; helper0, actual status7, ECHILD/adopted0|
|Actual exec failure with zero reported bytes|No-error-reported started is permitted; actual127/exit failure, not solver success|
|Ordinary ENOENT / EACCES, no earlier stop|Valid ready/settled exec, actual127 for both, no started; helper0|
|Fixed setup-mask failure|Real EINVAL setup failure/requested126, not actual EACCES exec evidence|
|Earlier STOP + full ENOENT/EACCES report|No started or terminal; helper70 only after retirement; original stop/time and actual errno/status witnesses unchanged|
|Earlier timeout + full report|Same refusal, actual timeout witness, no renewed grace|
|Partial report then EOF|Poisoned report, no fabricated started or invalid settlement; helper70 after retirement|
|Oversized report, including first-read overflow|Later empty EOF cannot become started; fail closed after retirement|
|Already-emitted cleanup-failed / late report|No appended/replacement terminal; existing retained disposition unchanged|
|Injected stderr EOF unavailability with no started|Real kernel EOF/injected EAGAIN witness; final transport reason, no invalid no-started/root-status settlement; branch control only|

All positive/expected-failure controls require actual helper retirement, actual
data/receipt EOF, outer ECHILD, zero escape and no expiry/backstop assistance.
Old-source behavioral reds preserve matching wrapper/main bytes and artifacts.
They must expose the invalid accepted-exit0 transcript or false `started`, not
merely a missing API/compiler/filter failure. Drain-expiry is the explicit
exception above: an invalid no-started/root-status transcript is its red even
when the old helper itself exits70; helper exit0 is not required for that case.

Caller original-reason identity is a separate assertion. Native/private witnesses
cannot substitute for a TypeScript cause-identity control. Do not claim full
production cancellation integration from these native/component tests.

## Task sequence

1. Allocate a fresh private evidence stage; match predecessor code/contract
   inputs and preserve exact source pins/default ELF before implementation.
2. Freeze/review witness grammar, finite schedules and independent driver oracle.
3. Write missing builder/API controls; retain their red. Implement only fixed
   test preparation/wrapper/outer harness and the reviewed default-erased
   passive seams. Leave production main's behavioral logic unchanged; preserve
   original and passive-only source bytes separately and prove default ELF
   equivalence before claiming contained old-source reds.
4. Produce actual contained old-source collision/provenance reds. Preserve every
   failed setup separately; do not erase/retry it unchanged.
5. Add truthful started-enqueue and poisoned-report state; refuse unrepresentable
   terminal output only after existing retirement/drainage proof.
6. Run matrix controls and mutations restoring old invalid settlement, false
   started, first-cause overwrite, renewed grace or premature owner exit.
7. Obtain independent source/evidence review. Run affected native/build/docs/
   TypeScript checks in finite batches; budget cold preparation separately.
8. Audit exact source/artifact/service identities, document exclusions and seal
   the new stage. Never reuse the fixture-teardown stage's HOME/TMPDIR.

### First implementation batch: fixed build API and passive seams

Builder APIs are fixed, development-only entry points:

- `supervisorExecCollisionRecipe(target, wrapperSha256, mainSha256, caseName)`
  pins the wrapper source, included native main, exact case name/selector and
  separate`test-only-exec-collision` purpose.
- `supervisorExecCollisionOwnerRecipe(target, ownerSha256, fixtureSha256)`
  pins the independent owner source and included finite fixture under
  separate`test-only-exec-collision-owner` purpose.
- `prepareSupervisorExecCollisionTest(target, caseName, signal?)` and
  `prepareSupervisorExecCollisionOwnerTest(target, signal?)` return the existing
  typed artifact. They are not exposed by the production preparation CLI.

Pure builder/API controls precede implementation: all16 fixed selectors,
included-source identity changes, malformed hashes, inherited/unknown selectors,
unsupported targets and exact pre-abort identity. Retain the missing-API red;
do not compile placeholder C files to make it pass. The independent C source
and wrapper implementations are later dependencies, not proof supplied by
these pure controls.

After that batch, add only the five default-erased/default-to-real passive
seams listed above. Compare the complete normalized main against the preserved
original, compile the default helper once with an explicit timeout and measure
byte identity against the predecessor ELF. No behavioral repair may enter this
measurement. All build inputs/recipes and failed attempts remain in the fresh
stage. Run at most one cold compiler purpose at a time; pure API tests may not
silently prepare a native artifact.

Every build/test command carries an explicit timeout. Native batches retain
2GiB/no swap/CPU200%/TasksMax320/185s service; fixed preparation125s service.
Use pinned Bun1.3.14 with private approved HOME/TMPDIR/AEROTUI_HOME and no
unapproved environment variables. No watch/repeat loops or blind failed-service
retries. No commit/push/PR/publication operation is authorized.

## Execution state

- [x] Inspect source and frozen contract.
- [x] Review the fail-closed design choice against the unchanged contract.
- [x] Freeze/review the concrete harness grammar and schedules.
- [x] Allocate fresh private stage and match predecessor inputs.
- [x] Retain missing-builder/API red and passing pure API controls.
- [x] Qualify reviewed passive seams and byte-identical default production ELF.
- [x] Review helper/independent-owner source and scoped component corrections.
- [x] Prepare/pin all16 fixed helpers, current owner and finite fixture.
- [x] Audit the first isolated clean-exit7 live baseline.
- [ ] Fresh matching inputs, API reds and contained actual old-source reds.
- [ ] Minimal native repair, full matrix/mutations and affected verification.
- [ ] Independent evidence audit and new seal.

Grammar/schedules cleared by independent GPT-6.1 Sol review on2026-11-18.
Review first cleared the TERM/publication barrier and exact per-kind identities.
Source review then rejected the natural drain-expiry schedule: non-exit relay
discard defeats the proposed backpressure condition. Follow-up review cleared
the explicit case12 EOF-unavailability seam/witness and unchanged frame caps.
Default ELF equivalence, contained old-source reds and implementation/runtime
qualification remain unproved. The first implementation batch is starting;
behavioral native repair has not begun.

Fresh stage:`xfoil-stop-exec-collision-20261118-2p1xv3rf/`, with its own
HOME/TMPDIR/app. Before implementation,13required predecessor inputs match;
57source/document snapshots and the exact39,720-byte default ELF/manifest are
preserved under`before/`. The predecessor manifest digest matches
`6b0fec6b…1186b53`; the sealed predecessor itself is unchanged and not reused.
Fixed collision builder/API tests are the first active task. No native harness
run, passive-seam equivalence build or behavioral repair has begun.

Fixed builder/API batch:`api-red.log` retains11passes/24missing-API failures;
`api-green.log` passes35tests/175assertions across the new25pure collision tests
and existing10pure build tests. Recipes pin all16 fixed selectors and included
main/fixture hashes; pre-abort identity and invalid-input rejection precede any
native source/cache/compiler work. Builder digest is
`c6a55ee3e83f90a9cd20b79d4ae950bb06270c45490c24545530680b97a4f08e`.
New tests are registered pending in the security inventory. Independent
spec/quality review clears this API-only scope; the new compile/cache paths
are unexecuted. TypeScript finds one test-only selector error (`index+1` has
type number, not the literal1..16union);`typecheck-api.log` retains that red.
An explicit literal[name,selector]table corrects the test without changing the
builder/API or weakening assertions. The corrected35tests/175assertions pass;
fresh TypeScript exits0 with an empty`typecheck-api-green.log`. Corrected test
digest is`7eb72604…41318c`; narrow follow-up review is pending. Native main
remains the original`cf6e04a4…ca16c7d`, with no passive or behavioral edits yet.

The literal-selector correction is now review-cleared;`API_SCOPE.json` records
the exact builder/corrected-test/log pins, pure35/175 result, TypeScript success
and spec/quality dispositions. Passive-seam task is active separately: four
new default-erased/default-to-real hook sites plus the unchanged existing stop
observer. Phase-specific missing-hook reds and complete source normalization
must precede one default ELF-equivalence build. No collision helper/owner code,
behavioral repair or native collision experiment is included in the API scope.

Passive batch is qualified within its instrumentation-only scope:
`passive-seams-red.log` has3passes/4missing-hook failures; green has7passes/
16assertions. One cold default compile completes in15.017s/847.2MiB, with static
ELF39,720bytes, digest`4d201cd5…90ab1`, byte-for-byte equal to the original.
Passive main`6f28d38f…a5b32e2` normalizes exactly to original`cf6e04a4…ca16c7d`;
builder`c6a55ee3…a4f08e` is unchanged. Independent spec/quality review clears
those source/equivalence gates. No helper execution or overridden-hook
compilation has occurred; no native collision behavior is qualified.

Helper foundation's first setup attempt stops before RED: its snapshot script
uses the wrong parent directory and its version-only check selects Bun1.3.5.
`helper-foundation-blocked-setup-2p1x.log` retains the exact errors/pins; no unit,
test, compile, helper or native job ran. Parent verifies the explicit approved
Mise Bun1.3.14 path, stage ownership/modes and unchanged6f28/c6 inputs, then
authorizes the still-unlaunched initial red/prepare/green unit IDs in
`HELPER_SETUP_CORRECTION.json`. The missing-source red is not yet evidence.
Only the new TS scaffold exists and is registered pending; binary controls must
be gated to Linux-x64. Corrected setup and the helper task are in progress.

Corrected helper foundation retains its actual missing-source red:
0pass/8skip/1expected failure. Four fixed helpers (cases1/4/12/13) then compile
sequentially in51.455s/843.4MiB/no swap. Green passes9tests/205assertions:
four no-fork self-tests each pass59synthetic checks, plus32invalid-argument
invocations, with empty working directories. No normal helper/native job,
actual failed exec, independent owner or collision retirement proof ran.
Other12compiled variants remain unqualified.

Helper source`5312e652…1ce358b` and TS`c5ab6ccd…c8f0b64` match retained
before-compile snapshots; main6f28/builderc6 are unchanged. Parent matches all
7build inputs and4static x64 artifact/recipe hashes. TypeScript passes.
Final aggregation initially stops on `git diff --no-index --check` exit1;
parent's read-only audit records both files returning1 with empty outputs,
no trailing whitespace, final newlines and a passing tracked diff check.
The original audit failure remains; no tests/builds/services are retried.
Helper C is registered pending. Independent source/spec/quality review is
active before owner implementation or live collision execution.

Source review clears the helper C wrapper's spec/quality scope, but holds the
TS integration: ordinary Linux-x64 tests unconditionally require four prepared
private cache entries. Parent reproduces this in an exact7-input disposable
copy with an empty cache:1pass/8ENOENT failures in
`helper-ordinary-cold-red.log`; no binary/native job runs. The original mirror
and red remain unchanged.

Correction in progress: prepared binary controls require a strict private
cwd request`native-exec-collision-request.json`, exactly
`{"format":1,"mode":"helper-self-test"}`. No new environment variable, implicit
compile or production/native case selector is added. Ordinary absence must
give1source-check pass/8explicit qualification skips without touching a cache;
an existing malformed request or stale recipe must fail rather than skip.
Matched explicit mode must still execute all9tests/205assertions. Matching,
stale and malformed controls run separately from ordinary empty-cache tests;
all reused artifacts retain their original source/recipe pins.

Qualification-mode correction passes its four fixed branches:
ordinary empty cache1pass/8explicit skips, matched request9pass/205assertions,
stale included-main recipe7pass/2intended failures and malformed request1intended
failure before cache/binary work. No compile/preparation or normal native job
runs. Current TS`27df110d…2203fa3`; C5312/main6f28/builderc6 are unchanged.
TypeScript and whitespace checks pass. The original empty-cache red and all
earlier helper inputs/artifacts remain; narrow source-review follow-up is pending.

Follow-up review accepts the explicit qualification-mode correction. A separate
source-derived finding amends helper C clearance for cases9/10: five report
bytes can trigger protocol TERM before post-write/exit witnesses are complete.
The protection/expiry ordering above is required before those live controls.
Focused ordering reds, a new pinned helper generation and updated artifacts are
next; actual contained9/10 status/witness proof still requires the independent
owner. Case8's EOF-only partial classification is explicitly distinct.

Oversized protection correction now has a focused source-order red1pass/
2intended failures and green3pass/18assertions. Extracted expiry setup is shared
with holding variants; only9/10 additionally select it before wire output, with
no FIFO/hold/ack. New helper`71f7c8a7…a8795e9`, TS`9de94114…b73d902`;
main6f28/builderc6 are unchanged. Six fresh artifacts (1/4/9/10/12/13) prepare
sequentially in78.528s/754.8MiB/no swap. Parent verifies7input pins and all6static
x64 artifacts/recipe hashes.

Explicit component mode passes13tests/307assertions; ordinary empty cache
passes1source check with12explicit qualification skips. Stale recipe11pass/
2intended failures and malformed request1intended failure remain fail-closed.
TypeScript/whitespace pass. Other10variants are not compiled; no live protection
execution, requested127 preservation, retirement or native collision proof is
inferred. Spec/quality follow-up is pending before the independent-owner task.

Follow-up spec/quality review clears the9/10 correction at source/component
level only. Independent-owner foundation is now active: one fixed C owner plus
its no-fork parser/argument controls, using the existing fixed owner recipe.
The TS request may distinguish `helper-self-test` from `owner-self-test`; both
remain explicit private qualification modes, never native case/command selectors.
Ordinary tests must retain cold-cache independence.

No normal owner invocation or helper job may run in this foundation batch.
Live owner containment, all16native cases, actual old-source behavioral reds,
case9/10 complete-witness/actual127 proof, mutations, caller cause identity and
production behavioral repair remain open pending owner source review.

Owner foundation retains a missing-source red:1pass/1expected failure/
14qualification skips. The first owner compile stops on a redundant source
`#define _GNU_SOURCE` against the builder's existing`-D_GNU_SOURCE`, under
`-Werror`. Exact failed owner generation is42,190bytes,
`3fdb4e216c0ddf37702fe2cec3081a3acd34c99db6c5d1aff9c7cc262c88dc05`;
TS is`202f55fb…496d7`. `OWNER_FOUNDATION_BLOCKED.json` and the original
prepare log/source snapshots remain. No owner binary, parser control or normal
job ran in that generation.

`OWNER_GNU_CORRECTION_AUTHORIZATION.json` permits only removal of that one
redundant macro line, one corrected preparation in
`aerotui-collision-owner-prepare-gnu-2p1x.service`, and the planned no-fork
controls in`aerotui-collision-owner-controls-gnu-green-2p1x.service` if preparation
succeeds. Any unexpected failure stops for a new authorization. The original
failed unit retains exit1, MainPID0, empty ControlGroup and unset TasksCurrent;
its failed cache/lock are absent. The read-only inactive-only audit assertion
and its correction are separately retained; no test/build/service was retried
by that audit. Owner C is registered pending. Source/spec/quality review and
all live owner/containment evidence remain open.

The authorized macro-only correction removes20bytes, all other owner bytes
identical; new owner`dacf33d2…43267f` is42,170bytes. One corrected cold build
completes in11.953s/643.5MiB/no swap, producing static x64 ELF73,080bytes,
SHA256`f3ceca634fc81c70c3037f7644502a6b4321a6a1a39aa9509e3a9e08ebd7714b`.
Parent matches all9source pins, the full recipe/key and saved/cached ELF bytes.
The failed generation/log and failed unit state remain unchanged; both corrected
units have no remaining PID/cgroup/tasks (`OWNER_GNU_RESOURCE_AUDIT.json`).

Retained pure controls: owner3,594checks/0failures; ordinary cold2pass/
14qualification skips; explicit owner4pass/12helper skips/52assertions;
explicit helper14pass/2owner skips/308assertions; stale owner manifest2pass/
2intended failures/12skips; malformed request1intended failure. TypeScript
and whitespace checks pass in the recorded run. `OWNER_GNU_PARENT_AUDIT.json`
and`OWNER_GNU_FOUNDATION_SCOPE.json` preserve matching sources/artifacts/counts.
These are no-fork parser/argument controls, not live containment evidence.
Full owner-runtime SPEC review is active; QUALITY review follows only after
SPEC findings are resolved. No normal owner/helper invocation is authorized yet.

Full owner SPEC review holds on two validator gaps:

- Timeout cases6/7/14 accept a reason3 stop before native entry+timeout.
  Require stopped_at≥entry+timeout while retaining report publication strictly
  before that deadline. A complete early-stop/release/exit transcript must fail.
- OUTPUT relay sizes lack the native65,536-byte bounds and are not checked
  against FINISH drained. Require bounded sizes and drained⇒both sizes zero;
  zero relay sizes alone do not imply EOF/drained (case12 remains distinct).
  Case11 must retain cleanup-failed16 and native-terminal8; other fixed cases
  reject cleanup-failed16. Its valid synthetic fixture must model those actual
  flags, rather than omitting cleanup-failed.

The native65,536-byte Relay capacity, helper finish hook and unchanged deadline
condition confirm these invariants. Corrections are confined to owner
validation/synthetic fixtures. Retain the3594-control generation/artifact and
first failing generation, add focused no-fork behavioral reds before validator
changes, then rebuild once for green. No ABI, helper, native-main, timing,
ownership predicate or protocol relaxation is authorized. QUALITY and normal
owner jobs remain pending after SPEC re-review.

Owner validator correction retains behavioral component reds, not merely source
ordering: tests-only generation`5b7bbbeb…28e02d6` keeps the prior validators and
returns70 with3,605passed/10named failures. Failures cover three early timeout
transcripts, two over-cap relays, two nonempty-but-drained relays, missing
case11 cleanup/terminal flags and unexpected ordinary cleanup. Eleven new
positive/boundary controls also pass in that red generation.

The separate minimal validator patch produces owner`1aa3f50b…3eaf8e`,
77,016-byte static x64 ELF`5d19f779…6ebdb8`; green has3,615passed/0failed.
Runtime body and TS remain byte-identical. Red and green cold compiles complete
in11.741s/633.2MiB and12.334s/628.1MiB respectively; original, tests-only red
and corrected generations remain. Parent matches9source pins, both static ELF
hashes and full recipe keys; all three new units have no remaining resources.

Recorded ordinary cold2pass/14skips, owner mode4pass/12skips/52assertions,
helper mode14pass/2skips/308assertions and stale/malformed rejection controls
remain intact. TypeScript/whitespace pass in the recorded run. Evidence is in
`OWNER_VALIDATOR_SCOPE.json`, the three separated source diffs and
`OWNER_VALIDATOR_PARENT_AUDIT.json`. SPEC re-review is active; independent
QUALITY and all normal jobs remain pending.

SPEC re-review (`ses_e133deaf6ffeOE8gDfiP2o4mUY`, GPT-6.1 Sol) clears both
validator corrections in`1aa3f50b…3eaf8e`; no new concrete SPEC regression is
found in that correction. Independent QUALITY review of the complete current
owner runtime/parser/TS is active in`ses_e1330e66bffeIVSv7DD4lm0p3H`.
This is source/component review only. Live ownership, actual wait/EOF/ECHILD,
old-source collision reds and normal-job authorization remain pending.

Full QUALITY review (`ses_e1330e66bffeIVSv7DD4lm0p3H`) holds on three
source-backed owner defects:

1. Case11 may consume the full errno report, then complete its already-terminal
   cleanup-failed path after actual root reap/output EOF without another exec
   read. Its missing private exec-EOF observation must not invalidate that
   otherwise complete trace. This exception cannot waive report-byte/status/
   cleanup-flag/release witnesses, actual helper wait/ECHILD or outer EOF gates.
2. Release currently qualifies using a timestamp sampled before procfs lookup
   and FIFO write. Add an observed post-successful-write monotonic upper bound,
   retain it in the owner report, and check it against stop+250ms (ordinary
   holds) or complete cleanup-receipt+250ms (case11). A pre-write timestamp
   cannot substitute for successful delivery within that bound.
3. The owner must explicitly install SIGCHLD's default disposition with empty
   mask/cleared flags before fork, rejecting setup failure before creating a
   child. Inherited SIG_IGN/SA_NOCLDWAIT otherwise discard direct-helper status.

Correction design/control scope is under follow-up review. No normal jobs or
new test entrypoints are authorized by these findings. Full-source generations
and existing component reds/greens remain; later controlled scheduling and
inherited-disposition launchers must not be conflated with synthetic evidence.

QUALITY follow-up clears focused corrections with one release-bound adjustment:
sample completion **after successful96-byte write and closure of the sole FIFO
writer**, because the root waits for FIFO EOF before accepting RELEASE. Retain
the existing wire timestamp separately from this private owner completion
observation. Use completion time at both failure-latch and final qualification;
a delay before writing or between write and closure must reject at≥250ms.
Capture the case11 cleanup baseline at the receipt read boundary that observes
its complete bytes, not a later parsing/decision timestamp.

The existing exact self-test may additionally exercise the shared pre-fork
signal-setup function under SIG_IGN and SA_NOCLDWAIT without forking. Save/
restore original dispositions on every control path; check relevant SIGCHLD
semantics rather than requiring every kernel/libc-returned flag to be zero.
Count kernel-disposition checks separately from synthetic parser/clock controls.
No new binary purpose, normal job, runtime fault selector or CLI entry is added.
Focused TDD is authorized; complete corrected source still needs re-review.
Actual scheduling/inherited-disposition child-wait controls remain later live
gates after source/component clearance.

The three QUALITY corrections now retain separated extraction/test/fix diffs.
The tests-only red generation preserves the old predicates after documented
behavior-preserving extractions:3,646synthetic passes/15named failures and
0signal passes/2failures, child exit70. Four source-wiring checks also fail.
Green owner`5e473567…82c50f` is55,222bytes; static x64 ELF83,064bytes,
SHA256`e0003699f0307b430f052aff8ddba17fd6359007e83ae59d77260fbec64973d9`.
Recorded green has3,661synthetic passes/0failures, separately2real no-fork
signal-control passes/0failures, and4source-wiring passes/32assertions.

Parent matches9current input pins, all pinned logs and red/green static ELF/
recipe identities; focused controls are identical between red and green.
XEC encoding and actual ownership-completion predicate remain unchanged.
Red/green cold compiles take12.300s/654.6MiB and12.348s/645.9MiB, no swap;
all three new units have no remaining resources. TS and the other8inputs are
unchanged. Recorded ordinary cold2pass/14skips, owner4pass/12skips/52assertions,
helper14pass/2skips/308assertions, stale/malformed rejection, TypeScript and
whitespace results retain their expected outcomes.

`OWNER_QUALITY_SCOPE.json` and`OWNER_QUALITY_PARENT_AUDIT.json` record the
component boundary: completion-gap controls are synthetic, signal controls
use no children, source-wiring controls prove code order only. No normal jobs,
actual inherited-disposition waits, scheduling regression, FIFO containment,
live failed exec or native behavioral repair has run. SPEC re-review of the
corrected source is active before independent QUALITY re-review.

SPEC re-review clears the three QUALITY corrections in`5e473567…82c50f`,
including the case11-only missing exec-EOF exception, post-close completion/
read-boundary baseline and pre-fork signal setup. Prior validator requirements
remain intact. The independent QUALITY reviewer is now rechecking the complete
corrected source and focused evidence. No source/component clearance is a
substitute for the pending controlled scheduling, inherited-child wait and
actual ownership/EOF evidence.

Independent QUALITY re-review clears owner`5e473567…82c50f` at source/component
scope with no new concrete findings. All three QUALITY findings and prior SPEC
findings are resolved at that scope. This does not qualify actual scheduling,
inherited-disposition consuming waits, normal FIFO/helper execution, live
failed execs, ECHILD, containment or the release matrix.

### Next execution batch — preparation only

No repository source changes or binary execution in this batch:

1. Recompute current full recipes for the six retained helper artifacts
   (cases1/4/9/10/12/13); verify source/artifact/static ELF identities.
2. Prepare cases2/3/5/6/7 sequentially in
   `aerotui-collision-remaining-a-prepare-2p1x.service`.
3. Prepare cases8/11/14/15/16 sequentially in
   `aerotui-collision-remaining-b-prepare-2p1x.service`.
4. Prepare the unchanged finite fixture through its existing API in
   `aerotui-collision-finite-fixture-prepare-2p1x.service`; reuse a matching cache
   entry if present, but validate its full current recipe/hash.
5. Pin all16 helper manifests/ELFs, reviewed owner83,064-byte artifact and
   finite fixture with the same9current source inputs before timed launch.

Each preparation unit retains the existing2GiB/no-swap/CPU200%/TasksMax320/
125s bounds, one compiler at a time,110s cancellation and120s outer timeout.
Preserve all old generations and any unexpected failure; no unchanged failed
service retry. Preparation supplies neither execution nor containment evidence.
Only after preparation/audit may a separately bounded first native baseline be
authorized; no helper/owner normal invocation is part of these preparation units.

### First timed native baseline — gated on preparation audit

Run only fixed case1`clean-exit7` first, in a new private0700 workspace under
this collision stage. Do not batch a failure into subsequent cases.

- Recheck all prepared manifest/source/ELF identities, the frozen decoder and
  supervisor contract against retained pins before launching. Copy inputs/
  manifests into this run's evidence directory; no compilation in the timed run.
- Invoke exactly`OWNER exec-collision clean-exit7 HELPER1 FIXTURE`, using the
  reviewed owner and prepared fixed case1 helper/finite fixture. No injected
  signal disposition, pause, alternate command or new runtime selector.
- Use one new finite user unit,2GiB/no swap/CPU200%/TasksMax320, with a25s outer
  bound and12s caller capture timeout. The owner's own8/9/10s failure bounds are
  unchanged. Any external timeout/signal is failure evidence, not retirement.
- Preserve raw owner stdout/stderr/exit/signal and workspace files before
  parsing. Require one bounded report, owner exit0, witnessValid/
  qualificationMatch true, firstFailure0, actual helper wait0, actual outer
  ECHILD, adopted0, three EOFs, no stream errors and no backstop.
- Split the raw sections by their recorded bounded lengths; decode actual fd4
  bytes using the unchanged`SupervisorReceiptDecoder`. Require canonical
  ready/started/settled(exit7,reaped1,quiescent/drained true) and zero output.
  Check cached O/H/R identities against raw witnesses, not a fresh post-wait
  PID lookup. Read the fixture's retained`executed` marker as a separate
  execution witness; it is not a substitute for consuming waits/EOF.
- Preserve the absent root-failure witness and actual root wait7. Case1 has no
  errno capture/report/release acknowledgment and no claimed collision red.
- Recheck source/artifact pins and unit resource retirement. An unexpected
  result stops this baseline for diagnosis; never retry its unit unchanged or
  remove its workspace. Later ordinary exec/status baselines and held collision
  reds require this baseline's audited result.

Case11 same-turn completion, real delayed write/close rejection and inherited
SIGCHLD child-wait launchers remain separate controlled live tasks. Passing
case1 cannot qualify them or complete the matrix.

Preparation is complete: all16 helpers/current owner/finite fixture match
18static x64 ELF identities and full current recipes;9source pins are unchanged.
Remaining five-case batches take61.940s/736.6MiB and61.399s/748.4MiB; the
finite fixture cold build takes11.927s/716.1MiB, no swap. All three preparation
units are retired. Fixture is38,400bytes,
`9ba63d1b023e4403c27f083d72794a643083d09a2261f5400a3c55272d1e5ea0`.
`ALL_COLLISION_ARTIFACTS_PARENT_AUDIT.json` confirms saved/cache/static identities.

First live baseline`native-smoke-clean-exit7/` passes once in2.357ms caller
capture (49ms service,22.1MiB/no swap): owner0/helper0/actual root7, outer ECHILD,
adopted0, all three EOFs/no errors/backstop, unchanged inputs and matching
execution marker/cached identities. Frozen decoder accepts exact
ready/started/settled(exit7,reaped1,quiescent/drained true). Raw status/stdout/
stderr/receipts/workspace remain. The unit is retired; no post-wait PID lookup
or repeat occurred. This is clean execution evidence, not a collision red.

Next authorize only the four ordinary baselines2/3/15/16 in fresh private
per-case workspaces and one bounded unit
`aerotui-collision-ordinary-native-2p1x.service` (60s outer/65s service,
12s per owner capture, existing2GiB/no-swap/CPU200%/TasksMax320). Stop the fixed
sequence on any unexpected result, preserving it without retry. Require actual
127 for ENOENT/EACCES,126 for the separate setup-mask control, and127 with
permitted started for zero reported bytes; validate raw receipts with the frozen
decoder, actual waits/ECHILD/EOF and original errno/wire-byte witnesses
independently. No held STOP/timeout collision, scheduling fault, signal launcher
or native repair is included in this four-case batch.

### First contained old-source collision red — gated on ordinary baselines

After all four ordinary baselines pass their raw-input/wait/EOF audits, run
only fixed case4`stop-enoent` once in a fresh private workspace under
`native-stop-enoent-old-red/`, in new unit
`aerotui-collision-stop-enoent-old-red-2p1x.service`. Use the same reviewed owner,
prepared case4 helper, unchanged passive-only main, finite fixture and
frozen decoder; no compilation, wrapper edit or behavioral repair.

This is an explicitly expected negative native behavior, not a setup failure:

- Owner exit1 is acceptable only with witnessValid true, firstFailure0,
  actual direct-helper exit0, actual root exit127, actual outer ECHILD,
  adopted0, all three EOFs, no error/backstop/external termination.
- Require original kernel ENOENT2/exec phase1, full matching four report/read
  bytes, complete REPORT_WRITE before first native STOP2, valid RELEASE/
  RELEASE_SEEN/EXIT_REQUEST, unchanged native stopped_at, and actual
  post-writer-close completion within250ms of that native timestamp.
- Require actual consuming ROOT_WAIT(CLD_EXITED,127), count1, actual native
  ECHILD, quiescent/reaped/drained facts and final reason stop. No signal,
  independent expiry or KILL assistance can qualify.
- Preserve the exact old fd4 ready/settled(stop,exitCode127,reaped1) bytes,
  without started. The unchanged decoder must reject specifically the
  root-status-without-started/non-exec tuple, not JSON damage, truncation,
  missing terminal or an unrelated parser/setup error.
- The owner's qualificationMatch must be false because the old helper emits
  that invalid terminal and exits0 instead of refusing it after retirement.
  The runner may exit0 only after asserting all independently witnessed old
  defect facts; preserve owner exit1 separately.

An unexpected result stops for diagnosis with all files retained and no
unchanged-unit retry. Only an audited genuine behavioral red permits proceeding
to remaining old-source classes; it alone does not qualify malformed-report,
timeout, drainage, late-cleanup, caller identity or the eventual native repair.

Ordinary native baselines2/3/15/16 pass once with actual root exits127/127/
126/127, original errno2/13/22/2 and reported wire lengths4/4/4/0. Captures take
2.773/1.782/1.978/1.669ms; unit80ms/46.6MiB/no swap and is retired. Frozen
decoder accepts the three no-started exec settlements and the zero-wire
ready/started/exit127 boundary. Setup errno22 remains explicitly injected,
not an actual exec error; zero-wire started is not exec success.

Parent independently matches11current/frozen source pins,112retained evidence
files and18artifact copies, and cross-checks actual consuming root statuses/
capture bytes from raw96-byte witnesses. ECHILD/adopted0/three EOFs/no error/
backstop hold in all four. `native-ordinary-baselines/PARENT_AUDIT.json` retains
that read-only audit; no native runs were repeated. The first fixed case4 old-
source collision red is now active under its one-case authorization.

The first contained old-source red is reproduced once:
`native-stop-enoent-old-red/STOP_ENOENT_OLD_RED_SCOPE.json`. Original ENOENT2
is written/read as`02000000`, STOP remains first/final reason2, release
completes1ms after native stopped_at, ACK precedes EXIT_REQUEST, actual root
wait is exited127/count1. Helper exit0 follows native/outer ECHILD, adopted0
and three EOFs/no errors/backstop. Owner exit1 is retained separately from the
successful expected-red assertion.

Actual fd4 is exactly ready plus settled(stop,127), without started. Frozen
decoder rejects specifically the root-status-without-started/non-exec tuple.
Parent replays only the stored bytes (no native repeat), cross-checks raw
report/wait/release facts,11source/frozen pins and18artifact copies, and confirms
the unit retired. Capture3.804ms; no expiry/KILL/external termination assistance.
This qualifies the actual STOP/exec collision defect, not a native fix.

### Remaining old-source classes — no native edits

Run each remaining fixed case once, in fresh private per-case workspaces,
stopping all later work on any unexpected setup/ownership/parser result:

1. `aerotui-collision-held-old-reds-2p1x.service`: cases5/6/7/13/14. All require
   genuine invalid no-started settlements with helper0 and owner1, complete
   retirement/release facts; timeout cases require actual entry+1000ms expiry,
   not STOP. Actual127 for exec failures,126 for setup-mask controls.
2. `aerotui-collision-malformed-old-reds-2p1x.service`: cases8/9/10/12. Partial
   and split-oversized cases must expose invalid no-started/root-status output.
   First-read oversized case9 must expose false started despite observed five
   report bytes; its decoder may accept that syntactically valid transcript.
   Cases9/10 require complete report/exit witnesses and actual exit127 without
   signal/expiry/KILL assistance. Case12 requires the explicit real-EOF/injected
   EAGAIN witness, final transport/drained:false and invalid transcript even
   though the old helper itself exits70; it is not backpressure qualification.
3. `aerotui-collision-late-cleanup-old-control-2p1x.service`: case11, positive
   preservation control. Require ready+cleanup-failed only, unchanged stop
   cause/reaped0 at delivery, KILL-refusal witness after1s, receipt after3s,
   post-close release completion<250ms from receipt observation, then actual
   root127/helper0/owner0 retirement before outer+7s. Private exec EOF remains
   optional only under the reviewed case11 conditions.

Use prepared artifacts unchanged and the frozen decoder for all raw fd4 data.
Each owner capture retains12s timeout; outer/service bounds are90/95s for the
five-case held batch,60/65s for the four-case malformed batch and25/30s for the
single late control, with existing2GiB/no-swap/CPU200%/TasksMax320 limits.
No baseline/case4 repetition, compilation, caller migration, controlled signal/
scheduler wrapper or production repair is included. Independently review the
actual source/evidence correspondence before any native behavioral repair.

Independent GPT-6.1 Sol evidence review clears the scoped first case4 red:
actual invalid ABI tuple, consuming status/ECHILD, independent outer retirement,
runner false-accept boundaries and supplied source/artifact correspondence have
no concrete findings. Initial review access to the external evidence directory
was denied;85retained files were copied without native execution into
`.review/exec-collision-first-live-2p1x/`, where the reviewer inspected them.
No clearance was inferred from the access failure or from a summary alone.

The ten remaining old-source cases are now active in three sequential bounded
units under`native-remaining-old-source/`; completed baselines and case4 cannot
be repeated in that task. Native main, wrapper, owner, builder and decoder stay
unchanged. Minimal native repair remains gated on their actual outcomes and
independent review.

All ten remaining outcomes are retained once, completing the old-source
16-case matrix:6preservation controls and10genuine defect reds. Held cases
5/6/7/13/14 preserve expected STOP/timeout causes and actual127/126 statuses;
release completion delays are1/0/1/1/1ms. Timeout stops occur1004/1004/1003ms
after native entry, with reports before the deadline.

Partial case8 writes1byte then refuses the remaining3with EIO. Cases9/10 both
retain the full five-byte write and actual exit127: first-read5 then EOF yields
false started in9;4/1/EOF with libc requests4/5/5 yields the invalid no-started
tuple in10. Case12 retains one real stderr EOF→EAGAIN witness and invalid
final transport/drained:false output despite helper70. Case11 preserves the
sole cleanup-failed record, KILL refusal at stop+1004ms, cleanup observation
at+3011ms and same-millisecond post-close release completion, then actual
root127/helper0 retirement; its private exec EOF was observed in this run.

All new cases have consuming root/native ECHILD/direct helper waits/outer
ECHILD, adopted0, three EOFs, no output/errors/backstop/external termination.
The three units retire (3.124s/47.6MiB,1.082s/49.3MiB,3.080s/35.4MiB).
Parent cross-checks raw errno/report/read/status/release/flag facts,11current/
frozen pins and18artifact copies without native repetition. See
`native-remaining-old-source/PARENT_RAW_AUDIT.json` and
`OLD_SOURCE_MATRIX_SCOPE.json`. Workspace-readable evidence is copied to
`.review/exec-collision-old-matrix-2p1x/`; independent review is pending.

### Minimal repair details — pending evidence/design review, no code yet

Keep the selected ABI1 optionC and the existing first-stop, wait/discovery,
data drainage and queued-receipt budgets:

- Change only the internal`receipt()` return value to report whether its
  existing bounds check and copy actually enqueued bytes. Set a sticky
  `started_enqueued` only on that success; do not infer it from empty byte
  count, formatting, attempted enqueue or successful exec.
- Add sticky`exec_report_invalid` for oversized input, partial EOF and hard
  report-read errors. At EOF, invalid provenance cannot become clean zero-byte
  EOF or a valid ordinary full report. Actual zero-wire case16 remains clean.
- At the existing quiescent`terminal()` boundary, inspect the current final
  reason (including the already-assigned transport reason). If actual root
  status lacks a truthful started enqueue and cannot use a valid explicit exec
  failure, enqueue no settlement. Preserve reason/status/counts and signal/
  deadline accounting; do not call a new stop or fabricate cleanup-failed.
- Prefer the existing internal`protocol_exit` result bit for this terminal
  refusal. Mark the internal terminal disposition/time, but enqueue no frame;
  retain existing queued-receipt flushing/250ms handling and data-drain rules.
  The ordinary completed result becomes70 when refused, rather than returning
  early before queued frames receive their existing handling. Internal terminal
  state remains explicitly not evidence that a JSON terminal was enqueued.
- Already-emitted cleanup-failed bypasses this new terminal attempt as before;
  its later retirement and helper0 disposition remain unchanged.

Proposed focused regression support is a distinct fixed no-fork state/anonymous-
pipe test purpose, not a new native runtime case or selector:

- New`src/__tests__/fixtures/native-supervisor-exec-collision-state.c` includes
  the native implementation under a renamed main. Its sole literal self-test
  uses fixed static State storage, synthetic already-reaped metadata and private
  anonymous errno pipes; no fork, procfs, path opening or native job.
- Exercise actual`exec_status()`/`receipt()`/`terminal()` functions through
  observable queued bytes. In particular, force a failed started enqueue in a
  full synthetic queue, restore synthetic queue capacity, then require refusal
  rather than a fabricated started-backed settlement. Label this capacity
  restoration as a component probe, not a reachable runtime admission claim.
- Cover oversized5→EOF, partial1→EOF, final transport reason after full report,
  ordinary full report and clean zero-byte EOF. Do not read newly added private
  provenance fields; the same fixture must compile against old and repaired
  source, with retained behavioral reds before production edits.
- Pin source/included-main/compiler/standard flags under
  `test-only-exec-collision-state`, with fixed recipe/preparation APIs and no
  production CLI exposure. Any explicit TS qualification mode remains a strict
  private request-file opt-in; ordinary cold-cache tests must still skip it.

Review this test-purpose addition and refusal disposition before implementation.
Preserve the complete old builder/main/wrapper/owner/decoder/artifact generation.
New source/build recipes and the repaired production ELF require new measured
identities. No helper/owner witness ABI change, caller migration, executable
embedding, goal wrapper, commit or remote write is authorized by this draft.

### Evidence/design disposition and bounded implementation tasks

Independent review `ses_e1300002affeiWa0knj3Z0xDru` clears the retained old
matrix within finite-fixture scope and the above design for implementation
review. No GREEN acceptance follows. The explicit-exec exception must require
a complete **unpoisoned** report, not just `exec_size==4`. State controls must
initialize every descriptor sentinel and bound anonymous-pipe operations.

1. **State-control foundation (completed at reviewed component scope).**
   - Preserve all current sources, full18-artifact generation, manifests and
     old matrix references under a new exclusive `state-foundation-before/`.
   - Extend `src/__tests__/integration/native-supervisor-collision-build.test.ts`
     first with missing-API reds for
     `supervisorExecCollisionStateRecipe(target,stateSha,mainSha)` and
     `prepareSupervisorExecCollisionStateTest(target,signal)`.
   - Add only the fixed state purpose/recipe/preparation branch to
     `scripts/native-supervisor.ts`, with no production CLI selector, then
     retain API green. Pin both state fixture and included native main.
   - Add `src/__tests__/fixtures/native-supervisor-exec-collision-state.c`,
     accepting exactly `exec-collision-state-self-test`; reject all invalid
     argv before pipe/clock effects. Use one static State, initialize all fd
     fields/arrays to−1, and use bounded nonblocking anonymous pipes. No fork,
     path open, procfs, wait, production main or actual ownership operation.
   - Inspect queued bytes and existing refusal disposition only, never new
     provenance fields. Cover clean zero EOF/ordinary full report, earlier
     STOP/full report, malformed5→EOF and4+1→EOF, partial EOF, final transport,
     poisoned full-size exception and failed-started-enqueue queue restoration.
     Restore queue capacity only in the explicitly synthetic component probe.
   - Extend the strict private request with only `state-self-test`; absent
     ordinary runs skip all prepared groups without cache/build work. Validate
     full current manifest before invoking the fixed literal. Retain state
     behavioral reds against the unchanged old main, with positive controls
     distinguished from failures. Register the new source pending.
   - Review SPEC then QUALITY of this foundation before production edits.
2. **Minimal native repair (completed at reviewed source/component scope).**
   Apply only receipt success bookkeeping, sticky invalid-report provenance,
   final-reason representability refusal and `protocol_exit` completion result.
   Preserve first-stop clocks, queued flushing, discovery/waits/drainage and
   already-issued cleanup-failed. Run unchanged state controls GREEN, retain
   old/new source and measured production ELF identities, then source review.
3. **Repaired matrix and remaining controls (active: matching preparation).**
   Prepare new matching artifacts without overwriting old recipes/generations;
   execute all16 fixed cases, then planned mutations, truthful-enqueue faults,
   caller-cause identity and controlled inheritance/scheduling gates. Source/
   component or finite-fixture acceptance cannot close unrelated release gates.

All builds/tests have explicit per-command and outer timeouts. Foundation
preparation uses one compiler,125s service/120s outer/110s cancellation and
2GiB/no swap/CPU200%/TasksMax320. Pure controls use finite separate units;
expected API/component reds are asserted as such, while unexpected failures
retain their exact generation/service and stop for diagnosis. No unchanged
failed-service retry, source-generation overwrite or old native repetition.

State foundation has retained missing-API RED25pass/7fail, then API GREEN32pass
and ordinary cold3pass/16skips with empty cache. One cold compile produces the
47,224-byte static state ELF`18028c76…7f088d`, recipe`a3a45abf…352fd`,
against the unchanged old main. Its preparation unit exits1 **after** compile/
copy/source-pin checks because the evidence script requires the entire shared
cache to contain no locks/staging. A preexec lock and unattributed staging name
trigger that overbroad assertion. No behavioral/invalid-argv controls ran.

`STATE_FOUNDATION_PREPARE_PARENT_AUDIT.json` independently matches11source
snapshots, the static ELF/full recipe/cache copy and the state-specific lock's
absence; all three units are retired. The exact state compiler staging path
was not recorded. Origin/age of the preexec entries and global cache cleanliness
are not established; those entries are neither inspected nor modified.

The original failed log/script/scope remain unchanged. Explicit
`STATE_FOUNDATION_CONTINUATION_AUTHORIZATION.json` permits only the first
remaining no-fork controls unit and timed TypeScript/whitespace checks, using
the existing artifact. No compilation, failed-service retry or source edit.
Unexpected control/setup failure stops again. Foundation review and production
repair remain pending.

The authorized first controls unit retains the intended old-source behavioral
RED:18passed/8named failures, child70/no signal. Clean zero-byte EOF and
ordinary full-report positives pass. Permanent TS records4pass/1expected
behavior failure/14skips; all8invalid argv vectors pass. Private stale-main
and bad-hash manifests each reject both state tests before returning a binary
path; malformed extra-key/unknown-mode requests reject before cache access.
These guard observations are not execution tracing.

One timed TypeScript check exits0 with empty output; whitespace audit passes.
The145ms/50MiB/no-swap controls unit is retired. No continuation source edit,
recompile, native job or failed-service retry occurred. Parent matches11current
and9protected pins, raw child streams/names, five branch records and current
artifact/manifest identity; original failed preparation history is unchanged.
See `STATE_FOUNDATION_CONTINUATION_SCOPE.json` and
`STATE_FOUNDATION_CONTROLS_PARENT_AUDIT.json`.

The workspace review packet is
`.review/exec-collision-state-foundation-2p1x/`. Independent foundation SPEC
review is active in `ses_e12d849c7ffebG794TQ5S2fH7V`; QUALITY follows only after
SPEC findings are resolved. Native main remains unchanged; these synthetic
metadata/pipe controls supply no native ownership or repaired-matrix proof.

Foundation SPEC review `ses_e12d849c7ffebG794TQ5S2fH7V` clears the four-file
diff with no concrete findings. Independent QUALITY review is active in
`ses_e12d6a99affeY2xgX3y60nnwCv`, covering fixture correctness/false-verdict
boundaries, build-purpose isolation and permanent opt-in tests. No production
edit is authorized pending that review; the retained18pass/8fail run is the
old-source component RED, not repaired-source GREEN.

Foundation QUALITY review `ses_e12d6a99affeY2xgX3y60nnwCv` clears the four-file
foundation with no actionable findings. Foundation task1 is complete at its
source/component scope; the compiler-staging qualification limitation remains
recorded, not reopened or erased.

### Native repair batch — source and component GREEN only

Only `native/xfoil-supervisor/main.c` may change in this batch:

- Preserve current11inputs, old/new builder-generation references, old state
  RED streams/artifact and prior production ELF before editing.
- Make `receipt()` return0 on its existing bounds failure and1 after copy;
  set a separate sticky `started_enqueued` only from that success.
- Set sticky `exec_report_invalid` on oversized input, partial EOF or hard read
  error. EOF may classify an ordinary explicit exec failure only when complete
  and unpoisoned; clean zero-byte EOF remains permitted.
- At the existing `terminal()` boundary, refuse a root status lacking truthful
  started enqueue unless the final reason is exec with complete, unpoisoned,
  completed explicit-error provenance. Set internal terminal/time/protocol_exit
  without a frame. The completed return includes protocol_exit in exit70.
- Do not alter observers, first-stop/reason precedence, grace/deadlines,
  discovery/waits, drainage, queued flushing or cleanup-failed preservation.
  Do not edit the reviewed state fixture to make it green.

Prepare exactly the repaired state artifact and default production artifact
in separate125s/120s/110s bounded units, one compiler at a time; snapshot inputs/
full recipe before each build. No helper/owner/fixture preparations or normal
jobs yet. Measure actual static ELF sizes/hashes rather than retaining the old
production identity by assumption.

One new finite controls unit runs the unchanged state self-test through its
permanent opt-in (expected26pass/0fail, plus8invalid argv), API controls,
ordinary cold skip, private stale/hash/malformed rejection, timed TypeScript
and whitespace checks. Preserve raw output before assertions. Unexpected
setup/build/control failure stops with the exact generation/unit retained;
there is no unchanged failed-service retry or unrelated-cache assertion.
Independent repaired-source SPEC then QUALITY review must clear before the
repaired16-case matrix. Component GREEN alone cannot qualify native ownership.

The minimal repair changes only native main from`6f28d38f…5b32e2` to
`d94d7064…43295bb`. The reviewed state fixture/permanent TS are unchanged:
retained OLD18pass/8fail becomes26pass/0fail. API32pass, ordinary cold3pass/
16skips/cache empty, state TS5pass/14skips plus8invalid argv and the four
stale/hash/malformed negative branches retain their prescribed outcomes.
TypeScript0/empty logs and whitespace checks pass in the recorded run.

New static state ELF is47,496bytes`03b2ea58…07b9a7`; production is39,992bytes
(+272), SHA256
`7ac7afc03f65e7f5616ed2b7a5570c1ba8b4ad367af90148cafe6afcc355d3e6`.
Production is not executed. State/production preparation units take11.256s/
682.6MiB and11.342s/678MiB, no swap; controls172ms/57.1MiB. All three units
are retired.

Parent matches13current inputs,99retained pre-edit files, both full recipe keys/
static ELF/cache copies and raw branch outcomes. Specific old-matrix scope
hashes were recorded by the implementer after editing; they also match the
earlier retained/reviewed workspace packet's scope bytes and stored pins.
The before-edit source/index/old state/default production snapshots remain.
Exact compiler-staging paths are still unrecorded; no global-cache assertion.

Evidence: `NATIVE_COLLISION_REPAIR_SCOPE.json`,
`NATIVE_COLLISION_REPAIR_PARENT_AUDIT.json`, and
`.review/exec-collision-native-repair-2p1x/`. Independent repaired-source SPEC
review is active in`ses_e12cd42c4ffeSnNFiU10DGCvNd`; QUALITY and the repaired
live matrix remain pending. These no-fork controls do not establish ownership.

Repaired-source SPEC review `ses_e12cd42c4ffeSnNFiU10DGCvNd` clears main
`d94d7064…43295bb` at source/component scope with no deviations. Independent
QUALITY review is active in `ses_e12cbe599ffeoOsL5RfgBTrPKS`. No repaired live
job or new helper/owner preparation is authorized while that review is pending.

### Next matching-artifact batch — gated on native QUALITY clearance

The current builder hash differs from the old live matrix generation. Even
unchanged owner/fixture sources need matching new recipe identities; never
combine old builder manifests with repaired helper artifacts.

After QUALITY clearance, prepare only the existing16 fixed collision helpers
in four sequential four-case units (IDs1–4,5–8,9–12,13–16), then the unchanged
owner and finite fixture in one sequential two-build unit. Preserve each
source/full recipe before compiling; use current pinned compiler/flags, one
compiler per unit,125s service/120s outer/110s cancellation and the existing
2GiB/no-swap/CPU200%/TasksMax320 bounds.

Retain a new artifact index alongside the old `ALL_COLLISION_ARTIFACTS.json`,
covering the16new helpers/current owner/current fixture plus the already-
measured repaired state/default artifacts (20total). Recompute complete recipe
keys and actual static ELF/cached/saved-copy identities; no inferred byte
identity for unchanged C and no old index overwrite. Preparation executes no
native job or component binary. Any unexpected failure stops subsequent units.
Only after this matching-generation audit may repaired native cases start.

Native QUALITY review `ses_e12cbe599ffeoOsL5RfgBTrPKS` clears repaired main
`d94d7064…43295bb` with no concrete findings at source/component scope.
Task2's implementation/GREEN/identity/source-review work is complete; runtime
ownership/matrix acceptance remains task3, not implied by that completion.

The matching-artifact preparation batch is now authorized in exactly five new
units: `aerotui-collision-repaired-prepare-a-2p1x.service` (IDs1–4), `…-b-…`
(5–8), `…-c-…` (9–12), `…-d-…` (13–16), then
`aerotui-collision-repaired-owner-fixture-prepare-2p1x.service`. All are
preparation-only and sequential. Save a distinct
`REPAIRED_COLLISION_ARTIFACTS.json`; never overwrite the old artifact index,
failed preparation history, state RED or old/repaired production artifacts.

### Repaired live matrix — gated on the new artifact audit

Use unchanged reviewed owner/helper instrumentation and frozen decoder, with
fresh0700 per-case workspaces and no compilation during timed execution.
Every case must independently establish actual root/helper waits, native/outer
ECHILD, adopted0, three EOFs, zero output/errors and no backstop/external
termination. Owner must exit0 with witnessValid/qualificationMatch true and
firstFailure0; helper70 alone is never a success oracle.

Execute once per repaired generation, stopping the sequence on unexpected
results, in six new bounded units:

1. Single clean-exit7 baseline (ID1),25s outer/30s service.
2. Ordinary IDs2/3/15/16,60s/65s.
3. Single STOP+ENOENT ID4,25s/30s.
4. Remaining held IDs5/6/7/13/14,90s/95s.
5. Malformed/drain IDs8/9/10/12,60s/65s.
6. Late cleanup ID11,25s/30s.

Per-owner capture remains12s/max65,536bytes, with existing unit memory/CPU/task
bounds. Preserve raw stdout/stderr/status/workspace bytes before assertions,
and recheck source/full20-artifact identities before/after each case. Source
generation and manifests are fixed throughout; old cases are not repeated.

The six preservation controls1/2/3/11/15/16 retain their original actual
statuses and canonical receipts/helper0. The ten repaired refusal cases4/5/6/
7/8/9/10/12/13/14 must instead emit **only ready**, no started/terminal, and
helper70 after actual retirement. Frozen decoder `push()` accepts those ready
bytes; `finish()` rejects exactly missing terminal receipt. This intentional
absence supplies no caller ownership proof. Do not accept the former semantic
root-status rejection or case9's former false-started transcript as GREEN.

All original errno/write/read/status/order/release witnesses remain required:
actual127 for exec failures,126 for setup controls; partial1→EOF only after
EOF; case9 five bytes→EOF; case10 four/one/EOF; timeout stops at/after native
entry+1000ms with earlier reports; post-close release<250ms from native stop
or case11's receipt observation; no expiry/signal/KILL assistance. Case12 still
requires real stderr EOF→injected EAGAIN/final transport/not-drained, not natural
backpressure. Case11 retains only ready+cleanup-failed, then actual retirement;
optional private exec EOF and normal timing do not qualify forced scheduling.

The repaired default production ELF remains unexecuted by these fixed-wrapper
jobs. A repaired matrix pass is finite-fixture evidence; mutations, caller cause
identity, controlled inheritance/scheduling and broader release gates remain.

Matching preparation is complete:18cold builds plus2already-prepared copies,
20static x64 ELF/full recipe/cache/manifest identities and13source snapshots
match. New index SHA256 is
`6dfd4824f17f1e64d3dda2591b77a10d5da7d40270d1803305522599ffc49df1`.
Owner/fixture bytes match predecessors by direct comparison while their current
builder recipe keys are new. Five units retire with no swap; their runtimes
are49.522/49.203/51.385/50.641/24.278s, peaks720.5/755.2/738.3/752.4/717MiB.
Parent independently audits all20artifacts/13pins and the unchanged old index:
`REPAIRED_COLLISION_ARTIFACTS_PARENT_AUDIT.json`.

The six-unit repaired matrix is now authorized under a fresh
`native-repaired-matrix/` prefix:
`aerotui-collision-repaired-clean-2p1x.service`,
`aerotui-collision-repaired-ordinary-2p1x.service`,
`aerotui-collision-repaired-stop-enoent-2p1x.service`,
`aerotui-collision-repaired-held-2p1x.service`,
`aerotui-collision-repaired-malformed-2p1x.service`, then
`aerotui-collision-repaired-late-2p1x.service`.
Each case executes once against the matching repaired generation, never by
reusing an old workspace. Any unexpected setup/assertion/ownership failure
halts all later cases/units without source correction or retry.

The repaired matrix retains16/16 expected outcomes, once per case. All owners
exit0; ten refusals emit only ready and helper70, six preservation controls
retain their valid transcripts/helper0. Actual root statuses remain7/127/126;
first/final reasons and syscall report/read shapes are preserved. Prompt
release-completion delays are0–1ms; case11's private exec EOF was observed.
All cases retain consuming root/helper waits, native/outer ECHILD, adopted0,
three EOFs, zero errors/output/backstop/external termination.

Parent raw audit independently matches16case records,13pins/20artifacts and
six retired units, and replays only stored fd4 bytes: six accepted terminals,
ten exact missing-terminal failures after accepted ready. No native repetition.
See `native-repaired-matrix/PARENT_RAW_AUDIT.json` and workspace packet
`.review/exec-collision-repaired-matrix-2p1x/`.
Independent evidence review is active in`ses_e12b91cb9ffevopy9BiIQ5V12e`.

While that read-only review runs, one separate bounded pure affected-check
unit may run the frozen protocol tests, pure build/API tests and security
inventory/docs tests. It must not compile or execute native helper/owner/
fixture artifacts; pre-aborted preparation controls remain pre-aborted.
Use a new65s service/60s outer bound and existing resource limits. Preserve
outputs/pins; an unexpected failure stops without retry. This is supplementary
regression evidence, not a replacement for matrix/mutation/caller controls.

Independent repaired-matrix review `ses_e12b91cb9ffevopy9BiIQ5V12e` clears the
16-class finite-fixture evidence with no concrete findings. Exact transcripts/
decoder dispositions, consuming waits/ECHILD/three EOFs, source/artifact binding
and no-error-laundering runner conditions match the selected repair. Hash
recomputation is supplied by the parent audits, not performed by the read-only
reviewer. No caller-positive proof, forced scheduling or wider release
qualification is inferred.

Supplementary pure affected checks pass126tests/2,281assertions across the
frozen protocol, pure build, collision API and security inventory/docs cohorts.
The separate unit takes166ms/78MiB/no swap and is retired; sources/test/inventory
pins are unchanged. No native artifact or compiler executes in that cohort.
Evidence is `affected-pure-checks/` with raw status/streams and `AUDIT.json`.

The next work remains design-only pending review: bounded mutation controls
and separate TypeScript caller original-cause identity/retained-admission
controls. Read-only investigations are active in
`ses_e12b5e714ffe6yMSaiiyS1gov0` and `ses_e12b53ae3ffe74RzxsFAwaoeCf`.
Do not repeat sealed escape/adopted2/helper-kill experiments to reproduce
negative evidence. Actual inherited-SIGCHLD child waits, delayed write/close
rejection and forced case11 same-turn/no-final-exec-read scheduling remain
distinct unfinished gates.

### Bounded mutation design — pending independent review

Read-only mutation investigation recommends exact private source mirrors using
the existing state preparation API. A new mutation build-purpose API adds scope
without a stronger oracle; executing a broadly syscall-substituted production
main would need a larger synthetic world and still would not prove ownership.
Prefer fixed copied mirrors, no production repository changes.

Preserve the reviewed172-line fixture/hash and all20-artifact/matrix records.
Construct one separately pinned **private** successor fixture from exact,
occurrence-counted additions to that copied source. Add only a fixture-local
`clock_gettime` substitution before including native main and five checks:

- STOP/full-report keeps first cause and timestamp.
- Timeout/full-report keeps first cause and timestamp.
- Initial exit may promote to timeout, but retains its first timestamp.

Use fixed monotonic times100,000ms at first stop and100,750ms for actual
pipe-backed report/EOF processing; repeat stop/synthetic-retirement calls at
later fixed times and check the same saved timestamp/cause. No sleep or new
production seam. Never inspect future/private provenance flags. All original
26checks remain in the identical successor bytes across the baseline and six
fixed copied-main mutants; expected baseline is31passes.

|Fixed private mutant|Fault|required behavioral rejection|
|---|---|---|
|old-invalid-settlement|Remove only terminal refusal guard|earlier-stop/full-report and malformed/transport refusal checks|
|false-started-after-bad-report|Remove poisoned-EOF branch|oversized-first false-started/refusal checks|
|first-cause-overwrite|Allow later non-exit stop to replace any earlier cause|STOP/timeout preservation checks|
|renewed-grace|Reassign stopped_at on already-stopping calls|deterministic saved-timestamp checks|
|unchecked-started-mark|Mark started after attempted rather than successful receipt copy|failed-enqueue/restored-capacity component check|
|full-size-only-exec-exception|Remove both exec_error and invalid-provenance requirements|poisoned-full-report explicit-exec exception check|

Removing only the final invalid-provenance check can survive because poisoned
EOF already suppresses exec_error. Do not claim that redundant-check survivor
is a behavioral kill; the combined weakened exception above is the fixed
negative. A compile/setup/timeout failure is never a mutation kill.

All mutation edits live only in new private mirrors under this stage, with
fixed source-layout paths, preserved original bytes, exact transformation
descriptors/diffs and full fixture/main/builder/compiler recipe identities.
Copy the already-verified compiler archive into each private cache; no download
or shared-cache cleanup. At most seven cold builds, sequential one per bounded
unit, and one no-fork invocation per resulting binary. Invalid CLI selection
must still reject before pipe/clock effects. No native matrix or owner job.

Premature-owner-exit is **not** covered by the state fixture, which never
executes production main's finish branch. A supplementary fixed copied source
mutation removing the successful-finish quiet gate can be rejected by a
hash-pinned source-wiring assertion; compare unchanged ownership functions/
finish predicates to retained predecessor bytes and enumerate the repair's
permitted result-bit difference. That is source-wiring evidence only.
Sealed helper-kill/adopted2 controls demonstrate the predecessor escape hazard,
not a fresh early-return mutant on this generation. Do not rerun them, silently
substitute them, or mark the fresh runtime premature-exit gate complete.

No mutation implementation or execution is authorized until this bounded
design is reviewed. Caller cause-identity design is still being investigated
separately; neither task closes controlled inheritance/scheduling gates.

### Caller original-cause control design — pending independent review

Read-only investigation identifies an existing caller boundary in
`src/__tests__/fixtures/native-supervisor-case.ts`: `onPrepared` rejection
reaches its real first-error latch, requests STOP and closes admission.
`NativeFixtureOwnershipError.cause`, `record.firstCause`, actual exit/close/
EOF/lease observations and retained reservation stats expose the required
identity/disposition checks without changing that caller.

The collision wrapper cannot be substituted directly into this caller: its
LAUNCH/private-file/argv contract differs. Pure stream injection would need a
new spawn/identity seam; mocked lifecycle plus replayed receipt bytes has the
same gap. Prefer a distinct fixed **no-fork ready-only responder** and the
existing caller/channels, with an explicitly limited caller-boundary claim.

Proposed source/test:
`src/__tests__/fixtures/native-supervisor-caller-ready-only.c` and
`src/__tests__/integrations/native-supervisor-case-original-cause.test.ts`.
Add only a fixed responder recipe/preparation purpose in the builder, pinning
its source/compiler/flags. No arbitrary commands, production CLI selector,
caller API/decoder/channel/output changes, or existing fixture changes.
Preserve the complete repaired matrix/source/artifact generation before any
builder edit; its old recipes remain historical, never rewritten as current.

Responder grammar is exactly the caller's ordinary argv with ABI1, timeout3000,
inactivity0, a fixed inert absolute target token and literal echo. It never
opens or executes that target, forks, or reads collision/private witnesses.
Emit canonical ready on fd4, wait for exactly STOP plus control closure under
an independent finite deadline, then write bounded fixed stdout/stderr sentinels
and exit70. Unexpected START/control bytes, setup failure or expiry must have a
distinct failure disposition and cannot qualify. Bound nonblocking control/
output operations and EINTR attempts; no general runtime fault selector.
Review this new responder source before valid caller jobs execute.

Two separately owned caller cases use an original frozen null-prototype reason
and a frozen object with throwing toString. In `onPrepared`, attach child/lease
closure observations, validate `requirePreTerminalCaseInjection(context)`,
then throw that exact reason. Require actual ownership-error rejection with
both `.cause` and `.record.firstCause` identical by `===` to the original.

Observe the actual decoder via narrowly scoped **call-through** spies:
retain raw bytes from `push()` and the decoder/error thrown by the caller's
`finish()` at receipt EOF. Exact ready-only bytes and the real missing-terminal
secondary error are required; repeating finish on that same instance must
throw the identical secondary error without replacing either primary identity.
Do not rely on `onReceipt` alone: its observer awaits preflight, which the
pre-START failure rejects. Restore spies after bounded retirement on every path.
An output-consume call-through observation may establish rejection/no output
publication; never replace the consumer with a mock result.

Require exit70/no signal, actual child close, rawEndBits7/no premature/error
bits/transportComplete, no delivered terminal, `lost` disposition and retained
workspace/record/channel identity. Await all ten lease-wrapper closures and
`record.retired`; after parent-resource retirement stats remain exactly
activeReservations1/admissionClosedtrue/retainedRecords1. A subsequent request
must reject admission before invoking its provider. No zero-listener claim.

Permanent tests must skip prepared jobs by default and reject malformed/stale
private opt-in requests/manifests before binary invocation; no ordinary test
build/download prerequisite. Retain missing-purpose/API controls before builder
implementation. Separate later disposable controls must detect cause overwrite,
exit70 treated as proof, released retained credit, and non-ready-only transcript;
never mutate the frozen production decoder or add runtime fault selectors.

This tests caller-initiated STOP → ready-only/exit70 through real channels/
process events. It is **not** an actual native STOP/exec race, production
AbortSignal integration, helper descendant proof, unpublished timeout recovery,
production admission/storage/shutdown migration or SEC closure.
Mutation implementation is sequenced before any responder builder edit so
its private mirrors use one frozen builder generation.

Independent design review is active in`ses_e12ae3863ffe3WM135qDssqG7A` for
the six component mutations/private clock successor and the separate fixed
caller responder/identity tests. Either design may be held independently.
No source edit, new preparation or control execution is authorized by the
design drafts themselves.

Design review `ses_e12ae3863ffe3WM135qDssqG7A` clears both bounded designs
within their stated component/caller boundaries. For caller implementation,
child-end lease wrappers are already closed after `releaseChildEnds()` before
`onPrepared`: assert those five closures, and attach waits only to wrappers
not yet closed. Ten unconditional newly attached close waits would hang.
Retain that distinction; no listener-count simplification.

### Authorized mutation implementation/execution batch

Create only a new private `component-mutations/` evidence tree; repository
main, fixture, builder and all13pins remain unchanged. Pin original sources/
matrix/artifact references before creating the private clock successor and
six occurrence-counted copied-main variants. Use the identical31-check fixture
bytes in all seven mirrors, copying the verified compiler archive locally.

Exactly seven new sequential units are authorized:
`aerotui-collision-mutation-baseline-2p1x.service`,
`aerotui-collision-mutation-old-settlement-2p1x.service`,
`aerotui-collision-mutation-false-started-2p1x.service`,
`aerotui-collision-mutation-first-cause-2p1x.service`,
`aerotui-collision-mutation-renewed-grace-2p1x.service`,
`aerotui-collision-mutation-unchecked-started-2p1x.service`,
`aerotui-collision-mutation-size-exception-2p1x.service`.
Each unit performs one existing-API state build, then one fixed no-fork
self-test under2s timeout; baseline also checks fixed invalid argv. Use the
existing125s service/120s outer/110s compiler cancellation and resource limits.

Require baseline31pass/0fail. Each mutant must compile and reach named
behavioral failures, exit70/no signal/no SETUP error. Save actual complete
failure-name sets, not just the anticipated minimum. No unexpected failure
may be corrected/retried or followed by later units without diagnosis.
Separate quiet-gate source-wiring positive/negative assertions and unchanged
ownership-function comparisons remain supplemental only; do not compile or
execute a premature-exit native mutant. The runtime gate remains open.

Retain exact successor/transformation/source/artifact/recipe/raw results for
independent implementation/evidence review. No caller-builder edit or responder
job is part of this mutation batch.

### Subsequent caller foundation — still gated on mutation review

After the mutation evidence review, the caller foundation may touch only:

- `scripts/native-supervisor.ts`: fixed
  `supervisorCallerReadyOnlyRecipe(target,responderSha256)` and
  `prepareSupervisorCallerReadyOnlyTest(target,signal)` under
  `test-only-caller-ready-only`, fixed source/cache purpose and standard flags.
  No included-main identity is implied: this responder does not include main.
- New `src/__tests__/fixtures/native-supervisor-caller-ready-only.c`.
- New pure API tests
  `src/__tests__/integration/native-supervisor-caller-ready-only-build.test.ts`.
- New opt-in caller tests
  `src/__tests__/integrations/native-supervisor-case-original-cause.test.ts`.

Before builder edits preserve the complete current13-source/20-artifact/
repaired-matrix generation. New caller purposes have new builder identities;
do not rewrite earlier indexes or make unchanged-current-pins claims about
their historical generation afterward.

Foundation TDD starts with missing-API tests: exact responder purpose/source/
compiler/flags, no selector or included main, strict hash identity, Linux
targets, unsupported/prototype targets and exact pre-abort identity before I/O.
Then implement only the fixed API branch and the reviewed responder/test
source. Ordinary tests check source presence and skip prepared jobs without
cache/build/download work.

Use a separate strict private `native-caller-cause-request.json`: exactly
format1 plus mode `ready-only-original-cause`, uid-owned0700cwd and regular
0600/nlink1/≤256-byte request with NOFOLLOW/fstat identity validation. The
request supplies no artifact path or arbitrary case. Resolve the exact current
recipe/manifest/hash before running the fixed responder argv; ordinary
collision-request modes and existing collision tests remain unchanged.

The responder accepts only argc10 and literal caller argv:
`--abi 1 --timeout-ms 3000 --inactivity-ms 0 -- /aerotui-test/never-executed echo`.
Invalid argv returns70 silently before clocks/descriptors. Valid setup/control/
expiry failures use distinct non70 codes. A3s independent absolute monotonic
deadline covers ready write, STOP/EOF collection and fixed sentinel writes;
all descriptors used are nonblocking and syscall/EINTR attempts are bounded.
It creates no files/children and never opens or executes the inert target.

The active caller test group is serial and contains the two original-reason
cases plus fixed invalid argv. Spies call the original decoder/output methods;
closures accommodate already-closed child wrappers. Each case awaits actual
child/remaining-wrapper closure and parent retirement before restoring spies.
Code/source review precedes the first valid caller execution. Preparation and
invalid-argv controls, caller jobs and disposable negatives receive separate
finite unit authorizations; none are authorized by this future foundation
outline while mutation work is running.

Mutation construction generation1 stops before any build/unit/execution:
its broad final-string matcher counts29names instead of25, including four
reason literals exec/exit/stop/timeout. Partial successor and exact failed
script/diff/scope are preserved under`component-mutations/`; no behavioral
mutation result follows from that assertion failure.

Parent `CONSTRUCTION_MATCHER_PARENT_AUDIT.json` identifies25unique names only
in check/expect_receipts/expect_refusal calls:20original unique names plus
five additions,31runtime checks. All13repository pins remain unchanged.
The correction must constrain call matching, not increase the expected count
or accept reason strings as failure names.

Explicit `CONSTRUCTION_CONTINUATION_AUTHORIZATION.json` permits one new
`component-mutations-generation2/` construction, with the same successor C
SHA256`335552b6…612d` and unchanged mutation definitions. The seven first-use
unit names gain`-g2-2p1x.service`; no failed unit exists or is retried.
Preserve generation1 and run only the already-reviewed bounded baseline/six
no-fork mutants after successful corrected construction. Any unexpected
failure stops again; repository/main/builder and caller work remain unchanged.

### Mutation generation2 results — implementation/evidence review pending

The corrected construction preserves the exact generation1 successor C bytes
`335552b67784b2cca74c436ad2ddcf15dbcc731095e8d0ed30c758fece90612d`.
Baseline passes31/31; eight invalid-argv controls pass. All six private mutants
compile and reach their required named behavioral failures, exit70/no signal:

|Private mutant|Pass / fail|
|---|---:|
|old-invalid-settlement|24 / 7|
|false-started-after-bad-report|29 / 2|
|first-cause-overwrite|26 / 5|
|renewed-grace|28 / 3|
|unchecked-started-mark|30 / 1|
|full-size-only-exec-exception|30 / 1|

No compile/setup/timeout failure is counted as a behavioral kill. Full failure
sets, recipes, artifacts, raw streams and seven retired units are retained in
`component-mutations-generation2/COMPONENT_MUTATION_SCOPE.json`, SHA256
`d2825edaff1737d74d7bc726624b26f75e8e781816f020430775921baad526ac`.
Parent `PARENT_AUDIT.json` matches reversible successor additions, exact main
transformations, seven static artifact/cache/recipe identities and raw outcomes.
All13repository pins,20historical artifacts,583references, git index and failed
generation1 remain unchanged. The parent audit repeats no native execution.

The independent-review packet is
`.review/exec-collision-component-mutations-2p1x/`. Mutation acceptance and
caller-builder changes remain gated on its implementation/evidence review.
Quiet-gate checks are source-wiring evidence only; fresh premature-owner-exit
runtime qualification remains open. Controlled inheritance/scheduling, caller
identity and broader release/security/scientific/student gates remain open.

Independent mutation implementation/evidence review is active in
`ses_e1296bd56ffeyGu5hxkGv3Qptb`. It must check successor/transformation/oracle/
raw-result correspondence, not infer acceptance from failure counts alone.
Caller foundation remains gated until that review clears.

Mutation review `ses_e1296bd56ffeyGu5hxkGv3Qptb` clears the six private
component faults and successor implementation/evidence with no concrete
findings. Baseline31/0 and mutant failure sets correspond; generation1 remains
construction failure and quiet-gate evidence remains source-only. This closes
the six component-mutation checks, not fresh premature-owner-exit runtime
qualification or the other remaining gates.

### Caller foundation authorization — source and pure checks only

The four-file caller foundation listed above is now active. Preserve the
current13-source/20-artifact/repaired-matrix/mutation generations and git index
before editing the builder; only that builder and the three new caller source/
test files may change. Parent registers new files pending in the security
inventory. Existing caller/injection/protocol/channels/output/native sources
and old tests remain unchanged.

Use these first-use finite units, with existing2GiB/no-swap/CPU200%/TasksMax320/
KillModecontrol-group/TimeoutStopSec5 limits and exact pinned Bun:

1. `aerotui-caller-foundation-api-red-2p1x.service`,30s service/25s outer:
   new pure API tests against the unchanged builder must retain missing-API
   assertion failures before implementation. No native invocation or build.
2. `aerotui-caller-foundation-pure-green-2p1x.service`,65s/60s:
   after minimal foundation implementation, run new API tests plus existing
   pure build/collision API controls, ordinary caller opt-out in an empty-cache
   private source mirror, and malformed/absent-manifest request negatives.
   No preparation call except invalid/pre-aborted guards, no native binary.
3. One separately timed90s TypeScript check and targeted whitespace audit.

The new responder and call-through tests must implement the cleared design,
including already-closed child wrappers, real secondary protocol-error identity
and retained credit/evidence/admission after retirement. Strict fixed opt-in
supplies no artifact path. Baseline source checks pass and prepared tests skip
without cache activity in ordinary runs. Missing/stale proof rejects before
`owner.run()` invokes its provider.

Preserve raw outputs/status and current inputs before assertions. Unexpected
failure stops further work with exact generation/unit retained; no correction/
retry without diagnosis and separate authorization. No responder compilation,
invalid-argv binary execution or valid caller job is authorized in this batch.
Independent foundation SPEC then QUALITY review must precede those later
separately bounded operations. No production cancellation/caller migration.

Foundation implementation is active in `ses_e12934f13ffenaj9Y2ve6z8Rup`.
The three new source/test paths are registered pending in the security
inventory; this registration is not security acceptance. The worker owns only
the fixed builder branch, responder and two new test files. Parent records
review/evidence dispositions; no valid caller execution is authorized yet.

Caller API RED retains0pass/8missing-function failures against the unchanged
builder. UnitA then exits1 because its evidence runner compares optional
`Bun.spawnSync.signalCode` with null; normal-exit status omits that undefined
field. Bun's installed `SyncSubprocess` type declares `signalCode?: string`.
This is a post-test aggregation failure, not an unexpected API/test failure.
No builder/responder implementation, compilation or native invocation occurred.

Parent `caller-foundation/API_RED_PARENT_AUDIT.json` matches all eight raw
missing-function failures,13pins/106preserved copies and the retired unit.
`BLOCKED.json`, original runner/status/streams and failed unit remain intact.
Explicit `CONTINUATION_AUTHORIZATION.json` permits the unexecuted source work
and first pure-GREEN unit without repeating RED or retrying UnitA. New runners
normalize absent signal fields while rejecting actual signals/timeouts/output
limits, with pure disposition controls. The native/source-review gates and
all original work bounds remain unchanged.

The four caller files are implemented, but pure-GREEN UnitB has not run.
Private mirror construction stops when its regex treats the adapter generator's
embedded `import("./${NATIVE_TARGETS[target].file}")` text as a dependency.
Failed construction script/trace/status and exact four-file source snapshots
remain in `caller-foundation/continuation/`; this is not a test or native result.
Current builder is`1ddac0f7…536af8`; earlier artifact indexes still describe the
preserved historical builder generation.

Parent syntax-aware import scanning confirms ten actual caller runtime source
files and excludes that generated adapter text. Pure controls include actual
static and dynamic relative imports while excluding template-embedded text;
no project module or native artifact executes. See
`continuation/IMPORT_CLOSURE_PARENT_AUDIT.json`.
Explicit `IMPORT_CLOSURE_CONTINUATION_AUTHORIZATION.json` permits a distinct
`continuation2/` mirror generation using `Bun.Transpiler.scanImports`, then the
first UnitB and timed checks. All four implementation files remain hash-fixed;
original RED and both failed evidence generations stay unchanged. Compilation,
valid caller execution and source review remain pending.

Caller pure UnitB passes50tests/254assertions, ordinary cold1pass/3skips and
four expected malformed/missing/stale proof rejections. UnitB is retired.
The following typecheck exits1 with one TS2769: matcher equality checks do
not narrow callback-populated `actualExit` from its optional type. Whitespace
and all native operations remain unrun. Original scope/logs stay preserved.

Parent `TYPECHECK_PARENT_AUDIT.json` matches raw outcomes and the sole
diagnostic. `TYPECHECK_CONTINUATION_AUTHORIZATION.json` permits only an explicit
missing-exit guard after bounded retirement, without a cast/non-null assertion
or weakened expected-value checks. A new `continuation3/` generation receives
one90s typecheck, changed caller cold/guard pure checks in first-use
`aerotui-caller-foundation-narrowing-pure-2p1x.service`, and whitespace audit.
Builder/responder/API/caller/protocol sources otherwise remain fixed.

Parent inserts exactly the explicit missing-exit guard; the prior test bytes
are recoverable by removing that one line. Verification worker runs only the
corrected generation's authorized checks. Independent source SPEC review is
active in`ses_e12812fb8ffe4Rb3PJ2UavWx0R` against
`.review/caller-ready-only-foundation-2p1x/`; source remains fixed during both
read-only review and verification. QUALITY follows SPEC, and no native operation
is authorized yet.

Post-guard verification passes:90s-bounded TypeScript exits0 with empty logs;
ordinary cold1pass/3skips, all four request/manifest guards reject as prescribed,
and targeted whitespace passes. The new pure unit is retired. Parent
`CALLER_FOUNDATION_PARENT_AUDIT.json` matches four current source pins,
12unchanged historical pins,106preserved copies,20historical artifact/cache
identities and git index; no test/native execution is repeated by that audit.
All three prior failures remain retained.

Foundation SPEC review`ses_e12812fb8ffe4Rb3PJ2UavWx0R` clears source scope
with no concrete findings. Independent QUALITY review is active in
`ses_e127e0364ffeAgbw03fg3CRS3n`; fresh verification is included as a separate
supplement under`.review/caller-ready-only-foundation-2p1x/verification/`.
Native compilation, responder parser/deadline/error-path controls, both caller
identity cases and disposable negatives remain unexecuted.

### Next responder preparation and controls — gated on QUALITY

After foundation QUALITY clears, prepare exactly the fixed standalone responder
through `prepareSupervisorCallerReadyOnlyTest`, preserving all current source/
full recipe identities before the call and the actual static ELF/manifest/cache
copy afterward. Use one125s service/120s outer/110s cancellation unit, pinned
cached compiler and standard resource limits. No default helper, collision
helper, owner, fixture or state preparation is included. Exact compiler staging
cleanup remains unproved unless an attributable path is recorded.

Before the two caller-identity jobs, finite responder controls must exercise:

|Control|Expected exit / bytes|
|---|---|
|Eight fixed invalid argv vectors|70, no stdout/stderr/files; no valid protocol|
|Exact STOP then actual control EOF|70, exact ready and both fixed sentinels|
|START instead of STOP|72, ready only, no sentinels|
|STOP plus extra byte|72, ready only, no sentinels|
|Partial STOP then control EOF|72, ready only, no sentinels|
|Exact STOP but control held open|73 after fixed deadline, no sentinels|
|No STOP and control held open|73 after fixed deadline, no sentinels|
|Valid argv with receipt descriptor absent|71 setup failure, no protocol success|

Each control uses fixed literal argv, fresh private workspace, bounded capture
and actual direct-child exit/close; no forked descendants or supervisor ownership
claim exists. Write/control-close events are recorded separately; fragmented
parent writes do not prove a particular native read split. No sleeps, loops
that repeat tests, source fault selector, private collision witness or arbitrary
target execution. Backstop/signal/timeout/error is an unexpected failed control,
not a passing substitute. Raw bytes/status precede assertions.

Those source-fixed controls and preparation receive first-use unit IDs and
separate authorization only after QUALITY. Actual caller jobs then run the
unchanged serial tests against the matching prepared responder. Cause-overwrite/
exit70-proof/credit-release/wrong-transcript disposable negatives remain a later
separately preserved generation, not runtime selectors on this responder.

Foundation QUALITY review`ses_e127e0364ffeAgbw03fg3CRS3n` clears the four-file
source/pure-evidence scope with no concrete findings. The caller foundation is
complete at that scope only; no responder runtime correctness is implied.

### Authorized responder preparation — no execution

One first-use unit is now authorized:
`aerotui-caller-ready-only-prepare-2p1x.service`,125s service/120s outer/
110s cancellation with the existing resource limits. Prepare only the fixed
responder via its reviewed API; preserve current source/full recipe before the
call and static ELF/manifest/cache identity afterward under a new
`caller-ready-only-prepared/` prefix. Do not rebuild or execute any old artifact.
No source changes, downloads, unrelated-cache inspection or cleanup.

The worker may construct the fixed direct-child control harness in a separate
evidence-only prefix, but not launch it yet. Parent must audit the prepared
generation and control harness before assigning the finite execution unit.
Any preparation/setup failure retains the exact generation/unit and stops.

Standalone preparation succeeds once:8,400-byte static ELF, SHA256
`791f8228339a6e99cb474d8fa1801d8401920db44bd8cbb7596d0d8537e2ce2c`,
recipe key`26633696…7f04b0`. Unit13.810s/853.1MiB/no swap retires with no
remaining PID/cgroup. Parent `PARENT_PREPARATION_AUDIT.json` matches the full
recipe/static ELF/cache/manifest and2,673protected files. Exact compiler staging
cleanup is still unproved. No native executable has run.

The worker constructs only an evidence-local fixed control harness next, under
`caller-ready-only-controls-draft/`; source and prepared artifact stay fixed.
Construction/syntax scanning is not runtime qualification. Parent harness
audit remains required before any responder/control or caller job launches.

The unexecuted draft harness is constructed with a fixed15-case catalog,
8invalid argv plus7direct controls. Runner SHA256 is
`b3cdf18e60134c2eaa5dc434ef11c2a15f16298435d19ca37efba22afc992318`;
source-data syntax scan passes, but no runtime behavior is qualified.
Parent identifies an unnecessary `process.env` enumeration guard at lines541–542;
it must be removed before execution under the no-environment-inspection
constraint. Explicit launcher whitelist records suffice; do not enumerate or
inspect runtime environment variables.

Independent pre-execution harness review is active in
`ses_e12694405ffeNPn8D4TidvLqpq` against
`.review/caller-responder-controls-2p1x/`. Original draft remains unchanged
pending findings; no harness import/evaluation, service, control or caller job
is authorized yet.

Harness review`ses_e12694405ffeNPn8D4TidvLqpq` identifies only the prohibited
environment enumeration, with all other paths conditionally ready. Parent
preserves the original draft and creates`caller-ready-only-controls-reviewed/`,
removing exactly the two environment-access lines plus changing the evidence
input-directory metadata. `REVIEW_CORRECTION_AUDIT.json` confirms every other
harness gate and catalog/generation byte unchanged,20current source pins and
the matching artifact. Corrected runner SHA256:
`718401bef1f31a07718cd331e681ca7a410454cce88f1d35de26066ed4932c6b`.
No native invocation has occurred.

### Authorized fixed responder controls

One first-use `aerotui-caller-ready-only-controls-2p1x.service` is authorized,
35s service/30s outer with the existing2GiB/no-swap/CPU200%/TasksMax320/
KillModecontrol-group/TimeoutStopSec5 limits. Launch only the hash-fixed
corrected runner with exact pinned Bun and explicit env-i whitelist.
Its fixed15controls execute once each under the existing2s invalid-argv/5s
direct-child backstops. Capture bytes/status/events before judgments and
require actual exit/close/EOF where specified; no safety signal or timeout
qualifies. Stop all later controls on an unexpected failure without correction
or retry. No source edit, preparation, old matrix repetition or caller job.

Retain first-use authorization/runner/generation identities before launch,
raw unit output/status and exact retirement audit afterward. Runtime output
is exclusively`caller-ready-only-controls/`; historical artifacts, failures,
draft and corrected source generations remain unchanged. Actual caller
identity jobs remain separately gated on these outcomes and parent audit.

### Subsequent actual caller identity jobs — pending controls audit

After the15responder controls and their parent raw audit clear, run only the
two existing serial identity tests against the matching prepared responder.
Use a fresh0700qualification cwd with the exact0600private request. The Bun
test-name filter selects the shared literal
`actual caller retains original cause after ready-only exit70 and parent retirement`;
it must not repeat the eight invalid-argv executions already owned by the
control batch. Record actual matched test counts rather than assuming skipped
source/filter counts.

One separately authorized35s service/30s outer unit may execute that fixed file
once, with per-test10s and child/retirement deadlines unchanged. No preparation,
test source changes, transport injection seam or production caller is included.
Require both original reason kinds, actual child exit/close/raw EOF facts,
primary/secondary identity, no output publication and retained credit/evidence/
closed admission after parent-resource retirement. Preserve original source/
recipe generation and raw output before assertions. Any unexpected result
stops without fix/retry or automatic disposable-negative execution.

### Responder control execution blocked at13 — no retry

The first controls unit stops after13invocations. Eight invalid argv and four
direct controls have passing judgments. `stop-held-open` instead emits both
sentinels and exits70 at10.808343ms, rather than expiry73 after3s. The harness
records no parent control-end request and wrapper writableEnded/destroyed false
at actual child exit; it destroys that wrapper only afterward. Receipt EOF/
close is missing, so its5s safety backstop fires without sending a signal.
Neither early70 nor child-close is accepted as a substitute for the required
deadline/EOF facts.

The no-STOP-held-open and absent-fd4 controls, plus all caller jobs, remain
unlaunched. Failed unit exits1,5.362s/256.5MiB/no swap, then retires. Raw status,
all stream bytes and ordered events remain under`caller-ready-only-controls/`;
wrapper failure/scope/unit logs and parent`PARENT_FAILURE_AUDIT.json` remain
under`caller-ready-only-controls-launch/`. Parent matches13raw outcomes,
20source pins,2,673protected references and the unchanged prepared artifact.
No native repeat or source correction occurs.

JavaScript wrapper flags do not establish actual kernel write-end lifetime.
The retained run lacks a child read-syscall witness; do not attribute a C or
Bun defect without further evidence. Read-only investigation in
`ses_e1260f247ffeXMgsYiSzoqE88J` compares Bun extra-stdio semantics and existing
owned channels. No new diagnostic execution, service retry, last-two control
execution or caller job is authorized while that diagnosis is pending.

Read-only diagnosis identifies two unsupported harness assumptions in the
fetched Bun1.3.14tag: extra `"pipe"` descriptors use `NetModule.connect({fd})`,
whose no-pauseOnConnect path schedules resume; extra pipes are not included
in child-close accounting. The tag has not been independently bound to the
installed binary. Neither finding physically explains both the early fd3 EOF
branch and missing fd4 wrapper EOF; no C/Bun defect or transport fix is proven.
Existing owned channels use a distinct explicitly retained-endpoint handoff,
but switching to them is not automatically qualification.

### Diagnostic construction only — one traced held-STOP probe

Prepare an evidence-only single-case probe under a new
`caller-ready-only-fd-trace-draft/` prefix. Keep the responder source/ELF/argv,
parent Bun binary, empty child environment and the reviewed direct-capture
function unchanged. Select only held-STOP; do not replay the prior12controls,
execute the last2controls or launch caller jobs. No transport replacement,
forced GC, C instrumentation or production/source modification.

The proposed future diagnostic traces parent/runtime threads/child from spawn
through retirement with installed strace7.3, descriptor identities and relevant
descriptor/process/network operations. Use one trace file capped at8MiB by
RLIMIT_FSIZE, explicit trace-string limits, the existing2GiB/no-swap/CPU/task
bounds and a20s service/15s outer deadline. Capture child read(3) bytes/zero
return, descriptor creation/dup/close/shutdown/reuse, fd4 identities, and actual
wait/exit records. Do not enumerate environments or trace unrelated processes.
Large historical-hash audits belong outside the traced parent.

This is diagnostic observation, not repaired control acceptance. Tracing can
alter scheduling; non-reproduction leaves the original cause/gate unresolved.
Original failures/generations remain untouched. Parent must audit the probe
source and exact trace command before a separate first-use execution
authorization; construction does not authorize running it.

Parent audits the unexecuted probe: direct-capture function remains exactly
10,304bytes/SHA256`9ecc3d3c…5e2b88`; only output metadata and diagnostic main
differ. Exactly one direct call, no old judgment/history-milestone calls inside
the traced parent. All20source pins,2,870protected references and six installed
tool binary identities match. The small responder ELF/source identity checks
still occur inside; installed-tool and historical bulk hashes stay outside.

`PARENT_PROBE_AUDIT.json` and `EXECUTION_AUTHORIZATION.json` now authorize one
first-use`aerotui-caller-ready-only-fd-trace-2p1x.service` with the exact
`COMMAND_TEMPLATE.json` argv,20s service/15s outer/8MiB single trace cap and
existing resource limits. Probe SHA256:
`79380d9e22b9492265b59c701c71d357a82ac8cf5e36c997a4ee63745e752ad5`.
This is one newly instrumented diagnostic, not a retry of the failed control
unit, replay of15controls or transport fix. Save raw trace/status before
interpretation and audit final tracer status/cap and retired resources.
No last-two controls, caller jobs, source changes or automatic second probe.
Reproduction and non-reproduction both leave qualification false pending
descriptor-identity syscall analysis.

The single traced observation does not reproduce the original signature:
child reads5STOP bytes, then EAGAIN, polls to expiry and exits73 at3.008s.
Receipt kernel EOF and consuming wait73 are retained; no signal/backstop.
Trace175,213bytes, SHA256
`0c30bb94b7e09d4d8dda3c0b2233dff2b013585aaab410b10f95aae72f05040b`;
unit3.042s/16.1MiB/no swap, retired. No second probe or caller job.

Parent `PARENT_TRACE_AUDIT.json` matches raw read3/exit/close/wait records:
native exit_group73 is trace line609, parent control endpoint close line628,
consuming wait4 line638. JavaScript wrapper finish/close precedes its child-exit
callback despite kernel close following native exit. Therefore the old
`controlFinishedBeforeExit`/`controlClosedBeforeExit` predicates cannot establish
native exit ordering. This is a demonstrated oracle limitation, not a physical
explanation or fix for the original premature70/missing-EOF event.

### Owned-transport qualification proposal — review only

Preserve the failed extra-`"pipe"` generation and unresolved cause separately.
Do not repeat it until a future change is evidence-grounded. The actual fixture
caller already uses explicit `createSupervisorChannels()` endpoints, not that
extra-pipe construction path. A new evidence-local direct-control generation
may instead qualify the responder through that exact existing transport,
without changing the channel factory, caller, decoder, C or builder.

Proposed generation runs the seven direct controls once on owned endpoints;
the eight byte-identical invalid-argv outcomes remain retained parser evidence,
not automatically rerun. Keep all ready/sentinel/status/deadline/actual EOF/
child wait/parent-wrapper closure and empty-workspace gates. Retain all ten
endpoints through the lease, pass the five child endpoints to spawn, then use
the existing releaseChildEnds handoff; attach observations before release.
Omit inherited fd4 only in the fixed setup-negative case.

Replace invalid JavaScript-callback-order proxies with actual kernel-identity
trace evidence for held-control lifetime. The proposed seven-case generation
is traced once under a single8MiB cap and35s/30s unit; record exact socket
identities, child read3/poll/exit, receipt EOF and consuming wait. Require no
parent peer-writer close/shutdown before native exit for both held cases;
never infer that from wrapper flags. Actual callbacks/closures remain required
as separate parent-resource facts. Trace coverage/cap completeness is itself
a qualification gate. Historical bulk hashes stay outside the tracer.

This is proposed qualification of the transport the caller actually uses,
not a claim that owned channels fix the unresolved extra-pipe anomaly.
All current caller-identity jobs stay held until reviewed implementation and
these scoped runtime controls clear. No construction or execution of this new
generation is authorized by this proposal alone; independent review follows.

Independent trace-evidence/owned-transport design review is active in
`ses_e12481ad2ffe10inxNWkdytrVI`, using workspace packet
`.review/caller-fd-trace-2p1x/`. It must assess the kernel-lifetime oracle
replacement and preserved failure boundaries before any new harness is built.

Review`ses_e12481ad2ffe10inxNWkdytrVI` independently clears the diagnostic
trace within its scope and confirms the medium-severity callback-order oracle
defect. The owned-transport design is cleared for construction only, with all
listed handoff, actual EOF, endpoint-identity/alias/thread, consuming-wait and
bounded-disposal requirements retained. Original early70 remains unexplained.

### Authorized owned-control source construction only

Create a new evidence-only`caller-ready-only-owned-controls-draft/` harness
for exactly seven fixed direct controls; reuse the unchanged channel factory
and all ten explicitly retained lease endpoints. Observe each endpoint before
handoff, await five child-wrapper closures through releaseChildEnds, and send
control only after both handoff and canonical ready. Do not use null
child.stdout/stdio getters or alter the factory/client half-open settings.

Retain the existing exact status/bytes/EOF/deadline/resource/disposal gates;
record JS callback order without treating it as native ordering. Runtime-local
results are provisional. Complete trace/cap audit of endpoint identities,
aliases/shared FD tables, child reads/polls/native exits, receipt EOF and actual
consuming waits is mandatory before acceptance. Both held cases must have no
child read0 or premature parent peer-writer close/shutdown.

Construct the future35s/30s/8MiB trace command and preservation metadata, but
do not launch it or call the channel factory during construction. No app source,
responder, builder, decoder or caller change; no invalid-argv/native replay.
Keep the old failed harness/cause and stored trace regression counterexample.
Implementation review precedes any new execution.

The source-only owned-control draft is constructed: seven fixed direct cases,
runner SHA256
`da27733ead8a1e4db97c489727e35032d65d42c307ae55f80825cfa64a6503b2`.
Source-data syntax scan exits0; no module import/evaluation, factory call,
native execution, test, build or service occurred.

Independent implementation review is active in
`ses_e1238d444ffe6Gvm7hscO9CBpR` against
`.review/caller-owned-controls-2p1x/`. Parent matching-generation audit
`caller-ready-only-owned-controls-parent-audit/GENERATION_AUDIT.json` matches
the review packet/draft,20source pins,2,930protected references, six installed
tool binaries, full recipe and saved/cache static ELF/manifest. Runtime prefix
is absent. This audit grants no execution or qualification; review and separate
first-use authorization remain required.

Implementation review`ses_e1238d444ffe6Gvm7hscO9CBpR` clears SOURCE scope
with no concrete findings. Parent generation audit matches the exact reviewed
runner and proposed command; no source correction is needed.

### Authorized seven owned-channel controls — provisional runtime only

`caller-ready-only-owned-controls-parent-audit/EXECUTION_AUTHORIZATION.json`
authorizes one first-use
`aerotui-caller-ready-only-owned-controls-2p1x.service`, executing the unchanged
command-template argv:35s service/30s outer,2GiB/no swap/CPU200%/TasksMax320,
KillModecontrol-group/TimeoutStopSec5, one8MiB-capped identity trace.
Do not rewrite the historical template's`executionAuthorized:false` field.
The distinct authorization supplies permission for this one run only.

Before launch, match the runner/catalog/generation/tool identities, all
protected histories/index/21artifact generations outside the tracer, and
require the runtime prefix and unit to be first-use. Preserve all raw trace/
unit bytes/status before judgments. Stop remaining cases on any unexpected
outcome without correction or retry. No invalid-argv replay, caller jobs,
disposable negatives, source edits, compilation or preparation is included.

Runtime-local`qualified:false; kernelAuditPending:true` remain mandatory.
Only subsequent complete trace/cap/EOF/consuming-wait/endpoint-lifetime/
absent-fd4/resource audits can qualify this transport scope. The original
extra-pipe anomaly remains unresolved.

Execution worker`ses_e12363a08ffepJuML4BGg04GYb` owns only the first-use
launch records and seven-case runtime evidence. It must preserve the raw final
trace and provisional qualification fields; parent/independent kernel audit
and any later caller-identity authorization remain separate.

### Owned-channel runtime retained — kernel qualification held

The seven controls execute once with matching local results:
70/72/72/72/73/73/71. Unit exits0,6.167s/22.1MiB/no swap and retires with
MainPID0/empty cgroup/tasks unset. Full trace994,828bytes, SHA256
`8fbd9829cd5c955fa83326d6a03d54160251d69005a21e7a96f6cddbc38f3f20`,
strictly below8MiB; all14observed TIDs terminate. Runtime-local fields remain
`qualified:false; kernelAuditPending:true`; no subsequent native job runs.

Independent raw-kernel review`ses_e1231031affe7rgHrYuO0wm243` identifies a
medium evidence blocker in positive-case output EOF. Parent stdout inode
58762309 receives34sentinel bytes at trace699 then closes702; stderr inode
58762313 receives34bytes703 then closes707. Neither endpoint has a subsequent
positive-length read/recv returning0. The JavaScript end events labelled
`actualEOF:true` do not establish those missing kernel observations. Preserve
the sentinels/local checks, but do not qualify the seven-control gate.

The review clears the other supplied kernel facts:35connected endpoint pairs,
inheritance/CLOEXEC/shared FD tables, no additional aliases/rights transfers/
shutdown, both held-reader/no-read0/peer-writer-lifetime gates, six inherited
receipt kernel EOFs, seven consuming waits and absent-fd4 F_GETFL=EBADF.
All12negative-case output EOFs are present. This is not proof of positive-case
sentinel loss or transport malfunction; HUP, close and JavaScript end remain
insufficient substitutes for the missing zero-return reads.

Parent`caller-ready-only-owned-controls-parent-audit/PARENT_RUNTIME_AUDIT.json`
freshly matches20source pins,2,930protected references,21artifact generations,
six tool binaries, git index and retired unit. It joins4,068complete syscalls,
checks all35pair mappings and independently rejects complete EOF qualification
on exactly`stop-eof:stdout` and`stop-eof:stderr`. The initial read-only audit
parser's whitespace-sensitive exit_group check failed; original script and
`AUDIT_PARSER_FAILURE.json` remain retained. Its separately preserved successor
changes only whitespace matching and exits0; it repeats no native execution.

Read-only observation-path investigation is active in
`ses_e122d73bfffeWxA2SE0PwiGK7d`. It may diagnose the payload/end/close boundary
and propose a bounded evidence-only observation, but no source correction,
control retry, new probe or caller job is authorized. The immutable seven-case
trace remains a regression counterexample to equating JavaScript end with
kernel read0; the original extra-pipe anomaly and all broader gates stay open.

Read-only investigation`ses_e122d73bfffeWxA2SE0PwiGK7d` identifies a
tag-source explanation for the observation gap: uSockets dispatches short
positive data, then a HUP-derived end callback without necessarily receiving
again. Bun's node socket end handler pushes null; that is not a positive-length
kernel zero witness. The tagged handler-scope/next-tick path can expose JS end
before native close, but may also defer it until afterward. Installed
source-to-binary correspondence and the live-FD window are not established.

Next design is pending user approval, not construction/execution authorization.
The first candidate adds exactly one synchronous count1 read per output inside
normal end, after retaining and checking the same socket/handle/FD identity.
Only actual0 would qualify; data, EAGAIN, EBADF, identity mismatch or synthetic/
teardown end would fail. Returned data must be retained, not discarded.
No alias, helper, factory/caller/responder change or whole-seven replay.
An earlier instance-local call-through push(null) ingress hook is an alternative
if the end boundary is too late; it is not an automatic fallback or authorized
change. Either requires a separate source generation and review, initially
limited to one positive control under later explicit execution bounds.

User approves the source-only successor and requests continued production-ready
execution without routine approval stops. The next bounded tasks are recorded
in`2026-11-18-caller-output-eof-witness-plan.md`: pure RED/GREEN and source review,
then one separately audited positive-only observation; the existing caller
identity jobs follow only after the combined kernel scope clears. No old
failure/service is retried and no publication/commit is authorized.

### Caller prerequisite completion and authorized local checkpoint

Subsequent owner permission allows local commits, actual-work Greptile review
and fixture-backed TREX setup, superseding earlier no-commit restrictions only.
No push, PR, merge or publication is authorized.

The EOF successor plan records the completed six-retained-negatives plus one
new positive kernel qualification and the two unchanged actual caller identity
tests:2pass/0fail,114assertions. No sealed native experiment is repeated.
The launcher's rejected `(pass)` parser aggregate remains beside the parent
raw-evidence acceptance. All pinned batches retire before the local commit.

Native foundation commit `e1c8fabce529162ddd2788dc6c7b116eda6142a9`
preserves source/artifact bytes; old index `9d20ef5d…1cab7` is archived and the
authorized new index is `1947ba7b…705103`. Do not rewrite old receipts or demand
their old hash from the live post-commit index.

Greptile review `d0c8a619-6aec-42c2-aa78-cf5a6f9fd7e1` fails remotely,
exit1/no findings. Its read-only show returns the same generic error. Retry
requires owner confirmation. TREX remains active/config-matched without rebuild;
no open PR exists for simulation. Production migration and all remaining native/
release gates stay open. Next: the four already-required disposable caller
negatives, with design/source review before execution.
