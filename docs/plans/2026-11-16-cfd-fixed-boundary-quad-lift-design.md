# Fixed-boundary triangulation-to-quad lift: analytic design

**Status:** design investigation,not a retained mesh construction or an accepted
initializer. No retained coordinates are evaluated,no grid points/cells are
created,and no rejected continuation is repeated. The local template now has an
explicit affine positivity certificate;global construction/quality obligations
remain and are undergoing independent review.

**Goal:** specify an all-quad graph with a positive exact-target construction
that can handle the non-star-shaped body without splitting either frozen boundary.
Scientific acceptance remains the original full mesh/native/flow contract.

## Scope and alternatives

The six-cut diagnostic establishes simple admissible domains,not a mesh.
Its empty body kernel excludes one common visibility centre,not triangulation
or pure quads. This proposal does not require the six diagnostic cuts as mesh
seams and does not connect corresponding ring1/target indices by the old tensor
annulus. Both boundary coordinates/orders/identities remain fixed from the start.

1. **Investigate a boundary-preserving quad lift:** construct small positive
   boundary buffers,triangulate the remaining annulus,then lift each triangle to
   three convex quads. Four-quad transition macros absorb midpoint insertion at
   the buffer's free edge,not at its frozen edge. This has an explicit finite
   graph/count ledger but needs certified offsets,triangulation and quality work.
2. **Direct triangle pairing:** fewer quads when a compatible pairing exists,
   but matching and convex-union conditions are additional obligations;an odd
   dual subtree cannot simply be discarded. No such matching is established.
3. **Unbuffered triangle midpoint subdivision:** gives positive quads on each
   triangle but splits frozen boundary edges. Rejected under the current contract.

The owner delegated routine design investigation;this does not authorize a
fourth retained candidate,change a scientific threshold or permit publication.
No commits,pushes,PRs or remote repository writes.

## 1. Positive boundary-buffer macro construction

Orient each of the two frozen boundary cycles so the annulus is on its left:
outer boundary counterclockwise,inner boundary clockwise. Reversing traversal
does not rewrite coordinates or `(boundary,index)` identities.

For directed edge `e_i=v_(i+1)-v_i`,write
`s_i=|e_i.x|+|e_i.z|`. Choose a vertex displacement coefficient `m_i` satisfying

```
cross(e_(i-1),m_i)=s_(i-1)
cross(e_i,m_i)=s_i.
```

Nonparallel adjacent edges give a2×2linear solve. For a straight forward chain,
use `m_i=leftNormal(e_i)*s_i/dot(e_i,e_i)`;both equations then agree.
Zero edges or collinear reversal are invalid,not tolerance-welded. Binary64
coordinates have rational exact values;these equations need no normalized-edge
square roots. Filtered bounds may precede bounded exact fallback.

Set `w_i=v_i+h*m_i`,with a single strictly positive common `h` small enough.
Both endpoints of its inner edge satisfy
`cross(e_i,w-v_i)=h*s_i`,so
`w_(i+1)-w_i=lambda_i*e_i`. If `lambda_i>0`,the macro

```
[v_i,v_(i+1),w_(i+1),w_i]
```

is strictly convex:its four consecutive-edge cross products are `h*s_i`
times either1or`lambda_i`. This statement is about the macro before subdivision,
not a numerical clearance/quality result on retained data.

### A deterministic clearance bound,not a tuning search

Let `D>0` be the minimum separation of all nonincident boundary segment pairs,
including pairs across the two cycles. Adjacent edges of the same cycle are
excluded only at their owned incidence. Let `L>0` be the minimum edge length
and `S=max_i dot(m_i,m_i)`. A sufficient strict bound is

```
16*h*h*S < min(D*D,L*L).
```

It gives `h*sqrt(S)<D/4` and `<L/4`. Every macro lies within `h*sqrt(S)`
of its original edge,so nonincident macro strips cannot intersect. Adjacent
strictly convex macros lie on opposite sides of their shared `v_i–w_i` seam.
The edge displacement difference is at most `2*h*sqrt(S)<L/2`;hence every
`lambda_i` stays positive. The two disjoint buffers leave an annulus.

With `A=min(D*D,L*L)`,one conservative rational choice is any positive dyadic
`h <= min(1,A)/(8*(1+S))`. This implies the strict bound above. The normalized
chord coordinate system is fixed;this is not a dimensional or rotationally
invariant quality prescription.

Computing a certified `D` lower bound and `S` upper bound is an unresolved
implementation obligation. Failure to obtain positive finite certified bounds
means **not assessed**,not an inferred geometric failure or permission to tune.
An extremely thin certified buffer can be scientifically unusable;positivity
does not establish the adjacent-volume ratio or affine reconstruction gate.

### Constructed-coordinate realization is a separate gate

The proof above uses exact rational coordinates. A certified positive `h`
does not prove that binary64 storage or serialized/native coordinates preserve
that proof. For an outer unit square and inner square`[1/4,3/4]^2`,we have
`S=2,D=1/4,L=1/2`. The permitted dyadic`h=2^-60`satisfies both bounds,but
binary64 rounds the exact outer offset`(1-h,1-h)`back to`(1,1)`,collapsing a seam.

An executable constructor must either retain exact construction coordinates or
certify transfer to its actual stored representation. In either case it must
also certify every later serialized/native representation before acceptance:

- Convert each canonical vertex once;all incident cells reference that result.
- Recheck distinct required vertices,nonzero edges,all strict quad-corner turns,
  opposite internal-edge incidences and global embedding on **represented**
  coordinates,not the unrounded algebraic values.
- Specify export precision/round-trip behavior and recheck parsed coordinates;
  an exact arithmetic initializer cannot qualify rounded solver input by itself.
- A rounded collapse,uncertain sign or failed representation margin returns
  **not assessed**. Do not silently increase `h`,retry another offset,weld nodes
  or substitute the exact positivity theorem for the failed represented check.

This gate does not prescribe a new exporter or claim sufficient binary64 margin
on retained data. The exact theorem and coordinate-realization acceptance are
different obligations.

## 2. Canonical counts absorb free-edge midpoints

Each frozen cycle has3,574edges,an even count. Assign canonical radial seam
length `r_(boundary,i)=1+(i mod2)` to `v_i–w_i`. Neighboring macros reference
the same seam,oppositely directed. The cycle closes because its count is even.

Every free buffer edge `w_i–w_(i+1)` has2segments,with one canonical midpoint.
Each macro therefore has side counts

```
frozen edge1 + free edge2 + radial sides1and2 = boundary length6.
```

Its two midpoint nodes lie on adjacent sides of the underlying convex macro.
Only the free edge and alternating internal radial seams are split;no original
boundary edge or fixed collar cell is split.

### Four-quad local lift

For a counterclockwise strictly convex macro `U0,U1,U2,U3`,put
`M=(U2+U3)/2`, `N=(U3+U0)/2`. Choose the cyclic macro rotation so its two split
sides meet at `U3`;this covers both alternating seam cases without reflection.
The six-node boundary is `U0,U1,U2,M,U3,N`.

Map it to the existing explicit graph as

```
A=U1, B=U2, C=M, D=U3, E=N, F=U0
P=[3*(B+F)+(C+E)]/8
Q=[(B+F)+3*(C+E)]/8.
```

Directed quads:

```
[A,B,P,F]  [B,C,Q,P]  [C,D,E,Q]  [P,Q,E,F].
```

These coordinates solve `3P-Q=B+F`, `3Q-P=C+E`.
The two collinear boundary nodes have graph degree3,not an unconnected hanging
midpoint. `A,D` have degree2;all other boundary vertices degree3;`P,Q` degree3.
Local counts remain `V=8,E=11,Q=4`.

### Universal affine positivity certificate

For the unit square,`P=(7/16,9/16)` and`Q=(5/16,11/16)`.
For arbitrary strict convexity,define original corner turns

```
K_A=cross(A-F,B-A)   K_B=cross(B-A,D-B)
K_D=cross(D-B,F-D)   K_F=cross(F-D,A-F).
```

All four are positive. Apply the orientation-preserving affine frame
`U0=(0,0),U1=(1,0),U3=(0,1),U2=(a,b)`. Strict convexity is exactly
`a>0,b>0,a+b>1`;the corner turns become `b,a+b-1,a,1`.
The new interior points are `P=(7a/16,(7b+2)/16)` and
`Q=(5a/16,(5b+6)/16)`. Direct expansion gives all16corner determinants:

| Quad | Corner order | Consecutive-edge cross products |
|---|---|---|
|A B P F|B,P,F,A|(7K_A+2K_B)/16,K_D/8,(7K_A+2K_F)/16,K_A|
|B C Q P|C,Q,P,B|5K_D/32,K_D/16,K_D/8,7K_D/32|
|C D E Q|D,E,Q,C|K_D/4,5K_D/32,K_D/16,5K_D/32|
|P Q E F|Q,E,F,P|K_D/16,5K_D/32,7K_D/32,K_D/8|

Every entry is a positive combination of original positive turns. An invertible
orientation-preserving affine map rescales all determinants by one positive
factor,so the identities hold in the original frame. This is not a bilinear
mapping or a rectangle-only inference.

Each quad is strictly convex and contained in the convex macro. Its directed
internal edges cancel pairwise,leaving exactly the six-edge macro boundary.
For any point away from the finite edge set,the sum of the four face winding
numbers therefore equals the macro boundary winding number:1inside and0outside.
Every face is positively oriented,so this excludes both overlaps and gaps.
Equal positive area alone would not exclude an overlap compensated by a gap.

Each macro owns its own P/Q. Shared boundary/seam nodes already have canonical
coordinates;no other macro's P/Q occurs in these two local equations. Assembly
therefore does not couple the initial barycenter solves. A later global
optimization would change the coordinate prescription and needs separate
positivity controls.

The certificate gives **no uniform quality margin**:three faces have turns
proportional only to `K_D`,which can approach0. It does not establish affine
error<0.2,adjacent-volume ratio<10or a positive retained-geometry margin.

## 3. Central annulus and triangle lift

Triangulate the annulus bounded by the two `w` cycles:

- Keep every `w_i` and every boundary segment,including collinear nodes.
- Add no boundary or interior Steiner vertices in this specified count model.
- Use canonical endpoint IDs for diagonals and any logical hole bridge.
  Duplicate walk entries for a bridge must not become welded duplicate vertices.
- Require positive nondegenerate triangles,one incidence per boundary edge,two
  opposite incidences per internal diagonal,and exact annular coverage.
- A generic ear-clipping routine that silently removes collinear vertices or
  inserts a new boundary intersection is not interchangeable.

For each directed triangle `[a,b,c]`,create canonical midpoints
`m_ab,m_bc,m_ca` and its centroid `g`. Emit

```
[a,m_ab,g,m_ca]
[b,m_bc,g,m_ab]
[c,m_ca,g,m_bc].
```

They are affine images of the same strictly convex reference-triangle quads
whenever the original triangle is nondegenerate and positively oriented.
Shared edge midpoints are created once;buffer free-edge midpoints already
exist and are reused by ID,not by coordinate proximity.

A deterministic,bounded no-Steiner synthetic prototype is now specified and
passes the actual7,148-edge generated case plus independent certificate:
kernel11.854243s/audit13.474220s,105small controls. See
`2026-11-16-cfd-annulus-triangulator-synthetic-plan.md`for source identities,
resource gates and four retained failed attempts. This establishes no retained
diagonal roster or represented-offset margin. The no-Steiner count must be recomputed explicitly
if that contract changes.

## 4. Complete conditional graph/count ledger

Let `B=7148` be the total frozen boundary edge count. The two free offset cycles
also have `B`edges. A no-Steiner triangulation of their annulus has
`T=B`triangles and `I=B`internal diagonals:annulus Euler is0and
`3T=2I+B`.

| Component | Added vertices | Quads |
|---|---:|---:|
|Offset boundary vertices|B|—|
|Alternating radial seam midpoints|B/2|—|
|Buffer interior P/Q|2B|4B|
|All triangulation-edge midpoints,including buffer free edges|2B|—|
|Triangle centroids|B|3B|
|Total interior to frozen annulus|13B/2=46,462|7B=50,036|

Thus the replacement has53,610vertices including its7,148frozen boundary
vertices,and103,646edges. `V-E+Q=0` and
`Q=V_interior+B/2` hold. Its fixed177,274cells plus50,036replacement cells would
total227,310,leaving372,690cells for **all exterior construction and any further
refinement**,not a reserved accepted exterior recipe.

### Assembled degree ledger

Let `d_i` be the actual central-triangulation degree of `w_i`.

| Vertex class | Assembled degree in replacement annulus |
|---|---:|
|Frozen `v_i`,radial seam length1|3|
|Frozen `v_i`,radial seam length2|5|
|Radial seam midpoint|4|
|Buffer P/Q|3|
|Offset `w_i`,radial seam length1|d_i+3|
|Offset `w_i`,radial seam length2|d_i+1|
|Triangulation-edge midpoint|4|
|Triangle centroid|3|

Because `sum(d_i)=4B`,the offset vertices contribute charge `-2B`,buffer P/Q
and triangle centroids contribute `+3B`,and frozen boundary vertices contribute
boundary charge `-B`. The annulus total is0.
These are derived incidences,not declared3/5labels. At the fixed inner collar
interface,the pre-existing inward edge must also be included in whole-mesh
degrees;the corresponding degrees become4and6where that fixed incidence is1.
Actual fixed-cell connectivity must be checked,not inferred from this model.

## 5. What remains before any retained construction

1. Independently check the local affine certificate and global buffer/degree
   arguments;the certificate is a mathematical design result,not a mesh run.
2. Specify the actual robust annulus triangulation/collinear/bridge algorithm,
   its bounded work/storage contract and every exceptional degree from its
   actual diagonal roster. The conditional count ledger is not that roster.
3. Specify certified bulk clearance/offset arithmetic and the stored/exported
   coordinate-realization gate,without recomputing pair predicates or allocating
   one object per broad-phase pair. Include the square/`2^-60`collapse negative.
4. Test synthetic convex/nonconvex annuli,near-contact/collinear/reflex cases,
   both seam parities and negative identity/incidence/overlap controls before
   implementation. Retain exact counterexamples.
5. Specify an independently reviewed bounded geometry-only quality phase,
   with an objective/descent/stopping contract if optimization is used.
   This construction is not the old Winslow equation and is not an optimizer
   convergence result. A positive start may fail every scientific quality gate.
6. Preserve exact original cells/first collar/both frozen boundaries and run
   independent global embedding/coverage checks. Count every added/refined cell
   together with the exterior under600,000;affine error<0.2and adjacent-volume
   ratio<10remain unchanged.
7. Only after a complete frozen construction/control design may another retained
   candidate be considered. Native conversion/wall/reference/runtime-identity
   and actual OpenFOAM/SU2 flow qualification remain later mandatory gates.

No initializer,mesh,flow,scientific tuple or release acceptance is established
by these analytic notes.

## 6. Later scalar margin evidence,not a constructed initializer

The separate frozen diagnostic in
`2026-11-16-cfd-buffer-margin-plan.md`now completes once on the original
7,148boundary vertices. It establishes exactA=L2≈2.052819592684911e-7,
S=2and the prescribedh=2^-27with zero full binary64 vertex collapses.
Exact bounds/source-column witness/source and input hashes are retained in
`cfd-buffer-margin-20261116-dbkyj_po/retained-audit.json`.

This removes the missing scalar clearance/miter/step measurement from item3,
not its stored/exported coordinate-realization obligations. Auxiliary arithmetic
queries are not offset arrays or a mesh. Strict represented turns,embedding,
export round-trip,the actual retained diagonal roster/quad valences,positive
initializer and scientific quality/resource/native/flow gates remain required.
The conditional graph/count ledger above is unchanged.
