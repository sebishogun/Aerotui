# Cap patch partition: count audit and boundary evidence

**Status:** the selected boundary-only diagnostic completed once after frozen
controls and independent review. All six cuts are geometrically admissible;
the body patch has an empty visibility kernel and five other patch kernels
have positive area. No transition graph,positive quad initializer or fourth
mesh candidate is established. No scientific gate is relaxed.

Reviewer: working `performance-review`,
session `ses_e1e3f2223ffeu5njPcpbUER5vq`.

## Exact retained indexing

`cfd-mesh432-elliptic-20261115-nfdy5auy/plan.json:29–57` defines vertex starts
and forward edge counts, modulo3,574. Edge`i` connects`i` to`(i+1)%3574`.

| Section | Start | End | Forward edges |
|---|---:|---:|---:|
| Body | 3542 | 3042 | 3074 |
| Lower wake | 3042 | 3242 | 200 |
| Cap | 3242 | 3342 | 100 |
| Upper wake | 3342 | 3542 | 200 |

These indices follow the directed interface constructed from retained-cell
orientation, starting at the minimum source vertex ID
(`cfd-mesh432-structured-transition-20261115-_hk8bc85/transition.py:50–75`).
The target uses **ring0** section arc length, not ring1
(`nfdy5auy/prepare.py:38–57`). Copy its existing bytes/order; do not recompute it
using another ring.

## Count constraints, not geometric feasibility

Original173,700 cells plus the fixed3,574 first-collar cells consume177,274.
The replacement collar and future exterior must share the remaining
**422,726 cells** under the unchanged600,000-cell ceiling.

The old ring1-to-ring64 annulus has63×3574=225,162 quads and221,588 interior
vertices, leaving197,564 cells for the exterior. This is a count comparison,
not adoption of63 replacement layers or proof that an exterior recipe fits.

For a conforming all-quad annulus with7,148 boundary edges:
`Q = V_interior + 3574`. Thus these counts have no global parity obstruction.
They establish neither convex realizability nor scientific mesh quality.
Each disk patch must instead satisfy even boundary length`b`,
`Q = V_interior + b/2 - 1`, and
`Σ_interior(4-degree) + Σ_boundary(3-degree) = 4`.

## Diagnostic six-window partition

The measured corner edge pairs are3241/3242 and3341/3342. Isolating those pairs
gives the following bookkeeping partition:

| Window | Inner and target interval | Edges on each |
|---|---|---:|
| Body | 3542→3042 | 3074 |
| Lower-wake remainder | 3042→3241 | 199 |
| Lower-corner window | 3241→3243 | 2 |
| Cap remainder | 3243→3341 | 98 |
| Upper-corner window | 3341→3343 | 2 |
| Upper-wake remainder | 3343→3542 | 199 |
| Total | | 3574 |

Two-edge corner windows are **not a recommended geometric support width**.
Their boundary admissibility is established below,not their mesh suitability.
With the same radial interval count
on every seam, these six windows still produce the old periodic tensor
connectivity, not a topology change. Curving seams or renaming blocks does not
introduce exceptional valences.

Every seam would have one canonical identity, anchored at3542,3042,3241,3243,
3341 or3343, with endpoints referencing existing ring1/target vertices. Adjacent
windows reference the same seam chain in opposite boundary directions; there
is no tolerance welding. A genuine transition graph must enumerate actual
exceptional cells/valences and balance counts, not merely name3/5-valence nodes.

## Smallest proposed next diagnostic

Use only frozen ring1/target coordinates and the existing source-ID mapping:

1. Report signed turns and adjacent lengths at the six anchors and original
   cap vertices3242/3342.
2. For the six straight segments joining corresponding existing endpoints,
   check boundary intersection/contact, excluding only owned endpoint incidence.
3. Check departure into the annular side at both endpoints, all15 segment pairs
   and open-segment containment in the annulus.
4. Only if those cuts are admissible, report each resulting boundary polygon's
   simplicity, signed turns and visibility-kernel feasibility.

There are about42,888 segment-versus-boundary checks (6×7148), plus the finite
pair/containment checks. Use robust predicates or explicitly reject uncertain
cases. Retain exact input hashes, endpoint ownership and each failure.

This diagnostic creates **no mesh vertices or cells**, runs no smoothing,
native conversion or flow, and performs no automatic search over wider windows,
curved seams or tuning parameters. Propose a60-second process bound under the
existing two-CPU/2-GiB/no-swap limits. Failure rejects this six-cut partition
only; it is not a pure-quad impossibility certificate.

## Remaining design obligation

Even admissible cuts would not establish a positive quad initializer. Coons
interpolation can fold on nonconvex domains; triangulate/subdivide recipes can
split the frozen boundaries; a positive smooth map does not guarantee valid
straight-sided coarse quads. The exact final target must be imposed from the
outset, not approached through another continuation.

Pure-quad design investigation remains recommended because no count obstruction
currently justifies a hybrid transition. Introducing triangles would require a
separate owner decision naming permitted regions, count ceiling and conformity
and native gates. Either route still requires positive exact-target initialization,
global embedding and unchanged affine/gradation/native/actual-flow acceptance.

## Executed boundary-only diagnostic

Evidence:`.worktrees/release-evidence/cfd-cap-cuts-20261116-tv_1oxn6/`;
implementation contract:`2026-11-16-cfd-cap-cut-diagnostic-plan.md`.
All8frozen source identities and5diagnostic/control/plan hashes match after
the single run. Coordinates,source-column mapping and target order are unchanged.
The input archive's source IDs identify original interface columns;ring1 and
target endpoints remain separate `(boundary,index)` identities,not welded nodes.

All42,888cut/boundary comparisons and15mutual-cut pairs pass. Each cut departs
into the annular side at both ends;its exact midpoint is outside ring1 and
inside the target. There are no unowned touches,crossings or overlaps.
Simple/disjoint/nested parent loops plus disjoint interior cuts certify all
six resulting boundary polygons as simple.

| Patch start | Source interface column ID | Arc edges per side | Boundary vertices | Visibility kernel |
|---:|---:|---:|---:|---|
|3542|815|3074|6150|Empty|
|3042|156822|199|400|Strict;area estimate0.9565849681620755|
|3241|276045|2|6|Strict;area estimate0.016466167377074726|
|3243|276147|98|198|Strict;area estimate0.7916710167941359|
|3341|276245|2|6|Strict;area estimate0.016466167377074382|
|3343|276145|199|400|Strict;area estimate0.9565849681620753|

Kernel classification uses exact rational half-plane intersections;areas are
floating estimates of those auxiliary regions,not mesh-cell areas.
The empty body kernel rules out a single common visibility centre for that
patch. It does **not** rule out pure-quad connectivity,smooth mappings or other
positive initializers. Five strict kernels do not establish coarse positive
quads,gradation or a preferred two-edge corner support width.

Parent validation additionally covers38,320,428broad-phase matrix positions;
7,148survive parent bounding checks and1,746survive cut bounding checks.
The implementation reuses parent bounds and evaluates each orientation once.
Stage observations:parent0.219677s,cuts/turns0.012953s,conditional patch
construction/turns/kernels37.259596s. Kernel time was not measured separately.
Service runtime37.607s,CPU37.509s,memory peak`36.8M`,swap0B;exit0.
The60-second/2-GiB/no-swap/two-CPU bounds are unchanged. These are single-run
resource observations,not a speedup or worst-case runtime guarantee.

All46predicate/ownership/input/CLI controls pass. Review findings about live
memmaps,NPY header allocations,uncertainty receipts and hidden repeated work
were reproduced and corrected before the retained run. Private hash-verified
byte snapshots—not before/after hashes alone—own the assessed coordinates.
The1,619,840-byte report explicitly records `meshAccepted:false`.

Next:specify actual fitted all-quad connectivity,exceptional valences,shared
seam counts and a positive initializer with the exact final target imposed
from the start. Handle the non-star-shaped body patch without treating star
visibility as necessary for all quads. The fixed177,274cells and remaining
422,726budget still constrain that design. No new candidate or solver run is
authorized merely by admissible boundary cuts.
