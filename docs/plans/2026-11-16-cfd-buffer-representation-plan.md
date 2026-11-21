# Canonical boundary-buffer representation implementation plan

> Use executing-plans and test-driven-development task-by-task. No commit,push,
> PR,remote write or retained mesh construction is authorized by this component.

**Goal:** implement the already selected four-quad buffer's canonical graph and
single-rounding representation on synthetic inputs,with independent exact
checks before considering retained realization.

**Architecture:** build one pre-sized struct-of-arrays coordinate roster and
flat integer connectivity from exact affine recipes. An independent checker
reads only the represented arrays/connectivity,original boundaries and a
source/input-bound clearance certificate. Local exact embedding checks combine
with a conservative macro-tube separation proof;decimal parsing is a separate
representation of the same canonical roster,never independent cell rounding.

**Tech Stack:** installed Python/NumPy,bounded Fraction arithmetic,
little-endian binary64/int32 arrays and ASCII17-significant-digit decimal.
Evidence:`../release-evidence/cfd-buffer-representation-20261116-rwz14hwy/`.

## Selection and retained prerequisites

This refines the owner-selected boundary-preserving quad lift,not a new mesh
topology or a fourth retained candidate. Original fixed177,274cells,both boundary
orders/identities,total600,000cells,affine error<0.2and adjacent-volume ratio<10
remain unchanged. The scalar diagnostic's source/result/evidence stay immutable.

Alternatives:

1. **Selected:** exact recipes→one binary64 value per canonical ID→17-digit
   decimal round-trip→independent represented-coordinate certificate.
2. A global error bound without local geometry checks is insufficient:rounded
   free/seam midpoints need not lie on the unrounded supporting segments.
3. Per-cell rounding or regenerated shared coordinates is rejected:equal
   formulas do not replace shared identity. Different node orders cannot be
   repaired by proximity welding.

No retained coordinate is loaded by this implementation stage. A later retained
launcher must pin the completed scalar report SHA
`a69cacb9b4888528ff0462ed58412c83327df802a84bd4ed290dbefdbaa1517e`,
its completed attempt`fc79dc7a403c47a89c0833e8c7543141`,all source/input hashes,
and exacth=2^-27. It must not rerun the scalar clearance diagnostic,tuneh,
triangulate,write native mesh files or invoke a solver.

The component certificate is conditional on its supplied exact clearance bound.
Only a parent-owned,pinned artifact bound to all four original coordinate
buffers may discharge that precondition on retained data. Arbitrary caller
assertions ofAorhare not retained qualification.

## Canonical graph

LetBbe the sum of two even loop lengths,each≥4,andB≤8192. Preserve original
`(boundary,index)`IDs independently of normalized traversal. Traverse outerCCW,
innerCW,so the annulus is on the left.

The complete buffer roster has11B/2vertices:

| Class | Canonical range | Count |
| --- | --- | ---: |
| Frozenv | `[0,B)` | B |
| Offsetw | `[B,2B)` | B |
| Radial midpoint at odd canonical index | `[2B,5B/2)` | B/2 |
| Free-edge midpoint keyed by original forward edge | `[5B/2,7B/2)` | B |
| Macro-localP/Q keyed by original forward edge | `[7B/2,11B/2)` | 2B |

Each macro uses canonical edgei—i+1,but directed endpoints follow normalized
traversal. Its baseCCWquad is[v_i,v_j,w_j,w_i]. One radial side is split.
If the split side meets the free side atw_i,use that base ordering;otherwise
rotate cyclically to putw_jatU3. Never reflect the macro. Reuse the same
canonical free midpoint and radial midpoint in every incidence.

Use exactly the selected six-node/four-quad template:
`A=U1,B=U2,C=(U2+U3)/2,D=U3,E=(U3+U0)/2,F=U0`;
`P=(3(B+F)+C+E)/8,Q=(B+F+3(C+E))/8`;
quads`[A,B,P,F],[B,C,Q,P],[C,D,E,Q],[P,Q,E,F]`.

Emit4Bquads. The two buffer annuli together have19B/2unique edges,
3Bboundary edges andEuler0. Boundary edges are theBoriginal frozen edges and
2Bfree polyline edges. There are no hanging IDs,unused vertices,duplicate
canonical edges or arbitrary exceptional-valence labels.

## Coordinates and exact recipe ownership

Use the frozen exact miter equations and straight-forward branch from the
reviewed scalar source. Derivew,M,N,P,Qfrom exact original binary64 values and
exacth,not from already-rounded intermediate nodes. Convert each final node
exactly once to binary64. Frozenvbytes remain unchanged,including signed zero.
All incident quads reference that one stored result.

Keep exact recipes private to construction;do not return a Python object per
cell or edge. Coordinates are two pre-sized flat binary64 arrays;connectivity
is a pre-sized`(4B,4)`int32 array;macro ownership is one int32 array per face.
Cache at most2Boriginal coordinate components,2Bmiter components and2Bexact
offset components in grouped lifetimes. Reconstruct remaining local exact
affine terms in bounded macro turns. All input-sized scans and bulk/iterator
turns are charged before≤128records/rows.

Unknown/nonfinite inputs,odd counts,zero edges,reversal,wrong winding identity
or malformed connectivity reject. A bit/deadline/work/storage uncertainty is
`not-assessed`,never geometric infeasibility or a partial pass.

## Independent represented certificate

The checker must not call constructor helpers or use cached ideal predicates.
It independently enumerates the canonical graph/template from count/parity,
requires exact expected connectivity/ownership,and checks:

1. Originalvbytes match;every reference is in range and every canonical vertex
   is used. Independently reconstruct each exact affine recipe and require
   bitwise equality with its correctly rounded binary64 value. Constructed
   exact-zero coordinates use+0;negative nonzero values rounding to zero use-0.
   Frozen signed zeros are never canonicalized. No required distinct ID is
   coordinate-welded.
2. Every represented quad has four distinct IDs,nonzero edges and four exact
   strictly positive consecutive-edge determinants.
3. Sort flat half-edge keys in bulk. Require at most two opposite incidences
   per internal edge and exactly the expected owned boundary edge roster.
   Check4Bfaces,11B/2vertices,19B/2edges,3Bboundary edges andEuler0.
4. Derive each represented node's ideal affine recipe independently. Bound
   its exact L1rounding error byE. LetMbe the maximum exact L1miter norm,
   andR=hM+E. All nodes of each macro are withinRof its original segment:
   ideal affine coefficients are nonnegative and sum to1.
5. Require`16R²<A`. Then nonincident original segments have separation≥√A>4R;
   the convex hulls of their represented macro nodes cannot intersect.
6. Only same/adjacent macros remain. Enumerate their canonical edge pairs,
   deduplicate integer pair keys in bulk before predicates,and test each
   surviving AABB candidate once using independent guarded exact contact logic.
   Shared IDs permit only their owned endpoint or the identical shared edge;
   collinear positive-length overlap is never an allowed endpoint touch.
7. All four cycles must be simple and mutually disjoint,with strict nesting
   `outer frozen⊃outer free⊃inner free⊃inner frozen`and expected directed winding.
   Exact positive faces plus opposite internal incidences and simple
   oriented boundary chains give winding-one coverage,not just equal total area.
   Include a point-containment control if the local intersection certificate
   alone cannot establish this conclusion.

No positivity theorem on exact recipes substitutes for checks on represented
coordinates. A valid component result is only`buffer-representation-only`,
with`meshAccepted:false`;the central annulus/triangulator/quad lift,full-domain
embedding,quality,native conversion and scientific qualification are absent.

## Decimal representation

Serialize every canonical coordinate once with`format(value,'.17g')`,ASCII,
one canonical row perID;parse bounded tokens back to binary64. Require exact
bitwise round-trip,including signed zero,then run the same independent geometry
checker on parsed arrays. Do not substitute this Python decimal experiment for
the actual Gmsh/OpenFOAM/SU2writer/parser/native path.

Source investigation shows the production conversion route invokes external
Gmsh/native converters. Their real formatter precision and parsed native bytes
remain a later gate. No production exporter is modified here.

## Resource and API contract

- B≤8192;one shared60s pipeline deadline;2GiB/no swap/two CPUs.
- Shared pair/record cap32B²per stage;exact local pair-contact cap128B.
- Guard every rational arithmetic/comparison intermediate before4096bits.
- Downward-only overrides;count/limit admission precedes coordinate allocation.
- Pre-size candidate-key storage≤176Buint64entries,sort/deduplicate before exact
  predicates;account sort masks/indices/old-new overlap and all temporary backing.
- Bound published component report≤1MiB and at most16canonical witnesses.
- Report explicit array backing separately from Python/NumPy allocator/process
  memory. No zero-allocation,SIMD,speedup or worst-case runtime claim.
- Parent commands:timeout120s/service125s,MemoryMax2G,MemorySwapMax0,
  CPUQuota200%,TasksMax320,KillModecontrol-group,TimeoutStopSec5.

## Reviewed API,stage and operation amendments

### Clearance premise and trust boundary

The checker does not accept bareA. It accepts a typed synthetic premise:

```
{
  schema: "synthetic-buffer-clearance-v1",
  trust: "conditional-synthetic-premise",
  counts: [innerCount,outerCount],
  dtype: "<f8",
  coordinateHashes: [innerX,innerZ,outerX,outerZ],
  A: exact positive Fraction,
  meaning: "lower bound of edge-length squared and all nonincident-segment distances squared",
  fixtureProofId: bounded nonempty ASCII identifier
}
```

The checker hashes its own admitted/private original snapshots in canonical
order,including signed-zero bytes;constructor-provided hashes do not bind it.
Reject a changed loop/order/zero sign,dtype,count,bound field/version or unsupported
trust label before geometry. A premise does not prove its ownA:synthetic success
remains conditional on that stated bound and fixture proof. A retained trust
label is unsupported and rejected by this API. The future pinned retained
artifact adapter is absent/disabled,not merely a caller convention.
The parent harness freezes canonical premise bytes and passes their expected
SHA separately;the checker validates that pin before parsing bounded fields.
A changed/staleAbound therefore cannot reuse the approved premise pin.
Matching a caller-supplied pin is not proof ofAor retained authority,and the
result remains explicitly conditional.

### One pipeline budget and failure union

OneBudgetstarts before metadata admission and is shared by construction,binary
certificate,decimal formatting/parsing and parsed certificate. Its total ceiling
is60s,not60sper stage;each may consume only the remaining allowance. The whole
pipeline has one120souter/125sservice envelope. Standalone constructor tests
create a freshBudgetonly for that independent test invocation.

The APIs become:

```
Budget(B,*,timeout_seconds=60,max_work=None,max_exact_pairs=None)
construct_buffer(inner_x,inner_z,outer_x,outer_z,*,h,budget)
certify_buffer(originals,represented,*,premise_bytes,expected_premise_sha256,h,budget)
decimal_round_trip(x,z,*,maximum_bytes,budget)
```

Before any coordinate allocation,require four plain NumPy arrays
(`type(value) is np.ndarray`),one-dimensional,C-contiguous,read-only`<f8`,
ultimately backed by immutablebytes. Reject subclasses,object arrays,strides,
writable ownership and implicit coercion. Require paired component lengths,
each loop even and≥4,derive actualB,and require`budget.B==B≤8192`.
Admit a plain exactFractionh,positive dyadic and≤1/8,with pre-operation bit
guards,before allocation. The caller owns input objects exclusively during
metadata admission/copy. Copy all originals into private frozen coordinate
prefixes in≤128-record turns;thereafter never reread caller input objects.
Those prefixes remain part of the returned roster,not separately reacquired
live inputs. The checker separately acquires its own bound original snapshot.

Budgetadmission rejects invalid/upward overrides before allocation;counts use
Python integers or uint64,never signed int32. The constructor may produce
`constructed-unassessed`coordinates/connectivity but cannot issue a certificate.
An independent checker result is one of`conditional-buffer-representation-only`,
`not-assessed-representation`or`not-assessed-resource`;all carry
`meshAccepted:false`. Malformed inputs raiseValueError;resource refusal raises
NotAssessedinside the kernel and is converted to the resource disposition by
the parent. Only success includes a complete conditional certificate.
Any failed constructor budget is terminal/non-reusable. Retain its peak/work
counters only as failure metadata,not a post-unwind live-storage claim. Parent
stores bounded error fields,never exception/traceback objects or partial arrays.
Stage transitions check the same deadline before and after work. Atomic
running/final receipts bind the requested attempt;kill/OOM/partial serialization
without a matching completed receipt cannot be consumed as success.
Every receipt carries its stage,attempt and representation digest.
`conditional-buffer-representation-only`is stage-local binary or parsed
checker evidence. Reserve`conditional-buffer-pipeline-only`for a separate
terminal receipt with all four stages completed in order and matching
binary/decimal/parsed/connectivity digests. Binary success followed by decimal
failure,parsed failure or process kill cannot issue that terminal disposition.

### Operation ledger

Each coordinate/hash/format/parse/gather/recipe/predicate scan is precharged
before consuming at most128records/rows. Backing reservations are admitted by
full known byte size before allocation;reservation is not counted as visiting
every record. Hashing uses at most128binary64 values per call.

Sorting is explicitlyO(B logB),not linear proof setup. Sort the admitted flat
uint64 keys in place with`kind="heapsort"`,one indivisible library operation:
precharge its full record count,record a separate conservative work envelope
`4K*(ceil(log2(max(2,K)))+1)`comparisons,and check deadline immediately before/
after. Its external process envelope remains mandatory. No argsort/permutation
array is permitted. The comparison-envelope counter is distinct from the
32B²pair/record scan counter;both are reported. The maximum sort length is
176B,never an all-edge-pair matrix. Dedup/gathers are charged128records at a
time;any compacted replacement allocation is counted simultaneously with its
old backing. No O(E²)or all-vertex-pair fallback is allowed.

Use checked add/subtract/multiply/divide/order/conversion primitives:admit
operand types and4096-bit numerator/denominator sizes first,then conservatively
bound unreduced intermediate products/sums before operators. Equality/zero-sign
tests do not cross-multiply. Include area/winding accumulations,recipe sums,
float-to-rational conversion and conditional premise arithmetic. Small reduced
results do not excuse oversized intermediates.

### Explicit peak-liveness schedule

Letall byte coefficients below multiplyB:

| Stage | Simultaneously owned explicit backing |
| --- | --- |
| Constructor | Output coordinates88B+quads64B+macro IDs16B=168B,plus128-byte finite workspace;original16Bprefix snapshots are views of that coordinate backing,not another owner |
| Constructor completion | Delete all6Bexact-cache components before handoff;return only output168Bbacking |
| Binary checker | Original16B+caller output168B+private represented snapshot168B;independent exact caches≤6Bcomponents;half-edge keys≤128B,unique-edge keys≤76B,macro-edge IDs≤44B |
| Local pair checks | Above+candidate keys≤1408B+dedup mask≤176B+compacted keys≤1408Bwhile old is live;release half-edge/duplicate backing when no longer used |
| Decimal parse/check | Output168B+parsed coordinates88B+private represented snapshot168B+original16B+bounded ASCII bytes≤352B;checker workspaces as above,never a second constructor cache |

Reserve a conservative64MiB ceiling for simultaneously live explicit backing
for all admittedB≤8192,including128-record temporary buffers. This is not a
process/Python allocation bound. Fraction cache entries have4096-bit admitted
components;arithmetic temporaries and allocator retention remain separately
covered by2GiB/no swap and process observations. Source review must inventory
every backing owner/view and library sort's explicit versus internal workspace.
No silent input coercion/copy is allowed before count/dtype admission.
Read-only caller flags alone do not establish immutable represented storage:
the checker copies admitted coordinates/connectivity/owners into private
read-only backing before recipe/geometry checks and hashes those same snapshots.
The added168Bbacking stays within the unchanged64MiBexplicit ceiling.
The decimal parser similarly snapshots readonly encoded input to eliminate
writable-alias digest races. During formatting→parsing only,two bounded ASCII
owners may overlap (each≤352B);the renderer owner is released before parsed
geometry certification. The live encoded owner is then the same snapshot that
was parsed and hashed. No whole-document token list is allocated.
Decimal rendering and parity checks also use private88Bcoordinate snapshots,
not writable-alias caller views. These snapshots overlap the two ASCII owners
only during conversion and are released before handoff to parsed certification.
Including the original constructor output,that transient decimal stage is
bounded by1048Bexplicit bytes;parsed certification retains the earlier2320B
ceiling. Both remain below64MiBforB≤8192. A valid roster exceeding a downward
decimal-byte allowance is a resource refusal,not malformed representation.

### Frozen decimal grammar and controls

Use exactly11B/2ordered ASCII rows`<id> <x> <z>\\n`,IDs0through11B/2-1,
no header/comments/blank/trailing rows. Maximum row64bytes,ID8digits,
coordinate token25bytes and exponent at most3digits with absolute value≤324.
Finite decimal numbers have an optional leading minus,digits with optional
decimal point,and optional`e`with sign/digits;nonfinite tokens/underscores/
hexadecimal forms are forbidden. Renderer uses`.17g`;canonical+0is`0`and
negative zero is`-0`. Budgetbytes before decoding;parse one bounded row at a
time,never whole-documentsplit/token lists. Require exact IDs and bitwise
round-trip before parsed geometry certification. Reject oversized/missing/
duplicate/reordered/trailing data and interrupted output.

Additional required controls:one-ulpPmutation;direct versus staged-rounding
fixture;changed signed-zero premise binding;unsupported premise/trust version;
budget exhaustion before sort/hash/allocation;deadline crossing each stage/
indivisible sort;uint64/Python-integer counter boundaries;allocation-fault/live
backing overlap;dense local pairs exceeding exact cap;no quadratic fallback;
malformed decimal token/exponent/ID/row/trailing input;external kill with an
unfinished receipt. The literal reference macro
`U0=(2^-53,0),U1=(1,0),U2=(1,1),U3=(0,1)`has exactPxrounding to
`nextafter(7/16,+∞)`where staged`(3*(B+F)+C+E)/8`can give7/16.

### Premise wire admission

Accept immutablebytes only,1–16384bytes,with a separate expected lowercase
64-hex SHA. Check byte length/type before hashing in charged bounded chunks.
The fixed JSON schema rejects duplicate/unknown fields and unsupported depth/
types;counts are exactly two non-Boolean integers and coordinate hashes are
exactly four lowercase64-hex strings. `fixtureProofId`is1–64printable ASCII
identifier characters. EncodeAas`{"numerator":"…","denominator":"…"}`using
positive canonical decimal integer strings without signs or leading zeros.
Each integer token is≤1234digits before int conversion;then check4096bits and
coprime/canonical rational encoding before constructingFraction. The meaning,
schema,dtype and conditional trust strings equal their frozen literals.
Parent canonical JSON uses sorted keys,compact separators and a final newline;
reject a noncanonical byte encoding even if its supplied pin matches.

Controls additionally cover budget/inputBdisagreement,paired-length mismatch,
strided/object/subclass/writable arrays,invalid/oversizedh,caller-object changes
after private snapshot acquisition,oversized premise/integer tokens,duplicate/
unknown/noncanonical fields,and stage-local success followed by terminal failure.

## Constructor-first execution checkpoint

The mathematical design follow-up clears its source/specification scope.
Resource review supports constructor-first work with the explicit admission
rules above;full checker/pipeline contracts remain implementation obligations.
No retained adapter or coordinate load exists in this stage.

Parent retains12missing-API assertion failures before implementation.
The first constructor snapshot passes12methods in0.043s. Independent source
review then identifies overly narrow synthetic dyadic admission and escaping
MemoryError;parent also reproduces an upward private-helper bit-cap override.
Expanded21methods retain one assertion failure and three functional exceptions
before correction,then pass21/0/0in0.043s.

Controls include independent exact-roster/graph reconstruction,all four loop
windings,both seam parities,collinear forward edges,non-star inner loops,
strict stored turns on selected literal fixtures,source signed zeros and
subnormal negative-zero rounding,3/32synthetic steps,private snapshot ownership,
pre-allocation count/type/h/limit refusal,mid-copy work exhaustion,hash-deadline
refusal and explicit backing reservations. A deprecated shape setter is used
only to inject caller metadata mutation;that exact test warning is locally
suppressed after its initial warning receipt.

First repaired constructor SHA
`919243205f4abc5f565b36ae2e3b145a88f4b1fd534c80765f1fa0307a4b3f00`.
It copies only approved exact primitives at`0c410361…`and never calls their
scalarassessfunction. Independent correctness follow-up clears constructor-only
scope;resource/quality follow-up is pending at this checkpoint.

Resource review then reproduces an oversized connectivity-hash chunk and
requires terminal failed-budget ownership. Parent adds seven controls,six
assertions fail before repair. Hash updates are now≤1024bytes/≤128rows
(connectivity64rows),all constructor failures make the shared budget unusable,
and failed receipts may retain only bounded fields—not traceback objects.

Final constructor SHA
`613fc1418054e8572e4895a893f49e5e301f5b1ffd163911e8f402f5b2f5c6af`.
All28methods pass0.051s,no failures/errors/warnings;service212ms/CPU197ms/
26.3Mpeak/0swap. Code-derived and tested successful inventories are
168B+128bytes peak constructor-owned array backing and33Brecord/row work.
The original frozen prefixes alias coordinate backing;there is no second
16Bsnapshot allocation. The largest constructed small-control fixture has
B=134;theB=8192counter test allocates no full-size geometry.

Independent correctness review and targeted resource follow-up clear this
constructor-only scope. They do not establish full-size runtime/memory fit.
This output is **`constructed-unassessed`**. No independent represented
certificate,decimal parse/certificate,full-size synthetic run,retained buffer,
mesh,scientific tuple or release gate is complete.

## Independent checker/decimal execution checkpoint

The constructor and copied exact source remain byte-identical. Before this
work,all51constructor checkpoint entries were verified and archived as matching
bytes under`constructor-checkpoint-archive/`.

The independent checker imports neither constructor geometry nor the copied
exact source. It independently reconstructs recipes/rounding bits and canonical
connectivity,checks strict represented turns,oriented incidences and the exact
boundary roster,sorts/deduplicates the bounded same/adjacent-macro pair roster,
checks exact owned contacts,and enforces conditional tube separation plus strict
four-cycle nesting/winding. Its output remains stage-local and conditional on
the pinned synthetic clearance premise;pin matching does not establishA.

Test-first history:19missing-checker-API assertions precede implementation.
The initialB=8success expectations exhaust the unchanged32B²work ceiling;B=8
now has an explicit refusal control,while success controls preserve original
IDs on subdivided literal loopsB≥32. Two test defects (hash wrapper signature,
comparison whose intermediate actually fit) are corrected separately,not
reported as production repairs. Initial20controls then pass0.322s.

Independent review exposes a caller-alias geometry/hash race and final-report
deadline gap. Both reproduce as two assertion failures before private
represented snapshots and the final post-report check. Expanded controls test
actual downstream contact/incidence/winding rejection separately from recipe
admission,non-star inner geometry,negative-zero/direct-rounding identity,
specific exact-cap exhaustion,precharge/copy/sort/deadline boundaries and
allocation failures through the largest pair buffer. A weak-reference control
then reproduces one stale original-z lifetime;deleting the copy-loop references
repairs it. Final checker source:
`9074d0f860367d179eadae55f5082981ff51a9bed8e05ca219cfbc2930a0b8d1`.
Scoped correctness and resource follow-ups clear this checker,not the pipeline.

The decimal implementation has8missing-API assertion reds before source.
It enforces bounded ASCII grammar/ordered IDs,finite25-byte tokens and64-byte
rows,bitwise round-trip including signed zeros/subnormals,and private encoded
parser/hash ownership. Review additionally exposes source-roster aliasing and
wrong downward-capacity failure classification. Four assertions and one
exception precede the private source snapshot/resource-refusal repair.
Final decimal source:
`34f948752f1a9eae7ece8236b529a313d7f9394cdf066a0c3cf03164c30f5c10`.
Its final scoped correctness and targeted resource follow-ups clear these
repairs. They establish internal snapshot identity,not an atomic acquisition
against concurrent caller mutation;cross-stage digest binding remains a
parent obligation.

`decimal-repaired.log`:79methods pass0.791s (28constructor,36checker,15decimal),
service906ms/CPU874ms/30.3Mpeak/0swap,no warnings. A B=64literal control completes
all four stages in oneBudgetwith identical binary/parsed coordinate and graph
hashes. It issues no terminal-pipeline receipt. All standalone fault cases use
fresh budgets;that does not reset the integrated pipeline's shared budget.

Code-derived explicit peaks are1880Bfor binary checking and≤2320Bwhen keeping
parsed/serialized outputs,not process/Python allocation measurements. Bdenotes
combined original boundary vertices. The64MiB/4096-bit/32B²/128B/60sresource
limits are unchanged. Full-size runtime and memory fit remain unmeasured.

**Still required:** atomic stage/terminal receipt and interrupted-output
false-success controls;independent parent-gate review;the one planned7,148-edge
synthetic pipeline;retained admission remains disabled until the full fitted
construction/quality contract is frozen. No retained coordinate is loaded,
triangulator/mesh/native converter/solver run,or broader release gate completed.

## Execution tasks and prompt-to-evidence gates

1. Freeze this specification;obtain independent mathematical/topology/resource
   review before implementation. Resolve every proof/ownership/storage blocker.
2. Write missing-API reds for counts,both parities/windings,exact affine fixture,
   frozen signed-zero bytes and shared ownership;malformed/odd/resource admission.
3. Implement only the synthetic constructor. Run bounded red/green once per
   decision. Preserve source snapshots and review its code against this contract.
4. Write checker false-success controls before its implementation:negative turn,
   coincident distinct IDs,wrong/missing/reversed incidence,hanging/unused IDs,
   local crossing/overlap,contained overlapping faces,wrongA/input binding,
   midpoints rounding offsupport,decimal loss,scratch/deadline/bit faults.
5. Implement the independently derived checker and decimal control with
   disjoint source ownership. Review specification first,then correctness and
   performance architecture. No self-review substitutes for independent review.
6. Run the full7,148boundary synthetic component once only after small controls
   and reviews pass. Record exact counts/IDs,representation/digest/failure/timing/
   backing/process observations. A resource failure is retained,not retuned.
7. Keep retained execution disabled until its parent launch/artifact gates and
   the complete remaining fitted-construction/quality design are frozen.
8. Update release/goal ledgers and seal evidence without promoting mesh/native/
   scientific/platform/security/student/public-release gates.
