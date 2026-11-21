# Fixed-boundary buffer margin diagnostic implementation plan

> Use executing-plans and test-driven-development. No commit,push,PR or remote write.

**Goal:** assess the already selected buffer formula's certified clearance,
miter bounds and binary64 collapse margin on unchanged boundaries,without a mesh.

**Architecture:** compute the exact relevant separation minimum and miter norm
bound from private original-coordinate snapshots. Select one dyadic step from the
existing analytic formula. Evaluate rounding only as auxiliary per-vertex queries;
do not create an offset mesh,triangle roster,quads,native files or solver inputs.

**Tech Stack:** installed Python/NumPy,Fraction with4096-bit operation guards.
Evidence:`../release-evidence/cfd-buffer-margin-20261116-dbkyj_po/`.

## Selection and scope

The owner delegated routine engineering choices. This is the next gate already
required by the fixed-boundary design,not approval of a fourth retained candidate.
The completed synthetic triangulator remains unchanged and is not invoked.

Selected approach:exact minimum of squared edge lengths and nonincident segment
distances,with conservative bulk lower bounds pruning only proven irrelevant
pairs. A bounding-box-only minimum can be zero for disjoint segments and is
insufficient. Arbitrary tiny clearance estimates or tuning several offsets are
rejected:they can manufacture a rounding failure or hide a failed fixed recipe.

This diagnostic establishes neither the full represented/exported-coordinate
certificate nor scientific quality. A successful scalar step is not an initializer.

## Frozen arithmetic

Let B be the combined vertex count. Orient outer traversal counterclockwise and
inner traversal clockwise,retaining original `(boundary,index)` identities.
For previous/current directed edges e,f and L1lengths s,t:

```
cross(e,m)=s, cross(f,m)=t
det=cross(e,f)
m.x=(s*f.x-e.x*t)/det
m.z=(s*f.z-e.z*t)/det.
```

If det=0 and dot(e,f)>0,use `m=leftNormal(f)*t/dot(f,f)`.
Zero edges,collinear reversals and zero-area/non-simple/intersecting/non-nested
loops reject;there is no angle tolerance or boundary pruning.

Compute exactly:

```
L2=min squared boundary-edge length
A=min(L2, squared distances of every nonincident segment pair)
S=max dot(m_i,m_i)
H=min(1,A)/(8*(1+S))
h=largest positive power of two <= H.
```

A itself is a certified lower bound for D²and satisfies the existing sufficient
inequality `16*h*h*S < A`. Exact segment distance is zero on contact/intersection;
otherwise it is the minimum of four exact endpoint-to-segment projections.
Projection parameters are clamped to endpoints without approximate comparisons.

Evaluate `float(v+h*m)` only as auxiliary arithmetic queries,one vertex at a time.
Count full vertex collapses and report at most16canonical witnesses. Do not retain
or export an offset coordinate array. A collapse reports
`not-assessed-coordinate-margin`;no h increase/retry/welding is permitted.
No collapse reports only`boundary-step-only`,not represented geometry acceptance:
strict turns/global embedding/export round-trip are still subsequent obligations.

## Certified broad phase and resource contract

Compare every i<jpair except edges sharing an original endpoint in the same
boundary. Equal coordinates from different boundaries never share ownership.
Two128×Bfloat difference buffers,one work buffer and Boolean masks are reused.
For separated intervals,outward-rounded subtraction gives a lower distance;
outward-rounded squaring/addition gives a lower squared box distance. Clamp
negative lower roundoff to zero. Keep candidates whose lower bound is no greater
than an upward-rounded current exact A. Underflow/overflow retains candidates;
uncertainty never becomes nonintersection. Every surviving pair uses exact
segment contact/projection logic once. Do not rescan or recompute a pair.

- NumPy-only flat real binary64 coordinate inputs,private copies after combined
  admission;3vertices per loop,B≤8192. No conversion/allocation before count checks.
- Deadline starts before admission and covers copies,exact coordinate preparation,
  validation,distance/miter arithmetic and final report. Default60s.
- Shared pair/record-work cap32B²;exact pair-distance cap128B.
- Exact rational numerator/denominator bound4096bits,with predicted guards before
  operations. Resource uncertainty raises`NotAssessed`,never a partial pass.
- Every scan/iterator/bulk turn is charged before consuming≤128records/rows.
- Explicit array backing storage is accounted as storage,not process/Python
  allocation volume. No zero-allocation,hardware-SIMD or speedup claim.
- Parent launch:timeout120s/service125s,2CPUs,2GiB,no swap,TasksMax320,
  KillModecontrol-group,TimeoutStopSec5. One retained diagnostic after review.
- Bounded report≤1MiB,at most16witnesses,no full constructed coordinate roster.

## API and parent controls

Create only`margin.py`:

```
vertex_miter(previous,vertex,following,*,max_exact_bits=4096)
squared_segment_distance(a,b,c,d,*,max_exact_bits=4096)
_box_distance_lower(a_low_x,a_high_x,a_low_z,a_high_z,
                    b_low_x,b_high_x,b_low_z,b_high_z,*,out,scratch)
assess(inner_x,inner_z,outer_x,outer_z,*,
       timeout_seconds=60.0,max_pair_positions=None,max_exact_pairs=None)
```

Miter/distance primitives return exact Fractions. `assess`returns `bounds`with
Fraction fields`A,L2,S,h`,collapse count/bounded canonical witnesses,numeric work
statistics,scope and`meshAccepted:false`. Malformed/invalid geometry uses
`ValueError`;budget/deadline/arithmetic uncertainty uses`NotAssessed`.
The private box-lower primitive writes into caller-owned`out`and two same-shaped
scratch arrays;it exposes the directed-rounding safety inequality to independent
controls,not an additional geometry/publication route.

Parent writes tests first:exact miter equations at convex/reflex/straight turns;
reversal/zero-edge rejection;cross/touch/overlap/parallel/projection distances;
square-annulus A=1,S=2,h=1/32;all windings/unchanged input bytes;nextafter-scale
clearance and fixed-step collapse;non-star boundaries;independent Fraction oracle;
pre-admission/deadline/budget/bit controls;≤128turn instrumentation.

The kernel worker owns only`margin.py`. Parent owns tests,input driver,plan,
source pins,execution,reviews and ledgers. No retained input is passed to the
worker. The frozen`frozen_inputs.py`loader and`boundary-input-plan.json`are copied
unchanged from tv_1oxn6;their SHA identities remain pinned. The loader provides
hash-verified private byte snapshots and original source-column IDs.

## Execution tasks

1. Retain missing-module/API red before implementation.
2. Obtain mathematical/source specification review of the distance pruning and
   deterministic step,then implement only the tested diagnostic.
3. Run bounded synthetic controls once per red/green decision;review failures.
4. Obtain independent correctness/performance review and freeze all source pins.
5. Parent invokes the frozen loader,validates original input identities and runs
   the one retained diagnostic. No triangulator,mesh,offset tuning or solver.
6. Retain exact A/L2/S/h,witness IDs,counts,timing/process observations,source/
   input hashes and cleanup. A resource limit is not geometric infeasibility.
7. Run documentation controls,seal receipts/snapshots and update the full goal.
   Keep retained roster/quad initialization/quality and all R0–R12 gates open.

## Pre-implementation checkpoint

Independent read-only mathematical review`ses_e1a0a6e15ffe7YW30FxPlDnZa1`
finds no concrete formula,pruning or ownership blocker. It confirms the square/
nextafter/C-shaped expectations and the strict h inequality. It does not execute
tests or assess retained inputs.

The reviewer requires explicit qualification controls for exhaustive exact
clearance,rounding lower bounds,underflow/overflow and bounded/precharged turns.
Parent adds an independent exhaustive Fraction oracle,a caller-owned box-lower
primitive control,129-row input/copy instrumentation and a deadline crossed during
directed-rounding work. The initial17missing-API failures expand to18then
**21fail/0error in0.003s** before implementation. These are feature reds,not a
geometry or numerical result.

The worker exclusively owns the new`margin.py`;the parent has not inspected or
executed its active file. No retained coordinate has been loaded for this
diagnostic,no h has been selected and no offset/mesh/triangulator/solver run
has occurred. Parent tests/review/source freezing precede any retained assessment.

## Parent launch gate

`run_margin.py`is parent-owned and never imports the worker module at module load.
Its margin-source approval pin starts unset. Before loading retained coordinates,
it checks bounded regular private snapshots of its loader,margin source and frozen
input plan against approved hashes. Execute code from those private approved
bytes,not by reopening a mutable source pathname.

The actual launch has no alternate input/offset/limit flags. Use the frozen
loader's descriptor/hash ownership,require3,574vertices per boundary and retain
four original coordinate-buffer hashes. After assessment,require unchanged buffer
hashes and recheck original input identities. Enrich bounded collapse witnesses
with original source-column IDs while retaining separate boundary namespaces.

Reject unknown statuses,`meshAccepted:true`,invalid rational bounds,inconsistent
collapse disposition and oversized/nonfinite reports. A valid no-collapse result
remains`boundary-step-only`;a collapse/resource/error remains not assessed.
Never promote either result to represented geometry,mesh or scientific acceptance.

Every attempt archives an earlier current report,uses an atomic running/final
marker,and publishes at most1MiB. A failed attempt cannot leave a stale current
assessed report. Before retained execution,parent uses only disposable pinned
source/input fixtures for launch controls. These controls do not execute the
active worker source or load actual retained coordinates.

## Implementation review checkpoint

The worker completed`margin.py`at SHA`09743493…`. Parent inspected it and
retained an immutable initial snapshot before repair. The first combined
selection passes29methods in0.040s;three AABB overflow warnings are retained.
The initial8driver missing-feature failures precede its implementation.

Independent mathematical/correctness,resource/performance and parent-gate
reviews identify unchecked rational-comparison products,ambient NumPy error
policy,uncharged cycle construction,candidate-index backing omitted from
scratch accounting,upward resource overrides,a dyadic bit-bound edge,and
final-report deadline timing. The gate also lacks formula/counter/witness
validation and startup failure coverage. These are implementation defects,
not findings about retained geometry.

Parent retains four ambient-rounding faults,then nine resource assertions,
then twenty gate assertions plus one injected startup error before repairs.
One later resource-test fixture intersects its circular outer loop;that
fixture is enlarged from radius3to6. Its geometry error is not a new kernel
defect. Both attempted implementation delegations fail before execution with
`Model unavailable:opencode-go/deepseek-v4-flash`;parent owns all repairs.

Current synthetic selection:**47methods,0fail/0error,0.255s,no warnings**.
It includes:

- guarded rational ordering and power-construction boundaries;
- fixed upward ceilings rejected before private allocation;
- constant-size range cycle descriptors;
- at-most128candidate-record extraction,exact allowance admission and
  no live candidate backing overlap;
- explicit array backing including candidate owners,not Python/process memory;
- final report timing refusal and local directed-rounding error policy;
- exact candidate masks at contact,nextafter separation,subnormal gaps,
  subtraction overflow and sum-only overflow;
- end-to-end2^±600clearance oracles,invalid single-loop topology,swapped
  containment,all-winding collapse IDs and dyadic maximality;
- production-shaped gate fixtures,bounds/counter/edge/witness rejection,
  source/input rechecks and startup/publication/receipt fault controls.

Immutable initial/repaired review snapshots remain separate. Follow-up
independent clearance is required before setting the margin approval pin.
No retained coordinates have been loaded by this diagnostic at this checkpoint.

### Prompt-to-evidence checklist

| Required gate | Evidence / remaining obligation |
| --- | --- |
| Formula and exact arithmetic | Frozen equations above;independent design review;47-method controls;follow-up source review pending |
| Count/work/bit/deadline/storage ownership | Resource reds and bounded repaired selection;follow-up resource review pending |
| Parent source/input/status/receipt gate | Driver reds,production-shaped fixtures and repaired controls;follow-up gate review pending |
| One retained read-only assessment | Not run;approval pin remains unset |
| Exact bounds,witnesses,hashes,timing,cleanup | Await the one retained diagnostic and parent receipt audit |
| Documentation and sealed historical/current evidence | Earlier13-entry checkpoint archived;fresh final docs/manifest pending |
| Mesh,export,quality and scientific acceptance | Not established;all existing obligations and thresholds unchanged |

## Single retained assessment and scoped outcome

All three independent follow-ups clear their source-inspection scopes.
The margin source is pinned at
`0c4103619f93eedbc31bf6caf2726d87e9ed1c59fd0076f971b0c5fc21739e60`;
the pinned launcher hashes to`a3cc2c2c…`. Final prelaunch controls pass
47methods in0.272s with no warnings. `retained-launch/`preserves the exact
source/input-plan recipe.

Actual attempt`fc79dc7a403c47a89c0833e8c7543141`completes once:

| Item | Result |
| --- | --- |
| Disposition | `boundary-step-only`,never mesh acceptance |
| A=L2 | `4263539488894643540793071769 / 20769187434139310514121985316880384`≈2.052819592684911e-7 |
| S | 2 exactly |
| h | 1/134217728=2^-27 |
| Full binary64 vertex collapses | 0 |
| Minimum edge | inner2913→2914,source-column IDs150296→150295 |
| Diagnostic / wrapper elapsed | 2.607719220s /2.700768777s |
| Service /CPU /process peak /swap | 2.762s /2.732s /51M /0 |
| Pair/record metadata /exact pair calls | 102266437 /1,within unchanged limits |
| Maximum explicit array backing | 25332520bytes;not Python/process allocation |

`retained-audit.json`checks the requested completed attempt/result SHA,
four source hashes,four coordinate-buffer hashes,eight original input files,
the selected edge's exact squared length,dyadic maximality and strict inequality.
It verifies13archived parent+244accepted synthetic checksum entries and13inactive
prior services. It does **not** independently repeat exhaustive clearance,miter
or collapse scans;the work counters are kernel metadata,not independent counts.
Result SHA`a69cacb9b4888528ff0462ed58412c83327df802a84bd4ed290dbefdbaa1517e`.

This finishes only the prescribed scalar buffer-margin diagnostic.
Strict represented turns/global embedding/export round-trip,the actual retained
diagonal roster/quad valences/initializer and all quality/native/flow/release
gates remain unfinished. No offset array,mesh,triangulator or solver was run.
The nonblocking exhausted-exact-allowance Python-tail cost remains unmeasured.
