# Caller output EOF witness implementation plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Close the positive-output kernel EOF observation gap, then advance the
existing caller-identity and production-readiness work without routine approvals.

**Architecture:** Preserve the sealed seven-case trace and unchanged application
transport. A separate evidence-only successor observes each normal output end
using one identity-checked, positive-count synchronous read on the same endpoint.
The complete syscall trace remains the acceptance authority.

**Tech Stack:** Pinned Bun1.3.14, TypeScript, node:fs, existing Unix-channel
factory, prepared fixed responder, strace7.3.

## Scope and constraints

- User approved source construction/review and continued production-readiness
  work. Subsequent explicit approval permits local commits, Greptile review of
  this work and TREX setup. Push, PR, merge and publishing remain unauthorized.
  Keep the index stable until the active pinned evidence batch retires; record
  a new index generation before later commits are used as evidence.
- No goal wrapper, new worktree, factory/caller/decoder/builder/responder edit.
- Keep all sealed evidence, source generations, failures and indexes unchanged.
- Existing trace `8fbd9829…f3f20` lacks positive stdout/stderr zero reads.
  Its complete-EOF rejection remains a regression oracle, never retrofitted.
- Source-only construction and pure tests precede independent source review.
  One positive control is the first subsequent runtime scope, not seven repeats.
- No fallback to HUP/close/JS end, duplicate FD, FFI, helper process, half-open
  change, delayed native close, forced GC or retry.

## 1. Source construction and pure regression checks

- [x] Create only `caller-ready-only-output-eof-source/` under the existing
  release-evidence stage, with fixed successor runner, small EOF-observer helper,
  pure tests, exact derivation and proposed command metadata.
- [x] First retain pure missing-API RED. Test identity mismatch, changed handle,
  non-socket/closed/synthetic end, returned byte, EAGAIN/EBADF and duplicate
  invocation rejection; return0 is the sole accepted read outcome.
- [x] Retain socket and native handle identities, nonnegative integer FD and
  socket fstat device/inode before inheritance. At normal end, validate those
  identities again without yielding, then call exactly
  `readSync(fd, fixedBuffer, 0, 1, null)`. Record any byte/error; no retry.
- [x] No witness read during capture preparation, data callbacks, destruction or
  teardown. Keep destruction call-through and all raw/status/event capture,
  ready-plus-handoff, deadline and all-ten-wrapper disposal gates.
- [x] Distinguish JS stream end from kernel read0 in new metadata. Local results
  remain `qualified:false; kernelAuditPending:true`.
- [x] Run pure GREEN once with pinned Bun,10s outer/per-test2s and existing
  2GiB/no-swap/CPU200%/Tasks320 limits. RED uses a distinct first-use unit.
  Preserve all raw results before assertions. Unexpected failure stops.

## 2. Review, then one positive control

- [x] Independent review of exact source, pure results and derivation. No
  unreviewed ingress-hook fallback if normal end proves too late.
- [x] Parent matching-generation audit, then a distinct first-use positive-only
  trace unit:20s service/15s outer/8MiB cap and existing resource limits.
- [x] Exactly one fixed STOP+EOF responder invocation. Preserve canonical ready,
  STOP5/control read0, both exact34-byte sentinels, same-endpoint count1 read0,
  receipt EOF, consuming wait70, actual closure/disposal and complete trace.
- [x] If either endpoint is closed/reused/changed, read yields data/error or no
  zero witness exists: retain failed generation and stop, no automatic retry.

## 3. External audit and existing caller tests

- [x] Audit full identities/aliases/shared FD tables and successful syscall
  results, final trace cap/completeness, retired unit, preserved21artifacts/
  source/index/history generations. Keep prior six negative controls' evidence.
- [x] Review combined scope explicitly: old six negatives plus new positive
  observation, same C/artifact/factory, no seven-case repetition.
- [x] Only after acceptance, run existing two serial original-cause tests once,
  selecting the literal test-name filter already recorded in the collision
  plan; do not rerun invalid argv. Use35s/30s service/outer bounds.
- [ ] Continue disposable caller negatives and remaining production gates in
  the existing collision plan/release ledger. This witness alone accepts no
  production cancellation, descendant ownership, security, scientific or
  full-release milestone.

## Source and execution checkpoint

Pure RED0/34missing-API failures precedes implementation; GREEN34/0 with
161assertions. Both pure units retired. Parent matches all source/evidence hashes
and4,954protected references. Source review`ses_e11956c99ffeow9au43dkQzC1W`
finds no concrete issues; real getter/live-FD/read0 behavior remains untested.
`caller-ready-only-output-eof-parent/EXECUTION_AUTHORIZATION.json` authorizes
only the exact one-positive template under20s/15s/8MiB bounds, no source change
or retry. Local qualification remains false pending external kernel audit.

The one-positive observation succeeds once: both retained output sockets produce
count1 read0 before closure, trace lines720/726, closes723/730. Trace199,850bytes
`6997be91…ec7e9`; unit70-responder/0-runner,74ms/18.3MiB/no swap, retired.
Independent combined review`ses_e1231031affe7rgHrYuO0wm243` clears the
retained six negatives plus this new positive within the fixed-responder/
owned-transport control scope. Parent`PARENT_POSITIVE_AUDIT.json` freshly
matches4,954references/20sources/21artifacts/six tools/index and raw witnesses.
The first parent audit used the predecessor's full-artifact field name rather
than the new condensed field; it failed before kernel analysis. Original script/
schema failure and corrected audit successor are retained; no native repetition.

`CALLER_IDENTITY_AUTHORIZATION.json` now permits exactly the existing two serial
caller tests once in`aerotui-caller-original-cause-2p1x.service` under35s/30s,
per-test10s and bail1. Fresh private request cwd/file, unchanged test source/
caller/artifact, literal name filter, no invalid-argv replay or build. Keep
index stable through retirement. This is not production or release acceptance.

Caller batch completes once:2pass/0fail,2filtered out,114assertions; unit64ms/
20.8MiB/no swap, retired. Both real original-cause diagnostics match. The
launcher's aggregate incorrectly expected`[pass]` rather than Bun's`(pass)`;
its rejected record and source remain intact. Parent
`PARENT_CALLER_IDENTITY_AUDIT.json` matches raw names/counts/diagnostics,
4,954references/20sources/21artifacts/index and accepts the scoped result
without native replay. Disposable caller negatives and production migration
remain required.

The commit gate additionally finds and corrects the original-cause inventory
row's lexical placement. Security checks move15pass/2fail/1module error to
24pass/0fail/1,929assertions in a distinct first-use GREEN unit. Focused native
pure checks141/0/490assertions and TypeScript0 also pass. The pinned caller
batch is now retired; subsequent authorized local commits record a new index
generation without rewriting historical source/artifact evidence.

## Local checkpoint and external-review outcome

Local commit `e1c8fabce529162ddd2788dc6c7b116eda6142a9` contains the
53-file native foundation only; parent `26f0d0ba`. Working-tree source bytes and
unrelated edits remain unchanged. The archived old index is
`/tmp/opencode/aerotui-native-foundation-commit-20261118/index.before`,
SHA256 `9d20ef5d9ea58e5bfe2892200b9f7582ed78dc4669dc6783b790520c4871cab7`;
the authorized new index generation is
`1947ba7bcf4b581b1fc8238ecb87be22920c2b41efe576e0d535951bb0705103`.
Historical audits continue to refer to the archived generation, not the new one.

One Greptile review of exactly that commit failed remotely after10.582s,
exit1, with no findings. Review ID
`d0c8a619-6aec-42c2-aa78-cf5a6f9fd7e1`. One subsequent read-only
`review show … --json` returns the same generic error and no additional IDs.
No submission/resume/retry, TREX rebuild, automatic-PR enablement or push follows.
Raw outputs and commit/index proofs remain in the same `/tmp/opencode` prefix.
This external-review gate is blocked; independent local reviews remain scoped
evidence, not a completed Greptile review.

## Production critical path after this qualification

This observer is not a product feature. The production wrapper still uses
`src/analysis/xfoil/wrapper.ts:1847–1978`: direct PTY/process spawning, timeout
kill-and-reject, and accumulated stdout/stderr. Production migration remains
necessary; the fixture owner is not imported by that path.

Continue the frozen supervisor contract, not a new release definition:

1. Finish the already-listed native inheritance/scheduling/retirement failures.
2. Add the production shared ownership manager:8live-or-retained slots,
   128pending reservations, admission before directory/spawn, and retained
   credit/first cause on protocol/ownership loss.
3. Wire wrapper/pool batch paths, output publication/storage lifetime and actual
   cancellation. Remove the old timeout's early settlement only when native
   quiescence/retention disposition governs completion.
4. Integrate the one5000ms CLI/TUI shutdown handoff and pre-START persisted
   identity, including unresolved preparation I/O and late-publication tests.
5. Embed/resolve native assets and close the remaining platform, security,
   installation, scientific, full-workflow, soak and real-student gates.

The source foundation above may proceed now. Production behavior changes
remain sequenced behind their existing native evidence prerequisites; never
mark SEC-2026-010/011 closed from fixture results.
