# Synthetic annulus triangulator implementation plan

> Use executing-plans and test-driven-development. No commit,push,PR or remote write.

**Goal:** implement the missing boundary-preserving triangulation component and
exercise the full7,148-edge synthetic case,without reading retained geometry.

**Current status:** synthetic milestone accepted by actual attempt
`1d57e14f90334f7dabfa69146765be9d`:kernel11.854243s,independent audit13.474220s,
105small controls pass. This is not a retained diagonal roster,quad initializer
or scientific/release acceptance. Earlier checkpoints below remain historical.

**Architecture:** two privately copied binary64 x/zcycles,one canonical owned
hole bridge,an occurrence-indexed cut walk and strictly positive ear removal.
Return only after independent geometry/incidence/coverage certification.
No boundary pruning,welding,Steiner insertion,alternate-bridge retry or solver.

**Tech Stack:** installed Python/NumPy,contiguous arrays,filtered/exact predicates
copied unchanged from sealed`tv_1oxn6/cuts.py`;no added dependency.

**Evidence:**`cfd-annulus-triangulator-synthetic-20261116-on1unrj5/`.
Initially only`triangulate.py`is delegated to DeepSeek Flash;the final independent
audit dispatch repair separately delegates only`audit.py`. Parent owns tests,
large-case driver,review and acceptance. No shipped source or retained input is modified.
Overall R0–R12plan27already retains this unfinished mesh-design obligation.
The owner delegated routine engineering choices;this selects a synthetic-only
component,not a fourth retained mesh candidate.

## API and dispositions

```
triangulate(outer_x,outer_z,inner_x,inner_z,*,
            max_pair_positions=None,max_ear_attempts=None,
            max_scalar_predicates=None,max_exact_calls=None,
            timeout_seconds=60.0)
```

Return a dict with`triangles`:int64array`(B,3)`,`bridge`:(outerID,innerID),
and`stats`. IDs are original outer0..O-1then innerO..B-1;normalizing traversal
does not change IDs or coordinates. Arrays are copied once into private
contiguous x/zstorage before predicates. Input cycles omit repeated closure nodes.

Reject malformed/nonfinite/zero-edge/duplicate-coordinate/non-simple/touching/
non-nested inputs as ValueError. `NotAssessed`is a distinct RuntimeError for
deadline,work,exact-arithmetic or no-ear/no-bridge uncertainty. It exposes no
partial triangle result. Limits must be finite and checked before work.

## Selected bounded algorithm

1. Validate both loops and strict annular nesting once;reuse edge bounds. Keep
   every collinear vertex/edge. Total3≤each cycle andB≤8192before workspace.
2. Inner anchor:maxx,tie minz,tie canonical ID. Test outer candidates in canonical
   ID order. Permit only owned endpoint incidence;check strict departure and an
   exact rational midpoint inside outer/outside inner. Select first valid bridge.
3. Cut walk:`O_p,I_q,...inner CW...,I_q,O_p,...outer CCW...`,lengthB+2.
   Duplicate bridge occurrences have separate occurrence IDs but the same
   canonical vertex ID. Only that explicit bridge may have overlapping opposite
   walk-edge copies. Never permit coincidental-coordinate ownership.
4. Preallocate prev/next/alive,coordinate/bound/scratch arrays andBtriangles.
   A candidate has3distinct canonical IDs and positive exact orientation.
   Its closed triangle contains no other active vertex,except occurrences of
   those same3canonical IDs. A closing diagonal cannot cross/unowned-touch the
   active walk;overlap exceptions belong only to the explicit bridge.
5. The exact rational centroid must have winding1in the **current** cut walk,
   not merely the original annulus. Removing an ear subtracts its positive
   winding from the remaining domain. Update only changed edge bounds.
   Restart at the previous neighbor;one full no-ear cycle returns not-assessed.
   The final3occurrences also require distinct IDs/positive orientation/coverage.
6. Before return,certify positive represented-coordinate triangles,allBoriginal
   boundary edges once,internal edges twice/opposite,no Steiner or duplicate
   face IDs,annulus Euler/connectivity/global embedding/hole exclusion and
   coverage. Total area alone is insufficient. Output exactlyBtriangles.

Use bulk bounding masks and filtered orientation with bounded exact fallback;
no per-broad-phase-pair objects. Report actual ear attempts,pair positions,scalar/
exact predicate calls and maximum scratch bytes. Count validation,bridge,ear
and final-certificate work,not just successful ears.

Defaults:pair positions≤32B²,ear attempts≤B(B+2),scalar predicates≤512B,
exact calls≤128B,exact numerator/denominator bits≤4096,60smonotonic processing
deadline checked between bounded turns. The32B²includes final edge-pair checking;
the earlier8B²draft did not account sufficiently for all certification scans.
This is a fail-closed work cap,**not**an O(B²)worst-case algorithm claim.

## Test-first execution

1. Parent adds assertions before`triangulate.py`exists;module/API construction
   occurs outside expected-rejection contexts. Retain missing-feature red.
2. DeepSeek implements only the kernel,no commands/builds/tests/network/agents.
   Parent adds independent geometry audit and malformed/ownership/budget controls.
3. Run one bounded small synthetic suite per red/green decision;inspect failures
   before fixes. Square/collinear/C-shaped non-star outer and inner boundaries,
   reversed traversal/translation,bridge ownership,near-contact and malformed
   inputs must remain distinct from timeout/no-ear/resource disposition.
4. Scoped review and negative certificate controls precede the7,148-edge
   synthetic annulus. That full-size control must actually finish within bounds;
   small tests or a not-assessed result do not satisfy this milestone.
5. Every test command carries timeout120s,inside a2CPU/2GiB/no-swap user service
   withRuntime125s/TasksMax320/KillModecontrol-group. Use only disposable literal
   HOME/PATH/TERM/TMPDIR/AEROTUI_HOME. No watch/repeat loop or retained mesh input.

This component does not implement offsets,quad lifting,quality optimization,
native conversion,wall/reference/flow qualification or release acceptance.
Fixed177,274/remaining422,726/600,000total/affine<0.2/adjacent-volume<10stand.

## Pre-implementation review requirements

- Occurrence adjacency controls mutation/bridge sides;canonical identity permits
  endpoint-only contact at either duplicate occurrence. Overlap requires the
  complete canonical bridge edge plus explicit side ownership. Partial overlap
  or extension through a bridge endpoint is not permitted.
- Check accepted input types,dimensions,lengths andB≤8192before copying or dtype/
  contiguity conversion. Start the deadline before admission/copy/validation.
- Every validation/bridge/ear/final-certificate scan charges the same cumulative
  budget **before** its bounded bulk operation. No bulk block exceeds128rows.
- Bound rational operands and predicted numerator/denominator growth before
  each exact arithmetic operation,not only the completed Fraction result.
  The kernel may add such guards around the frozen predicate formulas;the
  copied`predicates.py`stays unchanged for independent controls.
- Certify emitted IDs through the original immutable private ID→coordinate
  mapping,not normalized walk positions. Parent controls use all4winding
  combinations on asymmetric coordinates and independently inspect faces.

## Parent certificate checkpoint

At the earlier checkpoint,implementation ownership remained with the delegated
kernel worker;the parent had not inspected or run its active file. The final
acceptance below completes the remaining checkpoint items.

- [x] Retain initial missing-module red:7methods/10assertion failures,0errors.
- [x] Add16small geometry/admission methods with original-ID independent checks.
- [x] Add a separate kernel-independent certificate with test-first negatives.
- [x] Reproduce and repair two reviewed driver false-success paths.
- [x] Exercise the independent verifier at full size with a known strip roster.
- [x] Receive and inspect the kernel,then run the16small methods.
- [x] Complete kernel spec/code/performance reviews and reproduced repairs.
- [x] Execute the actual7,148-edge triangulator and independent certificate.
- [x] Reconcile actual counter limits,source identities,containment and cleanup.

Parent evidence in`on1unrj5/`:

| Control | Result |
|---|---|
|Independent certificate missing-feature red|8/8fail,then11/11fail after adding reviewed gaps|
|Original driver review negatives|2/2fail:unrelated bridge and61saudit falsely accepted|
|Repaired certificate/driver controls|15pass/0fail/0error,0.015s|
|Known-roster verifier preflight|7,148vertices/7,148triangles/14,296edges,28.436886s|
|Preflight embedding work|204,375,616matrix positions/3,499,660bounding candidates|
|Preflight storage observations|3,659,776Boolean scratch bytes;49,750,016process VmHWM bytes|

The repaired audit enforces tuple/integer/cross-loop bridge ownership and the
first independently visible canonical bridge,not just any internal edge. All
four asymmetric winding controls have an independent bridge-oracle control.
Final embedding work is followed by a deadline check;the driver rejects a
clock crossing during the final batch. Valid positive fixtures accompany the
negative controls,and failure messages identify the intended gate.

Scoped follow-up review finds no concrete remaining parent-certificate defect;
the reviewer did not execute the tests or inspect the kernel. The full-size
preflight uses an explicitly generated known strip roster and **does not call
the triangulator**. It is verifier/runtime evidence only,not the promised kernel
milestone,an actual retained diagonal roster,a quad initializer or mesh acceptance.
Its process VmHWM is cumulative,not allocation volume or an aggregate-job bound.

## Kernel inspection and resource-review checkpoint

The initial worker completed. Its58,299-byte kernel is frozen under
`kernel-initial/`,SHA`930e8246a54a9ec8733f1c2af393377b3b015ebffb578323b9300ad3676a9ac2`.
Actual execution of the16small geometry/admission methods passes in0.096s.
This includes original-coordinate audits for all four asymmetric winding
combinations,the owned duplicate bridge,partial overlap and collinear retention.

Specification review holds the kernel on resource-contract defects:

- Sequence conversion precedes combined admission and the zero-deadline gate.
- Orientation chunks can contain65,536records instead of128.
- Publication lacks a final post-certificate deadline gate.
- Whole active-edge gathers/alive rescans and certificate passes are not all
  bounded and charged;edge bounds are rebuilt rather than locally updated.
- Scratch accounting reports the largest group,not simultaneously live arrays.

The parent first adds six resource methods:`resource-red.log` has4fail/2pass,
0errors. The observed bulk turn has1,274rows;conversion spies and an exact
controlled-clock publication overrun reproduce the other failures. Admission,
128-row orientation and publication repairs then yield**37pass/0fail/0error**
across all then-existing tests in0.113s.

Six additional methods exercise the remaining review obligations and valid
plain-list admission.`resource-red2.log` has**8pass/4fail/0error**:
162-row bound rebuild,162-occurrence alive rescan,129face orientations without
a checkpoint,and scratch6,144bytes versus the7,552-byte simultaneous-array
lower bound. This latest required gate is red;the earlier37-pass selection is
not current complete acceptance.

The parent-repaired source before the next delegation is frozen under
`kernel-resource-round1/`,SHA
`ce7fa4f6297dac433a40b440902e5ddbda1b704e8f7cbb980963a19719af9410`,
58,967bytes. The same DeepSeek worker now exclusively owns`triangulate.py` for
bounded cached-edge scans,in-place active maintenance,charged certificate turns
and grouped live-array accounting. It must also route the annulus exact-area
subtraction through the checked helper. No limits or geometric rules change.
Parent tests,driver,review and all execution remain separate ownership.

After that completion:run all43current methods once,obtain fresh specification
clearance followed by code/performance review,then execute the actual7,148-edge
kernel under unchanged bounds. The current worker has not been polled and the
actual full-size kernel case has not run.

## Full-size launch and third resource checkpoint

The second worker completes with a76,092-byte source
`70276384f7551d15c35735ad160a7e7438b282ac9a860005d23d8751806ce9a3`.
Its62-method selection passes,but specification review still holds global copy/
sort/fromiter turns and allocation lifetimes. Ten new controls reproduce all
ten targeted failures before parent correction:

-129-row private copy and workspace initialization;
-132-row concatenation/sort and264-edge construction;
-iterator consumption before its charge;
-recyclable-only root IDs,live-but-released sort arrays,early bridge leaks;
-bulk scratch11,776bytes below the12,544-byte transient lower bound.

The parent replaces those mechanisms rather than exempting them. Copy/join/
initialization/cycle/position-map/list-window/cut-walk operations use charged
≤128-record turns. Duplicate detection uses two reused128×BBoolean masks,
no global sort and no per-matrix-pair objects;its additional B²positions are
charged under the unchanged32B²limit. Iterator batches charge before consumption.
The workspace ledger owns root objects;released locals are removed before later
allocations. The orientation filter uses grouped float/Boolean workspaces and
`out=`ufuncs,including the scaled magnitude and decision temporaries.

Fresh current source is82,608bytes,SHA
`cc44cbfb2b882da3cb8d6e6e8e1aebeb14e837bbb3a5d3235723b73cd8e3b156`.
All**73methods pass/0fail/0error in0.411s**:16geometry,22resource,10kernel
certificate controls,15independent parent audit/driver controls and10launch
controls. This is small-case evidence,not full-size runtime acceptance.

`run_full_case.py`is the eventual entry point for the actual`large_case.py`.
It enforces original B=7,148,the frozen default-counter metadata,reviewed source
pins and atomic attempt/receipt publication. Counter metadata is not independent
work measurement;counter implementation still requires kernel review. Parent
driver/audit/predicate hashes are pinned. The approved-kernel pin remains`None`
until specification/code/performance review permits the actual run.

Wrapper review reproduces two false-success paths before correction:unreviewed
source replacement and stale accepted receipts after failed reruns. An additional
late marker-write failure also reproduces before correction. Accepted prior
receipts are archived,each attempt has running/failed/accepted identity,and
failed publication leaves no current accepted receipt. The first late-failure
launch has a misspelled TMPDIR and is not counted;the corrected disposable-path
red is retained separately. Mock wrapper controls are not kernel executions.

A single512-vertex profile of the immutable pre-second-worker source completes
in0.126660s:1,022ears,1,709,318pair positions,98,964scalar predicates,4,546exact,
maximum degree203and45,322incident-edge pairs. This identifies a scaling risk,
not a current/full-size success or failure. No parameters or caps are changed.

Current order:specification re-review,then code/performance review,then the
actual7,148-edge default-bound kernel and independent certificate. No retained
geometry,new offsets,quad initializer,quality optimization,mesh or flow run.

## Actual full-size failures and measured bulk-dispatch repairs

Specification,source-correctness and performance reviews permit a first actual
7,148-edge run of the pinned source under every frozen default. That run and
two reviewed,test-first follow-ups have now executed:

| Attempt/source | Actual failure stage | Service/CPU/peak/swap |
|---|---|---|
|`5af39ed6…`,`cc44cbfb…`|Ear vertex containment:scalar allowance|9.259s/9.221s/23.3M/0|
|`180b2920…`,`21e4af04…`|Diagonal relations:scalar allowance|6.722s/6.697s/23.7M/0|
|`98a707eb…`,`2ba6419d…`|Global embedding incident-fan:scalar allowance|10.533s/10.491s/38.3M/0|

All exit1/`NotAssessed`;none returns a triangle result or accepted receipt.
Times reach different failures and are **not speedup measurements**. The third
run reaches the global embedding certificate after construction;the complete
certificate/independent audit still does not pass. Counter snapshots and input
byte hashes were not emitted on these failed runs;the pinned source/input
generator,runtime,tracebacks,failed attempt IDs and service observations remain.
Immutable copies are`full-initial/`,`full-contains/`,`full-diagonal/`.

Each measured scalar failure selects a local dispatch correction,not new
geometry or higher limits:

1. Containment uses three certified bulk half-planes;certified negative excludes,
   all-certified positive includes,and uncertain rows retain the original
   scalar/exact closed-triangle predicate. Six new methods first give3dispatch
   failures;after repair all79methods pass in0.445s.
2. Diagonal relations use four bulk orientations. Only fully certified nonzero
   signs classify proper crossing/disjointness;every uncertain contact retains
   the original relation and ownership checks. Call-owned128-record endpoint/
   index/decision buffers are fully overwritten. Six new methods first give
   2dispatch failures;after repair all85methods pass in0.480s.

Both deltas receive focused correctness/performance clearance before their one
unchanged-input/default-bound actual run. No completed-runtime,allocation-volume
or hardware-SIMD improvement is claimed. Additional charged bulk work is real,
not relabelled scalar work;allocation/deadline/pair-budget risks remain.

Latest reviewed source before fan work is88,503bytes,SHA
`2ba6419d1d12a42757d9271bc4f116726da4af271d5d802c5d2bf1e68c090608`.
The six new fan methods now give**4pass/2fail/0error** on that source,covering
scalar-free noncollinear dispatch,257-neighbor bounded blocks,same/opposite
collinear rays,underflow fallback and independent exact cross/dot parity.
The latest required selection is red;85passes predates these fan methods.

The DeepSeek worker exclusively owns`triangulate.py` for this measured fan
repair only. It must enumerate identical incident pairs through≤128-record
bulk filters,retain exact collinear orientation/dot handling,register reusable
workspace and charge all work. It may not alter the reviewed containment/
diagonal paths,topology,input or any cap. Parent owns tests/review/execution.
The kernel launch pin is reset to`None`until the new source is reviewed.

Next:receive worker completion,inspect and run all91methods once,obtain focused
correctness/performance review,then one actual unchanged7,148-edge repeat.
Independent certification is still required;no retained mesh or scientific
acceptance follows from construction reaching the certificate.

## Fan repair and independent-audit deadline

The completed fan worker preserves the incident i<j roster and collinear
scalar/exact dot handling. Parent adds translated-origin/dot-underflow controls.
The first94-method run has93passes/one instrumentation error: broadcasting a
scalar creates an untracked zero-dimensional backing array. A separate
root-ownership regression reproduces1fail/3pass before correction. Broadcasting
one-element original-coordinate views removes that storage,without a predicate
change. Final source`b94a429f…`,91,085bytes,passes95methods/0fail/0error in0.561s.
Focused correctness/performance reviews permit one unchanged full-size repeat.

Actual attempt`37e114eb2afd4069b83e4f57a03ef9c0` completes the kernel and its
default-counter gate,then fails the independent audit's original60sdeadline in
`audit_embedding`. Service71.963s/CPU71.815s/peak50.8M/0swap,exit1. No final
report or accepted receipt exists;kernel counters/exact elapsed/input byte hashes
were not emitted on this failure. `full-fan/`preserves its complete pinned sources
and failed marker. This is kernel completion,not the combined synthetic milestone.

### Selected next repair: independent candidate classification

Keep the kernel unchanged. The independent auditor currently evaluates every
bounding-box candidate through Python scalar segment relations,including all
shared-endpoint fan pairs. Two alternatives are rejected:loosening its deadline,
or substituting the kernel's own certificate for independent verification.
The selected behavior-preserving repair processes the **same** candidate roster
in≤128-record numeric turns:

- Nonincident pairs may be classified only by certified nonzero orientation
  signs;proper crossings still reject,and all uncertain rows retain the frozen
  independent scalar/exact segment relation.
- Exactly-one-shared-endpoint pairs may bypass scalar relations only when an
  independently implemented filter certifies noncollinearity. Collinear,
  underflow,overflow,unowned contacts and double-shared pairs retain the original
  relation. No candidate is omitted by identity alone.
- Derive the filter from the independent predicate's error bound;never import
  the kernel or reuse its helpers/results. Preserve exact face positivity,
  directed edge cancellation,connectivity/Euler,bridge oracle and final deadline.
- Use bounded reusable coordinate/decision storage;keep the audit's60sdeadline,
  all kernel work limits and125sservice containment unchanged.

Eight parent controls give**3pass/5fail/0error** before this repair. They cover
bulk incident/nonincident/crossing dispatch,257-neighbor bounded turns,exact
Fraction contact parity,uncertain fallback,underflow/overflow and final-turn
deadline rejection. Parent owns all tests,driver,pins,evidence and review.
The existing147historical checksum entries are preserved and verified under
`pre-audit-bulk/`;mutable latest marker/wrapper bytes are recovered from their
matching frozen snapshots. The next source edit is exclusively`audit.py`.

## Accepted actual full-size synthetic milestone

The independent auditor's same-roster bulk classifier keeps all exact-original-ID
face/incidence/coverage/connectivity/bridge checks. Uncertain contacts retain the
original independent scalar/exact predicate. It imports no kernel implementation.
The eight dispatch/parity/deadline controls first give3pass/5fail. The first
105-method run gives104pass/one failure:the old driver fault injector waited for
two scalar calls that bulk dispatch no longer makes. Parent changes only that
test to inject61safter the real embedding returns. A private AST mutant removing
the final audit deadline gate is rejected by this revised control.

Fresh selection:**105pass/0fail/0error in0.604s**. Focused independent correctness
and performance reviews permit one unchanged-input/default-bound full-size run.
Neither zero allocation,hardware SIMD nor a comparative speedup is established.

Actual accepted attempt:`1d57e14f90334f7dabfa69146765be9d`,exit0.

| Observation | Value |
|---|---|
|Original vertices/positive triangles|7,148/7,148|
|Canonical bridge|(0,3,574)|
|Kernel elapsed,driver observation|11.854242512s|
|Independent complete audit|13.474220218s|
|Service/CPU/peak/swap|25.416s/25.345s/53.5M/0|
|Independent edge-pair matrix positions|204,375,616|
|Independent bounding candidates|11,881,308|
|Kernel incident bulk pairs|8,379,278|
|Tracked NumPy workspace high-water mark|14,964,254bytes|
|Kernel-stage process VmHWM observation|69,570,560bytes|

The process VmHWM and service memory peak have different accounting scopes.
Tracked workspace is explicit NumPy backing storage,not Python allocation volume,
allocator internals or process memory. Auditor scratch fields are explicit
array-storage inventories,not measured allocation peaks.

| Kernel metadata | Actual | Frozen maximum |
|---|---|---|
|Pair positions|421,250,523|1,635,004,928|
|Ear attempts|14,226|51,108,200|
|Scalar predicates|55,597|3,659,776|
|Exact calls|63,090|914,944|

Counter metadata passes the wrapper consistency gate;it is not independently
measured work. Both original60sdeadlines,4096-bit exact bound,B≤8192and120souter/
125sservice/2CPUs/2GiB/no-swap containment remain unchanged.

Final identities:

- Kernel:`b94a429f1c7ca4c839acd7d7eb11d7a891e8aec4b039f4884f841a2e22ed21c0`.
- Independent audit:`077f6990f8c5c55300c361640c13bee0d200136c3337da7f276b2ed48a1cd643`.
- Entry point:`b8433522e3ffd119ab048f4500fe0fc1f7ebcb73541ec3744c69c84438eb1fcc`.
- Triangle bytes:`5daaf7c17a380ddaf692de01310a5594da6cf7034e76cb641b52d93eb278ba07`.

`full-audit/`preserves the sources,input byte hashes,reports,accepted attempt and
receipt. Parent reproduces all four input hashes without rerunning the kernel.
The four earlier failed attempts remain preserved and are not speedup baselines.

**Next mesh-design obligations:** certified actual-boundary clearance/miter
bounds and represented/exported-coordinate margin;actual retained diagonal roster;
canonical quad assembly/exceptional valences;positive initializer and bounded
quality phase under affine<0.2/adjacent-volume<10/cell-budget gates. Synthetic
completion transfers none of these acceptances and authorizes no retained run.
