# Supervisor continuous output capture implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use executing-plans and test-driven-development.
> No commit,push,PR,remote repository write or publication.

**Goal:** Replace the unsupported paused-reader application path with one bounded
continuous capture,without accepting raw Socket pause recovery.

**Architecture:** Private continuously flowing byte readers,one incremental
stdout string accumulator,a64Ki UTF-16-code-unit stderr ring,two UTF-8 decoders
and a marker-length suffix. No second retained raw transcript. Publication waits
for helper exit,receipt EOF,actual data EOF,matching byte counts and a bounded
consumer-ready permission. The full native admission manager is not implemented
by this component.

**Tech Stack:** Bun1.3.14,TypeScript,node:stream,TextDecoder,existing ABI1codec.

## Frozen evidence and scope

`0as04ob1` contains62verified checksums,including the raw-paused175-test
174/1failure,source snapshot and independent Bun/Node comparison. New work is
retained in `xfoil-supervisor-capture-20261116-sawnp98z/`. The original supervisor
contract SHA`a0cb15d5` remains unchanged. This plan implements the selected
transport amendment,not a new scientific construction or relaxed EOF proof.

## Task1 — pure bounded capture

Files:create `src/integrations/native-supervisor-output.ts` and
`src/__tests__/integrations/native-supervisor-output.test.ts`.

1. Add a missing-module assertion outside all expected rejections. Run one
   explicitly bounded private-environment batch;retain the missing-feature red.
2. Implement `SupervisorOutputCapture(stdout,stderr,onFailure)`.
   Expose `drained:Promise<void>`,`stats()` and consume-once
   `consume({exit,receipt},consumerReady?,consumerTimeoutMs?)`;no pausable stream.
   `receipt` resolves only after the caller's actual receipt EOF/decoder finish;
   `exit` resolves from helper `exit`,not `close`. Stats expose counts,state and
   retained code-unit lengths,not accumulated text.
3. Check combined32MiB raw bytes before decoding. First failure clears retained
   text,latches a typed failure and requests stop once. Remaining output is
   counted with safe saturating integers and drained/discarded,never paused.
   Error/close-before-end rejects;exit/receipt alone cannot certify raw EOF.
4. Keep one stdout string and64Ki stderr-code-unit tail. Flush both decoders on
   actual end;incomplete UTF-8 uses the existing replacement policy. Count
   `Point added to stored polar` using only the new decoded chunk plus the
   marker-length suffix,never the accumulated transcript.
5. `consume` accepts only settled/reason:exit/root0/signal:null/quiescent/drained
   plus helper0/no signal,actual EOF and exact separate receipt byte counts.
   Consumer-ready wait starts after those proof gates;default5000ms,configurable
   only downward for callers/controls. Timeout/rejection fails and drops capture,
   never returns truncated output. Duplicate consumption rejects.
6. Normalize CR/CRLF once at consumption,then clear accumulator references.
   The result is transferred to the caller. The job must retain admission/
   storage credit through that transfer or explicit failed-owner handoff;
   `stats()` records retained/consumed/failed component state,not native ownership.

Memory model:runtime byte chunk plus incremental decoder state;stdout≤64MiB
UTF-16payload for32MiB invalid-byte input,stderr≤128KiB payload. Decoder chunk,
string-rope flattening,marker suffix+chunk scan and final normalization may
temporarily coexist. No zero-allocation or256MiB application bound is claimed.
Measure conversion peak separately under bounded resources. Full manager/
consumer-credit integration remains an unaccepted later caller requirement.

Implementation uses a fixed128KiB Uint16Array for stderr,not substring slices
that could retain an oversized backing string. Logical retained length0does
not release that array. Both decoders preserve a leading BOM (`ignoreBOM:true`).

Unit controls:combined cap exactly/one byte over with mixed streams;overflow
stop once and continued discard;fragmented UTF-8/trailing decoder flush and
CR/CRLF;bounded stderr tail;marker split;byte mismatch despite receipt/exit;
helper/terminal failure;actual EOF delayed after exit;reader error/close without
EOF;consumer held/rejected/expired;duplicate consume and reference release.

## Task2 — actual native harness integration

Modify `src/__tests__/integrations/native-supervisor-native.test.ts` only.

1. Install capture/error/receipt readers before input/START. Replace the current
   stdout/stderr Buffer arrays,not wrap them. No duplicate full transcript.
2. Keep actual raw-paused failure in sealed `0as04ob1`,including its8-byte
   assertion. Replace only adapter-level coverage with the supported deferred-
   consumer API. Use the finite C holding barrier to establish captured bytes
   before helper exit;hold consumption until exit,then require exact echo/tails.
3. Keep large-input,GC/FD,live-job isolation and existing no-child/status controls.
   Failed native outcomes are diagnostics,not output publication.
4. Run the same7files plus the new output file,with180scommand/20stest timeouts,
   2GiB/no swap/two CPUs/TasksMax320/Runtime185s. No retries to obtain green.

## Task3 — acceptance and remaining obligations

Add both paths as pending in the exact security inventory;no whole-file closure.
Scoped read-only review,fresh typecheck/lint/docs/diff and snapshot/checksum audit.
Measure finite full-cap conversion peak with source/input identities.

Independent native stalled-fd1/fd2/fd4 responsiveness/backpressure controls remain
mandatory using qualified stall semantics. Consumer-buffer testing does not
replace them. Whole fixture teardown,checked pre-exec126,compiler cancellation,
descendant ownership/quarantine,production migration and allR0–R12 gates remain.
