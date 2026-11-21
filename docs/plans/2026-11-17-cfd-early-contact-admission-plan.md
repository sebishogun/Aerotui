# Early contact admission implementation plan

> **For Claude:** Use executing-plans and test-driven-development task-by-task.
> No commit, push, PR, remote source write, retained adapter or solver execution.

**Goal:** remove avoidable pair queue/sort/scan work while preserving the
represented-buffer checker's exact contact decisions and every resource gate.

**Architecture:** the existing checker already rejects strict axis-aligned
bounding-box separation before exact contact predicates. Move that identical
condition into the already charged candidate-generation turn. Only overlapping
candidates enter the bounded sort/dedup/exact-contact queue.

**Tech Stack:** Python/NumPy, existing struct-of-arrays coordinates, fixed-size
integer edge rosters, independent old-source differential controls.

## Context and decision

`4u32wv20` is sealed at142files. Its B64 pipeline refuses128records at131025of
131072 during parsed checking. Source admission consumes33802records; each
standalone checker consumes40265records. The cap is not raised or reset.
All copied inputs, geometry, offsets and process limits remain unchanged.

Options:

1. **Move strict box separation before queue insertion (selected).** Avoids
   storing/sorting/scanning records already known to be disjoint. It reuses the
   same finite-coordinate test and leaves exact predicate calls unchanged.
2. Compact after constructing the entire queue. Retains the avoidable initial
   key construction/storage/scan and needs another charged pass.
3. Reduce source/receipt accounting or increase a limit. Rejected: changes the
   contract rather than removing work.

Routine engineering selection is delegated by the owner. This change is a
synthetic representation-checker implementation repair, not a fourth retained
construction, new geometry, removed scientific obligation or repeated retained
experiment. The old checker and failed integrated attempt remain sealed.

## Files and unchanged contracts

New evidence stage:
`../release-evidence/cfd-buffer-early-contact-20261117-_uzcqhu8/`.
All142prior checkpoint entries are verified before copying.

- Modify only the new copy of `checker.py`, then its explicit dependency pin
  in the new copy of `pipeline.py`.
- Add `test_early_contacts.py`, and a scoped work/equality receipt.
- Existing constructor/exact/decimal/wire/consumer bytes remain unchanged.
- Existing tests, B64 literal fixture, h=1/128, premise A=1/16 remain unchanged.
- No larger substitute fixture, offset tuning, budget exemption/reset or
  threshold change. Shared32B²work/128Bexact/4096bits/60s/64MiB remain.
- Keep pair backing capacity176B; no additional input-sized backing.
- Keep sort/lookup envelopes and precharges. Charge every candidate visit
  before reading coordinates or deciding whether it enters the queue.
- Same two-CPU/2GiB/no-swap/TasksMax320/timeout120s/service125s/cgroup envelope.

## Decision-preservation argument

For two finite binary64 segments, a strict interval gap in x or z proves no
contact. The existing checker uses exactly these comparisons. Equality is
**not** rejected: touching/collinear/shared endpoints still reach the queue.
Coordinate finiteness and canonical recipes are checked before local contacts.

Generate the same own-macro and adjacent-macro candidates, with the same
precharge. Drop only self pairs already excluded or candidates passing the
existing strict-gap test. Encode the surviving pair with the same canonical
edge key, sort and deduplicate in the same order. Therefore the sorted unique
exact-predicate roster, contact count, representation hashes and verdict are
unchanged. The removed work is queue storage, sort admission and scanning for
strictly disjoint pairs; it is not a cheaper accounting unit for the same work.

## Test-first tasks

1. Add a red showing disjoint pairs enter `_local_contacts`' sort queue.
   Build topology first, then instrument only its contact sort. Every admitted
   pair must have overlapping closed boxes. The old checker must fail this.
2. Add old/new differential controls for the same synthetic data: exact
   predicate ID roster, hashes, graph, counts, trust, miter/rounding/tube bounds,
   exact-contact count and verdict must agree. Preserve both windings and
   existing crossing/alias/degeneracy controls.
3. Implement the early strict-gap test inside the existing charged candidate
   turn; remove the duplicate late test. Do not weaken `<` to `<=`, omit exact
   calls, use proximity welding or skip budget checks.
4. Run bounded component/early-admission controls. Freeze the new checker pin
   only after inspecting the differential result. Update the worker dependency
   pin to those exact bytes.
5. Run the unchanged B64 pipeline and complete affected controls once. Retain
   resource refusal if it still occurs; do not tune or substitute inputs.
6. Independent correctness/resource reviews, mutation/failure controls, then
   fresh docs/diff/evidence audit. Source/task evidence must report actual work
   counts, not imply a runtime/throughput speedup without an A/B benchmark.
7. Continue trusted supervisor, writer-settlement and timed-audit work. A green
   worker/metadata suite still cannot establish `pipelineAccepted`, retained
   mesh acceptance or public-release readiness.

Commands use the private five-variable environment and existing systemd
envelope; inner test command:
`timeout 120s /usr/bin/python3 -m unittest -v test_early_contacts test_checker`.
All nested commands have finite timeouts. No full-size run in this task.

## Execution evidence

Two assertion reds precede the change. New checker`b05adeb7…`and the worker's
checker-pin-only update`55906d1c…`pass83initial component controls and147initial
whole affected controls,including all13previously blocked B64positives.

Eight old/new differential cases cover B32/B64and every loop-winding pair.
B64queue11168→2592removes8576sort-admission+8576scan charges per checker;
constructor-inclusive work42377→25225. All1920exact calls,their order,
representation/connectivity hashes,miter/rounding/tube bounds and verdict
match the sealed checker. Pair backing remains176B;it does not shrink.

Actual B64worker:108319/131072work,3840/8192exact,5248624explicit peak bytes,
23594artifact bytes and33874source-admission records,all four receipts and
terminal published. `pipelineAccepted:false`and`meshAccepted:false`remain.
This is not trusted launch/writer settlement or full-size qualification.

Both independent scoped reviews clear the relocation. Resource review notes
more box tests on duplicate occurrences and scalar-allocation churn;CPU or
allocation improvement is unmeasured. No runtime speedup/SIMD/zero-allocation
claim follows from record counts or one diagnostic timing.

Six finite actual-process deadline controls cover terminal encoding/write/
file-fsync/link/directory-fsync/post-publication. All actual children exit2
and metadata consumption refuses;the last three retain completed-looking
terminal bytes. No-descendant fixtures do not qualify cgroup supervision.
Final union/docs/evidence audit and fixture-review follow-up are recorded
in the evidence stage before this work is checkpointed.
