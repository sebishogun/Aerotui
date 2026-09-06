# Full release execution record

This records implementation evidence against [the full release roadmap](RELEASE_ROADMAP.md).
An individual passing check does not accept its whole milestone.

## 2026-09-06 — Restore the owned OpenFOAM mesh path (R3)

Implementation checkout: `.worktrees/full-release`, branch `feat/full-release`,
starting at `143edfef`. Optional tool checks use temporary directories and leave
the user's AeroTUI data and shell configuration untouched.

### Change and evidence

The real capability test first reproduced the reported `checkMesh` failure:
maximum non-orthogonality 88.65256712 degrees and skewness 17.78925421.
The Gmsh template now recombines boundary-layer cells and the renderer inserts
fans at convex profile turns of at least 30 degrees. This preserves the existing
quality thresholds. The same capability case then reached solver startup with
maximum non-orthogonality 32.47692933 degrees and skewness 0.6086484579.

The coarse, medium and fine reference fixtures were regenerated using Gmsh
4.15.2. A second invocation reproduced all compressed SHA-256 hashes. They now
contain mixed hexahedral/prismatic cells, with 7,226, 22,018 and 74,582 volume
cells respectively. Real Foundation 13 `gmshToFoam` and `checkMesh` accepted all
three meshes and preserved their cell counts.

Failures now preserve `invalid-mesh` and available quality metrics through the
owned capability report. An installed solver with an invalid generated mesh is
still reported as detected; it is not a missing-installation claim.

Verification on Linux x64, Bun 1.3.14, Gmsh 4.15.2 and OpenFOAM Foundation 13:

- CFD unit/integration selection: **244 pass, 0 fail** across 27 solver-free files.
- Opt-in live regression: **4 pass, 0 fail** in 34.33 seconds: capability case and
  three canonical mesh conversions.
- Typecheck, lint and bundled support-manifest consistency check pass.
- Canonical regeneration repeated with identical compressed hashes.
- Independent code review found no remaining important issues and independently
  passed 42 affected tests. Review was limited to this mesh fix; it is not a
  numerical evidence review or a release approval.

Reproduction commands (run from the checkout root):

```bash
timeout 120s bun test --isolate --only-failures --timeout 30000 src/__tests__/integrations/cfd
timeout 180s env AEROTUI_RUN_OPENFOAM_INTEGRATION=1 bun test --only-failures --timeout 120000 src/__tests__/integration/openfoam-owned-capability.integration.test.ts
timeout 240s bun run cfd:generate-meshes --gmsh-version 4.15.2
timeout 120s bun run typecheck
timeout 120s bun run lint
timeout 45s bun run support:check
```

The complete suite was started before these changes and overlapped template
edits: 2,874 pass, 4 skip, 26 fail. Its CFD failures are superseded by the settled
244-test selection above; that complete run is not a clean baseline. A separate
Git snapshot timeout test failed to create its subprocess PID marker under load;
the owning file passed alone (18 tests). Investigate and obtain a settled full
suite result before accepting R7.

### Remaining gates

R3 remains in progress. A one-iteration capability case proves model loading and
startup. The next work is a complete owned reference solve with finite force,
surface and field outputs, followed by convergence, near-wall resolution,
mesh/refinement, reference accuracy, repeatability and independent evidence
review. SU2 needs its own installation and qualification. Other OpenFOAM
families need separate live evidence. The support manifest remains empty.

All installer, public CFD workflow, rendering, native distribution, security,
classroom acceptance and publication gates in R0–R12 remain active unless the
roadmap explicitly records their acceptance.
