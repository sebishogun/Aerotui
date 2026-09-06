# NACA 0012 Re 6M / Mach 0.15 Fixture

This directory contains AeroTUI-generated coarse, medium, and fine Gmsh meshes
for the corrected sharp-trailing-edge NACA 0012 definition published by the
NASA Turbulence Modeling Resource and TMBWG.
The mesh uses AeroTUI's `x` streamwise, `y` spanwise, `z` vertical convention.

The source URLs, immutable upstream commit, byte hashes, operating conditions,
and data limitations are recorded in `reference.json`. The source meshes are
not copied. AeroTUI evaluates the corrected formula with cosine spacing and
generates all three meshes through its owned Gmsh template.
The single spanwise layer contains hexahedra at the recombined boundary layer
and prisms in the triangular outer mesh. Explicit fans at convex corners keep
the wall cells from folding across a sharp trailing edge.
Fan angular density is tied to radial layer growth using
`ceil(pi * growth / (growth - 1))` elements per pi radians (16/19/25 for
coarse/medium/fine). This limits the outer fan arc length relative to its last
radial cell. It is a sizing heuristic: generated meshes still have to pass the
unchanged measured quality gates. Gmsh's documented global
[`Mesh.BoundaryLayerFanElements`](https://gmsh.info/doc/texinfo/gmsh.html#index-Mesh_002eBoundaryLayerFanElements)
option avoids the ambiguous per-point fan-size interpretation.

Regeneration has no network dependency:

```bash
bun run cfd:generate-meshes --gmsh-version 4.15.2
```

The command requires exactly Gmsh 4.15.2. It writes deterministic gzip headers,
`mesh-family.json`, and `SHA256SUMS`. A second invocation must reproduce the
same compressed hashes.

These fixtures are not qualified evidence for OpenFOAM, SU2, or any preset.
Qualification also requires reviewed solver results, convergence/GCI evidence,
repeatability, surface pressure and near-wall checks, perturbations, and
negative-path tests. The generated domain extends 10 chords upstream, 20 chords
downstream, and 10 chords vertically; it does not implement the source's
approximately 500-chord farfield recommendation or its point-vortex correction.

The upstream source is CC0-1.0 and AeroTUI-generated files remain MIT-licensed,
as described in `LICENSE.txt`. NASA and TMBWG do not endorse AeroTUI.
