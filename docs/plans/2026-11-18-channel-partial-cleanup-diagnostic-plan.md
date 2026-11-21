# Partial channel-factory cleanup diagnostic plan

> **For Claude:** Use systematic-debugging, executing-plans and
> test-driven-development. No production/caller/native/decoder/builder changes,
> compiler or helper execution, commit, push, PR or publication.

**Goal:** Determine whether the current fixture owner returns preparation credit
before resources retire when a partially allocated channel factory rejects its
cleanup.

**Architecture:** A new disposable Bun test uses the existing injected network
interface and unchanged factory/caller. One real pair is allocated; pair2 setup
throws a fixed primary reason. A private fault holds the first listener's real
close and rejects its close callback only after both socket-destroy requests and
the factory's disposal rejection observer are installed. The test owns final
physical retirement and records it separately from factory/caller success.

**Tech stack:** Pinned Bun1.3.14, TypeScript, real owner-private Unix sockets,
existing `SupervisorChannelNetwork`, bounded user systemd unit.

## Contract and source-backed hypothesis

The frozen teardown plan requires a preparation reservation to remain owned
until its allocated resources retire. Current caller:

- `src/__tests__/fixtures/native-supervisor-case.ts:128–139`: reserves before
  preparation, then releases in `finally` unless a complete case record is held.
- `:153–157`: creates a case workspace and closes admission when the channel
  factory rejects, before spawn/retained-record construction.
- `src/integrations/native-supervisor-channels.ts:89–102`: disposal first awaits
  listener retirement, then socket closure and directory removal.
- `:141–147,194–196`: an unexpected close-callback error rejects disposal; that
  rejection replaces the primary setup reason.

Hypothesis: a real still-listening server can coexist with owner credit0 after
the cleanup rejection. This is not yet a runtime finding.

## Scope decision

1. **Selected: observe the existing error identities and test the already frozen
   reservation-lifetime requirement.** No new error API or primary/secondary
   policy is introduced. Record the actual secondary rejection, without calling
   it correct or qualifying the cleanup path.
2. Requiring a new primary/secondary error representation now would force an
   unreviewed behavior/API change. Deferred until retained evidence and design.
3. A post-spawn disposal rejection would repeat different established coverage
   and cannot establish the missing pre-lease behavior. Not selected.

## Tasks and execution gates

1. [x] Construct source only in
   `.review/channel-partial-cleanup-diagnostic-v1/`: two fixed tests plus
   static source/configuration checks and proposed bounded command.
2. [x] Baseline: pair1 succeeds; pair2 setup throws; ordinary cleanup completes.
   Require exact primary identity, all resources closed, no lease/helper,
   admission closed and credit0 after retirement.
3. [x] Fault: pair1 allocates two real endpoints; hold its real listener close;
   pair2 throws primary; unexpected listener-close callback rejects cleanup.
   Capture actual secondary identity and caller stats while the server is still
   listening. Install all promise rejection observers before triggering the
   secondary. Do not fabricate socket `close`/`end` events or EOF.
4. [x] Trap child-process execution entry points before importing the caller;
   provider returns only fixed inert paths and invokes no preparation/build API.
   Assert no spawn entry point is called. Static import closure must exclude
   compiler/solver preparation. No native helper binary is selected.
5. [x] Before assertions, close the test-owned real server via its saved original
   method and await all real listener/socket closures with independent bounds.
   Retain failed case/channel directories and bounded primitive observations.
   Test-owned retirement must not upgrade factory cleanup to success.
6. [x] Fault assertion requires active reservation1 in the captured pre-retirement
   snapshot. Expected current RED is expected1/actual0, not a timeout, setup,
   unhandled rejection or teardown failure. Original error representation is
   observed, not changed.
7. [x] Pin factory/caller/imports and construct static checks before execution;
   independent SPEC then QUALITY reviews and exact source authorization precede
   any real factory call. Real filesystem/socket work is not a pure check.
8. [x] Run one first-use no-helper diagnostic unit, service20s/outer15s/Bun5s,
   1GiB/no swap/CPU200%/Tasks128/KillModecontrol-group/stop5, fresh private
   HOME/TMPDIR/app/cwd. Preserve raw output/status before interpretation and
   verify retirement/source/artifact/index preservation. No retry.
9. [x] Independently review the retained result. A reproduced RED leaves the
   partial-factory gate open and requires a separate repair design; it is not
   qualification success.

The factory's unchanged private `/tmp/aerotui-xfs-*` allocation is retained and
explicitly recorded; the launcher uses `/tmp/opencode` for all chosen paths.
No sealed HOME/TMPDIR or completed native control is reused. ABI1, XEC1,
first-stop semantics and every broader release/security/platform gate remain.

## Pre-execution evidence refinements

- Isolation here means a new disposable Bun JavaScript process with bounded
  service resources, not a hypervisor/container or hostile-code sandbox. An
  environment marker is only a configuration guard.
- Require both unique socket destroy requests and one callback barrier/injection.
  Total destroy-method calls may also include Bun's idempotent internal calls;
  report that total and require at least2, without attributing every call to the
  factory. This measurement distinction is fixed before any execution.
- The deterministic RED judge must require actual baseline primary identities
  and current-source fault secondary identities, as path prerequisites for this
  diagnostic generation—not as a new normative error API.
- Run the pinned in-checkout `.review` test against unchanged pinned inputs.
  Preserve an external exact copy separately; relative imports do not make that
  copy runnable in an arbitrary directory layout.
- Source/static checks and real factory execution are separate. Retain a pure
  synthetic RED/GREEN judge cohort before the one authorized real two-case unit.
  Numeric summaries and every stack-frame line must be parsed deterministically,
  alongside strict structured observations; no LLM response may supply evidence.

## Source/static checkpoint

The two-case diagnostic is constructed without changing production inputs.
Child creation exports are trapped before caller import; real resource ownership
and saved-method cleanup are explicit. The source target is line335 and its
fault-test invocation line344.

Separate parent text/JSON checks pass (36ms/6.7MiB), and pinned Bun's
`Transpiler.scan` accepts the TypeScript and exact six imports
(24ms/7.6MiB). Both bounded units retire; neither imports/evaluates the diagnostic
or calls the factory.

Diagnostic source seal,15files:
`9e1a4f0b746ff8a3f3eabbfe0c1e2c2cfa914da734eb52bee8731875753af7e7`.
Archive:`../release-evidence/channel-partial-cleanup-20261118-v1/diagnostic-source-v1/`.
Actual execution path remains the pinned in-repo test because of relative
imports. Six original source/contract snapshots and the current index match;
the pinned Bun binary matches its existing SHA256.

Read-only SPEC source/safety review `ses_e10f9f5bdffeJU7IYYV1YO7rZl` clears
observer ordering, no-helper traps, resource ownership/retirement and target
reachability within this source scope. Real Bun spy/socket behavior is still
unobserved. Independent QUALITY, pure result-judge qualification, final pin/
first-use checks and separate exact runtime authorization remain required.

Pure synthetic judge tests are under construction in
`.review/channel-partial-cleanup-judge-v1/`; no `judge.py` implementation exists
yet and no factory run is authorized. The parser must cover the observed Bun
banner's stdout placement and finite systemd wrapping, not just bare synthetic
stderr. Relative source headings resolve against the authorized cwd sibling of
TMPDIR; the eventual controller must enforce that cwd invariant.

Pure judge RED runs once:0pass/2expected `judge implementation missing` assertion
failures, no import/setup errors,56ms/10.9MiB/no swap and retired unit. Both
positive fixtures are explicitly synthetic. The judge implementation is now
being written separately; tests/fixtures remain unchanged after the RED input
hashes were retained. No actual factory/helper invocation.

## Pure judge / controller checkpoint

Pure judge first GREEN:25methods pass/0fail, with the RED tests/fixtures
unchanged. The sixteen-file seal is
`bf83d302284b6e042b88142075945bda93ab47085d0aa22f48ee8bd6118f7b73`;
archive:`judge-source-v1/`. Read-only pure SPEC review
`ses_e10986ac0ffey51ssOc0IN6lHA` clears this parser scope. Acceptance always
reports `safeCleanupQualified:false`; synthetic acceptance is not runtime proof.

The controller now has two pure contract methods, retained missing-implementation
RED then GREEN, checking exact bounds/cwd/command and false/mismatched authority.
They do not call the controller entry point or services. Cwd is enforced as the
TMPDIR sibling `/cwd`; separate source/pure SPEC and independent combined QUALITY
reviews, parent pin/first-use audits and runtime authorization remain required.
No real factory/socket/helper call has run.

Controller v1 is sealed/held after SPEC/QUALITY bytecode-write findings and SPEC
early-audit/history-table findings. It is not authorized. A separate controller
v2 retains three stubbed-method REDs (six expected failures including subtests)
against v1, then five GREEN methods, including the two unchanged pure contracts.
The successor suppresses bytecode, wraps initial preflight in both final audits,
revalidates the referenced history-table bytes at completion and reports failed
directory creation to stderr rather than writing into unowned prefixes. No
diagnostic/source/judge bytes change; all actual runtime namespaces remain unused.

Controller v2 seal:
`76626055f4ae4cecbdfa1fa5e8ea8bb4d9073cc7be8c6ebb49d2f98bf90045f0`.
Exact corrected SPEC `ses_e10986ac0ffey51ssOc0IN6lHA` and combined QUALITY
`ses_e1094339affem6CO7YjKoK60Jp` clear the source scope. Parent audit matches
15diagnostic/16judge/18controller source and archive files,7input pins,
144,347historical paths and15held predecessor files in both copies; HEAD/index
unchanged. Chosen runtime/preflight/evidence prefixes remain absent.

Separate0600 authority is now prepared for only the one two-case run. It binds
all ten required file/seal hashes and exact review IDs. Controller service bounds
remain20s/15s/Bun5s; the outer parent has90s timeout/100s service solely for
controller pre/post audits and durable evidence. No retry or sealed-case replay.

## First-use runtime observation — reproduced RED

The separately authorized controller v2 runs once. Baseline passes; the sole
fault failure is expected1/received0 at line335 with the optional caller frame
at344. Bun reports1pass/1fail/75assertions across2tests/1file. No bail, timeout,
signal, setup error, unhandled rejection or final-retirement failure.

| Captured fact | Baseline | Injected cleanup rejection |
|---|---|---|
|Real listener listening / closed|false / true|true / false|
|Actual socket closures at snapshot|2of2|0of2|
|Factory and caller rejection|exact primary|exact secondary|
|Active preparation reservations|0 after retirement|0 while listener remains live|
|Admission closed / retained records|true /0|true /0|
|Unique destroy requests / callback barrier|0 /0|2 /1|
|All seven child-creation counters|0|0|

Both snapshots precede test-owned cleanup. The emitted observations then confirm
that saved real methods close the listener and both sockets before assertions.
That final retirement is test-owned, not successful factory cleanup.

Diagnostic unit49ms/16.6MiB/no swap, normal exit1 and retired; parent
executor4.604s/163.1MiB/no swap, exit0 and retired. Raw actual unit state:
MainPID0, empty ControlGroup, tasks unset, failed/exit-code/code1/status1 with
the fixed20s/1GiB/no-swap/Tasks128 limits. The failed record is not reset.
Controller final source and historical audits pass with no original error.

Fresh independent parent post-audit matches144,347historical paths,7input/index
pins and every current/archive diagnostic/judge/controller/held-predecessor
file. HEAD/index unchanged. Failed factory directory
`/tmp/aerotui-xfs-AB0HPh` remains private0700 and empty after test cleanup.
The baseline factory directory is absent. Both private caller workspaces are
retained: `aerotui-native-supervisor-VEhbbU` and
`aerotui-native-supervisor-pTxqFc`.

Raw evidence:`runtime-evidence-v1/`; authority/first-use:`preflight-v1/`;
parent records:`parent-v1/` in the diagnostic evidence stage. An in-repo
97-file matched copy is `.review/channel-partial-cleanup-runtime-v1/`.
Independent raw-result review remains active. No runtime is repeated.

### Root-cause boundary and remaining work

The observed secondary is the factory's rejected listener-close callback.
`native-supervisor-channels.ts:99` rejects before later closure/directory waits;
the setup catch at194–196 consequently throws the secondary rather than the
primary. The caller catch154–157 closes admission but constructs no retained
record; its unconditional unheld release at138–139 returns the reservation.
No caller owns the partially allocated listener after that return.

This contradicts the frozen preparation-resource lifetime rule at teardown
plan72–75. It does not establish a naturally occurring OS close failure or a new
correct error API. A repair needs a separately reviewed pre-lease resource/
error-representation design; silently suppressing cleanup errors, fabricating a
spawned case record or merely withholding credit without retaining handles is
not a repair. Partial-factory cleanup qualification and broader release gates
remain open. Production, fixture caller, decoder, native and builder inputs are
unchanged.

## Diagnostic accepted; repair not implemented

Independent raw-result QUALITY `ses_e1094339affem6CO7YjKoK60Jp` accepts
the single injected defect reproduction with no qualification defects. It
confirms both structured and exact transcript gates, the sole335failure,
test-owned final retirement and actual unit retirement.

Evidence record:`parent-v1/DIAGNOSTIC_REPRODUCTION.json`. This completes the
diagnostic tasks only. The partial-factory cleanup gate remains held pending a
separate repair/error-contract design and fresh scoped regression qualification.
No future error API, production migration, security closure or release gate is
approved. Existing rejected/held generations and private paths remain preserved.
