# Supervisor native stalled-descriptor implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use executing-plans and test-driven-development.
> No commit,push,PR,remote repository write or publication.

**Goal:** Exercise actual kernel backpressure on helper fd1/fd2/fd4 while control
and deadlines remain responsive,independently of consumer-buffer capture.

**Architecture:** Extend only the existing finite C fixture with a transport-
driver mode. It owns5real CLOEXEC pipes and spawns the unchanged helper with
fd0–4. TypeScript runs the driver and validates its bounded report/real receipts.
The fixture keeps its independent8sSIGALRM;every test/build has an outer timeout.

**Tech Stack:** C11/static musl/pinned Zig0.16.0,existing preparation recipe,
Linux pipe2/poll/ioctl(FIONREAD)/F_GETPIPE_SZ,existing ABI1decoder,Bun1.3.14.

## Selected design and alternatives

1. **Native pipe owner (selected):** no JS reader touches internal stalled
   descriptors. Observable kernel capacity/fullness establishes the barrier.
   Reuses the finite fixture/build entrypoint;no new runtime asset/dependency.
2. Bun Socket.pause:rejected for this gate;the retained paused operation loses
   bytes and does not establish recoverable stall semantics.
3. External Python/systemd test driver:unnecessary new plumbing;systemd remains
   only the existing outer test isolation,not a student runtime dependency.

The owner authorized routine engineering choices and DeepSeek implementation
agents. DeepSeek V4.1 Flash may own only `native/xfoil-supervisor/fixture.c`;
parent owns tests/docs and runs acceptance. No shared-file editing in parallel.

## Fixed interface

`fixture transport-driver ABSOLUTE_HELPER_PATH MODE`,MODE=`stdout`,`stderr`,
`receipts`. Driver mode dispatches before creating the root's `executed` marker.
Existing fixture modes/arguments and their marker remain unchanged.

The driver report is one bounded JSON line:

```
{
  "mode":"stdout",
  "capacity":4096,
  "bufferedAtStop":4096,
  "stopSent":true,
  "helperPid":123,
  "helperReaped":true,
  "helperExitCode":0,
  "helperSignal":null,
  "outputEof":[true,true],
  "receiptEof":true,
  "prefillBytes":0,
  "receiptHex":"7b..."
}
```

Numbers above illustrate the schema,not expected observed PIDs/capacity.
Hex encodes **only helper receipt bytes** after any known test filler is removed.
Report≤16KiB,receipt storage≤4096bytes,control≤64bytes;fixed buffers/no output
transcript. Counters/fullness/error states are real observations,not templates.

## Driver state and boundaries

1. Prepare5CLOEXEC pipes with endpoints initialized/owned immediately. Set parent
   readers nonblocking. Optionally reduce stalled pipe capacity to4096;record
   the actual F_GETPIPE_SZ result,never silently assume it.
2. For stdout/stderr:fork/exec helper,close all parent-held helper ends,write
   complete `fixture\n` input+EOF. Drain receipts/opposite output continuously.
   Use helper execution timeout86400000ms(24h),not a short solver timeout that
   could accidentally make an ignored STOP appear responsive. The fixture's
   independent8s watchdog and driver5s deadline still bound the experiment.
   After actual READY,send START. Root mode `flood-stdout` or `flood-stderr`
   writes a finite256KiB known pattern;it may block on its owned output.
   Do not read the selected stalled descriptor before helper exit.
3. Observe selected pipe's queued bytes with FIONREAD;only equality with actual
   capacity permits STOP. Record bufferedAtStop and stopSent. A5s monotonic
   driver deadline fails if the barrier/exit/EOF is missing;20ms poll turns are
   bounded condition/event waits,not a timing guess that the pipe is full.
4. While the selected data descriptor remains unread,require helper exit and
   reaping. Only afterward drain that remaining pipe through actual EOF.
   Require opposite output/receipt EOF independently. Test-side receipt decoding
   requires terminal reason:stop,reaped1/quiescent/drained and root procfs absence.
5. For receipts:fill fd4's pipe to EAGAIN before helper fork,record exact filler
   count/capacity. Keep it unread through helper exit;queue STOP without START,
   never launch a solver. Expected helper exit70 after bounded failed delivery.
   After reaping,drain filler/remaining bytes through actual EOF. Require no
   root marker/no STARTED and classify missing receipt proof as failure,not
   successful settlement. This covers no-child blocked receipt delivery only;
   post-fork blocked-receipt ownership remains a later required control.
6. Handle EINTR/partial writes,all fork/exec/dup/close failures explicitly.
   Native driver child descriptors≥5 close before helper exec;no parent endpoint
   alias can withhold EOF. Normal path reaps its direct helper;failed workspaces
   remain evidence. The outer service/fixture watchdog are independent backstops,
   not successful cleanup proof or arbitrary-descendant ownership acceptance.

## Test-first work and verification

Files:modify `native/xfoil-supervisor/fixture.c` and
`src/__tests__/integrations/native-supervisor-native.test.ts` only.

1. Parent adds3controls expecting driver success/fullness and actual receipts.
   Run against the old fixture;retain the argc/missing-driver red before C edits.
2. Delegate C fixture implementation only,with this exact schema/contracts and
   no test/build/commands. Parent continues independent TS assertions/docs.
3. Parent runs the3controls once under timeout180s/test20s,private5-variable
   environment,2GiB/no swap/two CPUs/TasksMax320/Runtime185s. Preparation test
   retains120s compiler deadline. Inspect any failure before changing code.
4. Read-only scoped review;negative barrier/EOF controls must show assertions
   reject false success. Run same8-file206-test selection plus these3controls,
   typecheck/lint/docs/diff and native/source/cleanup/checksum audit.

No production helper change,API migration,cap increase,scientific experiment,
platform/native ownership acceptance or publication is authorized by this batch.

## Review amendment — READY precedes the fd4 responsiveness barrier

The first3controls compile and pass after correcting the test's Bun synchronous
`signalCode` expectation from null to undefined. Review finds the prefilled fd4
case can also pass on startup exit70;it does not establish control-loop readiness.
The initial3/0 receipt remains historical,not receipt responsiveness acceptance.

Selected correction under the owner's routine-engineering delegation:

- `receipts` drains actual READY first,then fills fd4 through a dedicated
  test-only writer duplicate. Close that duplicate before STOP and before any
  exit/EOF wait;all inherited child copies still close immediately after fork.
- Keep START withheld. Record actual capacity/fullness,then STOP. With the24h
  execution timeout and5s driver cutoff,ignoring STOP cannot pass by the helper's
 5s prelaunch timeout plus1s failed-delivery timeout.
- Preserve the original prefilled-before-fork case as `receipts-prefilled`,
  explicitly only a blocked-delivery failure control. It cannot qualify
  responsiveness. Both cases require exit70,actual EOF and failed terminal proof.
- Test a finite helper that reads queued control then exits70 without READY.
  `receipts` must reject it,not publish a successful driver report.

Alternatives:accepting exit70 alone is rejected by the reproduced startup alias;
test-only changes to the production helper add unnecessary qualification seams.
This amendment changes only the finite fixture/controls,not the frozen ABI or
production helper. Parent retains the red before the fixture correction,then
reruns the native selection and requests scoped review. No commit.

## Scoped verification checkpoint

Original missing-driver0/3red,initial Bun signal-expectation0/3failure and
review-driven0/3startup-alias red are retained. Corrected6/0preparation+native
selection and211/0affected selection pass. Two external C mutants reject a
missing fullness barrier and a retained-parent-writer missing EOF. The
repository fixture is never mutated for those controls.
Read-only follow-up review reports no remaining concrete finding within scope.
Native ownership/caller/security/release acceptance remains unfinished;see the
supervisor execution checkpoint for exact remaining gates.
