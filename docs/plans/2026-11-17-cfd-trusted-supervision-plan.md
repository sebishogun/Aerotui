# Trusted synthetic pipeline supervision implementation plan

> Use executing-plans and test-driven-development task-by-task. No commit,
> push, PR, remote repository write, retained adapter or solver execution.

**Goal:** implement the remaining trusted process/service settlement and timed
audit boundary from the reviewed pipeline receipt contract.

**Architecture:** a parent owns a fresh transient user service, captures its
invocation/MainPID through a pidfd while the reviewed launcher is at a barrier,
and retains its cgroup identity/events descriptor. Actual manager exit status
and empty-cgroup settlement precede a separately enforced five-second auditor.

**Tech Stack:** Linux systemd262, Python, pidfds/selectors, cgroupv2, existing
frozen worker/metadata consumer and private bounded files.

## Existing scope and evidence

The release scope remains R0–R12, five native targets, eight workflows, four
terminal sizes, numerical/security/installation/upgrades/soak and five real
student trials. No gate is weakened or promoted by this supporting task.
The owner removed the goal wrapper; work tracking stays in repository plans,
`RELEASE_EXECUTION.md` and retained evidence, not a replacement goal.

New stage:
`../release-evidence/cfd-buffer-supervisor-20261117-1c33ov1w/`.
All267entries of `_uzcqhu8` are verified before copying. Its149green controls,
small B64 worker completion and267sealed files remain unchanged.
Worker`55906d1c…`, checker`b05adeb7…`, consumer`d3cbf77a…`, wire`429aa9e3…`,
constructor/exact/decimal are immutable dependencies in this stage.

The reviewed parent contract remains authoritative:
`2026-11-17-cfd-buffer-pipeline-receipts-plan.md:209–243`.
Metadata-only `receiptAccepted` never grants `pipelineAccepted`.

## Selection and implementation order

1. **Owned service lease (first).** Use `Type=exec`, `RemainAfterExit=yes`,
   a fresh attempt-derived unit name, manager invocation identity, live MainPID
   peer binding and pidfd. Unlike `--wait --collect`, this retains authoritative
   exit properties until explicit stop. Verify installed cgroup lifetime with
   finite fixtures before building on that assumption.
2. Verified-byte launcher/input acquisition and request/output-directory barrier.
3. Bounded timed auditor and final acceptance coordinator.

A wrapper PID/exit integer, metadata settlement claim, process-group signal or
unit name alone cannot substitute for this ownership chain.

## Task 1: service ownership adapter

Create `owned_service.py`, `service_fixture.py`, `test_owned_service.py`.
No geometry is involved in these primitive controls.

API shape:

```
OwnedService.start(command, *, attempt, request_sha256,
                   timeout_seconds=120) -> lease
lease.bind_peer(pid) -> frozen invocation/process/cgroup identity
lease.wait_exit(timeout_seconds) -> actual manager returncode
lease.observe() -> bound actual process/status/cgroup observation
lease.close() -> bounded stop/reap/settlement, never pipeline acceptance
```

- Unit name is exactly `aerotui-synthetic-<32 lowercase hex>.service`.
- Reject an existing unit without stopping/reusing it. No user service/config
  is edited. All later stop/kill calls target only this owned fresh invocation.
- A fresh independently generated creation token also enters the description.
  Same-attempt/request concurrent creators do not share that token. A losing
  or timed-out creation cannot adopt another caller's matching attempt.
- Pin `Id`, `Description` (attempt/request marker), `InvocationID`, `ExecMainPID`,
  initial start timestamp and cgroup device/inode while MainPID is alive.
  Compare peer PID to actual MainPID; open pidfd before releasing the barrier.
- Capture pending manager MainPID/pidfd/cgroup identity immediately after
  successful creation, before peer binding. Cleanup retains those handles even
  if the worker exits or leaves a writer before the socket peer is admitted.
  Unresolvable launch recovery returns an exception carrying the lease; it
  never discards unresolved ownership or extends the absolute deadline.
  If MainPID exits before those handles can be captured, nonce/invocation-proven
  targeted kill/stop is still attempted within the cleanup reserve. This
  unsupported-capture path always retains `cleanupConfirmed:false`, its actual
  manager properties and private paths; termination is not promoted into a
  missing pidfd/cgroup settlement witness.
- Hold the cgroup directory and `cgroup.events` descriptor. After MainPID
  death, require either actual `populated 0` plus an empty direct process
  roster (`events-populated-zero`), or kernel unlink of that previously
  descriptor-bound cgroup object with matching device/inode and a dead bound
  pidfd (`kernel-unlinked-owned-cgroup`). The latter retains `populated:null`;
  it never invents an events reading. Pathname disappearance alone refuses,
  as does an unlinked observation while the bound MainPID is alive.
  Normal0 on systemd262 removes the cgroup despite `RemainAfterExit=yes`.
  Kernel cgroup-v2 deletion requires no children/live members; a deleted
  cgroup cannot be revived. Reference:
  `https://docs.kernel.org/admin-guide/cgroup-v2.html` (Basics, Lifecycle).
- Match invocation/start/PID identities on every outcome query. Obtain exit
  status from the manager's `ExecMainCode/ExecMainStatus`, not child JSON.
- Cleanup may settle in terminal `failed` as well as `inactive`, with MainPID0,
  dead bound pidfd and an owned cgroup emptiness witness. This never converts
  the actual nonzero/signal outcome into success. Retain pre-cleanup observation
  and actual terminal properties before any targeted owned-unit `reset-failed`;
  a manager-wide reset is prohibited.
- Bound manager commands, pidfd waits and cleanup. No repeated/watch launch.
  Cgroup/event/roster reads have small fixed caps; no arbitrary process scan.
- Fixed manager property list is trusted local transport, not worker output.
  Worker stdout/stderr are disabled here; the later auditor gets a separately
  streaming bounded response channel.
- Resource properties remain two CPUs,2GiB,no swap,TasksMax320,RuntimeMax125s,
  KillModecontrol-group,TimeoutStop5s,Restart=no. The parent outer ceiling120s
  is not replaced by RuntimeMax125s.
- Actual manager resource properties are revalidated for observation/admission.
  Resource drift refuses acceptance but does not disable identity-proven cleanup.
  Exit-status publication may lag pidfd death; pending manager status is not
  success, and `wait_exit` boundedly rereads it under the same work deadline.
- A changed nonempty manager `ControlGroup` refuses against the captured path;
  terminal clearing is allowed only with MainPID0 and the captured pidfd dead.
  Retained-object cgroup emptiness is still required independently.
- Parent management commands use the existing local manager transport without
  inspecting environment values or creating new variables. Launched workers
  receive only the existing five explicit private environment names.

Finite fixture cases: normal0, nonzero7, wrong peer, stale invocation,
existing unit, descendant writer after MainPID exits, hard kill. Fixtures have
their own alarm and socket timeout; every parent test/build command and child
management command has a timeout. Keep private socket paths short under
`/tmp/opencode`; temporary paths are removed only after owned settlement.

**Red:** missing service API assertions precede implementation.
**Green:** actual pidfd/manager status and cgroup state, not fixture labels.
Independent source/resource review precedes using this lease for acceptance.

## Task 2: reviewed-byte launch and ownership barrier

The externally pinned supervisor and launcher are outside the seven frozen
worker sources. Their pins are trusted launch inputs frozen after review,
not self-derived receipt authority. A bounded bootstrap verifies and executes
the same launcher bytes. Fresh isolated Python loads pinned worker/consumer
bytes; existing hard-pinned component loaders still verify executed bytes.

Input files live in a distinct private launch directory: canonical request,
conditional premise and four immutable coordinate payloads, all regular0600,
one link, current UID, bounded before reading. Request sources/coordinate hashes,
counts/h/limits/premise are independently bound before worker launch.

The reviewed launcher reports the newly owned output directory identity at a
bounded handshake after creation and before geometry. The parent compares
actual socket peer PID to the lease MainPID, captures invocation/pidfd/cgroup
and output device/inode, then acknowledges. Same-UID malicious external actors
remain outside scope; fixture-induced source/file/directory swaps must refuse.
No extra file is placed in the fourteen-file output directory.

The frozen worker creates its `ReceiptStore` after input/source admission and
before `_execute`. The reviewed launcher uses a narrow `ReceiptStore` subclass
to report its already-open directory descriptor at that point, wait for one
parent acknowledgement, then return to the unchanged worker. No geometry,
budget, source-accounting or publication function is replaced. The worker's
existing origin includes this barrier; measured service elapsed also includes
isolated Python/source/input setup.

Implementation substeps (each red before source, no commits):

1. `test_trusted_launcher.py`: canonical private input acquisition controls,
   mismatched expected source pins, substituted worker bytes before execution,
   symlink/hardlink/mode/oversize/input hash refusals.
2. `trusted_launcher.py`: bounded verified-byte source acquisition and independent
   request/premise/coordinate admission. At most seven128KiB source owners and
   four immutable coordinate byte owners; source setup never replaces the
   worker's charged source scan.
3. Add actual isolated launcher/barrier controls, including refused acknowledgement
   and directory identity swap; add only the reviewed narrow store wrapper.
4. Bootstrap verifies and executes exactly the launcher bytes acquired, with
   `python -I`, no user path imports and no inherited worker environment.

The worker retains its one60sBudget/shared32B²/128Bexact/4096bits/64MiB.
No source-accounting exemption, reset, larger substitute fixture or offset tuning.

## Task 3: settlement and enforced auditor

Use one absolute parent120sdeadline, reserving10sfor settlement/audit.
The ownership lease's ordinary-work deadline ends10sbefore its absolute
deadline (half the total for finite fixtures shorter than20s). Cleanup alone
may consume that internal reserve; it is not a second deadline or extra time.
All management/cleanup/audit timeouts consume its remaining time; a failed
ownership/cleanup outcome skips acceptance rather than granting more time.
Worker service runtime includes setup; requiring its measured duration within
the request's downward limit is conservative and must be explicit.

After pidfd death, require the same invocation/PID/start identity, actual0
exit, requested measured duration and empty cgroup. A surviving writer refuses
even if later stopped. Stop/retain ownership until settlement is observed.
The lease retains sticky `postExitWritersSeen` evidence from every post-MainPID
observation, including the observation performed inside `wait_exit`. A later
empty group or successful cleanup cannot erase that earlier refusal.

Only then start a pinned no-subprocess auditor with an enforced≤5sremaining
timeout, bounded4096-byte response, private five-name environment and the
externally expected request/directory identity. Worker/auditor stdout/stderr
are disabled; the private socket response is stream-limited during collection,
not only after `communicate`. On block/overflow/error,
terminate/reap owned processes; never report acceptance before settlement.

Only `supervise_pipeline` may produce conditional synthetic
`pipelineAccepted:true`, after the complete owned chain. `meshAccepted:false`
always remains. Unit, attempt, request and directory swapping, wrong/stale
process status, actual worker kill, surviving writer and blocked/overflowing
audit all need controls. The original worker/consumer tests remain unchanged.

## Completion and verification

After scoped review, run bounded affected controls/docs/diff and seal source,
launch/settlement/output identities and inactive-owned-service evidence.
No full-size7148synthetic run before the frozen supervision/control gates pass.
No retained mesh/native/scientific or public-release acceptance is implied.

## Execution status

- Task1 service primitive: implemented; scoped source review clear. Includes
  actual creation races, wrong peers/invocations, property drift, post-exit
  writers, early capture failure, cleanup reserve and cgroup replacement.
- Task2 pinned launch/barrier: implemented; scoped source review clear. Worker
  and all seven dependencies remain unchanged; source verification does not
  replace the worker's charged source scan.
- Task3 auditor/coordinator: implemented; scoped source review clear.
  `supervise_pipeline` crosschecks actual manager outcomes, sticky writer
  evidence, elapsed bounds, exact Boolean flags, bounded audit EOF and
  directory identity before conditional acceptance. Both leases share the
  outer absolute deadline, narrowed through `absolute_deadline`.
- Final complete affected run:220 pass/0fail in34.110s; original149 plus71new.
  Bootstrap setup shares the externally anchored absolute deadline, including
  its five-second recovery/publication reserve. Recovery retains full nonce/
  invocation/process/cgroup ownership before any targeted action or handoff.
- Final reviewed11-source manifest: `REVIEWED_SUPERVISION_PINS_V3.json`,
  SHA256 `ee3b0d3c6d6be520c7fdc297772e40fc792fa42676caa25fddf3d49ac6d7a591`.
  V1/V2 manifests and matching reviewed source snapshots remain historical.
- External pinned-bootstrap V3 B64 qualification: completed in
  `reviewed-b64-r4svn0n9`; supervisor384.946ms, worker254.617ms, auditor50.438ms.
  Both actual exits0, both held cgroup witnesses empty, both cleanups confirmed
  and both units independently rechecked inactive. Canonical audit response:
  282bytes, SHA256 `4a3e914346413847e28ff48cbb121ad334d1cccbe908e74260fb7adb87467888`.
  V2's earlier run is retained as partial-response-retention evidence.
- Evidence sealed:3,686 entries in `SUPERVISION_CHECKPOINT_SHA256SUMS`,
  SHA256 `77e64a2dc9b400c9c770c6398558ea24f90291c944726bd6b67d1f0719ce04b9`.
  All267 prior entries and18 copied source/test/fixture files are reverified;
  all401 explicitly retained owned unit/invocation IDs are rechecked inactive.
- Next unfinished phase: freeze/review the separate literal7,148-boundary
  synthetic fixture and its conditional clearance premise before its single
  unchanged-limit run. Retained admission and broader R0–R12 acceptance stay open.
