# Inherited SIGCHLD evidence execution implementation plan

> **For Claude:** Use executing-plans and test-driven-development task by task.
> Continue in the existing worktree. No push, publication, completed native
> experiment replay, global-cache mutation or package download.

**Goal:** Close the two fresh inherited-owner consuming-wait cases with a
deterministic combined judge and exact source/build/runtime bindings.

**Architecture:** Keep the sealed source packet immutable. A pure Python judge
requires IWR1 capture, IWB1 binding, IWC1 controller observations, IWD1 unchanged
TS-decoder replay and separately authenticated IWT1 policy. One private build
uses the existing owner-purpose recipe and local archive; two separately gated
fresh services run only the selected owner cases.

**Tech Stack:** Python stdlib, Bun1.3.14, unchanged ABI1 decoder, pinned Zig0.16.0
and static x86_64-linux-musl C. No actual solver.

## Frozen predecessors

- Source plan: `2026-11-18-inherited-sigchld-waits-plan.md`, retained by the source
  packet. Do not edit that source reference or the sealed inputs.
- `.review/inherited-sigchld-waits-v1/SOURCE_SEAL.json`:
  `89d0486ba432fd817c803c0664dfd16cf0ca3063e60ffff71bd38a588886cae5`.
  Source/safety SPEC and independent QUALITY clear; uncompiled/unexecuted.
- Successor source `7583dcf748b4259bed7afa0db00217233f9de6b71f26608c282a4f218ebdda3f`.
  Exactly two original-owner transformations; no XEC1/helper/ABI changes.
- Existing clean-exit7 ELF `eec8a8d0e457d5b783ad7d2bbae678650275222e34ecadedbbbf6ec95272b5ec`
  and fixture ELF `9ba63d1b023e4403c27f083d72794a643083d09a2261f5400a3c55272d1e5ea0`.
- `.review/inherited-sigchld-build-v1/BUILD_INPUTS.json` binds current owner
  recipe key `1514cd0e7f314893fa0f7dc42d52cfa96c298d696b2bf938ec5baa266a32f7f8`.
  Retained helper/fixture recipe builder pins remain their original values,
  not the current builder's identity.
- `COMPILER_INPUT.json`: archive55,478,392bytes, SHA70e49664…; compiler ELF
 172,641,672bytes, SHA2317bbb91798556d9d0f38aabdac23db83f0979b25f767259ae474546724087c.
  Read from the pinned local archive only; no extraction/execution yet.

## Task1 — pure combined judge

Files: `.review/inherited-sigchld-judge-v1/{test_judge.py,synthetic.py,SCHEMAS.md,pure_judge.py}`.

- [x] Write exact finite schemas and synthetic tests before implementation.
- [x] Retain bounded RED:16methods, ten intended positive subtest failures,
  no errors;0.638s/14.7MiB/no swap, unit retired. Negative cohorts reject.
- [x] Parent accepts proposed finite IWC1/IWD1/IWT1 shapes alongside IWR1/IWA1/IWB1.
- [x] Implement only pure judge; tests, fixtures and schemas remain identical
  to retained RED. No filesystem, process, clock or service access from judge.
- [x] Run one bounded GREEN with
  `timeout55s python3 -B /tmp/opencode/aerotui-inherited-sigchld-judge-20261118/run-phase.py green`.
  Original16methods pass; a test-first missing-keyword successor has17methods.
- [x] Obtain exact source/result review. Add test-first successors for findings,
  preserving rejected generations and original RED.

Current judge: `.review/inherited-sigchld-judge-v3/`. Initial GREEN exposes two
test defects: refreshing transport restored the deliberately corrupted
controller report digest. The v2 successor preserves the corruption and rebinds
only the decoder's controller digest; implementation stays unchanged. A source
delta-check failure prevents execution of an incorrectly indented intermediate.
All rejected generations remain retained.

Review identifies missing Python keywords raising before the exact-bytes guard.
The v3 successor retains six omission RED failures, then defaults inputs toNone.
GREEN17methods passes in1.996s/13.7MiB/no swap with retirement; review
`ses_e105cd087ffeF2hCs3CnlCAn6u` clears the pure-judge scope.

The receiver's151552-byte bound includes LF; C's snprintf emits at most151551
including LF because it reserves NUL. Neither permits trailing bytes. Masks are
exact uint64; relevant flag checks are fixed to this Linux x86_64 recipe.

## Task2 — one private owner build

- [ ] Prepare exact one-shot build controller, tests and source review before
  recording separate build authority. Source clearance alone is not authority.
  - [x] Pure command/authority planner:13methods pass after four expected
    positive RED failures; scoped source/result review is clear.
  - [x] Pin six installed tools and two allowed CPUs without invoking a compiler.
  - [x] Implement and qualify the injected executor:18methods, including
    test-first collection-deadline propagation; scoped review is clear.
  - [x] Implement the injected TS driver core:98tests/757assertions and
    local TypeScript check; scoped review is clear.
  - [x] Real private-file helpers:14methods and scoped review clear.
  - [ ] Wire real capture, filesystem/service adapter, driver main and parent CLI.
- [ ] Create a fresh0700 build namespace. Copy the four unchanged builder/
  resolver/manifests, sealed owner/fixture layout and hash-checked local archive.
  Never reuse the historical `.supervisor-building-*` directory.
- [ ] Use the existing `prepareSupervisorExecCollisionOwnerTest` purpose in that
  private mirror. Disable network fetch; use taskset for two allowed CPUs,
  capped memory/no swap/tasks, explicit compiler120s and outer service deadline.
- [ ] Retain compiler diagnostics, exact returned key/recipe, target-validated
  ELF SHA, service retirement and private staging/lock cleanup observations.
  Never rebuild the helper or finite fixture; no global-cache cleanup.
- [ ] Bind actual owner ELF and compiler executable hashes, never source hashes
  substituted as artifacts. Unexpected build failure stops for diagnosis.

The pure planner is `.review/inherited-sigchld-build-controller-v1/`. Its13methods
pass in1.086s/14.4MiB/no swap, retired; review clears only its declarative scope.
Actual filesystem/process effects are not implemented or authorized by that
result. The fixed command includes no dotenv/config autoload or installation,
two-CPU affinity, private network, bounded resources and private cache paths.

Service observation finding: once the short capability service unloads,
`systemctl show` returns LoadState=not-found, empty InvocationID/ControlGroup and
default PrivateNetwork=no. Those defaults cannot certify applied properties or
descendant retirement. Before compilation the driver must publish a bounded
ready record and wait for a fixed private GO. The parent then binds live unit
InvocationID/resource properties and driver PID/start/cgroup, and releases only
that approved build. Afterward it checks the previously captured kernel cgroup
path directly; a failed query or default empty property is not retirement proof.

## Component evidence and remaining real wiring

- Executor `.review/inherited-sigchld-build-executor-v3/`:18methods/0fail,
  0.389s/14.7MiB/no swap. V2's16-method GREEN remains retained; review identifies
  a request deadline141000ms whose response validator applies121100ms. The v3
  RED catches the mismatch twice; one minimum bound now controls both.
- Driver core `.review/inherited-sigchld-build-driver-v3/`:98tests/
  757assertions,49ms/37.6MiB/no swap; typecheck88ms. Initial96pass/2positive
  RED, test-type failures and rejected emitted-equivalence assertion remain
  retained. The successful core source is unchanged; current corrected test
  bytes receive a separate fresh GREEN. No actual main or builder import ran.
- Filesystem `.review/inherited-sigchld-real-effects-v3/`:14methods pass.
  The initial11-method cohort and close-fault REDs remain retained. The close
  correction retires independent descriptors once and attaches cleanup errors
  without replacing the first exception. A test-counter successor starts at the
  injected fault rather than counting earlier reuse of the integer fd.
  Review is clear only with caller-established private namespace ownership.
  Evidence packaging retains128regular files and15special-node metadata records;
  it never reads FIFO bytes or follows fixture links. The failed partial
  `evidence/` tree remains preserved.

### Remaining implementation sequence

1. Actual bounded process capture:
   `.review/inherited-sigchld-build-capture-v1/`. RED and GREEN are retained;
   scoped review found no concrete helper issue. The implementation forks and execs
   one benign Python process per valid test case, never a compiler, solver,
   native qualification binary or sealed control. Both EOFs require actual
   read0 and child exit requires a consuming OS wait.
2. Driver bootstrap documents and real IO:
   keep the eight build-input copies unchanged. Parent intent staging also
   publishes separately bound private0600 read-only context documents:
   `ROOT/AUTHORITY.json`, `PLAN.json`, `BUILD_INPUTS.json`, `COMPILER_INPUT.json`,
   `PREPARATION.json`, `controller`, `planner`, and `driver`. The last three
   are independent byte copies for binding, not imported executable modules.
   These documents are not additional builder inputs or compiler invocations.
   The parent records exclusive writes, source pins and staged readbacks;
   the driver derives their fixed paths from its own mirrored script location.
   `INTENT.json` is published after these context writes and before commands.
3. Real driver IO must parse actual authority/plan/input shapes and compare
   their exact hashes; core synthetic opaque bytes are never accepted as real
   authority. Cache entry absence observations separately from after-GO file
   existence. Recheck actual source identities/hashes and private directory
   identity without fabricating earlier absence or mistaking benign directory
   byte-size changes for file replacement. No configurable mock/runtime mode.
4. Parent controller embeds exact pins for its reviewed planner, executor,
   filesystem and capture dependencies; it authenticates authority with the
   caller-supplied out-of-band expected digest, never from producer records.
   Use actual20-file planner preflight, fixed-unit queries, captured raw
   properties with explicit unit normalization, and cached-path kernel
   retirement. Tests precede each added behavior; no build launch in unit tests.
5. Retain matched source/results and independent review for the real CLI and
   complete transplanted driver before recording separate one-build authority.
    No approved controller/driver bytes or actual build authority exist yet.

### Bounded capture — component GREEN

The fresh `green` run passes **11 tests in 0.638 s**, exit 0, with 23.9 MiB
peak memory and no swap. The syscall test forwards real `os.read` and
`os.waitpid`, matches each pipe by its captured bytes, requires one
zero-byte read per pipe and one consuming `waitpid(child_pid, WNOHANG)`
return with raw status 0. Nonzero exit, signalled exit, timeout, overflow,
incremental collection and descriptor close also pass their tests.
The initial RED remains retained; the test and README pins match.
Raw output, source snapshots and status are in
`/tmp/opencode/aerotui-inherited-sigchld-capture-20261118/{red,green}/`.
Systemd reported the test unit inactive with MainPID 0; this is not
cached-kernel retirement proof for the eventual production service.
The helper review does not cover fault-injected read, wait, selector or close
errors, missing pidfd, or unproved retirement; adapter integration remains open.

### Physical-driver RED — quota failure retained, fresh run accepted

The physical driver adapter's18-test initial RED attempt fails while saving
output with errno122/EDQUOT. No intended RED verdict is retained or accepted.
The unit exits1 with MainPID0; its partial namespace and source fixture stay
untouched. `/tmp` is a usrquota-enabled tmpfs (9.5GiB filesystem free); the
worktree filesystem has297GiB free. Unrelated project directories account for
much of the temporary storage and cannot be removed by this release task.

The first attempt remains unaccepted and recorded in
`.review/inherited-sigchld-build-driver-real-v1/QUOTA_BLOCKER.json`. After `/tmp`
space was freed and a non-root 128 MiB allocation succeeded, the requested fresh
run used the same four pinned packet files, with new HOME, TMPDIR, working
directory and test unit. The RED result is **13 pass, 5 expected assertion
failures, 34 assertions** across 18 tests in 155 ms. Each failure is an expected
positive test against the refusing stub. Bun exited 1 without timing out; the
test unit reported MainPID 0 and an empty ControlGroup.
Raw output, status, intent and source snapshot are retained at
`/tmp/opencode/aerotui-inherited-sigchld-driver-real-20261118/red-post-quota-v1/`.
No compiler, driver main or qualification binary ran.

### Physical-driver I/O — scoped GREEN

The adapter is in `.review/inherited-sigchld-build-driver-real-v4/driver.ts`.
The first 417 lines match the retained RED.
The adapter checks the pinned records and copies, reads physical `/proc`
identity, and implements exclusive publication, bounded GO reads and stable
artifact reads. It has no executable main, and its builder, fetch and umask
effects still refuse. The local timer is not yet a shared parent/child clock.

The first GREEN candidate is retained as `green-v2`: five positive tests failed
because async disposal closed the root descriptor before the directory walk
finished. An isolated check reproduced the early close and the `return await`
correction. Fresh `green-v3` passed **18 tests / 243 assertions**, exit 0,
in 1.101 s, with MainPID 0, empty ControlGroup and no swap. Both RED attempts
are preserved. Raw results and exact source pins are under
`/tmp/opencode/aerotui-inherited-sigchld-driver-real-20261118/green-v3/`.
The v3 adapter-only TypeScript check passed; its wider targeted check found
three diagnostics in the unchanged test and fixture sources.

Review of v3 found two gaps: artifact reads did not bind the preflight root
inode, and recheck did not revalidate the physical READY/GO receipts. Three
new regressions reproduce both gaps on the unchanged v3 adapter. The v4
adapter binds the root during descriptor-relative traversal and rechecks the
observed gate files' metadata and hashes. Fresh `green-v4` passed **21 tests /
248 assertions** in 1.393 s, exit 0, with MainPID 0, empty ControlGroup and no
swap. The targeted TypeScript check of the adapter and both fixture files
passes. The three new intentional failures are retained separately as
`red-v4`; both original RED attempts and `green-v2` remain intact. Follow-up
review confirms both fixes within the physical I/O scope. Passing component
tests are not build authority.

The read-only service-observation component separately passes9methods and
scoped review. Namespace/bootstrap staging's v1 dependency loader was held
because a FIFO or post-stat growth could reach an unbounded `read_bytes`.
In `.review/inherited-sigchld-stage-v2/`, the loader opens the fixed leaf
without following symlinks or waiting for a FIFO writer. It requires a
regular file, reads at most 65,537 bytes to enforce the 65,536-byte limit,
and compares the descriptor and named file metadata before checking the
unchanged SHA-256 and executing the verified bytes.

The retained `red-dependency-v2` has 12 passes and three expected failures:
the FIFO hit its 3 s watchdog, the growth case read 73,729 bytes, and a
same-byte replacement was not rejected. `green-dependency-v2` passes all
15 tests in 0.037 s, including refusal of a statically oversized file before
read, exact-limit success and symlink refusal. Scoped review found no
remaining loader issue. All 26 files in the v1 seal remain unchanged.
Evidence is under
`/tmp/opencode/aerotui-inherited-sigchld-stage-20261118/`. Real parent
adapter/main and build authority remain open.

### Clock and parent bootstrap handshake

`.review/inherited-sigchld-bootstrap-v1/` wires the physical adapter to a
parent-side gate that takes independently supplied authority and plan digests,
checks the staged controller, planner and intent, and binds READY to live
systemd and `/proc` identity. The Bun and Python sides use Linux
`CLOCK_MONOTONIC`; before publishing GO the gate checks that the two processes
have the same time namespace. GO is published with a same-directory no-replace
rename after the complete file is written. The test-only child deliberately
stops at the import boundary.

Evidence:
`/tmp/opencode/aerotui-inherited-sigchld-bootstrap-20261118/`. The retained
RED observes process-relative Bun time against the parent's host monotonic
clock and the unimplemented gate. The first implementation run is retained
with the pending-file creation error. In `green-2`, both tests pass in 0.311 s;
wrong authority/plan digests, a wrong live PID, an expired deadline and a
second GO are refused. READY start `351007209`, GO `351007267`, and child
import-boundary `351007319` are on the same clock. The service exits 0; the
cached cgroup path returns kernel ENOENT. Targeted TypeScript checking passes.

This exercises bootstrap with a test-only, externally supplied digest pair.
It does not certify the full parent launcher, durable first-use reservation,
production dependency and authority provisioning, or any compiler/native run.
The private build remains disabled.

### GO publication outcome — review follow-up

- [x] In the `inherited-sigchld-bootstrap-v2` successor, retain RED for an
  injected directory sync error after a real rename and for the parent clock
  reaching the deadline at rename. Both must distinguish an already visible GO
  from a prepublication refusal, refuse a second publication, and stop and
  verify retirement of the same live inert service.
- [x] Treat successful rename as the irreversible commit. Carry the release
  identity on a distinct error and require the caller to retire the cached
  scope. Retain the GREEN and targeted types.
- [x] Record follow-up review of the successor.

`red-commit-v2` reproduces both misclassifications against the retained v1
gate: two passes, two expected failures. `green-commit-v2` passes four tests
in 0.881 s; targeted TypeScript exits 0. Both faults report
`GoCommittedError` with the original invocation and cached cgroup. The
duplicate release is refused with one rename total. In both cases, the inert
probe crosses GO, then the caller stops the still-populated service, waits
for the wrapper and observes ENOENT at the cached cgroup path. Evidence and
source snapshots are retained beneath
`/tmp/opencode/aerotui-inherited-sigchld-bootstrap-20261118/`. The deadline
test advances the parent's test clock at the real rename; this is not a
child-side deadline or a revocable GO. Production launch remains disabled.
Scoped follow-up review found no material issue in the v2 changes. The
post-commit clock-read error branch has no targeted regression; it is not
part of the two accepted fault cases.

### Inert integrated parent adapter

Use a successor under `.review/inherited-sigchld-parent-inert-v1/`.
Authenticate the fixture authority/plan against digests passed by the test
caller; reserve and populate a fresh root through `PrivateStage`. Launch
only the fixed inert probe via `BoundedCapture`. Set a single absolute
`CLOCK_MONOTONIC` cutoff before launch and pass it as a probe-only argument;
the probe clamps GO waiting and rechecks the cutoff before the blocked
import. Keep the production argv, GO schema and build result contract
unchanged. Check live service identity/time namespace before release and
after collection read the cached kernel cgroup, not unloaded unit defaults.

- [x] Retain RED for on-time/expired probe expectations and wrong digest refusal.
- [x] Wire the pinned components and run bounded fresh GREEN for both outcomes.
- [x] Record raw output, wait/EOF, live identity, cutoff and kernel retirement.

The three tests pass in 3.578 s and the targeted TypeScript check passes.
On-time release `352741509` reaches the blocked import at `352741553`,
before cutoff `352744404`. In the expired case the child refuses at
`352741232` and the parent at `352741233`, both after cutoff `352741231`,
with no GO file. Both live cgroups contained the bound probe PID; querying
the same kernel paths after one consuming wrapper wait and both stream
EOFs returned ENOENT. Wrong authority digest leaves no staging effects.
RED, GREEN, source pins and both case reports are retained under
`/tmp/opencode/aerotui-inherited-parent-inert-20261118/`.

The fixture accepts independently passed test pins, not production build
authority. The compiled owner, complete production effect port and driver
main remain withheld. The probe does not import the builder or launch a compiler.

Review identified that v1 clamped only GO waiting; preflight and recheck
still used the longer local deadline. The v2 successor clamps the physical
I/O deadline as well. Two delayed-boundary tests reproduced the gap:
late preflight reached GO and late recheck reached the import trap.
With the fix, all **5 tests pass in 9.946 s**, including on-time GO,
expired GO, both delayed phases and wrong authority. Delayed preflight
and recheck failed in their respective phases with zero import calls;
the late GO case expired exactly at cutoff. All four services produced
actual EOFs, a consuming wrapper wait with raw status 0, and kernel
ENOENT at their cached cgroup paths. Targeted TypeScript passes. The
logical cutoff does not preempt in-flight kernel calls. V2 evidence is
in `{red,green}-child-cutoff-v2` under the same retained evidence root.
Follow-up review cleared the shared cutoff within the inert scope;
exceptional cleanup and the production effect port remain unqualified.

### Inert launcher failure cleanup

Use `.review/inherited-sigchld-parent-inert-v3/` and preserve the prior
packets. Exercise a real pending-file sync failure before GO and a directory
sync failure after the real GO rename. Both start a fresh inert service and
bind its live cgroup before injecting the error. Keep GO absence/visibility
and the original refusal/committed distinction. Require an actual consuming
wrapper wait and a kernel retirement observation of that cached scope;
missing or failed cleanup observations must not certify retirement.

- [x] Retain RED for missing structured cleanup proof in both cases.
- [x] Verify and retain the after-GO stop, wait and cached-scope observation.
- [x] Run the before-GO successor in a fresh namespace after a 64 MiB
  regular-user allocation is possible in `/tmp/opencode`:
  `timeout 40s /usr/bin/python3 -I -B .review/inherited-sigchld-parent-inert-v4/run.py before-go`.
  The runner checks quota before staging and selects only that method.

`red-cleanup-v3` has the two expected assertion failures in 2.580 s.
`green-cleanup-v3` passes the after-GO method: the original
`GoCommittedError` retains the directory EIO; real `systemctl stop` returns
0; wrapper PID `887090` has one consuming `waitpid` with raw 0; both pipe EOFs
are real; and the cached kernel cgroup goes from populated to ENOENT.
Before-GO staging fails with EDQUOT while copying the pinned archive,
before any service for that test starts. The runner also hits EDQUOT
writing the aggregate status, so there is no accepted two-test GREEN.
A separate regular-user 16 MiB allocation probe fails with EDQUOT.
Preserve both attempts under
`/tmp/opencode/aerotui-inherited-parent-inert-20261118/`; do not replay the
passing after-GO case as part of quota recovery. No production enablement.

Review also found that v3 could certify logical closure while capture
descriptor retirement was uncertain. V4 requires the separate capture
resource-retirement flag, in addition to wait, EOF, stop and cached scope.
The disk-backed RED reproduced the false positive with a real child and
selector-close fault while the earlier exit7 remained the first cause.
The same test and its normal-close control pass (2 tests in 0.020 s);
the capture successor passes its unchanged 11 tests in 0.632 s. These
unit tests stub systemd and cgroup observations; the retained live after-GO
case is v3. Evidence: `$HOME/.cache/aerotui-inert-certificate-20261118/`.
Scoped follow-up cleared the source/unit guard. The initial v4 quota check
returned EDQUOT before starting any live case.

Moving a verified generated-cache directory to disk released 175,763,456
bytes on `/tmp`; its original path resolves to the disk copy. No quota
settings changed. The first post-relief attempt used a registry on Btrfs and
failed before launch: the empty mode-0700 directory had `st_nlink=1`, but the
reviewed staging contract requires at least two links. That failed attempt
remains under `$HOME/.cache/aerotui-inert-certificate-20261118/live-before-go-v4/`.
With the registry back on the qualified tmpfs and all adapter/probe/test
sources unchanged, `live-before-go-v4` passed **1 test in 0.318 s**. The
pending-file EIO stayed a prepublication `Refused`; no `GO.json` or driver
result exists. Stop returned 0, wrapper PID `915641` had exactly one
consuming wait with raw 0, both EOFs were observed, capture resources retired,
and the cached cgroup containing live PID `915643` returned ENOENT. Evidence:
`/tmp/opencode/aerotui-inherited-parent-inert-20261118/live-before-go-v4/`.
The after-GO v3 service was not repeated. The two results cover the named
inert failure cases, not the production effect port or a native-owner build.

### Production parent read-only inventory

The next production slice is `.review/inherited-sigchld-parent-preflight-v1/`.
Authenticate authority bytes against an externally supplied digest before
parsing or opening any dependency. Load the fixed reviewed planner from
verified bytes and validate its fixed input documents and authority schema.
Observe the planner's 20 ordered source/tool pins through bounded nofollow
reads, retain actual file identities for the staging recheck, and measure the
parent affinity. Do not return an approved plan, start a unit, or create an
intent.

- [x] Retain RED for real inventory and refusal checks.
- [x] Run bounded GREEN with synthetic authority and real read-only inputs.
- [x] Observe namespace, registry and unit absence independently; do not reserve.
- [x] Connect the read-only archive member and absence observers.
- [ ] Wire reviewed evidence into the authenticated build effect port.

The inventory measures all 20 existing files and the parent CPU affinity.
The inventory/absence cohort has **14 passing tests in 0.127 s**. It checks digest and
deadline refusal before file open, changed pins, FIFO and symlink refusal,
absence without reservation, and a real bounded `systemctl --user show`
with all six required not-found fields. Retained test modules execute from
the exact hashed bytes, not a mutable worktree path. Fault tests prove that
unresolved control-query wait and selector ownership survive the refusal
without a second close. The raw query is a pre-launch observation, not
cached-cgroup retirement.

The read-only archive observer verifies exact compressed bytes and their
inventory inode before decoding and hashes the one 172,641,672-byte regular
compiler member without extracting any file or running the compiler. The
combined cohort has **19 passing tests in 4.301 s**; it emits no approved
plan and explicitly leaves network state and global-cache writes unobserved.
A separate retained combined observation took 1948.630 ms, including
84.179 ms for the inventory. That one observation does not qualify the
executor's 2000 ms authentication budget. Do not relax the budget or relabel
unobserved fields to join the observations to the build executor.

The real `BUILD_INPUTS.json` and `COMPILER_INPUT.json` have no trailing LF.
The planner successor `.review/inherited-sigchld-build-controller-v2/`
binds their unchanged raw digests and supplies LF only for those two pins
during parsing. Its **14 pure tests pass in 0.950 s**; rebinding a modified
no-LF record still refuses. V1 and the first failed preflight attempt are
unchanged.

Executor v3 requested INTENT before even creating the staging directories.
The v4 successor moves the same exclusive intent effect to after staged
verification and before launch. A failing staged recheck cannot publish
INTENT. **19 synthetic executor tests pass in 0.400 s**. None of these
cohorts launched a build service or a compiler. Scoped review found no
outstanding issue in the input observer, query ownership, archive observer,
or the narrow planner/executor successors; the full combined production
port remains unqualified. Retained RED, GREEN and source pins are in
`$HOME/.cache/aerotui-parent-preflight-20261118/`.

### Physical prelaunch staging verification

Re-read the eight staged files through the same bounded nofollow reader and
compare each to its exclusive-copy receipt and original input observation.
Verify namespace ownership and runtime-output absence before publishing
INTENT. A same-byte file replacement is not a valid copy receipt. This slice
has no launch entry point; it does not assert compiler cleanup or invent
global-cache observations.

The physical bridge ties eight hashed readbacks to the held root inode,
copy receipts and original source identities. It refuses existing
READY/GO/result/INTENT entries, including dangling links. Its commit path
uses the reserved owner's exclusive bootstrap writer, so the eight
documents precede INTENT. RED catches both missing commit behaviors;
`green-stage-commit` passes **25 tests in 3.984 s**. These small staged
fixtures do not qualify the production effect port.

Review found that the initial commit path checked its deadline only before
bootstrap. Stage v3 propagates the existing deadline through every document
write, immediately before INTENT, and after INTENT returns. A late
observation after INTENT retains the publication receipt on refusal, not
permission to launch. In the delayed-document RED, the old writer continued
and published INTENT; the successor retained only the first document.
`green-stage-deadline` passes **26 tests in 3.994 s**; follow-up review
cleared deadline propagation within fixture scope. `green-stage-receipt`
adds a direct post-INTENT expiry assertion and passes **27 tests in
4.018 s**. The guard is logical and cannot interrupt a write or sync
already in the kernel.

### Production bootstrap cutoff transport

Use a separate canonical `BOOTSTRAP.json` prelaunch record. The parent
writes it just before exclusive INTENT, from one monotonic start and
cutoff, with both raw document digests and the time-namespace identity.
This keeps the command, GO shape and eight builder copies unchanged. The
child opens it through the held root, enforces the cutoff from preflight
through the import boundary, and rejects replacements at the post-GO
recheck. Its separate 120 s lifecycle budget remains intact. Keep builder
import disabled and test only fixture clock/file effects.

- [x] Read the bounded record through the held root; bind both digests, the
  Linux time namespace and the strict monotonic window. Check from preflight
  to the import boundary, including a post-GO stamp/digest recheck.
- [x] Stage v4 writes the record immediately before INTENT and returns the
  exact timestamps. Executor v5 carries those timestamps through launch,
  READY and GO without refreshing the window. Lifecycle/collection stays
  separate. A shorter prepublished cutoff also passes unchanged.
- [x] Inert live checks: on-time release, no GO at the cutoff, and expiry
  after post-GO recheck but before import. Each had two actual zero-byte
  read results, one consuming raw wait status 0, retired capture resources and
  `ENOENT` on the cached live cgroup path. The on-time run reached the inert
  import refusal 171 ms after the start; the expired run refused GO at the
  exact cutoff. No builder imported in any run.
- [ ] Bind the authenticated production port to these receipts and qualify
  production failure paths. The inert runner does not execute the plan.

The unchanged lightweight RED tests passed 3/3 after implementation. The
first physical RED is invalid because the graphical cgroup path was not
representable. A fresh user unit exposed four intended failures (its
classifier used the wrong display string; the separate assessment retains
the four original assertions). Its successor passed 4/4 with unchanged test
bytes and no parser relaxation. The parent clock and stage writer each
passed 13 tests; executor v5 passed 23. Targeted TypeScript passed. A
synthetic launch-time interruption exposed an unstopped test unit; the
successor regression requires one bounded stop and cached-path observation
even when no capture object returns. Evidence is under
`$HOME/.cache/aerotui-shared-cutoff-20261118/` and
`.review/inherited-sigchld-stage-v4/evidence/`.

### Running-service isolation evidence

The planner's preflight-time booleans must not be filled in from requested
service settings. The exact plan can express policy; live qualification
needs an independent check before GO, and cache-write evidence belongs to
the build lifetime. A read-only inert service with `PrivateNetwork=yes`
reported an actual distinct network namespace (`5:4026535512` versus
parent `5:4026531833`) and only `lo`. It did not use a socket or a compiler.
This proves that the host supports the named systemd property in the test,
not that a future build service applies it.

- [x] Implement a procfs observer accepting the expected PID/start/cgroup.
  Compare the held process's network namespace to the parent's, read its
  interfaces with a cap, and recheck identity and deadline. The separate
  service-v2 cohort passed a real private-namespace observation, wrong
  start-tick, expired deadline and shared-namespace refusal. Wire it into
  the production gate before GO; this cohort did not launch a build.
- [ ] Qualify the cache boundary for the exact launched workload without
  equating before/after equality with proof that no transient write occurred.
  An isolated user unit on this host applied `ReadOnlyPaths` to a fresh
  sentinel directory: exclusive creation returned `EROFS` there and
  succeeded in a separate writable fixture directory. No real cache was
  touched. The fixed production argv has no such property. Adding one
  requires an explicit contract change and review of the exact paths,
  aliases, mounts, and inherited descriptors; this probe does not approve
  that change. Evidence: `cache-boundary-probe/` under the cutoff cache.
- [x] **Approved successor:** add `ProtectSystem=strict`, one
  `ReadWritePaths` entry for the exclusive private root, and `ReadOnlyPaths`
  for the source `node_modules/.cache/aerotui-native` containing the pinned
  archive. Derive the protected path from the exact archive suffix and
  refuse ambiguous systemd arguments. Preserve the eight builder copies,
  GO, bootstrap, lifetimes and old packets. Bind the new properties to a
  versioned plan, check them on the live service, and independently check
  the protected/private mount flags in the bound PID before GO.
- [x] Qualify the mount policy in fresh inert units: same backing inodes
  across mount views, shared cache write denied, private write succeeds,
  missing protection or substituted identity refuses. No actual cache
  writes, builder import, build, or native owner execution in the fixture.
  This is a guard for the fixed trusted build, not a claim that arbitrary
  hostile code cannot act on other mounts or inherited resources.
- [ ] Bind the guarded preflight and isolation observations into the
  production effect port. Mount policy is proved by the live observer;
  the process-lifetime port still owns effect ordering and retirement.
- [ ] Keep the read-only observations distinct from approval and from the
  authentication budget. Do not widen the existing deadline or change
  other argv fields to make preflight look successful.

Planner v3 (17 tests), bootstrap v4 (5 driver tests and 16 parent tests),
executor v6 (25 tests), and preflight v2 (12 tests) share `IWBUILDPLAN2`.
Service-effects v3 passed five tests, including protected and unprotected
inert units. The guarded full inert handoff reached the import refusal with
no prepare call, after GO was bound to the live PID and its read-only
source cache, writable staging root and loopback-only network. Both streams
reached actual EOF, one raw wait consumed status 0, capture retired and the
cached cgroup returned `ENOENT`. The build command itself did not run.
Retained evidence: `$HOME/.cache/aerotui-guard-20261118/`. Parent-first
GREEN failed because the property-object key ordering differed; the
successor compares exact key sets and typed values independent of order.

### Authentication receipt before effects

Keep the 2000 ms authentication stage focused on the external authority
and canonical plan: authenticate the exact bytes, match the fixed recipe
and declarative command, observe the real source/tool pins and affinity,
and bind the loaded planner to the authenticated controller literal.
Archive-member decompression and live/absence observations remain distinct
mandatory gates; none are inferred from this receipt.

- [x] Fixture RED/GREEN for the receipt, exact plan and digest refusal,
  controller literal and deadline, using real local files but no launch.
  The receipt rejects expiry before inventory, after inventory and at
  final acceptance. The 2000 ms guard is cooperative: an independent
  caller deadline is still required to contain stalled filesystem calls.
  This is not qualification of the combined production path.
- [ ] Bind this receipt and the downstream observations to the same
  authenticated process-lifetime port. No build authority follows from tests.

Executor v6 consumed the real guarded authentication and preflight receipts
end to end, then stopped at the deliberately disabled reservation effect.
The combined suite passed 13 tests in 2.449 s. Its read-only effects observe
the cache inode from the held archive ancestor, the exact compiler member
as data and actual registry/namespace/unit absence. They assert neither
live networking nor lifetime cache cleanliness. No compiler ran.

### Persistent first-use registry

Use a separate owner-only registry on persistent storage, not the tmpfs
staging root. Btrfs reports `st_nlink=1` for ordinary live directories;
use a held nofollow directory, stable UID/mode/inode, and reject an
unlinked directory. Leave the staging-root and all regular-file link
checks unchanged. Create each reservation relative to that held
descriptor, sync the file and directory, and then recheck their names.
A failed or uncertain write consumes that namespace attempt; no retry.

Stage v5 passed three disk-backed tests (persistent first use, replacement,
and sync failure). The read-only executor path now also accepts the measured
Btrfs registry (`st_nlink=1`); its 13-test successor still stops at the
disabled reservation effect. The reservation primitive requires that
directory's preflight identity and retains the first failed write.

- [x] Wire into the guarded staging port: use the held reservation,
  compare each copy receipt with the original inventory, re-read staged
  files, and publish one INTENT. Keep launch disabled in the staging test.
- [ ] Keep the bounded launch/collect/abort/retire and independent artifact
  checks separate. Do not repurpose read-only inactivity as retirement.

The real staged corpus passed one full executor run in 2.328 s. It used a
fresh persistent registry and private staging root, copied eight pinned
files, wrote `BOOTSTRAP.json` then `INTENT.json`, and refused at the disabled
launch effect. No READY, GO or driver result existed in that namespace.
The authentication runner still needs an independent timeout for stalls.
The read-only port now reopens the protected cache through nofollow
descriptors at the end of preflight. A regression moves the same archive
inode into a replacement fixture directory; preflight must refuse even
though that file inode did not change. The focused follow-up passed 2/2.
The combined successor ran **15 tests in 5.322 s** from a retained source
snapshot and repeated the full stage-to-disabled-launch check successfully.
The later staged-cache scan regression independently rejects a replacement
root on the same device; `stage-anchor-red` and `stage-anchor-green` retain
the failure and the passing check.

### Remaining production wiring

- [x] Run the bounded authentication worker from pinned source bytes. Treat
  timeout, malformed output, or unproved retirement as a refusal without
  reservation. Keep the 2000 ms contract distinct from expanded archive
  member observation.
  - [x] Reproduce a stalled interpreter pin read before exec with a finite
    injected read stall and retain the old caller's missed wall deadline.
  - [x] Put all filesystem-backed worker setup in the same supervised child;
    no dynamic capture-module load in the caller's authentication interval.
    Bind the interpreter read to the descriptor used for exec. Keep the
    existing build/service capture packet unchanged.
  - [x] Qualify timeout refusal before reservation and run the successor
    dependency snapshot through disabled launch.
- [x] Add the inert executable entry and verify effective umask `077` and
  a locked fetch refusal. Two process tests and targeted TypeScript pass;
  direct invocation at an unapproved path exits 70 with a stage/code
  diagnostic. The entry still has no builder import.
- [ ] Qualify that entry through the real staging and launch effects.
  Any separate build approval must bind the final bytes.
- [ ] Compose the guarded launch and cleanup port with the real executor,
  proving GO, EOF and consuming wait ordering plus cached retirement on
  both sides of GO. Retain the first failure; do not launch a second time.
- [ ] Independently bind the published artifact and manifest and check
  lock/staging absence. Do not publish build success while any cleanup or
  protection evidence remains unknown.

The bounded worker now runs under the controller's 2000 ms acceptance
deadline and is wired into guarded preflight and staging. The controller
requires both actual EOFs, a consuming wait and retired capture resources.
The fixture verifies timeout reaping, malformed output refusal and rejection
before spawn on a wrong independent digest. The integrated snapshot passed
20 tests in 5.023 s and stopped at the disabled launch effect; see
`$HOME/.cache/aerotui-auth-stage-green.AnyLYR/`. This does not preempt a
stalled syscall in the controller's own pin/capture setup; source review
and full production launch/cleanup are still open.

**Pre-exec supervision successor.** The acceptance deadline now covers
filesystem-backed worker setup. The caller performs no pathname operations
inside authentication. The sole child resolves its cwd, verifies the Python
ELF, and execs the same descriptor. The caller requires real EOF on both
streams, one cached-PID consuming wait, and proved descriptor retirement.
Timeout cannot admit a receipt; it allows up to one additional second for
retirement, not acceptance. Unproved retirement refuses and is retained.
This contains worker stalls; it is not a hard real-time guarantee for
arbitrary kernel failures in the caller.

The stalled pin-read RED took 2.006 s despite its 250 ms fixture deadline
(`$HOME/.cache/aerotui-auth-preexec-red.t34jPQ/`). The successor's integrated
run passed **24 tests in 7.521 s**. It checks the actual 2000 ms executor
call refuses before preflight, with an absent namespace and untouched
registry; also closed stdin, post-fork interruption and both EOFs followed
by one consuming wait. The positive case wrote BOOTSTRAP and INTENT after
eight verified copies and stopped at disabled launch. No READY, GO or
result was produced. Scoped source re-review closed the timeout finding.
Evidence: `$HOME/.cache/aerotui-auth-supervised-stage.JVNxwn/`.

| Source or record | SHA-256 |
| --- | --- |
| `bounded_auth.py` | `d00e8bcd8fc661251eb1b10fdd014ebcd84d06d18d2ae4722b2e1f0d82a7fbfe` |
| `test_bounded_auth.py` | `6ee6c9106f070023b2e30085ca247945499e92dd25327efac4a5ed11902a39c2` |
| `test_staging_port.py` | `ce7150a48cd930a916bc56716db4bc0a4519793447f7101b29c6c5da03aa5e71` |
| `source.sha256` | `5919ee46723985a9bf45bec7a16d21402bcc2c1317973d642340ebd44d400170` |
| `test.log` | `a7de2e3d794a14ebbee6b143518d81a01d217f76d8e2ce32978837bf3020f40f` |

The ended predecessor's staging archive was moved to its evidence directory
with the same digest, original metadata, and a pathname link recorded. The
verified offload restored the fixture quota without changing host settings.
The new staging archive remains in place. None of this enables production
launch or builder import.

### Launch-port integration checklist

This is the next integration slice, not authority to invoke the builder.
Keep the existing executor and inert adapter as reference inputs, not as
evidence that their composition is qualified.

| Boundary | Required port behavior |
| --- | --- |
| Load controller, service and capture code | Verify bounded source bytes against independent pins and execute those bytes. Bind the staged controller copy to the authenticated loaded bytes, not a later read of the controller pathname (`ParentGate.__init__` currently reopens `__file__`). The fixture must pin the executable inert entry rather than stage the older non-entry template. |
| Launch → READY | Bind the exact staged INTENT, argv and working-directory node. Record the sole wrapper PID before returning from launch. Set the capture lifetime from the outer plan, not the bootstrap cutoff; pump without extending the shared cutoff while waiting for READY. Return the already validated raw READY bytes and matching physical stat. No second spawn. |
| READY → GO | Cache the actually observed unit invocation and kernel cgroup before further effects can fail. Keep the applied manager properties separate from kernel namespace observations. Preserve the no-replace GO commit and its receipt: if sync, the final clock, or a post-publication stat fails, retain the committed outcome and abort; never report that no GO was visible. |
| Failure → retirement | Run bounded cleanup even if launch raised before giving the executor a handle, or an interrupt bypassed executor failure handling. Stop only the freshly attempted unit; require both real EOFs, the sole consuming wrapper wait and proved capture-resource retirement. Verify the cached kernel cgroup independently; missing live scope is not retirement evidence. Preserve the original failure and separate cleanup diagnostics. |
| Retirement → artifact | Bind lock/staging scans to the held private root and read the result ELF and manifest as data from that same root. Recheck file identities and bytes independently of the driver receipt. Do not fill `globalWrites:[]` from an applied flag, one mount snapshot, or two equal endpoint hashes; the executor's lifetime write evidence remains a separate gate. |

Use only fresh inert fixtures here. A positive handoff must reach the
deliberate import refusal with zero prepare calls. For failure handling,
exercise composition-specific failures without replaying the sealed
pre-/post-GO cases. Keep build-success publication disabled.

The isolated bootstrap v5 successor now requires the trusted loader's
immutable controller bytes and compares them to the staged `controller`,
the authority digest and the authority byte count. The two new focused
tests pass: the source path is unavailable after load, and mismatched
loaded bytes cannot bind. The existing use of the staged descriptor for
later rechecks is unchanged. RED:
`$HOME/.cache/aerotui-gate-loaded-red.lOSzsi/`; GREEN:
`$HOME/.cache/aerotui-gate-loaded-typed.hiD04c/`.
`parent_gate.py` SHA-256:
`35f2153a87f35a8d0acdab108aa82716e24b2d9a38add7d6e0aebd34a51ed520`.
This is a focused fixture, not a repin of the guarded port: the launch
entry must measure, load, and pass these same bytes before using v5.
A launch-free loader fixture additionally checks independent digest and size
pins, compiles the measured buffer, and passes it unchanged to the gate.
The original source name can change after load; replacing the staged
controller with identical bytes on another inode still refuses with GO
absent. The complete v5 fixture cohort passed **19 tests in 0.023 s**:
`$HOME/.cache/aerotui-gate-loaded-cohort.oxl9YH/`. No live service ran.

The private output observer is now tested independently. It walks from the
held staging root with nofollow directory opens, holds both output file
descriptors before reading either, and checks file and directory identity
again before returning the pair. Its separate bounded scan detects the
recipe lock and compiler staging residue without removing either.
The observer does not supply `globalWrites` or grant retirement, launch,
or publication authority.

The artifact-only fixture exercised the pinned executor against the raw
observed pair: the matching ELF digest and manifest were accepted, and a
wrong driver digest or manifest key was refused. The expanded local cohort
passed **12 tests in 0.034 s**, including root, result-directory and manifest
replacement, links, both manifest modes, file size change, scan cap, close
failure, and expiry. No ELF was run and no success record was written.
Retained evidence: `$HOME/.cache/aerotui-artifact-cohort.CztDgA/`.
Scoped source review found no concrete defect in the observer; its lifetime
and cleanup integration remain open.

The bootstrap v6 gate adds `ready_receipt`: it returns the raw bytes and
normalized stat from the same checked descriptor read and retains the
same full inode stamp for the GO recheck. A trusted caller can pump capture
to the next wait point, at most 5 ms ahead and never beyond the shared
cutoff. The original `ready` method still returns the parsed record.

The **21-test** local v6 cohort passed in **0.018 s**. In its two new tests
the receipt binds the observed inode without another read, and a complete
READY first visible at the cutoff is not consumed. RED:
`$HOME/.cache/aerotui-ready-receipt-red.lVXr3s/`; GREEN:
`$HOME/.cache/aerotui-ready-receipt-green.EAoKCk/`.
`parent_gate.py` SHA-256:
`144a3344aa020e057a3cf6e08e0e79c5bb64d27728707b0194e382a6e0783058`.
The guarded port is not repinned. The fixture supplied a deterministic
pump; it did not launch a service or qualify capture inside the executor.
The integration must convert the absolute millisecond target to nanoseconds
once and use `pump_until`, not `collect` (which permanently tightens the
capture deadline). Check the cached wrapper PID and reject a stopped,
failed or exited capture before consuming READY and after the final pump;
otherwise immediate returns from a closed capture could spin until the
cutoff or promote a stale READY. Use the longer driver deadline only for
post-GO collection.

Scoped source review found no concrete defect. The follow-up fixture
counts the actual READY reads, checks the legacy parsed return type, and
refuses a same-byte READY replacement before GO. The full local successor
passed **24 tests in 0.018 s** with no service launch:
`$HOME/.cache/aerotui-ready-receipt-final.amLSch/`.

Bootstrap v7 composes the READY and GO file receipts with the pinned v6
executor's `launch_and_gate` method in a launch-free fixture. Manager and
kernel service facts there are fixture inputs, not live measurements.
`wait_ready` pumps the trusted capture without tightening its lifetime
and refuses a known closed, failed, or exited wrapper. A separate inert
Python-child test records both EOFs, a sole consuming wait with status 0,
and capture retirement. It does not prove that a cached live snapshot is
a fresh kernel observation.

GO still commits at the no-replace rename and carries the same bytes.
A successful write receipt now binds the published file to the held
pending inode and exact payload. A post-commit stat/read/close failure
does not return a success receipt. An interrupt at the return boundary
can leave GO visible before the syscall outcome is known; the gate
records the attempt before rename, leaves that outcome `unproved`, and
forbids another attempt. The future outer port must retire the cached
scope on either committed or unproved publication; the fixture does not
prove that cleanup path.

The 32-test snapshot passed in 0.071 s:
`$HOME/.cache/aerotui-ready-capture-green.OscgZz/`.
Its controller digest is
`669fce31d612a909b89dce0ae491f3aeacfd46c2ab981eee326edb4e474dc04b`.
The initial hard-path fixture failed `EACCES`: during this session,
`/tmp/opencode` is root-owned mode `0755` and the unprivileged test account
cannot create the root. The gate also requires a caller-owned anchor.
The successor redirects only the **test** anchor to fresh `TMPDIR` and
uses real descriptor-relative I/O and rename below it. No host permissions
or production pathname rules were changed, and no live service ran.
Scoped source review cleared the v7 delta; outer retirement and live
qualification remain open. Before a live attempt, resolve the fixed anchor
on a compatible host or review a separately authorized path-contract change.

### Outer failure cleanup fixture

`.review/inherited-sigchld-launch-cleanup-v1/` adds the failure-only
coordinator. The trusted caller records the attempt immediately before
launch, then attaches the capture owner and caches the live-bound scope.
The coordinator makes one stop attempt even if launch throws before it
returns a capture. Stop uses an absolute 3.5 s deadline, reserving 1 s
for the capture's own drain and 0.5 s for cached-scope observation, within
one 5 s cleanup interval. Over-budget evidence never qualifies retirement.
This does not change systemd's timeout properties, preempt a blocked
callback, or establish that a real stop fits the allotted window.

Retirement requires a successful stop acknowledgement, both literal
integer-zero pipe reads, the matching wrapper's sole consuming terminal
wait, proved descriptor retirement, and an independent empty or absent
cached cgroup with matching or unloaded manager evidence. Missing capture
or scope does not qualify. The coordinator retains the original exception
or structured failure, any later cleanup error, and committed or unproved
GO information separately. It has no command backend and grants no launch,
success publication, or artifact acceptance.

**13 tests passed in 0.020 s.** The unchanged v6 executor fixture routes
its abort and the outer fallback through one coordinator and observes one
stop and one scope query. A separate benign Python child exercises actual
wrapper EOFs, consuming wait and resource retirement; its missing service
scope still blocks retirement. Typed-EOF and secondary-interrupt review
regressions reproduced before correction. Evidence:
`$HOME/.cache/aerotui-outer-clean-final.c7p0rx/`.
The tested coordinator SHA-256 is
`0c97d89551b2f5451cbc57b152bc7a02d89909e216a343526660a6cab54754b0`.
Scoped re-review closed both findings for the tested two-file delta.

Before a live run, the guarded port still needs the actual bounded
stop/scope backend, authenticated entry and shared cleanup instance,
durable failure recording, and a compatible fixed staging anchor. On
this host no live fixture may use `/tmp/opencode` as currently configured.

### Launch-disabled failure retention

`GuardedFailurePort` wraps the existing staging port and binds the reviewed
cleanup coordinator from measured source bytes. Its abort and outer failure
paths share that coordinator. Launch still refuses after checking the
request against the staged intent; a disabled launch does not mark a
service attempt or send a stop. The port does not invent abort, retirement,
or success receipts.

`IWBUILDFAILURE1` records the authenticated plan and authority digests,
first failure, secondary outcomes, and observed cleanup separately. An
owned root gets `FAILURE.json` relative to its held directory descriptor.
An unowned namespace is untouched; its record goes in a separately held
private evidence directory under the plan digest. The writer syncs the
exclusive `0600` pending file, publishes without replacement, syncs the
directory, and rebinds the file and exact bytes before issuing a durable
receipt. An uncertain write consumes the attempt. A directory-sync failure
may leave the final record visible, but does not issue a durable receipt.

**9 tests passed in 0.071 s** on the exact
`$HOME/.cache/aerotui-guarded-failure-bound.4sll9B/` snapshot. Tests use the
pinned executor methods, fixture staging receipts, and real file I/O.
They cover both destinations, no overwrite, root replacement, a wrong
cleanup pin, file and directory sync faults, and interruptions during a
fixture launch or abort. No service, compiler, or owner binary ran.
`guarded_failure.py` SHA-256:
`fcfec8da340ba7c48518dae3483b61f6350ee0d81fb637bf3a5d55ad34d15ad1`.
This qualifies the launch-disabled failure path only. Live qualification
still requires the actual guarded launcher and stop/retirement backend,
and a compatible fixed staging anchor or separately approved path change.

### Bounded stop and cached-scope backend

`retirement_backend.py` pins `systemctl` and the existing capture and service
observers. It accepts one fixed unit after a trusted fresh-absence receipt.
It scopes a single stop request to that unit; when a live scope was cached,
it first checks invocation, cgroup and any positive MainPID against the
bound driver start tick. A stop acknowledgement requires raw wait status
zero, both actual pipe EOFs, silent output and proved capture retirement.
Each manager command reserves a capture-cleanup tail inside the caller's
absolute deadline. Direct procfs/cgroup reads are checked before and after
their effects, not claimed to be preemptible kernel work.

Final observation requires two matching terminal manager replies around
actual observation of the **cached** kernel cgroup and driver PID/start
tick. An inaccessible, populated, changed, or unbound scope refuses. An
unloaded manager reply does not imply an absent cgroup. The tracked driver
must be gone or have a different start tick; this is not a census of
untracked descendants outside that cgroup. Unit-name exclusivity before
an unscoped stop remains an invariant of the authenticated entry.

Review noted that systemd may leave an inactive/failed unit loaded while
clearing `ControlGroup`. Executor v6 and the cleanup coordinator currently
require a loaded unit's *actual* manager fields to equal the cached
invocation and path. The backend preserves that contract and refuses a
cleared loaded reply. The fixture tests both compatible terminal cases
and this refusal. If live measurement encounters the omitted field, a
separately reviewed receipt-contract revision is needed; do not fill in
the missing field or reinterpret `loaded` as `not-found`.

**20 tests passed in 0.320 s.** Fixtures verify fixed command ordering,
wrong unit/invocation and reused-PID refusal, actual procfs start tick and
absent cgroup reads, bounded raw-child timeout/reap, and the complete
cleanup handoff. The composition records four benign command children,
one stop acknowledgement, two wrapper EOFs, one consuming wrapper wait,
and a real cached-path `ENOENT`. No service existed at that fixture path;
manager bytes are synthetic and no actual `systemctl stop` ran.
Evidence: `$HOME/.cache/aerotui-retirement-final.iVaia5/`.
Backend SHA-256:
`b2562c561cfafaaf1fb9b2599c9c02514dbdc79e91c32866f9c47d5f0eff7c52`.
The guarded port remains launch-disabled and is not repinned to this
backend. Live qualification still needs a compatible anchor and a
fresh inert service attempt, including actual terminal manager replies.

### Launch-disabled guarded retirement wiring

`GuardedRetirementPort` binds the exact reviewed backend and connects its
stop and observation callbacks to the same cleanup coordinator used by the
executor's abort and outer fallback. The normal launch effect still fails
without arming anything. Only the future trusted entry can register an
owned attempt after the staged root, bootstrap window, and fresh unit
absence bind. The fixtures exercise those internal registration points;
they do not invoke a service launcher.

The port retains a returned capture even if its public handle cannot be
admitted. Abort sends no synthetic TERM/KILL acknowledgement. The
executor's subsequent `retire` effect is a one-shot read of the coordinator
result, not another stop or another kernel query. It requires an exact
handle and cached scope, a current deadline, and the coordinator's complete
stop, wrapper teardown and kernel/manager retirement proof. The guarded
failure record keeps the original failure and observed cleanup separately;
artifact and success publication remain disabled.

**38 tests passed in 0.459 s** across the guarded failure, backend and
new composition cohorts. The unchanged executor consumed the normalized
retirement receipt after one stop and one cached cgroup query. Missing
wrapper EOF, missing handle, missing stop acknowledgement, populated
cgroup and unbound scope cases refuse; disabled launch causes no stop.
Evidence: `$HOME/.cache/aerotui-guard-retire-composed.fXNm2I/`.
`guarded_retirement.py` SHA-256:
`0873d1989558942818dd36ef2cedc7b6eda2c7a1dfb0e2af430c9f6e0a4f60d4`.
No live unit was launched or stopped. Production launch entry, actual
manager/unit observations, and the staging-anchor decision remain open.
Scoped source review found no concrete issue in the launch-disabled delta.

### Inert launch-boundary increment

- Prove the launch request against the authenticated authority/plan
  bytes, first-use reservation, exact staged bootstrap and intent, and
  the recorded private working-directory node. Reject expiry or
  replacement before allowing the test capture.
- In a new fixture only, start the pinned one-child capture with a fixed
  inert command, bind its opened working-directory descriptor and attach the
  owner to the guarded retirement port before exposing the wrapper PID.
  Neither the request's executable nor its environment is used by this fixture.
- On a failed wait or uncertain start, run the shared cleanup and retain the
  first failure. Missing scope still forbids retirement. Test a changed
  request, same-byte INTENT replacement, and a replaced working directory.
  No service launch, GO, builder import, or production path change.

The fixture enters the pinned executor's `launch_and_gate` through the
actual guarded failure/retirement port. It uses bounded authentication,
the real first-use reservation and root-document writer, and a private
tmpfs anchor redirected by the test. It deliberately skips the eight
mirror copies and the manager/cache preflight; no archive-sized staging
cohort was replayed. The staged controller and inert driver entry match
their authenticated source identities and bytes. The fixture never
executes the driver, plan command, or plan environment.

The fixed Python child is captured from spawn. The child cwd is bound on
the descriptor used by `fchdir`, not only on the earlier pathname check.
An interrupt before receipt delivery retains the known child owner for the
shared cleanup. The executor reaches a deliberate `wait_ready` refusal;
one synthetic stop acknowledgement, two actual EOFs, and one consuming
wait do not grant service retirement without a bound live scope. The
failure record preserves `wait_ready` as the first executor failure.

**47 tests passed in 1.600 s** (9 new; 38 prior source-fixture cases).
Evidence: `$HOME/.cache/aerotui-inert-handoff.NIxLNO/`.
`inert_launch.py` SHA-256:
`220674c5489f7766e0391aff641200718a495e33731943ed82e40cc0faa25260`.
Scoped source review found no concrete issue. The retained raw test log
ends with `Ran 47 tests in 1.600s` and `OK`; the exit code is 0. The
recorded `TMPDIR` is caller-owned mode `0700` on `/dev/shm` (`tmpfs`);
the per-run `HOME` is also caller-owned mode `0700`.
The pre-fix interrupted-handoff refusal is retained at
`$HOME/.cache/aerotui-inert-attach-red.iA1sd5/`. An earlier fixture on
Btrfs refused the private stage's `st_nlink=1`
(`$HOME/.cache/aerotui-inert-entry-green.vZTt1U/`); the retained staging
metadata rule is unchanged. The fixture does not measure actual applied
properties, READY/GO, the deliberate driver import refusal, or live
retirement. None of those qualify without the remaining entry and live
host gates.

### Inert READY handoff increment

- Reuse authenticated staging and the single raw capture. Bind
  `ParentGate` from the same pinned source bytes checked against the
  staged controller; its directory descriptor must name the reserved
  root. Use the existing bootstrap cutoff and caller-owned cache identity.
- A fixed Python wrapper stays alive long enough to pump capture. The
  test writes a real READY file with fixture-only PID/cgroup facts. The
  port accepts the original handle, path, cutoff and size cap once, checks
  wrapper progress before and after the pinned read, and returns its
  actual bytes and stat. This does not measure a service or enable GO.
- The executor deliberately stops at `inspect_live`. Verify that abort
  and fallback share cleanup, keep the first failure, reap the wrapper
  once, and observe both EOFs without claiming scope retirement. Add
  wrong READY digest, replaced staged controller, dead wrapper and
  mismatched cutoff controls. No systemd launch or builder execution.

The fixture runs the already measured bootstrap-v7 source and binds its
gate descriptor to the reserved root and the staged controller inode. It
returns the pinned controller's actual READY bytes and stat before the
original cutoff. It samples the wrapper's consuming-wait state before and
after the read, using the same capture without tightening its deadline.
READY remains one-shot even on refusal. The positive test waits for the
fixed Python child's captured marker before writing synthetic READY.

**57 tests passed in 3.172 s**, including ten new READY cases. The
executor accepted READY and stopped at `inspect_live`; its first failure
was retained. The wrapper had two actual zero-byte reads and one
consuming wait (raw status 15), and the capture resources retired. One
synthetic stop acknowledgement and no measured scope yielded
`retired:false`. The negative tests include an exited wrapper with an
unconsumed wait and an exit after the pinned read. Fault injection also
checks both gate descriptors close after an interruption during
construction, and an uncertain close withholds READY without a retry.
Scoped review found no concrete fail-open or missed cleanup. No GO,
driver import, compiler, or systemd service ran.

Evidence: `$HOME/.cache/aerotui-inert-ready-final.j6JbV1/`, including the
hashed raw transcript and exact `handoff.diff` against the preceding
snapshot. Private tmpfs path in `tmpdir`; missing-feature RED:
`$HOME/.cache/aerotui-inert-ready-red.JdX0Mm/`.
`inert_ready.py` SHA-256:
`ce6bcad9488912070cbc68ce7a7a2b20f07909cc6aea70bbcde81e21ec8588b1`.
The fixture's success does not establish a live scope or change the
production staging anchor.

### Inert inspection increment

- After a successful pinned READY read, give the explicit fixture port
  one inspection request bound to the original cutoff, READY PID/start
  tick/cgroup, authenticated cache and reserved private root.
- Parse independent synthetic manager bytes using the pinned
  `parse_guarded_live_properties`. Pass the distinct fixture kernel,
  mount and network records through the unchanged executor's inspection
  validators. Do not call kernel service observers or cache a synthetic
  scope in the cleanup coordinator.
- A matching fixture stops at disabled `write_go`. Refuse mismatches at
  `inspect_live` without attempting a pending GO write; retain the first
  failure and actual wrapper EOF/wait. No service or builder launch.

**72 tests passed in 5.128 s** on the exact snapshot, including 15 new
inspection cases. The matching packet passed the unchanged executor and
stopped at disabled `write_go`. Refusals cover wrong manager status and
guard properties, different PID/cgroup/start tick, wrong mount node,
writable cache, mount scope drift, a shared network namespace, an extra
interface, an unbound or premature request, and wrapper exit during
inspection. The synthetic callback is one-shot, including on refusal.

No test created `.GO.pending` or `GO.json`. The matching case retained
`write_go/effect-error` with two actual wrapper EOFs, one consuming wait
(raw 15), one synthetic stop acknowledgement, `scope:null`, and
`retired:false`. The fixture never promoted the executor's synthetic scope
to the cleanup coordinator. No systemd operation, builder import, or
compiler ran. This tests the validators, not kernel service observation.

Evidence: `$HOME/.cache/aerotui-inert-inspect-final.yR2teq/` (hashed
transcript and exact `inspection.diff`); missing-feature RED:
`$HOME/.cache/aerotui-inert-inspect-red.KHpAKD/`.
`inert_inspection.py` SHA-256:
`25091ea389dd308541ec489f34420a9ab5b1ccf75a56b99a61a88f708e1d6460`.
Scoped review found no concrete issue after reading the exact diff and
72-test transcript. Both workspace copies in
`.review/inherited-sigchld-parent-preflight-v2/inspection-review-evidence/`
match the hashed originals. This closes fixture review only; it does not
qualify GO publication, live retirement, or a build.

## Task3 — bounded runtime/controller and frozen decoder replay

- [ ] Test controller preflight/refusal/byte-bound paths synthetically first.
  Compile/runtime authority and all service budgets stay separate.
- [ ] Implement an independently observed IWC1 record with source/recipe/ELF
  preflight, capture EOF, actual launcher exit, service result and retirement.
  No successful field may be inferred from missing/failed `systemctl` output.
- [x] Prepare unchanged-TS decoder replay on extracted retained fd4 only, with
  actual artifact/source/runner hashes and chunk schedule in IWD1.
- [ ] Freeze exact scripts, tests, schemas, controller and decoder result review.
  Only then record separate native runtime authority.

Replay core `.review/inherited-sigchld-replay-v1/` retains22tests/50assertions
after20pass/2expected RED failures. It imports the unchanged ABI1 decoder and
has scoped review clearance. Standalone successor
`.review/inherited-sigchld-replay-v2/` retains9CLItests/58assertions after
7pass/2expected RED failures; both modes, PID boundaries, bytewise chunks,
exact IWD1 key order and actual source/runner hashes are checked through
bounded Bun subprocesses. Its local TypeScript check and scoped wrapper review
pass. These are synthetic parser/replay tests, never native qualification.
The future controller still must observe actual replay-process status before
accepting IWD1; self-reported status fields are not an OS wait. Post-load hashes
do not replace controller preflight against file replacement/load races.

IWB1 includes systemd InvocationID/ControlGroup. Resolve those from a newly
started **bootstrap-gated service before launching the native owner**; finalize
binding and authenticated policy there, then release only that fixed case.
Service creation is not evidence of a native launch. Missing authority, timeout,
wrong source/artifact, reused identity/workspace, or failed first case must
prevent the next launch.

## Task4 — fresh cases, deterministic acceptance, next gate

- [ ] Run sigign once in a fresh service/private cwd with12s capture and25s
  service ceiling. C's existing8/9/10s bounds stay unchanged.
- [ ] Require combined judge success plus independent raw-result review and
  service retirement before starting no-cldwait once in a different namespace.
- [ ] Preserve exec-entry observation separately from live reseed/reset
  qualification; do not claim SA_NOCLDWAIT survived exec if it did not.
- [ ] Seal both raw records/replays/bindings/pins and accept only this owner
  inherited-wait prerequisite. Continue remaining R0–R12 work.

No compiler or inherited-wait native binary has run at this plan checkpoint.
The preparation-resource repair is separately accepted and sealed at
`channel-preparation-owner-20261118-v1`, SHA
`c84e4b9d4a1450ae6f12d5f476d7e711f4bfe8e4da77bc7b4bd7b1a91d7bb36b`.
