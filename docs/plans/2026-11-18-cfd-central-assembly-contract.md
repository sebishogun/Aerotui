# #432: Synthetic central annulus assembly

**Status:** Bounded equal-loop, unequal-loop, and non-star fixtures tested end
to end. No retained coordinates, native mesh conversion, solver, or full-size rerun. The
sealed full-size result contains only the two buffers (39,314 vertices,
28,592 quads); it is not an initializer.

## Inputs and ownership

Use the existing [buffer representation](2026-11-16-cfd-buffer-representation-plan.md)
and [triangulation](2026-11-16-cfd-annulus-triangulator-synthetic-plan.md)
contracts. The four buffer sources listed in the
[pipeline receipt plan](2026-11-17-cfd-buffer-pipeline-receipts-plan.md) and
the triangulation kernel and independent audit in `full-audit/` match their
documented SHA-256 pins. No predecessor source or result is changed.

1. Admit only immutable, owned synthetic buffers that passed the independent
   buffer checker and decimal round-trip. Bind the four original coordinate
   hashes, buffer request and artifact digests, ordered loop lengths, and
   validated boundary roster. A caller-supplied trust label is not evidence.
2. Give the triangulator the two stored `w` cycles, not the midpoint-split
   free boundaries. Put the same four coordinate slice digests in the
   triangulation input and the assembly request. Require the independent
   triangle certificate over those exact slices, the actual `B × 3` triangle
   rows and the owned bridge. Missing or mismatched evidence refuses.
3. Keep identity separate from traversal. Let `I` and `O` be the inner and
   outer counts and `B = I + O`. The buffer has inner IDs first; the
   triangulator has outer IDs first. Map triangulator ID `t` to buffer `w`
   ID `B + I + t` for `t < O`, and `B + t - O` otherwise. Reverse neither
   canonical roster when normalizing winding. A bridge occurrence is not
   a new vertex.

## Assembly and independent acceptance

- Preserve the complete buffer vertex and face prefixes byte for byte,
  including signed zero. For the boundary edge with buffer-original forward
  owner `v`, reuse the existing midpoint at `5B/2 + v`. Identify the owner
  by the two adjacent original IDs, with wraparound in the same loop; do
  not infer it from minimum endpoint ID, winding, or position.
- Sort internal diagonal keys by their pair of mapped buffer `w` IDs. Append
  one midpoint for each of the `B` diagonal keys, then one centroid per
  triangle in input row order. Compute each new coordinate once from the
  exact rational values of the **stored binary64** triangle vertices and
  round once to binary64, ties to even. Preserve the established exact-zero
  and underflow sign conventions. The existing free midpoints were rounded
  from ideal offsets; they are not recomputed and need not lie on the
  supporting lines through the stored `w` endpoints.
- Lift each positive triangle `[a,b,c]` to `[a,m_ab,g,m_ca]`,
  `[b,m_bc,g,m_ab]`, `[c,m_ca,g,m_bc]`. Keep separate flat coordinate
  columns, pre-sized integer connectivity and ownership arrays, and bounded
  sorted edge-key scratch. No proximity welding or per-cell graph objects.
- A separate checker rebuilds the expected IDs and coordinate recipes from
  the inputs. Check four distinct IDs and four strict exact turns in every
  represented quad; every vertex must be used. Derive degrees from unique
  edges, not asserted labels. Require exact opposing incidences on both
  halves of each reused free edge; the only remaining boundary edges are
  the original frozen cycles with their directed identity.
- Check the embedded combined graph, not each piece in isolation. Reject
  duplicate represented coordinates at distinct IDs, crossings, improper
  touches, and positive-length overlap except the identical owned edge.
  Require simple, properly nested frozen cycles and positive faces with
  cancelling internal edges. Together these establish winding-one coverage
  in the annulus and zero coverage in the hole and exterior. Equal area or
  positivity of the input triangles alone is not enough. Recompute on parsed
  coordinates after a bitwise decimal round-trip.

The conditional counts are `15B/2` vertices, `29B/2` unique edges, `7B`
quads and `B` boundary edges, with Euler characteristic zero. For `B=7,148`
that is 53,610 vertices, 103,646 edges and 50,036 quads. These are count
oracles, not evidence of a full-size initializer.

## First testable slice

Start with pre-certified small synthetic inputs and an assembly/checker-only
fixture. Do not run the buffer pipeline or triangulator inside this slice,
adopt their allowances as an assembly allowance, or use the sealed full-size
candidate as a fixture. Adopt one absolute deadline and explicit downward-only
work, exact-contact and storage budgets for admission through output checking;
calculate and charge bounded turns before work. Freeze concrete limits and
the receipt schema before writing the adapter. Joint buffer/triangulation
production budgets remain a separate design obligation.

| Control | Required observation |
| --- | --- |
| Unequal even loop lengths, both traversal directions and seam parity cases | Mapping preserves original IDs, including both wraparound midpoint owners |
| Collinear boundary run and non-star-shaped annulus with bridge duplicates | All IDs survive; bridge contributes its ordinary shared edge, not duplicate nodes |
| Recreated midpoint, hanging node, reversed or duplicate triangle incidence | Refuse by identity/incidence before geometry promotion |
| Positive input triangles with collapsed/reversed represented quad | Refuse by stored-coordinate turns; preserve the actual counterexample |
| Locally positive faces but crossing, hole coverage or a missing face | Refuse the combined embedding/coverage certificate |
| Signed zero, altered artifact or parsed bit, wrong coordinate-slice digest | Frozen bytes survive; any changed byte binding refuses |
| Deadline, storage or exact-predicate exhaustion; incomplete output | `not-assessed` on resource exhaustion, no partial success |

One local rounding control is `a=(1,0)`, `b=(1+2^-52,0)`, `c=(1,1)`.
The exact turn is `2^-52 > 0`. With `ab` treated as an internal diagonal,
its exact midpoint is `(1+2^-53,0)` and ties-to-even rounds it to `a`.
This is a literal cell-level refusal case, not a complete annular fixture.

The success disposition is **synthetic central assembly only**,
`meshAccepted:false`. Input/proof mismatch, geometry refusal and exhausted
resources remain distinct. No quality optimizer or publication is part of the
slice.

### Frozen checker-fixture limits and receipt

- This increment uses only locally pinned fixture certificates. The first
  positive is the archived, independently checked B=64 synthetic buffer and
  an analytically enumerated square-strip triangle roster certified by the
  pinned independent triangle audit in a separate preparation step. The
  checker itself executes no predecessor geometry. A digest parameter, an
  input trust label, or a copy of the archived full-size output cannot enroll
  a fixture.
- Before geometry, require two even loops of at least four vertices with
  `B <= 64`. Admit immutable little-endian bytes only. Start one monotonic
  budget before admission: at most 2 seconds, 2,000,000 work units, 65,536 exact
  edge contacts, and 1 MiB of modeled working storage. Overrides may only
  reduce a limit. Charge before bounded turns of at most 64 rows/pairs;
  sorting has a separate precharge of `n * bit_length(n)`. Exact binary64
  operands are restricted to finite magnitude at most `2^32`; scaled integer
  turns use at most 2,217 bits even for subnormal inputs. This is not a
  full-size algorithm, a hard process-memory quota, or syscall preemption.
- The fixture API returns a receipt and, on success only, five immutable
  artifacts: `x`, `z`, `quads`, `owners`, and `decimal`. Frozen coordinate,
  quad and owner prefixes are copied byte for byte; central owners are
  triangle row IDs offset by `B`. The receipt schema is
  `synthetic-central-assembly-v1`, with fixed fields `schema`, `disposition`,
  `meshAccepted`, `code`, `fixtureSha256`, `counts`, `hashes`, and `counters`.
  Counts and output hashes appear only on completed synthetic certification.
  Dispositions are `synthetic-central-assembly-only`, `input-refused`,
  `geometry-refused`, and `not-assessed`; every receipt has `meshAccepted:false`.
- Implementation order in `.review/cfd-central-assembly-v1/`: retain the
  pre-certified packet and missing-API test failure, implement construction
  separately from independent topology/geometry acceptance, then run the
  exact snapshot with a fresh `HOME`, `TMPDIR`, and external timeout.
  No product integration, mesher, or native/solver run.

### B=64 checker checkpoint

`.review/cfd-central-assembly-v1/` contains the fixture adapter and an
independent checker. The fixture pin
`e759294abb565794f16a9572bc978efef0da07fe6f3b7ec7c296f11ac41d53f4`
binds the archived buffer request/terminal and qualification, all input
artifacts, four stored `w` slices, and separately audited analytic triangles
with owned bridge `(0,56)`. Offline certificate:
`$HOME/.cache/aerotui-central-cert.esScnR/b64.json`.

| Observed in the exact local snapshot | Result |
| --- | ---: |
| Fixture and refusal tests | 12 passed in 1.035 s |
| Vertices / unique edges / quads / boundary edges | 480 / 928 / 448 / 64 |
| Work units / exact contact checks (binary + parsed) | 941,508 / 17,216 |
| Modeled storage reservation | 851,968 bytes |
| Additional successful receipt, elapsed | 174.969 ms |

Evidence: `$HOME/.cache/aerotui-central-bound.eSeOPo/`. Source review found
that a caller could change an input binding after hashing. The failure is
retained at `$HOME/.cache/aerotui-central-binding-red.mrNZOz/`. Admission now
authenticates a bounded private snapshot of the immutable byte values, and
the regression confirms that the authenticated owner prefix survives a change
to the caller's dictionary. The checker derives
unique-edge degrees, directed incidence and winding from exact represented
coordinates. The tests refuse recreated midpoint IDs, partial output, a
changed decimal sign bit, crossing positive quads, and contact exhaustion
during parsed rechecking. The exact midpoint-collapse witness and signed
underflow are separate cell-level controls. Unequal-loop wrap ownership has a
mapping control but no full unequal or non-star annulus passed in this
snapshot. No new pipeline, triangulator, retained admission, full-size
initialization, conversion or solver qualification occurred.

### Unequal-loop fixture increment

1. Prepare a literal strip between axis-aligned nested squares with 16 inner
   and 32 outer vertices. Both stored cycles run opposite their normalized
   directions; the outer original seam keeps `(-0,-0)`. At half-unit edge
   spacing, nonincident same-loop segments are at least `1/2` apart and the
   inter-loop clearance is `1`. Use exact `h=1/32` and explicit squared
   clearance `A=1/4`.
2. Offline, run the pinned standalone buffer constructor, binary checker,
   decimal round-trip, and parsed checker with one downward-bounded buffer
   budget. Certify a literal four-trapezoid fan roster, including the selected
   bridge, with the pinned independent triangle audit. Do not run the buffer
   pipeline or triangulator. Freeze the byte bundle and certificate before
   enrolling its exact digest.
3. Run the existing bounded adapter and checker against the immutable
   certified bytes, without predecessor geometry. Test original signed-zero
   preservation, exact opposing incidence on both halves of each reused wrap
   midpoint, and refusal of mismatched roster or certificate. Keep the
   existing B=64 pin, limits, success schema, and retained-admission lockout.

The new B=48 packet lives in `.review/cfd-central-assembly-v1/unequal-b48/`.
Certificate SHA-256:
`0f3acece3e6c0648c676af0b662d0ea3430f464c32508e2f57ec09e65abb5192`.
Offline both buffer checks accepted 264 vertices and 192 quads; the
independent audit accepted 48 triangles, 96 edges, and bridge `(0,36)`.
The preparation log, both buffer receipts and byte bundle are retained in
`$HOME/.cache/aerotui-unequal-cert.vTOhbF/`. Before the digest was enrolled,
the end-to-end test refused with `fixture-pin`:
`$HOME/.cache/aerotui-unequal-red.0iLNJH/`.

| Exact local successor | Result |
| --- | ---: |
| New and existing tests | 14 passed in 0.737 s |
| Vertices / unique edges / quads / boundary edges | 360 / 696 / 336 / 48 |
| Work units / exact contacts (binary + parsed) | 541,425 / 9,944 |
| Modeled storage reservation | 655,360 bytes |

Evidence: `$HOME/.cache/aerotui-unequal-check.bPgGiA/`. The output preserves
both negative zeros and all buffer prefixes. Each wrap midpoint has one
opposite buffer/central incidence per half-edge, and the owned bridge has
one ordinary midpoint. A changed triangle order, a B=64 certificate on the
B=48 bytes, and retained admission all refuse without output. `checker.py`,
the budget ceilings, and the existing B=64 certificate are unchanged.
The non-star fixture and full-size, native, and solver gates remain open.

### Non-star fixture increment

Use nested C-shaped orthogonal loops with 24 original vertices each. Three
subedges per side preserve the notch corners and collinear points. Check the
quarter-grid clearance independently over all nonincident source edges
before using `A=1/16` and `h=1/64`. The two counter-facing horizontal notch
edges give disjoint visibility half-planes on each original and stored `w`
cycle; concavity alone is not the non-star certificate.

Pre-certify the pinned buffer before and after decimal parsing, then audit
48 literal triangles from eight convex side panels, including the owned
bridge. The existing bounded adapter may admit only the exact new packet
hash. Test points in the hole, notch, exterior, and the three strips of the
annulus, plus retention of the bridge midpoint and both boundary seams.
Keep the receipt and resource limits, all previous packets, and the
retained-admission refusal unchanged.

The fixture certificate SHA-256 is
`e756ac7ffcc96f54de1eef62d6e3a6d06e81a9ec6182eaecc968447544f137c4`.
Preparation checked 1,080 nonincident source-edge pairs; the exact minimum
squared distance was `1/16`. On the stored offset loops, the opposed notch
edges require `z <= 191/64` and `z >= 577/64` for the outer visibility kernel,
and `z <= 129/64` and `z >= 639/64` for the inner. Both kernels are empty.
The pinned independent audit accepted all 48 literal triangles, 96 edges,
and bridge `(0,27)`. Evidence: `$HOME/.cache/aerotui-nonstar-cert.iq0LhP/`.

**17 tests passed in 0.876 s** on the pinned source snapshot. The new
fixture produced 360 vertices, 696 edges, 336 quads and 48 original
boundary edges using 538,716 work units and 7,248 exact contacts across
binary and parsed checking. Independent exact point-to-cell counts found
zero coverage at the hole, open notch and exterior witnesses, and one
at the five annulus witnesses in each representation. Both wrap
midpoints keep opposing incidences and the bridge uses one ordinary
midpoint. Cross-packet triangles of the correct size still refuse.
RED: `$HOME/.cache/aerotui-nonstar-red.B1RDKU/`;
GREEN: `$HOME/.cache/aerotui-nonstar-check.IKuEFr/`.
No checker or budget changes, retained admission, full-size execution,
native conversion, or solver qualification.

## Retained admission stays disabled

A future retained adapter must authenticate the parent-owned, completed scalar
report and attempt documented in the buffer representation plan, all source
pins, both original loop identities, the four raw coordinate buffers, and
exact `h = 2^-27`. It cannot run or tune the scalar diagnostic or relabel a
synthetic result. Until a separate retained contract, quality phase and
whole-mesh boundary/exterior proof are reviewed, refuse retained admission
before geometry. Preserve the fixed 177,274 cells and all retained limits:
600,000 total cells, affine error `<0.2`, and adjacent-volume ratio `<10`.
