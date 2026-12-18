# NACA 0012 Re 6M / Mach 0.15 Fixture

This directory contains AeroTUI-generated coarse, medium, and fine meshes
for the corrected sharp-trailing-edge NACA 0012 definition published by the
NASA Turbulence Modeling Resource and TMBWG.
The mesh uses AeroTUI's `x` streamwise, `y` spanwise, `z` vertical convention.

The source URLs, immutable upstream commit, byte hashes, operating conditions,
and data limitations are recorded in `reference.json`. The source meshes are
not copied. AeroTUI evaluates the corrected formula with cosine spacing and
generates all three meshes with its owned structured C-grid generator
(`src/integrations/cfd/mesh/cgrid.ts`), written as Gmsh MSH 2.2.

Every cell is a hexahedron in one structured C block (one spanwise layer):
grid lines leave the wall orthogonally with first cells of 1e-6 / 5e-7 /
2.5e-7 chord (y+ below 1 up to Re ≈ 9e6), wake lines run straight to the
outer boundary so far-wake cells are exact rectangles, and neighbouring cell
areas differ by under 2x. Levels refine by 2 in every direction (cells per
side 64/128/256, normal cells 64/128/256, wall/LE/TE spacing halved, wake
growth by its square root). This replaced the Gmsh boundary-layer + triangle
mesh, whose quad/triangle joins behind the trailing edge produced
321x-1127x adjacent volume jumps (#432).

Regeneration is offline and deterministic (no network, no Gmsh):

```bash
bun run cfd:generate-meshes
```

It writes deterministic gzip headers, `mesh-family.json`, and `SHA256SUMS`;
`mesh-family.json` records the generator source digest, so any change to the
generator must regenerate these files. A second invocation reproduces the
same compressed hashes.

These fixtures are not qualified evidence for OpenFOAM, SU2, or any preset.
Qualification also requires reviewed solver results, convergence/GCI evidence,
repeatability, surface pressure and near-wall checks, perturbations, and
negative-path tests. The generated domain extends 10 chords upstream, 19
chords downstream of the trailing edge, and about 10.5 chords vertically; it
does not implement the source's approximately 500-chord farfield
recommendation or its point-vortex correction.

The upstream source is CC0-1.0 and AeroTUI-generated files remain MIT-licensed,
as described in `LICENSE.txt`. NASA and TMBWG do not endorse AeroTUI.
