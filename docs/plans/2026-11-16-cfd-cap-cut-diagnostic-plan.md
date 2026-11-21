# Frozen six-cut boundary diagnostic implementation plan

> **For Claude:** Use the executing-plans and test-driven-development workflows.

**Goal:** Decide whether the six already selected straight cuts define valid
patch boundaries, without constructing another mesh or changing scientific gates.

**Architecture:** Read the previously frozen ring1 and exact final target as
contiguous x/z arrays, retaining original source vertex IDs. Prune segment pairs
in bulk with axis-aligned bounds, then use filtered orientation and exact binary
rational fallback for contacts. All created query/kernel points are auxiliary
predicate data, never mesh vertices or an initializer.

**Tech Stack:** Python stdlib/Fraction and installed NumPy; isolated evidence
directory, not shipped product code.

Evidence directory:
`.worktrees/release-evidence/cfd-cap-cuts-20261116-tv_1oxn6/`.
Its `plan.json` freezes eight source identities, the six anchors
3542/3042/3241/3243/3341/3343, additional reported corners3242/3342 and resources.
The owner delegated routine engineering decisions; no new approval question or
commit is required. Do not alter prior experiment bytes or repeat rejected runs.

## 1. Predicate and topology controls, before implementation

Create `test_cuts.py` in the evidence directory. Test the wished-for API in
`cuts.py`; initial placeholders may raise NotImplementedError, but no geometric
implementation precedes failing assertions.

- Orientation: positive/negative/exactly collinear, cancellation below floating
  resolution, signed zero, underflow/overflow and nonfinite refusal.
- Segments: proper crossing, disjoint, endpoint touch, collinear overlap,
  degenerate refusal; owned endpoint contact allowed only for incident edges,
  never an unrelated vertex at the same coordinates or overlap.
- Winding: inside/outside/boundary, clockwise equivalence and an exact rational
  midpoint between adjacent binary64 values that rounds onto a boundary.
- Departure wedges: convex/reflex/straight vertices, inner-exterior and
  outer-interior sides; reject boundary-following directions.
- Whole geometry: nested convex six-vertex loops pass all six cuts; rotated
  correspondence/crossing, intersecting/non-simple boundaries and bad anchors
  fail. Input arrays remain unchanged. Count all72boundary/15mutual pairs for
  the six-vertex control.
- Conditional patch assessment: simple convex kernel has positive area;
  a known C-shaped polygon has an empty kernel; clockwise equivalence and
  lower-dimensional kernels remain distinct from a strict visibility interior.
- Input checks: wrong hash/size/shape/IDs or nonfinite/zero edges fail before
  retained geometry can be assessed.

Run once per red/green decision:
`timeout 30s /usr/bin/python3 -m unittest discover -s <evidence> -p test_cuts.py`.
Every fixture is finite and solver-free.

## 2. Minimal diagnostic

Implement only the frozen API/controls:

- Open regular inputs with O_NOFOLLOW,validate descriptor identity before/after
  bounded reads,hash the exact private byte snapshots,and derive read-only
  arrays from those snapshots. Read-only memory maps are insufficient: a
  modify/restore writer can change assessed geometry between pathname hashes.
  Validate bounded NPZ members and NPY shape/dtype/exact payload size before
  any array allocation. Recheck original paths/hashes after assessment as
  additional evidence,not snapshot protection.
- Use an ordinary floating orientation filter only for a certified finite normal
  determinant; otherwise compute its exact sign from binary64 dyadic rationals.
  Do not classify uncertain arithmetic as non-intersection.
- Exact segment relation distinguishes proper crossing/touch/overlap. For each
  seam versus each boundary, exclude only its own endpoint's two incident edges
  when the relation is a single endpoint touch. Keep every other failure.
- First validate the two boundary loops as simple and mutually disjoint, using
  bulk bounds to avoid unnecessary exact work. Reject zero-length edges.
- Determine winding independently of coordinate orientation. Inner departure
  must enter the exterior wedge, outer departure (reversed) its interior wedge.
  For convex/reflex vertices use intersection/union half-plane logic; a flat
  forward chain uses its common side, not a tolerance-angle guess.
- A contact-free open cut has constant winding membership. Its exact rational
  midpoint must be outside the inner loop and strictly inside the outer loop.
  Test all15mutual seam pairs.
- Report signed turns and neighboring lengths at the eight frozen indices.
- Only when every cut is admissible, form the six boundary chains from existing
  vertices/IDs. Simplicity follows from the independently checked simple,
  disjoint parent loops plus interior, disjoint seams; document that certificate.
  Report every patch's turns and exact closed half-plane visibility kernel.
  Clip auxiliary rational polygons, distinguishing empty, lower-dimensional and
  positive-area kernels. A visibility result is not a positive quad initializer.
- Report input hashes, original IDs, every rejected contact/direction, counts
  and scope. On arithmetic/size/resource uncertainty return not-assessed/failure,
  never a geometric pass.

Keep x/z and broad-phase bounds contiguous; allocate per-boundary buffers in
bulk, not one object per tested pair. Construct scalar/exact values only for
surviving broad-phase candidates and the small number of reported points.
No SIMD, zero-allocation or speed claim without measurement.

The parent-loop validation scans38,320,428broad-phase matrix positions at
N=3574,including both self-matrix triangles before masking. This is separate
from42,888seam/boundary comparisons and15mutual cuts. Reuse validated parent
edge/bound arrays and compute each parent orientation once. Report stage
durations,survivors,work counts and peak RSS. Conditional exact kernel clipping
may dominate; timeout remains not-assessed.

## 3. Review, one retained run and receipt

- Review source and synthetic results independently before the retained run.
  Do not let the reviewer execute the retained geometry or alter input files.
- Freeze the reviewed diagnostic/test hashes. Run the retained diagnostic
  **once**, under `timeout 60s` and a user service with2CPUs/2GiB/no swap,
  KillMode=control-group and a finite stop deadline.
- Bound output to8MiB, kernel vertices to8192 and exact numerator/denominator
  bits to4096; a limit means not-assessed, not infeasible.
- Record exit/resource/time, before/after source identities and service cleanup.
  No retry/tuning/search, new mesh vertices/cells, mesher, native conversion or
  physical solve. Failure rejects this partition only.
- Integrate the actual result into the patch design/execution ledger and goal
  without rewriting prior evidence. Run bounded documentation checks and seal
  receipt/source snapshots/checksums. Keep original first-collar geometry,
  600,000cell budget and all affine/gradation/native/wall/reference/flow gates.

## Executed checkpoint

- Initial21control failures→21pass;input/driver controls add7reds→29pass.
  Review reproduces live-snapshot mutation,header-before-allocation and
  uncertainty/reporting defects. Expanded controls plus work accounting and
  bounded plan reads finish at46pass. Failed controls remain retained.
- One fixed same-size synthetic circle control before/after edge reuse has
  identical1,043,991-byte semantic output. Individual observations29.7902s and
  29.9554s do not establish a speedup;conditional clipping dominates.
- Reviewer follow-up clears the scoped implementation for one bounded run;
  the additional low plan-read issue is separately red/green corrected.
- Single retained run:exit0,all6cuts admissible,all6patch boundaries simple,
  body visibility kernel empty,5other kernels strict. No mesh accepted.
  Service37.607s/CPU37.509s/memory peak`36.8M`/swap0B;report1,619,840bytes.
  Conditional patch construction/turns/kernels37.259596s;kernel time was not
  measured separately.
- All8source inputs and5frozen diagnostic/test/plan hashes match after execution.
  No new mesh vertices/cells,smoothing,conversion,flow,search or retry.
  Interpretation review finds no new certificate defect. The separate parent
  receipt audit records identities,output/resource checks and inactive services;
  documentation snapshots/checksums accompany scoped goal integration.
- Fresh documentation checks:59pass/2,274assertions/0fail;`git diff --check`
  passes. Diagnostic evidence and final document snapshots are sealed separately;
  the full release goal and all subsequent mesh/native/flow gates remain open.
