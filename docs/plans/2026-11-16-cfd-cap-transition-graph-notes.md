# Fitted cap graph: explicit local transition, not a mesh construction

**Status:** combinatorial design notes after the sealed six-cut diagnostic.
No retained coordinates are evaluated,no candidate is generated,and no positive
exact-target initializer or accepted transition graph is established.

The six admissible domains in
[`2026-11-16-cfd-cap-patch-partition.md`](2026-11-16-cfd-cap-patch-partition.md)
do not supply connectivity. Equal radial seam counts still give the old tensor
annulus. Counts and exceptional valences must be explicit before another run.

## A local3-to1 side-count template

This disk graph illustrates an actual change in connectivity,not adoption of a
cap placement. Its directed boundary is`A B C D E F A`:the three-edge chain
`A B C D`,single opposite edge`E F`,and one-edge side seams`D E`/`F A`.
There are exactly two interior vertices`P Q`.

| Quad | Directed vertices |
|---|---|
|0|A B P F|
|1|B C Q P|
|2|C D E Q|
|3|P Q E F|

Internal edges`B P`,`C Q`,`P Q`,`E Q`,`F P`occur twice in opposite directions;
the six boundary edges occur once. Thus`V=8,E=11,Q=4`and`V-E+Q=1`.
The disk count identity gives`Q=V_interior+b/2-1=2+3-1=4`.

Interior degrees are`degree(P)=degree(Q)=3`. Boundary degrees are2at A/D
and3at B/C/E/F. The disk charge is
`(4-3)+(4-3)+(3-2)+(3-2)=4`,with zero contribution from the other boundary
vertices. When placed inside a larger regular mesh,the extra incidence at E/F
must be carried into the assembled graph:the interior3-valence nodes cannot
be counted without the compensating assembled valences. Actual degrees depend
on every neighboring block,not a label assigned to a local corner.

The template changes one opposite side count by2;it does not realize arbitrary
count mismatches. Boundary counts of a disk must sum to an even number.
A generic statement "insert a3/5pair" does not enumerate cells or prove that its
seam counts agree with adjacent blocks.

### Exact normalized local embedding

A synthetic3×1rectangle,not retained cap coordinates,admits this template
without splitting its stated boundary edges:

`A=(0,0),B=(1,0),C=(2,0),D=(3,0),E=(3,1),F=(0,1),
P=(4/5,1/2),Q=(11/5,1/2)`.

The four quads above have exact areas`13/20,3/5,13/20,11/10`,summing to3.
Their minimum consecutive-edge cross products are`3/10,1/2,3/10,7/10`;
every corner is strictly positive. Opposite directed edge incidence and the
simple rectangular boundary therefore give a positive local disk embedding.
These are rational template facts,not acceptance of a transformed template on
a nonconvex retained patch. A nonlinear placement can reverse coarse corners;
the synthetic positivity certificate does not transfer through arbitrary maps.

## What this does not resolve

- The graph/local normalized embedding does not assert positive quads on any of
  the retained body/wake/cap domains. In particular,the non-star-shaped body
  cannot be initialized by a single common visibility centre.
- It does not choose radial counts,exceptional-node positions,support widths
  or a globally embedded macro decomposition. The two-edge corner domains
  are boundary-admissible,not accepted geometric supports.
- A triangle subdivision that introduces boundary midpoints would violate
  frozen ring1/target nodes unless neighboring fixed cells were changed;
  it is not an interchangeable initializer for this contract.
- Euler/parity alone proves neither realizability nor gradation,affine
  reconstruction or native quality. They remain separate gates.

## Required global ledger before construction

1. Assign one canonical chain identity to every shared seam;adjacent patches
   reference it in opposite directions. Retain separate `(boundary,index)`
   identities for ring1/target,with no tolerance welding.
2. Enumerate all macro patches,side counts and transition-template instances.
   Derive assembled vertex degrees from incidences,not intended valence labels.
3. Sum actual quads/interior nodes/edges;check annulus Euler charge and exactly
   one coverage of every frozen boundary edge. Variable seam counts need an
   explicit compatible graph,not six renamed tensor windows.
4. Supply a positive initializer with the final target fixed from the first
   construction step,including the non-star-shaped body. Do not repeat the
   rejected direct/two-stage continuation or claim backtracking is convergence.
5. Budget the entire replacement **and exterior** within422,726cells after the
   fixed177,274. Keep total≤600,000,affine error<0.2 and adjacent-volume ratio<10,
   plus all existing native/wall/reference/actual-flow gates.

The next construction remains unready until items1–5 are concrete. This note
provides an explicit local graph and identifies its assembly obligations;it
does not authorize a fourth candidate,parameter search or solver run.

## Subsequent analytic fixed-boundary lift proposal

[`2026-11-16-cfd-fixed-boundary-quad-lift-design.md`](2026-11-16-cfd-fixed-boundary-quad-lift-design.md)
now supplies a different global graph family:positive boundary buffers,alternating
1/2radial seam counts,a no-Steiner central annulus triangulation,and local quad
lifts. It includes an exact16-corner affine certificate and derived assembled
degree/count equations. Under that triangulation contract,the conditional total
is50,036replacement cells,not a retained candidate count.

Independent review finds no incorrect exact-arithmetic claim but identifies
binary64 coordinate collapse as a separate gate. The proposal now explicitly
requires represented/exported-coordinate checks and not-assessed disposition
without offset tuning/welding. Actual triangulation/diagonal roster,realization
margin,resource and quality-phase design remain unfinished. No retained points,
cells,initializer,native conversion or flow are generated by this investigation.
