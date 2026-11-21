# Channel preparation retained owner implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use executing-plans and
> test-driven-development task by task. Continue in the existing worktree.
> No push, PR, publication, compiler/helper/solver invocation, ABI change,
> native experiment replay or editing sealed evidence packets.

**Goal:** Repair the reproduced partial channel cleanup ownership gap while
preserving original-cause identity and the existing fixture reservation policy.

**Architecture:** Separate listener close-request failure from actual listener
retirement. A typed preparation failure retains a partial resource owner,
original setup cause and sticky cleanup error. The fixture publishes a separate
preparation record, keeps its reservation and admission closed, and never
fabricates helper fields or native proof.

**Tech Stack:** Bun1.3.14, TypeScript, existing Unix-channel network injection,
bounded no-helper tests and existing local TypeScript compiler.

## Existing authority and evidence

The owner directs continued repair through the full release without routine
approval stops. This implements the already frozen preparation-resource rule
at `2026-11-17-xfoil-fixture-failure-teardown-plan.md:66–95`; it does not weaken
first-cause, published-retention, native proof, ABI1 or XEC1 contracts.

The accepted unchanged-source diagnostic remains at
`channel-partial-cleanup-20261118-v1/parent-v1/DIAGNOSTIC_REPRODUCTION.json`,
SHA256 `d83d78c912683e6ea37cd545960f96f12c6b6257064e63b4c57c5523efbe0112`.
Baseline passed; fault alone failed335 with1expected/0received while a real
listener was open and no socket had closed. Its private directories and source/
artifact/index pins are historical evidence, not inputs to rerun after repair.

## Alternatives and selected contract

1. **Selected: retained partial owner.** Return promptly on a cleanup-operation
   rejection, keep the original cause by reference, retain actual resources,
   and publish a distinct preparation error/record. Explicit later retirement
   can update real resource facts but never release published fixture credit.
2. Wait indefinitely for actual closure before rejecting: hides the error and
   can hang preparation. Rejected.
3. Only preserve the primary error or only withhold credit: still abandons
   resource handles or falsifies cleanup success. Rejected.

Factory contract:

- Add `SupervisorChannelPreparationResources` with `directory`,
  `retired: Promise<void>` and `retire(): Promise<void>`.
- Add `SupervisorChannelPreparationError`, constant message/kind, exact original
  `cause`, exact first `cleanupError`, and the partial resources.
- Normal setup failures whose cleanup succeeds still reject the identical
  original reason, including null-prototype and throwing-toString reasons.
- Close callback errors never resolve/reject actual listener-closure promises.
  Record the first cleanup error separately and stop further preparation.
- Disposal starts all listener/socket retirement attempts even if one throws.
  Observe rejection promises immediately; no unhandled secondary rejection.
- A partial owner strongly retains the resource registry and real-close waits.
  `retire()` makes one explicit pass; concurrent calls share its promise.
  A completed failed close request may be requested again, but never while
  that listener's previous close request is still pending.
- Each pass has a fixed1s retirement deadline, installed and observed before
  resource operations. It rejects on its own operation failure or expiry and
  resolves only after actual resource closure and ordinary directory cleanup
  (or intentional retention of failed evidence). Expiry publishes the same
  typed retained owner; it never resolves `resources.retired`.
- `resources.retired` tracks physical listener/socket closure independently of
  historical cleanup errors and filesystem outcomes. A later explicit pass can
  succeed without changing the first `cleanupError` or published ownership.
  No timer/retry/watch loop or fabricated close/end event.
- The1s deadline applies only to failed preparation. Successful full leases keep
  their previous disposal wait semantics and the caller's existing outer budget.
- Track a directory-removal operation across passes, not merely a retention flag.
  A successor pass must await any in-flight removal. Expose live `directoryState`
  (`present`, `removing`, `removed`, `retained`, `failed`) on partial resources;
  never advertise retention while removal can still mutate the directory.
  A failed removal stays failed; no implicit filesystem retry or false success.
- Physical retirement waits for actual listener closures, then the final
  socket closure set (including late accepts). Failed partial-preparation
  directory evidence is retained. Ordinary successful cleanup keeps its
  existing directory-removal behavior; filesystem cleanup failure stays a
  retained error, not a successful proof.

Caller contract:

- Add `NativePreparationRecord`/`NativeFixturePreparationError`, distinct from
  `NativeCaseRecord`/`NativeFixtureOwnershipError`.
- The record includes workspace, partial resources, original cause, sticky
  cleanup error, real retirement promise and owner stats; no child/PID/receipt.
- Retain this record before publishing the error. Existing `retainedRecords`
  counts both kinds, without adding keys to existing stats.
- Once published, preparation credit remains held for the fixture owner's
  lifetime, even after late physical retirement; admission never reopens and
  failed caller workspace evidence is never removed.
- Spawned-case behavior, decoder/capture, first-stop semantics and native
  implementations remain unchanged.

## Tasks and checks

### 1. Fresh no-helper regressions

- [x] Write `src/__tests__/integrations/native-supervisor-preparation-owner.test.ts`
  before implementation. Trap all seven child-process creation exports before
  dynamic caller import; never import a builder or select a helper.
- [x] Cover real pair2 failure with ordinary cleanup; original-cause identity
  under Error/null-prototype/throwing-toString reasons.
- [x] Cover injected listener callback rejection: typed partial-owner error,
  original cause and first cleanup-error identities, real open listener,
  reservation1/retainedRecords1/admission closed, no later provider call.
- [x] Retire through the returned factory owner, not saved test methods; require
  actual closure and sticky record/credit/evidence afterward.
- [x] Withheld close request reaches retained publication within the fixed1s
  disposal budget. Concurrent `retire()` calls share one pass; a failed pass
  rejects promptly, then an explicit successor can really retire resources.
- [x] Distinguish physical closure, filesystem cleanup failure and historical
  first cleanup error. Store opaque reasons with explicit recorded flags,
  including `undefined`/`null`; late-accept destroy errors cannot escape handlers.
- [x] Cover synchronous close failure and socket-destroy failure without losing
  subsequent retirement attempts. Keep error observers ahead of injection.
- [x] Retain bounded RED before modifying implementation. Fresh namespaces;
  no repeated sealed diagnostic/caller/native controls.

### 2. Minimal factory and fixture repair

- [x] Modify only `src/integrations/native-supervisor-channels.ts` and
  `src/__tests__/fixtures/native-supervisor-case.ts` for the contract above.
- [x] Run one fresh bounded GREEN of the unchanged new regression cohort.
- [x] Run local TypeScript checking with explicit timeout and no package install.
- [x] Review exact changes for SPEC and independent QUALITY; resolve findings
  using test-first successors without rewriting retained evidence.

### 3. Evidence and next release slice

- [x] Record raw test/status/retirement, source deltas and preserved predecessor
  evidence. New source hashes supersede old current-source pins; old records
  remain immutable and must not be relabelled as repaired-source qualification.
- [x] Qualify only this preparation-lifetime slice. Synchronous-spawn disposal,
  broader filesystem faults, delayed native write/close, inherited SIGCHLD consuming
  waits, fresh owner-exit, case11/backstop, production integration and remaining
  R0–R12 requirements stay separate.
- [x] Continue to the next unfinished release prerequisite without routine
  approval or milestone-completion stops.

All tests use explicit Bun timeouts and one bounded user unit per phase:
service30s/outer25s/test5s/1GiB/no swap/CPU200%/Tasks128/stop5. No repeat/watch
loop. Unexpected outcomes are retained and diagnosed, not counted as success.

## First repair checkpoint and review follow-up

Fresh17-test no-helper RED:6pass/11expected failures/117assertions. First GREEN:
17pass/0fail/580assertions,2.106s/21.8MiB/no swap, retired. TypeScript found
two async-callback Boolean narrowing issues in test assertions; erased type
annotations correct them, and Bun text transpilation produces identical JS.
The second bounded local TypeScript check passes (2.245s/1023.5MiB/no swap).

First source SPEC and independent QUALITY hold a genuine in-flight filesystem
operation race; SPEC also holds application of the new1s preparation deadline
to successful full leases. Neither is waived by the17test passes.
The first repair/source/raw evidence is preserved in
`.review/channel-preparation-owner-repair-v1/`;143core and144,347historical
pins have only the two declared current-source changes. Native/artifact/index
and144,345other historical paths remain unchanged.

Add three separately executed no-helper regressions for full-lease closure
delayed beyond1s, delayed removal success and delayed removal failure. Retain
their RED before correction, then require fresh GREEN, a new17-test affected
cohort, TypeScript and both reviews. Existing original diagnostic and sealed
native/caller experiments are not replayed.

## Collection isolation follow-up

The three opt-in cohorts passed standalone but their module-global mocks and
private-TMPDIR checks were initially unconditional. Ordinary collection would
therefore modify process/filesystem imports and reject before any test ran.
The fresh collection regression retains RED at26 (expected0/received3 imports)
then GREEN1pass/9assertions after guarding all cohort initialization with the
existing runner's `CHANNEL_PREPARATION_OWNER_TEST=1` opt-in.

This reopens only repository collection integration, not the accepted factory/
caller implementation. The three test bodies and all predecessor evidence stay
retained. Run the changed guarded cohorts in new isolated namespaces, then
refresh TypeScript, inventory parity, review and final source/evidence pins.

## Scoped acceptance

Corrected20-case preparation/retirement SPEC and independent QUALITY are clear.
Late-accept source/result review `ses_e105cd087ffeF2hCs3CnlCAn6u` is clear, as is
its subsequent ordinary-collection integration review. Neither substitutes for
a full suite or native qualification.

Current guarded source runs retain17/580,3/75 and1/52 passes/assertions in fresh
namespaces (2.090s/22.9MiB,3.194s/15.8MiB,29ms/16.3MiB; no swap). Collection
safety retains1/9; inventory parity1/2; local typecheck-v7 succeeds in1.956s.
All units report MainPID0, empty ControlGroup and no TasksCurrent.

`GUARDED_AUDIT.json` verifies144,347 historical paths: exactly the two declared
factory/caller deltas,144,345other paths and native/artifact/index pins unchanged.
Inventory is separately compared against the retained baseline: exactly four
new pending test rows. Original diagnostic, rejected candidates, mutant RED,
all typecheck/checker failures and pre-guard source generations remain retained.
Matched review packet: `.review/channel-preparation-owner-repair-guarded/`.

Accept only this preparation-resource repair and ordinary-collection isolation.
R0–R12, the original extra-pipe failure, native prerequisites, production
admission/storage/cancellation/shutdown, security and human trials remain open.
