# Synthetic buffer pipeline receipt implementation plan

> Use executing-plans and test-driven-development task-by-task. No commit,push,
> PR,remote write,retained admission or mesh/native/solver execution.

**Goal:** bind the four reviewed synthetic representation stages into one
supervised attempt whose partial or interrupted output cannot pass a parent
acceptance gate.

**Architecture:** a fresh worker loads pinned component source bytes,executes
construction→binary checker→decimal round-trip→parsed checker under oneBudget,
and atomically publishes bounded stage evidence and a distinct terminal receipt.
An independent metadata/file consumer checks the expected request,actual worker
exit,complete stage sequence,cross-stage digests and actual artifact bytes.
Stage-local certificates alone cannot become terminal success.

**Tech Stack:** Python/NumPy,existing frozen components,exclusive private
directories,regular files/SHA-256,canonical bounded JSON,systemd/timeout.

## Existing contracts remain authoritative

This implements the remaining parent/receipt obligation in
`2026-11-16-cfd-buffer-representation-plan.md`,not another geometry construction.
Evidence stays in`../release-evidence/cfd-buffer-representation-20261116-rwz14hwy/`.
All168representation checkpoint entries are verified and archived before work.
The current reviewed components remain immutable:

| Source | SHA-256 |
| --- | --- |
| constructor.py | `613fc1418054e8572e4895a893f49e5e301f5b1ffd163911e8f402f5b2f5c6af` |
| exact.py | `0c4103619f93eedbc31bf6caf2726d87e9ed1c59fd0076f971b0c5fc21739e60` |
| checker.py | `9074d0f860367d179eadae55f5082981ff51a9bed8e05ca219cfbc2930a0b8d1` |
| serialization.py | `34f948752f1a9eae7ece8236b529a313d7f9394cdf066a0c3cf03164c30f5c10` |

No scientific/resource limit changes:even loops≥4,B≤8192,one60sworker
pipeline budget,32B²shared record work,128Bshared exact contacts,4096-bit exact
guards,64MiBexplicit backing,2GiB/no swap/two CPUs. Outer timeout120s,
service125s/TasksMax320/KillModecontrol-group/TimeoutStopSec5remain mandatory.
Fixed177274/remaining422726/total600000cells,affine<0.2,adjacent-volume<10
remain outside this synthetic component and unchanged.

## Worker ownership and request

New source files:`pipeline.py`,`receipt_gate.py`,`test_pipeline.py`in the
evidence directory. No reviewed component source is edited.

Proposed API:

```
run_pipeline(originals,*,h,premise_bytes,expected_premise_sha256,
             attempt,output_dir,timeout_seconds=60,max_work=None,
             max_exact_pairs=None) -> bounded outcome
consume_pipeline(output_dir,*,expected_request,returncode) -> bounded disposition
```

The worker's request is canonical JSON containing:

- schema`synthetic-buffer-pipeline-request-v1`;
- attempt:exactly32lowercase hex characters,parent-selected and fresh;
- counts:two admitted even loop sizes;h:canonical positive numerator/denominator
  strings,through the existing guarded dyadic admission;
- four ordered original coordinate hashes,premise SHA,and exact component source
  pins above;
- actual downward-only time/work/contact limits and frozen bit/storage ceilings.

`expected_request`is a parent-owned copy,not learned from worker output.
The canonical request's SHA binds every receipt. Caller originals must satisfy
the immutable-byte-backed array contract and exclusive acquisition;all parent
input hashes are independently established in charged≤1024-byte chunks.
The worker owns its constructor/parsed arrays and exposes no arrays before
completion. Fresh process source loads verify and execute the same bounded
source bytes;no mutable-path reopen after verification. Missing/wrong component
source refuses before geometry. No retained trust/source adapter is provided.

Clock starts before per-attempt metadata admission;oneBudgetis created with
only the remaining≤60s,and reused across all stages,artifact I/O and receipt
publication. Component imports/setup remain externally supervised. No newBudget
after a failure. Downward limits cannot manufacture a new allowance at a stage.

## Exclusive files and atomic publication

`output_dir`must not exist. The worker creates it0700and refuses reuse rather
than deleting or replacing anything. Open the owned directory by descriptor.
All evidence files are regular0600with the current UID;do not follow symlinks.
The consumer requires a current-UID0700real directory and regular0600files,
one link each. Directory identity must remain bound during all descriptor-relative
operations. Paths inside metadata are fixed basenames,never caller traversal.

For every artifact/receipt:exclusive temporary0600file in that directory,
bounded writes,fsyncfile,atomic no-overwrite publication,unlinktemporary,
fsyncdirectory. No existing final file is overwritten. Kill before publication
leaves only nonacceptable partial evidence;kill after publication still fails
the mandatory worker-exit check. A complete-looking file is not process success.

Fixed array artifacts:

| Name | Exact bytes |
| --- | ---: |
| binary-x.bin,binary-z.bin | each44B |
| quads.bin | 64B |
| macro-ids.bin | 16B |
| parsed-x.bin,parsed-z.bin | each44B |
| decimal.txt | 1…352B |

All arrays are little-endian canonical rosters;connectivity/ownership remain
unchanged between binary and parsed certification. Write/hash at most1024bytes
per call,with≤128rows precharged before consumption. Require actual artifact
digests to equal the corresponding trusted stage result,not constructor hashes
alone. Output backing views do not become a second input-sized allocation.

## Receipt state machine and bounded wire format

`running.json`binds attempt/request/source identities,stage`pipeline`,
state`running`,`meshAccepted:false`,representation digest explicitly unavailable.
It is never acceptable as completion.

Exactly four completed stage receipts:

1. `stage-0.json`:stage`constructor`,state`completed`,disposition
   `constructed-unassessed`,binary coordinate and connectivity/owner digests.
2. `stage-1.json`:stage`binary-checker`,state`completed`,disposition
   `conditional-buffer-representation-only`,same binary/graph digests,premise
   SHA,counts and conditional trust.
3. `stage-2.json`:stage`decimal-round-trip`,state`completed`,disposition
   `round-trip-only`,serialized digest plus parsed coordinate digests and the
   same graph identity. Parsed coordinate digests must equal binary digests.
4. `stage-3.json`:stage`parsed-checker`,state`completed`,disposition
   `conditional-buffer-representation-only`,same parsed/binary/graph/premise
   identity and conditional trust.

Every stage carries attempt,request SHA,ordinal,stage name,representation
digests,and`meshAccepted:false`. Stages cannot be reordered,duplicated,skipped,
or substituted by a terminal-looking stage certificate.

Only after all four complete,all identities match,and the shared budget passes
a final check may`terminal.json`carry state`completed`,stage`pipeline`,
disposition`conditional-buffer-pipeline-only`,the ordered four receipt hashes,
the exact artifact manifest and final shared counters/elapsed time.
It preserves conditional trust and`meshAccepted:false`.

A normal stage refusal or exception may publish a bounded failure terminal
receipt with state`failed`,stage of failure and disposition`not-assessed-*`.
Retain only a bounded constant error category/message,counters and digests of
already completed stages;never exception objects/tracebacks/partial arrays.
This fail-only publication is≤4096bytes and cannot revive a failedBudgetor
yield success. OOM/kill/write failure may leave no final failure file;absence
is still a refusal.

Canonical sorted compact ASCII JSON+newline;unknown/duplicate fields and
noncanonical bytes reject. Per-stage≤65536bytes,terminal≤1MiB,request/running
≤16384bytes. Reader admits byte size before allocation/decode;integer tokens
bounded before conversion,finite numbers only,depth/type/schema fixed.
Worker memory/record/deadline counters are validated as non-Boolean integers
within request limits and elapsed≤60s;they are metadata,not independent
measurement of actual Python allocation or geometric predicate counts.

## Independent parent gate

The consumer performs no geometry,solver,triangulator or scientific acceptance.
It has a separate bounded≤5sfile/metadata audit after worker settlement within
the unchanged outer120sprocess envelope;it does not grant more kernel time.

It rejects unless:

1. actual worker returncode is exactly0—not signal,timeout/OOM,Boolean or missing;
2. running/request/terminal identities equal the externally expected request;
3. terminal state/disposition and all four complete stage schemas are exact;
4. receipt hashes,ordinals/names/dispositions,source pins,premise/count/h and
   cross-stage coordinate/graph/decimal digests agree;
5. actual regular artifact bytes/sizes/digests match the complete fixed manifest;
6. counters/elapsed and conditional trust/mesh-not-accepted semantics hold.

Parent failure output is always bounded and has`pipelineAccepted:false`,
`meshAccepted:false`. Conditional success may set`pipelineAccepted:true`only
for this synthetic pipeline;it never promotes a retained mesh/scientific tuple.

## Test-first tasks

1. Freeze/review this parent contract before implementation;resolve identity,
   file-ownership,counter/deadline or success-consumption gaps.
2. Add missing-API reds. Success uses the already tested B=64literal fixture,
   h=1/128,A=1/16,oneBudget. No full-size run.
3. Add false-success controls:binary-only/stale/wrong attempt/source/premise/
   request;decimal or parsed failure;mutated source/parsed/graph/serialized
   digests;missing/reordered/forged stage receipts;upward counters/Boolean types;
   nonzero/killed process despite terminal bytes;duplicate/unknown/noncanonical/
   oversized JSON;file symlink/hardlink/traversal/mode/size faults.
4. Implement metadata gate and worker separately against those reds. Verify
   no overwritten user files,no per-stage budget reset,no exception retention.
5. Use one finite child fixture with a receipt barrier;send actualSIGKILLafter
   binary completion and verify parent refusal/settlement without terminal
   success. Test serialization interruption/partial publication and final expiry.
   Every child has a timeout and owned cleanup;no repeat/watch/poll loop.
6. Independent source/correctness and resource reviews,then bounded affected
   controls/docs/diff/evidence sealing. Preserve all failed attempts.
7. Only afterward freeze the literal full-size synthetic fixture and its
   premise/parent launch pins,then execute the one planned7,148-boundary pipeline
   under unchanged bounds. Failure is retained,not offset/limit tuning.
8. Keep retained execution disabled and fullR0–R12incomplete until all remaining
   fitted graph/initializer/quality/native/scientific/platform/student gates pass.

Commands:existing private five-variable env/systemd envelope;tests use
`timeout120s /usr/bin/python3 -m unittest discover -s <evidence> -p test_pipeline.py -v`.
Missing APIs must produce assertion failures before source;all verification
commands and nested subprocesses carry explicit timeouts. No commits.

## Reviewed contract clarifications (supersede provisional wording above)

### Trusted launch,settlement and source identity

The parent launch expectation additionally pins`pipeline.py`,`receipt_gate.py`
and the supervisor/verified-byte launcher. These new pins are external inputs
frozen after source review,not self-referential constants embedded in the pinned
files. Substitute worker bytes with unchanged component pins must refuse before
geometry. The consumer's own reviewed identity is checked by that trusted
launcher,not established by a receipt it is reading.

`consume_pipeline(...,returncode)`alone is a **metadata control API**,not the
public pipeline acceptance boundary. Its result may report`receiptAccepted`,
but`pipelineAccepted`remains false without trusted supervision. Add
`supervise_pipeline`as the actual acceptance boundary. Its sealed launch
expectation binds attempt,request SHA,worker/source pins and the attempt
directory's device/inode identity. It obtains the actual process outcome from
its owned process/service handle—not from JSON or a caller's integer.

Production acceptance requires the trusted supervisor's settlement record:
exact attempt/request/directory/service identity,actual exit0,measured worker
elapsed≤the requested downward limit,and owned writer settlement before audit.
Use the existing systemd control-group envelope;the service must be settled
with its control group empty before the audit process may accept. A surviving
writer or stale/wrong process result refuses;group-signalling alone is not
ownership proof. External same-UID malicious actors are outside this component's
threat model;fixture-induced directory/file swaps must nevertheless refuse.

The metadata API is testable with explicitly named fixture settlement inputs;
those tests do not substitute for actual supervised acceptance. The separate
audit runs in an owned child with an enforced5stimeout and bounded≤4096-byte
response. Reserve up to10sfor settlement/audit within the unchanged120souter
envelope. Every barrier,worker,audit and cleanup operation has its own finite
timeout. On failure stop/reap owned processes through their supervisor;do not
delete paths or claim settlement while writers may survive. The worker itself
does not launch subprocesses;the surviving-writer control is a distinct
adversarial fixture,not a permitted worker capability.

### Deadline through publication

The worker records one monotonic origin before request admission and never
resets it. After terminal encoding,write,file fsync,atomic publication and
directory fsync,it must perform a final shared-budget check before success
settlement. Expiry makes the worker exit nonzero even if completed-looking
terminal bytes already exist;the parent rejects those bytes. Check elapsed
against the request's actual downward timeout,not merely60s.

Blocking fsync/read operations remain bounded by the external service/audit
timeouts,not by cooperative checks. Tests expire during each terminal operation
and require nonzero settlement and parent refusal.

### Explicit metadata,I/O and disk ledger

- Source loads:at most7files,each≤128KiB,total≤896KiB;verify and execute the
  same source bytes. These source owners are setup-lifetime,not copied per row.
- At most14published fixed files:7array/text artifacts and7JSONfiles
  (request,running,4stages,terminal). At most1exclusive temporary publication
  file is live. No publication retries or whole-artifact materialization.
- Artifact payload≤608×Bbytes,at most4,980,736bytes atB=8192. Total published+
  temporary on-disk bytes≤8MiB. Parent reads are≤1024bytes;worker writes/hash
  use zero-copy bounded backing views. Short writes advance only within the
  same admitted chunk;zero-progress/error refuses,never restarts an artifact.
- Published metadata aggregate≤2MiB;simultaneously retained encoded/decoded/
  canonicalization byte owners≤4MiB,separately reserved against the unchanged
  64MiBexplicit ceiling. Python container/allocator overhead is not this byte
  metric and remains covered by the2GiBprocess envelope.
- JSON admission:before decoding,file caps plus aggregate allowance;depth≤8,
  at most256total containers,at most4096total scalar values,no container with
  >128members,no string>8192ASCIIbytes;numeric tokens≤20digits,no floating/
  nonfinite literals,Booleans accepted only in their exact schema positions.
  Schema/type/field-name restrictions follow those structural limits.
- Canonicalization/parsing/source hashing/receipt hashing/I/Oeach precharge
  `ceil(bytes/8)`records in≤128record chunks **before** that scan/call. Fixed
  schema validation additionally charges visited scalar/container counts.
  Whole JSON encode/decode calls are indivisible,admitted by those byte/object
  caps,with deadline checks before/after and external timeout enforcement.
  Input-sized binary/text scans remain bounded chunks;no unbounded directory
  enumeration. A stray-file check stops after at most16directory entries.
- Retain only bounded parsed metadata needed for four-stage reconciliation;
  release superseded encoded buffers before opening the next receipt. Source/
  metadata reservation and old/new overlap are explicit,not a new work limit.
  Oversized input refuses before decode;allocation faults remain resource
  refusals,not invalid-geometry diagnoses.

### Typed cumulative counters

The phrase`32B²per stage`in the earlier representation plan is superseded:
work and exact contacts are **shared totals across the whole worker**.
Counter fields are non-Boolean nonnegative integers:

```
work,exactPairs,currentArrayBytes,maximumArrayBytes,
sortComparisonEnvelope,lookupComparisonEnvelope,
artifactBytesWritten,metadataBytesProcessed
```

Work≤requested max_work≤32B²,exactPairs≤requested max_exact_pairs≤128B;
peak/current backing≤64MiB,current≤peak. Peak is high-water reservation,not
post-unwind live storage. Successful stage counters are snapshots before their
own receipt publication;the next stage includes that publication's work.
All cumulative totals/high-water fields are nondecreasing,while current backing
may decrease through explicit owner release. Terminal counters reconcile after
all stage publications and are explicitly labelled
`before-terminal-publication`;last publication work is enforced by the same
Budgetand the post-publication success check,not falsely claimed as included
in that earlier snapshot. Trusted settlement supplies final elapsed/actual
status and cannot be replaced by terminal counters.

The sort envelope is a charged bound,not measured comparisons. Across both
checkers it is≤`1560B*(ceil(log2(176B))+1)`;lookup comparisons are≤
`32B*(ceil(log2(19B/2))+1)`. Both must be present and cumulative. Metadata/I/O
counters are separately bounded by their admitted aggregate byte ledgers.
Individually in-range but decreasing,omitted or inconsistent stage/terminal
counters refuse. Gate checks requested elapsed limit and full counter schema.

### Failure publication and controls

One best-effort failure publication only,≤4096bytes,no retries,no recursive
reporting. Use a fixed literal category from`input`,`representation`,`resource`,
`io`,`internal`;never format/stringify an arbitrary exception,even before
truncation. No traceback/exception/partial-array object survives in a returned
failure. It cannot use or reset a failedBudget,and it cannot issue success.
Its bounded encoding/I/O gets at most1scooperative time and remains subject to
external termination if blocked. Failure-publication failure leaves partial
evidence and nonzero outcome;cleanup does not enumerate/remove arbitrary files.

Required additional controls:changed orchestration pin;expiry during each
terminal publication step;decreasing/omitted sort counters;downward-time
violation;source/metadata oversize before decode;short-write/no-progress;stray
file;wrong/swapped directory or file identity;surviving writer/stale process
result/blocked audit;failure encoding/write/fsync failure with exhaustedBudget.
The actualSIGKILLfixture kills the **owned service/control group**,not merely a
`timeout`wrapper PID that might leave its Python child running.

## Wire/I/O execution checkpoint

Both independent design follow-ups clear the amended contract for implementation.
That is not supervised acceptance. The16pipeline API controls fail by assertion
on missing worker/gate APIs before source. No kill fixture has been executed.

The first implemented dependency is the bounded metadata codec/receipt store in
`receipt_gate.py`;it issues no `receiptAccepted`or`pipelineAccepted`result.
Ten missing-API assertion reds precede implementation,then10controls pass.
Independent review exposes late structural admission,temporary-file identity
substitution,an allocation-time descriptor leak,mutable write/hash byte drift,
whole-artifact buffering andASCII_DELsize prediction. Expanded controls retain
13assertion failures and one exception before repairs.

Repaired source`a5ce2d60f9d3777c3629fde67b106837e4a899b6a7436d2306a944eb5ebe1fd1`
has21controls passing0.026s,service132ms/CPU114ms/26Mpeak/0swap.
It lexically admits structural caps before JSON decode,keeps the opened
descriptor through publication and checks its temp/final identities at link
transitions,closes the descriptor on hash-allocation failure,and handles all
ASCII characters. Artifact auditing is streaming;only bounded JSON metadata
may use the bytes-returning reader.

The initial zero-copy publication wording is refined for mutable input owners:
each active write/hash chunk has a private immutable snapshot≤1024bytes,
precharged for its additional copy. It is never whole-artifact materialization.
The worker must account for that bounded scratch and still establish grouped
source/metadata reservations;those orchestration obligations are not implemented
or inferred from these primitive controls.

Controls cover actual≤1024-byte read/write/hash calls,short-write progress,
no-progress refusal,temporary and mid-read entry swaps,truncation,SHA-constructor
allocation failure,link/unlink/write/file-fsync/directory-fsync errors,deadline
crossing before/after publication,and refusal to reuse a partial store with a
fresh budget. The earlier `max_work=0`control refuses at the firstBudgetcheck
before opening a temporary;it is distinct from the new post-write exhaustion
control and did not contradict the initial10green log.

Source/resource repair follow-ups are pending at this checkpoint. Actual
worker,state-machine/receipt consumer,trusted supervisor,source/metadata
reservations/cumulative counters,process-kill/surviving-writer/audit controls,
and full-size execution remain unfinished. The reviewed geometry components
and prior168-entry checkpoint are unchanged.

A subsequent targeted review identifies final-entry substitution during
directory fsync,short-write suffix-copy amplification and uncharged dictionary
key scalar visits. Three assertion reds precede the final repair:recheck the
final entry against the still-open descriptor after directory fsync;use
memoryview suffixes of the same immutable chunk;precharge key scalar visits.
Final source:
`429aa9e36a45d6b74f2af672ac4c887005c2a2c5c12d0f063f7d77e60782259a`.
`receipt-wire-final.log`:24methods pass0.034s,service140ms/CPU122ms/27.3M/0swap.
The one-byte short-write control proves1024write calls share one immutable
chunk owner and match the actual file hash;the final-fsync swap control retains
substituted evidence and terminal-store failure. Correctness follow-up clears
this wire dependency;final resource follow-up is pending here. No worker or
pipeline gate is declared complete by these primitive results.
The final resource follow-up also clears this scoped dependency. Integration
must reserve up to2048bytes of simultaneous chunk payload:the previous owner
may still be referenced by its view while the next≤1024-byte owner is created.
Python view/object overhead remains outside that payload metric. This does not
qualify orchestration reservations or full-size fit.

## Worker / metadata integration checkpoint: 4u32wv20

The next stage is
`../release-evidence/cfd-buffer-pipeline-20261117-4u32wv20/`.
All382prior wire-checkpoint entries are verified before copying the unchanged
geometry and wire dependencies. The wire source is now named`receipt_wire.py`;
new`receipt_gate.py`implements only typed metadata consumption.

Worker`3cdd9298…`and consumer`d3cbf77a…`implement seven bounded source pins,
one shared Budget,grouped source/metadata/chunk/input reservations,four ordered
receipts,artifact binding and one literal-category failure publication.
`make_request`source hashes are fixture conveniences,not reviewed launch
authorization. A required`expected_sources=None`refuses before acquisition.
Supervision/launcher pins remain external to the seven worker-source entries.

Implementation reviews expose and controls reproduce post-audit entry swaps,
impossible/constant cumulative metadata accounting,understated persistent
backing,retained oversized immutable roots and an external-source expectation
bypass. Repairs retain identities through the final audit,reconcile mandatory
publication deltas and complete backing owners,and refuse the bypass.
Both scoped repair follow-ups clear these defects;neither clears integrated
fit or supervised acceptance.

Actual no-descendant fixture SIGKILL after the binary-stage receipt is reaped
with returncode-9,no terminal receipt and metadata refusal. That fixture does
not establish trusted service/cgroup writer settlement.

**The frozen B64 receipt-enabled control fails its work budget.** Final-source
probe:source admission33,802records;parsed checker refuses128at131,025of131,072.
Worker exit disposition is`not-assessed-resource`,returncode2,failedBudgettrue.
Initial probe33,110source records/130,973+128refusal is preserved separately.
No budget reset,source-accounting exemption,larger replacement control fixture,
offset tuning or limit increase is used.

The full affected selection is143tests:130pass/13assertion failures/0errors in
2.747s. Positive producer guards expose—not suppress—blocked artifact/state/
publication controls. Nineteen separately selected metadata/owner/late-expiry/
SIGKILLcontrols pass0.230s;they are not a whole-pipeline green claim.

Integrated fit,terminal success-path publication faults,trusted supervision,
surviving-writer/blocked-audit controls and full-size testing remain unfinished.
The original R0–R12/scientific gates remain unchanged.

## Integrated work-feasibility repair: _uzcqhu8

The sealed4u32wv20failure remains unchanged. A new stage verifies its142entries,
copies identical sources and changes only the contact checker plus its worker
dependency pin. Existing strict bounding-box rejection moves before queue
insertion;disjoint occurrences no longer construct/store keys,enter heapsort
or enter the sorted scan. All176Bcandidate visits remain precharged;touching
boxes,exact predicates/order/count,backing capacity and every limit remain.

Checker`b05adeb7…`/worker`55906d1c…`pass the initial147affected controls;
all13integrated positives now pass the unchanged B64fixture. Eight differential
cases preserve exact rosters and certificates. B64queue11168→2592saves17152
charged records per checker. Actual integrated work108319≤131072with3840exact
calls≤8192,all four stages and terminal published under the same Budget.

Scoped correctness/resource reviews clear this work-removal change,not
performance or release acceptance. More duplicate box evaluations/scalar
allocation churn may affect CPU;runtime improvement is unmeasured.
Six actual-process terminal expiry controls all settle exit2/refusal;link/
directory-fsync/post-publication controls preserve completed-looking bytes.
Trusted supervisor/cgroup-empty writer settlement,timed audit and full-size
execution remain unfinished. No retained geometry or solver is loaded.
