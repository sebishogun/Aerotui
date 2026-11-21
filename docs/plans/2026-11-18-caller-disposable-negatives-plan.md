# Caller disposable negatives implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Show that the unchanged caller-identity assertions reject the four
previously specified caller regressions without editing production or frozen
decoder/responder/transport sources.

**Architecture:** Build five independent source mirrors of committed
`e1c8fabc`: one byte-identical baseline and four occurrence-counted mutations of
the copied `src/__tests__/fixtures/native-supervisor-case.ts` only. Run existing
test bytes and the already prepared fixed responder, with private fresh
HOME/TMPDIR/application/request directories per unit. No compiler, preparation,
live solver, runtime fault selector or repository source change.

**Tech Stack:** Bun1.3.14, TypeScript, Python evidence launcher, owned Unix
channels, existing8,400-byte fixed ELF, bounded user systemd units.

## Design scope and alternatives

This elaborates the four controls already required by the reviewed collision
plan, not a production behavior change. Independent review precedes construction
and execution. The accepted original caller run remains immutable.

1. **Independent private mirrors (selected):** isolates changes and preserves the
   actual tests, decoder, native bytes and lifecycle. Requires a fresh mirror
   baseline to distinguish mutation kills from resolution/copy failures.
2. Prototype replacements/spies: cheaper, but replace the very caller/decoder
   behavior under qualification and can contaminate serial cases. Rejected.
3. New fault-selectable native responder: expands the frozen grammar/build scope
   and tests a different producer. Rejected for these caller-boundary controls.

The wrong-transcript control is explicitly a **private caller-to-decoder input
corruption**, not a claim that the unchanged native responder emitted new bytes
or that a synthetic started PID describes a real process.

## Task 1: Reconcile and pin the committed generation

- [x] Record actual caller pass evidence, local commit/index transition and exact
  Greptile failure without replaying completed controls.
- [x] Independent review of this design and the source anchors below.
- [x] Construct only a new `caller-disposable-negatives-source/` in the retained
  release-evidence stage. Preserve source bytes, complete import closure,
  occurrence-counted diffs, native artifact/recipe identities, unit argv and
  expected assertion locations before any test/module/factory execution.
- [ ] Parent/source review of the exact constructed generation and stop policy.

The stage is
`../release-evidence/xfoil-stop-exec-collision-20261118-2p1xv3rf/`.
Use the authorized current index hash `1947ba7b…705103`; also retain and verify
the archived predecessor index rather than modifying old pin records.
Protect all historical file references and21artifact generations, including
saved/cache/manifest/full-recipe bytes, plus source/tool identities. No broad
cache traversal or cleanup is needed. Repository documentation changes are
recorded separately from immutable source/artifact pins.

## Task 2: Construct five fixed, isolated mirrors

Each mirror contains the existing original-cause test and its complete local
import closure, including builder manifests and the responder source used by
the resolver. All files except the one copied caller are byte-identical to the
committed foundation. A regular-file copy of the prepared helper and manifest
occupies the matching mirror cache path. No symlink to source/cache is used.
The test's own strict request, recipe, source, ELF and hash checks remain intact.
No active build/preparation entry point is called.

|Mirror|Only intentional private caller change|Required rejecting assertion|
|---|---|---|
|baseline|None|Two tests pass,114assertions and both identity diagnostics|
|cause-overwrite|Assign `firstCause = error` on every `fail()` before the unchanged first-error gate|`.cause` or `.record.firstCause` differs from original at test187–188|
|exit70-proof|Replace `nativeProof` predicate with only actual helper exit70/no signal; keep the surrounding retirement gates|Task rejects the original cause rather than `NativeFixtureOwnershipError`, test180–181|
|released-credit|Call `reservation.release()` inside copied `retain(record)` after storing the record/closing admission|Post-retirement activeReservations becomes0 rather than1, test229–230|
|wrong-transcript|After real `stream.push(chunk)`, once a sole ready frame exists, push one fixed canonical started frame through that same unchanged decoder|Observed decoder-input bytes are not exact ready-only, test208–209|

For wrong-transcript, use the literal
`{"abi":1,"event":"started","pid":1}\n`; append only when
`frames.length === 1 && frames[0]?.event === "ready"`. The unchanged decoder
accepts the syntax but still rejects the missing terminal on finish. Its sticky
secondary error, native exit70, real sentinels and actual closures must remain.
Never count that synthetic PID as execution or ownership evidence.

The copied test bytes and other source files cannot be edited to force a red.
A syntax/import/setup/request/recipe/ELF/timeout/signal/retirement failure is not
a mutation kill. Each replacement must find exactly one frozen source anchor.

## Task 3: Review and authorize the bounded runtime generation

- [ ] Preserve all five diffs and full source/hash inventories; syntax-data
  scanning may not import/evaluate the copied module or call a factory.
- [ ] Review that each mutation reaches its target assertion without bypassing
  cleanup, introducing a second fault or loosening any baseline test.
- [ ] Record separate first-use execution authorization only after source review.

Each unit uses RuntimeMaxSec35, outer timeout30s, Bun per-test10000ms, bail1,
MemoryMax2G, swap0, CPUQuota200%, TasksMax320, KillModecontrol-group and
TimeoutStopSec5. The immutable test retains its8s task/6s retirement/8s final
retirement caps. Explicit env-i supplies only HOME/PATH/TERM/TMPDIR/AEROTUI_HOME
with **new per-unit** directories; no sealed HOME/TMPDIR is reused.

One baseline unit selects the existing shared literal original-cause test name
and may invoke the responder twice. Each of four later units selects only the
existing null-prototype test and may invoke it once: maximum six native
invocations total. Run baseline first, then mutants sequentially, never a watch
or retry loop. Any unexpected result stops all remaining units.

## Task 4: Retain runtime evidence and audit

- [ ] Baseline: require two actual pass names,114assertions, matching diagnostics,
  no other native job and normal retired unit.
- [ ] Each mutant: retain raw Bun failure/stack, selected name, targeted assertion
  mismatch and actual unit exit/closure/resource evidence. Treat only the
  predeclared assertion as a kill; no timeout/signal/setup failure qualifies.
- [ ] Preserve stdout/stderr/status before judging. Parse actual Bun `(pass)` /
  `(fail)` markers and observed filtered counts, not a guessed spelling/count.
- [ ] Audit all relevant source/artifact/history/index generations and actual
  MainPID0/empty cgroup/tasks unset after each unit. Preserve private workspaces
  and failed units/records; no correction/retry of a rejected generation.
- [ ] Independent result review and parent audit before marking this narrow
  mutation-control prerequisite complete.

No native premature-owner-exit/inherited-SIGCHLD/scheduling/compiler/resource
gate, production manager/wrapper migration, security finding or R0–R12 release
gate closes from this work. Greptile remains blocked at its recorded failed run;
no remote service retry is part of this plan.

## Construction authorization

Design review `ses_e117827deffeluDJIs30b3JtG0` finds no concrete issues and clears
construction only. It confirms the four targeted failure paths against the
current caller/test lines; actual reachability and counts remain unqualified.
Parent authorizes one new source prefix with five fixed mirrors and a proposed
launcher. No test/module/factory/native/compiler invocation is included.
Existing `.worktrees/full-release` remains the worktree; no new git worktree,
staging or commit may change this generation's index during the batch.

## Source generation1 held — prerequisite false-kill finding

The five mirrors are constructed with unchanged test bytes, four one-anchor
mutations, complete10-TS-file closure plus C/artifact inputs and143,466preserved
paths. Source seal `e169d436…3542f`; launcher `efbcbe43…a6d4`. No runtime,
factory, native or compiler invocation occurs. The unavailable Transpiler
`scanSync` attempt and successful source-data `scan` successor are both retained.

SPEC review `ses_e117827deffeluDJIs30b3JtG0` holds execution: matcher/stack
co-occurrence does not prove the native prerequisites. A pre-onPrepared identity
error can reach test180 in exit70-proof; an exit71 can reach test187 in
cause-overwrite before the immutable test's later native-status assertions.
Neither may count as a mutation kill. Preserve this entire unexecuted generation.

### Proposed correction — separate observed generation2

Keep tests, decoder, transport, responder and build inputs byte-identical.
Derive one **common observational copied-caller baseline**, then apply exactly
the same four mutation diffs to it. Record the common observer diff separately
from each single regression diff; do not call this new baseline byte-identical
to the original caller. This supersedes that premise above, not the preserved
unmodified caller baseline or its pass evidence.

The bounded common observer may:

- Retain real stdout/stderr/receipt ingress bytes in fixed-size initialized
  buffers before handoff, without replacing the existing readers or parser.
  Overflow/type mismatch makes evidence invalid; no retry, pause or new alias.
- Wrap the existing synchronous onPrepared invocation without changing its
  return/throw behavior. Catch and rethrow the exact object; retain that object
  only for reference comparisons. Record callback entry/throw and frozen
  null-prototype versus frozen own-toString shape without calling toString or
  serializing/coercing the reason.
- Emit one bounded, primitive-only observation in runOwnedCase's final path,
  after the existing disposition/retirement logic. A logger/observer failure
  cannot replace the original task result and makes the evidence unusable.
- Report actual helper exit70/no signal and close, exact native-ready-only
  ingress and both sentinels, raw end/error/premature bits, resources retired,
  all ten wrappers closed, and prepared-reason/first-cause reference comparison.
  The wrong-transcript mutation still changes only decoder input: its native
  ingress observation must remain exact ready-only. These are caller-event
  observations, not a new positive-length kernel EOF or descendant proof.

The launcher must require every common prerequisite before examining a target
failure. Require first-cause/prepared-reason identity except in cause-overwrite,
where the planned difference must be observed; inspect the expected received
value as well as the target matcher/stack. No arbitrary early Error qualifies.
Baseline retains its two successful original diagnostics plus valid observations.

Before implementing the judge correction, retain data-only RED cases against
the old judge: setup-error-at-test180 and exit71-at-test187 must both reject.
Then retain GREEN against the new pure judge, including missing/duplicate/
overflowed observations, each missing prerequisite, valid baseline/four-kill
samples and wrong received-value cases. Fixtures are explicitly synthetic judge
data, never native runtime evidence. Tests use explicit timeouts and new private
directories; no fixture/caller/native module is imported or evaluated.

Construction/pure checks require independent correction-design clearance.
Exact corrected observer/judge/mirror generation then needs SPEC and QUALITY
source reviews and a new execution authorization. No generation1 launch,
native test repetition, runtime correction/retry or frozen repository-source
change is authorized by this proposal.

Correction-design review `ses_e117827deffeluDJIs30b3JtG0` clears construction
and bounded pure-data checks only. Required refinements:

- Install data observations after the real capture's readers and before handoff.
  Preserve callback receiver, sync call/return and exact thrown value.
- Latch the actual outgoing rejection and its cause at the existing throw
  branches; finally-time firstCause alone is insufficient.
- Track secondary values actually received by `fail()` using bounded private
  reference storage. Cause-overwrite must match an observed secondary reference,
  not merely an Error name/message. Do not assume which async secondary wins.
- Reject malformed/unknown observation shapes, duplicate/missing records and
  each false prerequisite. Add pure cases for changed current-firstCause versus
  latched outgoing cause and unrelated same-name/message errors.

Parent authorizes only new `caller-disposable-negatives-source-v2/`
construction plus two first-use pure-data RED/GREEN units,20s service/15s outer,
2GiB/no swap/CPU200%/Tasks320/stop5. Each pure unit uses new private HOME/TMPDIR.
Native runtime prefixes for both generations remain absent; no native/factory/
compiler/module execution, staging or index change. Exact source reviews and
separate execution authorization remain required after the pure checks.

### Generation2 checkpoint

- [x] Construct common observed baseline and four separate one-anchor mutants;
  preserve all original test/non-caller source bytes and generation1.
- [x] Pure old-judge RED:0pass/2expected failures, each "RuntimeError not raised".
- [x] Pure corrected-judge GREEN:12pass/0fail,193assertions; both units retired.
- [x] Source/pure SPEC review `ses_e117827deffeluDJIs30b3JtG0` clears exact
  generation2, including outgoing-cause and secondary-reference provenance.
- [x] Parent `SOURCE_V2_GENERATION_AUDIT.json` matches212sealed files,
 143,621historical/gen1 paths, five unchanged test copies, common observer diff,
  four single-anchor mutants, current/archived index and raw pure results.
- [x] Independent source/pure QUALITY review
  `ses_e11519236ffed3kLMBlLkISg8T`.
- [ ] Separate exact-generation native execution authorization and retained
  baseline/four-mutant results.

Source seal:
`4ec019d2a4ed505eae2effc37a98119937ec2530aa57613b913f4097d2d549e8`;
launcher:
`dd2b74c29e575ed8c3defb2cbdd90d7219d23449988a27aa7ed2b46d8c880c48`.
The strict38-key judge rejects missing/duplicate/type/unknown-field and each
prerequisite failure, both reported false kills, inconsistent outgoing/current
cause references and unrelated same-name/message errors. Synthetic judge
samples establish no native behavior. All four generation1/2 native runtime
prefixes remain absent; no caller/factory/native/compiler execution occurs.

### Formatting hold after generation2 source reviews

QUALITY clears generation2 source/pure scope, with actual Bun formatting still
pending. Parent finds retained Bun1.3.14 `(0d9b296a)` output in
`../release-evidence/xfoil-compiler-cancel-20261117-gr_pvr5h/actual-compiler-old-red.log`:
lines19–29 contain a multiline received Error source/stack; line72 prints
`Expected constructor: [class SupervisorBuildCleanupError extends Error]`.
The generation2 judge requires a one-line Error and undecorated constructor
name. Do not launch generation2 with this known rejection risk.

A separate `caller-negative-format-calibration/` may run one new bounded
pure-data Bun unit: four intentional local assertion failures, one each for
null-prototype versus Error identity, null-prototype versus ownership class,
retained-credit object diff and ready-only versus ready+started string. No
fixture/caller/decoder/native imports, child spawning, factory, compiler or
scientific work. Use the pinned Bun,10s outer/15s service, per-test1000ms,
2GiB/no swap/CPU200%/Tasks320/stop5 and fresh five-variable private environment.
Retain raw four failures and unit retirement as presentation data only.
Generation2 remains sealed; any parser correction must be a separately
preserved source successor with pure RED/GREEN and exact source reviews before
native authorization.

Formatting calibration completes once:0pass/4expected failures/4assertions,
normal exit1,26ms/9.4MiB, retired. Source imports only bun:test and literal
values. It also establishes that the ready-versus-ready+started mismatch is a
multiline diff, not `Expected:`/`Received:` JSON strings. Native invocations0;
all sealed inputs/index/artifacts remain unchanged.

Authorize a separate `caller-disposable-negatives-source-v3/` parser successor:
all65 mirror files, common observer, four mutation diffs and native bytes must
remain identical to generation2. Only presentation parsing, namespace/command
paths and associated pure-data tests/evidence may change. Preserve generation2.

Retain calibrated-format pure RED against the generation2 judge before changing
the parser: rich received Error, decorated ownership constructor and multiline
receipt diff must demonstrate its false rejections; credit diff is a preserving
control. Correct only those finite presentation forms while retaining every
strict prerequisite/type/reference/target-stack gate. A rich Error's source/
stack display is presentation, never a substitute for secondary-reference
provenance. Receipt diff must represent exactly ready→ready+started(pid1);
wrong/extra/subtracted bytes and unrelated diff stanzas must reject.

One new pure RED and one new pure GREEN unit may run under20s service/15s outer
and the existing resource limits, with distinct first-use IDs and fresh private
environments. GREEN includes the complete prior pure cohort and calibrated
valid/invalid presentation samples. Adapted calibration sections are explicitly
synthetic caller-judge data; original raw calibration bytes remain retained.
Generation3 still requires exact source/pure SPEC+QUALITY reviews, parent audit
and separate native authorization. No actual caller/native/fixture/compiler job.

Generation3 retains pure RED1pass/3expected failures and GREEN20pass/
407assertions; all65 mirror files and observer/mutation diffs match generation2.
SPEC review `ses_e117827deffeluDJIs30b3JtG0` holds one presentation boundary:
requiring every Error stack frame to be a mirror application file rejects the
permitted helper-exit secondary with `node:events`/`node:child_process` frames.
The retained Bun log demonstrates those frames. Do not assume missing-terminal
must win over helper-exit in the cause-overwrite case.

Authorize a separate generation4 source/pure correction only: require the first
construction frame in the existing pinned application set and allow only
`node:events` and `node:child_process` as additional runtime paths. Unknown
application frames and false secondary-reference provenance must still reject.
Keep all65 mirrors/observer/four mutations unchanged. Pure RED has one newly
expected helper-exit-format rejection plus preserving unknown-app/provenance
controls; GREEN includes the complete preceding cohort and those controls.
Use two new first-use20s/15s pure units and fresh private environments, preserving
generation3. No native execution until exact SPEC+QUALITY, parent audit and
separate generation4 authorization.

Generation4 checkpoint: RED2pass/1expected helper-exit-format failure,
3assertions; GREEN25pass/0fail,413assertions including all prior407. Both pure
units retire. SPEC review `ses_e117827deffeluDJIs30b3JtG0` clears exact source/
pure scope. Parent `SOURCE_V4_GENERATION_AUDIT.json` matches245sealed files,
144,101protected paths, unchanged65mirrors/five diffs and full artifact records,
raw pure outcomes and actual retired units. All eight native prefixes remain
absent. QUALITY re-review `ses_e11519236ffed3kLMBlLkISg8T` is active.

Generation4 source seal:
`628e7628136f076b434e3c68518568eab17af87620052eeecec2885e9fd69b96`;
launcher:
`dc0163f1230a59d6c14a52fc1f3e3ac68da7b9da3320b2c3e174ec100cdbdd78`.
No native execution or production/kernel/descendant acceptance follows from
these source/pure checks.

### Architecture checkpoint — no generation4 runtime authorization

QUALITY review `ses_e11519236ffed3kLMBlLkISg8T` holds the stack parser:
its `re.findall` sees only parenthesized frames, so an unknown unparenthesized
`at /unlisted/application.ts:1:1` before/after the supported frames is ignored.
The strict unknown-frame rejection claim is therefore not established.
Generation4 remains sealed and unexecuted. No fifth incremental parser fix is
authorized at this checkpoint.

The recurring findings are in canonicalizing Bun diagnostic presentation, not
in the frozen caller tests or native responder. Proposed architecture change:
make structured caller observations the value/provenance authority and use the
immutable test's selected name/matcher/assertion location to identify the
regression. Retain strict native/injection/retirement/reference gates and
bounded raw diagnostic capture; do not treat a pretty-printed Error stack as
the ownership/value oracle. Any required decoder-input or outgoing-type facts
would be recorded directly rather than inferred from rendered strings.
This proposal requires an architecture decision and independent design review
before another source generation or test. No native execution, production
change, service retry or acceptance promotion is included.

### Owner decision: retain both deterministic validation paths

The owner requests keeping an evolving parser as the non-LLM path, not dropping
it in favor of LLM interpretation. Retain both structured caller evidence and
the text parser. This executable judge has no LLM dependency: model-assisted
review/explanation is separate and cannot invent missing native facts.
Neither path may bypass a failed native/injection/retirement/reference gate.

The generation4 finding's root cause is selective extraction rather than a
complete stack-line parser. Authorize a separate generation5 source/pure
successor implementing explicit frame records for every stack-frame line in
the owned received-Error region. Support the two ordinary finite forms:
`at function (source:line:column)` and `at source:line:column`; reject any other
stack-frame syntax instead of ignoring it. Separate the exact selected-test
assertion frame from construction frames, require its correct location, and
apply the existing ordered application/runtime allowlist to all remaining
frames. Apply complete enumeration to the legacy one-line Error presentation
as well as rich Error blocks. Unknown application/runtime paths before or after
the valid construction frame must reject.

Retain all65 mirrors/observer/four mutations and strict structured gates
unchanged. New pure RED demonstrates the four unknown unparenthesized
application/runtime-before/after false accepts against generation4, with a
valid-runtime preserving control. GREEN includes the full previous cohort,
supported unparenthesized known frames, malformed frames, duplicate/misplaced
assertion frames and unknown frames in both legacy/rich forms. Use two new
first-use20s/15s pure units with fresh private environments and existing resource
bounds. Preserve generation4. Exact source/pure SPEC+QUALITY reviews, parent
audit and a separate generation5 native authorization remain mandatory.

Generation5 checkpoint: pure RED1pass/4expected ignored-frame failures/
5assertions; GREEN36pass/0fail,522assertions including prior413. Both units
retire. SPEC review `ses_e117827deffeluDJIs30b3JtG0` clears exact source/pure
scope. Parent `SOURCE_V5_GENERATION_AUDIT.json` matches248sealed files,
144,347protected paths, all65mirrors/five diffs unchanged and the raw pure
outcomes/retired units. Final QUALITY review is active; all ten native prefixes
remain absent.

Generation5 source seal:
`ddae6512f199d01be3ab95a31af7eb8fbdc01deba7d2f427c405005d4a9f6eae`;
launcher:
`b7198a1a3c78a1431a690555b96e6445f69a67c9fed23555f8addad63735c144`.
Structured evidence and complete deterministic frame parsing remain mandatory;
no LLM runtime dependency, native qualification or production acceptance.

Generation5 QUALITY review `ses_e11519236ffed3kLMBlLkISg8T` clears exact
source/pure scope. Parent `GEN5_EXECUTION_AUTHORIZATION.json` now authorizes
only the five fixed first-use generation5 units once, unchanged reviewed
launcher/commands,35s/30s/Bun10s per unit and300s aggregate launcher bound.
Baseline selects two original tests; each mutant selects one null-prototype
test. Six remains a source-bound maximum, not a traced invocation count.
No original invalid-argv/control/escape/adopted2/helper-kill replay, source
change, compiler, retry or production migration is included. Stop on the first
unexpected outcome and preserve all prior generations/index/evidence.

### Generation5 runtime checkpoint — retained partial batch

- [x] Baseline accepted:2pass/0fail/114assertions and two matching diagnostics.
- [x] Cause-overwrite executed once and failed at immutable test187, exit1.
- [x] Both attempted units retired; no timeout or resource failure.
- [x] Launcher final audit matches248sealed files/144,347historical paths and
  pinned HEAD/index. Original rejected aggregate remains unchanged.
- [ ] Independent retained-evidence review and parent audit of cause-overwrite.
- [ ] Data-only judge successor and source/pure review, if retained evidence
  supports the scoped presentation correction.
- [ ] New exact authorization before any remaining native case.

The generation5 judge rejects the phrase `caller closure/retirement deadline`
inside Bun's numbered source excerpt as if it were an observed deadline error.
The mutant's bail-mode output also omits numeric pass/fail/assertion summaries.
Do not infer those counts, rerun baseline/cause-overwrite, modify the generation5
judge or rewrite the rejected verdict. Remaining `exit70-proof`,
`released-credit` and `wrong-transcript` units were never launched.

Owner temporarily prioritizes the source-checkout Python warning. Reconnection
is complete against the real app home;50fixture dependency/import tests pass.
Release execution resumes at this retained-evidence review, not a native retry.
The bounded review packet in
`.review/caller-disposable-negatives-runtime-v5-2p1x/` contains50hash-matched
evidence copies plus its copy script/manifest; it creates no new runtime result.

### Narrow judge successor — same dual-validation design

Read-only runtime review `ses_e10f9f5bdffeJU7IYYV1YO7rZl` supports a
presentation-only successor. The raw cause-overwrite log has the expected
test187 identity mismatch and pinned caller/runtime stack, real secondary
reference provenance, native70/ready-only/sentinels/closure and retirement.
The actual recorded rejection is the quoted source literal; missing numeric
bail summaries would be a second rejection. Neither becomes an accepted kill
from review alone.

Use `.review/caller-negative-judge-v6-2p1x/` for source/pure work, then preserve
its exact reviewed bytes as a new evidence generation. Existing65mirrors,
observer, mutations, decoder, native artifacts and runtime results remain
unchanged. Reuse the existing worktree; no index/staging/commit change.

1. [x] Retain data-only RED against the unchanged generation5 judge: the raw
   cause-overwrite log and a separate synthetic bail sample must demonstrate
   rejection, with the raw baseline as a preserving control.
2. [x] Classify an invalid-token-bearing numbered excerpt as source only when
   its complete contiguous bounded lines match pinned source bytes and its
   caret/header/selected-test or received-construction ownership match. All
   other text remains diagnostic; do not globally discard numbered lines.
3. [x] Parse mutually exclusive numeric versus explicit bail-summary forms.
   Require one consistent test/file run summary; bail requires exactly one
   selected failure and `Bailed out after 1 failure`. Keep absent reported
   pass/fail/assertion/filtered counts null, separately from derived markers.
4. [x] Retain the preceding pure cohort plus raw-log positives and diagnostic,
   forged-excerpt, malformed/contradictory-summary, stack and proof negatives.
   Pure fixture adapters may add explicit run-summary lines and correct the
   old absent-filtered-count expectation; record these presentation-only diffs.
5. [x] Run one new bounded RED and GREEN pure-data unit,20s service/15s outer,
   2GiB/no swap/CPU200%/Tasks320/stop5, fresh distinct private environments.
   No native/caller/fixture execution or scientific operation.
6. [x] Independent source/pure review and parent hash audit before recording a
   separate successor evaluation of retained baseline/cause-overwrite bytes.
   Preserve the original rejected aggregate. Native continuation, if any,
   needs new exact authorization and may select only the three unlaunched cases.

Generation6 is preserved, not authorized: RED1pass/2expected failures;
GREEN47pass/0fail with prior522 assertions and120new helper checks. Parent
matches144,347historical paths,248predecessor sealed files,65mirrors and the
40-file candidate/archive seal
`2da9e5c026473155e60855e528e03f644d5f64899134bdc2ed6285a4a1b30095`.
SPEC review holds malformed numeric-summary candidates: `02 fail` is ignored by
the canonical-line regex and can coexist with the otherwise valid bail form.
No retained runtime verdict is promoted and no native execution occurs.

Continue the same presentation-only correction in a separate generation7.
Retain a RED for malformed bail/numeric candidates against generation6; reject
every numeric-summary candidate that is not canonical, and reject unrecognized
nonempty text between the last selected marker and the run summary. Retain the
full47-test cohort, raw baseline/bail positives and absent-count semantics.
Add leading-zero, signed, negative, fractional, nonnumeric, tab-separated,
trailing-text and multiple-count candidates in both forms/positions. Use the
same two new bounded pure-data units/fresh directories; preserve generation6.
Exact source/pure SPEC+QUALITY and a separate retained-log evaluation remain
required before native continuation.

### Generation7 source/pure clearance and retained-log evaluation

- RED1pass/2expected malformed-summary false accepts against preserved
  generation6; GREEN50pass/0fail. Prior522 assertions,120generation6 helper
  checks and187new helper checks are separate counters, not a total assertion
  count. Both first-use pure units retire normally; new native invocations0.
- SPEC `ses_e10f9f5bdffeJU7IYYV1YO7rZl` and independent QUALITY
  `ses_e10e86227ffesWwFd3Necm1iJj` clear this exact source/pure scope.
- Seal43files:
  `4c10284cbe3dea5bb4a50c6c7093f961b87d723753a728a7c4fcf87ed5728bbf`.
  Archive:`caller-negative-judge-source-v7/`. Generation6 remains sealed/held.
- Parent audit matches144,347historical paths,248generation5 files,
  40generation6 files and43generation7 source/archive files; HEAD/index remain
  pinned. No native, compiler or scientific operation.
- A separate authorized pure evaluation reads the original generation5 raw
  stdout/stderr/status/retirement records. Baseline remains accepted2/0/114;
  cause-overwrite now qualifies as the targeted test187 mutation kill. Reported
  numeric pass/fail/assertion/filtered counts remain null for its bail output;
  derived markers are separately0pass/1fail. Actual secondary-reference,
  native70/ready-only/sentinels and all retirement gates remain mandatory.

The original rejected generation5 aggregate is unchanged. Parent evaluation and
audit records are preserved under `caller-negative-judge-parent-v7/` and the
matching in-repo `.review/caller-negative-judge-parent-v7-2p1x/`.
Remaining `exit70-proof`, `released-credit` and `wrong-transcript` have no native
results and require a separately reviewed exact continuation launcher and
authorization. No baseline/cause-overwrite rerun, full caller qualification,
native EOF/descendant/production/platform/security or release acceptance follows.

### Remaining-three continuation — source preparation only

Next task uses `.review/caller-negative-continuation-v7-2p1x/` for a new draft
launcher/templates and pure source/configuration tests. Reuse the reviewed
generation5 lifecycle/retirement/pin checks, the existing unchanged generation5
mirrors and the sealed generation7 judge. Fixed order is `exit70-proof`,
`released-credit`, `wrong-transcript`, selecting only the original null-prototype
test once each. Never select baseline or cause-overwrite.

- [x] Construct source/diffs/fixtures only; no launcher import/evaluation, test,
  factory, native binary, compiler or solver invocation in this preparation.
- [x] Bind separate native authorization to both source seals, template/launcher
  hashes and retained generation7 evaluation. Draft authorization remains false.
- [x] Use new runtime/launch prefixes, three new first-use unit names and fresh
  HOME/TMPDIR/app/request directories. Preserve every prior used directory.
- [x] Keep35s service/30s outer/Bun10s/2GiB/no swap/CPU200%/Tasks320/stop5.
  Stop on any unexpected outcome; retain raw output before judging and audit all
  relevant hashes before/after. Remaining-three source-bound maximum3 is not
  an observed execution count.
- [x] Parent pure configuration checks, exact SPEC then QUALITY review and
  separate authorization precede any native execution.

Continuation source preparation is complete. A separate evidence-only preflight
prefix now retains each raw `systemctl`/journal result before interpretation,
including failed first-use checks. All three preflights must still finish before
LAUNCH/RUNTIME or private case directories exist. Independent final source/
preservation/history audits also cover a failed preflight.

Parent bounded source/JSON/AST selection:8pass/0fail,89ms/13.5MiB/no swap,
unit retired. These checks never import/evaluate launcher functions and are not
runtime authorization-gate tests. Parent materializes62preservation pins and
matches144,347historical paths,248GEN5 files,43GEN7 judge files and12new
continuation source/archive files. HEAD/index unchanged; all new native runtime,
launch and preflight prefixes remain absent.

Candidate seals:

- continuation:`54a4682b7b32396b2be61cd076331773ee10f6f740225cbaa03ff878f7216db8`
- launcher:`2643ee546ca5d115ea26e878aad017a80bf77fcabf861db95565117d7f2df526`
- templates:`1b9878e7e09f390a0605747081438acb71809134c16baaa198fa0642bca88ed0`

Source/AST evidence is archived in `caller-negative-continuation-source-v7/`;
parent raw audit records are at
`/tmp/opencode/aerotui-caller-continuation-v7-parent-20261118/`.
Exact SPEC review is active. Draft authorization remains false; no native job.

Exact continuation SPEC `ses_e10f9f5bdffeJU7IYYV1YO7rZl` and QUALITY
`ses_e10e86227ffesWwFd3Necm1iJj` clear the sealed source/configuration candidate.
Parent materializes separate0600
`/tmp/opencode/aerotui-caller-continuation-v7-parent-20261118/EXECUTION_AUTHORIZATION.json`,
binding all required source/template/judge/retained/preservation hashes and
review references. It authorizes only the three fixed first-use remaining units,
once each, with their unchanged35s/30s/Bun10s limits. Parent executor has200s
outer/220s service aggregate bounds. Any unexpected outcome stops continuation;
no baseline/cause-overwrite replay or retry. Draft authorization stays false.

### Remaining-three runtime checkpoint

The exact authorized continuation executes once and completes all three planned
judgments. Parent executor exits0 in6.551s/112.5MiB/no swap and retires.

| Case | Observed rejecting assertion | Unit runtime / peak |
|---|---|---|
|exit70-proof|test180, expected ownership class / received original null-prototype|66ms /20.3MiB|
|released-credit|test229, activeReservations1→0 with admission closed/record retained|59ms /19.6MiB|
|wrong-transcript|test208, exact decoder ready→ready+started(pid1) mismatch|61ms /20MiB|

Each has normal exit1/Bun bail1, no timeout/signal/resource failure, the required
native70/ready26/two sentinel34 streams, rawEnd7/error0/premature0 and actual
resources/ten-wrapper retirement. Reported numeric summary counts remain null;
marker0pass/1fail is a separate derived fact. Source-bound maximum3 is retained;
actual native invocation count remains untraced/null. No completed case reruns.

Launcher final audit reports3completed judgments, no original/audit error and
matching history/source/core/preservation. Parent separately matches the full
144,347history,62preservation pins,248GEN5 files,43judge files and12continuation
files, plus current actual unit MainPID0/empty cgroup/tasks unset and normal
exit-code states with original limits. HEAD/index unchanged. The failed units
are retained as failed records, not reset/restarted.

Raw results:`caller-negative-continuation-launch-v7/`; first-use proof:
`caller-negative-continuation-preflight-v7/`; parent executor/audit:
`caller-negative-continuation-parent-v7/`. The matching96-file in-repo result
packet is `.review/caller-negative-continuation-runtime-v7-2p1x/`.
Independent retained-result review is active before closing this narrow caller
mutation prerequisite. No descendant/kernel EOF/production/security/release gate.

### Narrow caller-mutation prerequisite complete

Independent raw-result QUALITY review `ses_e10e86227ffesWwFd3Necm1iJj` finds
no concrete missing evidence and clears the exact four-mutant caller-regression
scope, combined with retained baseline and cause-overwrite evaluation. Parent
post-audit confirms the pin and actual retirement facts above.

- [x] Baseline:2actual passes/114assertions and both reason-shape diagnostics.
- [x] Cause-overwrite:test187 actual secondary reference replaces original cause.
- [x] Exit70-proof:test180 original reason is not an ownership error.
- [x] Released-credit:test229 actual retained credit changes1→0.
- [x] Wrong-transcript:test208 only private decoder input gains canonical started;
  native ingress stays exact ready-only, not synthetic process-execution proof.
- [x] Both deterministic parsing and strict structured observations pass; missing
  numeric bail counts remain null. Every attempted unit retires.
- [x] Original rejected aggregate, all earlier generations and current/archived
  source/artifact/index pins remain preserved. No completed case is replayed.

Qualification record:`caller-negative-continuation-parent-v7/CALLER_MUTATION_QUALIFICATION.json`.
This closes only the four disposable caller-negative prerequisite. Fresh
premature-owner-exit/inherited-SIGCHLD/scheduling/write-close/channel-factory
controls, compiler edges, production admission/storage/cancellation/shutdown/
embedding, SEC-2026-010/011 and R0–R12 acceptance remain unfinished.
